# Freebuff usage collector fixes (F2)

Owned files: `collectors/freebuff.mjs`, `docs/freebuff-fixes.md`. Snapshot contract preserved (`id`, `name`, `status`, numeric `tokens.{input,output,reasoning,cacheRead,cacheWrite,total}`, `costUsd`, `sessions[]`, `limits[]`, `models[]`, `notes[]`, `errors[]`).

## Before / after

Live logs are being appended by the running F1/F2 swarm chats while this work runs, so absolute numbers move between snapshots.

| Snapshot | Sessions | input | output | cacheRead | total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Old collector, 2026-12-17 ~03:42Z | 13 | 12,404 | 10,803 | 959,744 | 982,951 |
| New collector, 2026-12-17 ~03:46Z | 14 | 25,537,990 | 15,047 | 1,230,080 | 26,783,117 |

- Old total came only from 5 `Conversation summary completed` (compaction) calls. 6 of 13 sessions showed `totalTokens: 0` despite real agent steps; every session's normal-turn usage was missing.
- New total at ~03:46Z = exact summary usage (6 events in 6 sessions: 26,742 uncached input + 15,047 output + 1,230,080 cacheRead = 1,271,869 tokens) + estimated prompt input 25,511,248 from 162 logged Start-agent steps across 14 sessions. Exact summary count grew from 5 to 6 during this task because F1's live chat `.905Z` compacted at 03:41:41Z.
- Session count rose from 13 to 14 because the legacy `projects/chats/<chatId>` layout (`chats/2026-11-26T15-03-39.498Z`, 1 step, 18,888 context tokens) is now included.
- Live drift continued during verification: at 03:47:51Z the same collector returned 7 summary events = 1,545,652 exact tokens + 173 steps = 28,130,123 estimated input = 29,675,775 total (logs were still being appended by F1/F2). Assertions were updated accordingly; model count stayed 13/14 resolved.
- Models: 13 of 14 sessions now resolve to `deepseek/deepseek-v4-flash-fast` (old collector resolved only 2): run-state `sessionState.fileContext.agentTemplates[mainAgentState.agentType].displayName` (“Buffy on DeepSeek V4.1 Flash Fast”) supplies the human model label, and F1/F2 live chats `.905Z` / `.907Z` also get effort `ultra` via project + start-time proximity in `freebuff-agents.json`. Effort distribution: 2 `ultra`, 2 `max`, 10 `null` (effort is only stored in `freebuff-agents.json`). One early chat (`afterflow-wt-r4-fbreview/2026-12-16T23-27-19.582Z`) has `agentType: null`, no baseline model and no log model id, so its model stays honestly `unknown`.

## What Freebuff actually stores locally

Inspected all chat folders under `C:/Users/flsyz/.config/manicode/projects`, `freebuff.exe` strings/schema, `freebuff-metadata.json`, `recent-projects.json`, `settings.json` (keys only), `freebuff.exe` npm wrapper, `ccusage@20.1.3` in the bun cache, and `~/.config/freebuff-desktop/state.json` keys. `freebuff-live-*.json` was not inspected (contains a secret `tokenKey`); `message-history.json` contains prompt history only. `settings.json` currently has no `freebuffModel` or `freebuffReasoningEfforts`. No ccusage Freebuff/manicode adapter exists in cached `ccusage@20.1.3` (grep for `freebuff` / `manicode` returned nothing), and `collectors/ccusage.mjs` has no Freebuff provider.

### `log.jsonl`
- **Only exact token usage events** are `Conversation summary completed` entries (`data.axiomEvent: "compaction_summary"`), fields `data.input_tokens`, `cached_input_tokens`, `output_tokens`, `summary_tokens`, plus opaque `fbm1.*` model and durations. There were 5 at start of task, 6 by the end.
  - `input_tokens` is inclusive of `cached_input_tokens` (e.g. 220,064 raw input with 219,520 cached → 544 uncached; 220,064 + 1,196 output = 221,260, matching additive totals). Uncached input = raw input − cached − cacheWrite; total includes cache reads/writes.
  - `summary_tokens` is the summary text length (1,498–5,073 per event, 17,498 total at snapshot). It is a metric on the generated summary, not another billable bucket, and is **not** added to output.
- **Normal agent steps** are DEBUG `Start agent ... step N` / `End agent ... step N` lines:
  - Start has `contextTokenCount` (prompt/context size for the step, includes `systemTokens` and cached context), `systemTokens`, `messageCount`, `duration`, opaque `fbm1.*` model, `runId`, iteration, prompt/tool names. No output tokens, no reasoning tokens, no cache split.
  - End has `stepCreditsUsed` (0 everywhere on this machine), tool calls/results and response text. No usage fields.
