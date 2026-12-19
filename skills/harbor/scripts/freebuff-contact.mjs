#!/usr/bin/env node
// harbor Freebuff contact helper.
// Sends one task to the official Freebuff CLI on this computer through the
// locally installed freebuff-mcp bridge (CLI/PTY mode). It does not use the
// Freebuff Desktop window: the Desktop local API is locked to its own launch
// token. Node 22+, no extra dependencies beyond freebuff-mcp.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOME = os.homedir();
const APPDATA = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_DIR = path.join(SKILL_DIR, '.state');
const LOCK_FILE = path.join(STATE_DIR, 'freebuff-contact.lock');
const MAX_LOCK_AGE_MS = 20 * 60_000;

function firstFile(candidates) {
  for (const p of candidates) {
    if (!p) continue;
    try { if (fs.statSync(p).isFile()) return path.resolve(p); } catch {}
  }
  return null;
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return !!(err && err.code === 'EPERM'); }
}

// Only one Freebuff CLI run at a time. The lock is released in finally, and a
// dead owner or an old lock is treated as stale so a crash cannot block forever.
function acquireLock() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(LOCK_FILE, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      fs.closeSync(fd);
      return () => { try { fs.unlinkSync(LOCK_FILE); } catch {} };
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
      let info = null;
      try { info = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')); } catch {}
      const stale = !info || !processAlive(info.pid) || !info.at || Date.now() - info.at > MAX_LOCK_AGE_MS;
      if (stale) { try { fs.unlinkSync(LOCK_FILE); } catch {} continue; }
      throw new Error('Another Freebuff contact run is already in progress (pid ' + info.pid + '). Wait for it to finish before starting another.');
    }
  }
  throw new Error('Could not acquire the Freebuff contact lock. Retry in a moment.');
}

function findBridgeCli() {
  return firstFile([
    process.env.FREEBUFF_MCP_CLI,
    path.join(APPDATA, 'npm', 'node_modules', 'freebuff-mcp', 'dist', 'src', 'cli.js'),
    path.join(HOME, 'AppData', 'Roaming', 'npm', 'node_modules', 'freebuff-mcp', 'dist', 'src', 'cli.js'),
    '/usr/local/lib/node_modules/freebuff-mcp/dist/src/cli.js',
    '/usr/lib/node_modules/freebuff-mcp/dist/src/cli.js',
  ]);
}

