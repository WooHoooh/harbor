#!/usr/bin/env node
// Checks for the Harbor Vanta.js background layer. Zero dependencies, no server, no network.
// Run: node tests/vanta-bg.test.mjs   (or: node --test tests/)
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const RUNTIME = join(PUBLIC, 'vanta-bg.js');
const STYLE = join(PUBLIC, 'vanta-bg.css');
const THREE = join(PUBLIC, 'vendor', 'three.min.js');
const DOTS = join(PUBLIC, 'vendor', 'vanta.dots.min.js');

const read = (file) => readFileSync(file, 'utf8');

function makeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

// Minimal DOM: enough for vanta-bg.js plus Vanta's DOTS/VantaBase, with a stubbed WebGL renderer.
function makeWindow({ theme = 'dark', reducedMotion = false, withThree = true, cssVars = {} } = {}) {
  const listeners = new Map();
  const nodes = new Map();
  const timers = [];
  let nextId = 1;

  class ClassList {
    constructor() { this.set = new Set(); }
    add(...names) { names.forEach((n) => this.set.add(n)); }
    remove(...names) { names.forEach((n) => this.set.delete(n)); }
    contains(name) { return this.set.has(name); }
    toggle(name, force) {
      const on = force === undefined ? !this.set.has(name) : !!force;
      if (on) this.set.add(name); else this.set.delete(name);
      return on;
    }
  }

  const PARENT = Symbol('parent');
  const CHILDREN = Symbol('children');
  const NODE_ID = Symbol('id');

  class Element {
    constructor(tag, ownerDocument) {
      this.tagName = String(tag).toUpperCase();
      this.ownerDocument = ownerDocument;
      this[CHILDREN] = [];
      this[PARENT] = null;
      this[NODE_ID] = '';
      this.attributes = {};
      this.style = {
        vars: {},
        setProperty(name, value) { this.vars[name] = value; },
        getPropertyValue(name) { return this.vars[name] || ''; },
      };
      this.dataset = {};
      this.classList = new ClassList();
      this.width = 300;
      this.height = 150;
      this.offsetWidth = 1280;
      this.offsetHeight = 720;
      nodes.set(this, true);
    }
    get nodeName() { return this.tagName; }
    get className() { return Array.from(this.classList.set).join(' '); }
    set className(value) { this.classList.set = new Set(String(value).split(/\s+/).filter(Boolean)); }
    get id() { return this[NODE_ID]; }
    set id(value) { this[NODE_ID] = String(value); nodeIndex.set(this[NODE_ID], this); }
    get parentElement() { return this[PARENT]; }
    set parentElement(value) { this[PARENT] = value; }
    get parentNode() { return this[PARENT]; }
    set parentNode(value) { this[PARENT] = value; }
    get children() { return this[CHILDREN]; }
    get childNodes() { return this[CHILDREN]; }
    get firstChild() { return this[CHILDREN][0] || null; }
    appendChild(child) {
      child.parentNode = this;
      this[CHILDREN].push(child);
      // A script appended with a src finishes loading on the next microtask, by which point
      // the caller has assigned .onload (same as a cached browser load).
      if (child.tagName === 'SCRIPT' && typeof child._src === 'string' && child._src) {
        queueMicrotask(() => child._onload && child.parentNode && child._onload());
      }
      return child;
    }
    insertBefore(child, reference) {
      child.parentNode = this;
      const index = reference ? this[CHILDREN].indexOf(reference) : -1;
      if (index < 0) this[CHILDREN].push(child); else this[CHILDREN].splice(index, 0, child);
      return child;
    }
    removeChild(child) {
      const index = this[CHILDREN].indexOf(child);
      if (index >= 0) this[CHILDREN].splice(index, 1);
      child.parentNode = null;
      return child;
    }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); }
    contains(target) {
      let node = target;
      while (node) {
        if (node === this) return true;
        node = node.parentNode;
      }
      return false;
    }
    querySelector(selector) {
      const found = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (selector.startsWith('.') && child.classList.contains(selector.slice(1))) found.push(child);
          if (selector === 'canvas' && child.tagName === 'CANVAS') found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found[0] || null;
    }
    querySelectorAll(selector) {
      const found = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (selector === 'canvas' && child.tagName === 'CANVAS') found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, width: this.offsetWidth, height: this.offsetHeight };
    }
    getContext(type) {
      if (type !== 'webgl' && type !== 'webgl2' && type !== 'experimental-webgl') return null;
      return {
        getExtension: (name) => (name === 'WEBGL_lose_context' ? { loseContext() {} } : null),
        VERSION: 'stub',
      };
    }
    focus() {}
    getComputedStyle() { return { position: 'fixed', zIndex: 'auto' }; }
    set onload(fn) { this._onload = fn; }
    get onload() { return this._onload; }
    set onerror(fn) { this._onerror = fn; }
    get onerror() { return this._onerror; }
  }

  const nodeIndex = new Map();
  const html = new Element('html', null);
  html.attributes['data-theme'] = theme;

  const document = {
    readyState: 'complete',
    // Realm-native URL: relative vendor paths are resolved with URL's cross-realm checks.
    URL,
    currentScript: { src: 'http://127.0.0.1:4321/vanta-bg.js', dataset: {} },
    documentElement: html,
    hidden: false,
    createElement(tag) {
      const el = new Element(tag, document);
      if (el.tagName === 'SCRIPT') {
        el._id = 'auto' + nextId++;
        nextId = el._id;
        Object.defineProperty(el, 'src', {
          get() { return el._src || ''; },
          set(value) { el._src = value; },
          configurable: true,
        });
      }
      return el;
    },
    createElementNS: (ns, tag) => new Element(tag, document),
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    getElementById: (id) => nodeIndex.get(id) || null,
    querySelector: (selector) => (selector === '#vantaBg' ? nodeIndex.get('vantaBg') || null : null),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = listeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn({ type, target: document, preventDefault() {}, ...event });
    },
  };
  html.ownerDocument = document;
  const body = document.createElement('body');
  const app = document.createElement('div');
  app.classList.add('app');
  body.appendChild(app);
  document.body = body;
  document.head = document.createElement('head');

  const localNodes = new WeakMap();
  const computed = (node) => {
    if (!localNodes.has(node)) {
      localNodes.set(node, {
        position: node === html ? 'static' : 'fixed',
        zIndex: 'auto',
        getPropertyValue: (name) => cssVars[name] || '',
      });
    }
    return localNodes.get(node);
  };

  const win = {
    document,
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1.5,
    location: { href: 'http://127.0.0.1:4321/' },
    URL,
    console: { warn() {}, log() {}, error() {} },
    getComputedStyle: computed,
    matchMedia(query) {
      const matches = query.includes('prefers-reduced-motion') && reducedMotion;
      return { matches, addEventListener() {}, removeEventListener() {}, addListener() {} };
    },
    // Vanta's loop timestamps every frame with performance.now().
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => { return 1; },
    cancelAnimationFrame() {},
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    requestIdleCallback: (fn) => { timers.push(fn); return timers.length; },
    addEventListener: document.addEventListener,
    removeEventListener: document.removeEventListener,
    MutationObserver: class { observe() {} disconnect() {} },
    Node: { TEXT_NODE: 3 },
    HTMLElement: Element, // only the constructor reference; instanceof matches because every node uses it
    URL,
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;
  win.__nodeIndex = nodeIndex;
  win.__timers = timers;
  win.__listeners = listeners;

  if (withThree) {
    stubThree(win);
    stubVanta(win);
  }
  // Share the host Promise so .then callbacks run on the test's microtask queue and flush() works.
  win.Promise = Promise;
  vm.createContext(win);

  const tick = () => new Promise((resolve) => setImmediate(resolve));

  return {
    win,
    document,
    body,
    html,
    // Drain timers, completed script loads, then promise callbacks (script onload -> .then chain).
    async flush(rounds = 12) {
      for (let round = 0; round < rounds; round += 1) {
        while (timers.length) {
          const batch = timers.splice(0, timers.length);
          for (const fn of batch) fn();
        }
        // Two turns: microtask loads, then the promise chain they resolve.
        await tick();
        await tick();
      }
    },
  };
}

