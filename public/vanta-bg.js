















(function (root) {
  "use strict";

  var doc = root.document;
  if (!doc) return;
  if (root.HarborVanta && root.HarborVanta.__module) return;

  var LAYER_ID = "vantaBg";
  var REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
  var MAX_PIXEL_RATIO = 2;


  var THEMES = {
    dark: { background: 0x080808, dot: 0xffffff, clearAlpha: 0.86, fallbackDot: "rgba(255, 255, 255, .34)" },
    light: { background: 0xf3f3f3, dot: 0x2a2a2a, clearAlpha: 0.84, fallbackDot: "rgba(0, 0, 0, .2)" }
  };

  var state = {
    effect: null,
    layer: null,
    fallback: null,
    theme: "dark",
    background: null,
    dot: null,
    fallbackDot: "",
    running: false,
    reduced: false,
    loading: null,
    themeObserver: null,
    sources: []
  };

  function warn(message) {
    if (root.HarborVanta && root.HarborVanta.log) root.HarborVanta.log.push(String(message));
    if (root.console && typeof root.console.warn === "function") root.console.warn("[HarborVanta] " + message);
  }

  function readVar(name) {
    try {
      var value = root.getComputedStyle(doc.documentElement).getPropertyValue(name);
      return value && value.trim();
    } catch (error) {
      return "";
    }
  }

  function parseHex(value) {
    var match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value || "");
    if (!match) return null;
    var hex = match[1];
    if (hex.length === 3) hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
    return parseInt(hex, 16);
  }

  function currentTheme() {
    return doc.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  }

  function rgbaFromHex(value, alpha) {
    var red = (value >> 16) & 255;
    var green = (value >> 8) & 255;
    var blue = value & 255;
    return "rgba(" + red + ", " + green + ", " + blue + ", " + alpha + ")";
  }

  function themeConfig(theme) {
    var base = THEMES[theme] || THEMES.dark;
    var background = parseHex(readVar("--bg"));
    var accent = parseHex(readVar("--accent"));
    return {
      background: background === null ? base.background : background,
      dot: accent === null ? base.dot : accent,
      clearAlpha: base.clearAlpha,
      fallbackDot: accent === null ? base.fallbackDot : rgbaFromHex(accent, theme === "light" ? 0.32 : 0.42)
    };
  }


  function isMobile() {
    var ua = (root.navigator && root.navigator.userAgent) || "";
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) || root.innerWidth < 600;
  }

  function prefersReducedMotion() {
    try {
      return !!(root.matchMedia && root.matchMedia(REDUCED_QUERY).matches);
    } catch (error) {
      return false;
    }
  }

  function webglAvailable() {
    try {
      var canvas = doc.createElement("canvas");
      var gl = canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
      if (!gl || typeof gl.getExtension !== "function") return false;
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose && typeof lose.loseContext === "function") lose.loseContext();
      return true;
    } catch (error) {
      return false;
    }
  }



  function newLayer() {
    var layer = doc.createElement("div");
    layer.id = LAYER_ID;
    layer.className = "vanta-bg";
    layer.setAttribute("aria-hidden", "true");
    layer.setAttribute("role", "presentation");
    layer.dataset.theme = currentTheme();


    var fallback = doc.createElement("div");
    fallback.className = "vanta-bg-fallback";
    fallback.setAttribute("aria-hidden", "true");
    layer.appendChild(fallback);
    return { layer: layer, fallback: fallback };
  }

  function ensureLayer() {
    if (state.layer && state.layer.isConnected) return state.layer;
    var existing = doc.getElementById(LAYER_ID);
    if (existing) {
      var fallback = existing.querySelector(".vanta-bg-fallback");
      if (!fallback) {
        fallback = doc.createElement("div");
        fallback.className = "vanta-bg-fallback";
        fallback.setAttribute("aria-hidden", "true");
        existing.appendChild(fallback);
      }
      state.layer = existing;
      state.fallback = fallback;
      return existing;
    }
    if (!doc.body) return null;
    var built = newLayer();

    doc.body.insertBefore(built.layer, doc.body.firstChild);
    state.layer = built.layer;
    state.fallback = built.fallback;
    return built.layer;
  }

  function paintFallback() {
    var layer = ensureLayer();
    if (!layer) return;
    layer.dataset.theme = state.theme;
    if (state.fallback) state.fallback.style.setProperty("--vanta-fallback-dot", themeConfig(state.theme).fallbackDot);
  }

  function setFallback(on) {
    if (!state.layer) return;
    state.layer.classList.toggle("is-fallback", !!on);
    if (on) state.layer.classList.remove("is-running");
  }



  function vendorUrl(file) {
    var script = doc.currentScript;
    var base = (script && script.src) || doc.baseURI || (root.location && root.location.href) || "";
    try {
      return new root.URL("vendor/" + file, base).href;
    } catch (error) {
      return "vendor/" + file;
    }
  }

  function loadScript(file) {
    return new Promise(function (resolve, reject) {
      var script = doc.createElement("script");
      script.async = false;
      script.onload = function () { resolve(); };
      script.onerror = function () {
        script.remove();
        reject(new Error("failed to load vendor/" + file));
      };

      script.src = vendorUrl(file);
      (doc.head || doc.body || doc.documentElement).appendChild(script);
    });
  }

  function loadVendor() {
    if (state.loading) return state.loading;
    var ready = function () {
      return root.THREE && typeof root.THREE.WebGLRenderer === "function";
    };
    var chain = ready() ? Promise.resolve() : loadScript("three.min.js");
    if (!root.VANTA || typeof root.VANTA.DOTS !== "function") {
      chain = chain.then(function () { return loadScript("vanta.dots.min.js"); });
    }
    state.loading = chain
      .then(function () {
        if (!ready()) throw new Error("three.min.js did not expose THREE.WebGLRenderer");
        if (!root.VANTA || typeof root.VANTA.DOTS !== "function") throw new Error("vanta.dots.min.js did not expose VANTA.DOTS");
      });
    state.loading.catch(function () { state.loading = null; });
    return state.loading;
  }



  function rendererSettings() {
    var config = themeConfig(state.theme);
    return {
      ratio: Math.min(Math.max(root.devicePixelRatio || 1, 1), MAX_PIXEL_RATIO),
      background: config.background,
      clearAlpha: config.clearAlpha
    };
  }

  function applyRendererSettings() {
    var renderer = state.effect && state.effect.renderer;
    if (!renderer) return;
    var settings = rendererSettings();
    try {
      if (typeof renderer.setPixelRatio === "function") renderer.setPixelRatio(settings.ratio);
      if (typeof renderer.setClearAlpha === "function") renderer.setClearAlpha(settings.clearAlpha);
      if (typeof renderer.setClearColor === "function") renderer.setClearColor(settings.background, settings.clearAlpha);
      else if (renderer.getClearColor && typeof renderer.setClearAlpha === "function") {
        renderer.getClearColor(root.THREE.Color ? new root.THREE.Color() : null);
        renderer.setClearAlpha(settings.clearAlpha);
      }
    } catch (error) {

    }
  }


  function bindEffectListeners(effect) {
    if (!effect) return;
    var add = root.addEventListener ? root.addEventListener.bind(root) : null;
    if (!add) return;
    if (typeof effect.resize === "function") add("resize", effect.resize);
    if (effect.options.mouseControls && effect.windowMouseMoveWrapper) {
      add("scroll", effect.windowMouseMoveWrapper);
      add("mousemove", effect.windowMouseMoveWrapper);
    }
    if (effect.options.touchControls && effect.windowTouchWrapper) {
      add("touchstart", effect.windowTouchWrapper);
      add("touchmove", effect.windowTouchWrapper);
    }
    if (effect.options.gyroControls && effect.windowGyroWrapper) {
      add("deviceorientation", effect.windowGyroWrapper);
    }
  }

  function detachListeners(effect) {
    var remove = root.removeEventListener ? root.removeEventListener.bind(root) : null;
    if (!remove || !effect) return;
    if (effect.windowMouseMoveWrapper) {
      remove("scroll", effect.windowMouseMoveWrapper);
      remove("mousemove", effect.windowMouseMoveWrapper);
    }
    if (effect.windowTouchWrapper) {
      remove("touchstart", effect.windowTouchWrapper);
      remove("touchmove", effect.windowTouchWrapper);
    }
    if (effect.windowGyroWrapper) remove("deviceorientation", effect.windowGyroWrapper);
    if (effect.resize) remove("resize", effect.resize);
  }

  function pauseAnimation() {
    var effect = state.effect;
    if (!effect) return;
    try {
      if (typeof root.cancelAnimationFrame === "function") root.cancelAnimationFrame(effect.req);
    } catch (error) {

    }
    detachListeners(effect);
    state.running = false;
    if (state.layer) state.layer.classList.remove("is-running");
  }



  function effectUsable(effect) {
    try {
      if (!effect || !effect.renderer || typeof effect.getCanvasElement !== "function") return false;
      return !!effect.getCanvasElement();
    } catch (error) {
      return false;
    }
  }

  function resumeAnimation() {
    var effect = state.effect;
    if (!effect || state.running) return false;
    if (!effectUsable(effect)) {
      destroyEffect();
      setFallback(true);
      return false;
    }
    try {
      if (typeof effect.resize === "function") effect.resize();
      if (typeof effect.animationLoop === "function") effect.animationLoop();
      bindEffectListeners(effect);
      state.running = true;
      if (state.layer) {
        state.layer.classList.add("is-running");
        state.layer.classList.remove("is-fallback");
      }
      return true;
    } catch (error) {
      warn("resume failed: " + error.message);
      destroyEffect();
      setFallback(true);
      return false;
    }
  }

  function destroyEffect() {
    var effect = state.effect;
    if (!effect) return;
    try {
      if (typeof effect.destroy === "function") effect.destroy();
    } catch (error) {

    }
    detachListeners(effect);
    try {
      var canvas = effect.getCanvasElement && effect.getCanvasElement();
      if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
    } catch (error) {

    }
    state.effect = null;
    state.running = false;
    if (state.layer) state.layer.classList.remove("is-running");
  }

  function drawOnce() {
    var effect = state.effect;
    if (!effect || !effect.renderer || !effect.scene || !effect.camera) return;
    try {
      effect.renderer.render(effect.scene, effect.camera);
    } catch (error) {

    }
  }

  function createEffect() {
    var layer = ensureLayer();
    if (!layer) return false;

    Array.prototype.forEach.call(layer.querySelectorAll("canvas"), function (canvas) { canvas.remove(); });
    destroyEffect();

    var mobile = isMobile();
    var config = themeConfig(state.theme);
    var options = {
      el: layer,
      THREE: root.THREE,
      color: config.dot,
      color2: config.dot,
      backgroundColor: config.background,
      backgroundAlpha: config.clearAlpha,
      size: mobile ? 1.5 : 2,
      spacing: mobile ? 26 : 32,
      showLines: false,
      gyroControls: false,
      mouseControls: !mobile,
      touchControls: !mobile,
      minHeight: 200,
      minWidth: 200,
      scale: 1,
      scaleMobile: 1
    };

    var effect;
    try {
      effect = root.VANTA.DOTS(options);
    } catch (error) {
      warn("DOTS failed: " + error.message);
      return false;
    }

    if (!effect || !effect.renderer || !effect.getCanvasElement || !effect.getCanvasElement()) {
      if (effect && typeof effect.destroy === "function") {
        try { effect.destroy(); } catch (error) {   }
      }
      return false;
    }
    state.effect = effect;
    applyRendererSettings();
    var canvas = effect.getCanvasElement();
    canvas.setAttribute("aria-hidden", "true");
    canvas.setAttribute("role", "presentation");
    state.running = true;
    layer.classList.add("is-running");
    layer.classList.remove("is-fallback");
    return true;
  }



  function syncTheme() {
    var next = currentTheme();
    var config = themeConfig(next);
    if (next === state.theme && config.background === state.background && config.dot === state.dot && config.fallbackDot === state.fallbackDot) return;
    state.theme = next;
    state.background = config.background;
    state.dot = config.dot;
    state.fallbackDot = config.fallbackDot;
    paintFallback();
    var effect = state.effect;
    if (!effect) return;
    try {
      if (typeof effect.setOptions === "function") {
        effect.setOptions({ color: config.dot, color2: config.dot, backgroundColor: config.background, backgroundAlpha: config.clearAlpha });
      }
      if (effect.scene) {
        effect.scene.traverse(function (object) {
          var material = object && object.material;
          if (material && material.color && typeof material.color.setHex === "function") {
            material.color.setHex(config.dot);
            material.needsUpdate = true;
          }
        });
      }
    } catch (error) {
      warn("theme swap failed: " + error.message);
    }
    applyRendererSettings();
    if (!state.running) drawOnce();
  }


  function setTheme(theme) {
    var next = theme === "light" ? "light" : "dark";
    if (doc.documentElement.getAttribute("data-theme") !== next) doc.documentElement.setAttribute("data-theme", next);
    syncTheme();
    state.theme = next;
    paintFallback();
  }

  function watchTheme() {
    if (state.themeObserver) return;
    try {
      state.themeObserver = new root.MutationObserver(syncTheme);
      state.themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-theme-name", "class"] });
    } catch (error) {

    }
  }



  function watchReducedMotion() {
    var media = null;
    try {
      media = root.matchMedia && root.matchMedia(REDUCED_QUERY);
    } catch (error) {
      media = null;
    }
    state.reduced = prefersReducedMotion();
    if (!media) return;
    var onChange = function () {
      state.reduced = !!media.matches;
      if (state.reduced) {
        ensureLayer();
        if (state.effect) {
          pauseAnimation();
          drawOnce();
        } else {
          setFallback(true);
        }
      } else if (state.effect) {
        resumeAnimation();
      } else {
        start();
      }
    };
    if (typeof media.addEventListener === "function") media.addEventListener("change", onChange);
    else if (typeof media.addListener === "function") media.addListener(onChange);
  }

  function watchPage() {

    doc.addEventListener("visibilitychange", function () {
      if (!state.effect) return;
      if (doc.hidden) pauseAnimation();
      else if (!state.reduced) resumeAnimation();
    });


    doc.addEventListener("webglcontextlost", function (event) {
      if (!state.layer || !state.layer.contains(event.target)) return;
      event.preventDefault();
      state.effect = null;
      state.running = false;
      state.layer.classList.remove("is-running");
      paintFallback();
      setFallback(true);
    }, true);


    root.setTimeout(function () {
      if (state.effect && !state.reduced && !state.running) {
        pauseAnimation();
        setFallback(true);
      }
    }, 2500);

    root.addEventListener("pagehide", function () {
      try {
        if (state.themeObserver) {
          state.themeObserver.disconnect();
          state.themeObserver = null;
        }
        destroyEffect();
      } catch (error) {

      }
    });
  }



  function start() {
    var layer = ensureLayer();
    if (!layer) return Promise.resolve(false);
    state.theme = currentTheme();
    paintFallback();
    watchTheme();

    if (state.reduced || prefersReducedMotion()) {
      state.reduced = true;
      if (state.effect) {
        pauseAnimation();
        drawOnce();
      } else {
        setFallback(true);
      }
      return Promise.resolve(false);
    }
    if (state.effect) {
      resumeAnimation();
      return Promise.resolve(true);
    }
    if (!webglAvailable()) {
      setFallback(true);
      return Promise.resolve(false);
    }
    return loadVendor()
      .then(createEffect)
      .catch(function (error) {
        warn(error && error.message ? error.message : String(error));
        return false;
      })
      .then(function (ok) {
        setFallback(!ok);
        if (ok) syncTheme();
        return !!ok;
      });
  }

  function stop() {
    destroyEffect();
    paintFallback();
    setFallback(true);
  }

  function isRunning() {
    return !!(state.running && state.effect && state.layer && state.layer.classList.contains("is-running"));
  }

  function isFallback() {
    return !!state.layer && state.layer.classList.contains("is-fallback");
  }

  function boot(options) {
    var opts = options && typeof options === "object" ? options : {};
    ensureLayer();
    state.theme = currentTheme();
    paintFallback();
    watchReducedMotion();
    watchPage();
    watchTheme();
    if (doc.hidden && !state.reduced) {

      doc.addEventListener("visibilitychange", function startOnShow() {
        if (doc.hidden) return;
        doc.removeEventListener("visibilitychange", startOnShow);
        start();
      });
      return;
    }
    if (opts.eager) {
      start();
      return;
    }

    if (typeof root.requestIdleCallback === "function") root.requestIdleCallback(function () { start(); }, { timeout: 2000 });
    else root.setTimeout(function () { start(); }, 700);
  }

  root.HarborVanta = {
    __module: "vanta-bg",
    start: start,
    stop: stop,
    setTheme: setTheme,
    isRunning: isRunning,
    isFallback: isFallback,
    themes: THEMES,

    log: []
  };

  var mode = doc.currentScript && doc.currentScript.dataset ? doc.currentScript.dataset.vanta : "";
  var opts = { eager: mode === "eager" };
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", function () { boot(opts); }, { once: true });
  } else {
    boot(opts);
  }
})(typeof window !== "undefined" ? window : this);
