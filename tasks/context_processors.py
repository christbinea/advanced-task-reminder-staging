"""Template context processors for navigation badges."""

from __future__ import annotations

from tasks.services.notifier import active_due_reminders_qs


def nav_badges(request) -> dict[str, int]:
    """Provides active/due reminder count for the navigation alert badge.

    Skips database queries on HTMX partial requests (which update the badge via OOB
    swaps when needed) and for anonymous users.
    """
    user = getattr(request, "user", None)
    if user is None or not user.is_authenticated:
        return {"nav_active_alert_count": 0}
    if request.headers.get("HX-Request", "").lower() == "true":
        return {"nav_active_alert_count": 0}

    count = active_due_reminders_qs(user).count()
    return {"nav_active_alert_count": count}


def undo_action_banner(request) -> dict[str, object]:
    """Exposes one-shot quick-done undo payload on normal HTML GET page renders."""
    user = getattr(request, "user", None)
    if user is None or not user.is_authenticated:
        return {"undo_done_task": None}

    is_htmx = request.headers.get("HX-Request", "").lower() == "true"
    accept_header = request.headers.get("Accept", "").lower()
    resolver_match = getattr(request, "resolver_match", None)
    url_name = getattr(resolver_match, "url_name", "") if resolver_match else ""
    is_poll = request.path.rstrip("/").endswith("/poll") or url_name in ("poll", "poll_alerts")

    if (
        request.method == "GET"
        and not is_htmx
        and not is_poll
        and "application/json" not in accept_header
        and hasattr(request, "session")
    ):
        return {"undo_done_task": request.session.pop("atr_undo_done_task", None)}
    return {"undo_done_task": None}
