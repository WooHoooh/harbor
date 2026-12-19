# Harbor

Harbor is a local dashboard for AI coding agents. It reads state already on
this machine and shows running agents, token usage, models, provider connections
and limits on one page. It uses Node built-ins only: no dependencies, build step
or package manifest.

The server binds to loopback by default; LAN access is opt-in. Harbor makes no
outbound request except Test connection, the update check/install (which also
installs the Freebuff MCP bridge with npm when it is missing), and the Freebuff
usage lookup.

The app is locked until you enter the PIN. Before login it shows only the lock
screen, and every `/api` route except the auth endpoints returns `401`.

Repository: <https://github.com/prsevend/harbor>

## Start

Requires Node 26 or newer. Get the files from GitHub and start the server:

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
itself still decides and reports `EADDRINUSE` or exits non-zero. Automated tests
can skip only the probe with `HARBOR_SKIP_PORT_CHECK=1`; the bind and its
`EADDRINUSE` handling stay on. Normal runs always check.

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

Chat can run DeepAI models and Freebuff models. The model picker lists both,
with effort where the provider supports it. Select-like controls use custom
dropdowns instead of native `<select>` elements.

The `+` button in the composer and on the new-chat form attaches files such as
PNG, DOCX, PDF and text. Files upload to `data/uploads/` (12MB each, 8 per
message) and their local paths are added to the prompt so the agent can read
them. Files are stored only on this machine; nothing is sent until you press
Send or Start chat.

While a reply is running, the composer stays open. Press Enter or the Queue
button to queue a message above the composer; the queue is saved in this
browser for each conversation. Each queued message has Send now, Edit and
Delete, and Clear all removes the queue. Send now interrupts a running reply
and sends that message at once. Use Interrupt to stop the running reply
without sending the queue. Queued messages send one at a time when the reply
finishes; after Interrupt the queue waits until you send a message or press
Send now. Interrupt stops DeepAI and OpenCode replies; Freebuff replies cannot
be interrupted from Harbor yet.

## + Agents

`+ Agents` (the Agents button in Chat, or Alt+A) spawns DeepAI agents or a
Freebuff task and shows the started chats and any failures.

- **DeepAI** starts real DeepAI Code chats in the local app, in this project
  folder. Pick 1 to 10 agents, a model and an effort. Count 1 or 2 starts
  separate chats; count 3 to 10 starts a role team through the xqc-swarm helper
  (`deepai-swarm.mjs`). Up to 10 DeepAI agents run at once. Each started chat
  has an Open chat button and also appears in Chat. The dialog shows the app
  status and free slots before you spawn.
- **Freebuff** starts one local Freebuff task at a time. The chat appears in
  Chat when Freebuff creates it.

OpenCode is not offered in `+ Agents`.

## Appearance

The page background is a Vanta.js dots field. Vanta and its renderer are
vendored under `public/vendor/` and loaded from disk; there is no CDN request.
The theme switch is in Settings. The audio equalizer (48 bars) uses the active
theme's accent colour. Auto equalizer is on by default. It follows the
now-playing media session automatically: when a track plays in Helium, Spotify
or another app that publishes to the Windows media session, Harbor switches
from the dots background to animated equalizer bars, then back to dots when
playback pauses or stops. No tab sharing is needed for that. The media session
reports playback state, not audio samples. For bars driven by the live audio
level, start listening from Settings > Themes > Audio and pick Tab or screen
audio or Microphone. With Tab or screen audio, the browser shows its own
sharing bar while Harbor listens; a web page cannot hide that bar. Use Stop
sharing in the bar or Stop listening in Harbor to end capture. Turn Auto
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

## Check

`node check.mjs` syntax-checks every `.mjs` file outside `data/` and
`node_modules/`, imports the provider collectors and catalog, validates their
return shapes, and checks provider aliases and live process classification. It
never starts a server. Exit code 1 means a check failed.

`node smoke.mjs` starts `server.mjs` on test port 5588 (loopback only), checks
the API end to end, and stops the server. It never binds 5573. Set `SMOKE_PORT`
to use another test port: `SMOKE_PORT=5584 node smoke.mjs`.

`node --test tests/server-start.test.mjs` checks startup: an existing listener
makes Harbor exit non-zero, LAN mode refuses to start beside a loopback-only
listener, `HARBOR_SKIP_PORT_CHECK=1` skips only the probe, and a fresh server
reports `apiVersion`. It binds throwaway OS-assigned ports only.

Test runs and `smoke.mjs` use the temporary PIN `0000` against throwaway
`HARBOR_DATA_DIR` directories and test ports. They never read or change the
live `data/auth.json` PIN.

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
  `HARBOR_DEEPAI_RUNTIME`, `HARBOR_DEEPAI_ACCOUNT`, `HARBOR_DEEPAI_MODELS_JSON`).
