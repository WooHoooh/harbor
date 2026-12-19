import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCatalog } from '../catalog.mjs';
import { envPath, homePath } from '../paths.mjs';

const MANICODE_DIR = envPath('HARBOR_MANICODE_DIR', homePath('.config', 'manicode'));
const PROJECTS_DIR = path.join(MANICODE_DIR, 'projects');
const SETTINGS_PATH = path.join(MANICODE_DIR, 'settings.json');
const METADATA_PATH = path.join(MANICODE_DIR, 'freebuff-metadata.json');
const CLI_PATH = path.join(MANICODE_DIR, 'freebuff.exe');
const DESKTOP_STATE_PATH = envPath(
  'HARBOR_FREEBUFF_DESKTOP_STATE',
  homePath('.config', 'freebuff-desktop', 'state.json'),
);
const AGENTS_PATH = envPath(
  'HARBOR_FREEBUFF_AGENTS',
  homePath('.agents', 'skills', 'xqc-swarm', '.state', 'freebuff-agents.json'),
);

const MAX_PROJECTS = 50;
const MAX_CHATS = 500;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_LOG_BYTES = 8 * 1024 * 1024;
const MAX_LOG_LINES = 20000;
const MAX_TITLE_CHARS = 120;
const MAX_AGENT_MATCH_WINDOW_MS = 10 * 60 * 1000;
const CHAT_ID_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z$/;

const ACCOUNT_SCRIPT_PATH = fileURLToPath(new URL('../scripts/freebuff-account.mjs', import.meta.url));
const ACCOUNT_CACHE_TTL_MS = 120 * 1000;
const ACCOUNT_FAILURE_TTL_MS = 30 * 1000;
const ACCOUNT_SCRIPT_TIMEOUT_MS = 15 * 1000;
const ACCOUNT_STDOUT_LIMIT = 2 * 1024 * 1024;
const ACCOUNT_STDERR_LIMIT = 64 * 1024;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

let accountUsageCache = null;

const MODELS = getCatalog({ detected: [], include: ['freebuff'] }).models
  .filter((model) => model.provider === 'freebuff')
  .map((model) => ({
    id: model.id,
    label: model.name,
    name: model.name,
    provider: 'freebuff',
    efforts: model.efforts.slice(),
    defaultEffort: model.defaultEffort,
    contextWindow: model.contextWindow,
  }));

function zeroTokens() {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}

function number(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function epochMs(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n > 1e12) return n;
  if (n > 1e9) return n * 1000;
  return null;
}

function timeMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return epochMs(value);
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) return epochMs(Number(trimmed));
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseChatTime(chatId) {
  if (typeof chatId !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})\.(\d{3})Z$/.exec(chatId);
  if (!match) return null;
  const parsed = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizePath(value) {
  return String(value || '').replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
}

function projectMatchesAgent(project, agent) {
  if (!agent || !agent.cwd) return true;
  const base = normalizePath(agent.cwd).split('/').pop();
  return base === String(project || '').toLowerCase();
}

function readJsonLimited(file, maxBytes = MAX_JSON_BYTES) {
  const stat = fs.statSync(file);
  if (stat.size > maxBytes) throw new Error(`file exceeds ${maxBytes} byte read limit`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readTextLimited(file, maxBytes = MAX_JSON_BYTES) {
  const stat = fs.statSync(file);
  if (stat.size > maxBytes) return null;
  return fs.readFileSync(file, 'utf8');
}

function readTextTail(file, maxBytes) {
  const stat = fs.statSync(file);
  if (stat.size <= maxBytes) {
    return { text: fs.readFileSync(file, 'utf8'), truncated: false };
  }
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes);
    fs.readSync(fd, buffer, 0, maxBytes, stat.size - maxBytes);
    let text = buffer.toString('utf8');
    const newline = text.indexOf('\n');
    text = newline >= 0 ? text.slice(newline + 1) : '';
    return { text, truncated: true };
  } finally {
    fs.closeSync(fd);
  }
}

function emptyLogStats() {
  return {
    exactUsage: zeroTokens(),
    summaryUsage: zeroTokens(),
    otherUsage: zeroTokens(),
    events: 0,
    summaryEvents: 0,
    otherEvents: 0,
    summaryTextTokens: 0,
    steps: 0,
    stepContextTokens: 0,
    stepCredits: 0,
    firstUsageAtMs: null,
    lastUsageAtMs: null,
    firstStepAtMs: null,
    lastStepAtMs: null,
    malformed: 0,
    truncated: false,
    model: null,
  };
}

