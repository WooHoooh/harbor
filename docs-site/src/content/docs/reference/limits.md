---
title: Limits
description: Known limits, optional tools, data caveats and quick fixes for common problems.
sidebar:
  order: 6
---

## Platform and tool limits

- Default paths use the current user's home folder. Alternate install paths need the matching `HARBOR_*` environment variables.
- Process scanning is Windows only; elsewhere live detection uses state files alone. **Start with Windows** is Windows only.
- Bun is only needed for `ccusage` token totals. zstd or Node zstd support is needed for compressed DeepAI logs. Missing optional tools give a note or estimate instead of stopping Harbor.
- DeepAI and Freebuff agent helpers are optional local scripts and are not included in this repository. Without them, those providers are hidden from Chat or report the missing helper.
- A fresh clone shows only providers whose runtime and helper are present, plus custom providers you add.
- Harbor installs the Freebuff MCP bridge with npm when it is missing. Freebuff Desktop or the Freebuff CLI must already be on the computer for Freebuff chat itself. If npm cannot install the bridge, the Freebuff card shows the error and you can set `HARBOR_FREEBUFF_BRIDGE` to an existing copy.

## Data caveats

- Harbor is a view of local state. It cannot recover conversation history that was never written locally; Freebuff usage totals come from the live lookup.
- Log formats change. A collector can return partial data or an error note.
- Token counts appear only when a source records or estimates them. DeepAI often reports zero; Freebuff combines local estimates with live account activity when available.
- Limits are snapshot values, not live billing figures.
- The model list follows local catalogs and caches. DeepAI Theos costs come from the local DeepAI Code catalog; model availability can change between catalog refreshes.
- The agent tree hides inactive nodes after 45 minutes unless they are pinned in the browser. Renamed, pinned and deleted nodes are kept in browser storage.

## Auth limits

- PIN auth is one shared secret per Harbor installation, not per-user accounts.
- A forgotten PIN needs `node scripts/set-pin.mjs --reset`, which clears trusted devices and sessions. Then run `/setup` again.
- Sessions last 30 days; trusted device UDIDs last 1 year. LAN traffic is unencrypted HTTP.

## Quick fixes

### The dashboard looks updated, but a phone or another device sees old code

An old Harbor server is still running. Close every Harbor window, then start Harbor once. On Windows, `restart-lan.cmd` stops only `node` processes that run this project's `server.mjs` on port 5573 and then starts LAN mode.

To confirm which server answers:

```sh
curl -s http://127.0.0.1:5573/api/version
```

Check `apiVersion`, `serverVersion`, `startedAt` and `pid`. The current API version is `2`.

### Harbor exits at startup

Harbor found something already answering on the configured port and printed the addresses. Stop the other process or set `HARBOR_PORT` to a free port.

### A provider is missing from Chat

Check that its local app or CLI is installed and signed in. For DeepAI and Freebuff, open **Settings > Harbor skill and dependencies** and run **Install dependencies** or **Install MCP**.
