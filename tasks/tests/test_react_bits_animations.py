from datetime import timedelta
from decimal import Decimal
from pathlib import Path
import re
import shutil
import subprocess

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.urls import reverse
from django.utils import timezone

from brp.models import Course, GradingComponent
from tasks.models import Checkpoint, Reminder, Task
from tasks.tests.base import FastTestCase

User = get_user_model()
BASE_DIR = Path(settings.BASE_DIR)

ALLOWED_DATA_RB_ATTRS = {
    # Background engine + options (react-bits-bg.js)
    "data-rb-dotgrid",
    "data-rb-dot-gap",
    "data-rb-dot-color",
    "data-rb-dot-active",
    "data-rb-dot-size",
    "data-rb-dot-proximity",
    "data-rb-noise",
    "data-rb-noise-opacity",
    "data-rb-noise-fps",
    "data-rb-magnet-lines",
    "data-rb-rows",
    "data-rb-cols",
    "data-rb-color",
    "data-rb-accent-color",
    "data-rb-mode",
    "data-rb-waves",
    "data-rb-wave-state",
    "data-rb-electric-border",
    "data-rb-electric-color",
    "data-rb-electric-active",
    # Core engine + options (react-bits-core.js + react-bits.css)
    "data-rb-split",
    "data-rb-split-mode",
    "data-rb-decrypt",
    "data-rb-decrypt-hover",
    "data-rb-blur",
    "data-rb-countup",
    "data-rb-target",
    "data-rb-shiny",
    "data-rb-reveal",
    "data-rb-delay",
    "data-rb-distance",
    "data-rb-direction",
    "data-rb-stagger",
    "data-rb-stagger-step",
    "data-rb-magnet",
    "data-rb-magnet-strength",
    "data-rb-glare",
    "data-rb-spotlight",
    "data-rb-spotlight-color",
    "data-rb-tilt",
    "data-rb-tilt-max",
    "data-rb-crosshair",
    "data-rb-crosshair-color",
    "data-rb-pill-nav",
    "data-rb-rubber-segment",
    "data-rb-dock",
    "data-rb-slosh-bar",
    "data-rb-spring-check",
    "data-rb-bell-badge",
    "data-rb-swipe-toast",
    # Runtime guard checked by ux.js / notifications.js
    "data-rb-mounted",
}


