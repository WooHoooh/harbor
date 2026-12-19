# Scout 04: per-day token series for real usage charts

Scope: `collectors/codex.mjs`, `opencode.mjs`, `copilot.mjs`, `freebuff.mjs`,
`deepai-usage.mjs`, `deepai.mjs`, `ccusage.mjs`, `server.mjs`, plus the live
`/api/state` and the current Usage view. Read-only audit: no app source was touched.
Probe scripts live outside the repo in `%TEMP%\harbor-probe\` (opencode-schema,
deepai-probe, freebuff-probe, copilot-probe, daily-series, inflight-race).

Clock note: every timestamp below is the machine clock, which reports
**2026-12-17T03:4xZ** right now; the local data stores only reach back to
**2026-11-20**. There are 20 distinct days with data, so the 90-day and
year ranges will legitimately show almost the same series today. Do not "fix"
that with synthetic gaps filled by fake data.

---

## 0. Bottom line

Every provider except Freebuff already stores a per-record (or per-snapshot)
timestamp. A real daily series is buildable from local files **today** with no
new data source, and I verified the sums match `/api/state` token for token
(section 3). What is missing is plumbing, not data:

1. Collectors throw timestamps away (Codex, OpenCode) or never expose
   per-record buckets (Copilot accounting, Freebuff log lines).
2. `/api/state` carries zero per-day data. `server.mjs` only exposes the ccusage
   aggregate `days` count (`server.mjs:322-330`) and drops the `daily[]` rows
   ccusage already produces.
3. The Usage view has no series, no provider filter and no range picker
   (`public/app.js:1352-1487`). It only renders all-time totals and six recent
   sessions per provider.

---

## 1. What time data exists, per provider (evidence)

### Codex: cumulative `token_count` snapshots (full fidelity, currently discarded)

`collectors/codex.mjs:113-122` keeps only the **last** `event_msg/token_count`
snapshot (`lastToken`) and only the last timestamp. Probe of the real store
(`C:/Users/flsyz/.codex/sessions`, 31 files, 11 of them `.jsonl.zst`):

```
files 31, withTokenCount 31, withMultipleSnapshots 27
rollout-2026-12-16T20-19-19-...jsonl: 44 snapshots
  first {ts 2026-12-17T01:19:31.384Z, total 21570}
  mid   {ts 2026-12-17T01:26:46.735Z, total 1693778}
  last  {ts 2026-12-17T01:33:09.905Z, total 4182331}