function findFreebuffCli() {
  const configDir = process.env.FREEBUFF_CONFIG_DIR || path.join(HOME, '.config', 'manicode');
  const exe = process.platform === 'win32' ? 'freebuff.exe' : 'freebuff';
  const onPath = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
    .flatMap((dir) => [path.join(dir, exe), path.join(dir, 'freebuff')]);
  return firstFile([
    process.env.FREEBUFF_CLI_PATH,
    path.join(configDir, exe),
    ...onPath,
  ]);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function freebuffVersion(cliPath) {
  try {
    const r = spawnSync(cliPath, ['--version'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    const m = String(r.stdout || '').trim().match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/);
    if (m) return m[0];
  } catch {}
  const meta = readJson(path.join(HOME, '.config', 'manicode', 'freebuff-metadata.json'));
  return meta && meta.version ? String(meta.version) : null;
}

function bridgeVersion(bridgeCli) {
  const pkg = readJson(path.resolve(path.dirname(bridgeCli), '..', '..', 'package.json'));
  return pkg && pkg.version ? String(pkg.version) : null;
}

async function desktopStatus() {
  const log = path.join(APPDATA, 'Freebuff', 'logs', 'orchestrator-stderr.log');
  let port = null;
  try {
    const text = fs.readFileSync(log, 'utf8');
    const matches = [...text.matchAll(/127\.0\.0\.1:(\d+)/g)];
    if (matches.length) port = Number(matches[matches.length - 1][1]);
  } catch {}
  if (!port || port <= 0 || port > 65535) return { running: false, port: null };
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
    return { running: true, port, status: res.status };
  } catch {
    return { running: false, port };
  }
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

class Bridge {
  constructor(bridgeCli, cwd, cliPath) {
    this.child = spawn(process.execPath, [bridgeCli, 'serve'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        FREEBUFF_PROJECT_ROOT: cwd,
        FREEBUFF_MCP_CLI_MODE: 'pty',
        ...(cliPath ? { FREEBUFF_CLI_PATH: cliPath } : {}),
      },
      windowsHide: true,
    });
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderr = '';
    this.exited = false;
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this.onData(chunk));
    this.child.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk).slice(-4000); });
    this.child.on('error', (err) => this.failAll(err));
    this.child.on('exit', (code, signal) => {
      this.exited = true;
      const detail = this.stderr.trim().split('\n').slice(-3).join(' | ');
      this.failAll(new Error(`freebuff-mcp bridge exited (code ${code}${signal ? ', ' + signal : ''})${detail ? ': ' + detail : ''}`));
    });
  }

  onData(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        p.resolve(msg);
      } else if (msg.id !== undefined && msg.method) {
        // Answer server-to-client requests so the bridge never waits on us.
        if (msg.method === 'ping') this.write({ jsonrpc: '2.0', id: msg.id, result: {} });
        else this.write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
      }
    }
  }

  write(obj) {
    if (this.exited) return;
    try { this.child.stdin.write(JSON.stringify(obj) + '\n'); } catch {}
  }

  request(method, params, timeoutMs = 30000) {
    if (this.exited) return Promise.reject(new Error('freebuff-mcp bridge is not running.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for freebuff-mcp ${method} after ${Math.round(timeoutMs / 1000)}s.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method, params) { this.write({ jsonrpc: '2.0', method, params }); }

  failAll(err) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  async initialize() {
    const res = await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'harbor-freebuff-contact', version: '1.0' },
    });
    if (res.error) throw new Error('freebuff-mcp initialize failed: ' + (res.error.message || JSON.stringify(res.error)));
    this.notify('notifications/initialized');
    return res.result;
  }

  async callTool(name, args, timeoutMs) {
    const res = await this.request('tools/call', { name, arguments: args }, timeoutMs);
    if (res.error) throw new Error((res.error && res.error.message) || JSON.stringify(res.error));
    return res.result;
  }

  async close(forceTree = false) {
    if (!this.child || this.exited) return;
    if (process.platform === 'win32' && forceTree && this.child.pid) {
      // Kill the bridge and its Freebuff CLI child together before the bridge exits.
      try { spawnSync('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
      return;
    }
    try { this.child.stdin.end(); } catch {}
    try { this.child.kill(); } catch {}
    await sleep(350);
  }
}

function parseToolResult(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  const text = ((result && result.content) || []).filter((c) => c && c.type === 'text').map((c) => c.text).join('\n').trim();
  if (!text) return result || {};
  try { return JSON.parse(text); } catch { return { message: text }; }
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 2) { opts[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const key = a.slice(2);
      if (i + 1 >= argv.length) throw new Error(`Missing value for --${key}.`);
      opts[key] = argv[++i];
      continue;
    }
    throw new Error(`Unexpected argument "${a}". Use --name value options.`);
  }
  return opts;
}

const HELP = `harbor Freebuff contact helper (official Freebuff CLI via freebuff-mcp)

Commands:
  status
  run --prompt "<task>" [--cwd <dir>] [--thread <conversationId>] [--timeout-ms <ms>]
  help

run starts one Freebuff CLI chat in --cwd (default: the current folder) and waits
for the reply. It prints JSON with ok, state, output, conversationId, sessionId,
turnId, cwd and elapsedMs. Pass --thread <conversationId> to continue an earlier
Freebuff CLI chat. Default wait is 900000 ms (15 minutes).

This helper drives the official Freebuff CLI (%USERPROFILE%\\.config\\manicode\\freebuff.exe)
through the installed freebuff-mcp bridge in CLI/PTY mode. It does not use the
Freebuff Desktop window. Run one Freebuff task at a time. On Windows, newlines in
--prompt are flattened to spaces by the bridge.

Environment overrides:
  FREEBUFF_CLI_PATH     path to freebuff.exe
  FREEBUFF_MCP_CLI      path to freebuff-mcp dist/src/cli.js
  FREEBUFF_CONFIG_DIR   Freebuff CLI config folder (default ~/.config/manicode)`;

const MAX_TIMEOUT_MS = 900000;

