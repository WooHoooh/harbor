// Tests for auth.mjs + scripts/set-pin.mjs. Uses temp data dirs only;
// never touches the real data/auth.json. Fake clock via createAuth({now})
// so the 60s lockout and 30-day expiry are tested without sleeping.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth, hashPin, isValidPin, verifyPin } from '../auth.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SET_PIN = path.join(ROOT, '..', 'scripts', 'set-pin.mjs');
const PIN = '0000';
const WRONG = '1357';
const NEW_PIN = '9753';
const T0 = Date.parse('2025-01-01T00:00:00.000Z');
// Fast scrypt for most tests; pin records store their own params, so a
// default-strength hash still verifies. One test exercises the defaults.
const FAST = { N: 1024, r: 8, p: 1, keylen: 32 };

function makeHarness(t, { scrypt = FAST } = {}) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'harbor-auth-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  let nowMs = T0;
  const auth = createAuth({ dataDir, now: () => nowMs, scrypt });
  return {
    auth,
    dataDir,
    configPath: path.join(dataDir, 'auth.json'),
    now: () => nowMs,
    advance: (ms) => { nowMs += ms; },
  };
}

function reqWith(cookies = {}) {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  return { headers: cookie ? { cookie } : {} };
}

// Turns a setCookies array into the Cookie header a browser would send back.
function cookieHeaderFrom(setCookies) {
  const jar = {};
  for (const c of setCookies || []) {
    const pair = String(c).split(';')[0];
    const eq = pair.indexOf('=');
    jar[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  assert.ok(jar.harbor_device || jar.harbor_session, 'expected a harbor cookie');
  return jar;
}

// status() -> device cookie, then login() with the real PIN.
function loginOk(h, { ip = '127.0.0.1', userAgent = 'test-agent' } = {}) {
  const st = h.auth.status(reqWith());
  const deviceId = st.deviceId;
  const res = h.auth.login({ pin: PIN, deviceId, ip, userAgent });
  assert.equal(res.ok, true);
  return { deviceId, login: res, sessionJar: cookieHeaderFrom(res.setCookies) };
}

function authedReq({ deviceId, sessionJar }) {
  return reqWith({ harbor_device: deviceId, harbor_session: sessionJar.harbor_session });
}

function runSetPin(h, { envPin, argv = [], dataDir = h?.dataDir, input } = {}) {
  const env = { ...process.env, HARBOR_DATA_DIR: dataDir };
  delete env.HARBOR_PIN;
  if (envPin !== undefined) env.HARBOR_PIN = envPin;
  return spawnSync(process.execPath, [SET_PIN, ...argv], { env, input, encoding: 'utf8' });
}

test('fail closed before setup: no config, login rejected, status issues a device', (t) => {
  const h = makeHarness(t);
  const st = h.auth.status(reqWith());
  assert.equal(st.configured, false);
  assert.equal(st.authenticated, false);
  assert.match(st.deviceId, /^[0-9a-f-]{36}$/);
  assert.equal(st.setCookies.length, 1);
  assert.match(st.setCookies[0], /^harbor_device=/);
  assert.equal(existsSync(h.configPath), false, 'status must not create auth.json');
  assert.deepEqual(h.auth.authenticate(reqWith()), { authenticated: false, deviceId: null, session: null });
  assert.throws(
    () => h.auth.login({ pin: PIN, deviceId: st.deviceId, ip: '127.0.0.1' }),
    (err) => err.status === 503 && err.code === 'not_configured',
  );
  assert.equal(existsSync(h.configPath), false, 'rejected login must not create auth.json');
});

test('set-pin (env): writes hashed config, never prints the PIN, preserves state unless --reset', (t) => {
  const h = makeHarness(t);
  const first = runSetPin(h, { envPin: PIN });
  assert.equal(first.status, 0, first.stderr);
  assert.ok(!first.stdout.includes(PIN) && !first.stderr.includes(PIN));
  const cfg = JSON.parse(readFileSync(h.configPath, 'utf8'));
  assert.equal(cfg.pin.algo, 'scrypt');
  assert.ok(cfg.pin.salt && cfg.pin.hash);
  assert.equal(verifyPin(PIN, cfg.pin), true);
  assert.equal(verifyPin(WRONG, cfg.pin), false);
  assert.ok(!readFileSync(h.configPath, 'utf8').includes(PIN), 'no plaintext PIN at rest');

  // Establish a device + session, then rotate the PIN without --reset.
  const st = h.auth.status(reqWith());
  const login = h.auth.login({ pin: PIN, deviceId: st.deviceId, ip: '127.0.0.1' });
  assert.equal(login.ok, true);
  const rotated = runSetPin(h, { argv: [WRONG] });
  assert.equal(rotated.status, 0, rotated.stderr);
  assert.ok(!rotated.stdout.includes(WRONG));
  const after = JSON.parse(readFileSync(h.configPath, 'utf8'));
  assert.equal(after.devices.length, 1, 'devices preserved without --reset');
  assert.equal(after.sessions.length, 1, 'sessions preserved without --reset');
  assert.equal(verifyPin(WRONG, after.pin), true);

  const reset = runSetPin(h, { envPin: PIN, argv: ['--reset'] });
  assert.equal(reset.status, 0, reset.stderr);
  const cleared = JSON.parse(readFileSync(h.configPath, 'utf8'));
  assert.deepEqual(cleared.devices, []);
  assert.deepEqual(cleared.sessions, []);
});

test('set-pin: stdin pin works; invalid PINs are rejected without echoing them', (t) => {
  const h = makeHarness(t);
  const viaStdin = runSetPin(h, { input: `${PIN}\n` });
  assert.equal(viaStdin.status, 0, viaStdin.stderr);
  assert.equal(verifyPin(PIN, JSON.parse(readFileSync(h.configPath, 'utf8')).pin), true);

  for (const bad of ['12', '123456789', '12a4', '']) {
    const dir2 = mkdtempSync(path.join(os.tmpdir(), 'harbor-auth-bad-'));
    t.after(() => rmSync(dir2, { recursive: true, force: true }));
    const res = runSetPin(h, { envPin: bad, dataDir: dir2 });
    assert.notEqual(res.status, 0, `PIN ${JSON.stringify(bad)} must be rejected`);
    if (bad) assert.ok(!`${res.stdout}${res.stderr}`.includes(bad), 'rejected PIN must not be echoed');
  }
});

test('hashPin/verifyPin helpers: defaults, format validation, no plaintext', () => {
  assert.equal(isValidPin('1234'), true);
  assert.equal(isValidPin('12345678'), true);
  assert.equal(isValidPin('123'), false);
  assert.equal(isValidPin('123456789'), false);
  assert.equal(isValidPin('12a4'), false);
  assert.equal(isValidPin(2468), false, 'numeric PIN must be rejected');
  const record = hashPin(PIN); // default-strength scrypt
  assert.equal(verifyPin(PIN, record), true);
  assert.equal(verifyPin(WRONG, record), false);
  assert.equal(JSON.stringify(record).includes(PIN), false);
  // Different salts per hash.
  assert.notEqual(hashPin(PIN, { scrypt: FAST }).salt, hashPin(PIN, { scrypt: FAST }).salt);
});

test('device cookie: stable UDID, correct attributes, no rotation on later visits', (t) => {
  const h = makeHarness(t);
  const first = h.auth.status(reqWith());
  const cookie = first.setCookies[0];
  assert.ok(cookie.startsWith(`harbor_device=${first.deviceId};`));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /Max-Age=31536000/);
  assert.ok(!/;\s*Secure\b/i.test(cookie), 'no Secure flag (LAN HTTP)');

  const second = h.auth.status(reqWith({ harbor_device: first.deviceId }));
  assert.equal(second.deviceId, first.deviceId);
  assert.deepEqual(second.setCookies, []);

  // A malformed device cookie is replaced with a fresh UDID.
  const replaced = h.auth.status(reqWith({ harbor_device: 'not-a-uuid' }));
  assert.notEqual(replaced.deviceId, 'not-a-uuid');
  assert.match(replaced.deviceId, /^[0-9a-f-]{36}$/);
  assert.equal(replaced.setCookies.length, 1);
});

test('wrong PIN: generic error with attemptsRemaining, then 60s lockout per IP', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  const deviceId = h.auth.status(reqWith()).deviceId;
  const attempt = (pin) => () => h.auth.login({ pin, deviceId, ip: '10.0.0.9' });

  for (let i = 1; i <= 4; i++) {
    assert.throws(attempt(WRONG), (err) => {
      assert.equal(err.status, 401);
      assert.equal(err.code, 'invalid_pin');
      assert.equal(err.message, 'Invalid PIN', 'generic message');
      assert.equal(err.attemptsRemaining, 5 - i);
      assert.equal(err.retryAfter, 0);
      return true;
    });
  }
  // 5th failure trips the lockout.
  assert.throws(attempt(WRONG), (err) => err.status === 401 && err.attemptsRemaining === 0 && err.retryAfter === 60);
  // Even the correct PIN is refused while locked.
  assert.throws(attempt(PIN), (err) => err.status === 429 && err.code === 'rate_limited' && err.retryAfter > 0 && err.retryAfter <= 60);
  // A different IP is not locked out.
  assert.equal(h.auth.login({ pin: PIN, deviceId, ip: '10.0.0.10' }).ok, true);
  // After the lockout window (fake clock), the correct PIN works again.
  h.advance(61_000);
  assert.equal(h.auth.login({ pin: PIN, deviceId, ip: '10.0.0.9' }).ok, true);
});