function readLogStats(file) {
  const stats = emptyLogStats();
  const { text, truncated } = readTextTail(file, MAX_LOG_BYTES);
  stats.truncated = truncated;
  let lines = text.split(/\r?\n/);
  if (lines.length > MAX_LOG_LINES) {
    lines = lines.slice(-MAX_LOG_LINES);
    stats.truncated = true;
  }

  for (const line of lines) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      stats.malformed += 1;
      continue;
    }

    const data = entry && typeof entry.data === 'object' && entry.data !== null ? entry.data : null;
    if (!data) continue;
    const msg = typeof entry.msg === 'string' ? entry.msg : '';
    const ts = timeMs(entry.timestamp);

    if (!stats.model && typeof data.model === 'string' && data.model.includes('/') && !data.model.startsWith('fbm1.')) {
      stats.model = data.model;
    }

    // "Start agent ..." log lines record the prompt/context size for every main-agent step.
    // They have no output or cache split, so they are tracked separately as estimated input.
    if (/^Start agent\b/i.test(msg)) {
      const contextTokens = number(data.contextTokenCount);
      if (contextTokens > 0) {
        stats.steps += 1;
        stats.stepContextTokens += contextTokens;
        if (ts !== null) {
          if (stats.firstStepAtMs === null || ts < stats.firstStepAtMs) stats.firstStepAtMs = ts;
          if (stats.lastStepAtMs === null || ts > stats.lastStepAtMs) stats.lastStepAtMs = ts;
        }
      }
    }
    if (/^End agent\b/i.test(msg)) {
      stats.stepCredits += number(data.stepCreditsUsed);
    }

    const nested = data.usage && typeof data.usage === 'object' && !Array.isArray(data.usage) ? data.usage : {};
    const pick = (...keys) => {
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(data, key) && data[key] !== null && data[key] !== undefined) {
          return number(data[key]);
        }
      }
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(nested, key) && nested[key] !== null && nested[key] !== undefined) {
          return number(nested[key]);
        }
      }
      return 0;
    };

    const rawInput = pick('input_tokens', 'inputTokens', 'prompt_tokens', 'promptTokens');
    const cached = pick('cached_input_tokens', 'cachedInputTokens', 'cache_read_input_tokens', 'cacheReadInputTokens', 'cacheReadTokens');
    const cacheWrite = pick('cache_creation_input_tokens', 'cacheCreationInputTokens', 'cacheWriteTokens');
    const rawOutput = pick('output_tokens', 'outputTokens', 'completion_tokens', 'completionTokens');
    const rawReasoning = pick('reasoning_tokens', 'reasoningTokens');
    const summaryTextTokens = pick('summary_tokens', 'summaryTokens');

    if (!rawInput && !cached && !cacheWrite && !rawOutput && !rawReasoning) continue;

    // Match ccusage semantics used by the other collectors: input is the
    // uncached prompt remainder; total includes cache reads and writes.
    const input = rawInput >= cached + cacheWrite ? rawInput - cached - cacheWrite : rawInput;
    // AI SDK/provider output_tokens already includes reasoning; split it out so
    // output + reasoning stays additive instead of double counting.
    const reasoning = rawOutput > 0 ? Math.min(rawReasoning, rawOutput) : rawReasoning;
    const output = rawOutput > 0 ? rawOutput - reasoning : 0;

    const axiomEvent = typeof data.axiomEvent === 'string' ? data.axiomEvent : '';
    const isSummary = axiomEvent === 'compaction_summary'
      || /compaction_summary/i.test(msg)
      || /conversation summary/i.test(msg);
    const target = isSummary ? stats.summaryUsage : stats.otherUsage;

    for (const bucket of [target, stats.exactUsage]) {
      bucket.input += input;
      bucket.output += output;
      bucket.reasoning += reasoning;
      bucket.cacheRead += cached;
      bucket.cacheWrite += cacheWrite;
    }
    stats.events += 1;
    if (isSummary) {
      stats.summaryEvents += 1;
      // summary_tokens is summary text length, not an extra usage line; keep
      // it separate and never add it to output tokens.
      stats.summaryTextTokens += summaryTextTokens;
    } else {
      stats.otherEvents += 1;
    }
    if (ts !== null) {
      if (stats.firstUsageAtMs === null || ts < stats.firstUsageAtMs) stats.firstUsageAtMs = ts;
      if (stats.lastUsageAtMs === null || ts > stats.lastUsageAtMs) stats.lastUsageAtMs = ts;
    }
  }

  for (const bucket of [stats.exactUsage, stats.summaryUsage, stats.otherUsage]) {
    bucket.total = bucket.input + bucket.output + bucket.reasoning + bucket.cacheRead + bucket.cacheWrite;
  }
  return stats;
}

function readChatMessagesInfo(file) {
  let credits = 0;
  let messageCount = 0;
  if (!fs.existsSync(file)) return { credits, messageCount };
  try {
    const stat = fs.statSync(file);
    if (stat.size > MAX_JSON_BYTES) return { credits, messageCount };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(parsed)) {
      messageCount = parsed.length;
      for (const message of parsed) {
        if (message && typeof message === 'object') credits += number(message.credits);
      }
    }
  } catch {
    // Keep zero credits for unreadable or partial message files.
  }
  return { credits, messageCount };
}

function chatDirInfo(dir) {
  let hasSessionFiles = false;
  let latestMtime = 0;
  for (const name of ['chat-meta.json', 'chat-messages.json', 'run-state.json', 'chat-title.txt', 'log.jsonl']) {
    try {
      const stat = fs.statSync(path.join(dir, name));
      latestMtime = Math.max(latestMtime, stat.mtimeMs);
      if (name !== 'log.jsonl') hasSessionFiles = true;
    } catch {
      // Missing companion files are expected for older or log-only chats.
    }
  }
  return { hasSessionFiles, latestMtime };
}

function listChatDirs(project) {
  const projectDir = path.join(PROJECTS_DIR, project);
  const found = new Map();
  const add = (chatId, dir) => {
    if (!found.has(chatId)) found.set(chatId, { chatId, dir });
  };

  const nested = path.join(projectDir, 'chats');
  if (fs.existsSync(nested)) {
    try {
      const entries = fs.readdirSync(nested, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, MAX_CHATS);
      for (const entry of entries) add(entry.name, path.join(nested, entry.name));
    } catch {
      // Caller reports listing errors through the main scan try/catch.
    }
  }

  // Legacy root layout: projects/chats/<chatId> stores chats directly.
  try {
    const entries = fs.readdirSync(projectDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && CHAT_ID_RE.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_CHATS);
    for (const entry of entries) add(entry.name, path.join(projectDir, entry.name));
  } catch {
    // Project directory unreadable; handled by caller.
  }

  return [...found.values()];
}

