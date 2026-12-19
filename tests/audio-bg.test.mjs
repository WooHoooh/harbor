#!/usr/bin/env node


import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const RUNTIME = join(PUBLIC, 'audio-bg.js');
const STYLE = join(PUBLIC, 'audio-bg.css');
const read = (name) => readFileSync(join(PUBLIC, name), 'utf8');

function makeTrack(kind) {
  return {
    kind,
    stopped: false,
    listeners: {},
    stop() { this.stopped = true; },
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    },
    emit(type) {
      (this.listeners[type] || []).slice().forEach((fn) => fn({ type }));
    },
  };
}

function makeStream(audioTracks, videoTracks) {
  const tracks = [...audioTracks, ...videoTracks];
  return {
    getTracks: () => tracks,
    getAudioTracks: () => audioTracks,
    getVideoTracks: () => videoTracks,
  };
}

function makeWindow() {
  const listeners = new Map();
  const nodes = new Map();
  const frames = new Map();
  let nextFrameId = 1;

  const env = {
    time: 1000,
    theme: 'dark',
    accent: '#9fe0b0',
    frequencyData: new Uint8Array(128),
    calls: [],
    contexts: [],
    mic: null,
    display: null,
    failSource: false,
    resumeReject: false,
    styleReads: 0,
  };

  class ClassList {
    constructor() { this.set = new Set(); }
    add(...names) { names.forEach((name) => this.set.add(name)); }
    remove(...names) { names.forEach((name) => this.set.delete(name)); }
    contains(name) { return this.set.has(name); }
    toggle(name, force) {
      const on = force === undefined ? !this.set.has(name) : Boolean(force);
      if (on) this.set.add(name); else this.set.delete(name);
      return on;
    }
  }

  class Element {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.parentNode = null;
      this.children = [];
      this.attributes = {};
      this.dataset = {};
      this.classList = new ClassList();
      this.style = { setProperty() {} };
      this.width = 300;
      this.height = 150;
      this.clientWidth = 1280;
      this.clientHeight = 720;
      this._id = '';
      this._ctx = null;
    }
    get id() { return this._id; }
    set id(value) { this._id = String(value); nodes.set(this._id, this); }
    get isConnected() { return Boolean(this.parentNode); }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const siblings = this.parentNode.children;
      return siblings[siblings.indexOf(this) + 1] || null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child, reference) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      const index = reference ? this.children.indexOf(reference) : -1;
      if (index < 0) this.children.push(child);
      else this.children.splice(index, 0, child);
      return child;
    }
    removeChild(child) {
      const index = this.children.indexOf(child);
      if (index >= 0) this.children.splice(index, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
    querySelector(selector) {
      if (selector === 'canvas') {
        const stack = [...this.children];
        while (stack.length) {
          const node = stack.shift();
          if (node.tagName === 'CANVAS') return node;
          stack.push(...node.children);
        }
      }
      return null;
    }
    getContext(type) {
      if (type !== '2d') return null;
      if (!this._ctx) {
        const owner = this;
        this._ctx = {
          fillStyle: '',
          calls: [],
          setTransform() {},
          clearRect(x, y, w, h) { this.calls.push({ type: 'clear', x, y, w, h }); },
          fillRect(x, y, w, h) { this.calls.push({ type: 'bar', x, y, w, h, fillStyle: this.fillStyle, owner }); },
        };
      }
      return this._ctx;
    }
  }

  const document = {
    readyState: 'complete',
    documentElement: {
      classList: new ClassList(),
      getAttribute(name) { return name === 'data-theme' ? env.theme : null; },
    },
    body: null,
    createElement(tag) { return new Element(tag); },
    getElementById(id) { return nodes.get(id) || null; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  document.body = document.createElement('body');
  document.documentElement.parentNode = document;
  const vanta = document.createElement('div');
  vanta.id = 'vantaBg';
  document.body.appendChild(vanta);

  class FakeAudioContext {
    constructor() {
      this.state = env.resumeReject ? 'suspended' : 'running';
      this.closed = false;
      this.destination = {};
      this.inputs = [];
      env.contexts.push(this);
    }
    createMediaStreamSource(stream) {
      if (env.failSource) throw new Error('source failed');
      const node = {
        stream,
        connected: null,
        disconnected: false,
        connect(target) { this.connected = target; },
        disconnect() { this.disconnected = true; },
      };
      this.inputs.push(node);
      return node;
    }
    createAnalyser() {
      const analyser = {
        fftSize: 0,
        frequencyBinCount: 128,
        smoothingTimeConstant: 0,
        connected: false,
        disconnected: false,
        getByteFrequencyData(array) { array.set(env.frequencyData); },
        connect() { this.connected = true; },
        disconnect() { this.disconnected = true; },
      };
      this.analyser = analyser;
      return analyser;
    }
    resume() { return env.resumeReject ? Promise.reject(new Error('resume blocked')) : Promise.resolve(); }
    close() { this.closed = true; return Promise.resolve(); }
  }

  const win = {
    document,
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    console: { warn() {}, log() {}, error() {} },
    performance: { now: () => env.time },
    getComputedStyle() {
      env.styleReads += 1;
      return { getPropertyValue(name) { return name === '--accent' ? env.accent : ''; } };
    },
    AudioContext: FakeAudioContext,
    navigator: {
      mediaDevices: {
        getUserMedia(constraints) {
          env.calls.push({ kind: 'microphone', constraints });
          return typeof env.mic === 'function' ? env.mic(constraints) : Promise.resolve(env.mic);
        },
        getDisplayMedia(constraints) {
          env.calls.push({ kind: 'display', constraints });
          return typeof env.display === 'function' ? env.display(constraints) : Promise.resolve(env.display);
        },
      },
    },
    requestAnimationFrame(fn) {
      const id = nextFrameId++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout() { return 0; },
    clearTimeout() {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;
  win.Promise = Promise;
  vm.createContext(win);

  return {
    win,
    env,
    nodes,
    frames,
    stepFrame() {
      const first = frames.entries().next().value;
      if (!first) return false;
      frames.delete(first[0]);
      first[1]();
      return true;
    },
    settle: async (rounds = 10) => {
      for (let index = 0; index < rounds; index += 1) await Promise.resolve();
    },
  };
}

function boot(ctx) {
  vm.runInContext(readFileSync(RUNTIME, 'utf8'), ctx.win, { filename: 'public/audio-bg.js' });
  return ctx.win.HarborAudioBg;
}

test('runtime parses and stylesheet/index/sw load the audio assets', () => {
  const result = spawnSync(process.execPath, ['--check', RUNTIME], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const css = read('audio-bg.css');
  assert.match(css, /#audioBg\.audio-bg\s*\{[^}]*position:\s*fixed/);
  assert.match(css, /#audioBg\.audio-bg\s*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /#audioBg\.audio-bg\s*\{[^}]*z-index:\s*0/);
  assert.match(css, /#audioBg\.audio-bg\.is-active\s*\{[^}]*visibility:\s*visible/);
  assert.match(css, /html\.has-audio-bg\s+#vantaBg\s*\{[^}]*visibility:\s*hidden/);
  const index = read('index.html');
  assert.ok(index.indexOf('href="audio-bg.css"') > index.indexOf('href="vanta-bg.css"'));
  assert.ok(index.indexOf('src="audio-bg.js"') > index.indexOf('src="vanta-bg.js"'));
  assert.ok(index.indexOf('src="audio-bg.js"') < index.indexOf('src="app.js"'));
  const sw = read('sw.js');
  assert.match(sw, /'\/audio-bg\.css'/);
  assert.match(sw, /'\/audio-bg\.js'/);
  for (const text of [readFileSync(RUNTIME, 'utf8'), css]) {
    assert.doesNotMatch(text, /https?:\/\//, 'audio background must not use remote URLs');
  }
  const script = readFileSync(RUNTIME, 'utf8');
  assert.match(script, /getPropertyValue\("--accent"\)/, 'the visualizer must read the active theme accent');
  assert.doesNotMatch(script, /260 \+|purple.to.pink/i, 'the visualizer must not hardcode a purple hue');
});

test('microphone capture detects sound only when loud and draws 48 bars in visualizer mode', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  const audioTrack = makeTrack('audio');
  ctx.env.mic = makeStream([audioTrack], []);
  const events = [];
  api.onStateChange((state) => events.push(state));

  api.setMode('visualizer');
  const promise = api.start('microphone');
  await ctx.settle();
  assert.equal(await promise, true);
  assert.equal(api.isCapturing(), true);
  assert.equal(api.isAudible(), false);
  assert.equal(ctx.env.calls[0].constraints.audio, true);
  assert.equal(ctx.env.calls[0].constraints.video, false);
  assert.equal(events[0].starting, true);
  assert.ok(events.some((state) => state.capturing && !state.audible));


  ctx.stepFrame();
  const layer = ctx.win.document.getElementById('audioBg');
  assert.ok(layer, 'audio layer should be created');
  assert.equal(layer.classList.contains('is-active'), false);
  assert.equal(api.isAudible(), false);


  ctx.env.frequencyData.fill(128);
  ctx.stepFrame();
  assert.equal(api.isAudible(), false, 'a single loud frame must not open the options');
  ctx.env.time += 300;
  ctx.stepFrame();
  assert.equal(api.isAudible(), true);
  assert.equal(api.isVisualizing(), true);
  assert.equal(layer.classList.contains('is-active'), true);
  assert.ok(events.some((state) => state.capturing && state.audible));
  const canvas = layer.querySelector('canvas');
  assert.ok(canvas);
  const gfx = canvas.getContext('2d');
  const bars = gfx.calls.filter((call) => call.type === 'bar');
  assert.equal(bars.length, 48);
  assert.match(bars[0].fillStyle, /^rgba\(159, 224, 176, 0\.\d+\)$/, 'bars must use the active theme accent');
  assert.match(bars[47].fillStyle, /^rgba\(159, 224, 176, 0\.\d+\)$/);
  assert.equal(bars[0].fillStyle, bars[47].fillStyle, 'one theme accent colours the whole visualizer');
  assert.ok(bars.every((bar) => bar.h >= 4 && bar.w > 1));
  assert.equal(canvas.width, 1280);
  assert.equal(canvas.height, 720);
  const readsAfterFirstFrame = ctx.env.styleReads;
  ctx.stepFrame();
  assert.equal(ctx.env.styleReads, readsAfterFirstFrame, 'the theme accent must be cached between frames');


  api.setMode('dots');
  assert.equal(api.isVisualizing(), false);
  assert.equal(layer.classList.contains('is-active'), false);
  api.setMode('visualizer');
  assert.equal(api.isVisualizing(), true);
  assert.equal(layer.classList.contains('is-active'), true);


  const darkAlpha = Number(bars[0].fillStyle.match(/, ([0-9.]+)\)$/)[1]);
  ctx.env.theme = 'light';
  ctx.env.accent = '#2f6748';
  ctx.stepFrame();
  const lightBars = gfx.calls.filter((call) => call.type === 'bar').slice(-48);
  assert.match(lightBars[0].fillStyle, /^rgba\(47, 103, 72, /, 'bars must follow the current theme accent');
  const lightAlpha = Number(lightBars[0].fillStyle.match(/, ([0-9.]+)\)$/)[1]);
  assert.ok(lightAlpha < darkAlpha, 'light themes use a lighter bar opacity');
  api.stop();
});

test('sound stays detected during a short silence and clears after the hold time', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  ctx.env.mic = makeStream([makeTrack('audio')], []);
  api.setMode('visualizer');
  const promise = api.start('microphone');
  await ctx.settle();
  await promise;

  ctx.env.frequencyData.fill(128);
  ctx.stepFrame();
  ctx.env.time += 300;
  ctx.stepFrame();
  assert.equal(api.isAudible(), true);

  ctx.env.frequencyData.fill(0);
  ctx.stepFrame();
  assert.equal(api.isAudible(), true, 'short silence must keep the subsection open');

  ctx.env.time += 3000;
  ctx.stepFrame();
  assert.equal(api.isAudible(), false, 'long silence must hide the subsection');
  assert.equal(api.isVisualizing(), false);
});

test('display capture keeps video alive for tab audio and stops every track on stop', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  const audioTrack = makeTrack('audio');
  const videoTrack = makeTrack('video');
  ctx.env.display = makeStream([audioTrack], [videoTrack]);

  const promise = api.start('display');
  await ctx.settle();
  assert.equal(await promise, true);
  assert.equal(ctx.env.calls[0].kind, 'display');
  assert.equal(ctx.env.calls[0].constraints.audio, true);
  assert.equal(ctx.env.calls[0].constraints.video, true);
  assert.equal(videoTrack.stopped, false, 'stopping the video track would end tab audio sharing');
  assert.equal(audioTrack.stopped, false);
  assert.equal(api.isCapturing(), true);

  api.stop();
  assert.equal(api.isCapturing(), false);
  assert.equal(api.isAudible(), false);
  assert.equal(audioTrack.stopped, true);
  assert.equal(videoTrack.stopped, true);
  assert.equal(ctx.env.contexts[0].closed, true);
  assert.equal(ctx.frames.size, 0, 'animation loop must stop with capture');
  const layer = ctx.win.document.getElementById('audioBg');
  assert.equal(layer.classList.contains('is-active'), false);
});

test('sharing without audio and blocked permission give clear errors', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  const videoTrack = makeTrack('video');
  ctx.env.display = makeStream([], [videoTrack]);

  const displayPromise = api.start('display');
  await ctx.settle();
  assert.equal(await displayPromise, false);
  assert.equal(api.isCapturing(), false);
  assert.match(api.getState().error, /No audio was shared/);
  assert.equal(videoTrack.stopped, true);

  ctx.env.mic = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
  const micPromise = api.start('microphone');
  await ctx.settle();
  assert.equal(await micPromise, false);
  assert.match(api.getState().error, /Microphone access was cancelled or blocked/);
});

test('one noisy bin does not count as audio; sustained average energy does', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  ctx.env.mic = makeStream([makeTrack('audio')], []);
  api.setMode('visualizer');
  const promise = api.start('microphone');
  await ctx.settle();
  await promise;

  ctx.env.frequencyData.fill(0);
  ctx.env.frequencyData[0] = 255;
  ctx.stepFrame();
  ctx.env.time += 400;
  ctx.stepFrame();
  assert.equal(api.isAudible(), false, 'a single loud bin must not trigger the audio background');

  ctx.env.frequencyData.fill(20);
  ctx.stepFrame();
  ctx.env.time += 300;
  ctx.stepFrame();
  assert.equal(api.isAudible(), true, 'sustained average energy should trigger it');
  api.stop();
});

test('ambient mode runs the visualizer from media playback without opening a capture device', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  api.setMode('visualizer');
  api.setAmbient(true);
  assert.equal(api.getState().ambient, true);
  assert.equal(api.isAmbient(), true);
  assert.equal(api.isCapturing(), false);
  assert.equal(api.isAudible(), true);
  assert.equal(api.isVisualizing(), true);
  assert.equal(ctx.env.calls.length, 0, 'ambient bars must not request microphone or display capture');
  const layer = ctx.win.document.getElementById('audioBg');
  assert.ok(layer && layer.classList.contains('is-active'));
  const gfx = layer.querySelector('canvas').getContext('2d');
  gfx.calls.length = 0;
  ctx.stepFrame();
  const first = gfx.calls.filter((call) => call.type === 'bar').map((bar) => bar.h);
  assert.equal(first.length, 48);
  assert.ok(first.every((height) => height >= 4));
  assert.ok(first.some((height) => height > 20), 'ambient bars must rise above the minimum');
  ctx.env.time += 400;
  ctx.stepFrame();
  const second = gfx.calls.filter((call) => call.type === 'bar').slice(-48).map((bar) => bar.h);
  assert.notDeepEqual(second, first, 'ambient bars must move over time');


  api.setMode('dots');
  assert.equal(api.isVisualizing(), false);
  assert.equal(layer.classList.contains('is-active'), false);
  api.setMode('visualizer');
  assert.equal(layer.classList.contains('is-active'), true);


  ctx.env.mic = makeStream([makeTrack('audio')], []);
  ctx.env.frequencyData.fill(0);
  const started = api.start('microphone');
  await ctx.settle();
  assert.equal(await started, true);
  ctx.stepFrame();
  assert.equal(api.isCapturing(), true);
  assert.equal(api.isAudible(), false, 'silent capture must not inherit ambient audibility');
  assert.equal(api.isVisualizing(), false);
  api.stop();
  assert.equal(api.isAmbient(), true);
  assert.equal(api.isAudible(), true, 'ambient playback resumes after capture stops');
  assert.equal(api.isVisualizing(), true);
  assert.equal(layer.classList.contains('is-active'), true);

  api.setAmbient(false);
  assert.equal(api.isAmbient(), false);
  assert.equal(api.isAudible(), false);
  assert.equal(api.isVisualizing(), false);
  assert.equal(layer.classList.contains('is-active'), false);
  assert.equal(ctx.frames.size, 0, 'ambient loop must stop');
});

test('partial start failure stops captured tracks and closes the audio context', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  const track = makeTrack('audio');
  ctx.env.mic = makeStream([track], []);
  ctx.env.failSource = true;

  const promise = api.start('microphone');
  await ctx.settle();
  assert.equal(await promise, false);
  assert.equal(api.isCapturing(), false);
  assert.equal(track.stopped, true, 'the media track must be stopped when node setup fails');
  assert.equal(ctx.env.contexts.length, 1);
  assert.equal(ctx.env.contexts[0].closed, true, 'the audio context must close when node setup fails');
  assert.match(api.getState().error, /source failed/);
});

test('blocked audio resume surfaces an error and releases capture', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  const track = makeTrack('audio');
  ctx.env.mic = makeStream([track], []);
  ctx.env.resumeReject = true;

  const promise = api.start('microphone');
  await ctx.settle();
  await promise;
  await ctx.settle();
  assert.equal(api.isCapturing(), false);
  assert.match(api.getState().error, /Audio could not start/);
  assert.equal(track.stopped, true);
  assert.equal(ctx.env.contexts[0].closed, true);
});

test('ended track stops capture and unsupported display capture fails cleanly', async () => {
  const ctx = makeWindow();
  const api = boot(ctx);
  const track = makeTrack('audio');
  ctx.env.mic = makeStream([track], []);
  const promise = api.start('microphone');
  await ctx.settle();
  assert.equal(await promise, true);
  track.emit('ended');
  assert.equal(api.isCapturing(), false);
  assert.equal(track.stopped, true);

  delete ctx.win.navigator.mediaDevices.getDisplayMedia;
  const displayPromise = api.start('display');
  await ctx.settle();
  assert.equal(await displayPromise, false);
  assert.match(api.getState().error, /not supported/);
});
