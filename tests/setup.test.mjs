// First-run browser setup and per-user path defaults.
// Uses a throwaway port and temporary HARBOR_DATA_DIR; never touches live data
// on port 5573 and never asks for administrator permission.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'server.mjs');
const START_TIMEOUT_MS = 15000;
const TEST_PIN = '0000';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function http(port, pathname, options = {}) {
  const method = options.method || 'GET';
  const body = options.body === undefined || options.body === null
    ? ''
    : (typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
  const headers = { ...(options.headers || {}) };
  if (body) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: pathname, method, headers, timeout: 8000 }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const setCookies = res.headers['set-cookie'] || [];
        let json = null;
        try { json = raw ? JSON.parse(raw) : null; } catch { json = null; }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: raw,
          json,
          setCookies: Array.isArray(setCookies) ? setCookies : [setCookies],
        });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('request timeout')); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function cookieHeader(setCookies) {
  return setCookies.map((value) => value.split(';')[0]).join('; ');
}

function mergeCookies(jar, setCookies) {
  for (const value of setCookies) {
    const pair = value.split(';')[0];
    const index = pair.indexOf('=');
    if (index > 0) jar.set(pair.slice(0, index), pair.slice(index + 1));
  }
}

function cookieJarHeader(jar) {
  return Array.from(jar.entries()).map(([name, value]) => `${name}=${value}`).join('; ');
}

