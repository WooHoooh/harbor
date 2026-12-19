// Harbor PIN auth foundation (Node built-ins only).
//
// Security invariants:
// - The PIN is never stored or logged in plaintext: only a scrypt salt+hash
//   in data/auth.json (mode 0600, atomic write).
// - Session tokens are 32 random bytes; only their SHA-256 hash is stored.
// - Fail closed: with no (or a corrupt) config, `configured` is false and
//   login is rejected. There is no default/hardcoded PIN anywhere.
// - Devices get a server-generated UUID (harbor_device cookie). Sessions are
//   bound to that device: authenticate() requires the session cookie AND the
//   matching device cookie.
// - Cookies are HttpOnly + SameSite=Strict + Path=/ with NO Secure flag so
//   they work over plain LAN HTTP (this is a local-first LAN dashboard).
//
// All methods are synchronous (small sync file I/O, single-process server).
// Callers may still `await` them safely.

import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEVICE_COOKIE = 'harbor_device';
export const SESSION_COOKIE = 'harbor_session';

const DEVICE_MAX_AGE = 31536000; // 1 year, seconds
const SESSION_MAX_AGE = 2592000; // 30 days, seconds
const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_FAILURES = 5;
const DEFAULT_LOCKOUT_MS = 60000;
const TOUCH_THROTTLE_MS = 60000;
const PIN_RE = /^[0-9]{4,8}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export class AuthError extends Error {
  constructor(message, { status = 500, code = 'auth_error', retryAfter = 0, attemptsRemaining } = {}) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    if (attemptsRemaining !== undefined) this.attemptsRemaining = attemptsRemaining;
  }
}

export function isValidPin(pin) {
  return typeof pin === 'string' && PIN_RE.test(pin);
}

export function isValidDeviceId(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function toIso(ms) {
  return new Date(ms).toISOString();
}

function truncate(value, max = 256) {
  const text = String(value ?? '');
  return text.length > max ? text.slice(0, max) : text;
}

// --- PIN hashing (exported for scripts/set-pin.mjs) ---------------------------

export function hashPin(pin, { scrypt = DEFAULT_SCRYPT, now = Date.now() } = {}) {
  if (!isValidPin(pin)) {
    throw new AuthError('PIN must be a string of 4-8 digits', { status: 400, code: 'invalid_pin_format' });
  }
  const params = { ...DEFAULT_SCRYPT, ...scrypt };
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, params.keylen, { N: params.N, r: params.r, p: params.p });
  return {
    algo: 'scrypt',
    salt: salt.toString('base64'),
    hash: hash.toString('base64'),
    N: params.N,
    r: params.r,
    p: params.p,
    keylen: params.keylen,
    updatedAt: toIso(now),
  };
}

