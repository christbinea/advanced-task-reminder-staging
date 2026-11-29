from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect
from googleapiclient.errors import HttpError

from core.services.gcal_sync import (
    build_google_oauth_flow,
    get_user_preference,
    sync_two_way_gcal,
)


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