// collectors/deepai.mjs - DeepAI Code provider snapshot.
//
// Read-only. Threads/agents come from the app's own state database; token usage
// comes from the local transcripts (collectors/deepai-usage.mjs), because the
// state projections store no usage fields. Nothing here writes, decompresses to
// disk, or touches the network.
//
// DeepAI usage is unlimited: there is no plan quota to read, so the snapshot
// reports that honestly instead of inventing caps. Usage tracking and new
// DeepSeek releases are covered by the Theos variant, collected separately by
// collectors/deepai-theos.mjs when that collector is installed.

import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULTS as USAGE_DIRS,
  addTokens,
  createScannerCache,
  scanUsage,
  zeroTokens,
} from './deepai-usage.mjs';
import { deepaiDbPath } from '../paths.mjs';

// Available through environment variables for tests and alternate installs.
const DB_PATH = deepaiDbPath();
const PI_SESSIONS_DIR = process.env.HARBOR_DEEPAI_PI_DIR || USAGE_DIRS.piDir;
const DSH_SESSIONS_DIR = process.env.HARBOR_DEEPAI_DSH_DIR || USAGE_DIRS.dshDir;
const THREADS_TABLE = 'orchestration_v2_projection_threads';
const MAX_THREADS = 50;
const THEOS_MODULE = './deepai-theos.mjs';

// Kept for compatibility with catalog.mjs, which publishes the same specs.
const MODELS = [
  {
    id: 'deepseek-v4.1-flash',
    label: 'DeepSeek V4.1 Flash 1214',
    notes: 'Runs in DeepAI Code via provider deepai-deepseek.',
  },
  {
    id: 'deepseek-v4.1-flash-fast',
    label: 'DeepSeek V4.1 Flash 1017 Fast',
    notes: 'Fast DeepSeek V4.1 Flash variant for quick turns.',
  },
  {
    id: 'deepseek-v4.1-flash-1214',
    label: 'DeepSeek V4.1 Flash 1214',
    notes: 'Legacy December 14 DeepSeek V4.1 Flash build id kept for usage totals.',
  },
].map((model) => ({
  ...model,
  name: model.label,
  provider: 'deepai-deepseek',
  efforts: ['off', 'low', 'high', 'max'],
  defaultEffort: 'max',
  contextWindow: null,
}));

// The warm scan lives for the process lifetime so a refresh only re-parses
// transcripts that changed.
const usageCache = createScannerCache();

function iso(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeModel(value) {
  if (!value) return 'deepseek-v4.1-flash';
  let raw = String(value).trim();

  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) raw = String(parsed[parsed.length - 1]);
    } catch {
      // Keep the original string when the selection is not JSON.
    }
  }

  if (raw.startsWith('deepai/')) raw = raw.slice('deepai/'.length);
  return raw || 'deepseek-v4.1-flash';
}

function normalizeEffort(value) {
  if (!value) return null;
  const effort = String(value).trim().toLowerCase();
  return effort || null;
}

// Pi driver threads are bound to their pi session ids in the same database, so
// a thread row can borrow the real transcript start (a thread row's createdAt
// is often the rehydrated history, not the first run).
function threadKeyOf(providerThreadId) {
  if (typeof providerThreadId !== 'string') return null;
  const hourglass = /native-thread:pending%3Arun%3Athread%3A([^%:]+)/.exec(providerThreadId);
  if (hourglass) return { id: decodeURIComponent(hourglass[1]), driver: 'pi' };
  const plain = /run:thread:([^:%]+)/.exec(providerThreadId);
  if (plain) return { id: decodeURIComponent(plain[1]), driver: 'unknown' };
  return null;
}