test('wrong PIN: lockout stays per IP when device IDs rotate', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  for (let i = 0; i < 5; i++) {
    assert.throws(
      () => h.auth.login({ pin: WRONG, deviceId: randomUUID(), ip: '10.1.1.1' }),
      (err) => err.status === 401 && err.code === 'invalid_pin',
    );
  }
  // A fresh device UUID from the same IP is locked out, even with the right PIN.
  assert.throws(
    () => h.auth.login({ pin: PIN, deviceId: randomUUID(), ip: '10.1.1.1' }),
    (err) => err.status === 429 && err.code === 'rate_limited',
  );
  // Another IP is unaffected.
  assert.equal(h.auth.login({ pin: PIN, deviceId: randomUUID(), ip: '10.1.1.2' }).ok, true);
});

test('status: anonymous probes do not register devices; login does', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  for (let i = 0; i < 3; i++) h.auth.status(reqWith());
  let cfg = JSON.parse(readFileSync(h.configPath, 'utf8'));
  assert.equal(cfg.devices.length, 0, 'status must not add devices');
  assert.equal(cfg.sessions.length, 0);

  const deviceId = randomUUID();
  assert.equal(h.auth.login({ pin: PIN, deviceId, ip: '127.0.0.1' }).ok, true);
  cfg = JSON.parse(readFileSync(h.configPath, 'utf8'));
  assert.equal(cfg.devices.length, 1, 'successful login registers the device');
  assert.equal(cfg.devices[0].id, deviceId);
});

