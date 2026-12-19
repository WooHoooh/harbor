# Scout 08 — Collector caching, live scan, usage scan, Theos/ccusage, polling

Area: `server.mjs` cache layers, `collectors/live.mjs` process scan, `collectors/deepai*.mjs` transcript scan,
`collectors/ccusage.mjs` cache, Theos API, and the browser polling loop in `public/app.js`.
Read-only audit. No app source, data file, server, or process was modified. All numbers below were measured on
this machine against the live server on `http://127.0.0.1:5573` (Node v26.13.1, Windows).

Measurements were taken with ad-hoc Node scripts in `%TEMP%` (fetch timing, event-loop gap probes, temp-dir
copies of one pi/DSH transcript). No repo files were written except this report and the swarm board.

---

## 0. Verdict in one paragraph

A 1-second UI refresh is **not possible with the current shape**: the server does all heavy work inside the
`/api/state` request, and two of those pieces are **synchronous** — a `spawnSync` PowerShell process scan
(~0.65–0.85 s) roughly every 2.5 s and a synchronous transcript/sqlite pass (~0.3 s every 8 s, ~2.8 s cold).
Measured `/api/state`: p50 15 ms, **p90 755 ms, max 1683 ms**, and with three concurrent 1 Hz pollers
**p90 1.17 s, 40 % of requests > 500 ms**. On top of that, the warm transcript scan has a **correctness bug**:
it skips `stat()` entirely when the file *listing* is unchanged, so appends to `pi/*.jsonl` and in-place rewrites
of DSH `session.v4.jsonl.zstd` (the normal case for an active session) are invisible — token totals freeze until
some other session file appears. The fix for that is 3 ms (`always-stat` measured 39 ms vs 36 ms), i.e. the
optimization buys nothing and costs freshness.

The right architecture is a **background refresher that owns all collectors** plus **three cheap, versioned,
ETag'd endpoints**: `/api/live` (1 s), `/api/state` (8–10 s, stale-while-refresh), `/api/usage` and
`/api/agents` (on demand). Details and contracts in §4–§6.

---

## 1. Current architecture (facts, with line references)

### 1.1 Request path

`GET /api/state` → `handleApi` (`server.mjs:822-825`) → `buildState()` (`server.mjs:632-714`), which on **every
request** does:

| step | line | cost / behaviour |
|---|---|---|
| `warmLiveAgents()` fire-and-forget | `server.mjs:634`, impl `:218-233` | starts a **`spawnSync` PowerShell** scan when `liveCache` older than `LIVE_WARM_MS = 2500` (`:25`) |
| `getCollectorState()` | `:257-278` | 6 collectors, cache `COLLECTOR_CACHE_MS = 8000` (`:23`), cold run measured **602 ms warm / 2808 ms cold** |
| `getConnections()` | `:637` | in-memory cached in `connections.mjs:27,144` — cheap |
| 3 × `readJsonArray()` | `:641-643` | DeepAI thread state, Freebuff agents, agent history — small JSON, fine |
| `getLiveAgents()` | `:644`, impl `:235-246` | awaits in-flight live scan up to `LIVE_WAIT_MS = 1500` **only when the cache is empty** |
| `loadCcUsage()` | `:645`, impl `:298-314` | **no in-process cache**; `collectors/ccusage.mjs` only has a 5-min **disk** cache |
| `detectInstalledProviders()` | `:646` **and again** `:649` | first result is assigned to `localDetection` and **never used**; synchronous fs walk (~2.6 ms each) |
| `loadCatalog()` | `:661` | ~0.4 ms |
| `reconcileWithCcusage()` | `:660`, impl `:334-370` | mutates the **cached** provider objects (pushes notes when totals differ) |

Then it serialises ~166 KB (`sendJson`, `:716-731`) with `Cache-Control: no-store`, no ETag, no compression.

`POST /api/refresh` (`:877-881`) only calls `invalidateCollectors()` and returns `{ok:true}` **before** anything is
rebuilt, so the UI's immediate follow-up GET (`public/app.js:2082-2083`) is the request that pays the full cold run.

### 1.2 Cache layers that exist