function modelFromDisplayName(displayName) {
  if (typeof displayName !== 'string') return null;
  const text = displayName.trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const model of MODELS) {
    if (lower.includes(model.label.toLowerCase()) || lower.includes(model.id.toLowerCase())) return model.id;
  }
  const label = lower.split(/\bon\b/).pop() || '';
  if (/flash fast/.test(label)) return 'deepseek/deepseek-v4-flash-fast';
  if (/efficient/.test(label)) return 'deepseek/deepseek-v4.1-flash-efficient';
  if (/flash/.test(label)) return 'deepseek/deepseek-v4-flash';
  return null;
}

function templateModelFor(runState, mainState) {
  const templates = runState?.sessionState?.fileContext?.agentTemplates;
  if (!templates || typeof templates !== 'object') return null;
  const templateId = typeof mainState.agentType === 'string' ? mainState.agentType.trim() : '';
  if (!templateId) return null;
  const template = templates[templateId];
  if (!template || typeof template !== 'object') return null;
  return modelFromDisplayName(template.displayName);
}

function readSession(dir, project, chatId, hasSessionFiles) {
  const runStateFile = path.join(dir, 'run-state.json');
  let runState = null;
  if (fs.existsSync(runStateFile)) {
    try {
      runState = readJsonLimited(runStateFile);
    } catch {
      runState = null;
    }
  }

  const mainState = runState && runState.sessionState && typeof runState.sessionState.mainAgentState === 'object'
    ? runState.sessionState.mainAgentState
    : {};

  const metaFile = path.join(dir, 'chat-meta.json');
  let meta = null;
  if (fs.existsSync(metaFile)) {
    try {
      meta = readJsonLimited(metaFile, 1024 * 1024);
    } catch {
      meta = null;
    }
  }

  const titleFile = path.join(dir, 'chat-title.txt');
  let title = null;
  if (fs.existsSync(titleFile)) {
    try {
      const rawTitle = readTextLimited(titleFile, 4096);
      if (rawTitle) title = rawTitle.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_TITLE_CHARS) || null;
    } catch {
      title = null;
    }
  }
  if (!title) title = `${project} chat ${chatId}`;

  const startMs = parseChatTime(chatId);
  const lastActivityMs = timeMs(mainState.lastActivityAt);
  const timestamps = [];
  if (lastActivityMs !== null) timestamps.push(lastActivityMs);
  const metaMtime = timeMs(meta && meta.messagesMtimeMs);
  if (metaMtime !== null) timestamps.push(metaMtime);
  for (const name of ['chat-messages.json', 'chat-meta.json', 'run-state.json', 'log.jsonl', 'chat-title.txt']) {
    try {
      timestamps.push(fs.statSync(path.join(dir, name)).mtimeMs);
    } catch {
      // Missing companion files are expected for older chats.
    }
  }

  const messagesFile = path.join(dir, 'chat-messages.json');
  const messageInfo = readChatMessagesInfo(messagesFile);

  let stats = emptyLogStats();
  const logFile = path.join(dir, 'log.jsonl');
  if (fs.existsSync(logFile)) {
    try {
      stats = readLogStats(logFile);
    } catch {
      stats = emptyLogStats();
    }
  }

  if (startMs === null) {
    const fallbackStart = stats.firstStepAtMs
      ?? stats.firstUsageAtMs
      ?? (timestamps.length ? Math.min(...timestamps) : null);
    return {
      chatId,
      project,
      dir,
      title,
      hasSessionFiles,
      startMs: fallbackStart,
      updatedAtMs: timestamps.length ? Math.max(...timestamps) : null,
      lastActivityMs,
      messageCount: messageInfo.messageCount || number(meta && meta.messageCount),
      messageCredits: messageInfo.credits,
      creditsUsed: Math.max(number(mainState.creditsUsed), number(mainState.directCreditsUsed)),
      templateModel: templateModelFor(runState, mainState),
      stats,
    };
  }

  return {
    chatId,
    project,
    dir,
    title,
    hasSessionFiles,
    startMs,
    updatedAtMs: timestamps.length ? Math.max(...timestamps) : null,
    lastActivityMs,
    messageCount: messageInfo.messageCount || number(meta && meta.messageCount),
    messageCredits: messageInfo.credits,
    creditsUsed: Math.max(number(mainState.creditsUsed), number(mainState.directCreditsUsed)),
    templateModel: templateModelFor(runState, mainState),
    stats,
  };
}

function agentStartMs(agent) {
  return parseChatTime(agent && agent.threadId)
    ?? timeMs(agent && agent.startedAt)
    ?? timeMs(agent && agent.updatedAt);
}

