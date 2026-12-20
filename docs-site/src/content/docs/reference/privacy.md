---
title: Privacy and security
description: What Harbor keeps local, what it sends out, and how it protects the PIN, keys and runtime data.
sidebar:
  order: 5
---

Harbor is local-first. The server binds to `127.0.0.1` only by default, LAN mode is opt-in, and there are no analytics, telemetry, CDN assets or remote fonts.

## Local by default

- The HTTP server binds to `127.0.0.1` only by default. LAN mode is opt-in with `HARBOR_HOST` and is served over plain HTTP; use it on a trusted network only.
- Local logs and databases are read, not modified.
- Vanta and its renderer are vendored under `public/vendor/` and loaded from disk.
- Cover art for the now-playing widget is fetched by the local server and returned inline as a data URL; the page makes no remote image requests.

## PIN, cookies and keys

- The PIN is stored as a salted scrypt hash, never as plaintext, and never in source.
- Session and device cookies are `HttpOnly` and `SameSite=Strict`, so page scripts cannot read them.
- Full keys are not returned by `/api/state` or `/api/connections`. API responses return a masked key, never the full value.
- Freebuff account activity is read through the local CLI sign-in in the OS keychain. Harbor never stores or displays credentials.
- `/setup` accepts loopback requests only (not LAN addresses, tunnels, or forwarded requests).

Sessions last 30 days; trusted device UDIDs last 1 year. PIN auth is one shared secret per Harbor installation, not per-user accounts. Logging out clears the session cookie; the device UDID remains until it expires or is cleared with `node scripts/set-pin.mjs --reset`.

## Runtime data

Runtime state lives in `data/`:

- PIN hash (`data/auth.json`)
- Connections (`data/connections.json`)
- Caches and logs
- Uploads (`data/uploads/`)
- Custom provider chats (`data/custom-chats.json`)
- The optional local Freebuff MCP bridge in `data/mcp` with its path in `data/mcp-bridge.json`
- Windows startup log (`data/startup.log`)

Set `HARBOR_DATA_DIR` to store this data elsewhere. `.gitignore` excludes `data/*` except `data/.gitkeep`, `.env*` files and `tools/cloudflared.exe`. Never commit `data/auth.json`, `data/connections.json` or `data/custom-chats.json`.

## What leaves the machine

Harbor sends network requests only for features that need them:

- Model discovery and chat for providers you configure.
- **Test connection** checks (Claude, Codex, OpenCode and custom providers call their models endpoints; DeepAI and Freebuff checks stay local).
- Now-playing cover art lookup (YouTube Music, fallback iTunes Search).
- The update check and install from `prsevend/harbor` on GitHub.
- Dependency installs: npm for the Freebuff CLI and MCP bridge, and the official DeepAI Code installer download, at startup, from Settings, or during an update.
- The Freebuff usage lookup.

Custom provider chats send your messages and saved API key directly to the provider base URL you configure. Harbor does not proxy them elsewhere.

## Network exposure

- **LAN:** plain HTTP. The PIN, cookies and dashboard traffic are not encrypted. Use it only on a trusted home network.
- **Cloudflare quick tunnel:** anyone with the address can open the lock screen, so share it only with yourself and use a strong PIN. Failed PIN attempts behind the tunnel are limited per real client address (`Cf-Connecting-Ip`), so a remote client cannot lock out logins made directly on this computer.
- **Host checks:** the server accepts only loopback names, local interface addresses and the machine hostname in the Host header, plus any names in `HARBOR_PUBLIC_HOSTS`. Same-origin checks still apply.
