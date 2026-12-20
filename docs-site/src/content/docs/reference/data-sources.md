---
title: Data sources
description: Local files, databases and runtimes Harbor reads, and the model catalog it builds from them.
sidebar:
  order: 1
---

Defaults follow the current user's home folder (`%USERPROFILE%` on Windows), so Harbor works for any user account. Set the matching `HARBOR_*` environment variable to point at another location. See [Environment variables](/harbor/docs/reference/environment-variables/).

Reads are read-only. If a source is missing, its panel shows an empty or zero state instead of inventing activity.

## Provider data

- **Claude:** `~/.claude/projects` and `~/.claude/sessions` (`HARBOR_CLAUDE_PROJECTS`, `HARBOR_CLAUDE_SESSIONS`).
- **Codex:** `~/.codex/sessions` and `~/.codex/models_cache.json` (`HARBOR_CODEX_DIR`, `HARBOR_CODEX_MODELS_CACHE`).
- **OpenCode:** `~/.local/share/opencode/opencode.db` (`HARBOR_OPENCODE_DB`, `HARBOR_OPENCODE_EXE`). Read-only; it is not a `+ Agents` target.
- **DeepAI:** `~/.deepai-code/userdata/statev2.sqlite` and related runtime data (`HARBOR_DEEPAI_DB`, `HARBOR_DEEPAI_PI_DIR`, `HARBOR_DEEPAI_DSH_DIR`, `HARBOR_DEEPAI_THREADS`, `HARBOR_DEEPAI_RUNTIME`, `HARBOR_DEEPAI_AUTH`, `HARBOR_DEEPAI_HELPER`, `HARBOR_DEEPAI_APP`, `HARBOR_DEEPAI_ACCOUNT`, `HARBOR_DEEPAI_MODELS_JSON`).
- **Freebuff:** `~/.config/manicode/` and its local agent state (`HARBOR_MANICODE_DIR`, `HARBOR_FREEBUFF_AGENTS`, `HARBOR_FREEBUFF_BRIDGE`, `HARBOR_FREEBUFF_CLI`, `HARBOR_FREEBUFF_CONTACT`, `HARBOR_FREEBUFF_LOCK`, `HARBOR_FREEBUFF_METADATA`, `HARBOR_FREEBUFF_PACKAGE`, `HARBOR_FREEBUFF_DESKTOP_STATE`, `HARBOR_FREEBUFF_MCP_DIR`, `HARBOR_MCP_AUTO_INSTALL`, `HARBOR_DEPS_AUTO_INSTALL`, `HARBOR_SKILL_DIR`, `HARBOR_AGENTS_MCP`).
- **Chat folders:** `HarborChats/` next to the Harbor folder (`HARBOR_CHATS_DIR`).

## Live agents

Live agents combine coding-agent processes on Windows with DeepAI and Freebuff thread state files. DeepAI and Freebuff chat status follows real turn evidence and fresh launch activity; stale local launch registry entries do not keep finished chats marked working.

See [Live agent detection](/harbor/docs/reference/live-agents/) for the exact process rules, state files and redaction.

## Usage detection

Harbor ports the path detection from the `ccusage` adapters and `tokscale` (see `usage-sources.mjs`) and checks about 20 coding sources read-only:

`opencode`, `deepai`, `freebuff`, `codex`, `claude`, `copilot`, `amp`, `antigravity`, `cline`, `codebuff`, `droid`, `dsh`, `gemini`, `goose`, `grok`, `hermes`, `kilo`, `kimi`, `openclaw`, `pi`, `qwen`, `zcode`.

No provider is hardcoded: a provider shows up only when its local files exist. `ccusage` then reads token usage for the detected sources.

### Freebuff live totals

Freebuff total tokens and the daily usage chart use live account lifetime totals that combine Freebuff Desktop, CLI and web usage (with saved USD, peak day, current and longest streak, and recent 7 days). Local CLI chat/log estimates remain in **Recent local CLI sessions** and notes and are not added again.

Live figures are fetched through the local Freebuff CLI sign-in stored in the OS keychain, using bundled Bun. If that is unavailable, Harbor shows local estimates with a note.

## Model catalog

- Full DeepAI and Freebuff lists, plus models from detected sources.
- DeepAI models and Theos costs load from the local DeepAI Code catalog when it exists.
- Codex names and efforts refresh from the local cache.
- In Chat, the model picker groups models under a provider heading with a divider for each provider.
- Models are grouped into provider and family branches in the Models view, all starting collapsed. Search filters model rows without opening branches; **Expand all** and **Collapse all** apply to every branch, and open state persists through auto refresh.
