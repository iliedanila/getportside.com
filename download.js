(function () {
  "use strict";

  var DEFAULT_DOWNLOAD_ORIGIN = "https://license.getportside.com";
  var DEFAULT_SITE_KEY = "0x4AAAAAAHEiNXEVXhqQMuqH";
  var TURNSTILE_ACTION = "dmg-download";
  var TURNSTILE_SCRIPT_URL =
    "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

  var SEMVER_RE = /^\d+\.\d+\.\d+$/;
  var SCRIPT_LOAD_TIMEOUT_MS = 10000;
  var SILENT_VERIFY_TIMEOUT_MS = 20000;
  var BUTTON_COOLDOWN_MS = 2000;

  var scriptLoadPromise = null;
  var widgetId = null;
  var activeAttempt = null;
  var attemptSeq = 0;
  var silentTimer = null;

  var shellEl = null;
  var titleEl = null;
  var statusEl = null;
  var mountEl = null;
  var retryBtn = null;
  var closeBtn = null;
  var formEl = null;
  var tokenInputEl = null;

  function isLocalhost() {
    var host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1";
  }

  function getConfig() {
    var downloadOrigin = DEFAULT_DOWNLOAD_ORIGIN;
    var siteKey = DEFAULT_SITE_KEY;
    if (isLocalhost()) {
      try {
        var params = new URLSearchParams(window.location.search);
        var overrideOrigin = params.get("download_origin");
        if (
          overrideOrigin &&
          /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(overrideOrigin)
        ) {
          downloadOrigin = overrideOrigin.replace(/\/+$/, "");
        }
        var overrideKey = params.get("turnstile_sitekey");
        if (overrideKey && /^[A-Za-z0-9_-]{8,128}$/.test(overrideKey)) {
          siteKey = overrideKey;
        }
      } catch (_err) {
        // Fall back to defaults on malformed URLs.
      }
    }
    return {
      downloadOrigin: downloadOrigin,
      siteKey: siteKey,
    };
  }

  function clearSilentTimer() {
    if (silentTimer !== null) {
      clearTimeout(silentTimer);
      silentTimer = null;
    }
  }

  function armVerifyTimeout(attemptId) {
    clearSilentTimer();
    silentTimer = setTimeout(function () {
      failAttempt(
        attemptId,
        "Verification timed out",
        "Browser verification did not respond in time. Please try again."
      );
    }, SILENT_VERIFY_TIMEOUT_MS);
  }

  function releaseFocusFromShell(fallbackEl) {
    if (!shellEl) {
      return;
    }
    var active = document.activeElement;
    if (active && shellEl.contains(active)) {
      if (fallbackEl && !fallbackEl.disabled && typeof fallbackEl.focus === "function") {
        fallbackEl.focus();
      } else if (typeof active.blur === "function") {
        active.blur();
      }
    }
  }

  function setShellState(state, heading, message, showRetry, focusFallback) {
    if (!shellEl) {
      return;
    }
    var visible = state === "interactive" || state === "error";
    if (!visible) {
      releaseFocusFromShell(focusFallback);
    }
    shellEl.setAttribute("data-state", state);
    shellEl.setAttribute("aria-hidden", visible ? "false" : "true");
    if (heading !== undefined && titleEl) {
      titleEl.textContent = heading;
    }
    if (message !== undefined && statusEl) {
      statusEl.textContent = message;
    }
    if (retryBtn) {
      retryBtn.hidden = !showRetry;
    }
    if (visible && closeBtn) {
      closeBtn.focus();
    }
  }

  function restoreButton(attempt) {
    if (!attempt || !attempt.button) {
      return;
    }
    attempt.button.disabled = false;
    attempt.button.removeAttribute("aria-busy");
    attempt.button.textContent = attempt.originalText;
  }

  function teardownWidget(targetId) {
    if (
      typeof targetId === "string" &&
      targetId !== "" &&
      window.turnstile &&
      typeof window.turnstile.remove === "function"
    ) {
      try {
        window.turnstile.remove(targetId);
      } catch (_err) {
        // Ignore teardown errors on already-removed widgets.
      }
    }
    if (widgetId === targetId) {
      widgetId = null;
      if (mountEl) {
        mountEl.innerHTML = "";
      }
    }
  }

  function scheduleWidgetTeardown(targetId) {
    if (typeof targetId !== "string" || targetId === "") {
      if (widgetId === null && mountEl) {
        mountEl.innerHTML = "";
      }
      return;
    }
    // Defer removal off Turnstile's own callback stack frame, guarded by ID so
    // a newer attempt's widget is never removed.
    setTimeout(function () {
      teardownWidget(targetId);
    }, 0);
  }

  function cancelAttempt(restoreFocus) {
    clearSilentTimer();
    var previous = activeAttempt;
    activeAttempt = null;
    var oldWidgetId = widgetId;
    if (previous) {
      restoreButton(previous);
    }
    setShellState(
      "idle",
      "",
      "",
      false,
      restoreFocus && previous ? previous.button : null
    );
    teardownWidget(oldWidgetId);
  }

  function failAttempt(attemptId, heading, message) {
    if (!activeAttempt || activeAttempt.id !== attemptId || activeAttempt.failed) {
      return;
    }
    clearSilentTimer();
    activeAttempt.failed = true;
    var oldWidgetId = widgetId;
    restoreButton(activeAttempt);
    setShellState("error", heading, message, true);
    scheduleWidgetTeardown(oldWidgetId);
  }

  function buildDownloadActionUrl(downloadOrigin, version, placement) {
    var target = new URL(downloadOrigin + "/d/" + version);
    if (placement) {
      target.searchParams.set("src", placement);
    }
    try {
      var currentParams = new URLSearchParams(window.location.search);
      var utmKeys = ["utm_source", "utm_medium", "utm_campaign"];
      for (var i = 0; i < utmKeys.length; i++) {
        var val = currentParams.get(utmKeys[i]);
        if (val && val.trim().length > 0 && val.trim().length <= 64) {
          target.searchParams.set(utmKeys[i], val.trim());
        }
      }
    } catch (_err) {
      // Ignore malformed page query params.
    }
    return target.toString();
  }

  function submitVerifiedDownload(attempt, token) {
    var cfg = getConfig();
    var actionUrl = buildDownloadActionUrl(
      cfg.downloadOrigin,
      attempt.version,
      attempt.placement
    );

    try {
      window.dispatchEvent(
        new CustomEvent("portside:download-verified", {
          detail: {
            placement: attempt.placement,
            version: attempt.version,
          },
        })
      );
    } catch (_err) {
      // Analytics dispatch must never block the download.
    }

    // Reuse a persistent hidden form rather than synchronously detaching a
    // temporary form right after form.submit(), which can cancel submissions
    // in WebKit/Safari.
    if (formEl && tokenInputEl) {
      formEl.action = actionUrl;
      tokenInputEl.value = token;
      formEl.submit();
    }

    clearSilentTimer();
    var oldWidgetId = widgetId;
    activeAttempt = null;
    setShellState("idle", "", "", false, attempt.button);
    scheduleWidgetTeardown(oldWidgetId);

    setTimeout(function () {
      if (tokenInputEl && !activeAttempt) {
        tokenInputEl.value = "";
      }
      restoreButton(attempt);
    }, BUTTON_COOLDOWN_MS);
  }

  function loadTurnstileScript() {
    if (window.turnstile && typeof window.turnstile.render === "function") {
      return Promise.resolve(window.turnstile);
    }
    if (scriptLoadPromise) {
      return scriptLoadPromise;
    }

    scriptLoadPromise = new Promise(function (resolve, reject) {
      var settled = false;
      var script = document.createElement("script");
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      script.defer = true;

      var timer = setTimeout(function () {
        if (settled) {
          return;
        }
        settled = true;
        scriptLoadPromise = null;
        if (script.parentNode) {
          script.parentNode.removeChild(script);
        }
        reject(new Error("turnstile_load_timeout"));
      }, SCRIPT_LOAD_TIMEOUT_MS);

      script.onload = function () {
        if (settled) {
          return;
        }
        clearTimeout(timer);
        if (window.turnstile && typeof window.turnstile.render === "function") {
          settled = true;
          resolve(window.turnstile);
        } else {
          settled = true;
          scriptLoadPromise = null;
          if (script.parentNode) {
            script.parentNode.removeChild(script);
          }
          reject(new Error("turnstile_unavailable"));
        }
      };

      script.onerror = function () {
        if (settled) {
          return;
        }
        clearTimeout(timer);
        settled = true;
        scriptLoadPromise = null;
        if (script.parentNode) {
          script.parentNode.removeChild(script);
        }
        reject(new Error("turnstile_load_failed"));
      };

      document.head.appendChild(script);
    });

    return scriptLoadPromise;
  }

  function renderAndExecute(turnstileApi, attemptId) {
    if (widgetId !== null) {
      teardownWidget(widgetId);
    }
    var cfg = getConfig();
    var renderedId;
    try {
      renderedId = turnstileApi.render(mountEl, {
        sitekey: cfg.siteKey,
        action: TURNSTILE_ACTION,
        execution: "render",
        appearance: "interaction-only",
        theme: "light",
        callback: function (token) {
          if (!activeAttempt || activeAttempt.id !== attemptId || activeAttempt.failed) {
            return;
          }
          submitVerifiedDownload(activeAttempt, token);
        },
        "before-interactive-callback": function () {
          if (!activeAttempt || activeAttempt.id !== attemptId || activeAttempt.failed) {
            return;
          }
          clearSilentTimer();
          setShellState(
            "interactive",
            "Quick browser check",
            "Complete this brief check to start your Portside download.",
            false
          );
        },
        "after-interactive-callback": function () {
          if (!activeAttempt || activeAttempt.id !== attemptId || activeAttempt.failed) {
            return;
          }
          if (statusEl) {
            statusEl.textContent = "Starting your download…";
          }
          armVerifyTimeout(attemptId);
        },
        "error-callback": function () {
          failAttempt(
            attemptId,
            "Verification did not finish",
            "Could not verify your browser right now. Please try again."
          );
        },
        "expired-callback": function () {
          failAttempt(
            attemptId,
            "Verification expired",
            "The browser check expired before the download started. Please try again."
          );
        },
        "timeout-callback": function () {
          failAttempt(
            attemptId,
            "Verification timed out",
            "The browser check took too long to respond. Please try again."
          );
        },
      });
    } catch (_err) {
      renderedId = null;
    }

    if (typeof renderedId !== "string" || renderedId === "") {
      failAttempt(
        attemptId,
        "Verification could not start",
        "Could not start browser verification right now. Please try again."
      );
      return;
    }
    widgetId = renderedId;
  }

  function startDownload(button) {
    if (activeAttempt && !activeAttempt.failed) {
      return;
    }

    var version = (button.getAttribute("data-analytics-version") || "").trim();
    var placement = (button.getAttribute("data-analytics-download") || "direct").trim();
    if (!SEMVER_RE.test(version)) {
      return;
    }

    attemptSeq += 1;
    var currentId = attemptSeq;
    var originalText = button.textContent;
    activeAttempt = {
      id: currentId,
      button: button,
      originalText: originalText,
      placement: placement,
      version: version,
      failed: false,
    };

    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = button.classList.contains("btn")
      ? "Starting download…"
      : "Starting…";

    setShellState("verifying", "", "", false);

    loadTurnstileScript()
      .then(
        function (turnstileApi) {
          if (!activeAttempt || activeAttempt.id !== currentId) {
            return;
          }
          armVerifyTimeout(currentId);
          renderAndExecute(turnstileApi, currentId);
        },
        function () {
          failAttempt(
            currentId,
            "Could not reach verification",
            "Could not load Cloudflare Turnstile to verify your download. Allow challenges.cloudflare.com or try again."
          );
        }
      );
  }

  function wireDownloadGate() {
    shellEl = document.getElementById("download-gate");
    titleEl = document.getElementById("download-gate-title");
    statusEl = document.getElementById("download-gate-status");
    mountEl = document.getElementById("download-gate-turnstile");
    retryBtn = document.getElementById("download-gate-retry");
    closeBtn = document.getElementById("download-gate-close");
    formEl = document.getElementById("download-gate-form");
    tokenInputEl = document.getElementById("download-gate-token");

    if (!shellEl || !mountEl || !formEl || !tokenInputEl) {
      return;
    }

    var triggers = document.querySelectorAll("button[data-analytics-download]");
    for (var i = 0; i < triggers.length; i++) {
      triggers[i].addEventListener("click", function (event) {
        startDownload(event.currentTarget);
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        cancelAttempt(true);
      });
    }

    if (retryBtn) {
      retryBtn.addEventListener("click", function () {
        if (!activeAttempt || !activeAttempt.button) {
          cancelAttempt(true);
          return;
        }
        var targetButton = activeAttempt.button;
        activeAttempt = null;
        startDownload(targetButton);
      });
    }

    shellEl.addEventListener("click", function (event) {
      if (event.target === shellEl) {
        cancelAttempt(true);
      }
    });

    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape") {
        return;
      }
      var state = shellEl.getAttribute("data-state");
      if (state === "interactive" || state === "error") {
        cancelAttempt(true);
      }
    });

    window.addEventListener("pageshow", function (event) {
      if (event && event.persisted) {
        cancelAttempt(false);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wireDownloadGate);
  } else {
    wireDownloadGate();
  }
})();
