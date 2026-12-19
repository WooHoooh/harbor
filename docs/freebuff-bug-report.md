# Harbor Upgrade — Freebuff F1 Bug Report

Snapshot: 2026-12-17 ~03:55Z (source files were actively edited by other agents throughout the audit; all line numbers below are against this snapshot).
Author: Freebuff F1 (read-only bug finder/reporter).
Checks used: `node check.mjs` (PASS, exit 0), read-only HTTP GET/POST probes against `http://127.0.0.1:5573`, in-process imports of `conversations.mjs` / collectors, read-only SQLite queries on DeepAI state, headless Chromium CDP tests at 1440x900 and 390x844 (touch emulation). No live server was restarted or killed.

**Important deployment context:** the server currently listening on 127.0.0.1:5573 is an OLD process (uptime 1384s at 03:51Z) that was started before `server.mjs` / `conversations.mjs` gained the new chat and live routes. Everything below marked "live" was measured against that old process; new endpoints are verified statically and/or in-process only.

---

## Prioritized findings

### HIGH-1 — Running server predates the new API modules; new UI features fail live with 404s
- **Location:** `server.mjs:906-987` (new routes in the current file) vs running process; `public/app.js:5` (`LIVE_MS = 1000`) and `public/app.js:3394-3446` (`fetchLive` + 1s polling).
- **Evidence:** `GET /api/health` → `uptimeSec: 1384`; `GET /api/live` → `404`. `/api/conversations`, `/api/chat`, `/api/chat/send` also 404 live. Headless Chromium logged `Failed to load resource: 404 http://127.0.0.1:5573/api/live` every second; Chat shows "No conversations match."; Usage chart shows zero because the old `/api/state` has no `usageSeries`. In-process `getLiveSnapshot()` returns 93 agents; `server.mjs` defines the routes at lines 911/916/921/937.
- **Impact:** The main upgrade surface (Chat viewer, live 1s refresh, richer Agents) is unusable until restart; console floods with 404s.
- **Suggested fix:** Restart the Harbor server on port 5573. Also make the UI distinguish fetch failures from empty states (show an error banner when `/api/conversations`, `/api/live`, `/api/state` fail instead of "No conversations match" / zero totals).

