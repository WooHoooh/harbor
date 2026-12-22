# Harbor Termux bridge (Freebuff on Android)

Harbor on Android runs Harbor's server inside the Harbor app. Freebuff CLI is a
terminal app. This bridge connects them:

- A helper script runs in Termux on the same phone.
- It long-polls Harbor on `127.0.0.1:5573` for Freebuff tasks.
- It starts Freebuff CLI in a `tmux` session, types the task, watches Freebuff's
  chat files for the result, and reports status to Harbor.
- Harbor shows each task in **Live agents** and lets you start a task from the
  **+ Agents** dialog (Freebuff → **Run on Termux**).

The connection is loopback only and uses a random bridge token from Harbor
Settings. Nothing opens to the network. Harbor's PIN login is not changed.

## 1. Set up Termux

1. Install **Termux** from F-Droid or GitHub Releases. Do not use the Play Store
   build (it is old and broken).
2. Open Termux and update its packages:

   ```sh
   pkg update && pkg upgrade -y
   pkg install -y nodejs tmux curl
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
freebuff login
```

`freebuff login` opens a browser link. Sign in with your Freebuff account, then
return to Termux. Run `freebuff` once, wait for the prompt
`Enter a coding task or / for commands`, and press `Ctrl+C` to exit that test.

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
   pkg install -y nodejs tmux curl
   npm install -g @mbanucu/freebuff
   freebuff login
   curl -fsSL https://raw.githubusercontent.com/WooHoooh/harbor/main/termux/harbor-termux-bridge.mjs -o ~/harbor-termux-bridge.mjs
   node ~/harbor-termux-bridge.mjs setup --token <YOUR_TOKEN>
   termux-wake-lock
   node ~/harbor-termux-bridge.mjs run
   ```

   `freebuff login` waits for a browser sign-in. Finish it, press Enter to return
   to Termux, and let the rest of the commands run.

5. `setup` saves the config in `~/.config/harbor-termux-bridge.json` and checks
   node, tmux, Freebuff, and Harbor. The first `doctor` check can warn that
   Harbor is unreachable if the Harbor app is closed; open the app and it will
   connect.
6. Leave `run` going in Termux. Harbor Settings → Termux bridge now shows
   **Connected**.

If you prefer to enter the token by hand, run
`node ~/harbor-termux-bridge.mjs setup` without `--token` and paste it when
asked.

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

## Daily use

- Start the Harbor app first, then run in Termux:

  ```sh
  termux-wake-lock
  node ~/harbor-termux-bridge.mjs run
  ```

- Check the setup at any time:

  ```sh
  node ~/harbor-termux-bridge.mjs doctor
  ```

- Stop the bridge with `Ctrl+C` in Termux. A running Freebuff task is stopped
  with it.
- **New token** in Harbor Settings invalidates the old token. Copy the setup
  commands again and run `setup` in Termux after you rotate the token.
- Task files and Freebuff chat history stay in Termux: folders under
  `~/HarborChats`, chats under `~/.config/manicode/projects`. Harbor shows
  status and the last output only; the chat itself stays in Termux.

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
