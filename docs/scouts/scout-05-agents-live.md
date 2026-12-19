# Scout 05 — Agents view and Overview live agents

Scope: `public/app.js`, `public/upgrade.css` (agent card styles, new file added mid-audit), `public/styles.css`, `public/mobile.css`, `server.mjs`, `collectors/live.mjs`, and cross-checks against `conversations.mjs` and `catalog.mjs`. Read-only audit; live probes were HTTP GETs and read-only SQLite/JSON imports. Audit window 22:36–22:54 local (server clock is UTC-5 relative to the ISO timestamps in the payloads: `generatedAt 2026-12-17T03:36Z` while the wall clock was 22:36).

Note: the code changed under me during the audit (`public/app.js` 97 KB → 152 KB at 22:44, `upgrade.css` created 22:46, `server.mjs` edited 22:41). Line numbers below are from the **post-change** files unless marked "(pre-change)". A mid-audit server edit (line 727 `getLiveSnapshot({ includeCompleted: true })` + line 773 `enrichAgents(...)`) was later **reverted** — see Bug 1.

---

## TL;DR

1. **The only high-impact bug now:** process-scan rows are merged into `/api/state` and are *not* excluded by the server, but the client throws them away (`sessionAgents()` app.js:350-355). When `collectors/live.mjs` emits a process row *instead of* a registry row for the same agent (it does this for Freebuff — proven live), that real running agent disappears from Overview and Agents. Overview therefore shows **5 "Running" while 12 agents are actually running** (server slice also says 5, so it is both server and client).
2. The new card, card view, and 1 s live-poll plumbing **already exist in source** (`createAgentCard` app.js:1457, `upgrade.css:66-257`, `/api/live` poll at 1 s app.js:3429-3440) — but `/api/live` returns **404** on the live server, `/api/state` returns **0 enriched fields** (`lastMessage`/`activity`/`changedFiles`), so every card currently renders the placeholder "Waiting for output…". Root cause + exact fix in Bug 1/2.
3. Freebuff "running" status and "last AI message" depend on registry/cache matching that **fails on the live machine** (F1: no `lastMessage`, empty "Last from AI"; F2 has text but its card and chat use different ids). Bug 4/5.
4. `/api/state` is the wrong polling channel for 1 s: **166 KB / ≈0.9-1.0 s per call**, 85 % of the bytes are `providers`; the collector cache is only 8 s and has no attempt throttle, so overloaded clients stampede it (Bug 9). `/api/live` is 20 KB / ≈55 ms cold, 20 ms warm, and values are stable between calls (agents diff = 0 across consecutive polls).

---

## Live evidence (exact commands / outputs)

| probe | result |
|---|---|
| `GET /api/state` (cold, right after collector cache expiry) | 772–1561 ms |
| `GET /api/state` with 1 s spacing, 8 samples | `772, 11, 33, 1461, 11, 889, 10, 12` ms |
| payload composition (same call) | total 166 421 B: `providers` 141 484 (85.0 %), `agents` 15 090 (9.1 %), `catalog` 8 067, `connections` 889 |
| 10 parallel `GET /api/state` (node fetch) | all 200, 117 ms total, but 10 distinct `generatedAt` values 3 ms apart → **10 independent builds** (no coalescing when the 8 s cache expires) |
| `/api/live` | **404** `{"ok":false,"error":"Not found"}` |
| `/api/state` agent fields | 3 shapes: process rows `id,provider,name,pid,processName,task,status,startedAt,command,threadId,…`; registry `…,model,modelName,effort,role,cwd,runtime,host,startedAt,threadId,link,chatUrl,codeUrl,source`; history adds `updatedAt` |
| `/api/state` enriched fields | `lastMessage` 0/23, `activity` 0/23, `changedFiles` 0/23, `updatedAt` 5/23 (history only) |
| `conversations.getLiveSnapshot()` imported directly (read-only) | 57 ms → 12 agents, identical ids to the 10 live DeepAI threads + 2 Freebuff (F1/F2); `includeCompleted:true` → 188 ms, 93 agents, 20 091 B; repeat call 20 ms (`freebuffCached: 13`) |
| turn-state freshness in DeepAI sqlite (`orchestration_v2_projection_turn_items`) | 12 live threads updated 0–15 s ago (e.g. `mcp:083fee09…` last_item `03:51:30Z` while its last assistant message was `03:35:47Z`) |
| fake "running" agents in server payload | `59993013d9a80325` / `5098dde1e6c8ebf9` = `codex.exe app-server --managed-daemon` / `app-server daemon pid-update-loop`, created 8:54:55 PM, still "running" 3.6 h later |
| 1 s live-snapshot stability | two consecutive `conversations.getLiveSnapshot()` imports: 12 agents, identical ids; `getLiveSnapshot({includeCompleted:true})` first call 188 ms, later 20 ms (freebuff cache) |
| real agents missing from server payload | Freebuff F1/F2 show up in `/api/state` **only** through registry rows `freebuff:4a5da9fd…` / `freebuff:8e0e4bf2…`; `conversations.scanFreebuffChats()` reports `running 0` for all 13 chats (status comes from the registry match only) |
| freebuff process rows emitted by the collector | `freebuff.exe --cwd C:/Users/flsyz/fdash --continue 2026-12-17T03-36-05.343Z` (pid 20076), `--continue 2026-12-17T03-36-02.637Z` (pid 16980) → these are the F1/F2 `threadId`s used by the registry |
| `collectLiveAgents()` in-process | 826 ms, 16 agents, `notes: ["skipped 43 helper/system process(es)"]`, e.g. `deepai Scout 04: [redacted] time series` (title redacted) |

