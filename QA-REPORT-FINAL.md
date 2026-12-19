# Harbor final QA report

Date: 2026-12-16, last run 19:27 local. Node v26.13.1 on Windows. Scope: `README.md`
rewrite, a real run of `node check.mjs` and `node smoke.mjs`, and a static plus
browser audit of `public/index.html`, `public/styles.css` and `public/app.js`.
No file under `public/`, no `.mjs` file and no `data/` entry was edited. Live dev
server on port 5573 was never touched; test server used 5583 only.

Files this agent wrote: `README.md` (110 lines), `QA-REPORT-FINAL.md` (this file).

## 1. Results

| Command | When | Exit | Result |
| --- | --- | --- | --- |
| `node check.mjs` | 19:19 (first run) | 0 | 11/11 `.mjs` syntax PASS, 5 collectors + `catalog.mjs` PASS |
| `node smoke.mjs` | 19:20:42 (port 5583) | 0 | PASS 36/36 required, 0 optional warnings |
| `node check.mjs` | 19:25 (final code) | 0 | same as first run |
| `node smoke.mjs` | 19:27:10 (port 5583) | 0 | PASS 36/36 required, 0 optional warnings |

One retry was needed. `public/app.js` was still being edited by the frontend
agent, so `/api/state` took 630 ms on the 19:20 run (live scan warming). After
the last edit (19:24:25, 84 146 B, sha256 `439D37D7…422423`) both commands were
run again with no retry needed.

`check.mjs` final output:

```
PASS: 11 .mjs file(s) passed syntax; 5 collector(s) and catalog.mjs passed shape checks.
```

`smoke.mjs` final output (key lines):

```
catalog: 5 providers, 29 models (deepai=3, codex=5, claude=7, freebuff=3, opencode=11)
PASS collector claude.mjs: collect() shape - claude/not_found, 0 sessions, 1ms
PASS collector codex.mjs: collect() shape - codex/local, 5 sessions, 16ms
PASS collector deepai.mjs: collect() shape - deepai/local, 50 sessions, 3ms
PASS collector freebuff.mjs: collect() shape - freebuff/local, 0 sessions, 1ms
PASS collector live.mjs: collect() shape - live/local, 0 sessions, 567ms
PASS collector opencode.mjs: collect() shape - opencode/local, 15 sessions, 9ms
PASS server: GET /api/health within 15s - 291ms
PASS server: GET /api/state 200 JSON - status=200 type=application/json; charset=utf-8 643ms
PASS server: GET / 200 text/html - status=200 6297B
PASS server: GET /styles.css 200 - status=200 44331B
PASS server: GET /app.js 200 - status=200 84146B
PASS server: blocks path traversal - status=403
PASS server: POST /api/connections/test deepai - ok=true "DeepAI runtime ready (v0.3.60)"
PASS server: POST /api/connections/test freebuff - ok=true "Freebuff local CLI ready (v0.2.38)"
PASS server: test server stopped - SIGTERM; port free
PASS node --check public/app.js (late arrival) - parsed
Startup: 291ms on port 5583
PASS: 36/36 required checks passed, 0 optional warning(s).
```

- Startup: 291 ms from spawn to the first `/api/health` 200 in both runs.
- `GET /api/state`: **200**, JSON, 643 ms cold / 618 ms after `POST /api/refresh`.
- State summary: agents=16, providers=5, connections=5, catalog.models=29.
  claude=not_found(0), codex=local(11 468 609), freebuff=local(0),
  opencode=local(1 211 939), deepai=local(0). Connections: claude, codex
  not_configured; opencode, deepai, freebuff local. No full keys in any response.
