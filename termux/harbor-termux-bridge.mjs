#!/usr/bin/env node
// Harbor Termux bridge helper.
//
// Runs in Termux on an Android phone. It long-polls the Harbor app on
// 127.0.0.1:5573 for Freebuff tasks, starts the Freebuff CLI in a tmux session,
// types the task into the Freebuff TUI, watches Freebuff's chat files for the
// result, and reports status back to Harbor.
//
// No npm dependencies. Needs: node, tmux, and a working Freebuff CLI for Termux.
//
// Commands:
//   setup [--url URL] [--token TOKEN] [--root DIR]
//   login
//   run [--once]
//   doctor [--json]
//   help

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const HELPER_VERSION = '1.1.9';
const CONFIG_PATH = process.env.HARBOR_TERMUX_CONFIG || path.join(os.homedir(), '.config', 'harbor-termux-bridge.json');
const DEFAULT_URL = 'http://127.0.0.1:5573';
const MAX_POLL_WAIT_MS = 25000;
const MAX_OUTPUT_CHARS = 8000;
const MAX_PANE_CHARS = 2000;
const READY_TIMEOUT_MS = 120000;
const DEFAULT_TASK_TIMEOUT_MS = 30 * 60 * 1000;
const CONVERSATION_GRACE_MS = 25000;
const HEARTBEAT_MS = 10000;

const READY_PROMPT = /(?:Enter a coding task or \/ for commands|Start coding for)\b/i;
const CONNECTING = /\bConnecting\b/i;
const NEEDS_LOGIN = /Not authenticated|Press ENTER to login/i;
const ALREADY_RUNNING = /Freebuff is already running/i;
const SESSION_OVER = /(?:Freebuff session over|holding queued messages until rejoin)/i;
const RATE_LIMIT = /(?:^|\n)\s*(?:error:\s*)?session limit reached\b/i;
const RATE_LIMIT_SOFT = /rate[- ]limited|free mode is briefly at capacity|too many freebuff sessions on this network|(?:freebuff|free mode|free tier).{0,100}\b(?:rate[- ]limited|quota exhausted|limit reached)\b/i;
const ACTIVE_STATES = new Set(['running', 'active', 'busy', 'working', 'thinking']);
const FAILED_STATES = new Set(['error', 'failed']);
const WAITING_STATES = new Set(['waiting_for_user', 'waiting', 'waiting_for_input', 'input_required']);
const CANCELLED_STATES = new Set(['cancelled', 'canceled']);
const DONE_STATES = new Set(['idle', 'completed', 'done', 'closed']);
const SAFE_ID = /^[A-Za-z0-9._:-]{1,200}$/;

let activeSession = null;
let tmuxBinary = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(...parts) {
  console.log(`[harbor-termux] ${parts.join(' ')}`);
}

function debug(...parts) {
  if (process.env.HARBOR_TERMUX_DEBUG) console.error(`[harbor-termux:debug] ${parts.join(' ')}`);
}

function cleanText(value, max = 300) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function stripAnsi(value) {
  return String(value == null ? '' : value)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-_]/g, '');
}

function tailText(value, max) {
  const text = stripAnsi(value).trim();
  return text.length > max ? text.slice(-max) : text;
}

function expandHome(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return text;
  if (text === '~') return os.homedir();
  if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(os.homedir(), text.slice(2));
  return text;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

// Freebuff for Termux is a Bun (musl) binary. Musl reads /etc/resolv.conf for
// DNS, but Android has no such file, so Freebuff cannot resolve freebuff.com
// (getaddrinfo EAI_AGAIN) while Termux Node and curl work through Android's
// resolver. This local HTTP proxy runs in Node (Android DNS) and tunnels
// Freebuff traffic to the real hosts. Freebuff gets HTTPS_PROXY/HTTP_PROXY.
const FREEBUFF_PROXY_HOST = '127.0.0.1';
const FREEBUFF_PROXY_PORT = 18735;
const FREEBUFF_NO_PROXY = '127.0.0.1,localhost,::1';

let freebuffProxyUrl = '';
let freebuffProxyServer = null;

function freebuffProxyEnv(url = freebuffProxyUrl) {
  if (!url) return {};
  return {
    HTTPS_PROXY: url,
    https_proxy: url,
    HTTP_PROXY: url,
    http_proxy: url,
    NO_PROXY: FREEBUFF_NO_PROXY,
    no_proxy: FREEBUFF_NO_PROXY,
  };
}

function startFreebuffProxy() {
  if (freebuffProxyUrl) return Promise.resolve(freebuffProxyUrl);
  const url = `http://${FREEBUFF_PROXY_HOST}:${FREEBUFF_PROXY_PORT}`;
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let target = null;
      try { target = new URL(String(req.url || '')); } catch { target = null; }
      if (!target || target.protocol !== 'http:') {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Bad proxy request');
        return;
      }
      const upstream = http.request({
        host: target.hostname,
        port: target.port || 80,
        method: req.method,
        path: `${target.pathname}${target.search}`,
        headers: { ...req.headers, host: target.host },
      }, (up) => {
        res.writeHead(up.statusCode || 502, up.headers);
        up.pipe(res);
      });
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end('Bad gateway');
      });
      req.on('error', () => upstream.destroy());
      req.pipe(upstream);
    });
    server.on('connect', (req, clientSocket, head) => {
      const text = String(req.url || '');
      const match = /^\[?([^\]]+?)\]?:(\d+)$/.exec(text);
      const host = match ? match[1] : text;
      const port = match ? Number(match[2]) || 443 : 443;
      if (!host) {
        clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        return;
      }
      const upstream = net.connect(port, host, () => {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      upstream.on('error', () => {
        try { clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch { /* closed */ }
      });
      clientSocket.on('error', () => { try { upstream.destroy(); } catch { /* closed */ } });
    });
    server.once('error', (error) => {
      if (error && error.code === 'EADDRINUSE') {
        // Another helper or login already serves the proxy on this port.
        freebuffProxyUrl = url;
        resolve(url);
        return;
      }
      reject(error);
    });
    server.listen(FREEBUFF_PROXY_PORT, FREEBUFF_PROXY_HOST, () => {
      server.unref();
      freebuffProxyServer = server;
      freebuffProxyUrl = url;
      resolve(url);
    });
  });
}

function versionFrom(text) {
  const match = String(text || '').match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/);
  return match ? match[0] : '';
}

function manicodeDir(config) {
  return expandHome((config && config.manicodeDir) || process.env.FREEBUFF_CONFIG_DIR || path.join(os.homedir(), '.config', 'manicode'));
}

function defaultConfig() {
  return {
    url: DEFAULT_URL,
    token: '',
    root: path.join(os.homedir(), 'HarborChats'),
    freebuff: 'freebuff',
    tmux: 'tmux',
    pollWaitMs: MAX_POLL_WAIT_MS,
    timeoutMs: DEFAULT_TASK_TIMEOUT_MS,
    deepai: false,
    deepaiDistro: 'ubuntu',
    deepaiHome: '/root',
    deepaiWorkspace: '/root/HarborChats',
    deepaiPort: 3773,
    deepaiProotDistro: 'proot-distro',
    deepaiRootfs: '',
    deepaiAutoStart: true,
    deepaiSyncMs: 2000,
  };
}

function loadConfig() {
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    raw = {};
  }
  const config = { ...defaultConfig(), ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) };
  config.url = String(config.url || DEFAULT_URL).replace(/\/+$/, '');
  config.token = String(config.token || '').trim();
  return config;
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true, mode: 0o700 });
  const tmp = `${CONFIG_PATH}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* best effort */ }
  fs.renameSync(tmp, CONFIG_PATH);
  try { fs.chmodSync(CONFIG_PATH, 0o600); } catch { /* best effort */ }
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json' || arg === '--once' || arg === '--dry-run') {
      out[arg.slice(2)] = true;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      out.help = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        out[arg.slice(2, eq)] = arg.slice(eq + 1);
        continue;
      }
      const key = arg.slice(2);
      if (i + 1 >= argv.length) throw new Error(`Missing value for --${key}.`);
      out[key] = argv[++i];
      continue;
    }
    out._.push(arg);
  }
  return out;
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(String(answer || '').trim());
    });
  });
}

function cleanBridgeToken(value) {
  const raw = String(value == null ? '' : value).trim();
  // Phone paste can bring extra text (for example the next command on the
  // same line, or a line break inside the token). Find the 64-character
  // token in that paste before falling back to the whole text.
  const direct = raw.match(/[a-fA-F0-9]{64}/);
  if (direct) return direct[0].toLowerCase();
  let text = raw.replace(/^Bearer\s+/i, '').trim();
  for (;;) {
    const before = text;
    const pair = text.length >= 2 ? [text[0], text[text.length - 1]] : ['', ''];
    if ((pair[0] === '<' && pair[1] === '>') || (pair[0] === '"' && pair[1] === '"') || (pair[0] === "'" && pair[1] === "'") || (pair[0] === '`' && pair[1] === '`')) {
      text = text.slice(1, -1).trim();
    }
    if (text === before) break;
  }
  const joined = text.replace(/[\s\u200b-\u200d\ufeff]+/g, '').toLowerCase();
  const split = joined.match(/[a-f0-9]{64}/);
  if (split) return split[0];
  return joined;
}

function isValidBridgeToken(token) {
  return /^[a-f0-9]{64}$/.test(token);
}

function findOnPath(name) {
  const text = String(name || '');
  if (!text) return null;
  if (text.includes('/') || text.includes('\\')) {
    const full = path.resolve(expandHome(text));
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      return null;
    }
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const full = path.join(dir, text);
    try {
      const stat = fs.statSync(full);
      if (stat.isFile()) return full;
    } catch { /* keep looking */ }
  }
  return null;
}

function resolveExecutable(value, fallback) {
  const spec = String(value || fallback || '').trim();
  return findOnPath(spec) || findOnPath(fallback) || null;
}

// Run a tool without blocking the event loop. The helper must keep the Harbor
// poll and heartbeat alive while slow proot, DeepAI, or tmux commands run.
function runProcess(file, args, options = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const timeoutMs = options.timeoutMs === 0 ? 0 : (options.timeoutMs || 15000);
    const maxBuffer = 8 * 1024 * 1024;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let timer = null;
    let killTimer = null;
    const child = spawn(file, args, {
      cwd: options.cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const finish = (code, fallbackError) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        code: typeof code === 'number' ? code : null,
        stdout,
        stderr: stderr || fallbackError || '',
        timedOut,
        elapsedMs: Date.now() - started,
      });
    };
    const kill = () => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    };
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        kill();
        killTimer = setTimeout(() => finish(null, 'process timed out'), 4000);
        killTimer.unref?.();
      }, timeoutMs);
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (stdout.length < maxBuffer) stdout += chunk;
      else { kill(); finish(null, 'output limit reached'); }
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < maxBuffer) stderr += chunk;
      else { kill(); finish(null, 'output limit reached'); }
    });
    child.on('error', (error) => {
      finish(null, cleanText(error && error.message ? error.message : error, 200));
    });
    child.on('close', (code) => {
      finish(code, timedOut ? 'process timed out' : '');
    });
    try {
      if (options.input != null) child.stdin.write(options.input);
      child.stdin.end();
    } catch { /* stdin closed */ }
  });
}

async function harborRequest(config, pathname, body, timeoutMs = 15000) {
  const response = await fetch(`${config.url}${pathname}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-harbor-bridge-token': config.token,
    },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let json = null;
  try { json = await response.json(); } catch { json = null; }
  return { status: response.status, ok: response.ok, body: json };
}

