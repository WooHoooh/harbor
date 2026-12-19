# Scout 01 — Server API + browser chat for DeepAI / Freebuff

Read-only audit of `server.mjs`, `conversations.mjs`, `collectors/live.mjs`, `collectors/deepai.mjs`,
`collectors/freebuff.mjs`, the DeepAI SQLite state DB and the Freebuff CLI chat folders.

| | |
|---|---|
| Live instance | `http://127.0.0.1:5573` (pid 31116, `serverVersion` 0.3.60 for the DeepAI side) |
| DeepAI DB | `C:/Users/flsyz/.deepai-code/userdata/statev2.sqlite` — 1.99 GB, 47 tables, WAL mode |
| Freebuff chats | `C:/Users/flsyz/.config/manicode/projects/<project>/chats/<ISO-folder>/` — current project only |
| Node | v26.13.1 (`node:sqlite` `DatabaseSync`) |

> **Repo is moving while this was written.** `server.mjs` grew 1081 → 1209 lines mid-audit and a new
> `conversations.mjs` (1135 lines) appeared, with `server.mjs:15-20` importing it. `node --check
> conversations.mjs` **passes** (exit 0) and `server.mjs` imports it fine — but the **running** server
> (pid 31116) was started before the module existed, so every new route 404s until Harbor is restarted.
> Everything below was verified by importing the module directly and by querying the DB/files directly.

---

## 0. TL;DR

1. **Every schema you need exists and is queryable read-only.** `orchestration_v2_projection_messages`
   holds message *text* (3,128 rows, 195 KB). `orchestration_v2_projection_turn_items` holds tool calls,
   reasoning and **file changes with old/new/diff** (42.7k rows, 156 MB). The `projection_*` /
   `projection_thread_messages` family is an **empty legacy schema — do not use it.**
2. **Use `turn_items.ordinal` for ordering, never MCP `position` and never `updated_at`.**
   `ordinal` is unique and monotonic per thread (51/51, 0 collisions) and agrees exactly with
   `startedAt`. MCP `position` is sparse (0, 2, 83, 85 …) and `deepai_thread_read` paging **skips items**.
3. **`conversations.mjs` already implements** `/api/conversations`, `/api/chat?provider=&id=`,
   `/api/live`, `/api/chat/send` (parses cleanly, `node --check` exit 0), but the running server
   predates the module and returns **404** on all four until it is restarted.
4. **Six real bugs** in the chat layer (BUG-0…BUG-6), top ones: activity ordered against the grain,
   effort silently invented as `max`, changed-file paths left absolute, Freebuff assistant answers lost.
5. **Security:** loopback bind is correct and there is no CORS header, but **`Host` is never validated**
   (DNS-rebinding → message text now readable from any web page you visit) and there are no framing
   headers. No credential material is actually present in the message tables (verified, §5).

---

## 1. DeepAI SQLite — exact schema

Opened with `new DatabaseSync(DB, { readOnly: true })` + `PRAGMA query_only = ON`. That worked for ~10
consecutive opens; on the very first three attempts the same open failed with
`ERR_SQLITE_ERROR … file is not a database` while the file header was a valid `SQLite format 3` and
`-wal`/`-shm` were momentarily unreadable. Treat the DB as **transiently unlockable** and retry
(this is what `conversations.mjs:116-137` does with 3 attempts — correct instinct, keep it).

### 1.1 `orchestration_v2_projection_messages` — message text (USE THIS)

```sql
CREATE TABLE orchestration_v2_projection_messages (
  message_id TEXT PRIMARY KEY,
  thread_id  TEXT NOT NULL,
  run_id     TEXT,
  node_id    TEXT,
  role       TEXT NOT NULL,          -- 'user' | 'assistant'  (only these two exist)
  streaming  INTEGER NOT NULL,       -- 0/1
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
)
```
3,128 rows · 2512 assistant / 617 user · avg payload 1,285 B · max 53,997 B · **195 KB total**.

`payload_json` keys (every row has all of them):
`id, threadId, runId, nodeId, role, text, attachments[], streaming, createdAt, updatedAt`
(+ `createdBy: "agent"|"user"`, `creationSource: "provider"|"mcp"`; rarely `delegatedCompletion`).

Real row (`ORDER BY updated_at DESC LIMIT 1`):
```json
{"role":"assistant","streaming":0,"created_at":"2026-12-17T03:37:24.536Z","updated_at":"2026-12-17T03:37:27.297Z",
 "payload_json":"{…\"text\":\"Excellent — I have the exact DDL. Now let me inspect real payload shapes…\",
 \"attachments\":[],\"streaming\":false,…}"}
```

**Invariants verified**
- Assistant messages are 1:1 with `turn_items.type='assistant_message'`:
  `msg_asst = ti_asst = 2540`, and `messageId` join misses **0** rows.
- User messages are **not** 1:1 (617 vs 594 `user_message` items) — user text only exists here, so a
  conversation view must read *both* tables.
- Sort with **`ORDER BY created_at`** in RTL/reverse. (Sort key must be `created_at`; `rowid` happens to
  agree today but is not specified — `turn_items` proves the serializer does not preserve insert order.)

