from django.db import models
from django.contrib.auth.models import User
from brp.models import Course, GradingComponent


class Task(models.Model):
    CATEGORY_CHOICES = [
        ("TP", "Tugas Pemrograman"),
        ("LAB", "Lab / Praktikum"),
        ("QUIZ", "Kuis"),
        ("EXAM", "Ujian (UTS/UAS)"),
        ("PROJECT", "Proyek"),
        ("READING", "Bacaan / Resume"),
        ("OTHER", "Lainnya"),
    ]

    STATUS_CHOICES = [
        ("TODO", "To Do"),
        ("IN_PROGRESS", "In Progress"),
        ("COMPLETED", "Completed"),
        ("ARCHIVED", "Archived"),
    ]

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="tasks")
    course = models.ForeignKey(
        Course, on_delete=models.SET_NULL, null=True, blank=True, related_name="tasks"
    )
    grading_component = models.ForeignKey(
        GradingComponent, on_delete=models.SET_NULL, null=True, blank=True, related_name="tasks"
    )
    title = models.CharField(max_length=255)
    description = models.TextField(blank=True, default="")
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES, default="OTHER")
    deadline = models.DateTimeField()
    estimated_weight = models.FloatField(default=0.0)
    estimated_minutes = models.PositiveIntegerField(default=120)
    actual_minutes = models.PositiveIntegerField(default=0)
    difficulty = models.PositiveSmallIntegerField(default=3)
    is_group_project = models.BooleanField(default=False)

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="TODO")
    is_completed = models.BooleanField(default=False)
    completed_at = models.DateTimeField(null=True, blank=True)

    # Field sinkronisasi eksternal (F1.3 SCELE .ics & F1.4 Google Calendar)
    source = models.CharField(max_length=20, default="MANUAL")
    external_uid = models.CharField(max_length=255, blank=True, null=True, db_index=True)
    gcal_event_id = models.CharField(max_length=255, blank=True, default="", db_index=True)
    mapping_confidence = models.FloatField(default=0.0)
    needs_review = models.BooleanField(default=False)
    is_demo = models.BooleanField(default=False)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["deadline"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "external_uid"],
                condition=models.Q(external_uid__isnull=False),
                name="unique_user_external_uid",
            )
        ]

    def __str__(self):
        return self.title