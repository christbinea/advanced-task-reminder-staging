from datetime import datetime, timezone as dt_timezone
from unittest.mock import MagicMock, patch

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.urls import reverse
from googleapiclient.errors import HttpError

from core.models import UserPreference
from core.services.gcal_sync import pull_events_from_gcal, push_task_to_gcal
from tasks.models import Task


class GoogleCalendarSyncTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="gcal_user", password="password123")
        self.pref = UserPreference.objects.create(
            user=self.user,
            gcal_credentials_json=(
                '{"token": "fake-token", "refresh_token": "fake-refresh", '
                '"client_id": "id", "client_secret": "sec"}'
            ),
        )
        self.task = Task.objects.create(
            user=self.user,
            title="TP 2 DDP 1",
            deadline=datetime(2026, 12, 10, 16, 55, tzinfo=dt_timezone.utc),
        )
        self.client = Client()
        self.client.login(username="gcal_user", password="password123")

    @patch("core.views.build_google_oauth_flow")
    def test_oauth_callback_saves_credentials(self, mock_flow_builder):
        mock_flow = MagicMock()
        mock_flow.credentials.to_json.return_value = '{"token": "new-oauth-token"}'
        mock_flow_builder.return_value = mock_flow

        session = self.client.session
        session["gcal_oauth_state"] = "valid-state-123"
        session.save()

        response = self.client.get(
            reverse("core:gcal_callback"),
            {"state": "valid-state-123", "code": "auth-code-xyz"},
        )
        self.assertEqual(response.status_code, 302)
        self.pref.refresh_from_db()
        self.assertEqual(self.pref.gcal_credentials_json, '{"token": "new-oauth-token"}')

    @patch("core.services.gcal_sync.Credentials.from_authorized_user_info")
    @patch("core.services.gcal_sync.build")
    def test_push_task_to_gcal_sets_event_id(self, mock_build, mock_creds):
        mock_creds.return_value = MagicMock(expired=False)
        mock_service = MagicMock()
        mock_service.events.return_value.insert.return_value.execute.return_value = {
            "id": "gcal-evt-999"
        }
        mock_build.return_value = mock_service

        event_id = push_task_to_gcal(self.task)
        self.task.refresh_from_db()

        self.assertEqual(event_id, "gcal-evt-999")
        self.assertEqual(self.task.gcal_event_id, "gcal-evt-999")

    @patch("core.services.gcal_sync.Credentials.from_authorized_user_info")
    @patch("core.services.gcal_sync.build")
    def test_pull_events_from_gcal_upserts_without_duplicates(self, mock_build, mock_creds):
        mock_creds.return_value = MagicMock(expired=False)
        mock_service = MagicMock()
        mock_service.events.return_value.list.return_value.execute.return_value = {
            "items": [
                {
                    "id": "gcal-incoming-1",
                    "summary": "Belajar UAS Kalkulus",
                    "end": {"dateTime": "2026-12-12T20:00:00+07:00"},
                }
            ],
            "nextSyncToken": "token-abc-123",
        }
        mock_build.return_value = mock_service

        res1 = pull_events_from_gcal(self.user)
        self.assertEqual(res1["pulled"], 1)
        self.assertEqual(
            Task.objects.filter(user=self.user, gcal_event_id="gcal-incoming-1").count(), 1
        )

        # Pull ulang dengan event ID sama tidak boleh membuat duplikat
        pull_events_from_gcal(self.user)
        self.assertEqual(
            Task.objects.filter(user=self.user, gcal_event_id="gcal-incoming-1").count(), 1
        )
        self.pref.refresh_from_db()
        self.assertEqual(self.pref.gcal_sync_token, "token-abc-123")

    @patch("core.services.gcal_sync.Credentials.from_authorized_user_info")
    @patch("core.services.gcal_sync.build")
    def test_pull_events_resets_sync_token_on_410_gone(self, mock_build, mock_creds):
        mock_creds.return_value = MagicMock(expired=False)
        self.pref.gcal_sync_token = "expired-token"
        self.pref.save(update_fields=["gcal_sync_token"])

        mock_resp = MagicMock()
        mock_resp.status = 410
        http_410 = HttpError(resp=mock_resp, content=b"Sync token expired")

        mock_service = MagicMock()
        mock_service.events.return_value.list.return_value.execute.side_effect = [
            http_410,
            {"items": [], "nextSyncToken": "fresh-token-456"},
        ]
        mock_build.return_value = mock_service

        res = pull_events_from_gcal(self.user)
        self.assertEqual(res["pulled"], 0)
        self.pref.refresh_from_db()
        self.assertEqual(self.pref.gcal_sync_token, "fresh-token-456")