- Live port 5573 (orchestrator's server, pid 36368) also answered a read-only
  `GET /api/state`: agents=14, same 5 providers and 29 models.

### Two-argument `attr(...)` calls

`grep '\battr\('` on `public/app.js`: 85 matches, 84 call sites (line 120 is the
definition). A grep for calls whose last argument is a string literal, and for
calls whose first argument is a string (`attr("role", …)`), returns **0**.
An earlier draft had these at lines 946, 960, 967, 1000, 1064, 1073, 1360, 1368,
1374, 1375, 1379, 1380, 1434, 1435, 1492, 1566, 1594, 1624, 1640, 1832, 1833,
1885, 1886, 1893, 1894, 1909, 1913, 1923, 1924, 1927, 1973, 1994, 1999, 2095;
all are fixed now.

## 2. Static audit

### `public/index.html` (140 lines)

- No mojibake, no "Harbor", no "control room", no dead links. Brand, title
  and meta description now say Harbor.
- Line 8, 9, 19, 21: description, title, aria-label and brand name are correct.
- Line 66: footer port hardcoded as `127.0.0.1:5573`; wrong when
  `AGENT_DECK_PORT` is set. Cosmetic only.
- Line 133: drawer footnote "Local files only. This page makes no external
  requests." stays true for this page. `app.js` does not contact providers
  directly.

### `public/styles.css` (1402 lines)

- No mojibake, no stale brand copy, no `http(s)://` references.
- Lines 555-568: `.provider-logo` / `.provider-logo svg` sizes are correct; the
  cause of the blank logos is in `app.js` (issue 2 below), not CSS.

### `public/app.js` (2090 lines)

- No mojibake (`â€`, `Â·`, `Ã`) left; placeholders are plain `-`.
- No "Harbor" or "control room" left.
- `node --check public/app.js`: clean.

## 3. Browser check (headless, test server on 5583)

Loaded `http://127.0.0.1:5583` in the built-in preview browser, then wrote
nothing to the app files.

- `public/index.html` opened as a file: "Can't reach local data … 404". Expected,
  there is no API on that origin. No page errors.
- Against the server: Overview, Agents, Usage, Models, Limits and Settings all
  render; 0 console errors and 0 page errors on every view.
- Theme switch to Light persists and applies (tested on the limits view).
- Settings drawer: five connection cards, masked keys only, Clear disabled where
  no key is stored.
- Network log shows only `index.html`, `styles.css`, `app.js` and `/api/state`
  on `127.0.0.1:5583`, polling every 12 s.

## 4. Earlier audit findings

These findings are from the earlier browser audit. The latest backend checks and fixes are recorded in the Harbor pass below.

1. **Models view double-counts DeepAI (14 cards instead of 11).** `public/app.js`
   `mergedModels()` (~line 1292) merges the catalog copy (provider `deepai`) and
   the state copy (`collectors/deepai.mjs` reports `provider: 'deepai-deepseek'`)
   under different keys. `resolveProviderId()` (~line 1280) has no alias for
   `deepai-deepseek`, so the filter chips show `DeepAI 3` and
   `deepai-deepseek 3`, and the toolbar says "32 of 32 models" while the catalog
   holds 29. Same id set, so the extra cards are copies. Fix: alias
   `deepai-deepseek` to `deepai` in `resolveProviderId`, or drop state models
   whose id already exists in the catalog.
2. **Provider logos render invisibly (blank squares).** `sanitizeLogo()`
   (`public/app.js` lines 338-383) accepts SVG through a whitelist check, but
   the `svg`/`g`/`path` nodes end up with `namespaceURI === null` when appended.
   Verified in the browser: `stroke` computes to `none`; the model spec's
   `stroke="#…"` is dropped. Logo rectangles at 30x30 (styles.css 555-568) show
   nothing. `providerMark()` at ~line 390 should fall back to initials when the
   result is not renderable, or the nodes should be rebuilt in the SVG namespace.
3. **Local-source connections say "Configured, key hidden".** `public/app.js`
   line 1584 prints this for any `configured: true`, including OpenCode (local
   DB), DeepAI and Freebuff, which store no key. Misleading copy; should depend
   on `mode === "apiKey"`.
4. **Hardcoded port 5573** in `public/index.html` line 66 and in the offline/error
   copy at `public/app.js` lines 957 and 1776. Wrong text under
   `AGENT_DECK_PORT`.
5. **Stale smoke assertions (not failures).** `PASS server: /api/health ok:true -
   service=harbor v=1.0.0` in `server.mjs` line 628, and `server.mjs` line
   869 logs `Harbor listening on …`. Rename to Harbor when convenient.
6. **Process scanner is noisy.** The Agents view lists long-lived helper
   processes as agents (for example `codex-windows-sandbox-service.exe`, 21 h,
   and `bun.exe`/`Freebuff.exe`, 4 h). They are labelled "Running" and
   "Freebuff agent", which inflates "N running". Consider a minimum age or
   harness-name filter in `collectors/live.mjs`.
7. **Artifact note.** The preview browser puts `t3-page.localhost` into stylesheets
   inside the rendered page, so DOM `namespaceURI` checks there are unreliable.
   Issue 2 was confirmed by stroke resolving to `none` and empty logo boxes;
   re-check in a normal browser before changing CSS.

## 5. Ports

- Test server started by hand for the browser checks: `AGENT_DECK_PORT=5583 node
  server.mjs` (twice), stopped each time; `Get-NetTCPConnection -LocalPort 5583`
  (state Listen) returns nothing afterwards and before the final smoke run.
- `smoke.mjs` uses 5583 by default (`SMOKE_PORT` to change it). Its final run
  ended with "SIGTERM; port free".
- Port 5573: only the orchestrator's dev server (pid 36368). Read-only
  `GET /api/state` only; never started, stopped or configured.

## Harbor pass

Date: 2026-12-16 local. Verification after Harbor rename and live-process filters:

- `node check.mjs` — exit 0; 11/11 `.mjs` files parsed, 5 collector shapes and catalog passed, `deepai-deepseek -> deepai`, and 9 helper/agent fixtures passed.
- `node smoke.mjs` - exit 0; 42/42 required checks passed, 0 optional warnings. API health and startup identify Harbor; catalog is 29 models across 5 providers; DeepAI API models resolve to `deepai`; helper filtering and a running DeepAI thread fixture passed; test server on 5583 stopped and port free.
- No files under `public/` were edited. Port 5573 was not touched.
