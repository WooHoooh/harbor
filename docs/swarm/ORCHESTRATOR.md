# Orchestrator — backend auth foundation + swarm coordination

Owner: Orchestrator (Muse Ember 1.1 Max). Owns only `auth.mjs`,
`scripts/set-pin.mjs`, `tests/auth.test.mjs`, and this file. The Supervisor
integrates everything into `server.mjs` / frontend and runs final checks.

## Auth API (exact contract for Supervisor wiring)

Module: `auth.mjs` (Node built-ins only, ESM). All methods are synchronous
(`await` on them is harmless). `req` is a Node `IncomingMessage` (or any
object with `headers.cookie`; a raw cookie-header string also works).

```js
import { createAuth } from './auth.mjs';
const auth = createAuth({ dataDir }); // dataDir optional:
//   default: $HARBOR_DATA_DIR or <root>/data
// Also accepted (tests/stubbing): { now, sessionTtlMs, maxFailures,
//   lockoutMs, scrypt:{N,r,p,keylen} }. Defaults match the spec below.
auth.dataDir; auth.configPath; // resolved paths, for logging/debug
```

### `status(req) -> { configured, authenticated, deviceId, setCookies }`

- `configured:false` when no usable PIN is set (fail closed). Login then
  throws `503 not_configured`.
- If `req` has no valid `harbor_device` cookie, generates a
  `crypto.randomUUID()` UDID, returns it as `deviceId`, and includes the
  device cookie in `setCookies`. With a valid cookie, `deviceId` is stable
  and `setCookies` is `[]` (unless a session/device touch needs persist —
  persistence is server-side only, never a new cookie).
- `authenticated` = valid, unexpired session cookie bound to that device.
- Call this first on every page load; it is the only endpoint the lock
  screen needs before login. Never creates `data/auth.json` by itself.

### `login({ pin, deviceId, ip, userAgent, req? }) -> { ok, authenticated, deviceId, setCookies }`

- `pin` must be a string of 4–8 digits, otherwise throws
  `400 invalid_pin_format`. `deviceId` is required and must be a UUID
  (pass the `deviceId` from `status()` / the `harbor_device` cookie),
  otherwise `400 device_required`. As a convenience, if `deviceId` is
  omitted it falls back to the `harbor_device` cookie of `req`.
- Wrong PIN: generic `401 invalid_pin` ("Invalid PIN") with
  `attemptsRemaining` and `retryAfter` (seconds; 0 until locked).
  After 5 failures for the same IP+device, attempts throw
  `429 rate_limited` with `retryAfter` ≈ 60 (even the correct PIN is
  refused) until the lockout expires. Success clears the counter.
- On success returns exactly one `harbor_session` cookie in `setCookies`,
  bound to `deviceId`, and registers/updates the device (firstSeen/lastSeen).

### `authenticate(req) -> { authenticated, deviceId, session }`

- `session` is `{ deviceId, createdAt, lastSeenAt, expiresAt }` (ISO
  strings) or `null`. Never contains the token or its hash.
- Requires BOTH cookies: valid `harbor_session` AND `harbor_device` equal
  to the session's bound device. Unknown/expired/tampered/mismatched →
  `{ authenticated:false, deviceId:<device cookie or null>, session:null }`.
- Side effects: prunes expired sessions, throttled `lastSeenAt` touch.

### `logout(req) -> { setCookies }`

- Deletes that session server-side (presenting the old cookies afterwards
  fails `authenticate`) and returns one clearing `harbor_session` cookie
  (`Max-Age=0`, epoch `Expires`). The `harbor_device` cookie is kept so the
  UDID stays stable across logout/login. Idempotent.

### `changePin({ currentPin, newPin, req }) -> { ok, setCookies }`

- Requires an authenticated `req` (`401 unauthenticated` otherwise).
- `newPin` must be 4–8 digits (`400 invalid_pin_format`). Wrong
  `currentPin` → same generic `401 invalid_pin` + rate-limit accounting
  as login (keyed by req IP + device).
