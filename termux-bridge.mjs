// Termux bridge for Freebuff on Android.
//
// Harbor runs inside the Harbor app. Freebuff CLI runs inside Termux. Both share
// the phone loopback (127.0.0.1), so a small helper in Termux long-polls this
// server for tasks and reports agent status back. The helper authenticates with
// a random bridge token kept in Harbor's private data folder and shown in
// Harbor Settings. Loopback only; the normal PIN session is not used here.
//
// State file: data/termux-bridge.json (token, helper heartbeat, tasks).

import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
  chatsRootPath,
  deepaiAuthPath,
  deepaiDbPath,
  deepaiRuntimePath,
  harborDataDir,
  termuxBridgePath,
} from './paths.mjs';

const BRIDGE_VERSION = 1;
const HELPER_ONLINE_MS = 45_000; // helper long-polls up to 25 s; this leaves room for retries
const HELPER_WAIT_MAX_MS = 25_000;
const TASK_STALL_MS = 3 * 60_000;
const MAX_TASKS = 20;
const MAX_PROMPT_CHARS = 8000;
const MAX_OUTPUT_CHARS = 8000;
const MAX_PANE_CHARS = 2000;
const MAX_DEEPAI_DB_BYTES = 64 * 1024 * 1024;
const DEEPAI_FOLDER_TIMEOUT_MS = 30_000;
const ACTIVE_STATUSES = new Set(['queued', 'starting', 'running']);
const TASK_STATUSES = new Set(['queued', 'starting', 'running', 'done', 'failed']);
const waiters = new Set();
const deepAiPendingFolders = new Set();
const deepAiFolderWaiters = new Map();

function cleanText(value, max = 300) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function isoNow() {
  return new Date().toISOString();
}

function isoFromMs(ms) {
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

function safeTaskId(value) {
  const text = String(value == null ? '' : value).trim();
  return /^[A-Za-z0-9._:-]{1,80}$/.test(text) ? text : '';
}

function safeConversationId(value) {
  const text = String(value == null ? '' : value).trim();
  return /^[A-Za-z0-9._:-]{1,120}$/.test(text) && !text.includes('..') ? text : '';
}

function safeRemoteFolder(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 300 || /[\u0000-\u001f\\]/.test(raw)) return '';
  const normalized = path.posix.normalize(raw);
  if (!normalized.startsWith('/') || normalized === '/' || normalized.startsWith('/../') || normalized.endsWith('/..')) return '';
  return normalized.replace(/\/+$/, '');
}

function deepAiRemoteConfigPath() {
  return path.join(harborDataDir(), 'termux-deepai.json');
}

function readDeepAiRemoteConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(deepAiRemoteConfigPath(), 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const remoteRoot = safeRemoteFolder(parsed.remoteRoot);
    if (!remoteRoot) return null;
    return { remoteRoot, localRoot: cleanText(parsed.localRoot, 400) || null, updatedAt: cleanText(parsed.updatedAt, 40) || null };
  } catch {
    return null;
  }
}

function writeFileAtomic(file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, data, { mode });
  try { fs.chmodSync(tmp, mode); } catch { /* best effort */ }
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, mode); } catch { /* best effort */ }
}

function normalizeDeepAi(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const syncedMs = Date.parse(String(raw.syncedAt || ''));
  const workspaceRoot = safeRemoteFolder(raw.workspaceRoot);
  return {
    syncedAt: isoFromMs(syncedMs) || isoNow(),
    installed: raw.installed === true || raw.running === true,
    running: raw.running === true,
    authenticated: raw.authenticated === true,
    origin: cleanText(raw.origin, 200) || null,
    version: cleanText(raw.version, 40) || null,
    pairingUrl: cleanText(raw.pairingUrl, 400) || null,
    workspaceRoot: workspaceRoot || null,
    error: cleanText(raw.error, 300) || null,
    dbSha: cleanText(raw.dbSha, 64) || null,
    dbBytes: Number.isInteger(raw.dbBytes) && raw.dbBytes >= 0 ? raw.dbBytes : null,
  };
}