- Other axiom events (`context_compaction.first_output`, `context_compaction_completed`, `context_compaction.attempt`, `tool_call_repair`) have no token usage. No local per-turn usage fields exist anywhere in current logs; the binary has telemetry schemas (`provider_cost_usd`, `reasoning_tokens`, etc.) but they are not persisted locally (server-side telemetry only).

### `chat-messages.json`
- Message records have `variant`, `content`, `blocks`, `timestamp`, `metadata.allowInlineAds`, optional `isComplete`, `completionTime` (e.g. `"2m 43s"`), and `credits: 0`. No token/usage fields, no per-message model.

### `run-state.json`
- `sessionState.mainAgentState` has `contextTokenCount` (latest context snapshot only), `contextTokenBaseline` (`{model: fbm1.*, tokens, estimatedTokens, scale}`), `creditsUsed: 0`, `directCreditsUsed: 0`, `messageHistory` (prompts/responses with `sentAt`/tags, no usage), `subagents`/children empty here, and optional `compactionSummary` (`{id, text, coveredMessages, anchor, contextTokens, createdAt}`) with no usage fields.
- `traceSessionId` UUID does not match `freebuff-agents.json` `sessionId` (as F1 reported).

### Layout / duplicates
- Normal layout: `projects/<project>/chats/<chatId>/{log.jsonl, chat-messages.json, chat-meta.json, run-state.json, chat-title.txt}`.
- Legacy root layout: `projects/chats/<chatId>/` stores chats directly (no nested `chats` subfolder). Old collector missed the state-bearing `projects/chats/2026-11-26T15-03-39.498Z`.
- Copied directories exist across projects: `2026-11-26T03-39-38.410Z` (log-only in `projects/chats` and `flsyz/chats`) and `2026-11-26T15-03-39.498Z` (state in `projects/chats`, log-only copy in `flsyz/chats`). Two duplicate folders are now deduplicated by chat id, preferring the session-bearing/newer copy.

## Fixes made in `collectors/freebuff.mjs`

1. **Honest mixed totals instead of summary-only masquerading as total**
   - Exact usage events are parsed and split into `summaryUsage` (compaction summary calls) and `otherUsage`; arithmetic keeps prior ccusage-style semantics: uncached input, additive total incl. cache, `reasoning` split out of `output` (`min(reasoning, rawOutput)` subtracted from output) to avoid double counting if reasoning is logged in future.
   - Estimated prompt/input tokens = sum of `contextTokenCount` over all logged `Start agent` steps (includes cached context and `systemTokens`; `systemTokens` is not added again). Added to `tokens.input` so the headline total reflects real logged prompt throughput (~25.5M) instead of only five summary calls (~1M).
   - `tokens.output`, `tokens.reasoning`, `tokens.cacheRead`, `tokens.cacheWrite` remain exact-value fields from logged usage events only (no fabricated output/cache for steps).
   - `summary_tokens` reported as `summaryTokens` / `loggedSummaryTextTokens`, never added to output.
2. **New transparency fields**
   - Top level: `usageScope: 'exact-summary-calls-plus-estimated-step-input'`, `estimatedInputTokens`, `loggedSummaryTextTokens`, `creditsUsed`, and `usageBreakdown` (`exactSummaryCalls`, `exactOtherUsageEvents`, `estimatedAgentSteps` with note, `recordedCredits`).
   - Per session: `startedAt` (from chat-id timestamp), `updatedAt`, `lastActivityAt`, `steps`, `estimatedInputTokens`, `usageEvents`, `summaryEvents`, `summaryTokens`, `firstUsageAt`/`lastUsageAt` (from log entry timestamps, not file mtime), `firstStepAt`/`lastStepAt`, `creditsUsed`, and `exactTokens` (summary/other exact usage only).
   - Notes rewritten to state exactly what is exact, what is estimated, that normal-turn output/reasoning/cache split is unrecorded so real usage is higher, that credits are server-side/0 locally, and that `costUsd` is null.
3. **Legacy + dedupe scanning**
   - `listChatDirs` reads both `projects/<project>/chats/` and timestamp-named chat dirs directly under a project dir (fixes `projects/chats/<chatId>`).
   - Candidates are deduplicated by chat id across all projects, preferring the copy with session files, then newer mtime. Reports deduplicated/skipped counts honestly.
   - Log-only folders are still skipped unless their log contains logged steps/usage (then included), so usage in a log-only folder is not lost.
