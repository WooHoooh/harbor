# Scout 03: conversation data sources (DeepAI Code + Freebuff CLI)

Date: 2026-12-17, 03:35-03:55 UTC (machine clock). Mode: read-only. No app source, data file or server was modified. I only read files, opened the DeepAI SQLite DB read-only (`new DatabaseSync(path, { readOnly: true })` + `PRAGMA query_only = ON`), made read-only `GET` requests to `http://127.0.0.1:5573`, and appended to `data/swarm-board.md` with `fs.appendFileSync`.

Helper scripts (read-only, runnable) live in `docs/scouts/scout-03/`:

| Script | Purpose |
|---|---|
| `01-tables.mjs` | List DeepAI state tables, row counts and columns |
| `02-threads.mjs` | The 163 threads ordered by `updated_at` |
| `03-dump.mjs <threadId> thread\|messages\|turnitems` | Dump one thread's projections |
| `04-types.mjs <threadId>` | Turn-item type histogram (count + bytes + max size) |
| `05-item.mjs` / `06-bytype.mjs` | One or N items by type, full payload |
| `07-freebuff.mjs <dir>` | Freebuff chat folder overview (files, roles, run-state keys) |
| `08-freebuff-blocks.mjs <dir>` | Block types, sizes, truncation flags, run-state history shape |
| `09-freebuff-final.mjs <dir>` | Extract the final assistant reply from `text:text` blocks |
| `10-freebuff-all.mjs` | Every Freebuff chat: sizes, counts, tools, usage-log count |
| `11-changes.mjs <threadId>` | Which tools/writes produced real files |
| `13-runstate.mjs <dir>` | Freebuff `run-state` messageHistory shapes and timestamps |
| `14-usage-events.mjs` | The only usage-bearing Freebuff log lines (5 in the whole store) |
| `15-modelstring.mjs <run-state>` | Where a plain model id lives in Freebuff run-state |
| `17-dsh.mjs` / `21`, `22`, `25` | DSH (`session.v4.jsonl.zstd`) record kinds, model ids, tools |
| `18-threadid.mjs` | Proves `freebuff-agents.json` threadId == chat folder name |
| `19-link.mjs <threadId>` | DB projections that link a thread to its runtime session |
| `20-transcript.mjs <threadId>` | Which pi/dsh transcript contains a DeepAI thread |
| `23-summary.mjs <threadId\|chatDir>` | Fixture summary used for the A1-A5 / C1-C2 tables |
| `24-cost.mjs` | Read + zstd decode + JSON parse timings for the fixtures |

---

## 0. The one-paragraph version

Both providers keep the **same two-layer** conversation data, only in different shapes.

* **DeepAI Code**: the text you asked and the text the model replied is in `orchestration_v2_projection_messages` (24 rows for A1). Everything that makes a chat *readable* as an agent trace (reasoning, tool calls + output, file writes, checkpoints) is in `orchestration_v2_projection_turn_items` (201 rows for A1). A reader that uses only one of the two tables gets either a bare text chat or a tool log with no prose. That is the single most important fact for the chat viewer.
* **Freebuff CLI**: `chat-messages.json` is already a finished, ordered block list (reasoning / text / tool blocks, exactly what the CLI renders), and `run-state.json` has a parallel, message-level history with millisecond timestamps and a clean `output: {type: "lastMessage"}`. The tool-shaped data is *better* than DeepAI's; the missing pieces are a real model name and a working status (see 4.3 / 4.4).

Nothing in this report is estimated. Every number below was read from the live files today.

---

## 1. What already exists in Harbor (context for the fixers)

There is **no conversation data in `/api/state` today** and no conversation endpoint on the running server:

* `GET http://127.0.0.1:5573/api/conversations` → **404** (06:44Z check). `server.mjs` on disk lists only `/api/health`, `/api/state`, `/api/connections`, `/api/providers`, `/api/connections/test`, `/api/refresh` (`server.mjs:812-896`); Scout 01 reports a newer `conversations.mjs` on disk that the running pid predates.
* `providers.deepai.sessions[]` has two kinds (`deepai.mjs:142-168`, `:353-380`):
  * 50 `kind:'thread'` rows, **all with `tokens: 0`** and `totalTokens: 0` (`deepai.mjs:163-164`);
  * 149 `kind:'transcript'` rows keyed by pi/dsh session id (`historyId`), with `title` = `'fdash'`-style folder name, `threadId: null` for every one of them today.
* `providers.freebuff.sessions[]` (13 rows) has `id:'<project>/<chatId>'`, `title` from `chat-title.txt`, `updatedAt`, `tokens.totalTokens` (only compaction-summary tokens).
* Agents (`/api/state.agents`) carry `threadId` (`deepai:mcp:<uuid>` / Freebuff `<timestamp>Z`), `model`, `effort`, `status`, `startedAt`, `updatedAt` **only for the 5 `agent-history.json` rows**, and **no `lastMessage` / `updatedAt` for any of the 23 live agents** (checked: `lastMessage` present on 0 of 23). `public/tree.js:1318` already tries `agent.lastMessage || "Waiting for output…"`, so the Tree's "last AI message" is permanently "Waiting for output…" until the server supplies it.

So the conversation viewer needs (a) new data from files nothing reads today, and (b) one new field (`lastMessage`) plumbed into the existing agent rows.

---

## 2. DeepAI Code: exact reconstruction recipe

### 2.1 Files / DB

