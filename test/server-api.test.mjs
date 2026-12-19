import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PIN = '482913';
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-server-api-'));
const dataDir = path.join(tempRoot, 'data');
const homeDir = path.join(tempRoot, 'home');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(homeDir, { recursive: true });
const npmMock = path.join(tempRoot, 'npm-mock.mjs');
fs.writeFileSync(npmMock, [
  "import fs from 'node:fs';",
  "import path from 'node:path';",
  "const args = process.argv.slice(2);",
  "if (process.env.HARBOR_MCP_CALLS) fs.appendFileSync(process.env.HARBOR_MCP_CALLS, JSON.stringify(args) + '\\n');",
  "if (args[0] === 'root') { console.log(''); process.exit(0); }",
  "const bridge = process.env.HARBOR_FREEBUFF_BRIDGE;",
  "const pkg = process.env.HARBOR_FREEBUFF_PACKAGE;",
  "fs.mkdirSync(path.dirname(bridge), { recursive: true });",
  "fs.writeFileSync(bridge, 'console.log(\"mcp\");\\n');",
  "fs.mkdirSync(path.dirname(pkg), { recursive: true });",
  "fs.writeFileSync(pkg, JSON.stringify({ name: 'freebuff-mcp', version: '9.9.9' }));",
].join('\n'));

let fakeServer = null;
let harbor = null;
let harborLogs = '';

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
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => resolve(raw));
  });
}

function startFakeProvider() {
  return new Promise((resolve) => {
    fakeServer = http.createServer(async (req, res) => {
      const raw = await readBody(req);
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
      const send = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (req.url === '/v1/models') {
        return send(200, { data: [
          { id: 'fake/chat-one', name: 'Fake Chat One' },
          { id: 'fake/chat-two', name: 'Fake Chat Two' },
        ] });
      }
      if (req.url === '/v1/chat/completions') {
        const last = body.messages[body.messages.length - 1];
        return send(200, { choices: [{ message: { role: 'assistant', content: `echo(${body.model}): ${last.content}` } }] });
      }
      send(404, { error: 'not found' });
    });
    fakeServer.listen(0, '127.0.0.1', () => resolve(fakeServer.address().port));
  });
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    sleep(3000),
  ]);
  if (child.exitCode === null) {
    try { child.kill('SIGKILL'); } catch {   }
  }
}

