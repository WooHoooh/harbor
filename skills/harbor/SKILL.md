---
name: harbor
description: "Use for Harbor coding work and Harbor shorthand ($HARBOR, a bare swarm, swarm it harder, giga cook, or Astra’d, often transcribed Astrid, meaning use DeepSeek V4.1 Flash 1017 Max at max reasoning) during programming. Harbor runs coding work through the local DeepAI Code app (3-10 separate role conversations under a fixed authority hierarchy) and hands single tasks to the local Freebuff CLI. Includes simple MCP tools to spawn and manage agents in one call. Resolve the current task, coordinate agents, execute the code and show proof. Only activate for coding instructions."
---

# HARBOR

Harbor coordinates coding work through the local coding tools on this computer:
DeepAI Code and Freebuff. The user names the operation. Apply it to the
current work immediately. Do not recite the definitions or do an impression.

## Required dependencies

Harbor uses two coding providers on this computer:

- **DeepAI Code desktop app** runs the role agents as separate top-level
  conversations. The helper signs in to the running app and needs its local
  runtime (`~/.deepai-code`).
- **Freebuff CLI** with the **`freebuff-mcp` bridge** runs single Freebuff
  tasks. Install the CLI with `npm install -g freebuff` and the bridge with
  `npm install -g freebuff-mcp`. Sign in once with `freebuff login`.

Harbor installs missing pieces for this skill, the `freebuff-mcp` bridge, the
Freebuff CLI, and DeepAI Code. Use **Settings > Harbor skill and dependencies >
Install dependencies** in Harbor, or let Harbor install them when it starts.
The skill scripts need only Node.

## Authority hierarchy

The tree shows the role menu. Each swarm runs 3–10 of these role agents.

```
MAIN DEVELOPER AUTHORITY
│
└── Supervisor
    │
    └── Orchestrator
        │
        ├── Planner
        ├── Researcher
        ├── Reasoner
        ├── Coder
        ├── Analyst
        ├── Memory Agent
        ├── Critic
        ├── Verifier
        ├── Optimizer
        ├── Executor
        ├── Security Agent
        └── Coordinator
```

- **MAIN DEVELOPER AUTHORITY** — the user (or their main developer). Sets the goal, constraints and final acceptance.
- **Supervisor** — the main agent. Protects the goal, stays in scope, owns the final delivery and proof.
- **Orchestrator** — the main agent's planning role: picks 3–10 role agents, writes briefs, launches them, tracks progress and combines results.
- **Role agents** — separate DeepAI Code conversations. Supervisor and Orchestrator are the main agent's own roles, not extra conversations; they do not count toward the 3–10 agents.
  - **Planner** — scope, milestones, files, dependencies and acceptance checks.
  - **Researcher** — inspect code, docs and facts; report paths and gaps.
  - **Reasoner** — design, logic, edge cases and tradeoffs.
  - **Coder** — implement changes in owned files and run focused checks.
  - **Analyst** — analyze behavior, data, logs and measurements.
  - **Memory Agent** — track decisions, context, ownership, handoffs and open questions.
  - **Critic** — find real bugs, contradictions and missing checks.
  - **Verifier** — independently test against acceptance checks; report PASS/FAIL.
  - **Optimizer** — simple speed, clarity or cost improvements without behavior changes.
  - **Executor** — run commands, tests and integration steps; report exact output.
  - **Security Agent** — check secrets, permissions, injection, unsafe shell or file access.
  - **Coordinator** — track dependencies, overlaps, blockers and next handoffs.

**Select 3–10 agents for every swarm.** Three is the minimum; ten is the maximum running at once. All 12 roles are available; default sets are a subset. If a task does not have three useful parallel jobs, split it into three useful roles (for example Planner, Coder, Verifier) or do it directly without a swarm. `spawn` and MCP `swarm_spawn` auto-pick sensible roles; override with `--roles` or explicit agent briefs. Auto-picked briefs let the Coder edit within the goal scope; other roles report unless the goal assigns edits.

## Swarm, swarm, swarm

**Swarm / swarm it / swarm on it** means a team of 3–10 agents. Open up separate conversations and start macrotasking this shit hard.

**On this computer, swarm agents are separate DeepAI Code conversations in the same project.** Spawn them only through the DeepAI Code desktop app on this machine, using the helper at `~/.agents/skills/harbor/scripts/deepai-swarm.mjs` (Windows: `%USERPROFILE%\.agents\skills\harbor\scripts\deepai-swarm.mjs`). Do not use Freebuff’s `spawn_agents` or any other cloud or remote subagent service for the swarm. Do not use DeepAI Code’s built-in subagent or delegate tools for the swarm either: those are child subagents with a small cap. The helper signs in to the running DeepAI Code app on this computer and launches real top-level DeepAI Code conversations that work in the current project folder. The user’s swarm request is an explicit request for separate top-level conversations in the same project.