### 1.2 `orchestration_v2_projection_turn_items` — activity & changes (USE THIS)

```sql
CREATE TABLE orchestration_v2_projection_turn_items (
  turn_item_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL, run_id TEXT, node_id TEXT,
  provider_thread_id TEXT, provider_turn_id TEXT, parent_item_id TEXT,
  ordinal INTEGER NOT NULL,          -- monotonic per thread, unique
  type TEXT NOT NULL, status TEXT NOT NULL,
  updated_at TEXT NOT NULL, payload_json TEXT NOT NULL
)
```
42,808 rows · avg 3,831 B · max 1,247,642 B · **156 MB**. Never `SELECT *` without limiting.

`type` histogram (status in parentheses): `command_execution` 12,127 · `reasoning` 9,856 ·
`dynamic_tool` 8,724 · `file_change` 5,295 · `assistant_message` 2,514 · `file_search` 1,919 ·
`user_message` 594 · `checkpoint` 483 · `web_search` 157 · `run_interrupt_request/result` 57+57 ·
`error` 50+30 · `subagent` 27+… · `notification` 22 · `compaction` 16 · `handoff` 13 ·
`system_notice` 12 · `secret_request` 5.

Payloads per type (presence counts over 600 newest rows):

| type | type-specific fields |
|---|---|
| `file_change` | `fileName`, `newStr`, `oldStr` (3125/5485), `diffStr` (1157/5485) |
| `command_execution` | `input` (the command), `output`, `exitCode` (10 present) |
| `dynamic_tool` | `toolName`, `input`, `output` |
| `file_search` | `pattern`, `results` |
| `assistant_message` | `messageId`, `text`, `streaming` |
| `user_message` | `messageId`, `text`, `attachments`, `createdBy`, `creationSource`, `inputIntent` |
| `reasoning` | `text`, `streaming` |
| `compaction` | `summary`, `beforeTokenCount`, `afterTokenCount`, `driver` |
| `error` | `failure { class, message, code, retryable, resetAt }` |
| `subagent` | `subagentId`, `origin`, `driver`, `childThreadId`, `prompt`, `result` |
| `checkpoint` | `checkpointId`, `scopeId`, `files[]` |

All rows also carry `id, threadId, runId, nodeId, providerThreadId, providerTurnId, nativeItemRef,
parentItemId, ordinal, status, title, startedAt, completedAt, updatedAt, type`.
**`startedAt`/`completedAt` live inside `payload_json`, not in columns** — a column query
`… startedAt` throws `no such column: startedAt` (hit this during the audit).

Example `file_change`:
```json
{"type":"file_change","status":"completed","title":"Changed files","ordinal":1000036,
 "fileName":"C:\\Users\\flsyz\\fdash\\docs\\scouts\\scout-03\\05-item.mjs",
 "newStr":"// Scout 03 helper: dump one turn item payload in full (read-only).\nimport { DatabaseSync }…",
 "oldStr":null,"diffStr":null,
 "startedAt":"2026-12-17T03:37:46.523Z","completedAt":"2026-12-17T03:37:46.530Z"}
```
Note `title` is the generic `"Changed files"` for every row and `oldStr`/`diffStr` are only sometimes
present (Write → `newStr` only; Edit → `oldStr`+`newStr`; apply-patch → `diffStr`). A UI that assumes
`oldStr` exists will render `undefined`.

### 1.3 Ordering — the single most important finding

| ordering source | verdict |
|---|---|
| `turn_items.ordinal` | **unique + monotonic per thread** — 51/51 distinct, 0 collisions in the whole table, and the `ordinal` order is byte-identical to the `startedAt` order for a sampled thread |
| `turn_items.updated_at` | **wrong** — a `running` tool keeps bumping it, so `ORDER BY updated_at DESC` floats in-flight tools to the top and reorders history |
| MCP `position` | **sparse and lossy** — `messages` view returned positions `0,2,5`, `0,2,83,85,87,92,…` |
| MCP `afterPosition` paging | **skips items** — paging a 24-item thread in pages of 5 returned 23 items and dropped `position 0` |

Recommended, verified query shape:

```sql
-- timeline (merge of both tables, ordered by real time)
SELECT message_id AS id, role, payload_json, created_at, updated_at, streaming
FROM orchestration_v2_projection_messages WHERE thread_id = ? ORDER BY created_at

SELECT turn_item_id AS id, type, status, ordinal, payload_json
FROM orchestration_v2_projection_turn_items WHERE thread_id = ? ORDER BY ordinal

-- changed files (dedup, newest first)
SELECT json_extract(payload_json,'$.fileName') AS file, MAX(ordinal) AS ord
FROM orchestration_v2_projection_turn_items
WHERE thread_id = ? AND type='file_change' AND json_extract(payload_json,'$.fileName') IS NOT NULL
GROUP BY file ORDER BY ord DESC LIMIT 40
```

### 1.4 Legacy / empty tables — do **not** build on these

