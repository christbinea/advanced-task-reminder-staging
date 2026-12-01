from django.shortcuts import render, redirect, get_object_or_404
from django.contrib.auth.decorators import login_required
from django.contrib import messages
from django.core.exceptions import ValidationError

from brp.models import Course, GradingComponent
from brp.services.parser import extract_text_from_pdf, parse_brp_components
from core.services.demo_seed import seed_demo_courses_and_brp
from django.http import HttpResponse
from brp.services.json_io import (
    export_courses_to_json,
    import_courses_from_json,
    apply_builtin_preset,
)
from tasks.models import Task
from core.services.scele_sync import fetch_ics_from_url, sync_ics_content_for_user
from core.models import UserPreference


@login_required
def brp_dashboard(request):
    courses = Course.objects.filter(user=request.user).prefetch_related("components")
    tasks = Task.objects.filter(user=request.user).select_related("course", "component")
    pref = UserPreference.objects.filter(user=request.user).first()
    context = {
        "courses": courses,
        "tasks": tasks,
        "categories": GradingComponent.CATEGORY_CHOICES,
        "gcal_connected": bool(pref and pref.gcal_credentials_json),
    }
    return render(request, "brp/index.html", context)


@login_required
def add_course(request):
    if request.method == "POST":
        code = request.POST.get("code", "").strip().upper()
        name = request.POST.get("name", "").strip()
        sks = int(request.POST.get("sks", 3) or 3)
        semester = request.POST.get("semester", "Gasal 2026/2027").strip()

        if not code or not name:
            messages.error(request, "Kode dan nama mata kuliah wajib diisi.")
            return redirect("brp:dashboard")

        course, created = Course.objects.get_or_create(
            user=request.user,
            code=code,
            defaults={"name": name, "sks": sks, "semester": semester},
        )
        if created:
            messages.success(request, f"Mata kuliah {course.name} berhasil ditambahkan.")
        else:
            messages.warning(request, f"Mata kuliah dengan kode {code} sudah ada.")

    return redirect("brp:dashboard")


@login_required
def add_component(request, course_id):
    course = get_object_or_404(Course, id=course_id, user=request.user)
    if request.method == "POST":
        name = request.POST.get("name", "").strip()
        category = request.POST.get("category", "TP")
        weight = float(request.POST.get("weight_percentage", 0) or 0)
        item_count = int(request.POST.get("item_count", 1) or 1)

        comp = GradingComponent(
            course=course,
            name=name,
            category=category,
            weight_percentage=weight,
            item_count=max(1, item_count),
        )
        try:
            comp.full_clean()
            comp.save()
            messages.success(request, f"Komponen '{name}' ({weight}%) ditambahkan.")
        except ValidationError as e:
            messages.error(request, " ".join(e.messages))

    return redirect("brp:dashboard")


@login_required
def parse_brp_upload(request, course_id):
    course = get_object_or_404(Course, id=course_id, user=request.user)
    if request.method == "POST":
        raw_text = request.POST.get("raw_text", "").strip()
        pdf_file = request.FILES.get("pdf_file")

        extracted_text = ""
        if pdf_file:
            try:
                extracted_text = extract_text_from_pdf(pdf_file)
            except Exception as e:
                messages.error(request, f"Gagal membaca file PDF: {e}")
                return redirect("brp:dashboard")
        elif raw_text:
            extracted_text = raw_text

        if not extracted_text:
            messages.error(request, "Unggah file PDF BRP atau tempelkan teks komponen penilaian.")
            return redirect("brp:dashboard")

        parsed_items = parse_brp_components(extracted_text)
        if not parsed_items:
            messages.warning(request, "Tidak ditemukan pola bobot persentase (contoh: 'UTS: 30%').")
            return redirect("brp:dashboard")

        added_count = 0
        for item in parsed_items:
            comp = GradingComponent(course=course, **item)
            try:
                comp.full_clean()
                comp.save()
                added_count += 1
            except ValidationError:
                continue

        messages.success(request, f"Berhasil mengekstrak {added_count} komponen penilaian dari BRP!")

    return redirect("brp:dashboard")


