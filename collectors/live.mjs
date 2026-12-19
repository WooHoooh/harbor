// collectors/live.mjs - read-only discovery of live local agent processes.
// Zero dependencies, Node built-ins only. Never throws, never touches the network.
//
// Windows: one read-only PowerShell CIM query (async execFile, windowsHide, no
// shell) so the scan never blocks the server event loop.
// State files: xqc-swarm orchestrator thread/agent lists, read defensively.
// Tests: HARBOR_LIVE_PROCJSON=<file> feeds fixture process JSON instead of the
// CIM query; HARBOR_LIVE_STATE_DIR=<dir> redirects the two state files. The old

import { execFile } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';

const PS_TIMEOUT_MS = 4000;
const MAX_COMMAND_CHARS = 200;
const MAX_STATE_BYTES = 4 * 1024 * 1024;

function envValue(primary, legacy) {
  const value = process.env[primary];
  if (typeof value === 'string' && value.trim()) return value.trim();
  const fallback = legacy ? process.env[legacy] : '';
  return typeof fallback === 'string' && fallback.trim() ? fallback.trim() : '';
}

const stateDir = () => envValue('HARBOR_LIVE_STATE_DIR')
  || path.join(homedir(), '.agents', 'skills', 'xqc-swarm', '.state');
const deepAIThreadsFile = () => path.join(stateDir(), 'deepai-threads.json');
const freebuffAgentsFile = () => path.join(stateDir(), 'freebuff-agents.json');

const PS_QUERY = [
  'Get-CimInstance Win32_Process',
  "| Where-Object { $_.Name -match 'node|bun|freebuff|deepseek|claude|codex|opencode|deepai|dsh' }",
  '| Select-Object ProcessId,ParentProcessId,Name,CreationDate,CommandLine',
  '| ConvertTo-Json -Compress',
].join(' ');

// Explicit helper/system signatures. These are long-lived app plumbing, not
// conversations: WMI shells, Electron children, Freebuff desktop/orchestrator/
// MCP bridge, Codex sandbox/code-mode hosts, OpenCode pty daemons, and DeepAI's
// app shell / dsh server. Keep this list narrow so real CLIs still get through.
const WMI_HELPER = /(^|\\)(powershell|pwsh|wmic|cim)(\.exe)?$/i;
const WMI_QUERY = /Get-CimInstance|ConvertTo-Json|Win32_Process|ConvertFrom-Json/i;
const ELECTRON_HELPER = /--(?:type|utility-sub-type)=/i;
const HELPER_NAME = /(?:^|[-_.])(?:sandbox-service|code-mode-host|pty|crashpad-handler|gpu-process)(?:[-_.]|$)/i;
const FREEBUFF_DESKTOP = /@codebufffreebuff-desktop|freebuff-desktop/i;
const FREEBUFF_HELPER = /freebuff-mcp(?:[\\/]|[^\s]*[\\/])[^\s]*cli\.(?:mjs|js|cjs)(?:\s+|\s+[^\s]*\s+)serve\b|orchestrator-loader\.mjs|@codebufffreebuff-desktop[\\/].*orchestrator/i;
const DEEPAI_SHELL = /deepai code\.exe/i;
const DEEPAI_SHARED = /@deepseek-ai[\\/]dsh(?:-subprocess[^/\\]*)?[\\/]lib[\\/]|[\\/]server\.asar[\\/]|dsh-subprocess/i;
const DEEPAI_AGENT = /pi-coding-agent|--(?:thread|conversation|prompt|task|message|agent)\b|--provider(?:=|\s+)deepai\b|(?:harness|swarm)\b/i;
const LIVE_STATES = new Set(['running', 'starting', 'configured']);
const TERMINAL_STATES = new Set(['done', 'completed', 'exit', 'exited', 'cancelled', 'canceled', 'failed', 'error', 'stopped', 'closed']);

/** Detect live local agents. Resolves to { agents, notes, errors }; never throws. */
export async function collectLiveAgents() {
  const out = { agents: [], notes: [], errors: [] };
  try { await scanProcesses(out); } catch (err) { out.errors.push(`process scan failed: ${msg(err)}`); }
  try { scanDeepAIThreads(out); } catch (err) { out.errors.push(`deepai-threads read failed: ${msg(err)}`); }
  try { scanFreebuffAgents(out); } catch (err) { out.errors.push(`freebuff-agents read failed: ${msg(err)}`); }
  dedupe(out);
  return out;
}

// --- process scan -----------------------------------------------------------