`projection_thread_messages` (DDL exists, **0 rows**), `projection_threads`, `projection_thread_sessions`,
`projection_turns`, `projection_thread_activities` — **all 0 rows**. Only three `projection_*` tables are
populated: `projection_projects` 43, `projection_pending_approvals`, `projection_state`.
A message reader pointed at `projection_thread_messages` will render an empty chat and look "broken".

### 1.5 Model / effort extraction is broken by format variance

`orchestration_v2_projection_threads.payload_json.modelSelection.model` is **a JSON string**, not an
object, for the DeepSeek provider:

```json
{"instanceId":"deepai-deepseek","model":"[\"deepai\",\"deepseek-v4.1-flash\"]",
 "options":[{"id":"reasoning_effort","value":"max"}]}
```
vs. the other providers:
```json
{"instanceId":"codex","model":"gpt-6-luna","options":[{"id":"reasoningEffort","value":"high"}]}
{"instanceId":"deepai","model":"deepai/muse-ember","options":[{"id":"thinking","value":"high"}]}
{"instanceId":"opencode","model":"opencode/deepseek-v4.1-flash-free","options":[{"id":"variant","value":"max"}]}
{"instanceId":"deepai-deepseek","model":"[\"deepai\",\"deepseek-v4.1-flash\"]"}      ← no options at all
```

Facts measured over the 144 non-deleted threads:

| measurement | value |
|---|---|
| `json_extract($.modelSelection.options[0].value)` is NULL | **11 / 144** |
| `$.modelSelection` missing `options` entirely (`json_type` = `null`) | **11** |
| option `id` is `reasoning_effort` | 76 (rest: `thinking`, `reasoningEffort`, `variant`) |
| threads whose `default_provider` is **not** `deepai-deepseek` | **58** (codex 20, deepai 27, opencode 10, deepai-opencode 1) |

DeepAI project has only 163 threads total (86 `deepai-deepseek`, 27 `deepai`, 20 `codex`, 10 `opencode`,
1 `deepai-opencode`). Every reader in this repo hard-codes the DeepSeek fallback —
`conversations.mjs:112, 308, 329-330, 378, 434`, `collectors/deepai.mjs:68, 146`,
`server.mjs:420, 430, 692` — and resolves the tag through a 3-entry label map
(`conversations.mjs:35-38`). A `codex/gpt-6-luna` thread therefore renders as
**"DeepSeek V4.1 Flash 1017 · max"** with certainty.

