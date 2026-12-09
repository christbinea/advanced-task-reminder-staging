from core.models import UserPreference


def onboarding_tutorial(request):
    """Expose interactive spotlight tour state without extra queries on polling/HTMX."""
    default_ctx = {
        "show_onboarding_tutorial": False,
        "onboarding_initial_step": 1,
        "onboarding_is_new_user": False,
        "onboarding_force_replay": False,
    }
    user = getattr(request, "user", None)
    if not user or not user.is_authenticated:
        return default_ctx
    if request.headers.get("HX-Request") == "true" or request.path.startswith("/alerts/poll"):
        return default_ctx

    step = (
        UserPreference.objects.filter(user=user)
        .values_list("onboarding_step", flat=True)
        .first()
    )
    is_active = step is not None and 1 <= step <= 6
    force_replay = request.GET.get("tutorial") == "1"

    return {
        "show_onboarding_tutorial": is_active or force_replay,
        "onboarding_initial_step": 1 if force_replay else (step if is_active else 1),
        "onboarding_is_new_user": is_active,
        "onboarding_force_replay": force_replay,
    }
