---
title: Project files
description: What each file and folder in the Harbor repository does.
sidebar:
  order: 7
---

| Path | Role |
| --- | --- |
| `server.mjs` | HTTP server, static files, JSON API, auth gate, setup routes |
| `LICENSE` | MIT license |
| `package.json`, `CONTRIBUTING.md` | Start/test scripts, Node requirement, and contribution guide |
| `test/` | Node test suite with fake provider servers |
| `.github/workflows/ci.yml`, `.github/ISSUE_TEMPLATE/` | CI workflow and issue forms |
| `.github/workflows/pages.yml` | Builds the marketing site and docs, then deploys them to GitHub Pages |
| `paths.mjs` | Per-user default paths with `HARBOR_*` environment overrides |
| `setup.mjs` | Windows startup helper bridge (status, enable, disable) |
| `connections.mjs`, `catalog.mjs` | Connections and model catalog |
| `chat-folders.mjs` | Creates one working folder per new chat under `HarborChats` |
| `updater.mjs`, `mcp.mjs` | Harbor release update and Freebuff MCP bridge install (global npm, then user folder fallback) |
| `collectors/*.mjs` | Provider snapshots and live discovery |
| `public/` | Dashboard HTML, CSS, JavaScript |
| `public/setup.html`, `setup.css`, `setup.js` | Browser first-run setup page at `/setup` |
| `public/vendor/` | Vendored Vanta.js dots background |
| `media-art.mjs` | Cover art lookup and inline image fetch for the now-playing widget |
| `scripts/media-session.ps1` | Windows media session bridge (status, controls) |
| `scripts/audio-levels.ps1` | Windows loopback audio spectrum helper for the background equalizer |
| `scripts/set-pin.mjs` | Set or reset the PIN, devices and sessions (command line) |
| `scripts/windows-startup.ps1`, `scripts/start-hidden.vbs` | Optional Windows sign-in startup entry (asks for UAC) and hidden launcher |
| `scripts/restart-harbor.ps1`, `restart-lan.cmd`, `harbor-lan.bat` | Windows: stop stale `node server.mjs` listeners on port 5573 and restart Harbor (`harbor-lan.bat` for LAN) |
| `start.cmd`, `start.sh`, `start-lan.cmd`, `start-lan.sh`, `data/` | Launchers and local runtime state (`data/` is git-ignored except `.gitkeep`) |
| `tools/cloudflared.exe` | Optional Cloudflare tunnel client (download separately; git-ignored) |
| `docs/live-agents.md` | Live agent detection |
| `site/` | Marketing website at `https://prsevend.github.io/harbor/` |
| `docs-site/` | This documentation site, built with Astro Starlight |
| `skills/harbor/` | Bundled Harbor skill and helper scripts |

Runtime state in `data/` is not committed. See [Privacy and security](/harbor/docs/reference/privacy/#runtime-data) for what it holds.