- Freebuff: `~/.config/manicode/` and its local agent state
  (`HARBOR_MANICODE_DIR`, `HARBOR_FREEBUFF_AGENTS`, `HARBOR_FREEBUFF_BRIDGE`,
  `HARBOR_FREEBUFF_CLI`, `HARBOR_FREEBUFF_METADATA`, `HARBOR_FREEBUFF_PACKAGE`,
  `HARBOR_FREEBUFF_DESKTOP_STATE`). Freebuff Total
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
  longer keep finished chats marked working.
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
- Custom providers: choose the OpenAI SDK or the Anthropic SDK, give a name,
  an optional base URL, and an optional API key. A custom provider never needs
  a key.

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
when none is saved. Those tests, the update check (and the npm install of the
Freebuff MCP bridge during an update), and the Freebuff usage lookup are the
only outbound requests Harbor makes.

The update button checks `prsevend/harbor` on GitHub and copies the newer
release over the install while skipping `data/`, `.git/`, `node_modules/`, and
`.env*` files. After copying, it runs `npm install --global freebuff-mcp@latest`
when the Freebuff MCP bridge is missing, so agent spawning keeps working after
an update. Restart Harbor after an update. To install the bridge manually, run
the same npm command in a terminal.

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
  uploads). `.gitignore` excludes `data/*` except `data/.gitkeep`, `.env*` files
  and `tools/cloudflared.exe`. Never commit `data/auth.json` or
  `data/connections.json`.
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
| `/api/providers` | GET | All built-in and custom provider metadata, including inactive built-ins |
| `/api/chat/upload` | POST | Upload one chat attachment (`?name=` plus raw body, 12MB max) to `data/uploads/` |
| `/api/chat/send` | POST | Send a chat message, with optional `attachments` metadata |
| `/api/chat/interrupt` | POST | Stop a running DeepAI or OpenCode reply |
| `/api/chat/new` | POST | Start a chat, with optional `attachments` metadata |
| `/api/media` | GET | Now-playing session from the Windows media session (title, artist, album, state, timing, controls) |
| `/api/media/art` | GET | Inline cover art data URL for `?title=` and `&artist=` (cached, looked up on YouTube Music with iTunes fallback) |
| `/api/media/action` | POST | Media control: `{ action: "playpause" | "previous" | "next" }` |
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
tests request `GET {baseUrl}/models` with a bearer key when one is saved, and
time out after 8 seconds.

## Files

| Path | Role |
| --- | --- |
| `server.mjs` | HTTP server, static files, JSON API, auth gate, setup routes |
| `paths.mjs` | Per-user default paths with `HARBOR_*` environment overrides |
| `setup.mjs` | Windows startup helper bridge (status, enable, disable) |
| `connections.mjs`, `catalog.mjs` | Connections and model catalog |
| `updater.mjs`, `mcp.mjs` | Harbor release update and Freebuff MCP bridge install |
| `collectors/*.mjs` | Provider snapshots and live discovery |
| `public/` | Dashboard HTML, CSS, JavaScript |
| `public/setup.html`, `setup.css`, `setup.js` | Browser first-run setup page at `/setup` |
| `public/vendor/` | Vendored Vanta.js dots background |
| `media-art.mjs` | Cover art lookup and inline image fetch for the now-playing widget |
| `scripts/media-session.ps1` | Windows media session bridge (status, controls) |
| `scripts/set-pin.mjs` | Set or reset the PIN, devices and sessions (command line) |
| `scripts/windows-startup.ps1`, `scripts/start-hidden.vbs` | Optional Windows sign-in startup entry (asks for UAC) and hidden launcher |
| `scripts/restart-harbor.ps1`, `restart-lan.cmd`, `harbor-lan.bat` | Windows: stop stale `node server.mjs` listeners on port 5573 and restart Harbor (`harbor-lan.bat` for LAN) |
| `check.mjs`, `smoke.mjs` | Checker and end-to-end test |
| `tests/server-start.test.mjs` | Startup checks: port preflight, exit codes, `apiVersion` |
| `tests/setup.test.mjs` | First-run setup, loopback guard, PIN hashing, per-user paths |
| `start.cmd`, `start.sh`, `start-lan.cmd`, `start-lan.sh`, `data/` | Launchers and local runtime state (`data/` is git-ignored except `.gitkeep`) |
| `tools/cloudflared.exe` | Optional Cloudflare tunnel client (download separately; git-ignored) |
| `docs/live-agents.md` | Live agent detection |

## Limits

- Default paths use the current user's home folder. Alternate install paths
  need the matching `HARBOR_*` environment variables. Process scanning is
  Windows only; elsewhere live detection uses state files alone. Start with
  Windows is Windows only.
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