| cache | where | TTL | notes |
|---|---|---|---|
| collector snapshot | `server.mjs:67-68,257-278` | 8 s | single-flight for concurrent requests, but see race R1 |
| live agents | `server.mjs:70-71,218-246` | warm 2.5 s, wait 1.5 s | `spawnSync` scan, no timer (request-driven only) |
| DeepAI transcript parse | `collectors/deepai.mjs:59` (`usageCache`) | process lifetime | per-file `size+mtime+ino`, **but listing fast-path defeats it** (§3 F2) |
| ccusage disk | `collectors/ccusage.mjs:13,599-634` | 300 s | `data/ccusage-cache.json`; no in-process single-flight |
| Theos memory + disk | `collectors/deepai-theos.mjs:15,20-39` | 30 s | network fetch on miss, stale disk value on failure |
| connections | `connections.mjs:27,144` | process lifetime | fine |
| catalog | re-imported each request | — | 0.36 ms, fine |

### 1.3 Frontend polling

`public/app.js:4-6`: `POLL_MS = 12000`, `STATE_URL = /api/state`, `REFRESH_URL = /api/refresh`.
`setInterval(autoLoad, POLL_MS)` at `:2313`; `autoLoad` (`:2095-2098`) skips when `document.hidden`, when a
request is already in flight, or while manual refresh runs.
`loadState` (`:2034-2066`) fetches `/api/state` **and then a second `/api/connections` request** (`:2049`),
then `renderAll({preserveScroll:true})` (`:2064`) → `renderContent()` (`:1213-1256`) which does
`dom.content.replaceChildren()` (`:1219`) and rebuilds the whole view. The Tree section takes the
`treeController.update()` branch (`:1207-1211`), but that update itself calls `this.render()` unconditionally
(`public/tree.js:1082`) and resets `hoverId` (`tree.js:1080,1092-1104`), so the SVG is rebuilt on every poll too
(Scout 02 measured ~19 nodes + ~40 paths per poll). Requests abort after 15 s (`:2008`).

---

## 2. Measured baseline

### 2.1 `/api/state` latency, single client, 1 s cadence, 34 samples

```
min 9 ms | p50 15 ms | p90 755 ms | p99 ~1683 ms | max 1683 ms | avg 312 ms | 166 454 B/response
series: 685 11 15 49 13 11 616 15 687 736 11 11 563 12 11 1071 11 11 649 9 10 755 272 11 1683 13 11 603 248 10 708 12 12 1066
```

The spikes repeat on a ~3 s beat and match the measured PowerShell scan duration (617/634/760/576 ms, §2.2), not
the 8 s collector TTL. The 8 s cold path adds the rest (2.8 s first pass after boot; ~0.6 s warm).

### 2.2 Component costs (isolated, same machine, gap-probe = worst event-loop stall)

| component | work | worst event-loop stall |
|---|---|---|
| `live.collectLiveAgents()` (`live.mjs:66-111`) | 616–852 ms | **596–805 ms** |
| same PowerShell query run standalone | 576–760 ms | — |
| `runCollectors()` all 6, cold | 2808 ms | **2325 ms** |
| `runCollectors()` all 6, warm | 602 ms | **297 ms** |
| ↳ `deepai.collect()` cold / warm | 2615 / 329 ms | scan dominates |
| ↳ `deepai-usage.scanUsage()` cold | 1949–1964 ms | 1941 ms |
| ↳ `scanUsage()` warm | 32–46 ms | 23–26 ms |
| ↳ codex / freebuff / opencode / copilot / claude warm | 129 / 94 / 35 / 3 / 1 ms | — |
| `detectInstalledProviders()` | 2.6 ms | 0 ms |
| `getCatalog()` | 0.36 ms | — |
| `collectCCUsage()` warm disk cache | 1 ms | — |
| `collectCCUsage()` live path (5 providers × daily+session) | **433 ms** | — |
| `collectTheos({force:true})` failure (HTTP 403) | 282–449 ms | async |
| DeepAI sqlite: open + 50-thread projection query + bindings | 4 ms | — |
| last assistant message for 20 threads (join) | 13 ms | — |

### 2.3 Event-loop starvation seen by an unrelated endpoint

`/api/health` normally answers in 1 ms. While one `/api/state` request was in flight, 84 health probes (50 ms
apart) produced **3 stalls of 1331 ms, 838 ms and 196 ms — 3533 ms of blocked time in a ~6 s window**. With three
concurrent 1 Hz pollers over 12 s: **p50 246 ms, p90 1168 ms, p99 1170 ms, 12/30 requests > 500 ms**.

### 2.4 Payload composition of `/api/state` (166 454 B)

```
providers   141 511 B   (deepai 116 665 B alone: 50 threads + 149 transcript rows)
agents       15 090 B   (23 agents)
catalog       8 073 B
connections     889 B
detection       489 B
```