---

## Bug 1 — High — process rows replace registry rows, client discards them → real running agents vanish; Overview count is wrong

**Server.** `mergeLiveAgents()` (server.mjs:645-710) does two things that break registry agents when a pid row exists:

- server.mjs:661 `if (agent.threadId) byThread.set(...)` registers only the **registry** key `freebuff|<registry threadId>`, never the chat id.
- server.mjs:685-690: a process row with `pid` is added even when its thread id matches a registry row (`if (threadKey && byThread.has(threadKey)) continue;` only fires for registry keys).
- server.mjs:702-705 reads `if (byId.has(agent.id)) continue;` **after** the process branch, although the comment at collectors/live.mjs:280 says "A pid entry means this thread is the agent, so it dedupes against the process scan".

`collectors/live.mjs` `scanFreebuffAgents()` skips registry entries that carry a `pid` (live.mjs:279-282 `identity = pid !== null ? null : …`, then `id: proc:<pid>:freebuff`), so the Freebuff agent is emitted **only** as a `proc:` row. Proof: the two freebuff processes above have `--continue <registry threadId>`; the same pass returns `freebuff Harbor F1 …` / `F2 …` (registry, null pid) *and* the two `proc:` rows.

**Client.** `sessionAgents()` (app.js:350-355) drops every agent with `source ≈ "local process scan"`, any `pid`, or `processName`. `buildOverview` (app.js:1374-1430) and `buildAgentsView` (app.js:1559-1634) both go through it.

**Observed now:** 23 server agents → 19 shown. Hidden pb-Fzx (`freebuff.exe`, pid 20076) and pb-Bdt (`freebuff.exe`, pid 16980) — the actual F1/F2 processes — plus @codex-daemon and @codex-pidupdate. Running = 5 on screen and in the payload; registry says 14 running, and only 2 of those are fake `codex.exe` daemons. So the server itself under-reports: 5 vs 12 real.

**Fix (server first):** when a `proc:` row has `agent.threadId` and `byThread` already holds that thread for the same provider, **skip the process row** (treat it as a presence marker), and only add a new process row when no registry/chat agent claims that thread or pid. Do not let `providers/.../agents` entries create `provider:thread:` claims — only registry/chat agents should. For Freebuff emit the agent once, keyed by chat id (`live.mjs:280-296`), with the pid attached as a field. Client: stop filtering process rows for the main lists (keep them only where probe/pid detail is wanted), because after the server fix they are legitimate sessions.

## Bug 2 — High — `/api/live` is 404 on the running server, and `/api/state` enrichment silently no-ops; cards show the placeholder