async function cmdStatus() {
  const bridgeCli = findBridgeCli();
  const cliPath = findFreebuffCli();
  const desktop = await desktopStatus();
  const out = {
    ok: false,
    backend: 'freebuff-cli',
    bridge: { installed: !!bridgeCli, version: bridgeCli ? bridgeVersion(bridgeCli) : null, path: bridgeCli },
    cli: { installed: !!cliPath, version: cliPath ? freebuffVersion(cliPath) : null, path: cliPath },
    ptyAvailable: null,
    desktop: {
      running: desktop.running,
      port: desktop.port,
      access: desktop.running ? 'locked-to-app-window' : 'not-running',
    },
    note: 'run sends one task to the official Freebuff CLI through freebuff-mcp. It does not use the Freebuff Desktop window.',
  };
  if (bridgeCli) {
    try {
      const r = spawnSync(process.execPath, [bridgeCli, 'doctor', '--json'], {
        encoding: 'utf8', timeout: 20000, windowsHide: true,
        env: { ...process.env, ...(cliPath ? { FREEBUFF_CLI_PATH: cliPath } : {}) },
      });
      const doctor = JSON.parse(String(r.stdout || '').trim());
      if (doctor && doctor.pty) out.ptyAvailable = !!doctor.pty.available;
    } catch (err) {
      out.doctorError = String((err && err.message) || err).slice(0, 200);
    }
  }
  out.ok = !!(out.bridge.installed && out.cli.path && out.cli.installed && out.ptyAvailable !== false);
  if (!out.bridge.installed) out.error = 'freebuff-mcp is not installed. Run: npm install -g freebuff-mcp@0.2.8';
  else if (!out.cli.installed) out.error = 'Freebuff CLI was not found. Install or sign in to Freebuff CLI once.';
  else if (out.ptyAvailable === false) out.error = 'node-pty is not available to freebuff-mcp. Reinstall freebuff-mcp with its install scripts enabled.';
  console.log(JSON.stringify(out, null, 2));
  if (!out.ok) process.exitCode = 1;
}

async function cmdRun(opts) {
  const prompt = opts.prompt;
  if (!prompt || !String(prompt).trim()) throw new Error('Missing --prompt "<task>".');
  const bridgeCli = findBridgeCli();
  if (!bridgeCli) throw new Error('freebuff-mcp is not installed. Run: npm install -g freebuff-mcp@0.2.8');
  const cliPath = findFreebuffCli();
  if (!cliPath) throw new Error('Freebuff CLI was not found. Install or sign in to Freebuff CLI once (npm install -g freebuff; freebuff login).');

  const cwd = opts.cwd ? path.resolve(String(opts.cwd)) : process.cwd();
  let stat;
  try { stat = fs.statSync(cwd); } catch {}
  if (!stat || !stat.isDirectory()) throw new Error(`--cwd is not a folder: ${cwd}`);

  const timeoutMs = opts['timeout-ms'] ? Number(opts['timeout-ms']) : MAX_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 5000 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(`--timeout-ms must be a number from 5000 to ${MAX_TIMEOUT_MS}.`);
  }

  const releaseLock = acquireLock();
  const started = Date.now();
  let bridge = null;
  let forceTree = false;
  try {
    bridge = new Bridge(bridgeCli, cwd, cliPath);
    await bridge.initialize();
    const args = { text: String(prompt) };
    if (opts.thread) args.threadId = String(opts.thread);
    const remainingMs = Math.max(1000, timeoutMs - (Date.now() - started));
    const result = await bridge.callTool('run_turn', args, remainingMs);
    const data = parseToolResult(result);
    const inner = data && typeof data === 'object' && data.result && typeof data.result === 'object' ? data.result : {};
    const state = data && typeof data === 'object' && data.state ? String(data.state) : (result && result.isError ? 'failed' : 'completed');
    const ok = !(result && result.isError) && data && data.ok !== false && state === 'completed';
    const out = {
      ok,
      backend: 'freebuff-cli',
      state,
      output: typeof inner.output === 'string' ? inner.output : (typeof data.output === 'string' ? data.output : ''),
      conversationId: inner.conversationId || data.conversationId || opts.thread || null,
      sessionId: data.sessionId || null,
      turnId: data.turnId || null,
      cwd,
      elapsedMs: Date.now() - started,
    };
    if (!ok) {
      const error = data.error || data.message || (inner && inner.error) || (result && result.isError ? 'Freebuff returned an error.' : `Freebuff finished with state "${state}".`);
      out.error = String(error);
      if (data.code) out.code = data.code;
    }
    console.log(JSON.stringify(out, null, 2));
    if (!ok) process.exitCode = 1;
  } catch (err) {
    forceTree = /Timed out waiting/.test(String(err && err.message));
    const elapsedMs = Date.now() - started;
    console.log(JSON.stringify({
      ok: false,
      backend: 'freebuff-cli',
      error: String((err && err.message) || err),
      timedOut: forceTree,
      cwd,
      elapsedMs,
    }, null, 2));
    process.exitCode = 1;
  } finally {
    if (bridge) await bridge.close(forceTree);
    releaseLock();
  }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(HELP);
    return;
  }
  const opts = parseArgs(rest);
  if (opts.help) {
    console.log(HELP);
    return;
  }
  if (cmd === 'status') {
    await cmdStatus();
    return;
  }
  if (cmd === 'run') {
    await cmdRun(opts);
    return;
  }
  throw new Error(`Unknown command "${cmd}". Run with --help.`);
}

main().catch((err) => {
  console.log(JSON.stringify({ ok: false, error: (err && err.message) || String(err) }, null, 2));
  process.exit(1);
});
