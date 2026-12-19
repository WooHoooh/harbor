(function () {
  "use strict";

  var LOGIN_URL = "/api/auth/login";
  var CONFIGURED_MESSAGE = "PIN is not set yet. Open Harbor setup to create one.";
  var OUTDATED_MESSAGE = "Harbor server is out of date. Restart Harbor to load the PIN login.";
  var MALFORMED_MESSAGE = "Harbor sent a malformed auth response. Restart Harbor to load the PIN login.";
  var REQUEST_TIMEOUT_MS = 15000;
  var MAX_PIN_LENGTH = 8;
  var COPY_FEEDBACK_MS = 1800;

  var state = {
    deviceId: "",
    configured: true,
    busy: false,
    visible: false,
    error: "",
    errorKind: "",
    retryable: false,
    retrying: false
  };

  var els = null;
  var returnFocus = null;
  var copyTimer = 0;
  var shakeTimer = 0;
  var activeRequest = null;
  var attemptToken = 0;

  var api = {
    show: show,
    hide: hide,
    setBusy: setBusy,
    setError: setError,
    setDeviceId: setDeviceId,
    onUnlock: null,
    onRetry: null
  };

  window.HarborLock = api;

  function textValue(value) {
    if (typeof value === "string") return value.trim();
    if (value == null) return "";
    return String(value).trim();
  }

  function normalizeMessage(value) {
    return textValue(value).slice(0, 500);
  }

  function normalizeDeviceId(value) {
    return textValue(value).slice(0, 200);
  }

  function focusElement(node) {
    if (!node || typeof node.focus !== "function") return;
    try {
      node.focus({ preventScroll: true });
    } catch (error) {
      try { node.focus(); } catch (ignored) { /* The control may be disabled. */ }
    }
  }

  function ensureMounted() {
    if (els) return true;
    if (!document.body) return false;

    var overlay = document.createElement("div");
    overlay.id = "lockScreen";
    overlay.className = "lock-screen";
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
    overlay.innerHTML =
      '<div class="lock-card" id="lockCard" role="dialog" aria-modal="true" aria-labelledby="lockTitle" aria-describedby="lockSubtitle" tabindex="-1">' +
        '<div class="lock-brand">' +
          '<img class="lock-mark" src="harbor-mark.svg" width="28" height="28" alt="" draggable="false">' +
          '<span class="lock-brand-name">Harbor</span>' +
        '</div>' +
        '<div class="lock-intro">' +
          '<h1 class="lock-title" id="lockTitle">Unlock Harbor</h1>' +
          '<p class="lock-subtitle" id="lockSubtitle">Enter your PIN to open this dashboard.</p>' +
        '</div>' +
        '<div class="lock-device">' +
          '<span class="lock-device-label">Device ID</span>' +
          '<code class="lock-device-id" id="lockDeviceId" aria-live="polite">Not assigned</code>' +
          '<button class="lock-copy" id="lockCopy" type="button" aria-label="Copy device ID">Copy</button>' +
        '</div>' +
        '<span class="lock-sr" id="lockCopyStatus" role="status" aria-live="polite"></span>' +
        '<form class="lock-form" id="lockForm" novalidate>' +
          '<label class="lock-label" for="lockPin">PIN</label>' +
          '<input class="lock-input" id="lockPin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="current-password" maxlength="8" autofocus spellcheck="false" autocapitalize="off" autocorrect="off" placeholder="Enter PIN">' +
          '<button class="lock-submit" id="lockSubmit" type="submit">Unlock</button>' +
        '</form>' +
        '<p class="lock-error" id="lockError" role="alert" aria-live="assertive" aria-atomic="true"></p>' +
        '<a class="lock-setup" id="lockSetup" href="/setup" hidden>Open setup</a>' +
        '<button class="lock-retry" id="lockRetry" type="button" hidden>Retry status check</button>' +
      '</div>';

    document.body.appendChild(overlay);

    els = {
      overlay: overlay,
      card: overlay.querySelector("#lockCard"),
      device: overlay.querySelector("#lockDeviceId"),
      copy: overlay.querySelector("#lockCopy"),
      copyStatus: overlay.querySelector("#lockCopyStatus"),
      form: overlay.querySelector("#lockForm"),
      input: overlay.querySelector("#lockPin"),
      submit: overlay.querySelector("#lockSubmit"),
      error: overlay.querySelector("#lockError"),
      setup: overlay.querySelector("#lockSetup"),
      retry: overlay.querySelector("#lockRetry")
    };

    els.form.addEventListener("submit", onSubmit);
    els.copy.addEventListener("click", onCopy);
    els.retry.addEventListener("click", onRetryClick);
    els.input.addEventListener("input", onInput);
    els.card.addEventListener("animationend", function (event) {
      if (event.animationName === "lock-rise") els.overlay.classList.remove("is-visible");
    });
    document.addEventListener("keydown", onKeydown, true);
    return true;
  }

  function setAppInert(locked) {
    var app = document.querySelector(".app");
    if (!app) return;
    if (locked) app.setAttribute("inert", "");
    else app.removeAttribute("inert");
  }

  function renderDevice() {
    if (!els) return;
    var value = state.deviceId;
    els.device.classList.toggle("is-missing", !value);
    if (value) {
      els.device.textContent = value;
      els.device.setAttribute("title", value);
    } else {
      if (state.retrying) els.device.textContent = "Checking for device ID…";
      else if (state.retryable) els.device.textContent = "Not available from server";
      else els.device.textContent = "Not assigned";
      els.device.removeAttribute("title");
    }
  }

  function renderRetry() {
    if (!els) return;
    var visible = state.retryable || state.retrying;
    els.retry.hidden = !visible;
    els.retry.disabled = state.retrying || state.busy;
    els.retry.textContent = state.retrying ? "Checking…" : "Retry status check";
    els.retry.setAttribute("aria-busy", state.retrying ? "true" : "false");
  }

  function syncControls() {
    if (!els) return;
    var disabled = state.busy || !state.configured;
    els.input.disabled = disabled;
    els.submit.disabled = disabled;
    els.copy.disabled = state.busy || state.retrying || !state.deviceId;
    document.documentElement.classList.toggle("harbor-lock-unconfigured", !state.configured);
    els.form.classList.toggle("is-disabled", !state.configured);
    els.overlay.classList.toggle("is-busy", state.busy);
    els.overlay.classList.toggle("is-checking", state.retrying);
    els.overlay.setAttribute("aria-busy", state.busy || state.retrying ? "true" : "false");
    els.submit.textContent = state.busy ? "Unlocking…" : "Unlock";
    els.submit.hidden = !state.configured;
    if (els.setup) els.setup.hidden = state.configured;
    if (state.error && state.configured && state.errorKind !== "status") els.input.setAttribute("aria-invalid", "true");
    else els.input.removeAttribute("aria-invalid");
    renderRetry();
  }

  function resetCopyFeedback() {
    if (copyTimer) {
      window.clearTimeout(copyTimer);
      copyTimer = 0;
    }
    if (!els) return;
    els.copy.textContent = "Copy";
    els.copyStatus.textContent = "";
  }

  function setCopyFeedback(label, announcement) {
    if (!els) return;
    if (copyTimer) window.clearTimeout(copyTimer);
    els.copy.textContent = label;
    els.copyStatus.textContent = announcement;
    copyTimer = window.setTimeout(function () {
      copyTimer = 0;
      if (!els) return;
      els.copy.textContent = "Copy";
      els.copyStatus.textContent = "";
    }, COPY_FEEDBACK_MS);
  }

  function pulseError() {
    if (!els) return;
    if (shakeTimer) window.clearTimeout(shakeTimer);
    els.overlay.classList.remove("is-visible");
    els.card.classList.remove("is-shaking");
    var reduceMotion = typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) return;
    void els.card.offsetWidth;
    els.card.classList.add("is-shaking");
    shakeTimer = window.setTimeout(function () {
      shakeTimer = 0;
      if (els) els.card.classList.remove("is-shaking");
    }, 280);
  }

  function focusInitial() {
    if (!els || !state.visible) return;
    if (state.retryable || state.retrying) focusElement(els.retry);
    else if (state.configured) focusElement(els.input);
    else if (els.setup) focusElement(els.setup);
    else focusElement(els.card);
  }

  function paint(options) {
    if (!els || !state.visible) return;
    var opts = options || {};
    document.documentElement.classList.add("harbor-locked");
    setAppInert(true);
    els.overlay.hidden = false;
    els.overlay.setAttribute("aria-hidden", "false");

    if (opts.resetPin) els.input.value = "";
    renderDevice();
    setError(state.error, state.errorKind);
    syncControls();

    if (opts.animate) els.overlay.classList.add("is-visible");
    focusInitial();
  }

  function show(options) {
    var next = options && typeof options === "object" ? options : {};
    var wasVisible = state.visible;

    if (Object.prototype.hasOwnProperty.call(next, "deviceId")) {
      state.deviceId = normalizeDeviceId(next.deviceId);
    }
    if (Object.prototype.hasOwnProperty.call(next, "configured")) {
      state.configured = next.configured !== false;
    }

    state.busy = false;
    state.visible = true;
    state.retryable = next.retryable === true;
    state.retrying = false;
    state.error = state.configured ? normalizeMessage(next.error) : CONFIGURED_MESSAGE;
    state.errorKind = state.error && state.retryable ? "status" : (state.error ? "form" : "");

    if (!wasVisible) {
      var active = document.activeElement;
      returnFocus = active && active !== document.body ? active : null;
    }

    if (!ensureMounted()) {
      document.documentElement.classList.add("harbor-locked");
      return;
    }

    paint({ resetPin: !wasVisible, animate: !wasVisible });
  }

  function hide() {
    var wasVisible = state.visible;
    state.visible = false;
    state.busy = false;
    state.error = "";
    state.errorKind = "";
    state.retryable = false;
    state.retrying = false;
    attemptToken += 1;

    if (activeRequest) {
      try { activeRequest.abort(); } catch (error) { /* Already settled. */ }
      activeRequest = null;
    }

    document.documentElement.classList.remove("harbor-locked");
    document.documentElement.classList.remove("harbor-lock-unconfigured");
    setAppInert(false);

    if (els) {
      els.overlay.classList.remove("is-visible", "is-busy", "is-checking");
      els.overlay.hidden = true;
      els.overlay.setAttribute("aria-hidden", "true");
      els.overlay.setAttribute("aria-busy", "false");
      els.input.value = "";
      els.input.removeAttribute("aria-invalid");
      els.error.textContent = "";
      resetCopyFeedback();
      syncControls();
    }

    if (wasVisible && returnFocus && document.contains(returnFocus)) {
      focusElement(returnFocus);
    }
    returnFocus = null;
  }

  function setBusy(value) {
    state.busy = Boolean(value);
    if (els) syncControls();
  }

  function setError(message, kind) {
    state.error = normalizeMessage(message);
    state.errorKind = state.error ? (kind === "status" ? "status" : "form") : "";
    if (!els) return;
    els.error.textContent = state.error;
    if (state.error && state.configured && state.errorKind !== "status") els.input.setAttribute("aria-invalid", "true");
    else els.input.removeAttribute("aria-invalid");
  }

  function setDeviceId(value) {
    state.deviceId = normalizeDeviceId(value);
    if (!els) return;
    resetCopyFeedback();
    renderDevice();
    syncControls();
  }

  function onRetryClick() {
    if (!els || !state.visible || state.retrying || state.busy || !state.retryable) return;
    if (typeof api.onRetry !== "function") {
      setError("Retry is not available. Reload Harbor and try again.", "status");
      syncControls();
      return;
    }

    state.retrying = true;
    setError("");
    renderDevice();
    syncControls();
    focusElement(els.retry);

    var pending;
    try {
      pending = api.onRetry();
    } catch (error) {
      pending = null;
    }

    if (!pending || typeof pending.then !== "function") {
      state.retrying = false;
      if (!state.error) setError("Harbor did not answer the status check. Try again.", "status");
      renderDevice();
      syncControls();
      return;
    }

    pending.then(function () {
      state.retrying = false;
      if (!els) return;
      renderDevice();
      syncControls();
      if (state.retryable && !state.error) focusElement(els.retry);
    }, function () {
      state.retrying = false;
      if (!els) return;
      if (!state.error) setError("Harbor did not answer the status check. Try again.", "status");
      renderDevice();
      syncControls();
      focusElement(els.retry);
    });
  }

  function onInput() {
    if (!els) return;
    var digits = els.input.value.replace(/[^0-9]/g, "").slice(0, MAX_PIN_LENGTH);
    if (els.input.value !== digits) els.input.value = digits;
    if (state.error && state.errorKind !== "status") setError("");
  }

  function onKeydown(event) {
    if (!state.visible || !els || event.key !== "Tab") return;
    var focusables = Array.prototype.slice.call(
      els.card.querySelectorAll("button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")
    ).filter(function (node) {
      return !node.hidden && node.getAttribute("aria-hidden") !== "true";
    });
    if (!focusables.length) {
      event.preventDefault();
      focusElement(els.card);
      return;
    }
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    var active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !els.card.contains(active)) {
        event.preventDefault();
        focusElement(last);
      }
    } else if (active === last || !els.card.contains(active)) {
      event.preventDefault();
      focusElement(first);
    }
  }

  function parsePayload(raw) {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (error) { return null; }
  }

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function responseContentType(response) {
    try {
      return response.headers && typeof response.headers.get === "function"
        ? response.headers.get("content-type") || ""
        : "";
    } catch (error) {
      return "";
    }
  }

  function responseLooksHtml(response, raw) {
    return /text\/html|application\/xhtml\+xml/i.test(responseContentType(response)) ||
      /^(?:<!doctype\s+html|<html\b|<)/i.test(String(raw || "").trim());
  }

  function responseLooksJson(response) {
    return /[/+]json\b/i.test(responseContentType(response));
  }

  function looksLikeJson(raw) {
    return /^[{\[]/.test(String(raw || "").trim());
  }

  function failureMessageForResponse(response, raw, payload) {
    if (response.status === 404 || responseLooksHtml(response, raw)) return OUTDATED_MESSAGE;
    if (!payload && String(raw || "").trim()) {
      return looksLikeJson(raw) || responseLooksJson(response) ? MALFORMED_MESSAGE : OUTDATED_MESSAGE;
    }
    return "";
  }

  function firstString() {
    for (var index = 0; index < arguments.length; index += 1) {
      var value = arguments[index];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  }

  function retryHeaderSeconds(response) {
    var header = "";
    try {
      header = response.headers && typeof response.headers.get === "function"
        ? response.headers.get("retry-after") || ""
        : "";
    } catch (error) { header = ""; }
    if (!header) return null;

    var numeric = Number(header);
    if (Number.isFinite(numeric) && numeric > 0) return Math.ceil(numeric);
    var timestamp = Date.parse(header);
    if (Number.isFinite(timestamp)) {
      var seconds = Math.ceil((timestamp - Date.now()) / 1000);
      if (seconds > 0) return seconds;
    }
    return null;
  }

  function retrySeconds(response, payload) {
    var header = retryHeaderSeconds(response);
    if (header != null) return header;
    if (!payload || typeof payload !== "object") return null;

    var candidates = [
      payload.retryAfter,
      payload.retry_after,
      payload.retryAfterSeconds,
      payload.retry_after_seconds,
      payload.retrySeconds,
      payload.retry_seconds,
      payload.retryIn,
      payload.retry_in,
      payload.retryInSeconds,
      payload.retry_in_seconds
    ];
    for (var index = 0; index < candidates.length; index += 1) {
      var value = candidates[index];
      var seconds = typeof value === "number" ? value : Number(value);
      if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
    }
    return null;
  }

  function formatSeconds(seconds) {
    return seconds === 1 ? "1 second" : seconds + " seconds";
  }

  function defaultStatusMessage(status) {
    if (status === 400) return "That PIN was not accepted.";
    if (status === 401) return "That PIN is not correct.";
    if (status === 403) return "This device is not allowed to unlock Harbor.";
    if (status === 429) return "Too many attempts.";
    if (status === 404) return OUTDATED_MESSAGE;
    if (status >= 500) return "Harbor could not complete the unlock. Try again.";
    return "Harbor could not unlock. Try again.";
  }

  function serverErrorMessage(response, payload) {
    var nested = payload && payload.error && typeof payload.error === "object"
      ? payload.error.message
      : "";
    var message = firstString(
      payload && payload.error,
      payload && payload.message,
      payload && payload.detail,
      nested
    );
    if (!message) message = defaultStatusMessage(response.status);

    if (response.status === 429) {
      var seconds = retrySeconds(response, payload);
      if (seconds != null && !/\b\d+\s*(?:s|secs?|seconds?)\b/i.test(message)) {
        message = message.replace(/[.!?\s]+$/, "") + ". Try again in " + formatSeconds(seconds) + ".";
      }
    }
    return normalizeMessage(message);
  }

  function rejectLogin(message) {
    if (!els || !state.visible) return;
    setBusy(false);
    setError(message);
    els.input.value = "";
    focusElement(els.input);
    pulseError();
  }

  function onSubmit(event) {
    if (event) event.preventDefault();
    if (!els || !state.visible || state.busy || !state.configured) return;

    var pin = els.input.value.trim();
    if (!pin) {
      setError("Enter your PIN.");
      focusElement(els.input);
      pulseError();
      return;
    }

    setError("");
    attemptToken += 1;
    var token = attemptToken;
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timeout = 0;
    activeRequest = controller;
    setBusy(true);

    if (controller) {
      timeout = window.setTimeout(function () {
        try { controller.abort(); } catch (error) { /* Already settled. */ }
      }, REQUEST_TIMEOUT_MS);
    }

    (async function run() {
      try {
        var response = await fetch(LOGIN_URL, {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            "Accept": "application/json"
          },
          body: JSON.stringify({ pin: pin, deviceId: state.deviceId }),
          signal: controller ? controller.signal : undefined
        });
        var raw = await response.text();
        var payload = parsePayload(raw);

        if (token !== attemptToken || !state.visible) return;

        var responseProblem = failureMessageForResponse(response, raw, payload);
        if (responseProblem) {
          rejectLogin(responseProblem);
          return;
        }

        if (!response.ok) {
          rejectLogin(serverErrorMessage(response, payload));
          return;
        }

        if (!isRecord(payload)) {
          rejectLogin(MALFORMED_MESSAGE);
          return;
        }

        if (payload.ok === false) {
          rejectLogin(OUTDATED_MESSAGE);
          return;
        }

        if (payload.authenticated !== true) {
          rejectLogin(firstString(payload.error, payload.message) || "Harbor did not confirm the unlock. Try again.");
          return;
        }

        if (typeof api.onUnlock === "function") {
          try { api.onUnlock(payload); } catch (error) { console.error("Harbor unlock handler failed.", error); }
        }
        document.documentElement.classList.remove("harbor-locked");
        hide();
      } catch (error) {
        if (token !== attemptToken || !state.visible) return;
        rejectLogin(error && error.name === "AbortError"
          ? "Harbor did not respond. Try again."
          : "Could not reach Harbor. Check the connection and try again.");
      } finally {
        if (timeout) window.clearTimeout(timeout);
        if (activeRequest === controller) activeRequest = null;
        if (token === attemptToken && state.visible) setBusy(false);
      }
    }());
  }

  function legacyCopy(value) {
    var area = null;
    var copied = false;
    try {
      area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "");
      area.setAttribute("aria-hidden", "true");
      area.className = "lock-copy-source";
      area.style.position = "fixed";
      area.style.top = "0";
      area.style.left = "-9999px";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.focus();
      area.select();
      if (typeof area.setSelectionRange === "function") area.setSelectionRange(0, value.length);
      copied = typeof document.execCommand === "function" && document.execCommand("copy");
    } catch (error) {
      copied = false;
    }
    if (area && area.parentNode) area.parentNode.removeChild(area);
    if (els && state.visible) focusElement(els.copy);
    return Boolean(copied);
  }

  function selectDeviceText() {
    if (!els) return;
    try {
      var selection = window.getSelection && window.getSelection();
      if (!selection) return;
      var range = document.createRange();
      range.selectNodeContents(els.device);
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (error) { /* Selection is a fallback only. */ }
  }

  async function onCopy(event) {
    if (event) event.preventDefault();
    if (!els || !state.deviceId || state.busy) return;

    var copied = false;
    var canUseClipboard = typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function" &&
      window.isSecureContext !== false;

    if (canUseClipboard) {
      try {
        await navigator.clipboard.writeText(state.deviceId);
        copied = true;
      } catch (error) {
        copied = false;
      }
    }
    if (!copied) copied = legacyCopy(state.deviceId);

    if (copied) {
      setCopyFeedback("Copied", "Device ID copied.");
    } else {
      selectDeviceText();
      setCopyFeedback("Select and copy", "Copy failed. The device ID is selected; press Control+C to copy.");
    }
  }

  if (document.body) {
    ensureMounted();
  } else {
    document.addEventListener("DOMContentLoaded", function () {
      ensureMounted();
      if (state.visible) paint({ resetPin: true, animate: true });
    }, { once: true });
  }
}());
