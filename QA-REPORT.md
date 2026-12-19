# Harbor QA report — integration smoke (Harbor-5)

Archived result from an earlier integration run; the current verification is in QA-REPORT-FINAL.md under Harbor pass.

Date: 2026-12-16 18:46 local (23:46 UTC) · Node v26.13.1 · Windows · test port 5583 (loopback only, never 5573)
Method: `node --check smoke.mjs` → OK; `node smoke.mjs` run from the Harbor root. `node smoke.mjs` exit code **1**.

## Summary

Server, catalog, connections and 5/6 collectors integrate correctly. **One required check fails:**
`collectors/live.mjs` exports no `collect()`, so the raw per-file collector shape check fails. That is by
design (the server merges live agents through its own path), but it does not follow the collector
contract. Everything else passed: 35/36 required checks, 0 optional warnings, all files present.

## Result table (last run, 23:45:59Z)

PASS node --check — 10 files parsed (server, connections, catalog, 6 collectors, public/app.js)
PASS catalog: getCatalog() exports/runs — 5 providers, 29 models (deepai 3, codex 5, claude 7, freebuff 3, opencode 11)
PASS catalog: ids claude/codex/freebuff/opencode/deepai present; every model.provider exists; no duplicate model ids
PASS collector claude.mjs — claude/not_found, 0 sessions, 0 ms  (no local Claude data; errors: 0)
PASS collector codex.mjs — codex/local, 5 sessions, 15 ms
PASS collector deepai.mjs — deepai/local, 50 sessions, 2 ms
PASS collector freebuff.mjs — freebuff/local, 0 sessions, 1 ms (freebuff-agents.json empty/missing)
PASS collector opencode.mjs — opencode/local, 15 sessions, 9 ms
FAIL collector live.mjs — `collect()` missing; missing id/name/status, tokens not an object, no sessions array
PASS GET /api/health within 15 s — 289 ms; `ok:true`, service=harbor v1.0.0
PASS listening on 127.0.0.1:5583 only (Get-NetTCPConnection check)
PASS GET /api/state — 200 JSON, 58 ms; generatedAt ISO; agents=6 providers=5 connections=5 catalog.models=29
PASS state provider rows (claude=not_found, codex=local, freebuff=local, opencode=local, deepai=local) all have numeric tokens + sessions/limits/models arrays
PASS GET / — 200 text/html (6 963 B); references styles.css + app.js; all refs resolve
PASS GET /styles.css — 200 text/css (47 127 B); GET /app.js — 200 JS (90 586 B)
PASS path traversal `/..%2fserver.mjs` → 403
PASS POST /api/refresh → `{ok:true}` 200; /api/state after refresh 200 (46 ms)
PASS GET /api/connections — array of 5 (claude/codex=not_configured, opencode/deepai/freebuff=local)
PASS POST /api/connections/test deepai — ok:true "DeepAI runtime ready (v0.3.60)"
PASS POST /api/connections/test freebuff — ok:true "Freebuff local CLI ready (v0.2.38)"
PASS invalid provider `__nope__` → 400 "Unknown provider"; empty body → 400; malformed JSON → 400; GET /api/refresh → 405
PASS no full-key leakage in /api/state or /api/connections (regex for sk-*, apiKey, ghp_/xox)
PASS teardown — SIGTERM, process exited, port 5583 free (window.exitCode lags; exit event used)

## Files (bytes, at 18:46)

server.mjs 22 510 · connections.mjs 18 078 · catalog.mjs 12 443 · smoke.mjs 27 721
collectors: claude 9 154 · codex 9 856 · deepai 4 278 · freebuff 6 124 · live 16 420 · opencode 7 739
public: index.html 6 968 · styles.css 47 127 · app.js 90 627 (+ docs/live-agents.md 4 526, check.mjs 11 013)
Startup to first /api/health 200: **277–293 ms** across runs (target <15 s).

## State summary

agents 6 (plus live-merged entries vary 6–8 between runs), catalog 29 models.
Tokens (total): codex 11 468 609 (in 11 356 331 / out 112 278 / reasoning 65 704 / cacheRead 10 895 232),
opencode 1 211 939 (in 1 094 441 / out 117 498 / reasoning 215 012 / cacheRead 32 576 896),
claude / freebuff / deepai 0 (no local token data exposed; collectors say so in notes).
claude=not_found is expected without Claude credentials; /api/connections has no stored API keys
(claude, codex not_configured) — smoke never POSTed a connection.

## Defects (exact)

1. `collectors/live.mjs` — `import('./collectors/live.mjs')` exposes only `collectLiveAgents()` and a
   default export; there is no `collect()`. Smoke output: `collector live.mjs: collect() shape - id
   missing/not a string; name missing/not a string; status missing/not a string; tokens missing/not
   an object; sessions not an array`. Server-side it still works (agents are merged into /api/state).
2. Windows teardown note (not a defect): `proc.kill('SIGTERM')` maps to TerminateProcess, so the child's
   `exit` event reports `signal=SIGTERM, code=null`; server.mjs's `shutdown()` path cannot run on Windows.
   First snapshot codex (`total: 11 468 609` > `input+output`) is plausible with a separate cache-read
   bucket; not flagged as a bug.

## Next fixes

- Add `export async function collect()` to live.mjs returning `{ id:'live', name:'Live agents', status,
  tokens, sessions:[], limits:[], models:[], agents }` (or tell smoke live.mjs is exempt); server keeps
  merging `agents`.
- Confirm claude collector once Claude state exists; freebuff shows 0 sessions (freebuff-agents.json
  missing) — fine, noted by the collector.
- Keep the one-time syntax/asset checks: after adding public/app.js the /app.js and asset-ref warnings
  cleared; they reappear only if a file is deleted.
- Re-run `node smoke.mjs`; expect exit 0 once live.mjs conforms.
