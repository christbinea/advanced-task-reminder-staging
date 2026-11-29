from django.urls import path
from core import views

app_name = "core"

urlpatterns = [
    path("integrations/gcal/connect/", views.gcal_connect, name="gcal_connect"),
    path("integrations/gcal/callback/", views.gcal_callback, name="gcal_callback"),
    path("integrations/gcal/sync/", views.gcal_sync_now, name="gcal_sync"),
    path("integrations/gcal/disconnect/", views.gcal_disconnect, name="gcal_disconnect"),
]