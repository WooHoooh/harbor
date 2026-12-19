# Scout 09 - Collectors + server reconciliation audit

Read-only audit, 2026-12-17 03:30-04:00Z (clock 22:30-23:50 local). node v26.13.1, live Harbor http://127.0.0.1:5573 (pid 36240, started 22:28:29, started before the current edits). I changed no source or data. Probe scripts I used are in `%TEMP%\scout09-*.mjs`.

> NOTE: other agents edited `server.mjs`, `collectors/deepai.mjs`, `collectors/deepai-usage.mjs` and `collectors/freebuff.mjs` while I audited (mtimes 22:40-22:47). The running server doesn't see those edits. Line numbers are from the files at 22:45-22:48. Where `collectors/freebuff.mjs` changed after 22:47, I say so and quote the line text.

## A. Verified correct (don't "fix" these)

| Area | Evidence |
|---|---|
| Additivity, live /api/state | `input+output+reasoning+cacheRead+cacheWrite == total` on every provider: codex 81,792,113; opencode 49,346,496; copilot 90,471; deepai 2,398,265,079; freebuff 982,951. Diff 0 everywhere. |
| Codex zst + input normalization | 31 files (30 `.jsonl.zst` + 1 `.jsonl`). The last cumulative `total_token_usage` per session goes 21,801 -> 10,704,645 with 0 decreases (summing snapshots would give 341,616,778 for that file). `rawInput >= cached` holds, `total_tokens == input+output+cached` on all sessions. Totals match ccusage exactly. Each session id is in exactly one file (0 dupes), so `.jsonl`/`.zst` pairs can't double count. `codex.mjs:113-141`, `263-293`. |
| Copilot | `usage_record.usage` is per request (15,864 → 19,504 → 24,856 → 28,091 input). Sum 88,315 == `modelMetrics.gpt-6-luna.usage.inputTokens` 88,315 (and `tokenDetails.input` 12 / `cache_write` 28,088). 88,315-28,088 = 60,227 input; 60,227+942+1,214+60,215+28,088 = 90,686 vs ccusage 90,471 (reasoning-split artefact 215). Cost 519,235,000/1e11 = 0.00519235. OK. |
| DeepAI pi dedupe | 43 files, 10,039 assistant records; 2,638 unique keys, 0 same-key/different-usage collisions; deduped total 1,118,415,079 == ccusage `pi`. Raw sum would be 1,773,386,847 (+655M, +59%). Compaction records carry no usage (0 non-assistant usage records). 0 duplicate keys within a single file. |
| DSH usage records | 14,158 records; `totalTokens` == bucket sum on all of them (0 mismatches); 0 duplicate (session, seq) keys in a file. The 9 null-usage records are 0-token turns and are correctly ignored. 13,702 `assistant/message` + 120 `compaction/summary` carry usage, which matches harbor's decision to count both. |
| Freebuff compaction-only usage | All 5 `compaction_summary` lines are real background summary calls (`mode: background`, `summary_id`, `summary_tokens`). Normal turns log no other usage (other usage events = 0). |
| ccusage reconciliation | codex, opencode and copilot are equal, so `reconcileWithCcusage` does not fire. `data/ccusage-cache.json` was rewritten at 22:43 (TTL 5 min), and `/api/state.ccusage.available` is true. |

## B. Bugs

### B1 HIGH - DeepAI `models[]` covers only 1.28B of the 2.40B total; 9 models are dropped
- `collectors/deepai.mjs:32-55` (3 fixed `MODELS`) + `:173-196 modelUsage(MODELS, byModel)` emit only the DeepSeek ids.
- Live: flash 1,183,625,328 + fast 0 + 1214 96,224,672 = **1,279,849,000** (53%) of `tokens.total` 2,398,265,079. Missing: muse-ember 453,022,272 · minimax-m3.1-flash 378,776,563 · qwen-3.8-flash 235,355,231 · glm-5.3-flash 42,560,231 · minimax-m4 4,886,729 · ergo-1.0 2,112,817 · muse-spark-1.3 1,235,354 · claude-opus-5-5 260,350 · claude-haiku-5-5 128,117 · claude-fable-5-2 77,415.
- Fix: build `models` from `usage.byModel` (pretty label for known ids). Keep `MODELS` only as the "supported models" list.

