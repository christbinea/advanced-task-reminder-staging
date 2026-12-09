(function () {
  "use strict";

  var root = document.querySelector("[data-tour-root]");
  if (!root) return;

  var TOTAL_STEPS = 6;
  var TOAST_SESSION_KEY = "atr_tour_completed_toast";

  var updateUrl = root.dataset.updateUrl || "/onboarding/update/";
  var homeUrl = root.dataset.homeUrl || "/";
  var brpUrl = root.dataset.brpUrl || "/brp/";
  var tasksUrl = root.dataset.tasksUrl || "/tasks/";
  var alertsUrl = root.dataset.alertsUrl || "/alerts/";

  function normPath(path) {
    var clean = String(path || "/").split("?")[0].split("#")[0];
    return clean.length > 1 && clean.endsWith("/") ? clean.slice(0, -1) : clean;
  }

  function appendQuery(baseUrl, queryStr) {
    return baseUrl + (baseUrl.indexOf("?") === -1 ? "?" : "&") + queryStr;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    var style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  }

  function clickBrpTab(tabKey) {
    var btn = document.getElementById("brp-tab-" + tabKey);
    var panel = document.getElementById("brp-panel-" + tabKey);
    if (btn && (!panel || panel.classList.contains("hidden"))) {
      btn.click();
    }
  }

  function ensureRevealed(el) {
    if (!el) return;
    if (el.classList.contains("rb-reveal-init") && !el.classList.contains("rb-reveal-in")) {
      el.classList.add("rb-reveal-in");
    }
  }

  var brpSyncUrl = appendQuery(brpUrl, "tab=sync");

  var STEPS = {
    1: {
      route: normPath(homeUrl),
      url: homeUrl,
      selector: '[data-tour-target="dashboard-home"], section[aria-labelledby="hero-task"]',
      preferred: "bottom",
      getContent: function (target) {
        var state = target && target.dataset ? target.dataset.tourState : "empty";
        if (state === "populated") {
          return {
            tag: "01 // BERANDA",
            title: "Prioritas #1 & Ruang Kerja Hari Ini",
            body: "ATR menghitung tenggat, bobot nilai BRP, dan jadwal kuliahmu secara otomatis untuk memilihkan tugas paling berdampak di posisi #1 hari ini.",
            tip: "Navigasi atas (Hari Ini · Tugas · Matkul & BRP · Pengingat) selalu siap dipakai berpindah halaman.",
          };
        }
        return {
          tag: "01 // BERANDA",
          title: "Ruang Kerja Hari Ini & Navigasi Utama",
          body: "Selamat datang! Dari menu atas (Hari Ini · Tugas · Matkul & BRP · Pengingat) kamu bisa berpindah halaman kapan saja, atau ikuti kartu Mulai Cepat ini.",
          tip: "Klik Lanjut → untuk meninjau langkah berikutnya langsung di halaman Matkul & BRP.",
        };
      },
    },
    2: {
      route: normPath(brpUrl),
      url: brpUrl,
      tab: "courses",
      selector: "#add-course-drawer, #brp-tab-courses",
      preferred: "bottom",
      beforeShow: function () {
        clickBrpTab("courses");
        var drawer = document.getElementById("add-course-drawer");
        if (drawer) drawer.open = true;
      },
      getContent: function () {
        return {
          tag: "02 // MATKUL & BRP",
          title: "Tambah Mata Kuliah & Bobot BRP",
          body: "Masukkan mata kuliah serta bobot komponen penilaiannya (ekstrak dari PDF/teks BRP atau muat Preset Semester 1 Fasilkom di tab Preset & Backup).",
          tip: "Formulir di dalam sorotan tetap aktif — kamu bisa langsung mengisinya atau klik Lanjut →.",
        };
      },
    },
    3: {
      route: normPath(brpUrl),
      url: brpSyncUrl,
      tab: "sync",
      selector: "#jadwal-kuliah, #brp-tab-sync",
      preferred: "bottom",
      beforeShow: function () {
        clickBrpTab("sync");
      },
      getContent: function () {
        return {
          tag: "03 // JADWAL KULIAH",
          title: "Isi Jadwal Kuliah Rutin",
          body: "Simpan jadwal kuliah mingguanmu agar rekomendasi Hari Ini hanya menyarankan waktu belajar di jam kosong yang tidak bentrok kelas.",
          tip: "",
        };
      },
    },
    4: {
      route: normPath(brpUrl),
      url: brpSyncUrl,
      tab: "sync",
      selector: '#scele-sync-section, section[aria-labelledby="scele-sync-heading"]',
      preferred: "top",
      beforeShow: function () {
        clickBrpTab("sync");
      },
      getContent: function () {
        return {
          tag: "04 // IMPOR SCELE",
          title: "Tarik Deadline Langsung dari SCELE",
          body: "Tempel URL kalender live atau unggah file .ics untuk menarik deadline tugas & kuis sekaligus memetakannya ke bobot BRP matkulmu.",
          tip: "Kamu bisa klik tombol kuning Buka Export Kalender SCELE ↗ di dalam sorotan — terbuka di tab baru tanpa menutup tur.",
        };
      },
    },
    5: {
      route: normPath(tasksUrl),
      url: tasksUrl,
      selector: '[data-tour-target="tasks-overview"], section[aria-labelledby="tugas-heading"]',
      preferred: "bottom",
      getContent: function () {
        return {
          tag: "05 // DAFTAR TUGAS",
          title: "Kelola Tugas, Subtask & Tombol + Tugas",
          body: "Pantau ringkasan tenggat dan beban tugas di sini. Gunakan tombol merah + Tugas di header kapan saja untuk menambah tugas lengkap dengan checkpoint AI & Mode Fokus.",
          tip: "",
        };
      },
    },
    6: {
      route: normPath(alertsUrl),
      url: alertsUrl,
      selector: '[data-tour-target="alerts-hub"], nav[aria-label="Navigasi pengingat"]',
      preferred: "bottom",
      getContent: function () {
        return {
          tag: "06 // PENGINGAT & TELEGRAM",
          title: "Kotak Pengingat, Notifikasi & Bot Telegram",
          body: "ATR memantau deadline secara bertahap (H-3, H-1, H-2 jam). Aktifkan Notifikasi Browser atau hubungkan Bot Telegram dari bar ini agar pengingat tetap masuk.",
          tip: "Klik Selesai ✓ untuk menyelesaikan tur dan kembali ke Beranda.",
        };
      },
    },
  };

  var scrimTop = root.querySelector('[data-tour-scrim="top"]');
  var scrimRight = root.querySelector('[data-tour-scrim="right"]');
  var scrimBottom = root.querySelector('[data-tour-scrim="bottom"]');
  var scrimLeft = root.querySelector('[data-tour-scrim="left"]');
  var scrimPanels = [scrimTop, scrimRight, scrimBottom, scrimLeft].filter(Boolean);

  var ring = root.querySelector("[data-tour-ring]");
  var popover = root.querySelector("[data-tour-popover]");
  var arrow = root.querySelector("[data-tour-arrow]");
  var stepNumEl = root.querySelector("[data-tour-step-num]");
  var progressWrap = root.querySelector("[data-tour-progressbar]");
  var progressFill = root.querySelector("[data-tour-progress]");
  var dots = Array.prototype.slice.call(root.querySelectorAll("[data-tour-dot]"));
  var tagEl = root.querySelector("[data-tour-tag]");
  var titleEl = root.querySelector("[data-tour-title]");
  var bodyEl = root.querySelector("[data-tour-body]");
  var tipEl = root.querySelector("[data-tour-tip]");

  var prevBtn = root.querySelector("[data-tour-prev]");
  var nextBtn = root.querySelector("[data-tour-next]");
  var completeBtn = root.querySelector("[data-tour-complete]");
  var dismissBtns = Array.prototype.slice.call(root.querySelectorAll("[data-tour-dismiss]"));

  var resumeBox = root.querySelector("[data-tour-resume]");
  var resumeNumEl = root.querySelector("[data-tour-resume-num]");
  var resumeGoBtn = root.querySelector("[data-tour-resume-go]");

  var currentStep = parseInt(root.dataset.tourStep || "1", 10);
  if (Number.isNaN(currentStep) || currentStep < 1 || currentStep > TOTAL_STEPS) {
    currentStep = 1;
  }

  var activeTarget = null;
  var resizeObserver = null;
  var rafId = null;
  var repositionTimers = [];
  var isTourVisible = false;
  var isNavigating = false;

  function respectsReducedMotion() {
    return (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function getCsrfToken() {
    var input = root.querySelector("[data-tour-csrf]");
    if (input && input.value) return input.value;

    var bodyHeaders = document.body ? document.body.getAttribute("hx-headers") : null;
    if (bodyHeaders) {
      try {
        var parsed = JSON.parse(bodyHeaders);
        if (parsed && parsed["X-CSRFToken"]) return parsed["X-CSRFToken"];
      } catch (e) {
        // Ignore malformed hx-headers
      }
    }

    var match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function persistState(payload, timeoutMs) {
    if (!updateUrl || typeof fetch !== "function") {
      return Promise.resolve();
    }
    var req = fetch(updateUrl, {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-CSRFToken": getCsrfToken(),
      },
      body: JSON.stringify(payload),
    }).catch(function () {
      return null;
    });

    if (!timeoutMs) return req;
    return Promise.race([
      req,
      new Promise(function (resolve) {
        window.setTimeout(resolve, timeoutMs);
      }),
    ]);
  }

  function clearRepositionTimers() {
    while (repositionTimers.length) {
      window.clearTimeout(repositionTimers.pop());
    }
  }

  function stopObservingTarget() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    activeTarget = null;
  }

  function findStepTarget(stepDef) {
    if (!stepDef || !stepDef.selector) return null;
    var parts = String(stepDef.selector).split(",");
    for (var p = 0; p < parts.length; p++) {
      var sel = parts[p].trim();
      if (!sel) continue;
      var candidates = document.querySelectorAll(sel);
      for (var i = 0; i < candidates.length; i++) {
        if (isElementVisible(candidates[i])) {
          return candidates[i];
        }
      }
    }
    return document.querySelector(stepDef.selector);
  }

  function getStickyHeaderBottom() {
    var maxBottom = 0;
    var header = document.querySelector("header");
    var mobileNav = document.querySelector('nav[aria-label="Navigasi seluler"]');
    [header, mobileNav].forEach(function (el) {
      if (!el || !isElementVisible(el)) return;
      var style = window.getComputedStyle(el);
      if (style.position === "sticky" || style.position === "fixed") {
        var r = el.getBoundingClientRect();
        if (r.top <= 4 && r.bottom > maxBottom) {
          maxBottom = r.bottom;
        }
      }
    });
    return Math.ceil(maxBottom);
  }

  function clamp(val, min, max) {
    if (max < min) return min;
    return Math.max(min, Math.min(max, val));
  }

  function renderCopy(stepNum, target) {
    var stepDef = STEPS[stepNum];
    var copy = stepDef.getContent(target);

    if (stepNumEl) stepNumEl.textContent = String(stepNum);
    if (resumeNumEl) resumeNumEl.textContent = String(stepNum);

    if (progressWrap) progressWrap.setAttribute("aria-valuenow", String(stepNum));
    if (progressFill) progressFill.style.width = (stepNum / TOTAL_STEPS) * 100 + "%";

    dots.forEach(function (dot) {
      var dotNum = parseInt(dot.dataset.tourDot || "0", 10);
      var active = dotNum === stepNum;
      var visited = dotNum < stepNum;
      dot.classList.toggle("w-5", active);
      dot.classList.toggle("w-2.5", !active);
      dot.classList.toggle("bg-cadmium", active);
      dot.classList.toggle("bg-blueprint", visited);
      dot.classList.toggle("bg-vellum", !active && !visited);
    });

    if (tagEl) tagEl.textContent = copy.tag || "";
    if (titleEl) titleEl.textContent = copy.title || "";
    if (bodyEl) bodyEl.textContent = copy.body || "";

    if (tipEl) {
      if (copy.tip) {
        tipEl.textContent = copy.tip;
        tipEl.classList.remove("hidden");
      } else {
        tipEl.textContent = "";
        tipEl.classList.add("hidden");
      }
    }

    if (prevBtn) {
      var atStart = stepNum <= 1;
      prevBtn.disabled = atStart;
      prevBtn.classList.toggle("opacity-40", atStart);
      prevBtn.classList.toggle("cursor-not-allowed", atStart);
    }
    if (nextBtn) nextBtn.classList.toggle("hidden", stepNum >= TOTAL_STEPS);
    if (completeBtn) completeBtn.classList.toggle("hidden", stepNum < TOTAL_STEPS);
  }

  function applyCutoutRect(rect) {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var pad = 8;

    var left = Math.max(0, Math.round(rect.left - pad));
    var top = Math.max(0, Math.round(rect.top - pad));
    var right = Math.min(vw, Math.round(rect.right + pad));
    var bottom = Math.min(vh, Math.round(rect.bottom + pad));
    var width = Math.max(0, right - left);
    var height = Math.max(0, bottom - top);

    if (scrimTop) {
      scrimTop.style.top = "0px";
      scrimTop.style.left = "0px";
      scrimTop.style.width = vw + "px";
      scrimTop.style.height = top + "px";
    }
    if (scrimBottom) {
      scrimBottom.style.top = bottom + "px";
      scrimBottom.style.left = "0px";
      scrimBottom.style.width = vw + "px";
      scrimBottom.style.height = Math.max(0, vh - bottom) + "px";
    }
    if (scrimLeft) {
      scrimLeft.style.top = top + "px";
      scrimLeft.style.left = "0px";
      scrimLeft.style.width = left + "px";
      scrimLeft.style.height = height + "px";
    }
    if (scrimRight) {
      scrimRight.style.top = top + "px";
      scrimRight.style.left = right + "px";
      scrimRight.style.width = Math.max(0, vw - right) + "px";
      scrimRight.style.height = height + "px";
    }

    if (ring) {
      ring.style.top = top + "px";
      ring.style.left = left + "px";
      ring.style.width = width + "px";
      ring.style.height = height + "px";
    }

    return { left: left, top: top, right: right, bottom: bottom, width: width, height: height };
  }

  function positionPopover(box) {
    if (!popover) return;
    var isMobile = window.innerWidth < 640;
    if (isMobile || !box || box.width === 0 || box.height === 0) {
      popover.setAttribute("data-placement", isMobile ? "mobile" : "floating");
      popover.style.top = "";
      popover.style.left = "";
      if (!isMobile) {
        popover.style.right = "16px";
        popover.style.bottom = "16px";
      } else {
        popover.style.right = "";
        popover.style.bottom = "";
      }
      return;
    }

    popover.style.right = "";
    popover.style.bottom = "";

    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var popRect = popover.getBoundingClientRect();
    var popW = popRect.width || 384;
    var popH = popRect.height || 260;
    var gap = 16;
    var edgeMargin = 12;
    var stickyTop = getStickyHeaderBottom() + 10;

    var spaceBelow = vh - box.bottom - gap - edgeMargin;
    var spaceAbove = box.top - stickyTop - gap;
    var spaceRight = vw - box.right - gap - edgeMargin;
    var spaceLeft = box.left - gap - edgeMargin;

    var stepDef = STEPS[currentStep];
    var pref = (stepDef && stepDef.preferred) || "bottom";
    var order = [pref, "bottom", "top", "right", "left"].filter(function (v, idx, arr) {
      return arr.indexOf(v) === idx;
    });

    var chosen = null;
    for (var i = 0; i < order.length; i++) {
      var dir = order[i];
      if (dir === "bottom" && spaceBelow >= popH) {
        chosen = "bottom";
        break;
      }
      if (dir === "top" && spaceAbove >= popH) {
        chosen = "top";
        break;
      }
      if (dir === "right" && spaceRight >= popW) {
        chosen = "right";
        break;
      }
      if (dir === "left" && spaceLeft >= popW) {
        chosen = "left";
        break;
      }
    }

    var targetCenterX = box.left + box.width / 2;
    var targetCenterY = box.top + box.height / 2;
    var pTop = 0;
    var pLeft = 0;

    if (chosen === "bottom") {
      pTop = box.bottom + gap;
      pLeft = clamp(targetCenterX - popW / 2, edgeMargin, vw - popW - edgeMargin);
      popover.style.setProperty("--arrow-left", clamp(targetCenterX - pLeft - 7, 16, popW - 28) + "px");
    } else if (chosen === "top") {
      pTop = box.top - gap - popH;
      pLeft = clamp(targetCenterX - popW / 2, edgeMargin, vw - popW - edgeMargin);
      popover.style.setProperty("--arrow-left", clamp(targetCenterX - pLeft - 7, 16, popW - 28) + "px");
    } else if (chosen === "right") {
      pLeft = box.right + gap;
      pTop = clamp(targetCenterY - popH / 2, stickyTop, vh - popH - edgeMargin);
      popover.style.setProperty("--arrow-top", clamp(targetCenterY - pTop - 7, 24, popH - 28) + "px");
    } else if (chosen === "left") {
      pLeft = box.left - gap - popW;
      pTop = clamp(targetCenterY - popH / 2, stickyTop, vh - popH - edgeMargin);
      popover.style.setProperty("--arrow-top", clamp(targetCenterY - pTop - 7, 24, popH - 28) + "px");
    } else {
      chosen = "floating";
      pLeft = vw - popW - 16;
      pTop = vh - popH - 16;
    }

    popover.setAttribute("data-placement", chosen);
    popover.style.left = Math.round(pLeft) + "px";
    popover.style.top = Math.round(pTop) + "px";
    if (arrow) {
      arrow.style.display = chosen === "floating" ? "none" : "";
    }
  }

  function reposition() {
    if (!isTourVisible) return;
    if (activeTarget && isElementVisible(activeTarget)) {
      var box = applyCutoutRect(activeTarget.getBoundingClientRect());
      positionPopover(box);
    } else {
      applyCutoutRect({ left: 0, top: 0, right: 0, bottom: 0 });
      positionPopover(null);
    }
  }

  function scheduleReposition() {
    if (!isTourVisible) return;
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = window.requestAnimationFrame(function () {
      rafId = null;
      reposition();
    });
  }

  function scrollTargetIntoView(target, stepDef) {
    if (!target || !isElementVisible(target)) return;
    var rect = target.getBoundingClientRect();
    var isMobile = window.innerWidth < 640;
    var stickyTop = getStickyHeaderBottom() + 12;
    var behavior = respectsReducedMotion() ? "auto" : "smooth";

    if (isMobile) {
      document.body.classList.add("atr-tour-mobile-space");
      var desiredMobileY = Math.max(0, window.scrollY + rect.top - stickyTop);
      if (Math.abs(rect.top - stickyTop) > 16) {
        window.scrollTo({ top: desiredMobileY, behavior: behavior });
      }
      return;
    }

    document.body.classList.remove("atr-tour-mobile-space");
    var popRect = popover ? popover.getBoundingClientRect() : { height: 260 };
    var popH = popRect.height || 260;

    if (stepDef && stepDef.preferred === "top") {
      var topClearance = stickyTop + popH + 22;
      if (rect.top < topClearance || rect.bottom > window.innerHeight - 16) {
        var idealTop =
          rect.height <= window.innerHeight - topClearance - 16
            ? window.scrollY + rect.top - topClearance
            : window.scrollY + rect.top - stickyTop;
        window.scrollTo({ top: Math.max(0, idealTop), behavior: behavior });
      }
      return;
    }

    if (rect.top < stickyTop || rect.bottom > window.innerHeight - 20) {
      window.scrollTo({
        top: Math.max(0, window.scrollY + rect.top - stickyTop),
        behavior: behavior,
      });
    }
  }

  function hideSpotlightElements() {
    isTourVisible = false;
    clearRepositionTimers();
    stopObservingTarget();
    document.body.classList.remove("atr-tour-mobile-space");
    scrimPanels.forEach(function (panel) {
      panel.classList.add("hidden");
    });
    if (ring) ring.classList.add("hidden");
    if (popover) popover.classList.add("hidden");
  }

  function hideResumePill() {
    if (resumeBox) resumeBox.classList.add("hidden");
  }

  function showResumePill(stepNum) {
    hideSpotlightElements();
    if (resumeNumEl) resumeNumEl.textContent = String(stepNum);
    if (resumeBox) resumeBox.classList.remove("hidden");
  }

  function activateStepOnCurrentPage(stepNum) {
    var stepDef = STEPS[stepNum];
    if (!stepDef) return;

    currentStep = stepNum;
    hideResumePill();

    if (typeof stepDef.beforeShow === "function") {
      stepDef.beforeShow();
    }

    window.requestAnimationFrame(function () {
      var target = findStepTarget(stepDef);
      ensureRevealed(target);
      renderCopy(stepNum, target);

      stopObservingTarget();
      activeTarget = target;

      scrimPanels.forEach(function (panel) {
        panel.classList.remove("hidden");
      });
      if (ring) ring.classList.remove("hidden");
      if (popover) popover.classList.remove("hidden");
      isTourVisible = true;

      if (target && typeof ResizeObserver === "function") {
        resizeObserver = new ResizeObserver(scheduleReposition);
        resizeObserver.observe(target);
      }

      scrollTargetIntoView(target, stepDef);
      reposition();

      clearRepositionTimers();
      [80, 220, 460].forEach(function (ms) {
        repositionTimers.push(window.setTimeout(reposition, ms));
      });
    });
  }

  function goToStep(stepNum) {
    if (isNavigating) return;
    var clamped = Math.max(1, Math.min(TOTAL_STEPS, stepNum));
    var targetDef = STEPS[clamped];
    if (!targetDef) return;

    var curPath = normPath(window.location.pathname);
    var samePage = curPath === targetDef.route;

    if (samePage) {
      if (targetDef.route === normPath(brpUrl) && window.history && typeof window.history.replaceState === "function") {
        var nextUrl = new URL(window.location.href);
        if (targetDef.tab === "sync") {
          nextUrl.searchParams.set("tab", "sync");
        } else {
          nextUrl.searchParams.delete("tab");
        }
        window.history.replaceState({}, "", nextUrl.toString());
      }
      persistState({ action: "step", step: clamped });
      activateStepOnCurrentPage(clamped);
      return;
    }

    isNavigating = true;
    persistState({ action: "step", step: clamped }, 800).then(function () {
      window.location.assign(targetDef.url);
    });
  }

  function dismissTour() {
    root.dataset.tourActive = "false";
    hideSpotlightElements();
    hideResumePill();
    persistState({ action: "dismiss" });
  }

  function completeTour() {
    if (isNavigating) return;
    isNavigating = true;
    root.dataset.tourActive = "false";
    try {
      window.sessionStorage.setItem(TOAST_SESSION_KEY, "1");
    } catch (e) {
      // Ignore storage errors
    }
    hideSpotlightElements();
    hideResumePill();
    persistState({ action: "complete" }, 800).then(function () {
      window.location.assign(homeUrl);
    });
  }

  function replayTour() {
    if (isNavigating) return;
    root.dataset.tourActive = "true";
    currentStep = 1;
    var onHome = normPath(window.location.pathname) === normPath(homeUrl);
    if (onHome) {
      persistState({ action: "reset" });
      activateStepOnCurrentPage(1);
      return;
    }
    isNavigating = true;
    persistState({ action: "reset" }, 800).then(function () {
      window.location.assign(homeUrl);
    });
  }

  function resumeTour() {
    var targetDef = STEPS[currentStep] || STEPS[1];
    if (normPath(window.location.pathname) === targetDef.route) {
      activateStepOnCurrentPage(currentStep);
      return;
    }
    isNavigating = true;
    persistState({ action: "step", step: currentStep }, 800).then(function () {
      window.location.assign(targetDef.url);
    });
  }

  function maybeShowCompletionToast() {
    if (normPath(window.location.pathname) !== normPath(homeUrl)) return;
    var flagged = false;
    try {
      flagged = window.sessionStorage.getItem(TOAST_SESSION_KEY) === "1";
      if (flagged) window.sessionStorage.removeItem(TOAST_SESSION_KEY);
    } catch (e) {
      flagged = false;
    }
    if (!flagged) return;

    window.setTimeout(function () {
      if (typeof window.atrToast === "function") {
        window.atrToast(
          "Tur selesai! Kamu siap mengatur matkul, jadwal, dan tugasmu.",
          "success"
        );
      }
    }, 80);
  }

  // Event listeners
  if (prevBtn) {
    prevBtn.addEventListener("click", function () {
      if (currentStep > 1) goToStep(currentStep - 1);
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener("click", function () {
      if (currentStep < TOTAL_STEPS) goToStep(currentStep + 1);
    });
  }

  if (completeBtn) {
    completeBtn.addEventListener("click", completeTour);
  }

  dismissBtns.forEach(function (btn) {
    btn.addEventListener("click", dismissTour);
  });

  if (resumeGoBtn) {
    resumeGoBtn.addEventListener("click", resumeTour);
  }

  // Scrim click intentionally does NOT dismiss: pulses ring as gentle hint
  scrimPanels.forEach(function (panel) {
    panel.addEventListener("click", function () {
      if (!ring) return;
      ring.classList.remove("atr-tour-ring-pulse");
      void ring.offsetWidth;
      ring.classList.add("atr-tour-ring-pulse");
    });
  });

  document.addEventListener("click", function (event) {
    var opener = event.target.closest ? event.target.closest("[data-tutorial-open]") : null;
    if (!opener) return;
    event.preventDefault();
    var parentDetails = opener.closest("details");
    if (parentDetails) {
      parentDetails.removeAttribute("open");
    }
    replayTour();
  });

  document.addEventListener("keydown", function (event) {
    if (!isTourVisible) return;
    if (event.key === "Escape") {
      event.preventDefault();
      dismissTour();
      return;
    }
    var tag = (event.target && event.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (event.key === "ArrowRight" && currentStep < TOTAL_STEPS) {
      event.preventDefault();
      goToStep(currentStep + 1);
    } else if (event.key === "ArrowLeft" && currentStep > 1) {
      event.preventDefault();
      goToStep(currentStep - 1);
    }
  });

  window.addEventListener("scroll", scheduleReposition, { passive: true });
  window.addEventListener("resize", scheduleReposition, { passive: true });
  document.addEventListener(
    "toggle",
    function () {
      if (isTourVisible) {
        scheduleReposition();
        window.setTimeout(reposition, 60);
      }
    },
    true
  );

  // Initialize on load
  maybeShowCompletionToast();

  if (root.dataset.tourActive === "true") {
    var curPath = normPath(window.location.pathname);
    var forceReplay = root.dataset.tourForceReplay === "true";

    if (forceReplay) {
      currentStep = 1;
      if (curPath === normPath(homeUrl)) {
        if (window.history && typeof window.history.replaceState === "function") {
          var cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete("tutorial");
          window.history.replaceState({}, "", cleanUrl.toString());
        }
        persistState({ action: "reset" });
        activateStepOnCurrentPage(1);
      } else {
        isNavigating = true;
        persistState({ action: "reset" }, 800).then(function () {
          window.location.assign(homeUrl);
        });
      }
    } else {
      var currentDef = STEPS[currentStep];
      if (currentDef && curPath === currentDef.route) {
        activateStepOnCurrentPage(currentStep);
      } else {
        showResumePill(currentStep);
      }
    }
  }

  window.ATRTutorial = {
    start: function () {
      replayTour();
    },
    goTo: function (stepNum) {
      goToStep(stepNum);
    },
    dismiss: function () {
      dismissTour();
    },
    resume: function () {
      resumeTour();
    },
    reposition: function () {
      reposition();
    },
  };
})();
