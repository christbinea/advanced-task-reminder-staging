from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.utils import timezone

from brp.models import Course, GradingComponent
from tasks.models import Checkpoint, Task
from tasks.services.notifier import evaluate_due_reminders, sync_reminders_for_task
from tasks.services.priority import recalculate_task_priority

User = get_user_model()


class Command(BaseCommand):
    help = "Isi database dengan data demo untuk akun mahasiswa (default: demo)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--username",
            default="demo",
            help="Username target untuk data demo (otomatis dibuat jika belum ada).",
        )
        parser.add_argument(
            "--password",
            default="DemoDDP123!",
            help="Kata sandi jika akun demo baru dibuat.",
        )

    def handle(self, *args, **options):
        username = options["username"]
        password = options["password"]
        user, created = User.objects.get_or_create(
            username=username,
            defaults={"email": f"{username}@ui.ac.id"},
        )
        if created:
            user.set_password(password)
            user.save()

        Checkpoint.objects.filter(task__user=user).delete()
        Task.objects.filter(user=user).delete()
        Course.objects.filter(user=user, code="CSGE601012", name="Sistem Digital").delete()

        now = timezone.now()
        course_specs = [
            (
                "CSGE601020",
                "Dasar-Dasar Pemrograman 1",
                4,
                [
                    ("Tugas Pemrograman (TP 1-4)", "TP", 24.0, 4),
                    ("Lab Mingguan (Lab 0-10)", "LAB", 16.0, 10),
                    ("Kuis", "KUIS", 10.0, 2),
                    ("Proyek Akhir", "PROYEK", 25.0, 1),
                    ("UTS", "UTS", 12.5, 1),
                    ("UAS", "UAS", 12.5, 1),
                ],
            ),
            (
                "CSGE601010",
                "Matematika Diskret 1",
                3,
                [
                    ("Tugas & PR", "TP", 20.0, 2),
                    ("Proyek Kelompok", "PROYEK", 15.0, 1),
                    ("Kuis", "KUIS", 10.0, 2),
                    ("UTS", "UTS", 30.0, 1),
                    ("UAS", "UAS", 25.0, 1),
                ],
            ),
            (
                "CSCM601150",
                "Pengantar Sistem Digital",
                4,
                [
                    ("Lab Mingguan", "LAB", 24.0, 8),
                    ("Tugas", "TP", 16.0, 4),
                    ("UTS", "UTS", 30.0, 1),
                    ("UAS", "UAS", 30.0, 1),
                ],
            ),
        ]

        courses_by_code = {}
        components_by_key = {}
        for code, name, sks, comps in course_specs:
            course, _ = Course.objects.get_or_create(
                user=user,
                code=code,
                defaults={"name": name, "sks": sks},
            )
            courses_by_code[code] = course
            if not course.components.exists():
                for c_name, c_cat, c_weight, c_count in comps:
                    comp = GradingComponent.objects.create(
                        course=course,
                        name=c_name,
                        category=c_cat,
                        weight_percentage=c_weight,
                        item_count=c_count,
                    )
                    components_by_key[(code, c_cat)] = comp
            else:
                for comp in course.components.all():
                    components_by_key.setdefault((code, comp.category), comp)

        ddp = courses_by_code["CSGE601020"]
        mat = courses_by_code["CSGE601010"]
        sisdig = courses_by_code["CSCM601150"]

        data = [
            (ddp, "PROYEK", "Proyek Kelompok ATR", "PROJECT", 25, 17, 5, 360),
            (ddp, "KUIS", "Kuis 3", "QUIZ", 5, 2, 2, 90),
            (mat, "UTS", "UTS Matdis", "EXAM", 30, 2, 5, 300),
            (mat, "TP", "Tugas Pemodelan", "TP", 10, 4, 3, 180),
            (mat, "PROYEK", "Tugas Kelompok", "PROJECT", 15, 4, 4, 240),
            (sisdig, "LAB", "Lab 7", "LAB", 3, 1, 2, 120),
            (sisdig, "UAS", "UAS Sisdig", "EXAM", 30, 25, 5, 360),
        ]
        phases = ["RESEARCH", "DRAFT", "SUBMIT"]
        step_fractions = [0.25, 0.55, 0.85]
        for course, comp_cat, title, cat, weight, days, diff, est_min in data:
            deadline = now + timedelta(days=days)
            task = Task(
                user=user,
                course=course,
                component=components_by_key.get((course.code, comp_cat)),
                title=title,
                category=cat,
                weight_percentage=Decimal(str(weight)),
                deadline=deadline,
                difficulty=diff,
                estimated_minutes=est_min,
                is_demo=True,
                source="demo",
            )
            recalculate_task_priority(task, now=now)
            task.save()

            step_minutes = max(20, est_min // 3)
            span = max((deadline - now) - timedelta(hours=2), timedelta(hours=6))
            for i, (step, phase, frac) in enumerate(zip(["Riset", "Draft", "Finalisasi"], phases, step_fractions), start=1):
                cp_deadline = min(now + span * frac, deadline - timedelta(hours=1))
                is_done = i == 1 and days > 10
                Checkpoint.objects.create(
                    task=task,
                    title=f"{step} - {title}",
                    phase=phase,
                    target_deadline=cp_deadline,
                    estimated_minutes=step_minutes,
                    order=i,
                    is_done=is_done,
                    completed_at=now if is_done else None,
                )
            task.sync_status_from_checkpoints(save=True)
            sync_reminders_for_task(task, now=now)

        evaluate_due_reminders(now=now, user=user)

        self.stdout.write(
            self.style.SUCCESS(f"Data demo berhasil dibuat untuk user '{username}' ({len(data)} tugas).")
        )
