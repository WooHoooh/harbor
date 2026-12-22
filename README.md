 <p align="center">
  <img src="./site/assets/harbor-mark.svg" alt="harbors logo" width="160">
</p>

<h1 align="center">Harbor</h1>

<p align="center">
  Harbor is a local dashboard for AI coding agents. It reads state already on
this machine and shows running agents, token usage, models, provider connections
and limits on one page. It uses Node built-ins only: no runtime dependencies and
no build step. The small `package.json` only holds metadata and start/test
scripts.
</p>

The server binds to loopback by default; LAN access is opt-in. Harbor sends
network requests only for features that need them: model discovery and chat for
providers you configure, Test connection, now-playing cover art lookup, the
update check/install, dependency installs when a tool is missing (the Harbor
skill, Freebuff CLI, Freebuff MCP bridge, and DeepAI Code, at startup or from
Settings), and the Freebuff usage lookup.

The app is locked until you enter the PIN. Before login it shows only the lock
screen, and every `/api` route except the auth endpoints returns `401`.

## Harbor Docs
if this readme seems confusing, please go to https://prsevend.github.io/harbor/docs for more information.

## Requirements

- Node 26 or newer.
- A modern browser.
- Optional local coding apps for local providers. A fresh clone starts with
  the server, Settings, custom provider chat, and file collectors for data
  that exists on your machine. Harbor bundles the Harbor skill (`skills/harbor`)
  and can install the Freebuff CLI, the Freebuff MCP bridge, and DeepAI Code
  when they are missing. Harbor does not bundle OpenCode, Claude, or Codex.
  Freebuff and DeepAI sign-in stay in their own apps.

### Platform support

- Windows 10/11: full feature set. Process scanning, the now-playing widget,
  background audio spectrum, Windows sign-in startup, and the PowerShell restart
  scripts are Windows-only.
- macOS and Linux: the server, dashboard, Settings, custom provider chat, and
  file-based collectors run. Windows-only panels stay empty or say they are
  unavailable, and live agent detection uses state files alone.
