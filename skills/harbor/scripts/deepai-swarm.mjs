#!/usr/bin/env node
// harbor local DeepAI Code agent helper.
// Launches real top-level DeepAI Code conversations (threads) on this computer
// through the DeepAI Code desktop app's local server and its official MCP
// endpoint (/mcp). No cloud service, no npm dependencies. Node 20+ (built-in fetch).

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.resolve(__dirname, '..');
const STATE_DIR = path.join(SKILL_DIR, '.state');
const AUTH_FILE = path.join(STATE_DIR, 'deepai-auth.json');
const THREADS_FILE = path.join(STATE_DIR, 'deepai-threads.json');
const LOCK_FILE = path.join(STATE_DIR, 'deepai-launch.lock');

const HOME = os.homedir();
const DEEPAI_HOME = process.env.T3CODE_HOME || path.join(HOME, '.deepai-code');
const SERVER_RUNTIME = path.join(DEEPAI_HOME, 'userdata', 'server-runtime.json');
const DEEPAI_CMD = path.join(DEEPAI_HOME, 'bin', process.platform === 'win32' ? 'deepai.cmd' : 'deepai');

const MIN_AGENTS = 3;
const MAX_AGENTS = 10;
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'rolled_back', 'idle']);
const ROLE_NAMES = ['Planner', 'Researcher', 'Reasoner', 'Coder', 'Analyst', 'Memory Agent', 'Critic', 'Verifier', 'Optimizer', 'Executor', 'Security Agent', 'Coordinator'];
const ROLE_DESCRIPTIONS = {
  'Planner': 'Break the goal into a short plan: scope, files, dependencies, acceptance checks and risks.',
  'Researcher': 'Inspect the relevant code and files. Report facts, paths, constraints and gaps.',
  'Reasoner': 'Work through design and edge cases. Recommend the simplest correct approach and tradeoffs.',
  'Coder': 'Implement the assigned change in owned files, run focused checks, and report exact files and results.',
  'Analyst': 'Analyze behavior, data, logs or requirements. Report measurements and concrete findings.',
  'Memory Agent': 'Track shared context, decisions, file ownership, handoffs and open questions in a concise report.',
  'Critic': 'Review assumptions and current work. Find real bugs, contradictions and missing checks.',
  'Verifier': 'Independently verify the result against acceptance checks. Report PASS/FAIL with exact evidence.',
  'Optimizer': 'Look for simple speed, clarity or cost improvements that keep behavior unchanged. Do not over-engineer.',
  'Executor': 'Run the planned commands or integration steps and report exact outputs and failures.',
  'Security Agent': 'Check secret handling, permissions, injection risks, unsafe shell use and unsafe file access.',
  'Coordinator': 'Track dependencies and overlaps. Report assignment boundaries, blockers and the next handoff.',
};
const DEFAULT_ROLE_SETS = {
  3: ['Planner', 'Coder', 'Verifier'],
  4: ['Planner', 'Coder', 'Verifier', 'Critic'],
  5: ['Planner', 'Researcher', 'Coder', 'Verifier', 'Critic'],
  6: ['Planner', 'Researcher', 'Coder', 'Verifier', 'Critic', 'Security Agent'],
  7: ['Planner', 'Researcher', 'Coder', 'Verifier', 'Critic', 'Security Agent', 'Analyst'],
  8: ['Planner', 'Researcher', 'Coder', 'Verifier', 'Critic', 'Security Agent', 'Analyst', 'Optimizer'],
  9: ['Planner', 'Researcher', 'Reasoner', 'Coder', 'Analyst', 'Critic', 'Verifier', 'Optimizer', 'Security Agent'],
  10: ['Planner', 'Researcher', 'Coder', 'Analyst', 'Memory Agent', 'Critic', 'Verifier', 'Executor', 'Security Agent', 'Coordinator'],
};
const MODELS = {
  'deepseek-v4.1-flash': ['deepai', 'deepseek-v4.1-flash'],
  'deepseek-v4.1-flash-fast': ['deepai', 'deepseek-v4.1-flash-fast'],
  'deepseek-v4.1-flash-1214': ['deepai', 'deepseek-v4.1-flash-1214'],
};
const EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

class AuthError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

const REMOTE_CONFIG_FILE = path.join(process.env.HARBOR_DATA_DIR || path.join(process.cwd(), 'data'), 'termux-deepai.json');
const BRIDGE_STATE_FILE = process.env.HARBOR_TERMUX_BRIDGE || path.join(process.env.HARBOR_DATA_DIR || path.join(process.cwd(), 'data'), 'termux-bridge.json');

function readRemoteConfig() {
  const parsed = readJson(REMOTE_CONFIG_FILE, null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.enabled === false) return null;
  const remoteRoot = typeof parsed.remoteRoot === 'string' ? parsed.remoteRoot.trim() : '';
  const localRoot = typeof parsed.localRoot === 'string' ? parsed.localRoot.trim() : '';
  if (!remoteRoot.startsWith('/') || !localRoot) return null;
  return { remoteRoot, localRoot };
}

function readBridgeToken() {
  const state = readJson(BRIDGE_STATE_FILE, null);
  return state && typeof state.token === 'string' && /^[a-f0-9]{64}$/.test(state.token) ? state.token : '';
}