function emptyState() {
  return { version: BRIDGE_VERSION, token: '', createdAt: isoNow(), helper: null, tasks: [], deepai: null };
}

function normalizeHelper(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const lastSeenMs = Date.parse(String(raw.lastSeenAt || ''));
  return {
    lastSeenAt: isoFromMs(lastSeenMs),
    version: cleanText(raw.version, 40) || null,
    freebuffVersion: cleanText(raw.freebuffVersion, 40) || null,
    freebuffPath: cleanText(raw.freebuffPath, 200) || null,
    root: cleanText(raw.root, 300) || null,
    tmux: cleanText(raw.tmux, 40) || null,
    platform: cleanText(raw.platform, 40) || null,
    deepaiVersion: cleanText(raw.deepaiVersion, 40) || null,
    deepaiRunning: raw.deepaiRunning === true,
    deepaiAuthenticated: raw.deepaiAuthenticated === true,
  };
}

function normalizeTask(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = safeTaskId(raw.id);
  if (!id) return null;
  const rawStatus = String(raw.status == null ? '' : raw.status).trim().toLowerCase();
  const status = TASK_STATUSES.has(rawStatus) ? rawStatus : 'failed';
  const createdMs = Date.parse(String(raw.createdAt || ''));
  const updatedMs = Date.parse(String(raw.updatedAt || raw.createdAt || ''));
  const startedMs = Date.parse(String(raw.startedAt || ''));
  const finishedMs = Date.parse(String(raw.finishedAt || ''));
  return {
    id,
    title: cleanText(raw.title, 80) || 'Freebuff task',
    prompt: typeof raw.prompt === 'string' ? raw.prompt.slice(0, MAX_PROMPT_CHARS) : '',
    status,
    createdAt: isoFromMs(createdMs) || isoNow(),
    updatedAt: isoFromMs(updatedMs) || isoFromMs(createdMs) || isoNow(),
    startedAt: isoFromMs(startedMs),
    finishedAt: isoFromMs(finishedMs),
    pid: Number.isInteger(raw.pid) && raw.pid > 0 ? raw.pid : null,
    cwd: cleanText(raw.cwd, 300) || null,
    conversationId: safeConversationId(raw.conversationId) || null,
    error: cleanText(raw.error, 400) || null,
    output: typeof raw.output === 'string' && raw.output ? raw.output.slice(-MAX_OUTPUT_CHARS) : null,
    pane: typeof raw.pane === 'string' && raw.pane ? raw.pane.slice(-MAX_PANE_CHARS) : null,
  };
}

function normalizeState(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  base.createdAt = isoFromMs(Date.parse(String(raw.createdAt || ''))) || base.createdAt;
  if (typeof raw.token === 'string' && /^[a-f0-9]{64}$/.test(raw.token)) base.token = raw.token;
  base.helper = normalizeHelper(raw.helper);
  base.tasks = Array.isArray(raw.tasks) ? raw.tasks.map(normalizeTask).filter(Boolean).slice(-MAX_TASKS) : [];
  base.deepai = normalizeDeepAi(raw.deepai);
  return base;
}

function loadState() {
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(termuxBridgePath(), 'utf8'));
  } catch {
    raw = null;
  }
  const state = normalizeState(raw);
  let changed = !raw;
  if (!state.token) {
    state.token = randomBytes(32).toString('hex');
    changed = true;
  }
  if (changed) writeState(state);
  return state;
}

function writeState(state) {
  const file = termuxBridgePath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* best effort */ }
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
}

function helperConnected(state, now = Date.now()) {
  const lastSeen = Date.parse(String((state.helper && state.helper.lastSeenAt) || ''));
  return Number.isFinite(lastSeen) && now - lastSeen <= HELPER_ONLINE_MS;
}