function matchAgents(pending, agents) {
  const pendingIds = new Set(pending.map((session) => session.chatId));
  const direct = new Map();
  const unmatchedAgents = [];
  for (const agent of agents) {
    const threadId = typeof agent.threadId === 'string' ? agent.threadId.trim() : '';
    if (threadId && pendingIds.has(threadId) && !direct.has(threadId)) {
      direct.set(threadId, agent);
    } else {
      unmatchedAgents.push(agent);
    }
  }

  // Live CLI bridge entries can point at a log-only thread folder (created a
  // few seconds before the real chat folder). Pair leftover agents with the
  // nearest later state-bearing chat in the same project.
  const slots = pending
    .filter((session) => !direct.has(session.chatId) && session.startMs !== null)
    .map((session) => ({ session, assigned: null }));
  const sortedAgents = unmatchedAgents
    .map((agent) => ({ agent, time: agentStartMs(agent) }))
    .filter((entry) => entry.time !== null)
    .sort((a, b) => a.time - b.time || String(a.agent.threadId || '').localeCompare(String(b.agent.threadId || '')));

  let indirectMatches = 0;
  for (const { agent, time } of sortedAgents) {
    let bestIndex = -1;
    let bestDelta = Infinity;
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      if (slot.assigned) continue;
      if (!projectMatchesAgent(slot.session.project, agent)) continue;
      const delta = slot.session.startMs - time;
      if (delta < -1000 || delta > MAX_AGENT_MATCH_WINDOW_MS) continue;
      if (delta < bestDelta) {
        bestDelta = delta;
        bestIndex = i;
      }
    }
    if (bestIndex >= 0) {
      slots[bestIndex].assigned = agent;
      indirectMatches += 1;
    }
  }

  const matches = new Map(direct);
  for (const slot of slots) {
    if (slot.assigned) matches.set(slot.session.chatId, slot.assigned);
  }
  return { matches, indirectMatches };
}

function tokensOf(bucket) {
  return {
    input: bucket.input,
    output: bucket.output,
    reasoning: bucket.reasoning,
    cacheRead: bucket.cacheRead,
    cacheWrite: bucket.cacheWrite,
    total: bucket.total,
  };
}

function addBucket(target, source) {
  target.input += source.input;
  target.output += source.output;
  target.reasoning += source.reasoning;
  target.cacheRead += source.cacheRead;
  target.cacheWrite += source.cacheWrite;
}

function accountManicodeDir() {
  const override = typeof process.env.HARBOR_MANICODE_DIR === 'string'
    ? process.env.HARBOR_MANICODE_DIR.trim()
    : '';
  return override ? path.resolve(override) : MANICODE_DIR;
}

function resolveBunPath() {
  const configured = typeof process.env.HARBOR_FREEBUFF_BUN === 'string'
    ? process.env.HARBOR_FREEBUFF_BUN.trim()
    : '';
  if (configured) return configured;

  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const bundled = path.join(
      process.env.LOCALAPPDATA,
      'Programs',
      '@codebufffreebuff-desktop',
      'resources',
      'bun',
      'bun.exe',
    );
    if (fs.existsSync(bundled)) return bundled;
  }
  return 'bun';
}

function safeAccountError(value) {
  const raw = typeof value === 'string' ? value.replace(/[\r\n]+/g, ' ').trim() : '';
  if (!raw) return 'unknown error';
  // The Bun helper only emits short reasons, but keep this defensive so no
  // header/body fragment can ever reach notes or the API response.
  return raw
    .replace(/bearer\s+\S+/gi, 'bearer')
    .replace(/authorization\s*[:=]\s*\S+/gi, 'authorization')
    .slice(0, 120);
}

function runAccountScript(bin, script) {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderrBytes = 0;
    let timer = null;
    let child = null;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    const stop = () => {
      try {
        if (child && !child.killed) child.kill();
      } catch {
        // The process may already have exited.
      }
    };

    try {
      child = spawn(bin, [script], {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      });
    } catch {
      finish({ ok: false, error: 'could not start Bun' });
      return;
    }

    timer = setTimeout(() => {
      stop();
      finish({ ok: false, error: 'account script timed out' });
    }, ACCOUNT_SCRIPT_TIMEOUT_MS);

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      if (settled) return;
      stdout += chunk;
      if (stdout.length > ACCOUNT_STDOUT_LIMIT) {
        stop();
        finish({ ok: false, error: 'account script output too large' });
      }
    });
    child.stderr?.on('data', (chunk) => {
      if (settled) return;
      stderrBytes += Buffer.byteLength(chunk);
      if (stderrBytes > ACCOUNT_STDERR_LIMIT) {
        stop();
        finish({ ok: false, error: 'account script failed' });
      }
    });
    child.on('error', () => finish({ ok: false, error: 'could not start Bun' }));
    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        finish({ ok: false, error: `account script exited ${code === null ? 'unknown' : code}` });
        return;
      }
      const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const line = lines.length ? lines[lines.length - 1] : '';
      if (!line) {
        finish({ ok: false, error: 'account script returned no output' });
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        finish({ ok: false, error: 'account script returned invalid JSON' });
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        finish({ ok: false, error: 'account script returned invalid JSON' });
        return;
      }
      finish(parsed);
    });
  });
}

