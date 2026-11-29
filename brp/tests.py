import json
from django.test import TestCase
from django.urls import reverse
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile

from brp.models import Course, GradingComponent
from brp.services.matcher import (
    detect_category_from_title,
    match_task_to_brp,
    calculate_course_grade,
)
from brp.services.json_io import (
    export_courses_to_json,
    import_courses_from_json,
    apply_builtin_preset,
)


class BRPMatcherAndGradeTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="mahasiswa", password="password123")
        self.course = Course.objects.create(
            user=self.user,
            code="CSGE601020",
            name="Dasar-Dasar Pemrograman 1",
            sks=4,
        )
        self.comp_tp = GradingComponent.objects.create(
            course=self.course,
            name="Tugas Pemrograman",
            category="TP",
            weight_percentage=40.0,
            item_count=4,  # 10% per TP
        )
        self.comp_uts = GradingComponent.objects.create(
            course=self.course,
            name="UTS",
            category="UTS",
            weight_percentage=30.0,
            item_count=1,
        )
        self.comp_uas = GradingComponent.objects.create(
            course=self.course,
            name="UAS",
            category="UAS",
            weight_percentage=30.0,
            item_count=1,
        )

    def test_detect_category(self):
        self.assertEqual(detect_category_from_title("TP 1 - Python Dasar"), "TP")
        self.assertEqual(detect_category_from_title("Ujian Tengah Semester"), "UTS")

    def test_match_task_to_brp(self):
        comp, weight = match_task_to_brp(self.course, "Tugas Pemrograman 2")
        self.assertEqual(comp, self.comp_tp)
        self.assertEqual(weight, 10.0)

    def test_calculate_course_grade(self):
        graded = [
            {"title": "TP 1", "score": 90},   # 90% * 10% = 9.0
            {"title": "UTS", "score": 80},    # 80% * 30% = 24.0
        ]
        result = calculate_course_grade(self.course, graded)
        self.assertEqual(result["earned_points"], 33.0)
        self.assertEqual(result["completed_weight"], 40.0)
        self.assertEqual(result["current_average"], 82.5)
        self.assertEqual(result["projected_letter"], "A-")


class BRPJsonAndPresetTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="peserta_ddp", password="password123")
        self.course = Course.objects.create(
            user=self.user,
            code="CSGE601020",
            name="Dasar-Dasar Pemrograman 1",
            sks=4,
            semester="Gasal 2026/2027",
        )
        GradingComponent.objects.create(
            course=self.course,
            name="UTS",
            category="UTS",
            weight_percentage=50.0,
            item_count=1,
        )
        GradingComponent.objects.create(
            course=self.course,
            name="UAS",
            category="UAS",
            weight_percentage=50.0,
            item_count=1,
        )

    def test_export_and_reimport_roundtrip(self):
        exported_str = export_courses_to_json(self.user)
        parsed = json.loads(exported_str)
        self.assertEqual(parsed["schema_version"], "1.0")
        self.assertEqual(len(parsed["courses"]), 1)

        # Hapus mata kuliah lalu impor ulang dari hasil ekspor
        Course.objects.filter(user=self.user).delete()
        self.assertEqual(Course.objects.filter(user=self.user).count(), 0)

        result = import_courses_from_json(self.user, exported_str)
        self.assertEqual(result["created"], 1)
        restored = Course.objects.get(user=self.user, code="CSGE601020")
        self.assertEqual(restored.components.count(), 2)
        self.assertTrue(restored.is_weight_valid)

    def test_import_rejects_invalid_json_or_over_100_weight(self):
        with self.assertRaises(ValueError):
            import_courses_from_json(self.user, "{bukan-json-valid")

        over_weight_payload = json.dumps({
            "schema_version": "1.0",
            "courses": [
                {
                    "code": "CSGE999999",
                    "name": "Matkul Bobot Berlebih",
                    "sks": 3,
                    "components": [
                        {"name": "UTS", "category": "UTS", "weight_percentage": 60.0, "item_count": 1},
                        {"name": "UAS", "category": "UAS", "weight_percentage": 60.0, "item_count": 1},
                    ],
                }
            ],
        })
        with self.assertRaises(ValueError):
            import_courses_from_json(self.user, over_weight_payload)

        # Pastikan matkul tidak valid tidak tersimpan sebagian ke DB
        self.assertFalse(Course.objects.filter(user=self.user, code="CSGE999999").exists())

    def test_apply_builtin_preset_and_views(self):
        self.client.login(username="peserta_ddp", password="password123")

        # Uji endpoint POST preset
        resp_preset = self.client.post(reverse("brp:load_preset"))
        self.assertEqual(resp_preset.status_code, 302)
        self.assertGreaterEqual(Course.objects.filter(user=self.user).count(), 3)

        # Uji endpoint GET export JSON
        resp_export = self.client.get(reverse("brp:export_json"))
        self.assertEqual(resp_export.status_code, 200)
        self.assertEqual(resp_export["Content-Type"], "application/json")

        # Uji endpoint POST import JSON via unggahan file
        upload = SimpleUploadedFile(
            "backup.json",
            resp_export.content,
            content_type="application/json",
        )
        resp_import = self.client.post(reverse("brp:import_json"), {"json_file": upload})
        self.assertEqual(resp_import.status_code, 302)