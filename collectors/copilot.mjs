import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// GitHub Copilot CLI stores session events under
// $COPILOT_HOME/session-state/<session-id>/events.jsonl (default ~/.copilot).
// This collector reads only token/accounting metadata from those event files;
// it never reads credential stores and never prints prompts or secrets.
const COPILOT_ROOT = typeof process.env.COPILOT_HOME === 'string' && process.env.COPILOT_HOME.trim()
  ? process.env.COPILOT_HOME.trim()
  : path.join(os.homedir(), '.copilot');
const SESSION_STATE_DIR = path.join(COPILOT_ROOT, 'session-state');

// Copilot accounting reports cost in nano-AIU (1e-9 AIU); ccusage's storedCost
// matches totalNanoAiu / 1e11 (519235000 nano-AIU -> 0.00519235 USD).
const NANO_AIU_PER_USD = 1e11;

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

function prettyModelName(id) {
  return String(id || 'unknown')
    .split(/[-_/\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ') || 'Unknown model';
}

function findEventFiles(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;

  const stack = [{ current: dir, depth: 0 }];
  while (stack.length) {
    const { current, depth } = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth < 3) stack.push({ current: full, depth: depth + 1 });
      } else if (entry.isFile() && entry.name === 'events.jsonl') {
        files.push(full);
      }
    }
  }

  return files.sort();
}

function addUsage(target, usage) {
  const inputTotal = number(usage.inputTokens);
  const cacheRead = number(usage.cacheReadTokens);
  const cacheWrite = number(usage.cacheWriteTokens);
  const cached = cacheRead + cacheWrite;
  // Copilot's inputTokens counts the full prompt including cached tokens;
  // ccusage's inputTokens is the uncached remainder. Guard older layouts where
  // inputTokens may already be the uncached count.
  const input = inputTotal >= cached ? inputTotal - cached : inputTotal;
  const output = number(usage.outputTokens);
  const reasoning = number(usage.reasoningTokens);

  target.input += input;
  target.output += output;
  target.reasoning += reasoning;
  target.cacheRead += cacheRead;
  target.cacheWrite += cacheWrite;
  return { input, output, reasoning, cacheRead, cacheWrite };
}

function tokenDetailsToUsage(details) {
  return {
    inputTokens: number(details?.input?.tokenCount),
    outputTokens: number(details?.output?.tokenCount),
    cacheReadTokens: number(details?.cache_read?.tokenCount),
    cacheWriteTokens: number(details?.cache_write?.tokenCount),
  };
}