```

`payload.info.total_token_usage` is cumulative per session and monotonic;
`payload.info.last_token_usage` is the per-turn delta. Either works:
- **delta method**: `sum(max(0, total[i] - total[i-1]))` bucketed at each
  `record.timestamp`; the last delta equals `total[last] - total[last-1]`.
- **last_token_usage method**: bucket each snapshot's `last_token_usage` at its
  own timestamp; sum equals the final cumulative total.

Verified against ccusage: my delta-method Codex sum = **81,792,113**, and
`ccusage codex daily --json` `totals.totalTokens` = **81,792,113**, identical to
the live `/api/state` `providers.codex.tokens.total`. `archived_sessions` does
not exist on this machine (0 files), so `walkSessions` (`codex.mjs:29-56`) is
complete.

### OpenCode: per-assistant-message rows with timestamps (full fidelity)

SQLite store `C:/Users/flsyz/.local/share/opencode/opencode.db`:
`message` (41 rows, `time_created` ms) and `session_message` (780 rows,
`time_created` ms, `seq`) both carry per-message `data.tokens`
(`{input, output, reasoning, cache:{read, write}}`) and
`data.time.created` (ms). `collectors/opencode.mjs:161-168` and `:191-199` read
`createdAt: number(data.time?.created ?? row.time_created)` and then **discard
it** when aggregating (`:260-288` only keeps `stats.updatedAt` = max).

My per-message bucket sum = **49,346,496** = `ccusage opencode daily`
`totals.totalTokens` = live `/api/state` `providers.opencode.tokens.total`.

Note `openReadOnly` DB: `session.time_created` spans 2026-11-20..11-26 but
`session_message.time_created` spans 2026-11-20..**2026-12-16**, so message rows
are the only accurate day source (session rows would mislabel the December work
as November). `ccusage opencode daily` shows 8 days, the latest 2026-12-16 with
30,999,952 tokens.

### Copilot: every `session.usage_record` has its own `timestamp` (full fidelity)

`collectors/copilot.mjs:146-149` parses `event.timestamp` but only to compute
`updatedAt`. `:162-189` adds each record's deltas into per-model totals and throws
the per-record time away. Real event probe: 4 `session.usage_record` events,
each `{type, data:{usage}, id, timestamp, parentId}` with
`usage.inputTokens/outputTokens/cacheReadTokens/cacheWriteTokens/reasoningTokens`
and `usage.cost`.

My per-record bucket sum = **90,471** = live `providers.copilot.tokens.total`.
Caveat: ccusage's Copilot `dates` set also pulls `firstActivity/lastActivity`
keys (`ccusage.mjs:467-481`); here Copilot `days=1`, and the single session
spans 2026-12-06 21:58..21:59, so daily and session-level agree.

### DeepAI pi and dsh: one timestamp per billed request (full fidelity)

pi (`deepai-usage.mjs:154-242`): record `timestamp` (ISO) parsed at `:187`;
the dedupe key already includes it (`:224`, `a|id|responseId|timestamp`). Probe
of 43 pi files: 720 timestamps, 0 unparseable; 666 `message` records.
pi assistant record shape:
`{timestamp, id, message:{role:'assistant', model, responseId, usage:{input,
output, cacheRead, cacheWrite, reasoning, totalTokens, cost}}}`.

dsh (`deepai-usage.mjs:340-403`): record `time` (ms epoch) parsed at `:365`;
13820 usage-bearing records across 106 files, **13820 with a valid `time`**,
0 missing. Usage appears on `assistant/message` (13700) and
`compaction/summary+usage` (120, with `shadowedSeqs`/`usage`), range
2026-11-29T23:51Z .. 2026-12-17T03:37Z. `record.time` is the only time field
besides `session.createdAt` at `:360-362`.

My bucketed sums (pi deduped by `a|id|responseId|timestamp` globally, dsh per file):
pi **1,118,415,079** = `providers.deepai.ccusage.totalTokens` (ccusage pi) and
`ccusage pi daily` totals; dsh **1,295,356,429**; pi+dsh = **2,398,265,079** =
live `providers.deepai.tokens.total` (note live shows dsh 1,279,850,000 from
the 8 s collector cache at an earlier second; the delta is new activity, files
are still being written).

### Freebuff: log lines have `timestamp`, but usage coverage is nearly zero

`collectors/freebuff.mjs:79-151` ignores the entry `timestamp` and sums whatever
usage-ish fields exist. Probe of all 24 `log.jsonl` files under
`C:/Users/flsyz/.config/manicode/projects`: top-level keys are exactly
`level, timestamp, pid, hostname, data, msg, userId, userEmail`;
**only 5 lines in the entire store carry usage**, all
`msg:"Conversation summary completed"` / `data.axiomEvent:"compaction_summary"`
with `input_tokens, cached_input_tokens, output_tokens, summary_tokens,
context_token_count, model:"fbm1..."`.

**BUG (medium, data/time mismatch).** The collector buckets the compaction
summary's `input_tokens` (74k, 280k) as Freebuff conversation usage, while
`readSession` (`:180-193`) dates the session at **file mtime**. I examined
`fdash/chats/2026-12-17T03-00-14.460Z/log.jsonl`: the only usage line is at
`timestamp 2026-12-17T03:06:37.823Z` but the file mtime is
**2026-12-17T03:09:19.841Z**. So a chart built from session `updatedAt` would
date Freebuff tokens to the wrong moment; the correct time for each counted
token is `entry.timestamp` on the log line. My timestamp-bucketed Freebuff sum
= **982,951** = live `providers.freebuff.tokens.total`.

### Claude: effectively no data

`C:/Users/flsyz/.claude/projects` holds 1 file, mtime 2026-12-05, and ccusage
reports `claude days=0 total=0` (cache, `data/ccusage-cache.json`). The Claude
collector is not active (`detection.claude.detected=false`, `/api/state`).

---

## 2. Current `/api/state` shape (live, 166 KB, 124 ms cached)

Top-level keys: `generatedAt, cwd, agents, providers, connections, catalog,
detectedProviders, detection, ccusage, notes`. Measured sizes (compressed JSON):

```
agents 15,090 | providers 141,484 | connections 889 | catalog 8,067 | detection 489
provider deepai: 116,638 (sessions 111,264: 50 kind:thread rows with tokens=0 + 106 dsh transcript rows)
codex 10,446 | freebuff 5,581 | opencode 7,416 | copilot 1,397
```

There is **no per-day array anywhere**. `providers.<id>.ccusage` is a *flat
summary only*, produced by `ccusageSummary` (`server.mjs:316-330`):

```json
{"detected":true,"totalTokens":81792113,"inputTokens":2480490,"outputTokens":577373,
 "cacheReadTokens":78734250,"cacheCreationTokens":0,"totalCost":1.324078,"days":6,
 "sessions":30,"lastActiveAt":"2026-12-17T01:52:33.432Z","sources":[": :/.codex/sessions"]}