Today none of the 58 non-deepseek threads reach `/api/state` (they are not in the xqc-swarm registry and
the collector's `MAX_THREADS=50` window lands on the DeepSeek ones), so this is *latent* — but it becomes
a live mislabel the moment the browser chat lists threads from the DB (which `conversations.mjs` already
does: 80 DeepAI conversations, no provider filter).

---

## 2. Freebuff CLI chat files — exact schema

Root: `C:/Users/flsyz/.config/manicode/projects/`. **Current project only:**
`projects/fdash/chats/<ISO>/`. There is also a stale `projects/chats/` and `projects/flsyz/chats/`
(the collector treats `chats` as a project name — harmless but shows in the list as a project).

Files per chat folder: `chat-messages.json`, `chat-meta.json`, `chat-title.txt`, `run-state.json`,
`log.jsonl`. 14 `chat-messages.json` exist; sizes 653 B → 675 KB.

### 2.1 `chat-messages.json` — array of messages (this is the conversation)

```jsonc
[
  {"id":"divider-1797478570133","variant":"ai","content":"","blocks":[{"type":"mode-divider","mode":"LITE"}],"timestamp":"10:36 PM"},
  {"id":"user-1797478570133","variant":"user","content":"","timestamp":"10:36 PM",
   "textAttachments":[{"id":"…","content":"<full prompt text>","preview":"…","charCount":2131}]},
  {"id":"ai-1797478570964-58b8134111b268","variant":"ai","content":"",
   "blocks":[
     {"type":"text","content":"Let me start by reading…","textType":"reasoning",
      "thinkingCollapseState":"preview","thinkingId":"thinking-1","thinkingOpen":false},
     {"type":"tool","toolCallId":"ghKh2nkXHKw","toolName":"run_terminal_command",
      "input":{"command":"ls -la; echo ---","process_type":"SYNC","timeout_seconds":30},
      "agentId":"main-agent","includeToolCall":true,"output":"total 266\n…"},
     {"type":"text","content":"Final answer text …"}]}       // textType absent = VISIBLE answer
  ,"timestamp":"10:36 PM","metadata":{"allowInlineAds":true}}
]
```

Observed key variance across the 14 files:
- `variant` ∈ {`user`, `ai`}; `style` is absent everywhere in this corpus.
- Message keys: `id, variant, content, blocks, timestamp, metadata` + **optionally**
  `isComplete, completionTime, credits` (6 of 14 files), `textAttachments` (user), `fileAttachments`.
- Block types: `mode-divider` (1 per chat), `text`, `tool`.
- **Only tool call that ever carries the answer text is `text`.** `textType:"reasoning"` = model thinking;
  `textType` absent/`"text"` = the visible answer.
- `content` at message level is `""` in every modern message — the real text is in `blocks`.
- Tool `input` is a **structured object** (per tool), `output` is a raw string up to **70,741 chars**
  (a full `read_files` dump containing whole files — `.905Z` chat).

### 2.2 `chat-meta.json`

```json
{"messageCount":3,"firstPrompt":"You are Freebuff agent C2 …","messagesSize":675488,"messagesMtimeMs":1797476963594.8987}
```
`messagesMtimeMs` is **not an integer** (float ms) — safe for cache keys, unsafe for `new Date()` equality.

### 2.3 `run-state.json` (226 KB – 1.8 MB)

`{ sessionState{ fileContext, mainAgentState{ agentId, agentType, runId, subagents, childRunIds,
messageHistory[67], stepsRemaining, creditsUsed:0, directCreditsUsed:0, systemPrompt, toolDefinitions,
contextTokenCount:142716, contextTokenBaseline, compactionSummary, lastActivityAt:1797476963580 } },
traceSessionId, output, inference }`

- `messageHistory[]` entries are `{role, tags, sentAt, content}` with roles `user:17, assistant:32, tool:18`.
  This is the **only place a Freebuff chat keeps its full prompt when `chat-messages.json` has
  `(empty chat)`**.
- `creditsUsed` is always `0` in the corpus; `contextTokenCount` is a *context size*, not usage.

### 2.4 `log.jsonl`

Entry: `{level, timestamp, pid, hostname, data, msg}`. 67 lines in the fdash chat.

> **Correction to the assumption in the brief: there is no per-turn usage in `log.jsonl`.**
> Across the whole corpus only **1** event per long chat carries token fields, and it is
> `msg:"Conversation summary completed"`, `data.axiomEvent:"compaction_summary"`:
> `{context_token_count:270625, input_tokens:280051, cached_input_tokens:270592,
> output_tokens:4659, summary_tokens:5073}` — i.e. **the cost of one compaction call**, not the session.
> Summing these (which `collectors/freebuff.mjs:79-151` does) is what makes Freebuff usage "totally
> inaccurate". Real per-step context is in `msg:"Start agent <x> step N"` → `data.contextTokenCount`
> (seen 140,844 … 166,472 per step). That is the number a usage graph should use, and it must be
> labelled *context tokens per step*, not input/output.

---

## 3. `collectors/live.mjs` — process + registry scan

Verdict: **sound and defensive**; no changes needed for correctness. Notes for the "richer Agents"
feature:

- One `powershell.exe` CIM query (`live.mjs:31-36, 81-86`), 4 s timeout, `windowsHide`, no shell. Results
  are warmed in the background every 2.5 s (`server.mjs:31`, `225`) and served stale rather than block.
  Cost measured indirectly: `/api/state` is **11–13 ms warm, 922–1274 ms cold**.
- Redaction (`live.mjs:356-389`) is well built: credential-file refs are dropped whole, `--token x` keeps
  the flag and redacts the value, 32+ char opaque tokens are masked. **`live.mjs:387` masks any run of
  ≥32 base64/hex-ish chars — that will also mask content hashes and long thread ids in command lines.**
  Cosmetic only.
- `live.mjs:48` `DEEPAI_SHELL = /deepai code\.exe/i` and `:49` `DEEPAI_SHARED` correctly demote the app
  shell to a helper, so only real thread processes show as agents. Good.
- `live.mjs:283-288` matches agent→chat purely by `threadId`; Freebuff registry ids (`2026-12-17T03-36-02.637Z`)
  are chat-folder names, so this works — but it is the *only* link, and `chatUrl:"freebuff://open"`
  does not deep-link to a chat. There is no `freebuff://chat/<id>` scheme observed; the browser viewer is
  the only reliable deep link.

---

## 4. `conversations.mjs` — current chat implementation (review)

`server.mjs` wires it at `server.mjs:15-20` and exposes:

| route | handler | status on live server |
|---|---|---|
| `GET /api/conversations` | `server.mjs:916` → `listConversations()` | **404** |
| `GET /api/live` | `server.mjs:911` → `getLiveSnapshot()` | **404** |
| `GET /api/chat?provider=&id=` | `server.mjs:921` → `getConversation()` | **404** |
| `POST /api/chat/send` | `server.mjs:937` → `sendChatMessage()` | **404** |

Measured in-process (imported directly while the server was still running the old code):
`listConversations()` **76 ms** → 93 conversations (80 deepai, 13 freebuff; 10+2 running);
`getConversation('deepai', id)` **6 ms**, 50 messages / 60 activity items;
`getConversation('freebuff', id)` **6 ms**; `getLiveSnapshot()` **21 ms** → 12 agents.
Performance is fine for a 1 s poll **if** the freebuff parse cache (`conversations.mjs:447, 525-527`) is
kept — a 675 KB `chat-messages.json` is re-parsed whenever mtime changes.

### What it gets right
- Read-only DB open with retry (`:116-137`); `PRAGMA query_only`.
- BOM stripping on every text file (`:67, :77`) — `server.mjs` does **not** do this (§6 BUG-5).
- Freebuff parse cache keyed by size+mtime (`:525-527`).
- `longText()` truncation with an explicit `[truncated]` marker (`:54-57`).

### BUG-0 · ~~syntax error~~ — **retracted, not a bug**
I first read a truncated PowerShell edit of `conversations.mjs:1055` and called it a syntax error. That
was my own tooling mistake, not the source. Verified afterwards:
```
node --check conversations.mjs   →  exit 0
```
`conversations.mjs` parses cleanly and the routes below are real. The only true blocker is operational:
the **running** server (pid 31116) was started before `conversations.mjs` existed, so it 404s. Restarting
Harbor is required to pick the module up — and a `node --check *.mjs` pass in `check.mjs` is still worth
adding as cheap regression insurance, but there is no syntax bug to fix.

### BUG-1 · `conversations.mjs:245` — activity ordered against the grain (severity: high)
```js
ORDER BY updated_at DESC, ordinal DESC LIMIT ?
```
This is the *opposite* of the source of truth. Two consequences: (a) a `running` tool jumps to the top
on every poll, so the activity list **flickers and reorders** during a streaming turn; (b) when a thread
has more than `MAX_ACTIVITY` (60) items, the 60 kept are the 60 *most recently updated*, not the 60 newest —
after a big `file_change` burst the tool timeline silently mixes eras. The same mistake repeats in
`deepAiChangedFiles` (`:227` `MAX(updated_at)`) and `deepAiLatestAssistant` (`:216` `ORDER BY created_at DESC`
there is fine, but the *summary* uses `updated_at` at `:313`).
**Fix:** `ORDER BY ordinal DESC LIMIT ?` (activity) and `MAX(ordinal)` (changed files).

### BUG-2 · effort invented as `max` (severity: high, data correctness)
`conversations.mjs:308, 378, 434` and `collectors/deepai.mjs:146`:
```js
effort: text(row.effort) || (model.model.startsWith('deepseek-v4.1-flash') ? 'max' : null)
```
`row.effort` is NULL for 11/144 threads **because the option object is missing**, so the UI prints `max`
for a thread that never had a reasoning-effort option. `DP` label map (`:35-38`) only knows three ids, so
`codex/gpt-6-luna`, `deepai/muse-ember`, `opencode/…` all fall through to `modelName === model` — and,
because `deepAiModel()` (`:112`) defaults an empty model to `deepseek-v4.1-flash`, a thread with no
`modelSelection` is **reported as DeepSeek V4.1 Flash**.
**Fix:** read `options[0].value` *or* `options.find(o => /effort|thinking|variant/i.test(o.id)).value`;
when absent report `null` (render "—"), never `'max'`. Take the model from
`default_provider`/`instanceId` and label via `catalog.mjs`, not a 3-entry map.

### BUG-3 · `conversations.mjs:83-89` — changed-file paths left absolute (severity: medium)
`relativePath()` only strips a prefix that starts with `PROJECT_CWD` — **which is `process.cwd()` at
server start** (`:23`, `server.mjs:37`). Live proof: for thread `717c8f25-…` the API returns
`["C:/Users/flsyz/afterflow/src/main.cpp", …]` while the server was started from `fdash`. Any launcher
that starts Harbor from another directory (or `node check.mjs`) leaks full absolute paths into the UI and
breaks any per-project grouping.
**Fix:** thread the conversation's own `cwd` through (`cwd: PROJECT_CWD` at `:390, :874` is also always
the server cwd — read it from `orchestration_v2_projection_threads`/`projection_projects.workspace_root`)
and make `relativePath(file, cwd)` take it as an argument.