function runPowershellQuery() {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_QUERY], {
      encoding: 'utf8',
      timeout: PS_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      resolve({ error, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

async function scanProcesses(out) {
  let stdout;
  const fixture = envValue('HARBOR_LIVE_PROCJSON');
  if (fixture) {
    try {
      stdout = readFileSync(fixture, 'utf8');
    } catch (err) {
      out.errors.push(`fixture read failed: ${msg(err)}`);
      return;
    }
  } else {
    if (process.platform !== 'win32') {
      out.notes.push('process scan is Windows-only; reporting state-file agents only');
      return;
    }
    const res = await runPowershellQuery();
    if (res.error) {
      // A non-zero exit still carries usable stdout; other errors (timeout,
      // spawn failure) have no output to parse.
      if (typeof res.error.code === 'number') {
        const stderr = String(res.stderr || '').trim().slice(0, 200);
        out.errors.push(`powershell exited ${res.error.code}${stderr ? `: ${stderr}` : ''}`);
      } else {
        out.errors.push(`powershell query error: ${msg(res.error)}`);
        return;
      }
    }
    stdout = res.stdout;
  }

  const rows = parseProcessJson(stdout, out);
  if (rows.length === 0) out.notes.push('no agent-like processes matched');
  let helpers = 0;
  for (const row of rows) {
    try {
      const result = classifyProcessRow(row);
      if (result.kind === 'agent') out.agents.push(result.agent);
      else if (result.kind === 'helper') helpers += 1;
    } catch (err) {
      out.errors.push(`process ${safePid(row)}: ${msg(err)}`);
    }
  }
  if (helpers > 0) out.notes.push(`skipped ${helpers} helper/system process(es)`);
}

function parseProcessJson(stdout, out) {
  const text = String(stdout || '').replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    out.errors.push(`powershell output was not JSON: ${msg(err)}`);
    return [];
  }
  if (Array.isArray(data)) return data.filter(isObject);
  if (isObject(data)) return [data]; // ConvertTo-Json emits one bare object for a single hit
  out.notes.push('powershell output had an unexpected shape');
  return [];
}

/**
 * Classify one Win32_Process row without side effects.
 * Returns { kind: 'agent', provider, agent } | { kind: 'helper', reason } |
 * { kind: 'ignore', reason }. Exported for fixture tests in check/smoke.
 */
export function classifyProcessRow(row) {
  if (!isObject(row)) return { kind: 'ignore', reason: 'not a process row' };
  const pid = toPid(row.ProcessId);
  if (pid === null) return { kind: 'ignore', reason: 'missing pid' };
  const ppid = toPid(row.ParentProcessId);
  const name = typeof row.Name === 'string' ? row.Name : '';
  const rawCommand = typeof row.CommandLine === 'string' ? row.CommandLine : '';
  const command = toSlashes(rawCommand);
  const baseName = path.win32.basename(name) || name;

  // The collector, its shell runner and the WMI query are never agents.
  const own = ownPid();
  if (pid === process.pid || pid === own || ppid === own) {
    return { kind: 'helper', reason: 'collector/query process' };
  }
  const helperReason = processHelperReason({ name, baseName, rawCommand, command });
  if (helperReason) return { kind: 'helper', reason: helperReason };

  const provider = detectProvider(name, rawCommand);
  if (!provider) return { kind: 'ignore', reason: 'not a coding-agent harness' };
  if (!hasAgentRuntimeEvidence(provider, baseName, rawCommand)) {
    return { kind: 'ignore', reason: `no ${provider} agent runtime evidence` };
  }

  // A dsh server/shell runner is shared infrastructure unless the command
  // carries explicit agent/thread/prompt evidence (for example pi-coding-agent).
  if (provider === 'deepai' && DEEPAI_SHARED.test(command) && !DEEPAI_AGENT.test(command)) {
    return { kind: 'helper', reason: 'DeepAI shared host' };
  }

  const agent = {
    id: idFor(`proc:${pid}:${provider}`),
    provider,
    name: name || providerLabel(provider),
    pid,
    processName: name || null,
    task: taskFor(rawCommand, provider),
    status: 'running',
    startedAt: parseCimDate(row.CreationDate),
    command: redactCommand(rawCommand),
    threadId: null,
  };
  return { kind: 'agent', provider, agent };
}

/** Return a reason to exclude a known helper/system process, or an empty string. */
export function processHelperReason({ name = '', baseName = path.win32.basename(name) || name, rawCommand = '', command = toSlashes(rawCommand) } = {}) {
  if (WMI_HELPER.test(name) || WMI_QUERY.test(rawCommand)) return 'WMI/shell query';
  if (ELECTRON_HELPER.test(rawCommand)) return 'Electron child process';
  if (HELPER_NAME.test(baseName)) return `helper process ${baseName}`;
  if (FREEBUFF_HELPER.test(command)) return 'Freebuff helper process';
  if (FREEBUFF_DESKTOP.test(command)) return 'Freebuff desktop app';
  if (/^freebuff\.exe$/i.test(baseName)
    && !/[\\/]\.config[\\/]manicode[\\/]freebuff\.exe\b/i.test(command)
    && !/--(?:task|prompt|message)\b/i.test(rawCommand)) return 'Freebuff desktop app';
  // The DeepAI desktop shell and its dsh server host threads; actual thread
  // sessions are represented by the local thread state file.
  if (DEEPAI_SHELL.test(baseName) && !DEEPAI_AGENT.test(command)) return 'DeepAI desktop/shared host';
  return '';
}

// Ordered: harness-specific paths win before loose word matches.
export function detectProvider(name, command) {
  const c = toSlashes(`${name} ${command || ''}`).toLowerCase();
  if (c.includes('@deepseek-ai/')) return 'deepai';
  if (c.includes('deepseek harness') || c.includes('deepseek-harness')) return 'deepai';
  if (c.includes('pi-coding-agent') && /--provider(?:=|\s+)deepai\b/.test(c)) return 'deepai';
  if (/(^|[/\s"'(])dsh(\.mjs|\.js|\.cmd)?(["'\s]|$)/.test(c) && /bin\.(mjs|js|cjs)|\/dsh\b/.test(c)) return 'deepai';
  if (c.includes('opencode')) return 'opencode';
  if (/(^|[/\s"'(])claude(-code)?([^a-z]|$)/.test(c)) return 'claude';
  if (/(^|[/\s"'(])codex([^a-z]|$)/.test(c)) return 'codex';
  if (c.includes('freebuff')) return 'freebuff';
  return null;
}

/** Require a provider runtime/CLI signature after broad provider-name detection. */
export function hasAgentRuntimeEvidence(provider, baseName, rawCommand) {
  const name = String(baseName || '');
  const command = toSlashes(String(rawCommand || '')).toLowerCase();
  if (provider === 'deepai') {
    return DEEPAI_AGENT.test(command)
      || /@deepseek-ai\/dsh\/(?:bin|lib)\//i.test(command)
      || /deepseek[- ]harness/i.test(command);
  }
  if (provider === 'codex') {
    return /^codex(?:\.exe|\.cmd|\.js)?$/i.test(name)
      || /(?:^|\/)@openai\/codex\/(?:bin|dist)\//i.test(command)
      || /(?:^|\/)codex(?:\.exe|\.cmd|\.js)(?:\s|$)/i.test(command);
  }
  if (provider === 'opencode') {
    return /^opencode(?:\.exe|\.cmd|\.js)?$/i.test(name)
      || /(?:^|\/)opencode\/(?:bin|dist)\//i.test(command)
      || /(?:^|\/)opencode(?:\.exe|\.cmd|\.js)(?:\s|$)/i.test(command);
  }
  if (provider === 'claude') {
    return /^claude(?:-code)?(?:\.exe|\.cmd|\.js)?$/i.test(name)
      || /@anthropic-ai\/claude(?:-code)?\//i.test(command)
      || /(?:^|\/)claude(?:-code)?(?:\.exe|\.cmd|\.js)(?:\s|$)/i.test(command);
  }
  if (provider === 'freebuff') {
    return /(?:^|\/)\.config\/manicode\/freebuff\.exe(?:\s|$)/i.test(command)
      || (/^freebuff\.exe$/i.test(name) && /--(?:task|prompt|message)\b/i.test(command));
  }
  return false;
}

function taskFor(rawCommand, provider) {
  const label = providerLabel(provider);
  const match = /(?:^|\s)--(?:task|prompt|message)[= ]+["']?([^"']{1,80})/i.exec(rawCommand || '');
  if (match) return trim(`${label}: ${redactCommand(match[1])}`, 80);
  return `${label} agent`;
}

// --- state-file agents ------------------------------------------------------

function scanDeepAIThreads(out) {
  const data = readStateJson(deepAIThreadsFile(), 'deepai-threads', out);
  if (data === null) return;
  for (const t of asArray(data, 'deepai-threads', out)) {
    const threadId = pick(t, ['threadId', 'id']);
    if (threadId === undefined) { out.notes.push('deepai thread without threadId skipped'); continue; }
    if (isTerminal(pick(t, ['status', 'state']))) continue;
    const title = cleanLabel(pick(t, ['title', 'name']), 'DeepAI Code thread');
    out.agents.push({
      id: idFor(`deepai:${threadId}`),
      provider: 'deepai',
      name: title,
      pid: toPid(pick(t, ['pid', 'processId'])),
      processName: null,
      task: title,
      status: 'running',
      startedAt: validIso(pick(t, ['startedAt', 'started_at', 'createdAt'])),
      command: trim(`thread ${threadId}`, MAX_COMMAND_CHARS),
      threadId: String(threadId),
    });
  }
}

function scanFreebuffAgents(out) {
  const data = readStateJson(freebuffAgentsFile(), 'freebuff-agents', out);
  if (data === null) return;
  for (const a of asArray(data, 'freebuff-agents', out)) {
    const state = String(pick(a, ['status', 'state']) || '').toLowerCase();
    if (!LIVE_STATES.has(state)) continue;
    const threadId = pick(a, ['threadId', 'id', 'sessionId', 'conversationId']);
    const pid = toPid(pick(a, ['pid', 'processId']));
    // A pid entry means "this process is the agent", so it dedupes against the process scan.
    const identity = pid !== null ? null : (threadId ?? pick(a, ['title', 'name', 'cwd']));
    if (identity === undefined) { out.notes.push('freebuff agent without identity skipped'); continue; }
    const title = cleanLabel(pick(a, ['title', 'name']), 'Freebuff agent');
    out.agents.push({
      id: idFor(identity === null ? `proc:${pid}:freebuff` : `freebuff:${identity}`),
      provider: 'freebuff',
      name: title,
      pid,
      processName: null,
      task: title,
      status: 'running',
      startedAt: validIso(pick(a, ['startedAt', 'started_at', 'createdAt'])),
      command: trim(`agent ${state}`, MAX_COMMAND_CHARS),
      threadId: threadId === undefined ? null : String(threadId),
    });
  }
}

function readStateJson(file, label, out) {
  let st;
  try {
    st = statSync(file);
  } catch (err) {
    if (err && err.code === 'ENOENT') out.notes.push(`${label} state file not present`);
    else out.errors.push(`${label} stat failed: ${msg(err)}`);
    return null;
  }
  if (!st.isFile()) { out.notes.push(`${label} state path is not a file`); return null; }
  if (st.size > MAX_STATE_BYTES) { out.errors.push(`${label} state file too large`); return null; }
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    out.errors.push(`${label} parse failed: ${msg(err)}`);
    return null;
  }
}

function asArray(data, label, out) {
  if (Array.isArray(data)) return data.filter(isObject);
  if (isObject(data)) {
    for (const k of ['agents', 'threads', 'items', 'data']) {
      if (Array.isArray(data[k])) return data[k].filter(isObject);
    }
  }
  out.notes.push(`${label} state was not an array`);
  return [];
}

// One row per pid; one row per state-file thread id. Process rows come first.
function dedupe(out) {
  const seenPid = new Set();
  const seenKey = new Set();
  const kept = [];
  for (const agent of out.agents) {
    const key = agent.threadId ? `${agent.provider}:thread:${agent.threadId}` : `${agent.provider}:pid:${agent.pid}`;
    if (seenKey.has(key) || (agent.pid !== null && seenPid.has(agent.pid))) {
      out.notes.push(`deduped ${agent.provider} ${agent.threadId || `pid ${agent.pid}`}`);
      continue;
    }
    seenKey.add(key);
    if (agent.pid !== null) seenPid.add(agent.pid);
    kept.push(agent);
  }
  out.agents = kept;
}

// --- redaction / helpers ----------------------------------------------------

const SECRET_PATTERN = /(api[_-]?key|token|secret|authorization|bearer|password)[=: ]+\S+/gi;
// Commands that read credential files or inject inline auth are dropped whole:
// their values are too easy to mis-detect piecemeal.
const CREDENTIAL_REF = /(^|[\s"'/.\\])(\.netrc|_netrc|credentials\.json|\.npmrc|\.pypirc|\.env(\.[\w-]+)?|id_rsa|id_ed25519|auth\.json)([\s"'=]|$)|--?(api[-_]?key|password|authorization)[= ]/i;
const SECRET_FLAG = /(token|secret|key|passw|auth|bearer|cookie|session)/i;

/** Redact credentials from a command line and cut it to 200 characters. */
export function redactCommand(raw) {
  if (typeof raw !== 'string') return '';
  if (CREDENTIAL_REF.test(raw)) return '[redacted: credentials]';
  let text = raw.replace(/\s+/g, ' ').trim();
  // Collapse embedded shell script bodies (-c/-Command) so query text never leaks.
  text = text.replace(/\s-(?:c|command|encodedcommand)\s+.*$/i, ' <inline-script>');
  const tokens = text.split(' ');
  // 1) The required SECRET_PATTERN substitution, but overwrite only the final
  //    value token so `--db password=abc` does not leave `abc` behind
  //    (`--token [redacted]`).
  const joined = tokens.join(' ');
  const hits = [];
  for (const m of joined.matchAll(SECRET_PATTERN)) hits.push([m.index, m[0]]);
  for (const [start, matched] of hits) {
    const words = matched.split(' ');
    const last = words.pop();
    tokens[tokenOf(tokens, start) + words.length] = last.replace(/\S*$/, '[redacted]');
  }
  // 2) Keep a secret flag's name visible but never its value:
  //    `--token abc` -> `--token [redacted]`, `--key=x` -> `--key=[redacted]`.
  for (let i = 0; i < tokens.length; i += 1) {
    const flag = /^-{1,2}([A-Za-z][\w-]*)$/.exec(tokens[i]);
    if (flag && SECRET_FLAG.test(flag[1]) && i + 1 < tokens.length && !/^-{1,2}/.test(tokens[i + 1])) {
      tokens[i + 1] = '[redacted]';
    }
    const pair = /^(--?[\w-]+)=(.+)$/.exec(tokens[i]);
    if (pair && SECRET_FLAG.test(pair[1])) tokens[i] = `${pair[1]}=[redacted]`;
    const kv = /^([\w.-]+)[:=](.+)$/.exec(tokens[i]);
    if (kv && SECRET_FLAG.test(kv[1])) tokens[i] = `${kv[1]}=[redacted]`;
  }
  // 3) Long opaque tokens with no recognizable key name are likely credentials.
  const out = tokens.map((t) => t.replace(/[A-Za-z0-9+/=][A-Za-z0-9_\-+/=]{31,}/g, '[redacted]')).join(' ');
  return trim(out, MAX_COMMAND_CHARS);
}

// Index of the space-separated token containing character offset `offset`.
function tokenOf(tokens, offset) {
  let pos = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const end = pos + tokens[i].length;
    if (offset <= end) return i;
    pos = end + 1;
  }
  return Math.max(tokens.length - 1, 0);
}

function cleanLabel(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return fallback;
  return trim(text.replace(SECRET_PATTERN, '[redacted]'), 80);
}

function trim(text, max) {
  if (typeof text !== 'string') return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function isTerminal(status) {
  return TERMINAL_STATES.has(String(status || '').toLowerCase());
}

function parseCimDate(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'bigint') return msToIso(Number(value));
  if (isObject(value) && (typeof value.value === 'string' || typeof value.value === 'number')) return parseCimDate(value.value);
  const text = String(value).trim();
  const cim = /^\/?Date\((-?\d+)(?:[+-]\d+)?\)\/?$/.exec(text); // \/Date(ms)\/ from ConvertTo-Json
  if (cim) return msToIso(Number(cim[1]));
  if (/^\d{10,17}$/.test(text)) return msToIso(Number(text));
  return validIso(text);
}

function validIso(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function msToIso(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// Our own process and its parent (the DSH shell runner hosting the query).
function ownPid() {
  return Number.isInteger(process.ppid) && process.ppid > 0 ? process.ppid : process.pid;
}

function toPid(value) {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function pick(obj, keys) {
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function safePid(row) {
  const pid = toPid(isObject(row) ? row.ProcessId : null);
  return pid === null ? '?' : String(pid);
}

function providerLabel(provider) {
  return { freebuff: 'Freebuff', opencode: 'OpenCode', claude: 'Claude', codex: 'Codex', deepai: 'DeepAI Code' }[provider] || provider;
}

function idFor(text) {
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}

function toSlashes(s) {
  return String(s || '').replace(/\\/g, '/');
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function msg(err) {
  return err instanceof Error ? err.message : String(err);
}

export async function collect() {
  const live = await collectLiveAgents();
  const agents = Array.isArray(live.agents) ? live.agents : [];
  return {
    id: 'live',
    name: 'Live agents',
    status: live.errors && live.errors.length ? 'error' : 'local',
    tokens: { total: 0, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    sessions: [],
    limits: [],
    models: [],
    agents,
    notes: Array.isArray(live.notes) ? live.notes : [],
    errors: Array.isArray(live.errors) ? live.errors : [],
  };
}

export default collectLiveAgents;