function touchHelper(state, info, now = Date.now()) {
  const base = info && typeof info === 'object' && !Array.isArray(info) ? info : {};
  const prev = state.helper || {};
  state.helper = {
    lastSeenAt: isoFromMs(now),
    version: cleanText(base.version, 40) || prev.version || null,
    freebuffVersion: cleanText(base.freebuffVersion, 40) || prev.freebuffVersion || null,
    freebuffPath: cleanText(base.freebuffPath, 200) || prev.freebuffPath || null,
    root: cleanText(base.root, 300) || prev.root || null,
    tmux: cleanText(base.tmux, 40) || prev.tmux || null,
    platform: cleanText(base.platform, 40) || prev.platform || null,
    deepaiVersion: cleanText(base.deepaiVersion, 40) || prev.deepaiVersion || null,
    deepaiRunning: base.deepaiRunning === true,
    deepaiAuthenticated: base.deepaiAuthenticated === true,
  };
  return state.helper;
}

function pruneTasks(state) {
  const active = state.tasks.filter((task) => ACTIVE_STATUSES.has(task.status));
  const finished = state.tasks
    .filter((task) => !ACTIVE_STATUSES.has(task.status))
    .sort((a, b) => (Date.parse(b.finishedAt || b.updatedAt || b.createdAt) || 0)
      - (Date.parse(a.finishedAt || a.updatedAt || a.createdAt) || 0))
    .slice(0, Math.max(0, MAX_TASKS - active.length));
  state.tasks = active.concat(finished);
}

function sweep(state, now = Date.now()) {
  let changed = false;
  const online = helperConnected(state, now);
  for (const task of state.tasks) {
    if (!ACTIVE_STATUSES.has(task.status)) continue;
    const original = task.status;
    const updated = Date.parse(task.updatedAt || task.createdAt) || 0;
    const idle = now - updated;
    let reason = '';
    if (!online && idle > HELPER_ONLINE_MS) {
      reason = 'The Termux helper is offline. Start the helper in Termux, then try again.';
    } else if (idle > TASK_STALL_MS) {
      reason = original === 'running'
        ? 'The Termux helper stopped reporting progress.'
        : 'The Termux helper did not start the task in time.';
    }
    if (!reason) continue;
    task.status = 'failed';
    task.error = task.error || reason;
    task.finishedAt = isoNow();
    task.updatedAt = task.finishedAt;
    changed = true;
  }
  if (changed) pruneTasks(state);
  return changed;
}

function takeQueuedTask(state) {
  const queued = state.tasks
    .filter((task) => task.status === 'queued')
    .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
  const task = queued[0];
  if (!task) return null;
  task.status = 'starting';
  task.updatedAt = isoNow();
  if (!task.startedAt) task.startedAt = task.updatedAt;
  writeState(state);
  return { id: task.id, title: task.title, prompt: task.prompt };
}

function wakeWaiters() {
  for (const waiter of Array.from(waiters)) {
    if (waiter.done) continue;
    const state = loadState();
    sweep(state);
    const task = takeQueuedTask(state);
    if (!task) writeState(state);
    waiter.finish(task);
  }
}

function taskSummary(task, includeOutput = false) {
  const summary = {
    id: task.id,
    title: task.title,
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    startedAt: task.startedAt,
    finishedAt: task.finishedAt,
    pid: task.pid,
    cwd: task.cwd,
    conversationId: task.conversationId,
    error: task.error,
  };
  if (includeOutput) {
    summary.output = task.output;
    summary.pane = task.pane;
  }
  return summary;
}

export function termuxBridgeStatus(options = {}) {
  const state = loadState();
  sweep(state);
  writeState(state);
  const connected = helperConnected(state);
  const tasks = state.tasks.slice().sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  const active = tasks.find((task) => ACTIVE_STATUSES.has(task.status)) || null;
  const status = {
    ok: true,
    connected,
    busy: Boolean(active),
    helper: state.helper ? { ...state.helper, connected } : null,
    activeTask: active ? taskSummary(active, true) : null,
    recentTasks: tasks.slice(0, 8).map((task) => taskSummary(task)),
    deepai: state.deepai ? { ...state.deepai, pendingFolders: deepAiPendingFolders.size } : null,
  };
  if (options.includeToken === true) status.token = state.token;
  return status;
}

