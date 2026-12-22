# Harbor for Android (ARM64)

Harbor runs on an ARM64 Android phone with no PC and no Windows. The app holds
the Harbor server and a WebView. Node.js runs inside the app process from a
bundled ARM64 engine. Harbor listens only on `127.0.0.1:5573` on the phone.

## What the app does

- Copies the Harbor server files (`server.mjs`, `*.mjs`, `collectors/`,
  `public/`, `skills/harbor/`, `package.json`) into the app's private storage.
  It also copies the Harbor skill scripts into `home/.agents/skills/harbor` so
  the DeepAI helper and its saved state live in app storage.
- Starts Node 26 inside the app process on `127.0.0.1:5573`. The engine comes
  from `io.github.fellow99:node-runtime:26.13.0` and the bridge from
  `io.github.fellow99:node-bridge:0.2.0` (Maven Central). Both are
  `arm64-v8a` only.
- Keeps the server alive with a foreground service (one notification). On
  Android 13 and newer, the app asks for notification permission on the first
  start.
- Opens Harbor in a WebView. Other links open in the phone browser.
- Stores the PIN hash and other Harbor data in private app storage
  (`harbor-data/`). It is not shared with other apps.

## What stays off

The phone is not Windows, so the server turns these off by itself:

- Now-playing widget and system audio spectrum (`HARBOR_AUDIO_LEVELS_DISABLED=1`
  is also set).
- Process scanning; live agent detection uses state files only.
- Windows sign-in startup and the PowerShell restart scripts.

The app also sets `HARBOR_DEPS_AUTO_INSTALL=0` and `HARBOR_MCP_AUTO_INSTALL=0`.
The app does not install the Freebuff CLI, DeepAI Code or the MCP bridge.
Windows-only panels stay empty or show that they are unavailable.

## DeepAI on Termux (optional)

DeepAI Code has no Android app, but it has an official Linux ARM64 app. The
Termux helper can install it in proot Ubuntu and run its headless server on
`127.0.0.1:3773` (loopback only). While the helper runs, it refreshes a local
MCP token for Harbor and syncs DeepAI chat state, models, and the pairing link
to Harbor through new loopback routes with the bridge token:

- `POST /api/termux/deepai/sync` stores the runtime address, sign-in state,
  model catalog, pairing link, and a compressed SQLite snapshot in app storage.
- `POST /api/termux/deepai/folder` lets Harbor's DeepAI helper create a chat
  folder inside the proot workspace.

Harbor's existing DeepAI **Chat**, **+ Agents**, and **Live agents** code then
works from the synced state. **Settings → Termux bridge** shows DeepAI status
and an **Open DeepAI sign-in** button when you need to sign in. Steps and limits
are in [`../termux/README.md`](../termux/README.md). This needs an ARM64 phone,
Termux with `proot-distro`, Wi-Fi for the first install, and about 3 GB of free
storage.

## Freebuff on Termux (optional)

The Freebuff CLI is a terminal app, so Harbor on Android cannot run it directly.
An optional bridge connects Harbor to a helper script in Termux on the same
phone:

- **Settings → Termux bridge** shows the bridge token and a **Copy setup
  commands** button. **New token** rotates the token.
- The helper (`termux/harbor-termux-bridge.mjs`) talks to Harbor over loopback
  `127.0.0.1:5573` only, with the bridge token. It starts Freebuff in `tmux` and
  reports task state back.
- Active tasks show in **Live agents** with source **Termux bridge**.
- In **+ Agents → Freebuff**, turn on **Run on Termux** to start a task.

Harbor's PIN login stays the same. The bridge routes reject non-loopback
requests and wrong tokens. Full steps, including the Termux Freebuff install
(community build `@mbanucu/freebuff`), are in [`../termux/README.md`](../termux/README.md).

## Build on GitHub (no PC needed)

The workflow `.github/workflows/android-apk.yml` builds on an Ubuntu runner
when you push changes or start it by hand:

1. Open the repository on GitHub.
2. Open **Actions**, then **Android APK**, then **Run workflow**.
3. Wait for the run to finish. It builds `Harbor.apk` (release) and
   `Harbor-debug.apk` (debug).
4. Download the `harbor-android-arm64` artifact.

The workflow checks each APK before upload:

- Every native library is under `lib/arm64-v8a/`. Other CPU types fail the
  build.
- `libnode.so`, `libc++_shared.so`, `libnode_bridge.so` and
  `libnode_host_client.so` are present.
- `assets/harbor/server.mjs`, `package.json` and `public/index.html` are
  present.

Both APKs are signed with the community key in `android/harbor-signing.p12`
(key alias `harbor`, store and key password `harbor`). Every CI build uses the
same key, so a new APK installs over an older build. This key is public in the
repository; make your own private key before you publish the app.

## Install on the phone

1. Copy the APK to the phone, or download the artifact on the phone.
2. Open the APK. Allow **Install unknown apps** for the browser or file manager
   when Android asks.
3. Open **Harbor**. On Android 13 and newer, allow **Notifications** when
   asked so the server notification shows. The first start shows
   "Starting Harbor on this phone…".
4. When Harbor is ready, open `<http://127.0.0.1:5573/setup>` in the app to
   make your PIN (4 to 8 digits), or press **Open setup** on the lock screen.
5. Unlock Harbor with the PIN.

If the phone has an old Harbor build that was signed with a different key,
Android shows **App not installed as package conflicts with an existing
package**. Uninstall the old Harbor app first, then install the new APK. This
removes the old PIN and app data.

The server keeps running after you leave the app. To stop it, close the app
from the recent apps screen, or press **Force stop** in Android settings.
If a start fails, the app shows the Node error and log lines and has a
**Restart Harbor** button.

## Limits

- ARM64 phones only (most modern phones). `minSdk` is 24 (Android 7.0).
- No Windows features: no process scan, no now-playing widget, no audio
  spectrum, no Windows startup.
- Harbor on Android reads only files that other apps on the phone make
  readable to it. Most desktop agent state does not exist on a phone, so those
  panels stay empty. Custom providers in Settings still work.
- The app has no LAN or tunnel mode; it listens on loopback only.
- The Termux bridge needs Termux, `tmux`, Node 20+ and a working Freebuff CLI
  in Termux. It runs one Freebuff task at a time. The official Freebuff npm
  package has no Android support yet; use the community Termux build.
- DeepAI on the phone is not an Android app: it runs the official Linux ARM64
  DeepAI Code server inside proot Ubuntu in Termux. It needs about 3 GB of free
  storage for the install and a DeepAI account. The helper must run for DeepAI
  to work in Harbor.
- The Node engine is built without ICU. `toLocaleString` uses the default
  number format, and `Intl` is not available on the server side.

## Local build (optional)

You need Java 17 and the Android SDK (`compileSdk 36`, build-tools 36.0.0):

```sh
cd android
gradle assembleDebug assembleRelease
```

The server files are copied into the APK at build time by the
`syncHarborAssets` Gradle task. Edit the server in the repository root; do
not copy it into `android/`.

Application ID: `com.harbor.app`. App name: **Harbor**.
