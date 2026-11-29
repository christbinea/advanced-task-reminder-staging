from django.test import TestCase, Client
from django.urls import reverse
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile

from brp.models import Course, GradingComponent
from tasks.models import Task
from core.services.scele_sync import parse_ics_events, sync_ics_content_for_user


SAMPLE_ICS = """BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Moodle Pty Ltd//NONSGML Moodle Version 2024//EN
BEGIN:VEVENT
UID:12345@scele.cs.ui.ac.id
SUMMARY:Tugas Pemrograman 1 - Python Dasar
DESCRIPTION:Kumpulkan via SCELE sebelum tenggat waktu.
CATEGORIES:CSGE601020 - Dasar-Dasar Pemrograman 1
DTSTART:20261205T165500Z
DTEND:20261205T165500Z
END:VEVENT
BEGIN:VEVENT
UID:67890@scele.cs.ui.ac.id
SUMMARY:Kuis 1 Logika
CATEGORIES:CSGE601020
DTSTART:20261210T030000Z
DTEND:20261210T040000Z
END:VEVENT
END:VCALENDAR
"""


class SceleIcsSyncTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="mhs_ui", password="password123")
        self.course = Course.objects.create(
            user=self.user,
            code="CSGE601020",
            name="Dasar-Dasar Pemrograman 1",
            sks=4,
            semester="Gasal 2026/2027",
        )
        self.comp_tp = GradingComponent.objects.create(
            course=self.course,
            name="Tugas Pemrograman",
            category="TP",
            weight_percentage=24.0,
            item_count=4,
        )
        self.client = Client()
        self.client.login(username="mhs_ui", password="password123")

    def test_parse_ics_events_converts_utc_to_jakarta(self):
        events = parse_ics_events(SAMPLE_ICS)
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["uid"], "12345@scele.cs.ui.ac.id")
        # 16:55 UTC == 23:55 WIB (Asia/Jakarta, UTC+7)
        self.assertEqual(events[0]["deadline"].hour, 23)
        self.assertEqual(events[0]["deadline"].minute, 55)

    def test_sync_ics_maps_course_and_avoids_duplicates(self):
        res1 = sync_ics_content_for_user(self.user, SAMPLE_ICS)
        self.assertEqual(res1["created"], 2)
        self.assertEqual(res1["updated"], 0)
        self.assertEqual(Task.objects.filter(user=self.user).count(), 2)

        task_tp = Task.objects.get(external_uid="12345@scele.cs.ui.ac.id")
        self.assertEqual(task_tp.course, self.course)
        self.assertEqual(task_tp.grading_component, self.comp_tp)
        self.assertAlmostEqual(task_tp.estimated_weight, 6.0)

        # Sync ulang dengan UID sama harus meng-update, bukan menambah duplikat
        res2 = sync_ics_content_for_user(self.user, SAMPLE_ICS)
        self.assertEqual(res2["created"], 0)
        self.assertEqual(res2["updated"], 2)
        self.assertEqual(Task.objects.filter(user=self.user).count(), 2)

    def test_sync_scele_view_with_uploaded_ics_file(self):
        ics_file = SimpleUploadedFile(
            "scele_export.ics",
            SAMPLE_ICS.encode("utf-8"),
            content_type="text/calendar",
        )
        response = self.client.post(reverse("brp:sync_scele"), {"ics_file": ics_file})
        self.assertEqual(response.status_code, 302)
        self.assertEqual(Task.objects.filter(user=self.user).count(), 2)