function sanitizeAccountUsage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const streak = raw.streak && typeof raw.streak === 'object' ? raw.streak : {};
  const recent = raw.recent && typeof raw.recent === 'object' ? raw.recent : {};
  const lifetime = raw.lifetime && typeof raw.lifetime === 'object' ? raw.lifetime : {};
  const peakDay = lifetime.peakDay && typeof lifetime.peakDay === 'object' ? lifetime.peakDay : {};
  const activeDates = Array.isArray(raw.activeDates)
    ? raw.activeDates.filter((value) => typeof value === 'string' && DATE_KEY_RE.test(value)).slice(0, 1000)
    : [];
  const sessionsByModel = Array.isArray(raw.sessionsByModel)
    ? raw.sessionsByModel
      .filter((entry) => entry && typeof entry === 'object')
      .slice(0, 200)
      .map((entry) => ({
        model: typeof entry.model === 'string' ? entry.model : null,
        sessions: number(entry.sessions),
        units: number(entry.units),
      }))
    : [];
  const lifetimeDaily = Array.isArray(lifetime.daily)
    ? lifetime.daily
      .filter((entry) => entry && typeof entry === 'object')
      .map((entry) => ({
        date: typeof entry.date === 'string' && DATE_KEY_RE.test(entry.date) ? entry.date : null,
        tokens: number(entry.tokens),
      }))
      .filter((entry) => entry.date)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 2000)
    : [];

  return {
    ok: true,
    fetchedAt: iso(raw.fetchedAt),
    timeZone: typeof raw.timeZone === 'string' ? raw.timeZone : null,
    todayDateKey: typeof raw.todayDateKey === 'string' && DATE_KEY_RE.test(raw.todayDateKey) ? raw.todayDateKey : null,
    windowDays: number(raw.windowDays),
    allTimeActiveDays: number(raw.allTimeActiveDays),
    streak: {
      current: number(streak.current),
      longest: number(streak.longest),
      todayUsed: streak.todayUsed === true,
    },
    activeDates,
    recent: {
      days: number(recent.days),
      messages: number(recent.messages),
      inputTokens: number(recent.inputTokens),
      cacheReadTokens: number(recent.cacheReadTokens),
      outputTokens: number(recent.outputTokens),
      totalTokens: number(recent.totalTokens),
    },
    lifetime: {
      totalTokens: number(lifetime.totalTokens),
      inputTokens: number(lifetime.inputTokens),
      outputTokens: number(lifetime.outputTokens),
      costUsd: number(lifetime.costUsd),
      peakDay: {
        date: typeof peakDay.date === 'string' && DATE_KEY_RE.test(peakDay.date) ? peakDay.date : null,
        tokens: number(peakDay.tokens),
      },
      firstDate: typeof lifetime.firstDate === 'string' && DATE_KEY_RE.test(lifetime.firstDate) ? lifetime.firstDate : null,
      days: number(lifetime.days),
      daily: lifetimeDaily,
    },
    sessionsByModel,
  };
}

// The live Freebuff account summary covers Desktop, CLI and web usage. Use it
// for the provider totals and daily chart so those surfaces are combined in
// Total tokens instead of counted only as local CLI estimates. Local session
// rows and the local usage breakdown stay available for reference.
export function combineAccountUsage(result, usage) {
  if (!result || typeof result !== 'object' || !usage || typeof usage !== 'object') return false;
  const lifetime = usage.lifetime && typeof usage.lifetime === 'object' ? usage.lifetime : {};
  const total = number(lifetime.totalTokens);
  if (!(total > 0)) return false;

  const output = Math.min(number(lifetime.outputTokens), total);
  const reportedInput = number(lifetime.inputTokens);
  const remaining = Math.max(0, total - output);
  const input = reportedInput > 0 ? Math.min(reportedInput, remaining) : remaining;

  result.tokens = {
    input,
    output,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total,
  };
  result.estimatedInputTokens = 0;
  result.usageScope = 'account-lifetime-desktop-cli-web';
  if (result.usageBreakdown && result.usageBreakdown.estimatedAgentSteps) {
    result.usageBreakdown.estimatedAgentSteps.includedIn = 'localCliTokens';
  }

  const daily = Array.isArray(lifetime.daily)
    ? lifetime.daily
      .filter((entry) => entry
        && typeof entry === 'object'
        && typeof entry.date === 'string'
        && DATE_KEY_RE.test(entry.date)
        && number(entry.tokens) > 0)
      .map((entry) => ({ date: entry.date, tokens: number(entry.tokens) }))
      .sort((a, b) => a.date.localeCompare(b.date))
    : [];
  if (daily.length) {
    result.usageSeries = {
      granularity: 'day',
      source: 'Freebuff account daily totals (Desktop, CLI and web); hourly split from local CLI sessions',
      buckets: daily,
    };
  }
  return true;
}

async function loadAccountUsage() {
  const flag = typeof process.env.HARBOR_FREEBUFF_ACCOUNT === 'string'
    ? process.env.HARBOR_FREEBUFF_ACCOUNT.trim().toLowerCase()
    : '';
  if (flag === 'off') return { disabled: true };

  const dir = accountManicodeDir();
  const bin = resolveBunPath();
  const cacheKey = `${dir}|${bin}|${ACCOUNT_SCRIPT_PATH}`;
  const now = Date.now();
  if (accountUsageCache && accountUsageCache.key === cacheKey && now - accountUsageCache.at < accountUsageCache.ttl) {
    return accountUsageCache.value;
  }

  let entry;
  const credentialsPath = path.join(dir, 'credentials.json');
  if (!fs.existsSync(credentialsPath)) {
    entry = { ok: false, error: 'credentials not found' };
  } else if (!fs.existsSync(ACCOUNT_SCRIPT_PATH)) {
    entry = { ok: false, error: 'account script missing' };
  } else {
    const raw = await runAccountScript(bin, ACCOUNT_SCRIPT_PATH);
    if (raw.ok === true) {
      const usage = sanitizeAccountUsage(raw);
      entry = usage ? { ok: true, usage } : { ok: false, error: 'invalid usage payload' };
    } else {
      entry = { ok: false, error: safeAccountError(raw.error) };
    }
  }

  accountUsageCache = {
    key: cacheKey,
    at: now,
    ttl: entry.ok ? ACCOUNT_CACHE_TTL_MS : ACCOUNT_FAILURE_TTL_MS,
    value: entry,
  };
  return entry;
}

function formatExactNumber(value) {
  // Notes are plain text; keep token counts exact with thousands separators.
  return Math.round(number(value)).toLocaleString('en-US');
}