async function prepareRemoteCwd(cwd) {
  const remote = readRemoteConfig();
  if (!remote) return null;
  const localRoot = path.resolve(remote.localRoot);
  const resolved = path.resolve(cwd);
  const rel = path.relative(localRoot, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('DeepAI on Termux can only use chat folders under HarborChats.');
  }
  const mapped = path.posix.join(remote.remoteRoot.replace(/\\/g, '/').replace(/\/+$/, ''), rel.split(path.sep).join('/'));
  const base = `http://127.0.0.1:${Number(process.env.HARBOR_PORT) || 5573}`;
  const token = readBridgeToken();
  if (!token) throw new Error('The Termux bridge token was not found. Start the Termux helper from Harbor Settings again.');
  let response;
  try {
    response = await fetch(base + '/api/termux/deepai/folder', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-harbor-bridge-token': token },
      body: JSON.stringify({ path: mapped }),
      signal: AbortSignal.timeout(45000),
    });
  } catch (err) {
    throw new Error('The Termux helper did not answer the folder request. Keep Harbor and Termux open, then try again.');
  }
  let parsed = null;
  try { parsed = await response.json(); } catch { parsed = null; }
  if (!response.ok || !parsed || parsed.ok !== true) {
    throw new Error((parsed && parsed.error) || `The Termux helper could not prepare the DeepAI folder (HTTP ${response.status}).`);
  }
  return mapped;
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch {}
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {}
}
function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return !!(err && err.code === 'EPERM'); }
}
const LOCK_STALE_MS = 10 * 60_000;
// Exclusive lock file so two simultaneous launches cannot both pass the cap check.
function acquireLock(waitMs = 30000) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const token = crypto.randomBytes(12).toString('hex');
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const fd = fs.openSync(LOCK_FILE, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, token, at: Date.now() }));
      fs.closeSync(fd);
      const release = () => {
        if (release.timer) { clearInterval(release.timer); release.timer = null; }
        try {
          const current = readJson(LOCK_FILE, null);
          if (current && current.token === token && current.pid === process.pid) fs.unlinkSync(LOCK_FILE);
        } catch {}
      };
      release.refresh = () => {
        try {
          const current = readJson(LOCK_FILE, null);
          if (current && current.token === token) {
            const tmp = LOCK_FILE + '.' + process.pid + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify({ pid: process.pid, token, at: Date.now() }));
            fs.renameSync(tmp, LOCK_FILE);
          }
        } catch {}
      };
      release.timer = setInterval(release.refresh, Math.floor(LOCK_STALE_MS / 3));
      if (release.timer.unref) release.timer.unref();
      return release;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let stale = false;
      let info = null;
      let raw = null;
      try { raw = fs.readFileSync(LOCK_FILE, 'utf8'); info = JSON.parse(raw); } catch {}
      if (!info) {
        try { stale = Date.now() - fs.statSync(LOCK_FILE).mtimeMs > LOCK_STALE_MS; } catch {}
      } else {
        const dead = info.pid ? !processAlive(info.pid) : false;
        const old = !info.at || Date.now() - info.at > LOCK_STALE_MS;
        stale = dead || old;
      }
      if (stale) {
        try { if (raw != null && fs.readFileSync(LOCK_FILE, 'utf8') === raw) fs.unlinkSync(LOCK_FILE); } catch {}
        continue;
      }
      if (Date.now() > deadline) throw new Error('Another harbor launch is in progress. Retry in a moment.');
      sleepSync(200);
    }
  }
}

// ---------- DeepAI Code app / server discovery ----------

function findApp() {
  const candidates = [];
  if (process.env.DEEPAI_APP) {
    const p = process.env.DEEPAI_APP;
    candidates.push(p, path.join(p, 'DeepAI Code.exe'), path.join(p, 'Contents', 'MacOS', 'DeepAI Code'));
  }
  if (process.platform === 'win32') {
    candidates.push(path.join(process.env.LOCALAPPDATA || '', 'Programs', 'deepai-code-desktop', 'DeepAI Code.exe'));
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/DeepAI Code.app/Contents/MacOS/DeepAI Code');
    candidates.push(path.join(HOME, 'Applications', 'DeepAI Code.app', 'Contents', 'MacOS', 'DeepAI Code'));
  } else {
    candidates.push(path.join(HOME, '.local', 'bin', 'deepai-code'));
    candidates.push('/opt/DeepAI Code/deepai-code');
  }
  for (const c of candidates) {
    try { if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c; } catch {}
  }
  return null;
}

