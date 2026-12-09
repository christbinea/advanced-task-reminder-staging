from django.urls import path
from core import views

app_name = "core"

urlpatterns = [
    path("integrations/gcal/connect/", views.gcal_connect, name="gcal_connect"),
    path("integrations/gcal/callback/", views.gcal_callback, name="gcal_callback"),
    path("integrations/gcal/sync/", views.gcal_sync_now, name="gcal_sync"),
    path("integrations/gcal/disconnect/", views.gcal_disconnect, name="gcal_disconnect"),
    path("schedule/add/", views.add_class_block, name="add_class_block"),
    path("schedule/<int:pk>/delete/", views.delete_class_block, name="delete_class_block"),
    path("schedule/sample/", views.seed_sample_class_blocks, name="seed_sample_schedule"),
    path("onboarding/update/", views.update_onboarding, name="onboarding_update"),
]