function readThreads(db) {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(THREADS_TABLE);
  if (!table) return { rows: [], missing: true };

  const rows = db.prepare(`
    SELECT thread_id, title, created_at, updated_at, archived_at, deleted_at,
           json_extract(payload_json, '$.modelSelection.model') AS model,
           json_extract(payload_json, '$.modelSelection.options[0].value') AS effort,
           json_extract(payload_json, '$.modelSelection.instanceId') AS instance_id,
           json_extract(payload_json, '$.activeProviderThreadId') AS provider_thread_id
    FROM ${THREADS_TABLE}
    WHERE deleted_at IS NULL
    ORDER BY updated_at DESC
    LIMIT ${MAX_THREADS}
  `).all();

  const dbThreadIds = new Set(rows.map((row) => String(row.thread_id)));
  const bindings = new Map();
  try {
    const bound = db.prepare(`
      SELECT thread_id, provider_thread_id
      FROM orchestration_v2_projection_provider_threads
    `).all();
    for (const row of bound) {
      if (!dbThreadIds.has(String(row.thread_id))) continue;
      const key = threadKeyOf(row.provider_thread_id);
      if (key && !bindings.has(key.id)) bindings.set(key.id, String(row.thread_id));
    }
  } catch {
    // The provider-thread projection is optional; thread metadata stands alone.
  }

  // Reverse lookup: pi session id -> app thread id, so usage rows can link back.
  const bySession = new Map();
  for (const [sessionId, threadId] of bindings) {
    if (!bySession.has(threadId)) bySession.set(threadId, sessionId);
  }
  return { rows, bindings, bySession, missing: false };
}

function threadSnapshots(threads) {
  const sessions = [];
  for (const row of threads.rows) {
    const model = normalizeModel(row.model);
    const effort = normalizeEffort(row.effort) || (model.startsWith('deepseek-v4.1-flash') ? 'max' : null);
    const threadId = String(row.thread_id);
    const sessionId = threads.bySession.get(threadId) || null;
    sessions.push({
      id: threadId,
      provider: 'deepai',
      kind: 'thread',
      title: String(row.title || 'Untitled DeepAI session').slice(0, 80),
      model,
      modelName: model,
      effort,
      status: row.archived_at ? 'archived' : 'active',
      providerInstanceId: row.instance_id ? String(row.instance_id) : null,
      historyId: sessionId,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at || row.created_at),
      link: `t3-thread://v1/${threadId}`,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      totalTokens: 0,
    });
  }
  return sessions;
}

// Usage is reported at provider and model level. Trips and threads are not
// resolved per transcript: compacted pi sessions replay ancestry, so per-row
// attribution would double count. Model totals are exact.
function modelUsage(models, byModel) {
  return MODELS.map((model) => {
    const usage = byModel.get(model.id) || null;
    if (usage) {
      return {
        ...model,
        tokens: {
          input: usage.input,
          output: usage.output,
          reasoning: usage.reasoning,
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
          total: usage.total,
        },
        requests: usage.requests,
      };
    }
    return {
      ...model,
      tokens: zeroTokens(),
      requests: 0,
    };
  });
}

function usageLimits() {
  return [
    {
      id: 'deepai-usage',
      label: 'DeepAI usage',
      windowMinutes: null,
      usedPercent: null,
      unlimited: true,
      resetAt: null,
      plan: null,
      source: 'local transcripts',
      note: 'No DeepAI Code plan quota is exposed locally; usage is unlimited.',
    },
  ];
}

function usageStoreNote(store) {
  if (!store || !store.files) return null;
  const parts = [
    `${store.files} ${store.id} session file(s)`,
    `${store.sessions} session(s)`,
    `${store.requests} billed request(s)`,
  ];
  return `${store.id}: ${parts.join(', ')}, ${store.tokens.total.toLocaleString('en-US')} tokens.`;
}