### B2 HIGH - Every DeepAI users/sessions link is broken (149/149 transcript rows have `threadId:null`)
- `collectors/deepai.mjs:93-100 threadKeyOf()` matches `...pending%3Arun%3Athread%3A([^%:]+)`. Real DB value: `provider-thread:provider:acpRegistry:native-thread:pending%3Arun%3Athread%3Amcp%253A083fee09-…%3Aordinal%3A1`. The captured id is the literal `mcp` (or `thread` for `thread%253Adelegated-task…`). 119 of 173 bindings are wrong.
- Effect: 0 of 149 transcript rows get `threadId`/`link`, `piTimes` lookups never resolve, and per-thread token cards have nothing to join on. The DB has 44 plain-uuid dsh thread ids and 86 `mcp:` thread ids, so a mapping exists.
- Fix: decode repeatedly until no `%[0-9A-F]{2}` remains (`mcp%3A<uuid>` → `mcp:<uuid>`), strip `thread:`/`runner-thread:` wraps, strip the outer `provider-thread:provider:<x>:native-thread:` prefix before matching, and match against `orchestration_v2_projection_threads.thread_id`. Also map dsh folder names (which are plain uuids) to thread ids.

### B3 HIGH - Agent model/effort/harness come from flash/max defaults; thread link uses a non-conversation id
- `server.mjs:420` uses the default `'deepseek-v4.1-flash'` and `:430` / `:694` use `'max'`. `collectors/deepai.mjs:67-82` / `:146` default the same way.
- Evidence: `SELECT provider FROM activeProviderThreadId` = {pi:26, acpRegistry:87, codex:20, opencode:11}. 118 of 144 threads are not pi and are mislabelled. `normalizeModel()` already parses the JSON array `'["codex","gpt-6-luna"]'`, but nobody calls it on the agents path.
- `server.mjs:440` / `:446-447`: `link/chatUrl = t3-thread://v1/<threadId>`. `getConversation('deepai','mcp:50370787…')` → 24 messages, but `'50370787…'` → 0. Agent cards therefore carry ids that don't open.
- Fix: read `modelSelection.model` / `options[0].value` per thread; normalize `mcp:`/plain uuid; never fall back to flash/max for non-DeepSeek threads.

### B4 HIGH - OpenCode: legacy `message` rows are counted in the total; rows and sessions disagree by ~48M
- `collectors/opencode.mjs:150-173` sums legacy `message` rows into `result.tokens`; `:175-203` adds `session_message` rows only when the id is new; `:260-288` builds per-session stats from `usage.rows` (the merged list).
- Evidence: legacy = 1,163,313 (last `session` aggregate 1,163,313 / 49,153 in, 8,610 out, 20,366 reasoning, 1,085,184 cache read) across 2 sessions / 41 rows; `session_message` = 49,301,946 across 22 sessions. Total 1,163,313 + 49,301,946 - 37 shared ids = **49,346,496** (matches ccusage); 37 ids overlap and the legacy row is preferred (`:184`), so the exact difference is the legacy-vs-v2 delta of those 37 rows (logged as `skippedDuplicates`). Per-session: `ses_e0168c5adf` shows 72,885 in the `session` aggregate vs 28,335 summed from rows (row-level truth); `ses_e0481508` matches (41,128/7,072/18,740/1,023,488).
- Cost: `result.costUsd` sums `data.cost` from both tables. The live value is 0 (free route, likely correct), but it uses a different row set than the tokens.
- Fix: use `session_message` as the only source when it has data; fall back to legacy rows only for sessions with no v2 usage row; compute per-session/per-model/cost from the same rows.

### B5 MEDIUM - Freebuff `Start agent` estimate counts cached context as fresh input
- Measured: the live server reports freebuff input 12,404 (old logic). The new `freebuff.mjs` (22:47) returns input 27,151,870, of which 27,125,128 is the `Σ contextTokenCount` estimate over 169 steps across 14 chats (output 15,047 is summary-only; reasoning 0).
- `contextTokenCount` is the whole prompt, about 150-300K per step (`maxCtx` up to 305,513), so a chart or provider card shows 27M "fresh input" when most of it is cached. The note (`freebuff.mjs:797`) says so, but the numbers are unlabeled.
- Fix: emit `input` as deltas (`max(0, ctx_i - ctx_{i-1})` per session, first step = ctx_1) or keep a separate `usageBreakdown.estimatedInput`, and label the chart "prompt tokens (incl. cache)". Keep additivity.

