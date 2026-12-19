// Startup hardening checks for server.mjs.
// Run: node --test tests/server-start.test.mjs
//
// Every server here runs on a throwaway port (127.0.0.1 or the machine's own
// interface address) with a temporary HARBOR_DATA_DIR. Nothing touches 5573.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'server.mjs');
const START_TIMEOUT_MS = 15_000;
const EXIT_WAIT_MS = 15_000;

function lanAddress() {
  const entries = Object.values(networkInterfaces()).flat()
    .filter((entry) => entry && !entry.internal && entry.family === 'IPv4');
  // Prefer a real private address so the "wildcard binds but loopback answers
  // from the stale server" case is realistic; fall back to any local one.
  return (entries.find((entry) => /^192\.168\./.test(entry.address))
    || entries.find((entry) => /^10\./.test(entry.address))
    || entries[0] || null)?.address || '127.0.0.1';
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => {
    if (!server || !server.listening) { resolve(); return; }
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

// A stand-in for an older Harbor: any HTTP answer on the port, and no
// /api/auth/status route, like the server started before PIN auth existed.
function fakeStaleHarbor(status = 404) {
  return createServer((request, response) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(status === 404 ? { ok: false, error: 'Not found' } : { ok: true }));
  });
}

function request(port, host, pathname = '/api/auth/status') {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host, port, path: pathname, timeout: 3000, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    req.end();
  });
}

function requestWithHeaders(port, { hostHeader, path: requestPath = '/api/auth/status', method = 'GET', origin = '', body = '', extraHeaders = {} }) {
  return new Promise((resolve, reject) => {
    const headers = { Host: hostHeader, ...extraHeaders };
    if (origin) headers.Origin = origin;
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    const req = httpRequest({ host: '127.0.0.1', port, path: requestPath, method, headers, timeout: 3000 }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: text }));
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function startServer(env, port, host) {
  const child = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      HARBOR_PORT: String(port),
      HARBOR_HOST: host,
      HARBOR_SKIP_PORT_CHECK: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const state = { child, stdout: '', stderr: '', exited: false, code: null, signal: null };
  child.stdout.on('data', (chunk) => { state.stdout += chunk; });
  child.stderr.on('data', (chunk) => { state.stderr += chunk; });
  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      state.exited = true;
      state.code = code;
      state.signal = signal;
      resolve({ code, signal });
    });
  });
  state.exitedPromise = exited;
  return state;
}

async function waitForExit(state, timeoutMs = EXIT_WAIT_MS) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
  const result = await Promise.race([state.exitedPromise, timeout]);
  clearTimeout(timer);
  return result;
}

async function stop(state) {
  if (!state || state.exited) return;
  state.child.kill();
  await waitForExit(state, 6000);
  if (!state.exited) state.child.kill('SIGKILL');
}

function tempDataDir() {
  return mkdtempSync(path.join(tmpdir(), 'harbor-start-test-'));
}

// Picks a port that is currently free on both the LAN address and loopback by
// letting the OS choose one, then releasing it.
async function freePort(host) {
  const probe = createServer();
  const port = await listen(probe, 0, host);
  await close(probe);
  return port;
}