At 1 Hz this is 166 KB/s per tab plus a JSON parse (`JSON.parse` measured 0.25 ms for this payload — small) and,
more importantly, a full DOM rebuild per poll (`app.js:1219`).

### 2.5 Usage data actually available today

`/api/state` provider rows carry running totals only (`tokens`, `sessions[].tokens`). There are **no time buckets
anywhere**: `ccusage` already fetches `daily` rows but `probeProvider` (`ccusage.mjs:483-540`) keeps only totals and
a `days` count; `scanUsage` (`deepai-usage.mjs:450-616`) aggregates every record away. So token charts over
1d/7d/30d/90d/365d cannot be built client-side from the current payload — see §6.

---

## 3. Findings (severity, evidence, fix)

### F1 — P0: synchronous PowerShell scan blocks the entire server every ~2.5 s
`collectors/live.mjs:81-86` uses `spawnSync('powershell.exe', ... PS_QUERY ...)` with a 4 s timeout, called from
`loadLiveAgents` → `warmLiveAgents` (`server.mjs:218-233`), which `buildState` invokes on every request
(`server.mjs:634`). Gap probe: 596–805 ms of blocked loop; health endpoint 1 ms → 1331 ms. `liveCache` TTL is
2.5 s, so with a 1 Hz client roughly every second or third poll freezes every other request, all tabs, and static
file serving. Also request-driven: no timer, so an idle server pays the full scan on the next request.
**Fix:** never call `spawnSync` on the request path. Either `child_process.execFile` (async, `windowsHide`,
`timeout: 4000`) or a `worker_threads` worker running the same PowerShell query, owned by a background refresher
(§4). Serve the last good result; add `stale: true` when older than ~10 s. Keep the state-file agents (cheap,
~1 ms) on the fast path so status changes still land within a second.

### F2 — P0: warm transcript scan ignores new usage in existing files (tokens freeze)
`collectors/deepai-usage.mjs:502-515`: when the directory listing is unchanged (`listingUnchanged`,
`:502-506`) every cached session is reused **without `stat()`**, so growth of an existing `pi/*.jsonl` or an
in-place rewrite of `dsh/**/session.v4.jsonl.zstd` is never noticed. Reproduced on temp copies:

```
before append: pi tokens 18932 (parsed 1)
appended one assistant record worth 105000 tokens
after append (listing unchanged): pi tokens 18932 (parsed 0)   <-- STALE
after a new session file appears:  pi tokens 123932             <-- only now
dsh: rewrite session.v4.jsonl.zstd (same name, +3000 tokens): 3000 -> 3000 (parsed 0)  <-- STALE
```

This is the normal life cycle of an active session (pi appends, DSH rewrites its single `.zstd` file), so on a
quiet machine every provider/subscription total is frozen until a *new* session file appears. That silently breaks
"refresh every second", the token graphs, and ccusage reconciliation.
**Fix:** delete the `listingUnchanged` fast path and always `stat()` each file. Measured cost of the fix:
warm scan **39 ms vs 36 ms** (`always-stat` 36–39 ms across 3 passes). Also prune `cache.files` entries for files
no longer listed (only 149 entries today, but unbounded over months).

### F3 — P1: collectors run inside the request, with no stale-while-revalidate
`getCollectorState` (`server.mjs:257-278`) is awaited by `buildState`; on expiry the *request* runs all six
collectors (602 ms warm, 2808 ms cold) and the cache only starts its 8 s TTL after completion. A slow collector
(theos network, ccusage 45 s deadline) holds `/api/state` for its whole duration. There is no per-collector
timeout (`runCollectors` is a bare `Promise.all`, `:175-177`).
**Fix:** background refresher per component (`setInterval(...).unref()` or a 500 ms scheduler tick), snapshot
replacement only on success, last-good served immediately, `?wait=1` for a forced synchronous rebuild used only
by the manual refresh button. Add `Promise.race` timeouts per collector (live 4 s, deepai 25 s, ccusage 50 s,
theos 10 s).