| Item | Value |
|---|---|
| State DB | `C:/Users/flsyz/.deepai-code/userdata/statev2.sqlite` (1,988,268,032 bytes, WAL-active). Read-only is mandatory; Harbor never writes. |
| Thread table | `orchestration_v2_projection_threads` (163 rows; 1 deleted excluded by `deleted_at IS NULL`) |
| Message table | `orchestration_v2_projection_messages` (**3,126 rows total**, tiny: A1 = 24 rows) |
| Turn-item table | `orchestration_v2_projection_turn_items` (**42,691 rows**, 156 MB payload; A1 = 201 rows / 0.69 MB) |
| Positions | `orchestration_v2_turn_item_positions` (42,691 rows: `thread_id, turn_item_id, ordinal`), same ordinal as the JSON |
| Session / model | `orchestration_v2_projection_provider_sessions` (144 rows) keyed by `thread_id` |
| Runtime transcripts | pi: `C:/Users/flsyz/.deepai-code/userdata/deepai/pi/deepai/sessions/**/*.jsonl` (43 files, 232.5 MB, plain JSONL). DSH: `.../deepai/dsh/sessions/**/session.v4.jsonl.zstd` (106 files, 72.2 MB compressed → **327.8 MB uncompressed**, zstd). |

Dead tables (all 0 rows, do not use): every `projection_*` table (`projection_thread_messages`, `projection_turns`, `projection_threads`, …), `orchestration_events` v1, `orchestration_v2_events`.

### 2.2 Messages (the prose)

```sql
SELECT message_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json
FROM orchestration_v2_projection_messages
WHERE thread_id = ?
ORDER BY created_at, message_id;
```

`payload_json` is the whole message object. Fields that matter:

| Field | Example (A1) | Use |
|---|---|---|
| `role` (column + payload) | `user` / `assistant` | turn grouping |
| `text` | full prompt / full reply | bubble body; **the only place for reply prose** |
| `createdAt` / `updatedAt` | `2026-12-17T02:36:46.728Z` / `…:47.006Z` | ordering, "streaming" duration |
| `streaming` (bool) | `false` | in-progress reply flag |
| `nodeId` | `node:provider:acpRegistry:native-item:…:turn:1:assistant:0` | joins to `turn_items.node_id` and `nodes` |
| `attachments` | `[]` | |

Pitfalls:

1. **User text is wrapped.** The A1 user message is byte-identical to the *runtime* prompt: `<deepai_code_instructions>…</deepai_code_instructions>\n\n<user_request>You are agent A1 …</user_request>`. It is 1,754 chars on screen, but the DSH runtime copy carries the same text plus 4 extra `<system-reminder>` user records (workspace AGENTS.md 5,688 chars, session info 1,581 chars, skills 9,017 chars). Extract with `/\<user_request\>([\s\S]*?)\<\/user_request\>/` and strip `<deepai_code_instructions>`; never show the raw blob. `sessions[].title` remains the right header.
2. **Not every thread has one assistant bubble per step.** A1 has 23 `assistant_message` bubbles for 23 turn items (one per step). A2, A3 and A5 have **only 2 projection messages** (1 user + 1 final assistant) even though their turn items include 39-60 `reasoning` entries and 1 `assistant_message`. So the analysis trace lives in turn items for those threads, not in messages.
3. **The last "assistant" row can be a plumbing message, not the answer.** A1's final assistant text is `The model has run out of turns. Message "continue" to keep going.` (02:52:39.864Z, 65 chars) - the run hit the turn limit at 02:52:39 and produced nothing after. The real content is the 22nd assistant bubble (02:51:11, "The module behaves correctly in isolation; …"). Pick "last assistant text" with a filter (skip `/run out of turns/i` and empty text, or always take `turn_items.assistant_message` + the longest last text) and show the turn-limit note as a status line. Today this is the rule the list should encode for all five A-threads.

### 2.3 Turn items (the agent trace)

```sql
SELECT turn_item_id, run_id, node_id, parent_item_id, ordinal, type, status, updated_at, payload_json
FROM orchestration_v2_projection_turn_items
WHERE thread_id = ?
ORDER BY ordinal;
```

`ordinal` is unique and monotonic per thread (1,000,001 … 1,000,201 for A1: **a single run**). Do **order by `ordinal`**, not `updated_at` (Scout 01 already flagged a sorter that does the opposite). Type histogram of A1, with size ranges (A1 total 0.69 MB):

| `type` | A1 count | largest payload | Key fields (all exist in the payload) |
|---|---|---|---|
| `user_message` | 1 | 2,617 B | `text`, `messageId`, `inputIntent:"turn_start"`, `createdBy`, `creationSource` |
| `assistant_message` | 23 | 1,503 B | `text` (same texts as messages) |
| `reasoning` | 25 | 3,949 B | `text`, `startedAt`, `completedAt`, `nativeItemRef.strength:"weak"` |
| `dynamic_tool` | 23 | 9,555 B | `toolName` (`Read`, `skill`, `todo_write`, `deepai-code.html_preview`, …), `title` ("Read C:\\…\\app.js"), `input` (object; for Read: `{file_path, offset, limit}`), `output: [{type:"content", content:{type:"text", text:"…"}}]` |
| `file_search` | 12 | 9,397 B | `pattern`, `results:[{fileName, preview}]` (preview already truncated by the tool, e.g. "Found 14 matches …") |
| `command_execution` | 85 | 10,638 B | `input` (the full shell string), `output` (plain string, often PowerShell tables), `title:"Ran command"` |
| `file_change` | 31 | 20,953 B | **`fileName` + `newStr` (the entire new file content)**, `status` `completed`/`failed`; *no diff/hunk fields* (`diffLen` null on every row) |
| `checkpoint` | 1 | 1,058 B | `checkpointId`, `scopeId`, `files:[]` |

Pitfalls:

1. **`file_change` is the write payload, not a diff.** `newStr` is up to 20 KB of full file text; A1 has 31 rows but only **5 distinct files**, 3 of which are temp scratch files that no longer exist:

   ```
   exists  writes=18  C:\Users\flsyz\fdash\collectors\deepai-usage.mjs
   exists  writes= 5  C:\Users\flsyz\fdash\collectors\deepai.mjs
   MISSING writes= 1  C:\Users\flsyz\fdash\.tmp-a1-collector-test.mjs
   MISSING writes= 3  C:\Users\flsyz\fdash\.tmp-a1-fixture.mjs
   MISSING writes= 4  C:\Users\flsyz\fdash\.tmp-a1-dedupe-check.mjs
   ```

   For "changed files" show **distinct `fileName`**, mark `status:'failed'` rows (A1: 3 failed writes) and never stream `newStr` into the UI (20 KB per row). Filter `.tmp-*` / `%TEMP%` paths or tag them "scratch". Note A3 and A4 wrote real files that appear only in `command_execution` (Scripts wrote `public/icons/*.svg` via a temp Node script) - see 6.1; a files-changed list built from `file_change` alone will claim A3 changed nothing.
2. **`dynamic_tool` output is nested** `[{type:'content',content:{type:'text',text}}]`; `command_execution.output` and `file_search` previews are plain strings. The renderer must flatten both, or command output shows as `[object Object]`/empty.
3. **`parent_item_id` is `null` on every row** (A1). Parallel tool calls that started at the same `startedAt` (e.g. ordinals 1000017-1000018 both 02:36:58.095Z) are *siblings*, not children. Do not build a tree from it; a tree, if wanted, must come from `nodes` (`parent_node_id`).
4. **Reasoning is user-visible content in DeepAI.** 25 rows / 45 KB in A1. Show collapsed ("Thought for 1.3 s"), take `startedAt`/`completedAt` for the duration.
5. **`checkpoint.files` is empty** and the projection `checkpoints` rows have `status:'missing'` for A1 - there is no file-state snapshot to diff against.
6. **Turn items cross runs.** Threads that were resumed have several runs; A1 has 1. Sort by `ordinal` within a thread and split bubbles by `run_id` (`run:thread:<encoded>:ordinal:N`). A4 has 2 `user_message` rows (a follow-up turn).

### 2.4 Model, effort, status, timestamps, link

* `thread.payload_json.modelSelection.model` is the JSON **string** `"[\"deepai\",\"deepseek-v4.1-flash\"]"` (`03-dump` output). `modelSelection.options[0].value` = `"max"`; `providerInstanceId` = `"deepai-deepseek"`.
* Authoritative per-thread runtime model: `orchestration_v2_projection_provider_sessions.model` for the thread = `"[\"deepai\",\"deepseek-v4.1-flash\"]"`, `driver:'acpRegistry'`, `status:'stopped'` after the run. **The DSH transcript is the cleanest source**: `session.v4.jsonl.zstd` has one `model/selection` record `{provider:"deepai", model:"deepseek-v4.1-flash", reasoningEffort:"max"}` and every `assistant/message` carries `data.message.source.model`. Across the 106 DSH sessions 98 expose a model; the store contains `deepseek-v4.1-flash`, `deepseek-v4.1-flash-1214`, `deepseek-v4.1-flash-fast` (pi has `qwen-3.8-flash` in history, so a hardcoded "deepseek-v4.1-flash" fallback mislabels old threads - same bug class Scout 01 reported).
* Status: run `completed` + provider session `stopped` + thread `updated_at` is *not* liveness. Use `archived_at`, and `deepai-threads.json` (`C:/Users/flsyz/.agents/skills/xqc-swarm/.state/deepai-threads.json`) which lists only currently launched threads. `agent-history.json` supplies `status:'completed'` for A1-A5.
* Timestamps: `thread.created_at` (02:36:39.789Z), message `createdAt`, item `startedAt`/`completedAt`, run `requested_at`/`completed_at`, provider turn `started_at`/`completed_at` (`orchestration_v2_projection_provider_turns`, 556 rows).
* Thread id → chat URL is `t3-thread://v1/<threadId>` (`deepai.mjs:162`, `server.mjs:433`). Fragment-scoped links on a registered protocol may need `t3-thread://v1/?thread=<id>`; verify against the desktop app before shipping.

### 2.5 Thread → runtime transcript (for precise per-thread tokens or full history)

The DB does **not** store the pi/dsh session id. For A1 (`mcp:50370787-…-34bdf9709676`) I traced it three ways:

1. DB: `run_id` = `run:thread:mcp%3A50370787-…:ordinal:1` and `provider_thread_id` = `provider-thread:…:native-thread:pending%3Arun%3Athread%3Amcp%253A50370787-…%3Aordinal%3A1` (double-encoded). The `threadKeyOf` regex in `collectors/deepai.mjs:93-100` stops at the first `%3A` (it looks for `run:thread:` *without* percent-encoding and then `[^:%]+`), so on this row it would capture nothing; on `runs.run_id` a simpler decode-then-regex works: `decodeURIComponent(decodeURIComponent(raw))` then `run:thread:([^:%]+)` - still yields only `mcp` because the first two colons are literal. Use the full pattern:
   `run:thread:((?:mcp:)?[0-9a-f]{8}-[0-9a-f-]{27}):ordinal:(\d+)`.