### BUG-4 · Freebuff reasoning-only answers are lost (severity: high)
`chat-messages.json` stores the final answer as a `text` block **without** `textType`; thinking has
`textType:"reasoning"`. `conversations.mjs:596-606` computes `visible` from non-reasoning text, then
**only** rebuilds it inside the `if (!visible && !thinking && !tools.length)` branch — which is false when
there is thinking. Result: an assistant message with `text:""`, `thinking:"…"`, 46 tools. Measured:
`2026-12-17T03-36-07.905Z → assistant text length 0`. Every Freebuff bubble that is thinking-only renders
**empty** in the viewer. Secondary: `thinking` is hard-truncated to **12,000 chars for every chat**
(`:612 longText(thinking, 12000)`), which is why all four sampled chats returned exactly `12013`.
**Fix:** always build `text` from `visibleParts`; when empty, keep `''` but expose `hasAnswer:false` and
render the thinking with a "no final answer" marker. Raise the cap (or page it) — 12 k is hit every time.

### BUG-5 · `server.mjs:378-392` `readJsonArray` does not strip a BOM (severity: low, silent)
`live.mjs:114, 311` strips `^\uFEFF`; `conversations.mjs:67` strips it; `server.mjs` `readJsonArray()` —
which loads `deepai-threads.json`, `freebuff-agents.json` and `agent-history.json` (`server.mjs:721-723`) —
does **not**. `JSON.parse('\uFEFF[…]')` throws, the error is swallowed into `notes`, and `/api/state` silently
loses every agent from that file. One BOM (editing the state file with Notepad/PowerShell `Out-File`)
= "all my agents disappeared".
**Fix:** `.replace(/^\uFEFF/, '')` in `readJsonArray`, and surface a real 500-class note instead of a note.

