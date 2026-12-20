---
title: Live agent detection
description: How the read-only live agents collector finds running agent harnesses on Windows and elsewhere.
sidebar:
  order: 3
---

`collectors/live.mjs` lists local agent harnesses that are running right now. It is read-only, zero-dependency (Node built-ins only), does no network I/O and never throws.

```js
import { collectLiveAgents } from './collectors/live.mjs';
const { agents, notes, errors } = await collectLiveAgents();
```

## What it detects

### Processes (Windows only)

One PowerShell CIM query, then classification:

- **`freebuff`:** CLI sessions only. The desktop shell, bundled orchestrator and `freebuff-mcp ... cli.js serve` bridge are helper processes and are skipped.
- **`opencode`:** OpenCode CLI executables/scripts with agent runtime evidence.
- **`claude`:** `claude`, `claude-code`, `@anthropic-ai/claude`.
- **`codex`:** `codex` executables/scripts.
- **`deepai`:** `@deepseek-ai/dsh`, dsh `bin.mjs`, "DeepSeek harness", and the DeepAI Code app process that embeds the dsh harness (one per conversation). Shared app hosts (`server.asar`, dsh server, `dsh-subprocess` shell runner) are listed with `shared: true`; they are not conversations.

Known helper/system processes are rejected before provider matching, including Electron children, Codex sandbox services, code-mode hosts, OpenCode pty daemons, crash handlers, and GPU processes. Provider-name matches also require a provider CLI/runtime signature, so plain `node`/`bun`/`python`/PowerShell helpers that merely mention a provider are ignored. The collector's own process, its shell runner and any WMI query are never emitted.

### State files

Missing or corrupt files become `notes` or `errors`.

- `~/.agents/skills/harbor/.state/deepai-threads.json`: one `deepai` agent per active thread (title as name/task; terminal statuses skipped).
- `.../.state/freebuff-agents.json`: `freebuff` agents with status `running`, `starting` or `configured`; a `pid` entry dedupes against the process scan.
- `data/termux-bridge.json` (`HARBOR_TERMUX_BRIDGE`): `freebuff` agents for active tasks (`queued`, `starting`, `running`) reported by the Termux bridge helper on Android. They use `source: "Termux bridge"` and `pid: null`; finished tasks leave the list.

**Dedup:** one row per pid, one row per state-file thread id.

## Return shape

```text
{ agents: [{
    id,          // stable 16-char hash of pid+provider or thread id
    provider,    // "freebuff" | "opencode" | "claude" | "codex" | "deepai"
    name,        // executable name or thread title
    pid,         // number, or null for state-file-only agents
    processName, // "node.exe", ... or null
    task,        // short label from --task/--prompt or the thread title
    status,      // "running"
    startedAt,   // ISO string from CreationDate, else null
    command,     // redacted, <= 200 chars
    threadId,    // string or null (extra)
    shared       // only on DeepAI shared app hosts (extra)
  }],
  notes: [...], errors: [...] }
```

## Windows requirement

`execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', <CIM query>], { timeout: 4000, windowsHide: true })` runs with no shell. The query is `Get-CimInstance Win32_Process` filtered by name, `Select-Object ProcessId,ParentProcessId,Name,CreationDate,CommandLine`, `ConvertTo-Json -Compress`. A lone object, an array and empty output are all handled.

Elsewhere, or on timeout or failure, it reports state-file agents only. A typical run takes under one second.

## Privacy and redaction

- Commands are whitespace-collapsed and cut to 200 characters; `task` and titles use redacted text only.
- The required pattern `(api[_-]?key|token|secret|authorization|bearer|password)[=: ]+\S+` becomes `[redacted]`. Secret flags also lose their value (`--token abc` becomes `--token [redacted]`).
- Commands naming credential files (`.netrc`, `credentials.json`, `.env*`, `id_rsa`, ...) or using `--api-key`, `--password`, `--authorization` are replaced whole with `[redacted: credentials]`.
- Embedded shell bodies (`-c`, `-Command`) collapse to `<inline-script>`; long opaque tokens are redacted.
- No environment reads, no network, and only the two state files are read (size-capped at 4 MB).

## Merging into `/api/state`

The server keeps the collector off the request path. It refreshes the result on a cached interval (2–5 seconds, skipping a run while one is already in flight) and serves the last good result:

```js
const live = await liveCache.get(); // { agents, notes, errors }
return json({ ...state, liveAgents: live.agents, liveNotes: live.notes, liveErrors: live.errors });
```

Merge on `id`, never drop existing session fields, and treat `errors` as non-fatal diagnostics.
