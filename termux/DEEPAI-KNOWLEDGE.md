# Harbor on Android: working notes for DeepAI

This file is the shared knowledge for DeepAI Code running under Harbor on this
Android device. Read it before you change anything. The helper saves it as
`AGENTS.md` in DeepAI's global instruction files and in each DeepAI chat folder
inside proot.

## Device and moving parts

- Android tablet or phone, ARM64, no root, no PC. Everything runs on the device.
- Termux runs the helper `~/harbor-termux-bridge.mjs` (1.1.9 or newer).
  - `run` keeps the bridge connected, starts the DeepAI server, syncs DeepAI
    state and chats to Harbor, and runs Freebuff tasks in tmux.
  - Config: `~/.config/harbor-termux-bridge.json`.
- The Harbor app (APK 1.0.4) runs Harbor's Node server in the app at
  `http://127.0.0.1:5573`. Harbor data is in the app's private storage.
  - Harbor has a PIN login. Windows-only features stay off on Android.
  - Harbor Settings -> Termux bridge shows helper status, DeepAI sign-in and the
    last Freebuff task. It updates only when you open it or tap Refresh.
- DeepAI Code 0.3.61 is the official Linux ARM64 app inside proot Ubuntu
  (proot-distro). It runs as a headless server:
  - `http://127.0.0.1:3773`, started with `ELECTRON_RUN_AS_NODE=1` and
    `T3CODE_HOME=/root/.deepai-code`.
  - App files: `/opt/DeepAI Code/` inside proot.
  - Your data: `/root/.deepai-code/` inside proot.
- DeepAI chat folders are `/root/HarborChats/deepai/<chat>` inside proot. From
  Termux they are under
  `$PREFIX/var/lib/proot-distro/containers/ubuntu/rootfs/root/HarborChats/deepai/`
  (older proot-distro: `.../installed-rootfs/ubuntu/...`).
- Freebuff CLI runs in Termux, not in proot, through the helper. On Termux it
  needs the helper's local DNS fix proxy at `127.0.0.1:18735`.

## Rules that must not break

- The bridge is loopback only and token gated. Never open it to the network.
- Never lower Harbor's PIN. Never print or save bridge tokens or DeepAI tokens
  in chat, in chat folders, or in screenshots. Secrets stay in Harbor and the
  Termux config.
- Use the real DeepAI Code app and server only (DeepAI's terms). Do not call
  DeepAI cloud APIs directly.
- No PC, no root, no Windows-only features on this device.
- Do not ask the user for secrets in chat. If a bridge token is exposed, rotate
  it with Harbor Settings -> Termux bridge -> New token.
- The user is on a tablet. Give short, simple commands, one line at a time.
  Answer briefly in simple English.

## Termux helper commands (the user runs these in Termux)

    node ~/harbor-termux-bridge.mjs run            # daily helper; prints "Bridge 1.1.9 running"
    node ~/harbor-termux-bridge.mjs deepai status
    node ~/harbor-termux-bridge.mjs deepai check   # prints no tokens
    node ~/harbor-termux-bridge.mjs deepai open    # new verified sign-in link; opens the browser
    node ~/harbor-termux-bridge.mjs deepai pair    # prints a new link only
    node ~/harbor-termux-bridge.mjs deepai start | stop | restart
    node ~/harbor-termux-bridge.mjs deepai knowledge  # reload these notes
    node ~/harbor-termux-bridge.mjs doctor

Update the helper, then start it again:

    pkill -f harbor-termux-bridge.mjs
    curl -fsSL https://raw.githubusercontent.com/WooHoooh/harbor/main/termux/harbor-termux-bridge.mjs -o ~/harbor-termux-bridge.mjs
    node ~/harbor-termux-bridge.mjs run

## DeepAI sign-in (fixed in helper 1.1.7 to 1.1.9)

- DeepAI's `/pair` page needs a 12-character one-time token (letters A-Z
  without I and O, digits 2-9). It expires after 20 minutes.
- The Harbor Bridge token is 64 hex characters. Never paste it into the DeepAI
  pairing box.
