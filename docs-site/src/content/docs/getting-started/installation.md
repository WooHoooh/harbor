---
title: Install and start
description: Clone Harbor, start the server, pick a port, and avoid stale server instances.
sidebar:
  order: 2
---

Harbor has no install step beyond getting the files and running Node. Get the files from GitHub and start the server:

```sh
git clone https://github.com/prsevend/harbor.git
cd harbor
node server.mjs
```

Open <http://127.0.0.1:5573>. On the first run, open <http://127.0.0.1:5573/setup> (the lock screen also has an **Open setup** button) to create your PIN and choose whether Harbor starts with Windows. See [PIN and first-run setup](/harbor/docs/getting-started/setup/).

You can also use the launchers:

- **Windows:** run `start.cmd`, or `harbor-lan.bat` for local-network access.
- **macOS/Linux:** run `./start.sh`. Run `chmod +x start.sh` once if needed.

## Run one instance

Only one Harbor instance should run at a time. After changing server code or upgrading Harbor, close every old Harbor window first, then start Harbor once.

An old server that keeps running holds the port and serves the old code. On Windows, a new Harbor can still bind `127.0.0.1:5573` next to it. Then `http://127.0.0.1:5573` looks updated while LAN requests still reach the stale server.

Before binding, Harbor opens a TCP connection to the configured port on `127.0.0.1`, `::1` and the machine's own interface addresses. If anything answers, Harbor prints an error with the port, the addresses that answered, and how to fix it, then exits with code 1. Harbor never stops processes on its own. A refused connection is the only answer it reads as free. A probe that times out or errors is reported at startup but does not prove the port is taken; the bind itself still decides and reports `EADDRINUSE` or exits non-zero.

### Restart on Windows

To restart on Windows without hunting for windows by hand, run `restart-lan.cmd` (a wrapper for `scripts/restart-harbor.ps1`). It stops only `node` processes whose script argument is this project's `server.mjs` and that listen on port 5573, waits for the port to free, then starts Harbor in LAN mode. If anything else listens on the port, or a node process there runs a different script (even `unrelated-server.mjs`), it stops nothing and says so.

Options for `scripts/restart-harbor.ps1`:

- `-Local`: loopback only.
- `-Port 5580`: use another port.
- `-WhatIf`: list what would be stopped and change nothing.

### Check which instance answers

To tell instances apart, `GET /api/auth/status` and `GET /api/health` include `service`, `apiVersion`, `serverVersion`, `startedAt` and `pid`. `GET /api/version` returns the same without a session. The current API version is `2`. An older build returns `/api/auth/status` as 404 or without `apiVersion`, which means a stale server is still answering.

The startup log prints the same identity:

```sh
curl -s http://127.0.0.1:5573/api/version
```

## Use another port

Set `HARBOR_PORT`. The legacy `AGENT_DECK_PORT` remains supported when `HARBOR_PORT` is unset.

```sh
# sh
HARBOR_PORT=5580 node server.mjs
```

```powershell
# PowerShell
$env:HARBOR_PORT=5580; node server.mjs
```

The server listens on `127.0.0.1` only by default. See [Environment variables](/harbor/docs/reference/environment-variables/) for the full list.
