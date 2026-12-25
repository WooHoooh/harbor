# Harbor Termux bridge (Freebuff and DeepAI on Android)

Harbor on Android runs Harbor's server inside the Harbor app. Freebuff CLI is a
terminal app. This bridge connects them:

- A helper script runs in Termux on the same phone.
- It long-polls Harbor on `127.0.0.1:5573` for Freebuff tasks.
- It starts Freebuff CLI in a `tmux` session, types the task, watches Freebuff's
  chat files for the result, and reports status to Harbor.
- Harbor shows each task in **Live agents** and lets you start a task from the
  **+ Agents** dialog (Freebuff → **Run on Termux**).
- The same helper can install and run the official **DeepAI Code** Linux ARM64
  app inside proot Ubuntu. It starts DeepAI's headless server on
  `127.0.0.1:3773`, keeps the sign-in token fresh, and syncs DeepAI chats to
  Harbor so DeepAI works in **Chat** and **+ Agents** on the phone.

The connection is loopback only and uses a random bridge token from Harbor
Settings. Nothing opens to the network. Harbor's PIN login is not changed.

## 1. Set up Termux

1. Install **Termux** from F-Droid or GitHub Releases. Do not use the Play Store
   build (it is old and broken).
2. Open Termux and update its packages:

   ```sh
   pkg update && pkg upgrade -y
   pkg install -y nodejs tmux curl proot-distro
   ```

3. Keep the phone from stopping Termux in the background:
   - Run `termux-wake-lock` in Termux.
   - In Android Settings → Apps → Termux → Battery, choose **Unrestricted**.
   - Turn off battery optimization for Termux if your phone has that setting.

## 2. Install Freebuff CLI for Termux

The official Freebuff npm package does not support Android yet (the Termux
support pull request is still open). Use the community Termux build made by the
same person who maintains the Freebuff Termux installers. It runs the official
Freebuff binary on ARM64 phones.

```sh
npm install -g @mbanucu/freebuff
freebuff --version
curl -fsSL https://raw.githubusercontent.com/WooHoooh/harbor/main/termux/harbor-termux-bridge.mjs -o ~/harbor-termux-bridge.mjs
node ~/harbor-termux-bridge.mjs login
```

