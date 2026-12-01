from django.conf import settings
from django.contrib import messages
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import UserCreationForm
from django.shortcuts import redirect, render
from googleapiclient.errors import HttpError

from core.services.gcal_sync import (
    build_google_oauth_flow,
    get_user_preference,
    sync_two_way_gcal,
)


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
        return redirect("tasks:task_list")
    if request.method == "POST":
        form = IndonesianUserCreationForm(request.POST)
        if form.is_valid():
            user = form.save()
            login(request, user)
            return redirect("tasks:task_list")
    else:
        form = IndonesianUserCreationForm()
    return render(request, "registration/register.html", {"form": form})


@login_required
def gcal_connect(request):
    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        messages.error(
            request,
            "GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET belum diatur di file .env.",
        )
        return redirect("brp:dashboard")

    flow = build_google_oauth_flow()
    auth_url, state = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="true",
        prompt="consent",
    )
    request.session["gcal_oauth_state"] = state
    return redirect(auth_url)


@login_required
def gcal_callback(request):
    saved_state = request.session.get("gcal_oauth_state")
    incoming_state = request.GET.get("state")
    if not saved_state or saved_state != incoming_state:
        messages.error(request, "State OAuth Google Calendar tidak valid.")
        return redirect("brp:dashboard")

    code = request.GET.get("code")
    if not code:
        messages.error(request, "Otorisasi Google Calendar dibatalkan.")
        return redirect("brp:dashboard")

    flow = build_google_oauth_flow(state=saved_state)
    flow.fetch_token(code=code)
    pref = get_user_preference(request.user)
    pref.gcal_credentials_json = flow.credentials.to_json()
    pref.save(update_fields=["gcal_credentials_json"])

    messages.success(request, "Google Calendar berhasil terhubung!")
    return redirect("brp:dashboard")


@login_required
def gcal_sync_now(request):
    if request.method == "POST":
        try:
            res = sync_two_way_gcal(request.user)
            messages.success(
                request,
                f"Sinkronisasi Google Calendar selesai ({res['pushed']} tugas dikirim, {res['pulled']} event ditarik).",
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
