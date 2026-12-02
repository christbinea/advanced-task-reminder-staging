from datetime import datetime, time, timedelta

from django.contrib.auth.decorators import login_required
from django.shortcuts import get_object_or_404, render
from django.utils import timezone

from core.models import UserPreference, WeeklyClassBlock
from tasks.models import Checkpoint, Task

from . import services


def _busy_blocks(user, days=8):
    """Jadwal sibuk mahasiswa dari WeeklyClassBlock (jika ada) atau contoh jadwal kuliah."""
    now = timezone.localtime()
    tz = now.tzinfo
    start_date = now.date()

    class_blocks = list(WeeklyClassBlock.objects.filter(user=user))
    if class_blocks:
        blocks = []
        for i in range(days):
            d = start_date + timedelta(days=i)
            for cb in class_blocks:
                if cb.day_of_week == d.weekday():
                    blocks.append(
                        (
                            datetime.combine(d, cb.start_time, tzinfo=tz),
                            datetime.combine(d, cb.end_time, tzinfo=tz),
                        )
                    )
        return blocks
    return services.sample_busy_blocks(start_date, days, tz)


@login_required
def dashboard(request):
    """Dashboard 'Fokus Hari Ini' — terisolasi per user yang login."""
    now = timezone.now()
    local_now = timezone.localtime(now)
    today = local_now.date()
    day_start = datetime.combine(today, time.min, tzinfo=local_now.tzinfo)
    day_end = day_start + timedelta(days=1)

    tasks = list(
        Task.objects.filter(user=request.user)
        .exclude(status__in=("DONE", "ARCHIVED"))
        .select_related("course")
    )

    rows = services.rank_tasks(tasks, now)
    labels, hours = services.workload_by_day(tasks, today, 14)
    crunch = [
        {"year": y, "week": w, "hours": h}
        for (y, w), h in sorted(services.crunch_weeks(tasks).items())
    ]
    checkpoints = (
        Checkpoint.objects.filter(
            task__user=request.user,
            is_done=False,
            target_deadline__gte=day_start,
            target_deadline__lt=day_end,
        )
        .exclude(task__status__in=("DONE", "ARCHIVED"))
        .select_related("task", "task__course")
    )

    suggestion = None
    if rows:
        top = rows[0]["task"]
        suggestion = {
            "task": top,
            **services.recommend_slots(top, _busy_blocks(request.user), local_now),
        }

    pref = UserPreference.objects.filter(user=request.user).first()
    last_synced_at = None
    if pref:
        sync_times = [t for t in (pref.gcal_last_synced_at, pref.ics_last_synced_at) if t]
        if sync_times:
            last_synced_at = max(sync_times)

    top_row = rows[0] if rows else None
    up_next_rows = rows[1:]
    top_next_checkpoint = None
    if top_row:
        top_next_checkpoint = (
            top_row["task"].checkpoints.filter(is_done=False).first()
        )

    crunch_peak = max(crunch, key=lambda c: c["hours"]) if crunch else None

    peak_day_label = None
    peak_day_hours = 0
    if hours:
        max_h = max(hours)
        if max_h > 0:
            peak_idx = hours.index(max_h)
            peak_day_label = labels[peak_idx]
            peak_day_hours = max_h

    context = {
        "rows": rows,
        "top_row": top_row,
        "up_next_rows": up_next_rows,
        "top_next_checkpoint": top_next_checkpoint,
        "suggestion": suggestion,
        "checkpoints": checkpoints,
        "total_hours": round(sum(r["hours"] for r in rows), 1),
        "crunch": crunch,
        "crunch_peak": crunch_peak,
        "labels": labels,
        "hours": hours,
        "peak_day_label": peak_day_label,
        "peak_day_hours": peak_day_hours,
        "now": now,
        "last_synced_at": last_synced_at,
    }
    return render(request, "analytics/dashboard.html", context)


@login_required
def task_detail(request, pk):
    """Detail analitik tugas + alasan skor prioritas + rekomendasi slot belajar."""
    task = get_object_or_404(
        Task.objects.select_related("course"),
        pk=pk,
        user=request.user,
    )
    now = timezone.now()
    score, reasons = services.priority_score(task, now)
    code, icon, color = services.priority_label(score)
    checkpoints = task.checkpoints.all()
    total = checkpoints.count()
    done = checkpoints.filter(is_done=True).count()
    context = {
        "task": task,
        "score": score,
        "reasons": reasons,
        "priority_code": code,
        "icon": icon,
        "color": color,
        "hours": services.task_hours(task),
        "checkpoints": checkpoints,
        "done_count": done,
        "total_count": total,
        "progress": round(done / total * 100) if total else (100 if task.status == "DONE" else 0),
        "plan": services.recommend_slots(task, _busy_blocks(request.user), timezone.localtime()),
    }
    return render(request, "analytics/task_detail.html", context)
