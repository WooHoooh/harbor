// collectors/deepai-usage.mjs - token usage from DeepAI Code's local transcripts.
//
// Node built-ins only. zstd is handled with node:zlib (Node >= 23.8); when that
// is unavailable the scan falls back to a zstd.exe on PATH or in the bundled
// git install, and finally skips compressed sessions with an honest note
// instead of guessing.
//
// Two transcript stores live under the DeepAI userdata root:
//   pi/deepai/sessions/**/*.jsonl           pi-driven sessions (plain JSONL)
//   dsh/sessions/**/session.v4.jsonl.zstd   dsh-driven sessions (zstd JSONL)
// They are separate sessions, so their usage never overlaps. pi compacted
// sessions are new files that replay their predecessor's messages, so pi usage
// records are deduplicated globally across all pi files by record identity
// (record id + responseId + timestamp), matching ccusage's pi total exactly.
// Compaction summary events are counted in the session's compaction counter
// but their tokens are not added, again matching ccusage. DSH is deduplicated
// within each file (no cross-file duplicates exist in DSH).
//
// Every usage record is one billed model request, so totals are summed per
// record, never taken from a cumulative snapshot. Reasoning is split out of
// output so input + output + reasoning + cacheRead + cacheWrite = total.
// DSH's `totalTokens` includes cache reads; that is the definition Harbor
// displays.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { envPath, homePath, localAppDataPath } from '../paths.mjs';

export const DEFAULTS = Object.freeze({
  piDir: envPath('HARBOR_DEEPAI_PI_DIR', homePath('.deepai-code', 'userdata', 'deepai', 'pi', 'deepai', 'sessions')),
  dshDir: envPath('HARBOR_DEEPAI_DSH_DIR', homePath('.deepai-code', 'userdata', 'deepai', 'dsh', 'sessions')),
});

// A store with more files than this is never trusted from a cached listing
// alone; every file is stat()ed on each pass.
const MAX_TRUSTED_FILES = 5000;
const MAX_DECOMPRESSED_BYTES = 1024 * 1024 * 1024;

const ZSTD_CANDIDATES = [
  'zstd',
  envPath('HARBOR_ZSTD_EXE', localAppDataPath('Programs', 'deepai-code-desktop', 'resources', 'git', 'usr', 'bin', 'zstd.exe')),
  'C:/Program Files/Git/usr/bin/zstd.exe',
  'C:/Program Files/DeepAI Code/resources/git/usr/bin/zstd.exe',
];

function number(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function zeroTokens() {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}

export function addTokens(target, source) {
  target.input += number(source?.input);
  target.output += number(source?.output);
  target.reasoning += number(source?.reasoning);
  target.cacheRead += number(source?.cacheRead);
  target.cacheWrite += number(source?.cacheWrite);
  target.total += number(source?.total);
  return target;
}

function iso(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function cleanLabel(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().replace(/[\\/]+$/, '');
  const base = trimmed ? path.basename(trimmed) : '';
  return (base || fallback).slice(0, 80);
}

function emptySession(id, title) {
  return {
    id,
    title,
    model: null,
    effort: null,
    createdTs: null,
    updatedTs: null,
    startedTs: null,
    tokens: zeroTokens(),
    requests: 0,
    compactions: 0,
    malformed: 0,
    byModel: new Map(),
    byDay: new Map(),
    byDayModel: new Map(),
    byHour: new Map(),
  };
}

function countUsage(session, usage, model, ts) {
  addTokens(session.tokens, usage);
  session.requests += 1;
  const name = model || 'unknown';
  const bucket = session.byModel.get(name) || { requests: 0, ...zeroTokens() };
  addTokens(bucket, usage);
  bucket.requests += 1;
  session.byModel.set(name, bucket);
  if (Number.isFinite(ts) && ts > 0) {
    const day = new Date(ts).toISOString().slice(0, 10);
    const dayBucket = session.byDay.get(day) || zeroTokens();
    addTokens(dayBucket, usage);
    session.byDay.set(day, dayBucket);
    const dayModels = session.byDayModel.get(day) || new Map();
    const dayModelBucket = dayModels.get(name) || zeroTokens();
    addTokens(dayModelBucket, usage);
    dayModels.set(name, dayModelBucket);
    session.byDayModel.set(day, dayModels);
    const hour = new Date(ts).toISOString().slice(0, 13);
    const hourBucket = session.byHour.get(hour) || zeroTokens();
    addTokens(hourBucket, usage);
    session.byHour.set(hour, hourBucket);
  }
}

// Walk a transcript store. Symlinked directories are not followed, so a loop
// can never turn the scan into an infinite one.
export function walkFiles(root, match) {
  const found = [];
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
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && match(entry.name)) {
        found.push(full);
      }
    }
  }
  found.sort();
  return found;
}

