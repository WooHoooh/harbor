---
title: Connections and settings
description: Save provider keys, add custom providers, test connections and install Harbor updates.
sidebar:
  order: 5
---

Open **Settings** from the sidebar or the top bar. The same drawer has the theme switch, an **Updates** button to install a newer Harbor release while keeping data and settings, and a **Connections** rail. Pick a provider in the rail or pick **Add provider** to choose an inactive built-in or add a custom one.

## Built-in providers

- **Claude and Codex:** save an API key and an optional base URL.
- **OpenCode:** save an API key and base URL, or rely on the local database.
- **Other detected sources:** read from their local files; there is no key field.
- **DeepAI and Freebuff:** detected from their local runtime; there is no key field. When the Freebuff MCP bridge is missing, the Freebuff card has an **Install MCP** button that runs the bridge install and refreshes the connection.
- **Harbor skill and dependencies:** this card checks and installs the Harbor skill, Freebuff CLI, Freebuff MCP bridge, and DeepAI Code. See [Harbor skill and dependencies](/harbor/docs/using-harbor/dependencies/).

## Custom providers

Choose the OpenAI SDK or the Anthropic SDK, give a name, an optional base URL, and an optional API key. A custom provider never needs a key. Saved custom providers appear in the Chat model picker with the chat models their API lists.

Custom providers call the base URL you save with the OpenAI or Anthropic SDK shape. Chat and model discovery make outbound requests to that base URL (and to its public `/api/pricing` list when the models endpoint fails).

## Storage and removal

Connections are stored in `data/connections.json` with owner-only permissions. Set `HARBOR_DATA_DIR` to use another data directory. Version 1 stores load as before; changes write version 2 with hidden built-ins and custom providers. API responses return a masked key, never the full value.

**Remove** hides a built-in provider and deletes its saved key. `/api/providers` lists hidden built-ins so they can be restored. Custom providers are deleted when removed.

## Test connection

**Test connection** asks the server to check the provider:

- **Claude, Codex and OpenCode** call that provider's `/v1/models` endpoint, using the saved base URL or the provider default.
- **DeepAI and Freebuff** checks stay local.
- **Custom providers** call `/models` for the OpenAI SDK or `/v1/models` for the Anthropic SDK, without a key when none is saved. Checks time out after 8 seconds.

Custom provider model lists are cached for five minutes. `/api/providers` returns custom providers with `models`, `modelsError` and `modelsSource`.

## Updates

The **Updates** button checks `prsevend/harbor` on GitHub and copies the newer release over the install while skipping `data/`, `.git/`, `node_modules/`, and `.env*` files.

After copying, it updates the bundled Harbor skill and runs `npm install --global freebuff-mcp@latest` when the Freebuff MCP bridge is missing, so Freebuff chat, the Harbor skill and agent spawning keep working after an update. Harbor runs the same checks at startup when pieces are missing. If needed, it installs the bridge under `<data>/mcp` for the current user, then remembers the path in `data/mcp-bridge.json`.

Restart Harbor after an update. To install the bridge manually, run the npm command in a terminal or use the **Install MCP** button in Settings.

## Outbound requests

Harbor makes outbound requests only for these features:

- Model discovery and chat for providers you configure.
- **Test connection** checks.
- Now-playing cover art lookup (YouTube Music, then iTunes Search).
- The update check and install.
- Dependency installs (npm for the Freebuff CLI and MCP bridge, and the official DeepAI Code installer download) at startup, from Settings, or during an update.
- The Freebuff usage lookup.