4. **Model/effort mapping**
   - Direct match by `threadId === chatId` kept; leftover agents are paired by same project/cwd and nearest later chat start within 10 minutes (handles live bridge `threadId` folders that only contain `log.jsonl`; fixes F1 `.905Z` and F2 `.907Z` showing unknown/flash-fast/ultra). Counts indirect matches in notes.
   - Model fallback reads `run-state.json` `sessionState.fileContext.agentTemplates[mainAgentState.agentType].displayName` and maps the model label (`DeepSeek V4.1 Flash Fast` / `Flash` / `Pro`) to its model id. This resolves the model for 13/14 chats even though logs only store opaque `fbm1.*` hashes. Effort is still only sourced from `freebuff-agents.json`.
5. **Credits and metadata**
   - Reads `run-state` `creditsUsed`/`directCreditsUsed`, End-agent `stepCreditsUsed`, and `chat-messages.json` per-message `credits`; `creditsUsed` is the max recorded source (0 on this machine) instead of a hardcoded zero claim.
   - `contextTokenCount` snapshots are not treated as cumulative usage; only per-step `Start agent` context counts are summed.
6. **Log parsing robustness**
   - Large logs are read from a newline-aligned tail; `MAX_LOG_LINES` keeps the newest lines (old code kept the oldest and could count a sliced first line as malformed). Truncated logs are reported in notes.
   - Usage field aliases accept snake/camel and nested `data.usage` variants; no double-pick between top-level and nested.
   - Chat meta is read once inside the session reader; file scanning is bounded by existing limits.

## Tests run

- `node --check collectors/freebuff.mjs` → PASS.
- Dynamic `import('./collectors/freebuff.mjs').then(m => m.collect())` with assertions → PASS:
  - contract fields/types valid, `errors: []`, status `local`;
  - every session's token fields non-negative and `totalTokens` additive;
  - sum of session tokens equals top-level tokens for all five fields and `total`;
  - `tokens.input === exactSummary.input + exactOther.input + estimatedInputTokens`, same for output/cacheRead;
  - breakdown event/step counts equal session sums;
  - all sessions have `startedAt` and `updatedAt`;
  - F1/F2 live chats `.905Z` / `.907Z` resolve to `deepseek/deepseek-v4-flash-fast` / `ultra`; 13/14 sessions have model `deepseek/deepseek-v4-flash-fast`, and only the early `afterflow-wt-r4-fbreview/2026-12-16T23-27-19.582Z` chat is `unknown` (no agentType/baseline/log model id);
  - legacy `chats/2026-11-26T15-03-39.498Z` session present.
- No server was restarted or killed; `server.mjs`, `public/*`, other collectors, `check.mjs`, `smoke.mjs`, `catalog.mjs`, `connections.mjs`, `detect.mjs`, data files and `~/.config/manicode/settings.json` were not edited.

## Bugs found but not fixable in this scope

1. **Normal-turn output/reasoning/cache-split tokens and real billing credits are not stored locally.** Freebuff only persists `contextTokenCount` per Start-agent step, `summary_tokens` text length, and summary-call usage. True output tokens, cache reads per normal step, reasoning tokens, provider cost and server-side credit consumption require Freebuff's server/API (auth/network out of scope). `costUsd` stays `null` and all totals are explicitly partial (output/cache exact = summary calls only; input = exact summary uncached + estimated step prompt including cached context). The estimated step input should be treated as a lower-bound/approximate input measure, not an exact billed amount.
2. **Effort (and one model) remain unavailable for older chats.** Logs only store opaque `fbm1.*` IDs; `freebuff-agents.json` tracks only 4 entries (2 completed, 2 running), and `settings.json` has no `freebuffModel`/`freebuffReasoningEfforts`; `freebuff-live-*.json` only contains an opaque `m-*` model and a secret `tokenKey` (intentionally not read). Model is now recovered 13/14 via template displayName, but effort is `null` for 10/14 chats and one early chat (`afterflow-wt-r4-fbreview/2026-12-16T23-27-19.582Z`, `agentType: null`) has no model metadata at all. Offline recovery is impossible with existing local files.
3. **Historical per-event series not exposed.** Per-session `firstUsageAt`/`lastUsageAt` and `firstStepAt`/`lastStepAt` are provided for charts, but individual step/event timestamps are not emitted as arrays to keep sessions compact. If the usage chart needs exact daily buckets for steps/summary events, the main agent can either bucket by these timestamps or ask for an event list field.
4. **Missing live chat titles.** F1/F2 chats have no `chat-title.txt` yet, so titles fall back to `fdash chat <id>` (viewer/main scope, not a usage bug).
5. **Two log-only bridge folders** (`2026-12-17T03-36-02.637Z`, `.343Z`) have no session state/usage and are intentionally skipped; their `freebuff-agents.json` entries are matched by proximity to the real `.905Z`/`.907Z` chats.