/* ------------------------------------------------------------------- pi ----- */

// pi `message.usage`: { input, output, cacheRead, cacheWrite, reasoning, totalTokens }.
// pi totalTokens counts output (which already contains reasoning) plus input
// and cache; split reasoning out of output so the buckets stay additive.
function piUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const input = number(usage.input ?? usage.inputTokens);
  const rawOutput = number(usage.output ?? usage.outputTokens);
  const cacheRead = number(usage.cacheRead ?? usage.cacheReadTokens);
  const cacheWrite = number(usage.cacheWrite ?? usage.cacheWriteTokens);
  const reasoning = Math.min(number(usage.reasoning ?? usage.reasoningTokens), rawOutput);
  const output = rawOutput - reasoning;
  const total = number(usage.totalTokens ?? usage.total) || input + rawOutput + cacheRead + cacheWrite;
  return total ? { input, output, reasoning, cacheRead, cacheWrite, total } : null;
}

/**
 * Read one pi session file into metadata plus its raw usage records. Records
 * carry identity keys that do not include the file name, so scanUsage can
 * collapse replayed history across compacted session files.
 */
export function parsePiRawFile(file) {
  const raw = {
    id: path.basename(file, '.jsonl'),
    title: 'pi session',
    model: null,
    effort: null,
    createdTs: null,
    updatedTs: null,
    records: [],
    compactions: 0,
    malformed: 0,
  };

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    raw.unreadable = error.message;
    return raw;
  }

  let lastModel = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      raw.malformed += 1;
      continue;
    }
    if (!record || typeof record !== 'object') continue;

    const ts = Date.parse(record.timestamp || '');
    if (Number.isFinite(ts)) {
      if (raw.createdTs === null || ts < raw.createdTs) raw.createdTs = ts;
      if (raw.updatedTs === null || ts > raw.updatedTs) raw.updatedTs = ts;
    }

    if (record.type === 'session') {
      if (typeof record.id === 'string' && record.id.trim()) raw.id = record.id.trim();
      raw.title = cleanLabel(record.cwd, raw.title);
      continue;
    }
    if (record.type === 'model_change') {
      if (typeof record.modelId === 'string' && record.modelId.trim()) lastModel = record.modelId.trim();
      continue;
    }
    if (record.type === 'thinking_level_change') {
      if (typeof record.thinkingLevel === 'string' && record.thinkingLevel.trim()) {
        raw.effort = record.thinkingLevel.trim();
      }
      continue;
    }

    const message = record.message;
    const role = message && typeof message === 'object' ? message.role : null;

    if (record.type === 'message' && role === 'assistant') {
      const usage = piUsage(message.usage);
      if (!usage) continue;
      const model = typeof message.model === 'string' && message.model.trim()
        ? message.model.trim()
        : lastModel || 'unknown';
      if (model !== 'unknown') lastModel = model;
      // Every pi assistant entry has a record id, a responseId and a timestamp.
      // Replayed copies in compacted sessions repeat the same tuple, so the key
      // is intentionally global instead of file-scoped.
      raw.records.push({
        kind: 'assistant',
        key: `a|${record.id ?? ''}|${message.responseId ?? ''}|${record.timestamp || ''}`,
        model,
        usage,
        ts: Number.isFinite(ts) ? ts : null,
      });
      continue;
    }

    if (record.type === 'compaction') {
      raw.compactions += 1;
      raw.records.push({
        kind: 'compaction',
        key: `c|${record.id ?? ''}|${record.timestamp || ''}`,
      });
    }
  }

  raw.model = lastModel;
  return raw;
}

function aggregatePiRaw(raw, seen) {
  const session = emptySession(raw.id, raw.title);
  session.effort = raw.effort;
  session.createdTs = raw.createdTs;
  session.updatedTs = raw.updatedTs;
  session.malformed = raw.malformed || 0;
  session.model = raw.model || null;
  for (const record of raw.records || []) {
    if (seen.has(record.key)) continue;
    seen.add(record.key);
    if (record.kind === 'compaction') {
      // Compaction summaries are counted but their tokens are not added, so
      // the pi total stays identical to ccusage.
      session.compactions += 1;
      continue;
    }
    const model = record.model || 'unknown';
    session.model = session.model || model;
    countUsage(session, record.usage, model, record.ts);
  }
  return session;
}