### F4 — P1: ccusage has no in-process single-flight; every request re-enters it
`loadCcUsage` (`server.mjs:298-314`) is called on every `/api/state` (`:645`). The module caches only to disk for
300 s (`ccusage.mjs:13,668-671`). At expiry, **every concurrent request** runs `collectLive` (`:673`) →
10 `bun x ccusage` child processes (5 providers × daily+session, `:487-497,555-567`), each request independently.
Measured live path 433 ms on a warm bun cache; on a cold bun/network path the deadline is 45 s
(`ccusage.mjs:15,665-666`), and the browser gives up at 15 s (`app.js:2008`).
**Fix:** memoise the whole result in the refresher (`ccusage` slice, TTL 300 s) with a single in-flight promise and
serve last-good on failure; do not spawn per request. Keep the disk cache as crash recovery only.

### F5 — P1: Theos API call sits inside the DeepAI collector, with a 27 s worst case
`collectors/deepai.mjs:404` awaits `readTheosLimit()` at the end of `collect()`; it writes a disk cache
(`deepai-theos.mjs:130`) and a 30 s memory cache (`:79`). On failure it loops three lanes with a 9 s timeout each
(`:87-97,132-135`) — worst case 27 s added to a collector that `buildState` awaits. It currently 403s in
282–449 ms, and since a disk value exists it is re-attempted every 30 s (`:136-141`), adding ~0.3 s to the
collector run that often (measured `deepai.collect()` warm = 329 ms vs `scanUsage` warm 35 ms).
**Fix:** move Theos to its own background slice (TTL 60 s, negative cache/backoff 5 min on 403/timeout, never
awaited by `buildState`), and have the DeepAI snapshot read the cached value with `stale`/`lastAttemptAt` only.

### F6 — P1: full DOM rebuild on every poll kills animations and focus
`renderContent()` (`app.js:1213-1256`) calls `dom.content.replaceChildren()` and rebuilds the section on every
`loadState`. The Tree takes a separate branch (`app.js:1207-1211`) but `tree.js`'s `update()` calls
`this.render()` unconditionally (`tree.js:1082`) and resets the hovered node (`tree.js:1080,1092-1104`), so it is a
full rebuild too (confirmed by Scout 02, board entry 2026-12-17T03:40Z). At 1 Hz all CSS transitions restart,
hover/focus state is lost, and the scroll restore is a `requestAnimationFrame` hack (`app.js:1264`). This directly
conflicts with the "premium animations" requirement.
**Fix:** render once, then patch keyed nodes (values, badges, lists, SVG node labels) and let CSS transitions animate
numbers/bars; skip patching while a pointer/focus is inside the view; for the tree, diff by node id and update only
changed labels/classes instead of re-creating paths; expose a `data-state-version` so the client can no-op when
nothing changed.

### F7 — P1: 166 KB polling payload, no ETag/304, no compression
`sendJson` (`server.mjs:716-731`) always sends a fresh 166 KB body with `no-store`; `public/index.html` +
`app.js` + `tree.js` + CSS total **508 KB uncompressed** and static responses have no `Content-Encoding`
(`:990-995`). Headers verified:

```
/api/state -> cache-control: no-store, content-length: 166454, no etag, no content-encoding
/app.js    -> cache-control: no-cache, content-length: 97281, no content-encoding
```

`generatedAt` is `new Date()` on every build (`:694`), so it cannot be used as a change token.
**Fix:** compute a snapshot `version` (hash or `collectorAt:liveAt:historyMtime`), emit `ETag`, answer
`If-None-Match` with `304`, and cache a gzipped buffer per version (`zlib.gzipSync` once per refresh) with
`Content-Encoding: gzip`. Expected `/api/state` wire size ~15–20 KB.

### F8 — P2: `invalidateCollectors()` defeats its own single-flight
`server.mjs:248-255` sets `collectorCache = null` **and** `collectorInflight = null` without cancelling the
pending run. A `/api/refresh` (or a click spamming refresh) while a run is in flight starts a second full run;
the first finishes into the void because `generation` no longer matches (`:266-269`). Two 288 MB transcript scans
plus two PowerShell scans can overlap.
**Fix:** keep the in-flight promise and mark it superseded; let the new request await the existing run or queue
exactly one follow-up refresh (a `refreshRequested` flag drained on completion). Same for the live scan.

### F9 — P2: refresh POST returns before the rebuild; UI then pays the cold path
`server.mjs:877-881` returns immediately after invalidating. The client then calls `loadState({force:true})`
(`app.js:2082-2083`) which blocks on the cold collector run, so the Refresh button appears to hang and the UI can
hit its 15 s abort. Also `getLiveAgents` returns `null` if the live cache was just invalidated and the new scan has
not started, so a refresh briefly drops process-derived agents (`:235-246`, `mergeLiveAgents` no-ops on `null`).
**Fix:** make refresh trigger the background refresher and return a `refreshId`; the client polls `/api/live` for
`version` change (or awaits `?wait=1` with a progress state). Never drop the last live snapshot on invalidation.

