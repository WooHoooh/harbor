





import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  chatsRootPath,
  deepaiHelperPath,
  freebuffContactHelperPath,
  freebuffLockPath,
} from './paths.mjs';
import { createChatFolder, removeEmptyChatFolder } from './chat-folders.mjs';
import { enqueueTermuxTask, termuxBridgeStatus } from './termux-bridge.mjs';

const PROJECT_CWD = process.cwd();

const MAX_PROMPT_CHARS = 6000;
const FREEBUFF_MAX = 1;
const FREEBUFF_LOCK_STALE_MS = 20 * 60 * 1000;
const DEEPAI_MIN = 1;
const DEEPAI_MAX = 10;
const DEEPAI_EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const DEEPAI_DEFAULT_MODEL = 'deepseek-v4.1-flash';
const DEEPAI_DEFAULT_EFFORT = 'max';
const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const DEEPAI_STATUS_TIMEOUT_MS = 8000;
const DEEPAI_LAUNCH_TIMEOUT_MS = 120000;
const DEEPAI_SPAWN_TIMEOUT_MS = 240000;

function textValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function clampText(value, max = 300) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

export function freebuffPaths() {
  return { helper: freebuffContactHelperPath(), lock: freebuffLockPath(), cwd: chatsRootPath() };
}

export function deepaiPaths() {
  return { helper: deepaiHelperPath(), cwd: chatsRootPath() };
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === 'EPERM');
  }
}

export function freebuffBusy() {
  try {
    const info = JSON.parse(fs.readFileSync(freebuffLockPath(), 'utf8'));
    if (!info || !Number.isInteger(info.pid)) return false;
    if (!Number.isFinite(info.at) || Date.now() - info.at > FREEBUFF_LOCK_STALE_MS) return false;
    return processAlive(info.pid);
  } catch {
    return false;
  }
}

function runProcess(file, args, options = {}) {
  return new Promise((resolve) => {
    let child = null;
    try {
      child = spawn(file, args, {
        cwd: options.cwd || PROJECT_CWD,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ code: null, stdout: '', stderr: '', error });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {   }
      resolve({ code: null, stdout, stderr, timedOut: true });
    }, options.timeoutMs || 60000);
    timeout.unref?.();
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; if (stdout.length > 2 * 1024 * 1024) stdout = stdout.slice(-1024 * 1024); });
    child.stderr.on('data', (chunk) => { stderr += chunk; if (stderr.length > 100000) stderr = stderr.slice(-50000); });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ code: null, stdout, stderr, error });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ code, stdout, stderr });
    });
  });
}

function parseJsonOutput(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    const start = raw.indexOf('{');
    if (start < 0) return null;
    try {
      const parsed = JSON.parse(raw.slice(start));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
}

function helperError(result, parsed, fallback) {
  if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) return clampText(parsed.error, 300);
  if (result && result.timedOut) return clampText(fallback || 'The local agent helper timed out.', 300);
  if (result && result.error) return clampText(result.error.message || String(result.error), 300);
  const detail = clampText(String((result && (result.stderr || result.stdout)) || ''), 300);
  if (detail) return detail;
  if (result && result.code !== null && result.code !== undefined) return 'The local agent helper exited with code ' + result.code + '.';
  return clampText(fallback || 'The local agent helper failed.', 300);
}

async function deepaiStatus() {
  const helper = deepaiHelperPath();
  const helperReady = fs.existsSync(helper);
  const base = {
    available: helperReady,
    helperReady,
    serverReady: false,
    authReady: false,
    busy: false,
    running: 0,
    freeSlots: DEEPAI_MAX,
    min: DEEPAI_MIN,
    max: DEEPAI_MAX,
    error: null,
  };
  if (!helperReady) return base;
  const result = await runProcess(process.execPath, [helper, 'status'], { timeoutMs: DEEPAI_STATUS_TIMEOUT_MS });
  const parsed = parseJsonOutput(result.stdout);
  if (!parsed || parsed.ok !== true) {
    return { ...base, error: helperError(result, parsed, 'DeepAI status check timed out.') };
  }
  const running = Array.isArray(parsed.running) ? parsed.running.length : 0;
  const reportedFree = Number(parsed.freeSlots);
  const freeSlots = Number.isFinite(reportedFree) && reportedFree >= 0 ? Math.floor(reportedFree) : Math.max(0, DEEPAI_MAX - running);
  return {
    ...base,
    serverReady: parsed.serverReady === true,
    authReady: parsed.authReady === true,
    running,
    freeSlots,
    busy: freeSlots <= 0,
  };
}

