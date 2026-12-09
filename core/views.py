import json
import os

from datetime import time

from django.contrib import messages
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import UserCreationForm
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_POST
from googleapiclient.errors import HttpError

from core.models import WeeklyClassBlock
from core.services.gcal_sync import (
    build_google_oauth_flow,
    connect_demo_gcal,
    get_user_preference,
    is_gcal_oauth_configured,
    sync_two_way_gcal,
)

WEEKDAY_CHOICES = [
    (0, "Senin"),
    (1, "Selasa"),
    (2, "Rabu"),
    (3, "Kamis"),
    (4, "Jumat"),
    (5, "Sabtu"),
    (6, "Minggu"),
]
WEEKDAY_MAP = dict(WEEKDAY_CHOICES)


class IndonesianUserCreationForm(UserCreationForm):
    """UserCreationForm with Bahasa Indonesia labels and validation messages."""

    error_messages = {
        "password_mismatch": "Konfirmasi kata sandi tidak cocok.",
    }

    class Meta(UserCreationForm.Meta):
        error_messages = {
            "username": {
                "unique": "Nama pengguna ini sudah digunakan.",
            },
        }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["username"].label = "Nama Pengguna"
        self.fields["username"].error_messages.update(
            {
                "required": "Nama pengguna wajib diisi.",
                "unique": "Nama pengguna ini sudah digunakan.",
                "invalid": "Nama pengguna hanya boleh berisi huruf, angka, dan karakter @/./+/-/_.",
            }
        )
        self.fields["password1"].label = "Kata Sandi"
        self.fields["password1"].error_messages.update(
            {
                "required": "Kata sandi wajib diisi.",
            }
        )
        self.fields["password2"].label = "Konfirmasi Kata Sandi"
        self.fields["password2"].error_messages.update(
            {
                "required": "Konfirmasi kata sandi wajib diisi.",
            }
        )

    def _post_clean(self):
        super()._post_clean()
        password_errors = self._errors.get("password2")
        if not password_errors:
            return
        code_map = {
            "password_too_short": "Kata sandi terlalu pendek. Minimal harus 8 karakter.",
            "password_too_similar": "Kata sandi terlalu mirip dengan nama pengguna atau data akunmu.",
            "password_too_common": "Kata sandi ini terlalu umum dipakai. Pilih kombinasi yang lebih unik.",
            "password_entirely_numeric": "Kata sandi tidak boleh hanya terdiri dari angka.",
        }
        translated = []
        for err in password_errors.as_data():
            if err.code in code_map:
                err.message = code_map[err.code]
            translated.append(err)
        self._errors["password2"] = self.error_class(translated)


def register_view(request):
    """User registration view in Bahasa Indonesia."""
    if request.user.is_authenticated:
        return redirect("analytics:dashboard")
    if request.method == "POST":
        form = IndonesianUserCreationForm(request.POST)
        if form.is_valid():
            user = form.save()
            pref = get_user_preference(user)
            pref.onboarding_step = 1
            pref.save(update_fields=["onboarding_step"])
            login(request, user)
            messages.success(
                request,
                f"Selamat datang, {user.username}! Mari atur mata kuliah dan tugas pertamamu.",
            )
            return redirect("analytics:dashboard")
    else:
        form = IndonesianUserCreationForm()
    return render(request, "registration/register.html", {"form": form})


def _resolve_gcal_redirect_uri(request) -> str:
    """Memakai GOOGLE_REDIRECT_URI jika diatur eksplisit di .env, selain itu mengikuti host request."""
    explicit_env = os.environ.get("GOOGLE_REDIRECT_URI", "").strip()
    if explicit_env:
        return explicit_env
    return request.build_absolute_uri(reverse("core:gcal_callback"))