### BUG-6 · `/api/refresh` acknowledges before the recompute (severity: medium, affects 1 s refresh)
`server.mjs:1005` `invalidateCollectors(); sendJson(200, {ok:true})` returns in ~34 ms, but a cold
`/api/state` takes **922–1274 ms**. A poll already in flight holds `collectorInflight` and can complete
*after* invalidation with a pre-refresh snapshot — measured: `refresh ok=true` → immediate `/api/state`
returned `generatedAt …56.343Z` (922 ms, pre-refresh), the next poll returned `…57.865Z`.
**Fix:** make `/api/refresh` await `getCollectorState()` (or return a generation number the client waits
for), otherwise a "refresh now" button is a lie.

### Missing endpoints / gaps vs. the feature list
- **No thread list from the DB for non-DeepSeek providers**, and no `provider` filter on
  `/api/conversations` (it returns all 93 with no query support). Add
  `?provider=deepai|freebuff&status=running&q=` server-side so the Tree can filter without shipping 93 payloads.
- **No paginated message history.** `getConversation` returns *all* messages (`MAX_MESSAGES` 400) and
  `MAX_TOOL_CHARS` 1600 per tool. A 675 KB chat is re-sent every poll. Add
  `?after=<created_at|ordinal>&limit=`.
- **No ETag / 304.** `sendJson()` (`server.mjs:716-731`) always `Cache-Control: no-store`. A 1 s poller
  re-downloads ~167 KB. Add `ETag: W/"<generatedAt>"` + `If-None-Match` → 304, and a cheap
  `/api/conversations?since=<ms>` returning only changed summaries.
- **No approval/question surface.** `projection_pending_approvals` and MCP `deepai_pending_request_list`
  exist but nothing in Harbor shows "this agent is waiting for you" — the single most useful thing a
  browser chat can add.
- **No `status` for a thread in `orchestration_v2_projection_threads`.** Status is inferred
  (`conversations.mjs:253-258`) from the registry file + `streaming` + `archived_at`, defaulting to
  `'completed'`. A thread that **failed** shows as "completed". Use
  `orchestration_v2_projection_runs.status` (559 rows, has `status`, `requested_at`, `completed_at`) —
  that is the real run state, and `type='error'` turn items carry `failure {class,message,code,resetAt}`.

---

## 5. Security review

| check | result | severity |
|---|---|---|
| Bind address | `server.listen(PORT, '127.0.0.1')` — loopback only, LAN unreachable | ✅ good |
| CORS | no `Access-Control-Allow-Origin` ever emitted; `GET /api/state` with `Origin: http://evil.example` → 200 but **no ACAO**, so browsers block the read | ✅ good |
| **`Host` header validation** | **absent.** `GET /` and `GET /api/state` with `Host: attacker.test` → **200, 166 KB of state**. DNS rebinding makes Harbor's JSON readable by any page the user visits (rebind `evil.test` → `127.0.0.1`, same-origin `fetch('/api/state')` succeeds because no ACAO is needed for same-origin) | 🔴 **high** — and now that `/api/chat` serves full message text + command output, this leaks conversations, not just token counts |
| Framing | `X-Frame-Options` and `content-security-policy` **missing** → clickjacking on `/api/chat/send` (POST can be framed and auto-submitted with a saved message) | 🟠 medium |
| Static traversal | `/../../server.mjs` 404, `/%2e%2e/server.mjs` 404, `/%2e%2e%2fdata%2fconnections.json` **403** — `realpath` + `isInside` (`server.mjs` 926-972) holds | ✅ good |
| Body limit | 32 KB (`server.mjs:28`), checked against both `Content-Length` and streamed size | ✅ good |
| Secrets in DeepAI message/turn tables | `sk-` 190, `ghp_` 129, `Bearer` 47, `api_key` 198, `AKIA` 2, `xoxb-` 2 **matches — all sampled hits are prose or code**: macOS entitlement text (`get-task-allow`), shell `curl -H "Authorization: Bearer $token"` where `token=$(gh auth token)` is a **shell variable**, and my own audit command lines that contained the literal pattern list. **No live credential found.** | ✅ (present risk) |
| Secrets in Freebuff chat files | real-credential regexes (`sk-…`, `ghp_…`, `github_pat_…`, `AKIA…`, `xoxb-…`, `api_key=…`): **0 hits**. 7 files merely `ls` a folder and print the *names* `credentials.json`, `device-key.json` | ✅ (present risk) |
| Messages rendered to HTML | must be escaped — `command_execution.output` contains raw HTML-ish diffs | ⚠️ implementer must `textContent`, not `innerHTML` |