function termuxSpawnInfo() {
  const status = termuxBridgeStatus();
  const helper = status.helper || null;
  return {
    connected: status.connected === true,
    available: status.connected === true,
    busy: status.busy === true,
    freebuffVersion: helper ? helper.freebuffVersion || null : null,
    root: helper ? helper.root || null : null,
    lastSeenAt: helper ? helper.lastSeenAt || null : null,
    activeTask: status.activeTask ? {
      id: status.activeTask.id,
      title: status.activeTask.title,
      status: status.activeTask.status,
      startedAt: status.activeTask.startedAt || null,
    } : null,
  };
}

export async function getSpawnStatus() {
  const busy = freebuffBusy();
  const helperReady = fs.existsSync(freebuffContactHelperPath());
  const termux = termuxSpawnInfo();
  const combinedBusy = busy || termux.busy;
  const deepai = await deepaiStatus();
  return {
    ok: true,
    maxAgents: DEEPAI_MAX + FREEBUFF_MAX,
    projectFolder: chatsRootPath().replace(/\\/g, '/'),
    freebuffBusy: combinedBusy,
    providers: {
      deepai,
      freebuff: {
        available: !combinedBusy && (helperReady || termux.connected),
        helperReady,
        busy: combinedBusy,
        max: FREEBUFF_MAX,
        min: 1,
        running: combinedBusy ? 1 : 0,
        termux,
      },
    },
  };
}

export function cleanPrompt(value, max = MAX_PROMPT_CHARS) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

export function shortTitle(prompt, max = 60, fallback = 'Freebuff agent') {
  const clean = String(prompt || '').replace(/\s+/g, ' ').trim();
  return (clean.length > max ? clean.slice(0, max - 1) + '…' : clean) || fallback;
}

export function freebuffTaskPrompt(prompt) {
  return `${prompt}\n\nYou are a Freebuff agent spawned from Harbor. Work in the project folder and report back with what you checked, changed, and next steps.`;
}

function normalizeProvider(value) {
  if (value === undefined || value === null || value === '') return 'freebuff';
  const key = String(value).trim().toLowerCase();
  if (key === 'deepai' || key === 'freebuff') return key;
  throw new Error('Choose DeepAI or Freebuff.');
}

function normalizeCount(value, provider) {
  if (value === undefined || value === null || value === '') value = 1;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('Agent count must be a whole number of 1 or more.');
  }
  if (provider === 'freebuff') {
    if (count > FREEBUFF_MAX) {
      throw new Error('Freebuff runs one task at a time. Spawn 1 agent per task and wait for it to finish before spawning another.');
    }
    return 1;
  }
  if (count > DEEPAI_MAX) {
    throw new Error(`DeepAI agent count must be a whole number from ${DEEPAI_MIN} to ${DEEPAI_MAX}.`);
  }
  return count;
}

function normalizeDeepAiModel(value) {
  let model = typeof value === 'string' ? value.trim() : '';
  if (!model) return DEEPAI_DEFAULT_MODEL;
  if (model.startsWith('deepai/')) model = model.slice('deepai/'.length);
  if (!SAFE_MODEL_ID.test(model)) throw new Error('Choose a valid DeepAI model.');
  return model;
}

function normalizeDeepAiEffort(value) {
  const effort = typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : DEEPAI_DEFAULT_EFFORT;
  if (!DEEPAI_EFFORTS.includes(effort)) {
    throw new Error('DeepAI effort must be one of: ' + DEEPAI_EFFORTS.join(', ') + '.');
  }
  return effort;
}

function resolveCwd(input) {
  if (typeof input !== 'string' || !input.trim()) return PROJECT_CWD;
  const cwd = path.resolve(input.trim());
  let stat = null;
  try { stat = fs.statSync(cwd); } catch { stat = null; }
  if (!stat || !stat.isDirectory()) throw new Error('Working folder does not exist.');
  return cwd;
}