@login_required
def gcal_connect(request):
    force_demo = request.GET.get("mode") == "demo"
    if force_demo or not is_gcal_oauth_configured():
        connect_demo_gcal(request.user)
        if not is_gcal_oauth_configured():
            messages.success(
                request,
                "Google Calendar terhubung dalam Mode Demo (GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET belum diisi di .env). "
                "Klik 'Sync GCal Sekarang' untuk simulasi dua arah, atau atur OAuth asli lewat panduan di bawah.",
            )
        else:
            messages.success(
                request,
                "Google Calendar terhubung dalam Mode Demo. Klik 'Sync GCal Sekarang' untuk mencoba simulasi sinkronisasi.",
            )
        return redirect("brp:dashboard")

    redirect_uri = _resolve_gcal_redirect_uri(request)
    flow = build_google_oauth_flow(redirect_uri=redirect_uri)
    auth_url, state = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="true",
        prompt="consent",
    )
    request.session["gcal_oauth_state"] = state
    request.session["gcal_oauth_redirect_uri"] = redirect_uri
    code_verifier = getattr(flow, "code_verifier", None)
    if code_verifier:
        request.session["gcal_oauth_code_verifier"] = code_verifier
    return redirect(auth_url)


@login_required
def gcal_callback(request):
    if request.GET.get("error"):
        messages.error(request, "Otorisasi Google Calendar dibatalkan oleh pengguna.")
        return redirect("brp:dashboard")

    saved_state = request.session.pop("gcal_oauth_state", None)
    incoming_state = request.GET.get("state")
    if not saved_state or saved_state != incoming_state:
        messages.error(request, "State OAuth Google Calendar tidak valid. Silakan coba hubungkan ulang.")
        return redirect("brp:dashboard")

    code = request.GET.get("code")
    if not code:
        messages.error(request, "Otorisasi Google Calendar dibatalkan.")
        return redirect("brp:dashboard")

    redirect_uri = request.session.pop("gcal_oauth_redirect_uri", None) or _resolve_gcal_redirect_uri(request)
    code_verifier = request.session.pop("gcal_oauth_code_verifier", None)

    try:
        flow = build_google_oauth_flow(
            state=saved_state,
            redirect_uri=redirect_uri,
            code_verifier=code_verifier,
        )
        flow.fetch_token(code=code)
    except Exception as exc:
        messages.error(request, f"Gagal menyelesaikan otorisasi Google Calendar: {exc}")
        return redirect("brp:dashboard")

    pref = get_user_preference(request.user)
    pref.gcal_credentials_json = flow.credentials.to_json()
    pref.gcal_sync_token = ""
    pref.save(update_fields=["gcal_credentials_json", "gcal_sync_token"])

    messages.success(request, "Google Calendar berhasil terhubung!")
    return redirect("brp:dashboard")


@login_required
def gcal_sync_now(request):
    if request.method == "POST":
        try:
            res = sync_two_way_gcal(request.user)
            mode_label = " [Mode Demo]" if res.get("mode") == "demo" else ""
            messages.success(
                request,
                f"Sinkronisasi Google Calendar{mode_label} selesai "
                f"({res['pushed']} tugas dikirim, {res['pulled']} event ditarik & dipetakan ke BRP).",
            )
        except (ValueError, HttpError) as exc:
            messages.error(request, f"Gagal sinkronisasi Google Calendar: {exc}")
    return redirect("brp:dashboard")


@login_required
def gcal_disconnect(request):
    if request.method == "POST":
        pref = get_user_preference(request.user)
        pref.gcal_credentials_json = ""
        pref.gcal_sync_token = ""
        pref.save(update_fields=["gcal_credentials_json", "gcal_sync_token"])
        messages.info(request, "Koneksi Google Calendar telah diputuskan.")
    return redirect("brp:dashboard")


def _schedule_redirect():
    return redirect(f"{reverse('brp:dashboard')}?tab=sync#jadwal-kuliah")


def _parse_hhmm(raw: str):
    """Parse HH:MM or HH:MM:SS string into datetime.time, returning None on invalid input."""
    val = (raw or "").strip()
    if not val:
        return None
    parts = val.split(":")
    if len(parts) not in (2, 3):
        return None
    try:
        hour = int(parts[0])
        minute = int(parts[1])
        return time(hour=hour, minute=minute)
    except (TypeError, ValueError):
        return None