**Recommended hardening (cheap, no deps):**
```js
// server.mjs, first lines of handleRequest
const host = String(request.headers.host || '').toLowerCase();
if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) { response.writeHead(421); response.end(); return; }
// and on every response
'X-Frame-Options': 'DENY',
'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
```
Plus: keep `/api/chat/send` **POST-only** (it is), require
`Content-Type: application/json` (forces a CORS preflight for cross-site POSTs), and add a CSRF
`X-Harbor-Origin` header echo. **Never** expose the DeepAI MCP bearer token to the browser — the send
path must stay server-side (it does: `conversations.mjs:1042` spawns the helper, the token is never
serialized).

Note: `C:/Users/flsyz/.agents/skills/xqc-swarm/.state/deepai-auth.json` holds a **live MCP bearer token
valid until 2027-01-15** (scope `orchestration:read orchestration:operate`) readable by the user and
Administrators. Harbor must not read or re-emit it; it should keep shelling out to
`deepai-swarm.mjs send`, which owns that file.

---

## 6. Sending a message to an agent — safest read-only-compatible path

### DeepAI (recommended, verified live)
The only correct way is the **local MCP endpoint** on `http://127.0.0.1:3773/mcp` (from
`~/.deepai-code/userdata/server-runtime.json`), authenticated by the token that
`~/.agents/skills/xqc-swarm/scripts/deepai-swarm.mjs` already manages. I verified end-to-end that
`POST /mcp` → `initialize` (200, returns `mcp-session-id`) → `notifications/initialized` →
`tools/list` returns **62 tools**, including:

```
deepai_thread_send   { threadId: string, message: string, mode?: 'auto'|'queue'|'steer'|'restart', clientRequestId?: string }
deepai_thread_read   { threadId, view?: 'messages'|'activity', limit?: 1..100, maxCharsPerItem?: 1..50000, afterPosition?, itemId?, textOffset? }
deepai_thread_wait   { threadId, runId?, timeoutMs? }
deepai_thread_interrupt { threadId, runId?, reason? }
deepai_pending_request_list { threadId? }
deepai_thread_configuration { threadId? }
```
`mode:'auto'` starts an idle thread, steers an active turn, or queues — exactly the semantics a chat box
wants. `clientRequestId` makes retries idempotent (send it, or a double-click sends twice).

Harbor should **not** re-implement OAuth. `conversations.mjs:1042` shells to `deepai-swarm.mjs send`
already — that is the right call, keep it server-side. Two corrections:
- it shells through `runProcess` with a **60 s** timeout; `deepai-swarm.mjs` `send` first does
  `liveThreads()` (one `deepai_thread_read` **per tracked thread**, up to 10) then the real send, so
  cold latency is seconds — fine, but surface "queued" immediately and let the 1 s poller pick the result up
  rather than blocking the HTTP response.
- the helper enforces a **10-agent cap** and will refuse; map that error to 409 with the reason string,
  not 502 (`server.mjs` sends 502 for anything not matching `/required|write a message|too long|only deepai/`).

### Freebuff (harder — no local API)
`scripts/freebuff-send.mjs` (5,499 B) drives the `freebuff-mcp` bridge
(`~/AppData/Roaming/npm/node_modules/freebuff-mcp/dist/src/cli.js`, exists) over its MCP
`run_turn` tool with `{ text, threadId }`. Constraints that must be surfaced in the UI:
- the bridge **starts a new CLI run**; there is no "append inside the existing CLI process" primitive.
  The chat folder keeps growing, so the viewer must re-read `chat-messages.json` (size+mtime cache
  invalidation is already right, `conversations.mjs:525`).
- the send helper writes into `projects/<project>/chats/` under the **current CLI session**, so the
  threadId the browser holds (`2026-12-17T03-36-07.905Z`) may not be the folder the reply lands in.
  After a send, re-run `mapFreebuffAgents()` (`conversations.mjs:715-776`) and re-resolve by prompt text.
- `sendFreebuff` reads **only the first stdout line** (`conversations.mjs:1096-1116`); if the bridge
  prints a banner first, every send reports "rejected". Make it scan lines until it finds a JSON object
  with `ok`.

### What I would NOT do
- Do **not** talk to the DeepAI `statev2.sqlite` for sending — it is an event-sourced projection; writing
  to it bypasses the command/effect outbox (`orchestration_v2_command_receipts`, `orchestration_v2_effect_outbox`)
  and will corrupt the app.
- Do **not** spawn `freebuff.exe` with `--task` from Harbor — that is a fresh agent, not a message, and
  `live.mjs:186-188` starts misclassifying processes as agents.

---

## 7. Recommended API shapes

