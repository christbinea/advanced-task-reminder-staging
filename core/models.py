from datetime import time
from django.db import models
from django.contrib.auth.models import User


class UserPreference(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="preference")
    onboarding_step = models.PositiveSmallIntegerField(default=0)
    is_demo_mode = models.BooleanField(default=False)
    daily_max_study_hours = models.DecimalField(max_digits=4, decimal_places=1, default=6.0)
    work_start_hour = models.TimeField(default=time(8, 0))
    work_end_hour = models.TimeField(default=time(22, 0))
    quiet_hours_start = models.TimeField(default=time(23, 0))
    quiet_hours_end = models.TimeField(default=time(7, 0))
    pomodoro_minutes = models.PositiveSmallIntegerField(default=25)
    chronotype = models.CharField(max_length=20, default="MORNING")
    coaching_tone = models.CharField(max_length=20, default="friendly")
    max_alerts_per_day = models.PositiveSmallIntegerField(default=5)
    theme = models.CharField(max_length=10, default="light")

    # Field integrasi SCELE (.ics) & Google Calendar (F1.3 & F1.4)
    ics_feed_url = models.URLField(blank=True, default="")
    ics_last_synced_at = models.DateTimeField(null=True, blank=True)
    gcal_credentials_json = models.TextField(blank=True, default="")
    gcal_calendar_id = models.CharField(max_length=255, default="primary")
    gcal_sync_token = models.CharField(max_length=255, blank=True, default="")
    gcal_last_synced_at = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return f"Preferensi {self.user.username}"


class WeeklyClassBlock(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="class_blocks")
    course_name = models.CharField(max_length=120)
    day_of_week = models.PositiveSmallIntegerField()  # 0 = Senin ... 6 = Minggu
    start_time = models.TimeField()
    end_time = models.TimeField()

    def __str__(self):
        return f"{self.course_name} (Hari {self.day_of_week})"