2. The `nativeItemRef.nativeId` of every DeepAI provider item starts with the **transcript session id**: `ff745b41-5ae4-466f-ba38-ef265caa4002:turn:1:assistant:0` and `provider-turn:…provider-instance%3Adeepai-deepseek%3Aff745b41-…%3Aturn%3A1`. That is the reliable join: scan `orchestration_v2_projection_turn_items` (or `provider_turns`) for the thread, take the UUID prefix.
3. Grep the transcripts. DSH: the A1 transcript is dsh folder `--C-Users-flsyz-fdash--/ff745b41-5ae4-466f-ba38-ef265caa4002/session.v4.jsonl.zstd` (2.3 MB uncompressed, 851 records, `turn/start` … `turn/end`, 122 `assistant/message`, 150 `tool/call`+`tool/result`, 4 `user/message`); it contains the A1 prompt and the string `mcp:50370787-…`. All five A-threads live under the same DSH project folder (`--C-Users-flsyz-fdash--`, 6 session files). Nobody writes pi files for these threads (no pi file created 02:30-03:00Z). The DB projection is therefore *derived from* the DSH transcript and is sufficient for the viewer - use the transcript only for per-thread token attribution.

### 2.6 Cost of reading a transcript (if ever done per request)

`24-cost.mjs`: dsh A1 file = 0.60 MB → 2.32 MB text, decode 5 ms, parse 6 ms. The largest pi file = **89.9 MB**, 1,932 lines, **41 lines > 1 MB, largest single JSONL line 3.40 MB**, read 17 ms + parse 121 ms, and ~400 MB RAM if the string is kept. Rules: zstd via `node:zlib.zstdDecompressSync` (Node ≥ 23.8; this machine is v26.13.1 and has `zstdDecompressSync`; **no `zstd.exe` exists on this machine** - `deepai-usage.mjs:41-44` candidates all missing), stream line-by-line, never `JSON.parse` a > 1 MB tool result just to list messages, and cap per-session reads to the line tail.

---

## 3. Fixture verification: A1-A5 (the five completed DeepAI threads)

`23-summary.mjs` output (live DB, 03:40Z):

| Thread | Title | Msg rows | Turn items | Last assistant text (chars) | User prompt (chars) | Distinct `file_change` files | Failed writes |
|---|---|---|---|---|---|---|---|
| A1 `mcp:50370787-877e-4174-a601-34bdf9709676` | Harbor A1: DeepAI usage collector | 24 | 201 | `The model has run out of turns…` (65) at 02:52:39Z | 1,754 | 5 (2 real + 3 tmp) | 3 |
| A2 `mcp:70b316e0-b8ed-4400-acc9-bb67eca5fe9e` | Harbor A2: ccusage provider sync | 2 | 124 | "Done. Added only the new module…" (4,471) at 02:46:01Z | 2,055 | 1 (`collectors/ccusage.mjs`) | 0 |
| A3 `mcp:a43350bf-e298-40be-9ef4-b2302f6f1b0e` | Harbor A3: Transparent icons | 2 | 136 | "**A3 complete.** Created `public/icons/`…" (2,268) at 02:45:28Z | 1,869 | 3 (all `%TEMP%`/`_preview.html`) | 0 |
| A4 `mcp:267f9c7d-e7db-4d49-a477-4121ebf763ea` | Harbor A4: Tree view module | 11 | 314 | "## A4 report: Harbor Tree view…" (3,688) at 03:09:14Z | 2,358 | 6 (`public/tree.js`, `public/tree.css`, 4 temp) | 2 |
| A5 `mcp:28ef5954-5a5f-4d9e-b09d-8e50dd9722e5` | Harbor A5: Mobile responsive CSS | 2 | 85 | "I wrote `public/mobile.css`…" (4,799) at 02:44:42Z | 1,481 | 1 (`public/mobile.css`) | 1 |

Extra evidence per thread:

* **A4** has 2 `user_message` rows (follow-up turn), 4 `skill` tool calls, 60 `Read`, 59 `command_execution`, 101 `reasoning`. Its `updated_at` moved 03:09:22 → 03:39:22Z while I read the DB (it is still being written), so re-read it instead of hardcoding. Good stress fixture for multi-run ordering.
* **A3** proves the "changed files" pitfall: its `file_change` rows only touch `C:\Users\flsyz\AppData\Local\Temp\build-harbor-icons.mjs`, `…\verify-harbor-icons.mjs` and `public\icons\_preview.html`, yet it created `public/icons/*.svg`, `public/icons.js` and `public/icons-manifest.json` through `command_execution` Node scripts. A file list is only trustworthy if it *also* parses write indicators from command text (`git status`, script paths) or is cross-checked against disk mtime.
* **A5** wrote `public/mobile.css` and said so in the final message, 19 `file_change` rows for one file.
* All five are **1 run, 1 user turn** except A4 (2). All have `checkpoint.files: []`.
* A1's turn-limit tail, A2/A3/A5's 2-message shape and A4's follow-up are the four cases a "last AI message" rule must survive; a rule that returns the literal last assistant row shows "The model has run out of turns…" for A1 (bad) and the right thing for the other four.

---

## 4. Freebuff CLI: exact reconstruction recipe

### 4.1 Folder layout and which folders are real chats

`C:/Users/flsyz/.config/manicode/projects/<project>/chats/<chatId>/` with `chatId` = `YYYY-MM-DDTHH-MM-SS.mmmZ` (a real ISO timestamp). **21 folders today, only 13 are chats**; the other 8 are one-shot CLI invocations with only `log.jsonl`:

| Project | Chat folders with `chat-messages.json` | Log-only folders (must render as "empty session", not "no turns") |
|---|---|---|
| fdash | 6 | 4 (`02-41-47.051Z`, `02-41-50.066Z`, `03-36-02.637Z`, `03-36-05.343Z`) |
| afterflow-wt-r3-contrast | 2 | 0 |
| afterflow-wt-r3-controls | 2 | 0 |
| afterflow-wt-r4-fbreview | 2 | 0 |
| flsyz | 1 | 4 |
| orbshacker | 0 | 1 |
| **Total** | **13** | **9** (`collectors/freebuff.mjs` note said 7 at 03:05Z; it is 9 now) |

