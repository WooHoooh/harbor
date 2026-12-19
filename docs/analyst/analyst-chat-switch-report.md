# Analyst — chat provider/model switching in Harbor

Read-only measurements. Nothing in `server.mjs`, `conversations.mjs`, `catalog.mjs` or `public/` was changed.
Two read-only probes live next to this file (`deepai-model-provenance.mjs`). Live instance:
`http://127.0.0.1:5573` (pid 29380). A second, isolated server on `127.0.0.1:5588` was used for the
`POST /api/chat/model` checks (invariant in the code, so the running server behaves the same).

## 1. What a "switch provider/model" has to route through today

| Provider | Start a chat | Switch model in an existing chat | Source of truth for the model |
|---|---|---|---|
| DeepAI | `POST /api/chat/new` → helper `launch --model --effort` | `POST /api/chat/model` → helper `configure --model --effort` | `orchestration_v2_projection_threads.payload_json.modelSelection` (thread-level only, not per run) |
| OpenCode | `POST /api/chat/new` | `POST /api/chat/model` (writes `data/chat-overrides.json`, applies next message) | Harbor override + `opencode.db` |
| Codex | **not supported** (`createChat` throws) | **not supported** (409 path: "Freebuff sets its model inside Freebuff. Start a new DeepAI or OpenCode chat…") | `~/.codex/models_cache.json` |
| Freebuff | **not supported** | **not supported** | model only appears in chat run-state; not addressable |
| Copilot | not supported | not supported | session events only |

`isChatProvider()` in `public/app.js:2785` is hardcoded to `deepai | opencode`. Everything that lists
"chattable" providers (`chatProviderOptions`, `isChatProvider` in `conversations.mjs`) inherits that.

## 2. Measured data-shape problems in the chat model field

DeepAI stores a thread's model in **three encodings** (`payload_json.modelSelection.model`, live threads, 185 rows):

| encoding | example | live threads |
|---|---|---|
| JSON tuple of `[providerInstance, model]` | `["deepai","deepseek-v4.1-flash"]` | 125 |
| `deepai/<id>` (instance `deepai`) | `deepai/muse-ember` | 34 |
| `opencode/<id>` (instance `opencode`) | `opencode/deepseek-v4.1-flash-free` | 10 |
| bare codex id (instance `codex`) | `gpt-6-luna` | 20 |

Consequences, all verified against the running `/api/conversations` (95 rows):

- **18 DeepAI conversations report a Codex model** (`model: "gpt-6-luna"`, `modelName: "gpt-6-luna"`, `effort: max`).
  Their DB threads use instance `codex` and **0 of their 22 runs were served by a deepai instance** — they are Codex
  chats filed under the DeepAI provider. Effort `max` for gpt-6-luna is not a valid Codex effort either.
- **3 DeepAI conversations carry an OpenCode model id** (`opencode/deepseek-v4.1-flash-free`) while the provider is `deepai`.
  The unified picker (`unifiedChatModels`, `app.js:2849`) only lists DeepAI models under DeepAI, so these 3 chats
  show an "extra" option labeled `opencode/deepseek-v4.1-flash-free` under the DeepAI group.
- **9 of 13 Freebuff conversations show `model: "unknown"`, `modelName: "unknown"`** and effort `""` in the list.
- **2 Freebuff chats show effort `ultra`**, which is not in the Freebuff catalog's effort set (`minimal, low, high, max`).

Encoding is consistent per model id (0 of 13 normalized ids stored in more than one encoding), but the
header is not guaranteed to match the latest run: 1 of 40 threads checked (`mcp:7a5c9fdb…`) has header
`muse-ember @ max` while its last run used `deepseek-v4.1-flash @ max`. Per-run switching is real: 15 of 52
multi-run threads changed model across runs, and `orchestration_v2_projection_runs.payload_json.modelSelection`
holds the authoritative per-run model (no `model` column in the runs table itself).

## 3. Model pickers disagree with each models list

| list | DeepAI entries | effort lists |
|---|---|---|
| `catalog.mjs` → `/api/state.catalog.models` | 33 (live from `models.json`) | `off, minimal, low, medium, high, xhigh, max` |
| `/api/state.providers[].models` (collector) | 3 | `off, low, high, max` |
| `catalog.mjs` `DEEPAI_FALLBACK_SPECS` (used by `check.mjs`) | 4 (`deepseek-v4.1-flash`, `muse-ember`, `…-1214`, `…-fast`) | all 7 |
| `public/app.js:59 SETTINGS_PREFS` fallback | same 4 | all 7 |
| `public/app.js:3122` new-chat presets | 2 | — |