async function startServer(dataDir, port) {
  const child = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      HARBOR_DATA_DIR: dataDir,
      HARBOR_PORT: String(port),
      HARBOR_HOST: '127.0.0.1',
      HARBOR_SKIP_PORT_CHECK: '1',
      HARBOR_MEDIA_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${output}`);
    try {
      const version = await http(port, '/api/version');
      if (version.status === 200) return { child, exited, output: () => output };
    } catch { /* Not listening yet. */ }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  child.kill();
  throw new Error(`server did not start in time: ${output}`);
}

async function stopServer(server) {
  if (!server || !server.child || server.child.exitCode !== null) return;
  server.child.kill();
  await Promise.race([
    server.exited,
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);
}

test('application code has no hardcoded personal user paths and uses per-user defaults', async () => {
  const files = [];
  for (const name of readdirSync(ROOT)) {
    if (name.endsWith('.mjs')) files.push(path.join(ROOT, name));
  }
  for (const folder of ['collectors', 'scripts']) {
    for (const name of readdirSync(path.join(ROOT, folder))) {
      if (name.endsWith('.mjs')) files.push(path.join(ROOT, folder, name));
    }
  }
  for (const name of readdirSync(path.join(ROOT, 'public'))) {
    if (/\.(?:js|html|css)$/.test(name)) files.push(path.join(ROOT, 'public', name));
  }
  files.push(path.join(ROOT, 'docs', 'analyst', 'deepai-model-provenance.mjs'));
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /Users[\\/]flsyz/i, `${path.relative(ROOT, file)} must not hardcode a personal user path`);
  }
  const pathsModule = await import(`../paths.mjs?t=${Date.now()}`);
  assert.equal(pathsModule.homePath('.codex'), path.join(homedir(), '.codex'));
  assert.equal(pathsModule.homePath('.deepai-code', 'userdata'), path.join(homedir(), '.deepai-code', 'userdata'));
  const previous = process.env.HARBOR_TEST_OVERRIDE_PATH;
  process.env.HARBOR_TEST_OVERRIDE_PATH = path.join(tmpdir(), 'harbor-custom-path');
  try {
    assert.equal(pathsModule.envPath('HARBOR_TEST_OVERRIDE_PATH', 'fallback'), path.resolve(process.env.HARBOR_TEST_OVERRIDE_PATH));
  } finally {
    if (previous === undefined) delete process.env.HARBOR_TEST_OVERRIDE_PATH;
    else process.env.HARBOR_TEST_OVERRIDE_PATH = previous;
  }
  const ps = readFileSync(path.join(ROOT, 'scripts', 'windows-startup.ps1'), 'utf8');
  assert.match(ps, /HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run/);
  assert.match(ps, /-Verb RunAs/);
  assert.match(ps, /start-hidden\.vbs/);
  const vbs = readFileSync(path.join(ROOT, 'scripts', 'start-hidden.vbs'), 'utf8');
  assert.match(vbs, /node server\.mjs/);
  assert.match(vbs, /startup\.log/);
});

test('browser setup creates a PIN, signs in, and protects repeat setup', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'harbor-setup-'));
  const port = await freePort();
  let server = null;
  t.after(async () => {
    await stopServer(server);
    rmSync(dataDir, { recursive: true, force: true });
  });
  server = await startServer(dataDir, port);

  const page = await http(port, '/setup');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.match(page.body, /id="setupForm"/);
  assert.match(page.body, /Start Harbor when I sign in to Windows/);
  assert.match(page.body, /setup\.js/);
  const slashPage = await http(port, '/setup/');
  assert.equal(slashPage.status, 200);
  const script = await http(port, '/setup.js');
  assert.equal(script.status, 200);

  const jar = new Map();
  const status = await http(port, '/api/setup/status');
  assert.equal(status.status, 200);
  assert.equal(status.json.ok, true);
  assert.equal(status.json.configured, false);
  assert.equal(status.json.authenticated, false);
  assert.ok(status.json.deviceId);
  assert.equal(status.json.startup.supported, process.platform === 'win32');
  if (process.platform === 'win32') {
    assert.equal(status.json.startup.available, true);
    assert.equal(typeof status.json.startup.enabled, 'boolean');
  }
  mergeCookies(jar, status.setCookies);
  assert.ok(jar.has('harbor_device'));

  const badPin = await http(port, '/api/setup', {
    method: 'POST',
    body: { pin: '12ab', confirmPin: '12ab', startWithWindows: false },
    headers: { Cookie: cookieJarHeader(jar) },
  });
  assert.equal(badPin.status, 400);
  assert.match(badPin.json.error, /4 to 8 digits/i);

  const mismatch = await http(port, '/api/setup', {
    method: 'POST',
    body: { pin: '1234', confirmPin: '4321', startWithWindows: false },
    headers: { Cookie: cookieJarHeader(jar) },
  });
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.json.error, /do not match/i);

  const tunnelHeader = await http(port, '/api/setup/status', {
    headers: { 'Cf-Connecting-Ip': '203.0.113.9' },
  });
  assert.equal(tunnelHeader.status, 403);

  const setup = await http(port, '/api/setup', {
    method: 'POST',
    body: { pin: TEST_PIN, confirmPin: TEST_PIN, startWithWindows: false },
    headers: { Cookie: cookieJarHeader(jar) },
  });
  assert.equal(setup.status, 200, setup.body);
  assert.equal(setup.json.ok, true);
  assert.equal(setup.json.configured, true);
  assert.equal(setup.json.authenticated, true);
  assert.equal(setup.json.startup.requested, false);
  mergeCookies(jar, setup.setCookies);
  assert.ok(jar.has('harbor_device'));
  assert.ok(jar.has('harbor_session'), 'setup must sign in this browser');

  const authPath = path.join(dataDir, 'auth.json');
  assert.ok(existsSync(authPath), 'setup must write data/auth.json');
  const auth = JSON.parse(readFileSync(authPath, 'utf8'));
  assert.equal(auth.pin.algo, 'scrypt');
  assert.ok(auth.pin.salt && auth.pin.hash);
  assert.ok(!JSON.stringify(auth).includes(`"${TEST_PIN}"`), 'PIN must not be stored as plain text');
  const authHash = auth.pin.hash;

  const repeat = await http(port, '/api/setup', {
    method: 'POST',
    body: { pin: '1111', confirmPin: '1111', startWithWindows: false },
  });
  assert.equal(repeat.status, 409);
  assert.equal(JSON.parse(readFileSync(authPath, 'utf8')).pin.hash, authHash);

  const badStartup = await http(port, '/api/setup/startup', {
    method: 'POST',
    body: { enabled: true },
  });
  assert.equal(badStartup.status, 401);

  const authStatus = await http(port, '/api/auth/status', { headers: { Cookie: cookieJarHeader(jar) } });
  assert.equal(authStatus.json.configured, true);
  assert.equal(authStatus.json.authenticated, true);

  const loginJar = new Map(jar);
  const login = await http(port, '/api/auth/login', {
    method: 'POST',
    body: { pin: TEST_PIN, deviceId: status.json.deviceId },
  });
  assert.equal(login.status, 200, login.body);
  assert.equal(login.json.authenticated, true);
  mergeCookies(loginJar, login.setCookies);

  const invalidStartup = await http(port, '/api/setup/startup', {
    method: 'POST',
    body: { enabled: 'yes' },
    headers: { Cookie: cookieJarHeader(loginJar) },
  });
  assert.equal(invalidStartup.status, 400);

  const configuredPage = await http(port, '/setup', { headers: { Cookie: cookieJarHeader(loginJar) } });
  assert.equal(configuredPage.status, 200);
});

test('authenticated setup can replace an existing PIN and signs out old sessions', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'harbor-setup-change-'));
  const port = await freePort();
  let server = null;
  t.after(async () => {
    await stopServer(server);
    rmSync(dataDir, { recursive: true, force: true });
  });
  server = await startServer(dataDir, port);

  const first = await http(port, '/api/setup', {
    method: 'POST',
    body: { pin: '1234', confirmPin: '1234', startWithWindows: false },
  });
  assert.equal(first.status, 200, first.body);
  const firstJar = new Map();
  mergeCookies(firstJar, first.setCookies);
  assert.ok(firstJar.has('harbor_session') && firstJar.has('harbor_device'));
  const oldJar = new Map(firstJar);

  const change = await http(port, '/api/setup', {
    method: 'POST',
    body: { pin: '5678', confirmPin: '5678', startWithWindows: false },
    headers: { Cookie: cookieJarHeader(firstJar) },
  });
  assert.equal(change.status, 200, change.body);
  assert.equal(change.json.firstSetup, false);
  mergeCookies(firstJar, change.setCookies);

  const oldSessionCheck = await http(port, '/api/auth/status', { headers: { Cookie: cookieJarHeader(oldJar) } });
  assert.equal(oldSessionCheck.json.authenticated, false, 'old session must be signed out after PIN change');

  const newSessionCheck = await http(port, '/api/auth/status', { headers: { Cookie: cookieJarHeader(firstJar) } });
  assert.equal(newSessionCheck.json.authenticated, true, 'new session from setup must work');

  const oldPin = await http(port, '/api/auth/login', {
    method: 'POST',
    body: { pin: '1234', deviceId: first.json.deviceId },
  });
  assert.equal(oldPin.status, 401);
  const newPin = await http(port, '/api/auth/login', {
    method: 'POST',
    body: { pin: '5678', deviceId: first.json.deviceId },
  });
  assert.equal(newPin.status, 200, newPin.body);
});