```

`ccusage.mjs:487-497` already produces the per-day rows
(`ccusage <p> daily --json` → `daily:[{date, totalTokens, inputTokens,
outputTokens, reasoningOutputTokens, cacheReadTokens, cacheCreationTokens,
costUSD, models:{...}}]`) but `probeProvider` (`:483-540`) reduces them to
`dailyRows.length`, i.e. `days`.

Also seen in the same response: `freebuff` and `agents` carry no `ccusage`
object at all (only deepai/codex/opencode/copilot get one, `server.mjs:334-373`),
so a provider filter built from `providers[].ccusage` would silently omit
Freebuff. Use `providers[].id` for the filter instead.

### Server-side defect that blocks 1-second refresh (high severity)

`server.mjs:22-23` and `:257-260`: `COLLECTOR_CACHE_MS = 8000` and
`getCollectorState()` returns the cached array for 8 s, so the collector stage can
only physically change every 8 s. On the second `/api/state` 200 ms later I saw
`generatedAt` advance but provider data did not regenerate.

Additional race in the same function (`server.mjs:261`): `if (collectorInflight)
return collectorInflight;`. The stored promise resolves to
`await runCollectors()` = `{ providers: [...] }`, **not** the array that
`buildState` expects (`server.mjs:654-659` iterates
`collectorState.providers`). Trace of the exact code path with two callers in the
same tick: both got the *previous* cached array (identical object, because
`buildState` was slower than the 8 s TTL in my run), but any caller that arrives
while `collectorInflight` is set after an invalidate would receive an object and
hit `collectorState.providers` = `undefined` → `providers` ends up empty and the
Usage view shows "No usage yet". I could not trigger it live because
`/api/refresh` does not set `collectorCache` in the same request, but the shape
mismatch is provable by reading `server.mjs:264-278`. Fix: store
`.then((v) => v.providers)` or await `collectorInflight.providers`.

---

## 3. Real daily series (feasibility proven, not invented)

Generated from the raw stores with the same rules the collectors use
(`%TEMP%\harbor-probe\daily-series.mjs`). Codex = cumulative-delta at snapshot
`timestamp`; OpenCode = per-message `time.created`; DeepAI pi/dsh = per-record
`timestamp`/`time`; Copilot = per `usage_record` `timestamp`; Freebuff =
per log-line `timestamp`; all bucketed by UTC day.

```
sums: {codex 81792113, opencode 49346496, deepaiPi 1118415079,
       deepaiDsh 1295356429, copilot 90471, freebuff 982951}
days with data: 20  (2026-11-21 .. 2026-12-17)