function runDeepaiCli(args) {
  const appExe = findApp();
  if (!appExe) throw new Error('DeepAI Code desktop app was not found. Open the app or set DEEPAI_APP.');
  const resources = process.platform === 'darwin'
    ? path.join(path.dirname(appExe), '..', 'Resources')
    : path.join(path.dirname(appExe), 'resources');
  const archive = process.platform === 'linux' ? 'app.asar' : 'server.asar';
  const binMjs = path.join(resources, archive, 'apps', 'server', 'dist', 'bin.mjs');
  const r = spawnSync(appExe, [binMjs, ...args], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', T3CODE_HOME: DEEPAI_HOME, T3CODE_CLI_PATH: DEEPAI_CMD },
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
  if (r.error) throw new Error('DeepAI Code CLI failed to start: ' + r.error.message);
  return r;
}

function isLoopbackBase(base) {
  try {
    const u = new URL(String(base));
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1' || u.hostname === '[::1]';
  } catch { return false; }
}
function readBase() {
  const rt = readJson(SERVER_RUNTIME);
  if (!rt) return null;
  let base = null;
  if (rt.origin) base = String(rt.origin).replace(/\/+$/, '');
  else if (rt.host && rt.port) base = `http://${rt.host}:${rt.port}`;
  return base && isLoopbackBase(base) ? base : null;
}

async function probeServer(base) {
  try {
    const res = await fetch(base + '/.well-known/t3/environment', { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const env = await res.json();
    return env && env.serverVersion ? env : null;
  } catch { return null; }
}

async function ensureServer() {
  let base = readBase();
  let env = base && await probeServer(base);
  if (env) return { base, env };
  const appExe = findApp();
  if (!appExe && readRemoteConfig()) {
    throw new Error('DeepAI Code on Termux is not running. Start the Termux bridge helper in Termux, then try again.');
  }
  if (appExe) {
    try { spawn(appExe, [], { detached: true, stdio: 'ignore' }).unref(); } catch {}
  }
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    await sleep(1000);
    base = readBase();
    env = base && await probeServer(base);
    if (env) return { base, env };
  }
  throw new Error('DeepAI Code desktop app is not running. Open DeepAI Code on this computer once, then retry.');
}

// ---------- Local MCP sign-in (OAuth + one-time pairing code) ----------

function getSavedToken(base) {
  const saved = readJson(AUTH_FILE);
  if (saved && saved.base === base && saved.token && saved.expiresAt && saved.expiresAt > Date.now() + 60000) return saved.token;
  return null;
}

async function mintToken(base) {
  const cli = runDeepaiCli([
    'auth', 'pairing', 'create', '--json', '--label', 'harbor', '--ttl', '10m',
    '--scope', 'orchestration:read', '--scope', 'orchestration:operate',
    '--scope', 'settings:write', '--scope', 'source-control:write',
  ]);
  if (cli.status !== 0) throw new Error('DeepAI Code pairing failed (exit ' + cli.status + ').');
  let pairing;
  try { pairing = JSON.parse(cli.stdout); } catch { throw new Error('Unexpected pairing output (not JSON).'); }
  if (!pairing.credential) throw new Error('DeepAI Code pairing returned no credential.');

  const redirectUri = 'http://127.0.0.1:53682/cb';
  const resource = base + '/mcp';

  const regRes = await fetch(base + '/oauth/mcp/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Harbor', redirect_uris: [redirectUri],
      grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none',
    }),
    signal: AbortSignal.timeout(15000),
  });
  const regText = await regRes.text();
  if (regRes.status !== 201) throw new Error('MCP client registration failed (' + regRes.status + '): ' + regText.slice(0, 300));
  const clientId = JSON.parse(regText).client_id;

  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomBytes(16).toString('base64url');
  const authorization = {
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
    code_challenge: challenge, code_challenge_method: 'S256', state, resource,
  };

  const decRes = await fetch(base + '/oauth/mcp/decision', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ authorization, decision: { _tag: 'pairing-code', access: 'full-access', code: pairing.credential } }),
    signal: AbortSignal.timeout(15000),
  });
  const decText = await decRes.text();
  if (!decRes.ok) throw new Error('MCP sign-in approval failed (' + decRes.status + '): ' + decText.slice(0, 300));
  const redirectTo = new URL(JSON.parse(decText).redirectTo);
  const code = redirectTo.searchParams.get('code');
  if (!code) throw new Error('MCP sign-in was not approved: ' + (redirectTo.searchParams.get('error_description') || redirectTo.searchParams.get('error') || 'no code'));

  const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource });
  const tokRes = await fetch(base + '/oauth/mcp/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });
  const tokText = await tokRes.text();
  if (!tokRes.ok) throw new Error('MCP token exchange failed (' + tokRes.status + '): ' + tokText.slice(0, 300));
  const tok = JSON.parse(tokText);
  if (!tok.access_token) throw new Error('MCP token missing in response.');
  writeJson(AUTH_FILE, {
    base,
    token: tok.access_token,
    expiresAt: Date.now() + Math.max(60, (tok.expires_in || 3600) - 120) * 1000,
    scope: tok.scope,
    savedAt: new Date().toISOString(),
  });
  return tok.access_token;
}

let tokenMintPromise = null;
async function getToken(base, force = false) {
  if (!force) {
    const saved = getSavedToken(base);
    if (saved) return saved;
  }
  if (!tokenMintPromise) {
    tokenMintPromise = mintToken(base).finally(() => { tokenMintPromise = null; });
  }
  return tokenMintPromise;
}

// ---------- MCP over HTTP ----------

function parseRpcMessage(text) {
  if (!text) return null;
  const dataLines = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
  const candidates = dataLines.length ? dataLines : [text];
  for (const c of candidates.reverse()) {
    try { const j = JSON.parse(c); if (j && (j.result !== undefined || j.error !== undefined)) return j; } catch {}
  }
  return null;
}

