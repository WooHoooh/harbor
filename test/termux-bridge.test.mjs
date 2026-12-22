import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PIN = '482913';
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-termux-'));

let harbor = null;
let harborLogs = '';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check, label, timeout = 12000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeout) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(120);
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

function withEnv(values, fn) {
  const before = {};
  for (const key of Object.keys(values)) {
    before[key] = process.env[key];
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  const restore = () => {
    for (const key of Object.keys(values)) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

after(() => {
  if (harbor && harbor.exitCode === null) {
    try { harbor.kill(); } catch { /* already gone */ }
  }
});

test('Termux bridge module: queue, poll, report, rotate and stale checks', async () => {
  const bridge = await import('../termux-bridge.mjs');
  const dir = path.join(tempRoot, 'unit');
  fs.mkdirSync(dir, { recursive: true });
  const bridgeFile = path.join(dir, 'bridge.json');
  return withEnv({ HARBOR_TERMUX_BRIDGE: bridgeFile, HARBOR_DATA_DIR: dir }, async () => {
    const first = bridge.termuxBridgeStatus({ includeToken: true });
    assert.equal(first.connected, false);
    assert.match(first.token, /^[a-f0-9]{64}$/);
    assert.equal(bridge.verifyTermuxToken(first.token), true);
    assert.equal(bridge.verifyTermuxToken('0'.repeat(64)), false);
    assert.equal(bridge.verifyTermuxToken(''), false);
    assert.throws(() => bridge.enqueueTermuxTask({ prompt: 'Too early', title: 'Too early' }), /not connected/i);

    const helper = { version: '1.0.0', freebuffVersion: '0.2.39', root: '/tmp/HarborChats', tmux: 'tmux 3.4', platform: 'android' };
    const idle = await bridge.pollTermuxTask({ helper, waitMs: 0 });
    assert.equal(idle.ok, true);
    assert.equal(idle.task, null);
    let status = bridge.termuxBridgeStatus({ includeToken: true });
    assert.equal(status.connected, true);
    assert.equal(status.helper.freebuffVersion, '0.2.39');

    // A waiting poll wakes as soon as a task is queued.
    const pending = bridge.pollTermuxTask({ helper, waitMs: 5000 });
    await sleep(50);
    const queued = bridge.enqueueTermuxTask({ prompt: 'Fix the login bug', title: 'Fix the login bug' });
    assert.equal(queued.status, 'queued');
    const delivered = await pending;
    assert.ok(delivered.task);
    assert.equal(delivered.task.id, queued.id);
    assert.equal(delivered.task.prompt, 'Fix the login bug');
    assert.throws(() => bridge.enqueueTermuxTask({ prompt: 'Second task', title: 'Second' }), /already running/i);

    status = bridge.termuxBridgeStatus();
    assert.equal(status.busy, true);
    assert.equal(status.activeTask.id, queued.id);
    assert.equal(status.activeTask.status, 'starting');

    const running = bridge.reportTermuxTask({
      taskId: queued.id,
      status: 'running',
      pid: 4321,
      cwd: '/data/data/com.termux/files/home/HarborChats/fix-the-login-bug-abc123',
      conversationId: 'chat-20261220',
      pane: 'Working on the login bug',
    });
    assert.equal(running.ok, true);
    status = bridge.termuxBridgeStatus();
    assert.equal(status.activeTask.status, 'running');
    assert.equal(status.activeTask.pid, 4321);
    assert.equal(status.activeTask.conversationId, 'chat-20261220');

    const done = bridge.reportTermuxTask({ taskId: queued.id, status: 'done', output: 'Fixed the login bug.' });
    assert.equal(done.task.status, 'done');
    status = bridge.termuxBridgeStatus();
    assert.equal(status.busy, false);
    assert.equal(status.recentTasks[0].status, 'done');

    // A new token replaces the old one and drops the helper heartbeat.
    const rotated = bridge.rotateTermuxToken();
    assert.notEqual(rotated.token, first.token);
    assert.equal(bridge.verifyTermuxToken(first.token), false);
    assert.equal(bridge.verifyTermuxToken(rotated.token), true);
    assert.equal(rotated.connected, false);

    // An offline helper turns an active task into a clear failure.
    await bridge.pollTermuxTask({ helper, waitMs: 0 });
    const second = bridge.enqueueTermuxTask({ prompt: 'Second task', title: 'Second task' });
    const stored = JSON.parse(fs.readFileSync(bridgeFile, 'utf8'));
    const old = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    stored.helper.lastSeenAt = old;
    const task = stored.tasks.find((entry) => entry.id === second.id);
    task.status = 'running';
    task.updatedAt = old;
    fs.writeFileSync(bridgeFile, JSON.stringify(stored));
    const swept = bridge.termuxBridgeStatus();
    assert.equal(swept.connected, false);
    assert.equal(swept.busy, false);
    assert.equal(swept.recentTasks.find((entry) => entry.id === second.id).status, 'failed');
    assert.match(swept.recentTasks.find((entry) => entry.id === second.id).error, /offline/i);
  });
});

test('Termux bridge module: DeepAI sync stores runtime, token, models, DB and folder requests', async () => {
  const bridge = await import('../termux-bridge.mjs');
  const dir = path.join(tempRoot, 'deepai');
  fs.mkdirSync(dir, { recursive: true });
  const bridgeFile = path.join(dir, 'bridge.json');
  const runtimeFile = path.join(dir, 'home', '.deepai-code', 'userdata', 'server-runtime.json');
  const authFile = path.join(dir, 'home', '.agents', 'skills', 'harbor', '.state', 'deepai-auth.json');
  const dbFile = path.join(dir, 'home', '.deepai-code', 'userdata', 'statev2.sqlite');
  const modelsFile = path.join(dir, 'home', '.deepai-code', 'userdata', 'deepai', 'pi', 'deepai', 'models.json');
  const chatsDir = path.join(dir, 'chats');
  const origin = 'http://127.0.0.1:3773';
  return withEnv({
    HARBOR_TERMUX_BRIDGE: bridgeFile,
    HARBOR_DATA_DIR: dir,
    HARBOR_CHATS_DIR: chatsDir,
    HARBOR_DEEPAI_RUNTIME: runtimeFile,
    HARBOR_DEEPAI_AUTH: authFile,
    HARBOR_DEEPAI_DB: dbFile,
  }, async () => {
    const helper = { version: '1.1.0', freebuffVersion: '0.2.39', root: '/tmp/HarborChats', deepaiVersion: '0.3.60', deepaiRunning: true, deepaiAuthenticated: true };
    await bridge.pollTermuxTask({ helper, waitMs: 0 });

    const rawDb = Buffer.concat([Buffer.from('SQLite format 3\u0000', 'latin1'), Buffer.alloc(2048, 7)]);
    const dbSha = createHash('sha256').update(rawDb).digest('hex');
    const sync = bridge.applyTermuxDeepAiSync({
      running: true,
      origin,
      version: '0.3.60',
      authenticated: true,
      workspaceRoot: '/root/HarborChats',
      runtime: { version: 1, pid: 1234, host: '127.0.0.1', port: 3773, origin },
      pairingUrl: origin + '/pair#token=TEST',
      auth: { base: origin, token: 'mcp-token', expiresAt: Date.now() + 3600 * 1000, scope: 'orchestration:read orchestration:operate' },
      models: { providers: [{ id: 'deepai' }] },
      db: { base64: gzipSync(rawDb).toString('base64'), encoding: 'gzip', sha256: dbSha, bytes: rawDb.length },
    });
    assert.equal(sync.ok, true);
    assert.equal(sync.authSaved, true);
    assert.equal(sync.dbStored, true);
    assert.equal(fs.readFileSync(dbFile).length, rawDb.length);
    assert.equal(createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex'), dbSha);
    assert.equal(JSON.parse(fs.readFileSync(runtimeFile, 'utf8')).origin, origin);
    assert.equal(JSON.parse(fs.readFileSync(authFile, 'utf8')).token, 'mcp-token');
    assert.equal(JSON.parse(fs.readFileSync(modelsFile, 'utf8')).providers[0].id, 'deepai');
    const remoteConfig = JSON.parse(fs.readFileSync(path.join(dir, 'termux-deepai.json'), 'utf8'));
    assert.equal(remoteConfig.remoteRoot, '/root/HarborChats');
    assert.equal(remoteConfig.localRoot, chatsDir.replace(/\\/g, '/'));

    let status = bridge.termuxBridgeStatus();
    assert.equal(status.deepai.running, true);
    assert.equal(status.deepai.authenticated, true);
    assert.equal(status.deepai.version, '0.3.60');
    assert.equal(status.deepai.pairingUrl, origin + '/pair#token=TEST');
    assert.equal(status.helper.deepaiRunning, true);
    assert.equal(status.helper.deepaiAuthenticated, true);

    assert.throws(() => bridge.requestTermuxDeepAiFolder('/root/Other/folder'), /outside/i);
    const folder = '/root/HarborChats/deepai/demo-123';
    const pending = bridge.requestTermuxDeepAiFolder(folder);
    assert.equal(bridge.termuxBridgeStatus().deepai.pendingFolders, 1);
    const ack = bridge.applyTermuxDeepAiSync({ running: true, origin, workspaceRoot: '/root/HarborChats', foldersDone: [folder] });
    assert.equal(ack.pendingFolders.length, 0);
    await pending;
    assert.equal(bridge.termuxBridgeStatus().deepai.running, true);

    const rejected = bridge.applyTermuxDeepAiSync({ running: true, origin: 'https://example.com', workspaceRoot: '/root/HarborChats' });
    assert.equal(rejected.ok, true);
    status = bridge.termuxBridgeStatus();
    assert.equal(status.deepai.running, false);
    assert.equal(fs.existsSync(runtimeFile), false);
  });
});

test('live collector lists a running Termux task as a Freebuff agent', async () => {
  const bridge = await import('../termux-bridge.mjs');
  const { collectLiveAgents } = await import('../collectors/live.mjs');
  const dir = path.join(tempRoot, 'live');
  fs.mkdirSync(dir, { recursive: true });
  const bridgeFile = path.join(dir, 'bridge.json');
  return withEnv({
    HARBOR_TERMUX_BRIDGE: bridgeFile,
    HARBOR_DATA_DIR: dir,
    HARBOR_DEEPAI_THREADS: path.join(dir, 'missing-deepai.json'),
    HARBOR_FREEBUFF_AGENTS: path.join(dir, 'missing-freebuff.json'),
  }, async () => {
    const helper = { version: '1.0.0', freebuffVersion: '0.2.39', root: '/tmp/HarborChats' };
    await bridge.pollTermuxTask({ helper, waitMs: 0 });
    const task = bridge.enqueueTermuxTask({ prompt: 'Write the docs', title: 'Write the docs' });
    bridge.reportTermuxTask({ taskId: task.id, status: 'running', cwd: '/tmp/task' });

    let live = await collectLiveAgents();
    const agent = live.agents.find((entry) => entry.source === 'Termux bridge');
    assert.ok(agent, `expected a Termux bridge agent, got: ${JSON.stringify(live.agents)}`);
    assert.equal(agent.provider, 'freebuff');
    assert.equal(agent.name, 'Write the docs');
    assert.equal(agent.status, 'running');
    assert.equal(agent.pid, null);

    bridge.reportTermuxTask({ taskId: task.id, status: 'done', output: 'Done.' });
    live = await collectLiveAgents();
    assert.equal(live.agents.some((entry) => entry.source === 'Termux bridge'), false);
  });
});

test('Harbor server: Termux helper queues, reports, and shows in /api/state', async () => {
  const dataDir = path.join(tempRoot, 'server-data');
  const homeDir = path.join(tempRoot, 'server-home');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(homeDir, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const missing = (name) => path.join(tempRoot, 'missing', name);
  const childEnv = {
    ...process.env,
    NODE_OPTIONS: '',
    HARBOR_DATA_DIR: dataDir,
    HARBOR_PORT: String(port),
    HARBOR_HOST: '127.0.0.1',
    HARBOR_AUDIO_LEVELS_DISABLED: '1',
    HARBOR_CHATS_DIR: path.join(tempRoot, 'server-chats'),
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
  delete childEnv.HARBOR_TERMUX_BRIDGE;
  const pinResult = spawnSync(process.execPath, ['scripts/set-pin.mjs'], {
    cwd: ROOT,
    env: { ...childEnv, HARBOR_PIN: PIN },
    encoding: 'utf8',
  });
  assert.equal(pinResult.status, 0, `set-pin failed: ${pinResult.stderr}`);

  harbor = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  harbor.stdout.on('data', (chunk) => { harborLogs += chunk.toString(); });
  harbor.stderr.on('data', (chunk) => { harborLogs += chunk.toString(); });

  await waitFor(async () => {
    if (harbor.exitCode !== null) throw new Error(`server exited with code ${harbor.exitCode}\n${harborLogs}`);
    const response = await fetch(`${base}/api/version`);
    return response.ok;
  }, 'Harbor server start');

  const statusResponse = await fetch(`${base}/api/auth/status`);
  const authStatus = await statusResponse.json();
  const statusCookies = typeof statusResponse.headers.getSetCookie === 'function'
    ? statusResponse.headers.getSetCookie()
    : [statusResponse.headers.get('set-cookie')].filter(Boolean);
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

  const locked = await fetch(`${base}/api/termux/status`);
  assert.equal(locked.status, 401, 'bridge settings need the PIN session');

  const initial = await (await fetch(`${base}/api/termux/status`, { headers: authHeaders })).json();
  assert.equal(initial.ok, true);
  assert.equal(initial.connected, false);
  assert.match(initial.token, /^[a-f0-9]{64}$/);
  const token = initial.token;
  const bridgeHeaders = { 'Content-Type': 'application/json', 'x-harbor-bridge-token': token };

  const noToken = await fetch(`${base}/api/termux/poll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ helper: {}, waitMs: 0 }),
  });
  assert.equal(noToken.status, 401);

  const spawnBefore = await (await fetch(`${base}/api/agents/spawn`, { headers: authHeaders })).json();
  assert.equal(spawnBefore.providers.freebuff.helperReady, false);
  assert.equal(spawnBefore.providers.freebuff.termux.connected, false);
  assert.equal(spawnBefore.providers.freebuff.available, false);

  const helper = { version: '1.0.0', freebuffVersion: '0.2.39', root: '/data/data/com.termux/files/home/HarborChats', tmux: 'tmux 3.4', platform: 'android' };
  const hello = await fetch(`${base}/api/termux/poll`, {
    method: 'POST',
    headers: bridgeHeaders,
    body: JSON.stringify({ helper, waitMs: 0 }),
  });
  assert.equal(hello.status, 200);

  const spawnAfter = await (await fetch(`${base}/api/agents/spawn`, { headers: authHeaders })).json();
  assert.equal(spawnAfter.providers.freebuff.termux.connected, true);
  assert.equal(spawnAfter.providers.freebuff.available, true);
  assert.equal(spawnAfter.providers.freebuff.termux.freebuffVersion, '0.2.39');

  const spawnResponse = await fetch(`${base}/api/agents/spawn`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ provider: 'freebuff', via: 'termux', prompt: 'Fix the login bug' }),
  });
  const spawned = await spawnResponse.json();
  assert.equal(spawnResponse.status, 200, `spawn failed: ${JSON.stringify(spawned)}`);
  assert.equal(spawned.ok, true);
  assert.equal(spawned.launched.length, 1);
  assert.equal(spawned.launched[0].title, 'Fix the login bug');
  assert.match(spawned.message, /Termux/i);

  const secondSpawn = await fetch(`${base}/api/agents/spawn`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ provider: 'freebuff', via: 'termux', prompt: 'Second task' }),
  });
  assert.equal(secondSpawn.status, 400);

  const stateWhileQueued = await waitFor(async () => {
    const state = await (await fetch(`${base}/api/state`, { headers: authHeaders })).json();
    const agent = state.agents.find((entry) => entry.source === 'Termux bridge');
    return agent ? { state, agent } : null;
  }, 'Termux live agent while queued');
  assert.equal(stateWhileQueued.agent.provider, 'freebuff');
  assert.equal(stateWhileQueued.agent.name, 'Fix the login bug');
  assert.equal(stateWhileQueued.agent.status, 'starting');

  const pollResponse = await fetch(`${base}/api/termux/poll`, {
    method: 'POST',
    headers: bridgeHeaders,
    body: JSON.stringify({ helper, waitMs: 0 }),
  });
  const polled = await pollResponse.json();
  assert.ok(polled.task, `expected a queued task: ${JSON.stringify(polled)}`);
  assert.equal(polled.task.title, 'Fix the login bug');
  assert.match(polled.task.prompt, /Fix the login bug/);

  const runningReport = await fetch(`${base}/api/termux/report`, {
    method: 'POST',
    headers: bridgeHeaders,
    body: JSON.stringify({
      taskId: polled.task.id,
      status: 'running',
      pid: 4321,
      cwd: '/data/data/com.termux/files/home/HarborChats/fix-the-login-bug-abc123',
      conversationId: 'chat-20261220',
      pane: 'Working',
      helper,
    }),
  });
  assert.equal(runningReport.status, 200);

  const runningState = await waitFor(async () => {
    const state = await (await fetch(`${base}/api/state`, { headers: authHeaders })).json();
    const agent = state.agents.find((entry) => entry.source === 'Termux bridge');
    return agent && agent.status === 'running' ? agent : null;
  }, 'Termux live agent while running');
  assert.equal(runningState.provider, 'freebuff');
  assert.equal(runningState.providerName, 'Freebuff');
  assert.equal(runningState.status, 'running');

  const midStatus = await (await fetch(`${base}/api/termux/status`, { headers: authHeaders })).json();
  assert.equal(midStatus.connected, true);
  assert.equal(midStatus.busy, true);
  assert.equal(midStatus.activeTask.title, 'Fix the login bug');
  assert.equal(midStatus.activeTask.status, 'running');
  assert.equal(midStatus.activeTask.conversationId, 'chat-20261220');

  const doneReport = await fetch(`${base}/api/termux/report`, {
    method: 'POST',
    headers: bridgeHeaders,
    body: JSON.stringify({ taskId: polled.task.id, status: 'done', output: 'Fixed the login bug.', helper }),
  });
  assert.equal(doneReport.status, 200);

  await waitFor(async () => {
    const state = await (await fetch(`${base}/api/state`, { headers: authHeaders })).json();
    return !state.agents.some((entry) => entry.source === 'Termux bridge');
  }, 'Termux agent to leave Live agents');

  const finalStatus = await (await fetch(`${base}/api/termux/status`, { headers: authHeaders })).json();
  assert.equal(finalStatus.busy, false);
  assert.equal(finalStatus.connected, true);
  assert.equal(finalStatus.recentTasks[0].status, 'done');

  const rotateResponse = await fetch(`${base}/api/termux/token/rotate`, {
    method: 'POST',
    headers: jsonHeaders,
    body: '{}',
  });
  const rotated = await rotateResponse.json();
  assert.equal(rotateResponse.status, 200);
  assert.notEqual(rotated.token, token);
  assert.equal(rotated.connected, false);

  const oldTokenPoll = await fetch(`${base}/api/termux/poll`, {
    method: 'POST',
    headers: bridgeHeaders,
    body: JSON.stringify({ helper, waitMs: 0 }),
  });
  assert.equal(oldTokenPoll.status, 401);
  const newTokenPoll = await fetch(`${base}/api/termux/poll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-harbor-bridge-token': rotated.token },
    body: JSON.stringify({ helper, waitMs: 0 }),
  });
  assert.equal(newTokenPoll.status, 200);
});
