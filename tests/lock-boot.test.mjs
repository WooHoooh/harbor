// Independent contract tests for the Harbor lock-screen boot/retry fix.
//
// These tests never start a server and never touch the network. app.js and
// lock.js run in small vm sandboxes with a mock DOM, so the assertions cover
// real behavior instead of matching line numbers (both files are edited by
// other workers). The contract is:
//   - bootAuth tells an outdated server (HTTP 404 / HTML) apart from malformed
//     JSON and a network failure, with three distinct user-facing messages;
//   - the lock screen's retry hook refetches /api/auth/status, and a successful
//     retry passes the returned deviceId to HarborLock.show;
//   - lock.js exposes onRetry, wires a retry control, and never says
//     "Not assigned" when the server supplied a real device ID;
//   - the real PIN is not hardcoded in either client file.
//
// The test deliberately uses the live project sources. It is expected to fail
// while the client fix is still being written.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const APP = readFileSync(join(ROOT, "public", "app.js"), "utf8");
const LOCK = readFileSync(join(ROOT, "public", "lock.js"), "utf8");
const DEVICE_ID = "9f1c2f6e-3d4a-4c7a-9b2e-6f5a1c8d0e42";
const RETRY_DEVICE_ID = "1b7e4c2a-8f6d-4e3b-a1c9-2d5f8e7b6a10";

const QUIET_CONSOLE = {
  log() {},
  info() {},
  warn() {},
  error() {},
};

function makeClassList() {
  const values = new Set();
  return {
    add(...names) {
      names.forEach((name) => values.add(name));
    },
    remove(...names) {
      names.forEach((name) => values.delete(name));
    },
    toggle(name, force) {
      if (force === undefined) {
        if (values.has(name)) values.delete(name);
        else values.add(name);
      } else if (force) {
        values.add(name);
      } else {
        values.delete(name);
      }
      return values.has(name);
    },
    contains(name) {
      return values.has(name);
    },
    get value() {
      return Array.from(values).join(" ");
    },
  };
}

function makeElement(tag = "div") {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const element = {
    tagName: String(tag).toUpperCase(),
    id: "",
    className: "",
    hidden: false,
    disabled: false,
    value: "",
    textContent: "",
    innerHTML: "",
    title: "",
    style: {},
    dataset: {},
    classList: makeClassList(),
    children,
    parentNode: null,
    firstChild: null,
    offsetWidth: 0,
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    appendChild(child) {
      children.push(child);
      child.parentNode = element;
      element.firstChild = children[0] || null;
      return child;
    },
    removeChild(child) {
      const index = children.indexOf(child);
      if (index >= 0) children.splice(index, 1);
      element.firstChild = children[0] || null;
      return child;
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      const list = listeners.get(type) || [];
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    },
    dispatchEvent(event) {
      const payload = event || { type: "click" };
      payload.target = payload.target || element;
      payload.currentTarget = element;
      if (typeof payload.preventDefault !== "function") {
        payload.defaultPrevented = false;
        payload.preventDefault = () => {
          payload.defaultPrevented = true;
        };
      }
      (listeners.get(payload.type) || []).slice().forEach((listener) => {
        listener.call(element, payload);
      });
      return payload.defaultPrevented !== true;
    },
    click() {
      return element.dispatchEvent({ type: "click" });
    },
    focus() {},
    blur() {},
    select() {},
    setSelectionRange() {},
    contains(node) {
      return node === element || children.some((child) => child === node);
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getBoundingClientRect() {
      return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
    },
    scrollIntoView() {},
    remove() {
      if (element.parentNode) element.parentNode.removeChild(element);
    },
    matches() {
      return false;
    },
  };
  return element;
}

function makeDocument() {
  const byId = new Map();
  const appRoot = makeElement("div");
  const document = {
    documentElement: makeElement("html"),
    body: makeElement("body"),
    activeElement: null,
    createElement(tag) {
      return makeElement(tag);
    },
    createElementNS(_namespace, tag) {
      return makeElement(tag);
    },
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, makeElement("div"));
      return byId.get(id);
    },
    querySelector(selector) {
      if (selector === ".app") return appRoot;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
    contains(node) {
      return node === document.body || node === document.documentElement || node === appRoot;
    },
    createRange() {
      return {
        selectNodeContents() {},
        setStart() {},
        setEnd() {},
      };
    },
    execCommand() {
      return false;
    },
  };
  document.body.parentNode = document.documentElement;
  return document;
}