@login_required
def delete_component(request, comp_id):
    comp = get_object_or_404(GradingComponent, id=comp_id, course__user=request.user)
    if request.method == "POST":
        comp.delete()
        messages.info(request, f"Komponen '{comp.name}' dihapus.")
    return redirect("brp:dashboard")


@login_required
def load_demo_brp(request):
    if request.method == "POST":
        seed_demo_courses_and_brp(request.user)
        messages.success(request, "Data demo mata kuliah Fasilkom & bobot BRP berhasil dimuat!")
    return redirect("brp:dashboard")

@login_required
def edit_component(request, comp_id):
    comp = get_object_or_404(GradingComponent, id=comp_id, course__user=request.user)
    if request.method == "POST":
        comp.name = request.POST.get("name", comp.name).strip()
        comp.category = request.POST.get("category", comp.category)
        comp.weight_percentage = float(request.POST.get("weight_percentage", comp.weight_percentage) or 0)
        comp.item_count = max(1, int(request.POST.get("item_count", comp.item_count) or 1))
        try:
            comp.full_clean()
            comp.save()
            messages.success(request, f"Komponen '{comp.name}' berhasil diperbarui.")
        except ValidationError as e:
            messages.error(request, " ".join(e.messages))
    return redirect("brp:dashboard")


@login_required
def delete_course(request, course_id):
    course = get_object_or_404(Course, id=course_id, user=request.user)
    if request.method == "POST":
        course_name = course.name
        course.delete()
        messages.info(request, f"Mata kuliah '{course_name}' berhasil dihapus.")
    return redirect("brp:dashboard")

@login_required
def export_brp_json(request):
    json_str = export_courses_to_json(request.user)
    response = HttpResponse(json_str, content_type="application/json")
    response["Content-Disposition"] = 'attachment; filename="atr-brp-preset.json"'
    return response


@login_required
def import_brp_json(request):
    if request.method == "POST":
        json_file = request.FILES.get("json_file")
        if not json_file:
            messages.error(request, "Pilih file .json terlebih dahulu.")
            return redirect("brp:dashboard")

        try:
            raw_text = json_file.read().decode("utf-8")
            result = import_courses_from_json(request.user, raw_text)
            messages.success(
                request,
                f"Impor JSON berhasil! ({result['created']} matkul baru, {result['updated']} matkul diperbarui).",
            )
        except UnicodeDecodeError:
            messages.error(request, "File harus berformat teks UTF-8 (.json).")
        except ValueError as e:
            messages.error(request, str(e))

    return redirect("brp:dashboard")


@login_required
def load_builtin_preset(request):
    if request.method == "POST":
        try:
            result = apply_builtin_preset(request.user, "fasilkom_sem1.json")
            messages.success(
                request,
                f"Preset Fasilkom Semester 1 berhasil diterapkan! ({result['created']} baru, {result['updated']} diperbarui).",
            )
        except (FileNotFoundError, ValueError) as e:
            messages.error(request, str(e))
    return redirect("brp:dashboard")

@login_required
def sync_scele_ics(request):
    if request.method == "POST":
        ics_url = request.POST.get("ics_url", "").strip()
        ics_file = request.FILES.get("ics_file")

        try:
            if ics_file:
                raw_ics = ics_file.read().decode("utf-8", errors="replace")
            elif ics_url:
                raw_ics = fetch_ics_from_url(ics_url)
            else:
                messages.error(request, "Masukkan URL kalender .ics SCELE atau unggah file .ics.")
                return redirect("brp:dashboard")

            result = sync_ics_content_for_user(request.user, raw_ics)
            messages.success(
                request,
                f"Sinkronisasi SCELE selesai! ({result['created']} tugas baru, {result['updated']} diperbarui).",
            )
        except ValueError as e:
            messages.error(request, str(e))

    return redirect("brp:dashboard")