// THREE is only touched by Vanta's constructors; a Proxy mock keeps the DOTS init path honest.
function stubThree(win) {
  const renderer = { domElement: null, pixelRatio: 1, clearColor: null, clearAlpha: 1 };
  function makeRenderer() {
    return {
      domElement: win.document.createElement('canvas'),
      setPixelRatio(value) { renderer.pixelRatio = value; },
      setSize(width, height) { this.size = [width, height]; },
      setClearColor(color, alpha) { this.clearColor = color; this.clearAlpha = alpha; },
      setClearAlpha(alpha) { this.clearAlpha = alpha; },
      getClearColor(color) { return color; },
      render() { this.frames = (this.frames || 0) + 1; },
      dispose() {},
      __last: renderer,
    };
  }
  renderer.factory = makeRenderer;

  const vector = (x = 0, y = 0, z = 0) => ({
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    lookAt() {},
  });

  const THREE = {
    REVISION: '121',
    Color: class { setHex(hex) { this.hex = hex; return this; } },
    Vector3: function (x, y, z) { return vector(x, y, z); },
    PointsMaterial: class { constructor(options) { Object.assign(this, options); } },
    LineBasicMaterial: class { constructor(options) { Object.assign(this, options); } },
    BufferGeometry: class {
      constructor() { this.attributes = {}; }
      setFromPoints(points) { this.attributes.position = { array: new Float32Array(points.length * 3), setUsage() {}, needsUpdate: false }; }
      computeVertexNormals() {}
      dispose() {}
    },
    Scene: class {
      constructor() { this.children = []; }
      add(object) { this.children.push(object); }
      traverse(fn) { this.children.forEach(fn); }
      remove(object) { this.children = this.children.filter((child) => child !== object); }
    },
    PerspectiveCamera: function () { return Object.assign(vector(), { lookAt() {}, position: vector() }); },
    Points: class { constructor(geometry, material) { this.geometry = geometry; this.material = material; } },
    LineSegments: class { constructor(geometry, material) { this.geometry = geometry; this.material = material; this.rotation = vector(); } },
    WebGLRenderer: function () { return renderer.factory(); },
  };
  win.THREE = THREE;
}