function toolPaths(config) {
  return {
    tmux: resolveExecutable(config.tmux, 'tmux'),
    freebuff: resolveExecutable(config.freebuff, 'freebuff'),
  };
}

let versionCache = { at: 0, freebuffVersion: '', tmuxVersion: '' };

async function toolVersions(configInfo, force = false) {
  if (!force && versionCache.at && Date.now() - versionCache.at < 10 * 60 * 1000) return versionCache;
  const { tmux, freebuff } = toolPaths(configInfo);
  let tmuxVersion = versionCache.tmuxVersion;
  let freebuffVersion = versionCache.freebuffVersion;
  if (tmux) {
    const result = await runProcess(tmux, ['-V'], { timeoutMs: 8000 });
    tmuxVersion = cleanText(result.stdout || result.stderr, 40);
  }
  if (freebuff) {
    const result = await runProcess(freebuff, ['--version'], { timeoutMs: 20000 });
    const parsed = versionFrom(result.stdout || result.stderr);
    if (parsed) freebuffVersion = parsed;
  }
  versionCache = { at: Date.now(), freebuffVersion, tmuxVersion };
  return versionCache;
}

async function helperInfo(config, force = false) {
  const { freebuff } = toolPaths(config);
  const versions = await toolVersions(config, force);
  return {
    version: HELPER_VERSION,
    freebuffVersion: versions.freebuffVersion || null,
    freebuffPath: freebuff || null,
    root: expandHome(config.root),
    tmux: versions.tmuxVersion || null,
    platform: process.platform,
    deepaiVersion: deepAiCache.status && deepAiCache.status.version ? deepAiCache.status.version : null,
    deepaiRunning: Boolean(deepAiCache.status && deepAiCache.status.running),
    deepaiAuthenticated: Boolean(deepAiCache.status && deepAiCache.status.authenticated),
  };
}

// ---------- DeepAI Code on Termux (official Linux ARM64 server, headless) ----------

const DEEPAI_SESSION = 'harbor-deepai-server';
const DEEPAI_MCP_SCOPES = ['orchestration:read', 'orchestration:operate', 'settings:write', 'source-control:write'];
const DEEPAI_PAIR_TTL_MS = 20 * 60 * 1000;
const DEEPAI_PAIR_REFRESH_MS = 5 * 60 * 1000;
const DEEPAI_KNOWLEDGE_URL = 'https://raw.githubusercontent.com/WooHoooh/harbor/main/termux/DEEPAI-KNOWLEDGE.md';
const DEEPAI_KNOWLEDGE_MAX_BYTES = 50000;
const DEEPAI_KNOWLEDGE_SOFT_MAX_BYTES = 64000;
const DEEPAI_KNOWLEDGE_START = '<!-- harbor-knowledge:start -->';
const DEEPAI_KNOWLEDGE_END = '<!-- harbor-knowledge:end -->';
const deepAiCache = {
  status: null,
  auth: null,
  pairing: null,
  pairingFailedAt: 0,
  mintVerified: false,
  mintError: '',
  dbSig: null,
  syncBusy: false,
  doneFolders: new Set(),
  lastMissingPostAt: 0,
};

// proot-distro 5.x stores containers as containers/<name>/rootfs. Older
// versions used installed-rootfs/<name>. Check both.
function resolveProotRootfs(prefix, distro) {
  const base = path.join(prefix, 'var', 'lib', 'proot-distro');
  const modern = path.join(base, 'containers', distro, 'rootfs');
  const legacy = path.join(base, 'installed-rootfs', distro);
  if (fs.existsSync(modern)) return modern;
  if (fs.existsSync(legacy)) return legacy;
  return modern;
}

function deepAiLayout(config) {
  const configuredRootfs = String(config.deepaiRootfs || '').trim();
  const prefix = process.env.PREFIX || '';
  const distro = String(config.deepaiDistro || 'ubuntu').trim() || 'ubuntu';
  const rootfs = configuredRootfs
    ? path.resolve(expandHome(configuredRootfs))
    : (prefix ? resolveProotRootfs(prefix, distro) : '');
  const distroHome = `/${String(config.deepaiHome || '/root').replace(/^\/+|\/+$/g, '') || 'root'}`;
  const homeRel = distroHome.replace(/^\/+/, '');
  const workspace = `/${String(config.deepaiWorkspace || '/root/HarborChats').replace(/^\/+|\/+$/g, '') || 'root/HarborChats'}`;
  const baseDir = path.join(rootfs, homeRel, '.deepai-code');
  return {
    rootfs,
    distro,
    distroHome,
    homeRel,
    workspace,
    workspaceHost: path.join(rootfs, workspace.replace(/^\/+/, '')),
    baseDir,
    runtimeFile: path.join(baseDir, 'userdata', 'server-runtime.json'),
    dbFile: path.join(baseDir, 'userdata', 'statev2.sqlite'),
    modelsFile: path.join(baseDir, 'userdata', 'deepai', 'pi', 'deepai', 'models.json'),
    accountFile: path.join(baseDir, 'userdata', 'secrets', 'deepai-account.bin'),
    logFile: path.join(baseDir, 'serve.log'),
    serveScript: path.join(rootfs, homeRel, '.harbor-deepai-serve.sh'),
    appExe: '/opt/DeepAI Code/deepai-code',
    binMjs: '/opt/DeepAI Code/resources/app.asar/apps/server/dist/bin.mjs',
    port: Number(config.deepaiPort) > 0 ? Number(config.deepaiPort) : 3773,
  };
}

function deepAiInstalled(config) {
  const layout = deepAiLayout(config);
  if (!layout.rootfs) return false;
  try { return fs.statSync(path.join(layout.rootfs, 'opt', 'DeepAI Code', 'deepai-code')).isFile(); } catch { return false; }
}

function parseJsonLoose(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(text.slice(start, end + 1)); } catch { /* try line by line */ }
  }
  for (const line of text.split(/\r?\n/).reverse()) {
    try { const parsed = JSON.parse(line.trim()); if (parsed && typeof parsed === 'object') return parsed; } catch { /* keep looking */ }
  }
  return null;
}

async function deepAiProbe(config) {
  const layout = deepAiLayout(config);
  const installed = deepAiInstalled(config);
  const base = `http://127.0.0.1:${layout.port}`;
  let env = null;
  try {
    const response = await fetch(`${base}/.well-known/t3/environment`, { signal: AbortSignal.timeout(2500) });
    if (response.ok) env = await response.json();
  } catch { env = null; }
  const runtime = readJsonFile(layout.runtimeFile);
  const runtimeOrigin = runtime && typeof runtime.origin === 'string' ? runtime.origin.replace(/\/+$/, '') : '';
  let pairingUrl = '';
  try {
    const log = fs.readFileSync(layout.logFile, 'utf8');
    const matches = Array.from(log.matchAll(/Pairing URL:\s*(\S+)/g));
    if (matches.length) {
      const candidate = matches[matches.length - 1][1];
      try {
        const url = new URL(candidate);
        if (['127.0.0.1', 'localhost'].includes(url.hostname)) pairingUrl = candidate;
      } catch { pairingUrl = ''; }
    }
  } catch { /* no log yet */ }
  return {
    installed,
    running: Boolean(env),
    origin: env ? (runtimeOrigin && runtimeOrigin.includes(String(layout.port)) ? runtimeOrigin : base) : null,
    version: env && typeof env.serverVersion === 'string' ? env.serverVersion : null,
    runtime: runtime && typeof runtime === 'object' && !Array.isArray(runtime) ? runtime : {},
    authenticated: fs.existsSync(layout.accountFile),
    pairingUrl,
    workspace: layout.workspace,
    error: null,
  };
}

// DeepAI's browser sign-in token is one-time and lives for 5 minutes when it
// comes from the server log at startup. Mint a new link with the app's own
// pairing CLI instead, so Harbor Settings always has a usable link.
function deepAiPairBase(layout) {
  return `http://127.0.0.1:${layout.port}`;
}

async function mintDeepAiPairingUrl(config, options = {}) {
  const layout = deepAiLayout(config);
  const proot = resolveExecutable(config.deepaiProotDistro, 'proot-distro');
  if (!proot) throw new Error('proot-distro was not found. Run in Termux: pkg install -y proot-distro');
  const innerHome = layout.distroHome.replace(/\/+$/, '');
  const deepaiDir = `${innerHome}/.deepai-code`;
  const base = deepAiPairBase(layout);
  const ttl = `${Math.round(DEEPAI_PAIR_TTL_MS / 60000)}m`;
  const label = options.label || 'harbor-signin';
  const innerCmd = `export ELECTRON_RUN_AS_NODE=1 T3CODE_HOME=${shellQuote(deepaiDir)}; exec ${shellQuote(layout.appExe)} ${shellQuote(layout.binMjs)} auth pairing create --json --label ${shellQuote(label)} --ttl ${ttl}`;
  const cli = await runProcess(proot, ['login', layout.distro, '--', 'bash', '-lc', innerCmd], { timeoutMs: 60000 });
  if (cli.code !== 0) {
    throw new Error(`DeepAI sign-in link failed (exit ${cli.code}): ${cleanText(cli.stderr || cli.stdout, 180)}`);
  }
  const issued = parseJsonLoose(cli.stdout);
  const credential = issued && typeof issued.credential === 'string' ? issued.credential.trim() : '';
  if (!credential) throw new Error('DeepAI sign-in link returned no token.');
  const url = new URL('/pair', base);
  url.hash = new URLSearchParams([['token', credential]]).toString();
  const expiresAt = issued && typeof issued.expiresAt === 'string' && Number.isFinite(Date.parse(issued.expiresAt))
    ? Date.parse(issued.expiresAt)
    : Date.now() + DEEPAI_PAIR_TTL_MS;
  return { url: url.toString(), expiresAt, credential };
}

