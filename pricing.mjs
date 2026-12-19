import fs from 'node:fs';
import { deepaiModelRatesPath } from './paths.mjs';

const ALIASES = {
  'deepseek-v4-1-flash': 'deepseek/deepseek-flash',
  'deepseek-v4-1-flash-1214': 'deepseek/deepseek-flash',
  'deepseek-v4-1-flash-fast': 'deepseek/deepseek-flash',
  'deepseek-v4-flash': 'deepseek/deepseek-flash',
  'deepseek-v4-flash-fast': 'deepseek/deepseek-flash',
  'muse-ember': 'meta/muse-ember-1.0',
  'muse-wonder': 'meta/muse-wonder-1.0',
};

const cache = new Map();

function number(value) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function normalized(value) {
  return String(value || '').trim().toLowerCase().replace(/\./g, '-');
}

function baseName(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/^deepai\//, '');
  const parts = raw.split('/');
  return normalized(parts[parts.length - 1] || raw);
}

function rateFromEntry(entry, key) {
  if (!entry || typeof entry !== 'object') return null;
  const input = number(entry.input_cost_per_token);
  const output = number(entry.output_cost_per_token);
  if (input === null || output === null) return null;
  const cacheRead = number(entry.cache_read_input_token_cost);
  const cacheHit = number(entry.input_cost_per_token_cache_hit);
  const cacheWrite = number(entry.cache_creation_input_token_cost);
  const reasoning = number(entry.output_cost_per_reasoning_token);
  return {
    key,
    provider: typeof entry.litellm_provider === 'string' ? entry.litellm_provider.toLowerCase() : '',
    input,
    output,
    cacheRead: cacheRead === null ? (cacheHit === null ? 0 : cacheHit) : cacheRead,
    cacheWrite: cacheWrite === null ? 0 : cacheWrite,
    reasoning: reasoning === null ? output : reasoning,
  };
}

function preferredProviders(base) {
  if (/^(claude|anthropic)/.test(base)) return ['anthropic'];
  if (/^(gpt|codex|o\d)/.test(base)) return ['openai'];
  if (base.startsWith('deepseek')) return ['deepseek'];
  if (base.startsWith('glm')) return ['zai'];
  if (base.startsWith('kimi')) return ['moonshotai', 'moonshot'];
  if (base.startsWith('minimax')) return ['minimax'];
  if (base.startsWith('muse')) return ['meta'];
  if (base.startsWith('gemini')) return ['gemini', 'google'];
  if (base.startsWith('step')) return ['stepfun'];
  if (base.startsWith('qwen')) return ['dashscope', 'qwen', 'alibaba'];
  return [];
}

function pickCandidate(table, base) {
  const list = table.byBase.get(base);
  if (!list || !list.length) return null;
  const preferred = preferredProviders(base);
  let best = null;
  let bestScore = -1;
  for (const entry of list) {
    const key = entry.key.toLowerCase();
    let score = 0;
    if (!key.includes('/')) score += 4;
    if (preferred.includes(entry.provider)) score += 5;
    if (preferred.some((provider) => key.split('/').includes(provider) || key.includes(provider))) score += 2;
    if (score > bestScore || (score === bestScore && best && entry.key.localeCompare(best.key) < 0)) {
      best = entry;
      bestScore = score;
    }
  }
  return best;
}

export function loadModelRateTable(filePath = deepaiModelRatesPath()) {
  const target = String(filePath || '');
  if (!target) return null;
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return null;
  }
  const cached = cache.get(target);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.table;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return null;
  }
  const document = parsed && typeof parsed === 'object' && parsed.document && typeof parsed.document === 'object'
    ? parsed.document
    : parsed;
  if (!document || typeof document !== 'object') return null;
  const fetchedMs = Number(parsed && parsed.fetchedAtMs);
  const table = {
    path: target,
    fetchedAtMs: Number.isFinite(fetchedMs) ? fetchedMs : null,
    fetchedAt: Number.isFinite(fetchedMs) ? new Date(fetchedMs).toISOString().slice(0, 10) : null,
    document,
    byBase: new Map(),
  };
  for (const key of Object.keys(document)) {
    const entry = rateFromEntry(document[key], key);
    if (!entry) continue;
    const base = baseName(key);
    if (!table.byBase.has(base)) table.byBase.set(base, []);
    table.byBase.get(base).push(entry);
  }
  cache.set(target, { mtimeMs: stat.mtimeMs, size: stat.size, table });
  return table;
}