- The startup pairing link in `serve.log` expires in 5 minutes. The helper mints
  fresh tokens with DeepAI's own CLI instead.
- Helper 1.1.7 and newer check a new token against
  `POST http://127.0.0.1:3773/api/auth/browser-session` before they show a link.
- "Invalid pairing token" came from old links, used links, typing the code by
  hand, or pasting a link into the token box. `deepai open` avoids this: it
  mints a checked link and opens the browser with `termux-open-url`.
- After sign-in, Harbor needs Refresh to show DeepAI account: Signed in.
- DeepAI account file: `/root/.deepai-code/userdata/secrets/deepai-account.bin`
  inside proot.

## How Harbor and DeepAI talk

- The helper long-polls Harbor (`/api/termux/poll`, `/report`, `/ping`) with the
  bridge token. It syncs DeepAI through `/api/termux/deepai/sync` (status, MCP
  auth, models, and a SQLite snapshot of DeepAI state).
- Harbor creates chat folders under `HarborChats` and asks the helper to make
  the same folder in proot.
- DeepAI runs inside proot. Harbor's embedded Node server reaches the loopback
  DeepAI server on `127.0.0.1:3773`.
- Harbor shows DeepAI chats and Live agents from the synced SQLite snapshot.
  DeepAI's own state stays in proot.
- Freebuff tasks from Harbor (+ Agents -> Freebuff -> Run on Termux) are queued
  to the helper. The helper types the task into Freebuff CLI in tmux with the
  DNS proxy.

## Harbor repo map (for code changes)

Repo: https://github.com/WooHoooh/harbor (fork of prsevend/harbor).

- `termux/harbor-termux-bridge.mjs`: phone helper source.
- `termux/README.md`: phone setup steps.
- `termux/DEEPAI-KNOWLEDGE.md`: this file.
- `server.mjs`: Harbor HTTP server, auth, `/api/termux/*`, chat endpoints.
- `termux-bridge.mjs`: Harbor-side bridge state, DeepAI sync, folder requests.
- `conversations.mjs`: chat send for DeepAI, Freebuff and custom providers.
  DeepAI messages are limited to 8000 characters.
- `spawn.mjs`: + Agents spawn for DeepAI and Freebuff.
- `collectors/*.mjs`: read agent state (DeepAI, Freebuff, live agents, usage).
- `public/app.js`, `public/styles.css`: Harbor UI.
- `android/`: APK wrapper (`MainActivity.kt` WebView, `HarborFiles.kt`,
  `HarborRuntime.kt` embedded Node). APK builds with GitHub Actions workflow
  `.github/workflows/android-apk.yml`.
- `skills/harbor/scripts/deepai-swarm.mjs`: helper that talks to the DeepAI MCP
  and maps Harbor chat folders to `/root/HarborChats` on Termux.
- `test/*.test.mjs`: `node --test` tests.

## Limits and facts on this device

- DeepAI runs inside proot. It can read and write `/root/HarborChats/...` and
  `/root/.deepai-code/...`. It cannot edit the Harbor APK, Harbor app storage,
  or Termux files directly.
- Harbor source changes and APK builds happen outside the tablet (for example
  in a cloud workspace or on a PC). A helper-only change needs only a new helper
  file in Termux. A UI change needs a new APK.
- One Freebuff task at a time. The helper must run for Freebuff tasks and for
  DeepAI sync. If it stops for about 45 seconds, Harbor marks the running task
  failed.
- Harbor does not read Termux private storage. It only gets status, output
  tails, and the DeepAI state snapshot over loopback.
- The phone cannot be tested from the cloud. Tested against a real DeepAI Code
  0.3.61 server on Linux: pairing token mint and verify, `deepai check`,
  `deepai open`, `deepai knowledge`. Still to check on the device: DeepAI
  replies in Harbor Chat, DeepAI agents, Freebuff replies, and real account
  usage.

## Your own knowledge

Put notes for the user's own projects (for example AltFlow) in this file or in
the `AGENTS.md` of that project's chat folder. DeepAI reads the chat folder's
`AGENTS.md` at the start of each turn.