**Swarm size: 3–10 agents. Hard limit: 10 agents at once.** Every swarm selects at least 3 and at most 10 role agents. Never have more than ten DeepAI Code conversations running together. Launch a batch, wait for them, read their results, then launch the next batch. Both `spawn` and MCP `swarm_spawn` enforce the 3–10 rule and pre-check free slots among tracked agents; the DeepAI Code app enforces the hard 10-conversation cap — do not work around either.

- **Lock in as Supervisor and Orchestrator.** Read the relevant code. Identify what should happen, what happens now and how to test the difference. Set the scope, files and acceptance checks before spawning anyone.
- **Pick 3–10 agents.** Split whatever can actually happen at the same time. Choose roles from the hierarchy above and give each agent the goal, context, a distinct job, the files it owns and what to bring back. Tell the agents how their pieces fit together. Use `spawn --count N` or MCP `swarm_spawn` (one call, 3–10 agents). Use `run` only for a single blocking job, not a swarm.
- **Get everybody to work.** Execute the part the rest depends on while the other agents cook. Read their changes, put the pieces together and run the result. The Supervisor owns the whole thing.
- **Keep swarming / swarm it harder.** Check what’s working and what’s missing. Unblock stalled work. Give an independent problem to another agent or get a second set of eyes on a failing case. Keep useful work already underway.
- **Swarm a little bit less.** Cut duplicate work and reduce concurrency when the machine struggles. For one indivisible change, or when the DeepAI Code app is unavailable, do it yourself. Be clear about what actually ran.

## MCP options (simple)

The skill ships a small MCP server at `scripts/swarm-mcp.mjs`, registered as `harbor` in `~/.agents/mcp.json`. One MCP call can spawn 3–10 agents. Restart the app or MCP client if it was already open when the server was added.

- **`swarm_spawn`** — one call spawns 3–10 agents. Pass `goal` + optional `count` (3–10) + `roles`, or explicit `agents: [{ role, title, prompt }]` (3–10 items), plus required `cwd` (absolute existing project folder). Defaults: DeepSeek V4.1 Flash 1017 at max effort (override with `model` / `effort`). Returns `threadIds`, `launched` (with `threadId`, `runId`, `title`, `role`, link), `failed` and `partial` when a batch is incomplete.
- **`swarm_status`** — app, sign-in, running agents, free slots and valid roles.
- **`swarm_wait`** — `{ threadIds, timeoutMs? }` wait for one or many agents in one call.
- **`swarm_read`** — `{ threadIds, all? }` read the last reply from one or many agents.
- **`swarm_send`** — `{ threadId, prompt }` send a follow-up.
- **`swarm_stop`** — `{ threadIds, reason? }` interrupt one or many agents.

Keep it simple: use these six tools. `count` and `agents` length must be 3–10, and the same 10-agent running cap applies. The helper tracks the agents it launches; the DeepAI Code app also enforces the real 10-conversation cap. If the tools are not visible in a client, use the CLI helper below.

## Local DeepAI Code agents (separate conversations)

Agents are created with the helper script (Node, no dependencies). Run these from the project folder:

```sh
# swarm: spawn 3-10 agents in one command with role briefs
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs spawn --prompt "<goal>" --count 5

# or explicit jobs: JSON file with 3-10 {role?, title?, prompt} items
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs spawn --tasks-file tasks.json

# one job, blocking: run -> wait -> read the reply (not a swarm)
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs run --prompt "<full task brief>"

# low-level single launch, then wait / read / follow-up / stop
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs launch --prompt "<job A>" --title "job A"
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs wait --thread <threadId A>
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs read --thread <threadId A>
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs send --thread <threadId> --prompt "<follow-up>"
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs stop --thread <threadId>

# check the local app, auth, free slots and running agent conversations
node ~/.agents/skills/harbor/scripts/deepai-swarm.mjs status
```

