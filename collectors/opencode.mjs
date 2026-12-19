import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { opencodeDbPath } from '../paths.mjs';

const DB_PATH = opencodeDbPath();

const KNOWN_MODELS = {
  'opencode/deepseek-v4.1-flash-free': {
    label: 'DeepSeek V4.1 Flash 1214 Free',
    efforts: ['low', 'high', 'max'],
    notes: 'Free OpenCode route for DeepSeek V4.1 Flash.',
  },
};

function zeroTokens() {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}

function number(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseModel(value) {
  if (!value) return { provider: 'opencode', id: 'unknown', variant: null };

  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = { id: value, providerID: 'opencode' };
    }
  }

  if (typeof parsed === 'string') parsed = { id: parsed, providerID: 'opencode' };
  if (!parsed || typeof parsed !== 'object') return { provider: 'opencode', id: 'unknown', variant: null };

  const id = parsed.id || parsed.model || parsed.modelID || 'unknown';
  return {
    provider: String(parsed.providerID || parsed.provider || 'opencode'),
    id: String(id),
    variant: typeof parsed.variant === 'string' ? parsed.variant : null,
  };
}

function modelFromMessage(data) {
  if (data?.model) return parseModel(data.model);
  return parseModel({
    id: data?.modelID || data?.model,
    providerID: data?.providerID,
    variant: data?.variant,
  });
}

function modelKey(model) {
  return model.id.includes('/') ? model.id : `${model.provider}/${model.id}`;
}

function prettyModelName(id) {
  const tail = id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id;
  return tail
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function parseJson(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function readTableNames(db) {
  try {
    return new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => String(row.name)),
    );
  } catch {
    return new Set();
  }
}

function readSessionMetadata(db, tables) {
  const sessions = new Map();

  const readFrom = (table) => {
    if (!tables.has(table)) return;
    try {
      const rows = db.prepare(`
        SELECT id, title, cost, tokens_input, tokens_output, tokens_reasoning,
               tokens_cache_read, tokens_cache_write, model,
               time_created, time_updated
        FROM ${table}
      `).all();
      for (const row of rows) {
        const model = parseModel(row.model);
        sessions.set(String(row.id), {
          id: String(row.id),
          title: row.title ? String(row.title) : null,
          model,
          cost: number(row.cost),
          aggregate: {
            input: number(row.tokens_input),
            output: number(row.tokens_output),
            reasoning: number(row.tokens_reasoning),
            cacheRead: number(row.tokens_cache_read),
            cacheWrite: number(row.tokens_cache_write),
          },
          timeCreated: number(row.time_created),
          timeUpdated: number(row.time_updated),
        });
      }
    } catch {
      // The table may exist with an older schema; message rows remain authoritative.
    }
  };

  readFrom('session');
  readFrom('session_v2');
  return sessions;
}

function tokenFields(tokens) {
  return {
    input: number(tokens?.input),
    output: number(tokens?.output),
    reasoning: number(tokens?.reasoning),
    cacheRead: number(tokens?.cache?.read ?? tokens?.cacheRead),
    cacheWrite: number(tokens?.cache?.write ?? tokens?.cacheWrite),
  };
}