- On success the PIN is rehashed and **all other sessions are invalidated;
  the session used for the call stays valid**, so `setCookies` is `[]`
  (no cookie rotation needed).

### `securityInfo(req) -> { deviceId, devices: [{ id, firstSeen, lastSeen, current }] }`

- `deviceId` from the `harbor_device` cookie (or `null`); `current:true`
  marks that device. Read-only; leaks no hashes/tokens.

### Errors

All thrown errors are `AuthError` (exported) with `.status`, `.code`,
`.retryAfter` (seconds, 0 when not rate-limited) and, where relevant,
`.attemptsRemaining`. Codes: `not_configured` (503), `config_invalid`
(503), `device_required` (400), `invalid_pin_format` (400),
`invalid_pin` (401), `unauthenticated` (401), `rate_limited` (429).

### Cookies / storage invariants

| Cookie | Value | Attributes |
|---|---|---|
| `harbor_device` | UUID UDID | `HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` |
| `harbor_session` | 32 random bytes, base64url | `HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` |

No `Secure` flag on either (LAN HTTP must work). No hardcoded/default PIN
anywhere in source.

Config at `<dataDir>/auth.json`, atomic write (temp + rename), mode `0600`
(best-effort on Windows). Shape:

```json
{
  "version": 1,
  "pin": { "algo": "scrypt", "salt": "<b64>", "hash": "<b64>",
           "N": 16384, "r": 8, "p": 1, "keylen": 64, "updatedAt": "<ISO>" },
  "devices": [{ "id": "<uuid>", "firstSeen": "<ISO>", "lastSeen": "<ISO>", "userAgent": "…" }],
  "sessions": [{ "tokenHash": "<sha256 hex of token>", "deviceId": "<uuid>",
                 "createdAt": "<ISO>", "lastSeenAt": "<ISO>", "expiresAt": "<ISO>", "userAgent": "…" }]
}
```

Only the scrypt salt+hash of the PIN and the SHA-256 hash of session tokens
are ever stored. All comparisons use `timingSafeEqual`. A corrupt/unreadable
config fails closed (`configured:false`, login `503 config_invalid`) and is
never overwritten by read paths. Each method re-reads the file, so running
`set-pin` externally takes effect without a server restart.

### `scripts/set-pin.mjs`

```
HARBOR_PIN=<pin> node scripts/set-pin.mjs           # env
node scripts/set-pin.mjs <pin>                      # argv
node scripts/set-pin.mjs [--reset]                  # stdin prompt (no echo on TTY)
```

- Validates 4–8 digits, writes `<dataDir>/auth.json` mode 0600, preserves
  devices/sessions unless `--reset`. Never prints the PIN (errors are
  generic). Respects `HARBOR_DATA_DIR`. Exit codes: 0 ok, 1 failure,
  2 usage/invalid PIN. Corrupt existing config without `--reset` → refused
  with a hint to use `--reset`.
- Supervisor: run this once with the real initial PIN (via `HARBOR_PIN`)
  after integration. Do not commit `data/auth.json`.

## Worker ownership map (proposed — Supervisor confirms)

Only the Orchestrator row is executed by this agent. `server.mjs` and
`public/app.js` are single-owner files (Supervisor or one named worker) to
avoid parallel-edit conflicts; CSS workers partition by file.

