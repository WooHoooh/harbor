import fs from 'node:fs';
import path from 'node:path';
import { envPath, homePath } from '../paths.mjs';

const ROOTS = [
  envPath('HARBOR_CLAUDE_PROJECTS', homePath('.claude', 'projects')),
  envPath('HARBOR_CLAUDE_SESSIONS', homePath('.claude', 'sessions')),
];

const FULL_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode', 'ultrathink'];
const STANDARD_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const MODELS = [
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    efforts: FULL_EFFORTS,
    notes: 'Flagship model for deep coding and review.',
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    efforts: FULL_EFFORTS,
    notes: 'Balanced flagship model for agentic work.',
  },
  {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    efforts: ['low', 'medium', 'high', 'max'],
    notes: 'Low-latency model for small edits and checks.',
  },
  {
    id: 'claude-fable-5-1',
    label: 'Claude Fable 5.1',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'],
    notes: 'Creative long-context model with strong tool use.',
  },
  {
    id: 'claude-opus-4-6',
    label: 'Claude Opus 4.6',
    efforts: FULL_EFFORTS,
    notes: 'Previous-generation Opus with extended reasoning.',
  },
  {
    id: 'claude-sonnet-4-6',
    label: 'Claude Sonnet 4.6',
    efforts: STANDARD_EFFORTS,
    notes: 'Fast, dependable model for coding tasks.',
  },
  {
    id: 'claude-haiku-4-5',
    label: 'Claude Haiku 4.5',
    efforts: ['low', 'medium', 'high'],
    notes: 'Compact model for quick, inexpensive tasks.',
  },
].map((model) => ({
  ...model,
  name: model.label,
  provider: 'claude',
  defaultEffort: 'high',
  contextWindow: 200000,
}));

function zeroTokens() {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}

function number(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isSkipped(name) {
  return /^(backups?|credentials?|auth|secrets?|tokens?)$/i.test(name)
    || /^(credentials?|auth|secrets?|tokens?)[.-]/i.test(name);
}

function findLogFiles() {
  const files = [];
  for (const root of ROOTS) {
    if (!fs.existsSync(root)) continue;
    const stack = [root];
    while (stack.length) {
      const current = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const entry of entries) {
        if (isSkipped(entry.name)) continue;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile() && (entry.name.endsWith('.jsonl') || entry.name.endsWith('.json'))) {
          files.push(full);
        }
      }
    }
  }
  return files;
}

function cacheWriteTokens(usage) {
  const direct = number(usage?.cache_creation_input_tokens);
  if (direct) return direct;

  const cacheCreation = usage?.cache_creation;
  if (!cacheCreation || typeof cacheCreation !== 'object') return 0;

  let total = 0;
  for (const value of Object.values(cacheCreation)) {
    total += number(value);
  }
  return total;
}

function usageSnapshot(record) {
  const message = record?.message && typeof record.message === 'object' ? record.message : null;
  const usage = message?.usage || record?.usage;
  if (!usage || typeof usage !== 'object') return null;

  const input = number(usage.input_tokens);
  const output = number(usage.output_tokens);
  const cacheRead = number(usage.cache_read_input_tokens);
  const cacheWrite = cacheWriteTokens(usage);
  return { input, output, reasoning: 0, cacheRead, cacheWrite, total: input + output };
}

function timestampOf(record, fallback) {
  return iso(record?.timestamp || record?.message?.timestamp || record?.updatedAt || fallback);
}