- app.js:5 `const LIVE_MS = 1000;`, app.js:7 `LIVE_URL = "/api/live"`, app.js:3429-3440 polls it every second → `requestJSON` throws, swallowed at app.js:3420 (`/* Live polling is best effort */`). Household traffic every 1 s forever, nothing rendered.
- server.mjs:911-914 has `/api/live` in the file on disk, but the **running process (pid 36240, started 10:28:29 PM)** predates it → 404. Any second `server.mjs` instance was started at 22:47:03 and is now dead (likely a QA harness port clash).
- `buildState()` on disk (server.mjs:715, 727, 773) calls `getLiveSnapshot({ includeCompleted: true })` and `enrichAgents(agents.list, …)`, but `GET /api/state` from pid 36240 returns **no** `usageSeries`, **no** `lastMessage/activity/changedFiles` — i.e. it runs the older code path. Also `enrichAgents` (server.mjs:538-574) matches by `snap.threadId` only; the Freebuff registry row's `threadId` is the CLI chat folder timestamp, which is **not** the snapshot's chat id, so Freebuff never enriches even on new code. Use `byRegistry` (`conversations.mjs:715-776`) or match on `registryThreadId`.
- UI consequence: `agentLastMessage()` (app.js:857-861) returns "Waiting for output…" for every running agent without `lastMessage`; `agentActivityText()` returns "", so `createAgentCard` prints "No tool activity yet" (app.js:1513) and `renderChangedFiles` prints "No file changes reported yet" (app.js:1444). That is exactly the "plain" look the user complains about.

**Fix:** make `/api/state` enrichment use `getLiveSnapshot()` (12 agents, **live only**) instead of `includeCompleted: true` (93 agents × 4 SQLite queries, 188 ms), plus the registry-id match above; restart the server when adding `/api/live`; make `/api/live` failures visible (one console.warn then silent) instead of fully swallowed.

## Bug 3 — Medium — card vs chat route use different Freebuff ids (Open chat → "Conversation not found" on live code)

- Card id: `agentConversationId()` (app.js:853-855) = `conversationId || threadId`; `freebuffAgents()` (server.mjs:448-479) sets `threadId` from the **registry** (`2026-12-17T03-36-02.637Z`) and no `conversationId`.
- `/api/chat?provider=freebuff&id=<id>` → `getConversation` → `freebuffConversation(id)` (conversations.mjs:845+) which resolves **chat ids** (`2026-12-17T03-36-07.907Z`).
- Registry and chat ids are different for every Freebuff agent I checked (F1/F2, C1/C2). The chat list (`listConversations`) uses chat ids (`2026-17T03-36-07.907Z`), so Chat and Agents pages already disagree. `enrichAgents` line 558 (`agent.threadId = snap.conversationId`) was meant to fix this but never fires (Bug 2).
- **Fix:** after matching registry → chat, set `conversationId`, `chatId` and `threadId` consistently on both the card agent and the chat summary (`conversations.mjs:887-917`, `788-805`), and have `freebuffConversation` accept `registryThreadId` as a fallback lookup.

## Bug 4 — Medium — Freebuff "running" status is derived from the registry match, not from turn state; stale running entries persist