| Worker | Scope | Files (suggested) |
|---|---|---|
| Supervisor | Integration + final checks, `data/auth.json` creation | `server.mjs` (final), smoke |
| Orchestrator (done) | Auth foundation | `auth.mjs`, `scripts/set-pin.mjs`, `tests/auth.test.mjs`, this doc |
| W2 Server wiring | `/api/auth/*` endpoints, gate all other `/api/*` + static app behind `authenticate`, apply `setCookies` | `server.mjs` (auth slice only, coordinate with Supervisor) |
| W3 Lock screen | PIN pad UI shown when `status().authenticated === false`; login/logout/change-PIN calls; `credentials:'same-origin'` | `public/index.html`, `public/app.js` (auth slice) |
| W4 Freebuff-only agents | Remove OpenCode from +Agents; Freebuff-only creation | `spawn.mjs`, agents UI slice |
| W5 Vanta background | White Vanta.js dots background, behind content | `public/index.html`/`styles.css` bg slice, vendor asset |
| W6 Layout | Full-bleed below header, remove window card / cramped horizontal layout | `public/styles.css`, `public/index.html` |
| W7 Mobile/aspect | Aspect-ratio + small-screen fixes | `public/mobile.css` |
| W8 Dropdowns | Custom dropdowns replacing all native `<select>` | `public/app.js`, `public/styles.css` (dropdown slice) |
| W9 Sidebar motion | Smooth sidebar open/close animations | `public/tree.css`/`styles.css` (sidebar slice) |
| W10 Freebuff models | Freebuff model picker in chat | `conversations.mjs` (model slice), chat UI slice |

## Integration checklist for Supervisor

1. `createAuth({ dataDir: DATA_DIR })` in `server.mjs`; construct once.
2. Endpoints: `GET /api/auth/status` → `auth.status(req)`;
   `POST /api/auth/login` (JSON `{pin}`; pass `deviceId` from the device
   cookie, `ip` from `req.socket.remoteAddress`, `userAgent`) →
   `auth.login(...)`, map `AuthError` to `{error, code, retryAfter,
   attemptsRemaining}` with its status; `POST /api/auth/logout`;
   `POST /api/auth/change-pin` `{currentPin,newPin}` with `req`;
   optionally `GET /api/auth/security`.
3. Every response: `res.setHeader('Set-Cookie', result.setCookies)`
   when non-empty (array → multiple headers). Frontend fetch must use
   `credentials:'same-origin'` (default for same-origin fetch is
   `same-origin` in modern browsers, but set it explicitly).
4. Gate: everything except the auth endpoints themselves (and static
   assets needed to render the lock screen) requires
   `auth.authenticate(req).authenticated`; unauthenticated → `401`
   for `/api/*`. Call `status()` before gating so new visitors receive
   the device cookie.
5. Lock screen shows when `status().configured && !status().authenticated`;
   if `!configured`, show a "PIN not set up" state (run set-pin).
6. Run `scripts/set-pin.mjs` with `HARBOR_PIN` (real initial PIN) and the
   **same** `HARBOR_DATA_DIR` the server uses. Verify `data/auth.json`
   exists with mode 0600 and contains no plaintext PIN.
7. Re-run: `node --check` on touched JS + `node --test tests/auth.test.mjs`
   + existing smoke.

## Risks / notes

- **Data-dir mismatch** is the top integration risk: server and set-pin
  must agree on `HARBOR_DATA_DIR` (defaults both resolve to `<root>/data`).
- Rate limiting is in-memory per process: a server restart clears lockouts
  (sessions/PIN persist). Acceptable for local-first; note it in QA.
- No `Secure` cookies (by requirement, for LAN HTTP): anyone on the LAN
  who steals a cookie value owns the session. `SameSite=Strict` limits
  CSRF, not theft. Document this tradeoff to the user.
- Device UDID is a binding identifier, not a credential: possession of the
  device cookie alone never authenticates (session cookie also required).
- `changePin` keeps the current session valid — other devices/browsers
  must log in again with the new PIN (intended).
- Windows: `0600`/`0700` modes are best-effort only; file ACLs govern.
  Keep `data/` out of any shared/synced folder.
- `status()`/`authenticate()` may rewrite `auth.json` (device register,
  session prune/touch, throttled to ≥60s) — harmless but means the file
  mtime moves on read paths.