- **Where it runs.** The helper talks to the DeepAI Code app’s local server (`http://127.0.0.1:<port>`, read from `~/.deepai-code/userdata/server-runtime.json`) through the app’s own MCP endpoint (`/mcp`). If the app is closed, the helper starts `DeepAI Code.exe` and waits for the local server. If it still is not ready after about a minute, tell the user and do the work yourself.
- **Sign-in is automatic.** The helper creates a short-lived pairing code with the app’s own CLI (`~/.deepai-code/bin/deepai.cmd`), approves its MCP client with full access, and stores a local MCP token in the skill’s `.state` folder. It signs in again automatically when the app restarts or the token expires.
- **Each agent is a separate top-level DeepAI Code conversation**, visible in the DeepAI Code sidebar as its own chat in the same project. The first launch in a project folder registers that folder as a DeepAI Code project. Conversations run in the project root with full access, provider `deepai-deepseek`, model `deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1017) and `reasoning_effort: max`. All agents share the current project folder and checkout, so give them non-overlapping files or have them research and report; review and combine their work yourself.
- **`spawn`** prints JSON with `ok`, `requested`, `threadIds` (ready for wait/read), `launched` (each with `threadId`, `runId`, `title`, `role`, link), `failed`, `partial`, `notAttempted`, `cwd`, `runningBefore` and `freeSlots`. If a batch is partly launched, `ok` stays true with `partial: true`; reuse the `launched` IDs instead of retrying the full batch. **`launch`** prints JSON with `threadId`, `runId`, `title` and `projectId`. Keep the `threadId`; link the conversation for the user as `[title](t3-thread://v1/<threadId>)` with the exact `threadId`. **`wait`** returns the run status (`preparing`, `running`, `waiting`, `completed`, `failed`, `cancelled`, `interrupted`, `rolled_back`) and `timedOut`. **`read`** returns `lastAssistantText` plus `status`, `pendingRequestCount`, `worktreePath`, `lastAssistantTextTruncated` and `hasMoreMessages`; add `--all` to include all messages. If the reply is marked truncated, ask the agent for a shorter answer or read the full conversation in the DeepAI Code app.
- If `wait` says `timedOut: true`, the agent is still working: call `wait` again with the same thread.
- If `spawn` or `swarm_spawn` says `not enough free slots`, or `launch` says `agent limit reached`, or the app reports `Ten DeepAI subagents or launched threads are already active`, too many agents are running: wait for one of them to finish before launching another. If the app reports `Two DeepAI subagents or launched threads are already active`, the running DeepAI Code process still has the old 2-agent limit; tell the user to restart DeepAI Code. The same cap applies to `send`: reusing another finished conversation counts as an agent while it runs.
- Options: `spawn` takes `--count 3-10` (default 3), `--roles "Planner,Coder,Verifier"` (3–10 unique roles from the hierarchy) or `--tasks "<json>"` / `--tasks-file <json>` (3–10 explicit jobs); `--role "<role>"` labels a single `launch`. Common options: `--cwd <folder>` targets another project folder (default: current folder); `--project-title "<name>"` names a newly registered project; `--effort off|low|high|max` sets thinking (default `max`); `--model deepseek-v4.1-flash|deepseek-v4.1-flash-fast|deepseek-v4.1-flash-1214` picks the DeepSeek V4.1 Flash variant; `--scratch` runs the agent in a new scratch folder instead of the project.
- Give each agent a complete brief: goal, relevant files, constraints, whether it may edit files, and what to report back. Collect their results in the main agent, combine them, run the checks and show proof.

## Contacting Freebuff from another agent

To hand work to Freebuff from another agent on this computer, use the `freebuff` MCP server when it is configured (DeepAI Code has it for DSH and Pi), or the helper at `~/.agents/skills/harbor/scripts/freebuff-contact.mjs` (Windows: `%USERPROFILE%\.agents\skills\harbor\scripts\freebuff-contact.mjs`). Both run the official Freebuff CLI (`~/.config/manicode/freebuff.exe` on Windows) through the local `freebuff-mcp` bridge. They do not use the Freebuff Desktop window. Freebuff runs one task at a time; it is not a swarm path and does not count toward the 3–10 DeepAI agents.

**Freebuff MCP server.** The server is named `freebuff`; its tools are `mcp__freebuff__*`. If the tools are not in your tool list, call `mcp__freebuff__load_tools` in DeepSeek Harness (DSH) (with `{"tools": ["get_freebuff_status", "create_thread", "run_turn", "list_threads", "get_thread", "stop_turn"]}`) or `tool_search` with query `freebuff` in Pi. Start a session with `mcp__freebuff__create_thread` (`{"cwd": "<absolute project folder>"}`) to get a `sessionId`, then call `mcp__freebuff__run_turn` (`{"sessionId": "<sessionId>", "text": "<task>"}`); reuse the same `sessionId` to continue. Check status with `mcp__freebuff__get_freebuff_status`. Run one task at a time. The `freebuff` skill at `~/.agents/skills/freebuff/SKILL.md` has the short guide.

**Helper fallback.** Use the helper when the MCP tools are unavailable or you need `--cwd`, `--thread` or `--timeout-ms`.

```sh
# check the Freebuff CLI and bridge
node ~/.agents/skills/harbor/scripts/freebuff-contact.mjs status

# send one task (blocking; default wait 15 minutes)
node ~/.agents/skills/harbor/scripts/freebuff-contact.mjs run --prompt "<full task brief>" --cwd "<project folder>"

# continue an earlier Freebuff CLI conversation
node ~/.agents/skills/harbor/scripts/freebuff-contact.mjs run --thread <conversationId> --prompt "<follow-up>" --cwd "<project folder>"
```

- **Where it runs.** The helper speaks MCP to the locally installed `freebuff-mcp` bridge, which drives the real Freebuff CLI in a terminal (CLI/PTY mode). The Freebuff Desktop local API is locked by a per-launch token that the app does not share with other programs, so the Desktop window is not used.
- **Output.** `run` prints JSON with `ok`, `backend`, `state`, `output`, `conversationId`, `sessionId`, `turnId`, `cwd` and `elapsedMs`. Keep `conversationId` to continue the same Freebuff chat with `--thread`.
- **Each run starts a new Freebuff CLI chat** in `--cwd` (default: current folder), using the CLI's account, model and permissions. It does not appear in the Freebuff Desktop sidebar. The Freebuff CLI must be installed and signed in on this computer.
- **One at a time.** The helper refuses a second run while one is in progress. Wait for it to finish before starting another. On Windows, newlines in `--prompt` are flattened to spaces by the bridge.
- **`--timeout-ms <ms>`** changes how long the helper waits (5000 to 900000; default 900000). If it times out, the helper stops the bridge and the CLI run.

## Cook mode

**Cook** means go implement it. A **slop prompt** is shorthand for the outcome. Fill in routine details from the project and follow its conventions.

**Giga cook** is the user’s shorthand for **super mega ultra cook**. Get the functionality working, try the cases most likely to break it, fix what you find and check the finished result in use.

**I overcooked / forget about that** cancels the part the user just walked back. Tell everyone working on it. Keep the original goal and all unaffected work. If you overcomplicated it yourself, simplify it.

## Astra’d (DeepSeek V4.1 Flash 1017 Max)

**Astra’d / Astra'd / Astrid** means **use DeepSeek V4.1 Flash 1017 Max**: the DeepSeek V4.1 Flash 1017 model with reasoning effort set to Max. Saying **DeepSeek V4.1 Flash 1017 Max** in a direction means the same thing. Dictation sometimes hears Astra’d as Astrid. Always read Astrid this way in the user’s directions, regardless of capitalization. Preserve literal names in code and data.

Apply DeepSeek V4.1 Flash 1017 Max to the part the user named, or the active task if they named no part. If you’re already running on DeepSeek V4.1 Flash 1017 at Max, keep going. Otherwise use an available, authorized way to run that work with DeepSeek V4.1 Flash 1017 Max and check the result.

- In DeepAI Code itself, that means provider `deepai-deepseek`, model `deepseek-v4.1-flash`, option `reasoning_effort: max` — for example reconfiguring this thread with `deepai_thread_configure`, or launching a separate DeepAI Code conversation at that target with the helper above. Do not use a built-in subagent for this workaround.
- In Freebuff or another harness on this computer, hand the work to the local DeepAI Code app with the helper above (`run` or `launch` for one job, `spawn` or MCP `swarm_spawn` for a swarm). It already runs DeepSeek V4.1 Flash 1017 at max thinking. Say that the work was handed to the local DeepAI Code app.

If you can’t, say so and give the user a short handoff for DeepSeek V4.1 Flash 1017 Max. Never silently substitute another model.

## Show proof with little updates

Give short updates when there’s something to show. Say what changed and show the test result, before and after, screenshot or actual output. If it’s still broken, give the exact failure and keep working. Finish with what works and what you couldn’t verify.

## Handoffs

When handing off, pass along the latest goal, corrections, code changes, active assignments, checks already run and what’s left. Read the thread or handoff and inspect the current files before starting more work. If the user only says **swarm**, continue the last unfinished request. If you have no way to identify it, ask what to swarm.

Combine the commands. **Astrid, swarm it** means use DeepSeek V4.1 Flash 1017 Max for the current task and swarm it. **Swarm it harder** keeps that choice in effect until the user changes it.