test('login + session cookie: HttpOnly/SameSite, 32-byte token, only its hash at rest', (t) => {
  const h = makeHarness(t, { scrypt: undefined }); // exercise default scrypt params
  runSetPin(h, { envPin: PIN });
  const { deviceId, login, sessionJar } = loginOk(h);
  assert.equal(login.authenticated, true);
  assert.equal(login.deviceId, deviceId);
  assert.equal(login.setCookies.length, 1);
  const cookie = login.setCookies[0];
  assert.ok(cookie.startsWith('harbor_session='));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /Max-Age=2592000/);
  assert.ok(!/;\s*Secure\b/i.test(cookie));

  const token = sessionJar.harbor_session;
  assert.equal(Buffer.from(token, 'base64url').length, 32);
  const raw = readFileSync(h.configPath, 'utf8');
  assert.ok(!raw.includes(token), 'raw session token must never be stored');
  assert.ok(!raw.includes(PIN), 'plaintext PIN must never be stored');
  const expectedHash = createHash('sha256').update(token, 'utf8').digest('hex');
  assert.ok(raw.includes(expectedHash), 'only the SHA-256 hash of the token is stored');
  const cfg = JSON.parse(raw);
  assert.equal(cfg.sessions[0].deviceId, deviceId);
  assert.equal(cfg.sessions[0].expiresAt, new Date(T0 + 30 * 24 * 60 * 60 * 1000).toISOString());
});