function parseSession(file) {
  const stat = fs.statSync(file);
  const dirName = path.basename(path.dirname(file));
  let sessionId = dirName || path.basename(file, '.jsonl');
  const text = fs.readFileSync(file, 'utf8');
  let malformed = 0;
  let updatedAt = iso(stat.mtime);
  let startedAt = null;
  let selectedModel = null;
  let lastModel = null;
  let lastEffort = null;
  let usageRecords = 0;
  let lastAccounting = null;
  const modelUsage = new Map();
  const modelMeta = new Map();

  const ensureModel = (id) => {
    const key = String(id || 'unknown');
    if (!modelUsage.has(key)) modelUsage.set(key, zeroTokens());
    if (!modelMeta.has(key)) {
      modelMeta.set(key, { id: key, label: null, efforts: new Set(), defaultEffort: null });
    }
    return { key, totals: modelUsage.get(key), meta: modelMeta.get(key) };
  };

  const noteModel = (id, info = {}) => {
    const { meta } = ensureModel(id);
    if (typeof info.displayName === 'string' && info.displayName.trim()) {
      meta.label = info.displayName.trim();
    }
    if (typeof info.effort === 'string' && info.effort.trim()) {
      const effort = info.effort.trim();
      meta.efforts.add(effort);
      meta.defaultEffort = effort;
    }
    return meta;
  };

  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      malformed += 1;
      continue;
    }
    if (!event || typeof event !== 'object') continue;

    const timestamp = iso(event.timestamp);
    if (timestamp && (!updatedAt || Date.parse(timestamp) >= Date.parse(updatedAt))) {
      updatedAt = timestamp;
    }

    if (event.type === 'session.start' && event.data && typeof event.data === 'object') {
      if (typeof event.data.sessionId === 'string' && event.data.sessionId.trim()) {
        sessionId = event.data.sessionId.trim();
      }
      startedAt = iso(event.data.startTime) || timestamp || startedAt;
      if (typeof event.data.selectedModel === 'string' && event.data.selectedModel.trim()) {
        selectedModel = event.data.selectedModel.trim();
      }
      continue;
    }

    if (event.type === 'session.usage_record' && event.data && typeof event.data === 'object') {
      const usage = event.data.usage;
      if (!usage || typeof usage !== 'object') continue;
      const modelId = String(usage.model || usage.responseModel || selectedModel || lastModel || 'unknown');
      const { key, totals, meta } = ensureModel(modelId);
      noteModel(key, {
        displayName: usage.modelDisplayName,
        effort: usage.reasoningEffort,
      });
      const before = { ...totals };
      addUsage(totals, usage);
      const delta = {
        input: totals.input - before.input,
        output: totals.output - before.output,
        reasoning: totals.reasoning - before.reasoning,
        cacheRead: totals.cacheRead - before.cacheRead,
        cacheWrite: totals.cacheWrite - before.cacheWrite,
      };
      // Keep per-model totals for this session; deltas are implicit in totals.
      void delta;
      lastModel = modelId;
      if (typeof usage.reasoningEffort === 'string' && usage.reasoningEffort.trim()) {
        lastEffort = usage.reasoningEffort.trim();
      }
      if (meta.defaultEffort === null) meta.defaultEffort = lastEffort;
      usageRecords += 1;
      continue;
    }

    if (event.type === 'session.usage_checkpoint' || event.type === 'session.shutdown') {
      const data = event.data && typeof event.data === 'object' ? event.data : {};
      const snapshot = data.accountingSnapshot && typeof data.accountingSnapshot === 'object'
        ? data.accountingSnapshot
        : data;
      const tokenDetails = snapshot.tokenDetails || data.tokenDetails || null;
      const totalNanoAiu = number(data.totalNanoAiu ?? snapshot.totalNanoAiu);
      const providerModelMetrics = Array.isArray(data.providerModelMetrics)
        ? data.providerModelMetrics
        : Array.isArray(snapshot.providerModelMetrics)
          ? snapshot.providerModelMetrics
          : [];
      const at = timestamp ? Date.parse(timestamp) : 0;

      for (const entry of providerModelMetrics) {
        if (entry && typeof entry === 'object' && typeof entry.modelId === 'string') {
          noteModel(entry.modelId, { displayName: entry.modelDisplayName });
        }
      }

      if (tokenDetails || totalNanoAiu || providerModelMetrics.length) {
        if (!lastAccounting || !Number.isFinite(at) || at >= lastAccounting.at) {
          lastAccounting = {
            at: Number.isFinite(at) ? at : 0,
            totalNanoAiu,
            tokenDetails,
            snapshot,
            providerModelMetrics,
            modelMetrics: snapshot.modelMetrics && typeof snapshot.modelMetrics === 'object'
              ? snapshot.modelMetrics
              : data.modelMetrics && typeof data.modelMetrics === 'object'
                ? data.modelMetrics
                : null,
          };
        }
      }
    }
  }

  // Older or truncated transcripts may only have a checkpoint/shutdown snapshot.
  if (!usageRecords && lastAccounting) {
    const fromModels = lastAccounting.modelMetrics && typeof lastAccounting.modelMetrics === 'object'
      ? Object.entries(lastAccounting.modelMetrics)
      : [];
    const fromProviders = Array.isArray(lastAccounting.providerModelMetrics)
      ? lastAccounting.providerModelMetrics
      : [];

    if (fromProviders.length) {
      for (const entry of fromProviders) {
        if (!entry || typeof entry !== 'object' || typeof entry.modelId !== 'string') continue;
        const metrics = entry.metrics && typeof entry.metrics === 'object' ? entry.metrics : {};
        const usage = metrics.usage && typeof metrics.usage === 'object'
          ? metrics.usage
          : tokenDetailsToUsage(metrics.tokenDetails || entry.tokenDetails);
        const { key, totals } = ensureModel(entry.modelId);
        noteModel(key, { displayName: entry.modelDisplayName });
        addUsage(totals, usage);
        usageRecords += 1;
      }
    } else if (fromModels.length) {
      for (const [modelId, metrics] of fromModels) {
        if (!metrics || typeof metrics !== 'object') continue;
        const usage = metrics.usage && typeof metrics.usage === 'object'
          ? metrics.usage
          : tokenDetailsToUsage(metrics.tokenDetails);
        const { key, totals } = ensureModel(modelId);
        addUsage(totals, usage);
        usageRecords += 1;
      }
    } else if (lastAccounting.tokenDetails) {
      const { key, totals } = ensureModel(lastModel || selectedModel || 'unknown');
      addUsage(totals, tokenDetailsToUsage(lastAccounting.tokenDetails));
      usageRecords += 1;
    }
  }

  const tokens = zeroTokens();
  for (const totals of modelUsage.values()) {
    tokens.input += totals.input;
    tokens.output += totals.output;
    tokens.reasoning += totals.reasoning;
    tokens.cacheRead += totals.cacheRead;
    tokens.cacheWrite += totals.cacheWrite;
  }
  // Copilot outputTokens includes reasoningTokens; split reasoning out of
  // output so the UI buckets stay additive without changing the total.
  const reasoningSplit = Math.min(tokens.reasoning, tokens.output);
  tokens.output -= reasoningSplit;
  tokens.reasoning = reasoningSplit;
  // Match ccusage totalTokens: input + output + reasoning + cache read + cache write.
  tokens.total = tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite;

  let snapshotDifference = 0;
  if (lastAccounting?.tokenDetails && usageRecords) {
    const snap = tokenDetailsToUsage(lastAccounting.tokenDetails);
    const cacheRead = snap.cacheReadTokens;
    const cacheWrite = snap.cacheWriteTokens;
    const inputTotal = snap.inputTokens;
    const snapInput = inputTotal >= cacheRead + cacheWrite ? inputTotal - cacheRead - cacheWrite : inputTotal;
    snapshotDifference = Math.abs(tokens.input - snapInput)
      + Math.abs((tokens.output + tokens.reasoning) - snap.outputTokens)
      + Math.abs(tokens.cacheRead - cacheRead)
      + Math.abs(tokens.cacheWrite - cacheWrite);
  }

  const costUsd = lastAccounting && lastAccounting.totalNanoAiu > 0
    ? lastAccounting.totalNanoAiu / NANO_AIU_PER_USD
    : null;

  const models = Array.from(modelMeta.values()).map((meta) => ({
    id: meta.id,
    label: meta.label || prettyModelName(meta.id),
    name: meta.label || prettyModelName(meta.id),
    provider: 'copilot',
    efforts: Array.from(meta.efforts),
    defaultEffort: meta.defaultEffort || null,
    contextWindow: null,
    notes: 'Observed in GitHub Copilot CLI session events.',
  }));
  const sessionModels = Array.from(modelUsage.entries())
    .sort((a, b) => (b[1].input + b[1].output + b[1].cacheRead + b[1].cacheWrite)
      - (a[1].input + a[1].output + a[1].cacheRead + a[1].cacheWrite))
    .map(([id]) => id);
  const primaryModel = lastModel || sessionModels[0] || selectedModel || 'unknown';

  // Hydrate model labels from any accounting metadata even when records lacked display names.
  for (const model of models) {
    const pretty = prettyModelName(model.id);
    if (model.label === pretty) {
      const meta = modelMeta.get(model.id);
      if (meta && !meta.label) model.label = pretty;
      model.name = model.label;
    }
  }

  const session = {
    id: sessionId,
    title: `Copilot session ${String(sessionId).slice(0, 8)}`,
    model: primaryModel,
    effort: lastEffort || null,
    tokens: {
      input: tokens.input,
      output: tokens.output,
      reasoning: tokens.reasoning,
      cacheRead: tokens.cacheRead,
      cacheWrite: tokens.cacheWrite,
    },
    totalTokens: tokens.total,
    updatedAt,
  };

  return {
    session,
    models,
    tokens,
    costUsd,
    usageRecords,
    malformed,
    startedAt,
    snapshotDifference,
  };
}