export function applyTermuxDeepAiSync(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('DeepAI sync data is required.');
  }
  const state = loadState();
  const now = isoNow();
  let runtime = null;
  const running = input.running === true;
  const origin = cleanText(input.origin, 200).replace(/\/+$/, '');
  if (running && origin) {
    try {
      const url = new URL(origin);
      if ((url.protocol === 'http:' || url.protocol === 'https:')
        && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)) {
        runtime = {
          origin,
          host: url.hostname,
          port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80),
        };
      }
    } catch {
      runtime = null;
    }
  }

  if (runtime) {
    const source = input.runtime && typeof input.runtime === 'object' && !Array.isArray(input.runtime) ? input.runtime : {};
    const runtimeOut = {
      version: Number.isInteger(source.version) ? source.version : 1,
      pid: Number.isInteger(source.pid) ? source.pid : undefined,
      host: cleanText(source.host, 80) || runtime.host,
      port: Number(source.port) > 0 ? Number(source.port) : runtime.port,
      origin: runtime.origin,
      startedAt: cleanText(source.startedAt, 40) || undefined,
    };
    writeFileAtomic(deepaiRuntimePath(), `${JSON.stringify(runtimeOut, null, 2)}\n`, 0o600);
  } else {
    try { fs.rmSync(deepaiRuntimePath(), { force: true }); } catch { /* best effort */ }
  }

  let authSaved = false;
  if (runtime && input.auth && typeof input.auth === 'object' && !Array.isArray(input.auth)) {
    const token = typeof input.auth.token === 'string' ? input.auth.token.trim() : '';
    const authBase = cleanText(input.auth.base, 200).replace(/\/+$/, '');
    const expiresAt = Number(input.auth.expiresAt);
    if (token && token.length <= 8000
      && (!authBase || authBase === runtime.origin)
      && Number.isFinite(expiresAt) && expiresAt > Date.now() + 30_000) {
      const authOut = { base: runtime.origin, token, expiresAt, savedAt: now };
      const scope = cleanText(input.auth.scope, 200);
      if (scope) authOut.scope = scope;
      writeFileAtomic(deepaiAuthPath(), `${JSON.stringify(authOut, null, 2)}\n`, 0o600);
      authSaved = true;
    }
  }

  if (runtime && input.models && typeof input.models === 'object' && !Array.isArray(input.models)) {
    try {
      const modelsJson = JSON.stringify(input.models);
      if (modelsJson.length <= 2 * 1024 * 1024) {
        const modelsFile = path.join(path.dirname(deepaiDbPath()), 'deepai', 'pi', 'deepai', 'models.json');
        writeFileAtomic(modelsFile, `${modelsJson}\n`, 0o600);
      }
    } catch { /* catalog falls back to built-in models */ }
  }

  let dbSha = state.deepai && state.deepai.dbSha ? state.deepai.dbSha : null;
  let dbBytes = state.deepai && Number.isInteger(state.deepai.dbBytes) ? state.deepai.dbBytes : null;
  if (runtime && input.db && typeof input.db === 'object' && !Array.isArray(input.db)) {
    const base64 = typeof input.db.base64 === 'string' ? input.db.base64 : '';
    const wantedSha = cleanText(input.db.sha256, 64).toLowerCase();
    if (base64 && base64.length <= 16 * 1024 * 1024) {
      try {
        let data = Buffer.from(base64, 'base64');
        if (String(input.db.encoding || '').toLowerCase() === 'gzip') data = gunzipSync(data);
        if (data.length > 0 && data.length <= MAX_DEEPAI_DB_BYTES && data.subarray(0, 16).toString('latin1') === 'SQLite format 3\u0000') {
          const actualSha = createHash('sha256').update(data).digest('hex');
          if (!wantedSha || wantedSha === actualSha) {
            const dbFile = deepaiDbPath();
            if (!(state.deepai && state.deepai.dbSha === actualSha && fs.existsSync(dbFile))) {
              writeFileAtomic(dbFile, data, 0o600);
              for (const suffix of ['-wal', '-shm']) {
                try { fs.rmSync(dbFile + suffix, { force: true }); } catch { /* best effort */ }
              }
            }
            dbSha = actualSha;
            dbBytes = data.length;
          }
        }
      } catch { /* keep the previous snapshot */ }
    }
  }

  const workspaceRoot = safeRemoteFolder(input.workspaceRoot);
  if (runtime && workspaceRoot) {
    writeFileAtomic(deepAiRemoteConfigPath(), `${JSON.stringify({
      enabled: true,
      remoteRoot: workspaceRoot,
      localRoot: chatsRootPath().replace(/\\/g, '/'),
      updatedAt: now,
    }, null, 2)}\n`, 0o600);
  }

  const done = Array.isArray(input.foldersDone)
    ? input.foldersDone.map(safeRemoteFolder).filter(Boolean)
    : [];
  for (const folder of done) {
    deepAiPendingFolders.delete(folder);
    const pending = deepAiFolderWaiters.get(folder);
    if (!pending) continue;
    deepAiFolderWaiters.delete(folder);
    for (const waiter of pending) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
  }

  state.deepai = normalizeDeepAi({
    syncedAt: now,
    installed: input.installed === true || Boolean(runtime),
    running: Boolean(runtime),
    authenticated: input.authenticated === true,
    origin: runtime ? runtime.origin : null,
    version: input.version,
    pairingUrl: input.pairingUrl,
    workspaceRoot,
    error: input.error,
    dbSha,
    dbBytes,
  });
  writeState(state);
  return {
    ok: true,
    serverTime: now,
    authSaved,
    dbStored: Boolean(dbSha),
    pendingFolders: Array.from(deepAiPendingFolders),
  };
}