function readUsageRows(db, tables) {
  const deduped = new Map();
  let legacyCount = 0;
  let v2Count = 0;
  let skippedDuplicates = 0;

  if (tables.has('message')) {
    try {
      const rows = db.prepare('SELECT id, session_id, time_created, data FROM message').all();
      for (const row of rows) {
        const data = parseJson(row.data);
        if (!data || data.role !== 'assistant') continue;
        const id = String(row.id);
        if (deduped.has(id)) continue;
        legacyCount += 1;
        const tokens = tokenFields(data.tokens);
        const model = modelFromMessage(data);
        deduped.set(id, {
          id,
          sessionId: String(row.session_id),
          createdAt: number(data.time?.created ?? row.time_created),
          tokens,
          cost: number(data.cost),
          model,
        });
      }
    } catch (error) {
      throw new Error(`legacy message table read failed: ${error.message}`);
    }
  }

  if (tables.has('session_message')) {
    try {
      const rows = db.prepare('SELECT id, session_id, type, time_created, data FROM session_message').all();
      for (const row of rows) {
        const data = parseJson(row.data);
        if (!data) continue;
        const hasTokens = data.tokens && typeof data.tokens === 'object';
        if (row.type !== 'assistant' && row.type !== 'compaction' && !hasTokens) continue;
        const id = String(row.id);
        if (deduped.has(id)) {
          skippedDuplicates += 1;
          continue;
        }
        v2Count += 1;
        const tokens = tokenFields(data.tokens);
        const model = modelFromMessage(data);
        deduped.set(id, {
          id,
          sessionId: String(row.session_id),
          createdAt: number(data.time?.created ?? row.time_created),
          tokens,
          cost: number(data.cost),
          model,
        });
      }
    } catch (error) {
      throw new Error(`session_message table read failed: ${error.message}`);
    }
  }

  return { rows: Array.from(deduped.values()), legacyCount, v2Count, skippedDuplicates };
}