export function resolveModelRate(table, modelId) {
  if (!table || !table.document || !modelId) return null;
  const raw = String(modelId).trim().toLowerCase().replace(/^deepai\//, '');
  if (!raw) return null;
  const direct = table.document[raw];
  if (direct) {
    const entry = rateFromEntry(direct, raw);
    if (entry) return entry;
  }
  const base = baseName(raw);
  const variants = [];
  const addVariant = (value) => {
    if (value && !variants.includes(value)) variants.push(value);
  };
  addVariant(base);
  if (base.endsWith('-free')) addVariant(base.slice(0, -5));
  if (base.endsWith('-efficient')) addVariant(base.slice(0, -10));
  for (const variant of variants.slice()) {
    addVariant(variant.replace(/^([a-z]+)-(\d)/, '$1$2'));
  }
  for (const variant of variants) {
    const alias = ALIASES[variant];
    if (alias) {
      const docEntry = table.document[alias];
      if (docEntry) {
        const entry = rateFromEntry(docEntry, alias);
        if (entry) return entry;
      }
      const picked = pickCandidate(table, baseName(alias));
      if (picked) return picked;
    }
    const picked = pickCandidate(table, variant);
    if (picked) return picked;
  }
  if (/^deepseek-v4-1-flash/.test(base) || /^deepseek-v4-flash/.test(base)) {
    const key = table.document['deepseek/deepseek-flash'] ? 'deepseek/deepseek-flash' : 'deepseek/deepseek-v4-flash';
    const entry = table.document[key] ? rateFromEntry(table.document[key], key) : null;
    if (entry) return entry;
  }
  if (/^muse-ember/.test(base)) {
    const key = 'meta/muse-ember-1.0';
    const entry = table.document[key] ? rateFromEntry(table.document[key], key) : null;
    if (entry) return entry;
  }
  if (/^muse-wonder/.test(base)) {
    const key = 'meta/muse-wonder-1.0';
    const entry = table.document[key] ? rateFromEntry(table.document[key], key) : null;
    if (entry) return entry;
  }
  const stripped = base.replace(/-20\d{2}(?:-\d{2}){0,2}$/, '');
  if (stripped !== base) {
    const picked = pickCandidate(table, stripped);
    if (picked) return picked;
  }
  return null;
}

function componentTotal(tokens) {
  if (!tokens || typeof tokens !== 'object') return 0;
  return number(tokens.input) + number(tokens.output) + number(tokens.reasoning) + number(tokens.cacheRead) + number(tokens.cacheWrite);
}

export function roundCost(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 1e6) / 1e6 : 0;
}

export function costForTokens(rate, tokens) {
  if (!rate || !tokens || typeof tokens !== 'object') return null;
  const input = number(tokens.input) ?? 0;
  const output = number(tokens.output) ?? 0;
  const reasoning = number(tokens.reasoning) ?? 0;
  const cacheRead = number(tokens.cacheRead) ?? 0;
  const cacheWrite = number(tokens.cacheWrite) ?? 0;
  if (input + output + reasoning + cacheRead + cacheWrite <= 0) return null;
  const cost = input * rate.input
    + output * rate.output
    + reasoning * rate.reasoning
    + cacheRead * rate.cacheRead
    + cacheWrite * rate.cacheWrite;
  return roundCost(cost);
}

export function estimateRowsCost(rows, table = loadModelRateTable(), options = {}) {
  if (!table || !Array.isArray(rows)) return null;
  const forcedRate = options && options.rateKey ? resolveModelRate(table, options.rateKey) : null;
  let cost = 0;
  const pricedModels = [];
  const unpricedModels = [];
  let pricedTokens = 0;
  let unpricedTokens = 0;
  for (const row of rows) {
    if (!row || typeof row !== 'object' || !row.model) continue;
    const tokens = row.tokens || row;
    const total = componentTotal(tokens);
    if (total <= 0) continue;
    const rate = forcedRate || resolveModelRate(table, row.model);
    const modelCost = rate ? costForTokens(rate, tokens) : null;
    if (modelCost === null) {
      unpricedModels.push(String(row.model));
      unpricedTokens += total;
      continue;
    }
    cost += modelCost;
    pricedModels.push({ model: String(row.model), rateKey: rate.key, costUsd: modelCost });
    pricedTokens += total;
  }
  if (!pricedModels.length) return null;
  const baseSource = forcedRate && options && options.source
    ? String(options.source)
    : 'Estimated at API list prices';
  return {
    costUsd: roundCost(cost),
    complete: unpricedModels.length === 0,
    pricedModels,
    unpricedModels,
    pricedTokens,
    unpricedTokens,
    source: `${baseSource}${table.fetchedAt ? ` (${table.fetchedAt})` : ''}`,
  };
}

export function estimateProviderUsageCost(provider, table = loadModelRateTable()) {
  if (!table || !provider || typeof provider !== 'object') return null;
  const groups = new Map();
  const add = (modelId, tokens) => {
    if (componentTotal(tokens) <= 0) return;
    const id = String(modelId || 'unknown');
    const merged = groups.get(id) || { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
    for (const key of ['input', 'output', 'reasoning', 'cacheRead', 'cacheWrite']) {
      const value = number(tokens[key]);
      if (value !== null) merged[key] += value;
    }
    groups.set(id, merged);
  };
  let fromModels = 0;
  for (const model of Array.isArray(provider.models) ? provider.models : []) {
    if (!model || typeof model !== 'object') continue;
    const tokens = model.tokens;
    if (componentTotal(tokens) <= 0) continue;
    add(model.id || model.model || model.name, tokens);
    fromModels += 1;
  }
  if (!fromModels) {
    for (const session of Array.isArray(provider.sessions) ? provider.sessions : []) {
      if (!session || typeof session !== 'object') continue;
      add(session.model || session.modelId || session.modelName || 'unknown', session.tokens);
    }
  }
  if (!groups.size) return null;
  const rows = [...groups.entries()].map(([model, tokens]) => ({ model, tokens }));
  return estimateRowsCost(rows, table);
}