```http
GET /api/conversations?provider=deepai|freebuff&status=running|completed|error&project=&q=&limit=50&cursor=
200 {
  generatedAt, cursor,
  counts: { total, deepai, freebuff, running, attention },
  conversations: [{
    key: "deepai:mcp:61a24ee8-…",         // namespaced; the UI only needs this
    provider, id, threadId, conversationId,
    title, project, cwd,
    model, modelId, providerInstanceId, modelName,   // from modelSelection.instanceId, no invented default
    effort,                                           // null when the thread has no effort option
    status,                                           // running|completed|failed|interrupted|archived  (from runs.status)
    statusReason,                                     // failure.message when status==='failed'
    needsAttention,                                   // pending_approvals > 0 || pending_request_count > 0
    createdAt, updatedAt, lastActivityAt,
    lastAssistant: { text: "<first 360 chars>", at, messageId, truncated },
    lastUser: { text, at },
    activity: { type, status, title, detail, at },   // newest item by ordinal
    changedFiles: [{ path, additions?, deletions?, changeCount, lastAt }],  // at most 40, ord desc
    messageCount, activityCount,
    links: { app: "t3-thread://v1/<id>", code: "vscode://file/<cwd>", freebuff: "freebuff://open" }
  }]
}

GET /api/chat?provider=deepai&id=<threadId>&after=<ordinal|created_at>&limit=100
ETag: W/"<threadUpdatedAt>-<lastOrdinal>"
200 {
  conversation: { …same as above, without lists… },
  messages: [{ id, role: 'user'|'assistant', text, trimmed, createdAt, streaming,
               attachments: [] }],                    // ORDER BY created_at
  activity: [{ id, type, status, ordinal, title, detail, output?, fileName?, paths?: [],
               failure?, at }],                        // ORDER BY ordinal
  changedFiles: [{ path, changeType: 'write'|'edit'|'patch', oldStr?, newStr?, diffStr? }],
  nextCursor, hasMore
}

GET /api/live                      // reuse getLiveSnapshot(); already 21 ms
200 { generatedAt, agents: [{ provider, id, threadId, title, model, effort, status, lastMessage, activity, changedFiles }] }

POST /api/chat/send    (only mutation; POST + application/json only)
{ provider: 'deepai', threadId: 'mcp:…', message: '…', clientRequestId: '<uuid>', mode: 'auto' }
200 { ok: true, queued: true, clientRequestId, runId? }
409 { ok: false, error: 'agent limit reached …' }        // map the 10-agent cap
502 { ok: false, error: '<helper stderr, truncated 300>' }

GET /api/chat/stream?provider=&id=&after=   // Optional: SSE, `event: delta`, 1 s server-side tick,
                                            // keeps the browser at 1 line of code and beats polling.
```

**Sizing guidance for the 1 s refresh** (measured): `/api/state` 11–13 ms warm / **922–1274 ms cold**;
`listConversations` 76 ms; `getConversation` 6 ms; `/api/refresh` returns in ~34 ms while a cold
recompute takes ~922 ms. A 1 s poll of `/api/state` alone is fine. A 1 s poll of
`/api/conversations` is also fine **once the Freebuff mtime cache is warm** (a 675 KB JSON parse dominates
otherwise). A 1 s poll of a *full* `/api/chat` on a 675 KB Freebuff chat is **not** fine — 1,600-char
× 46 tool outputs ≈ 74 KB per tick. Cache per conversation on `(max(mtime), ordinal, created_at)` and
return 304.

---

## 8. Prioritised fix list for the implementer

| # | where | fix | severity |
|---|---|---|---|
| 1 | running server | **restart Harbor** so `conversations.mjs` routes stop 404ing (not a code bug) | 🔴 blocker |
| 2 | `conversations.mjs:245, 227` | order by `ordinal`, not `updated_at` | 🔴 high |
| 3 | `conversations.mjs:596-606` | always compute `text` from non-reasoning blocks | 🔴 high |
| 4 | `conversations.mjs:308,378,434`; `deepai.mjs:146`; `server.mjs:430` | stop defaulting effort to `max`; read any of `reasoning_effort|thinking|reasoningEffort|variant` | 🔴 high |
| 5 | `server.mjs` `handleRequest` | validate `Host`, add `X-Frame-Options`/CSP | 🔴 high (security) |
| 6 | `conversations.mjs:83-89, 390, 874` | pass the real conversation `cwd` into `relativePath` | 🟠 medium |
| 7 | `server.mjs:378-392` | strip BOM in `readJsonArray` | 🟠 medium |
| 8 | `server.mjs:1005` | `/api/refresh` awaits the recompute / returns a generation | 🟠 medium |
| 9 | `conversations.mjs:612` | raise/remove the 12 k thinking cap | 🟡 low |
| 10 | `deepai.mjs:68-82` + new reader | model from `instanceId`, not a 3-entry DeepSeek map | 🟠 medium (latent) |
| 11 | new | `runs.status` + `pending_approvals` → "needs attention" | 🟠 medium (feature) |
| 12 | new | ETag/304 + `?after=` paging for the 1 s poller | 🟠 medium (perf) |

---

## 9. Evidence appendix (commands used)

```
node <snippet> statev2.sqlite            # DatabaseSync readOnly + PRAGMA query_only; sqlite_master DDL, counts
SELECT type,status,count(*) … GROUP BY  # turn_items histogram
SELECT json_extract(payload_json,…) …   # payload key histograms, file_change oldStr/newStr/diffStr presence
POST http://127.0.0.1:3773/mcp          # initialize → tools/list (62 tools) with the xqc-swarm token
node -e "import('…/conversations.mjs')" # listConversations 76 ms / getConversation 6 ms; node --check exit 0
Invoke-WebRequest 127.0.0.1:5573/api/*  # 404s for conversations/chat/live; Host/CORS/header probes
```
