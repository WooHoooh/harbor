import fs from 'node:fs';
import path from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { envPath, homePath } from '../paths.mjs';

const CODEX_DIR = envPath('HARBOR_CODEX_DIR', homePath('.codex'));
const SESSIONS_DIR = path.join(CODEX_DIR, 'sessions');
const MODELS_CACHE = path.join(CODEX_DIR, 'models_cache.json');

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

function isoFromUnixSeconds(value) {
  const n = Number(value);
  return Number.isFinite(n) ? new Date(n * 1000).toISOString() : null;
}

function walkSessions(dir) {
  const jsonl = [];
  const compressed = [];
  const stack = [dir];

  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        jsonl.push(full);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl.zst')) {
        compressed.push(full);
      }
    }
  }

  return { jsonl, compressed };
}

function readSession(file) {
  const stat = fs.statSync(file);
  let sessionMeta = null;
  let model = null;
  let effort = null;
  let lastTimestamp = null;
  let lastToken = null;
  let lastRateLimits = null;
  let lastRateTimestamp = null;
  let malformed = 0;

  const raw = fs.readFileSync(file);
  const text = file.toLowerCase().endsWith('.zst')
    ? zstdDecompressSync(raw).toString('utf8')
    : raw.toString('utf8');
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;

    let record;
    try {
      record = JSON.parse(line);
    } catch {
      malformed += 1;
      continue;
    }

    if (record && typeof record.timestamp === 'string') {
      const timestamp = iso(record.timestamp);
      if (timestamp) {
        lastTimestamp = timestamp;
        if (record.type === 'event_msg' && record.payload?.type === 'token_count' && record.payload?.rate_limits) {
          lastRateTimestamp = timestamp;
        }
      }
    }

    if (record?.type === 'session_meta' && record.payload && typeof record.payload === 'object') {
      sessionMeta = record.payload;
      if (typeof record.payload.model === 'string' && record.payload.model.trim()) {
        model = record.payload.model.trim();
      }
      if (typeof record.payload.effort === 'string' && record.payload.effort.trim()) {
        effort = record.payload.effort.trim();
      }
    }

    if (record?.type === 'turn_context' && record.payload && typeof record.payload === 'object') {
      if (typeof record.payload.model === 'string' && record.payload.model.trim()) {
        model = record.payload.model.trim();
      }
      if (typeof record.payload.effort === 'string' && record.payload.effort.trim()) {
        effort = record.payload.effort.trim();
      }
    }

    if (record?.type === 'event_msg' && record.payload?.type === 'token_count') {
      const total = record.payload?.info?.total_token_usage;
      if (total && typeof total === 'object') {
        lastToken = total;
      }
      if (record.payload?.rate_limits && typeof record.payload.rate_limits === 'object') {
        lastRateLimits = record.payload.rate_limits;
        lastRateTimestamp = lastTimestamp || iso(record.timestamp) || lastRateTimestamp;
      }
    }
  }

  const updatedAt = lastTimestamp || iso(stat.mtime) || null;
  const startedAt = iso(sessionMeta?.timestamp);
  const rawInput = number(lastToken?.input_tokens);
  const rawOutput = number(lastToken?.output_tokens);
  const reasoningRaw = number(lastToken?.reasoning_output_tokens);
  const cacheRead = number(lastToken?.cached_input_tokens);
  const cacheWrite = number(lastToken?.cache_write_input_tokens);
  const cached = cacheRead + cacheWrite;
  // Codex input_tokens includes cached prompt tokens; ccusage reports the
  // uncached remainder as input. Guard older layouts that were already uncached.
  const input = rawInput >= cached ? rawInput - cached : rawInput;
  // output_tokens already contains reasoning tokens; split them out so the
  // UI breakdown buckets add up to the reported total.
  const reasoning = Math.min(reasoningRaw, rawOutput);
  const output = rawOutput - reasoning;
  const storedTotal = number(lastToken?.total_tokens);
  const total = storedTotal || input + rawOutput + cached;

  const baseName = path.basename(file).replace(/(?:\.jsonl)?\.zst$/i, '').replace(/\.jsonl$/i, '');
  const sessionId = String(sessionMeta?.session_id || sessionMeta?.id || baseName);
  const titleTime = startedAt || updatedAt;
  const title = titleTime ? `Codex session ${titleTime.slice(0, 16).replace('T', ' ')}` : 'Codex session';

  return {
    session: {
      id: sessionId,
      title,
      model: model || 'unknown',
      effort: effort || null,
      tokens: { input, output, reasoning, cacheRead, cacheWrite },
      totalTokens: total,
      updatedAt,
    },
    rateLimits: lastRateLimits,
    rateTimestamp: lastRateTimestamp,
    malformed,
    hasTokens: Boolean(lastToken),
  };
}

