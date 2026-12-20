---
title: Overview
description: What Harbor is, what it needs to run, and how it behaves on each platform.
sidebar:
  order: 1
---

Harbor is a local dashboard for AI coding agents. It reads state already on this machine and shows running agents, token usage, models, provider connections and limits on one page.

Harbor uses Node built-ins only: there are no runtime dependencies and no build step. The small `package.json` holds metadata and start/test scripts.

The server binds to loopback by default. LAN access is opt-in. Harbor sends network requests only for features that need them: model discovery and chat for providers you configure, Test connection, now-playing cover art lookup, the update check and install, dependency installs when a tool is missing, and the Freebuff usage lookup.

The app is locked until you enter the PIN. Before login it shows only the lock screen, and every `/api` route except the auth endpoints returns `401`.

## Requirements

- Node 26 or newer.
- A modern browser.
- Optional local coding apps for local providers.
- Freebuff Desktop & CLI Installed
- DeepAI Desktop Installed.

A fresh clone starts with the server, Settings, custom provider chat, and file collectors for data that exists on your machine. Harbor bundles the Harbor skill (`skills/harbor`) and can install the Freebuff CLI, the Freebuff MCP bridge, and DeepAI Code when they are missing. Harbor does not bundle OpenCode, Claude, or Codex. Freebuff and DeepAI sign-in stay in their own apps.

## Platform support

- **Windows 10/11:** full feature set. Process scanning, the now-playing widget, background audio spectrum, Windows sign-in startup, and the PowerShell restart scripts are Windows-only.
- **macOS and Linux:** the server, dashboard, Settings, custom provider chat, and file-based collectors run. Windows-only panels stay empty or say they are unavailable, and live agent detection uses state files alone.

Bun is only needed for `ccusage` token totals. zstd or Node zstd support is needed for compressed DeepAI logs. Freebuff live totals use the OS keychain and the Freebuff CLI. Missing optional tools give a note or an estimate instead of stopping Harbor.

## Next steps

- [Install and start](/harbor/docs/getting-started/installation/): clone the repository and run the server.
- [PIN and first-run setup](/harbor/docs/getting-started/setup/): create a PIN, unlock the app and manage sessions.
- [Phone and remote access](/harbor/docs/getting-started/remote-access/): use Harbor on your LAN or through a Cloudflare quick tunnel.