async function mcpCall(base, token, tool, args, opts = {}) {
  const timeoutMs = opts.timeoutMs || 60000;
  const headers = {
    authorization: 'Bearer ' + token,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
  };
  const init = await fetch(base + '/mcp', {
    method: 'POST', headers, signal: AbortSignal.timeout(30000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'harbor', version: '1.0' } } }),
  });
  const initText = await init.text();
  if (init.status === 401 || init.status === 403) throw new AuthError('MCP initialize returned ' + init.status);
  if (!init.ok) throw new Error('MCP initialize failed (' + init.status + '): ' + initText.slice(0, 300));
  const sessionId = init.headers.get('mcp-session-id');
  if (sessionId) headers['mcp-session-id'] = sessionId;
  try {
    await fetch(base + '/mcp', {
      method: 'POST', headers, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
  } catch {}

  const res = await fetch(base + '/mcp', {
    method: 'POST', headers, signal: AbortSignal.timeout(timeoutMs + 30000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }),
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new AuthError('MCP ' + tool + ' returned ' + res.status);
  if (!res.ok) throw new Error('MCP ' + tool + ' failed (' + res.status + '): ' + text.slice(0, 400));
  const msg = parseRpcMessage(text);
  if (!msg) throw new Error('MCP ' + tool + ': unreadable response: ' + text.slice(0, 200));
  if (msg.error) throw new Error('MCP ' + tool + ' error: ' + (msg.error.message || JSON.stringify(msg.error)));
  const result = msg.result || {};
  if (result.isError) {
    const errText = (result.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    throw new Error('MCP ' + tool + ' failed: ' + (errText || 'unknown error').slice(0, 1000));
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  const textParts = (result.content || []).filter((c) => c.type === 'text').map((c) => c.text);
  if (textParts.length) {
    try { return JSON.parse(textParts.join('\n')); } catch { return { text: textParts.join('\n') }; }
  }
  return result;
}

async function callTool(tool, args, opts = {}) {
  const { base } = await ensureServer();
  let token = await getToken(base);
  try {
    return await mcpCall(base, token, tool, args, opts);
  } catch (err) {
    if (err instanceof AuthError) {
      token = await getToken(base, true);
      return await mcpCall(base, token, tool, args, opts);
    }
    throw err;
  }
}

// ---------- Project, model, thread helpers ----------

function normPath(p) {
  let s = String(p || '');
  try { s = path.resolve(s); } catch {}
  return s.replace(/[\\/]+$/, '').toLowerCase();
}

async function resolveProject(cwd, projectTitle) {
  const list = await callTool('deepai_project_list', { limit: 100 });
  const projects = (list.projects || []).filter((p) => !p.deletedAt && p.workspaceRoot);
  const cwdN = normPath(cwd);
  let best = null;
  for (const p of projects) {
    const rootN = normPath(p.workspaceRoot);
    if (cwdN === rootN || cwdN.startsWith(rootN + path.sep)) {
      if (!best || rootN.length > normPath(best.workspaceRoot).length) best = p;
    }
  }
  if (best) return best;
  const title = projectTitle || path.basename(cwd) || 'project';
  const created = await callTool('deepai_project_create', { title, workspaceRoot: cwd });
  const proj = created.project || created;
  if (!proj.id) throw new Error('deepai_project_create returned no project id: ' + JSON.stringify(created).slice(0, 300));
  return { id: proj.id, title: proj.title || title, workspaceRoot: proj.workspaceRoot || cwd };
}

function buildModelSelection(modelName, effort) {
  let raw = typeof modelName === 'string' ? modelName.trim() : '';
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) raw = String(parsed[parsed.length - 1]);
    } catch { /* keep the raw value */ }
  }
  if (raw.startsWith('deepai/')) raw = raw.slice('deepai/'.length);
  const key = raw || 'deepseek-v4.1-flash';
  const eff = effort || 'max';
  if (!EFFORTS.includes(eff)) throw new Error('Unknown effort "' + effort + '". Use one of: ' + EFFORTS.join(', '));
  if (MODELS[key]) {
    return {
      instanceId: 'deepai-deepseek',
      model: JSON.stringify(MODELS[key]),
      options: [{ id: 'reasoning_effort', value: eff }],
    };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(key)) {
    throw new Error('Unknown model "' + modelName + '". Use a DeepAI model id such as deepseek-v4.1-flash or muse-ember.');
  }
  return {
    instanceId: 'deepai',
    model: 'deepai/' + key,
    options: [{ id: 'thinking', value: eff }],
  };
}

function loadThreads() {
  const list = readJson(THREADS_FILE, []);
  return Array.isArray(list) ? list : [];
}
function saveThreads(list) { writeJson(THREADS_FILE, list); }

async function liveThreads(opts = {}) {
  const persist = opts.persist !== false;
  const stored = loadThreads();
  const live = [];
  for (const t of stored) {
    try {
      const r = await callTool('deepai_thread_read', { threadId: t.threadId, view: 'messages', limit: 1, maxCharsPerItem: 100 });
      const status = (r.thread && r.thread.status) || r.status || 'unknown';
      if (!TERMINAL_STATUSES.has(status)) live.push({ ...t, status });
    } catch (err) {
      const msg = String((err && err.message) || err || '');
      if (/not[ _-]?found|unknown thread|no such thread|does not exist/i.test(msg)) continue; // drop a deleted/missing thread
      // Transient or auth failure: keep the entry so a possibly running thread still counts toward the cap.
      live.push({ ...t, status: 'unknown' });
    }
  }
  if (persist) saveThreads(live.map(({ status, ...rest }) => rest));
  return live;
}

function defaultTitle(prompt) {
  const t = String(prompt || '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, 64) : 'harbor agent';
}

function normalizeRole(name) {
  if (name == null || name === '') return null;
  const needle = String(name).trim().toLowerCase();
  const role = ROLE_NAMES.find((r) => r.toLowerCase() === needle);
  if (!role) throw new Error('Unknown role "' + name + '". Use one of: ' + ROLE_NAMES.join(', '));
  return role;
}

function normalizeCount(value, label = 'Agent count') {
  const count = Number(value);
  if (!Number.isInteger(count) || count < MIN_AGENTS || count > MAX_AGENTS) {
    throw new Error(label + ' must be an integer from ' + MIN_AGENTS + ' to ' + MAX_AGENTS + ' (got ' + value + ').');
  }
  return count;
}

function resolveRoles(roles, count) {
  if (roles != null) {
    const raw = Array.isArray(roles) ? roles : String(roles).split(',').map((s) => s.trim()).filter(Boolean);
    const picked = raw.map(normalizeRole);
    const seen = new Set();
    for (const role of picked) {
      if (seen.has(role)) throw new Error('Duplicate role "' + role + '".');
      seen.add(role);
    }
    const n = count == null ? picked.length : normalizeCount(count);
    if (picked.length < MIN_AGENTS || picked.length > MAX_AGENTS) {
      throw new Error('Role count must be from ' + MIN_AGENTS + ' to ' + MAX_AGENTS + ' (got ' + picked.length + ').');
    }
    if (picked.length !== n) throw new Error('Role count (' + picked.length + ') must match count (' + n + ').');
    return picked;
  }
  const n = count == null ? MIN_AGENTS : normalizeCount(count);
  return DEFAULT_ROLE_SETS[n].slice();
}

function normalizeTasks(rawTasks) {
  let list = rawTasks;
  if (list && !Array.isArray(list) && Array.isArray(list.tasks)) list = list.tasks;
  if (!Array.isArray(list)) throw new Error('Tasks must be an array of {role?, title?, prompt} objects.');
  if (list.length < MIN_AGENTS || list.length > MAX_AGENTS) {
    throw new Error('Swarm size must be ' + MIN_AGENTS + ' to ' + MAX_AGENTS + ' agents (got ' + list.length + ').');
  }
  return list.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Task ' + (index + 1) + ' must be an object with a prompt.');
    const prompt = String(raw.prompt || '').trim();
    if (!prompt) throw new Error('Task ' + (index + 1) + ' is missing a non-empty prompt.');
    const role = normalizeRole(raw.role);
    const title = String(raw.title || (role ? role + ': ' + defaultTitle(prompt) : defaultTitle(prompt))).replace(/\s+/g, ' ').trim().slice(0, 90);
    return { role, title, prompt };
  });
}