after(async () => {
  await stopChild(harbor);
  if (fakeServer) {
    fakeServer.closeAllConnections?.();
    await new Promise((resolve) => fakeServer.close(resolve));
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('fresh server: auth gate, custom provider setup, and custom chat over HTTP', async () => {
  const fakePort = await startFakeProvider();
  const fakeBase = `http://127.0.0.1:${fakePort}/v1`;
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
    HARBOR_CHATS_DIR: path.join(tempRoot, 'chats'),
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
    HARBOR_MCP_AUTO_INSTALL: '1',
    HARBOR_DEPS_AUTO_INSTALL: '0',
    HARBOR_MCP_NPM_CLI: npmMock,
    HARBOR_MCP_CALLS: path.join(tempRoot, 'mcp-calls.txt'),
  };

  const pinResult = spawnSync(process.execPath, ['scripts/set-pin.mjs'], {
    cwd: ROOT,
    env: { ...childEnv, HARBOR_PIN: PIN },
    encoding: 'utf8',
  });
  assert.equal(pinResult.status, 0, `set-pin failed: ${pinResult.stderr}`);

  harbor = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  harbor.stdout.on('data', (chunk) => { harborLogs += chunk.toString(); });
  harbor.stderr.on('data', (chunk) => { harborLogs += chunk.toString(); });

  await waitFor(async () => {
    if (harbor.exitCode !== null) throw new Error(`server exited with code ${harbor.exitCode}\n${harborLogs}`);
    const response = await fetch(`${base}/api/version`);
    return response.ok;
  }, 'Harbor server start');

  const locked = await fetch(`${base}/api/providers`);
  assert.equal(locked.status, 401, 'API routes should require a session');

  const staticPage = await fetch(`${base}/`);
  assert.equal(staticPage.status, 200);
  assert.match(await staticPage.text(), /Harbor/i);

  const statusResponse = await fetch(`${base}/api/auth/status`);
  const status = await statusResponse.json();
  assert.equal(status.configured, true);
  assert.ok(status.deviceId, 'auth status should include a device id');
  const statusCookies = typeof statusResponse.headers.getSetCookie === 'function'
    ? statusResponse.headers.getSetCookie()
    : [statusResponse.headers.get('set-cookie')].filter(Boolean);
  const deviceCookie = statusCookies.map((value) => value.split(';')[0]).find((value) => value.startsWith('harbor_device='))
    || `harbor_device=${status.deviceId}`;

  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: PIN, deviceId: status.deviceId }),
  });
  assert.equal(loginResponse.status, 200, `login failed: ${await loginResponse.clone().text()}`);
  const setCookies = typeof loginResponse.headers.getSetCookie === 'function'
    ? loginResponse.headers.getSetCookie()
    : [loginResponse.headers.get('set-cookie')].filter(Boolean);
  const cookie = [deviceCookie, ...setCookies.map((value) => value.split(';')[0])].join('; ');
  assert.ok(cookie.includes('harbor_session='), 'login should return a session cookie');
  const authHeaders = { Cookie: cookie };

  const dependenciesResponse = await fetch(`${base}/api/dependencies`, { headers: authHeaders });
  assert.equal(dependenciesResponse.status, 200);
  const dependenciesBody = await dependenciesResponse.json();
  assert.equal(dependenciesBody.ok, true);
  assert.equal(dependenciesBody.autoInstall, false);
  assert.equal(dependenciesBody.skill.installed, false);
  assert.equal(dependenciesBody.skill.mcpConfigPath, path.join(homeDir, '.agents', 'mcp.json'));

  const providersResponse = await fetch(`${base}/api/providers`, { headers: authHeaders });
  const providersText = await providersResponse.text();
  assert.equal(providersResponse.status, 200, `providers failed: ${providersText}`);
  let providers = JSON.parse(providersText);
  assert.ok(Array.isArray(providers.providers), `unexpected providers body: ${providersText}`);
  for (const id of ['deepai', 'opencode', 'freebuff']) {
    const entry = providers.providers.find((provider) => provider.id === id);
    assert.ok(!entry || entry.active !== true, `${id} should not be active in an empty home folder`);
  }

  const addResponse = await fetch(`${base}/api/connections`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Fake OpenAI', protocol: 'openai', baseUrl: fakeBase, apiKey: 'sk-test' }),
  });
  const addBody = await addResponse.json();
  assert.equal(addResponse.status, 200, `add connection failed: ${JSON.stringify(addBody)}`);
  assert.equal(addBody.connection.id, 'custom-fake-openai');

  providers = await (await fetch(`${base}/api/providers`, { headers: authHeaders })).json();
  const custom = providers.providers.find((provider) => provider.id === 'custom-fake-openai');
  assert.ok(custom);
  assert.deepEqual(custom.models.map((model) => model.id).sort(), ['fake/chat-one', 'fake/chat-two']);
  assert.equal(custom.modelsError, '');

  const testResponse = await fetch(`${base}/api/connections/test`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'custom-fake-openai' }),
  });
  const testBody = await testResponse.json();
  assert.equal(testResponse.status, 200);
  assert.equal(testBody.ok, true);
  assert.equal(testBody.status, 'connected');

  const state = await (await fetch(`${base}/api/state`, { headers: authHeaders })).json();
  assert.ok(state.connections.some((connection) => connection.id === 'custom-fake-openai'));
  for (const id of ['deepai', 'opencode', 'freebuff']) {
    const connection = state.connections.find((entry) => entry.id === id);
    assert.ok(!connection || connection.configured === false, `${id} should not be ready without local tools`);
  }

  const post = async (pathname, body) => {
    const response = await fetch(`${base}${pathname}`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  const created = await post('/api/chat/new', {
    provider: 'custom-fake-openai',
    model: 'fake/chat-one',
    message: 'Hello over HTTP',
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.ok, true);
  const threadId = created.body.threadId;
  assert.match(threadId, /^custom-/);

  const waitReply = async (expectedText) => {
    return waitFor(async () => {
      const response = await fetch(`${base}/api/chat?provider=custom-fake-openai&id=${encodeURIComponent(threadId)}`, { headers: authHeaders });
      if (!response.ok) return null;
      const conversation = await response.json();
      return !conversation.running && conversation.messages.some((message) => message.text === expectedText) ? conversation : null;
    }, `reply ${expectedText}`);
  };

  await waitReply('echo(fake/chat-one): Hello over HTTP');

  const sent = await post('/api/chat/send', {
    provider: 'custom-fake-openai',
    threadId,
    message: 'Second over HTTP',
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.ok, true);
  await waitReply('echo(fake/chat-one): Second over HTTP');

  const switched = await post('/api/chat/model', {
    provider: 'custom-fake-openai',
    threadId,
    model: 'fake/chat-two',
    effort: '',
  });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.equal(switched.body.modelName, 'Fake Chat Two');

  const sentAgain = await post('/api/chat/send', {
    provider: 'custom-fake-openai',
    threadId,
    message: 'After model switch',
  });
  assert.equal(sentAgain.status, 200, JSON.stringify(sentAgain.body));
  await waitReply('echo(fake/chat-two): After model switch');

  const titled = await post('/api/chat/title', {
    provider: 'custom-fake-openai',
    threadId,
    title: 'HTTP custom chat',
  });
  assert.equal(titled.status, 200, JSON.stringify(titled.body));
  assert.equal(titled.body.title, 'HTTP custom chat');

  const conversations = await (await fetch(`${base}/api/conversations`, { headers: authHeaders })).json();
  const summary = conversations.conversations.find((entry) => entry.provider === 'custom-fake-openai' && entry.id === threadId);
  assert.ok(summary, 'new custom chat should be listed');
  assert.equal(summary.title, 'HTTP custom chat');
  assert.equal(summary.providerName, 'Fake OpenAI');
  assert.equal(summary.modelName, 'Fake Chat Two');

  const mcpAfter = await waitFor(async () => {
    const response = await fetch(`${base}/api/mcp/freebuff`, { headers: authHeaders });
    if (!response.ok) return null;
    const body = await response.json();
    return body.installed ? body : null;
  }, 'startup Freebuff MCP install');
  assert.equal(mcpAfter.ok, true);
  assert.equal(mcpAfter.autoInstall, true);
  assert.equal(mcpAfter.installed, true);
  assert.equal(mcpAfter.version, '9.9.9');
  assert.equal(fs.existsSync(childEnv.HARBOR_FREEBUFF_BRIDGE), true);

  fs.mkdirSync(path.dirname(childEnv.HARBOR_FREEBUFF_CLI), { recursive: true });
  fs.writeFileSync(childEnv.HARBOR_FREEBUFF_CLI, '');
  const freebuffTest = await post('/api/connections/test', { provider: 'freebuff' });
  assert.equal(freebuffTest.status, 200, JSON.stringify(freebuffTest.body));
  assert.equal(freebuffTest.body.ok, true);
  assert.equal(freebuffTest.body.status, 'local');

  const installedAgain = await post('/api/mcp/freebuff/install', {});
  assert.equal(installedAgain.status, 200);
  assert.equal(installedAgain.body.ok, true);
  assert.equal(installedAgain.body.alreadyInstalled, true);
  const npmCalls = fs.readFileSync(childEnv.HARBOR_MCP_CALLS, 'utf8').trim().split('\n').filter(Boolean);
  assert.equal(npmCalls.length, 1, 'startup install plus a second install request should run npm once');
});