### F10 — P2: request-driven warm + duplicate detection + `reconcileWithCcusage` mutation
- `warmLiveAgents` and `getCollectorState` only run because a request asked (`server.mjs:634,636`); no boot warm,
  no idle warm. First paint pays 2.8 s + 0.85 s.
- `detectInstalledProviders()` runs twice per request (`:646` unused, `:649` used) — 2.6 ms wasted.
- `reconcileWithCcusage` mutates the **cached** provider objects and can push the same note on every request while
  the cache is warm (`:334-369` + `:660`). Currently masked because totals match (verified: no duplicate notes),
  but it is a latent leak.
**Fix:** warm both refreshers on `listen()`, compute detection once, and reconcile into a shallow copy
(`{...provider, notes: [...provider.notes]}`) before adding notes.

### F11 — P2: client polling details that will bite at 1 Hz
`setInterval` (`app.js:2313`) can overlap a slow response; the `fetchPromise` guard (`:2095`) drops ticks, so the
effective cadence silently becomes response-time-bound. There is no error backoff, no `visibilitychange`
immediate refresh, and a second `/api/connections` fetch per poll (`:2049`) duplicates data already present in
`state.connections` (`server.mjs:698`). `requestJSON` aborts at 15 s (`:2008`) while a cold server path can exceed
that (theos 27 s + ccusage 45 s worst case).
**Fix:** recursive `setTimeout` scheduled after completion; separate timeouts per endpoint (live 3 s, state 20 s);
backoff 1→2→5→10 s on failure; on `visibilitychange` refresh immediately; drop the extra connections request
(use the drawer's `/api/providers` + `state.connections`, or fetch `/api/connections` only when the drawer opens).

### F12 — P3: PWA/static serving gaps (relevant to install support)
`public/` has no `manifest.webmanifest` and no service worker (verified by glob), and `index.html` has no
`<link rel="manifest">` (`public/index.html:1-18`). The server already maps `.webmanifest`
(`server.mjs:33-54`) and caches non-HTML/JS/CSS for 300 s (`:988`). Installing will additionally require the
service worker `scope` to be served with `Cache-Control: no-cache`, correct MIME, and that it only handles
`/` + static assets (never `/api/*`). 127.0.0.1 is a secure context, so install works without HTTPS.
**Fix (frontend scout):** add `manifest.webmanifest`, 192/512 PNG icons (currently only SVG in `public/icons/`),
`sw.js` with a versioned shell cache; server change is only adding immutable caching for icons/fonts and making
sure `/api/*` is never cached.

---

## 4. Recommended design for 1-second refresh

### 4.1 Cache manager (server, replaces the ad-hoc globals)

```js
// one slice per data source; nothing on the request path performs I/O
const slices = {
  live:      { ttl: 2000,  timeout: 4000,  value: null, at: 0, inflight: null, error: null },
  collectors:{ ttl: 12000, timeout: 25000, value: null, at: 0, inflight: null, error: null },
  ccusage:   { ttl: 300000,timeout: 50000, value: null, at: 0, inflight: null, error: null },
  theos:     { ttl: 60000, timeout: 12000, value: null, at: 0, inflight: null, error: null },
  agents:    { ttl: 3000,  timeout: 5000,  value: null, at: 0, inflight: null, error: null },
  usage:     { ttl: 60000, timeout: 25000, value: null, at: 0, inflight: null, error: null },
};
```

Rules:
1. **Refresh loop** (`setInterval(tick, 500).unref()`): for each slice, if `now - at >= ttl` and no `inflight`,
   start the async producer. Never `await` a slice from an HTTP handler except `?wait=1`.
2. Producers are **async only** — no `spawnSync`, no sync `fs` over transcripts, no `execSync`. Run the PowerShell
   scan through `execFile` (`maxBuffer: 8 MB`, `windowsHide`, `timeout: 4000`) or a worker thread; parse JSON off
   the main loop if large.
3. Slice replacement is atomic: only assign `value` on success; keep `at` (success time), `error`, `stale`.
4. Single-flight per slice; `requestRefresh()` sets `dirty = true` and lets the ticker pick it up. Never null out
   an in-flight promise (fixes F8).
5. Every producer has a hard timeout (`Promise.race`) and catches; failures keep last-good and set `stale`.
6. Warm all slices at `server.listen` so the first request is fast (fixes F10).
7. Per-collector timeouts inside the collectors slice; a hung provider must not hold the other five (use
   `Promise.allSettled` with per-provider races and preserve prior values per provider).

Assembled snapshot:
```js
function snapshot() {
  const version = `${slices.collectors.at}:${slices.live.at}:${slices.ccusage.at}:${slices.theos.at}:${historyMtime}`;
  return { version, generatedAt: new Date(slices.live.at).toISOString(), live: ..., state: ... };
}
```
Cache the serialised + gzipped body per `version` so `/api/state` costs one buffer compare.

### 4.2 Endpoint contracts

| endpoint | cadence | body | cost target |
|---|---|---|---|
| `GET /api/live` | 1 s | `{ version, generatedAt, running, counts:{agents,running,providers}, agents:[{id,provider,name,model,status,startedAt,threadId,link,tokens?}], providers:[{id,status,tokensTotal,limitsSummary}] }` — **no sessions, no catalog** | ~6–12 KB, <3 ms from memory |
| `GET /api/state` | 8–10 s | current shape, plus `version` and `stale` flags; ETag/304; optional `?wait=1` | first byte <5 ms (cached), 304 when unchanged |
| `GET /api/usage?range=1d\|7d\|30d\|90d\|365d\|all&provider=codex,deepai` | on demand / 60 s | `{ version, range, providers:[{id,name,buckets:[{t,tokens:{input,output,reasoning,cacheRead,cacheWrite,total},costUsd}], totals}], granularity:'hour'\|'day' }` | computed from cached slices, <10 ms |
| `GET /api/agents?limit=…` | 2–3 s or on view | compact thread cards from sqlite: last assistant text excerpt, model, effort, status, tokens, changed-file count, updatedAt | 10–20 ms (measured 13 ms/20 threads) |
| `GET /api/refresh` (POST → returns `refreshId`) + `GET /api/refresh/status` | — | progress of slices instead of a blind 200 | — |

Optional but cheap: `GET /api/events` SSE pushing `{version}` + live slice, replacing 1 Hz HTTP polls. Keep
`/api/live` as the fallback; SSE plus ETag polling is more code for little gain on loopback.

### 4.3 Client polling

```js
const FAST = 1000, SLOW = 8000;
let timer, lastLiveVersion = null, lastStateVersion = null;

async function tick() {
  if (document.hidden) { timer = setTimeout(tick, 2000); return; }
  try {
    const live = await getJSON('/api/live', 3000, lastLiveVersion);   // sends If-None-Match
    if (live.notModified) updateRelativeTimes(); else patchLive(live.body);
    if (Date.now() - lastStateAt >= SLOW) {
      const st = await getJSON('/api/state', 20000, lastStateVersion);
      if (!st.notModified) { patchState(st.body); lastStateVersion = st.etag; lastStateAt = Date.now(); }
    }
    delay = FAST;
  } catch (e) { delay = Math.min(delay * 2 || 2000, 15000); showSyncError(e); }
  timer = setTimeout(tick, delay);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
```

Render rules: patch by `data-key`/`data-agent-id`; animate only changed values (`transition` on width/color/scale);
never `replaceChildren` on a poll; keep `requestAnimationFrame` batching; pause chart animations while hidden.
Drop the per-poll `/api/connections` request; keep the 1 s "updated Xs ago" label on a local ticker so a 304 still
feels live.

### 4.4 Expected outcome

With this split, the 1 s endpoint reads memory only (target <3 ms, <12 KB), the PowerShell scan runs every 2 s
**off** the request path (~0.7 s of a background child process, no loop stall), collectors refresh every 12 s in
the background, and `/api/state` is served from a pre-serialised buffer with ETag/304. That removes the 0.75–1.7 s
p90 spikes and the 26 %-of-wall-time blocking measured today.

---

## 5. Races and performance bugs to fix in the same pass

| id | issue | location | fix |
|---|---|---|---|
| R1 | invalidate drops in-flight run → duplicate full collector runs | `server.mjs:248-278` | supersede flag, keep promise |
| R2 | live cache nulled on refresh → agents disappear for one poll | `server.mjs:248-255,235-246` | never invalidate last-good; mark stale |
| R3 | ccusage stampede at 5-min expiry | `server.mjs:298-314,645`; `ccusage.mjs:656-700` | slice with single-flight |
| R4 | cached provider objects mutated per request (notes growth) | `server.mjs:334-369,660` | clone before reconcile |
| R5 | `collectorInflight` cleared before the promise settles (finally race) | `server.mjs:272-277` | token/epoch compare, not identity only |
| R6 | duplicate `detectInstalledProviders()` | `server.mjs:646,649` | delete the first call |
| R7 | history JSON read twice (server + live.mjs) | `server.mjs:641-643`, `live.mjs:249-297` | one reader in the slices |
| R8 | no request cancellation; aborted client work still runs | `server.mjs:822-825` | optional `request.on('close')` guard; mostly solved by background refresh |
| R9 | transcript cache entries never pruned | `deepai-usage.mjs:410-412,551-556` | prune keys not in the current listing |

---

## 6. Data needed for the token-usage graphs (ranges + provider filter)

Today the client cannot build charts: no time buckets exist in `/api/state` (§2.5). Concrete plan:

1. **ccusage**: `probeProvider` already receives `daily` rows and throws them away
   (`ccusage.mjs:509-516`, `totalsFrom` `:402-454`). Keep them per provider:
   `daily: [{ date:'2026-12-16', totalTokens, inputTokens, outputTokens, reasoningOutputTokens, cacheReadTokens, cacheCreationTokens, costUSD, models:{…} }]`
   (verified row shape with `bun x ccusage@20.1.3 codex daily --json`: keys `date`, token fields, `costUSD`,
   `models`). That covers 7d/30d/90d/365d for codex/opencode/copilot/pi with exact provider filtering, at zero
   extra process cost.
2. **DeepAI** (2.4 B tokens, not in ccusage): add `daily` and `hourly` maps to each cached session in
   `deepai-usage.parsePiRawFile`/`parseDshText` (records already carry `timestamp`/`time`), merge them in
   `aggregatePiRaw`/the store loop, and keep them in the per-file cache entry so warm scans stay at ~35–40 ms.
   This is the only way to get 1d hourly buckets and multi-month history; totals must stay byte-identical to the
   current sums (additive buckets, same dedupe keys).
3. **Server**: pre-aggregate into `slices.usage` (60 s TTL): `all` → per-provider daily arrays; `1d` → hourly for
   DeepAI + today's ccusage daily bucket (mark `granularity:'day'` where hourly is unavailable, don't invent data).
   Aggregate on read with a range cutoff; 365 × 6 buckets is trivial. Filter is a query param, never client-side
   filtering of the full payload.