function failedEntry(provider, error, title) {
  return {
    provider,
    title: title || (provider === 'deepai' ? 'DeepAI' : 'Freebuff'),
    error: clampText(error && error.message ? error.message : String(error || 'Launch failed'), 300),
  };
}

async function callDeepAiHelper(helper, args, timeoutMs) {
  const result = await runProcess(process.execPath, [helper, ...args], { timeoutMs });
  return { result, parsed: parseJsonOutput(result.stdout) };
}

async function launchDeepAiOne(helper, opts) {
  const args = [
    'launch',
    '--prompt', opts.prompt,
    '--title', opts.title,
    '--model', opts.model,
    '--effort', opts.effort,
    '--cwd', opts.cwd,
  ];
  const { result, parsed } = await callDeepAiHelper(helper, args, DEEPAI_LAUNCH_TIMEOUT_MS);
  if (!parsed || parsed.ok !== true || !parsed.threadId) {
    return { ok: false, error: helperError(result, parsed, 'DeepAI did not start the chat in time.') };
  }
  return {
    ok: true,
    threadId: String(parsed.threadId),
    runId: parsed.runId || null,
    title: clampText(textValue(parsed.title) || opts.title, 90),
    role: normalizeRoleName(parsed.role),
    status: textValue(parsed.status) || 'running',
  };
}

function normalizeRoleName(value) {
  const role = clampText(typeof value === 'string' ? value : '', 40);
  return role || null;
}

function buildDeepAiResult(requested, launched, failed, model, effort, notAttempted = 0) {
  const count = launched.length;
  let message;
  if (!failed.length) {
    message = 'Spawned ' + count + ' DeepAI agent' + (count === 1 ? '' : 's') + '.';
  } else if (count) {
    message = 'Spawned ' + count + ' of ' + requested + ' DeepAI agents.' + (notAttempted ? ' ' + notAttempted + ' not started.' : '');
  } else {
    message = 'DeepAI did not start any agents.';
  }
  return {
    ok: count > 0,
    requested,
    provider: 'deepai',
    distribution: { deepai: count },
    launched,
    failed,
    model,
    effort,
    message,
  };
}

async function spawnDeepAi(input, prompt) {
  const helper = deepaiHelperPath();
  if (!fs.existsSync(helper)) throw new Error('DeepAI helper was not found on this computer. Set HARBOR_DEEPAI_HELPER to the deepai-swarm.mjs helper.');
  const count = normalizeCount(input.count, 'deepai');
  const requestedCwd = typeof input.cwd === 'string' && input.cwd.trim() ? resolveCwd(input.cwd) : '';
  const model = normalizeDeepAiModel(input.model);
  const effort = normalizeDeepAiEffort(input.effort);
  const baseTitle = shortTitle(prompt, 56, 'DeepAI agent');
  const launched = [];
  const failed = [];

  if (count >= 3) {
    const cwd = requestedCwd || createChatFolder('deepai', baseTitle);
    const args = [
      'spawn',
      '--prompt', prompt,
      '--count', String(count),
      '--cwd', cwd,
      '--model', model,
      '--effort', effort,
    ];
    const { result, parsed } = await callDeepAiHelper(helper, args, DEEPAI_SPAWN_TIMEOUT_MS);
    const rows = parsed && Array.isArray(parsed.launched) ? parsed.launched : [];
    rows.forEach((row) => {
      if (!row || !row.threadId) return;
      const role = normalizeRoleName(row.role);
      launched.push({
        provider: 'deepai',
        threadId: String(row.threadId),
        runId: row.runId || null,
        title: clampText(textValue(row.title) || baseTitle, 90),
        role,
        status: textValue(row.status) || 'running',
        model,
        effort,
        note: role ? role + ' agent' : '',
      });
    });
    const fails = parsed && Array.isArray(parsed.failed) ? parsed.failed : [];
    fails.forEach((row) => {
      if (!row) return;
      failed.push({
        provider: 'deepai',
        title: clampText(textValue(row.title) || baseTitle, 90),
        error: clampText(textValue(row.error) || 'Launch failed.', 300),
      });
    });
    if (!launched.length && !failed.length) {
      failed.push(failedEntry('deepai', helperError(result, parsed, 'DeepAI did not start the agents in time.'), baseTitle));
    }
    if (!launched.length && !requestedCwd) removeEmptyChatFolder(cwd);
    const notAttempted = Number.isFinite(Number(parsed && parsed.notAttempted)) ? Math.max(0, Math.floor(Number(parsed.notAttempted))) : 0;
    return buildDeepAiResult(count, launched, failed, model, effort, notAttempted);
  }

  for (let index = 0; index < count; index += 1) {
    const title = count === 1
      ? baseTitle
      : baseTitle.slice(0, 52) + ' ' + (index + 1) + '/' + count;
    const cwd = requestedCwd || createChatFolder('deepai', title);
    const one = await launchDeepAiOne(helper, { prompt, title, model, effort, cwd });
    if (!one.ok) {
      if (!requestedCwd) removeEmptyChatFolder(cwd);
      failed.push(failedEntry('deepai', one.error, title));
      break;
    }
    launched.push({
      provider: 'deepai',
      threadId: one.threadId,
      runId: one.runId,
      title: one.title,
      role: one.role,
      status: one.status,
      model,
      effort,
      note: count > 1 ? 'Separate chat' : '',
    });
  }
  return buildDeepAiResult(count, launched, failed, model, effort);
}