The 4 new log-only fdash folders (`03-36-02.637Z`, `03-36-05.343Z`) are **the live F1/F2 agents**. `freebuff-agents.json` lists them `status:'running'`, and their folder has exactly 3-4 log lines (`session over`, `resuming … via crash`, `Removed stale renderer library copies`), no `run-state.json`. `web_fetch`-free check: the `/api/state` agents for F1/F2 point at these folders (`18-threadid.mjs`: threadId == folder name, logged 2 ms after folder creation). **A viewer must show such a running chat as an empty/still-starting session with its prompt (from `freebuff-agents.json.task`) instead of "not found".**

### 4.2 `freebuff-agents.json` is the join key and the only effort/model source for CLI-launched chats

`C:/Users/flsyz/.agents/skills/xqc-swarm/.state/freebuff-agents.json` - `threadId` is the **chat folder name** (verified: folder `2026-12-17T03-00-12.200Z` exists 2 ms after its `log.jsonl` first line 03:00:12.202Z; C1 and C2 both resolve). Entries before the model change (C1/C2) lack `id`; newer (F1/F2) are richer. Fields used: `title`, `model` (`deepseek/deepseek-v4-flash-fast`), `modelName` (`DeepSeek V4.1 Flash Fast`), `effort` (`max`, `ultra`), `status`, `cwd`, `startedAt`, `updatedAt`, `threadId`, `sessionId`. Note C1 has `effort:"max"` while the live agent row shows `max`, and F1/F2 show `ultra` - render `effort` verbatim (`ultra` is not in the catalog's effort list, do not clamp it).

### 4.3 Model: three sources, all indirect - `chat-meta.json` never has it

* `chat-meta.json` (193 B for C1): `{"messageCount":3,"firstPrompt":"You are Freebuff agent C1 (DeepSeek V4.1 Flash Fast, max effort) in the…","messagesSize":321549,"messagesMtimeMs":1797476700305.849}`. **`firstPrompt` is truncated at 100 chars with `"..."`** - never use it as the user message (the real prompt is 1,451 chars in `chat-messages.json` and in run-state; both identical). `messagesMtimeMs` is a **float** (`.849`); `Date.parse`/`new Date(ms)` must take `Math.floor`.
* `log.jsonl` only has an opaque `fbm1.<base64>` id (`data.model` in `compaction_summary` and `resuming` lines) - same id for all models, so it cannot name the model. `collectors/freebuff.mjs:181-183` deliberately ignores it, so the log model stays null.
* **The readable model is in run-state**: `sessionState.fileContext.agentTemplates["base3-free-catalog"].displayName` = `"Buffy on DeepSeek V4.1 Flash Fast"`, with `.model` = `"fbm1.AAE…"` (same opaque id) and a `.systemPrompt` that literally says "You are running on the DeepSeek V4.1 Flash Fast model." A naive `grep '"model"'` over run-state returns **31 candidate model ids** (agentTemplates for every model: gpt-5.4, claude-opus-5, glm-5.3-flash, mimo, gemini…), so any "first model string in run-state" heuristic is wrong. Parse `JSON` and read only `agentTemplates[mainAgentState.agentType].displayName` (or `.model` mapped through the `fbm1`→name table if one is ever found).
* C1's run-state is 0.9 MB of `toolDefinitions` plus 224,950 `contextTokenCount`, `creditsUsed:0`.

### 4.4 `chat-messages.json` - display layer (canonical, ordered)

Structure: top-level **array** of messages; each `{id, variant:"user"|"ai", timestamp, content?, blocks?}`.

| Message | Shape | Example (C1) |
|---|---|---|
| `divider-…` | `variant:"ai"`, `blocks:[{type:"mode-divider", mode:"LITE"}]`, empty content | first entry |
| `user-…` | `variant:"user"`, `content:"<prompt>"` as a **plain string**, `blocks` absent | 1,451 chars |
| `ai-…` | `variant:"ai"`, `blocks:[…]`, `isComplete`, `credits:0`, `metadata:{allowInlineAds:true}`, `completionTime:"4m 25s"` | 50 blocks / 319,840 B |

`timestamp` is a **display string like `"10:00 PM"`** (local, no date). Do not parse it; the folder name is the start time, and run-state `sentAt` gives per-message ms times.

Block types in C1 (bytes are JSON length): `tool:run_terminal_command` ×23 / 256,353 B; `text:reasoning` ×13 / 35,662; `tool:write_file` ×1; `tool:read_files` ×1; `text:text` ×12 / 4,261; `mode-divider` ×1.

* **Only `type:"text" && textType:"text"` blocks are the reply.** In C1 `text` blocks total 4,261 B but the block dump showed a 13,305-char `text/reasoning` (13,522 B) and 43,096-char tool outputs; a viewer that joins "all text blocks" (reasoning first) produces the garbage Scout 01's `conversations.mjs:612` truncates. The real final answer is the **last** `text:text` block: "Updated `collectors/freebuff.mjs` (only file changed)…" (1,403 chars). A prose heuristic (letter+space ratio > 0.6) also works but is unnecessary.
* Tool block shape: `{type:"tool", toolCallId, toolName, input, agentId:"main-agent", includeToolCall:true, output:"<string>"}` - `output` is a **string**, never nested here. `outputTruncated`/`outputError` were **absent on all 21 chats / 300+ tool calls** - the CLI truncates inside `output` text (e.g. read_files prints `[Earlier output truncated]`), so a viewer cannot rely on a flag.
* **Tool semantics across all 13 chats** (`26-freebuff-tools.mjs`):

  | Tool | Calls | Change-bearing input |
  |---|---|---|
  | `run_terminal_command` | 261 | `command` (string) - may rename/delete/build; not a safe inference source |
  | `read_files` | 41 | `paths` (`string` in C1, `[{path,offset,limit}]` in afterflow) |
  | `code_search` | 33 | `pattern`, `cwd?`, `maxResults`, `flags?` |
  | `str_replace` | 15 | **`path`** + `replacements[{oldString,newString}]` |
  | `list_directory` | 7 | `path` |
  | `write_file` | 7 | **`path`** + `content` (+ optional `instructions`) |
  | `suggest_followups` | 2 | `followups[]` - answer aid, not a change |

  `write_file` output is `file: collectors\opencode.mjs\nmessage: String replace applied successfully.` (the CLI reuses the str_replace message for write_file - do not trust it). **Changed files = distinct `input.path` of `write_file` + `str_replace`**, relative to the chat's `cwd` from `freebuff-agents.json`. C1 → `collectors/freebuff.mjs`; C2 → `docs/tree-qa.md` (4 writes: write_file + 3 str_replace).
* `input.paths` is **not always a string array**: C1 sends `["collectors/freebuff.mjs", "collectors/index.mjs"]`; afterflow sends `[{"path":"src/main.cpp","offset":7300,"limit":400}]`. `collectors/freebuff.mjs` does not parse tool inputs at all today, so nothing breaks yet, but the conversation collector must normalise both.
* File sizes today: `chat-messages.json` 1,128 B … 741,426 B (largest = live F2 at 03:49Z), `run-state.json` 1.17-2.01 MB, `log.jsonl` 0.3-935 KB. `freebuff.mjs:14-17` already caps JSON at 8 MB - still safe, but a chat with several long turns will approach it; parse with `JSON.parse(fs.readFileSync(...))` only when `stat.mtimeMs` changed (cache by path+mtime).

### 4.5 `run-state.json` - the better message-time source

`sessionState.mainAgentState.messageHistory` (C1: 88 entries): `role` `user|assistant|tool`.

| role | content | timestamps |
|---|---|---|
| `user` | `[{type:"text", text}]` | **`sentAt`** ms on every user/assistant entry (C1: 14 user entries, all with `sentAt`; first is the real prompt at 03:00:18.353Z, then 13 `<system_reminder>Work in batches…` entries - filter by `<system_reminder>`/`<system>` prefix and `<conversation_summary>`) |
| `assistant` | `[{type:"reasoning"}]` \| `[{type:"tool-call"}]` \| `[{type:"text"}]` | `sentAt` on all 49 |
| `tool` | `[{type:"json", value}]`, `toolName`, `toolCallId` | **none** - pair with the preceding `assistant` `tool-call` by `toolCallId` |

* C2 exposes the failure mode: a user entry **without `sentAt`** whose text is `<system>The session ended before this response completed. Partial progress has been preserved.</system>`, and `output:{type:"error", message:"The session ended before…"}`. For terminated chats use the last `text:text` block from `chat-messages.json` (C2 still has it: "QA report written to `docs/tree-qa.md`…") and show the error banner.
* `output:{type:"lastMessage", value:[…]}` mirrors the final assistant turn. **F1's live chat has no `output` key at all** (run in progress) and F2's `run-state.json` is rewritten constantly (1.88-2.02 MB across one minute) - read it via a single `readFileSync` + `JSON.parse` in `try` and fall back to `chat-messages.json` if it throws (`ENOENT` while the CLI rewrites is possible; observed on F1 at 03:52Z).
* `lastActivityAt` (ms, C1 1797476683410 → 03:04:43.410Z) is the best "updated" value; file mtime runs ~40 s later (03:04:43 vs `messagesMtimeMs` 03:04:43.410 and file mtime 03:04:43) and `chat-meta.messagesMtimeMs` is a float.
* `lastActivityAt`, `runId`, `agentType`, `contextTokenCount`, `stepsRemaining` (`587`) give the "running / completed" strip without scanning.

### 4.6 Token usage: only 5 records exist in the whole store

`14-usage-events.mjs` - every `log.jsonl` line with `input_tokens|output_tokens`, all 5 are `axiomEvent:"compaction_summary"` / `msg:"Conversation summary completed"`:

| Chat | ts | input | cached | output | summary_tokens |
|---|---|---|---|---|---|
| fdash `2026-12-17T02-41-52.856Z` | 02:47:43.367Z | 220,064 | 219,520 | 1,196 | 1,498 |
| fdash `2026-12-17T02-41-52.862Z` | 02:45:49.105Z | 172,461 | 171,776 | 1,704 | 2,061 |
| fdash C1 `03-00-12.200Z` | 03:05:00.295Z | 225,480 | 224,896 | 1,757 | 2,074 |
| fdash C2 `03-00-14.460Z` | 03:06:37.823Z | 280,051 | 270,592 | 4,659 | 5,073 |
| flsyz `2026-11-26T03-40-43.884Z` | 11-26T03:44:31.227Z | 74,092 | 72,960 | 1,487 | 1,829 |

`data.model` on these lines is `fbm1.…` (opaque). Real usage per turn is **not logged**; `freebuff.mjs:185-200` estimates input from `Start agent … contextTokenCount`, which is why `/api/state` freebuff total (982,951 at 03:22Z) exceeds the 5 exact events. Charts (scout-04 G4) must date each of the 5 events by its own `timestamp` and label "summary calls only". No cost/credits: every `credits:0`, `creditsUsed:0`.

### 4.7 Fixture verification: C1 and C2

| | C1 `fdash/chats/2026-12-17T03-00-12.200Z` | C2 `fdash/chats/2026-12-17T03-00-14.460Z` |
|---|---|---|
| Title (`chat-title.txt`) | `Local Freebuff Collector Update` | `Harbor Upgrade QA Report` |
| Entries | 3 (divider, user, ai) | 3 |
| User prompt | 1,451 chars (verbatim in run-state) | 1,423 chars |
| Last ai blocks | 50 | 84 |
| Tool calls | 25 (`run_terminal_command` 23, `read_files` 1, `write_file` 1) | 51 (`run_terminal_command` 34, `read_files` 7, `code_search` 6, `str_replace` 3, `write_file` 1) |
| Final answer | "Updated `collectors/freebuff.mjs` (only file changed) to read real local Freebuff CLI chat data…" (1,403 chars) | "QA report written to `docs/tree-qa.md` with `file:line` references…" (204 chars) |
| Changed files | `collectors/freebuff.mjs` | `docs/tree-qa.md` |
| run-state | `output.type:"lastMessage"`, 88 msgs, `lastActivityAt` 03:04:43.410Z | `output.type:"error"` (session ended), 67 msgs, lastActivityAt 03:09:23.580Z |
| Usage | 1 summary event (227,237 t) | 1 summary event (284,710 t) |
| Model | `agentTemplates` displayName "Buffy on DeepSeek V4.1 Flash Fast"; `freebuff-agents.json` `deepseek/deepseek-v4-flash-fast` / `max` | same |

Both match `freebuff-agents.json` titles and `startedAt` (03:00:11.460Z). C1/C2 entries have no `id` in that file → `agentId` falls back to `sessionId`/`threadId` (`server.mjs:449`), so the C1 agent id is `freebuff:2026-12-17T03-00-12.200Z` (not `c1-freebuff-usage`) - a conversation view keyed by agent id must join on `threadId`, not `id`.

---

## 5. Recommended unified message model (for whoever writes `conversations.mjs`)

One shape for both providers, built only from the sources above:

```ts
type Conv = {
  id: string;                 // 'deepai:<threadId>' | 'freebuff:<project>/<chatId>'
  provider: 'deepai' | 'freebuff';
  title: string;              // threads.title | chat-title.txt
  cwd: string;                // project.workspace_root | freebuff-agents.cwd
  model: string | null;       // provider_sessions.model (parsed) | agentTemplates.displayName suffix
  modelLabel: string;         // 'DeepSeek V4.1 Flash 1017' | 'DeepSeek V4.1 Flash Fast'
  effort: string | null;      // modelSelection.options[0].value | freebuff-agents.effort
  status: 'running'|'completed'|'failed'|'archived';
  startedAt: string; updatedAt: string;   // ISO, from created_at/lastActivityAt
  lastMessage: { text: string; at: string; truncated: boolean } | null; // rules in 2.2/4.3
  changedFiles: string[];     // 2.3 / 4.4, deduped, scratch filtered
  counts: { userTurns, assistantMessages, toolCalls, reasoningItems };
  tokens?: { exact: number; estimated: number }; // summary events | pi/dsh per-thread
};
type Msg = { seq: number; role: 'user'|'assistant'|'reasoning'|'tool'; at: string;
             text?: string; tool?: { name, input, output, outputTruncated } };
```

## 6. Findings table (severity = impact on the requested chat viewer)

| # | Severity | Location | Finding | Fix |
|---|---|---|---|---|
| 1 | high | `deepai.mjs:142-168` + DB | Nothing in Harbor serves conversation text; `/api/state` exposes only session titles and 50 thread rows with `tokens:0`. `/api/conversations` → 404 on the running server. | New read-only collector/endpoint (§5) reading `messages` + `turn_items` + `provider_sessions`. Keep `/api/state` lean. |
| 2 | high | DB `projection_messages` vs `turn_items` | Prose and trace live in two tables; messages have no tool/reasoning rows (A1: 24 vs 201). A1/A4 show one assistant bubble per step, A2/A3/A5 only a final bubble. | Merge by `createdAt`/`ordinal` per run; render `reasoning`/`command_execution`/`dynamic_tool`/`file_change`/`file_search` from turn items, bubbles from messages. |
| 3 | high | A1 last message | Literal last assistant row = "The model has run out of turns. Message "continue" to keep going." (65 chars) — the answer is the 22nd bubble. | Skip turn-limit/empty texts; prefer `turn_items.assistant_message` and longest trailing text; surface the turn-limit as a banner. |
| 4 | high | `turn_items.file_change` | `newStr` is the full new file (≤20,953 B); no diff field; A1 has 31 rows for 5 files; A3's real files are not in `file_change` at all. | Distinct `fileName`, `status`, filter scratch paths, never ship `newStr`; treat as "writes" not "files changed". |
| 5 | high | `collectors/freebuff.mjs:181-183` | Freebuff model is `unknown` for 11 chats; chat-meta has no model; log only has `fbm1.…`; the model is only in `run-state.sessionState.fileContext.agentTemplates[agentType].displayName`. | Read that field; fall back to `freebuff-agents.model`. Never "first `model` string in run-state" (31 decoys). |
| 6 | high | Freebuff live agents (F1/F2) | Running agents point at chat folders with **only `log.jsonl`** (no messages/run-state). Viewer would say "chat not found". | Render an empty "session starting" state with the prompt from `freebuff-agents.task`; poll; switch to messages when the files appear. |
| 7 | medium | `server.mjs:417-437`, `tree.js:1318` | Agent rows carry no `lastMessage` (0/23) and `updatedAt` only on 5 history rows → Tree shows "Waiting for output…" forever. | Populate `lastMessage` + `updatedAt` from §2.2/§4.3 in `deepAiAgents`/`freebuffAgents`. |
| 8 | medium | DeepAI user text | `messages.text` is the raw runtime prompt incl. `<deepai_code_instructions>` (A1 1,754 chars; DSH adds 16 KB of system-reminder user turns). | Extract `<user_request>`; never render the wrapper. |
| 9 | medium | `deepai.mjs:93-100` `threadKeyOf` | Regex expects `run:thread:` plus `[^:%]+`; real ids are percent-encoded twice (`mcp%253A…`), so thread→pi session binding returns `null` (`historyId:null` on all 150 thread rows). | Decode twice, then `run:thread:((?:mcp:)?<uuid>):ordinal:(\d+)`; or use the transcript UUID prefix in `nativeItemRef.nativeId`. |
| 10 | medium | A4 / multi-run threads | A4 has 2 user turns + 1 checkpoint; A1-A5 each have 1 run today but resumed threads repeat `assistant:0..N` node ids. | Group by `run_id`; never key messages by `nodeId` suffix across runs. |
| 11 | medium | `chat-meta.json` | `firstPrompt` truncated at 100 chars + `...`; `messagesMtimeMs` is a float. | Use `chat-messages.json` user `content`; `Math.floor(mtime)`. |
| 12 | medium | `chat-messages.json` blocks | Answer = last `text`+`textType:"text"`; reasoning can be 13 KB and tool output 43 KB; no truncation flag; `timestamp` is `"10:00 PM"`. | Filter `textType==='text'`, take last; use folder name + run-state `sentAt` for times. |
| 13 | medium | Freebuff `read_files` / `write_file` / `str_replace` | `input.paths` is sometimes `string[]`, sometimes `[{path,offset,limit}]`; write_file output lies ("String replace applied successfully"); changed files = distinct `path` of write_file+str_replace. | Normalise both shapes; derive changed files from inputs only. |
| 14 | medium | `data/agent-history.json` vs `freebuff-agents.json` | A1-A5 have `status:'completed'` in history, C1/C2 in freebuff-agents; ids differ (`freebuff:c1-…` vs `freebuff:<threadId>`). | Join conversations by `threadId`, and let history only fill `status`. |
| 15 | medium | Freebuff token coverage | Only 5 usage records in 21 chats, all compaction summaries; per-turn usage unlogged. | Per-event dates (scout-04 G4) + "summary calls only" label. |
| 16 | low | DSH transcript | 106 files, 327.8 MB uncompressed; one active file grew 2,151 B/s during a 20 s window; `node:zlib` only (`zstd.exe` absent). | Stream + cap for token attribution; never re-read per poll. |
| 17 | low | pi transcript | 89.9 MB file, 41 lines > 1 MB (max 3.40 MB), 1,932 lines; parse 121 ms. | Skip lines > 256 KB for listing; slice tool outputs in the server. |
| 18 | low | DB `dynamic_tool.output` | Nested `[{type:'content',content:{type:'text',text}}]` while `command_execution.output` is a string. | Flatten, cap at ~8-16 KB per item, flag truncation. |
| 19 | low | log-only folders | 9 folders exist with only `log.jsonl` (fdash 4, flsyz 4, orbshacker 1) — all bare CLI launches (`Removed stale renderer library copies`, `fingerprint`). | Show as "empty session" with creation time, or hide behind a toggle; never as an error. |
| 20 | low | `chat-messages.json` size | Largest 741 KB and growing for live chats; `freebuff.mjs:14-17` caps at 8 MB. | Cache by `mtimeMs`; strip tool outputs when the client asks for "summary only". |

## 7. What NOT to do (guessing traps verified here)

* Do **not** use `chat-meta.firstPrompt` as the user message (truncated).
* Do **not** grep run-state for `"model"` (31 decoys) or use the `fbm1.…` id as a model name.
* Do **not** parse `chat-messages.timestamp` (`"10:00 PM"`).
* Do **not** show `file_change.newStr` or claim "files changed" from `file_change` alone (A3).
* Do **not** use the literal last assistant row (A1).
* Do **not** join threads to transcripts with `run:thread:` regexes that stop at the first `:` (`mcp:` ids) — decode twice or use `nativeItemRef`.
* Do **not** read any `projection_*` table: all are empty legacy.

## 8. Suggested order for the fixer

1. Add `lastMessage`/`updatedAt` to `deepAiAgents` (`server.mjs:417`) and `freebuffAgents` (`server.mjs:451`) from the fixtures above - smallest change, immediately fixes the Tree's "Waiting for output…" and the "last AI message" requirement.
2. New conversation collector: DeepAI = `messages` + `turn_items` + `provider_sessions`; Freebuff = `chat-messages` blocks + `run-state` `sentAt` + `agentTemplates.displayName` + `write_file/str_replace` paths.
3. Handle the 4 no-message cases (A1 turn limit, A2/A3/A5 single bubble, F1/F2 log-only, C2 session-ended error) before polishing.
4. Only then add per-thread token attribution from DSH (`nativeItemRef` UUID → `session.v4.jsonl.zstd`), reusing the existing warm-cache pattern in `deepai-usage.mjs`.

---

### Final summary

* DeepAI history = `orchestration_v2_projection_messages.payload_json.text` (prose) + `orchestration_v2_projection_turn_items` (reasoning/tools/file writes, order by `ordinal`); model/effort from `provider_sessions.model` + thread `modelSelection`; links via `t3-thread://v1/<id>`.
* Freebuff history = last `text`+`textType:'text'` block of `chat-messages.json`; times from run-state `sentAt`/`lastActivityAt`; model from `agentTemplates[agentType].displayName`; changed files from `write_file`/`str_replace` `input.path`; threadId == folder name.
* Traps: A1 last reply is a turn-limit notice, A3's real files are invisible to `file_change`, F1/F2 running chats have only logs, `chat-meta.firstPrompt` is truncated, only 5 Freebuff usage records exist store-wide.
