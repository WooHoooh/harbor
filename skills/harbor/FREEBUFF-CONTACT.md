# Contact Freebuff from another agent

Helper: `~/.agents/skills/harbor/scripts/freebuff-contact.mjs` (Windows: `%USERPROFILE%\.agents\skills\harbor\scripts\freebuff-contact.mjs`)

It sends one task to the official Freebuff CLI on this computer through the local `freebuff-mcp` bridge. It does not use the Freebuff Desktop window: the Desktop local API is locked by a private launch token.

## Required dependencies

- **Freebuff CLI**: install with `npm install -g freebuff`, then sign in once with `freebuff login`.
- **Freebuff MCP bridge**: install with `npm install -g freebuff-mcp`.
- Harbor can install both from **Settings > Harbor skill and dependencies > Install dependencies**. Harbor also runs the install at startup when a piece is missing.

## Freebuff MCP server (DeepAI Code)

DeepAI Code has the same bridge configured as the `freebuff` MCP server for DSH and Pi. Its tools are named `mcp__freebuff__*`. If they are not in your tool list, call `mcp__freebuff__load_tools` in DSH (with `{"tools": ["get_freebuff_status", "create_thread", "run_turn", "list_threads", "get_thread", "stop_turn"]}`) or `tool_search` with query `freebuff` in Pi. Start a session with `mcp__freebuff__create_thread` (`{"cwd": "<absolute project folder>"}`) to get a `sessionId`, then call `mcp__freebuff__run_turn` (`{"sessionId": "<sessionId>", "text": "<task>"}`); reuse the same `sessionId` to continue. Check the bridge with `mcp__freebuff__get_freebuff_status`. Use the helper below when the MCP tools are unavailable or you need `--thread` or `--timeout-ms`.

## Commands

```sh
# Check the bridge, Freebuff CLI and PTY support
node ~/.agents/skills/harbor/scripts/freebuff-contact.mjs status

# Send one task (blocking; default wait 15 minutes)
node ~/.agents/skills/harbor/scripts/freebuff-contact.mjs run --prompt "<full task brief>" --cwd "<project folder>"

# Continue an earlier Freebuff CLI chat
node ~/.agents/skills/harbor/scripts/freebuff-contact.mjs run --thread <conversationId> --prompt "<follow-up>" --cwd "<project folder>"
```

## What it returns

JSON with `ok`, `backend`, `state`, `output`, `conversationId`, `sessionId`, `turnId`, `cwd` and `elapsedMs`. Keep `conversationId` to continue the same Freebuff chat with `--thread`.

## Rules and limits

- Run one Freebuff task at a time. The helper refuses a second run while one is in progress.
- Each run starts a new Freebuff CLI chat in `--cwd` (default: the current folder). It uses the CLI's account, model and permissions. It does not appear in the Freebuff Desktop sidebar.
- The Freebuff CLI must be signed in: `~/.config/manicode/freebuff.exe` on Windows.
- The bridge is `freebuff-mcp`, installed globally with npm or under Harbor's data folder.
- `--timeout-ms <ms>` changes how long the helper waits (5000 to 900000; default 900000). On timeout it stops the bridge and the Freebuff CLI run.
- On Windows, newlines in `--prompt` are flattened to spaces by the bridge. Keep prompts as one line.
- Paths can be overridden with `FREEBUFF_CLI_PATH`, `FREEBUFF_MCP_CLI` or `FREEBUFF_CONFIG_DIR`.