function parseTasksText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) throw new Error('Missing tasks JSON.');
  let data;
  try { data = JSON.parse(trimmed); } catch (err) { throw new Error('Invalid tasks JSON: ' + String((err && err.message) || err)); }
  if (data && !Array.isArray(data) && Array.isArray(data.tasks)) data = data.tasks;
  return normalizeTasks(data);
}

function buildRoleTasks(goal, roles) {
  const cleanGoal = String(goal || '').trim();
  if (!cleanGoal) throw new Error('Missing goal. Use --prompt "<goal>" or --tasks/--tasks-file.');
  const shortGoal = cleanGoal.replace(/\s+/g, ' ');
  return roles.map((role) => ({
    role,
    title: (role + ': ' + shortGoal).slice(0, 90),
    prompt: 'You are the ' + role + ' in a Harbor team.\n'
      + 'Hierarchy: MAIN DEVELOPER AUTHORITY -> Supervisor -> Orchestrator -> you (' + role + '). The caller is the Supervisor and Orchestrator; report back to the caller.\n'
      + 'Overall goal: ' + cleanGoal + '\n\n'
      + 'Role focus: ' + ROLE_DESCRIPTIONS[role] + '\n\n'
      + 'Rules: Work in the shared project folder. ' + (role === 'Coder'
        ? 'You own implementation within the goal scope. Make focused edits, avoid unrelated files, and report every file you change. '
        : 'You are read-only unless the goal assigns files or edits to your role; otherwise report findings. ')
      + 'Do not use built-in subagents and do not work around the 10-agent limit. Finish with a concise report of what you checked, found, changed (if allowed) and next steps.',
  }));
}

function buildSpawnTasks(input = {}) {
  let rawTasks = input.agents != null ? input.agents : input.tasks;
  if (rawTasks != null) {
    if (input.roles != null) throw new Error('Use either roles or agents/tasks, not both.');
    if (input.goal != null && String(input.goal).trim() !== '') throw new Error('Use either goal or agents/tasks, not both.');
    if (typeof rawTasks === 'string') rawTasks = parseTasksText(rawTasks);
    else rawTasks = normalizeTasks(rawTasks);
    if (input.count != null && Number(input.count) !== rawTasks.length) {
      throw new Error('count (' + input.count + ') must match the number of agents/tasks (' + rawTasks.length + ').');
    }
    return rawTasks;
  }
  const goal = input.goal != null ? input.goal : input.prompt;
  const roles = resolveRoles(input.roles, input.count);
  return buildRoleTasks(goal, roles);
}

async function launchThread(opts) {
  const prompt = opts.prompt;
  if (!prompt || !String(prompt).trim()) throw new Error('Missing --prompt "<task>".');
  const modelSelection = buildModelSelection(opts.model, opts.effort);
  const originalCwd = opts.cwd ? path.resolve(opts.cwd) : process.cwd();
  const remoteCwd = !opts.scratch ? await prepareRemoteCwd(originalCwd) : null;
  const cwd = remoteCwd || originalCwd;
  if (!opts.scratch && !remoteCwd) {
    let stat = null;
    try { stat = fs.statSync(cwd); } catch {}
    if (!stat || !stat.isDirectory()) throw new Error('--cwd is not an existing folder: ' + cwd);
  }
  const title = opts.title || defaultTitle(prompt);
  const role = normalizeRole(opts.role);
  const release = acquireLock();
  try {
    release.refresh();
    const live = await liveThreads();
    if (live.length >= MAX_AGENTS) {
      throw new Error('agent limit reached: ' + live.length + ' of ' + MAX_AGENTS + ' DeepAI Code agents are still running (' + live.map((t) => t.threadId).join(', ') + '). Wait for one to finish before launching another.');
    }
    const args = {
      title,
      modelSelection,
      runtimeMode: 'full-access',
      interactionMode: 'default',
      message: String(prompt),
    };
    let projectId = null;
    if (opts.scratch) {
      args.scratch = true;
    } else {
      const project = await resolveProject(cwd, opts['project-title']);
      projectId = project.id;
      args.projectId = projectId;
      args.workspaceStrategy = { type: 'root' };
    }
    release.refresh();
    const launched = await callTool('deepai_thread_launch', args);
    const record = {
      threadId: launched.threadId,
      runId: launched.runId || null,
      title,
      role,
      cwd: opts.scratch ? null : cwd,
      projectId,
      startedAt: new Date().toISOString(),
    };
    const list = loadThreads();
    list.push(record);
    saveThreads(list);
    return { launched, record };
  } finally {
    release();
  }
}

async function readThread(threadId, opts = {}) {
  if (!threadId) throw new Error('Missing --thread <threadId>.');
  let thread = {};
  let items = [];
  let hasMore = false;
  let afterPosition = 0;
  for (let page = 0; page < 10; page++) {
    const args = { threadId, view: 'messages', limit: 100, maxCharsPerItem: 50000 };
    if (afterPosition > 0) args.afterPosition = afterPosition;
    const r = await callTool('deepai_thread_read', args);
    thread = r.thread || thread;
    items = items.concat(r.items || []);
    hasMore = !!r.hasMore;
    if (!hasMore || typeof r.nextPosition !== 'number' || r.nextPosition <= afterPosition) break;
    afterPosition = r.nextPosition;
  }
  const assistant = items.filter((i) => i.type === 'assistant_message' && typeof i.text === 'string' && i.text.length > 0);
  const last = assistant.length ? assistant[assistant.length - 1] : null;
  const out = {
    ok: true,
    threadId,
    title: thread.title,
    status: thread.status,
    worktreePath: thread.worktreePath,
    pendingRequestCount: thread.pendingRequestCount,
    lastAssistantText: last ? last.text : '',
    lastAssistantTextTruncated: !!(last && last.textTruncated),
    hasMoreMessages: hasMore,
  };
  if (last && last.nextTextOffset != null) out.lastAssistantNextTextOffset = last.nextTextOffset;
  if (opts.all) out.messages = items.filter((i) => i.text).map((i) => ({ type: i.type, text: i.text, truncated: !!i.textTruncated }));
  return out;
}

