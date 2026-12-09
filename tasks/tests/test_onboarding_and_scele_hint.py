import json

from django.contrib.auth import get_user_model
from django.contrib.auth.models import AnonymousUser
from django.test import RequestFactory, TestCase
from django.urls import reverse

from core.context_processors import onboarding_tutorial
from core.models import UserPreference

User = get_user_model()


class OnboardingTutorialTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.existing_user = User.objects.create_user(
            username="seeded_user",
            password="PasswordKu123!",
        )

    def test_register_sets_onboarding_step_and_auto_opens_tutorial(self):
        resp = self.client.post(
            reverse("register"),
            {
                "username": "mhs_tutor_baru",
                "password1": "Str0ngPass!2026",
                "password2": "Str0ngPass!2026",
            },
            follow=True,
        )
        self.assertEqual(resp.status_code, 200)
        new_user = User.objects.get(username="mhs_tutor_baru")
        pref = UserPreference.objects.get(user=new_user)
        self.assertEqual(pref.onboarding_step, 1)

        self.assertContains(resp, 'id="atr-onboarding-tutorial"')
        self.assertContains(resp, 'data-auto-open="true"')
        self.assertContains(resp, 'data-initial-step="1"')
        self.assertContains(resp, "https://scele.cs.ui.ac.id/calendar/export.php?")
        self.assertContains(resp, "Panduan &amp; Tutorial")
        self.assertContains(resp, "Buka Panduan (5 Langkah)")

    def test_seeded_and_existing_users_do_not_auto_open_tutorial(self):
        self.client.force_login(self.existing_user)
        resp = self.client.get(reverse("analytics:dashboard"))
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, 'id="atr-onboarding-tutorial"')
        self.assertContains(resp, 'data-auto-open="false"')

        # Replay via ?tutorial=1 query param forces tutorial open
        replay = self.client.get(f"{reverse('analytics:dashboard')}?tutorial=1")
        self.assertEqual(replay.status_code, 200)
        self.assertContains(replay, 'data-auto-open="true"')

    def test_context_processor_zero_queries_for_anon_htmx_and_poll(self):
        anon_req = self.factory.get("/")
        anon_req.user = AnonymousUser()
        with self.assertNumQueries(0):
            ctx = onboarding_tutorial(anon_req)
        self.assertFalse(ctx["show_onboarding_tutorial"])

        htmx_req = self.factory.get("/", HTTP_HX_REQUEST="true")
        htmx_req.user = self.existing_user
        with self.assertNumQueries(0):
            ctx = onboarding_tutorial(htmx_req)
        self.assertFalse(ctx["show_onboarding_tutorial"])

        poll_req = self.factory.get("/alerts/poll/")
        poll_req.user = self.existing_user
        with self.assertNumQueries(0):
            ctx = onboarding_tutorial(poll_req)
        self.assertFalse(ctx["show_onboarding_tutorial"])

    def test_anonymous_page_does_not_render_tutorial_modal(self):
        resp = self.client.get(reverse("login"))
        self.assertEqual(resp.status_code, 200)
        self.assertNotContains(resp, 'id="atr-onboarding-tutorial"')

    def test_update_onboarding_requires_login(self):
        resp = self.client.post(
            reverse("core:onboarding_update"),
            data=json.dumps({"action": "dismiss"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 302)
        self.assertIn(reverse("login"), resp["Location"])

    def test_update_onboarding_json_steps_clamping_and_completion(self):
        UserPreference.objects.create(user=self.existing_user, onboarding_step=1)
        self.client.force_login(self.existing_user)
        url = reverse("core:onboarding_update")

        resp = self.client.post(
            url,
            data=json.dumps({"action": "step", "step": 3}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"ok": True, "onboarding_step": 3, "completed": False})

        # Dashboard retains step 3 until dismissed/completed
        dash = self.client.get(reverse("analytics:dashboard"))
        self.assertContains(dash, 'data-auto-open="true"')
        self.assertContains(dash, 'data-initial-step="3"')

        # Clamping lower and upper bounds
        low = self.client.post(
            url,
            data=json.dumps({"action": "step", "step": -5}),
            content_type="application/json",
        )
        self.assertEqual(low.json()["onboarding_step"], 1)

        high = self.client.post(
            url,
            data=json.dumps({"action": "step", "step": 99}),
            content_type="application/json",
        )
        self.assertEqual(high.json()["onboarding_step"], 5)

        bad = self.client.post(
            url,
            data=json.dumps({"action": "step", "step": "not-an-int"}),
            content_type="application/json",
        )
        self.assertEqual(bad.json()["onboarding_step"], 1)

        # Complete marks 99 and prevents auto-open
        done = self.client.post(
            url,
            data=json.dumps({"action": "complete"}),
            content_type="application/json",
        )
        self.assertEqual(done.json(), {"ok": True, "onboarding_step": 99, "completed": True})
        after_done = self.client.get(reverse("analytics:dashboard"))
        self.assertContains(after_done, 'data-auto-open="false"')

        # Reset brings it back to step 1
        reset = self.client.post(
            url,
            data=json.dumps({"action": "reset"}),
            content_type="application/json",
        )
        self.assertEqual(reset.json(), {"ok": True, "onboarding_step": 1, "completed": False})

    def test_update_onboarding_form_redirect_and_safe_next(self):
        UserPreference.objects.create(user=self.existing_user, onboarding_step=1)
        self.client.force_login(self.existing_user)
        url = reverse("core:onboarding_update")

        resp = self.client.post(
            url,
            {"action": "dismiss", "next": "/brp/?tab=sync"},
        )
        self.assertRedirects(resp, "/brp/?tab=sync", fetch_redirect_response=False)
        self.assertEqual(UserPreference.objects.get(user=self.existing_user).onboarding_step, 99)

        # External redirect target must fall back safely to dashboard
        unsafe = self.client.post(
            url,
            {"action": "dismiss", "next": "https://evil.example/steal"},
        )
        self.assertRedirects(unsafe, reverse("analytics:dashboard"), fetch_redirect_response=False)


class SceleHintAndDirectButtonTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="scele_tester", password="PasswordKu123!")
        self.client.force_login(self.user)

    def test_brp_sync_page_contains_direct_scele_button_and_step_guide(self):
        resp = self.client.get(f"{reverse('brp:dashboard')}?tab=sync")
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, 'href="https://scele.cs.ui.ac.id/calendar/export.php?"')
        self.assertContains(resp, 'target="_blank"')
        self.assertContains(resp, 'rel="noopener noreferrer"')
        self.assertContains(resp, "Buka Export Kalender SCELE")
        self.assertContains(resp, "All events")
        self.assertContains(resp, "Recent and next 60 days")
        self.assertContains(resp, "Get calendar URL")
        self.assertContains(resp, "Export")
        self.assertContains(resp, 'name="ics_url"')
        self.assertContains(resp, 'name="ics_file"')
        self.assertContains(resp, f'action="{reverse("brp:sync_scele")}"')
