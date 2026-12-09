from core.models import UserPreference


def onboarding_tutorial(request):
    """Expose interactive onboarding tutorial visibility without extra queries on polling/HTMX."""
    default_ctx = {
        "show_onboarding_tutorial": False,
        "onboarding_initial_step": 1,
        "onboarding_is_new_user": False,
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
    is_new_user = step is not None and 1 <= step <= 5
    force_open = request.GET.get("tutorial") == "1"

    return {
        "show_onboarding_tutorial": is_new_user or force_open,
        "onboarding_initial_step": step if is_new_user else 1,
        "onboarding_is_new_user": is_new_user,
    }