test('an existing listener on the loopback address makes Harbor exit non-zero', async () => {
  const dataDir = tempDataDir();
  const occupant = fakeStaleHarbor();
  let state = null;
  try {
    const port = await listen(occupant, 0, '127.0.0.1');
    state = startServer({ HARBOR_DATA_DIR: dataDir }, port, '127.0.0.1');
    const result = await waitForExit(state);
    assert.notEqual(result, 'timeout', `server did not exit; stdout=${state.stdout} stderr=${state.stderr}`);
    assert.notEqual(result.code, 0, `expected non-zero exit, got ${result.code}`);
    assert.match(state.stderr, new RegExp(`port ${port} is already in use`));
    assert.match(state.stderr, new RegExp(`127\\.0\\.0\\.1:${port}`));
    assert.match(state.stderr, /Close every Harbor window/);
    assert.match(state.stderr, /never stops processes on its own/);
    // The probe finished and the process left without binding anything.
    assert.doesNotMatch(state.stdout, /Harbor listening/);
    // The stale server is untouched.
    const answer = await request(port, '127.0.0.1');
    assert.equal(answer.status, 404);
  } finally {
    await stop(state);
    await close(occupant);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('HARBOR_HOST=0.0.0.0 still refuses to start when only 127.0.0.1 answers', async (t) => {
  // This is the Windows failure being fixed: the wildcard bind would succeed
  // next to a loopback-only listener (and the reverse), so only the probe can
  // catch it.
  const lan = lanAddress();
  if (lan === '127.0.0.1') {
    t.skip('no non-loopback IPv4 interface to reproduce the LAN case');
    return;
  }
  const dataDir = tempDataDir();
  const occupant = fakeStaleHarbor();
  let state = null;
  try {
    const port = await listen(occupant, 0, '127.0.0.1');
    state = startServer({ HARBOR_DATA_DIR: dataDir }, port, '0.0.0.0');
    const result = await waitForExit(state);
    assert.notEqual(result, 'timeout', `server did not exit; stderr=${state.stderr}`);
    assert.notEqual(result.code, 0);
    assert.match(state.stderr, new RegExp(`127\\.0\\.0\\.1:${port}`));
    assert.match(state.stderr, /port .* is already in use/);
    assert.doesNotMatch(state.stdout, /Harbor listening/);
    assert.doesNotMatch(state.stdout, /LAN access is on/);
  } finally {
    await stop(state);
    await close(occupant);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('HARBOR_REQUIRE_LAN=1 refuses a loopback-only HARBOR_HOST', async () => {
  const dataDir = tempDataDir();
  const port = await freePort('127.0.0.1');
  const state = startServer({ HARBOR_DATA_DIR: dataDir, HARBOR_REQUIRE_LAN: '1' }, port, '127.0.0.1');
  try {
    const result = await waitForExit(state);
    assert.notEqual(result, 'timeout', `server did not exit; stdout=${state.stdout} stderr=${state.stderr}`);
    assert.equal(result.code, 1);
    assert.match(state.stderr, /cannot start in LAN mode/);
    assert.match(state.stderr, /HARBOR_HOST must be 0\.0\.0\.0 or ::/);
    assert.doesNotMatch(state.stdout, /Harbor listening/);
  } finally {
    await stop(state);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('HARBOR_SKIP_PORT_CHECK=1 bypasses only the probe, not the bind', async () => {
  const dataDir = tempDataDir();
  const occupant = fakeStaleHarbor();
  let state = null;
  try {
    const port = await listen(occupant, 0, '127.0.0.1');
    state = startServer({ HARBOR_DATA_DIR: dataDir, HARBOR_SKIP_PORT_CHECK: '1' }, port, '127.0.0.1');
    const result = await waitForExit(state);
    assert.notEqual(result, 'timeout', `server did not exit; stderr=${state.stderr}`);
    assert.notEqual(result.code, 0);
    // Preflight wording is gone; the real bind error is reported instead.
    assert.doesNotMatch(state.stderr, /Something answered on/);
    assert.match(state.stderr, new RegExp(`port ${port} is already in use by another process`));
  } finally {
    await stop(state);
    await close(occupant);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a fresh Harbor starts on a free port and reports apiVersion identity', async () => {
  const dataDir = tempDataDir();
  const port = await freePort('127.0.0.1');
  const state = startServer({ HARBOR_DATA_DIR: dataDir }, port, '127.0.0.1');
  try {
    const deadline = Date.now() + START_TIMEOUT_MS;
    let status = null;
    while (Date.now() < deadline && !state.exited) {
      try {
        status = await request(port, '127.0.0.1');
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    assert.ok(status, `server did not answer; stderr=${state.stderr}`);
    assert.equal(status.status, 200);
    const body = JSON.parse(status.body);
    // Existing shape is unchanged ...
    assert.equal(body.ok, true);
    assert.equal(typeof body.configured, 'boolean');
    assert.equal(typeof body.authenticated, 'boolean');
    assert.match(String(body.deviceId), /^[0-9a-f-]{36}$/i);
    // ... and carries the identity fields.
    assert.equal(body.service, 'harbor');
    assert.equal(body.apiVersion, 2);
    assert.equal(typeof body.serverVersion, 'string');
    assert.equal(Number(body.pid), state.child.pid);
    assert.ok(Number.isFinite(Date.parse(body.startedAt)));
    assert.match(state.stdout, /Harbor listening on http:\/\/127\.0\.0\.1:/);
    assert.match(state.stdout, /Harbor API v2 /);

    const version = await request(port, '127.0.0.1', '/api/version');
    assert.equal(version.status, 200);
    assert.equal(JSON.parse(version.body).apiVersion, 2);

    // Health keeps its original fields and gains the same identity, but it is
    // behind the PIN gate.
    const health = await request(port, '127.0.0.1', '/api/health');
    assert.equal(health.status, 401);
  } finally {
    await stop(state);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('HARBOR_PUBLIC_HOSTS allows only the listed tunnel host names', async () => {
  const dataDir = tempDataDir();
  const port = await freePort('127.0.0.1');
  const state = startServer({
    HARBOR_DATA_DIR: dataDir,
    HARBOR_PUBLIC_HOSTS: 'Demo-Tunnel.trycloudflare.com, second.example:443',
  }, port, '127.0.0.1');
  try {
    const deadline = Date.now() + START_TIMEOUT_MS;
    let ready = false;
    while (Date.now() < deadline && !state.exited) {
      try {
        const answer = await request(port, '127.0.0.1', '/api/version');
        if (answer.status === 200) { ready = true; break; }
      } catch { /* Not listening yet. */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, `Harbor did not start; stderr=${state.stderr}`);
    assert.match(state.stdout, /Public host names allowed: demo-tunnel\.trycloudflare\.com, second\.example\./);

    const tunnel = await requestWithHeaders(port, { hostHeader: 'demo-tunnel.trycloudflare.com' });
    assert.equal(tunnel.status, 200);
    assert.equal(JSON.parse(tunnel.body).service, 'harbor');

    const second = await requestWithHeaders(port, { hostHeader: 'second.example:5573' });
    assert.equal(second.status, 200);

    // Exact names only: another tunnel host name is still rejected.
    const otherTunnel = await requestWithHeaders(port, { hostHeader: 'other-tunnel.trycloudflare.com' });
    assert.equal(otherTunnel.status, 403);
    assert.match(otherTunnel.body, /Forbidden host/);

    // Same-origin POST works through the tunnel host; cross-origin POST does not.
    const crossOrigin = await requestWithHeaders(port, {
      hostHeader: 'demo-tunnel.trycloudflare.com', path: '/api/auth/login', method: 'POST',
      origin: 'https://evil.example', body: JSON.stringify({ pin: '0000' }),
    });
    assert.equal(crossOrigin.status, 403);
    assert.match(crossOrigin.body, /Cross-origin request blocked/);

    const sameOrigin = await requestWithHeaders(port, {
      hostHeader: 'demo-tunnel.trycloudflare.com', path: '/api/auth/login', method: 'POST',
      origin: 'https://demo-tunnel.trycloudflare.com', body: JSON.stringify({ pin: '0000' }),
    });
    assert.notEqual(sameOrigin.status, 403, sameOrigin.body);
  } finally {
    await stop(state);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('failed logins through a loopback tunnel are locked out per Cf-Connecting-Ip client', async () => {
  const dataDir = tempDataDir();
  const port = await freePort('127.0.0.1');
  const setup = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'set-pin.mjs')], {
    cwd: ROOT,
    env: { ...process.env, HARBOR_DATA_DIR: dataDir, HARBOR_PIN: '0000' },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(setup.status, 0, setup.stderr);
  const state = startServer({
    HARBOR_DATA_DIR: dataDir,
    HARBOR_PUBLIC_HOSTS: 'demo-tunnel.trycloudflare.com',
  }, port, '127.0.0.1');
  try {
    const deadline = Date.now() + START_TIMEOUT_MS;
    let ready = false;
    while (Date.now() < deadline && !state.exited) {
      try {
        const answer = await request(port, '127.0.0.1', '/api/version');
        if (answer.status === 200) { ready = true; break; }
      } catch { /* Not listening yet. */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, `Harbor did not start; stderr=${state.stderr}`);

    const login = (clientIp, pin = '1357') => requestWithHeaders(port, {
      hostHeader: 'demo-tunnel.trycloudflare.com', path: '/api/auth/login', method: 'POST',
      origin: 'https://demo-tunnel.trycloudflare.com',
      extraHeaders: clientIp ? { 'Cf-Connecting-Ip': clientIp } : {},
      body: JSON.stringify({ pin, deviceId: randomUUID() }),
    });

    const statuses = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await login('203.0.113.9')).status);
    assert.deepEqual(statuses, [401, 401, 401, 401, 401]);
    assert.equal((await login('203.0.113.9')).status, 429, 'remote client is locked out after 5 failures');

    // Another tunnel client has its own bucket.
    assert.equal((await login('198.51.100.7')).status, 401, 'other remote client is not locked out');
    // A direct local login (no Cloudflare header) has its own bucket too.
    assert.equal((await login('')).status, 401, 'local browser is not locked out by remote failures');
  } finally {
    await stop(state);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Windows LAN batch launcher runs the restart helper in LAN mode', { skip: process.platform !== 'win32' }, async () => {
  const port = await freePort('127.0.0.1');
  const launcher = readFileSync(path.join(ROOT, 'harbor-lan.bat'), 'utf8');
  assert.match(launcher, /set "HARBOR_REQUIRE_LAN=1"/);
  const result = spawnSync('cmd.exe', ['/d', '/c', '.\\harbor-lan.bat', '-Port', String(port), '-WhatIf'], {
    cwd: ROOT,
    input: '\n',
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20_000,
  });
  const text = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, text);
  assert.match(result.stdout, /Restarting Harbor in LAN mode/);
  assert.match(result.stdout, /Harbor listening on/);
  assert.match(result.stdout, /ipconfig/i);
  assert.match(result.stdout, new RegExp(`What if: would now start .*server\\.mjs with HARBOR_PORT=${port}\\.`));
});

function runRestartHelper(port) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(ROOT, 'scripts', 'restart-harbor.ps1'),
      '-Port', String(port), '-WhatIf',
    ], { cwd: ROOT, windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

async function waitForChildExit(child, timeoutMs) {
  let timer;
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
  ]);
  clearTimeout(timer);
}

test('restart helper refuses a foreign node process whose file name contains server.mjs', { skip: process.platform !== 'win32' }, async () => {
  const dir = tempDataDir();
  const foreignScript = path.join(dir, 'unrelated-server.mjs');
  writeFileSync(foreignScript, "import { createServer } from 'node:http';\n" +
    "const port = Number(process.argv[2]);\n" +
    "createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('foreign'); })\n" +
    "  .listen(port, '127.0.0.1');\n");
  const port = await freePort('127.0.0.1');
  const child = spawn(process.execPath, [foreignScript, String(port)], {
    cwd: dir,
    stdio: 'ignore',
    windowsHide: true,
  });
  try {
    const deadline = Date.now() + START_TIMEOUT_MS;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const answer = await request(port, '127.0.0.1', '/');
        if (answer.status === 200) { ready = true; break; }
      } catch { /* Not listening yet. */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'foreign node server did not start');
    const result = await runRestartHelper(port);
    const text = `${result.out}\n${result.err}`;
    assert.equal(result.code, 1, text);
    assert.match(text, new RegExp(`pid\\(s\\) ${child.pid} listen on port ${port} but are not node server\\.mjs`));
    assert.match(text, /Nothing was stopped/);
    assert.doesNotMatch(text, /would stop Harbor pid/);
    // The foreign process is untouched and still answers.
    const after = await request(port, '127.0.0.1', '/');
    assert.equal(after.status, 200);
  } finally {
    child.kill();
    await waitForChildExit(child, 1500);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('restart helper recognizes this project\'s Harbor server on a test port', { skip: process.platform !== 'win32' }, async () => {
  const dataDir = tempDataDir();
  const port = await freePort('127.0.0.1');
  const state = startServer({ HARBOR_DATA_DIR: dataDir }, port, '127.0.0.1');
  try {
    const deadline = Date.now() + START_TIMEOUT_MS;
    let ready = false;
    while (Date.now() < deadline && !state.exited) {
      try {
        const answer = await request(port, '127.0.0.1', '/api/version');
        if (answer.status === 200) { ready = true; break; }
      } catch { /* Not listening yet. */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, `Harbor did not start; stderr=${state.stderr}`);
    const result = await runRestartHelper(port);
    const text = `${result.out}\n${result.err}`;
    assert.equal(result.code, 0, text);
    assert.match(text, new RegExp(`would stop Harbor pid ${state.child.pid} `));
    assert.doesNotMatch(text, /No running Harbor found/);
  } finally {
    await stop(state);
    rmSync(dataDir, { recursive: true, force: true });
  }
});