export function requestTermuxDeepAiFolder(folderPath) {
  const folder = safeRemoteFolder(folderPath);
  if (!folder) throw new Error('Invalid DeepAI folder path.');
  const state = loadState();
  if (!helperConnected(state)) {
    throw new Error('The Termux helper is not connected. Start the helper in Termux, then try again.');
  }
  if (!state.deepai || state.deepai.running !== true) {
    throw new Error('DeepAI on Termux is not running. Start the Termux bridge helper, then try again.');
  }
  const remote = readDeepAiRemoteConfig();
  if (!remote || !remote.remoteRoot || !(folder === remote.remoteRoot || folder.startsWith(`${remote.remoteRoot}/`))) {
    throw new Error('DeepAI folder is outside the Termux workspace.');
  }
  return new Promise((resolve, reject) => {
    const waiter = { resolve, reject, timer: null };
    const list = deepAiFolderWaiters.get(folder) || [];
    list.push(waiter);
    deepAiFolderWaiters.set(folder, list);
    deepAiPendingFolders.add(folder);
    waiter.timer = setTimeout(() => {
      const current = deepAiFolderWaiters.get(folder);
      if (current) {
        const next = current.filter((entry) => entry !== waiter);
        if (next.length) deepAiFolderWaiters.set(folder, next);
        else {
          deepAiFolderWaiters.delete(folder);
          deepAiPendingFolders.delete(folder);
        }
      }
      reject(new Error('DeepAI folder was not ready in Termux in time.'));
    }, DEEPAI_FOLDER_TIMEOUT_MS);
    waiter.timer.unref?.();
  });
}

export function verifyTermuxToken(candidate) {
  const state = loadState();
  const supplied = typeof candidate === 'string' ? candidate.trim() : '';
  if (!/^[a-f0-9]{64}$/.test(supplied)) return false;
  const a = createHash('sha256').update(supplied).digest();
  const b = createHash('sha256').update(state.token).digest();
  return a.length === b.length && timingSafeEqual(a, b);
}

export function rotateTermuxToken() {
  const state = loadState();
  state.token = randomBytes(32).toString('hex');
  state.helper = null;
  writeState(state);
  return termuxBridgeStatus({ includeToken: true });
}