async function readTheosLimit() {
  try {
    const module = await import(new URL(THEOS_MODULE, import.meta.url).href);
    const collectTheos = typeof module.collectTheos === 'function' ? module.collectTheos : module.collect;
    if (typeof collectTheos !== 'function') return { error: 'Theos collector is not available.' };
    const theos = await collectTheos();
    if (!theos || !theos.available) return { error: (theos && theos.error) || 'Theos data is unavailable.' };
    const remaining = Number(theos.remainingPercent);
    const remainingPercent = Number.isFinite(remaining) ? Math.max(0, Math.min(100, remaining)) : null;
    return {
      id: 'deepai-theos',
      kind: 'theos',
      label: 'Theos',
      windowMinutes: 1440,
      usedPercent: remainingPercent === null ? null : Math.max(0, Math.min(100, 100 - remainingPercent)),
      remainingPercent,
      balance: Number(theos.balance) || 0,
      granted: Number(theos.granted) || 0,
      dailyAllowance: Number(theos.dailyAllowance ?? theos.granted) || 0,
      purchased: Number(theos.purchased) || 0,
      resetsAt: theos.refreshAt || null,
      refreshAt: theos.refreshAt || null,
      plan: theos.isPro ? 'Pro' : (theos.account ? `Account ${theos.account}` : null),
      unlimited: false,
      unlimitedUsage: true,
      source: theos.stale ? `${theos.source || 'DeepAI /deepai_code/theos'} (last known)` : (theos.source || 'DeepAI /deepai_code/theos'),
      stale: Boolean(theos.stale),
      lastAttemptAt: theos.lastAttemptAt || null,
      note: theos.stale
        ? `Usage is unlimited. Theos is the daily allowance for usage tracking and new DeepSeek releases. Last known balance from ${theos.fetchedAt || 'an earlier check'}; DeepAI API is temporarily unavailable (${theos.error || 'no response'}).`
        : 'Usage is unlimited. Theos is the daily allowance for usage tracking and new DeepSeek releases.',
      checkoutUrl: theos.checkoutUrl || 'https://deepai.org/account',
      account: theos.account || null,
      isPro: Boolean(theos.isPro),
      fetchedAt: theos.fetchedAt || null,
      bankedTheos: theos.bankedTheos ?? null,
      bankedCents: theos.bankedCents ?? null,
      laneVersion: theos.laneVersion ?? null,
    };
  } catch (error) {
    return { error: (error && error.message) || 'Theos request failed.' };
  }
}