/**
 * Parse one pi session file. Returns session totals, per-model totals and
 * wall-clock bounds. Pass a shared `seen` Set when parsing several files to
 * deduplicate replayed history across compacted sessions.
 */
export function parsePiFile(file, seen) {
  if (!seen) seen = new Set();
  const raw = parsePiRawFile(file);
  if (raw.unreadable) {
    const session = emptySession(raw.id, raw.title);
    session.unreadable = raw.unreadable;
    return session;
  }
  return aggregatePiRaw(raw, seen);
}

/* ----------------------------------------------------------------- dsh ----- */

// dsh `data.usage`: { inputTokens, outputTokens, totalTokens, cacheReadTokens }.
function dshUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const input = number(usage.inputTokens ?? usage.input);
  const rawOutput = number(usage.outputTokens ?? usage.output);
  const cacheRead = number(usage.cacheReadTokens ?? usage.cacheRead);
  const cacheWrite = number(usage.cacheWriteTokens ?? usage.cacheWrite);
  const reasoning = Math.min(number(usage.reasoningTokens ?? usage.reasoning), rawOutput);
  const output = rawOutput - reasoning;
  const total = number(usage.totalTokens ?? usage.total) || input + rawOutput + cacheRead + cacheWrite;
  return total ? { input, output, reasoning, cacheRead, cacheWrite, total } : null;
}

function findZstdBinary() {
  for (const candidate of ZSTD_CANDIDATES) {
    if (candidate === 'zstd') {
      const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (!probe.error && probe.status === 0) return candidate;
      continue;
    }
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Not installed here.
    }
  }
  return null;
}

/**
 * Build a reader for `session.v4.jsonl.zstd`. Prefers node:zlib; falls back to
 * a zstd.exe from the bundled git install. Returns null when neither exists so
 * the caller can report dsh sessions as skipped rather than as zero.
 */
export function makeZstdReader() {
  if (typeof zlib.zstdDecompressSync === 'function') {
    return (file) => zlib.zstdDecompressSync(fs.readFileSync(file), { maxOutputLength: MAX_DECOMPRESSED_BYTES }).toString('utf8');
  }
  const binary = findZstdBinary();
  if (!binary) return null;
  return (file) => {
    const result = spawnSync(binary, ['-d', '-c', '-q', file], {
      maxBuffer: MAX_DECOMPRESSED_BYTES,
      windowsHide: true,
      timeout: 120000,
    });
    if (result.error || result.status !== 0 || !result.stdout) {
      const reason = result.error ? result.error.message : `exit ${result.status}`;
      throw new Error(`zstd ${reason}`);
    }
    return result.stdout.toString('utf8');
  };
}