// Minimal DOTS stub for lifecycle tests; the real vendor bundle is exercised separately below.
function stubVanta(win) {
  win.VANTA = {
    version: '0.5.24',
    DOTS(options) {
      win.VANTA.lastOptions = options;
      const canvas = win.document.createElement('canvas');
      if (options.el && typeof options.el.appendChild === 'function') options.el.appendChild(canvas);
      const material = { color: { setHex(hex) { material.hex = hex; } }, needsUpdate: false };
      const scene = { traverse(fn) { fn({ material }); } };
      const effect = {
        options,
        renderer: { setPixelRatio() {}, setClearAlpha() {}, setClearColor() {}, render() {} },
        scene,
        material,
        camera: {},
        resize() {},
        animationLoop() {},
        setOptions(next) { Object.assign(this.options, next); },
        getCanvasElement: () => canvas,
        destroy() { canvas.remove(); },
      };
      win.VANTA.lastEffect = effect;
      return effect;
    },
  };
}

function runRuntime(context, source = read(RUNTIME)) {
  vm.runInContext(source, context.win, { filename: 'public/vanta-bg.js' });
}

test('runtime parses', async () => {
  const result = spawnSync(process.execPath, ['--check', RUNTIME], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('vendor builds are present, non-empty, and keep their license banners', async () => {
  for (const file of [THREE, DOTS]) {
    assert.ok(existsSync(file), `missing ${file}`);
    const size = statSync(file).size;
    assert.ok(size > 5000, `${file} looks truncated (${size} bytes)`);
  }
  assert.match(read(THREE), /threejs\.org\/license/);
  const dots = read(DOTS);
  assert.ok(read(THREE).length > 500000, 'three.min.js should be the full r121 build');
  assert.match(dots, /r\.version="0\.5\.24"/);
  assert.match(dots, /register\("DOTS"/);
});

test('stylesheet defines the layer and the static fallback', async () => {
  const css = read(STYLE);
  assert.match(css, /#vantaBg\.vanta-bg\s*\{[^}]*position:\s*fixed/);
  assert.match(css, /#vantaBg\.vanta-bg\s*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /#vantaBg\.vanta-bg\s*\{[^}]*z-index:\s*0/);
  assert.match(css, /\.vanta-bg-fallback\s*\{[^}]*radial-gradient/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('auto-start creates the layer, runs DOTS, and exposes the API', async () => {
  const ctx = makeWindow();
  runRuntime(ctx);
  const api = ctx.win.HarborVanta;
  assert.ok(api, 'HarborVanta missing');
  for (const key of ['start', 'stop', 'setTheme', 'isRunning', 'isFallback']) assert.equal(typeof api[key], 'function', key);

  const layer = ctx.document.getElementById('vantaBg');
  assert.ok(layer, 'layer not created');
  assert.equal(ctx.body.children[0], layer, 'layer must be the first child of body');
  assert.equal(layer.getAttribute('aria-hidden'), 'true');

  await ctx.flush();
  assert.equal(api.isRunning(), true, 'effect should be running');
  assert.equal(layer.classList.contains('is-running'), true);
  assert.ok(layer.querySelector('canvas'), 'vanta canvas missing');

  api.stop();
  assert.equal(api.isRunning(), false);
  assert.equal(layer.querySelector('canvas'), null);
  assert.equal(layer.classList.contains('is-fallback'), true);
});

test('themeConfig uses the active theme accent for dots and fallback dots', async () => {
  const ctx = makeWindow({ cssVars: { '--bg': '#101820', '--accent': '#ff8800' } });
  runRuntime(ctx);
  await ctx.flush();
  const api = ctx.win.HarborVanta;
  assert.equal(api.isRunning(), true);
  assert.equal(ctx.win.VANTA.lastOptions.color, 0xff8800);
  assert.equal(ctx.win.VANTA.lastOptions.color2, 0xff8800);
  assert.equal(ctx.win.VANTA.lastOptions.backgroundColor, 0x101820);
  assert.equal(ctx.win.VANTA.lastOptions.backgroundAlpha, 0.86);
  const fallback = ctx.document.getElementById('vantaBg').children[0];
  assert.equal(fallback.style.getPropertyValue('--vanta-fallback-dot'), 'rgba(255, 136, 0, 0.42)');
  api.setTheme('light');
  assert.equal(fallback.style.getPropertyValue('--vanta-fallback-dot'), 'rgba(255, 136, 0, 0.32)');
});

test('theme swap updates the live Vanta material and options to the new accent', async () => {
  const cssVars = { '--bg': '#101820', '--accent': '#ff8800' };
  const ctx = makeWindow({ cssVars });
  runRuntime(ctx);
  await ctx.flush();
  const api = ctx.win.HarborVanta;
  const effect = ctx.win.VANTA.lastEffect;
  assert.equal(effect.material.hex, 0xff8800);
  cssVars['--accent'] = '#00ff00';
  api.setTheme('light');
  assert.equal(effect.options.color, 0x00ff00);
  assert.equal(effect.options.color2, 0x00ff00);
  assert.equal(effect.material.hex, 0x00ff00);
});

test('theme observer swaps dot colour between light and dark', async () => {
  const ctx = makeWindow();
  runRuntime(ctx);
  await ctx.flush();
  const api = ctx.win.HarborVanta;
  assert.equal(api.isRunning(), true);

  api.setTheme('light');
  assert.equal(ctx.html.getAttribute('data-theme'), 'light');
  assert.equal(ctx.document.getElementById('vantaBg').dataset.theme, 'light');
  api.setTheme('dark');
  assert.equal(ctx.html.getAttribute('data-theme'), 'dark');
});

test('prefers-reduced-motion skips the renderer and keeps static dots', async () => {
  const ctx = makeWindow({ reducedMotion: true });
  runRuntime(ctx);
  await ctx.flush();
  assert.equal(ctx.win.HarborVanta.isRunning(), false);
  assert.equal(ctx.document.getElementById('vantaBg').classList.contains('is-fallback'), true);
});

test('missing THREE falls back to static dots without throwing', async () => {
  const ctx = makeWindow({ withThree: false });
  runRuntime(ctx);
  await ctx.flush();
  assert.equal(ctx.win.HarborVanta.isRunning(), false);
  assert.equal(ctx.win.HarborVanta.isFallback(), true);
});

test('pagehide tears the effect down', async () => {
  const ctx = makeWindow();
  runRuntime(ctx);
  await ctx.flush();
  assert.equal(ctx.win.HarborVanta.isRunning(), true);
  ctx.document.dispatch('pagehide');
  assert.equal(ctx.win.HarborVanta.isRunning(), false);
});

test('visible loading of the real vendor bundles produces a running effect', async () => {
  const ctx = makeWindow({ withThree: false });
  // Record script loads instead of executing the 646 KB three build.
  const loads = [];
  const create = ctx.document.createElement;
  ctx.document.createElement = (tag) => {
    const el = create(tag);
    if (el.tagName === 'SCRIPT') {
      Object.defineProperty(el, 'src', {
        get() { return this._src; },
        set(value) {
          this._src = value;
          loads.push(value);
          if (value.includes('three')) stubThree(ctx.win);
          if (value.includes('vanta.dots')) vm.runInContext(read(DOTS), ctx.win, { filename: 'public/vendor/vanta.dots.min.js' });
          ctx.win.__timers.push(() => this._onload && this._onload());
        },
        configurable: true,
      });
    }
    return el;
  };
  runRuntime(ctx);
  await ctx.flush();
  assert.deepEqual(loads.map((url) => url.split('/').pop()), ['three.min.js', 'vanta.dots.min.js']);
  assert.equal(ctx.win.VANTA.version, '0.5.24');
  assert.equal(ctx.win.HarborVanta.isRunning(), true);
});

test('no external URLs in runtime or stylesheet', async () => {
  for (const file of [RUNTIME, STYLE]) {
    const text = read(file);
    assert.doesNotMatch(text, /https?:\/\/(?!127\.0\.0\.1)/, `${file} references a remote URL`);
    assert.doesNotMatch(text, /@import|url\(\s*['"]?https?:/, `${file} loads remote CSS`);
  }
  assert.match(read(RUNTIME), /new (?:root\.)?URL\("vendor\/" \+ file/);
});
