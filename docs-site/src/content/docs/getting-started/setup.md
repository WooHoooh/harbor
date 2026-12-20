---
title: PIN and first-run setup
description: Create the PIN, unlock Harbor, manage sessions, and optionally start Harbor with Windows.
sidebar:
  order: 3
---

The PIN is never stored in source. Browser setup (`/setup`) and `scripts/set-pin.mjs` write a salted scrypt hash to the data directory (the same place as `connections.json`; set `HARBOR_DATA_DIR` to move it). The dashboard reads that hash at login.

## Browser setup

Open <http://127.0.0.1:5573/setup> in a browser on the computer that runs Harbor. Setup accepts loopback requests only (not LAN addresses, tunnels, or forwarded requests).

On a new installation:

1. Choose a PIN of 4 to 8 digits and type it again to confirm.
2. Optionally tick **Start Harbor when I sign in to Windows**. Windows then shows one administrator permission prompt (UAC).
3. Press **Finish setup**. Harbor saves the PIN hash, unlocks this browser and opens the dashboard.

When Harbor is already set up, `/setup` shows a Windows startup switch for an unlocked browser, or a link to the lock screen otherwise.

Browser setup only creates the first PIN; it cannot replace an existing PIN. Change the PIN from Settings in the unlocked app. This signs out every other session. If you forget the PIN, run `node scripts/set-pin.mjs --reset` from the Harbor folder and run setup again.

## Start with Windows (optional)

The checkbox in setup adds one registry value on this computer:

- **Key:** `HKEY_LOCAL_MACHINE\Software\Microsoft\Windows\CurrentVersion\Run`
- **Name:** `Harbor`
- **Value:** `wscript.exe "<Harbor folder>\scripts\start-hidden.vbs"`

The registry key needs administrator rights, so setup uses one UAC prompt. If you cancel the prompt, the PIN is still saved and Harbor is ready; setup shows the error and a **Try again** button.

`scripts/start-hidden.vbs` starts `node server.mjs` without a console window and writes server output to `data\startup.log`. If Harbor is already running when Windows starts it, the new copy exits and logs the port conflict; that is harmless.

To turn the feature off later, reopen `/setup` while Harbor is unlocked and press **Turn off start with Windows**, or delete the `Harbor` value from the Run key. This option is available on Windows only.

## Command-line PIN setup

Run the setup script from the Harbor folder:

```sh
node scripts/set-pin.mjs                    # prompt for the PIN
HARBOR_PIN=<pin> node scripts/set-pin.mjs   # read from the environment
node scripts/set-pin.mjs <pin>              # read from the argument
node scripts/set-pin.mjs --reset            # clear trusted devices and sessions
```

Prefer the prompt or `HARBOR_PIN`. A PIN passed as an argument stays in shell history.

`--reset` clears every device UDID and session, so all devices must unlock again. Use it when a device is lost or the PIN is forgotten, then set a new PIN.

## Sessions and cookies

A successful login sets two cookies:

- **Session cookie:** `HttpOnly`, `SameSite=Strict`, valid for 30 days.
- **Device UDID cookie:** `HttpOnly`, `SameSite=Strict`, valid for 1 year. The UDID is generated on first unlock and recorded as a trusted device.

Change the PIN from the unlocked app, which calls `POST /api/auth/change-pin`. Logging out clears the session cookie; the device UDID remains until it expires or is cleared with `--reset`.

:::note
PIN auth is one shared secret per Harbor installation, not per-user accounts. See [Limits](/harbor/docs/reference/limits/) for the full list.
:::