function spawnFreebuffTermux(prompt) {
  const title = shortTitle(prompt, 56);
  const task = enqueueTermuxTask({ prompt: freebuffTaskPrompt(prompt), title });
  return {
    ok: true,
    requested: 1,
    provider: 'freebuff',
    distribution: { freebuff: 1 },
    launched: [{
      provider: 'freebuff',
      threadId: null,
      title,
      status: 'starting',
      model: null,
      effort: null,
      note: 'Queued on Termux. It appears in Live agents while it works.',
    }],
    failed: [],
    message: 'Queued 1 Freebuff task on Termux.',
    termux: { taskId: task.id, connected: true },
  };
}

async function spawnFreebuff(input, prompt) {
  const count = normalizeCount(input.count, 'freebuff');
  const explicitCwd = typeof input.cwd === 'string' && input.cwd.trim() ? resolveCwd(input.cwd) : '';

  const helper = freebuffContactHelperPath();
  const helperReady = fs.existsSync(helper);
  const viaTermux = input.via === 'termux' || (!helperReady && termuxBridgeStatus().connected === true);
  if (viaTermux) return spawnFreebuffTermux(prompt);

  if (!helperReady) {
    throw new Error('Freebuff contact helper was not found on this computer. Start the Termux helper on the phone, or set HARBOR_FREEBUFF_CONTACT to the freebuff-contact.mjs helper.');
  }
  if (freebuffBusy()) {
    throw new Error('A Freebuff task is already running. Wait for it to finish before spawning another Freebuff agent.');
  }

  const title = shortTitle(prompt, 56);
  const taskPrompt = freebuffTaskPrompt(prompt);
  const cwd = explicitCwd || createChatFolder('freebuff', title);
  let child;
  try {
    child = spawn(process.execPath, [helper, 'run', '--prompt', taskPrompt, '--cwd', cwd], {
      cwd: PROJECT_CWD,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
  } catch (error) {
    if (!explicitCwd) removeEmptyChatFolder(cwd);
    return {
      ok: false,
      requested: count,
      provider: 'freebuff',
      distribution: { freebuff: 0 },
      launched: [],
      failed: [failedEntry('freebuff', error, title)],
      message: 'Freebuff did not start.',
    };
  }
  child.on('error', () => {   });
  child.unref();

  return {
    ok: true,
    requested: count,
    provider: 'freebuff',
    distribution: { freebuff: 1 },
    launched: [{
      provider: 'freebuff',
      threadId: null,
      title,
      status: 'starting',
      model: null,
      effort: null,
      note: 'Freebuff runs one task at a time. The chat appears in Chat when the Freebuff CLI creates it.',
    }],
    failed: [],
    message: 'Spawned 1 Freebuff agent. It runs one task at a time.',
  };
}

export async function spawnAgents(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Spawn details are required.');
  const provider = normalizeProvider(input.provider);
  const prompt = cleanPrompt(input.prompt);
  if (!prompt) throw new Error('Write a goal for the agent first.');
  if (provider === 'deepai') return spawnDeepAi(input, prompt);
  return spawnFreebuff(input, prompt);
}