export function verifyPin(pin, record) {
  if (!isValidPin(pin) || !record || record.algo !== 'scrypt' || !record.salt || !record.hash) return false;
  try {
    const keylen = Number(record.keylen) || DEFAULT_SCRYPT.keylen;
    const expected = Buffer.from(String(record.hash), 'base64');
    if (!expected.length) return false;
    const actual = scryptSync(pin, Buffer.from(String(record.salt), 'base64'), keylen, {
      N: Number(record.N) || DEFAULT_SCRYPT.N,
      r: Number(record.r) || DEFAULT_SCRYPT.r,
      p: Number(record.p) || DEFAULT_SCRYPT.p,
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// --- Cookies (exported helpers; no dependencies) ------------------------------

export function parseCookieHeader(header) {
  const out = {};
  if (typeof header !== 'string' || !header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || name in out) continue;
    let value = part.slice(eq + 1).trim();
    try { value = decodeURIComponent(value); } catch { /* keep raw value */ }
    out[name] = value;
  }
  return out;
}

// Accepts a cookie-header string, a Node req ({headers:{cookie}}), or a
// plain {cookie: '...'} object. Anything else yields {}.
export function parseCookies(reqOrHeader) {
  if (typeof reqOrHeader === 'string') return parseCookieHeader(reqOrHeader);
  if (!reqOrHeader || typeof reqOrHeader !== 'object') return {};
  if (typeof reqOrHeader.cookie === 'string') return parseCookieHeader(reqOrHeader.cookie);
  const header = reqOrHeader.headers?.cookie ?? reqOrHeader.headers?.Cookie;
  return parseCookieHeader(typeof header === 'string' ? header : '');
}

function deviceCookie(deviceId) {
  return `${DEVICE_COOKIE}=${deviceId}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DEVICE_MAX_AGE}`;
}

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE}`;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

// --- Config file ---------------------------------------------------------------

export function resolveDataDir(dataDir) {
  const chosen = dataDir || process.env.HARBOR_DATA_DIR || path.join(ROOT_DIR, 'data');
  return path.resolve(String(chosen));
}

export function resolveAuthConfigPath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'auth.json');
}

export function emptyAuthConfig() {
  return { version: 1, pin: null, devices: [], sessions: [] };
}

function normalizeConfig(raw) {
  const base = emptyAuthConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  base.version = Number(raw.version) || 1;
  // A malformed pin record is treated as "not configured" (fail closed)
  // rather than trusted; verifyPin() also refuses malformed records.
  if (raw.pin && typeof raw.pin === 'object' && raw.pin.algo === 'scrypt' && raw.pin.salt && raw.pin.hash) {
    base.pin = raw.pin;
  }
  if (Array.isArray(raw.devices)) {
    base.devices = raw.devices.filter((d) => d && isValidDeviceId(d.id));
  }
  if (Array.isArray(raw.sessions)) {
    base.sessions = raw.sessions.filter(
      (s) => s && typeof s.tokenHash === 'string' && s.tokenHash && isValidDeviceId(s.deviceId),
    );
  }
  return base;
}

// Returns a normalized config, or null when no file exists.
// Throws AuthError{code:'config_invalid'} when the file exists but is unreadable.
export function loadAuthConfig(dataDir) {
  const file = resolveAuthConfigPath(dataDir);
  if (!existsSync(file)) return null;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new AuthError('Auth config is unreadable', { status: 500, code: 'config_invalid' });
  }
  return normalizeConfig(parsed);
}

// Atomic write: temp file in the same directory, then rename. Mode 0600
// (best-effort on Windows, where POSIX modes are largely ignored).
export function saveAuthConfig(dataDir, config) {
  const file = resolveAuthConfigPath(dataDir);
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const normalized = normalizeConfig(config);
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* best effort */ }
    renameSync(tmp, file);
    try { chmodSync(file, 0o600); } catch { /* best effort */ }
  } catch (err) {
    try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
  return normalized;
}

function sha256Hex(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function hashEqual(aHex, bHex) {
  try {
    const a = Buffer.from(String(aHex), 'hex');
    const b = Buffer.from(String(bHex), 'hex');
    return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function userAgentFrom(req, fallback) {
  const value = fallback || req?.headers?.['user-agent'] || req?.headers?.['User-Agent'] || req?.userAgent || '';
  return truncate(value);
}

function ipFrom(req, fallback) {
  if (fallback) return String(fallback);
  return String(req?.socket?.remoteAddress || req?.connection?.remoteAddress || req?.ip || '');
}

// --- createAuth -----------------------------------------------------------------

export function createAuth(options = {}) {
  const dataDir = resolveDataDir(options.dataDir);
  const configPath = resolveAuthConfigPath(dataDir);
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const sessionTtlMs = Number(options.sessionTtlMs) || DEFAULT_SESSION_TTL_MS;
  const maxFailures = Number(options.maxFailures) || DEFAULT_MAX_FAILURES;
  const lockoutMs = Number(options.lockoutMs) || DEFAULT_LOCKOUT_MS;
  const scryptOptions = options.scrypt && typeof options.scrypt === 'object' ? options.scrypt : DEFAULT_SCRYPT;

  // Failed-login rate limiting is in-memory per client IP so rotating the
  // device UUID cannot bypass the lockout. It resets on process restart
  // (acceptable for a local-first single-process dashboard); PIN storage and
  // sessions are the durable part.
  const failures = new Map();

  function loadInternal() {
    try {
      return { config: loadAuthConfig(dataDir), corrupt: false };
    } catch {
      return { config: null, corrupt: true };
    }
  }

  function pruneSessions(config, nowMs) {
    const before = config.sessions.length;
    config.sessions = config.sessions.filter((s) => {
      const exp = Date.parse(s.expiresAt);
      return Number.isFinite(exp) && exp > nowMs;
    });
    return config.sessions.length !== before;
  }

  // Registers/updates a device. Returns true when the config changed.
  function ensureDevice(config, deviceId, userAgent, nowMs) {
    const existing = config.devices.find((d) => d.id === deviceId);
    if (!existing) {
      config.devices.push({ id: deviceId, firstSeen: toIso(nowMs), lastSeen: toIso(nowMs), userAgent: truncate(userAgent) });
      return true;
    }
    let changed = false;
    const last = Date.parse(existing.lastSeen);
    if (!Number.isFinite(last) || nowMs - last > TOUCH_THROTTLE_MS) {
      existing.lastSeen = toIso(nowMs);
      changed = true;
    }
    if (userAgent && existing.userAgent !== truncate(userAgent)) {
      existing.userAgent = truncate(userAgent);
      changed = true;
    }
    return changed;
  }

  function publicSession(session) {
    return {
      deviceId: session.deviceId,
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
      expiresAt: session.expiresAt,
    };
  }

  // Core session check against an already-loaded config. Mutates config
  // (prune/touch) and reports whether the caller should persist it.
  function authenticateWithConfig(config, cookies, nowMs) {
    const presentedDevice = isValidDeviceId(cookies[DEVICE_COOKIE]) ? cookies[DEVICE_COOKIE] : null;
    const denied = { authenticated: false, deviceId: presentedDevice, session: null, dirty: false, tokenHash: null };
    if (!config) return denied;
    let dirty = pruneSessions(config, nowMs);
    const token = cookies[SESSION_COOKIE];
    if (!presentedDevice || !token) return { ...denied, dirty };
    const tokenHash = sha256Hex(token);
    const session = config.sessions.find((s) => hashEqual(s.tokenHash, tokenHash));
    if (!session) return { ...denied, dirty };
    const expiresAt = Date.parse(session.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) return { ...denied, dirty };
    // Device binding: the session is only valid with its own device cookie.
    if (session.deviceId !== presentedDevice) return { ...denied, dirty };
    const last = Date.parse(session.lastSeenAt);
    if (!Number.isFinite(last) || nowMs - last > TOUCH_THROTTLE_MS) {
      session.lastSeenAt = toIso(nowMs);
      dirty = true;
    }
    return { authenticated: true, deviceId: session.deviceId, session: publicSession(session), dirty, tokenHash };
  }

  function rateKey(ip) {
    return `ip:${ip || ''}`;
  }

  // Returns a locked AuthError or null; resets the counter once a served
  // lockout has expired.
  function lockedError(key, nowMs) {
    const entry = failures.get(key);
    if (!entry) return null;
    if (entry.lockedUntil > nowMs) {
      return new AuthError('Too many failed attempts. Try again later.', {
        status: 429,
        code: 'rate_limited',
        retryAfter: Math.max(1, Math.ceil((entry.lockedUntil - nowMs) / 1000)),
        attemptsRemaining: 0,
      });
    }
    if (entry.lockedUntil) failures.delete(key);
    return null;
  }

  // Records one failure and returns the generic invalid-PIN error to throw.
  function recordFailure(key, nowMs) {
    const entry = failures.get(key) || { count: 0, lockedUntil: 0 };
    entry.count += 1;
    let retryAfter = 0;
    if (entry.count >= maxFailures) {
      entry.lockedUntil = nowMs + lockoutMs;
      retryAfter = Math.ceil(lockoutMs / 1000);
    }
    failures.set(key, entry);
    return new AuthError('Invalid PIN', {
      status: 401,
      code: 'invalid_pin',
      retryAfter,
      attemptsRemaining: Math.max(0, maxFailures - entry.count),
    });
  }

  function invalidPinError() {
    return new AuthError('Invalid PIN', { status: 401, code: 'invalid_pin', retryAfter: 0, attemptsRemaining: 0 });
  }

  function status(req) {
    const nowMs = now();
    const { config, corrupt } = loadInternal();
    const cookies = parseCookies(req);
    let deviceId = isValidDeviceId(cookies[DEVICE_COOKIE]) ? cookies[DEVICE_COOKIE] : null;
    const setCookies = [];
    if (!deviceId) {
      deviceId = randomUUID();
      setCookies.push(deviceCookie(deviceId));
    }
    let dirty = false;
    if (config) {
      // Anonymous status probes only prune expired sessions. Devices are
      // registered on a successful login, so LAN visitors and health probes
      // cannot grow the trusted-device registry.
      dirty = pruneSessions(config, nowMs) || dirty;
    }
    const authn = authenticateWithConfig(config, cookies, nowMs);
    dirty = authn.dirty || dirty;
    if (config && dirty) saveAuthConfig(dataDir, config);
    return {
      configured: !corrupt && !!config?.pin,
      authenticated: authn.authenticated,
      deviceId,
      setCookies,
    };
  }

  function authenticate(req) {
    const nowMs = now();
    const { config } = loadInternal();
    const result = authenticateWithConfig(config, parseCookies(req), nowMs);
    if (config && result.dirty) saveAuthConfig(dataDir, config);
    return { authenticated: result.authenticated, deviceId: result.deviceId, session: result.session };
  }

  function login({ pin, deviceId: suppliedDeviceId, ip, userAgent, req } = {}) {
    const nowMs = now();
    const cookies = req ? parseCookies(req) : {};
    const deviceId = suppliedDeviceId || cookies[DEVICE_COOKIE] || null;
    if (!isValidDeviceId(deviceId)) {
      throw new AuthError('Device ID is required', { status: 400, code: 'device_required' });
    }
    if (!isValidPin(pin)) {
      throw new AuthError('PIN must be a string of 4-8 digits', { status: 400, code: 'invalid_pin_format' });
    }
    const { config, corrupt } = loadInternal();
    if (!config?.pin) {
      throw new AuthError(corrupt ? 'Auth config is unreadable' : 'PIN is not configured', {
        status: 503,
        code: corrupt ? 'config_invalid' : 'not_configured',
      });
    }
    const key = rateKey(ipFrom(req, ip));
    const locked = lockedError(key, nowMs);
    if (locked) throw locked;

    if (!verifyPin(pin, config.pin)) throw recordFailure(key, nowMs);
    failures.delete(key);

    pruneSessions(config, nowMs);
    ensureDevice(config, deviceId, userAgentFrom(req, userAgent), nowMs);
    const token = randomBytes(32).toString('base64url');
    config.sessions.push({
      tokenHash: sha256Hex(token),
      deviceId,
      createdAt: toIso(nowMs),
      lastSeenAt: toIso(nowMs),
      expiresAt: toIso(nowMs + sessionTtlMs),
      userAgent: truncate(userAgentFrom(req, userAgent)),
    });
    saveAuthConfig(dataDir, config);
    return { ok: true, authenticated: true, deviceId, setCookies: [sessionCookie(token)] };
  }

  function logout(req) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (token) {
      const { config } = loadInternal();
      if (config) {
        const tokenHash = sha256Hex(token);
        const before = config.sessions.length;
        config.sessions = config.sessions.filter((s) => !hashEqual(s.tokenHash, tokenHash));
        if (config.sessions.length !== before) saveAuthConfig(dataDir, config);
      }
    }
    // The device cookie is intentionally kept so the UDID stays stable
    // across logout/login on the same browser.
    return { setCookies: [clearSessionCookie()] };
  }

  function changePin({ currentPin, newPin, req } = {}) {
    const nowMs = now();
    if (!isValidPin(newPin)) {
      throw new AuthError('New PIN must be a string of 4-8 digits', { status: 400, code: 'invalid_pin_format' });
    }
    const authn = authenticate(req);
    if (!authn.authenticated) {
      throw new AuthError('Authentication required', { status: 401, code: 'unauthenticated' });
    }
    const { config } = loadInternal();
    if (!config?.pin) {
      throw new AuthError('PIN is not configured', { status: 503, code: 'not_configured' });
    }
    const cookies = parseCookies(req);
    const key = rateKey(ipFrom(req));
    const locked = lockedError(key, nowMs);
    if (locked) throw locked;
    if (!isValidPin(currentPin) || !verifyPin(currentPin, config.pin)) {
      throw recordFailure(key, nowMs);
    }
    failures.delete(key);

    // Rehash the PIN and invalidate every OTHER session. The session that
    // performed the change stays valid, so setCookies is intentionally [].
    const currentHash = sha256Hex(cookies[SESSION_COOKIE] || '');
    config.pin = hashPin(newPin, { scrypt: scryptOptions, now: nowMs });
    config.sessions = config.sessions.filter((s) => hashEqual(s.tokenHash, currentHash));
    ensureDevice(config, authn.deviceId, userAgentFrom(req), nowMs);
    saveAuthConfig(dataDir, config);
    return { ok: true, setCookies: [] };
  }

  function securityInfo(req) {
    const cookies = parseCookies(req);
    const deviceId = isValidDeviceId(cookies[DEVICE_COOKIE]) ? cookies[DEVICE_COOKIE] : null;
    const { config } = loadInternal();
    const devices = (config?.devices || [])
      .slice()
      .sort((a, b) => String(a.firstSeen).localeCompare(String(b.firstSeen)))
      .map((d) => ({
        id: d.id,
        firstSeen: d.firstSeen,
        lastSeen: d.lastSeen,
        current: d.id === deviceId,
      }));
    return { deviceId, devices };
  }

  // First-run PIN creation. Only works while no PIN is configured; changes
  // after setup go through changePin() with the current PIN.
  function setupPin({ pin, req, userAgent } = {}) {
    const nowMs = now();
    if (!isValidPin(pin)) {
      throw new AuthError('PIN must be 4 to 8 digits', { status: 400, code: 'invalid_pin_format' });
    }
    const { config, corrupt } = loadInternal();
    if (corrupt) {
      throw new AuthError('Auth config is unreadable', { status: 500, code: 'config_invalid' });
    }
    if (config?.pin) {
      throw new AuthError('Harbor is already set up. Unlock Harbor to change its settings.', {
        status: 409,
        code: 'already_configured',
      });
    }
    const next = config || emptyAuthConfig();
    const cookies = req ? parseCookies(req) : {};
    const setCookies = [];
    let deviceId = isValidDeviceId(cookies[DEVICE_COOKIE]) ? cookies[DEVICE_COOKIE] : null;
    if (!deviceId) {
      deviceId = randomUUID();
      setCookies.push(deviceCookie(deviceId));
    }
    const agent = userAgentFrom(req, userAgent);
    next.pin = hashPin(pin, { scrypt: scryptOptions, now: nowMs });
    next.sessions = [];
    ensureDevice(next, deviceId, agent, nowMs);
    const token = randomBytes(32).toString('base64url');
    next.sessions.push({
      tokenHash: sha256Hex(token),
      deviceId,
      createdAt: toIso(nowMs),
      lastSeenAt: toIso(nowMs),
      expiresAt: toIso(nowMs + sessionTtlMs),
      userAgent: truncate(agent),
    });
    saveAuthConfig(dataDir, next);
    setCookies.push(sessionCookie(token));
    return { ok: true, authenticated: true, deviceId, setCookies };
  }

  return Object.freeze({
    status,
    login,
    authenticate,
    logout,
    changePin,
    setupPin,
    securityInfo,
    dataDir,
    configPath,
  });
}

export default createAuth;