function ingest(record, context, messages) {
  if (!record) return;

  if (Array.isArray(record)) {
    for (const item of record) ingest(item, context, messages);
    return;
  }
  if (typeof record !== 'object') return;

  const message = record.message && typeof record.message === 'object' ? record.message : null;
  const isAssistant = record.type === 'assistant' || message?.role === 'assistant' || message?.type === 'assistant';
  const usage = usageSnapshot(record);

  if (isAssistant && usage) {
    const sessionId = String(
      record.sessionId
      || record.session_id
      || message?.sessionId
      || message?.session_id
      || context.sessionId,
    );
    const messageId = message?.id || record.messageId || record.requestId || record.request_id;
    const model = String(message?.model || record.model || 'unknown');
    const updatedAt = timestampOf(record, context.fallbackTime);
    const key = messageId
      ? `${sessionId}:${messageId}`
      : `${sessionId}:${model}:${updatedAt}:${usage.input}:${usage.output}:${messages.size}`;

    const candidate = {
      key,
      sessionId,
      model,
      effort: typeof record.effort === 'string' ? record.effort : null,
      tokens: usage,
      updatedAt,
    };
    const previous = messages.get(key);
    if (!previous || Date.parse(candidate.updatedAt || 0) >= Date.parse(previous.updatedAt || 0)) {
      messages.set(key, candidate);
    }
  }

  if (Array.isArray(record.messages)) {
    for (const item of record.messages) ingest(item, context, messages);
  }
}

function ingestFile(file, messages) {
  const stat = fs.statSync(file);
  const fallbackTime = iso(stat.mtime);
  const context = {
    sessionId: path.basename(file).replace(/\.jsonl?$/i, ''),
    fallbackTime,
  };
  const text = fs.readFileSync(file, 'utf8');

  if (file.endsWith('.jsonl')) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        ingest(JSON.parse(line), context, messages);
      } catch {
        // A malformed log line should not hide the rest of the file.
      }
    }
    return;
  }

  try {
    ingest(JSON.parse(text), context, messages);
  } catch {
    // Non-log JSON files under these roots are ignored.
  }
}

export async function collect() {
  const result = {
    id: 'claude',
    name: 'Claude',
    status: 'not_found',
    tokens: zeroTokens(),
    costUsd: null,
    sessions: [],
    limits: [],
    models: MODELS,
    notes: [],
    errors: [],
  };

  try {
    const files = findLogFiles();
    const messages = new Map();

    for (const file of files) {
      try {
        ingestFile(file, messages);
      } catch (error) {
        result.errors.push(`Could not read Claude log ${path.basename(file)}: ${error.message}`);
      }
    }

    if (!messages.size) {
      result.notes.push(
        files.length
          ? 'Claude Code log files exist, but no assistant usage records were found; usage totals are zero.'
          : 'No Claude Code JSONL logs found under projects or sessions; usage totals are zero.',
      );
      return result;
    }

    const sessions = new Map();
    for (const message of messages.values()) {
      if (!sessions.has(message.sessionId)) {
        sessions.set(message.sessionId, {
          id: message.sessionId,
          title: `Claude session ${message.sessionId.slice(0, 8)}`,
          model: message.model,
          effort: message.effort,
          tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
          totalTokens: 0,
          updatedAt: message.updatedAt,
        });
      }

      const session = sessions.get(message.sessionId);
      session.tokens.input += message.tokens.input;
      session.tokens.output += message.tokens.output;
      session.tokens.reasoning += message.tokens.reasoning;
      session.tokens.cacheRead += message.tokens.cacheRead;
      session.tokens.cacheWrite += message.tokens.cacheWrite;
      session.totalTokens += message.tokens.total;
      session.model = message.model;
      session.effort = message.effort || session.effort;

      if (message.updatedAt && (!session.updatedAt || Date.parse(message.updatedAt) > Date.parse(session.updatedAt))) {
        session.updatedAt = message.updatedAt;
      }
    }

    result.sessions = Array.from(sessions.values()).sort((a, b) => {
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
      result.tokens.total += session.totalTokens;
    }

    result.status = 'local';
    result.notes.push('Assistant usage snapshots were deduplicated by message.id/requestId, keeping the latest snapshot.');
  } catch (error) {
    result.status = 'error';
    result.errors.push(`Claude collection failed: ${error.message}`);
  }

  return result;
}