4. **Client**: one chart component, `range` tabs `1d 7d 30d 90d 365d`, provider chips defaulting to "all", fetch
   on change, 60 s cache, sparkline in the overview from the same slice.

## 7. Agents-section data source (for the richer cards)

The sqlite projection has everything needed without touching transcripts (read-only, `DatabaseSync`):

- `orchestration_v2_projection_threads` — 163 rows, title/model/effort/timestamps/archived (`deepai.mjs:102-140`
  already reads the same columns; 4 ms for 50 rows incl. bindings).
- `orchestration_v2_projection_messages` — 3 151 rows, `role`, `created_at`, `payload_json`; indexed
  `thread_created_idx` + `latest_user_idx`. Per-thread last-assistant query 0 ms; 20 threads joined 13 ms.
  Never `SELECT payload_json` whole: payloads reach 53 997 B; extract a 200-char text prefix in SQL
  (`json_extract(payload_json,'$.text')` / `substr`) or in JS after selecting the one row.
- `orchestration_v2_projection_turn_items` — 43 028 rows; `file_change` 5 503, `command_execution` 12 558,
  `assistant_message` 2 534; `thread_ordinal`/`run_ordinal` indexes. This is the "changes" source (file paths +
  counts), and `reasoning`/`dynamic_tool` counts make good card stats.