`chatModelOptions()` unions the SETTINGS_PREFS fallback with `mergedModels()`, so at least the 33 catalog
models appear, but only 12 of the 33 have ever been used locally (sessions) — 21 are untested but selectable.

The 33-model catalog **drops a model that real threads run**: `qwen-3.8-flash` is used by 13 runs / 2 threads
and is absent from `models.json` and from every fallback. Another real id, `totally-made-up-model`, is used by
1 live thread (a probe thread), which shows nothing rejects unknown ids at thread level.

`models.json` gives all 33 DeepAI models `reasoning: true` and no per-model thinking levels, yet the catalog
publishes 7 efforts for every one; the local `thinkingLevelMap` present in `models.json` (e.g. `off: null`,
`off: "none"`) is not read. 0 contextWindow mismatches (all 320k).

## 4. `/api/chat/model` validation (test server 5588)

| request | result |
|---|---|
| thread id that does not exist | **400** `MCP deepai_thread_configure failed: {"code":"thread_not_found"…}` — but only after a 10-s+ MCP round-trip |
| `model: "totally-made-up-model"` on a real thread | **200 ok** — Harbor accepts and forwards any `SAFE_MODEL_ID`; only the runtime would reject it |
| `effort: "turbo"` | 400, clear message |
| Freebuff / Codex thread | 400, "Freebuff sets its model inside Freebuff…" |

So the picker can lock effort (validated) but cannot lock model (not validated against `models.json` / catalog).

## 5. What the current UI does (files are moving: `app.js` changed 5:22 and `upgrade.css` 5:23 while analysing)

- Header picker `chatSelectionList()` (`app.js:2969`) is **one `<select>` with every DeepAI + OpenCode
  model, grouped by provider** — picking another provider's model calls `switchChatModel()`, which
  **discards the current conversation context and opens a blank new chat** on that provider (`app.js:3289`).
  That is the only cross-provider "switch" that exists.
- New-chat home has three `<select>`s (provider / model / effort) rebuilt by `renderPickers()`.
- Dead/typo CSS keys are already in `upgrade.css` for a different design (`.chat-switch-select`,
  `.chat-switch` are used by `app.js`; `.chat-switch-select` has no rule — only `.chat-switch-select option`
  at upgrade.css:958).

## 6. Concrete recommendations (ranked)

1. **Make the switch one control.** Keep the single grouped `<select>` (provider × model) and add effort as a
   second inline select next to it. For DeepAI/OpenCode same-provider picks, persist through `/api/chat/model`
   (already works). For cross-provider picks, prefill the new-chat home with the typed message instead of
   silently dropping context (or carry the last N messages as a quoted context block).
2. **One model registry, server-side.** Add `GET /api/chat/providers` (or extend `/api/state`) returning
   `{ provider, chat: bool, models: [{ id, label, efforts, contextWindow, available }] }` built from
   `catalog.mjs` only, plus `known-overrides` for real-but-uncatalogued ids (e.g. `qwen-3.8-flash`). Delete the
   `SETTINGS_PREFS` fallback and the collector's 3-model list so the pickers stop disagreeing.
3. **Validate the model before forwarding**: reject ids that are neither in the catalog for that provider nor
   in the "observed in local threads" set → 400 with the list of valid ids.
4. **Fix provider detection from `modelSelection.instanceId`** in `deepAiModel()`/`deepAiSummaries()`:
   `codex` → provider `codex`, `opencode` → `opencode`; keep `deepai*` → `deepai`. That removes the 18
   mislabeled conversations and the 3 cross-provider ones instead of hiding them in a special option.
5. **Freebuff**: show the last observed `provider/model` from run-state as the label, and add a
   "switch model" path that at least writes the model into the next message (Freebuff CLI) or clearly says
   "Freebuff picks its model inside the app".
6. **Only offer what can be started**: if Codex/Copilot get a chat path (`codex exec` / `copilot -p`), add them to
   `isChatProvider` and to `createChat` in the same change; until then don't list them in the picker.
