(function (root) {
  "use strict";

  var doc = root.document;
  if (!doc) return;
  if (root.HarborAudioBg && root.HarborAudioBg.__module) return;

  var LAYER_ID = "audioBg";
  var BAR_COUNT = 48;
  var BAR_GAP = 4;
  var FFT_SIZE = 2048;
  var MAX_PIXEL_RATIO = 2;
  var AUDIBLE_THRESHOLD = 0.0018;
  var AUDIBLE_HOLD_MS = 250;
  var SILENCE_HOLD_MS = 1400;
  var LEVELS_URL = "/api/audio/levels";
  var LEVELS_ACTIVE_INTERVAL = 32;
  var LEVELS_IDLE_INTERVAL = 200;
  var LEVELS_TIMEOUT_MS = 4000;
  var LEVELS_GRACE_MS = 1400;
  var DISPLAY_ATTACK_MS = 55;
  var DISPLAY_RELEASE_MS = 240;
  var DISPLAY_DEADZONE = 0.003;
  var PEAK_FALL_PER_SECOND = 0.42;
  var FALLBACK_ACCENT = "#eeeeee";

  var state = {
    mode: "dots",
    capturing: false,
    ambient: false,
    audible: false,
    starting: false,
    sourceKind: "",
    error: "",
    startSeq: 0,
    stream: null,
    context: null,
    inputNode: null,
    analyser: null,
    data: null,
    wave: null,
    bandData: null,
    bandRanges: null,
    ambientData: null,
    displayBands: null,
    peakBands: null,
    hasDisplay: false,
    lastDrawAt: 0,
    raf: 0,
    rafType: "",
    lastAudibleAt: 0,
    loudSince: 0,
    accent: null,
    accentKey: "",
    layer: null,
    canvas: null,
    gfx: null,
    gfxCanvas: null,
    listeners: [],
    follow: false,
    detectTimer: 0,
    system: { available: false, active: false, bands: null, lastBands: null, loading: false, lastFetch: 0, lastGoodAt: 0, failures: 0, seq: 0 }
  };

  function warn(message) {
    if (root.HarborAudioBg && root.HarborAudioBg.log) root.HarborAudioBg.log.push(String(message));
    if (root.console && typeof root.console.warn === "function") root.console.warn("[HarborAudioBg] " + message);
  }

  function now() {
    try {
      if (root.performance && typeof root.performance.now === "function") return root.performance.now();
    } catch (error) {   }
    return Date.now();
  }

  function audioCtor() {
    return root.AudioContext || root.webkitAudioContext || null;
  }

  function mediaDevices() {
    return (root.navigator && root.navigator.mediaDevices) || null;
  }

  function canUseMicrophone() {
    var media = mediaDevices();
    return Boolean(audioCtor() && media && typeof media.getUserMedia === "function");
  }

  function canUseDisplay() {
    var media = mediaDevices();
    return Boolean(audioCtor() && media && typeof media.getDisplayMedia === "function");
  }

  function snapshot() {
    return {
      supported: canUseMicrophone(),
      starting: state.starting,
      capturing: state.capturing,
      ambient: state.ambient,
      audible: state.audible,
      source: state.sourceKind,
      error: state.error,
      systemActive: state.system.active,
      systemAvailable: state.system.available
    };
  }

  function notify() {
    var snap = snapshot();
    state.listeners.slice().forEach(function (listener) {
      try {
        listener(snap);
      } catch (error) {
        warn("state listener failed: " + (error && error.message ? error.message : String(error)));
      }
    });
  }

  function stopTracks(stream) {
    if (!stream) return;
    try {
      if (typeof stream.getTracks === "function") {
        stream.getTracks().forEach(function (track) {
          if (track && typeof track.stop === "function") {
            try { track.stop(); } catch (error) {   }
          }
        });
      }
    } catch (error) {
      warn("could not stop tracks: " + error.message);
    }
  }

  function ensureLayer() {
    if (state.layer && state.layer.isConnected) return state.layer;
    var existing = doc.getElementById(LAYER_ID);
    if (existing) {
      state.layer = existing;
      state.canvas = existing.querySelector ? existing.querySelector("canvas") : null;
      state.gfx = null;
      state.gfxCanvas = null;
      return existing;
    }
    if (!doc.body) return null;
    var layer = doc.createElement("div");
    layer.id = LAYER_ID;
    layer.className = "audio-bg";
    layer.setAttribute("aria-hidden", "true");
    layer.setAttribute("role", "presentation");
    var canvas = doc.createElement("canvas");
    canvas.className = "audio-bg-canvas";
    canvas.setAttribute("aria-hidden", "true");
    layer.appendChild(canvas);

    var vanta = doc.getElementById("vantaBg");
    if (vanta && vanta.parentNode) vanta.parentNode.insertBefore(layer, vanta.nextSibling || null);
    else doc.body.insertBefore(layer, doc.body.firstChild || null);
    state.layer = layer;
    state.canvas = canvas;
    state.gfx = null;
    state.gfxCanvas = null;
    return layer;
  }

  function contextFor(canvas) {
    if (!canvas || typeof canvas.getContext !== "function") return null;
    if (state.gfx && state.gfxCanvas === canvas) return state.gfx;
    var gfx = null;
    try {
      gfx = canvas.getContext("2d");
    } catch (error) {
      gfx = null;
    }
    state.gfx = gfx;
    state.gfxCanvas = canvas;
    return gfx;
  }

  function clearCanvas() {
    var canvas = state.canvas;
    var gfx = state.gfx;
    if (!canvas || !gfx) return;
    try {
      if (typeof gfx.setTransform === "function") gfx.setTransform(1, 0, 0, 1, 0, 0);
      gfx.clearRect(0, 0, canvas.width, canvas.height);
    } catch (error) {   }
  }

  function resetDisplaySmoothing() {
    state.displayBands = null;
    state.peakBands = null;
    state.hasDisplay = false;
    state.lastDrawAt = 0;
  }

  function setLayerActive(on) {
    var layer = state.layer || (on ? ensureLayer() : null);
    if (!layer) return;
    layer.classList.toggle("is-active", Boolean(on));
    if (!on) {
      resetDisplaySmoothing();
      clearCanvas();
    }
  }

  function parseColor(value) {
    var text = String(value || "").trim();
    var hex = text.match(/^#([0-9a-f]{6}|[0-9a-f]{3})$/i);
    if (hex) {
      var raw = hex[1];
      if (raw.length === 3) raw = raw.charAt(0) + raw.charAt(0) + raw.charAt(1) + raw.charAt(1) + raw.charAt(2) + raw.charAt(2);
      return {
        r: parseInt(raw.slice(0, 2), 16),
        g: parseInt(raw.slice(2, 4), 16),
        b: parseInt(raw.slice(4, 6), 16)
      };
    }
    var rgb = text.match(/^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i);
    if (rgb) {
      var r = Math.round(Number(rgb[1]));
      var g = Math.round(Number(rgb[2]));
      var b = Math.round(Number(rgb[3]));
      if (r >= 0 && r <= 255 && g >= 0 && g <= 255 && b >= 0 && b <= 255) return { r: r, g: g, b: b };
    }
    return null;
  }

  function themeAccent() {
    var key = "";
    try {
      if (doc.documentElement) {
        key = (doc.documentElement.getAttribute("data-theme-name") || "") + "|" + (doc.documentElement.getAttribute("data-theme") || "");
      }
      if (state.accent && state.accentKey === key) return state.accent;
      var value = "";
      if (typeof root.getComputedStyle === "function") {
        value = root.getComputedStyle(doc.documentElement).getPropertyValue("--accent") || "";
      }
      state.accent = parseColor(value) || parseColor(FALLBACK_ACCENT);
      state.accentKey = key;
      return state.accent;
    } catch (error) {
      return state.accent || parseColor(FALLBACK_ACCENT);
    }
  }

  function currentFrameData() {
    var remote = state.system.available && state.system.bands ? state.system.bands : null;
    if (state.capturing && state.bandData) return state.bandData;
    if (state.capturing && state.data) return state.data;
    if (state.ambient) return remote || state.ambientData;
    return null;
  }

  function drawFrame() {
    var canvas = state.canvas || (state.layer && state.layer.querySelector ? state.layer.querySelector("canvas") : null);
    var data = currentFrameData();
    if (!canvas || !data) return;
    var gfx = contextFor(canvas);
    if (!gfx) return;
    var width = Math.max(1, Math.round(root.innerWidth || canvas.clientWidth || 1280));
    var height = Math.max(1, Math.round(root.innerHeight || canvas.clientHeight || 720));
    var dpr = Math.min(Math.max(Number(root.devicePixelRatio) || 1, 1), MAX_PIXEL_RATIO);
    var pixelWidth = Math.round(width * dpr);
    var pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    try {
      if (typeof gfx.setTransform === "function") gfx.setTransform(dpr, 0, 0, dpr, 0, 0);
      else if (typeof gfx.scale === "function") gfx.scale(dpr, dpr);
      gfx.clearRect(0, 0, width, height);
    } catch (error) {
      return;
    }

    var barCount = BAR_COUNT;
    var gap = BAR_GAP;
    var barWidth = Math.max(1, (width - gap * (barCount - 1)) / barCount);
    var step = data.length === barCount ? 1 : Math.max(1, Math.floor(data.length / barCount));
    var light = false;
    try {
      light = doc.documentElement && doc.documentElement.getAttribute("data-theme") === "light";
    } catch (error) {   }
    var accent = themeAccent();

    if (!state.displayBands) state.displayBands = new Float32Array(barCount);
    if (!state.peakBands) state.peakBands = new Float32Array(barCount);
    var display = state.displayBands;
    var peaks = state.peakBands;
    var frameTime = now();
    var dt = 0.016;
    if (state.hasDisplay) {
      dt = Math.max(0.001, Math.min(0.06, (frameTime - state.lastDrawAt) / 1000));
    } else {
      for (var resetIndex = 0; resetIndex < barCount; resetIndex += 1) {
        display[resetIndex] = 0;
        peaks[resetIndex] = 0;
      }
      state.hasDisplay = true;
    }
    state.lastDrawAt = frameTime;
    var attack = 1 - Math.exp(-dt * 1000 / DISPLAY_ATTACK_MS);
    var release = 1 - Math.exp(-dt * 1000 / DISPLAY_RELEASE_MS);
    var capHeight = Math.max(2, Math.min(4, Math.round(barWidth * 0.28)));
    var peakColor = light
      ? "rgba(" + accent.r + ", " + accent.g + ", " + accent.b + ", 0.94)"
      : "rgba(255, 255, 255, 0.94)";

    for (var index = 0; index < barCount; index += 1) {
      var dataIndex = step === 1 ? index : Math.min(data.length - 1, index * step);
      var target = Math.max(0, Math.min(1, (data[dataIndex] || 0) / 255));
      var current = display[index];
      if (Math.abs(target - current) <= DISPLAY_DEADZONE) target = current;
      if (target > current) current += (target - current) * attack;
      else current += (target - current) * release;
      if (current < 0.003) current = 0;
      display[index] = current;
      var peak = peaks[index];
      if (current >= peak) peak = current;
      else peak = Math.max(current, peak - dt * PEAK_FALL_PER_SECOND);
      peaks[index] = peak;

      var value = current;
      var barHeight = Math.max(6, value * height);
      var x = index * (barWidth + gap);
      var y = height - barHeight;
      var mix = light ? 0.06 + value * 0.08 : 0.10 + value * 0.44;
      var r = Math.round(accent.r + (255 - accent.r) * mix);
      var g = Math.round(accent.g + (255 - accent.g) * mix);
      var b = Math.round(accent.b + (255 - accent.b) * mix);
      var alpha = light
        ? Math.min(0.8, 0.24 + value * 0.56)
        : Math.min(0.95, 0.26 + value * 0.69);
      try {
        gfx.fillStyle = "rgba(" + r + ", " + g + ", " + b + ", " + alpha.toFixed(3) + ")";
        if (typeof gfx.roundRect === "function" && typeof gfx.beginPath === "function" && typeof gfx.fill === "function") {
          var radius = Math.min(barWidth / 2, 6, barHeight / 2);
          gfx.beginPath();
          gfx.roundRect(x, y, barWidth, barHeight, [radius, radius, 0, 0]);
          gfx.fill();
        } else {
          gfx.fillRect(x, y, barWidth, barHeight);
        }
        if (peak > 0.04) {
          var peakHeight = Math.min(height, peak * height);
          var capY = Math.max(0, height - peakHeight - capHeight - (peak - value > 0.02 ? 2 : 0));
          gfx.fillStyle = peakColor;
          if (typeof gfx.roundRect === "function" && typeof gfx.beginPath === "function" && typeof gfx.fill === "function") {
            gfx.beginPath();
            gfx.roundRect(x, capY, barWidth, capHeight, [capHeight / 2, capHeight / 2, capHeight / 2, capHeight / 2]);
            gfx.fill();
          } else {
            gfx.fillRect(x, capY, barWidth, capHeight);
          }
        }
      } catch (error) {
        return;
      }
    }
  }

  function updateVisualizer() {
    var active = state.mode === "visualizer" && state.audible && (state.capturing || state.ambient);
    if (active) {
      var layer = ensureLayer();
      if (!layer) return;
      setLayerActive(true);
      drawFrame();
    } else {
      setLayerActive(false);
    }
  }

  function ambientFrame(time) {
    if (!state.ambientData) state.ambientData = new Uint8Array(BAR_COUNT);
    var seconds = Math.max(0, Number(time) || 0) / 1000;
    var values = state.ambientData;
    for (var index = 0; index < BAR_COUNT; index += 1) {
      var position = index / Math.max(1, BAR_COUNT - 1);
      var wave = 0.5
        + 0.24 * Math.sin(seconds * (2.1 + (index % 7) * 0.27) + index * 0.73)
        + 0.16 * Math.sin(seconds * (4.6 + (index % 5) * 0.39) - index * 0.41)
        + 0.09 * Math.sin(seconds * 8.7 + index * 1.19);
      var shape = 0.78 + 0.22 * Math.cos((position - 0.28) * Math.PI);
      var pulse = 0.14 * Math.pow(0.5 + 0.5 * Math.sin(seconds * Math.PI * 3.5), 6);
      var level = Math.max(0.07, Math.min(0.96, wave * shape + pulse * (1 - position * 0.55)));
      values[index] = Math.round(level * 255);
    }
  }

  function fetchSystemLevels() {
    if (!state.follow || state.capturing || doc.hidden) return;
    if (typeof root.fetch !== "function") return;
    var system = state.system;
    var time = now();
    var gap = system.active ? LEVELS_ACTIVE_INTERVAL : LEVELS_IDLE_INTERVAL;
    if (system.loading) {
      if (time - system.lastFetch < LEVELS_TIMEOUT_MS) return;
      system.loading = false;
    }
    if (time - system.lastFetch < gap) return;
    system.lastFetch = time;
    system.loading = true;
    var seq = (system.seq += 1);
    root.fetch(LEVELS_URL, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Accept": "application/json" }
    }).then(function (response) {
      if (!response || !response.ok) throw new Error("Audio levels request failed.");
      return response.json();
    }).then(function (payload) {
      if (seq !== system.seq) return;
      system.loading = false;
      if (!state.follow || state.capturing) return;
      system.failures = 0;
      var wasAvailable = system.available;
      var wasActive = system.active;
      var source = payload && payload.available === true && Array.isArray(payload.bands) ? payload.bands : null;
      if (!source) {
        if (system.available && system.lastGoodAt && now() - system.lastGoodAt < LEVELS_GRACE_MS) return;
        system.available = false;
        system.active = false;
        system.bands = null;
        system.lastBands = null;
        system.lastGoodAt = 0;
        if (wasAvailable || wasActive) notify();
        return;
      }
      var next = new Uint8Array(BAR_COUNT);
      for (var index = 0; index < BAR_COUNT; index += 1) {
        var value = Math.round(Number(source[index]) || 0);
        next[index] = Math.max(0, Math.min(255, value));
      }
      system.available = true;
      system.active = payload.active === true;
      system.bands = next;
      system.lastBands = next;
      system.lastGoodAt = now();
      if (wasActive !== system.active || !wasAvailable) notify();
    }).catch(function (error) {
      if (seq !== system.seq) return;
      system.loading = false;
      if (!state.follow || state.capturing) return;
      system.failures += 1;
      if (system.available && system.lastGoodAt && now() - system.lastGoodAt < LEVELS_GRACE_MS) return;
      if (system.failures < 2) return;
      var changed = system.available || system.active;
      system.available = false;
      system.active = false;
      system.bands = null;
      system.lastBands = null;
      system.lastGoodAt = 0;
      if (changed) notify();
    });
  }

  function detectTick() {
    if (!state.follow || state.capturing || doc.hidden) return;
    fetchSystemLevels();
  }

  function setFollow(enabled) {
    var next = Boolean(enabled);
    if (state.follow === next) return;
    state.follow = next;
    if (next) {
      state.system.lastFetch = 0;
      state.system.failures = 0;
      state.system.lastGoodAt = 0;
      state.system.lastBands = null;
      if (!state.detectTimer && typeof root.setInterval === "function") {
        state.detectTimer = root.setInterval(detectTick, 200);
      }
      detectTick();
      return;
    }
    if (state.detectTimer) {
      try { root.clearInterval(state.detectTimer); } catch (error) {   }
      state.detectTimer = 0;
    }
    state.system.seq += 1;
    state.system.loading = false;
    state.system.failures = 0;
    state.system.lastGoodAt = 0;
    state.system.lastBands = null;
    var changed = state.system.active || state.system.available;
    state.system.available = false;
    state.system.active = false;
    state.system.bands = null;
    if (changed) notify();
  }

  function scheduleTick() {
    if (state.raf) return;
    if (!doc.hidden && typeof root.requestAnimationFrame === "function") {
      state.rafType = "raf";
      state.raf = root.requestAnimationFrame(tick);
    } else if (typeof root.setTimeout === "function") {
      state.rafType = "timeout";
      state.raf = root.setTimeout(tick, 250);
    }
  }

  function cancelLoop() {
    if (!state.raf) return;
    var id = state.raf;
    state.raf = 0;
    try {
      if (state.rafType === "raf" && typeof root.cancelAnimationFrame === "function") root.cancelAnimationFrame(id);
      else if (typeof root.clearTimeout === "function") root.clearTimeout(id);
    } catch (error) {   }
    state.rafType = "";
  }

  function tick() {
    state.raf = 0;
    var live = Boolean(state.capturing && state.analyser && state.data);
    if (!live && !state.ambient) {
      if (state.audible) {
        state.audible = false;
        updateVisualizer();
        notify();
      }
      return;
    }
    scheduleTick();
    var nextAudible;
    if (live) {
      try {
        state.analyser.getByteFrequencyData(state.data);
      } catch (error) {
        warn("analyser read failed: " + error.message);
        return;
      }
      if (state.bandRanges) fillCaptureBands(state.data);
      var loud = false;
      var measured = false;
      if (state.wave && typeof state.analyser.getFloatTimeDomainData === "function") {
        try {
          state.analyser.getFloatTimeDomainData(state.wave);
          var sumSq = 0;
          for (var sampleIndex = 0; sampleIndex < state.wave.length; sampleIndex += 1) {
            var sample = state.wave[sampleIndex] || 0;
            sumSq += sample * sample;
          }
          var rmsValue = state.wave.length ? Math.sqrt(sumSq / state.wave.length) : 0;
          loud = rmsValue >= AUDIBLE_THRESHOLD;
          measured = true;
        } catch (error) {
          measured = false;
        }
      }
      var total = 0;
      for (var index = 0; index < state.data.length; index += 1) {
        total += state.data[index] || 0;
      }
      var average = state.data.length ? total / state.data.length : 0;
      if (!measured) loud = average >= 4;
      var time = now();
      if (loud) {
        if (!state.loudSince) state.loudSince = time;
        state.lastAudibleAt = time;
      } else {
        state.loudSince = 0;
      }

      var sustained = loud && (time - state.loudSince) >= AUDIBLE_HOLD_MS;
      if (state.audible) {
        nextAudible = loud || (time - state.lastAudibleAt) < SILENCE_HOLD_MS;
      } else {
        nextAudible = sustained;
      }
    } else {
      fetchSystemLevels();
      ambientFrame(now());
      nextAudible = true;
    }
    var changed = nextAudible !== state.audible;
    state.audible = nextAudible;
    updateVisualizer();
    if (changed) notify();
  }

  function buildCaptureBands(rate, binCount) {
    var sampleRate = Number(rate) || 48000;
    var binHz = sampleRate / Math.max(2, binCount * 2);
    var fMin = 45;
    var fMax = Math.min(15000, sampleRate * 0.45);
    if (fMax <= fMin * 2) fMax = sampleRate * 0.45;
    var ranges = [];
    for (var index = 0; index < BAR_COUNT; index += 1) {
      var f0 = fMin * Math.pow(fMax / fMin, index / BAR_COUNT);
      var f1 = fMin * Math.pow(fMax / fMin, (index + 1) / BAR_COUNT);
      var start = Math.floor(f0 / binHz);
      var end = Math.ceil(f1 / binHz);
      if (start < 1) start = 1;
      if (end <= start) end = start + 1;
      if (start > binCount - 1) start = binCount - 1;
      if (end > binCount) end = binCount;
      ranges.push([start, end]);
    }
    return ranges;
  }

  function fillCaptureBands(data) {
    var ranges = state.bandRanges;
    if (!ranges) return;
    if (!state.bandData) state.bandData = new Uint8Array(BAR_COUNT);
    var out = state.bandData;
    for (var index = 0; index < BAR_COUNT; index += 1) {
      var range = ranges[index];
      var peak = 0;
      for (var bin = range[0]; bin < range[1]; bin += 1) {
        var value = data[bin] || 0;
        if (value > peak) peak = value;
      }
      out[index] = peak;
    }
  }

  function addEndedListener(track) {
    if (!track || typeof track.addEventListener !== "function") return;
    try {
      track.addEventListener("ended", function () {
        if (state.capturing) stop();
      });
    } catch (error) {   }
  }

  function cleanupMedia() {
    cancelLoop();
    if (state.context) {
      try { if (state.inputNode && typeof state.inputNode.disconnect === "function") state.inputNode.disconnect(); } catch (error) {   }
      try { if (state.analyser && typeof state.analyser.disconnect === "function") state.analyser.disconnect(); } catch (error) {   }
      var context = state.context;
      try {
        if (typeof context.close === "function") {
          var closing = context.close();
          if (closing && typeof closing.catch === "function") closing.catch(function () {});
        }
      } catch (error) {   }
    }
    stopTracks(state.stream);
    state.stream = null;
    state.context = null;
    state.inputNode = null;
    state.analyser = null;
    state.data = null;
    state.wave = null;
    state.bandData = null;
    state.bandRanges = null;
    state.lastAudibleAt = 0;
    state.loudSince = 0;
  }

  function friendlyError(error, kind) {
    if (error && error.harborFriendly && error.message) return error.message;
    var name = error && error.name;
    if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "AbortError" || name === "SecurityError") {
      return kind === "display"
        ? "Screen or tab audio sharing was cancelled or blocked."
        : "Microphone access was cancelled or blocked.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return kind === "display" ? "No shareable screen or tab was found." : "No microphone was found.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return kind === "display" ? "The shared audio cannot be read." : "The microphone is busy or cannot be read.";
    }
    if (error && error.message) return String(error.message);
    return "Could not start audio capture.";
  }

  function resumeAmbient() {
    if (!state.ambient || state.capturing) return false;
    ambientFrame(now());
    var changed = !state.audible;
    state.audible = true;
    updateVisualizer();
    scheduleTick();
    return changed;
  }

  function failStart(message) {
    state.starting = false;
    state.capturing = false;
    state.audible = false;
    state.error = message;
    resumeAmbient();
    updateVisualizer();
    notify();
    return Promise.resolve(false);
  }

  function start(sourceKind) {
    var kind = sourceKind === "display" ? "display" : "microphone";
    if (state.capturing || state.starting) return Promise.resolve(state.capturing);
    state.error = "";
    if (kind === "display" ? !canUseDisplay() : !canUseMicrophone()) {
      return failStart(kind === "display"
        ? "Tab or screen audio capture is not supported in this browser."
        : "Audio capture is not supported in this browser.");
    }
    var seq = state.startSeq + 1;
    state.startSeq = seq;
    state.starting = true;
    state.sourceKind = kind;
    notify();

    var media = mediaDevices();
    var request;
    try {
      request = kind === "display"
        ? media.getDisplayMedia({ video: true, audio: true })
        : media.getUserMedia({ audio: true, video: false });
    } catch (error) {
      return failStart(friendlyError(error, kind));
    }

    return Promise.resolve(request).then(function (stream) {
      if (seq !== state.startSeq) {
        stopTracks(stream);
        return false;
      }
      if (!stream) throw new Error("No audio stream was returned.");
      var audioTracks = typeof stream.getAudioTracks === "function" ? stream.getAudioTracks() : [];
      if (!audioTracks.length) {
        stopTracks(stream);
        var noAudio = new Error(kind === "display"
          ? "No audio was shared. Pick a tab or screen and turn on Share audio."
          : "No microphone audio track was returned.");
        noAudio.harborFriendly = true;
        throw noAudio;
      }

      state.stream = stream;
      var AudioContextCtor = audioCtor();
      var context = new AudioContextCtor();
      state.context = context;
      var inputNode = context.createMediaStreamSource(stream);
      var analyser = context.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      if (typeof analyser.smoothingTimeConstant === "number") analyser.smoothingTimeConstant = 0.55;
      try {
        if (typeof analyser.minDecibels === "number") analyser.minDecibels = -88;
        if (typeof analyser.maxDecibels === "number") analyser.maxDecibels = -16;
      } catch (error) {   }
      inputNode.connect(analyser);

      var binCount = Math.max(1, Number(analyser.frequencyBinCount) || FFT_SIZE / 2);
      state.inputNode = inputNode;
      state.analyser = analyser;
      state.data = new Uint8Array(binCount);
      state.wave = typeof analyser.getFloatTimeDomainData === "function" ? new Float32Array(analyser.fftSize) : null;
      state.bandRanges = buildCaptureBands(context.sampleRate, binCount);
      state.bandData = new Uint8Array(BAR_COUNT);
      state.capturing = true;
      state.starting = false;
      state.system.seq += 1;
      state.system.loading = false;
      state.audible = false;
      state.lastAudibleAt = 0;
      state.loudSince = 0;
      ensureLayer();
      if (typeof stream.getTracks === "function") stream.getTracks().forEach(addEndedListener);
      if (context && context.state === "suspended" && typeof context.resume === "function") {
        var onResumeError = function () {
          if (!state.capturing || seq !== state.startSeq) return;
          cleanupMedia();
          state.capturing = false;
          state.starting = false;
          state.audible = false;
          state.error = "Audio could not start. Check this browser's autoplay and audio permissions, then try again.";
          updateVisualizer();
          notify();
        };
        try {
          var resuming = context.resume();
          if (resuming && typeof resuming.then === "function") resuming.then(function () {}, onResumeError);
        } catch (error) {
          onResumeError();
        }
      }
      notify();
      scheduleTick();
      return true;
    }).catch(function (error) {
      if (seq !== state.startSeq) return false;
      cleanupMedia();
      state.starting = false;
      state.capturing = false;
      state.audible = false;
      state.error = friendlyError(error, kind);
      resumeAmbient();
      updateVisualizer();
      notify();
      return false;
    });
  }

  function stop() {
    state.startSeq += 1;
    var active = state.capturing || state.starting || Boolean(state.stream) || Boolean(state.context);
    cleanupMedia();
    state.capturing = false;
    state.starting = false;
    state.audible = false;
    state.error = "";
    var resumed = resumeAmbient();
    updateVisualizer();
    if (active || resumed) notify();
  }

  function setAmbient(active) {
    var next = Boolean(active);
    if (state.ambient === next) return;
    state.ambient = next;
    if (state.capturing) return;
    if (next) {
      var changedOn = resumeAmbient();
      fetchSystemLevels();
      if (changedOn) notify();
      return;
    }
    cancelLoop();
    var wasAudible = state.audible;
    state.audible = false;
    updateVisualizer();
    if (wasAudible) notify();
  }

  function setMode(mode) {
    var next = mode === "visualizer" ? "visualizer" : "dots";
    if (state.mode === next) {
      updateVisualizer();
      return;
    }
    state.mode = next;
    updateVisualizer();
    if (next === "visualizer") fetchSystemLevels();
  }

  function onStateChange(listener) {
    if (typeof listener !== "function") return function () {};
    state.listeners.push(listener);
    return function () {
      var index = state.listeners.indexOf(listener);
      if (index >= 0) state.listeners.splice(index, 1);
    };
  }

  root.addEventListener("resize", function () {
    if (state.mode === "visualizer" && state.audible && (state.capturing || state.ambient)) drawFrame();
  });
  if (typeof doc.addEventListener === "function") {
    doc.addEventListener("visibilitychange", function () {
      if (!doc.hidden) {
        if (state.follow && !state.capturing) detectTick();
        if (!state.capturing && !state.ambient) return;
        if (state.raf && state.rafType === "timeout" && typeof root.requestAnimationFrame === "function") {
          cancelLoop();
        }
        scheduleTick();
      }
    });
  }
  root.addEventListener("pagehide", function () {
    if (state.capturing || state.starting) stop();
  });

  root.HarborAudioBg = {
    __module: "audio-bg",
    start: start,
    stop: stop,
    setMode: setMode,
    setAmbient: setAmbient,
    setFollow: setFollow,
    isCapturing: function () { return state.capturing; },
    isAmbient: function () { return state.ambient; },
    isAudible: function () { return state.audible; },
    isVisualizing: function () { return state.mode === "visualizer" && state.audible && (state.capturing || state.ambient); },
    getState: snapshot,
    canUseMicrophone: canUseMicrophone,
    canUseDisplay: canUseDisplay,
    onStateChange: onStateChange,
    log: []
  };
})(typeof window !== "undefined" ? window : this);