- `provider_turns` (556 rows) gives per-thread turn status/started/completed for live progress.

Recommendation: `/api/agents` builds cards from 1 thread query + 1 last-message query per visible thread (or one
window-function query) + 1 file-change count query, memoised 3 s, and `/api/live` carries only the cheap fields.

## 8. Implementation order

1. Fix F2 (remove listing fast path) — one-line behavioural fix, restores correct totals. Add a regression test
   using a temp dir (append to an existing file, expect the delta).
2. Introduce the slice cache + background refresher; move live scan to async `execFile` (F1, F3, F4, F5, R1–R3).
3. Add `version`/ETag/304 + gzip; pre-serialise snapshots (F7).
4. Add `/api/live`; switch client to 1 s `setTimeout` loop + `visibilitychange` + backoff + incremental render
   (F6, F11).
5. Add `/api/usage` buckets (ccusage daily passthrough + DeepAI histograms) and `/api/agents`.
6. PWA shell (manifest, icons, `sw.js`) — coordinate with the frontend scout; server changes limited to caching
   headers for icons/fonts.

## 9. Verification (read-only commands used, reusable as acceptance tests)

```powershell
# baseline latency (expect p90 < 50 ms after the fix, no >200 ms spikes)
node -e "const t=[];(async()=>{for(let i=0;i<30;i++){const s=Date.now();await(await fetch('http://127.0.0.1:5573/api/state')).text();t.push(Date.now()-s);await new Promise(r=>setTimeout(r,1000))}t.sort((a,b)=>a-b);console.log(t[0],t[15],t[27],t.at(-1))})()"

# event-loop starvation (expect 0 stalls >100 ms)
#   run a 50 ms /api/health probe loop while one /api/state refreshes

# transcript freshness regression: copy one pi file to a temp dir, scanUsage, append a 105000-token record,
#   scanUsage again with the same cache -> total must grow by 105000.

# payload/headers (expect ETag, gzip, 304 on second request)
node -e "fetch('http://127.0.0.1:5573/api/state',{headers:{'Accept-Encoding':'gzip'}}).then(async r=>{console.log([...r.headers]);console.log((await r.text()).length)})"
```