function applyAccountUsage(result, account) {
  if (account.disabled) {
    result.accountUsage = null;
    result.notes.push('Freebuff account usage is disabled via HARBOR_FREEBUFF_ACCOUNT=off.');
    return;
  }
  if (!account.ok || !account.usage) {
    result.accountUsage = null;
    result.notes.push(`Freebuff account usage unavailable: ${safeAccountError(account.error)}.`);
    return;
  }

  const usage = account.usage;
  result.accountUsage = usage;
  const { lifetime, streak, recent } = usage;
  const localTotal = number(result.tokens?.total);
  const localSessions = Array.isArray(result.sessions) ? result.sessions.length : 0;
  const combined = combineAccountUsage(result, usage);
  const saved = Math.round(number(lifetime.costUsd)).toLocaleString('en-US');
  const peak = lifetime.peakDay?.date
    ? `${formatExactNumber(lifetime.peakDay.tokens)} on ${lifetime.peakDay.date}`
    : `${formatExactNumber(lifetime.peakDay?.tokens)} (date unknown)`;
  const streakDays = number(streak.current);
  result.notes.push(`Freebuff account usage (Desktop, CLI and web): ${formatExactNumber(lifetime.totalTokens)} lifetime tokens, $${saved} saved, peak ${peak}, streak ${streakDays} day${streakDays === 1 ? '' : 's'} (longest ${number(streak.longest)}).`);
  result.notes.push(`Freebuff account usage last ${number(recent.days)} days: ${formatExactNumber(recent.totalTokens)} tokens across ${number(recent.messages).toLocaleString('en-US')} messages (${formatExactNumber(recent.inputTokens)} input including ${formatExactNumber(recent.cacheReadTokens)} cache read, ${formatExactNumber(recent.outputTokens)} output).`);
  if (combined) {
    result.notes.unshift(`Freebuff Total tokens and daily usage use the live account lifetime totals for Desktop, CLI and web: ${formatExactNumber(lifetime.totalTokens)} tokens (${formatExactNumber(lifetime.inputTokens)} input including cache reads, ${formatExactNumber(lifetime.outputTokens)} output). Local CLI log estimates (${formatExactNumber(localTotal)} tokens across ${localSessions} session(s)) stay in Recent local CLI sessions and are not added again. The lifetime account summary does not report a cache read/write split.`);
  }
  result.notes.push(`Freebuff account usage source: usage-summary API authenticated by the local Freebuff CLI sign-in, covering Desktop, CLI and web; ${usage.activeDates.length} active dates in the ${number(usage.windowDays)}-day window and ${number(usage.allTimeActiveDays)} active days all time. Cached up to 2 minutes.`);
}

