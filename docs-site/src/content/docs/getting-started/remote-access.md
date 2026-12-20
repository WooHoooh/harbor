---
title: Phone and remote access
description: Use Harbor from a phone on your home network or through a Cloudflare quick tunnel.
sidebar:
  order: 4
---

Harbor listens on `127.0.0.1` only by default. There are two ways to reach it from another device: LAN mode for your home network, or a Cloudflare quick tunnel for access from outside.

## Access from a phone (LAN)

To use Harbor from a phone or another device on the same home network, close any other Harbor window, then double-click `harbor-lan.bat` on Windows. It stops a running Harbor and starts LAN mode.

The `Harbor listening on ...` line shows the exact addresses to open, for example `http://192.168.68.96:5573/`. If Harbor cannot bind a LAN address in LAN mode, it reports an error and stops instead of leaving a loopback-only server running.

Other launchers:

- `start-lan.cmd`: starts a fresh LAN instance.
- `restart-lan.cmd`: restarts in LAN mode.
- `start-lan.sh`: starts LAN mode on macOS/Linux.

You can also set `HARBOR_HOST=0.0.0.0` before `node server.mjs`. Find the computer's LAN IP with `ipconfig` on Windows, `ip addr` on Linux, or `ifconfig` / `ipconfig getifaddr en0` on macOS.

LAN mode also keeps `http://127.0.0.1:5573` working on the computer itself. To listen on one interface only, set `HARBOR_HOST` to that address, for example `HARBOR_HOST=192.168.68.96`. Then use that address on the computer too, because `127.0.0.1` will not listen.

The server accepts only loopback names, local interface addresses and the machine hostname in the Host header. Allow Node.js through your firewall on private or public networks, whichever your home network uses.

:::caution[LAN is plain HTTP]
LAN access is plain HTTP, so the PIN, cookies and dashboard traffic are not encrypted. Use it only on a trusted home network, never on a public or shared one. The PIN is still required, but it is not a substitute for TLS.
:::

## Access from outside your home (Cloudflare quick tunnel)

Harbor stays on loopback. A Cloudflare quick tunnel gives it a public HTTPS address without a Cloudflare account.

`tools/cloudflared.exe` (Windows) is the Cloudflare tunnel client. The binary is not committed to git. Download `cloudflared.exe` from Cloudflare and place it in `tools/` first.

From the Harbor folder:

1. Start the tunnel and keep it running: `tools\cloudflared.exe tunnel --url http://127.0.0.1:5573`
2. Copy the `https://<random>.trycloudflare.com` address it prints.
3. Start Harbor with that host name in `HARBOR_PUBLIC_HOSTS`: `HARBOR_PUBLIC_HOSTS=<random>.trycloudflare.com node server.mjs`

```powershell
# PowerShell
$env:HARBOR_PUBLIC_HOSTS="<random>.trycloudflare.com"; node server.mjs
```

`HARBOR_PUBLIC_HOSTS` takes one or more comma-separated host names. Harbor rejects every other Host name, and same-origin checks still apply.

The quick tunnel address is random, changes each time cloudflared starts, and stops working when cloudflared stops. A new tunnel name can take a minute before DNS resolvers find it. If the browser says the site is not found, wait and retry.

Anyone with the address can open the lock screen, so share it only with yourself and use a strong PIN. Failed PIN attempts behind the tunnel are limited per real client address (`Cf-Connecting-Ip`), so a remote client cannot lock out logins made directly on this computer.

Traffic is HTTPS from the browser to Cloudflare and from Cloudflare to cloudflared on this computer. The last hop to Harbor is loopback HTTP.

:::note
`/setup` accepts loopback requests only. Create or reset the PIN on the computer that runs Harbor, then unlock through the tunnel.
:::