@login_required
@require_POST
def add_class_block(request):
    course_name = (request.POST.get("course_name") or "").strip()
    day_raw = (request.POST.get("day_of_week") or "").strip()
    start_time = _parse_hhmm(request.POST.get("start_time"))
    end_time = _parse_hhmm(request.POST.get("end_time"))

    if not course_name:
        messages.error(request, "Nama mata kuliah atau jadwal rutin wajib diisi.")
        return _schedule_redirect()

    try:
        day_of_week = int(day_raw)
    except (TypeError, ValueError):
        day_of_week = -1

    if day_of_week not in WEEKDAY_MAP:
        messages.error(request, "Pilih hari kuliah yang valid (Senin–Minggu).")
        return _schedule_redirect()

    if start_time is None or end_time is None:
        messages.error(request, "Format jam harus valid (JJ:MM, contoh 08:00).")
        return _schedule_redirect()

    if end_time <= start_time:
        messages.error(request, "Jam selesai harus lebih akhir daripada jam mulai.")
        return _schedule_redirect()

    WeeklyClassBlock.objects.create(
        user=request.user,
        course_name=course_name[:100],
        day_of_week=day_of_week,
        start_time=start_time,
        end_time=end_time,
    )
    messages.success(
        request,
        f"Jadwal '{course_name[:100]}' ({WEEKDAY_MAP[day_of_week]}, "
        f"{start_time.strftime('%H:%M')}–{end_time.strftime('%H:%M')}) ditambahkan.",
    )
    return _schedule_redirect()


@login_required
@require_POST
def delete_class_block(request, pk):
    block = get_object_or_404(WeeklyClassBlock, pk=pk, user=request.user)
    label = f"{block.course_name} ({WEEKDAY_MAP.get(block.day_of_week, '')})"
    block.delete()
    messages.info(request, f"Jadwal '{label}' dihapus.")
    return _schedule_redirect()


@login_required
@require_POST
def seed_sample_class_blocks(request):
    sample_blocks = [
        (0, "Dasar-Dasar Pemrograman 1", time(8, 0), time(9, 40)),
        (1, "Matematika Diskret 1", time(10, 0), time(11, 40)),
        (2, "Dasar-Dasar Pemrograman 1 (Lab)", time(13, 0), time(14, 40)),
        (3, "Kalkulus 1", time(8, 0), time(9, 40)),
        (4, "Pengantar Sistem Digital", time(13, 0), time(14, 40)),
    ]
    created_count = 0
    for day, name, start_t, end_t in sample_blocks:
        _, created = WeeklyClassBlock.objects.get_or_create(
            user=request.user,
            course_name=name,
            day_of_week=day,
            start_time=start_t,
            end_time=end_t,
        )
        if created:
            created_count += 1
    if created_count:
        messages.success(
            request,
            f"{created_count} contoh jadwal kuliah rutin ditambahkan. Rekomendasi waktu kini memakai jadwal aslimu.",
        )
    else:
        messages.info(request, "Contoh jadwal kuliah rutin sudah tersimpan.")
    return _schedule_redirect()


@login_required
@require_POST
def update_onboarding(request):
    """Persist onboarding tutorial step, dismissal, completion, or replay reset."""
    if request.content_type and "application/json" in request.content_type:
        try:
            parsed = json.loads(request.body.decode("utf-8") or "{}")
            payload = parsed if isinstance(parsed, dict) else {}
        except (ValueError, UnicodeDecodeError):
            payload = {}
    else:
        payload = request.POST

    action = str(payload.get("action") or "").strip().lower()
    raw_step = payload.get("step")

    pref = get_user_preference(request.user)

    if action in {"complete", "dismiss"}:
        pref.onboarding_step = 99
    elif action == "reset":
        pref.onboarding_step = 1
    elif raw_step is not None and str(raw_step).strip() != "":
        try:
            step_num = int(raw_step)
        except (TypeError, ValueError):
            step_num = 1
        pref.onboarding_step = max(1, min(5, step_num))
    else:
        pref.onboarding_step = 99

    pref.save(update_fields=["onboarding_step"])

    wants_json = (
        "application/json" in (request.content_type or "")
        or "application/json" in request.headers.get("Accept", "")
        or request.headers.get("X-Requested-With") == "XMLHttpRequest"
    )
    if wants_json:
        return JsonResponse(
            {
                "ok": True,
                "onboarding_step": pref.onboarding_step,
                "completed": pref.onboarding_step >= 99,
            }
        )

    next_url = str(payload.get("next") or "").strip()
    if not next_url or not url_has_allowed_host_and_scheme(
        next_url, allowed_hosts={request.get_host()}
    ):
        next_url = reverse("analytics:dashboard")
    return redirect(next_url)