function makeResponse({ status = 200, body = "", contentType = "application/json" } = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return String(name).toLowerCase() === "content-type" ? contentType : null;
      },
    },
    async text() {
      return text;
    },
    async json() {
      return JSON.parse(text);
    },
  };
}

async function settleNow() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`timed out waiting for ${label}`);
}

function makeAppEnvironment(fetchImpl, harborLock) {
  const document = makeDocument();
  const storage = new Map();
  const window = {
    document,
    HarborLock: harborLock,
    location: { hash: "", reload() {} },
    localStorage: {
      getItem(key) {
        return storage.has(key) ? storage.get(key) : null;
      },
      setItem(key, value) {
        storage.set(key, String(value));
      },
      removeItem(key) {
        storage.delete(key);
      },
    },
    matchMedia() {
      return { matches: false, addEventListener() {}, removeEventListener() {} };
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1280,
    scrollTo() {},
    getSelection() {
      return null;
    },
    isSecureContext: false,
  };
  window.window = window;
  const context = vm.createContext({
    window,
    document,
    console: QUIET_CONSOLE,
    fetch: fetchImpl,
    navigator: {},
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
  });
  return { context, document, window };
}

async function bootApp(responses) {
  const fetchCalls = [];
  const lockCalls = [];
  let responseIndex = 0;
  const lock = {
    calls: lockCalls,
    onUnlock: null,
    onRetry: null,
    lastError: "",
    show(options) {
      lockCalls.push(Object.assign({}, options));
    },
    hide() {},
    setBusy() {},
    setError(message) {
      lock.lastError = message || "";
    },
    setDeviceId() {},
  };
  const fetchImpl = async (url, options) => {
    fetchCalls.push({ url, options });
    const next = responses[Math.min(responseIndex, responses.length - 1)];
    responseIndex += 1;
    if (next instanceof Error) throw next;
    return makeResponse(next);
  };
  const env = makeAppEnvironment(fetchImpl, lock);
  vm.runInContext(APP, env.context, { filename: "public/app.js" });
  await waitFor(
    () => lockCalls.length > 0 || lock.lastError !== "",
    "app.js bootAuth to show the lock screen",
  );
  await settleNow();
  return {
    ...env,
    fetchCalls,
    lock,
    lockCalls,
    rootClasses: env.document.documentElement.classList,
  };
}

function loadLock() {
  const document = makeDocument();
  const lockNodes = new Map();
  document.createElement = (tag) => {
    const element = makeElement(tag);
    element.querySelector = (selector) => {
      if (!String(selector).startsWith("#")) return null;
      if (!lockNodes.has(selector)) lockNodes.set(selector, makeElement("div"));
      return lockNodes.get(selector);
    };
    return element;
  };
  const storage = new Map();
  const window = {
    document,
    location: { hash: "" },
    localStorage: {
      getItem(key) {
        return storage.has(key) ? storage.get(key) : null;
      },
      setItem(key, value) {
        storage.set(key, String(value));
      },
    },
    matchMedia() {
      return { matches: false, addEventListener() {}, removeEventListener() {} };
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1280,
    getSelection() {
      return null;
    },
    isSecureContext: false,
  };
  window.window = window;
  const context = vm.createContext({
    window,
    document,
    console: QUIET_CONSOLE,
    navigator: {},
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  try {
    vm.runInContext(LOCK, context, { filename: "public/lock.js" });
  } catch (error) {
    assert.fail(`lock.js failed to initialize: ${error && error.message ? error.message : error}`);
  }
  const overlay = document.body.children[0];
  assert.ok(overlay, "lock.js should mount #lockScreen on load");
  return {
    lock: window.HarborLock,
    overlay,
    document,
    lockNodes,
  };
}

test("404 from the pre-auth server is reported as an outdated server", async () => {
  const app = await bootApp([{
    status: 404,
    contentType: "application/json",
    body: { ok: false, error: "Not found" },
  }]);
  const first = app.lockCalls[0];
  assert.match(first.error, /out of date|outdated|stale|restart|old server/i);
  assert.doesNotMatch(first.error, /cannot reach|check that harbor is running/i);
  assert.equal(first.retryable, true, "an outdated server should offer retry");
  assert.equal(first.deviceId, undefined, "a 404 must not invent a device ID");
});

test("malformed JSON has its own error message", async () => {
  const app = await bootApp([{
    status: 200,
    contentType: "application/json",
    body: '{"ok":true,"deviceId":',
  }]);
  const first = app.lockCalls[0];
  assert.match(first.error, /malformed|invalid|bad .*response|corrupt|unreadable/i);
  assert.doesNotMatch(first.error, /out of date|stale|old server/i);
  assert.equal(first.retryable, true, "a malformed response should offer retry");
});

test("a network failure is reported as unreachable Harbor", async () => {
  const app = await bootApp([new TypeError("fetch failed")]);
  const first = app.lockCalls[0];
  assert.match(first.error, /cannot reach|can't reach|check that harbor is running|connection|network|offline/i);
  assert.doesNotMatch(first.error, /out of date|malformed/i);
  assert.equal(first.retryable, true, "a network failure should offer retry");
});

test("retry refetches /api/auth/status and passes the new device ID to HarborLock.show", async () => {
  const app = await bootApp([
    {
      status: 404,
      contentType: "application/json",
      body: { ok: false, error: "Not found" },
    },
    {
      status: 200,
      contentType: "application/json",
      body: {
        ok: true,
        configured: true,
        authenticated: false,
        deviceId: RETRY_DEVICE_ID,
      },
    },
  ]);
  assert.equal(typeof app.lock.onRetry, "function", "showLock must install HarborLock.onRetry");
  assert.equal(app.fetchCalls.length, 1);
  assert.equal(app.fetchCalls[0].url, "/api/auth/status");

  await app.lock.onRetry();
  await waitFor(() => app.lockCalls.length >= 2, "the retry to repaint the lock screen");

  assert.equal(app.fetchCalls.length, 2, "retry must fetch again");
  assert.equal(app.fetchCalls[1].url, "/api/auth/status");
  assert.equal(app.lockCalls[1].deviceId, RETRY_DEVICE_ID, "retry success must display the server device ID");
  assert.equal(app.lockCalls[1].error, "");
  assert.equal(app.lockCalls[1].retryable, false);
});

test("lock.js shows a real device ID instead of Not assigned", () => {
  const { lock, overlay } = loadLock();
  const device = overlay.querySelector("#lockDeviceId");
  lock.show({
    deviceId: DEVICE_ID,
    configured: true,
    retryable: false,
    error: "",
  });
  assert.notEqual(device.textContent, "Not assigned");
  assert.ok(device.textContent.includes(DEVICE_ID), "the supplied device ID should be rendered");
  assert.equal(device.getAttribute("title"), DEVICE_ID);

  // A stale/old server has no device ID to give. That is a server problem, not
  // an unassigned device, so the lock screen must stop blaming the device.
  lock.show({
    deviceId: "",
    configured: true,
    retryable: true,
    error: "Harbor server is out of date. Restart Harbor to load the PIN login.",
  });
  assert.notEqual(device.textContent, "Not assigned");
  assert.equal(device.hidden, false);
});

test("lock.js exposes onRetry and its retry control invokes the hook", async () => {
  const { lock, overlay } = loadLock();
  assert.equal("onRetry" in lock, true, "HarborLock must expose the onRetry hook");
  let retries = 0;
  lock.onRetry = () => {
    retries += 1;
    return Promise.resolve();
  };
  lock.show({
    deviceId: "",
    configured: true,
    retryable: true,
    error: "Harbor server is out of date. Restart Harbor to load the PIN login.",
  });
  const retry = overlay.querySelector("#lockRetry");
  assert.ok(retry, "lock.js should build a retry control");
  assert.equal(retry.hidden, false, "retry control should be visible for a retryable failure");
  retry.dispatchEvent({ type: "click" });
  await settleNow();
  assert.equal(retries, 1, "clicking retry should call HarborLock.onRetry");
});

test("app.js and lock.js never assign a literal numeric PIN", () => {
  const literalPin = /(?:pin|PIN|passcode)\s*[:=]\s*["'][0-9]{4,8}["']/;
  assert.doesNotMatch(APP, literalPin, "public/app.js must not contain a literal numeric PIN");
  assert.doesNotMatch(LOCK, literalPin, "public/lock.js must not contain a literal numeric PIN");
});