On Android, use `node ~/harbor-termux-bridge.mjs login`, not plain
`freebuff login`. The Freebuff CLI for Termux is a Bun (musl) binary. It reads
`/etc/resolv.conf` for DNS, but Android has no such file. So plain
`freebuff login` fails with `getaddrinfo EAI_AGAIN freebuff.com`, while `curl`
and Node (which use Android's DNS) work. The helper `login` command starts a
small local proxy in Node and points Freebuff at it. The helper `run` command
uses the same proxy for Freebuff tasks.

`login` opens a browser link. Sign in with your Freebuff account, then return
to Termux. Do not run Freebuff directly in Termux without the proxy; it will
fail to reach the network.

Alternative: the `freebuff-native` package from the MBanucu APT repository
(`https://github.com/MBanucu/freebuff-native-termux`). Both routes are
community work, not official Freebuff support. Only ARM64 phones work, and
`freebuff` must work from Termux before the Harbor bridge can use it.

## 3. Connect the bridge

1. Open Harbor on the phone and unlock it with your PIN.
2. Open **Settings → Termux bridge**.
3. Tap **Copy setup commands**.
4. Paste the commands into Termux. They look like this (the token is different
   for every Harbor install). Skip the first three lines if Termux and Freebuff
   are already set up:

   ```sh
   pkg install -y nodejs tmux curl proot-distro
   npm install -g @mbanucu/freebuff
   curl -fsSL https://raw.githubusercontent.com/WooHoooh/harbor/main/termux/harbor-termux-bridge.mjs -o ~/harbor-termux-bridge.mjs
   node ~/harbor-termux-bridge.mjs login
   node ~/harbor-termux-bridge.mjs setup --token YOUR_TOKEN
   node ~/harbor-termux-bridge.mjs deepai install
   termux-wake-lock
   node ~/harbor-termux-bridge.mjs run
   ```

   In the Harbor list, replace `freebuff login` with
   `node ~/harbor-termux-bridge.mjs login`, and run the `curl` download line
   before it. `login` waits for a browser sign-in. Finish it, press Enter to
   return to Termux, and let the rest of the commands run. `deepai install` is
   optional if you only want Freebuff; skip that line to save storage. It
   downloads about 470 MB and can take several minutes on Wi-Fi.

5. `setup` saves the config in `~/.config/harbor-termux-bridge.json` and checks
   node, tmux, Freebuff, and Harbor. The first `doctor` check can warn that
   Harbor is unreachable if the Harbor app is closed; open the app and it will
   connect.
6. Leave `run` going in Termux. Harbor Settings → Termux bridge now shows
   **Connected**. If it still shows **Not connected**, wait 15 seconds and tap
   **Refresh** in that section. Harbor does not update this status by itself.

If you prefer to enter the token by hand, run
`node ~/harbor-termux-bridge.mjs setup` without `--token` and paste it when
asked. Paste only the token, then press Enter. Run `run` on the next prompt.
If extra text comes with the paste, the helper uses the 64-character token
inside it. If the token is still wrong, `setup` asks again.

## 4. Start a Freebuff task from Harbor

1. In Harbor, open **Chat** and tap the **Agents** button in the composer (or
   press `Alt+A`).
2. Choose **Freebuff**.
3. Turn on **Run on Termux** (it is on by default when the desktop helper is
   not available, as on Android).
4. Write the goal and tap **Run Freebuff on Termux**.

Harbor queues the task and the Termux helper starts Freebuff in a new folder
under `~/HarborChats`. While it works, the task appears in **Live agents** with
source **Termux bridge**. When it finishes, the task leaves Live agents and
Harbor Settings → Termux bridge shows the last result and any error.

Freebuff runs one task at a time. Wait for the current task to finish before
you start the next one.

## 5. DeepAI Code on the phone (optional)

DeepAI Code has no Android app. It does have an official Linux ARM64 build.
The helper installs that build inside **proot Ubuntu** in Termux, with no root
and no PC:

1. In Termux, install DeepAI (the setup commands above already include it):

   ```sh
   node ~/harbor-termux-bridge.mjs deepai install
   ```

   This uses `proot-distro` to install Ubuntu, then installs the official
   DeepAI Code `.deb` from `https://deepai.org/download/deepai-code/linux-arm64-deb`.
   Use Wi-Fi and keep about 3 GB of free storage. The download is about 470 MB
   and the installed app is about 1.1 GB.

2. Start the helper (or let it run). It starts DeepAI's headless server on
   `127.0.0.1:3773` inside proot and wakes it again after a reboot:

   ```sh
   termux-wake-lock
   node ~/harbor-termux-bridge.mjs run
   ```

   You can also start it by hand:

   ```sh
   node ~/harbor-termux-bridge.mjs deepai start
   ```

3. In Harbor, open **Settings → Termux bridge**. When the **DeepAI sign-in**
   button shows, tap **Open DeepAI sign-in**. Sign in to your DeepAI account in
   the phone browser, then return to Harbor and tap **Refresh**. Wait a few
   seconds until **DeepAI account** says **Signed in**.

   The sign-in link has a one-time token and expires after about 20 minutes.
   Open the link in the phone browser. If you copy the link, paste it in the
   browser address bar. Do not paste the link in the DeepAI pairing token box.
   The DeepAI pairing token is a short code of 12 letters and digits. Do not
   paste the Harbor **Bridge token** (64 characters) on the DeepAI page.

   If the DeepAI page says **Invalid pairing token**, the link is old or was
   already used. Run this in Termux to test the pairing setup and open a new
   link in the phone browser:

   ```sh
   node ~/harbor-termux-bridge.mjs deepai check
   node ~/harbor-termux-bridge.mjs deepai open
   ```

   `deepai check` prints no tokens. It shows if the new link works on this
   phone. If it says `server accepts new token: no`, report that line.
   `deepai open` makes a new link, checks it, and opens it in the phone
   browser. Do not type the 12-character token by hand. If the browser does
   not open, copy the link that `deepai open` prints into the browser address
   bar. `deepai pair` prints the link without opening it.
   Or tap **Refresh** in Harbor Settings, then **Open DeepAI sign-in** again.

4. Give DeepAI the Harbor working notes. This step is optional but
   recommended. It saves the notes as `AGENTS.md` inside proot so DeepAI reads
   them in every new chat:

   ```sh
   node ~/harbor-termux-bridge.mjs deepai knowledge
   ```

   The notes come from `termux/DEEPAI-KNOWLEDGE.md` in this repository. They
   cover the phone setup, the helper commands, the sign-in steps and the
   limits. To use your own notes, save them as a text file in Termux and run
   `node ~/harbor-termux-bridge.mjs deepai knowledge --file ~/my-notes.md`, or
   pass a link with `--url`. DeepAI reads the notes from its global
   instruction files and from the `AGENTS.md` in each DeepAI chat folder. The
   helper also adds the notes to new DeepAI chat folders. Start a new chat
   after you change the notes.

5. Use DeepAI in Harbor:
   - **Chat**: choose **DeepAI** and a model, then write a message.
   - **+ Agents → DeepAI**: set the goal and agent count, then run. Harbor
     creates a chat folder under `HarborChats`, and the helper makes the same
     folder under `/root/HarborChats` inside proot.
   - **Live agents** and chat history read the DeepAI state that the helper
     syncs every few seconds while it runs.

Check or control the server:

```sh
node ~/harbor-termux-bridge.mjs deepai status
node ~/harbor-termux-bridge.mjs deepai check
node ~/harbor-termux-bridge.mjs deepai start
node ~/harbor-termux-bridge.mjs deepai stop
node ~/harbor-termux-bridge.mjs deepai open
node ~/harbor-termux-bridge.mjs deepai pair
node ~/harbor-termux-bridge.mjs deepai knowledge
```

How it works: the helper starts the real DeepAI Code app as a headless server
with `ELECTRON_RUN_AS_NODE=1`, mints a local MCP token from DeepAI's pairing
CLI, and sends the token, model list, runtime address, and a compressed SQLite
copy of DeepAI's state to Harbor over loopback with the bridge token. Harbor
never gets your DeepAI password. Your DeepAI account stays signed in inside
proot.

Limits for DeepAI on the phone:

- ARM64 phones only, with proot Ubuntu. A 32-bit phone will not work.
- Needs Termux and the helper running for DeepAI to work in Harbor. If the
  helper stops, DeepAI chats stop working until you start it again.
- The helper restarts the DeepAI server when the port stops answering. The
  server is loopback only on the phone (`127.0.0.1:3773`).
- DeepAI's download is large and the first start can be slow on a phone. Expect
  higher battery use while an agent works.
- DeepAI's own terms allow its app and server to talk to DeepAI only as the
  real DeepAI Code app. Harbor does not call DeepAI cloud APIs directly.

## Daily use

- Start the Harbor app first, then run in Termux:

  ```sh
  termux-wake-lock
  node ~/harbor-termux-bridge.mjs run
  ```

  When DeepAI is installed, this one command also starts its server and keeps
  the DeepAI token and chat state in sync.

- Check the setup at any time:

  ```sh
  node ~/harbor-termux-bridge.mjs doctor
  ```

- Stop the bridge with `Ctrl+C` in Termux. A running Freebuff task is stopped
  with it.
- **New token** in Harbor Settings invalidates the old token. Copy the setup
  commands again and run `setup` in Termux after you rotate the token.
- If a task failed with "The Freebuff task timed out" while the helper was
  offline, start the helper first, then send the task again.
- If `setup` says Harbor rejected the token, do not include `<` or `>` around
  the token. In Harbor, open **Settings → Termux bridge**, tap **New token**,
  then tap **Copy token**. In Termux run `node ~/harbor-termux-bridge.mjs setup`
  and paste only that token. The helper prints the first 6 and last 4 characters
  of the saved token; compare them with Harbor.
- Task files and Freebuff chat history stay in Termux: folders under
  `~/HarborChats`, chats under `~/.config/manicode/projects`. Harbor shows
  status and the last output only; the chat itself stays in Termux.
- DeepAI chat files stay in proot under `/root/HarborChats` (on the phone:
  `$PREFIX/var/lib/proot-distro/containers/ubuntu/rootfs/root/HarborChats`; older
  proot-distro versions use
  `$PREFIX/var/lib/proot-distro/installed-rootfs/ubuntu/root/HarborChats`).
  DeepAI's own state stays in proot under `/root/.deepai-code`. Harbor keeps a
  synced copy in app storage so Chat and Agents can read and control it.

## Limits

- One Freebuff task at a time, one helper per Harbor server.
- If the Termux helper stops for more than about 45 seconds, Harbor marks the
  active task as failed ("The Termux helper is offline").
- Harbor cannot read files inside Termux private storage. It only receives the
  status, output tail, and pane tail that the helper reports over loopback.
- The helper drives Freebuff's terminal UI with `tmux` (bracketed paste plus
  Enter). A big Freebuff UI change can break this; run `doctor` and check the
  Termux screen if a task fails.
- Windows-only Harbor features stay off on Android.
- DeepAI Code on Termux needs about 3 GB of free storage during install, an
  ARM64 phone, and a DeepAI account. The first install downloads Ubuntu and the
  DeepAI app, so use Wi-Fi.
