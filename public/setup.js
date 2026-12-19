(function () {
  "use strict";

  var STATUS_URL = "/api/setup/status";
  var SETUP_URL = "/api/setup";
  var STARTUP_URL = "/api/setup/startup";
  var PIN_RE = /^[0-9]{4,8}$/;

  var state = {
    status: null,
    busy: false,
    startupEnabled: false
  };

  var els = {};

  function byId(id) {
    return document.getElementById(id);
  }

  function setError(node, message) {
    if (node) node.textContent = message || "";
  }

  function errorText(payload, fallback) {
    if (payload && typeof payload.error === "string" && payload.error.trim()) return payload.error.trim();
    if (payload && payload.error && typeof payload.error.message === "string" && payload.error.message.trim()) {
      return payload.error.message.trim();
    }
    if (payload && typeof payload.message === "string" && payload.message.trim()) return payload.message.trim();
    return fallback;
  }

  function showView(id) {
    ["loadingView", "formView", "configuredView", "lockedView", "doneView", "blockedView"].forEach(function (viewId) {
      var view = byId(viewId);
      if (view) view.hidden = viewId !== id;
    });
  }

  async function requestJson(url, options) {
    var opts = options || {};
    var headers = { "Accept": "application/json" };
    if (opts.body) headers["Content-Type"] = "application/json";
    var response = await fetch(url, {
      method: opts.method || "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: headers,
      body: opts.body,
      signal: opts.signal
    });
    var raw = await response.text();
    var payload = null;
    try { payload = raw ? JSON.parse(raw) : null; } catch (error) { payload = null; }
    return { response: response, payload: payload };
  }

  function focusField(node) {
    if (!node || typeof node.focus !== "function") return;
    try { node.focus({ preventScroll: true }); } catch (error) { try { node.focus(); } catch (ignored) { /* ignore */ } }
  }

  function setSubmitBusy(busy, label) {
    els.submit.disabled = busy;
    els.submit.textContent = busy ? label : "Finish setup";
  }

  function digitsOnly(event) {
    var input = event.target;
    var digits = input.value.replace(/[^0-9]/g, "").slice(0, 8);
    if (input.value !== digits) input.value = digits;
    input.removeAttribute("aria-invalid");
  }

  function startupLabel(startup) {
    if (!startup || typeof startup !== "object") return "";
    if (startup.error) return startup.error;
    if (startup.message) return startup.message;
    return startup.enabled ? "Harbor will start when you sign in to Windows." : "Harbor does not start with Windows.";
  }

  function renderStartupState(startup) {
    state.startupEnabled = Boolean(startup && startup.enabled);
    var card = els.configuredStartup;
    card.classList.toggle("is-ok", state.startupEnabled && !(startup && startup.error));
    card.classList.toggle("is-error", Boolean(startup && startup.error));
    els.startupStatusText.textContent = startupLabel(startup);
    els.startupToggle.textContent = state.startupEnabled ? "Turn off start with Windows" : "Start Harbor with Windows";
  }

  async function onStartupToggle() {
    if (state.busy) return;
    state.busy = true;
    setError(els.configuredError, "");
    els.startupToggle.disabled = true;
    els.startupStatusText.textContent = "Waiting for administrator permission…";
    var wanted = !state.startupEnabled;
    try {
      var result = await requestJson(STARTUP_URL, {
        method: "POST",
        body: JSON.stringify({ enabled: wanted })
      });
      var payload = result.payload;
      if (result.response.ok && payload && payload.ok === true) {
        renderStartupState(payload);
      } else {
        renderStartupState({
          enabled: state.startupEnabled,
          error: errorText(payload, "Windows startup was not changed.")
        });
      }
    } catch (error) {
      renderStartupState({ enabled: state.startupEnabled, error: "Could not reach Harbor. Try again." });
    } finally {
      state.busy = false;
      els.startupToggle.disabled = false;
    }
  }

  async function onStartupRetry() {
    if (state.busy) return;
    setError(els.doneError, "");
    els.startupRetry.disabled = true;
    els.startupRetry.textContent = "Waiting for permission…";
    els.doneStartup.classList.remove("is-error");
    els.doneStartupText.textContent = "Waiting for administrator permission…";
    try {
      var result = await requestJson(STARTUP_URL, {
        method: "POST",
        body: JSON.stringify({ enabled: true })
      });
      var payload = result.payload;
      if (result.response.ok && payload && payload.ok === true && payload.enabled === true) {
        els.doneStartup.classList.add("is-ok");
        els.doneStartupText.textContent = payload.message || "Harbor will start when you sign in to Windows.";
        els.startupRetry.hidden = true;
      } else {
        els.doneStartup.classList.add("is-error");
        els.doneStartupText.textContent = errorText(payload, "Windows startup was not enabled.");
      }
    } catch (error) {
      els.doneStartup.classList.add("is-error");
      els.doneStartupText.textContent = "Could not reach Harbor. Try again.";
    } finally {
      els.startupRetry.disabled = false;
      els.startupRetry.textContent = "Try again";
    }
  }

  function showDone(payload) {
    els.pin.value = "";
    els.confirm.value = "";
    setError(els.doneError, "");
    setError(els.error, "");
    els.doneStartup.hidden = true;
    els.doneStartup.classList.remove("is-ok", "is-error");
    els.startupRetry.hidden = true;
    els.doneText.textContent = payload.authenticated === true
      ? "Your PIN is saved. Harbor is unlocked in this browser."
      : "Your PIN is saved. Open Harbor and enter your PIN to unlock it.";
    var startup = payload.startup || {};
    if (startup.requested) {
      els.doneStartup.hidden = false;
      els.doneStartupText.textContent = startupLabel(startup);
      if (startup.enabled === true && !startup.error) {
        els.doneStartup.classList.add("is-ok");
      } else {
        els.doneStartup.classList.add("is-error");
        els.startupRetry.hidden = false;
      }
    }
    showView("doneView");
    focusField(els.doneOpen);
  }

  async function onSubmit(event) {
    if (event) event.preventDefault();
    if (state.busy) return;
    var pin = els.pin.value.trim();
    var confirmPin = els.confirm.value.trim();
    els.pin.removeAttribute("aria-invalid");
    els.confirm.removeAttribute("aria-invalid");
    setError(els.error, "");

    if (!PIN_RE.test(pin)) {
      els.pin.setAttribute("aria-invalid", "true");
      setError(els.error, "Use a PIN of 4 to 8 digits.");
      focusField(els.pin);
      return;
    }
    if (pin !== confirmPin) {
      els.confirm.setAttribute("aria-invalid", "true");
      setError(els.error, "The PINs do not match.");
      focusField(els.confirm);
      return;
    }

    var startWithWindows = !els.startupOption.hidden && els.startup.checked;
    state.busy = true;
    setSubmitBusy(true, "Finishing setup…");
    try {
      var result = await requestJson(SETUP_URL, {
        method: "POST",
        body: JSON.stringify({ pin: pin, confirmPin: confirmPin, startWithWindows: startWithWindows })
      });
      var payload = result.payload;
      if (!result.response.ok || !payload || payload.ok !== true) {
        if (result.response.status === 409) {
          setError(els.error, errorText(payload, "Harbor is already set up. Reload this page."));
        } else {
          setError(els.error, errorText(payload, "Setup could not be saved. Try again."));
        }
        if (result.response.status === 409) {
          focusField(els.pin);
        }
        return;
      }
      state.status = payload;
      showDone(payload);
    } catch (error) {
      setError(els.error, "Could not reach Harbor. Make sure the server is running, then try again.");
    } finally {
      state.busy = false;
      setSubmitBusy(false);
    }
  }

  async function loadStatus() {
    try {
      var result = await requestJson(STATUS_URL);
      if (result.response.status === 403) {
        showView("blockedView");
        return;
      }
      var payload = result.payload;
      if (!result.response.ok || !payload || payload.ok !== true) {
        byId("loadingText").textContent = errorText(payload, "Harbor setup could not be loaded. Make sure the Harbor server is running, then reload this page.");
        showView("loadingView");
        return;
      }
      state.status = payload;
      if (!payload.configured) {
        if (!payload.startup || payload.startup.supported !== true) {
          els.startupOption.hidden = true;
          els.startup.checked = false;
        }
        showView("formView");
        focusField(els.pin);
        return;
      }
      if (payload.authenticated) {
        els.configuredText.textContent = "Harbor is unlocked in this browser. You can change whether it starts with Windows here.";
        var startup = payload.startup || {};
        if (startup.supported === true && startup.available !== false) {
          els.configuredStartup.hidden = false;
          renderStartupState(startup);
        } else {
          els.configuredStartup.hidden = true;
        }
        showView("configuredView");
        return;
      }
      showView("lockedView");
    } catch (error) {
      byId("loadingText").textContent = "Could not reach Harbor. Make sure the server is running, then reload this page.";
      showView("loadingView");
    }
  }

  function init() {
    els = {
      form: byId("setupForm"),
      pin: byId("setupPin"),
      confirm: byId("setupConfirm"),
      startupOption: byId("startupOption"),
      startup: byId("setupStartup"),
      error: byId("setupError"),
      submit: byId("setupSubmit"),
      configuredText: byId("configuredText"),
      configuredStartup: byId("configuredStartup"),
      configuredError: byId("configuredError"),
      startupStatusText: byId("startupStatusText"),
      startupToggle: byId("startupToggle"),
      doneText: byId("doneText"),
      doneStartup: byId("doneStartup"),
      doneStartupText: byId("doneStartupText"),
      startupRetry: byId("startupRetry"),
      doneError: byId("doneError"),
      doneOpen: byId("doneOpen")
    };
    if (els.form) els.form.addEventListener("submit", onSubmit);
    if (els.pin) els.pin.addEventListener("input", digitsOnly);
    if (els.confirm) els.confirm.addEventListener("input", digitsOnly);
    if (els.startupToggle) els.startupToggle.addEventListener("click", onStartupToggle);
    if (els.startupRetry) els.startupRetry.addEventListener("click", onStartupRetry);
    loadStatus();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
}());