export function enqueueTermuxTask(input = {}) {
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim().slice(0, MAX_PROMPT_CHARS) : '';
  if (!prompt) throw new Error('Write a goal for the agent first.');
  const state = loadState();
  sweep(state);
  if (!helperConnected(state)) {
    throw new Error('The Termux helper is not connected. Start the helper in Termux, then try again.');
  }
  const active = state.tasks.find((task) => ACTIVE_STATUSES.has(task.status));
  if (active) {
    throw new Error('A Freebuff task is already running. Wait for it to finish before spawning another Freebuff agent.');
  }
  const id = `tmx-${randomBytes(6).toString('hex')}`;
  const now = isoNow();
  const task = {
    id,
    title: cleanText(input.title, 80) || 'Freebuff task',
    prompt,
    status: 'queued',
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: null,
    pid: null,
    cwd: null,
    conversationId: null,
    error: null,
    output: null,
    pane: null,
  };
  state.tasks.push(task);
  pruneTasks(state);
  writeState(state);
  wakeWaiters();
  return taskSummary(task, false);
}

export function pollTermuxTask(options = {}) {
  const state = loadState();
  touchHelper(state, options.helper);
  sweep(state);
  const task = takeQueuedTask(state);
  if (!task) writeState(state);
  if (task) return Promise.resolve({ ok: true, task, serverTime: isoNow() });
  const wait = Math.min(HELPER_WAIT_MAX_MS, Math.max(0, Math.floor(Number(options.waitMs) || 0)));
  if (wait <= 0) return Promise.resolve({ ok: true, task: null, serverTime: isoNow() });
  return new Promise((resolve) => {
    const signal = options.signal;
    const waiter = {
      done: false,
      finish(task) {
        if (waiter.done) return;
        waiter.done = true;
        clearTimeout(waiter.timer);
        waiters.delete(waiter);
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
        resolve({ ok: true, task: task || null, serverTime: isoNow() });
      },
    };
    function onAbort() { waiter.finish(null); }
    waiter.timer = setTimeout(() => {
      const latest = loadState();
      touchHelper(latest, options.helper);
      sweep(latest);
      const next = takeQueuedTask(latest);
      if (!next) writeState(latest);
      waiter.finish(next);
    }, wait);
    waiter.timer.unref?.();
    if (signal) {
      if (signal.aborted) {
        waiter.finish(null);
        return;
      }
      if (typeof signal.addEventListener === 'function') signal.addEventListener('abort', onAbort, { once: true });
    }
    waiters.add(waiter);
  });
}

export function reportTermuxTask(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Task report is required.');
  }
  const state = loadState();
  touchHelper(state, input.helper);
  const taskId = safeTaskId(input.taskId);
  const task = taskId ? state.tasks.find((entry) => entry.id === taskId) : null;
  if (!task) throw new Error('Unknown Termux task.');
  const now = Date.now();
  const status = String(input.status == null ? '' : input.status).trim().toLowerCase();
  const terminal = task.status === 'done' || task.status === 'failed';
  if (!terminal && ['starting', 'running', 'done', 'failed'].includes(status)) {
    task.status = status;
    if (status === 'running' && !task.startedAt) task.startedAt = isoNow();
    if (status === 'done' || status === 'failed') task.finishedAt = isoNow();
  }
  if (Number.isInteger(input.pid) && input.pid > 0) task.pid = input.pid;
  if (typeof input.cwd === 'string' && input.cwd.trim()) task.cwd = cleanText(input.cwd, 300);
  const conversationId = safeConversationId(input.conversationId);
  if (conversationId) task.conversationId = conversationId;
  if (typeof input.error === 'string' && input.error.trim()) task.error = cleanText(input.error, 400);
  if (typeof input.output === 'string' && input.output.trim()) task.output = input.output.slice(-MAX_OUTPUT_CHARS);
  if (typeof input.pane === 'string' && input.pane.trim()) task.pane = input.pane.slice(-MAX_PANE_CHARS);
  if (task.status === 'done' && !task.error) task.error = null;
  task.updatedAt = isoNow();
  sweep(state, now);
  pruneTasks(state);
  writeState(state);
  return { ok: true, task: taskSummary(task, false) };
}
