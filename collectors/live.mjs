








import { execFile } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { deepaiThreadsPath, freebuffAgentsPath, termuxBridgePath } from '../paths.mjs';

const PS_TIMEOUT_MS = 4000;
const MAX_COMMAND_CHARS = 200;
const MAX_STATE_BYTES = 4 * 1024 * 1024;

const deepAIThreadsFile = () => deepaiThreadsPath();
const freebuffAgentsFile = () => freebuffAgentsPath();
const termuxBridgeFile = () => termuxBridgePath();
const TERMUX_ACTIVE_STATES = new Set(['queued', 'starting', 'running']);
const TERMUX_HELPER_STALE_MS = 120000;

const PS_QUERY = [
  'Get-CimInstance Win32_Process',
  "| Where-Object { $_.Name -match 'node|bun|freebuff|deepseek|claude|codex|opencode|deepai|dsh' }",
  '| Select-Object ProcessId,ParentProcessId,Name,CreationDate,CommandLine',
  '| ConvertTo-Json -Compress',
].join(' ');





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


export async function collectLiveAgents() {
  const out = { agents: [], notes: [], errors: [] };
  try { await scanProcesses(out); } catch (err) { out.errors.push(`process scan failed: ${msg(err)}`); }
  try { scanDeepAIThreads(out); } catch (err) { out.errors.push(`deepai-threads read failed: ${msg(err)}`); }
  try { scanFreebuffAgents(out); } catch (err) { out.errors.push(`freebuff-agents read failed: ${msg(err)}`); }
  try { scanTermuxTasks(out); } catch (err) { out.errors.push(`termux-bridge read failed: ${msg(err)}`); }
  dedupe(out);
  return out;
}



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
  if (process.platform !== 'win32') {
    out.notes.push('process scan is Windows-only; reporting state-file agents only');
    return;
  }
  const res = await runPowershellQuery();
  if (res.error) {
    if (typeof res.error.code === 'number') {
      const stderr = String(res.stderr || '').trim().slice(0, 200);
      out.errors.push(`powershell exited ${res.error.code}${stderr ? `: ${stderr}` : ''}`);
    } else {
      out.errors.push(`powershell query error: ${msg(res.error)}`);
      return;
    }
  }
  stdout = res.stdout;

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
  if (isObject(data)) return [data];
  out.notes.push('powershell output had an unexpected shape');
  return [];
}






export function classifyProcessRow(row) {
  if (!isObject(row)) return { kind: 'ignore', reason: 'not a process row' };
  const pid = toPid(row.ProcessId);
  if (pid === null) return { kind: 'ignore', reason: 'missing pid' };
  const ppid = toPid(row.ParentProcessId);
  const name = typeof row.Name === 'string' ? row.Name : '';
  const rawCommand = typeof row.CommandLine === 'string' ? row.CommandLine : '';
  const command = toSlashes(rawCommand);
  const baseName = path.win32.basename(name) || name;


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


export function processHelperReason({ name = '', baseName = path.win32.basename(name) || name, rawCommand = '', command = toSlashes(rawCommand) } = {}) {
  if (WMI_HELPER.test(name) || WMI_QUERY.test(rawCommand)) return 'WMI/shell query';
  if (ELECTRON_HELPER.test(rawCommand)) return 'Electron child process';
  if (HELPER_NAME.test(baseName)) return `helper process ${baseName}`;
  if (FREEBUFF_HELPER.test(command)) return 'Freebuff helper process';
  if (FREEBUFF_DESKTOP.test(command)) return 'Freebuff desktop app';
  if (/^freebuff\.exe$/i.test(baseName)
    && !/[\\/]\.config[\\/]manicode[\\/]freebuff\.exe\b/i.test(command)
    && !/--(?:task|prompt|message)\b/i.test(rawCommand)) return 'Freebuff desktop app';


  if (DEEPAI_SHELL.test(baseName) && !DEEPAI_AGENT.test(command)) return 'DeepAI desktop/shared host';
  return '';
}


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

function scanTermuxTasks(out) {
  const data = readStateJson(termuxBridgeFile(), 'termux-bridge', out);
  if (data === null) return;
  const helperSeenMs = Date.parse(String((data.helper && data.helper.lastSeenAt) || ''));
  const helperStale = Number.isFinite(helperSeenMs) && Date.now() - helperSeenMs > TERMUX_HELPER_STALE_MS;
  for (const t of asArray(data, 'termux-bridge', out)) {
    const id = pick(t, ['id']);
    if (id === undefined) { out.notes.push('termux-bridge task without id skipped'); continue; }
    const status = String(pick(t, ['status']) || '').toLowerCase();
    if (!TERMUX_ACTIVE_STATES.has(status)) continue;
    if (helperStale && status === 'running') continue;
    const title = cleanLabel(pick(t, ['title', 'name']), 'Freebuff task (Termux)');
    out.agents.push({
      id: idFor(`termux:${id}`),
      provider: 'freebuff',
      name: title,
      pid: null,
      processName: null,
      task: title,
      status: status === 'running' ? 'running' : 'starting',
      startedAt: validIso(pick(t, ['startedAt', 'createdAt'])),
      command: trim(`termux task ${id}`, MAX_COMMAND_CHARS),
      threadId: null,
      source: 'Termux bridge',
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
    for (const k of ['agents', 'threads', 'items', 'data', 'tasks']) {
      if (Array.isArray(data[k])) return data[k].filter(isObject);
    }
  }
  out.notes.push(`${label} state was not an array`);
  return [];
}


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



const SECRET_PATTERN = /(api[_-]?key|token|secret|authorization|bearer|password)[=: ]+\S+/gi;


const CREDENTIAL_REF = /(^|[\s"'/.\\])(\.netrc|_netrc|credentials\.json|\.npmrc|\.pypirc|\.env(\.[\w-]+)?|id_rsa|id_ed25519|auth\.json)([\s"'=]|$)|--?(api[-_]?key|password|authorization)[= ]/i;
const SECRET_FLAG = /(token|secret|key|passw|auth|bearer|cookie|session)/i;


export function redactCommand(raw) {
  if (typeof raw !== 'string') return '';
  if (CREDENTIAL_REF.test(raw)) return '[redacted: credentials]';
  let text = raw.replace(/\s+/g, ' ').trim();

  text = text.replace(/\s-(?:c|command|encodedcommand)\s+.*$/i, ' <inline-script>');
  const tokens = text.split(' ');



  const joined = tokens.join(' ');
  const hits = [];
  for (const m of joined.matchAll(SECRET_PATTERN)) hits.push([m.index, m[0]]);
  for (const [start, matched] of hits) {
    const words = matched.split(' ');
    const last = words.pop();
    tokens[tokenOf(tokens, start) + words.length] = last.replace(/\S*$/, '[redacted]');
  }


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

  const out = tokens.map((t) => t.replace(/[A-Za-z0-9+/=][A-Za-z0-9_\-+/=]{31,}/g, '[redacted]')).join(' ');
  return trim(out, MAX_COMMAND_CHARS);
}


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
  const cim = /^\/?Date\((-?\d+)(?:[+-]\d+)?\)\/?$/.exec(text);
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