test('authenticate: requires session + matching device cookie; status reflects it', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  const { deviceId, sessionJar } = loginOk(h);
  const req = authedReq({ deviceId, sessionJar });

  const authn = h.auth.authenticate(req);
  assert.equal(authn.authenticated, true);
  assert.equal(authn.deviceId, deviceId);
  assert.equal(authn.session.deviceId, deviceId);
  assert.ok(!('tokenHash' in authn.session), 'session hash must not leak');
  assert.ok(!JSON.stringify(authn).includes(sessionJar.harbor_session));

  const st = h.auth.status(req);
  assert.deepEqual({ configured: st.configured, authenticated: st.authenticated, deviceId: st.deviceId },
    { configured: true, authenticated: true, deviceId });

  // Session cookie alone (device cookie dropped) is not enough.
  assert.equal(h.auth.authenticate(reqWith({ harbor_session: sessionJar.harbor_session })).authenticated, false);
  // Device cookie alone is not enough.
  assert.equal(h.auth.authenticate(reqWith({ harbor_device: deviceId })).authenticated, false);
  // Tampered token is not enough.
  assert.equal(h.auth.authenticate(reqWith({ harbor_device: deviceId, harbor_session: `${sessionJar.harbor_session}x` })).authenticated, false);
});

test('device binding: a session does not authenticate under a different device', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  const { deviceId, sessionJar } = loginOk(h);
  const otherDevice = randomUUID();
  const foreign = reqWith({ harbor_device: otherDevice, harbor_session: sessionJar.harbor_session });
  assert.equal(h.auth.authenticate(foreign).authenticated, false);
  // The rightful pairing still works.
  assert.equal(h.auth.authenticate(authedReq({ deviceId, sessionJar })).authenticated, true);
  // Login without a deviceId is rejected (login requires the exact UDID).
  assert.throws(() => h.auth.login({ pin: PIN, ip: '127.0.0.1' }), (err) => err.status === 400 && err.code === 'device_required');
  assert.throws(() => h.auth.login({ pin: PIN, deviceId: 'nope', ip: '127.0.0.1' }), (err) => err.status === 400);
});

test('logout: server-side invalidation, clears only the session cookie', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  const { deviceId, sessionJar } = loginOk(h);
  const req = authedReq({ deviceId, sessionJar });
  assert.equal(h.auth.authenticate(req).authenticated, true);

  const out = h.auth.logout(req);
  assert.equal(out.setCookies.length, 1);
  assert.match(out.setCookies[0], /^harbor_session=;/);
  assert.match(out.setCookies[0], /Max-Age=0/);
  assert.ok(!out.setCookies[0].includes('harbor_device'), 'device cookie is kept');

  // Presenting the old cookies no longer authenticates.
  assert.equal(h.auth.authenticate(req).authenticated, false);
  assert.equal(h.auth.status(req).authenticated, false);
  // Logout is idempotent.
  assert.equal(h.auth.logout(reqWith()).setCookies.length, 1);
});