### HIGH-2 — Local API accepts cross-site requests (CSRF / DNS rebinding) and ignores Content-Type
- **Location:** `server.mjs:832` (`readJsonBody`, no `Content-Type` check); request handler has no `Origin` / `Sec-Fetch-Site` / `Host` validation (no matches in `server.mjs`); mutating routes include `server.mjs:937` (`/api/chat/send`), `/api/connections` POST and `server.mjs:1004` (`/api/refresh`); `sendJson` only sets `no-store`/`nosniff` (`server.mjs:802-805`).
- **Evidence:** `GET /` with `Host: attacker.test` returns HTTP 200. `POST /api/connections/test` with `Content-Type: text/plain` and a JSON body reaches the handler (returns 400 provider validation instead of 415). On disk `/api/chat/send` reads that same body via `readJsonBody` and can trigger a local agent/MCP turn. `X-Frame-Options`/`CSP` are not set.
- **Impact:** Any webpage the user visits can send "simple" cross-origin POSTs (text/plain JSON) to 127.0.0.1:5573, e.g. to send chat instructions or alter connections; DNS rebinding can also read `/api/state` (tokens, conversation content).
- **Suggested fix:** Reject non-`application/json` bodies with 415 for JSON routes; validate `Origin` (allow only the app's own origin or absent for same-origin navigation) and reject non-loopback `Host` headers (allow `127.0.0.1:5573`, `localhost:5573`); require a per-session CSRF token for POST/DELETE; add `X-Frame-Options: DENY` / `Content-Security-Policy: frame-ancestors 'none'`.

### HIGH-3 — Freebuff usage is still partly estimated, and the UI presents it as exact
- **Location:** `collectors/freebuff.mjs:186, 699, 750-751, 754-801` (estimated step input added into `tokens.input`); `collectors/freebuff.mjs:397` (title fallback `fdash chat <chatId>`); `collectors/freebuff.mjs:41` (`efforts: ['minimal','low','high','max']`, but agents use `ultra`); UI labels in `public/app.js` usage cards/breakdown.
- **Evidence (live collector run at 03:54Z):** 14 sessions, tokens `{ input: 30,821,228, output: 22,015, reasoning: 0, cacheRead: 1,782,784, cacheWrite: 0, total: 32,626,027 }`, `usageScope: 'exact-summary-calls-plus-estimated-step-input'`, `estimatedInputTokens` tracked separately. Notes state: exact usage exists only for conversation summary/compaction calls (6 events, ~1.27M at the prior snapshot); normal-turn output/reasoning/cache are not logged locally; `tokens.input` includes summed `contextTokenCount` from logged "Start agent" steps (includes cached context and system prompt); output is summary output only, so real usage is higher. Titles for F1/F2 are still `"fdash chat 2026-12-17T03-36-07.905Z"` / `".907Z"` in the collector, while `conversations.mjs` returns the real titles `Harbor F1: Bug finder + reporter` / `Harbor F2: Bug fixer (Freebuff usage)`. Model distribution is 13 × `deepseek/deepseek-v4-flash-fast` + 1 unknown; efforts 2 ultra / 2 max / 10 null.
- **Impact:** The user's complaint "freebuff usage is totally inaccurate" is only partially addressed: the collector is now honest in notes, but the usage card still labels `Input` and `total` like exact values, mixes estimated context tokens with exact uncached input, and undercounts normal-turn output/reasoning. F1/F2 session names disagree between Usage/state and Chat view.
- **Suggested fix:** Surface "partial/estimated" badges next to Freebuff input/total and show the exact/estimated breakdown in the UI, not only in notes; exclude estimated step input from cache-hit-rate comparisons; use the conversation-derived title (run-state/first prompt/chat-messages) in the collector; add `'ultra'` to `MODELS.efforts`; optionally estimate normal-turn output from assistant message length, clearly labeled.

### HIGH-4 — DeepAI usage collector freezes on appended files (listing fast-path skips `stat`)
- **Location:** `collectors/deepai-usage.mjs:512-523` (`listingUnchanged` + `if (cached && listingUnchanged) { parsedSessions.push(cached.session); continue; }`).
- **Evidence:** Code review; scout-08 reproduced stale totals when a JSONL file grows but no new filename appears. The fast path reuses cached sessions whenever the filename listing is unchanged, before `fs.statSync(file)` at line ~527.
- **Impact:** DeepAI topline/usage numbers can stay stale indefinitely for active sessions that append to existing files, directly affecting the accuracy target.
- **Suggested fix:** Remove the listing fast-path (always `stat`/size+mtime check), or cache with directory mtime + per-file size and invalidate on change.

### HIGH-5 — Mobile Tree cannot be panned vertically; most agents are unreachable on phones
- **Location:** `public/tree.css:89-96` (`.htree-stage { overflow: hidden; touch-action: pan-y; }`); `public/tree.js:2037-2126` (custom pointer-drag pan); `.htree-card` keeps `touch-action: pan-y` at `public/tree.css:680`.
- **Evidence:** Headless Chromium 390x844 touch test: stage 360x606 (`overflow: hidden`), world transform `translate(8px, 4px) scale(0.9556)`, world height ~2557px, 19 nodes. Vertical background touch drag produced `pointerdown → pointermove → pointercancel` and left the world transform and `scrollY` unchanged (`pointercancel` because `touch-action: pan-y` gives the vertical gesture to the browser, which has nothing to scroll inside the clipped stage). Horizontal drag did pan (`translate(-72px, 4px)`), confirming JS pan works only on the axis the browser does not take. Only the top ~4 of 15 rows are visible in the 606px stage.
- **Impact:** On touch devices the lower ~⅔ of the tree—including Freebuff agents and completed agents—cannot be reached at all.
- **Suggested fix:** Set `touch-action: none` on `.htree-stage` so JS pointer pan/pinch receives vertical touch (keep `pan-y` inside `.htree-card` for scrolling the card), or make the stage a real scroll container (`overflow-y: auto`) on compact layouts; also fit-to-height or reduce the compact scale so more rows are visible initially.

### MEDIUM-1 — Tree auto-fit ignores height; most nodes start below the clipped stage even on desktop
- **Location:** `public/tree.js` auto-fit (`applyTransform`/fit logic around `fit`/`autoFit`), `public/tree.css:89-96` (`overflow: hidden` stage).
- **Evidence:** 1440x900 desktop CDP: stage ~1154x610 with internal scrollHeight ~1565; node rects at T=409, 500, 594, 686, 778, 872, 1335... while stage bottom is ~819, so nodes from the 6th row down are outside the visible stage (elementFromPoint returned null). Fit scale (~0.747) is computed from width, not usable height.
- **Impact:** First paint shows only about 5 of 15 rows per column; users must discover drag-to-pan vertically.
- **Suggested fix:** Fit scale should be `min(widthFit, heightFit)` (clamped to a readable minimum), or the stage should scroll vertically natively while horizontal pan stays manual.

### MEDIUM-2 — Usage chart daily/1D data is fabricated from session timestamps for non-DeepAI providers
- **Location:** `server.mjs:576-625` (`buildUsageSeries` fallback builds `sessionPoints` from `session.updatedAt || session.createdAt`); only DeepAI provides record-level buckets at `collectors/deepai.mjs:340-349`; `public/app.js:1680-1720` (`buildUsageBuckets`, 1D hourly buckets) and chart note.
- **Evidence:** Static read of the fallback; the chart note itself says "DeepAI uses transcript record timestamps. Other providers use session timestamps." Freebuff session `updatedAt` comes from the latest log activity/write, so a long-running session's whole total lands on "today"/the latest timestamp; 1D buckets become inaccurate point masses.
- **Impact:** Provider-filtered 1D/7D charts misrepresent when usage happened for Freebuff, ccusage and other providers (and Freebuff's total is partly estimated, see HIGH-3).
- **Suggested fix:** Supply per-day buckets from each collector where available (ccusage daily/JSON, Freebuff `firstUsageAt/lastUsageAt/firstStepAt/lastStepAt` bucket spread or log timestamps); otherwise label those providers' series as estimated and avoid hourly 1D precision for them.

### MEDIUM-3 — `/api/refresh` acknowledges before recompute; state polling is heavy with no ETag/gzip
- **Location:** `server.mjs:1004-1008` (`invalidateCollectors(); sendJson(200, {ok:true});`); `server.mjs:803` (`Cache-Control: no-store`); `server.mjs:1121-1127` static headers; `server.mjs:712-790` (`buildState` awaits `getLiveAgents` and `getLiveSnapshot` on every state build, lines 724-727, 773); `public/app.js:4` (`POLL_MS = 12000`).
- **Evidence:** Code path review; scout-08 measured cold `/api/state` ~900ms (p90 ~755ms, max ~1683ms, ~166KB response, no ETag/gzip). Cache is `COLLECTOR_CACHE_MS = 8000` for collectors only; `buildState` still awaits live sources.
- **Impact:** Immediately after clicking refresh the UI can refetch before recompute completes (racing the cold run), and every 12s poll transfers a large uncached JSON document.
- **Suggested fix:** Make `/api/refresh` await the rebuild (or return 202 + job status and have the client poll), add ETag/`If-None-Match` (304) and/or gzip for `/api/state`, cache the assembled state for the polling window, and avoid recomputing live snapshots synchronously inside every state request.

### MEDIUM-4 — `405 Allow` headers are wrong (GET-only routes advertise POST; HEAD omitted)
- **Location:** `server.mjs:1022-1029` (line 1025: `allow = pathname === '/api/chat/send' ? 'POST' : pathname === '/api/refresh' ? 'POST' : method === 'DELETE' ? 'DELETE' : 'GET, POST'`).
- **Evidence:** Live `POST /api/state` → `405` with `Allow: GET, POST` even though only GET/HEAD are supported. `/api/live`, `/api/conversations`, `/api/chat`, `/api/connections`, `/api/providers` likewise report `GET, POST`; HEAD is not listed; `/api/refresh` reports only POST.
- **Suggested fix:** Derive `Allow` from an explicit per-route method table including `HEAD` where GET is supported, and add `OPTIONS` handling if needed.

### MEDIUM-5 — Missing-effort agents default to `'max'` in state builder
- **Location:** `server.mjs:694` (`agent.effort ||= 'max'`); `conversations.mjs` was fixed to return `text(row.effort) || null` (`:311`, `:437`).
- **Evidence:** DB check: 11/144 DeepAI threads have `modelSelection.options[0].value` null; Freebuff has 10 null efforts (agents.json only covers 4). `grep` confirms the `||= 'max'` fallback at `server.mjs:694` remains.
- **Impact:** Agents with unknown effort are displayed as "max", misleading users and the model/effort badges.
- **Suggested fix:** Keep null/empty (`agent.effort ??= null`) and render "—"/"unknown" in the UI.

### MEDIUM-6 — Freebuff/DeepAI changed-file paths can leak absolute paths
- **Location:** `conversations.mjs:83-88` (`relativePath` strips only `PROJECT_CWD` computed at module load).
- **Evidence:** If the server/process cwd differs from the project directory (e.g. launched from another working directory), reviewed chats outside that cwd return raw absolute paths in `changedFiles`; paths outside cwd are never relativized.
- **Suggested fix:** Store/derive cwd per conversation and strip that prefix; otherwise return basename or mark as absolute explicitly.

### LOW-1 — PWA cache name is not tied to the build
- **Location:** `public/sw.js:4` (`CACHE = 'harbor-shell-v1'`).
- **Evidence:** Static shell assets are now network-first (fixed during this session, good), so online clients get fresh JS/CSS; but the cache name never changes, so offline fallback can retain outdated shell files after a deploy until the user clears storage. PWA assets are now present and 200: `manifest.webmanifest`, `sw.js`, `/icons/pwa-192.png`, `/icons/pwa-512.png`, `/icons/pwa-maskable-512.png`, `/icons/apple-touch-icon.png`, `/upgrade.css`; headless Chromium registered the SW at scope `http://127.0.0.1:5573/` without errors.
- **Suggested fix:** Version the cache name with build/hash (or use a runtime stale check) so old shell entries are deleted on activate.
- **Not verified:** Real browser install prompt (`beforeinstallprompt`) and standalone launch on desktop/mobile; headless cannot exercise the install UI.

---

## Verified as fixed during the audit (no longer open; re-check before re-fixing)
- DeepAI unknown thread: `conversations.mjs:350-369` now checks `deepAiThreadRow` and returns `null` (`if (!data) return null`) instead of fabricating a 200 "Untitled DeepAI session".
- DeepAI activity ordering: now `ORDER BY ordinal DESC` (`conversations.mjs:242-250`), matching DB monotonic ordinal.
- DeepAI effort no longer invented as `max` in `conversations.mjs` (`:311`, `:437`); server state path still has the fallback at `server.mjs:694` (MEDIUM-5).
- PWA: manifest/icons/service worker files exist and serve 200; SW is network-first for app shell; registration succeeds.
- Tree: vertical layout is live (root top-center, provider bands side by side, stacked nodes); detail card now docks in a reserved right gutter — JS click opened `.htree-card` 360x415 at right, stage narrowed from 1154 → 778px; no overlap with nodes observed (an earlier floating-overlap issue is superseded).
- Freebuff collector rewrite: no longer counts only 5 compaction events (982,951 tokens); now 14 sessions with exact summary + estimated step prompt input and explicit notes (`collectors/freebuff.mjs:750-801`). Remaining accuracy/UI issues are in HIGH-3.
- Mobile/usage document overflow: no page-level horizontal overflow measured at 390px (`scrollWidth 375 < 390`); the Tree issue is vertical panning inside the clipped stage (HIGH-5).

## Limitations of this audit
- Live server was not restarted (forbidden), so `/api/live`, `/api/conversations`, `/api/chat`, `/api/chat/send` and new `/api/state` fields (`usageSeries`, updated Freebuff totals) could not be exercised end-to-end; they were checked against current disk code and in-process imports.
- Source files were still changing during verification (`app.js` 22:49, `conversations.mjs` 22:49, `tree.js/css` 22:50, `sw.js` 22:51 local time). Line numbers should be re-confirmed after further edits.
- No real browser PWA install test; touch verification used Chromium CDP touch emulation, not a physical phone.