### B6 MEDIUM - `live.mjs` counts helper processes as agents; the freebuff broker row has no chat
- Run against live: 3 `freebuff.exe` rows (pid 16980, 20076, 31740) and 2 `codex.exe` rows (pid 19720 `app-server --listen unix:// --analytics-disabled`, pid 8540 `app-server daemon pid-update-loop`).
- `classifyProcessRow({name:'codex.exe', CommandLine:'…\\codex.exe app-server --listen …'})` → `{kind:'agent'}`; `'…freebuff.exe --terminal-command-broker'` → `agent`. `:218-221` / `:233-236`.
- The two real freebuff CLI processes carry `--continue 2026-12-17T03-36-02.637Z` / `…05.343Z` (the actual chat id). `:242 taskFor` only reads `--task/--prompt/--message`, so the row shows `model:null`, `task:'Freebuff agent'` and `threadId:null`; nothing enriches it.
- Fix: reject `app-server`, `daemon`, `pid-update-loop`, `--terminal-command-broker`, `mcp` subcommands. Parse `--continue <id>`/`--resume <id>` into `threadId` + a "Freebuff chat <id>" task.

### B7 MEDIUM - Live-freebuff merge is by sha1 id; running registry agents are never matched
- `conversations.mjs:715-776 mapFreebuffAgents()` matches registry entries to chats by threadId → prompt/title text → start-time (±120 s). With 2 running agents (`4a5da9fd…`, `8e0e4bf2…`, folders `03-36-02.637Z` / `03-36-05.343Z` only have `log.jsonl`, while the state dirs are `03-36-07.905Z`/`.907Z`), this only works by proximity.
- `server.mjs:645-710 mergeLiveAgents` keys `byThread` with the registry `threadId`, while `live.mjs` emits `idFor('freebuff:'+identity)`. A live freebuff row never dedupes against an existing freebuff agent by id; it depends on what `enrichAgents` fills (`:538-573`, `:558` rewrites `agent.threadId = snap.conversationId`).
- Fix: canonicalize freebuff live rows to `freebuff:<chatId|registryThreadId>`, tool both enrich and merge through `mapFreebuffAgents`' `byRegistry`/`byChat`, and don't rewrite `threadId` (keep `registryThreadId` next to `conversationId`).

### B8 LOW/MED (freebuff.mjs, just edited) - misleading "deduplicated" note and loose "conversation summary" classification
- The note `Deduplicated 2 copied chat folder(s) sharing a chat id across project directories` prints while the output still has each chat once per project (`fdash/2026-12-17T03-36-07.905Z`, `chats` dir under `projects/chats/…` is a project dir with no `chats/` child, so top-level copies are only reachable as `chats/<id>`). On-disk ids are unique (22 ids, 0 duplicates across projects), so the count comes from a branch that doesn't change the output. Verify it doesn't strip a real chat.
- `:235-237 isSummary = axiomEvent === 'compaction_summary' || /compaction_summary/i.test(msg) || /conversation summary/i.test(msg)`. The last test catches any line whose message happens to contain the words, and puts it in the exact bucket.
- Fix: dedupe by chat id and count what was actually removed; classify only with `axiomEvent`.

### B9 MEDIUM - Theos stale cache: last-known balance is returned as if current; 4xx retried across 3 lanes
- Live `deepai.limits[0]`: `stale: true`, `fetchedAt 03:05:32Z`, `error: DeepAI Theos returned HTTP 403`, `lastAttemptAt 03:36`. `deepai-theos.mjs:136-141` returns `{available:true, stale:true, …}` (success shape) when every lane fails; `deepai.mjs:230` accepts it. There is no age cap, so a 3-day-old balance shows as today's.
- For 400/401/403, lanes 6 and 4 are pointless, yet the collector does 3 × 9 s fetches every 30 s (`CACHE_MS` 30,000).
- Fix: stop stale display after ~24 h (or show age); skip lane fallback for 4xx except 429; surface `fetchedAt` in the limit note.