- `freebuffStatus()` (conversations.mjs:462-468) trusts `freebuff-agents.json` verbatim; `scanFreebuffChats()` reports `running 0` for all 13 chats. If the registry says `running` after a crash, the agent stays "Running" forever (registry is only pruned by the swarm script's `liveThreads()`).
- Observed: F1 card has **empty** "Last from AI" (`freebuffLiveSnapshots` line 934 pushes `lastMessage: ''` for registry-only rows; F1's chat *does* belong to F1 but the bridge thread id differs), while F2 shows text.
- **Fix:** keep registry rows but mark them `status: "starting"`/`"unknown"` until a chat/run-state file updates within N seconds; always enrich a registry row from its matched chat (`mapFreebuffAgents`) instead of pushing an empty duplicate.

## Bug 5 — Medium — last AI message lags the real work by 3–16 min (activity is fresh, text is stale)

DB evidence (22:51): `mcp:083fee09` activity 15 s old, last assistant message 16 min old; `mcp:93616e6d` activity 4 s old, last message 15 min old. Reason: `deepAiLiveSnapshots()` (conversations.mjs:414, 437) takes `deepAiLatestAssistant()` — the last *completed* assistant message — so between tool calls the card never updates. The user will read a 15-min-old sentence as "what the AI is doing".

**Fix (DB, read-only, proven):** the live text lives in `orchestration_v2_projection_turn_items`. Use `type IN ('assistant_message','checkpoint')` → `payload_json.text` (e.g. `"Now I have everything needed. Writing the report."`, 31 non-empty text rows for 10 threads) newest by `updated_at`, and attach `updatedAt` from that row. Payload size guard: cap at 360 chars like `collapse()`. Do **not** feature-detect on "text present" alone — 62 % of `command_execution` rows carry only tool input.

## Bug 6 — Medium — `lastMessageAt` is not the time of the last message for Freebuff

`conversations.mjs:605`: `lastVisibleAt = newest` where `newest` = newest mtime of chat-messages/meta/title/run-state. For F2 the value equals `updatedAt`, so the UI cannot say "last from AI 2 min ago" vs "file touched 3 s ago". Fix: take the AI entry's own `timestamp` (`entry.timestamp`, conversations.mjs:620 `timeLabel`).

## Bug 7 — Medium — "Completed" (Recent) list is stale and incomplete

`recentAgents()` = every non-running agent from `sessionAgents()`. Sources:
- `data/agent-history.json` (5 hand-written entries; only explored by server.mjs:771 → `normalizeHistoryAgents`).
- `freebuff-agents.json` entries with terminal status → C1/C2 `completed`.
- Liveness: `mcp:64d36995`, `mcp:6..` (Scout 04) and `mcp:cbb70007` (Scout 04) already have `run_status: completed` in the DB at 22:51 but remain in `deepai-threads.json` → still shown "Running". `c0cfcf66` (Scout 08) completed at 03:43 but is still listed as running in the registry while the server reports `running`.
- The DeepAI DB holds 80 threads (including the user's normal chats: "videos", shell tasks, etc.); the page shows 4 completed. Finished swarm threads never reach the "Recent" list until someone writes `agent-history.json` by hand. Adding "all completed threads" blindly would flood the page with unrelated chats — scope Recent to swarm/threads this dashboard owns (registry threads + `agent-history.json` + threads whose `cwd` is `PROJECT_CWD`).
- `sortNewest()` (app.js:362-366) sorts by `startedAt` only; for Recent it should be `updatedAt || startedAt`, otherwise old long runs rank above fresh finishes.

**Fix:** server-side, cross-check every `deepai-threads.json` thread against `orchestration_v2_projection_runs.status` (read-only, one query for all live ids, 1 ms) and mark terminal ones `completed` with `updatedAt = completed_at`; optionally append missing history rows to `data/agent-history.json` (a data write — needs the lead's OK). Client: sort Recent by activity time and show the finish time.

## Bug 8 — Medium — fake agents: Codex daemons count as running sessions; DeepAI shell is flagged helper

- `collectors/live.mjs:50` `DEEPAI_AGENT = /…|(?:harness|swarm)\b/i` — every DeepAI Code.exe/dsh process whose command line contains `deepseek-harness` or `swarm` passes regardless of being a helper (over-broad; two helpers were skipped only because `DEEPAI_SHARED` matched too).
- Codex `app-server --managed-daemon` / `app-server daemon pid-update-loop` (pid 19720 / 8540) match `hasAgentRuntimeEvidence` (live.mjs:218-222: basename `codex.exe`) and are reported as 2 "Running" agents for 2 h 16 m. Nothing on screen distinguishes them from a real Codex session.
- `taskFor()` (live.mjs:240-245) returns the generic `"Codex agent"` / `"Freebuff agent"`, so the title column repeats the provider name.
- **Fix:** in live.mjs, add explicit helper signatures for `app-server daemon` and `pid-update-loop`; narrow `DEEPAI_AGENT` to `--thread/--conversation/--prompt` etc. In the UI, collapse zero-activity process rows into a quiet "N background processes" line under the provider group rather than a card.

## Bug 9 — High for the 1 s goal — `/api/state` cannot be the 1 s channel; the 8 s collector cache stampedes

- Measured 772–1561 ms per `/api/state`; 10 parallel calls → 10 separate builds (server.mjs:257-278: the 8 s cache is checked before the in-flight promise is created, and `collectorInflight` does not exist yet during the miss → every request starts its own `runCollectors()`, which spawns `live.mjs` → a PowerShell CIM query).
- `collectors/live.mjs:15` `PS_TIMEOUT_MS = 4000`, `spawnSync` blocks a thread; measured `collectLiveAgents()` = 826 ms for 22 node processes (whole-`Win32_Process` CIM read + regex).
- Process scanning is neither needed nor desired every second: external processes do not spawn/exit that fast in practice, the 2 h-old Codex daemons prove start-time stability, and creation timestamps are stable between polls.
- `loadState()` (app.js:3141-3188) has no request sequencing/generation counter; two overlapping loads can apply out of order (`app.fetchPromise` guard is bypassed with `{force:true}` from `refreshData()` app.js:3189-3200 and from a manual Refresh click).

**Recommended 1 s strategy (matches what is already half-built):**

1. **1 s → `GET /api/live`** (live-only, 12 agents, 20 KB, 55 ms cold / 20 ms warm). Server keeps one shared snapshot refreshed at most every 1000 ms, with a single in-flight promise and a 1500 ms `waiting` serve-last value (the pattern of server.mjs:224-251 `warmLiveAgents`, but with `staleAfterMs` and per-scan coalescing so an expired cache can never stampede). Page does not poll when `document.hidden`, and pauses on `visibilitychange`.
2. **Diff + 140 ms batching on the client.** `fetchLive()` already compares `liveSignature()` (app.js:3356-3366) and mutates only `[data-live-*]` nodes via `updateLiveDom()` (app.js:3368-3386). Keep that, and move element updates behind one `requestAnimationFrame` tick so N agents produce one paint.
3. **No full re-render on live ticks.** Agents page cards are rebuilt only when the *set* changes (join/leave/status); live text changes mutate the existing nodes.
4. **5 s → `/api/state`** with `since`/generation semantics: server returns `{generatedAt, generation, changed: ["agents","providers"]}` when nothing changed since the client's last generation, and `ETag`/`If-None-Match` 304 — none of that exists today (grep: no `etag`, no `since`).
5. Raise the process scan interval to 10–15 s (`warmLiveAgents` `LIVE_WARM_MS` server.mjs:31) and make `live.mjs` skip the spawn when a registry/state-file pass already produced agents. Guard `getCollectorState` with a `collectorInflight` established *inside* the miss handler.
6. Measure: `/api/live` 1/s = 20 KB/s; `/api/state` 1/s = 166 KB/s = 14 MB/min for the same visual result.

## Bug 10 — Low — server ordering disagrees with the client; ids drift

- `sortAgents()` (server.mjs:612-627) only treats the literal `running` as first, but live.mjs also emits `starting` (Freebuff) → Group-B agents sort among completed ones.
- `mergeLiveAgents()` line 687 sets `agent.id = proc:<pid>:<provider>` while `live.mjs` idFor() hashes `proc:<pid>:<provider>` (sha1-16). Two different ids for the same process reach the client in one payload at different times; `data-live-agent` keyed DOM lookups then miss. Pick one id (keep the collector's `idFor` value, pass it through unchanged).
- `normalizeCollectedAgent()` (server.mjs:515-536) drops `processName`, `pid`, `command`, `startedAt` when n/a, so cards can never show the command/cwd detail that the collector already redacted and provided (`command` is truncated to 200 chars, secrets redacted — safe to show in a collapsed "details" line).

## Bug 11 — Low — Overview Live agents can't show the user's requested content

`buildOverview()` (app.js:1374-1430) uses the **old** `createAgentRow()` (app.js:871-919) while Agents uses `createAgentCard()`. The row shows title + status + provider/model + relative time + clamped 2-line text; the card shows effort, role, 4-line "Last from AI", activity, file chips, footer actions. The premium card design never reaches Overview, and neither surface can show *changes* until `changedFiles` is enriched (Bug 2). Recommendation: render the same card component on Overview (1-line text clamp, 3-row max), or extract `createAgentRow` to share `agent-last`/`agent-activity`/`file-chip` markup.

## CSS audit (card layout, overlap, motion)

| file:line | issue | severity |
|---|---|---|
| upgrade.css:181 `text-transform: uppercase` on `.agent-last-label` (9.5 px) | violates the design rule (no uppercase, no 9.5–10 px labels) and the old "tiny uppercase kicker" rejection | med |
| upgrade.css:176-181 `.agent-last-label` 9.5 px mono | below the 12 px meta floor | low |
| upgrade.css:134-148 `.agent-card-status` pill | a pill without an action; Harbor rule says dot + word | low |
| upgrade.css:102 `.agent-card { … animation: harbor-card-in 320ms … both; }` | a full-view re-render (`renderContent()` from `loadState`) restarts the entrance animation on every 12 s poll → cards flash/fade continuously | high (visual) |
| upgrade.css:113-118 hover `translateY(-2px)` + `box-shadow: 0 16px 40px` | motion budget is 100–140 ms and there is no drop shadow in the system; 180 ms + shadow = "AI slop" look the user rejected | med |
| upgrade.css:170-174 nested `.agent-last-block` inside the card | nested card (the user rejected nested cards); make it a divider block, not a bordered panel | med |
| upgrade.css:6 `--sans` includes `system-ui`, `Segoe UI Variable` | back to the rejected system stack ordering after `"Geist"`, `"Segoe UI"`; harmless if Geist loads, but it is a regression path | low |
| `styles.css:1680-1695` + `styles.css:1692` `.view { animation: harbor-view-in … }` + `styles.css:1694-1695` pulse on every `.status-dot.is-live` | re-run on each `renderContent()`; 12 s poll = repeated fade-in of the whole page. Live-updating cards should animate with transform/opacity once, then use a subtle border/text transition | high (visual) |
| `upgrade.css` has no `.agent-card` rule inside `@media (max-width: 560px)` for name/meta sizes; `mobile.css:40-43, 504-532, 1261-1262, 1442-1450` still styles the **old** `.agent-row*` only | on a phone the 340 px card collapses to 1 column (upgrade.css:618) but the 4-line `last-text` + chips + footer stack gets tall; no mobile-specific clamp | med |
| `mobile.css` ~line 34-135 and 1261: generic overrides target `.agent-row`, `.agent-body`, `.agent-meta` but not `.agent-card*` | no overlap today, but any future `.agent-card` work has no mobile overrides | low |

Overlap: `.agent-card-meta` wraps (`upgrade.css:149-159`), `.agent-last-text` clamps at 4 lines (192-203), `.file-chip` has `max-width: 100%` + `overflow-wrap: anywhere` (217-231). I found no clipping/overlap in the new card CSS itself; the "card overlap" the user sees is almost certainly the 320 ms repeated entrance animation (above) plus the old `.view` fade.

---

## Proposed richer card layout (harbor-design compliant)

Per agent (running and completed), one card, hairline internals, monochrome, no uppercase:

```
┌───────────────────────────────────────────────────────────────┐
│ [DeepAI logo]  Scout 05: Agents section + live updates   ● Running
│                DeepSeek V4.1 Flash 1017 · max effort · Swarm agent
│                "/Users/…/fdash"  [vscode]      (cwd, 12px mono, truncated middle)
│ ─────────────────────────────────────────────────────────────
│ Last from AI                          12:47:36 · 14s ago
│ "Now I have everything needed. Writing the report."
│ ─────────────────────────────────────────────────────────────
│ Ran command · npm test -- --grep agents           ← activity.title/detail (1 line)
│ Changed  src/app.js  +3  −1  ·  public/upgrade.css (chips, monospace)
│ ─────────────────────────────────────────────────────────────
│ Started 22:35 · 11m 40s        [Open chat]  [Open app ↗]
└───────────────────────────────────────────────────────────────┘
```

Field mapping (all from `/api/state`/`/api/live`, nothing invented):
- title `agent.name || agent.task`; status from real turn state (Bug 5/7), not the registry string.
- model `agent.modelName || agent.model`; effort as plain text, not a pill (`agent.effort`).
- role `agent.role`; cwd `agent.cwd` (already present, shown today nowhere).
- "Last from AI": `agent.lastMessage` + `agent.lastMessageAt` (today placeholder); add `data-live-last-ago` so the 1 s tick only updates the age text.
- activity: `agent.activity.title · detail` (already shaped by `parseDeepAiItem`), plus `activity.output` first line for errors only.
- changes: `agent.changedFiles` chips with `+/-` counts when the collector provides edits counts (currently only file names, `deepAiChangedFiles` conversations.mjs:224-239). If counts are not available, show file names only — do not fabricate.
- footer: keep `Open chat` / `Open app`; add "details" disclosure for `agent.command` (redacted) on process rows.

Section layout for the Agents **page**:
1. Summary strip **driven by real data**: Running 12 · Completed (24 h) N · "Processes" (background) 2 · Providers 2 — never the 5 that the current pipeline computes.
2. Toolbar: status chips (All / Running / Completed) + provider chips (existing) + a small "live · 1s" indicator that reflects `/api/live` health (currently invisible failures).
3. Groups: "Running" (sorted by activity time desc), "Completed today", older collapsed. Inside each group, order grouped by the Live-agent activity feed the user asked for (in the card: text above, activity below).
4. Overview "Live agents": same cards, compact (1-line text, no footer), max 6; process/daemon rows collapsed into a footnote "2 background processes".

## Verification / follow-ups for the lead

- `node --check public/app.js` passes on the current file.
- After restart, the server must be verified with: `GET /api/live` → 200 with 12 agents; `GET /api/state` → `agents[].lastMessage` non-empty for running threads and for F1/F2; `/api/state` `usageSeries` present (Scout 04).
- My read-only probe I wrote: `C:\Users\flsyz\fdash\qa-tmp\dsh-asar-list.json` (file list from the DeepAI desktop `server.asar`; not app source, remove if unwanted).
- Clock note: server `generatedAt` is UTC; "up to date" text must be computed client-side (`formatRelative`) or the page will show "-1 h ago".