async function statusInfo() {
  const base = readBase();
  const env = base ? await probeServer(base) : null;
  const serverReady = !!env;
  const serverVersion = env ? env.serverVersion : null;
  const auth = readJson(AUTH_FILE);
  let running = [];
  if (serverReady) {
    try { running = await liveThreads({ persist: false }); } catch {}
  }
  return {
    ok: true, serverReady, base, serverVersion,
    authReady: !!(serverReady && auth && auth.base === base && auth.token),
    minAgents: MIN_AGENTS,
    maxAgents: MAX_AGENTS,
    freeSlots: Math.max(0, MAX_AGENTS - running.length),
    roles: ROLE_NAMES,
    running: running.map((t) => ({ threadId: t.threadId, status: t.status, title: t.title, role: t.role || null })),
  };
}

async function spawnBatch(opts = {}) {
  const tasks = normalizeTasks(opts.tasks);
  const modelSelection = buildModelSelection(opts.model, opts.effort);
  const originalCwd = opts.cwd ? path.resolve(opts.cwd) : process.cwd();
  const remoteCwd = !opts.scratch ? await prepareRemoteCwd(originalCwd) : null;
  const cwd = remoteCwd || originalCwd;
  if (!opts.scratch && !remoteCwd) {
    let stat = null;
    try { stat = fs.statSync(cwd); } catch {}
    if (!stat || !stat.isDirectory()) throw new Error('--cwd is not an existing folder: ' + cwd);
  }
  const release = acquireLock();
  try {
    release.refresh();
    const live = await liveThreads();
    const freeSlots = Math.max(0, MAX_AGENTS - live.length);
    if (tasks.length > freeSlots) {
      const hint = freeSlots >= MIN_AGENTS
        ? 'Choose ' + MIN_AGENTS + ' to ' + freeSlots + ' agents, or wait for an agent to finish.'
        : 'Wait for an agent to finish so at least ' + MIN_AGENTS + ' slots are free.';
      throw new Error('not enough free slots: ' + live.length + ' of ' + MAX_AGENTS + ' DeepAI Code agents are running; ' + freeSlots + ' slot(s) free, requested ' + tasks.length + '. ' + hint);
    }
    release.refresh();
    let projectId = null;
    if (!opts.scratch) {
      const project = await resolveProject(cwd, opts['project-title']);
      projectId = project.id;
    }
    const launched = [];
    const failed = [];
    for (const task of tasks) {
      release.refresh();
      const args = {
        title: task.title,
        modelSelection,
        runtimeMode: 'full-access',
        interactionMode: 'default',
        message: task.prompt,
      };
      if (opts.scratch) args.scratch = true;
      else {
        args.projectId = projectId;
        args.workspaceStrategy = { type: 'root' };
      }
      try {
        const res = await callTool('deepai_thread_launch', args);
        const record = {
          threadId: res.threadId,
          runId: res.runId || null,
          title: task.title,
          role: task.role || null,
          cwd: opts.scratch ? null : cwd,
          projectId,
          startedAt: new Date().toISOString(),
        };
        const list = loadThreads();
        list.push(record);
        saveThreads(list);
        launched.push({
          threadId: record.threadId,
          runId: record.runId,
          title: record.title,
          role: record.role,
          projectId: record.projectId,
          modelSelection: res.modelSelection || modelSelection,
          status: res.status,
          link: '[' + record.title + '](t3-thread://v1/' + record.threadId + ')',
        });
      } catch (err) {
        failed.push({ title: task.title, role: task.role || null, error: String((err && err.message) || err).slice(0, 500) });
        break;
      }
    }
    const partial = launched.length > 0 && failed.length > 0;
    const notAttempted = Math.max(0, tasks.length - launched.length - failed.length);
    return {
      ok: launched.length > 0 || failed.length === 0,
      partial,
      requested: tasks.length,
      threadIds: launched.map((item) => item.threadId),
      launched,
      failed,
      notAttempted,
      cwd: opts.scratch ? null : cwd,
      runningBefore: live.length,
      freeSlots,
      minAgents: MIN_AGENTS,
      maxAgents: MAX_AGENTS,
      model: opts.model || 'deepseek-v4.1-flash',
      effort: opts.effort || 'max',
      message: failed.length
        ? (launched.length ? 'Partial spawn: ' + launched.length + ' launched, ' + failed.length + ' failed, ' + notAttempted + ' not attempted.' : 'Spawn failed before any agent launched.')
        : 'Spawned ' + launched.length + ' agent(s).',
    };
  } finally {
    release();
  }
}

async function configureThread(threadId, opts = {}) {
  if (!threadId) throw new Error('Missing threadId.');
  if (!opts.model) throw new Error('Missing model. Use --model <id>.');
  const modelSelection = buildModelSelection(opts.model, opts.effort);
  const result = await callTool('deepai_thread_configure', { threadId, modelSelection });
  return { ok: true, threadId, modelSelection, result };
}