export async function collect() {
  const result = {
    id: 'copilot',
    name: 'Copilot',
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
    if (!fs.existsSync(COPILOT_ROOT)) {
      result.notes.push('No Copilot home directory was found.');
      return result;
    }

    if (!fs.existsSync(SESSION_STATE_DIR)) {
      result.notes.push('No Copilot session-state directory was found.');
      return result;
    }

    const files = findEventFiles(SESSION_STATE_DIR);
    if (!files.length) {
      result.notes.push('Copilot session-state exists but contains no events.jsonl files.');
      return result;
    }

    const observedModels = new Map();
    let totalCost = 0;
    let sessionsWithCost = 0;
    let malformedTotal = 0;
    let skippedSessions = 0;
    let snapshotMismatches = 0;
    let snapshotDifferenceTotal = 0;

    for (const file of files) {
      try {
        const parsed = parseSession(file);
        malformedTotal += parsed.malformed;

        if (parsed.usageRecords === 0 || parsed.tokens.total === 0) {
          skippedSessions += 1;
          continue;
        }

        result.sessions.push(parsed.session);
        result.tokens.input += parsed.tokens.input;
        result.tokens.output += parsed.tokens.output;
        result.tokens.reasoning += parsed.tokens.reasoning;
        result.tokens.cacheRead += parsed.tokens.cacheRead;
        result.tokens.cacheWrite += parsed.tokens.cacheWrite;
        result.tokens.total += parsed.tokens.total;

        if (parsed.costUsd !== null) {
          totalCost += parsed.costUsd;
          sessionsWithCost += 1;
        }

        if (parsed.snapshotDifference > 0) {
          snapshotMismatches += 1;
          snapshotDifferenceTotal += parsed.snapshotDifference;
        }

        for (const model of parsed.models) {
          const existing = observedModels.get(model.id);
          if (!existing) {
            observedModels.set(model.id, {
              ...model,
              efforts: new Set(model.efforts),
            });
          } else {
            if ((!existing.label || existing.label === prettyModelName(existing.id)) && model.label) {
              existing.label = model.label;
              existing.name = model.label;
            }
            for (const effort of model.efforts) existing.efforts.add(effort);
            if (model.defaultEffort) existing.defaultEffort = model.defaultEffort;
          }
        }
      } catch (error) {
        result.errors.push(`Could not read Copilot session ${path.basename(path.dirname(file))}: ${error.message}`);
      }
    }

    result.sessions.sort((a, b) => {
      const left = a.updatedAt ? Date.parse(a.updatedAt) : 0;
      const right = b.updatedAt ? Date.parse(b.updatedAt) : 0;
      return right - left;
    });

    result.models = Array.from(observedModels.values()).map((model) => ({
      ...model,
      efforts: Array.from(model.efforts),
    }));

    if (!result.sessions.length) {
      result.notes.push('Copilot session events exist, but no token usage records were found; usage totals are zero.');
      if (skippedSessions) result.notes.push(`${skippedSessions} Copilot session(s) had no token usage.`);
      return result;
    }

    result.costUsd = sessionsWithCost
      ? Math.round(totalCost * 1e10) / 1e10
      : null;
    result.status = 'local';
    result.notes.push(`Parsed ${result.sessions.length} Copilot session(s) from ${files.length} events.jsonl file(s) under ${SESSION_STATE_DIR.replaceAll('\\', '/')}.`);
    result.notes.push('Totals sum session.usage_record deltas; input is uncached prompt tokens (ccusage-compatible) and total includes cache reads and writes.');

    if (sessionsWithCost < result.sessions.length) {
      result.notes.push(`${result.sessions.length - sessionsWithCost} Copilot session(s) had no accounting cost snapshot; costUsd covers sessions with stored cost.`);
    }
    if (skippedSessions) {
      result.notes.push(`${skippedSessions} Copilot session(s) had no token usage.`);
    }
    if (malformedTotal) {
      result.notes.push(`Skipped ${malformedTotal} malformed JSONL line(s) across Copilot sessions.`);
    }
    if (snapshotMismatches) {
      result.notes.push(`${snapshotMismatches} Copilot session(s) had usage_record sums differing from the latest accounting snapshot by ${snapshotDifferenceTotal} token(s); usage_record sums were used.`);
    } else if (sessionsWithCost) {
      result.notes.push('Session token sums match the latest Copilot accounting snapshot.');
    }
    result.notes.push('No local Copilot quota or rate-limit data was found in session events; limits list is empty.');
  } catch (error) {
    result.status = 'error';
    result.errors.push(`Copilot collection failed: ${error.message}`);
  }

  return result;
}
