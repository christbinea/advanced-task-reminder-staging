import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from django.conf import settings
from django.utils import timezone
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

from core.models import UserPreference
from tasks.models import Task

JAKARTA_TZ = ZoneInfo("Asia/Jakarta")
GCAL_SCOPES = ["https://www.googleapis.com/auth/calendar.events"]


def get_user_preference(user) -> UserPreference:
    pref, _ = UserPreference.objects.get_or_create(user=user)
    return pref


def build_google_oauth_flow(state: str | None = None) -> Flow:
    redirect_uri = getattr(
        settings,
        "GOOGLE_REDIRECT_URI",
        "http://127.0.0.1:8000/integrations/gcal/callback/",
    )
    client_config = {
        "web": {
            "client_id": getattr(settings, "GOOGLE_CLIENT_ID", ""),
            "client_secret": getattr(settings, "GOOGLE_CLIENT_SECRET", ""),
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": [redirect_uri],
        }
    }
    flow = Flow.from_client_config(client_config, scopes=GCAL_SCOPES, state=state)
    flow.redirect_uri = redirect_uri
    return flow


def get_gcal_service(user):
    pref = get_user_preference(user)
    if not pref.gcal_credentials_json:
        raise ValueError("Akun Google Calendar belum terhubung.")

    info = json.loads(pref.gcal_credentials_json)
    creds = Credentials.from_authorized_user_info(info, GCAL_SCOPES)
    if creds and creds.expired and creds.refresh_token:
        creds.refresh(Request())
        pref.gcal_credentials_json = creds.to_json()
        pref.save(update_fields=["gcal_credentials_json"])

    return build("calendar", "v3", credentials=creds)


def push_task_to_gcal(task: Task) -> str:
    """Mengirim atau memperbarui deadline Task ke Google Calendar user."""
    service = get_gcal_service(task.user)
    pref = get_user_preference(task.user)

    end_dt = timezone.localtime(task.deadline, JAKARTA_TZ)
    start_dt = end_dt - timedelta(hours=1)
    course_prefix = f"[{task.course.code}] " if task.course else ""

    event_body = {
        "summary": f"{course_prefix}{task.title}",
        "description": task.description or "Deadline tugas dari Advanced Task Reminder (ATR).",
        "start": {"dateTime": start_dt.isoformat(), "timeZone": "Asia/Jakarta"},
        "end": {"dateTime": end_dt.isoformat(), "timeZone": "Asia/Jakarta"},
    }

    if task.gcal_event_id:
        updated = (
            service.events()
            .patch(
                calendarId=pref.gcal_calendar_id,
                eventId=task.gcal_event_id,
                body=event_body,
            )
            .execute()
        )
        return updated["id"]

    created = (
        service.events()
        .insert(calendarId=pref.gcal_calendar_id, body=event_body)
        .execute()
    )
    task.gcal_event_id = created["id"]
    task.save(update_fields=["gcal_event_id"])
    return created["id"]


def pull_events_from_gcal(user) -> dict:
    """Menarik perubahan event dari Google Calendar ke model Task menggunakan syncToken."""
    service = get_gcal_service(user)
    pref = get_user_preference(user)

    kwargs = {"calendarId": pref.gcal_calendar_id, "singleEvents": True}
    if pref.gcal_sync_token:
        kwargs["syncToken"] = pref.gcal_sync_token
    else:
        kwargs["timeMin"] = timezone.now().isoformat()

    try:
        response = service.events().list(**kwargs).execute()
    except HttpError as exc:
        if getattr(exc.resp, "status", None) == 410:
            pref.gcal_sync_token = ""
            pref.save(update_fields=["gcal_sync_token"])
            response = (
                service.events()
                .list(
                    calendarId=pref.gcal_calendar_id,
                    singleEvents=True,
                    timeMin=timezone.now().isoformat(),
                )
                .execute()
            )
        else:
            raise

    synced_count = 0
    for item in response.get("items", []):
        if item.get("status") == "cancelled":
            continue
        event_id = item.get("id")
        summary = item.get("summary", "").strip()
        end_info = item.get("end", {})
        raw_end = end_info.get("dateTime") or end_info.get("date")
        if not event_id or not summary or not raw_end:
            continue

        if "T" in raw_end:
            deadline = datetime.fromisoformat(raw_end)
            if timezone.is_naive(deadline):
                deadline = timezone.make_aware(deadline, JAKARTA_TZ)
        else:
            dt_date = datetime.strptime(raw_end[:10], "%Y-%m-%d").replace(hour=23, minute=55)
            deadline = timezone.make_aware(dt_date, JAKARTA_TZ)

        Task.objects.update_or_create(
            user=user,
            gcal_event_id=event_id,
            defaults={
                "title": summary,
                "description": item.get("description", ""),
                "deadline": deadline,
                "source": "GCAL",
            },
        )
        synced_count += 1

    if response.get("nextSyncToken"):
        pref.gcal_sync_token = response["nextSyncToken"]
    pref.gcal_last_synced_at = timezone.now()
    pref.save(update_fields=["gcal_sync_token", "gcal_last_synced_at"])

    return {"pulled": synced_count}


def sync_two_way_gcal(user) -> dict:
    """Menjalankan sinkronisasi dua arah: push task aktif ke GCal dan pull perubahan GCal."""
    pushed = 0
    active_tasks = Task.objects.filter(user=user, is_completed=False).select_related("course")
    for task in active_tasks:
        push_task_to_gcal(task)
        pushed += 1

    pull_res = pull_events_from_gcal(user)
    return {"pushed": pushed, "pulled": pull_res["pulled"]}