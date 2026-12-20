---
title: Environment variables
description: Every HARBOR_* setting for ports, network access, data folders, dependencies and data sources.
sidebar:
  order: 2
---

Harbor reads these environment variables at startup. Defaults follow the current user's home folder. Set them in the shell before `node server.mjs`, or in the launcher you use.

## Server and network

| Variable | Purpose |
| --- | --- |
| `HARBOR_PORT` | Port for the HTTP server. Default `5573`. |
| `AGENT_DECK_PORT` | Legacy port setting. Used when `HARBOR_PORT` is unset. |
| `HARBOR_HOST` | Listen address. Default `127.0.0.1`; set `0.0.0.0` for LAN mode or one interface address to listen there only. |
| `HARBOR_PUBLIC_HOSTS` | Comma-separated public host names Harbor accepts in the Host header, for example a Cloudflare quick tunnel name. |
| `HARBOR_DATA_DIR` | Data directory for the PIN hash, `connections.json`, caches, logs, uploads, custom provider chats and the optional MCP bridge. |

Examples:

```sh
# sh
HARBOR_PORT=5580 node server.mjs
HARBOR_HOST=0.0.0.0 node server.mjs
HARBOR_PUBLIC_HOSTS=<random>.trycloudflare.com node server.mjs
```

```powershell
# PowerShell
$env:HARBOR_PORT=5580; node server.mjs
$env:HARBOR_HOST="0.0.0.0"; node server.mjs
$env:HARBOR_PUBLIC_HOSTS="<random>.trycloudflare.com"; node server.mjs
```

## Chat, audio and setup

| Variable | Purpose |
| --- | --- |
| `HARBOR_CHATS_DIR` | Base folder for new DeepAI and Freebuff chat working folders. Default is `HarborChats/` next to the Harbor folder. Existing chats keep their current folder. |
| `HARBOR_AUDIO_LEVELS_DISABLED` | Set to `1` to turn off the Windows loopback audio spectrum helper. |
| `HARBOR_PIN` | PIN input for `scripts/set-pin.mjs`. It is not needed to run the server. |

## Dependencies and helpers

| Variable | Purpose | Default |
| --- | --- | --- |
| `HARBOR_DEPS_AUTO_INSTALL` | Set to `0` to skip extra startup installs (skill, Freebuff CLI, DeepAI Code). | Automatic install on |
| `HARBOR_MCP_AUTO_INSTALL` | Set to `0` to skip the Freebuff MCP bridge install. | Automatic install on |
| `HARBOR_FREEBUFF_BRIDGE` | Path to a Freebuff MCP bridge you manage. | Not set |
| `HARBOR_SKILL_DIR` | Harbor skill folder. | `~/.agents/skills/harbor` |
| `HARBOR_AGENTS_MCP` | Agent MCP config. | `~/.agents/mcp.json` |
| `HARBOR_DEEPAI_APP` | DeepAI Code desktop executable. | Platform default |
| `HARBOR_DEEPAI_HELPER` | DeepAI chat, titles, and agent spawn helper. | `~/.agents/skills/harbor/scripts/deepai-swarm.mjs` |
| `HARBOR_FREEBUFF_CONTACT` | Freebuff agent spawn helper. | `~/.agents/skills/harbor/scripts/freebuff-contact.mjs` |
| `HARBOR_FREEBUFF_LOCK` | Freebuff spawn lock file. | `~/.agents/skills/harbor/.state/freebuff-contact.lock` |
| `HARBOR_FREEBUFF_CLI` | Freebuff CLI path when it is not in a standard location. | Detected automatically |
| `HARBOR_OPENCODE_EXE` | OpenCode CLI path. | Detected automatically |

## Data source overrides

Set the matching variable to point at another location. Defaults are described in [Data sources](/harbor/docs/reference/data-sources/).

| Source | Variables |
| --- | --- |
| Claude | `HARBOR_CLAUDE_PROJECTS`, `HARBOR_CLAUDE_SESSIONS` |
| Codex | `HARBOR_CODEX_DIR`, `HARBOR_CODEX_MODELS_CACHE` |
| OpenCode | `HARBOR_OPENCODE_DB`, `HARBOR_OPENCODE_EXE` |
| DeepAI | `HARBOR_DEEPAI_DB`, `HARBOR_DEEPAI_PI_DIR`, `HARBOR_DEEPAI_DSH_DIR`, `HARBOR_DEEPAI_THREADS`, `HARBOR_DEEPAI_RUNTIME`, `HARBOR_DEEPAI_AUTH`, `HARBOR_DEEPAI_ACCOUNT`, `HARBOR_DEEPAI_MODELS_JSON`, `HARBOR_DEEPAI_APP`, `HARBOR_DEEPAI_HELPER` |
| Freebuff | `HARBOR_MANICODE_DIR`, `HARBOR_FREEBUFF_AGENTS`, `HARBOR_FREEBUFF_BRIDGE`, `HARBOR_FREEBUFF_CLI`, `HARBOR_FREEBUFF_CONTACT`, `HARBOR_FREEBUFF_LOCK`, `HARBOR_FREEBUFF_METADATA`, `HARBOR_FREEBUFF_PACKAGE`, `HARBOR_FREEBUFF_DESKTOP_STATE`, `HARBOR_FREEBUFF_MCP_DIR` |
| MCP and skill setup | `HARBOR_MCP_AUTO_INSTALL`, `HARBOR_DEPS_AUTO_INSTALL`, `HARBOR_SKILL_DIR`, `HARBOR_AGENTS_MCP` |
