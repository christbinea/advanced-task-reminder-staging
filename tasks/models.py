from django.db import models
from django.contrib.auth.models import User
from brp.models import Course, GradingComponent


class Task(models.Model):
    SOURCE_CHOICES = [
        ("MANUAL", "Manual"),
        ("SCELE_ICS", "SCELE / EMAS2 (.ics)"),
    ]

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="tasks")
    course = models.ForeignKey(
        Course,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="tasks",
    )
    grading_component = models.ForeignKey(
        GradingComponent,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="tasks",
    )
    title = models.CharField(max_length=255)
    description = models.TextField(blank=True, default="")
    deadline = models.DateTimeField()
    estimated_weight = models.FloatField(default=0.0)
    source = models.CharField(max_length=20, choices=SOURCE_CHOICES, default="MANUAL")
    external_uid = models.CharField(max_length=255, blank=True, null=True)
    is_completed = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["is_completed", "deadline"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "external_uid"],
                condition=models.Q(external_uid__isnull=False) & ~models.Q(external_uid=""),
                name="unique_user_external_uid",
            )
        ]

    def __str__(self):
        return f"{self.title} ({self.deadline:%d %b %Y %H:%M})"