async function sendThread(threadId, prompt, opts = {}) {
  if (!threadId) throw new Error('Missing threadId.');
  if (!prompt || !String(prompt).trim()) throw new Error('Missing prompt.');
  const release = acquireLock();
  try {
    const live = await liveThreads();
    const alreadyTracked = live.some((t) => t.threadId === threadId);
    if (!alreadyTracked && live.length >= MAX_AGENTS) {
      throw new Error('agent limit reached: ' + live.length + ' of ' + MAX_AGENTS + ' DeepAI Code agents are still running. Wait for one to finish before reusing another conversation.');
    }
    const r = await callTool('deepai_thread_send', { threadId, message: String(prompt), mode: 'auto' });
    const list = loadThreads();
    const existing = list.find((t) => t.threadId === threadId);
    if (existing) {
      existing.runId = null;
      existing.startedAt = new Date().toISOString();
    } else {
      list.push({ threadId, runId: null, title: opts.title || threadId, cwd: null, projectId: null, startedAt: new Date().toISOString() });
    }
    saveThreads(list);
    return { ok: true, threadId, result: r };
  } finally {
    release();
  }
}

function normalizeThreadIds(threadIds, label = 'threadIds') {
  const list = Array.isArray(threadIds)
    ? threadIds.map(String).map((s) => s.trim()).filter(Boolean)
    : (typeof threadIds === 'string' ? threadIds.split(',').map((s) => s.trim()).filter(Boolean) : []);
  if (!list.length) throw new Error('Missing ' + label + ' (one or more thread IDs).');
  const unique = [...new Set(list)];
  if (unique.length > MAX_AGENTS) throw new Error('Provide at most ' + MAX_AGENTS + ' thread IDs per call.');
  return unique;
}

function normalizeTimeout(value, fallback) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 900000) throw new Error('--timeout-ms must be a number from 0 to 900000.');
  return Math.floor(n);
}

async function readThreads(threadIds, opts = {}) {
  const ids = normalizeThreadIds(threadIds);
  const results = await Promise.all(ids.map(async (threadId) => {
    try { return await readThread(threadId, opts); }
    catch (err) { return { ok: false, threadId, error: String((err && err.message) || err).slice(0, 500) }; }
  }));
  return { ok: results.every((r) => r.ok !== false), results };
}

async function waitThreads(threadIds, opts = {}) {
  const ids = normalizeThreadIds(threadIds);
  const timeoutMs = opts.timeoutMs == null ? 100000 : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 900000) throw new Error('timeoutMs must be a number from 0 to 900000.');
  const results = await Promise.all(ids.map(async (threadId) => {
    try {
      const r = await callTool('deepai_thread_wait', { threadId, timeoutMs }, { timeoutMs });
      return { ok: true, threadId, runId: r.runId || null, status: r.status, timedOut: !!r.timedOut };
    } catch (err) { return { ok: false, threadId, error: String((err && err.message) || err).slice(0, 500) }; }
  }));
  return { ok: results.every((r) => r.ok !== false), timedOut: results.some((r) => r.timedOut), results };
}

async function interruptThreads(threadIds, opts = {}) {
  const ids = normalizeThreadIds(threadIds);
  const results = await Promise.all(ids.map(async (threadId) => {
    try {
      const args = { threadId };
      if (opts.runId) args.runId = opts.runId;
      if (opts.reason) args.reason = String(opts.reason).slice(0, 2000);
      const r = await callTool('deepai_thread_interrupt', args);
      return { ok: true, threadId, result: r };
    } catch (err) { return { ok: false, threadId, error: String((err && err.message) || err).slice(0, 500) }; }
  }));
  return { ok: results.every((r) => r.ok !== false), results };
}

// ---------- CLI ----------

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--scratch' || a === '--all') { opts[a.slice(2)] = true; continue; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (i + 1 >= argv.length) throw new Error('Missing value for --' + key + '.');
      opts[key] = argv[++i];
      continue;
    }
  }
  return opts;
}

const HELP = `harbor local DeepAI Code agents in separate conversations (swarm size ${MIN_AGENTS}-${MAX_AGENTS}; max ${MAX_AGENTS} running at once)

Commands:
  status
  spawn  --prompt "<goal>" [--count ${MIN_AGENTS}-${MAX_AGENTS}] [--roles "Planner,Coder,Verifier"]
         [--cwd <dir>] [--project-title "<name>"] [--model ...] [--effort ...] [--scratch]
  spawn  --tasks-file <tasks.json> [--cwd <dir>] ...
  spawn  --tasks "<json>" [--cwd <dir>] ...
  launch --prompt "<task>" [--role "<role>"] [--title "<title>"] [--cwd <dir>] [--project-title "<name>"]
         [--model deepseek-v4.1-flash|deepseek-v4.1-flash-fast|deepseek-v4.1-flash-1214|muse-ember|...]
         [--effort off|minimal|low|medium|high|xhigh|max] [--scratch]
  wait   --thread <threadId> [--run <runId>] [--timeout-ms <ms>]
  read   --thread <threadId> [--all]
  send   --thread <threadId> --prompt "<message>"
  configure --thread <threadId> --model <id> [--effort <effort>]
  stop   --thread <threadId> [--run <runId>] [--reason "<why>"]
  run    --prompt "<task>" [--title "<title>"] [--cwd <dir>] [--project-title "<name>"]
         [--model ...] [--effort ...] [--scratch] [--timeout-ms <ms>]

Swarm size is ${MIN_AGENTS}-${MAX_AGENTS} agents. Use spawn for a swarm (one call, one batch); run or launch is for one job.
Roles: ${ROLE_NAMES.join(', ')}.
MCP server: node scripts/swarm-mcp.mjs (registered as harbor in ~/.agents/mcp.json).

Agents run in the local DeepAI Code desktop app as real top-level DeepAI Code conversations in the same project:
provider deepai-deepseek, model DeepSeek V4.1 Flash (1017), thinking max, full access.
Default working folder is the current directory (its DeepAI Code project root). These are not child subagents.`;

