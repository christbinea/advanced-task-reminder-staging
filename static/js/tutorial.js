(function () {
  "use strict";

  var modal = document.querySelector("[data-tutorial-modal]");
  if (!modal) return;

  var TOTAL_STEPS = 5;
  var currentStep = parseInt(modal.dataset.initialStep || "1", 10);
  if (Number.isNaN(currentStep) || currentStep < 1 || currentStep > TOTAL_STEPS) {
    currentStep = 1;
  }
  var updateUrl = modal.dataset.updateUrl || "/onboarding/update/";
  var lastFocused = null;

  var stepPanels = Array.prototype.slice.call(modal.querySelectorAll("[data-tutorial-step]"));
  var stepPills = Array.prototype.slice.call(modal.querySelectorAll("[data-tutorial-pill]"));
  var stepNumEl = modal.querySelector("[data-tutorial-step-num]");
  var progressBarWrap = modal.querySelector("[data-tutorial-progressbar]");
  var progressBarFill = modal.querySelector("[data-tutorial-progress]");
  var prevBtn = modal.querySelector("[data-tutorial-prev]");
  var nextBtn = modal.querySelector("[data-tutorial-next]");
  var completeBtn = modal.querySelector("[data-tutorial-complete]");
  var dismissBtns = Array.prototype.slice.call(modal.querySelectorAll("[data-tutorial-dismiss]"));
  var actionLinks = Array.prototype.slice.call(modal.querySelectorAll("[data-tutorial-action-link]"));

  function getCsrfToken() {
    var input = modal.querySelector("[data-tutorial-csrf]");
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

  function persistState(payload) {
    if (!updateUrl || typeof fetch !== "function") return;
    var token = getCsrfToken();
    try {
      fetch(updateUrl, {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-CSRFToken": token,
        },
        body: JSON.stringify(payload),
      }).catch(function () {
        // Non-blocking background sync
      });
    } catch (e) {
      // Ignore network issues during navigation
    }
  }

  function isOpen() {
    return !modal.classList.contains("hidden");
  }

  function renderStep(stepNum) {
    var clamped = Math.max(1, Math.min(TOTAL_STEPS, stepNum));
    currentStep = clamped;

    stepPanels.forEach(function (panel) {
      var panelStep = parseInt(panel.dataset.tutorialStep || "0", 10);
      panel.classList.toggle("hidden", panelStep !== clamped);
    });

    stepPills.forEach(function (pill) {
      var pillStep = parseInt(pill.dataset.tutorialPill || "0", 10);
      var active = pillStep === clamped;
      if (active) {
        pill.setAttribute("aria-current", "step");
        pill.classList.add("bg-cadmium", "text-carbon", "border-carbon");
        pill.classList.remove("bg-vellum", "text-graphite", "border-carbon/30");
      } else {
        pill.removeAttribute("aria-current");
        pill.classList.remove("bg-cadmium", "text-carbon", "border-carbon");
        pill.classList.add("bg-vellum", "text-graphite", "border-carbon/30");
      }
    });

    if (stepNumEl) {
      stepNumEl.textContent = String(clamped);
    }

    var pct = (clamped / TOTAL_STEPS) * 100;
    if (progressBarWrap) {
      progressBarWrap.setAttribute("aria-valuenow", String(clamped));
    }
    if (progressBarFill) {
      progressBarFill.style.width = pct + "%";
    }

    if (prevBtn) {
      var atStart = clamped <= 1;
      prevBtn.disabled = atStart;
      prevBtn.classList.toggle("opacity-40", atStart);
      prevBtn.classList.toggle("cursor-not-allowed", atStart);
    }

    if (nextBtn) {
      nextBtn.classList.toggle("hidden", clamped >= TOTAL_STEPS);
    }
    if (completeBtn) {
      completeBtn.classList.toggle("hidden", clamped < TOTAL_STEPS);
    }
  }

  function goTo(stepNum, options) {
    var opts = options || {};
    renderStep(stepNum);
    if (opts.persist !== false && modal.dataset.isNewUser === "true") {
      persistState({ action: "step", step: currentStep });
    }
  }

  function openModal(startStep) {
    lastFocused = document.activeElement;
    modal.classList.remove("hidden");
    modal.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    renderStep(typeof startStep === "number" ? startStep : 1);
    modal.focus({ preventScroll: true });
  }

  function closeModal() {
    modal.classList.add("hidden");
    modal.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    if (lastFocused && typeof lastFocused.focus === "function") {
      lastFocused.focus();
    }
    lastFocused = null;
  }

  function dismissTutorial() {
    modal.dataset.isNewUser = "false";
    persistState({ action: "dismiss" });
    closeModal();
  }

  function completeTutorial() {
    modal.dataset.isNewUser = "false";
    try {
      if (window.ATRBits && typeof window.ATRBits.sparkAt === "function" && completeBtn) {
        window.ATRBits.sparkAt(completeBtn, { count: 14 });
      }
      if (typeof window.atrToast === "function") {
        window.atrToast("Panduan selesai! Kamu siap mengatur tugas & jadwalmu.", "success");
      }
    } catch (e) {
      // Optional feedback helpers
    }
    persistState({ action: "complete" });
    closeModal();
  }

  if (prevBtn) {
    prevBtn.addEventListener("click", function () {
      if (currentStep > 1) goTo(currentStep - 1);
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener("click", function () {
      if (currentStep < TOTAL_STEPS) goTo(currentStep + 1);
    });
  }

  if (completeBtn) {
    completeBtn.addEventListener("click", completeTutorial);
  }

  dismissBtns.forEach(function (btn) {
    btn.addEventListener("click", dismissTutorial);
  });

  stepPills.forEach(function (pill) {
    pill.addEventListener("click", function () {
      var target = parseInt(pill.dataset.tutorialPill || "1", 10);
      goTo(target);
    });
  });

  actionLinks.forEach(function (link) {
    link.addEventListener("click", function () {
      modal.dataset.isNewUser = "false";
      persistState({ action: "dismiss" });
    });
  });

  modal.addEventListener("click", function (event) {
    if (event.target === modal) {
      dismissTutorial();
    }
  });

  document.addEventListener("keydown", function (event) {
    if (!isOpen()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      dismissTutorial();
      return;
    }
    var tag = (event.target && event.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (event.key === "ArrowRight" && currentStep < TOTAL_STEPS) {
      event.preventDefault();
      goTo(currentStep + 1);
    } else if (event.key === "ArrowLeft" && currentStep > 1) {
      event.preventDefault();
      goTo(currentStep - 1);
    }
  });

  document.addEventListener("click", function (event) {
    var opener = event.target.closest ? event.target.closest("[data-tutorial-open]") : null;
    if (!opener) return;
    event.preventDefault();
    var parentDetails = opener.closest("details");
    if (parentDetails) {
      parentDetails.removeAttribute("open");
    }
    var requestedStep = parseInt(opener.dataset.tutorialOpen || "1", 10);
    openModal(Number.isNaN(requestedStep) ? 1 : requestedStep);
  });

  if (modal.dataset.autoOpen === "true") {
    openModal(currentStep);
  } else {
    renderStep(currentStep);
  }

  window.ATRTutorial = {
    open: function (step) {
      openModal(typeof step === "number" ? step : 1);
    },
    close: function () {
      closeModal();
    },
    goTo: function (step) {
      goTo(step);
    },
  };
})();