test('changePin: rehashes, rejects wrong current PIN, invalidates other sessions only', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  const a = loginOk(h);
  const b = h.auth.login({ pin: PIN, deviceId: a.deviceId, ip: '127.0.0.1' });
  const bJar = cookieHeaderFrom(b.setCookies);
  const reqA = authedReq({ deviceId: a.deviceId, sessionJar: a.sessionJar });
  const reqB = authedReq({ deviceId: a.deviceId, sessionJar: bJar });

  // Unauthenticated callers cannot change the PIN.
  assert.throws(
    () => h.auth.changePin({ currentPin: PIN, newPin: NEW_PIN, req: reqWith({ harbor_device: a.deviceId }) }),
    (err) => err.status === 401 && err.code === 'unauthenticated',
  );
  // Wrong current PIN: generic error, PIN unchanged.
  assert.throws(
    () => h.auth.changePin({ currentPin: WRONG, newPin: NEW_PIN, req: reqA }),
    (err) => err.status === 401 && err.code === 'invalid_pin',
  );
  // Malformed new PIN.
  assert.throws(
    () => h.auth.changePin({ currentPin: PIN, newPin: '12a', req: reqA }),
    (err) => err.status === 400 && err.code === 'invalid_pin_format',
  );

  const changed = h.auth.changePin({ currentPin: PIN, newPin: NEW_PIN, req: reqA });
  assert.deepEqual(changed, { ok: true, setCookies: [] });

  // The session that made the change stays valid; the other session is gone.
  assert.equal(h.auth.authenticate(reqA).authenticated, true);
  assert.equal(h.auth.authenticate(reqB).authenticated, false);

  // Old PIN no longer works; new PIN does.
  assert.throws(() => h.auth.login({ pin: PIN, deviceId: a.deviceId, ip: '127.0.0.2' }), (err) => err.status === 401);
  assert.equal(h.auth.login({ pin: NEW_PIN, deviceId: a.deviceId, ip: '127.0.0.2' }).ok, true);
  assert.ok(!readFileSync(h.configPath, 'utf8').includes(NEW_PIN));
});

test('securityInfo: lists devices with current flag, leaks no secrets', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  const a = loginOk(h);
  const other = randomUUID();
  assert.equal(h.auth.login({ pin: PIN, deviceId: other, ip: '127.0.0.3' }).ok, true);

  const info = h.auth.securityInfo(authedReq({ deviceId: a.deviceId, sessionJar: a.sessionJar }));
  assert.equal(info.deviceId, a.deviceId);
  assert.equal(info.devices.length, 2);
  const current = info.devices.find((d) => d.current);
  assert.equal(current.id, a.deviceId);
  assert.ok(current.firstSeen && current.lastSeen);
  assert.equal(info.devices.filter((d) => d.current).length, 1);
  const text = JSON.stringify(info);
  assert.ok(!text.includes(a.sessionJar.harbor_session));
  assert.ok(!text.includes('tokenHash') && !text.includes('scrypt') && !text.includes(PIN));

  // No cookies -> no current device, but the registry is still listed.
  const anon = h.auth.securityInfo(reqWith());
  assert.equal(anon.deviceId, null);
  assert.equal(anon.devices.length, 2);
  assert.ok(anon.devices.every((d) => d.current === false));
});

test('sessions expire after 30 days (fake clock)', (t) => {
  const h = makeHarness(t);
  runSetPin(h, { envPin: PIN });
  const { deviceId, sessionJar } = loginOk(h);
  const req = authedReq({ deviceId, sessionJar });
  h.advance(29 * 24 * 60 * 60 * 1000);
  assert.equal(h.auth.authenticate(req).authenticated, true);
  h.advance(2 * 24 * 60 * 60 * 1000); // day 31
  assert.equal(h.auth.authenticate(req).authenticated, false);
  const cfg = JSON.parse(readFileSync(h.configPath, 'utf8'));
  assert.equal(cfg.sessions.length, 0, 'expired sessions are pruned');
});