/** Parse one decompressed dsh session. */
export function parseDshText(text, file, seen = new Set()) {
  const folderId = path.basename(path.dirname(file));
  const session = emptySession(folderId || path.basename(file, '.zstd'), 'dsh session');

  let lastModel = null;
  let lastEffort = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      session.malformed += 1;
      continue;
    }
    if (!record || typeof record !== 'object') continue;

    if (record.type === 'session') {
      if (typeof record.id === 'string' && record.id.trim()) session.id = record.id.trim();
      session.title = cleanLabel(record.cwd, session.title);
      const created = Number(record.createdAt);
      if (Number.isFinite(created) && created > 0) session.createdTs = created;
      continue;
    }

    const ts = Number(record.time);
    if (Number.isFinite(ts) && ts > 0) {
      if (session.createdTs === null || ts < session.createdTs) session.createdTs = ts;
      if (session.updatedTs === null || ts > session.updatedTs) session.updatedTs = ts;
    }

    const data = record.data;
    if (!data || typeof data !== 'object') continue;

    if (record.type === 'model/selection') {
      const model = data.model ?? data.selection?.model;
      if (typeof model === 'string' && model.trim()) lastModel = model.trim();
      const effort = data.reasoningEffort ?? data.effort ?? data.selection?.reasoningEffort;
      if (typeof effort === 'string' && effort.trim()) lastEffort = effort.trim();
    } else if (record.type === 'request/header') {
      const config = data.header?.config || data.config;
      if (config && typeof config.model === 'string' && config.model.trim()) lastModel = config.model.trim();
      if (config && typeof config.reasoningEffort === 'string' && config.reasoningEffort.trim()) {
        lastEffort = config.reasoningEffort.trim();
      }
    }

    const usage = dshUsage(data.usage);
    if (!usage) continue;
    if (lastEffort) session.effort = lastEffort;

    // Within one file a (seq, time, token tuple) is one assistant step; the key
    // is scoped to the file so separate sessions never collide.
    const seq = typeof record.seq === 'number' ? record.seq : -1;
    const key = `${file}|${seq}|${ts || ''}|${usage.total}|${usage.input}|${usage.output}|${usage.cacheRead}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const model = lastModel || 'unknown';
    session.model = session.model || model;
    countUsage(session, usage, model, Number.isFinite(ts) && ts > 0 ? ts : null);
  }

  return session;
}

/* --------------------------------------------------------------- cache ----- */

// file path -> { size, mtimeMs, ino, session } plus the last directory listing
// per store. A pass over ~330 MB of transcripts costs one stat() per file;
// unchanged files are served from memory. Keep one cache per process.
export function createScannerCache() {
  return { files: new Map(), listings: new Map(), scannedAt: null };
}

/* ------------------------------------------------------------- public ----- */

function lookup(source, key) {
  if (!source) return null;
  if (typeof source === 'function') return source(key) || null;
  if (source instanceof Map) return source.get(key) || null;
  return null;
}

function sessionRow(session) {
  return {
    store: session.store,
    id: session.id,
    title: session.title,
    model: session.model || 'unknown',
    effort: session.effort,
    tokens: { ...session.tokens },
    totalTokens: session.tokens.total,
    requests: session.requests,
    compactions: session.compactions,
    startedAt: iso(session.startedTs || session.createdTs),
    updatedAt: iso(session.updatedTs),
    // Only the local transcript name; raw transcripts never leave the collector.
    file: session.file,
  };
}

/**
 * Scan both transcript stores for real token usage.
 *
 * piTimes / piTitles: optional Map or (id) => value, looked up with a pi session
 *   id, to borrow the app thread's wall-clock start and title.
 * zstd: override the decompressor (tests). `null` forces the unavailable path.
 *
 * Returns { stores, totals, byModel, sessions, errors, notes, hasZstd, cache }.
 */
export async function scanUsage({
  cache = createScannerCache(),
  piDir = DEFAULTS.piDir,
  dshDir = DEFAULTS.dshDir,
  piTimes = null,
  piTitles = null,
  zstd = undefined,
} = {}) {
  const errors = [];
  const notes = [];
  const stores = [];
  const sessions = [];
  const byModel = new Map();
  const byDay = new Map();
  const byDayModel = new Map();
  const byHour = new Map();
  const totals = zeroTokens();

  const zstdReader = zstd === undefined ? makeZstdReader() : zstd;
  if (!zstdReader) {
    notes.push('This runtime cannot decompress zstd and no zstd.exe was found; dsh sessions were skipped.');
  }

  for (const [id, dir] of [['pi', piDir], ['dsh', dshDir]]) {
    const store = {
      id,
      dir,
      files: 0,
      filesParsed: 0,
      sessions: 0,
      requests: 0,
      compactions: 0,
      malformed: 0,
      tokens: zeroTokens(),
      byModel: new Map(),
      errors: [],
    };
    stores.push(store);
    if (id === 'dsh' && !zstdReader) continue;

    let isDir = false;
    try {
      isDir = fs.statSync(dir).isDirectory();
    } catch {
      // Missing directory: nothing to count.
    }
    if (!isDir) continue;

    const files = id === 'pi'
      ? walkFiles(dir, (name) => name.endsWith('.jsonl'))
      : walkFiles(dir, (name) => name === 'session.v4.jsonl.zstd');
    store.files = files.length;

    // Every file is checked by size + mtime so appended transcripts never
    // reuse a stale cached session.
    const parsedSessions = [];
    for (const file of files) {
      const label = `${path.basename(path.dirname(file))}/${path.basename(file)}`;
      const cached = cache.files.get(file);

      let stat;
      try {
        stat = fs.statSync(file);
      } catch (error) {
        store.errors.push(`Could not stat ${label}: ${error.message}`);
        cache.files.delete(file);
        continue;
      }
      if (cached
        && cached.size === stat.size
        && cached.mtimeMs === Math.round(stat.mtimeMs)
        && cached.ino === Number(stat.ino ?? 0)) {
        parsedSessions.push(cached.session);
        continue;
      }

      let session;
      try {
        session = id === 'pi' ? parsePiRawFile(file) : parseDshText(zstdReader(file), file);
      } catch (error) {
        store.errors.push(`Could not read ${label}: ${error.message}`);
        cache.files.delete(file);
        continue;
      }
      if (session.unreadable) {
        store.errors.push(`Could not read ${label}: ${session.unreadable}`);
        cache.files.delete(file);
        continue;
      }

      session.store = id;
      session.file = path.relative(dir, file).split(path.sep).join('/');

      store.filesParsed += 1;
      cache.files.set(file, {
        size: stat.size,
        mtimeMs: Math.round(stat.mtimeMs),
        ino: Number(stat.ino ?? 0),
        session,
      });
      parsedSessions.push(session);
      if (session.malformed) {
        notes.push(`Skipped ${session.malformed} malformed JSONL line(s) in ${label}.`);
      }
    }

    if (id === 'pi') {
      // pi sessions are sorted by path, so the canonical earliest transcript
      // keeps replayed records and later compacted copies collapse into it.
      const seenPi = new Set();
      const aggregated = [];
      for (const raw of parsedSessions) {
        const session = aggregatePiRaw(raw, seenPi);
        session.store = 'pi';
        session.file = raw.file;
        const started = lookup(piTimes, session.id);
        if (started) session.startedTs = Date.parse(started) || session.startedTs;
        const title = lookup(piTitles, session.id);
        if (title) {
          const textTitle = String(title).replace(/\s+/g, ' ').trim().slice(0, 80);
          if (textTitle) session.title = textTitle;
        }
        aggregated.push(session);
      }
      parsedSessions.length = 0;
      for (const session of aggregated) parsedSessions.push(session);
    }

    for (const session of parsedSessions) {
      store.sessions += 1;
      store.requests += session.requests;
      store.compactions += session.compactions;
      store.malformed += session.malformed;
      addTokens(store.tokens, session.tokens);
      for (const [model, bucket] of session.byModel) {
        const merged = store.byModel.get(model) || { requests: 0, ...zeroTokens() };
        addTokens(merged, bucket);
        merged.requests += bucket.requests;
        store.byModel.set(model, merged);
      }
      sessions.push(sessionRow(session));
      // Daily buckets from real record timestamps. Any record without a usable
      // timestamp falls back to the session's last activity date so the daily
      // series always sums to the session total.
      let dayTotal = 0;
      for (const [day, bucket] of session.byDay) {
        const merged = byDay.get(day) || zeroTokens();
        addTokens(merged, bucket);
        byDay.set(day, merged);
        dayTotal += bucket.total;
      }
      for (const [day, models] of session.byDayModel) {
        let mergedModels = byDayModel.get(day);
        if (!mergedModels) {
          mergedModels = new Map();
          byDayModel.set(day, mergedModels);
        }
        for (const [model, bucket] of models) {
          const merged = mergedModels.get(model) || zeroTokens();
          addTokens(merged, bucket);
          mergedModels.set(model, merged);
        }
      }
      for (const [hour, bucket] of session.byHour) {
        const merged = byHour.get(hour) || zeroTokens();
        addTokens(merged, bucket);
        byHour.set(hour, merged);
      }
      const remainder = session.tokens.total - dayTotal;
      if (remainder > 0) {
        const fallbackTs = session.updatedTs || session.createdTs;
        if (Number.isFinite(fallbackTs) && fallbackTs > 0) {
          const fallbackDate = new Date(fallbackTs);
          const day = fallbackDate.toISOString().slice(0, 10);
          const merged = byDay.get(day) || zeroTokens();
          merged.total += remainder;
          byDay.set(day, merged);
          let fallbackModels = byDayModel.get(day);
          if (!fallbackModels) {
            fallbackModels = new Map();
            byDayModel.set(day, fallbackModels);
          }
          const fallbackModel = fallbackModels.get('unknown') || zeroTokens();
          fallbackModel.total += remainder;
          fallbackModels.set('unknown', fallbackModel);
          const hour = fallbackDate.toISOString().slice(0, 13);
          const mergedHour = byHour.get(hour) || zeroTokens();
          mergedHour.total += remainder;
          byHour.set(hour, mergedHour);
        }
      }
    }

    addTokens(totals, store.tokens);
    for (const [model, bucket] of store.byModel) {
      const merged = byModel.get(model) || { requests: 0, ...zeroTokens() };
      addTokens(merged, bucket);
      merged.requests += bucket.requests;
      byModel.set(model, merged);
    }
    errors.push(...store.errors);
  }

  sessions.sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0));
  cache.scannedAt = Date.now();
  return { stores, totals, byModel, byDay, byDayModel, byHour, sessions, errors, notes, hasZstd: Boolean(zstdReader), cache };
}