// Ask the running server to accept a token. This uses the same request as
// DeepAI's /pair page. A token works only once, so this token is a probe and
// is thrown away after the check.
async function verifyDeepAiPairingCredential(config, credential) {
  const base = deepAiPairBase(deepAiLayout(config));
  let response;
  try {
    response = await fetch(`${base}/api/auth/browser-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential }),
      signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    return { ok: false, status: 0, detail: cleanText(error && error.message ? error.message : error, 160) };
  }
  const body = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(body); } catch { /* keep raw body */ }
  if (response.ok && parsed && parsed.authenticated === true) return { ok: true, status: response.status, detail: '' };
  const reason = parsed && typeof parsed.reason === 'string' ? parsed.reason : (parsed && typeof parsed._tag === 'string' ? parsed._tag : body);
  return { ok: false, status: response.status, detail: cleanText(reason || body, 160) };
}

async function probeDeepAiPairing(config) {
  const probe = await mintDeepAiPairingUrl(config, { label: 'harbor-check' });
  const check = await verifyDeepAiPairingCredential(config, probe.credential);
  if (!check.ok) {
    const why = check.status ? `HTTP ${check.status}${check.detail ? ` ${check.detail}` : ''}` : check.detail;
    throw new Error(`DeepAI server rejected the new sign-in token (${why || 'no answer'}).`);
  }
  return true;
}

async function freshDeepAiPairingUrl(config) {
  const layout = deepAiLayout(config);
  const base = deepAiPairBase(layout);
  const now = Date.now();
  const cached = deepAiCache.pairing;
  if (cached && cached.base === base && cached.expiresAt - now > 60 * 1000 && now - cached.mintedAt < DEEPAI_PAIR_REFRESH_MS) {
    return cached.url;
  }
  if (now - deepAiCache.pairingFailedAt < 30000) {
    return cached && cached.base === base && cached.expiresAt - now > 60 * 1000 ? cached.url : '';
  }
  try {
    if (!deepAiCache.mintVerified) {
      await probeDeepAiPairing(config);
      deepAiCache.mintVerified = true;
    }
    const minted = await mintDeepAiPairingUrl(config);
    deepAiCache.pairing = { ...minted, base, mintedAt: now };
    deepAiCache.pairingFailedAt = 0;
    deepAiCache.mintError = '';
    return minted.url;
  } catch (error) {
    deepAiCache.pairingFailedAt = now;
    const message = error && error.message ? error.message : String(error);
    deepAiCache.mintError = `DeepAI sign-in link: ${message}`;
    debug('deepai sign-in link failed', message);
    return cached && cached.base === base && cached.expiresAt - now > 60 * 1000 ? cached.url : '';
  }
}

// DeepAI Code reads AGENTS.md for standing instructions: in the chat folder it
// works in, and in its global instruction files. The desktop Harbor installer
// keeps the same global files in sync. Save the Harbor working notes there so
// DeepAI starts each new chat with the same context.
function deepAiKnowledgeTargets(layout) {
  const home = path.join(layout.rootfs, layout.homeRel);
  const chatRoot = path.join(layout.workspaceHost, 'deepai');
  const targets = [
    path.join(home, '.agents', 'AGENTS.md'),
    path.join(home, '.deepai-code', 'userdata', 'deepai', 'opencode', 'AGENTS.md'),
    path.join(home, '.deepai-code', 'userdata', 'deepai', 'pi', 'deepai', 'AGENTS.md'),
  ];
  try {
    for (const entry of fs.readdirSync(chatRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) targets.push(path.join(chatRoot, entry.name, 'AGENTS.md'));
    }
  } catch { /* no chat folders yet */ }
  return targets;
}

function mergeDeepAiKnowledge(existing, content) {
  const block = `${DEEPAI_KNOWLEDGE_START}\n${content.trim()}\n${DEEPAI_KNOWLEDGE_END}`;
  const text = String(existing || '');
  const start = text.indexOf(DEEPAI_KNOWLEDGE_START);
  const end = text.indexOf(DEEPAI_KNOWLEDGE_END);
  if (start >= 0 && end > start) {
    const before = text.slice(0, start).replace(/\s+$/, '');
    const after = text.slice(end + DEEPAI_KNOWLEDGE_END.length).replace(/^\s+/, '');
    return `${[before, block, after].filter(Boolean).join('\n\n')}\n`;
  }
  const trimmed = text.trim();
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

function writeDeepAiKnowledge(file, content) {
  let existing = '';
  try { existing = fs.readFileSync(file, 'utf8'); } catch { existing = ''; }
  const next = mergeDeepAiKnowledge(existing, content);
  const bytes = Buffer.byteLength(next);
  if (existing === next) return { changed: false, bytes };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.harbor-tmp-${process.pid}`;
  fs.writeFileSync(tmp, next, { mode: 0o644 });
  fs.renameSync(tmp, file);
  return { changed: true, bytes };
}

function validateDeepAiKnowledge(text) {
  const value = String(text || '').trim();
  if (!value) throw new Error('The knowledge file is empty.');
  const bytes = Buffer.byteLength(value);
  if (bytes > DEEPAI_KNOWLEDGE_MAX_BYTES) {
    throw new Error(`The knowledge file is too large (${bytes} bytes; limit ${DEEPAI_KNOWLEDGE_MAX_BYTES}).`);
  }
  return value;
}

async function readDeepAiKnowledge(args) {
  if (args && typeof args.file === 'string' && args.file.trim()) {
    const file = expandHome(args.file.trim());
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (error) {
      throw new Error(`Could not read the knowledge file: ${cleanText(error && error.message ? error.message : error, 160)}`);
    }
    return validateDeepAiKnowledge(text);
  }
  const url = (args && typeof args.url === 'string' && args.url.trim()) || DEEPAI_KNOWLEDGE_URL;
  let parsedUrl;
  try { parsedUrl = new URL(url); } catch { throw new Error('The knowledge URL is not valid.'); }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('The knowledge URL must start with http:// or https://.');
  }
  let response;
  try {
    response = await fetch(parsedUrl, { signal: AbortSignal.timeout(30000) });
  } catch (error) {
    throw new Error(`Could not download the knowledge file: ${cleanText(error && error.message ? error.message : error, 160)}`);
  }
  if (!response.ok) throw new Error(`Could not download the knowledge file (HTTP ${response.status}).`);
  return validateDeepAiKnowledge(await response.text());
}

function deepAiKnowledgeBlock(layout) {
  const source = path.join(layout.rootfs, layout.homeRel, '.deepai-code', 'userdata', 'deepai', 'opencode', 'AGENTS.md');
  let text = '';
  try { text = fs.readFileSync(source, 'utf8'); } catch { return ''; }
  const start = text.indexOf(DEEPAI_KNOWLEDGE_START);
  const end = text.indexOf(DEEPAI_KNOWLEDGE_END);
  if (start < 0 || end <= start) return '';
  return text.slice(start, end + DEEPAI_KNOWLEDGE_END.length);
}

function writeDeepAiServeScript(config, layout) {
  const innerHome = layout.distroHome;
  const deepaiDir = `${innerHome}/.deepai-code`;
  const script = `#!/bin/bash
mkdir -p ${shellQuote(layout.workspace)} ${shellQuote(deepaiDir)}
export ELECTRON_RUN_AS_NODE=1
export T3CODE_HOME=${shellQuote(deepaiDir)}
exec ${shellQuote(layout.appExe)} ${shellQuote(layout.binMjs)} serve --host 127.0.0.1 --port ${layout.port} --base-dir ${shellQuote(deepaiDir)} > ${shellQuote(`${deepaiDir}/serve.log`)} 2>&1
`;
  fs.mkdirSync(path.dirname(layout.serveScript), { recursive: true });
  fs.mkdirSync(layout.workspaceHost, { recursive: true });
  fs.mkdirSync(path.join(layout.rootfs, layout.homeRel, '.deepai-code'), { recursive: true });
  fs.writeFileSync(layout.serveScript, script, { mode: 0o755 });
  try { fs.chmodSync(layout.serveScript, 0o755); } catch { /* best effort */ }
}

async function ensureDeepAiServer(config) {
  const layout = deepAiLayout(config);
  const current = await deepAiProbe(config);
  if (current.running) return current;
  if (!current.installed) {
    throw new Error('DeepAI Code is not installed in Termux. Run: node ~/harbor-termux-bridge.mjs deepai install');
  }
  const proot = resolveExecutable(config.deepaiProotDistro, 'proot-distro');
  if (!proot) throw new Error('proot-distro was not found. Run in Termux: pkg install -y proot-distro');
  const tmuxPath = resolveExecutable(config.tmux, 'tmux');
  if (!tmuxPath) throw new Error('tmux was not found. Run in Termux: pkg install tmux');
  tmuxBinary = tmuxPath;
  writeDeepAiServeScript(config, layout);
  try { await tmux(['kill-session', '-t', DEEPAI_SESSION], 5000); } catch { /* no old session */ }
  const innerScript = `${layout.distroHome.replace(/\/+$/, '')}/.harbor-deepai-serve.sh`;
  const command = `exec ${shellQuote(proot)} login ${shellQuote(layout.distro)} -- bash ${shellQuote(innerScript)}`;
  const started = await tmux(['new-session', '-d', '-s', DEEPAI_SESSION, '-x', '160', '-y', '48', '-c', expandHome(config.root), command], 20000);
  if (started.code !== 0) {
    throw new Error(`Could not start DeepAI Code in tmux: ${cleanText(started.stderr || started.stdout, 200)}`);
  }
  const deadline = Date.now() + (Number(config.deepaiStartTimeoutMs) > 0 ? Number(config.deepaiStartTimeoutMs) : 60000);
  while (Date.now() < deadline) {
    await sleep(800);
    const status = await deepAiProbe(config);
    if (status.running) return status;
  }
  let logTail = '';
  try { logTail = cleanText(fs.readFileSync(layout.logFile, 'utf8').slice(-400), 240); } catch { /* no log */ }
  throw new Error(`DeepAI Code server did not start in time${logTail ? `: ${logTail}` : '.'}`);
}

async function mintDeepAiAuth(base, config) {
  const layout = deepAiLayout(config);
  const proot = resolveExecutable(config.deepaiProotDistro, 'proot-distro');
  if (!proot) throw new Error('proot-distro was not found. Run in Termux: pkg install -y proot-distro');
  const innerHome = layout.distroHome.replace(/\/+$/, '');
  const innerCmd = `export ELECTRON_RUN_AS_NODE=1 T3CODE_HOME=${shellQuote(`${innerHome}/.deepai-code`)}; exec ${shellQuote(layout.appExe)} ${shellQuote(layout.binMjs)} auth pairing create --json --label harbor --ttl 10m --scope orchestration:read --scope orchestration:operate --scope settings:write --scope source-control:write`;
  const cli = await runProcess(proot, ['login', layout.distro, '--', 'bash', '-lc', innerCmd], { timeoutMs: 60000 });
  if (cli.code !== 0) {
    throw new Error(`DeepAI Code pairing failed (exit ${cli.code}): ${cleanText(cli.stderr || cli.stdout, 180)}`);
  }
  const pairing = parseJsonLoose(cli.stdout);
  if (!pairing || !pairing.credential) throw new Error('DeepAI Code pairing returned no credential.');

  const redirectUri = 'http://127.0.0.1:53682/cb';
  const resource = `${base}/mcp`;
  const regRes = await fetch(`${base}/oauth/mcp/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Harbor',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
    signal: AbortSignal.timeout(15000),
  });
  const regText = await regRes.text();
  if (regRes.status !== 201) throw new Error(`MCP client registration failed (${regRes.status}): ${cleanText(regText, 160)}`);
  const clientId = JSON.parse(regText).client_id;

  const verifier = cryptoRandom(32);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = cryptoRandom(16);
  const authorization = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    resource,
  };
  const decRes = await fetch(`${base}/oauth/mcp/decision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ authorization, decision: { _tag: 'pairing-code', access: 'full-access', code: pairing.credential } }),
    signal: AbortSignal.timeout(15000),
  });
  const decText = await decRes.text();
  if (!decRes.ok) throw new Error(`MCP sign-in approval failed (${decRes.status}): ${cleanText(decText, 160)}`);
  const redirectTo = new URL(JSON.parse(decText).redirectTo);
  const code = redirectTo.searchParams.get('code');
  if (!code) throw new Error('MCP sign-in was not approved: ' + (redirectTo.searchParams.get('error_description') || redirectTo.searchParams.get('error') || 'no code'));

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: verifier,
    resource,
  });
  const tokRes = await fetch(`${base}/oauth/mcp/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });
  const tokText = await tokRes.text();
  if (!tokRes.ok) throw new Error(`MCP token exchange failed (${tokRes.status}): ${cleanText(tokText, 160)}`);
  const tok = JSON.parse(tokText);
  if (!tok.access_token) throw new Error('MCP token missing in response.');
  return {
    base,
    token: tok.access_token,
    expiresAt: Date.now() + Math.max(60, (tok.expires_in || 3600) - 120) * 1000,
    scope: tok.scope || MCP_SCOPES_JOIN(),
  };
}

function MCP_SCOPES_JOIN() {
  return DEEPAI_MCP_SCOPES.join(' ');
}

function cryptoRandom(bytes) {
  return randomBytes(bytes).toString('base64url');
}

async function takeDeepAiDbSnapshot(config, lastSig) {
  const layout = deepAiLayout(config);
  if (!fs.existsSync(layout.dbFile)) return null;
  const dbStat = statSafe(layout.dbFile);
  const walStat = statSafe(`${layout.dbFile}-wal`);
  const sig = `${dbStat ? dbStat.mtimeMs : 0}:${dbStat ? dbStat.size : 0}:${walStat ? walStat.mtimeMs : 0}:${walStat ? walStat.size : 0}`;
  if (lastSig && lastSig === sig) return { unchanged: true, sig };
  const tmp = path.join(os.tmpdir(), `harbor-deepai-${process.pid}-${Date.now()}-${randomBytes(3).toString('hex')}.sqlite`);
  try {
    const sqlite = await import('node:sqlite');
    const db = new sqlite.DatabaseSync(layout.dbFile);
    try {
      db.exec('PRAGMA busy_timeout = 3000');
      db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    } finally {
      db.close();
    }
    const raw = fs.readFileSync(tmp);
    if (raw.length <= 16 || raw.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') {
      throw new Error('DeepAI state snapshot is not a SQLite database.');
    }
    const gz = gzipSync(raw, { level: 6 });
    return {
      sig,
      sha: createHash('sha256').update(raw).digest('hex'),
      bytes: raw.length,
      base64: gz.toString('base64'),
      encoding: 'gzip',
    };
  } catch (error) {
    debug('deepai db snapshot failed', error && error.message);
    return null;
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
  }
}

function remoteToHostPath(layout, remotePath) {
  const root = layout.workspace.replace(/\/+$/, '');
  const normalized = path.posix.normalize(String(remotePath || '').trim()).replace(/\/+$/, '');
  if (normalized !== root && !normalized.startsWith(`${root}/`)) return null;
  const rel = normalized === root ? '' : normalized.slice(root.length + 1);
  const parts = rel.split('/').filter(Boolean);
  if (parts.includes('..')) return null;
  return path.join(layout.workspaceHost, ...parts);
}

async function deepAiSyncOnce(config) {
  if (deepAiCache.syncBusy) return;
  deepAiCache.syncBusy = true;
  try {
    const layout = deepAiLayout(config);
    const installed = deepAiInstalled(config);
    if (!installed) {
      if (Date.now() - deepAiCache.lastMissingPostAt < 15000) return;
      deepAiCache.lastMissingPostAt = Date.now();
      deepAiCache.status = {
        installed: false,
        running: false,
        origin: null,
        version: null,
        runtime: {},
        authenticated: false,
        pairingUrl: '',
        workspace: layout.workspace,
        error: 'DeepAI Code is not installed in Termux. Run: node ~/harbor-termux-bridge.mjs deepai install',
      };
    } else {
      let status = await deepAiProbe(config);
      if (!status.running && config.deepaiAutoStart !== false) {
        try {
          status = await ensureDeepAiServer(config);
        } catch (error) {
          status.error = cleanText(error && error.message ? error.message : error, 300);
        }
      }
      if (status.running && status.origin && !status.authenticated) {
        status.pairingUrl = await freshDeepAiPairingUrl(config);
        const note = deepAiCache.mintError || '';
        if (note) status.error = status.error ? `${status.error} ${note}` : note;
      } else {
        status.pairingUrl = '';
        deepAiCache.pairing = null;
        deepAiCache.mintVerified = false;
        deepAiCache.mintError = '';
      }
      deepAiCache.status = status;
    }
    const status = deepAiCache.status;
    const doneToSend = Array.from(deepAiCache.doneFolders);
    let pendingDbSig = null;
    const payload = {
      running: status.running === true,
      installed: status.installed === true,
      origin: status.origin || undefined,
      version: status.version || undefined,
      pairingUrl: status.pairingUrl || undefined,
      authenticated: status.authenticated === true,
      workspaceRoot: layout.workspace,
      runtime: status.runtime && Object.keys(status.runtime).length ? status.runtime : undefined,
      error: status.error || undefined,
    };
    if (status.running && status.origin) {
      const auth = deepAiCache.auth;
      if (!auth || auth.base !== status.origin || Number(auth.expiresAt) < Date.now() + 15 * 60 * 1000) {
        try {
          deepAiCache.auth = await mintDeepAiAuth(status.origin, config);
        } catch (error) {
          const message = 'DeepAI sign-in token: ' + (error && error.message ? error.message : String(error));
          payload.error = cleanText(`${payload.error ? `${payload.error} ` : ''}${message}`, 300);
        }
      }
      if (deepAiCache.auth) {
        payload.auth = {
          base: deepAiCache.auth.base,
          token: deepAiCache.auth.token,
          expiresAt: deepAiCache.auth.expiresAt,
          scope: deepAiCache.auth.scope || undefined,
        };
      }
      try {
        const models = JSON.parse(fs.readFileSync(layout.modelsFile, 'utf8'));
        if (models && typeof models === 'object' && !Array.isArray(models)) payload.models = models;
      } catch { /* optional model catalog */ }
      const snap = await takeDeepAiDbSnapshot(config, deepAiCache.dbSig);
      if (snap && !snap.unchanged) {
        payload.db = { base64: snap.base64, encoding: snap.encoding, sha256: snap.sha, bytes: snap.bytes };
        pendingDbSig = snap.sig;
      }
    }
    if (doneToSend.length) payload.foldersDone = doneToSend;
    const response = await harborRequest(config, '/api/termux/deepai/sync', { deepai: payload }, 25000);
    if (!response.ok) {
      debug('deepai sync rejected', response.status, response.body && response.body.error);
      return;
    }
    if (pendingDbSig) deepAiCache.dbSig = pendingDbSig;
    for (const folder of doneToSend) deepAiCache.doneFolders.delete(folder);
    let created = 0;
    const pending = Array.isArray(response.body && response.body.pendingFolders) ? response.body.pendingFolders : [];
    for (const remotePath of pending) {
      if (deepAiCache.doneFolders.has(remotePath)) continue;
      const hostPath = remoteToHostPath(layout, remotePath);
      if (!hostPath) continue;
      try {
        fs.mkdirSync(hostPath, { recursive: true });
        const deepaiRoot = path.join(layout.workspaceHost, 'deepai');
        const relative = path.relative(deepaiRoot, hostPath);
        if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
          const block = deepAiKnowledgeBlock(layout);
          if (block) {
            const agentsFile = path.join(hostPath, 'AGENTS.md');
            try {
              let existing = '';
              try { existing = fs.readFileSync(agentsFile, 'utf8'); } catch { existing = ''; }
              if (!existing.includes(DEEPAI_KNOWLEDGE_START)) {
                fs.writeFileSync(agentsFile, existing.trim() ? `${existing.trim()}\n\n${block}\n` : `${block}\n`, { mode: 0o644 });
              }
            } catch (error) {
              debug('deepai knowledge copy failed', error && error.message ? error.message : error);
            }
          }
        }
        deepAiCache.doneFolders.add(remotePath);
        created += 1;
      } catch (error) {
        debug('deepai mkdir failed', hostPath, error && error.message);
      }
    }
    if (created > 0) setTimeout(() => { deepAiSyncOnce(config).catch(() => {}); }, 150);
  } catch (error) {
    debug('deepai sync failed', error && error.message ? error.message : error);
  } finally {
    deepAiCache.syncBusy = false;
  }
}

function startDeepAiSync(config) {
  if (!config.deepai) return null;
  const tick = () => { deepAiSyncOnce(config).catch(() => {}); };
  tick();
  const timer = setInterval(tick, Math.min(10000, Math.max(1000, Number(config.deepaiSyncMs) || 2000)));
  timer.unref?.();
  return timer;
}

function tmux(args, timeoutMs = 15000) {
  if (!tmuxBinary) {
    const found = resolveExecutable(loadConfig().tmux, 'tmux');
    if (!found) throw new Error('tmux was not found. Install it in Termux: pkg install tmux');
    tmuxBinary = found;
  }
  return runProcess(tmuxBinary, args, { timeoutMs });
}

async function capturePane(session) {
  const result = await tmux(['capture-pane', '-p', '-J', '-t', session], 10000);
  if (result.code !== 0) return null;
  return stripAnsi(result.stdout);
}

async function paneId(session) {
  const result = await tmux(['list-panes', '-t', session, '-F', '#{pane_pid}'], 8000);
  if (result.code !== 0) return null;
  const pid = Number.parseInt(String(result.stdout || '').trim().split(/\s+/)[0], 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function normalizePrompt(text) {
  return String(text == null ? '' : text)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u001B]/g, '')
    .replace(/\[201~/g, ' ');
}

function slugify(value) {
  const slug = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return slug || 'task';
}

function chatRootsFor(folder, config) {
  const base = path.join(manicodeDir(config), 'projects');
  const key = `${path.basename(folder)}--${createHash('sha256').update(path.resolve(folder)).digest('hex').slice(0, 12)}`;
  return [path.join(base, key, 'chats'), path.join(base, path.basename(folder), 'chats')];
}

function statSafe(file) {
  try { return fs.statSync(file); } catch { return null; }
}

function chatDirFor(roots, conversationId) {
  if (!conversationId || !SAFE_ID.test(conversationId)) return null;
  for (const chats of roots) {
    const dir = path.join(chats, conversationId);
    if (statSafe(path.join(dir, 'chat-meta.json')) || statSafe(path.join(dir, 'run-state.json')) || statSafe(path.join(dir, 'log.jsonl'))) {
      return dir;
    }
  }
  return null;
}

function findNewChatId(roots, existingIds, sinceMs) {
  const candidates = [];
  for (const chats of roots) {
    let entries;
    try { entries = fs.readdirSync(chats, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory() || !SAFE_ID.test(entry.name) || existingIds.has(entry.name)) continue;
      const dir = path.join(chats, entry.name);
      const times = ['chat-meta.json', 'run-state.json', 'log.jsonl']
        .map((name) => statSafe(path.join(dir, name)))
        .filter(Boolean)
        .map((stat) => stat.mtimeMs);
      if (!times.length) continue;
      const mtimeMs = Math.max(...times);
      if (mtimeMs < sinceMs - 3000) continue;
      candidates.push({ id: entry.name, mtimeMs });
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0] ? candidates[0].id : null;
}

function readJsonFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function readLogText(chatDir, fromByte) {
  const file = path.join(chatDir, 'log.jsonl');
  let buffer;
  try { buffer = fs.readFileSync(file); } catch { return ''; }
  let start = Math.max(0, buffer.length - 64 * 1024);
  if (Number.isFinite(fromByte) && fromByte >= 0 && buffer.length > fromByte) {
    start = Math.max(start, Math.min(fromByte, buffer.length));
  }
  return buffer.subarray(start).toString('utf8');
}

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}

function turnStateString(state) {
  const sessionState = asRecord(state.sessionState);
  const mainAgentState = asRecord(state.mainAgentState) || asRecord(sessionState && sessionState.mainAgentState);
  const candidates = [
    mainAgentState && mainAgentState.turnState,
    mainAgentState && mainAgentState.status,
    mainAgentState && mainAgentState.state,
    sessionState && sessionState.turnState,
    sessionState && sessionState.status,
    state.turnState,
    state.status,
    sessionState && sessionState.mainAgentState,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate) return candidate;
  }
  return '';
}

function assistantText(message) {
  const parts = Array.isArray(message.parts) ? message.parts : Array.isArray(message.content) ? message.content : undefined;
  const text = typeof message.text === 'string' ? message.text
    : typeof message.content === 'string' ? message.content
      : parts ? parts.map((part) => (part && typeof part.text === 'string' ? part.text : '')).filter(Boolean).join('') : '';
  return typeof text === 'string' && text ? text : '';
}

function assistantMessageFromState(state) {
  const output = asRecord(state.output);
  if (!output || output.type !== 'lastMessage' || !Array.isArray(output.value)) return '';
  for (const value of [...output.value].reverse()) {
    const message = asRecord(value);
    if (message && message.role === 'assistant') {
      const text = assistantText(message);
      if (text) return text;
    }
  }
  return '';
}

function latestAssistantFromLog(text) {
  let latest = '';
  for (const line of String(text || '').split(/\r?\n/)) {
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    const message = asRecord(record);
    if (message && message.role === 'assistant') {
      const reply = assistantText(message);
      if (reply) latest = reply;
    }
  }
  return latest;
}

function assistantLastMessageSentAt(state) {
  const output = asRecord(state.output);
  if (!output || output.type !== 'lastMessage' || !Array.isArray(output.value)) return undefined;
  const timestamps = output.value.flatMap((value) => {
    const message = asRecord(value);
    if (!message || message.role !== 'assistant') return [];
    const sentAt = message.sentAt;
    const parsed = typeof sentAt === 'string' ? Date.parse(sentAt) : Number.NaN;
    const numeric = typeof sentAt === 'number' ? sentAt
      : typeof sentAt === 'string' && /^\d+(?:\.\d+)?$/.test(sentAt) ? Number(sentAt) : Number.NaN;
    const timestamp = Number.isFinite(parsed) ? parsed
      : Number.isFinite(numeric) ? (numeric < 1_000_000_000_000 ? numeric * 1000 : numeric) : Number.NaN;
    return Number.isFinite(timestamp) ? [timestamp] : [];
  });
  return timestamps.length ? Math.max(...timestamps) : undefined;
}

function detectRateLimit(text) {
  const raw = stripAnsi(text);
  if (RATE_LIMIT.test(raw) || RATE_LIMIT_SOFT.test(raw.slice(-4096))) {
    return 'Freebuff is rate-limited or at capacity. Wait for the quota window to reset, or choose another model, then try again.';
  }
  return '';
}

function cleanupStaleLeases(config) {
  const dir = manicodeDir(config);
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const match = /^freebuff-live-(\d+)\.json$/.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch (error) {
      alive = Boolean(error && error.code === 'EPERM');
    }
    if (!alive) {
      try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* best effort */ }
    }
  }
}

async function stopSession(session) {
  if (!session) return;
  try { await tmux(['send-keys', '-t', session, 'C-c'], 5000); } catch { /* session may be gone */ }
  await sleep(250);
  try { await tmux(['kill-session', '-t', session], 5000); } catch { /* session may be gone */ }
}

async function runTask(config, task) {
  const taskId = String(task.id || '');
  const title = cleanText(task.title, 80) || 'Freebuff task';
  const prompt = normalizePrompt(task.prompt);
  const session = `harbor-${taskId.replace(/[^A-Za-z0-9_-]/g, '').slice(-12) || Date.now().toString(36)}`;
  const root = path.resolve(expandHome(config.root));
  const folder = path.join(root, `${slugify(title)}-${taskId.slice(-6)}`);
  const { tmux: tmuxPath, freebuff: freebuffPath } = toolPaths(config);

  let lastPane = '';
  let lastReportAt = 0;
  let reportedConversationId = null;
  let panePid = null;

  async function report(status, extra = {}) {
    const payload = {
      taskId,
      status,
      cwd: folder,
      pid: panePid || undefined,
      conversationId: extra.conversationId || reportedConversationId || undefined,
      error: extra.error || undefined,
      output: extra.output || undefined,
      pane: extra.pane !== undefined ? extra.pane : lastPane,
      helper: await helperInfo(config),
    };
    lastReportAt = Date.now();
    try {
      const result = await harborRequest(config, '/api/termux/report', payload, 15000);
      if (!result.ok) {
        console.error(`[harbor-termux] report failed: HTTP ${result.status} ${cleanText(result.body && result.body.error, 160)}`);
      }
    } catch (error) {
      console.error(`[harbor-termux] report failed: ${cleanText(error && error.message, 160)}`);
    }
  }

  log(`Task ${taskId}: ${title}`);
  debug('runTask start', taskId, folder);
  try {
    if (!tmuxPath) throw new Error('tmux was not found. Install it in Termux: pkg install tmux');
    if (!freebuffPath) throw new Error('Freebuff CLI was not found. Install it for Termux first (see termux/README.md), then check: freebuff --version');
    tmuxBinary = tmuxPath;
    fs.mkdirSync(folder, { recursive: true });
    await report('starting', { pane: '' });

    try { await tmux(['kill-session', '-t', session], 5000); } catch { /* no old session */ }
    const proxyUrl = await startFreebuffProxy();
    const proxyEnv = Object.entries(freebuffProxyEnv(proxyUrl))
      .map(([key, value]) => `${key}=${shellQuote(value)}`)
      .join(' ');
    const command = `exec env ${proxyEnv} ${shellQuote(freebuffPath)} --cwd ${shellQuote(folder)}`;
    const started = await tmux(['new-session', '-d', '-s', session, '-x', '160', '-y', '48', '-c', folder, command], 20000);
    if (started.code !== 0) {
      throw new Error(`Could not start Freebuff in tmux: ${cleanText(started.stderr || started.stdout, 200)}`);
    }
    activeSession = session;
    await sleep(400);
    panePid = await paneId(session);
    if (panePid) await report('starting', { pane: '' });

    // Wait for the Freebuff composer.
    const readyDeadline = Date.now() + READY_TIMEOUT_MS;
    let ready = false;
    let notSignedIn = false;
    let lastTakeoverAt = 0;
    while (Date.now() < readyDeadline) {
      const pane = await capturePane(session);
      if (pane === null) break;
      lastPane = tailText(pane, MAX_PANE_CHARS);
      if (NEEDS_LOGIN.test(pane)) {
        notSignedIn = true;
        break;
      }
      if (ALREADY_RUNNING.test(pane) && !READY_PROMPT.test(pane) && Date.now() - lastTakeoverAt > 2000) {
        lastTakeoverAt = Date.now();
        try { await tmux(['send-keys', '-t', session, 'Enter'], 5000); } catch { /* retry next loop */ }
      }
      if (READY_PROMPT.test(pane) && !CONNECTING.test(pane)) {
        ready = true;
        break;
      }
      if (Date.now() - lastReportAt > HEARTBEAT_MS) await report('starting');
      await sleep(500);
    }
    if (!ready) {
      const pane = await capturePane(session);
      lastPane = pane === null ? lastPane : tailText(pane, MAX_PANE_CHARS);
      const error = notSignedIn
        ? 'Freebuff is not signed in. Run "freebuff login" in Termux, then try again.'
        : `Freebuff did not become ready in Termux${lastPane ? `: ${cleanText(lastPane.slice(-260), 220)}` : '.'}`;
      await stopSession(session);
      activeSession = null;
      cleanupStaleLeases(config);
      await report('failed', { error, pane: lastPane });
      log(`Task ${taskId} failed: ${error}`);
      return;
    }

    const roots = chatRootsFor(folder, config);
    const existingIds = new Set();
    for (const chats of roots) {
      try {
        for (const entry of fs.readdirSync(chats, { withFileTypes: true })) {
          if (entry.isDirectory()) existingIds.add(entry.name);
        }
      } catch { /* no chats yet */ }
    }

    await report('running', { pane: lastPane });
    const submitTime = Date.now();
    const promptNeedle = normalizePrompt(prompt).split(/\r?\n/).find((line) => line.trim().length >= 12);
    const sent = await tmux(['send-keys', '-t', session, '-l', `\x1b[200~${prompt}\x1b[201~`], 15000);
    if (sent.code !== 0) throw new Error(`Could not type the task into Freebuff: ${cleanText(sent.stderr, 160)}`);
    await sleep(600);
    const enter = await tmux(['send-keys', '-t', session, 'Enter'], 8000);
    if (enter.code !== 0) throw new Error(`Could not submit the task in Freebuff: ${cleanText(enter.stderr, 160)}`);

    const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : DEFAULT_TASK_TIMEOUT_MS;
    const deadline = submitTime + timeoutMs;
    const baseline = {
      capturedAtMs: submitTime,
      runStateMtimeMs: 0,
      logBytes: 0,
      logMtimeMs: 0,
      assistantSentAtMs: undefined,
    };
    let conversationId = null;
    let baselineTaken = false;
    let sawActive = false;
    let outcome = null;

    while (Date.now() < deadline) {
      const pane = await capturePane(session);
      if (pane === null) {
        outcome = { status: 'failed', error: 'The Freebuff CLI exited before the task finished.' };
        break;
      }
      lastPane = tailText(pane, MAX_PANE_CHARS);
      const paneRateLimit = detectRateLimit(pane);
      if (paneRateLimit) {
        outcome = { status: 'failed', error: paneRateLimit };
        break;
      }
      if (NEEDS_LOGIN.test(pane)) {
        outcome = { status: 'failed', error: 'Freebuff is not signed in. Run "freebuff login" in Termux, then try again.' };
        break;
      }
      if (!conversationId) {
        conversationId = findNewChatId(roots, existingIds, submitTime);
        if (conversationId && !baselineTaken) {
          const chatDir = chatDirFor(roots, conversationId);
          if (chatDir) {
            const state = readJsonFile(path.join(chatDir, 'run-state.json'));
            const runStat = statSafe(path.join(chatDir, 'run-state.json'));
            const logStat = statSafe(path.join(chatDir, 'log.jsonl'));
            baseline.runStateMtimeMs = runStat ? runStat.mtimeMs : 0;
            baseline.logBytes = logStat ? logStat.size : 0;
            baseline.logMtimeMs = logStat ? logStat.mtimeMs : 0;
            const sentAt = assistantLastMessageSentAt(state);
            baseline.assistantSentAtMs = sentAt;
            baselineTaken = true;
            reportedConversationId = conversationId;
            await report('running', { conversationId, pane: lastPane });
          }
        }
      }
      if (conversationId) {
        const chatDir = chatDirFor(roots, conversationId);
        if (chatDir) {
          const state = readJsonFile(path.join(chatDir, 'run-state.json'));
          const logText = readLogText(chatDir, baselineTaken ? baseline.logBytes : 0);
          const logRateLimit = detectRateLimit(logText);
          if (logRateLimit) {
            outcome = { status: 'failed', error: logRateLimit };
            break;
          }
          if (SESSION_OVER.test(logText) || SESSION_OVER.test(pane)) {
            outcome = { status: 'failed', error: 'Freebuff ended the session and is holding queued messages until rejoin. Restart Freebuff in Termux, then try again.' };
            break;
          }
          const turnState = turnStateString(state).toLowerCase();
          const runStat = statSafe(path.join(chatDir, 'run-state.json'));
          const logStat = statSafe(path.join(chatDir, 'log.jsonl'));
          const progressed = Boolean(logStat && baselineTaken && (logStat.size > baseline.logBytes || logStat.mtimeMs > baseline.logMtimeMs))
            || Boolean(runStat && baselineTaken && runStat.mtimeMs > baseline.runStateMtimeMs)
            || Boolean(logStat && logStat.mtimeMs >= submitTime);
          const currentSentAt = assistantLastMessageSentAt(state);
          const freshAssistant = currentSentAt !== undefined && (baseline.assistantSentAtMs !== undefined
            ? currentSentAt > baseline.assistantSentAtMs
            : currentSentAt >= baseline.capturedAtMs);
          if (freshAssistant || (/Main prompt finished/i.test(logText) && progressed)) {
            const message = freshAssistant
              ? assistantMessageFromState(state)
              : latestAssistantFromLog(readLogText(chatDir, 0)) || assistantMessageFromState(state);
            outcome = { status: 'done', output: message || '', conversationId };
            break;
          }
          if (turnState && ACTIVE_STATES.has(turnState)) sawActive = true;
          if (turnState && FAILED_STATES.has(turnState) && (progressed || sawActive)) {
            outcome = { status: 'failed', error: 'The Freebuff CLI reported a failure outcome.' };
            break;
          }
          if (turnState && CANCELLED_STATES.has(turnState) && (progressed || sawActive)) {
            outcome = { status: 'failed', error: 'The Freebuff task was cancelled.' };
            break;
          }
          if (turnState && WAITING_STATES.has(turnState) && (progressed || sawActive)) {
            outcome = { status: 'done', output: assistantMessageFromState(state), conversationId };
            break;
          }
          if (turnState && DONE_STATES.has(turnState) && (progressed || sawActive)) {
            outcome = { status: 'done', output: assistantMessageFromState(state), conversationId };
            break;
          }
        }
      } else if (Date.now() - submitTime > CONVERSATION_GRACE_MS) {
        // Fallback when Freebuff keeps the turn only in the TUI: the composer is
        // back and the task text is no longer in the input line.
        const needleGone = !promptNeedle || !pane.includes(promptNeedle);
        if (READY_PROMPT.test(pane) && !CONNECTING.test(pane) && needleGone) {
          outcome = { status: 'done', output: pane };
          break;
        }
      }
      if (Date.now() - lastReportAt > HEARTBEAT_MS) {
        await report('running', { conversationId: conversationId || undefined });
      }
      await sleep(1500);
    }

    if (!outcome) {
      outcome = { status: 'failed', error: 'The Freebuff task timed out. Check the Termux pane for its state, then try again.' };
    }
    await stopSession(session);
    activeSession = null;
    cleanupStaleLeases(config);
    await report(outcome.status, {
      conversationId: outcome.conversationId || reportedConversationId || undefined,
      error: outcome.error,
      output: outcome.output ? stripAnsi(outcome.output).slice(-MAX_OUTPUT_CHARS) : undefined,
      pane: lastPane,
    });
    if (outcome.status === 'done') {
      log(`Task ${taskId} done${outcome.conversationId ? ` (chat ${outcome.conversationId})` : ''}.`);
    } else {
      log(`Task ${taskId} failed: ${outcome.error || 'unknown error'}`);
    }
  } catch (error) {
    activeSession = null;
    try { await stopSession(session); } catch { /* best effort */ }
    cleanupStaleLeases(config);
    const message = cleanText(error && error.message ? error.message : error, 380) || 'The Termux helper failed to run the task.';
    await report('failed', { error: message });
    log(`Task ${taskId} failed: ${message}`);
  }
}

async function cmdSetup(args) {
  const current = loadConfig();
  const next = { ...current };
  if (args.url) next.url = String(args.url).replace(/\/+$/, '');
  if (args.root) next.root = expandHome(args.root);
  if (args.freebuff) next.freebuff = args.freebuff;
  if (args.tmux) next.tmux = args.tmux;
  let rawToken = args.token;
  let token = rawToken === undefined ? undefined : cleanBridgeToken(rawToken);
  if (rawToken === undefined && process.stdin.isTTY) {
    const keepHint = next.token ? ' (press Enter to keep the saved token)' : '';
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const answer = await ask(`Paste the Termux bridge token from Harbor Settings${keepHint}: `);
      if (!answer) {
        if (next.token) { token = next.token; break; }
        console.log('[harbor-termux] No token entered. Copy it in Harbor Settings → Termux bridge, then paste it here.');
        continue;
      }
      const cleaned = cleanBridgeToken(answer);
      if (isValidBridgeToken(cleaned)) { token = cleaned; break; }
      console.log(`[harbor-termux] That token has ${cleaned.length} characters. A bridge token has 64 characters: only 0-9 and a-f. Paste it again, or press Ctrl+C and run setup later.`);
    }
    if (!isValidBridgeToken(token)) {
      throw new Error('A valid bridge token is required. In Harbor, open Settings → Termux bridge, tap Copy token, then run setup again.');
    }
  }
  if (rawToken !== undefined && String(rawToken).trim() !== '') {
    if (!isValidBridgeToken(token)) {
      throw new Error(`That token has ${token.length} characters. A bridge token has 64 characters: only 0-9 and a-f. In Harbor, open Settings → Termux bridge, tap Copy token, then run setup again. Do not add < > or quotes.`);
    }
  }
  if (token !== undefined) next.token = token;
  if (!next.token) throw new Error('A bridge token is required. Copy it from Harbor Settings → Termux bridge.');
  saveConfig(next);
  console.log(`Saved ${CONFIG_PATH}`);
  console.log(`  Harbor URL: ${next.url}`);
  console.log(`  Task root:  ${path.resolve(expandHome(next.root))}`);
  console.log(`  Token:      ${next.token.slice(0, 6)}…${next.token.slice(-4)}`);
  const healthy = await cmdDoctor({ ...args, json: false }, next, { quietOk: true });
  return healthy ? 0 : 0; // setup still succeeds when the Harbor app is not open yet
}

async function cmdDoctor(args, configOverride, options = {}) {
  const config = configOverride || loadConfig();
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: String(detail || '') });

  const major = Number.parseInt(String(process.versions.node || '0').split('.')[0], 10) || 0;
  add('node', major >= 20, `v${process.versions.node}${major >= 20 ? '' : ' (Node 20 or newer is needed)'}`);
  add('config', fs.existsSync(CONFIG_PATH), CONFIG_PATH);

  const { tmux: tmuxPath, freebuff: freebuffPath } = toolPaths(config);
  let tmuxVersion = '';
  if (tmuxPath) {
    const result = await runProcess(tmuxPath, ['-V'], { timeoutMs: 8000 });
    tmuxVersion = cleanText(result.stdout || result.stderr, 40);
    add('tmux', result.code === 0, tmuxVersion || 'did not answer');
  } else {
    add('tmux', false, 'not found. Run in Termux: pkg install tmux');
  }

  let freebuffVersion = '';
  if (freebuffPath) {
    const result = await runProcess(freebuffPath, ['--version'], { timeoutMs: 20000 });
    freebuffVersion = versionFrom(result.stdout || result.stderr);
    add('freebuff', result.code === 0, freebuffVersion || cleanText(result.stderr || result.stdout, 120) || 'did not answer');
  } else {
    add('freebuff', false, 'not found. Install the Freebuff CLI for Termux (see termux/README.md) and check: freebuff --version');
  }

  if (config.deepai) {
    const installed = deepAiInstalled(config);
    const layout = deepAiLayout(config);
    add('deepai', installed, installed
      ? `DeepAI Code is installed in ${layout.distro}; the helper starts its server`
      : 'not installed. Run: node ~/harbor-termux-bridge.mjs deepai install');
  }

  const tokenLooksValid = isValidBridgeToken(config.token);
  add('token', Boolean(config.token), config.token
    ? (tokenLooksValid ? 'configured' : `has ${config.token.length} characters, but a bridge token has 64. Run setup again and paste the token from Harbor Settings.`)
    : 'missing. Run setup with the token from Harbor Settings.');

  let harborDetail = 'not checked without a token';
  let harborOk = false;
  if (config.token && !tokenLooksValid) {
    harborDetail = 'not checked because the saved token is not valid';
  } else if (config.token) {
    try {
      const info = {
        version: HELPER_VERSION,
        freebuffVersion: freebuffVersion || null,
        freebuffPath: freebuffPath || null,
        root: expandHome(config.root),
        tmux: tmuxVersion || null,
        platform: process.platform,
      };
      const result = await harborRequest(config, '/api/termux/ping', { helper: info }, 10000);
      if (result.status === 401) {
        harborDetail = `Harbor rejected the token (${config.token.slice(0, 6)}…${config.token.slice(-4)}). In Harbor, open Settings → Termux bridge, tap New token, tap Copy token, then run setup again and paste it.`;
      } else if (result.ok) {
        harborOk = true;
        harborDetail = `${config.url} reachable`;
      } else {
        harborDetail = `HTTP ${result.status}: ${cleanText(result.body && result.body.error, 160)}`;
      }
    } catch (error) {
      harborDetail = `cannot reach ${config.url}. Open the Harbor app first. (${cleanText(error && error.message, 120)})`;
    }
  }
  add('harbor', harborOk, harborDetail);

  const ok = checks.every((check) => check.ok);
  if (args.json) {
    console.log(JSON.stringify({ ok, helperVersion: HELPER_VERSION, config: CONFIG_PATH, checks }, null, 2));
  } else {
    console.log(`Harbor Termux bridge ${HELPER_VERSION} doctor`);
    for (const check of checks) {
      console.log(`  ${check.ok ? '[ok]  ' : '[fail]'} ${check.name}: ${check.detail}`);
    }
    if (ok) console.log('Ready. Start the helper with: node ~/harbor-termux-bridge.mjs run');
    else if (!options.quietOk) console.log('Fix the failed checks, then run doctor again.');
  }
  return ok;
}

async function cmdDeepAi(args) {
  const config = loadConfig();
  const sub = String(args._[1] || 'status').toLowerCase();
  let layout = deepAiLayout(config);

  if (sub === 'status') {
    const status = await deepAiProbe(config);
    const lines = [
      'DeepAI Code on Termux',
      `  installed: ${status.installed ? 'yes' : 'no'}`,
      `  server: ${status.running ? `running (v${status.version || '?'})` : 'not running'}`,
      `  signed in: ${status.authenticated ? 'yes' : 'no'}`,
      `  workspace: ${layout.workspace}`,
    ];
    if (status.running && !status.authenticated) lines.push('  sign-in: run "node ~/harbor-termux-bridge.mjs deepai open" to open a new link in the browser');
    if (status.error) lines.push(`  error: ${status.error}`);
    console.log(lines.join('\n'));
    if (args.json) console.log(JSON.stringify(status, null, 2));
    return status.running ? 0 : 1;
  }

  if (sub === 'check') {
    const status = await deepAiProbe(config);
    const lines = [
      `DeepAI sign-in check (helper ${HELPER_VERSION})`,
      `  installed: ${status.installed ? 'yes' : 'no'}`,
      `  server: ${status.running ? `running (v${status.version || '?'})` : 'not running'}`,
      `  signed in: ${status.authenticated ? 'yes' : 'no'}`,
      `  data folder: ${layout.baseDir}`,
      `  database file: ${fs.existsSync(layout.dbFile) ? 'yes' : 'no'}`,
    ];
    if (!status.running) {
      lines.push('  start it first: node ~/harbor-termux-bridge.mjs deepai start');
      console.log(lines.join('\n'));
      return 1;
    }
    if (status.authenticated) {
      lines.push('  DeepAI account is already signed in.');
      console.log(lines.join('\n'));
      return 0;
    }
    try {
      const probe = await mintDeepAiPairingUrl(config, { label: 'harbor-check' });
      lines.push('  new token made: yes');
      const check = await verifyDeepAiPairingCredential(config, probe.credential);
      if (check.ok) {
        lines.push('  server accepts new token: yes');
        deepAiCache.mintVerified = true;
        deepAiCache.mintError = '';
      } else {
        const why = check.status ? `HTTP ${check.status}${check.detail ? ` ${check.detail}` : ''}` : check.detail;
        lines.push(`  server accepts new token: no (${why || 'no answer'})`);
      }
    } catch (error) {
      lines.push(`  new token made: no (${cleanText(error && error.message ? error.message : error, 220)})`);
    }
    console.log(lines.join('\n'));
    return 0;
  }

  if (sub === 'knowledge') {
    if (!layout.rootfs || !fs.existsSync(layout.rootfs)) {
      throw new Error('DeepAI Code is not installed in Termux. Run: node ~/harbor-termux-bridge.mjs deepai install');
    }
    const content = await readDeepAiKnowledge(args);
    const targets = deepAiKnowledgeTargets(layout);
    let changed = 0;
    let tooBig = 0;
    for (const file of targets) {
      const result = writeDeepAiKnowledge(file, content);
      if (result.changed) changed += 1;
      if (result.bytes > DEEPAI_KNOWLEDGE_SOFT_MAX_BYTES) tooBig += 1;
    }
    console.log(`Harbor knowledge saved for DeepAI (${Buffer.byteLength(content)} bytes).`);
    console.log(`  AGENTS.md files updated: ${changed} of ${targets.length}`);
    console.log('  DeepAI reads these notes from its global instruction files and its DeepAI chat folders.');
    if (tooBig) console.log(`  Warning: ${tooBig} AGENTS.md file(s) are larger than 64 KB. DeepAI can ignore a file that large.`);
    console.log('Start a new DeepAI chat so DeepAI reads the notes.');
    return 0;
  }

  if (sub === 'install') {
    const proot = resolveExecutable(config.deepaiProotDistro, 'proot-distro');
    if (!layout.rootfs) {
      throw new Error('Cannot find the proot-distro rootfs path. Set deepaiRootfs in ~/.config/harbor-termux-bridge.json.');
    }
    if (!fs.existsSync(layout.rootfs)) {
      if (!proot) throw new Error('proot-distro was not found. Run in Termux: pkg install -y proot-distro');
      log(`Installing ${layout.distro} with proot-distro. This downloads about 150 MB.`);
      const install = await runProcess(proot, ['install', layout.distro], { timeoutMs: 0 });
      if (install.code !== 0) {
        throw new Error(`proot-distro install failed (exit ${install.code}): ${cleanText(install.stderr || install.stdout, 240)}`);
      }
    }
    if (!deepAiInstalled(config) || args.force) {
      if (!proot) throw new Error('proot-distro was not found. Run in Termux: pkg install -y proot-distro');
      log('Installing DeepAI Code (ARM64) inside proot. This downloads about 320 MB and can take several minutes.');
      const innerHome = layout.distroHome.replace(/\/+$/, '');
      const script = `set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends ca-certificates curl
mkdir -p /tmp/harbor-deepai
curl -fsSL -o /tmp/harbor-deepai/deepai.deb "https://deepai.org/download/deepai-code/linux-arm64-deb"
dpkg -i /tmp/harbor-deepai/deepai.deb || apt-get install -f -y
rm -rf /tmp/harbor-deepai
mkdir -p ${shellQuote(`${innerHome}/.deepai-code`)} ${shellQuote(layout.workspace)}
test -x "/opt/DeepAI Code/deepai-code"`;
      const result = await runProcess(proot, ['login', layout.distro, '--', 'bash', '-lc', script], { timeoutMs: 0 });
      if (result.code !== 0) {
        throw new Error(`DeepAI Code install failed (exit ${result.code}): ${cleanText(result.stderr || result.stdout, 240)}`);
      }
      if (!deepAiInstalled(config)) throw new Error('DeepAI Code was installed, but its app file was not found.');
      log('DeepAI Code is installed.');
    }
    layout = deepAiLayout(config);
    writeDeepAiServeScript(config, layout);
    saveConfig({ ...config, deepai: true });
    const status = await deepAiProbe(config);
    console.log(`DeepAI Code is ready in Termux${status.running ? ` (v${status.version})` : ''}.`);
    console.log('Start it with: node ~/harbor-termux-bridge.mjs deepai start');
    return 0;
  }

  if (sub === 'start' || sub === 'pair' || sub === 'open' || sub === 'restart') {
    const status = await ensureDeepAiServer(config);
    console.log(`DeepAI Code server is running at ${status.origin || `http://127.0.0.1:${layout.port}`}${status.version ? ` (v${status.version})` : ''}.`);
    if (status.authenticated) {
      console.log('DeepAI account: signed in.');
    } else {
      try {
        let url = '';
        if (sub === 'pair' || sub === 'open') {
          await probeDeepAiPairing(config);
          const minted = await mintDeepAiPairingUrl(config);
          deepAiCache.pairing = { ...minted, base: deepAiPairBase(layout), mintedAt: Date.now() };
          deepAiCache.pairingFailedAt = 0;
          deepAiCache.mintVerified = true;
          deepAiCache.mintError = '';
          url = minted.url;
        } else {
          url = await freshDeepAiPairingUrl(config);
        }
        if (url) {
          console.log(`Open this link in the phone browser to sign in to DeepAI. It works once and expires in about ${Math.round(DEEPAI_PAIR_TTL_MS / 60000)} minutes:`);
          console.log(url);
          console.log('Do not paste this link into the DeepAI pairing token box. Open it in the browser address bar.');
          if (sub === 'open') {
            const opener = resolveExecutable('termux-open-url', 'termux-open-url');
            if (!opener) {
              console.log('Could not open the browser automatically: termux-open-url was not found. Copy the link above into the browser address bar.');
            } else {
              const opened = await runProcess(opener, [url], { timeoutMs: 15000 });
              if (opened.code === 0) {
                console.log('The phone browser is open now. Finish the DeepAI sign-in there, then return to Harbor and tap Refresh.');
              } else {
                console.log(`Could not open the browser automatically (${cleanText(opened.stderr || opened.stdout, 140) || `exit ${opened.code}`}). Copy the link above into the browser address bar.`);
              }
            }
          }
        } else {
          console.log('Could not make a DeepAI sign-in link now. Run "node ~/harbor-termux-bridge.mjs deepai check" to see why.');
        }
      } catch (error) {
        console.log(`Could not make a DeepAI sign-in link: ${cleanText(error && error.message ? error.message : error, 200)}`);
      }
    }
    return 0;
  }

  if (sub === 'stop') {
    const tmuxPath = resolveExecutable(config.tmux, 'tmux');
    if (tmuxPath) {
      tmuxBinary = tmuxPath;
      await tmux(['kill-session', '-t', DEEPAI_SESSION], 5000);
    }
    console.log('DeepAI Code server stopped.');
    return 0;
  }

  throw new Error(`Unknown deepai command "${sub}". Use: deepai install | start | stop | status | open | pair | check | knowledge`);
}

async function cmdLogin() {
  const config = loadConfig();
  const { freebuff } = toolPaths(config);
  if (!freebuff) throw new Error('Freebuff CLI was not found. Install it for Termux first (see termux/README.md), then check: freebuff --version');
  const proxy = await startFreebuffProxy();
  log(`Starting Freebuff login with the local DNS fix proxy ${proxy}.`);
  // Async spawn: the proxy lives in this process and must keep serving.
  const child = spawn(freebuff, ['login'], {
    stdio: 'inherit',
    env: { ...process.env, ...freebuffProxyEnv(proxy) },
  });
  process.exitCode = await new Promise((resolve) => {
    child.on('error', (error) => {
      console.error(`[harbor-termux] Could not start Freebuff: ${cleanText(error && error.message, 160)}`);
      resolve(1);
    });
    child.on('exit', (code, signal) => resolve(typeof code === 'number' ? code : (signal ? 1 : 0)));
  });
}

async function cmdRun(args) {
  const config = loadConfig();
  if (!config.token) {
    throw new Error(`No bridge token in ${CONFIG_PATH}. Run: node harbor-termux-bridge.mjs setup --token <TOKEN>`);
  }
  const doctorOk = await cmdDoctor({ json: false }, config, { quietOk: true });
  if (!doctorOk) {
    console.error('[harbor-termux] Some checks failed. Fix them before running the bridge. "doctor" shows details.');
  }
  const { freebuff } = toolPaths(config);
  if (!freebuff) throw new Error('Freebuff CLI was not found. Install it for Termux first (see termux/README.md).');
  const tmuxPath = resolveExecutable(config.tmux, 'tmux');
  if (!tmuxPath) throw new Error('tmux was not found. Run in Termux: pkg install tmux');
  tmuxBinary = tmuxPath;
  versionCache = { at: 0, freebuffVersion: '', tmuxVersion: '' };
  await helperInfo(config, true);
  log(`Bridge ${HELPER_VERSION} running. Harbor: ${config.url}. Root: ${path.resolve(expandHome(config.root))}`);
  try {
    log(`Freebuff DNS fix proxy: ${await startFreebuffProxy()}`);
  } catch (error) {
    console.error(`[harbor-termux] Could not start the Freebuff DNS proxy on ${FREEBUFF_PROXY_HOST}:${FREEBUFF_PROXY_PORT}: ${cleanText(error && error.message, 120)}`);
  }
  log('Waiting for Freebuff tasks from Harbor. Keep Termux open (run termux-wake-lock).');
  if (config.deepai) log('DeepAI Code sync is on. It keeps the DeepAI server and sign-in ready for Harbor.');
  startDeepAiSync(config);
  console.log('Press Ctrl+C to stop.');

  let authFailures = 0;
  let lastNetworkLogAt = 0;
  let stopping = false;
  const onSignal = () => {
    stopping = true;
    if (activeSession && tmuxBinary) {
      try { spawnSync(tmuxBinary, ['kill-session', '-t', activeSession], { encoding: 'utf8', timeout: 4000, windowsHide: true }); } catch { /* exit anyway */ }
    }
    process.exit(130);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  while (!stopping) {
    const waitMs = Math.min(MAX_POLL_WAIT_MS, Math.max(1000, Number(config.pollWaitMs) || MAX_POLL_WAIT_MS));
    let response;
    try {
      debug('poll start', waitMs);
      response = await harborRequest(config, '/api/termux/poll', {
        helper: await helperInfo(config),
        waitMs,
      }, waitMs + 20000);
      debug('poll done', response.status, response.body && response.body.task ? response.body.task.id : 'no task');
    } catch (error) {
      debug('poll error', error && error.message);
      if (Date.now() - lastNetworkLogAt > 30000) {
        lastNetworkLogAt = Date.now();
        log(`Harbor is not reachable at ${config.url} (${cleanText(error && error.message, 100)}). Retrying. Open the Harbor app and keep it running.`);
      }
      await sleep(3000);
      continue;
    }
    if (response.status === 401) {
      authFailures += 1;
      console.error('[harbor-termux] Harbor rejected the bridge token. In Harbor, open Settings → Termux bridge, tap New token, tap Copy token, then run: node ~/harbor-termux-bridge.mjs setup');
      if (authFailures >= 3) {
        process.exitCode = 1;
        return;
      }
      await sleep(5000);
      continue;
    }
    authFailures = 0;
    if (!response.ok) {
      if (Date.now() - lastNetworkLogAt > 30000) {
        lastNetworkLogAt = Date.now();
        log(`Harbor answered HTTP ${response.status}${response.body && response.body.error ? `: ${cleanText(response.body.error, 160)}` : ''}. Retrying.`);
      }
      await sleep(3000);
      continue;
    }
    const task = response.body && response.body.task;
    if (task && task.id) {
      debug('runTask call', task.id);
      await runTask(config, task);
      debug('runTask returned', task.id);
      if (args.once) return;
    }
  }
}

function helpText() {
  return `Harbor Termux bridge helper ${HELPER_VERSION}

Runs Freebuff CLI tasks from Harbor on an Android phone.

Commands:
  setup [--token TOKEN] [--url URL] [--root DIR]
        Save the Harbor URL and bridge token, then check the setup.
        Get the token from Harbor Settings → Termux bridge.
  login
        Sign in to Freebuff from Termux with the local DNS fix proxy.
        Use this command instead of "freebuff login" on Android.
  run [--once]
        Poll Harbor for Freebuff tasks and run them in tmux. When DeepAI is
        installed, also syncs the DeepAI server, sign-in token, and chats.
        Run termux-wake-lock first so Android keeps Termux alive.
  deepai install
        Install proot Ubuntu and the official DeepAI Code ARM64 app, then
        enable the DeepAI server.
  deepai start | stop | status | open | pair | check | knowledge
        Start, stop, or check the DeepAI Code server on 127.0.0.1:3773.
        "open" makes a new sign-in link and opens it in the phone browser.
        "pair" prints the browser link to sign in to your DeepAI account.
        "check" tests if the server accepts new sign-in tokens.
        "knowledge" saves the Harbor working notes as AGENTS.md so DeepAI
        reads them in every new chat. Add --file PATH or --url URL to use
        your own notes.
  doctor [--json]
        Check node, tmux, freebuff, DeepAI (when enabled), the config,
        and the Harbor connection.
  help

Config file: ${CONFIG_PATH}
Environment:
  HARBOR_TERMUX_CONFIG   override the config file path
  FREEBUFF_CONFIG_DIR    Freebuff config folder (default ~/.config/manicode)

Task folders: <root>/<task-title>-<id> (default root ~/HarborChats).
One Freebuff task runs at a time. Close the Freebuff task in Termux only when
the helper reports it finished.`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = String(args._[0] || '').toLowerCase();
  if (!command || command === 'help' || args.help) {
    console.log(helpText());
    return;
  }
  if (command === 'setup') {
    process.exitCode = await cmdSetup(args);
    return;
  }
  if (command === 'doctor' || command === 'status') {
    const ok = await cmdDoctor(args);
    if (!ok) process.exitCode = 1;
    return;
  }
  if (command === 'login') {
    await cmdLogin();
    return;
  }
  if (command === 'run') {
    await cmdRun(args);
    return;
  }
  if (command === 'deepai') {
    process.exitCode = await cmdDeepAi(args);
    return;
  }
  throw new Error(`Unknown command "${command}". Run with --help.`);
}

main().catch((error) => {
  console.error(`[harbor-termux] ${error && error.message ? error.message : error}`);
  process.exitCode = 1;
});