function loadModels() {
  const cache = JSON.parse(fs.readFileSync(MODELS_CACHE, 'utf8'));
  const models = Array.isArray(cache?.models) ? cache.models : [];

  return models.map((model) => {
    const efforts = [];
    for (const level of model.supported_reasoning_levels || []) {
      const effort = typeof level === 'string' ? level : level?.effort;
      if (typeof effort === 'string' && effort.trim() && !efforts.includes(effort.trim())) {
        efforts.push(effort.trim());
      }
    }

    const defaultEffort = efforts.includes(model.default_reasoning_level)
      ? model.default_reasoning_level
      : efforts.includes('medium')
        ? 'medium'
        : efforts[0] || null;

    const label = String(model.display_name || model.slug || model.id || 'Codex model').trim();
    return {
      id: String(model.slug || model.id || label),
      label,
      name: label,
      provider: 'codex',
      efforts,
      defaultEffort,
      contextWindow: Number.isFinite(Number(model.context_window)) ? Number(model.context_window) : null,
      notes: String(model.description || '').trim(),
    };
  });
}

function makeLimits(rateLimits) {
  if (!rateLimits || typeof rateLimits !== 'object') return [];

  const baseId = String(rateLimits.limit_id || 'codex').trim() || 'codex';
  const plan = typeof rateLimits.plan_type === 'string' ? rateLimits.plan_type : null;
  const limits = [];

  for (const kind of ['primary', 'secondary']) {
    const entry = rateLimits[kind];
    if (!entry || typeof entry !== 'object' || !Number.isFinite(Number(entry.used_percent))) continue;

    const limitName = typeof rateLimits.limit_name === 'string' ? rateLimits.limit_name.trim() : '';
    limits.push({
      id: `${baseId}-${kind}`,
      label: limitName ? `${limitName} (${kind})` : `${kind[0].toUpperCase()}${kind.slice(1)} limit`,
      windowMinutes: number(entry.window_minutes),
      usedPercent: number(entry.used_percent),
      resetsAt: isoFromUnixSeconds(entry.resets_at),
      plan,
      source: 'codex',
    });
  }

  return limits;
}

export async function collect() {
  const result = {
    id: 'codex',
    name: 'Codex',
    status: 'not_found',
    tokens: zeroTokens(),
    costUsd: null,
    sessions: [],
    limits: [],
    models: [],
    notes: [],
    errors: [],
  };

  try {
    result.models = loadModels();
  } catch (error) {
    result.errors.push(`Could not read Codex model cache: ${error.message}`);
  }

  try {
    if (!fs.existsSync(SESSIONS_DIR)) {
      result.notes.push('No Codex sessions directory was found.');
      return result;
    }

    const { jsonl, compressed } = walkSessions(SESSIONS_DIR);
    const files = [...jsonl, ...compressed];
    if (!files.length) {
      result.status = 'local';
      result.notes.push('The Codex sessions directory exists but contains no session transcripts.');
      return result;
    }

    let latestRateLimits = null;
    let latestRateTimestamp = 0;
    let malformedTotal = 0;
    let sessionsWithoutTokens = 0;

    for (const file of files) {
      try {
        const parsed = readSession(file);
        result.sessions.push(parsed.session);
        malformedTotal += parsed.malformed;
        if (!parsed.hasTokens) sessionsWithoutTokens += 1;

        const rateTimestamp = parsed.rateTimestamp ? Date.parse(parsed.rateTimestamp) : 0;
        if (parsed.rateLimits && Number.isFinite(rateTimestamp) && rateTimestamp >= latestRateTimestamp) {
          latestRateLimits = parsed.rateLimits;
          latestRateTimestamp = rateTimestamp;
        }
      } catch (error) {
        result.errors.push(`Could not read Codex session ${path.basename(file)}: ${error.message}`);
      }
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
      result.tokens.total += session.totalTokens;
    }

    result.limits = makeLimits(latestRateLimits);
    result.status = 'local';
    result.notes.push('Token totals use only the last cumulative token_count snapshot in each session; input excludes cache reads and reasoning is split out of output.');

    if (sessionsWithoutTokens) {
      result.notes.push(`${sessionsWithoutTokens} Codex session(s) had no token_count snapshot.`);
    }
    if (malformedTotal) {
      result.notes.push(`Skipped ${malformedTotal} malformed JSONL line(s) across Codex sessions.`);
    }
    if (compressed.length) {
      result.notes.push(`Included ${compressed.length} compressed .jsonl.zst session transcript(s).`);
    }
  } catch (error) {
    result.status = 'error';
    result.errors.push(`Codex collection failed: ${error.message}`);
  }

  return result;
}