class ReactBitsAssetAndContractTests(FastTestCase):
    def test_engine_files_exist_with_reduced_motion_and_api(self):
        css_path = BASE_DIR / "static/css/react-bits.css"
        core_path = BASE_DIR / "static/js/react-bits-core.js"
        bg_path = BASE_DIR / "static/js/react-bits-bg.js"

        self.assertTrue(css_path.is_file(), "static/css/react-bits.css must exist")
        self.assertTrue(core_path.is_file(), "static/js/react-bits-core.js must exist")
        self.assertTrue(bg_path.is_file(), "static/js/react-bits-bg.js must exist")

        css_text = css_path.read_text(encoding="utf-8")
        self.assertIn("@media (prefers-reduced-motion: reduce)", css_text)
        for cls in (
            "rb-split-piece",
            "rb-blur-piece",
            "rb-reveal-init",
            "rb-glare-layer",
            "rb-spotlight",
            "rb-pill-indicator",
            "rb-rubber-thumb",
            "rb-slosh-fill",
            "rb-spring-check",
            "rb-bell-badge",
            "rb-swipe-toast",
        ):
            self.assertIn(cls, css_text)

        core_text = core_path.read_text(encoding="utf-8")
        self.assertIn("prefers-reduced-motion: reduce", core_text)
        self.assertIn("window.ATRBits", core_text)
        self.assertIn("htmx:afterSwap", core_text)
        self.assertIn("htmx:afterSettle", core_text)
        for attr in (
            "data-rb-split",
            "data-rb-decrypt",
            "data-rb-blur",
            "data-rb-countup",
            "data-rb-shiny",
            "data-rb-reveal",
            "data-rb-stagger",
            "data-rb-magnet",
            "data-rb-glare",
            "data-rb-spotlight",
            "data-rb-tilt",
            "data-rb-crosshair",
            "data-rb-pill-nav",
            "data-rb-rubber-segment",
            "data-rb-dock",
            "data-rb-slosh-bar",
            "data-rb-spring-check",
            "data-rb-bell-badge",
            "data-rb-swipe-toast",
        ):
            self.assertIn(attr, core_text, f"react-bits-core.js missing handler for {attr}")

        bg_text = bg_path.read_text(encoding="utf-8")
        self.assertIn("prefers-reduced-motion: reduce", bg_text)
        self.assertIn("document.hidden", bg_text)
        for attr in (
            "data-rb-dotgrid",
            "data-rb-noise",
            "data-rb-magnet-lines",
            "data-rb-waves",
            "data-rb-electric-border",
        ):
            self.assertIn(attr, bg_text, f"react-bits-bg.js missing handler for {attr}")

    def test_node_syntax_check_passes_for_all_js_files(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary not available in test environment")

        js_files = [
            "static/js/react-bits-core.js",
            "static/js/react-bits-bg.js",
            "static/js/pomodoro.js",
            "static/js/ux.js",
            "static/js/notifications.js",
        ]
        for rel in js_files:
            path = BASE_DIR / rel
            self.assertTrue(path.is_file(), f"Missing JS file: {rel}")
            proc = subprocess.run(
                [node_bin, "--check", str(path)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(
                proc.returncode,
                0,
                f"node --check failed for {rel}: {proc.stderr or proc.stdout}",
            )

    def test_template_data_rb_contract_has_no_orphans_or_nested_split_tags(self):
        template_dirs = [
            BASE_DIR / "templates",
            BASE_DIR / "tasks/templates",
            BASE_DIR / "analytics/templates",
            BASE_DIR / "brp/templates",
        ]
        html_files = []
        for root in template_dirs:
            if root.exists():
                html_files.extend(sorted(root.rglob("*.html")))

        self.assertGreater(len(html_files), 0)

        for html_file in html_files:
            text = html_file.read_text(encoding="utf-8")
            for match in re.finditer(r"data-rb-[a-z0-9-]+", text):
                attr = match.group(0)
                self.assertIn(
                    attr,
                    ALLOWED_DATA_RB_ATTRS,
                    f"Unknown/orphan {attr} in {html_file.relative_to(BASE_DIR)}",
                )

            for match in re.finditer(
                r"<([a-zA-Z0-9]+)([^>]*data-rb-(?:split|countup)[^>]*)>(.*?)</\1>",
                text,
                re.S,
            ):
                _tag, _attrs, inner = match.groups()
                self.assertFalse(
                    re.search(r"<[a-zA-Z]", inner),
                    f"Nested HTML tag inside data-rb-split/countup in {html_file.relative_to(BASE_DIR)}: {inner!r}",
                )

        for rel in ("static/js/pomodoro.js", "static/js/ux.js", "static/js/notifications.js"):
            js_text = (BASE_DIR / rel).read_text(encoding="utf-8")
            for match in re.finditer(r"data-rb-[a-z0-9-]+", js_text):
                attr = match.group(0)
                self.assertIn(attr, ALLOWED_DATA_RB_ATTRS, f"Unknown {attr} in {rel}")


class ReactBitsPageRenderTests(FastTestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="rb_student", password="Password123!")
        self.empty_user = User.objects.create_user(username="rb_empty", password="Password123!")
        call_command("seed_demo", username="rb_student", password="Password123!")
        self.task = Task.objects.filter(user=self.user).order_by("-priority_score").first()
        self.checkpoint = self.task.checkpoints.order_by("order").first()

        # Ensure a completed task exists for task_history KPI & archive row coverage
        self.done_task = Task.objects.create(
            user=self.user,
            course=self.task.course,
            title="Lab Selesai React Bits",
            category="LAB",
            weight_percentage=Decimal("5.0"),
            deadline=timezone.now() - timedelta(days=1),
            estimated_minutes=60,
            actual_minutes=50,
            status="DONE",
            completed_at=timezone.now() - timedelta(hours=4),
        )

        # Ensure an L3 active reminder and snoozed/done reminders exist for inbox coverage
        now = timezone.now()
        Reminder.objects.create(
            user=self.user,
            task=self.task,
            checkpoint=self.checkpoint,
            scheduled_for=now - timedelta(minutes=10),
            escalation_level=3,
            status="SENT",
            message="Segera selesaikan milestone kritis ini.",
        )
        Reminder.objects.create(
            user=self.user,
            task=self.task,
            scheduled_for=now - timedelta(minutes=20),
            escalation_level=2,
            status="SNOOZED",
            snooze_count=1,
            snoozed_until=now + timedelta(minutes=30),
            message="Pengingat ditunda.",
        )
        Reminder.objects.create(
            user=self.user,
            task=self.done_task,
            scheduled_for=now - timedelta(hours=5),
            escalation_level=1,
            status="DONE",
            message="Pengingat selesai.",
        )

    def _assert_base_assets(self, html, include_masthead=True):
        self.assertIn("css/react-bits.css", html)
        self.assertIn("js/react-bits-bg.js", html)
        self.assertIn("js/react-bits-core.js", html)
        self.assertIn("data-rb-dotgrid", html)
        self.assertIn("data-rb-noise", html)
        if include_masthead:
            self.assertIn('data-rb-decrypt data-rb-decrypt-hover="true"', html)

    def test_auth_pages_render_with_magnet_lines_and_core_hooks(self):
        for route_name in ("login", "register"):
            resp = self.client.get(reverse(route_name))
            self.assertEqual(resp.status_code, 200)
            html = resp.content.decode()
            self._assert_base_assets(html)
            for attr in (
                "data-rb-magnet-lines",
                "data-rb-reveal",
                "data-rb-decrypt",
                "data-rb-split",
                "data-rb-blur",
                "data-rb-stagger",
                "data-rb-magnet",
                "data-rb-glare",
            ):
                self.assertIn(attr, html, f"{route_name} missing {attr}")

    def test_dashboard_empty_and_populated_render_expected_animations(self):
        self.client.force_login(self.empty_user)
        empty_resp = self.client.get(reverse("analytics:dashboard"))
        self.assertEqual(empty_resp.status_code, 200)
        empty_html = empty_resp.content.decode()
        self._assert_base_assets(empty_html)
        for attr in (
            "data-rb-pill-nav",
            "data-rb-bell-badge",
            "data-rb-reveal",
            "data-rb-crosshair",
            "data-rb-decrypt",
            "data-rb-split",
            "data-rb-blur",
            "data-rb-stagger",
            "data-rb-spotlight",
            "data-rb-magnet",
            "data-rb-glare",
        ):
            self.assertIn(attr, empty_html, f"empty dashboard missing {attr}")

        self.client.force_login(self.user)
        pop_resp = self.client.get(reverse("analytics:dashboard"))
        self.assertEqual(pop_resp.status_code, 200)
        pop_html = pop_resp.content.decode()
        self._assert_base_assets(pop_html)
        for attr in (
            "data-rb-electric-border",
            'data-rb-electric-color="#C42B14"',
            "data-rb-crosshair",
            "data-rb-shiny",
            "data-rb-decrypt",
            "data-rb-split",
            "data-rb-blur",
            "data-rb-slosh-bar",
            "data-rb-countup",
            "data-rb-tilt",
            "data-rb-stagger",
            "data-rb-spotlight",
            "data-rb-dock",
            "data-rb-pill-nav",
            "data-rb-magnet",
            "data-rb-glare",
        ):
            self.assertIn(attr, pop_html, f"populated dashboard missing {attr}")

    def test_all_authenticated_pages_render_200_with_expected_data_rb_hooks(self):
        self.client.force_login(self.user)

        route_expectations = [
            (
                reverse("tasks:task_list"),
                [
                    "data-rb-pill-nav",
                    "data-rb-crosshair",
                    "data-rb-reveal",
                    "data-rb-decrypt",
                    "data-rb-split",
                    "data-rb-glare",
                    "data-rb-countup",
                    "data-rb-slosh-bar",
                    "data-rb-stagger",
                    "data-rb-spotlight",
                    "data-rb-dock",
                    "data-rb-tilt",
                    "data-rb-magnet",
                ],
            ),
            (
                reverse("tasks:task_detail", args=[self.task.pk]),
                [
                    "data-rb-reveal",
                    "data-rb-split",
                    "data-rb-countup",
                    "data-rb-slosh-bar",
                    "data-rb-spring-check",
                    "data-rb-spotlight",
                    "data-rb-stagger",
                    "data-rb-magnet",
                    "data-rb-glare",
                ],
            ),
            (
                reverse("analytics:task_detail", args=[self.task.pk]),
                [
                    "data-rb-reveal",
                    "data-rb-split",
                    "data-rb-countup",
                    "data-rb-slosh-bar",
                    "data-rb-spring-check",
                    "data-rb-spotlight",
                    "data-rb-stagger",
                    "data-rb-magnet",
                    "data-rb-glare",
                ],
            ),
            (
                reverse("tasks:task_create"),
                [
                    "data-rb-reveal",
                    "data-rb-decrypt",
                    "data-rb-split",
                    "data-rb-rubber-segment",
                    "data-rb-magnet",
                    "data-rb-glare",
                ],
            ),
            (
                reverse("tasks:focus_mode", args=[self.task.pk]),
                [
                    "data-rb-electric-border",
                    "data-rb-waves",
                    'data-rb-wave-state="paused"',
                    "data-rb-split",
                    "data-rb-rubber-segment",
                    "data-rb-tilt",
                    "data-rb-swipe-toast",
                    "data-rb-magnet",
                    "data-rb-glare",
                    "js/pomodoro.js",
                ],
            ),
            (
                reverse("tasks:task_history"),
                [
                    "data-rb-pill-nav",
                    "data-rb-reveal",
                    "data-rb-decrypt",
                    "data-rb-split",
                    "data-rb-spotlight",
                    "data-rb-countup",
                    "data-rb-stagger",
                ],
            ),
            (
                reverse("brp:dashboard"),
                [
                    "data-rb-reveal",
                    "data-rb-crosshair",
                    "data-rb-decrypt",
                    "data-rb-countup",
                    "data-rb-split",
                    "data-rb-blur",
                    "data-rb-pill-nav",
                    "data-rb-stagger",
                    "data-rb-spotlight",
                    "data-rb-magnet",
                    "data-rb-glare",
                ],
            ),
            (
                reverse("alerts:inbox"),
                [
                    "data-rb-pill-nav",
                    "data-rb-crosshair",
                    "data-rb-reveal",
                    "data-rb-decrypt",
                    "data-rb-shiny",
                    "data-rb-split",
                    "data-rb-blur",
                    "data-rb-countup",
                    "data-rb-stagger",
                    "data-rb-spotlight",
                    "data-rb-electric-border",
                    "data-rb-dock",
                    "data-rb-magnet",
                    "data-rb-glare",
                ],
            ),
            (
                reverse("alerts:daily_digest"),
                [
                    "data-rb-pill-nav",
                    "data-rb-crosshair",
                    "data-rb-reveal",
                    "data-rb-decrypt",
                    "data-rb-split",
                    "data-rb-blur",
                    "data-rb-rubber-segment",
                    "data-rb-glare",
                    "data-rb-countup",
                    "data-rb-stagger",
                    "data-rb-spotlight",
                    "data-rb-magnet",
                ],
            ),
            (
                reverse("alerts:telegram_connect"),
                [
                    "data-rb-pill-nav",
                    "data-rb-crosshair",
                    "data-rb-reveal",
                    "data-rb-decrypt",
                    "data-rb-split",
                    "data-rb-blur",
                    "data-rb-stagger",
                    "data-rb-spotlight",
                    "data-rb-magnet",
                    "data-rb-glare",
                ],
            ),
        ]

        for url, attrs in route_expectations:
            resp = self.client.get(url)
            self.assertEqual(resp.status_code, 200, f"GET {url} returned {resp.status_code}")
            html = resp.content.decode()
            self._assert_base_assets(html, include_masthead=not url.endswith("/focus/"))
            for attr in attrs:
                self.assertIn(attr, html, f"GET {url} missing {attr}")

    def test_htmx_partials_preserve_data_rb_hooks(self):
        self.client.force_login(self.user)

        toggle_resp = self.client.post(
            reverse("tasks:toggle_checkpoint", args=[self.checkpoint.pk]),
            HTTP_HX_REQUEST="true",
        )
        self.assertEqual(toggle_resp.status_code, 200)
        toggle_html = toggle_resp.content.decode()
        self.assertIn("data-rb-spotlight", toggle_html)
        self.assertIn("data-rb-spring-check", toggle_html)
        self.assertIn("data-rb-slosh-bar", toggle_html)

        coach_resp = self.client.get(
            reverse("alerts:coaching_preview"),
            {"tone": "strict"},
            HTTP_HX_REQUEST="true",
        )
        self.assertEqual(coach_resp.status_code, 200)
        coach_html = coach_resp.content.decode()
        for attr in (
            "data-rb-reveal",
            "data-rb-spotlight",
            "data-rb-split",
            "data-rb-decrypt",
            "data-rb-blur",
            "data-rb-magnet",
            "data-rb-glare",
        ):
            self.assertIn(attr, coach_html, f"coaching_preview missing {attr}")