2026-12-04 {deepai.pi 77415, deepai.dsh 23136197}
2026-12-05 {codex 264388, opencode 73409, deepai.pi 286491157, deepai.dsh 44809517}
2026-12-06 {codex 2279580, opencode 588812, deepai.pi 348256113, deepai.dsh 33412557, copilot 90471}
2026-12-07 {opencode 58086, deepai.pi 29313836, deepai.dsh 152210546}
2026-12-14 {deepai.dsh 38296917}
2026-12-16 {opencode 15418454, deepai.pi 946843, deepai.dsh 309644354}
2026-12-17 {codex 66706179, opencode 15581498, deepai.dsh 175237100, freebuff 907372}
```

Every provider total equals the live `/api/state` number exactly (DeepAI split
across pi/dsh, dsh snapshot differs only because files grew). **This is the series
the chart should draw.** Note the empty days (2026-12-01..03, 12-15) are real zero
days, and the day boundary is UTC; local `America/*` users will see a token bucket
shifted at 19:00-20:00 local. Pin one rule: bucket in UTC and label "UTC", or
bucket by server local time and pass `tz` to ccusage.

Cross-check against ccusage's own daily (matches exactly):

```
codex   : days=6  sumTotalTokens=81792113  2026-11-22 .. 2026-12-16
opencode: days=8  sumTotalTokens=49346496  2026-11-20 .. 2026-12-16
copilot : days=1  sumTotalTokens=90471     2026-12-06
pi      : days=11 sumTotalTokens=1118415079 2026-11-29 .. 2026-12-16
```

So for **four** providers, ccusage already returns a real per-day series that only
needs to be passed through. Freebuff has no ccusage provider and needs the local
log bucketing above.

---

## 4. Gaps and the exact code changes needed

### G1. Codex: expose per-snapshot deltas (medium work, no data gap)
- `collectors/codex.mjs:113-122` push a `dayDeltas` map: on each
  `token_count`, `delta = max(0, total - prev)`, `prev = max(prev, total)`,
  and `dayFor(record.timestamp) -> delta` splitting the same fields the final
  total uses (input = rawInput − cached, output = raw - reasoning, reasoning,
  cacheRead, cacheWrite).
- `codex.mjs:286-293` also sum `dayDeltas` into `result.daily = [{date, tokens,
  costUsd?}]`; the totals loop already has `storedTotal`; the delta sum must equal
  it (assert in smoke).
- `codex.mjs:161` returns `hasTokens`; add `snapshots: n` so a session with 1
  snapshot (e.g. the 1 session flagged "no token_count") is visibly coarse.

### G2. OpenCode: carry row timestamps into the aggregate (small work)
- `opencode.mjs:260-288`: inside the row loop add
  `dayOf(row.createdAt)` → token buckets on `stats`/`result`.
- `opencode.mjs:302-333`: the session fallback (`!usage.rows.length`) has no
  per-day data; when `session`/`session_v2` aggregates are used only
  `time_created/time_updated` exist, so put those tokens on `time_created`'s day
  and set `dailyApproximate: true`.
- Emit `result.daily` for that provider in `collect()`.

### G3. Copilot: bucket each `usage_record` (small work)
- `copilot.mjs:162-189`: keep `const at = Date.parse(event.timestamp)` and add
  the per-record delta (`input, output − reasoning?, reasoning, cacheRead,
  cacheWrite`) to `dayBuckets[day(at)]`. Today `:171-181` computes a `delta` and
  then `void delta;` — reuse it.
- The accounting-snapshot fallback (`:231-266`) only knows the checkpoint
  timestamp; put those tokens on the checkpoint day and flag
  `dailyApproximate`.

### G4. Freebuff: time the tokens from the log line, not the folder (bug fix + small work)
- `freebuff.mjs:79-151` `readLogUsage`: add `const at = Date.parse(entry.timestamp)`
  and bucket each usage line there; return `dayBuckets` alongside `usage`.
- `freebuff.mjs:180-193`: `updatedAt` from mtime is fine for "last activity" but
  must not be used to date tokens; expose `lastUsageAt` = max usage line time.
- `freebuff.mjs:367-378`: emit `result.daily`. Coverage is 5 events total today,
  so the UI must say "5 summary events, not full conversation usage" (the note at
  `:392` already says this; the chart legend must repeat it, otherwise the
  Freebuff series looks like "zero usage" instead of "not logged").

### G5. DeepAI: attribute per record, not per session (small work)
- `deepai-usage.mjs:222-227` (pi) and `:387-399` (dsh): add `record.time`
  (`Date.parse(record.timestamp)` for pi, `ts` for dsh) to each pushed record,
  keep a global dedupe (pi tuple already exists at `:224`).
- `countUsage` (`:96-104`) gains an `at` arg and accumulates into
  `session.dayBuckets` / a store-level `dayBuckets`; `aggregatePiRaw`
  (`:244-265`) and `parseDshText` must bucket *after* the `seen` dedupe so
  replayed pi records are not double-dated.
- `deepai.mjs:328-380`: add `result.daily`, and tag each day with `store: 'pi' | 'dsh'`
  so the chart can stack by agent or filter (ccusage pi-only total is
  1.118 B vs the true 2.399 B, so the legend must say "pi + dsh" or the number
  will look wrong next to `providers.deepai.ccusage.totalTokens`).
- DSH `compaction/summary+usage` records carry `shadowedSeqs`; they are already
  summed by `countUsage` via the generic dsh path, so a per-record bucket keeps
  the sum exact. Do not filter them out or the total drops.

### G6. ccusage: surface `daily[]` for 1d/7d/month/90d/year presets
- `ccusage.mjs:483-540` `probeProvider`: keep `dailyRows` in the returned
  provider as `daily: dailyRows.map(minimal row)`. The command already runs
  `ccusage <p> daily --json`, so this is free. Cache hit path (`:668-671`) then
  replays it.
- `ccusage.mjs:402-454` `totalsFrom` and `:577-634` cache writer copy the whole
  result, so nothing else changes; bump `CACHE_VERSION` (`:12`) so old caches
  do not return providers without `daily`.
- `server.mjs:316-330` `ccusageSummary`: add `daily: Array.isArray(provider.daily)
  ? provider.daily : []`. That single line puts a real per-day series for Codex,
  OpenCode, Copilot and pi into `/api/state` without waiting on G1-G5.
- Optional: pass `--since YYYYMMDD` / `--until YYYYMMDD` (ccusage flags, same
  binary at `C:/Users/flsyz/.bun/install/cache/@ccusage/ccusage-win32-x64@20.1.3@@@1/bin/ccusage.exe`)
  once the range picker sends them; otherwise `.filter(d => d.date >= from)` is
  enough because the store is small (20 days).
- Freebuff is not in `PROVIDER_ORDER` (`:19`), so charts must merge ccusage
  daily for those 4 providers with the local Freebuff daily from G4.

### G7. Server: a cheap daily endpoint or trim `/api/state` (required for 1 s refresh)
- `server.mjs:257-260` COLLECTOR_CACHE_MS 8000: either lower it for the new
  chart route only (the deepai transcript stat pass costs ~100-200 ms per
  second even warm, see `deepai-usage.mjs:509-531`), or build the daily array in
  a background task every N s and serve it instantly.
- `server.mjs:261-278` inflight bug (section 2): `await collectorInflight` returns
  `{providers}`; fix to `return (await collectorInflight).providers` or store
  `pending.then(v => v.providers)`.
- Add `GET /api/usage/days?range=1d|7d|months|90d|years&provider=<id>` in
  `handleApi` (`server.mjs:808-905`) that returns
  `{ generatedAt, tz, range, providers: [{id, name, cost: bool, buckets: [{date, total, input, output, reasoning, cacheRead, cacheWrite}], approximate, note }], totals: [...] }`.
  This keeps `/api/state` (166 KB, already 99 % sessions/notes) from growing and
  lets the 1 s refresh poll a ~10 KB payload. `app.js:4` `POLL_MS = 12000` is the
  current cadence; the chart can poll faster than the 8 s collector stage only
  if it reads the background-built array.
- `server.mjs:138` does not preserve non-array extras today? It spreads
  `...value`, so `daily` survives `normalizeCollectorResult`; just confirm in
  `check.mjs`/`smoke.mjs` that `providers[].daily` is allowed by the shape test.

### G8. Frontend (Usage view) `public/app.js:1352-1487`
Missing, concrete:
- No series component: the view renders `.usage-grid` cards with totals, a
  4-cell breakdown, a token bar and up to 6 sessions (`:1448-1483`).
- No range control, no provider chips (the Models view has a working pattern to
  copy: `chip` buttons at `:1573-1585` bound to `app.modelProvider`).
- No cost: `provider.costUsd` is `parseFloat`-safe via `toNumber` (`app.js:193`)
  and `formatCost` (`:566-570`) already handles `null` → "-".
- Session times already use `formatRelative` with a 12 s-cadence re-render
  (`:1466`, `:548-558`), so a live chart can reuse `formatRelative`/`formatTime`.
- **Don't** date sessions by `session.updatedAt` alone: `deepai.mjs:160-161`
  uses `row.updated_at`, so all 50 `kind:thread` DeepAI rows read
  "2026-12-17T00:56 .. 03:41" (live check) and carry 0 tokens. A chart that
  grouped by session would show a fake spike today. Group by
  `providers[].daily[].date` only.

---

## 5. Range definitions (use these, they match the data)

| Preset | Window | Bucket | Notes |
|---|---|---|---|
| 1 day | last 24 h | hour | Codex/OpenCode/DeepAI/Copilot/Freebuff all have per-record ms/ISO times, so hourly is exact; ccusage only gives daily, so fall back to 2 bars (today/yesterday) for its 4 providers |
| 7 days | 7 × 24 h back | day | |
| months | last 6 calendar months | month | 20 data days today → 1 real month of bars |
| 90 days | 90 × 24 h back | day (or week) | all data fits |
| years | last 5 calendar years | year | same 20 days |

Total line = sum of selected providers; provider filter default = all
(`detectedProviders` = codex, freebuff, opencode, deepai, copilot; do **not**
build it from `ccusage.providers`, Freebuff is absent there).

---

## 6. Findings table

| # | Severity | File:line | Finding |
|---|---|---|---|
| 1 | high | server.mjs:22,257-260 | 8 s collector cache caps "1 s" freshness; a 1 s chart poll re-renders stale numbers |
| 2 | high | server.mjs:261 | inflight returns `{providers}`; a caller on that path would get an empty provider list |
| 3 | high | ccusage.mjs:483-540, server.mjs:316-330 | ccusage `daily[]` (already computed) dropped to a `days` count |
| 4 | medium | codex.mjs:113-122,286-293 | 27/31 sessions have multiple cumulative snapshots; deltas discarded |
| 5 | medium | opencode.mjs:161-168,191-199,260-288 | per-message `time_created` read then dropped |
| 6 | medium | copilot.mjs:171-181 | per-record delta computed then `void`ed; `event.timestamp` only used for updatedAt |
| 7 | medium | freebuff.mjs:180-193,79-151 | usage dated by file mtime (03:09:19) not log `timestamp` (03:06:37); only 5 usage lines in the whole store |
| 8 | medium | deepai-usage.mjs:222,387 | record times exist (13820/13820 dsh, 720/720 pi) but never bubbled up; DeepAI is 48 % of all tokens |
| 9 | low | deepai.mjs:160-161 | thread rows carry `updated_at` = now with 0 tokens (111 KB of `/api/state`); misleads any per-session dating |
| 10 | low | app.js:4 | `POLL_MS = 12000`, `document.hidden` gate; 1 s refresh needs a visible-tab timer plus an abort on in-flight |
| 11 | low | index.html:1-18 | no web app manifest / SW; PWA install is a separate scout's area, noted only because `/api/state` 166 KB favours an offline-cacheable shell |

---

## 7. Suggested implementation order

1. `server.mjs:261` fix + `ccusage.mjs` pass-through of `daily[]` + `ccusageSummary`
   exposes it → Codex/OpenCode/Copilot/DeepAI(pi) charts work in one server change.
2. `freebuff.mjs` log-line bucketing (G4) → the fifth provider.
3. `codex.mjs` / `opencode.mjs` / `copilot.mjs` / `deepai-usage.mjs` per-record
   buckets (G1-G5) → adds hour granularity and dsh.
4. `/api/usage/days` endpoint + background warm task (G7) → 1 s refresh without
   rescanning transcripts.
5. Usage view: range chips + provider chips + stacked area/bar + total line
   (G8), reusing `formatTokens`/`formatCost`/`formatTime`.
6. Assert in `smoke.mjs` that `sum(daily[].total) === tokens.total` for every
   provider, and that `ccusage daily sum === collector daily sum`.