export async function collect() {
  const result = {
    id: 'freebuff',
    name: 'Freebuff',
    status: 'not_found',
    tokens: zeroTokens(),
    costUsd: null,
    sessions: [],
    limits: [],
    models: MODELS,
    notes: [],
    errors: [],
    accountUsage: null,
  };

  let settings = null;
  let metadata = null;
  let desktopState = null;
  let agents = [];

  try {
    if (fs.existsSync(SETTINGS_PATH)) settings = readJsonLimited(SETTINGS_PATH);
  } catch (error) {
    result.errors.push(`Could not read Freebuff settings: ${error.message}`);
  }

  try {
    if (fs.existsSync(METADATA_PATH)) metadata = readJsonLimited(METADATA_PATH);
  } catch (error) {
    result.errors.push(`Could not read Freebuff metadata: ${error.message}`);
  }

  try {
    if (fs.existsSync(DESKTOP_STATE_PATH)) desktopState = readJsonLimited(DESKTOP_STATE_PATH);
  } catch (error) {
    result.errors.push(`Could not read Freebuff desktop metadata: ${error.message}`);
  }

  try {
    if (fs.existsSync(AGENTS_PATH)) {
      const parsed = readJsonLimited(AGENTS_PATH, 1024 * 1024);
      if (Array.isArray(parsed)) agents = parsed.filter((agent) => agent && typeof agent === 'object');
    }
  } catch (error) {
    result.errors.push(`Could not read Freebuff active agent metadata: ${error.message}`);
  }

  const candidates = new Map();
  let totalChatDirs = 0;

  try {
    if (fs.existsSync(PROJECTS_DIR)) {
      const projectEntries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, MAX_PROJECTS);

      for (const projectEntry of projectEntries) {
        const project = projectEntry.name;
        let chatDirs;
        try {
          chatDirs = listChatDirs(project);
        } catch (error) {
          result.errors.push(`Could not list Freebuff chats for ${project}: ${error.message}`);
          continue;
        }
        for (const { chatId, dir } of chatDirs) {
          totalChatDirs += 1;
          const info = chatDirInfo(dir);
          const candidate = { chatId, project, dir, ...info };
          const existing = candidates.get(chatId);
          if (!existing) {
            candidates.set(chatId, candidate);
          } else if ((candidate.hasSessionFiles && !existing.hasSessionFiles)
            || (candidate.hasSessionFiles === existing.hasSessionFiles && candidate.latestMtime > existing.latestMtime)) {
            candidates.set(chatId, candidate);
          }
        }
      }
    }
  } catch (error) {
    result.errors.push(`Freebuff chat scan failed: ${error.message}`);
  }

  const duplicateDirs = Math.max(0, totalChatDirs - candidates.size);
  const pending = [];
  let skippedLogOnly = 0;
  let logOnlyIncluded = 0;

  for (const candidate of candidates.values()) {
    let session;
    try {
      session = readSession(candidate.dir, candidate.project, candidate.chatId, candidate.hasSessionFiles);
    } catch (error) {
      result.errors.push(`Could not read Freebuff chat ${candidate.project}/${candidate.chatId}: ${error.message}`);
      continue;
    }
    const hasLoggedEvidence = session.stats.events > 0
      || session.stats.steps > 0
      || session.stats.stepCredits > 0;
    if (!candidate.hasSessionFiles && !hasLoggedEvidence) {
      skippedLogOnly += 1;
      continue;
    }
    if (!candidate.hasSessionFiles) logOnlyIncluded += 1;
    pending.push(session);
  }

  const { matches: agentsByThread, indirectMatches } = matchAgents(pending, agents);

  const settingsModel = typeof settings?.freebuffModel === 'string' ? settings.freebuffModel : null;
  const effortMap = settings && typeof settings.freebuffReasoningEfforts === 'object' ? settings.freebuffReasoningEfforts : {};

  const summaryTotals = zeroTokens();
  const otherTotals = zeroTokens();
  const exactTotals = zeroTokens();
  let summarySessions = 0;
  let coveredSessions = 0;
  let stepSessions = 0;
  let summaryTextTotal = 0;
  let stepsTotal = 0;
  let stepContextTotal = 0;
  let stepCreditsTotal = 0;
  let messageCreditsTotal = 0;
  let runStateCreditsTotal = 0;
  let unmatchedSettingsSessions = 0;
  let malformedLines = 0;
  let truncatedLogs = 0;

  for (const raw of pending) {
    const stats = raw.stats;
    const exact = stats.exactUsage;
    const stepContextTokens = stats.stepContextTokens;
    const tokens = {
      input: exact.input + stepContextTokens,
      output: exact.output,
      reasoning: exact.reasoning,
      cacheRead: exact.cacheRead,
      cacheWrite: exact.cacheWrite,
    };
    const total = tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite;

    const agent = agentsByThread.get(raw.chatId) || null;
    const model = agent?.model || raw.templateModel || stats.model || settingsModel || 'unknown';
    const effort = agent?.effort || effortMap?.[model] || null;
    const fallbackTitle = `${raw.project} chat ${raw.chatId}`;
    const title = raw.title === fallbackTitle && agent?.title ? agent.title : raw.title;
    if (!agent) unmatchedSettingsSessions += 1;

    result.sessions.push({
      id: `${raw.project}/${raw.chatId}`,
      project: raw.project,
      title,
      model,
      effort,
      startedAt: iso(raw.startMs),
      updatedAt: iso(raw.updatedAtMs),
      lastActivityAt: iso(raw.lastActivityMs),
      tokens,
      totalTokens: total,
      steps: stats.steps,
      estimatedInputTokens: stepContextTokens,
      usageEvents: stats.events,
      summaryEvents: stats.summaryEvents,
      summaryTokens: stats.summaryTextTokens,
      firstUsageAt: iso(stats.firstUsageAtMs),
      lastUsageAt: iso(stats.lastUsageAtMs),
      firstStepAt: iso(stats.firstStepAtMs),
      lastStepAt: iso(stats.lastStepAtMs),
      creditsUsed: raw.creditsUsed,
      exactTokens: tokensOf(exact),
    });

    addBucket(exactTotals, exact);
    addBucket(summaryTotals, stats.summaryUsage);
    addBucket(otherTotals, stats.otherUsage);
    if (stats.summaryEvents > 0) summarySessions += 1;
    if (stats.events > 0) coveredSessions += 1;
    if (stats.steps > 0) stepSessions += 1;
    summaryTextTotal += stats.summaryTextTokens;
    stepsTotal += stats.steps;
    stepContextTotal += stepContextTokens;
    stepCreditsTotal += stats.stepCredits;
    messageCreditsTotal += raw.messageCredits;
    runStateCreditsTotal += raw.creditsUsed;
    malformedLines += stats.malformed;
    if (stats.truncated) truncatedLogs += 1;
  }

  for (const bucket of [exactTotals, summaryTotals, otherTotals]) {
    bucket.total = bucket.input + bucket.output + bucket.reasoning + bucket.cacheRead + bucket.cacheWrite;
  }

  result.sessions.sort((a, b) => {
    const left = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const right = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    return right - left;
  });

  for (const session of result.sessions) {
    result.tokens.input += session.tokens.input;
    result.tokens.output += session.tokens.output;
    result.tokens.reasoning += session.tokens.reasoning;
    result.tokens.cacheRead += session.tokens.cacheRead;
    result.tokens.cacheWrite += session.tokens.cacheWrite;
  }
  result.tokens.total = result.tokens.input
    + result.tokens.output
    + result.tokens.reasoning
    + result.tokens.cacheRead
    + result.tokens.cacheWrite;

  result.usageScope = 'exact-summary-calls-plus-estimated-step-input';
  result.estimatedInputTokens = stepContextTotal;
  result.loggedSummaryTextTokens = summaryTextTotal;
  result.creditsUsed = Math.max(stepCreditsTotal, messageCreditsTotal, runStateCreditsTotal);
  result.usageBreakdown = {
    exactSummaryCalls: {
      events: pending.reduce((sum, item) => sum + item.stats.summaryEvents, 0),
      sessions: summarySessions,
      tokens: tokensOf(summaryTotals),
      summaryTextTokens: summaryTextTotal,
    },
    exactOtherUsageEvents: {
      events: pending.reduce((sum, item) => sum + item.stats.otherEvents, 0),
      tokens: tokensOf(otherTotals),
    },
    estimatedAgentSteps: {
      steps: stepsTotal,
      sessions: stepSessions,
      promptTokens: stepContextTotal,
      includedIn: 'tokens.input',
      note: 'Summed contextTokenCount from Start agent log lines; prompt size per step includes cached context and systemTokens. No output or cache split is logged for normal turns.',
    },
    recordedCredits: {
      stepCreditsUsed: stepCreditsTotal,
      messageCredits: messageCreditsTotal,
      runStateCreditsUsed: runStateCreditsTotal,
    },
  };

  const recentProjects = Array.isArray(desktopState?.recentProjects) ? desktopState.recentProjects.length : 0;
  const cliDetected = fs.existsSync(CLI_PATH);

  if (cliDetected || settings || metadata || desktopState || result.sessions.length) {
    result.status = 'local';
  } else {
    result.notes.push('No Freebuff CLI or local metadata was found.');
  }

  if (result.sessions.length) {
    result.notes.push(`Found ${result.sessions.length} local Freebuff CLI chat session(s) under ${PROJECTS_DIR.replaceAll('\\', '/')} (${coveredSessions} with logged usage events, ${stepSessions} with logged agent steps).`);
    if (summaryTotals.total > 0 || otherTotals.total > 0) {
      result.notes.push(`Exact usage is only logged by Freebuff CLI for conversation-summary/compaction calls: ${summarySessions} session(s) with ${result.usageBreakdown.exactSummaryCalls.events} event(s) = ${summaryTotals.input.toLocaleString('en-US')} uncached input + ${summaryTotals.output.toLocaleString('en-US')} output + ${summaryTotals.cacheRead.toLocaleString('en-US')} cache read + ${summaryTotals.cacheWrite.toLocaleString('en-US')} cache write (${summaryTotals.total.toLocaleString('en-US')} tokens). summary_tokens (${summaryTextTotal.toLocaleString('en-US')} total) is summary text length, reported separately and never added to output.`);
      if (otherTotals.total > 0) {
        result.notes.push(`${result.usageBreakdown.exactOtherUsageEvents.events} other local usage event(s) contributed ${otherTotals.total.toLocaleString('en-US')} tokens.`);
      }
    }
    if (stepsTotal > 0) {
      result.notes.push(`Normal turns do not log output, reasoning or cache-split usage locally, so prompt/input tokens are estimated from summed contextTokenCount of ${stepsTotal} logged Start agent step(s) across ${stepSessions} session(s): ${stepContextTotal.toLocaleString('en-US')} tokens. That estimate is included in the local CLI session totals (it includes cached context and systemTokens; systemTokens is not added again) and is replaced by live account totals in Total tokens when available. Normal-turn output/reasoning tokens and step cache reads are unrecorded locally, so the local CLI logs undercount real usage.`);
    } else {
      result.notes.push('Normal Freebuff CLI chat turns log no token usage locally; only recorded summary/other usage events are included.');
    }
    result.notes.push(`Local CLI log breakdown (used for Recent local CLI sessions and notes; replaced by account lifetime totals in Total tokens when available): input = ${exactTotals.input.toLocaleString('en-US')} exact uncached summary input + ${stepContextTotal.toLocaleString('en-US')} estimated step prompt tokens; output = ${exactTotals.output.toLocaleString('en-US')} summary output only; reasoning = ${exactTotals.reasoning.toLocaleString('en-US')} (split out of output); cacheRead = ${exactTotals.cacheRead.toLocaleString('en-US')} summary cache reads only.`);
    if (unmatchedSettingsSessions > 0) {
      const fallback = settingsModel || 'unknown';
      result.notes.push(`${unmatchedSettingsSessions} chat(s) have no matching entry in freebuff-agents.json; model falls back to run-state agentTemplates displayName where available, otherwise current CLI settings (${fallback}). Effort is only recorded in freebuff-agents.json and logs store opaque fbm1 model IDs, so earlier sessions may show effort null.`);
    }
    if (indirectMatches > 0) {
      result.notes.push(`Matched ${indirectMatches} chat(s) to freebuff-agents.json by project/start-time proximity because their bridge threadId folders contain only log.jsonl.`);
    }
  } else {
    result.notes.push('No local Freebuff CLI chat sessions were found.');
  }

  if (duplicateDirs > 0) {
    result.notes.push(`Deduplicated ${duplicateDirs} copied chat folder(s) sharing a chat id across project directories (kept the session-bearing/newer copy).`);
  }
  if (skippedLogOnly > 0) {
    result.notes.push(`${skippedLogOnly} chat folder(s) contained only log.jsonl with no session state, steps or usage events and were skipped.`);
  }
  if (logOnlyIncluded > 0) {
    result.notes.push(`${logOnlyIncluded} chat folder(s) without session state but with logged steps/usage events were included.`);
  }
  if (agents.length) {
    const activeAgents = agents.filter((agent) => /^(running|active|live|working|starting|queued)$/i.test(String(agent.status || '').trim()));
    result.notes.push(`freebuff-agents.json lists ${activeAgents.length} active Freebuff agent(s) (${agents.length} tracked).`);
  }
  if (recentProjects) {
    result.notes.push(`Freebuff desktop metadata lists ${recentProjects} recent project(s).`);
  }
  if (malformedLines > 0) {
    result.notes.push(`Skipped ${malformedLines} malformed JSONL line(s) while reading Freebuff logs.`);
  }
  if (truncatedLogs > 0) {
    result.notes.push(`${truncatedLogs} Freebuff log(s) exceeded read limits; only the newest tail was parsed.`);
  }
  result.notes.push(`Recorded local credits: run-state creditsUsed ${runStateCreditsTotal}, End-agent stepCreditsUsed ${stepCreditsTotal}, chat-message credits ${messageCreditsTotal}; creditsUsed is the largest source (${result.creditsUsed}). No USD cost is stored locally, so costUsd is null.`);

  try {
    applyAccountUsage(result, await loadAccountUsage());
  } catch {
    result.accountUsage = null;
    result.notes.push('Freebuff account usage unavailable: internal error.');
  }

  return result;
}