Existing tests stay valid: `smoke.mjs:505-557` asserts `/api/state` shape, `smoke.mjs:622-627` asserts
`POST /api/refresh` + follow-up GET, and `smoke.mjs:542-544` pins ccusage totals. New endpoints must not change
those fields; `refresh` may return a `refreshId` as long as `ok:true` remains.

## 10. Open questions / risks for the implementer

- PowerShell scan cost is dominated by process startup (~400 ms) + CIM enumeration. Moving it async fixes the
  stall; if 2 s freshness of *process* agents is not required, a 5 s TTL cuts CPU by 2.5× with no UI impact,
  because state-file agents (xqc-swarm) update within milliseconds.
- Theos is currently 403 on every attempt; after moving it to a slice, show `stale` honestly (the existing note
  logic in `deepai.mjs:252-254` is good) and back off instead of retrying every 30 s.
- DSH hourly buckets depend on `record.time`; pi on `record.timestamp`. Some pi records lack a timestamp — bucket
  them by session `updatedTs` fallback and label the approximation.
- `/api/state` consumers besides the browser? Only `smoke.mjs` and the page today (verified by grep); adding
  `version` is backward compatible, removing session arrays from `/api/state` is **not** — keep them until the
  client views stop reading them.

---

### Appendix — raw measurement log (trimmed)

```
/api/state 34 polls @1s: min 9 p50 15 p90 755 max 1683 avg 312 bytes 166454
3 clients @1Hz 12s: p50 246 p90 1168 p99 1170 max 1170; 12/30 >500ms
health probes during one state refresh: 84 probes, stalls 1331/838/196 ms = 3533 ms blocked
PS query standalone: 617/634/760/576 ms (28-29k chars JSON)
spawnSync probes: busy 500ms -> gap 480ms; spawnSync Start-Sleep 600 -> 991ms gap; real CIM -> 963ms gap
collectors: live 616-852ms (gap 596-805); all-6 cold 2808ms (gap 2325); all-6 warm 602ms (gap 297)
deepai: cold 2615ms, warm 329ms (scan 35-46ms); codex 129, freebuff 94, opencode 35, copilot 3, claude 1
scanUsage: cold 1949-1964ms, warm 32-46ms, always-stat 36-39ms; pi 43 files/221.7MB, dsh 106 files/67.5MB
ccusage: disk-cache hit 1ms; live 433ms; cache ttl 300s; 10 bun invocations per live refresh
theos: 403 in 282-449ms per force attempt; 3 lanes; 30s memory ttl, 9s/lane timeout
sqlite: open 0ms, 50-thread projection 0-2ms, bindings 1ms, last-assistant join (20 threads) 13ms
payload: providers 141511, agents 15090, catalog 8073; deepai provider 116665 (199 sessions)
static: app.js 97281, tree.js 78417, styles.css 60353, icons.js 34368, mobile.css 27194, tree.css 19653 (508 KB total)
```