export async function collect() {
  const result = {
    id: 'opencode',
    name: 'OpenCode',
    status: 'not_found',
    tokens: zeroTokens(),
    costUsd: 0,
    sessions: [],
    limits: [],
    models: [],
    notes: [],
    errors: [],
  };

  if (!fs.existsSync(DB_PATH)) {
    result.notes.push('OpenCode database was not found.');
    return result;
  }

  let db = null;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    db.exec('PRAGMA query_only = ON');

    const tables = readTableNames(db);
    const metadata = readSessionMetadata(db, tables);
    const usage = readUsageRows(db, tables);

    const observedModels = new Map();
    const sessionStats = new Map();

    const observeModel = (model) => {
      const key = modelKey(model);
      if (!observedModels.has(key)) {
        const known = KNOWN_MODELS[key];
        observedModels.set(key, {
          id: key,
          label: known?.label || prettyModelName(key),
          name: known?.label || prettyModelName(key),
          provider: model.provider,
          efforts: new Set(known?.efforts || ['low', 'high', 'max']),
          defaultEffort: 'high',
          contextWindow: null,
          notes: known?.notes || 'Observed in OpenCode message data.',
        });
      }
      if (model.variant) observedModels.get(key).efforts.add(model.variant);
      return key;
    };

    for (const meta of metadata.values()) observeModel(meta.model);

    for (const row of usage.rows) {
      const key = observeModel(row.model);
      let stats = sessionStats.get(row.sessionId);
      if (!stats) {
        stats = {
          tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
          cost: 0,
          modelCounts: new Map(),
          updatedAt: 0,
          id: row.sessionId,
        };
        sessionStats.set(row.sessionId, stats);
      }
      stats.tokens.input += row.tokens.input;
      stats.tokens.output += row.tokens.output;
      stats.tokens.reasoning += row.tokens.reasoning;
      stats.tokens.cacheRead += row.tokens.cacheRead;
      stats.tokens.cacheWrite += row.tokens.cacheWrite;
      stats.cost += row.cost;
      stats.modelCounts.set(key, (stats.modelCounts.get(key) || 0) + 1);
      if (row.createdAt > stats.updatedAt) stats.updatedAt = row.createdAt;

      result.tokens.input += row.tokens.input;
      result.tokens.output += row.tokens.output;
      result.tokens.reasoning += row.tokens.reasoning;
      result.tokens.cacheRead += row.tokens.cacheRead;
      result.tokens.cacheWrite += row.tokens.cacheWrite;
      result.costUsd += row.cost;
    }

    const sessionIds = new Set([...metadata.keys(), ...sessionStats.keys()]);
    const sessionList = [];

    for (const sid of sessionIds) {
      const meta = metadata.get(sid);
      const stats = sessionStats.get(sid);
      let tokens;
      let totalTokens;
      let model;
      let effort;
      let updatedRaw;

      if (stats) {
        tokens = {
          input: stats.tokens.input,
          output: stats.tokens.output,
          reasoning: stats.tokens.reasoning,
          cacheRead: stats.tokens.cacheRead,
          cacheWrite: stats.tokens.cacheWrite,
        };
        totalTokens = tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite;
        const dominant = Array.from(stats.modelCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
        model = dominant || (meta ? modelKey(meta.model) : 'opencode/unknown');
        effort = meta?.model?.variant || 'high';
        updatedRaw = meta?.timeUpdated || stats.updatedAt || meta?.timeCreated || 0;
      } else {
        if (usage.rows.length) {
          tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
          totalTokens = 0;
        } else {
          tokens = {
            input: meta.aggregate.input,
            output: meta.aggregate.output,
            reasoning: meta.aggregate.reasoning,
            cacheRead: meta.aggregate.cacheRead,
            cacheWrite: meta.aggregate.cacheWrite,
          };
          totalTokens = tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite;
          result.costUsd += meta.cost;
        }
        model = modelKey(meta.model);
        effort = meta.model.variant || 'high';
        updatedRaw = meta.timeUpdated || meta.timeCreated;
      }

      const session = {
        id: sid,
        title: meta?.title || 'Untitled OpenCode session',
        model,
        effort,
        tokens,
        totalTokens,
        updatedAt: iso(updatedRaw),
      };
      sessionList.push({ session, rawUpdated: number(updatedRaw) });

      if (!usage.rows.length) {
        result.tokens.input += tokens.input;
        result.tokens.output += tokens.output;
        result.tokens.reasoning += tokens.reasoning;
        result.tokens.cacheRead += tokens.cacheRead;
        result.tokens.cacheWrite += tokens.cacheWrite;
      }
    }

    sessionList.sort((a, b) => b.rawUpdated - a.rawUpdated);
    result.sessions = sessionList.map((entry) => entry.session);

    result.tokens.total =
      result.tokens.input +
      result.tokens.output +
      result.tokens.reasoning +
      result.tokens.cacheRead +
      result.tokens.cacheWrite;

    for (const model of observedModels.values()) {
      model.efforts = Array.from(model.efforts);
      result.models.push(model);
    }

    if (!result.models.length) {
      result.models.push({
        id: 'opencode/deepseek-v4.1-flash-free',
        label: KNOWN_MODELS['opencode/deepseek-v4.1-flash-free'].label,
        name: KNOWN_MODELS['opencode/deepseek-v4.1-flash-free'].label,
        provider: 'opencode',
        efforts: ['low', 'high', 'max'],
        defaultEffort: 'high',
        contextWindow: null,
        notes: KNOWN_MODELS['opencode/deepseek-v4.1-flash-free'].notes,
      });
    }

    if (usage.rows.length) {
      result.notes.push(
        `OpenCode usage merged from ${usage.legacyCount} legacy message row(s) and ${usage.v2Count} session_message row(s), ` +
        `deduplicating ${usage.skippedDuplicates} duplicate message ID(s) with legacy message rows preferred. ` +
        'Totals include input, output, reasoning, cacheRead, and cacheWrite, matching ccusage.',
      );
    } else {
      result.notes.push('OpenCode message tables had no usage rows; fell back to session aggregate columns.');
    }

    result.costUsd = Math.round(result.costUsd * 1e10) / 1e10;
    result.status = 'local';
  } catch (error) {
    result.status = 'error';
    result.errors.push(`OpenCode collection failed: ${error.message}`);
  } finally {
    if (db) {
      try {
        db.close();
      } catch (error) {
        result.errors.push(`Could not close OpenCode database: ${error.message}`);
      }
    }
  }

  return result;
}