export async function collect() {
  const result = {
    id: 'deepai',
    name: 'DeepAI',
    status: 'not_found',
    tokens: zeroTokens(),
    costUsd: null,
    sessions: [],
    limits: [],
    models: [],
    usage: {
      unlimited: true,
      planQuotaAvailable: false,
      byModel: [],
    },
    notes: [],
    errors: [],
  };

  let threads = { rows: [], bindings: new Map(), bySession: new Map(), missing: false };

  if (!fs.existsSync(DB_PATH)) {
    result.notes.push('DeepAI Code state database was not found.');
  } else {
    let db = null;
    try {
      db = new DatabaseSync(DB_PATH, { readOnly: true });
      db.exec('PRAGMA query_only = ON');
      threads = readThreads(db);
      if (threads.missing) {
        result.notes.push('DeepAI Code state database has no orchestration_v2 thread projection.');
      } else {
        result.status = 'local';
      }
    } catch (error) {
      result.status = 'error';
      result.errors.push(`DeepAI Code thread collection failed: ${error.message}`);
    } finally {
      if (db) {
        try {
          db.close();
        } catch (error) {
          result.errors.push(`Could not close DeepAI Code database: ${error.message}`);
        }
      }
    }
  }

  let usage = null;
  try {
    usage = await scanUsage({
      cache: usageCache,
      piDir: PI_SESSIONS_DIR,
      dshDir: DSH_SESSIONS_DIR,
      piTimes: threads.bindings,
    });
  } catch (error) {
    result.errors.push(`DeepAI usage scan failed: ${error.message}`);
  }

  const sessions = threadSnapshots(threads);
  if (usage) {
    addTokens(result.tokens, usage.totals);
    result.errors.push(...usage.errors);
    result.notes.push(...usage.notes);

    const rows = new Map();
    for (const [model, tokens] of usage.byModel) {
      rows.set(model, { model, ...tokens });
    }
    result.usage.byModel = [...rows.values()].sort((a, b) => b.total - a.total);
    if (usage.byDay && usage.byDay.size) {
      result.usageSeries = {
        granularity: 'day',
        source: 'transcript record timestamps',
        buckets: [...usage.byDay.entries()]
          .map(([date, tokens]) => {
            const dayModels = (usage.byDayModel && usage.byDayModel.get(date)) || new Map();
            const models = [...dayModels.entries()]
              .map(([model, bucket]) => ({
                model,
                input: bucket.input,
                output: bucket.output,
                reasoning: bucket.reasoning,
                cacheRead: bucket.cacheRead,
                cacheWrite: bucket.cacheWrite,
                total: bucket.total,
              }))
              .filter((entry) => entry.total > 0)
              .sort((a, b) => b.total - a.total);
            return models.length
              ? { date, tokens: tokens.total, models }
              : { date, tokens: tokens.total };
          })
          .sort((a, b) => a.date.localeCompare(b.date)),
        hourly: [...(usage.byHour || new Map()).entries()]
          .map(([hour, tokens]) => ({ hour, tokens: tokens.total }))
          .sort((a, b) => a.hour.localeCompare(b.hour)),
      };
    }

    result.models = modelUsage(MODELS, usage.byModel);

    for (const store of usage.stores) {
      const note = usageStoreNote(store);
      if (note) result.notes.push(note);
    }

    // Transcripts are the source of truth; each gets a session row so the
    // session list reflects what was actually counted. Thread ids link back
    // where the state database knows the binding.
    const reverse = new Map();
    for (const [sessionId, threadId] of threads.bindings) reverse.set(sessionId, threadId);

    for (const row of usage.sessions) {
      sessions.push({
        id: row.id,
        provider: 'deepai',
        kind: 'transcript',
        store: row.store,
        title: row.title,
        model: row.model,
        modelName: row.model,
        effort: row.effort || (row.model.startsWith('deepseek-v4.1-flash') ? 'max' : null),
        status: 'transcript',
        threadId: reverse.get(row.id) || null,
        file: row.file,
        createdAt: row.startedAt || row.updatedAt,
        updatedAt: row.updatedAt,
        link: reverse.get(row.id) ? `t3-thread://v1/${reverse.get(row.id)}` : null,
        requests: row.requests,
        compactions: row.compactions,
        tokens: {
          input: row.tokens.input,
          output: row.tokens.output,
          reasoning: row.tokens.reasoning,
          cacheRead: row.tokens.cacheRead,
          cacheWrite: row.tokens.cacheWrite,
        },
        totalTokens: row.totalTokens,
      });
    }

    if (usage.totals.total > 0) result.status = 'local';
    const piStore = usage.stores.find((store) => store.id === 'pi');
    const dshStore = usage.stores.find((store) => store.id === 'dsh');
    const counted = [piStore, dshStore].filter((store) => store && store.tokens.total).length;
    if (counted) {
      result.notes.push(
        `Tokens are real usage records: ${counted === 2 ? 'pi and dsh transcripts' : 'one transcript store'} summed per billed request; `
        + 'pi replayed records are deduplicated across compacted sessions and match ccusage (compaction summary tokens are not added); DSH totalTokens includes cache reads and is deduplicated within each file.',
      );
    }
    if (!usage.hasZstd) {
      result.notes.push('DSH sessions are compressed zstd JSONL and were not counted in this environment.');
    }
  }

  sessions.sort((a, b) => {
    const left = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const right = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    return right - left;
  });
  result.sessions = sessions;

  const theosLimit = await readTheosLimit();
  result.limits = [];
  if (theosLimit && theosLimit.kind === 'theos') {
    result.limits.push(theosLimit);
    if (theosLimit.stale) result.notes.push('Theos balance is the last known value; the DeepAI API is temporarily unavailable.');
  } else if (theosLimit && theosLimit.error) {
    result.notes.push(`Theos balance unavailable: ${theosLimit.error}`);
  }
  const unlimitedLimit = usageLimits()[0];
  unlimitedLimit.note = 'No DeepAI Code plan cap applies; usage is unlimited. Theos is the daily allowance for usage tracking and new DeepSeek releases.';
  result.limits.push(unlimitedLimit);
  if (!result.usage.byModel.length) {
    result.notes.push('No DeepAI usage records were found in the local transcripts.');
  }
  result.notes.push('Read-only: thread metadata from the state database (50 newest), tokens from local transcripts; no message text is exposed.');
  return result;
}

export default collect;
