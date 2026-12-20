---
title: Harbor skill and dependencies
description: What the bundled Harbor skill does, what Harbor installs for you, and how to override helper paths.
sidebar:
  order: 6
---

Harbor bundles the **Harbor skill** in `skills/harbor/`. It is the renamed `xqc-swarm` skill. The skill runs role agents as separate DeepAI Code conversations and hands single tasks to the Freebuff CLI through the `freebuff-mcp` bridge. Its helper scripts need only Node.

## What the installer changes

The installer:

- Copies the skill to `~/.agents/skills/harbor`.
- Renames an old `~/.agents/skills/xqc-swarm` folder and keeps its `.state` files.
- Updates `xqc-swarm` mentions in `~/.agents/AGENTS.md`, the `freebuff` skill, DeepAI Code's generated `AGENTS.md` copies, and DeepAI Code cache files.
- Registers the `harbor` and `freebuff` MCP servers in `~/.agents/mcp.json`.
- Removes the old `xqc-swarm` MCP entry.

## Automatic and on-demand installs

Harbor checks the dependencies at startup and installs missing pieces in the background. Open **Settings > Harbor skill and dependencies > Install dependencies** to run the same checks and installs on demand.

The installer runs these steps:

1. **Harbor skill:** copies `skills/harbor/` and updates the MCP config.
2. **Freebuff CLI:** runs `npm install --global freebuff@latest` when `freebuff` is missing. Run `freebuff login` once after install.
3. **Freebuff MCP bridge:** runs `npm install --global freebuff-mcp@latest`. If the global install fails, Harbor installs the bridge under `<data>/mcp` for the current user and remembers the path in `data/mcp-bridge.json`.
4. **DeepAI Code:** downloads and runs the official DeepAI Code installer on Windows, installs the disk image on macOS, and installs the official AppImage to `~/.local/bin/deepai-code` on Linux. Open DeepAI Code once and sign in.

Set `HARBOR_DEPS_AUTO_INSTALL=0` to skip the extra startup installs (skill, Freebuff CLI, DeepAI Code). Set `HARBOR_MCP_AUTO_INSTALL=0` to skip the Freebuff MCP bridge install, or set `HARBOR_FREEBUFF_BRIDGE` to use a bridge path you manage. The Freebuff card still shows an **Install MCP** button while the bridge is missing.

`POST /api/dependencies/install` runs all steps, and `GET /api/dependencies` reports their status.

## Helper paths

The helper paths default to `~/.agents/skills/harbor/`. Harbor falls back to an existing `~/.agents/skills/xqc-swarm/` folder until it is renamed. Set these variables when your files live in another folder:

| Variable | Used for | Default path |
| --- | --- | --- |
| `HARBOR_SKILL_DIR` | Harbor skill folder | `~/.agents/skills/harbor` |
| `HARBOR_AGENTS_MCP` | Agent MCP config | `~/.agents/mcp.json` |
| `HARBOR_DEEPAI_APP` | DeepAI Code desktop executable | Platform default |
| `HARBOR_DEEPAI_HELPER` | DeepAI chat, titles, and agent spawn (`deepai-swarm.mjs`) | `~/.agents/skills/harbor/scripts/deepai-swarm.mjs` |
| `HARBOR_FREEBUFF_CONTACT` | Freebuff agent spawn (`freebuff-contact.mjs`) | `~/.agents/skills/harbor/scripts/freebuff-contact.mjs` |
| `HARBOR_FREEBUFF_LOCK` | Freebuff spawn lock file | `~/.agents/skills/harbor/.state/freebuff-contact.lock` |

## How chat finds local tools

- **Freebuff chat** uses the Freebuff CLI and the npm `freebuff-mcp` bridge. Harbor looks for the Freebuff CLI at `~/.config/manicode/freebuff.exe` on Windows, `~/.config/manicode/freebuff` on macOS/Linux, in the npm global folder, on `PATH`, or at `HARBOR_FREEBUFF_CLI`.
- **OpenCode chat** uses the OpenCode CLI (`HARBOR_OPENCODE_EXE`) and its local database or a saved key.
- **Custom providers** added in Settings need no local helper. They call the base URL you save with the OpenAI or Anthropic SDK shape.

Freebuff and DeepAI sign-in stay in their own apps. Freebuff Desktop or the Freebuff CLI must already be on the computer for Freebuff chat itself.
