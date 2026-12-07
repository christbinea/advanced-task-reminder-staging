from datetime import date, datetime, time, timedelta
from decimal import Decimal
import re
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from analytics import services as analytics_services
from brp.models import Course, GradingComponent
from core.models import WeeklyClassBlock
from tasks.models import Checkpoint, Reminder, Task
from tasks.services.notifier import active_due_reminders_qs
from tasks.templatetags.task_ux import (
    id_date,
    id_day_date,
    id_short_date,
    id_short_datetime,
)

User = get_user_model()


class WeeklyClassBlockCrudTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="sched_user", password="Password123!")
        self.other = User.objects.create_user(username="other_sched", password="Password123!")
        self.client.force_login(self.user)

    def test_add_sample_and_delete_class_blocks(self):
        resp = self.client.post(
            reverse("core:add_class_block"),
            {
                "course_name": "DDP 1",
                "day_of_week": "0",
                "start_time": "08:00",
                "end_time": "09:40",
            },
            follow=False,
        )
        self.assertEqual(resp.status_code, 302)
        self.assertIn("tab=sync#jadwal-kuliah", resp["Location"])
        block = WeeklyClassBlock.objects.get(user=self.user)
        self.assertEqual(block.course_name, "DDP 1")
        self.assertEqual(block.day_of_week, 0)

        sync_page = self.client.get(reverse("brp:dashboard"), {"tab": "sync"})
        self.assertContains(sync_page, "DDP 1")
        self.assertContains(sync_page, "08:00–09:40 WIB")
        self.assertContains(sync_page, "1 Blok Aktif")

        # Cross-user delete must return 404
        self.client.force_login(self.other)
        forbidden = self.client.post(reverse("core:delete_class_block", args=[block.pk]))
        self.assertEqual(forbidden.status_code, 404)
        self.assertTrue(WeeklyClassBlock.objects.filter(pk=block.pk).exists())

        # Owner can delete
        self.client.force_login(self.user)
        deleted = self.client.post(reverse("core:delete_class_block", args=[block.pk]))
        self.assertEqual(deleted.status_code, 302)
        self.assertFalse(WeeklyClassBlock.objects.filter(pk=block.pk).exists())

    def test_add_class_block_validation_rejects_bad_inputs(self):
        # Empty name
        self.client.post(
            reverse("core:add_class_block"),
            {"course_name": "   ", "day_of_week": "1", "start_time": "08:00", "end_time": "10:00"},
        )
        # Invalid weekday
        self.client.post(
            reverse("core:add_class_block"),
            {"course_name": "Alin", "day_of_week": "9", "start_time": "08:00", "end_time": "10:00"},
        )
        # End <= start
        self.client.post(
            reverse("core:add_class_block"),
            {"course_name": "Alin", "day_of_week": "2", "start_time": "10:00", "end_time": "09:00"},
        )
        self.assertEqual(WeeklyClassBlock.objects.filter(user=self.user).count(), 0)

    def test_seed_sample_schedule_is_idempotent_and_flips_dashboard_flag(self):
        Task.objects.create(
            user=self.user,
            title="Tugas Analisis",
            category="TP",
            weight_percentage=Decimal("10.0"),
            deadline=timezone.now() + timedelta(days=3),
            estimated_minutes=120,
        )
        dash_before = self.client.get(reverse("analytics:dashboard"))
        self.assertTrue(dash_before.context["using_sample_schedule"])

        self.client.post(reverse("core:seed_sample_schedule"))
        first_count = WeeklyClassBlock.objects.filter(user=self.user).count()
        self.assertGreaterEqual(first_count, 4)

        # Second click must not duplicate blocks
        self.client.post(reverse("core:seed_sample_schedule"))
        self.assertEqual(WeeklyClassBlock.objects.filter(user=self.user).count(), first_count)

        dash_after = self.client.get(reverse("analytics:dashboard"))
        self.assertFalse(dash_after.context["using_sample_schedule"])


class OnboardingAndNavPolishTests(TestCase):
    def test_register_redirects_to_dashboard_with_welcome_flash_and_calm_onboarding(self):
        resp = self.client.post(
            reverse("register"),
            {
                "username": "mhs_baru",
                "password1": "FasilkomUI2026!",
                "password2": "FasilkomUI2026!",
            },
            follow=True,
        )
        self.assertRedirects(resp, reverse("analytics:dashboard"))
        self.assertContains(resp, "Selamat datang, mhs_baru!")
        self.assertContains(resp, "Belum ada tugas")
        self.assertContains(resp, "Muat Preset Sem 1 Fasilkom")
        self.assertContains(resp, "LANGKAH 01")
        self.assertContains(resp, "LANGKAH 02")
        self.assertNotContains(resp, '<canvas id="workload"')
        self.assertNotContains(resp, "BEBAN MINGGUAN AMAN")

        # Loading preset updates course_count on empty dashboard
        self.client.post(reverse("brp:load_preset"))
        dash = self.client.get(reverse("analytics:dashboard"))
        self.assertGreater(dash.context["course_count"], 0)
        self.assertNotContains(dash, "Muat Preset Sem 1 Fasilkom")
        self.assertContains(dash, "Kelola Matkul &amp; BRP")

    def test_analytics_task_detail_highlights_tugas_nav_not_hari_ini(self):
        user = User.objects.create_user(username="nav_user", password="Password123!")
        task = Task.objects.create(
            user=user,
            title="Makalah Etika",
            category="OTHER",
            deadline=timezone.now() + timedelta(days=5),
            estimated_minutes=90,
        )
        self.client.force_login(user)
        resp = self.client.get(reverse("analytics:task_detail", args=[task.pk]))
        self.assertEqual(resp.status_code, 200)
        html = resp.content.decode()
        self.assertRegex(
            html,
            r'href="' + re.escape(reverse("tasks:task_list")) + r'"[^>]*aria-current="page"',
        )
        self.assertNotRegex(
            html,
            r'href="' + re.escape(reverse("analytics:dashboard")) + r'"[^>]*aria-current="page"',
        )


class QuickDoneOneShotUndoTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="undo_user", password="Password123!")
        self.task = Task.objects.create(
            user=self.user,
            title="TP 2 Python",
            category="TP",
            deadline=timezone.now() + timedelta(days=3),
            estimated_minutes=120,
        )
        self.client.force_login(self.user)

    def test_quick_done_undo_survives_poll_then_consumes_once_and_reopens(self):
        quick_url = reverse("tasks:task_quick_done", args=[self.task.pk])
        list_url = reverse("tasks:task_list")

        post_resp = self.client.post(quick_url, {"next": list_url}, follow=False)
        self.assertEqual(post_resp.status_code, 302)
        self.task.refresh_from_db()
        self.assertEqual(self.task.status, "DONE")

        # Background polling must NOT consume the one-shot undo payload
        poll_resp = self.client.get(reverse("alerts:poll"), HTTP_ACCEPT="application/json")
        self.assertEqual(poll_resp.status_code, 200)
        self.assertIn("atr_undo_done_task", self.client.session)

        # Next normal HTML page render shows Urungkan once and pops it
        first_get = self.client.get(list_url)
        self.assertContains(first_get, "Urungkan")
        self.assertNotIn("atr_undo_done_task", self.client.session)

        # Refreshing no longer shows Urungkan
        second_get = self.client.get(list_url)
        self.assertNotContains(second_get, "Urungkan")

        # Submitting Urungkan reopens the task
        reopen_resp = self.client.post(quick_url, {"next": list_url}, follow=False)
        self.assertEqual(reopen_resp.status_code, 302)
        self.task.refresh_from_db()
        self.assertNotEqual(self.task.status, "DONE")
        self.assertIsNone(self.task.completed_at)


class SeedDemoAndReminderSyncTests(TestCase):
    def test_seed_demo_course_code_brp_weights_staggered_checkpoints_and_due_alerts(self):
        call_command("seed_demo", username="demo_v5", password="Password123!")
        user = User.objects.get(username="demo_v5")

        self.assertFalse(Course.objects.filter(user=user, code="CSGE601012").exists())
        sisdig = Course.objects.get(user=user, code="CSCM601150")
        self.assertEqual(sisdig.name, "Pengantar Sistem Digital")

        for course in Course.objects.filter(user=user):
            total_w = float(sum(c.weight_percentage for c in course.components.all()))
            self.assertAlmostEqual(total_w, 100.0, places=1)

        tasks = list(Task.objects.filter(user=user).prefetch_related("checkpoints"))
        self.assertGreaterEqual(len(tasks), 5)
        for task in tasks:
            self.assertIsNotNone(task.component)
            deadlines = [cp.target_deadline for cp in task.checkpoints.order_by("order")]
            self.assertEqual(len(deadlines), len(set(deadlines)))
            self.assertEqual(deadlines, sorted(deadlines))

        self.assertTrue(active_due_reminders_qs(user).exists())

    def test_trigger_process_reminders_syncs_missing_task_reminders(self):
        user = User.objects.create_user(username="sync_rem", password="Password123!")
        task = Task.objects.create(
            user=user,
            title="Kuis Mendesak",
            category="QUIZ",
            deadline=timezone.now() + timedelta(hours=2),
            estimated_minutes=60,
        )
        Reminder.objects.filter(task=task).delete()
        self.assertEqual(Reminder.objects.filter(task=task).count(), 0)

        self.client.force_login(user)
        resp = self.client.post(reverse("alerts:process_now"), follow=False)
        self.assertEqual(resp.status_code, 302)
        self.assertGreater(Reminder.objects.filter(task=task).count(), 0)
        self.assertTrue(active_due_reminders_qs(user).exists())


class IndonesianDateLocalizationTests(TestCase):
    def test_indonesian_date_filters_and_workload_labels(self):
        jkt = ZoneInfo("Asia/Jakarta")
        dt_dec = datetime(2026, 12, 6, 14, 30, tzinfo=jkt)  # Sunday
        dt_may = datetime(2026, 5, 11, 9, 5, tzinfo=jkt)   # Monday
        dt_aug = datetime(2026, 8, 17, 10, 0, tzinfo=jkt)
        dt_oct = datetime(2026, 10, 1, 8, 0, tzinfo=jkt)

        self.assertEqual(id_date(dt_dec), "06 Des 2026, 14:30")
        self.assertEqual(id_day_date(dt_dec), "Min, 06 Des")
        self.assertEqual(id_short_datetime(dt_may), "11 Mei, 09:05")
        self.assertEqual(id_short_date(dt_aug), "17 Agu")
        self.assertEqual(id_short_date(dt_oct), "01 Okt")

        labels, hours = analytics_services.workload_by_day([], date(2026, 5, 1), days=2)
        self.assertEqual(labels, ["01 Mei", "02 Mei"])
        self.assertEqual(hours, [0, 0])