### B10 LOW - Provider detection runs twice per request (full FS walk), and `status === 'local'` isn't evidence of usage
- `server.mjs:726` `Promise.resolve(detectInstalledProviders())` + `:730 detectInstalledProviders({ccusage})`: `detect.mjs:31-68` walks `~/.codex` (hasFile depth 7), `~/.copilot`, `~/.claude`, manicode and deepai trees twice per `/api/state`.
- `server.mjs:737 activeIds.add(provider.id)` when `status === 'local'`. With the dsh format mtime temporarily missing, `deepai` reports `local` + 0 tokens (`deepai.mjs:300`) and is still shown.
- Fix: cache detection for 30-60 s; gate on `tokens.total > 0 || detection.detected`.

### B11 INFO - `/api/state` latency vs 1 s refresh (ties into Scout 08)
- Measured: TTFB 10, 10, 11 ms on cache hits, then **981 / 1,053 / 1,496 ms** on the 8 s collector-cache expiry (`server.mjs:29 COLLECTOR_CACHE_MS`). `loadCcUsage` runs on every request (`:725`), and the Theos disk cache is 30 s.
- Transcript churn while 10 agents run: the pi store was unchanged in 20 s (0/43 files); the dsh store changed 10 of 106 files in 15 s. The pi cache stays warm and dsh re-parses those 10 (~2 s if the parses dominate). See scout-08 for the slice plan.
- `collectors/deepai-usage.mjs:502-515` fast-path caveat (partly scout-08's find): when the listing is unchanged, cached session objects are reused without stat. That is correct here because `walkFiles()` re-lists every pass and pi writes go to existing files. The risk is a future pi *continuation* file: if it replays the `deepai` ancestor and adds new records after the ancestor's last unique record, the cross-file `seen` set drops that tail. Today, no pi file has a duplicate or prefix record (verified: 0). Origin-scoped dedupe is the durable fix.
- Provider `notes` are collected but never shown: `public/app.js:721 appendSourceLines()` has no caller, so "Token totals reconciled…", "Theos … (last known)" never reach the UI.
- The live snapshot at 22:47 did not yet include provider `lastMessage`/`conversationId` enrichment, even though `conversations.mjs` gained it at 22:40. The running server was started at 22:28 and imports with `await import()`, so module state is whatever it was on first load. Re-check after a restart.

## C. Re-runnable evidence
```powershell
(Invoke-RestMethod http://127.0.0.1:5573/api/state).providers | % { $t=$_.tokens; "{0} total={1} sum={2}" -f $_.id,$t.total,($t.input+$t.output+$t.reasoning+$t.cacheRead+$t.cacheWrite) }
node -e "import('file:///C:/Users/flsyz/fdash/collectors/deepai-usage.mjs').then(async m=>{const r=await m.scanUsage({});console.log(r.totals, r.stores.map(s=>[s.id,s.files,s.requests,s.tokens.total]))})"
node -e "import('node:sqlite').then(({DatabaseSync})=>{const db=new DatabaseSync('C:/Users/flsyz/.deepai-code/userdata/statev2.sqlite',{readOnly:true});console.log(db.prepare('SELECT provider_thread_id FROM orchestration_v2_projection_provider_threads LIMIT 2').all())})"
```

## D. Suggested fix order
1. B2 thread binding → correct session↔thread links and per-thread token cards.
2. B3 model/effort defaults + `mcp:` conversation ids.
3. B1 `models` from `byModel` (the model table and charts).
4. B4 OpenCode one row source.
5. B5 Freebuff estimated input split/label.
6. B6/B7 live freebuff + helper process noise.
7. B9 Theos stale cap, B10 detection cache, B8 note/classification.

## E. Correction for Scout 04
Scout 04 (board 03:46): "SERVER.MJS:261 inflight bug: returns {providers} instead of array". `getCollectorState()` (`server.mjs:263-284`) returns the awaited value of `runCollectors()`, which is `{ providers: [...] }` — the shape `buildState` reads as `collectorState.providers` (`:735`, `:740`). Not a bug.