const ALLOWED_OPTS = {
  status: [],
  spawn: ['prompt', 'count', 'roles', 'tasks', 'tasks-file', 'cwd', 'project-title', 'model', 'effort', 'scratch'],
  launch: ['prompt', 'role', 'title', 'cwd', 'project-title', 'model', 'effort', 'scratch'],
  wait: ['thread', 'run', 'timeout-ms'],
  read: ['thread', 'all'],
  send: ['thread', 'prompt', 'title'],
  configure: ['thread', 'model', 'effort'],
  stop: ['thread', 'run', 'reason'],
  run: ['prompt', 'role', 'title', 'cwd', 'project-title', 'model', 'effort', 'scratch', 'timeout-ms'],
};

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opts = parseArgs(rest);
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(HELP);
    return;
  }
  if (ALLOWED_OPTS[cmd]) {
    const unknown = Object.keys(opts).filter((key) => !ALLOWED_OPTS[cmd].includes(key));
    if (unknown.length) throw new Error('Unknown option(s) for ' + cmd + ': --' + unknown.join(', --') + '. Run with --help.');
  }

  if (cmd === 'status') {
    console.log(JSON.stringify(await statusInfo(), null, 2));
    return;
  }

  if (cmd === 'spawn') {
    let agentsInput = null;
    if (opts['tasks-file']) {
      const file = path.resolve(opts['tasks-file']);
      let parsed;
      try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { throw new Error('Could not read tasks file: ' + String((err && err.message) || err)); }
      agentsInput = parsed && !Array.isArray(parsed) && Array.isArray(parsed.tasks) ? parsed.tasks : parsed;
    } else if (opts.tasks) {
      agentsInput = parseTasksText(opts.tasks);
    }
    if (agentsInput != null && opts.roles != null) throw new Error('Use either --roles or --tasks/--tasks-file, not both.');
    const tasks = buildSpawnTasks({ agents: agentsInput, goal: opts.prompt, count: opts.count, roles: opts.roles });
    const result = await spawnBatch({
      tasks, cwd: opts.cwd, model: opts.model, effort: opts.effort,
      'project-title': opts['project-title'], scratch: opts.scratch,
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'launch') {
    const { launched, record } = await launchThread(opts);
    console.log(JSON.stringify({
      ok: true,
      threadId: record.threadId,
      runId: record.runId,
      title: record.title,
      role: record.role || null,
      projectId: record.projectId,
      modelSelection: launched.modelSelection,
      status: launched.status,
      message: 'Agent conversation launched in the local DeepAI Code app.',
    }, null, 2));
    return;
  }

  if (cmd === 'wait') {
    const threadId = opts.thread;
    if (!threadId) throw new Error('Missing --thread <threadId>.');
    const timeoutMs = normalizeTimeout(opts['timeout-ms'], 100000);
    const args = { threadId, timeoutMs };
    if (opts.run) args.runId = opts.run;
    const r = await callTool('deepai_thread_wait', args, { timeoutMs });
    console.log(JSON.stringify({
      ok: true, threadId,
      runId: r.runId || opts.run || null,
      status: r.status,
      timedOut: !!r.timedOut,
    }, null, 2));
    return;
  }

  if (cmd === 'read') {
    const out = await readThread(opts.thread, opts);
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (cmd === 'send') {
    if (!opts.thread) throw new Error('Missing --thread <threadId>.');
    if (!opts.prompt) throw new Error('Missing --prompt "<message>".');
    const out = await sendThread(opts.thread, opts.prompt, { title: opts.title });
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (cmd === 'configure') {
    if (!opts.thread) throw new Error('Missing --thread <threadId>.');
    if (!opts.model) throw new Error('Missing --model <id>.');
    const out = await configureThread(opts.thread, { model: opts.model, effort: opts.effort });
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (cmd === 'stop') {
    if (!opts.thread) throw new Error('Missing --thread <threadId>.');
    const out = await interruptThreads([opts.thread], { runId: opts.run, reason: opts.reason });
    console.log(JSON.stringify(out, null, 2));
    if (!out.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'run') {
    const { launched, record } = await launchThread(opts);
    const totalMs = Math.max(1000, normalizeTimeout(opts['timeout-ms'], 900000));
    const deadline = Date.now() + totalMs;
    let status = launched.status || 'preparing';
    let timedOut = false;
    while (Date.now() < deadline) {
      const waitMs = Math.min(100000, Math.max(0, deadline - Date.now()));
      const waitArgs = { threadId: record.threadId, timeoutMs: waitMs };
      if (record.runId) waitArgs.runId = record.runId;
      const r = await callTool('deepai_thread_wait', waitArgs, { timeoutMs: waitMs });
      status = r.status || status;
      if (TERMINAL_STATUSES.has(status)) { timedOut = false; break; }
      timedOut = !!r.timedOut;
    }
    if (!TERMINAL_STATUSES.has(status)) timedOut = true;
    const read = await readThread(record.threadId, {});
    console.log(JSON.stringify({
      ok: status === 'completed',
      threadId: record.threadId,
      title: record.title,
      status,
      timedOut,
      lastAssistantText: read.lastAssistantText,
      worktreePath: read.worktreePath,
    }, null, 2));
    if (status !== 'completed') process.exitCode = 1;
    return;
  }

  throw new Error('Unknown command "' + cmd + '". Run with --help.');
}

const isDirectRun = (() => {
  try {
    const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
    const self = path.resolve(fileURLToPath(import.meta.url));
    return process.platform === 'win32' ? entry.toLowerCase() === self.toLowerCase() : entry === self;
  } catch { return false; }
})();

if (isDirectRun) {
  main().catch((err) => {
    console.log(JSON.stringify({ ok: false, error: (err && err.message) || String(err) }, null, 2));
    process.exit(1);
  });
}

export {
  MIN_AGENTS, MAX_AGENTS, ROLE_NAMES, ROLE_DESCRIPTIONS, DEFAULT_ROLE_SETS, MODELS, EFFORTS,
  buildModelSelection, buildSpawnTasks, buildRoleTasks, normalizeTasks, parseTasksText,
  normalizeRole, normalizeCount, resolveRoles, normalizeThreadIds, launchThread, readThread, readThreads,
  waitThreads, sendThread, configureThread, interruptThreads, spawnBatch, statusInfo, liveThreads,
};
