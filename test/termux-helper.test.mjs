import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const HELPER = path.join(ROOT, 'termux', 'harbor-termux-bridge.mjs');
const PIN = '482913';
const skipWindows = process.platform === 'win32';

let harbor = null;
let helperChild = null;
let harborLogs = '';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check, label, timeout = 30000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeout) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

after(() => {
  if (helperChild && helperChild.exitCode === null) {
    try { helperChild.kill('SIGKILL'); } catch { /* already gone */ }
  }
  if (harbor && harbor.exitCode === null) {
    try { harbor.kill(); } catch { /* already gone */ }
  }
});

const FAKE_FREEBUFF = `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('0.2.39'); process.exit(0); }
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
setInterval(() => {}, 60000);
`;

// Minimal tmux stand-in: one pane per session, a fake Freebuff TUI that becomes
// ready, accepts a bracketed paste, and writes a simulated Freebuff chat store.
const FAKE_TMUX = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const stateDir = process.env.FAKE_TMUX_DIR;
const args = process.argv.slice(2);
const cmd = args[0];
function argAfter(flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
function fileFor(name) { return path.join(stateDir, name + '.json'); }
function load(name) { try { return JSON.parse(fs.readFileSync(fileFor(name), 'utf8')); } catch { return null; } }
function save(name, value) { fs.writeFileSync(fileFor(name), JSON.stringify(value)); }
if (cmd === '-V') { console.log('tmux 3.4'); process.exit(0); }
if (cmd === '__complete') {
  const chatDir = args[1];
  const name = args[2];
  setTimeout(() => {
    const now = new Date().toISOString();
    fs.appendFileSync(path.join(chatDir, 'log.jsonl'), JSON.stringify({ role: 'assistant', text: 'Simulated reply: fixed it.' }) + '\\n');
    fs.writeFileSync(path.join(chatDir, 'run-state.json'), JSON.stringify({
      mainAgentState: { turnState: 'completed' },
      output: { type: 'lastMessage', value: [{ role: 'assistant', sentAt: now, parts: [{ type: 'text', text: 'Simulated reply: fixed it.' }] }] },
    }));
    const latest = load(name);
    if (latest) { latest.screen = 'Enter a coding task or / for commands\\nSimulated reply: fixed it.\\n'; save(name, latest); }
    process.exit(0);
  }, 1200);
  return;
} else if (cmd === 'new-session') {
  const name = argAfter('-s');
  const cwd = argAfter('-c', process.cwd());
  const command = args[args.length - 1];
  const child = spawn('/bin/sh', ['-c', command], { cwd, detached: true, stdio: 'ignore', env: process.env });
  child.unref();
  save(name, { pid: child.pid, cwd, screen: 'Enter a coding task or / for commands\\n' });
  process.exit(0);
}
if (cmd === 'capture-pane') {
  const cur = load(argAfter('-t'));
  if (!cur) process.exit(1);
  process.stdout.write(cur.screen || '');
  process.exit(0);
}
if (cmd === 'list-panes') {
  const cur = load(argAfter('-t'));
  if (!cur) process.exit(1);
  console.log(String(cur.pid));
  process.exit(0);
}
if (cmd === 'send-keys') {
  const name = argAfter('-t');
  const cur = load(name);
  if (!cur) process.exit(1);
  const text = args[args.length - 1];
  if (args.includes('-l') && text.includes('\\x1b[200~')) {
    const prompt = text.replace(/\\x1b\\[200~/g, '').replace(/\\x1b\\[201~/g, '');
    fs.writeFileSync(path.join(cur.cwd, 'prompt.txt'), prompt);
    cur.screen = 'Working...\\n';
    save(name, cur);
    const manicode = process.env.FREEBUFF_CONFIG_DIR;
    const cwd = path.resolve(cur.cwd);
    const key = path.basename(cwd) + '--' + crypto.createHash('sha256').update(cwd).digest('hex').slice(0, 12);
    const chatId = 'chat-sim-' + Date.now();
    const chatDir = path.join(manicode, 'projects', key, 'chats', chatId);
    fs.mkdirSync(chatDir, { recursive: true });
    fs.writeFileSync(path.join(chatDir, 'log.jsonl'), JSON.stringify({ role: 'user', text: prompt }) + '\\n');
    fs.writeFileSync(path.join(chatDir, 'run-state.json'), JSON.stringify({ mainAgentState: { turnState: 'running' } }));
    const finisher = spawn(process.execPath, [__filename, '__complete', chatDir, name], { detached: true, stdio: 'ignore', env: process.env });
    finisher.unref();
  }
  process.exit(0);
}
if (cmd === 'kill-session') {
  const name = argAfter('-t');
  const cur = load(name);
  if (cur) {
    try { process.kill(cur.pid, 'SIGTERM'); } catch {}
    try { fs.rmSync(fileFor(name), { force: true }); } catch {}
  }
  process.exit(0);
}
process.exit(0);
`;

test('Termux helper drives a simulated Freebuff TUI through tmux and reports to Harbor', { skip: skipWindows, timeout: 90000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-termux-helper-'));
  const dataDir = path.join(root, 'data');
  const homeDir = path.join(root, 'home');
  const binDir = path.join(root, 'bin');
  const configDir = path.join(root, 'manicode');
  const tmuxDir = path.join(root, 'tmux');
  const tasksRoot = path.join(root, 'tasks');
  const helperConfig = path.join(root, 'bridge-config.json');
  for (const dir of [dataDir, homeDir, binDir, configDir, tmuxDir]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(binDir, 'freebuff'), FAKE_FREEBUFF, { mode: 0o755 });
  fs.writeFileSync(path.join(binDir, 'tmux'), FAKE_TMUX, { mode: 0o755 });

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const missing = (name) => path.join(root, 'missing', name);
  const baseEnv = {
    ...process.env,
    NODE_OPTIONS: '',
    HARBOR_DATA_DIR: dataDir,
    HARBOR_PORT: String(port),
    HARBOR_HOST: '127.0.0.1',
    HARBOR_AUDIO_LEVELS_DISABLED: '1',
    HARBOR_CHATS_DIR: path.join(root, 'chats'),
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: path.join(homeDir, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(homeDir, 'AppData', 'Local'),
    CCUSAGE_BUN: missing('bun'),
    HARBOR_DEEPAI_HELPER: missing('deepai-swarm.mjs'),
    HARBOR_FREEBUFF_CONTACT: missing('freebuff-contact.mjs'),
    HARBOR_FREEBUFF_BRIDGE: missing('cli.js'),
    HARBOR_FREEBUFF_PACKAGE: missing('freebuff-mcp', 'package.json'),
    HARBOR_FREEBUFF_CLI: missing('freebuff.exe'),
    HARBOR_OPENCODE_EXE: missing('opencode.exe'),
    HARBOR_MCP_AUTO_INSTALL: '0',
    HARBOR_DEPS_AUTO_INSTALL: '0',
  };
  delete baseEnv.HARBOR_TERMUX_BRIDGE;
  const pinResult = spawnSync(process.execPath, ['scripts/set-pin.mjs'], {
    cwd: ROOT,
    env: { ...baseEnv, HARBOR_PIN: PIN },
    encoding: 'utf8',
  });
  assert.equal(pinResult.status, 0, `set-pin failed: ${pinResult.stderr}`);

  harbor = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: baseEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  harbor.stdout.on('data', (chunk) => { harborLogs += chunk.toString(); });
  harbor.stderr.on('data', (chunk) => { harborLogs += chunk.toString(); });

  await waitFor(async () => {
    if (harbor.exitCode !== null) throw new Error(`server exited with code ${harbor.exitCode}\n${harborLogs}`);
    const response = await fetch(`${base}/api/version`);
    return response.ok;
  }, 'Harbor server start');

  const authStatusResponse = await fetch(`${base}/api/auth/status`);
  const authStatus = await authStatusResponse.json();
  const statusCookies = typeof authStatusResponse.headers.getSetCookie === 'function'
    ? authStatusResponse.headers.getSetCookie()
    : [authStatusResponse.headers.get('set-cookie')].filter(Boolean);
  const deviceCookie = statusCookies.map((value) => value.split(';')[0]).find((value) => value.startsWith('harbor_device='))
    || `harbor_device=${authStatus.deviceId}`;
  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: PIN, deviceId: authStatus.deviceId }),
  });
  assert.equal(loginResponse.status, 200, `login failed: ${await loginResponse.clone().text()}`);
  const loginCookies = typeof loginResponse.headers.getSetCookie === 'function'
    ? loginResponse.headers.getSetCookie()
    : [loginResponse.headers.get('set-cookie')].filter(Boolean);
  const cookie = [deviceCookie, ...loginCookies.map((value) => value.split(';')[0])].join('; ');
  const authHeaders = { Cookie: cookie };
  const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

  const initial = await (await fetch(`${base}/api/termux/status`, { headers: authHeaders })).json();
  const token = initial.token;

  const helperEnv = {
    ...baseEnv,
    PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}`,
    HARBOR_TERMUX_CONFIG: helperConfig,
    FREEBUFF_CONFIG_DIR: configDir,
    FAKE_TMUX_DIR: tmuxDir,
  };

  const setup = spawnSync(process.execPath, [HELPER, 'setup', '--url', base, '--token', token, '--root', tasksRoot], {
    cwd: ROOT,
    env: helperEnv,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(setup.status, 0, `helper setup failed:\n${setup.stdout}\n${setup.stderr}`);
  assert.match(setup.stdout, /\[ok\]\s+freebuff: 0\.2\.39/);
  assert.match(setup.stdout, /\[ok\]\s+harbor:/);
  assert.equal(JSON.parse(fs.readFileSync(helperConfig, 'utf8')).token, token);

  let helperLogs = '';
  const helper = spawn(process.execPath, [HELPER, 'run', '--once'], { cwd: ROOT, env: helperEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  helperChild = helper;
  helper.stdout.on('data', (chunk) => { helperLogs += chunk.toString(); });
  helper.stderr.on('data', (chunk) => { helperLogs += chunk.toString(); });
  const helperExit = new Promise((resolve) => helper.on('exit', (code) => resolve(code)));

  await waitFor(async () => {
    if (helper.exitCode !== null) throw new Error(`helper exited early (${helper.exitCode})\n${helperLogs}`);
    const status = await (await fetch(`${base}/api/termux/status`, { headers: authHeaders })).json();
    return status.connected === true;
  }, 'helper to connect');

  const spawnResponse = await fetch(`${base}/api/agents/spawn`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ provider: 'freebuff', via: 'termux', prompt: 'Fix the bug on the phone' }),
  });
  const spawned = await spawnResponse.json();
  assert.equal(spawnResponse.status, 200, `spawn failed: ${JSON.stringify(spawned)}`);

  const seenAgentStates = [];
  await waitFor(async () => {
    const state = await (await fetch(`${base}/api/state`, { headers: authHeaders })).json();
    const all = (state.agents || []).filter((entry) => entry.source === 'Termux bridge' || /freebuff/i.test(`${entry.provider || ''} ${entry.kind || ''}`));
    if (all.length) seenAgentStates.push(all.map((entry) => `${entry.source}:${entry.status}`).join(','));
    const agent = all.find((entry) => entry.source === 'Termux bridge');
    return agent && ['running', 'starting'].includes(agent.status) ? agent : null;
  }, 'live Termux agent').catch(async (error) => {
    let status = null;
    try { status = await (await fetch(`${base}/api/termux/status`, { headers: authHeaders })).json(); } catch { /* server may be down */ }
    try { helper.kill('SIGKILL'); } catch { /* already gone */ }
    throw new Error(`${error.message}\nseen agents: ${JSON.stringify(seenAgentStates.slice(0, 12))}\nstatus: ${JSON.stringify(status)}\nhelper exit: ${helper.exitCode}\nhelper logs:\n${helperLogs}\nharbor logs (tail):\n${harborLogs.slice(-1500)}`);
  });

  const code = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve('timeout'), 45000);
    timer.unref?.();
    helperExit.then((exitCode) => {
      clearTimeout(timer);
      resolve(exitCode);
    });
  });
  assert.equal(code, 0, `helper did not finish cleanly (${code})\n${helperLogs}`);
  assert.match(helperLogs, /Task .* done/);

  const finalStatus = await waitFor(async () => {
    const status = await (await fetch(`${base}/api/termux/status`, { headers: authHeaders })).json();
    return status.busy === false && status.recentTasks[0] && status.recentTasks[0].status === 'done' ? status : null;
  }, 'final task status');
  assert.equal(finalStatus.recentTasks[0].title, 'Fix the bug on the phone');
  assert.match(finalStatus.recentTasks[0].cwd, /tasks[/\\]fix-the-bug-on-the-phone-/);

  const bridge = JSON.parse(fs.readFileSync(path.join(dataDir, 'termux-bridge.json'), 'utf8'));
  const task = bridge.tasks.find((entry) => entry.id === finalStatus.recentTasks[0].id);
  assert.match(task.output, /Simulated reply: fixed it\./);
  assert.ok(task.pid > 0, 'task should record the pane pid');

  const promptFile = path.join(task.cwd, 'prompt.txt');
  const received = fs.readFileSync(promptFile, 'utf8');
  assert.match(received, /Fix the bug on the phone/);
  assert.match(received, /spawned from Harbor/);

  await waitFor(async () => {
    const state = await (await fetch(`${base}/api/state`, { headers: authHeaders })).json();
    return !state.agents.some((entry) => entry.source === 'Termux bridge');
  }, 'Termux agent to leave Live agents');
});