- Android (ARM64 phones): an optional app in `android/` runs the server on the
  phone at `127.0.0.1:5573` with no PC. It uses a bundled Node 26 engine. It
  needs no Windows, root or Termux. Windows-only features stay off. An optional
  Termux bridge lets you run Freebuff tasks and DeepAI Code from Harbor on the
  phone. See
  [Android app](#android-app-arm64-phones), [`android/README.md`](android/README.md)
  and [`termux/README.md`](termux/README.md).
- Bun is only needed for `ccusage` token totals. zstd or Node zstd support is
  needed for compressed DeepAI logs. Freebuff live totals use the OS keychain
  and the Freebuff CLI. Missing optional tools give a note or estimate instead
  of stopping Harbor.

### Harbor skill and coding dependencies

Harbor bundles the **Harbor skill** in `skills/harbor/`. It is the renamed
`xqc-swarm` skill. The skill runs role agents as separate DeepAI Code
conversations and hands single tasks to the Freebuff CLI through the
`freebuff-mcp` bridge. Its helper scripts need only Node.

The installer copies the skill to `~/.agents/skills/harbor`, renames an old
`~/.agents/skills/xqc-swarm` folder and keeps its `.state` files, updates
`xqc-swarm` mentions in `~/.agents/AGENTS.md`, the `freebuff` skill, DeepAI
Code's generated `AGENTS.md` copies, and DeepAI Code cache files, and registers
the `harbor` and `freebuff` MCP servers in `~/.agents/mcp.json`. It removes the
old `xqc-swarm` MCP entry.

Harbor checks the dependencies at startup and installs missing pieces in the
background. Open **Settings > Harbor skill and dependencies > Install
dependencies** to run the same checks and installs on demand. The installer
runs these steps:

- **Harbor skill**: copies `skills/harbor/` and updates the MCP config.
- **Freebuff CLI**: runs `npm install --global freebuff@latest` when
  `freebuff` is missing. Run `freebuff login` once after install.
- **Freebuff MCP bridge**: runs `npm install --global freebuff-mcp@latest`. If
  the global install fails, Harbor installs the bridge under `<data>/mcp` for
  the current user and remembers the path in `data/mcp-bridge.json`.
- **DeepAI Code**: downloads and runs the official DeepAI Code installer on
  Windows, installs the disk image on macOS, and installs the official
  AppImage to `~/.local/bin/deepai-code` on Linux. Open DeepAI Code once and
  sign in.

Set `HARBOR_DEPS_AUTO_INSTALL=0` to skip the extra startup installs (skill,
Freebuff CLI, DeepAI Code). Set `HARBOR_MCP_AUTO_INSTALL=0` to skip the
Freebuff MCP bridge install, or set `HARBOR_FREEBUFF_BRIDGE` to use a bridge
path you manage. The Freebuff card still shows an Install MCP button while the
bridge is missing. `POST /api/dependencies/install` runs all steps, and
`GET /api/dependencies` reports their status.

The helper paths default to `~/.agents/skills/harbor/`. Harbor falls back to
an existing `~/.agents/skills/xqc-swarm/` folder until it is renamed. Set these
variables when your files live in another folder:

| Variable | Used for | Default path |
| --- | --- | --- |
| `HARBOR_SKILL_DIR` | Harbor skill folder | `~/.agents/skills/harbor` |
| `HARBOR_AGENTS_MCP` | Agent MCP config | `~/.agents/mcp.json` |
| `HARBOR_DEEPAI_APP` | DeepAI Code desktop executable | Platform default |
| `HARBOR_DEEPAI_HELPER` | DeepAI chat, titles, and agent spawn (`deepai-swarm.mjs`) | `~/.agents/skills/harbor/scripts/deepai-swarm.mjs` |
| `HARBOR_FREEBUFF_CONTACT` | Freebuff agent spawn (`freebuff-contact.mjs`) | `~/.agents/skills/harbor/scripts/freebuff-contact.mjs` |
| `HARBOR_FREEBUFF_LOCK` | Freebuff spawn lock file | `~/.agents/skills/harbor/.state/freebuff-contact.lock` |

Freebuff chat uses the Freebuff CLI and the npm `freebuff-mcp` bridge. Harbor
looks for the Freebuff CLI at `~/.config/manicode/freebuff.exe` on Windows,
`~/.config/manicode/freebuff` on macOS/Linux, in the npm global folder, on
`PATH`, or at `HARBOR_FREEBUFF_CLI`. OpenCode chat uses the OpenCode CLI
(`HARBOR_OPENCODE_EXE`) and its local database or a saved key. Custom providers
added in Settings need no local helper. They call the base URL you save with
the OpenAI or Anthropic SDK shape.

## Start

Get the files from GitHub and start the server:

```sh
git clone https://github.com/prsevend/harbor.git
cd harbor
node server.mjs
```

Open <http://127.0.0.1:5573>. On the first run, open
<http://127.0.0.1:5573/setup> (the lock screen also has an Open setup button)
to create your PIN and choose whether Harbor starts with Windows. Windows: you
can also run `start.cmd` (or `harbor-lan.bat` for local-network access).
macOS/Linux: run `./start.sh` (use `chmod +x start.sh` once if needed).

Only one Harbor instance should run at a time. After changing server code or
upgrading Harbor, close every old Harbor window first, then start Harbor once.
An old server that keeps running holds the port and serves the old code, and on
Windows a new Harbor can still bind `127.0.0.1:5573` next to it, so
`http://127.0.0.1:5573` looks updated while LAN requests still reach the stale
server.

Before binding, Harbor opens a TCP connection to the configured port on
`127.0.0.1`, `::1` and the machine's own interface addresses. If anything
answers, Harbor prints an error with the port, the addresses that answered, and
how to fix it, then exits with code 1. Harbor never stops processes on its own.
A refused connection is the only answer it reads as free. A probe that times out
or errors is reported at startup but does not prove the port is taken; the bind
itself still decides and reports `EADDRINUSE` or exits non-zero.

To restart on Windows without hunting for windows by hand, run `restart-lan.cmd`
(wrapper for `scripts/restart-harbor.ps1`). It stops only `node` processes
whose script argument is this project's `server.mjs` and that listen on port
5573, waits for the port to free, then starts Harbor in LAN mode. If anything
else listens on the port, or a node process there runs a different script (even
`unrelated-server.mjs`), it stops nothing and says so. Options:
`.\scripts\restart-harbor.ps1 -Local` (loopback only),
`-Port 5580`, `-WhatIf` (list what would be stopped, change nothing).

To tell instances apart, `GET /api/auth/status` and `GET /api/health`
include `service`, `apiVersion`, `serverVersion`, `startedAt` and `pid`, and
`GET /api/version` returns the same without a session. The current API version
is `2`. An older build returns `/api/auth/status` as 404 or without
`apiVersion`, which means a stale server is still answering. The startup log
prints the same identity:

```sh
curl -s http://127.0.0.1:5573/api/version
```

If no PIN is configured yet, the app stays locked and shows Open setup. Open
<http://127.0.0.1:5573/setup> on this computer to create one in the browser, or
run `node scripts/set-pin.mjs` (see [PIN and sessions](#pin-and-sessions)).

To use another port, set `HARBOR_PORT`. The legacy `AGENT_DECK_PORT` remains
supported when `HARBOR_PORT` is unset. On sh:
`HARBOR_PORT=5580 node server.mjs`. On PowerShell:
`$env:HARBOR_PORT=5580; node server.mjs`. The server listens on `127.0.0.1`
only by default.

### Android app (ARM64 phones)

Harbor has an Android app in `android/`. It runs the server on the phone, on
`127.0.0.1:5573`, and shows the dashboard in a WebView. You do not need a PC or
Windows. Build it with GitHub Actions on Ubuntu and install the APK:

1. On GitHub, open **Actions > Android APK > Run workflow**.
2. Wait for the run to finish, then download the `harbor-android-arm64`
   artifact. It holds `Harbor.apk` (release) and `Harbor-debug.apk` (debug).
3. Open an APK on the phone and allow install from that source.
4. Open **Harbor**, then open `http://127.0.0.1:5573/setup` in the app to make
   your PIN.

The app sets `HARBOR_HOST=127.0.0.1`, `HARBOR_PORT=5573`,
`HARBOR_DATA_DIR` in private app storage, `HARBOR_AUDIO_LEVELS_DISABLED=1`,
`HARBOR_DEPS_AUTO_INSTALL=0` and `HARBOR_MCP_AUTO_INSTALL=0`. The process scan,
now-playing widget, audio spectrum, Windows startup and PowerShell scripts stay
off. Only ARM64 (`arm64-v8a`) phones are supported (Android 7.0 or newer). The
workflow checks that each APK contains ARM64 libraries only. Details are in
[`android/README.md`](android/README.md).

#### Termux bridge (Freebuff)

Harbor on Android can start Freebuff CLI tasks with a helper script in Termux
on the same phone. The helper long-polls Harbor on `127.0.0.1:5573` (loopback
only, bridge token), runs Freebuff in a `tmux` session, and reports status.
Active tasks show in **Live agents** with source **Termux bridge**. In **+ Agents
> Freebuff**, turn on **Run on Termux** to send a task. Harbor Settings has a
**Termux bridge** section with the token and copyable setup commands. The
bridge uses the same PIN login and opens nothing to the network. Setup steps
are in [`termux/README.md`](termux/README.md).

The same Termux bridge can also install DeepAI Code's official Linux ARM64 app
inside proot Ubuntu and run its headless server on the phone (`127.0.0.1:3773`,
loopback only). The helper keeps a local DeepAI sign-in token fresh and syncs
DeepAI chats, models, and sign-in state to Harbor, so **Chat**, **+ Agents →
DeepAI**, and **Live agents** work on the phone. In **Settings → Termux
bridge**, tap **Open DeepAI sign-in** and sign in with your DeepAI account in
the phone browser. This is optional and needs about 3 GB of free storage and an
ARM64 phone. See [`termux/README.md`](termux/README.md).

### Access from a phone (LAN)

To use Harbor from a phone or another device on the same home network, close any
other Harbor window, then double-click `harbor-lan.bat` on Windows. It stops a
running Harbor and starts LAN mode. The `Harbor listening on ...` line shows the
exact addresses to open, for example `http://192.168.68.96:5573/`. If Harbor
cannot bind a LAN address in LAN mode, it reports an error and stops instead of
leaving a loopback-only server running. `start-lan.cmd` starts a fresh LAN
instance, `restart-lan.cmd` restarts in LAN mode, and `start-lan.sh` does the
same on macOS/Linux. You can also set `HARBOR_HOST=0.0.0.0` before
`node server.mjs`. Find the computer's LAN IP with `ipconfig` on Windows,
`ip addr` on Linux, or `ifconfig` / `ipconfig getifaddr en0` on macOS.

LAN mode also keeps `http://127.0.0.1:5573` working on the computer itself. To
listen on one interface only, set `HARBOR_HOST` to that address, for example
`HARBOR_HOST=192.168.68.96`; then use that address on the computer too, because
`127.0.0.1` will not listen. The server accepts only loopback names, local
interface addresses and the machine hostname in the Host header. Allow Node.js
through your firewall on private or public networks, whichever your home network
uses.

LAN access is plain HTTP, so the PIN, cookies and dashboard traffic are not
encrypted. Use it only on a trusted home network, never on a public or shared
one. The PIN is still required, but it is not a substitute for TLS.

### Access from outside your home (Cloudflare quick tunnel)

Harbor stays on loopback. A Cloudflare quick tunnel gives it a public HTTPS
address without a Cloudflare account. `tools/cloudflared.exe` (Windows) is the
Cloudflare tunnel client. The binary is not committed to git; download
`cloudflared.exe` from Cloudflare and place it in `tools/` first. From this
folder:

1. Start the tunnel and keep it running:
   `tools\cloudflared.exe tunnel --url http://127.0.0.1:5573`
2. Copy the `https://<random>.trycloudflare.com` address it prints.
3. Start Harbor with that host name in `HARBOR_PUBLIC_HOSTS`:
   `HARBOR_PUBLIC_HOSTS=<random>.trycloudflare.com node server.mjs`
   On PowerShell: `$env:HARBOR_PUBLIC_HOSTS="<random>.trycloudflare.com"; node server.mjs`.

`HARBOR_PUBLIC_HOSTS` takes one or more comma-separated host names. Harbor
rejects every other Host name, and same-origin checks still apply. The quick
tunnel address is random, changes each time cloudflared starts, and stops
working when cloudflared stops. A new tunnel name can take a minute before DNS
resolvers find it; if the browser says the site is not found, wait and retry.
Anyone with the address can open the lock screen, so share it only with
yourself and use a strong PIN. Failed PIN attempts behind the tunnel are
limited per real client address (`Cf-Connecting-Ip`), so a remote client
cannot lock out logins made directly on this computer. Traffic is HTTPS
from the browser to Cloudflare and from Cloudflare to cloudflared on this
computer; the last hop to Harbor is loopback HTTP.

## PIN and sessions

The PIN is never stored in source. Browser setup (`/setup`) and
`scripts/set-pin.mjs` write a salted scrypt hash to the data directory (the same
place as `connections.json`; set `HARBOR_DATA_DIR` to move it). The dashboard
reads that hash at login.

### Browser setup

Open <http://127.0.0.1:5573/setup> in a browser on the computer that runs
Harbor. Setup accepts loopback requests only (not LAN addresses, tunnels, or
forwarded requests). On a new installation:

1. Choose a PIN of 4 to 8 digits and type it again to confirm.
2. Optionally tick **Start Harbor when I sign in to Windows**. Windows then
   shows one administrator permission prompt (UAC).
3. Press **Finish setup**. Harbor saves the PIN hash, unlocks this browser and
   opens the dashboard.

When Harbor is already set up, `/setup` shows a Windows startup switch for an
unlocked browser, or a link to the lock screen otherwise. Browser setup only
creates the first PIN; it cannot replace an existing PIN. Change the PIN from
Settings in the unlocked app (this signs out every other session). If you
forget the PIN, run `node scripts/set-pin.mjs --reset` from this folder and run
setup again.

### Start with Windows (optional)

The checkbox in setup adds one registry value on this computer:

- Key: `HKEY_LOCAL_MACHINE\Software\Microsoft\Windows\CurrentVersion\Run`
- Name: `Harbor`
- Value: `wscript.exe "<Harbor folder>\scripts\start-hidden.vbs"`

The registry key needs administrator rights, so setup uses one UAC prompt. If
you cancel the prompt, the PIN is still saved and Harbor is ready; setup shows
the error and a **Try again** button. `scripts/start-hidden.vbs` starts
`node server.mjs` without a console window and writes server output to
`data\startup.log`. If Harbor is already running when Windows starts it, the
new copy exits and logs the port conflict; that is harmless. To turn the
feature off later, reopen `/setup` while Harbor is unlocked and press **Turn off
start with Windows**, or delete the `Harbor` value from the Run key. This option
is available on Windows only.

### Command-line PIN setup

Run the setup script from this folder:

```sh
node scripts/set-pin.mjs                    # prompt for the PIN
HARBOR_PIN=<pin> node scripts/set-pin.mjs   # read from the environment
node scripts/set-pin.mjs <pin>              # read from the argument
node scripts/set-pin.mjs --reset            # clear trusted devices and sessions
```

Prefer the prompt or `HARBOR_PIN`; a PIN passed as an argument stays in shell
history. `--reset` clears every device UDID and session, so all devices must
unlock again. Use it when a device is lost or the PIN is forgotten, then set a
new PIN.

A successful login sets:

- A session cookie: `HttpOnly`, `SameSite=Strict`, valid for 30 days.
- A device UDID cookie: `HttpOnly`, `SameSite=Strict`, valid for 1 year. The
  UDID is generated on first unlock and recorded as a trusted device.

Change the PIN from the unlocked app, which calls `POST /api/auth/change-pin`.
Logging out clears the session cookie; the device UDID remains until it expires
or is cleared with `--reset`.

## Chat

The chat workspace is full-bleed below the header: no outer window card, no
inset frame and no cramped horizontal split. The Chat header is a little
shorter than other pages on desktop. On desktop, Hide chats and Show chats in
the header fold and reopen the conversations rail; the floating Chats button
is mobile-only. The sidebar collapses and expands with an animation, and
sessions and usage open in a slide-in drawer. On phones the shell header is
one compact row, the chat header is one slim row with icon-only actions, and
the composer is one toolbar row. Sessions and usage open in a slide-in drawer.
On narrow screens and short landscape viewports the layout stacks and keeps
the composer reachable.

Chat can run DeepAI, OpenCode, Freebuff and custom provider models. The model
picker lists each provider that is set up, with effort where the provider
supports it. Custom providers use the OpenAI SDK (`/chat/completions`) or the
Anthropic SDK (`/v1/messages`); their chat list is stored in
`data/custom-chats.json` on this machine. Harbor loads custom models from the
provider's models endpoint. If that endpoint is blocked (for example an IP
allowlist error) or returns no chat models, Harbor tries the gateway's public
`/api/pricing` list and shows the API error under the model picker in Chat.
Select-like controls use custom dropdowns instead of native `<select>` elements.

New DeepAI and Freebuff chats get their own working folder under
`HarborChats`, next to the Harbor folder (on this computer,
`C:\Users\flsyz\HarborChats\deepai\<chat>` and
`C:\Users\flsyz\HarborChats\freebuff\<chat>`). Agents start in that folder, so
they do not work in the Harbor app folder. Set `HARBOR_CHATS_DIR` to use a
different base folder. Chats that already exist keep their current folder.
DeepAI replies shown in Harbor have advertising and tracking links removed
(such as `trygravity.ai` click links), along with the broken sign-up label left
by the removed link. When a new DeepAI chat starts without a custom title,
Harbor asks DeepAI to generate a title from the conversation through the local
MCP `regenerate_title` action. The first message stays as the fallback title
if title generation is unavailable. If you scroll up while a reply is still
running, new tool activity stays in place and does not move your view. Scroll
back to the bottom or press Jump to latest to follow new output again.

The `+` button in the composer and on the new-chat form attaches files such as
PNG, DOCX, PDF and text. You can also paste an image into the chat box or drag
and drop files onto it. Images show a thumbnail in the attachment tray. Files
upload to `data/uploads/` (12MB each, 8 per message) and their local paths are
added to the prompt so the agent can read them. Files are stored only on this
machine; nothing is sent until you press Send or Start chat.

While a reply is running, the composer stays open. Press Enter or the Queue
button to queue a message above the composer; the queue is saved in this
browser for each conversation. Each queued message has Send now, Edit and
Delete, and Clear all removes the queue. Send now interrupts a running reply
and sends that message at once. Use Interrupt to stop the running reply
without sending the queue. Queued messages send one at a time when the reply
finishes; after Interrupt the queue waits until you send a message or press
Send now. Interrupt stops DeepAI, OpenCode and custom provider replies;
Freebuff replies cannot be interrupted from Harbor yet. Custom provider
messages send text attachments inline when the file is text. PNG, JPG, GIF and
WebP images up to 5MB each are sent as image blocks, so the model must accept
image input. Other files are not sent to the API provider.

## + Agents

`+ Agents` (the Agents button in Chat, or Alt+A) spawns DeepAI agents or a
Freebuff task and shows the started chats and any failures.

- **DeepAI** starts real DeepAI Code chats in the local app. Each chat or
  role team gets a new folder under `HarborChats`. Pick 1 to 10 agents, a model
  and an effort. Count 1 or 2 starts separate chats; count 3 to 10 starts a
  role team through the Harbor skill helper (`deepai-swarm.mjs`). Up to 10 DeepAI
  agents run at once. Each started chat has an Open chat button and also
  appears in Chat. The dialog shows the app status and free slots before you
  spawn.
- **Freebuff** starts one local Freebuff task at a time in a new folder under
  `HarborChats`. The chat appears in Chat when Freebuff creates it.

OpenCode is not offered in `+ Agents`.

## Appearance

The page background is a Vanta.js dots field. Vanta and its renderer are
vendored under `public/vendor/` and loaded from disk; there is no CDN request.
The theme switch is in Settings. The audio equalizer (48 bars) uses the active
theme's accent colour. Auto equalizer is on by default. On Windows, Harbor
reads the real sound output of this computer with WASAPI loopback and draws 48
frequency bands from it at 60 frames per second. Each bar uses bright accent
highlights, smoothed attacks, slow releases and held peak caps so spikes stand
out and fall smoothly. Harbor samples the helper at a steady rate and keeps the
last levels for up to 1.4 seconds during short gaps instead of flashing to the
animated fallback. The bars follow the music in Helium, Spotify or any
other app, and also sound that has no media session. Harbor keeps only the
spectrum levels; it does not record audio. The helper starts when a browser
uses the audio background and stops after 15 seconds without requests. Set
HARBOR_AUDIO_LEVELS_DISABLED=1 to turn it off. On other systems, or when
loopback capture is unavailable, the bars fall back to the now-playing media
session and an animated pattern. For live capture from a tab, screen or
microphone, start listening from Settings > Themes > Audio and pick Tab or
screen audio or Microphone. With Tab or screen audio, the browser shows its
own sharing bar while Harbor listens; a web page cannot hide that bar. Use
Stop sharing in the bar or Stop listening in Harbor to end capture. Turn Auto
equalizer off in the Audio menu or the audio background controls to keep dots
until you choose Equalizer. Picking Dots while sound plays also turns Auto
equalizer off. The audio button in the top bar, and the same button inside
Chat, switches between the audio background and plain dots at any time. When
an audio background is active, both the dots and the audio equalizer stay
behind the app shell: text, cards and controls always paint above them.

Dashboard, Agents, Usage, Models, Limits, and Settings use the full width of
the main area, so cards and grids stretch on wide screens. Chat messages,
page intros, and help text keep a readable measure.

The Dashboard has a Model spend card with one combined Spent & saved value for
all providers. Freebuff contributes its account saved value against API prices.
DeepAI is estimated at current Claude Code API list prices (Claude Sonnet 5.5:
$2 input, $10 output and $0.10 cache read per 1M tokens) from DeepAI's local
usage-model-rates.json. Any other provider without a reported USD cost is
estimated at its own model API list prices. Reported costs from local providers
and ccusage are used when present. Provider rows show each contribution and
mark estimated values.

The Usage token chart has quick ranges (1D, 7D, Months, 90D, Years) and a
Custom range with From and To dates. Custom ranges use UTC days and allow up to
731 days. Reversed dates adjust themselves, and the chart, totals, average and
provider breakdown all use the selected dates.

The chat page uses an opaque reading surface in plain style; when the audio
background is active, the Chat surface turns translucent so the bars and dots
show through behind a dimmed layer while text stays readable. Replies render
Markdown: headings, bold, italic,
strikethrough, links, bullet and numbered lists, task lists, tables, quotes,
inline code, and fenced code blocks with a Copy button. Rename a chat from its
title pencil, the context menu, or `POST /api/chat/title`. Right-click the chat
message list for actions: copy a message or the chat, select all, rename,
expand or collapse details, scroll to the latest message, and zoom the
conversation (80-160%, saved per browser).

A now-playing widget in the bottom-right follows the Windows media session
(Helium/YouTube Music, Spotify and other desktop players) with transport
controls and progress. Drag its header to move it anywhere in the window; the
position is saved in this browser. Turn it off or back on with Music widget in
Settings. During short gaps such as a track change it keeps the last track
instead of flashing offline. When a track changes, the local server looks up
its cover art on YouTube Music (fallback: iTunes Search), downloads the image
and returns it inline as a data URL; the page itself makes no remote image
requests.

## Data sources

Defaults follow the current user's home folder (`%USERPROFILE%` on Windows), so
Harbor works for any user account. Set the matching `HARBOR_*` environment
variable to point at another location.

- Claude: `~/.claude/projects` and `~/.claude/sessions`
  (`HARBOR_CLAUDE_PROJECTS`, `HARBOR_CLAUDE_SESSIONS`).
- Codex: `~/.codex/sessions` and `~/.codex/models_cache.json`
  (`HARBOR_CODEX_DIR`, `HARBOR_CODEX_MODELS_CACHE`).
- OpenCode: `~/.local/share/opencode/opencode.db` (`HARBOR_OPENCODE_DB`,
  `HARBOR_OPENCODE_EXE`). Read-only; it is not a `+ Agents` target.
- DeepAI: `~/.deepai-code/userdata/statev2.sqlite` (`HARBOR_DEEPAI_DB`,
  `HARBOR_DEEPAI_PI_DIR`, `HARBOR_DEEPAI_DSH_DIR`, `HARBOR_DEEPAI_THREADS`,
  `HARBOR_DEEPAI_RUNTIME`, `HARBOR_DEEPAI_AUTH`, `HARBOR_DEEPAI_HELPER`,
  `HARBOR_DEEPAI_APP`, `HARBOR_DEEPAI_ACCOUNT`, `HARBOR_DEEPAI_MODELS_JSON`).
- Chat folders: `HarborChats/` next to the Harbor folder (`HARBOR_CHATS_DIR`).
- Freebuff: `~/.config/manicode/` and its local agent state
  (`HARBOR_MANICODE_DIR`, `HARBOR_FREEBUFF_AGENTS`, `HARBOR_FREEBUFF_BRIDGE`,
  `HARBOR_FREEBUFF_CLI`, `HARBOR_FREEBUFF_CONTACT`, `HARBOR_FREEBUFF_LOCK`,
  `HARBOR_FREEBUFF_METADATA`, `HARBOR_FREEBUFF_PACKAGE`,
  `HARBOR_FREEBUFF_DESKTOP_STATE`, `HARBOR_FREEBUFF_MCP_DIR`,
  `HARBOR_MCP_AUTO_INSTALL`, `HARBOR_DEPS_AUTO_INSTALL`, `HARBOR_SKILL_DIR`,
  `HARBOR_AGENTS_MCP`). Freebuff Total
  tokens and the daily usage chart use live account lifetime totals that
  combine Freebuff Desktop, CLI and web usage (with saved USD, peak day,
  current and longest streak, and recent 7 days). Local CLI chat/log estimates
  remain in Recent local CLI sessions and notes and are not added again. Live
  figures are fetched through the local Freebuff CLI sign-in stored in the OS
  keychain, using bundled Bun. If that is unavailable, Harbor shows local
  estimates with a note.
- Live agents: coding-agent processes on Windows plus DeepAI and Freebuff
  thread state files. DeepAI and Freebuff chat status follows real turn
  evidence and fresh launch activity; stale local launch registry entries no
  longer keep finished chats marked working. Active Freebuff tasks reported by
  the Termux bridge helper on Android (`data/termux-bridge.json`) also appear,
  with source **Termux bridge**.
- Usage detection: Harbor ports the path detection from the ccusage adapters
  and tokscale (see `usage-sources.mjs`) and checks about 20 coding sources
  read-only (opencode, deepai, freebuff, codex, claude, copilot, amp,
  antigravity, cline, codebuff, droid, dsh, gemini, goose, grok, hermes, kilo,
  kimi, openclaw, pi, qwen, zcode). No provider is hardcoded: a provider shows
  up only when its local files exist. ccusage then reads token usage for the
  detected sources.
- Model catalog: full DeepAI and Freebuff lists, plus models from detected
  sources. DeepAI models and Theos costs load from the local DeepAI Code
  catalog when it exists; Codex names and efforts refresh from the local cache.
  In Chat, the model picker groups models under a provider heading with a
  divider for each provider. Models are grouped into provider and family
  branches in the Models view, all starting collapsed. Search filters model
  rows without opening branches; Expand all and Collapse all apply to every
  branch, and open state persists through auto refresh.

Reads are read-only. If a source is missing, its panel shows an empty or zero
state instead of inventing activity.

## Connections and settings

Open Settings from the sidebar or the top bar. The same drawer has the theme
switch, an Updates button to install a newer Harbor release while keeping
data and settings, and a Connections rail. Pick a provider in the rail or pick
Add provider to choose an inactive built-in or add a custom one.

- Claude and Codex: save an API key and an optional base URL.
- OpenCode: save an API key and base URL, or rely on the local database.
- Other detected sources: read from their local files; there is no key field.
- DeepAI and Freebuff: detected from their local runtime; there is no key field.
  When the Freebuff MCP bridge is missing, the Freebuff card has an Install MCP
  button that runs the bridge install and refreshes the connection. The Harbor
  skill and dependencies card checks and installs the skill, Freebuff CLI,
  Freebuff MCP bridge, and DeepAI Code.
- Custom providers: choose the OpenAI SDK or the Anthropic SDK, give a name,
  an optional base URL, and an optional API key. A custom provider never needs
  a key. Saved custom providers appear in the Chat model picker with the chat
  models their API lists.

Connections are stored in `data/connections.json` with owner-only permissions.
Set `HARBOR_DATA_DIR` to use another data directory. Version 1 stores load as
before; changes write version 2 with hidden built-ins and custom providers. API
responses return a masked key, never the full value.

Remove hides a built-in provider and deletes its saved key. `/api/providers`
lists hidden built-ins so they can be restored. Custom providers are deleted
when removed.

Test connection asks the server to check the provider. Claude, Codex and
OpenCode call that provider's `/v1/models` endpoint, using the saved base URL or
the provider default. DeepAI and Freebuff checks stay local. Custom providers
call `/models` for OpenAI SDK or `/v1/models` for Anthropic SDK, without a key
when none is saved. Chat and model discovery make outbound requests to the
custom provider base URL you save (and to its public `/api/pricing` list when
the models endpoint fails). Those requests, connection checks, the update
check, dependency installs (npm for the Freebuff CLI and MCP bridge, the
official DeepAI Code installer download, at startup, from Settings, or during
an update), and the Freebuff usage lookup are the only outbound requests Harbor
makes.

The update button checks `prsevend/harbor` on GitHub and copies the newer
release over the install while skipping `data/`, `.git/`, `node_modules/`, and
`.env*` files. After copying, it updates the bundled Harbor skill and runs
`npm install --global freebuff-mcp@latest` when the Freebuff MCP bridge is
missing, so Freebuff chat, the Harbor skill, and agent spawning keep working
after an update. Harbor runs the same checks at startup when pieces are
missing. If needed, it installs the bridge under `<data>/mcp` for the current
user, then remembers the path in `data/mcp-bridge.json`. Restart Harbor after
an update. To install the bridge manually, run the same npm command in a
terminal or use the Install MCP button in Settings.

## Privacy

- The HTTP server binds to `127.0.0.1` only by default. LAN mode is opt-in with
  `HARBOR_HOST` and is served over plain HTTP; use it on a trusted network only.
- The PIN is stored as a hash, never as plaintext, and never in source.
- Session and device cookies are `HttpOnly` and `SameSite=Strict`, so page
  scripts cannot read them.
- Full keys are not returned by `/api/state` or `/api/connections`.
- Local logs and databases are read, not modified.
- Freebuff account activity is read through the local CLI sign-in. Harbor never
  stores or displays credentials.
- Runtime state lives in `data/` (PIN hash, connections, caches, logs,
  uploads, custom provider chats, and the optional local Freebuff MCP bridge in
  `data/mcp` with its path in `data/mcp-bridge.json`). `.gitignore` excludes `data/*` except
  `data/.gitkeep`, `.env*` files and `tools/cloudflared.exe`. Never commit
  `data/auth.json`, `data/connections.json` or `data/custom-chats.json`.
- Custom provider chats send your messages and saved API key directly to the
  provider base URL you configure. Harbor does not proxy them elsewhere.
- No analytics, telemetry, CDN assets or remote fonts.

## API

All `/api` routes except `/api/version`, the `/api/auth/*` endpoints and the
loopback-only `/api/setup*` endpoints return `401` until the request has a valid
session. `/api/setup/status` and `/api/setup` work before a PIN exists, but only
from loopback without tunnel or proxy headers. `/api/setup/startup` needs an
unlocked session.

| Path | Method | Purpose |
| --- | --- | --- |
| `/api/version` | GET | `service`, `apiVersion`, `serverVersion`, `startedAt`, `pid` (no session needed) |
| `/api/auth/status` | GET | Whether a PIN is configured and whether this session is unlocked; also carries the identity fields above |
| `/api/auth/login` | POST | Verify the PIN and issue session and device cookies |
| `/api/auth/logout` | POST | Clear the session |
| `/api/auth/change-pin` | POST | Change the PIN for an unlocked session |
| `/api/setup/status` | GET | Setup state, device ID and Windows startup status (loopback only) |
| `/api/setup` | POST | Create the PIN and optionally enable Windows startup (loopback only; repeats need a session) |
| `/api/setup/startup` | POST | Turn Windows startup on or off for an unlocked session (loopback only; asks for UAC) |
| `/api/health` | GET | Server health, including the identity fields above |
| `/api/state` | GET | Agents, providers, usage, models, limits |
| `/api/connections` | GET | Connection status and masked keys |
| `/api/connections` | POST | Save a provider connection |
| `/api/connections/:id` | DELETE | Remove a saved connection |
| `/api/connections/test` | POST | Test one provider |
| `/api/mcp/freebuff` | GET | Freebuff MCP bridge status, version, path and whether automatic install is on |
| `/api/mcp/freebuff/install` | POST | Install the Freebuff MCP bridge with npm if it is missing |
| `/api/providers` | GET | All built-in and custom provider metadata, including inactive built-ins and custom model lists |
| `/api/chat/upload` | POST | Upload one chat attachment (`?name=` plus raw body, 12MB max) to `data/uploads/` |
| `/api/chat/send` | POST | Send a chat message, with optional `attachments` metadata |
| `/api/chat/interrupt` | POST | Stop a running DeepAI, OpenCode or custom provider reply |
| `/api/chat/new` | POST | Start a chat, with optional `attachments` metadata |
| `/api/media` | GET | Now-playing session from the Windows media session (title, artist, album, state, timing, controls) |
| `/api/media/art` | GET | Inline cover art data URL for `?title=` and `&artist=` (cached, looked up on YouTube Music with iTunes fallback) |
| `/api/media/action` | POST | Media control: `{ action: "playpause" | "previous" | "next" }` |
| `/api/audio/levels` | GET | Real system audio spectrum (48 bands, 0-255) for the background equalizer (Windows; authenticated) |
| `/api/agents/spawn` | GET | Spawn status for DeepAI and Freebuff (helpers, app, free slots, busy) |
| `/api/agents/spawn` | POST | Spawn agents: `{ provider, prompt, count?, model?, effort? }` |
| `/api/refresh` | POST | Clear the collector cache and rebuild state |

Static files come from `public/`; `/` serves `index.html` and the lock screen;
`/setup` serves `setup.html`.
`/api/state`, `/api/live` and `/api/conversations` keep short in-memory
caches (stale-while-revalidate) and warm them at start. JSON and static text
files use gzip, and static files send `ETag`, `Last-Modified` and `304`.

`POST /api/connections` accepts `{ provider, apiKey?, baseUrl? }` to update or
restore a built-in or existing custom provider. To add one, send
`{ name, mode: "apiKey"|"local", baseUrl?, apiKey? }`. The response is
`{ ok: true, connection }`; keys appear only as `maskedKey`. Custom provider
checks request `GET {baseUrl}/models` with a bearer key when one is saved, and
time out after 8 seconds. `/api/providers` returns custom providers with
`models`, `modelsError` and `modelsSource`; model lists are cached for five
minutes. Custom chat send and model switch calls use the same provider id and
thread id as built-in chats; new custom chats get ids that start with
`custom-`.

## Development

```sh
npm test
npm start
```

`npm test` uses Node's built-in test runner and local fake HTTP servers. It
covers custom provider model discovery and chat, helper path overrides and
missing-helper errors, Freebuff MCP bridge installation and fallback install,
server startup/auth/custom chat/MCP routes, and syntax checks for server and
browser files. CI runs the same tests on Ubuntu and Windows with Node 26
(`.github/workflows/ci.yml`). See `CONTRIBUTING.md` for guidelines.

## Files

| Path | Role |
| --- | --- |
| `server.mjs` | HTTP server, static files, JSON API, auth gate, setup routes |
| `LICENSE` | MIT license |
| `package.json`, `CONTRIBUTING.md` | Start/test scripts, Node requirement, and contribution guide |
| `test/` | Node test suite with fake provider servers |
| `.github/workflows/ci.yml`, `.github/ISSUE_TEMPLATE/` | CI workflow and issue forms |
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
| `android/` | Android app (ARM64): in-process Node 26, WebView, foreground service, Gradle build |
| `termux-bridge.mjs` | Loopback bridge state and task queue for the Termux helper (`data/termux-bridge.json`) |
| `termux/` | Termux helper script and setup guide for Freebuff tasks on Android |
| `.github/workflows/android-apk.yml` | Ubuntu workflow that builds debug and release APKs and checks ARM64-only libraries |
| `tools/cloudflared.exe` | Optional Cloudflare tunnel client (download separately; git-ignored) |
| `docs/live-agents.md` | Live agent detection |

## Limits

- Default paths use the current user's home folder. Alternate install paths
  need the matching `HARBOR_*` environment variables. Process scanning is
  Windows only; elsewhere live detection uses state files alone. Start with
  Windows is Windows only. DeepAI and Freebuff agent helpers are optional local
  scripts and are not included in this repository; without them those providers
  are hidden from Chat or report the missing helper. A fresh clone shows only
  providers whose runtime and helper are present, plus custom providers you add.
  Harbor installs the Freebuff MCP bridge with npm when it is missing; Freebuff
  Desktop or the Freebuff CLI must already be on the computer for Freebuff chat
  itself. If npm cannot install the bridge, the Freebuff card shows the error and
  you can set `HARBOR_FREEBUFF_BRIDGE` to an existing copy.
- This is a view of local state. It cannot recover conversation history that was
  never written locally; Freebuff usage totals come from the live lookup.
- Log formats change. A collector can return partial data or an error note.
- Token counts appear only when a source records or estimates them. DeepAI
  often reports zero; Freebuff combines local estimates with live account
  activity when available.
- Limits are snapshot values, not live billing figures.
- The model list follows local catalogs and caches. DeepAI Theos costs come
  from the local DeepAI Code catalog; model availability can change between
  catalog refreshes. Tree hides inactive agent nodes after 45 minutes unless
  they are pinned in the browser; renamed, pinned and deleted nodes are kept in
  browser storage.
- PIN auth is one shared secret per Harbor installation, not per-user accounts.
  A forgotten PIN needs `node scripts/set-pin.mjs --reset`, which clears trusted
  devices and sessions; then run `/setup` again.
- Sessions last 30 days; trusted device UDIDs last 1 year. LAN traffic is
  unencrypted HTTP.
