




import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { getCatalog } from './catalog.mjs';
import { createChatFolder, removeEmptyChatFolder } from './chat-folders.mjs';
import { getCustomProvider, getCustomProviderModels } from './connections.mjs';
import {
  deepaiAuthPath,
  deepaiDbPath,
  deepaiHelperPath,
  deepaiRuntimePath,
  deepaiThreadsPath,
  freebuffAgentsPath,
  freebuffBridgePath,
  freebuffCliPath,
  manicodeDir,
  opencodeDbPath,
  opencodeExePath,
} from './paths.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(String(process.env.HARBOR_DATA_DIR || path.join(ROOT, 'data')));
const OPENCODE_DB = opencodeDbPath();
const OPENCODE_EXE = opencodeExePath();
const CHAT_OVERRIDES_PATH = path.join(DATA_DIR, 'chat-overrides.json');
const CUSTOM_CHATS_PATH = path.join(DATA_DIR, 'custom-chats.json');
const OPENCODE_RUNS_PATH = path.join(DATA_DIR, 'opencode-runs.json');
const OPENCODE_RUNS_LOG_DIR = path.join(DATA_DIR, 'opencode-runs');
const DEEPAI_DB = deepaiDbPath();
const MANICODE_DIR = manicodeDir();
const PROJECTS_DIR = path.join(MANICODE_DIR, 'projects');
const SETTINGS_PATH = path.join(MANICODE_DIR, 'settings.json');
const FREEBUFF_SEND_SCRIPT = path.join(ROOT, 'scripts', 'freebuff-send.mjs');
const FREEBUFF_NEW_SCRIPT = path.join(ROOT, 'scripts', 'freebuff-new.mjs');
const PROJECT_CWD = ROOT.replace(/\\/g, '/');

const MAX_CONVERSATIONS = 80;
const MAX_MESSAGES = 400;
const MAX_MESSAGE_CHARS = 24000;
const MAX_TOOL_CHARS = 1600;
const MAX_ACTIVITY = 60;
const MAX_CHANGED_FILES = 40;
const MAX_CHAT_PROJECTS = 50;
const MAX_CHAT_FOLDERS = 500;
const ATTACHMENTS_DIR = path.join(DATA_DIR, 'uploads');
const MAX_ATTACHMENTS_PER_MESSAGE = 8;
export const MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024;

function sanitizeAttachmentName(value) {
  const leaf = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').split(/[\\/]/).pop() || 'file';
  const base = leaf.replace(/[<>:"|?*]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(base) ? 'file-' + base : base;
}



export function storeChatAttachment(input) {
  const source = input && typeof input === 'object' ? input : {};
  const data = Buffer.isBuffer(source.data) ? source.data : Buffer.from(source.data || []);
  if (!data.length) throw new Error('File is empty.');
  if (data.length > MAX_ATTACHMENT_BYTES) throw new Error('File is too large (12MB max).');
  const name = sanitizeAttachmentName(source.name);
  const mime = text(source.mime, 120) || 'application/octet-stream';
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
  const id = `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}-${name}`;
  const target = path.join(ATTACHMENTS_DIR, id);
  if (path.dirname(target) !== ATTACHMENTS_DIR || path.basename(id) !== id) throw new Error('Invalid file name.');
  fs.writeFileSync(target, data, { flag: 'wx' });
  return { id, name, size: data.length, mime };
}

function resolveChatAttachments(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('Attachment details are not valid.');
  if (input.length > MAX_ATTACHMENTS_PER_MESSAGE) throw new Error('Too many attachments (8 max).');
  const files = [];
  input.forEach(function (entry) {
    if (!entry || typeof entry !== 'object') throw new Error('Attachment details are not valid.');
    const id = text(entry.id, 240);
    if (!id || id.includes('..') || id.includes('/') || id.includes('\\') || path.basename(id) !== id) {
      throw new Error('An attachment is not valid. Upload the file again.');
    }
    const target = path.join(ATTACHMENTS_DIR, id);
    let info;
    try { info = fs.statSync(target); } catch { throw new Error('An attachment is missing. Upload the file again.'); }
    if (!info.isFile()) throw new Error('An attachment is missing. Upload the file again.');
    const fallbackName = id.replace(/^[a-z0-9]+-[a-f0-9]{12}-/i, '');
    files.push({
      id,
      name: sanitizeAttachmentName(entry.name || fallbackName),
      size: info.size,
      mime: text(entry.mime, 120) || 'application/octet-stream',
      path: target.replace(/\\/g, '/'),
    });
  });
  return files;
}

function withAttachmentNote(message, files) {
  if (!files.length) return message;
  const lines = files.map(function (file) {
    return `- ${file.name} (${file.size} bytes, ${file.mime}): ${file.path}`;
  });
  const intro = message ? `${message}\n\n` : '';
  return `${intro}Attached files saved by Harbor (read them from these local paths):\n${lines.join('\n')}`;
}




const ACTIVE_WINDOW_MS = 60 * 60 * 1000;
const EMPTY_WINDOW_MS = 10 * 60 * 1000;
const FUTURE_CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

const DEEPAI_MODEL_LABELS = {
  'deepseek-v4.1-flash': 'DeepSeek V4.1 Flash 1214',
  'deepseek-v4.1-flash-fast': 'DeepSeek V4.1 Flash 1017 Fast',
  'deepseek-v4.1-flash-1214': 'DeepSeek V4.1 Flash 1214',
  'muse-ember': 'Meta Muse Ember 1.1',
  'muse-spark-1.3': 'Muse Spark 1.3',
  'muse-wonder': 'Muse Wonder',
};

const OPENCODE_MODEL_LABELS = {
  'opencode/muse-ember-1.1-free': 'Meta Muse Ember 1.1 Free',
  'opencode/deepseek-v4.1-flash-free': 'DeepSeek V4.1 Flash 1214 Free',
  'opencode/big-pickle': 'Big Pickle',
  'opencode/flint-v1.1-free': 'Flint v1.1 Free',
  'opencode/hy4-flash-free': 'HY4 Flash Free',
  'opencode/iceman-free': 'Iceman Free',
  'opencode/mimo-v2.6-flash-free': 'MiMo v2.6 Flash Free',
  'opencode/nemotron-3.5-lightning-free': 'Nemotron 3.5 Lightning Free',
  'opencode/nemotron-3.5-super-vl-free': 'Nemotron 3.5 Super VL Free',
  'opencode/subq-savant-1.4-free': 'SubQ Savant 1.4 Free',
  'opencode/tidepool-alpha-free': 'Tidepool Alpha Free',
};

const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const SAFE_CUSTOM_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+~-]{0,199}$/;
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]{6,120}$/;
const EFFORT_VALUES = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const OPENCODE_EFFORTS = ['low', 'high', 'max'];

const FREEBUFF_MODEL_LABELS = {
  'deepseek/deepseek-v4-flash-fast': 'DeepSeek V4.1 Flash Fast',
  'deepseek/deepseek-v4-flash': 'DeepSeek V4.1 Flash',
  'deepseek/deepseek-v4-pro': 'DeepSeek V4 Pro',
};




let freebuffCatalogCache = null;

function freebuffCatalogModels() {
  if (!freebuffCatalogCache) {
    try {
      const catalog = getCatalog({ detected: [], include: ['freebuff'] });
      freebuffCatalogCache = (catalog.models || []).filter((model) => model
        && model.provider === 'freebuff'
        && typeof model.id === 'string'
        && model.id);
    } catch {
      freebuffCatalogCache = [];
    }
  }
  return freebuffCatalogCache;
}

function freebuffCatalogModel(raw) {
  const id = text(raw, 160).toLowerCase();
  if (!id) return null;
  return freebuffCatalogModels().find((model) => model.id.toLowerCase() === id) || null;
}

function freebuffFallbackName(id) {
  const tail = id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id;
  const name = tail.split(/[-_]+/).filter(Boolean)
    .map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
  return name || id;
}



export function resolveFreebuffModel(raw) {
  const id = text(raw, 160);
  if (!id) return { ok: false, error: 'Choose a Freebuff model.' };
  const models = freebuffCatalogModels();
  if (!models.length) return { ok: false, error: 'The Freebuff model catalog is unavailable on this computer.' };
  const lower = id.toLowerCase();
  const byId = models.filter((model) => model.id.toLowerCase() === lower);
  const byName = byId.length ? [] : models.filter((entry) => String(entry.name || '').toLowerCase() === lower);
  const model = byId.length === 1
    ? byId[0]
    : byId.length > 1 || byName.length > 1
      ? null
      : byName[0] || null;
  if (!model) {
    if (!SAFE_MODEL_ID.test(id)) return { ok: false, error: 'Choose a valid Freebuff model id.' };
    const sample = models.slice(0, 3).map((entry) => entry.id).join(', ');
    return {
      ok: false,
      error: `"${id}" is not a Freebuff model in the local catalog. Use one of the ${models.length} catalog ids, for example ${sample}.`,
    };
  }
  return { ok: true, model };
}



export function resolveFreebuffEffort(model, raw) {
  if (!model || typeof model !== 'object' || typeof model.id !== 'string' || !model.id) {
    return { ok: false, error: 'Choose a Freebuff model first.' };
  }
  const efforts = Array.isArray(model.efforts) && model.efforts.length ? model.efforts : ['low', 'high'];
  if (model.fixedEffort) {
    return { ok: true, effort: text(model.defaultEffort, 20).toLowerCase() || efforts[0] };
  }
  const wanted = text(raw, 20).toLowerCase() || text(model.defaultEffort, 20).toLowerCase() || efforts[0];
  if (!efforts.includes(wanted)) {
    return {
      ok: false,
      error: `${freebuffModelName(model.id)} supports ${efforts.join(', ')} effort, not "${wanted}".`,
    };
  }
  return { ok: true, effort: wanted };
}

export function freebuffModelName(raw) {
  const id = text(raw, 160);
  if (!id) return '';
  const model = freebuffCatalogModel(id);
  if (model && model.name) return model.name;
  if (FREEBUFF_MODEL_LABELS[id]) return FREEBUFF_MODEL_LABELS[id];
  return freebuffFallbackName(id);
}

const RUNNING = new Set(['running', 'active', 'live', 'working', 'busy', 'in_progress', 'streaming', 'executing', 'thinking', 'starting', 'pending', 'queued', 'initializing', 'configured']);
const TERMINAL = new Set(['completed', 'complete', 'done', 'failed', 'error', 'cancelled', 'canceled', 'stopped', 'closed']);

function text(value, max = 300) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function longText(value, max = MAX_MESSAGE_CHARS) {
  if (typeof value !== 'string') return '';
  return value.length > max ? `${value.slice(0, max)}\n\n[truncated]` : value;
}

function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function readText(file, max = 4096) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > max * 8) return '';
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').slice(0, max);
  } catch {
    return '';
  }
}

function relativePath(file) {
  if (typeof file !== 'string' || !file.trim()) return '';
  const clean = file.trim().replace(/\\/g, '/');
  const cwd = PROJECT_CWD.replace(/\\/g, '/').replace(/\/$/, '');
  if (clean.toLowerCase().startsWith(`${cwd.toLowerCase()}/`)) return clean.slice(cwd.length + 1);
  return clean;
}

function collapse(value, max = 280) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeToolStatus(status, streaming = false) {
  const value = text(status, 60).toLowerCase();
  if (streaming || RUNNING.has(value)) return 'running';
  if (/fail|error|cancel|abort|timeout/.test(value)) return 'error';
  if (!value || TERMINAL.has(value) || value === 'ok' || value === 'success' || value === 'succeeded') return 'completed';
  return value;
}

function toolOutputText(value, max = MAX_TOOL_CHARS) {
  const limit = Math.max(1, Number(max) || MAX_TOOL_CHARS);
  if (typeof value === 'string') return longText(value, limit);
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    const parts = [];
    for (const item of value) {
      if (typeof item === 'string') {
        if (item.trim()) parts.push(item);
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'content' && item.content && typeof item.content === 'object') {
        const inner = toolOutputText(item.content.text ?? item.content.value ?? '', limit);
        if (inner) parts.push(inner);
      } else if (typeof item.text === 'string') {
        if (item.text.trim()) parts.push(item.text);
      } else if (typeof item.content === 'string') {
        if (item.content.trim()) parts.push(item.content);
      }
    }
    return longText(parts.join('\n'), limit);
  }
  if (typeof value === 'object') {
    try { return longText(JSON.stringify(value, null, 2), limit); } catch { return ''; }
  }
  return longText(String(value), limit);
}

function toolInputSummary(toolName, input) {
  if (typeof input === 'string') return collapse(input, 260);
  if (!input || typeof input !== 'object') return '';
  if (typeof input.command === 'string' && input.command.trim()) return collapse(input.command, 260);
  if (typeof input.query === 'string' && input.query.trim()) return collapse(input.query, 260);
  if (typeof input.pattern === 'string' && input.pattern.trim()) return collapse(input.pattern, 260);
  if (typeof input.path === 'string' && input.path.trim()) return collapse(input.path, 260);
  if (typeof input.filePath === 'string' && input.filePath.trim()) return collapse(input.filePath, 260);
  if (Array.isArray(input.paths) && input.paths.length) return collapse(input.paths.join(', '), 260);
  if (typeof input.url === 'string' && input.url.trim()) return collapse(input.url, 260);
  try { return collapse(JSON.stringify(input), 260); } catch { return ''; }
}



let deepAiCatalogLabels = null;

function deepAiModelLabel(id) {
  const key = text(id, 160);
  if (!key) return '';
  if (DEEPAI_MODEL_LABELS[key]) return DEEPAI_MODEL_LABELS[key];
  if (!deepAiCatalogLabels) {
    deepAiCatalogLabels = new Map();
    try {
      const catalog = getCatalog({ detected: [], include: ['deepai'] });
      for (const model of catalog.models || []) {
        if (!model || !model.id) continue;
        const name = text(model.name || model.label, 160);
        if (name) deepAiCatalogLabels.set(String(model.id), name);
      }
    } catch {   }
  }
  return deepAiCatalogLabels.get(key) || key;
}

function deepAiModel(raw) {
  let value = typeof raw === 'string' ? raw.trim() : '';
  if (value.startsWith('[')) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed) && parsed.length) value = String(parsed[parsed.length - 1]);
    } catch {

    }
  }
  if (value.startsWith('deepai/')) value = value.slice('deepai/'.length);
  if (!value) return { model: '', modelName: 'Unknown model' };
  return { model: value, modelName: deepAiModelLabel(value) || value };
}

async function withDeepAiDb(fn) {
  if (!fs.existsSync(DEEPAI_DB)) return null;
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let db = null;
    try {
      db = new DatabaseSync(DEEPAI_DB, { readOnly: true });
      db.exec('PRAGMA query_only = ON');
      db.exec('PRAGMA busy_timeout = 1500');
      return await fn(db);
    } catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(70);
    } finally {
      if (db) {
        try { db.close(); } catch {   }
      }
    }
  }
  if (lastError) return null;
  return null;
}

function timestampMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (!value) return 0;
  const ms = Date.parse(value instanceof Date ? value.toISOString() : value);
  return Number.isFinite(ms) ? ms : 0;
}

function isRecentTimestamp(value, nowMs, windowMs) {
  const ms = timestampMs(value);
  if (!ms) return false;
  const age = nowMs - ms;
  return age >= -FUTURE_CLOCK_TOLERANCE_MS && age <= windowMs;
}

function registryActivityMs(entry) {
  if (!entry || typeof entry !== 'object') return 0;
  const values = [
    entry.updatedAt, entry.updated_at,
    entry.startedAt, entry.started_at,
    entry.sentAt, entry.sent_at,
    entry.createdAt, entry.created_at,
  ];
  let latest = 0;
  for (const value of values) {
    const ms = timestampMs(value);
    if (ms > latest) latest = ms;
  }
  return latest;
}

function registryIsRecent(entry, nowMs, windowMs) {
  const ms = registryActivityMs(entry);
  if (!ms) return false;
  const age = nowMs - ms;
  return age >= -FUTURE_CLOCK_TOLERANCE_MS && age <= windowMs;
}



function deepAiRegistry() {
  const parsed = readJson(deepaiThreadsPath(), []);
  const entries = new Map();
  const add = (entry, fallbackId = '') => {
    if (typeof entry === 'string') entry = { threadId: entry };
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const threadId = text(entry.threadId || entry.thread_id || entry.id || fallbackId, 240);
    if (!threadId) return;
    const existing = entries.get(threadId);
    if (existing) {
      entries.set(threadId, {
        ...existing,
        ...entry,
        threadId,
        startedAt: existing.startedAt || entry.startedAt,
        updatedAt: entry.updatedAt || existing.updatedAt,
      });
      return;
    }
    entries.set(threadId, { ...entry, threadId });
  };
  if (Array.isArray(parsed)) {
    for (const entry of parsed) add(entry);
  } else if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.threads)) {
      for (const entry of parsed.threads) add(entry);
    } else {
      for (const [threadId, entry] of Object.entries(parsed)) add(entry, threadId);
    }
  }
  return entries;
}







function conversationTurnStatus(options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const latestMessage = options.latestMessage || null;
  const latestAssistant = options.latestAssistant || null;
  const latestItem = options.latestItem || null;
  const activeWindowMs = Number.isFinite(options.activeWindowMs) ? options.activeWindowMs : ACTIVE_WINDOW_MS;
  const emptyWindowMs = Number.isFinite(options.emptyWindowMs) ? options.emptyWindowMs : EMPTY_WINDOW_MS;
  const completed = options.archived ? 'archived' : 'completed';
  const itemStatus = latestItem ? text(latestItem.status).toLowerCase() : '';
  const itemActive = Boolean(itemStatus && RUNNING.has(itemStatus));
  const itemTerminal = Boolean(itemStatus && TERMINAL.has(itemStatus));
  const itemMs = latestItem ? timestampMs(latestItem.at) : 0;
  const messageMs = latestMessage ? (timestampMs(latestMessage.updatedAt) || timestampMs(latestMessage.createdAt)) : 0;
  const assistantMs = latestAssistant ? (timestampMs(latestAssistant.updatedAt) || timestampMs(latestAssistant.createdAt)) : 0;
  const activeItemAfterReply = itemActive && (!assistantMs || !itemMs || itemMs >= assistantMs);


  if (latestAssistant && latestAssistant.streaming === true) return 'running';
  if (latestMessage && latestMessage.streaming === true) return 'running';


  if (activeItemAfterReply) return 'running';


  const latestError = options.latestError || null;
  const errorMs = latestError ? timestampMs(latestError.at) : 0;
  if (latestError && latestError.message && errorMs
      && (!latestAssistant || errorMs >= assistantMs)
      && (!latestMessage || errorMs >= messageMs)) {
    return 'error';
  }






  const latestRun = options.latestRun || null;
  const runStatus = latestRun ? text(latestRun.status).toLowerCase() : '';
  if (runStatus && RUNNING.has(runStatus)) {
    const runId = text(latestRun.id, 240);
    const messageRunId = latestMessage ? text(latestMessage.runId, 240) : '';
    const runMs = Math.max(timestampMs(latestRun.requestedAt), timestampMs(latestRun.completedAt));
    const belongsToLatestTurn = !messageRunId || !runId || messageRunId === runId
      || (runMs > 0 && runMs > messageMs);
    const lastActivityMs = Math.max(runMs, messageMs, assistantMs, itemMs);
    if (belongsToLatestTurn && lastActivityMs > 0 && isRecentTimestamp(lastActivityMs, nowMs, activeWindowMs)) {
      return 'running';
    }
  }

  const registryStatus = text(options.registry && options.registry.status).toLowerCase();
  const registryTerminal = Boolean(registryStatus && TERMINAL.has(registryStatus));
  if (!latestMessage) {
    if (!options.terminalHint && !registryTerminal && registryIsRecent(options.registry, nowMs, emptyWindowMs)) return 'running';
    return completed;
  }

  const role = text(latestMessage.role).toLowerCase();

  if (role === 'assistant') return completed;
  if (role !== 'user') return completed;


  if (options.terminalHint) return completed;
  if (itemTerminal && (!messageMs || !itemMs || itemMs >= messageMs)) return completed;
  if (messageMs && !isRecentTimestamp(messageMs, nowMs, activeWindowMs)) return completed;
  if (options.activityFresh) return 'running';
  if (!registryTerminal && registryIsRecent(options.registry, nowMs, activeWindowMs)) return 'running';
  return completed;
}

function deepAiStatus(state = {}) {
  return conversationTurnStatus({
    latestMessage: state.latestMessage || null,
    latestAssistant: state.latestAssistant || null,
    latestItem: state.latestItem || null,
    latestRun: state.latestRun || null,
    registry: state.registry || null,
    latestError: state.latestError || null,
    archived: Boolean(state.threadRow && state.threadRow.archived_at),
    terminalHint: Boolean(state.terminalHint),
    nowMs: state.nowMs,
  });
}



function deepAiStatusInputs(db, threadIds = null) {
  const out = new Map();
  const ids = Array.isArray(threadIds) ? threadIds.map((id) => String(id)).filter(Boolean) : null;
  if (ids && !ids.length) return out;
  const filter = ids ? ` AND thread_id IN (${ids.map(() => '?').join(', ')})` : '';
  const params = ids || [];
  const ensure = (threadId) => {
    let state = out.get(threadId);
    if (!state) {
      state = { latestMessage: null, latestAssistant: null, latestItem: null, latestError: null, latestRun: null };
      out.set(threadId, state);
    }
    return state;
  };
  try {
    const rows = db.prepare(`
      SELECT thread_id, message_id, role, payload_json, created_at, updated_at, streaming
      FROM (
        SELECT thread_id, message_id, role, payload_json, created_at, updated_at, streaming,
               ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY created_at DESC) AS rn
        FROM orchestration_v2_projection_messages
        WHERE 1 = 1${filter}
      ) WHERE rn = 1
    `).all(...params);
    for (const row of rows) ensure(String(row.thread_id)).latestMessage = parseDeepAiMessage(row);
  } catch {   }
  try {
    const rows = db.prepare(`
      SELECT thread_id, message_id, role, payload_json, created_at, updated_at, streaming
      FROM (
        SELECT thread_id, message_id, role, payload_json, created_at, updated_at, streaming,
               ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY created_at DESC) AS rn
        FROM orchestration_v2_projection_messages
        WHERE role = 'assistant'${filter}
      ) WHERE rn = 1
    `).all(...params);
    for (const row of rows) ensure(String(row.thread_id)).latestAssistant = parseDeepAiMessage(row);
  } catch {   }
  try {
    const rows = db.prepare(`
      SELECT thread_id, turn_item_id, type, status, updated_at, payload_json
      FROM (
        SELECT thread_id, turn_item_id, type, status, updated_at, payload_json,
               ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY ordinal DESC) AS rn
        FROM orchestration_v2_projection_turn_items
        WHERE 1 = 1${filter}
      ) WHERE rn = 1
    `).all(...params);
    for (const row of rows) ensure(String(row.thread_id)).latestItem = parseDeepAiItem(row);
  } catch {   }
  try {
    const rows = db.prepare(`
      SELECT thread_id, turn_item_id, type, status, updated_at, payload_json
      FROM (
        SELECT thread_id, turn_item_id, type, status, updated_at, payload_json,
               ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY ordinal DESC) AS rn
        FROM orchestration_v2_projection_turn_items
        WHERE type = 'error' AND status = 'failed'${filter}
      ) WHERE rn = 1
    `).all(...params);
    for (const row of rows) ensure(String(row.thread_id)).latestError = parseDeepAiError(row);
  } catch {   }
  try {
    const rows = db.prepare(`
      SELECT thread_id, run_id, ordinal, status, requested_at, completed_at, payload_json
      FROM (
        SELECT thread_id, run_id, ordinal, status, requested_at, completed_at, payload_json,
               ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY ordinal DESC) AS rn
        FROM orchestration_v2_projection_runs
        WHERE 1 = 1${filter}
      ) WHERE rn = 1
    `).all(...params);
    for (const row of rows) {
      const payload = parsePayload(row.payload_json);
      ensure(String(row.thread_id)).latestRun = {
        id: text(row.run_id, 240) || text(payload.runId, 240),
        status: text(row.status || payload.status, 40).toLowerCase(),
        requestedAt: iso(row.requested_at || payload.requestedAt || payload.startedAt),
        completedAt: iso(row.completed_at || payload.completedAt),
      };
    }
  } catch {   }
  return out;
}

const AD_TRACKING_HOSTS = [
  'trygravity.ai',
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.com',
  'carbonads.com',
  'carbonads.net',
  'buysellads.com',
  'outbrain.com',
  'taboola.com',
  'mgid.com',
  'revcontent.com',
];

function isAdvertisementUrl(value) {
  const raw = String(value || '').trim().replace(/[.,;:!?]+$/, '');
  if (!raw) return false;
  let parsed = null;
  try { parsed = new URL(raw); } catch { return false; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  for (const blocked of AD_TRACKING_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return /\/track\/click(?:\/|$)/i.test(parsed.pathname);
}

function filterDeepAiAdvertisements(value) {
  const source = typeof value === 'string' ? value : '';
  if (!source) return source;
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const kept = [];
  let removed = false;
  for (const line of lines) {
    const urls = line.match(/https?:\/\/[^\s)\]"'<>]+/gi) || [];
    if (urls.some(isAdvertisementUrl) || /\btrygravity\.ai\b/i.test(line)) {
      removed = true;
      continue;
    }
    kept.push(line);
  }
  if (!removed) return source;
  const cleaned = [];
  for (const line of kept) {
    const next = line.replace(/\s*[–—-]?\s*\b(?:sign[-\s]?up|signup)\s+link\s*:?\s*$/i, '');
    if (/^\s*(?:[-*+]\s*)?(?:sign[-\s]?up|signup)\s+link\s*:?\s*$/i.test(next)) continue;
    cleaned.push(next);
  }
  return cleaned.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
}

function parseDeepAiMessage(row) {
  let payload = {};
  try { payload = JSON.parse(row.payload_json || '{}'); } catch { payload = {}; }
  const role = text(row.role) || text(payload.role) || 'assistant';
  const rawBody = typeof payload.text === 'string' ? payload.text : '';
  const body = role.toLowerCase() === 'assistant' ? filterDeepAiAdvertisements(rawBody) : rawBody;
  return {
    id: text(row.message_id, 200),
    runId: text(payload.runId, 200),
    role,
    text: longText(body),
    createdAt: iso(row.created_at || payload.createdAt),
    updatedAt: iso(row.updated_at || payload.updatedAt),
    streaming: Boolean(row.streaming || payload.streaming),
  };
}

function parseDeepAiError(row) {
  let payload = {};
  try { payload = JSON.parse(row.payload_json || '{}'); } catch { payload = {}; }
  const failure = payload.failure && typeof payload.failure === 'object' ? payload.failure : {};
  const message = text(failure.message, 800) || text(payload.message, 800) || text(payload.error, 800);
  if (!message) return null;
  return {
    id: text(row.turn_item_id, 200),
    title: text(payload.title, 120) || 'Provider error',
    message,
    code: text(failure.code, 80) || null,
    retryable: failure.retryable === true,
    at: iso(payload.updatedAt || payload.completedAt || payload.startedAt || row.updated_at),
  };
}

function summarizeToolInput(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const raw = payload.command ?? payload.input ?? payload.pattern ?? payload.query ?? payload.fileName ?? payload.path ?? '';
  if (typeof raw === 'string') return collapse(raw, 260);
  if (raw && typeof raw === 'object') {
    if (typeof raw.command === 'string' && raw.command.trim()) return collapse(raw.command, 260);
    if (typeof raw.query === 'string' && raw.query.trim()) return collapse(raw.query, 260);
    if (typeof raw.path === 'string' && raw.path.trim()) return collapse(raw.path, 260);
    if (Array.isArray(raw.paths) && raw.paths.length) return collapse(raw.paths.join(', '), 260);
    try { return collapse(JSON.stringify(raw), 260); } catch { return ''; }
  }
  return '';
}

function parseDeepAiItem(row) {
  let payload = {};
  try { payload = JSON.parse(row.payload_json || '{}'); } catch { payload = {}; }
  const type = text(row.type) || text(payload.type) || 'activity';
  const status = text(row.status) || text(payload.status) || '';
  const title = text(payload.title) || text(payload.fileName) || type.replace(/_/g, ' ');
  const detail = summarizeToolInput(payload) || (type === 'file_search' || type === 'web_search' ? collapse(title, 260) : '');
  const output = toolOutputText(payload.output ?? payload.result ?? payload.stdout ?? '', MAX_TOOL_CHARS);
  const fileName = typeof payload.fileName === 'string' ? relativePath(payload.fileName) : '';
  const exitCode = typeof payload.exitCode === 'number' && Number.isFinite(payload.exitCode) ? payload.exitCode : null;
  return {
    id: text(row.turn_item_id, 200),
    type,
    status,
    toolStatus: normalizeToolStatus(status, payload.streaming === true),
    title,
    detail,
    output,
    fileName,
    toolName: text(payload.toolName, 80) || text(payload.title, 120) || '',
    oldStr: typeof payload.oldStr === 'string' ? longText(payload.oldStr, 12000) : '',
    newStr: typeof payload.newStr === 'string' ? longText(payload.newStr, 12000) : '',
    exitCode,
    at: iso(payload.updatedAt || payload.completedAt || payload.startedAt || row.updated_at),
  };
}

function deepAiRunModels(db, threadId) {
  const out = new Map();
  try {
    const rows = db.prepare(`
      SELECT run_id, payload_json
      FROM orchestration_v2_projection_runs
      WHERE thread_id = ? ORDER BY ordinal ASC
    `).all(threadId);
    for (const row of rows) {
      const payload = parsePayload(row.payload_json);
      const selection = payload.modelSelection && typeof payload.modelSelection === 'object' ? payload.modelSelection : null;
      if (!selection) continue;
      const model = deepAiModel(selection.model);
      if (!model.model) continue;
      const options = Array.isArray(selection.options) ? selection.options : [];
      const effort = options[0] ? text(options[0].value, 20) || null : null;
      const entry = { model: model.model, modelName: model.modelName, effort };
      for (const key of [text(row.run_id, 240), text(payload.runId, 240)]) {
        if (key) out.set(key, entry);
      }
    }
  } catch {   }
  return out;
}

function deepAiRunItems(db, threadId) {
  const out = new Map();
  try {
    const rows = db.prepare(`
      SELECT turn_item_id, type, status, updated_at, payload_json
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ? AND type IN ('command_execution', 'dynamic_tool', 'file_search', 'web_search', 'subagent', 'file_change')
      ORDER BY ordinal DESC LIMIT 1200
    `).all(threadId);
    rows.reverse();
    for (const row of rows) {
      const payload = parsePayload(row.payload_json);
      const runId = text(payload.runId, 240);
      if (!runId) continue;
      const list = out.get(runId) || [];
      list.push(parseDeepAiItem(row));
      out.set(runId, list);
    }
  } catch {   }
  return out;
}

function deepAiMessageTool(item) {
  const type = item.type;
  let toolName = text(item.toolName, 80);
  if (type === 'command_execution') toolName = 'terminal';
  else if (type === 'file_search') toolName = 'file_search';
  else if (type === 'web_search') toolName = 'web_search';
  else if (!toolName) toolName = type || 'tool';
  return {
    toolName,
    type,
    inputPreview: item.detail || item.title || '',
    outputPreview: item.output || '',
    status: item.toolStatus || normalizeToolStatus(item.status),
    paths: item.fileName ? [item.fileName] : [],
    ...(item.exitCode !== null && item.exitCode !== undefined ? { exitCode: item.exitCode } : {}),
  };
}

function insertRunMessage(messages, runId, message) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] && messages[index].runId === runId) {
      messages.splice(index + 1, 0, message);
      return;
    }
  }
  messages.push(message);
}

function deepAiThreadRow(db, threadId) {
  try {
    return db.prepare(`
      SELECT thread_id, title, created_at, updated_at, archived_at,
             json_extract(payload_json, '$.modelSelection.model') AS model,
             json_extract(payload_json, '$.modelSelection.options[0].value') AS effort
      FROM orchestration_v2_projection_threads
      WHERE thread_id = ? AND deleted_at IS NULL
    `).get(threadId) || null;
  } catch {
    return null;
  }
}

function deepAiLatestAssistant(db, threadId) {
  try {
    const rows = db.prepare(`
      SELECT message_id, role, payload_json, created_at, updated_at, streaming
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ? AND role = 'assistant'
      ORDER BY created_at DESC LIMIT 6
    `).all(threadId);
    if (!rows.length) return null;
    const parsed = rows.map(parseDeepAiMessage);
    const substantive = parsed.find((message) => message.text && !/run out of turns|message continue to keep going/i.test(message.text));
    return substantive || parsed[0];
  } catch {
    return null;
  }
}

function deepAiChangedFiles(db, threadId) {
  try {
    const rows = db.prepare(`
      SELECT json_extract(payload_json, '$.fileName') AS file, MAX(updated_at) AS at
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ? AND type = 'file_change'
        AND json_extract(payload_json, '$.fileName') IS NOT NULL
      GROUP BY file ORDER BY at DESC LIMIT ${MAX_CHANGED_FILES}
    `).all(threadId);
    return rows.map((row) => relativePath(row.file)).filter(Boolean);
  } catch {
    return [];
  }
}

function deepAiActivity(db, threadId, limit = MAX_ACTIVITY) {
  try {
    const rows = db.prepare(`
      SELECT turn_item_id, type, status, updated_at, payload_json
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ?
      ORDER BY ordinal DESC LIMIT ?
    `).all(threadId, limit);
    return rows.map(parseDeepAiItem).filter((item) => item.type !== 'reasoning');
  } catch {
    return [];
  }
}

function parsePayload(value) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value || '{}'); } catch { return {}; }
}

function pushCounter(map, key, at, maxKey = 160) {
  const clean = collapse(key, maxKey);
  if (!clean) return;
  const index = clean.toLowerCase();
  const existing = map.get(index);
  if (existing) {
    existing.count += 1;
    if (at && (!existing.at || at > existing.at)) existing.at = at;
  } else {
    map.set(index, { value: clean, count: 1, at: at || null });
  }
}

function counterList(map, limit = 8) {
  return Array.from(map.values())
    .sort((a, b) => (Date.parse(b.at || '') || 0) - (Date.parse(a.at || '') || 0) || b.count - a.count)
    .slice(0, limit)
    .map((item) => ({ value: item.value, count: item.count, at: item.at || null }));
}

function deepAiSessionInfo(db, threadId, messages) {
  const info = {
    tokens: null,
    cost: null,
    messages: messages.length,
    messageLimit: MAX_MESSAGES,
    runs: 0,
    turns: 0,
    checkpoints: 0,
    compaction: [],
    compactionCount: 0,
    commands: [],
    commandCount: 0,
    skills: [],
    skillCount: 0,
    tools: [],
    turnLimitReached: false,
    contextWindow: null,
  };
  try {
    const row = db.prepare('SELECT COUNT(*) AS c FROM orchestration_v2_projection_runs WHERE thread_id = ?').get(threadId);
    info.runs = Number(row && row.c) || 0;
  } catch {   }
  const commands = new Map();
  const skills = new Map();
  const tools = new Map();
  let userTurns = 0;
  let commandTotal = 0;
  try {
    const rows = db.prepare(`
      SELECT type, payload_json, updated_at
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ? AND type IN ('command_execution', 'dynamic_tool', 'user_message')
      ORDER BY ordinal DESC
    `).all(threadId);
    for (const row of rows) {
      const payload = parsePayload(row.payload_json);
      const at = iso(payload.completedAt || payload.updatedAt || row.updated_at);
      if (row.type === 'user_message') {
        userTurns += 1;
        continue;
      }
      if (row.type === 'command_execution') {
        const raw = payload.input ?? payload.command ?? '';
        const command = typeof raw === 'string' ? raw : collapse(JSON.stringify(raw || {}), 220);
        if (!command || /^preparing workspace$/i.test(command.trim())) continue;
        commandTotal += 1;
        pushCounter(commands, command, at, 220);
        continue;
      }
      if (row.type === 'dynamic_tool') {
        const toolName = text(payload.toolName, 80) || text(payload.title, 80);
        if (!toolName) continue;
        pushCounter(tools, toolName, at, 80);
        const lower = toolName.toLowerCase();
        if (lower === 'skill' || lower === 'skills' || lower.endsWith('__skill') || lower.startsWith('skill.')) {
          const input = payload.input;
          const rawName = input && typeof input === 'object'
            ? (input.name || input.skill || input.skillName || input.skill_name || '')
            : (typeof input === 'string' ? input : '');
          pushCounter(skills, rawName || text(payload.title, 80) || 'skill', at, 100);
        }
      }
    }
  } catch {   }
  info.turns = userTurns || info.runs;
  info.commands = counterList(commands);
  info.commandCount = commandTotal;
  info.skills = counterList(skills);
  info.skillCount = info.skills.reduce((sum, item) => sum + item.count, 0);
  info.tools = counterList(tools, 12);
  try {
    const checkpoint = db.prepare("SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE thread_id = ? AND type = 'checkpoint'").get(threadId);
    info.checkpoints = Number(checkpoint && checkpoint.c) || 0;
  } catch {   }
  try {
    const handoffs = db.prepare(`
      SELECT strategy, status, updated_at
      FROM orchestration_v2_projection_context_handoffs
      WHERE thread_id = ?
      ORDER BY updated_at DESC LIMIT 20
    `).all(threadId);
    info.compaction = handoffs.map((row) => ({
      strategy: text(row.strategy, 60) || 'handoff',
      status: text(row.status, 40) || 'unknown',
      at: iso(row.updated_at),
    }));
    info.compactionCount = info.compaction.length;
  } catch {   }
  info.turnLimitReached = messages.some((message) => /run out of turns|message continue to keep going/i.test(message.text || ''));
  return info;
}

async function deepAiSummaries() {
  const registry = deepAiRegistry();
  const overrides = readChatOverrides();
  const nowMs = Date.now();
  const rows = await withDeepAiDb((db) => {
    const threads = db.prepare(`
      SELECT thread_id, title, created_at, updated_at, archived_at,
             json_extract(payload_json, '$.modelSelection.model') AS model,
             json_extract(payload_json, '$.modelSelection.options[0].value') AS effort
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL
      ORDER BY updated_at DESC LIMIT ${MAX_CONVERSATIONS}
    `).all();
    const latest = new Map();
    try {
      const latestRows = db.prepare(`
        SELECT thread_id, message_id, role, payload_json, created_at, updated_at, streaming
        FROM (
          SELECT thread_id, message_id, role, payload_json, created_at, updated_at, streaming,
                 ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY created_at DESC) AS rn
          FROM orchestration_v2_projection_messages
          WHERE role = 'assistant'
        ) WHERE rn = 1
      `).all();
      for (const row of latestRows) latest.set(row.thread_id, parseDeepAiMessage(row));
    } catch {   }
    const counts = new Map();
    try {
      const countRows = db.prepare(`
        SELECT thread_id, COUNT(*) AS c FROM orchestration_v2_projection_messages GROUP BY thread_id
      `).all();
      for (const row of countRows) counts.set(row.thread_id, Number(row.c) || 0);
    } catch {   }
    const activity = new Map();
    try {
      const activityRows = db.prepare(`
        SELECT thread_id, turn_item_id, type, status, updated_at, payload_json
        FROM (
          SELECT thread_id, turn_item_id, type, status, updated_at, payload_json,
                 ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY ordinal DESC) AS rn
          FROM orchestration_v2_projection_turn_items
          WHERE type != 'reasoning'
        ) WHERE rn = 1
      `).all();
      for (const row of activityRows) activity.set(row.thread_id, parseDeepAiItem(row));
    } catch {   }
    const files = new Map();
    try {
      const fileRows = db.prepare(`
        SELECT thread_id, json_extract(payload_json, '$.fileName') AS file, MAX(updated_at) AS at
        FROM orchestration_v2_projection_turn_items
        WHERE type = 'file_change' AND json_extract(payload_json, '$.fileName') IS NOT NULL
        GROUP BY thread_id, file ORDER BY at DESC
      `).all();
      for (const row of fileRows) {
        const list = files.get(row.thread_id) || [];
        const name = relativePath(row.file);
        if (name && list.length < MAX_CHANGED_FILES && !list.includes(name)) list.push(name);
        files.set(row.thread_id, list);
      }
    } catch {   }
    const statusInputs = deepAiStatusInputs(db);
    return { threads, latest, counts, activity, files, statusInputs };
  });

  const out = [];
  if (rows) {
    for (const row of rows.threads) {
      const threadId = String(row.thread_id);
      const model = deepAiModel(row.model);
      const latest = rows.latest.get(threadId) || null;
      const statusInput = rows.statusInputs.get(threadId) || {};
      const lastText = latest && latest.text ? collapse(latest.text, 360) : '';
      const override = overrides[chatOverrideKey('deepai', threadId)] || {};
      out.push({
        id: threadId,
        provider: 'deepai',
        providerName: 'DeepAI',
        title: text(override.title, 120) || text(row.title, 120) || 'Untitled DeepAI session',
        model: model.model,
        modelName: model.modelName,
        effort: text(row.effort) || null,
        status: deepAiStatus({
          threadId,
          threadRow: row,
          registry: registry.get(threadId) || null,
          latestMessage: statusInput.latestMessage,
          latestAssistant: statusInput.latestAssistant,
          latestItem: statusInput.latestItem,
          latestRun: statusInput.latestRun || null,
          latestError: statusInput.latestError || null,
          nowMs,
        }),
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at || row.created_at),
        lastMessage: lastText,
        lastMessageAt: latest ? (latest.updatedAt || latest.createdAt) : null,
        messageCount: rows.counts.get(threadId) || 0,
        activity: rows.activity.get(threadId) || null,
        changedFiles: rows.files.get(threadId) || [],
        link: `t3-thread://v1/${threadId}`,
        chatUrl: `t3-thread://v1/${threadId}`,
        source: 'DeepAI Code local state',
      });
    }
  }



  for (const [threadId, registryEntry] of registry) {
    if (out.some((item) => item.id === threadId)) continue;
    const statusInput = (rows && rows.statusInputs.get(threadId)) || {};
    const status = deepAiStatus({
      threadId,
      threadRow: null,
      registry: registryEntry,
      latestMessage: statusInput.latestMessage,
      latestAssistant: statusInput.latestAssistant,
      latestItem: statusInput.latestItem,
      latestRun: statusInput.latestRun || null,
      latestError: statusInput.latestError || null,
      nowMs,
    });
    if (!RUNNING.has(status)) continue;
    out.unshift({
      id: threadId,
      provider: 'deepai',
      providerName: 'DeepAI',
      title: 'DeepAI thread',
      model: 'deepseek-v4.1-flash',
      modelName: DEEPAI_MODEL_LABELS['deepseek-v4.1-flash'],
      effort: 'max',
      status,
      createdAt: null,
      updatedAt: null,
      lastMessage: '',
      lastMessageAt: null,
      error: null,
      messageCount: 0,
      link: `t3-thread://v1/${threadId}`,
      chatUrl: `t3-thread://v1/${threadId}`,
      source: 'DeepAI Code local state',
    });
  }
  out.sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0));
  return out;
}

async function deepAiConversation(id) {
  const registry = deepAiRegistry();
  const data = await withDeepAiDb((db) => {
    const thread = deepAiThreadRow(db, id);
    let messages = [];
    try {
      const rows = db.prepare(`
        SELECT message_id, role, payload_json, created_at, updated_at, streaming
        FROM orchestration_v2_projection_messages
        WHERE thread_id = ?
        ORDER BY created_at DESC LIMIT ${MAX_MESSAGES}
      `).all(id);
      messages = rows.reverse().map(parseDeepAiMessage);
    } catch {   }
    const runModels = deepAiRunModels(db, id);
    const runItems = deepAiRunItems(db, id);
    const statusInput = deepAiStatusInputs(db, [id]).get(id) || {};
    const latestRunId = statusInput.latestRun ? text(statusInput.latestRun.id, 240) : '';
    const latestRunStatus = statusInput.latestRun ? text(statusInput.latestRun.status, 40).toLowerCase() : '';
    messages.forEach((message) => {
      if (message.role !== 'assistant' || !message.runId) return;
      const runModel = runModels.get(message.runId);
      if (runModel) {
        message.model = runModel.model;
        message.modelName = runModel.modelName;
        message.effort = runModel.effort;
      }
    });
    let reasoningByRun = new Map();
    try {
      const reasoningRows = db.prepare(`
        SELECT payload_json, status, updated_at
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ? AND type = 'reasoning'
        ORDER BY ordinal ASC
      `).all(id);
      for (const item of reasoningRows) {
        let payload = {};
        try { payload = JSON.parse(item.payload_json || '{}'); } catch { payload = {}; }
        const runId = text(payload.runId, 200) || 'run';
        const entry = reasoningByRun.get(runId) || { parts: [], active: false, at: null };
        if (typeof payload.text === 'string' && payload.text.trim()) entry.parts.push(payload.text);
        const itemStatus = text(payload.status || item.status).toLowerCase();
        if (payload.streaming === true || RUNNING.has(itemStatus)) entry.active = true;
        entry.at = iso(payload.updatedAt || payload.completedAt || payload.startedAt || item.updated_at) || entry.at;
        reasoningByRun.set(runId, entry);
      }
    } catch {   }
    try {
      const lastAssistantByRun = new Map();
      messages.forEach((message) => {
        if (message.role === 'assistant' && message.runId) lastAssistantByRun.set(message.runId, message);
      });
      const runIds = new Set([...reasoningByRun.keys(), ...runItems.keys()]);
      for (const runId of runIds) {
        const reasoning = reasoningByRun.get(runId) || { parts: [], active: false, at: null };
        const thinking = longText(reasoning.parts.join('\n\n').trim(), 24000);
        const items = runItems.get(runId) || [];
        const tools = items.filter((item) => item.type !== 'file_change').map(deepAiMessageTool);
        const changes = items.filter((item) => item.type === 'file_change' && item.fileName).map((item) => ({
          fileName: item.fileName,
          title: item.title || 'Changed file',
          oldStr: item.oldStr || '',
          newStr: item.newStr || '',
          status: item.toolStatus || 'completed',
          at: item.at || null,
        }));
        const changedFiles = Array.from(new Set(changes.map((change) => change.fileName)));
        const toolActive = tools.some((tool) => tool.status === 'running');
        const active = Boolean(reasoning.active || toolActive);
        if (!thinking && !tools.length && !changes.length) continue;
        const existing = lastAssistantByRun.get(runId);
        if (existing) {
          if (thinking) {
            existing.thinking = thinking;
            existing.thinkingLive = Boolean(reasoning.active);
          }
          if (tools.length) existing.tools = tools;
          if (changes.length) {
            existing.changes = changes;
            existing.changedFiles = changedFiles;
          }
          if (active) existing.streaming = true;
          const runModel = runModels.get(runId);
          if (runModel && !existing.model) {
            existing.model = runModel.model;
            existing.modelName = runModel.modelName;
            existing.effort = runModel.effort;
          }
        } else {
          if (!runId || runId !== latestRunId || !RUNNING.has(latestRunStatus)) continue;
          const runModel = runModels.get(runId);
          const at = (reasoning && reasoning.at) || (items.length ? items[items.length - 1].at : null) || null;
          insertRunMessage(messages, runId, {
            id: thinking ? `reasoning-${runId}` : `activity-${runId}`,
            runId,
            role: 'assistant',
            text: '',
            thinking,
            thinkingLive: Boolean(reasoning.active),
            tools,
            ...(changes.length ? { changes, changedFiles } : {}),
            ...(runModel ? { model: runModel.model, modelName: runModel.modelName, effort: runModel.effort } : {}),
            createdAt: at,
            updatedAt: at,
            streaming: active,
          });
        }
      }
    } catch {   }
    const activityItems = deepAiActivity(db, id);
    const changedFiles = deepAiChangedFiles(db, id);
    const latest = deepAiLatestAssistant(db, id);
    const sessionInfo = deepAiSessionInfo(db, id, messages);
    return { thread, messages, activityItems, changedFiles, latest, statusInput, sessionInfo };
  });
  if (!data) return null;
  const { thread, messages, activityItems, changedFiles, latest, statusInput, sessionInfo } = data;
  if (!thread && !messages.length) return null;
  const model = deepAiModel(thread && thread.model);
  const latestError = statusInput.latestError || null;
  const status = deepAiStatus({
    threadId: id,
    threadRow: thread,
    registry: registry.get(id) || null,
    latestMessage: statusInput.latestMessage,
    latestAssistant: statusInput.latestAssistant,
    latestItem: statusInput.latestItem,
    latestRun: statusInput.latestRun || null,
    latestError,
  });
  const lastMessage = latest && latest.text ? collapse(latest.text, 360) : '';
  const error = status === 'error' && latestError
    ? { title: latestError.title || 'Provider error', message: latestError.message, code: latestError.code || null, retryable: Boolean(latestError.retryable), at: latestError.at || null }
    : null;
  let activeRunId = '';
  if (RUNNING.has(status) && statusInput.latestRun) {
    const latestRunId = text(statusInput.latestRun.id, 240);
    const latestRunStatus = text(statusInput.latestRun.status, 40).toLowerCase();
    if (latestRunId && RUNNING.has(latestRunStatus)) activeRunId = latestRunId;
  }
  messages.forEach((message) => {
    if (!message || message.role !== 'assistant') return;
    if (!activeRunId || message.runId !== activeRunId) {
      message.streaming = false;
      message.thinkingLive = false;
    }
  });
  if (activeRunId) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role === 'assistant' && message.runId === activeRunId) {
        message.streaming = true;
        break;
      }
    }
  }
  const titleOverride = getChatOverride('deepai', id) || {};
  return {
    id,
    provider: 'deepai',
    providerName: 'DeepAI',
    title: text(titleOverride.title, 120) || text(thread && thread.title, 120) || 'Untitled DeepAI session',
    model: model.model,
    modelName: model.modelName,
    effort: text(thread && thread.effort) || null,
    status,
    running: RUNNING.has(status),
    error,
    createdAt: iso(thread && thread.created_at),
    updatedAt: iso((thread && thread.updated_at) || (latest && latest.updatedAt) || (messages.length ? messages[messages.length - 1].createdAt : null)),
    lastMessage,
    lastMessageAt: latest ? (latest.updatedAt || latest.createdAt) : null,
    messageCount: messages.length,
    messages,
    activityItems,
    activity: activityItems[0] || null,
    changedFiles,
    sessionInfo,
    cwd: text(titleOverride.cwd, 500) || PROJECT_CWD,
    link: `t3-thread://v1/${id}`,
    chatUrl: `t3-thread://v1/${id}`,
    source: 'DeepAI Code local state',
  };
}

async function deepAiLiveSnapshots(includeCompleted) {
  const registry = deepAiRegistry();
  const nowMs = Date.now();
  const rows = await withDeepAiDb((db) => {
    const threads = db.prepare(`
      SELECT thread_id, title, created_at, updated_at, archived_at,
             json_extract(payload_json, '$.modelSelection.model') AS model,
             json_extract(payload_json, '$.modelSelection.options[0].value') AS effort
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ${MAX_CONVERSATIONS}
    `).all();
    const statusInputs = deepAiStatusInputs(db, threads.map((row) => String(row.thread_id)));
    const out = [];
    for (const row of threads) {
      const threadId = String(row.thread_id);
      const latest = deepAiLatestAssistant(db, threadId);
      const activityItems = deepAiActivity(db, threadId, 6);
      const changedFiles = deepAiChangedFiles(db, threadId);
      out.push({ row, latest, activityItems, changedFiles, statusInput: statusInputs.get(threadId) || {} });
    }
    return out;
  });
  if (!rows) return [];
  const snapshots = rows.map(({ row, latest, activityItems, changedFiles, statusInput }) => {
    const threadId = String(row.thread_id);
    const model = deepAiModel(row.model);
    const status = deepAiStatus({
      threadId,
      threadRow: row,
      registry: registry.get(threadId) || null,
      latestMessage: statusInput.latestMessage,
      latestAssistant: statusInput.latestAssistant,
      latestItem: statusInput.latestItem,
      latestRun: statusInput.latestRun || null,
      latestError: statusInput.latestError || null,
      nowMs,
    });
    const liveError = statusInput.latestError || null;
    const titleOverride = getChatOverride('deepai', threadId) || {};
    return {
      provider: 'deepai',
      id: threadId,
      threadId,
      conversationId: threadId,
      title: text(titleOverride.title, 120) || text(row.title, 120) || 'DeepAI thread',
      model: model.model,
      modelName: model.modelName,
      effort: text(row.effort) || null,
      status,
      error: status === 'error' && liveError ? { title: liveError.title || 'Provider error', message: liveError.message, code: liveError.code || null, retryable: Boolean(liveError.retryable), at: liveError.at || null } : null,
      updatedAt: iso((latest && (latest.updatedAt || latest.createdAt)) || row.updated_at || row.created_at),
      lastMessage: latest && latest.text ? collapse(latest.text, 360) : '',
      lastMessageAt: latest ? (latest.updatedAt || latest.createdAt) : null,
      activity: activityItems[0] || null,
      changedFiles,
    };
  });
  return includeCompleted ? snapshots : snapshots.filter((snapshot) => RUNNING.has(snapshot.status));
}



const freebuffCache = new Map();

export function freebuffSettings() {
  const settings = readJson(SETTINGS_PATH, {}) || {};
  const models = freebuffCatalogModels();
  let model = typeof settings.freebuffModel === 'string' ? settings.freebuffModel : null;
  const efforts = {};
  if (settings && settings.freebuffReasoningEfforts && typeof settings.freebuffReasoningEfforts === 'object') {
    for (const [key, value] of Object.entries(settings.freebuffReasoningEfforts)) {
      if (typeof value === 'string') efforts[key] = value;
    }
  }
  if (typeof settings.freebuffModelKey === 'string' && settings.freebuffModelKey) {
    const byKey = models.find((item) => item.key === settings.freebuffModelKey);
    if (byKey) model = byKey.id;
  }
  if (settings && settings.freebuffCatalogReasoningEfforts && typeof settings.freebuffCatalogReasoningEfforts === 'object') {
    for (const [key, value] of Object.entries(settings.freebuffCatalogReasoningEfforts)) {
      if (typeof value !== 'string') continue;
      const byKey = models.find((item) => item.key === key);
      if (byKey) efforts[byKey.id] = value;
    }
  }
  return {
    model,
    efforts,
  };
}

export function freebuffRegistry() {
  const parsed = readJson(freebuffAgentsPath(), []);
  return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry === 'object') : [];
}

function freebuffStatus(raw) {
  const value = text(raw).toLowerCase();
  if (!value) return 'completed';
  if (RUNNING.has(value)) return 'running';
  if (TERMINAL.has(value) || value === 'timeout') return value === 'failed' || value === 'error' ? 'error' : 'completed';
  return value;
}

function freebuffRegistryStatus(match, nowMs = Date.now()) {
  const terminalHint = Boolean(match && TERMINAL.has(text(match.status).toLowerCase()));
  const status = conversationTurnStatus({
    latestMessage: null,
    latestAssistant: null,
    latestItem: null,
    registry: match ? match.entry : null,
    terminalHint,
    nowMs,
  });
  if (!RUNNING.has(status) && match && (match.status === 'error' || match.status === 'failed')) return 'error';
  return status;
}

function freebuffChatStatus(chat, match, nowMs = Date.now()) {
  const messages = Array.isArray(chat && chat.messages) ? chat.messages : [];
  let latestAssistant = null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (text(messages[index] && messages[index].role).toLowerCase() === 'assistant') {
      latestAssistant = messages[index];
      break;
    }
  }
  const latestMessage = messages.length ? messages[messages.length - 1] : null;
  const terminalHint = Boolean(match && TERMINAL.has(text(match.status).toLowerCase()));
  const status = conversationTurnStatus({
    latestMessage,
    latestAssistant,
    latestItem: null,
    registry: match ? match.entry : null,
    latestError: chat && chat.error ? chat.error : null,
    terminalHint,


    activityFresh: Boolean(match) && isRecentTimestamp(chat.updatedAt, nowMs, ACTIVE_WINDOW_MS),
    nowMs,
  });


  if (!RUNNING.has(status) && terminalHint && match
      && (match.status === 'error' || match.status === 'failed')
      && (!latestMessage || text(latestMessage.role).toLowerCase() !== 'assistant')) {
    return 'error';
  }
  return status;
}

function toolInputPaths(toolName, input) {
  const paths = new Set();
  const add = (value) => {
    if (typeof value !== 'string') return;
    const clean = value.trim();
    if (!clean || clean.length > 400) return;
    if (/^[a-z]+:\/\//i.test(clean)) return;
    paths.add(relativePath(clean));
  };
  const name = String(toolName || '').toLowerCase();
  const mutating = /(write|edit|patch|create|delete|remove|move|rename|replace|apply|str_replace|multi_edit)/.test(name);
  if (!mutating) return [];
  const walk = (value, key, depth) => {
    if (depth > 4 || value === null || value === undefined) return;
    if (typeof value === 'string') {
      if (/^(path|file|filepath|filename|target|target_file|destination|source|paths)$/i.test(key || '')) add(value);
      const patchMatches = value.matchAll(/\*\*\* (?:Update|Add|Delete|Move to) File:\s*([^\r\n]+)/g);
      for (const match of patchMatches) add(match[1]);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, key, depth + 1);
      return;
    }
    if (typeof value === 'object') {
      for (const [childKey, childValue] of Object.entries(value)) walk(childValue, childKey, depth + 1);
    }
  };
  walk(input, '', 0);
  return Array.from(paths).filter(Boolean);
}

function parseFolderTime(chatId) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2}\.\d+Z)$/.exec(String(chatId || ''));
  if (!match) return NaN;
  return Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}`);
}

function parseFreebuffChat(dir, project, chatId) {
  const files = ['chat-messages.json', 'chat-meta.json', 'chat-title.txt', 'run-state.json', 'log.jsonl'];
  const stats = {};
  let newest = 0;
  for (const name of files) {
    try {
      const stat = fs.statSync(path.join(dir, name));
      stats[name] = { size: stat.size, mtimeMs: stat.mtimeMs };
      if (stat.mtimeMs > newest) newest = stat.mtimeMs;
    } catch {   }
  }
  const messagesFile = path.join(dir, 'chat-messages.json');
  const metaFile = path.join(dir, 'chat-meta.json');
  const titleFile = path.join(dir, 'chat-title.txt');
  const messagesStat = stats['chat-messages.json'];
  const metaStat = stats['chat-meta.json'];
  const titleStat = stats['chat-title.txt'];
  const runStateStat = stats['run-state.json'];
  const cacheKey = `${messagesFile}|${messagesStat ? `${messagesStat.size}:${Math.round(messagesStat.mtimeMs)}` : 'none'}|${metaStat ? `${metaStat.size}:${Math.round(metaStat.mtimeMs)}` : 'none'}|${titleStat ? `${titleStat.size}:${Math.round(titleStat.mtimeMs)}` : 'none'}|${runStateStat ? `${runStateStat.size}:${Math.round(runStateStat.mtimeMs)}` : 'none'}`;
  const cached = freebuffCache.get(dir);
  if (cached && cached.key === cacheKey) return cached.value;

  const rawMessages = messagesStat ? readJson(messagesFile, []) : [];
  const meta = metaStat ? readJson(metaFile, {}) : {};
  const titleRaw = titleStat ? readText(titleFile, 200) : '';
  const runState = runStateStat ? readJson(path.join(dir, 'run-state.json'), null) : null;
  const messages = [];
  const activityItems = [];
  const changedFiles = new Set();
  let firstUserText = '';
  let lastVisible = '';
  let lastVisibleAt = null;
  let lastThinking = '';
  let lastThinkingAt = null;
  let error = null;

  if (Array.isArray(rawMessages)) {
    for (const entry of rawMessages) {
      if (!entry || typeof entry !== 'object') continue;
      const variant = text(entry.variant).toLowerCase();
      const blocks = Array.isArray(entry.blocks) ? entry.blocks : [];
      if (variant === 'error' || entry.error) {
        const message = text(entry.error && typeof entry.error === 'object' ? entry.error.message : entry.error, 800)
          || text(entry.message, 800) || text(entry.content, 800);
        if (message) error = { title: 'Freebuff error', message };
        continue;
      }
      if (variant === 'user') {
        const body = typeof entry.content === 'string' && entry.content.trim()
          ? entry.content
          : blocks.filter((block) => block && block.type === 'text').map((block) => block.content || '').join('\n');
        if (!firstUserText && body.trim()) firstUserText = body.trim();
        if (body.trim()) {
          messages.push({
            id: text(entry.id, 160) || `user-${messages.length}`,
            role: 'user',
            text: longText(body),
            createdAt: null,
            timeLabel: text(entry.timestamp, 40) || null,
            streaming: false,
          });

          error = null;
        }
        continue;
      }
      if (variant !== 'ai') continue;
      const visibleParts = [];
      const thinkingParts = [];
      const tools = [];
      const incomplete = entry.isComplete === false;
      let entryError = false;
      for (const block of blocks) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'text') {
          const content = typeof block.content === 'string' ? block.content : '';
          if (!content.trim()) continue;
          if (text(block.textType).toLowerCase() === 'reasoning') thinkingParts.push(content);
          else visibleParts.push(content);
        } else if (block.type === 'error') {
          const message = text(block.message, 800) || text(block.content, 800) || text(block.error, 800);
          if (message) {
            error = { title: 'Freebuff error', message };
            entryError = true;
          }
        } else if (block.type === 'tool') {
          const toolName = text(block.toolName, 80) || 'tool';
          const input = block.input;
          const inputPreview = toolInputSummary(toolName, input) || collapse(JSON.stringify(input || {}), 260);
          const outputPreview = toolOutputText(block.output, MAX_TOOL_CHARS);
          const status = incomplete && (block.output === undefined || block.output === null) ? 'running' : 'completed';
          const tool = {
            toolName,
            inputPreview,
            outputPreview,
            status,
            paths: toolInputPaths(toolName, input),
          };
          tools.push(tool);
          for (const file of tool.paths) changedFiles.add(file);
          activityItems.push({
            type: 'tool',
            status,
            title: toolName,
            detail: inputPreview,
            output: outputPreview,
            fileName: tool.paths[0] || '',
            at: null,
          });
        }
      }
      const visible = visibleParts.join('\n\n').trim();
      const thinking = thinkingParts.join('\n\n').trim();
      if (!visible && !thinking && !tools.length) {
        const fallback = typeof entry.content === 'string' ? entry.content.trim() : '';
        if (fallback) visibleParts.push(fallback);
      }
      const finalVisible = visibleParts.join('\n\n').trim();

      if (!entryError && (finalVisible || thinking || tools.length)) error = null;
      if (finalVisible) {
        lastVisible = finalVisible;
        lastVisibleAt = newest ? new Date(newest).toISOString() : null;
      }
      if (thinking) {
        lastThinking = thinking;
        lastThinkingAt = newest ? new Date(newest).toISOString() : null;
      }
      if (finalVisible || thinking || tools.length) {
        const messageFiles = Array.from(new Set(tools.flatMap((tool) => tool.paths)));
        messages.push({
          id: text(entry.id, 160) || `ai-${messages.length}`,
          role: 'assistant',
          text: longText(finalVisible),
          thinking: longText(thinking, 24000),
          thinkingLive: incomplete && Boolean(thinking),
          tools: tools.map((tool) => ({
            toolName: tool.toolName,
            inputPreview: tool.inputPreview,
            outputPreview: tool.outputPreview,
            status: tool.status,
            paths: tool.paths,
          })),
          ...(messageFiles.length ? { changedFiles: messageFiles } : {}),
          createdAt: null,
          timeLabel: text(entry.timestamp, 40) || null,
          streaming: incomplete,
        });
      }
    }
  }




  if (!error && runState && runState.output && runState.output.type === 'error') {
    const message = text(runState.output.message, 800);
    const lastMessage = messages.length ? messages[messages.length - 1] : null;
    const replyAfterRunState = Boolean(lastMessage && lastMessage.role === 'assistant' && text(lastMessage.text))
      && Boolean(messagesStat && runStateStat && messagesStat.mtimeMs > runStateStat.mtimeMs);
    if (message && !replyAfterRunState) error = { title: 'Freebuff error', message };
  }
  if (error) error.at = newest ? new Date(newest).toISOString() : null;



  if (!firstUserText && runState) {
    const history = runState && runState.sessionState && runState.sessionState.mainAgentState
      && Array.isArray(runState.sessionState.mainAgentState.messageHistory)
      ? runState.sessionState.mainAgentState.messageHistory : [];
    const firstUser = history.find((entry) => entry && entry.role === 'user' && Array.isArray(entry.content));
    if (firstUser) {
      const body = firstUser.content.filter((part) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text).join('\n').replace(/^\[Pasted Text\]\s*/i, '').trim();
      if (body) {
        firstUserText = body;
        messages.unshift({
          id: `run-state-user-${chatId}`,
          role: 'user',
          text: longText(body),
          createdAt: null,
          timeLabel: null,
          streaming: false,
        });
      }
    }
  }

  const firstPrompt = typeof meta.firstPrompt === 'string' && meta.firstPrompt.trim() && meta.firstPrompt.trim() !== '(empty chat)'
    ? meta.firstPrompt.trim()
    : '';
  const firstLine = firstUserText ? firstUserText.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
  const hasTitle = Boolean(titleRaw.replace(/[\r\n]+/g, ' ').trim());
  const title = titleRaw.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
    || (firstLine ? firstLine.slice(0, 80) : '')
    || (firstPrompt ? firstPrompt.slice(0, 80) : '')
    || `${project} chat ${chatId}`;
  const createdMs = parseFolderTime(chatId);
  const updatedMs = Math.max(newest, Number(meta.messagesMtimeMs) || 0, Number(meta.updatedAt) || 0);
  const value = {
    id: chatId,
    project,
    dir,
    title,
    hasTitle,
    firstPrompt: firstPrompt || firstLine,
    firstUserText: firstUserText.slice(0, 4000),
    createdAt: Number.isFinite(createdMs) ? new Date(createdMs).toISOString() : (newest ? new Date(newest).toISOString() : null),
    updatedAt: updatedMs ? new Date(updatedMs).toISOString() : null,
    messages,
    activityItems: activityItems.slice(-MAX_ACTIVITY).reverse(),
    changedFiles: Array.from(changedFiles).slice(0, MAX_CHANGED_FILES),
    lastMessage: lastVisible ? collapse(lastVisible, 360) : (lastThinking ? collapse(lastThinking, 360) : ''),
    lastMessageAt: lastVisible ? lastVisibleAt : lastThinkingAt,
    hasMessages: messages.length > 0,
    error,
  };
  freebuffCache.set(dir, { key: cacheKey, value });
  return value;
}

export function scanFreebuffChats() {
  const chats = [];
  if (!fs.existsSync(PROJECTS_DIR)) return chats;
  let projects = [];
  try {
    projects = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).slice(0, MAX_CHAT_PROJECTS);
  } catch {
    return chats;
  }
  for (const projectEntry of projects) {
    const project = projectEntry.name;
    const chatsDir = path.join(PROJECTS_DIR, project, 'chats');
    if (!fs.existsSync(chatsDir)) continue;
    let folders = [];
    try {
      folders = fs.readdirSync(chatsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).slice(0, MAX_CHAT_FOLDERS);
    } catch {
      continue;
    }
    for (const folder of folders) {
      const dir = path.join(chatsDir, folder.name);
      const hasSession = ['chat-messages.json', 'chat-meta.json', 'chat-title.txt', 'run-state.json'].some((name) => fs.existsSync(path.join(dir, name)));
      if (!hasSession) continue;
      try {
        chats.push(parseFreebuffChat(dir, project, folder.name));
      } catch {   }
    }
  }
  return chats;
}

export function mapFreebuffAgents(chats, registry, settings) {
  const byChat = new Map();
  const byRegistry = new Map();
  const used = new Set();
  const entries = registry.map((entry, index) => ({
    entry,
    index,
    threadId: text(entry.threadId, 200),
    name: text(entry.title, 160) || text(entry.name, 160) || text(entry.agent, 160) || `Freebuff agent ${index + 1}`,
    task: text(entry.task, 300),
    status: freebuffStatus(entry.status),
    startedMs: Date.parse(entry.startedAt || entry.createdAt || '') || 0,
    model: text(entry.model, 120) || settings.model || 'unknown',
    modelName: text(entry.modelName, 120) || freebuffModelName(text(entry.model, 120)) || settings.model || 'unknown',
    effort: text(entry.effort, 40) || settings.efforts?.[text(entry.model, 120)] || settings.efforts?.[settings.model] || null,
  }));


  for (const chat of chats) {
    const match = entries.find((item) => item.threadId && item.threadId === chat.id);
    if (match) {
      byChat.set(chat.id, match);
      byRegistry.set(match.threadId, chat.id);
      used.add(match.index);
    }
  }

  for (const chat of chats) {
    if (byChat.has(chat.id)) continue;
    const haystack = `${chat.firstPrompt} ${chat.firstUserText} ${chat.title}`.toLowerCase();
    const match = entries.find((item) => {
      if (used.has(item.index)) return false;
      const needles = [item.name, item.task, `Freebuff ${item.name}`].map((value) => value.toLowerCase()).filter((value) => value.length >= 4);
      return needles.some((needle) => haystack.includes(needle));
    });
    if (match) {
      byChat.set(chat.id, match);
      byRegistry.set(match.threadId, chat.id);
      used.add(match.index);
    }
  }



  for (const item of entries) {
    if (used.has(item.index) || !item.startedMs) continue;
    let best = null;
    let bestDelta = Infinity;
    for (const chat of chats) {
      if (byChat.has(chat.id)) continue;
      const created = Date.parse(chat.createdAt || '') || 0;
      if (!created) continue;
      const delta = Math.abs(created - item.startedMs);
      if (delta <= 120000 && delta < bestDelta) { best = chat; bestDelta = delta; }
    }
    if (best) {
      byChat.set(best.id, item);
      byRegistry.set(item.threadId, best.id);
      used.add(item.index);
    }
  }
  return { byChat, byRegistry, entries, used };
}

function freebuffChatSummary(chat, match, settings, override = null) {


  const overrideModel = text(override && override.model, 160);
  const overrideEffort = text(override && override.effort, 20);
  const overrideTitle = text(override && override.title, 120);
  const model = overrideModel || (match ? match.model : (settings.model || 'unknown'));
  const modelName = freebuffModelName(model) || (match ? match.modelName : model);
  const effort = overrideEffort || (match ? match.effort : (settings.efforts?.[model] || null));


  const status = freebuffChatStatus(chat, match);
  const error = status === 'error' && chat.error
    ? { title: chat.error.title || 'Freebuff error', message: chat.error.message, at: chat.error.at || null }
    : null;
  return {
    id: chat.id,
    provider: 'freebuff',
    providerName: 'Freebuff',
    title: overrideTitle || (match && match.name && !chat.hasTitle ? match.name : chat.title),
    model,
    modelName,
    effort,
    status,
    running: RUNNING.has(status),
    error,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
    lastMessage: chat.lastMessage,
    lastMessageAt: chat.lastMessageAt || chat.updatedAt,
    messageCount: chat.messages.length,
    activity: chat.activityItems[0] || null,
    changedFiles: chat.changedFiles,
    link: 'freebuff://open',
    chatUrl: 'freebuff://open',
    source: 'Freebuff CLI local chat',
    registryThreadId: match ? match.threadId : null,
    conversationId: chat.id,
  };
}

function freebuffSummaries() {
  const settings = freebuffSettings();
  const registry = freebuffRegistry();
  const chats = scanFreebuffChats();
  const mapping = mapFreebuffAgents(chats, registry, settings);
  const nowMs = Date.now();
  const overrides = readChatOverrides();
  const out = chats.map((chat) => freebuffChatSummary(
    chat,
    mapping.byChat.get(chat.id) || null,
    settings,
    overrides[chatOverrideKey('freebuff', chat.id)] || null,
  ));


  for (const item of mapping.entries) {
    if (mapping.used.has(item.index) || item.status !== 'running') continue;
    const status = freebuffRegistryStatus(item, nowMs);
    if (status !== 'running') continue;
    const registryOverride = overrides[chatOverrideKey('freebuff', item.threadId || `registry-${item.index}`)] || {};
    out.unshift({
      id: item.threadId || `registry-${item.index}`,
      provider: 'freebuff',
      providerName: 'Freebuff',
      title: text(registryOverride.title, 120) || item.name,
      model: item.model,
      modelName: item.modelName,
      effort: item.effort,
      status,
      running: true,
      error: null,
      createdAt: iso(item.entry.startedAt),
      updatedAt: iso(item.entry.updatedAt || item.entry.startedAt),
      lastMessage: '',
      lastMessageAt: null,
      messageCount: 0,
      activity: null,
      changedFiles: [],
      link: 'freebuff://open',
      chatUrl: 'freebuff://open',
      source: 'Freebuff MCP CLI',
      registryThreadId: item.threadId,
      conversationId: item.threadId,
    });
  }
  out.sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0));
  return out;
}

function freebuffSessionInfo(chat) {
  const commands = new Map();
  const skills = new Map();
  const tools = new Map();
  const messages = Array.isArray(chat && chat.messages) ? chat.messages : [];
  let commandTotal = 0;
  for (const message of messages) {
    const list = Array.isArray(message && message.tools) ? message.tools : [];
    for (const tool of list) {
      const toolName = text(tool && tool.toolName, 80) || 'tool';
      pushCounter(tools, toolName, null, 80);
      const preview = text(tool && tool.inputPreview, 240);
      const lower = toolName.toLowerCase();
      if (lower === 'skill' || lower === 'skills' || lower.endsWith('__skill') || lower.startsWith('skill.')) {
        let name = preview;
        try {
          const parsed = JSON.parse(preview);
          if (parsed && typeof parsed === 'object') name = parsed.name || parsed.skill || parsed.skillName || name;
        } catch {   }
        name = name.replace(/^\{?"?(?:name|skill)"?\s*:?\s*"?/i, '').replace(/["}]+$/, '');
        pushCounter(skills, name || 'skill', null, 100);
      }
      if (/^(bash|shell|terminal|command_execution|exec|run_command)$/i.test(toolName) || /^\$\s/.test(preview)) {
        const command = preview.replace(/^\$\s*/, '');
        if (command) {
          commandTotal += 1;
          pushCounter(commands, command, null, 220);
        }
      }
    }
  }
  const compaction = [];
  try {
    const logPath = path.join(chat.dir, 'log.jsonl');
    const stat = fs.statSync(logPath);
    if (stat.isFile() && stat.size <= 2 * 1024 * 1024) {
      const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        if (!/compaction_summary|Conversation summary completed/i.test(line)) continue;
        let entry = null;
        try { entry = JSON.parse(line); } catch { entry = null; }
        const timestamp = entry && (entry.timestamp || entry.time || entry.at);
        compaction.push({
          strategy: 'compaction_summary',
          status: 'completed',
          at: iso(timestamp || null),
        });
      }
    }
  } catch {   }
  const skillCount = Array.from(skills.values()).reduce((sum, item) => sum + item.count, 0);
  return {
    tokens: null,
    cost: null,
    messages: messages.length,
    messageLimit: MAX_MESSAGES,
    runs: null,
    turns: null,
    checkpoints: 0,
    compaction: compaction.slice(-20).reverse(),
    compactionCount: compaction.length,
    commands: counterList(commands),
    commandCount: commandTotal,
    skills: counterList(skills),
    skillCount,
    tools: counterList(tools, 12),
    turnLimitReached: false,
    contextWindow: null,
  };
}

function cleanFreebuffModelHistory(override) {
  const raw = override && Array.isArray(override.modelHistory) ? override.modelHistory : [];
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const model = text(entry.model, 160);
    if (!model) continue;
    const count = Number(entry.afterAssistantCount);
    out.push({
      model,
      modelName: text(entry.modelName, 160) || freebuffModelName(model) || model,
      effort: text(entry.effort, 20) || null,
      afterAssistantCount: Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0,
      at: iso(entry.at),
    });
  }
  return out.sort((a, b) => a.afterAssistantCount - b.afterAssistantCount || (Date.parse(a.at || '') || 0) - (Date.parse(b.at || '') || 0));
}

function freebuffMessageModel(history, override, assistantIndex, prior = {}, fallback = {}) {
  if (history.length) {
    let chosen = null;
    for (const entry of history) {
      if (entry.afterAssistantCount <= assistantIndex) chosen = entry;
    }
    if (chosen) return chosen;
    const priorModel = text(prior.model, 160);
    if (priorModel && priorModel !== 'unknown') {
      return {
        model: priorModel,
        modelName: text(prior.modelName, 160) || freebuffModelName(priorModel) || priorModel,
        effort: text(prior.effort, 20) || null,
      };
    }
    return { model: '', modelName: '', effort: null };
  }
  const model = text(override && override.model, 160) || text(fallback.model, 160);
  const modelName = freebuffModelName(model) || text(fallback.modelName, 160) || model;
  const effort = text(override && override.effort, 20) || text(fallback.effort, 20) || null;
  return { model, modelName, effort };
}

function freebuffConversation(id) {
  const settings = freebuffSettings();
  const registry = freebuffRegistry();
  const chats = scanFreebuffChats();
  const mapping = mapFreebuffAgents(chats, registry, settings);
  let chat = chats.find((item) => item.id === id) || null;
  let match = chat ? mapping.byChat.get(chat.id) || null : null;
  if (!chat) {
    const item = mapping.entries.find((entry) => entry.threadId === id);
    if (!item) return null;
    const status = RUNNING.has(item.status) ? freebuffRegistryStatus(item) : item.status;
    return {
      id,
      provider: 'freebuff',
      providerName: 'Freebuff',
      title: item.name,
      model: item.model,
      modelName: item.modelName,
      effort: item.effort,
      status,
      running: RUNNING.has(status),
      error: null,
      createdAt: iso(item.entry.startedAt),
      updatedAt: iso(item.entry.updatedAt || item.entry.startedAt),
      lastMessage: '',
      lastMessageAt: null,
      messageCount: 0,
      messages: [],
      activityItems: [],
      activity: null,
      changedFiles: [],
      sessionInfo: freebuffSessionInfo(null),
      cwd: text(item.entry.cwd, 500) || PROJECT_CWD,
      link: 'freebuff://open',
      chatUrl: 'freebuff://open',
      source: 'Freebuff MCP CLI',
      registryThreadId: item.threadId,
      conversationId: id,
    };
  }
  const override = getChatOverride('freebuff', chat.id);
  const summary = freebuffChatSummary(chat, match, settings, override);
  const prior = freebuffChatSummary(chat, match, settings, null);
  const history = cleanFreebuffModelHistory(override);
  const messages = chat.messages.map((message) => ({ ...message }));


  if (messages.length && summary.running && override) {
    summary.model = override.model || summary.model;
    summary.modelName = freebuffModelName(summary.model) || summary.modelName;
    summary.effort = override.effort || summary.effort;
  }
  let assistantIndex = 0;
  messages.forEach((message) => {
    if (message.role !== 'assistant') return;
    const model = freebuffMessageModel(history, override, assistantIndex, prior, {
      model: summary.model,
      modelName: summary.modelName,
      effort: summary.effort,
    });
    if (model.model) {
      message.model = model.model;
      message.modelName = model.modelName || freebuffModelName(model.model) || model.model;
      message.effort = model.effort || null;
    }
    assistantIndex += 1;
  });
  return {
    ...summary,
    messages,
    activityItems: chat.activityItems,
    sessionInfo: freebuffSessionInfo(chat),
    cwd: text(override && override.cwd, 500) || PROJECT_CWD,
  };
}

function freebuffLiveSnapshots(includeCompleted) {
  const settings = freebuffSettings();
  const registry = freebuffRegistry();
  const chats = scanFreebuffChats();
  const mapping = mapFreebuffAgents(chats, registry, settings);
  const overrides = readChatOverrides();
  const out = [];
  for (const chat of chats) {
    const match = mapping.byChat.get(chat.id) || null;
    const summary = freebuffChatSummary(chat, match, settings, overrides[chatOverrideKey('freebuff', chat.id)] || null);
    if (!includeCompleted && !summary.running) continue;
    out.push({
      provider: 'freebuff',
      id: summary.id,
      threadId: summary.id,
      conversationId: summary.id,
      registryThreadId: summary.registryThreadId,
      title: summary.title,
      model: summary.model,
      modelName: summary.modelName,
      effort: summary.effort,
      status: summary.status,
      error: summary.error || null,
      updatedAt: summary.updatedAt,
      lastMessage: summary.lastMessage,
      lastMessageAt: summary.lastMessageAt,
      activity: summary.activity,
      changedFiles: summary.changedFiles,
    });
  }
  const nowMs = Date.now();
  for (const item of mapping.entries) {
    if (mapping.used.has(item.index)) continue;
    const status = RUNNING.has(item.status) ? freebuffRegistryStatus(item, nowMs) : item.status;
    if (!includeCompleted && status !== 'running') continue;
    out.push({
      provider: 'freebuff',
      id: item.threadId || `registry-${item.index}`,
      threadId: item.threadId || `registry-${item.index}`,
      conversationId: item.threadId || `registry-${item.index}`,
      registryThreadId: item.threadId,
      title: text((overrides[chatOverrideKey('freebuff', item.threadId || `registry-${item.index}`)] || {}).title, 120) || item.name,
      model: item.model,
      modelName: item.modelName,
      effort: item.effort,
      status,
      error: null,
      updatedAt: iso(item.entry.updatedAt || item.entry.startedAt),
      lastMessage: '',
      lastMessageAt: null,
      activity: null,
      changedFiles: [],
    });
  }
  return out;
}



function writeDataJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

function chatOverrideKey(provider, id) {
  return `${provider}:${id}`;
}

function readChatOverrides() {
  const raw = readJson(CHAT_OVERRIDES_PATH, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

function getChatOverride(provider, id) {
  const entry = readChatOverrides()[chatOverrideKey(provider, id)];
  return entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
}

function setChatOverride(provider, id, patch) {
  const all = readChatOverrides();
  const key = chatOverrideKey(provider, id);
  const existing = all[key] && typeof all[key] === 'object' ? all[key] : {};
  all[key] = { ...existing, ...patch, updatedAt: new Date().toISOString() };
  writeDataJson(CHAT_OVERRIDES_PATH, all);
}

const CUSTOM_CHAT_ABORTS = new Map();
const CUSTOM_CHAT_TIMEOUT_MS = 180000;
const CUSTOM_ATTACHMENT_TEXT_LIMIT = 16000;
const CUSTOM_ATTACHMENT_TOTAL_LIMIT = 48000;
const CUSTOM_TEXT_FILE_PATTERN = /\.(txt|md|markdown|json|jsonl|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|c|cpp|h|hpp|cs|css|scss|html|htm|xml|svg|csv|tsv|log|yaml|yml|toml|ini|cfg|conf|ps1|sh|bat|cmd|sql)$/i;
const CUSTOM_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_CUSTOM_IMAGE_BYTES = 5 * 1024 * 1024;

function readCustomChatStore() {
  const raw = readJson(CUSTOM_CHATS_PATH, {});
  const chats = raw && typeof raw === 'object' && !Array.isArray(raw) && raw.chats && typeof raw.chats === 'object' && !Array.isArray(raw.chats) ? raw.chats : {};
  return { version: 1, chats };
}

function writeCustomChatStore(store) {
  writeDataJson(CUSTOM_CHATS_PATH, { version: 1, chats: store && store.chats ? store.chats : {} });
}

function customChatKey(provider, id) {
  return `${text(provider, 80).toLowerCase()}:${text(id, 240)}`;
}

function readCustomChat(provider, id) {
  const chat = readCustomChatStore().chats[customChatKey(provider, id)];
  return chat && typeof chat === 'object' && !Array.isArray(chat) ? chat : null;
}

function writeCustomChat(provider, chat) {
  const store = readCustomChatStore();
  store.chats[customChatKey(provider, chat.id)] = chat;
  writeCustomChatStore(store);
}

function updateCustomChat(provider, id, mutator) {
  const store = readCustomChatStore();
  const key = customChatKey(provider, id);
  const chat = store.chats[key];
  if (!chat || typeof chat !== 'object' || Array.isArray(chat)) return null;
  mutator(chat);
  store.chats[key] = chat;
  writeCustomChatStore(store);
  return chat;
}

function customChatRunning(chat) {
  if (!chat || !chat.running) return false;
  const stamp = Date.parse(chat.updatedAt || chat.createdAt || '');
  return Number.isFinite(stamp) && Date.now() - stamp <= CUSTOM_CHAT_TIMEOUT_MS + 60000;
}

function publicAttachment(file) {
  return { id: file.id, name: file.name, size: file.size, mime: file.mime };
}

function customImageMime(mime) {
  const value = text(mime, 80).toLowerCase();
  if (value === 'image/jpg' || value === 'image/pjpeg') return 'image/jpeg';
  return CUSTOM_IMAGE_MIMES.has(value) ? value : '';
}

function customImageIncluded(file) {
  if (!file) return false;
  const mime = customImageMime(file.mime);
  const size = Number(file.size);
  return Boolean(mime) && Number.isFinite(size) && size > 0 && size <= MAX_CUSTOM_IMAGE_BYTES;
}

function customMessageImages(message) {
  const attachments = Array.isArray(message && message.attachments) ? message.attachments.slice(0, MAX_ATTACHMENTS_PER_MESSAGE) : [];
  const images = [];
  for (const file of attachments) {
    if (!file || typeof file !== 'object') continue;
    const mime = customImageMime(file.mime);
    if (!mime) continue;
    const size = Number(file.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_CUSTOM_IMAGE_BYTES) continue;
    const id = text(file.id, 240);
    if (!id || id.includes('..') || id.includes('/') || id.includes('\\') || path.basename(id) !== id) continue;
    try {
      const target = path.join(ATTACHMENTS_DIR, id);
      const info = fs.statSync(target);
      if (!info.isFile() || info.size <= 0 || info.size > MAX_CUSTOM_IMAGE_BYTES) continue;
      const data = fs.readFileSync(target).toString('base64');
      if (!data) continue;
      images.push({ mime, data, dataUrl: `data:${mime};base64,${data}` });
    } catch { /* skip an unreadable image */ }
  }
  return images;
}

function customHistoryImages(entry) {
  if (!entry || entry.role === 'assistant' || !Array.isArray(entry.images)) return [];
  const images = [];
  for (const image of entry.images) {
    const mime = customImageMime(image && image.mime);
    const data = image && typeof image.data === 'string' ? image.data : '';
    if (!mime || !data) continue;
    images.push({ mime, data, dataUrl: `data:${mime};base64,${data}` });
  }
  return images;
}

function customAttachmentPrompt(message, files) {
  if (!files.length) return message;
  let extra = '';
  let budget = CUSTOM_ATTACHMENT_TOTAL_LIMIT;
  const skipped = [];
  for (const file of files) {
    if (customImageIncluded(file)) continue;
    const readable = /^text\//i.test(file.mime) || /(?:json|xml|javascript|yaml|csv)/i.test(file.mime) || CUSTOM_TEXT_FILE_PATTERN.test(file.name);
    if (!readable || budget <= 0 || file.size > 256 * 1024) { skipped.push(file.name); continue; }
    let content = '';
    try { content = fs.readFileSync(file.path, 'utf8'); } catch { skipped.push(file.name); continue; }
    if (!content || content.includes('\u0000')) { skipped.push(file.name); continue; }
    const clipped = content.slice(0, Math.min(CUSTOM_ATTACHMENT_TEXT_LIMIT, budget));
    budget -= clipped.length;
    extra += `\n\n--- Attached file: ${file.name} ---\n${clipped}${content.length > clipped.length ? '\n[truncated]' : ''}`;
  }
  if (skipped.length) extra += `\n\n[Attached files not included because this API provider accepts text and common images (PNG, JPG, GIF, WebP) up to 5 MB: ${skipped.join(', ')}]`;
  return `${message}${extra}`;
}

function customMessageView(message) {
  return {
    id: message.id || '',
    role: message.role === 'user' ? 'user' : 'assistant',
    text: typeof message.text === 'string' ? message.text : '',
    createdAt: iso(message.createdAt) || new Date().toISOString(),
    streaming: Boolean(message.streaming),
    thinkingLive: false,
    thinking: '',
    tools: [],
    changes: [],
    changedFiles: [],
    error: message.error || null,
    model: message.model || '',
    modelName: message.modelName || '',
    effort: message.effort || '',
    attachments: Array.isArray(message.attachments) ? message.attachments : [],
  };
}

function customChatView(custom, chat, withMessages) {
  const id = text(chat.id, 240);
  const override = getChatOverride(custom.id, id) || {};
  const messages = Array.isArray(chat.messages) ? chat.messages.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) : [];
  const model = text(override.model || chat.model, 160);
  const modelName = text(override.modelName || chat.modelName, 160) || model;
  const title = text(override.title || chat.title, 160) || 'New chat';
  let lastMessage = '';
  let lastMessageAt = null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const entry = messages[index];
    const summary = text(entry.text, 200);
    if (summary) {
      lastMessage = summary;
      lastMessageAt = iso(entry.createdAt);
      break;
    }
  }
  const running = customChatRunning(chat);
  const updatedAt = iso(chat.updatedAt) || iso(chat.createdAt);
  const createdAt = iso(chat.createdAt) || updatedAt;
  const view = {
    id,
    provider: custom.id,
    providerName: custom.name,
    title,
    model,
    modelName,
    effort: text(override.effort || chat.effort || '', 20),
    status: running ? 'running' : 'completed',
    running,
    error: null,
    createdAt,
    updatedAt: updatedAt || createdAt,
    lastMessage,
    lastMessageAt,
    messageCount: messages.length,
    activity: null,
    activityItems: [],
    changedFiles: [],
    link: null,
    chatUrl: null,
    cwd: chat.cwd || PROJECT_CWD,
    source: `${custom.name} API`,
  };
  if (withMessages) {
    view.messages = messages.map(customMessageView);
    view.sessionInfo = null;
  }
  return view;
}

async function customModelName(custom, model) {
  const id = text(model, 160);
  const info = await getCustomProviderModels(custom).catch(() => ({ models: [] }));
  const found = (info.models || []).find((item) => item.id === id);
  return text(found && found.label, 160) || id;
}

function customApiErrorDetail(payload, rawText) {
  let detail = '';
  if (payload && typeof payload === 'object') {
    const error = payload.error;
    if (typeof error === 'string') detail = error;
    else if (error && typeof error === 'object') detail = error.message || error.code || error.type || '';
    if (!detail) detail = payload.message || payload.detail || '';
  }
  if (!detail && typeof rawText === 'string' && rawText && !/^\s*</.test(rawText)) detail = rawText;
  return text(String(detail || ''), 400);
}

function customAssistantText(content) {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      if (typeof part.text === 'string') return part.text;
      if (typeof part.content === 'string') return part.content;
      return '';
    }).filter(Boolean).join('').trim();
  }
  return '';
}

function customOpenAiChatUrl(baseUrl) {
  const base = baseUrl.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(base)) return base;
  if (/\/v1$/i.test(base)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

function customAnthropicMessagesUrl(baseUrl) {
  const base = baseUrl.replace(/\/+$/, '');
  if (/\/messages$/i.test(base)) return base;
  if (/\/v1$/i.test(base)) return `${base}/messages`;
  return `${base}/v1/messages`;
}

async function callCustomProvider(custom, model, history, signal) {
  const baseUrl = text(custom.baseUrl, 400).replace(/\/+$/, '');
  if (!baseUrl) throw new Error('Add a base URL for this provider in Settings.');
  const protocol = custom.protocol === 'anthropic' ? 'anthropic' : 'openai';
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let endpoint = '';
  let body = null;
  if (protocol === 'anthropic') {
    endpoint = customAnthropicMessagesUrl(baseUrl);
    if (custom.apiKey) headers['x-api-key'] = custom.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    const messages = [];
    for (const entry of history) {
      const content = String(entry.content || '').trim();
      const images = customHistoryImages(entry);
      if (!content && !images.length) continue;
      const role = entry.role === 'assistant' ? 'assistant' : 'user';
      const imageBlocks = images.map((image) => ({ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.data } }));
      const textBlock = content ? { type: 'text', text: content } : null;
      const previous = messages.length ? messages[messages.length - 1] : null;
      if (previous && previous.role === role) {
        const existing = Array.isArray(previous.content) ? previous.content : [{ type: 'text', text: previous.content }];
        if (imageBlocks.length || Array.isArray(previous.content)) {
          previous.content = existing.concat(imageBlocks, textBlock ? [textBlock] : []);
        } else if (content) {
          previous.content += '\n\n' + content;
        }
      } else {
        messages.push({ role, content: imageBlocks.length ? imageBlocks.concat(textBlock ? [textBlock] : []) : content });
      }
    }
    if (messages.length && messages[0].role !== 'user') messages.shift();
    body = { model, max_tokens: 4096, messages };
  } else {
    endpoint = customOpenAiChatUrl(baseUrl);
    if (custom.apiKey) headers.Authorization = `Bearer ${custom.apiKey}`;
    const messages = history.map((entry) => {
      const role = entry.role === 'assistant' ? 'assistant' : 'user';
      const content = String(entry.content || '');
      const images = customHistoryImages(entry);
      if (!images.length) return { role, content };
      const parts = [];
      if (content.trim()) parts.push({ type: 'text', text: content });
      for (const image of images) parts.push({ type: 'image_url', image_url: { url: image.dataUrl } });
      return { role, content: parts };
    }).filter((entry) => Array.isArray(entry.content) ? entry.content.length > 0 : entry.content.trim());
    body = { model, messages, stream: false };
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'follow',
    signal,
  });
  const raw = await response.text().catch(() => '');
  let payload = null;
  if (raw) { try { payload = JSON.parse(raw); } catch { payload = null; } }
  if (!response.ok) {
    const detail = customApiErrorDetail(payload, raw);
    throw new Error(`Provider returned HTTP ${response.status}${detail ? ': ' + detail : ''}`);
  }
  if (payload && payload.error) {
    const detail = customApiErrorDetail(payload, raw);
    throw new Error(detail || 'The provider returned an error.');
  }
  let reply = '';
  if (protocol === 'anthropic') {
    reply = customAssistantText(payload && payload.content);
  } else {
    const choice = payload && Array.isArray(payload.choices) ? payload.choices[0] : null;
    const message = choice && choice.message ? choice.message : null;
    reply = customAssistantText(message && message.content);
    if (!reply && choice && typeof choice.text === 'string') reply = choice.text.trim();
  }
  if (!reply) throw new Error('The provider returned an empty reply.');
  return reply;
}

function scheduleCustomChatResponse(custom, chatId, assistantId) {
  const key = customChatKey(custom.id, chatId);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    try { controller.abort(); } catch {   }
  }, CUSTOM_CHAT_TIMEOUT_MS);
  timer.unref?.();
  CUSTOM_CHAT_ABORTS.set(key, { controller, assistantId });
  const run = async () => {
    const chat = readCustomChat(custom.id, chatId);
    if (!chat) throw new Error('Chat not found.');
    const messages = Array.isArray(chat.messages) ? chat.messages : [];
    const assistantIndex = messages.findIndex((item) => item && item.id === assistantId);
    const prior = messages.slice(0, assistantIndex >= 0 ? assistantIndex : messages.length);
    const history = prior
      .filter((item) => item && (item.role === 'user' || item.role === 'assistant') && !item.error && !item.streaming)
      .map((item) => {
        const isAssistant = item.role === 'assistant';
        return {
          role: isAssistant ? 'assistant' : 'user',
          content: longText(String(isAssistant ? (item.text || '') : (item.apiText || item.text || '')), MAX_MESSAGE_CHARS),
          images: isAssistant ? [] : customMessageImages(item),
        };
      })
      .filter((item) => item.content.trim() || item.images.length);
    const override = getChatOverride(custom.id, chatId) || {};
    const model = text(override.model || chat.model, 160);
    return callCustomProvider(custom, model, history, controller.signal);
  };
  run().then((reply) => {
    updateCustomChat(custom.id, chatId, (chat) => {
      const message = Array.isArray(chat.messages) ? chat.messages.find((item) => item && item.id === assistantId) : null;
      if (message) {
        message.text = longText(reply, MAX_MESSAGE_CHARS);
        message.streaming = false;
        message.error = null;
      }
      chat.running = false;
      chat.updatedAt = new Date().toISOString();
    });
  }).catch((error) => {
    const stopped = error && (error.name === 'AbortError' || error.code === 'ABORT_ERR');
    const reason = stopped ? 'Request stopped.' : (text(error && error.message, 400) || 'The provider request failed.');
    updateCustomChat(custom.id, chatId, (chat) => {
      const message = Array.isArray(chat.messages) ? chat.messages.find((item) => item && item.id === assistantId) : null;
      if (message) {
        message.text = '';
        message.streaming = false;
        message.error = reason;
      }
      chat.running = false;
      chat.updatedAt = new Date().toISOString();
    });
  }).finally(() => {
    clearTimeout(timer);
    const active = CUSTOM_CHAT_ABORTS.get(key);
    if (active && active.controller === controller) CUSTOM_CHAT_ABORTS.delete(key);
    notifyConversationChange();
  });
}

async function customChatSummaries() {
  const store = readCustomChatStore();
  const entries = Object.values(store.chats).filter((chat) => chat && typeof chat === 'object' && text(chat.id, 240) && text(chat.provider, 80));
  if (!entries.length) return [];
  const customMap = new Map();
  const out = [];
  for (const chat of entries) {
    const provider = text(chat.provider, 80).toLowerCase();
    if (!customMap.has(provider)) customMap.set(provider, await getCustomProvider(provider).catch(() => null));
    const custom = customMap.get(provider);
    if (custom) out.push(customChatView(custom, chat, false));
  }
  return out;
}

async function customConversation(provider, id) {
  const custom = await getCustomProvider(provider);
  if (!custom) return null;
  const chat = readCustomChat(provider, id);
  if (!chat || text(chat.provider, 80).toLowerCase() !== custom.id) return null;
  return customChatView(custom, chat, true);
}

async function sendCustomChat(custom, id, message, files) {
  const chat = readCustomChat(custom.id, id);
  if (!chat || text(chat.provider, 80).toLowerCase() !== custom.id) throw new Error('Chat not found.');
  if (customChatRunning(chat)) throw new Error('Wait for the current reply to finish.');
  const prompt = customAttachmentPrompt(message, files);
  const now = new Date().toISOString();
  const override = getChatOverride(custom.id, id) || {};
  const model = text(override.model || chat.model, 160);
  const modelName = text(override.modelName || chat.modelName, 160) || model;
  const assistantId = `a-${randomBytes(6).toString('hex')}`;
  updateCustomChat(custom.id, id, (record) => {
    if (!Array.isArray(record.messages)) record.messages = [];
    record.messages.push({
      id: `u-${randomBytes(6).toString('hex')}`,
      role: 'user',
      text: message,
      apiText: prompt,
      attachments: files.map(publicAttachment),
      createdAt: now,
      streaming: false,
    });
    record.messages.push({
      id: assistantId,
      role: 'assistant',
      text: '',
      model,
      modelName,
      createdAt: now,
      streaming: true,
    });
    if (record.messages.length > MAX_MESSAGES) record.messages = record.messages.slice(-MAX_MESSAGES);
    record.running = true;
    record.updatedAt = now;
  });
  scheduleCustomChatResponse(custom, id, assistantId);
  return { ok: true, provider: custom.id, threadId: id, model, modelName, status: 'running', message: 'Message sent.' };
}

async function interruptCustomChat(custom, id) {
  const chat = readCustomChat(custom.id, id);
  if (!chat) throw new Error('Chat not found.');
  const active = CUSTOM_CHAT_ABORTS.get(customChatKey(custom.id, id));
  if (active) {
    try { active.controller.abort(); } catch {   }
    return { ok: true, provider: custom.id, threadId: id, interrupted: true, status: 'interrupted', message: 'Request stopped.' };
  }
  if (chat.running) {
    updateCustomChat(custom.id, id, (record) => {
      record.running = false;
      record.updatedAt = new Date().toISOString();
      const last = Array.isArray(record.messages) ? record.messages[record.messages.length - 1] : null;
      if (last && last.role === 'assistant' && last.streaming) {
        last.streaming = false;
        last.error = 'Request stopped.';
      }
    });
    notifyConversationChange();
  }
  return { ok: true, provider: custom.id, threadId: id, interrupted: true, status: 'interrupted', message: 'Request stopped.' };
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === 'EPERM');
  }
}

function readActiveOpencodeRuns() {
  const raw = readJson(OPENCODE_RUNS_PATH, {});
  const out = {};
  const now = Date.now();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [sessionId, run] of Object.entries(raw)) {
    if (!run || typeof run !== 'object') continue;
    if (!SAFE_SESSION_ID.test(sessionId)) continue;
    const startedMs = Date.parse(run.startedAt || '');
    if (!startedMs || now - startedMs > 24 * 60 * 60 * 1000) continue;
    if (!processAlive(Number(run.pid))) continue;
    out[sessionId] = run;
  }
  return out;
}

function normalizeOpencodeModel(raw) {
  let value = typeof raw === 'string' ? raw.trim() : '';
  let variant = null;
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object') {
        value = String(parsed.id || parsed.model || parsed.modelID || '');
        const provider = String(parsed.providerID || parsed.provider || 'opencode');
        if (value && !value.includes('/')) value = `${provider}/${value}`;
        if (typeof parsed.variant === 'string' && parsed.variant) variant = parsed.variant;
      }
    } catch {   }
  }
  if (value && !value.includes('/')) value = `opencode/${value}`;
  return { model: value, variant };
}

function opencodeModelName(model) {
  const id = text(model, 160);
  if (OPENCODE_MODEL_LABELS[id]) return OPENCODE_MODEL_LABELS[id];
  const tail = id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id;
  return tail.split('-').filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') || 'OpenCode model';
}

function opencodeMessageModel(data) {
  if (!data || typeof data !== 'object') return null;
  let providerId = text(data.providerID, 80);
  let modelId = text(data.modelID, 160);
  let variant = text(data.variant, 40);
  if (data.model && typeof data.model === 'object') {
    providerId = providerId || text(data.model.providerID, 80);
    modelId = modelId || text(data.model.modelID || data.model.id, 160);
    variant = variant || text(data.model.variant, 40);
  } else if (typeof data.model === 'string' && data.model.trim()) {
    const parsed = normalizeOpencodeModel(data.model);
    modelId = modelId || parsed.model;
    variant = variant || parsed.variant || '';
    if (parsed.model.startsWith('opencode/')) providerId = providerId || 'opencode';
  }
  if (!modelId) return null;
  let full = modelId;
  if (!full.includes('/')) full = 'opencode/' + full;
  return { model: full, modelName: opencodeModelName(full), effort: variant || null };
}

function isSafeOpencodeModel(model) {
  return SAFE_MODEL_ID.test(model) && model.startsWith('opencode/');
}

function generateOpencodeSessionId() {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = randomBytes(26);
  let id = 'ses_';
  for (let index = 0; index < 26; index += 1) id += alphabet[bytes[index] % alphabet.length];
  return id;
}

function withOpencodeDb(fn) {
  if (!fs.existsSync(OPENCODE_DB)) return null;
  let db = null;
  try {
    db = new DatabaseSync(OPENCODE_DB, { readOnly: true });
    try { db.exec('PRAGMA query_only = ON'); } catch {   }
    return fn(db);
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch {   }
  }
}

function opencodeSessionRow(db, id) {
  try {
    return db.prepare(`
      SELECT id, title, directory, model, cost, tokens_input, tokens_output, tokens_reasoning,
             tokens_cache_read, tokens_cache_write, time_created, time_updated, time_compacting
      FROM session WHERE id = ? AND parent_id IS NULL
    `).get(id) || null;
  } catch {
    return null;
  }
}

async function startOpencodeRun(options = {}) {
  const sessionId = text(options.sessionId, 120);
  const message = typeof options.message === 'string' ? options.message.trim() : '';
  const model = text(options.model, 160);
  const effort = text(options.effort, 20) || 'max';
  const title = text(options.title, 90) || 'Harbor chat';
  const cwd = resolveChatCwd(options.cwd);
  if (!SAFE_SESSION_ID.test(sessionId)) throw new Error('Invalid OpenCode session id.');
  if (!isSafeOpencodeModel(model)) throw new Error('Choose a valid OpenCode model.');
  if (!OPENCODE_EFFORTS.includes(effort)) throw new Error('OpenCode effort must be low, high, or max.');
  if (!message) throw new Error('Write a message first.');
  if (message.length > 8000) throw new Error('Message is too long (8000 characters max).');
  if (!fs.existsSync(OPENCODE_EXE)) throw new Error('OpenCode CLI was not found on this computer.');

  const args = ['run', '--session', sessionId, '--model', `${model}#${effort}`, '--auto'];
  if (options.newSession) args.push('--title', title);
  args.push(message);
  fs.mkdirSync(OPENCODE_RUNS_LOG_DIR, { recursive: true });
  const logFile = path.join(OPENCODE_RUNS_LOG_DIR, `${sessionId}.log`);
  let fd = null;
  try { fd = fs.openSync(logFile, 'a'); } catch { fd = null; }
  const child = spawn(OPENCODE_EXE, args, {
    cwd,
    windowsHide: true,
    detached: true,
    stdio: ['ignore', fd === null ? 'ignore' : fd, fd === null ? 'ignore' : fd],
    env: { ...process.env },
  });
  if (fd !== null) { try { fs.closeSync(fd); } catch {   } }
  let spawnError = null;
  child.on('error', (error) => { spawnError = error; });
  try { child.unref(); } catch {   }
  if (!child.pid) {
    await sleep(80);
    throw new Error(spawnError ? `OpenCode did not start: ${spawnError.message}` : 'OpenCode did not start.');
  }
  try {
    const existing = getChatOverride('opencode', sessionId) || {};
    const nextOverride = { ...existing, model, effort, cwd };
    if (!existing.title && title) nextOverride.title = title;
    setChatOverride('opencode', sessionId, nextOverride);
  } catch {   }
  const active = readActiveOpencodeRuns();
  active[sessionId] = {
    sessionId,
    pid: child.pid,
    model,
    effort,
    title,
    cwd,
    startedAt: new Date().toISOString(),
    logFile,
  };
  writeDataJson(OPENCODE_RUNS_PATH, active);
  return { ok: true, sessionId, pid: child.pid, model, effort, title };
}

export { startOpencodeRun };

function opencodeEmptySessionInfo(messages) {
  return {
    tokens: null,
    cost: null,
    messages: messages.length,
    messageLimit: MAX_MESSAGES,
    runs: 0,
    turns: 0,
    checkpoints: 0,
    compaction: [],
    compactionCount: 0,
    commands: [],
    commandCount: 0,
    skills: [],
    skillCount: 0,
    tools: [],
    turnLimitReached: false,
    contextWindow: null,
  };
}

function opencodeErrorMessage(error) {
  if (!error || typeof error !== 'object') return null;
  const name = text(error.name, 80);
  const data = error.data && typeof error.data === 'object' ? error.data : {};
  const message = text(data.message, 600) || text(data.error, 600) || text(error.message, 600) || text(error.error, 600);
  if (!message && !name) return null;
  if (/abort/i.test(name) && (!message || /^aborted$/i.test(message))) {
    return { title: 'Stopped', message: 'The response was stopped.' };
  }
  const title = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim() || 'OpenCode error';
  return { title, message: message || 'The provider returned an error.' };
}

function opencodeConversationData(db, id, active = false) {
  const row = opencodeSessionRow(db, id);
  if (!row) return null;
  const messages = [];
  const activityItems = [];
  const changedFiles = new Set();
  const commands = new Map();
  const skills = new Map();
  const tools = new Map();
  const compaction = [];
  let commandTotal = 0;
  const partsByMessage = new Map();
  try {
    const rows = db.prepare(`
      SELECT message_id, data, time_created, time_updated
      FROM part WHERE session_id = ? ORDER BY time_created ASC
    `).all(id);
    for (const part of rows) {
      const data = parsePayload(part.data);
      if (!data || typeof data !== 'object') continue;
      const type = text(data.type, 40).toLowerCase();
      if (type.includes('compact')) {
        compaction.push({
          strategy: text(data.type, 60) || 'compaction',
          status: text(data.state && data.state.status, 40) || 'completed',
          at: iso(part.time_created),
        });
        continue;
      }
      const list = partsByMessage.get(part.message_id) || [];
      list.push({ data, createdAt: part.time_created, updatedAt: part.time_updated });
      partsByMessage.set(part.message_id, list);
    }
  } catch {   }
  let messageRows = [];
  try {
    messageRows = db.prepare(`
      SELECT id, data, time_created, time_updated
      FROM message WHERE session_id = ? ORDER BY time_created ASC
    `).all(id);
  } catch { messageRows = []; }
  for (let messageIndex = 0; messageIndex < messageRows.length; messageIndex += 1) {
    const rowMessage = messageRows[messageIndex];
    const data = parsePayload(rowMessage.data) || {};
    const role = text(data.role, 20).toLowerCase() === 'user' ? 'user' : 'assistant';
    const parts = partsByMessage.get(rowMessage.id) || [];
    const visible = [];
    const thinking = [];
    const messageTools = [];
    const messageModel = role === 'assistant' ? opencodeMessageModel(data) : null;
    let messageAt = iso(rowMessage.time_created || data.time && data.time.created);
    for (const part of parts) {
      const partData = part.data;
      const type = text(partData.type, 40).toLowerCase();
      if (type === 'text') {
        const body = typeof partData.text === 'string' ? partData.text : '';
        if (body.trim()) visible.push(body);
      } else if (type === 'reasoning') {
        const body = typeof partData.text === 'string' ? partData.text : '';
        if (body.trim()) thinking.push(body);
      } else if (type === 'tool') {
        const toolName = text(partData.tool, 80) || 'tool';
        const state = partData.state && typeof partData.state === 'object' ? partData.state : {};
        const input = state.input;
        const inputPreview = toolInputSummary(toolName, input) || collapse(JSON.stringify(input ?? {}), 260);
        const rawOutput = state.output ?? state.result ?? '';
        const outputPreview = toolOutputText(rawOutput, MAX_TOOL_CHARS);
        const status = normalizeToolStatus(state.status, false);
        const paths = toolInputPaths(toolName, input);
        for (const file of paths) changedFiles.add(file);
        const at = iso(state.time && (state.time.end || state.time.start)) || iso(part.updatedAt || part.createdAt) || messageAt;
        messageTools.push({ toolName, inputPreview, outputPreview, status, paths });
        activityItems.push({ type: 'tool', status, title: toolName, detail: inputPreview, output: outputPreview, fileName: paths[0] || '', at });
        pushCounter(tools, toolName, at, 80);
        const lower = toolName.toLowerCase();
        if (lower === 'skill' || lower === 'skills' || lower.endsWith('__skill') || lower.startsWith('skill.')) {
          const rawName = input && typeof input === 'object' ? (input.name || input.skill || input.skillName || '') : '';
          pushCounter(skills, rawName || 'skill', at, 100);
        }
        if (lower === 'bash' || lower === 'shell' || lower === 'terminal') {
          const command = input && typeof input === 'object' ? String(input.command || '') : String(input || '');
          if (command.trim()) {
            commandTotal += 1;
            pushCounter(commands, command, at, 220);
          }
        }
      }
    }
    if (role === 'user') {
      const textBody = visible.join('\n\n').trim();
      if (textBody) messages.push({ id: text(rowMessage.id, 160), role: 'user', text: longText(textBody), createdAt: messageAt, updatedAt: iso(rowMessage.time_updated), streaming: false });
      continue;
    }
    const textBody = visible.join('\n\n').trim();
    const thinkingBody = thinking.join('\n\n').trim();
    const messageError = opencodeErrorMessage(data.error);
    const isLast = messageIndex === messageRows.length - 1;
    const runningTool = messageTools.some((tool) => tool.status === 'running');
    const streaming = (Boolean(active) && !messageError && isLast && !(data.time && data.time.completed)) || runningTool;
    if (!textBody && !thinkingBody && !messageTools.length && !messageError) continue;
    const messageFiles = Array.from(new Set(messageTools.flatMap((tool) => tool.paths)));
    messages.push({
      id: text(rowMessage.id, 160),
      role: 'assistant',
      text: longText(textBody),
      thinking: longText(thinkingBody, 24000),
      tools: messageTools,
      ...(messageFiles.length ? { changedFiles: messageFiles } : {}),
      ...(messageModel ? { model: messageModel.model, modelName: messageModel.modelName, effort: messageModel.effort } : {}),
      createdAt: messageAt,
      updatedAt: iso(rowMessage.time_updated),
      streaming,
      thinkingLive: streaming && Boolean(thinkingBody),
      ...(messageError ? { error: messageError } : {}),
    });
  }
  const tokens = {
    input: Number(row.tokens_input) || 0,
    output: Number(row.tokens_output) || 0,
    reasoning: Number(row.tokens_reasoning) || 0,
    cacheRead: Number(row.tokens_cache_read) || 0,
    cacheWrite: Number(row.tokens_cache_write) || 0,
  };
  const total = tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite;
  const lastMessage = messages.length ? messages[messages.length - 1] : null;
  const error = lastMessage && lastMessage.role === 'assistant' && lastMessage.error ? lastMessage.error : null;
  return {
    row,
    error,
    messages,
    activityItems: activityItems.slice(-MAX_ACTIVITY).reverse(),
    changedFiles: Array.from(changedFiles).slice(0, MAX_CHANGED_FILES),
    sessionInfo: {
      ...opencodeEmptySessionInfo(messages),
      tokens: total > 0 ? { ...tokens, total } : null,
      cost: typeof row.cost === 'number' ? row.cost : (Number(row.cost) || null),
      runs: messages.filter((message) => message.role === 'assistant').length,
      turns: messages.filter((message) => message.role === 'user').length,
      compaction: row.time_compacting ? [{ strategy: 'compaction', status: 'running', at: iso(row.time_compacting) }, ...compaction] : compaction,
      compactionCount: compaction.length + (row.time_compacting ? 1 : 0),
      commands: counterList(commands),
      commandCount: commandTotal,
      skills: counterList(skills),
      skillCount: Array.from(skills.values()).reduce((sum, item) => sum + item.count, 0),
      tools: counterList(tools, 12),
    },
  };
}

function opencodeConversation(id) {
  const active = readActiveOpencodeRuns();
  const run = active[id] || null;
  const override = getChatOverride('opencode', id) || {};
  const data = withOpencodeDb((db) => opencodeConversationData(db, id, Boolean(run)));
  if (!data) {
    if (!run) return null;
    const model = text(run.model, 160) || text(override.model, 160);
    return {
      id,
      provider: 'opencode',
      providerName: 'OpenCode',
      title: text(override.title, 120) || text(run.title, 120) || 'New OpenCode chat',
      model,
      modelName: opencodeModelName(model),
      effort: text(run.effort, 20) || text(override.effort, 20) || null,
      status: 'running',
      running: true,
      error: null,
      createdAt: iso(run.startedAt),
      updatedAt: iso(run.startedAt),
      lastMessage: '',
      lastMessageAt: null,
      messageCount: 0,
      messages: [],
      activityItems: [],
      activity: null,
      changedFiles: [],
      sessionInfo: opencodeEmptySessionInfo([]),
      cwd: run.cwd || PROJECT_CWD,
      link: null,
      chatUrl: null,
      source: 'OpenCode CLI',
    };
  }
  const fromRow = normalizeOpencodeModel(data.row.model);
  const model = text(override.model, 160) || fromRow.model;
  const effort = text(override.effort, 20) || fromRow.variant || null;
  const error = data.error || null;
  const running = Boolean(run) && !error;
  const updatedMs = Math.max(Number(data.row.time_updated) || 0, running ? Date.parse(run.startedAt) || 0 : 0, Date.parse(override.updatedAt || '') || 0);
  const last = data.messages.length ? data.messages[data.messages.length - 1] : null;
  return {
    id,
    provider: 'opencode',
    providerName: 'OpenCode',
    title: text(override.title, 120) || text(data.row.title, 120) || 'Untitled OpenCode session',
    model,
    modelName: opencodeModelName(model),
    effort,
    status: error ? 'error' : (running ? 'running' : 'completed'),
    running,
    error,
    createdAt: iso(Number(data.row.time_created) || null),
    updatedAt: updatedMs ? new Date(updatedMs).toISOString() : null,
    lastMessage: last ? collapse(last.text || (last.thinking || ''), 360) : '',
    lastMessageAt: last ? (last.updatedAt || last.createdAt) : null,
    messageCount: data.messages.length,
    messages: data.messages,
    activityItems: data.activityItems,
    activity: data.activityItems[0] || null,
    changedFiles: data.changedFiles,
    sessionInfo: data.sessionInfo,
    cwd: data.row.directory || PROJECT_CWD,
    link: null,
    chatUrl: null,
    source: 'OpenCode CLI local state',
  };
}

function opencodeSummaries() {
  const active = readActiveOpencodeRuns();
  const out = [];
  withOpencodeDb((db) => {
    let rows = [];
    try {
      rows = db.prepare(`
        SELECT id, title, directory, model, time_created, time_updated
        FROM session WHERE parent_id IS NULL
        ORDER BY time_updated DESC LIMIT 50
      `).all();
    } catch { rows = []; }
    for (const row of rows) {
      const id = String(row.id);
      const override = getChatOverride('opencode', id) || {};
      const run = active[id] || null;
      let lastError = null;
      try {
        const lastRow = db.prepare(`
          SELECT data FROM message WHERE session_id = ? ORDER BY time_created DESC LIMIT 1
        `).get(id);
        const lastData = lastRow ? parsePayload(lastRow.data) : null;
        if (lastData && typeof lastData === 'object' && text(lastData.role, 20).toLowerCase() !== 'user') {
          lastError = opencodeErrorMessage(lastData.error);
        }
      } catch {   }
      const fromRow = normalizeOpencodeModel(row.model);
      const model = text(override.model, 160) || fromRow.model;
      const effort = text(override.effort, 20) || fromRow.variant || null;
      const updatedMs = Math.max(Number(row.time_updated) || 0, run ? Date.parse(run.startedAt) || 0 : 0);
      out.push({
        id,
        provider: 'opencode',
        providerName: 'OpenCode',
        title: text(override.title, 120) || text(row.title, 120) || 'Untitled OpenCode session',
        model,
        modelName: opencodeModelName(model),
        effort,
        status: lastError ? 'error' : (run ? 'running' : 'completed'),
        error: lastError,
        createdAt: iso(Number(row.time_created) || null),
        updatedAt: updatedMs ? new Date(updatedMs).toISOString() : null,
        lastMessage: '',
        lastMessageAt: null,
        messageCount: 0,
        activity: null,
        changedFiles: [],
        link: null,
        chatUrl: null,
        source: 'OpenCode CLI local state',
      });
    }
    return true;
  });
  const known = new Set(out.map((item) => item.id));
  for (const [sessionId, run] of Object.entries(active)) {
    if (known.has(sessionId)) continue;
    const override = getChatOverride('opencode', sessionId) || {};
    const model = text(run.model, 160) || text(override.model, 160);
    out.unshift({
      id: sessionId,
      provider: 'opencode',
      providerName: 'OpenCode',
      title: text(override.title, 120) || text(run.title, 120) || 'New OpenCode chat',
      model,
      modelName: opencodeModelName(model),
      effort: text(run.effort, 20) || text(override.effort, 20) || null,
      status: 'running',
      createdAt: iso(run.startedAt),
      updatedAt: iso(run.startedAt),
      lastMessage: '',
      lastMessageAt: null,
      messageCount: 0,
      activity: null,
      changedFiles: [],
      link: null,
      chatUrl: null,
      source: 'OpenCode CLI',
    });
  }
  return out;
}

function resolveChatCwd(value) {
  const raw = typeof value === 'string' && value.trim() ? path.resolve(value.trim()) : PROJECT_CWD;
  let stat = null;
  try { stat = fs.statSync(raw); } catch { stat = null; }
  if (!stat || !stat.isDirectory()) throw new Error('Working folder does not exist.');
  return raw;
}

function requireDeepAiHelper() {
  if (!fs.existsSync(deepaiHelperPath())) {
    throw new Error('DeepAI helper was not found on this computer. Set HARBOR_DEEPAI_HELPER to the deepai-swarm.mjs helper.');
  }
}

async function callDeepAiHelper(args, timeoutMs, timeoutMessage) {
  requireDeepAiHelper();
  const result = await runProcess(process.execPath, [deepaiHelperPath(), ...args], { timeoutMs, timeoutMessage });
  const parsed = parseJsonOutput(result.stdout);
  if (!parsed || parsed.ok !== true) {
    const detail = (parsed && (parsed.error || parsed.message)) || collapse(result.stderr || result.stdout, 260) || `DeepAI helper exited ${result.code}`;
    throw new Error(detail);
  }
  return parsed;
}

let conversationChangeHook = null;
const deepAiTitleJobs = new Map();

export function setConversationChangeHook(hook) {
  conversationChangeHook = typeof hook === 'function' ? hook : null;
}

function notifyConversationChange() {
  try {
    if (conversationChangeHook) conversationChangeHook();
  } catch {   }
}

function deepAiMcpBase() {
  const runtime = readJson(deepaiRuntimePath(), null);
  if (!runtime || typeof runtime !== 'object') return '';
  let base = typeof runtime.origin === 'string' ? runtime.origin.trim().replace(/\/+$/, '') : '';
  if (!base && runtime.host && runtime.port) base = `http://${runtime.host}:${runtime.port}`;
  if (!base) return '';
  try {
    const url = new URL(base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)) return '';
    return base;
  } catch {
    return '';
  }
}

function parseDeepAiRpcMessage(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return null;
  const dataLines = raw.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).filter(Boolean);
  const candidates = dataLines.length ? dataLines : [raw];
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    try {
      const message = JSON.parse(candidates[index]);
      if (message && (message.result !== undefined || message.error !== undefined)) return message;
    } catch {   }
  }
  return null;
}

async function callDeepAiMcpTool(tool, args, timeoutMs = 15000) {
  const base = deepAiMcpBase();
  if (!base) throw new Error('DeepAI local server address is unavailable.');
  const auth = readJson(deepaiAuthPath(), null);
  if (!auth || typeof auth.token !== 'string' || !auth.token) throw new Error('DeepAI MCP token is unavailable.');
  if (auth.base && String(auth.base).replace(/\/+$/, '') !== base) throw new Error('DeepAI MCP token does not match the local server.');
  if (Number.isFinite(Number(auth.expiresAt)) && Number(auth.expiresAt) <= Date.now() + 5000) throw new Error('DeepAI MCP token expired.');
  const headers = {
    authorization: 'Bearer ' + auth.token,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
  };
  const init = await fetch(base + '/mcp', {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Harbor', version: '1.0' } } }),
  });
  await init.text();
  if (!init.ok) throw new Error('DeepAI MCP initialize failed (' + init.status + ').');
  const sessionId = init.headers.get('mcp-session-id');
  if (sessionId) headers['mcp-session-id'] = sessionId;
  try {
    await fetch(base + '/mcp', {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
  } catch {   }
  const response = await fetch(base + '/mcp', {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }),
  });
  const responseText = await response.text();
  if (!response.ok) throw new Error('DeepAI MCP ' + tool + ' failed (' + response.status + ').');
  const message = parseDeepAiRpcMessage(responseText);
  if (!message) throw new Error('DeepAI MCP ' + tool + ' returned an unreadable response.');
  if (message.error) throw new Error('DeepAI MCP ' + tool + ' error: ' + (message.error.message || 'Unknown error'));
  const result = message.result || {};
  if (result.isError) {
    const detail = (result.content || []).filter((item) => item && item.type === 'text').map((item) => item.text).join('\n');
    throw new Error('DeepAI MCP ' + tool + ' failed: ' + (detail || 'Unknown error'));
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  const textParts = (result.content || []).filter((item) => item && item.type === 'text' && typeof item.text === 'string').map((item) => item.text);
  if (textParts.length) {
    try { return JSON.parse(textParts.join('\n')); } catch { return { text: textParts.join('\n') }; }
  }
  return result;
}

async function regenerateDeepAiTitle(threadId) {
  const id = text(threadId, 240);
  if (!id) return '';
  const result = await callDeepAiMcpTool('deepai_thread_update', { action: 'regenerate_title', threadId: id }, 20000);
  if (!result || typeof result !== 'object') return '';
  const candidates = [
    result.title,
    result.thread && result.thread.title,
    result.titleRegeneration && result.titleRegeneration.title,
  ];
  for (const candidate of candidates) {
    const clean = text(candidate, 160);
    if (clean) return clean;
  }
  return '';
}

function scheduleDeepAiTitleRegeneration(threadId) {
  const id = text(threadId, 240);
  if (!id || deepAiTitleJobs.has(id)) return Promise.resolve('');
  const job = regenerateDeepAiTitle(id).then((title) => {
    if (title) notifyConversationChange();
    return title;
  }).catch(() => '').finally(() => {
    deepAiTitleJobs.delete(id);
  });
  deepAiTitleJobs.set(id, job);
  return job;
}



export async function listConversations() {
  const [deepai, freebuff, custom] = await Promise.all([
    deepAiSummaries().catch(() => []),
    Promise.resolve().then(freebuffSummaries).catch(() => []),
    customChatSummaries().catch(() => []),
  ]);
  const opencode = opencodeSummaries();
  const conversations = deepai.concat(freebuff, opencode, custom).sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0));
  return {
    generatedAt: new Date().toISOString(),
    conversations,
    counts: {
      total: conversations.length,
      deepai: deepai.length,
      freebuff: freebuff.length,
      opencode: opencode.length,
      custom: custom.length,
      running: conversations.filter((item) => RUNNING.has(item.status)).length,
    },
  };
}

export async function renameConversation(provider, id, titleValue) {
  const key = text(provider, 40).toLowerCase();
  const threadId = text(id, 240);
  const title = text(titleValue, 120);
  const builtin = ['deepai', 'freebuff', 'opencode'].includes(key);
  const custom = builtin ? null : (key.indexOf('custom-') === 0 ? await getCustomProvider(key).catch(() => null) : null);
  if (!builtin && !custom) {
    throw new Error('Only DeepAI, Freebuff, OpenCode and custom provider chats can be renamed.');
  }
  if (!threadId) throw new Error('A conversation id is required.');
  if (!title) throw new Error('Write a title first.');
  const existing = await getConversation(key, threadId);
  if (!existing) throw new Error('Chat not found.');
  const prior = getChatOverride(key, threadId) || {};
  setChatOverride(key, threadId, { ...prior, title });
  return { ok: true, provider: key, threadId, title };
}

export async function getConversation(provider, id) {
  const key = text(provider).toLowerCase();
  const threadId = text(id, 240);
  if (!threadId) return null;
  if (key === 'deepai') return deepAiConversation(threadId);
  if (key === 'freebuff') return freebuffConversation(threadId);
  if (key === 'opencode') return opencodeConversation(threadId);
  if (key.indexOf('custom-') === 0) return customConversation(key, threadId);
  return null;
}

export async function getLiveSnapshot(options = {}) {
  const includeCompleted = Boolean(options.includeCompleted);
  const [deepai, freebuff] = await Promise.all([
    deepAiLiveSnapshots(includeCompleted).catch(() => []),
    Promise.resolve().then(() => freebuffLiveSnapshots(includeCompleted)).catch(() => []),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    agents: deepai.concat(freebuff),
  };
}

function runProcess(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: ROOT,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(options.env || {}) },
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {   }
      reject(new Error(options.timeoutMessage || 'The local agent helper timed out.'));
    }, options.timeoutMs || 60000);
    timeout.unref?.();
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; if (stdout.length > 2 * 1024 * 1024) stdout = stdout.slice(-1024 * 1024); });
    child.stderr.on('data', (chunk) => { stderr += chunk; if (stderr.length > 200000) stderr = stderr.slice(-100000); });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ code, stdout, stderr });
    });
    if (options.input !== undefined) {
      child.stdin.end(options.input);
    } else {
      child.stdin.end();
    }
  });
}

function parseJsonOutput(stdout) {
  const raw = String(stdout || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch {   }
  const start = raw.lastIndexOf('\n{');
  if (start >= 0) {
    try { return JSON.parse(raw.slice(start + 1)); } catch {   }
  }
  const first = raw.indexOf('{');
  if (first >= 0) {
    try { return JSON.parse(raw.slice(first)); } catch {   }
  }
  return null;
}

async function sendDeepAi(threadId, message) {
  requireDeepAiHelper();
  const result = await runProcess(process.execPath, [deepaiHelperPath(), 'send', '--thread', threadId, '--prompt', message], {
    timeoutMs: 60000,
    timeoutMessage: 'DeepAI did not accept the message in time.',
  });
  const parsed = parseJsonOutput(result.stdout);
  if (!parsed || parsed.ok !== true) {
    const detail = (parsed && (parsed.error || parsed.message)) || collapse(result.stderr || result.stdout, 240) || `DeepAI helper exited ${result.code}`;
    throw new Error(detail);
  }
  return {
    ok: true,
    provider: 'deepai',
    threadId,
    runId: parsed.result?.runId || parsed.result?.id || null,
    status: parsed.result?.status || 'running',
    message: 'Message sent to DeepAI.',
  };
}




function runFreebuffHelper(script, payload, options = {}) {
  if (!fs.existsSync(script)) return Promise.reject(new Error('Freebuff bridge helper is missing.'));
  const bridge = freebuffBridgePath();
  const cli = freebuffCliPath();
  if (!fs.existsSync(bridge)) {
    return Promise.reject(new Error('Freebuff MCP bridge was not found. Install it in Settings, run npm install -g freebuff-mcp@latest, or set HARBOR_FREEBUFF_BRIDGE.'));
  }
  if (!fs.existsSync(cli)) {
    return Promise.reject(new Error('Freebuff CLI was not found. Install Freebuff or set HARBOR_FREEBUFF_CLI.'));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], {
      cwd: ROOT,
      windowsHide: true,
      detached: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...process.env,
        HARBOR_FREEBUFF_BRIDGE: bridge,
        HARBOR_FREEBUFF_CLI: cli,
        HARBOR_FREEBUFF_ROOT: PROJECT_CWD,
        HARBOR_MANICODE_DIR: MANICODE_DIR,
      },
    });
    let buffer = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { child.stdout.destroy(); } catch {   }
      try { child.unref(); } catch {   }
      fn(value);
    };
    const timeout = setTimeout(() => {
      try { child.kill(); } catch {   }
      finish(reject, new Error(options.timeoutMessage || 'Freebuff did not answer in time.'));
    }, options.timeoutMs || 45000);
    timeout.unref?.();
    child.on('error', (error) => finish(reject, error));
    child.on('exit', (code) => {
      if (!settled) finish(reject, new Error(`Freebuff helper exited ${code}.`));
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      const line = buffer.slice(0, newline).trim();
      let parsed = null;
      try { parsed = JSON.parse(line); } catch {   }
      if (!parsed) return;
      if (parsed.ok === true) finish(resolve, parsed);
      else finish(reject, new Error(parsed.error || 'Freebuff rejected the request.'));
    });
    child.stdin.end(JSON.stringify(payload));
  });
}




async function sendFreebuff(threadId, message) {
  const override = getChatOverride('freebuff', threadId) || {};
  let model = text(override.model, 160);
  let effort = text(override.effort, 20);
  if (!model) {
    const info = freebuffSummaries().find((item) => item.id === threadId);
    if (info) {
      model = text(info.model, 160);
      if (!effort) effort = text(info.effort, 20);
    }
  }
  const resolved = model ? resolveFreebuffModel(model) : null;
  if (model && (!resolved || !resolved.ok || !resolved.model.key)) {
    throw new Error('This Freebuff chat uses a model that is no longer in the catalog. Pick a current Freebuff model, then send again.');
  }
  const modelKey = resolved && resolved.ok ? resolved.model.key : '';
  const fixedEffort = Boolean(resolved && resolved.ok && resolved.model.fixedEffort);
  const parsed = await runFreebuffHelper(FREEBUFF_SEND_SCRIPT, {
    threadId,
    text: message,
    ...(model ? { model } : {}),
    ...(modelKey ? { modelKey } : {}),
    ...(effort ? { effort } : {}),
    ...(fixedEffort ? { fixedEffort: true } : {}),
  }, {
    timeoutMs: 90000,
    timeoutMessage: 'Freebuff did not accept the message in time.',
  });
  return {
    ok: true,
    provider: 'freebuff',
    threadId,
    turnId: parsed.turnId || null,
    state: parsed.state || 'running',
    model: text(parsed.model, 160) || model || null,
    modelKey: text(parsed.modelKey, 80) || modelKey || null,
    effort: text(parsed.effort, 20) || effort || null,
    modelVerification: text(parsed.modelVerification, 20) || 'none',
    message: 'Message sent to Freebuff.',
  };
}





async function createFreebuffChat({ cwd, message, model, modelKey, effort, fixedEffort }) {
  const parsed = await runFreebuffHelper(FREEBUFF_NEW_SCRIPT, {
    cwd,
    text: message,
    model,
    ...(modelKey ? { modelKey } : {}),
    effort,
    ...(fixedEffort ? { fixedEffort: true } : {}),
  }, {
    timeoutMs: 150000,
    timeoutMessage: 'Freebuff did not start the chat in time.',
  });
  const threadId = text(parsed.threadId, 240);
  if (!threadId) throw new Error('Freebuff started the chat but returned no conversation id.');
  return {
    threadId,
    sessionId: text(parsed.sessionId, 240) || null,
    turnId: text(parsed.turnId, 240) || null,
    state: text(parsed.state, 40) || 'running',
    modelKey: text(parsed.modelKey, 80) || modelKey || null,
    modelVerification: text(parsed.modelVerification, 20) || 'none',
  };
}

async function sendOpencode(id, message) {
  if (!SAFE_SESSION_ID.test(id)) throw new Error('OpenCode session id is not valid.');
  const override = getChatOverride('opencode', id) || {};
  let model = text(override.model, 160);
  let effort = text(override.effort, 20) || null;
  let title = text(override.title, 120);
  if (!model) {
    const row = withOpencodeDb((db) => opencodeSessionRow(db, id));
    if (!row) throw new Error('OpenCode session not found.');
    const parsed = normalizeOpencodeModel(row.model);
    model = parsed.model;
    effort = effort || parsed.variant || null;
    title = title || text(row.title, 120) || 'Harbor chat';
  }
  const cwd = override.cwd || PROJECT_CWD;
  await startOpencodeRun({ sessionId: id, message, model, effort: effort || 'high', title, cwd, newSession: false });
  return {
    ok: true,
    provider: 'opencode',
    threadId: id,
    status: 'running',
    message: 'Message sent to OpenCode.',
  };
}

function stopProcessTree(pid) {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => resolve(false));
      killer.on('exit', (code) => resolve(code === 0));
      return;
    }
    try {
      process.kill(pid, 'SIGTERM');
      resolve(true);
    } catch {
      resolve(false);
    }
  });
}

async function interruptOpencode(id) {
  const run = readActiveOpencodeRuns()[id];
  if (!run) throw new Error('This OpenCode chat is not running right now.');
  const pid = Number(run.pid);
  await stopProcessTree(pid);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!processAlive(pid)) break;
    await sleep(100);
  }
  if (processAlive(pid)) throw new Error('OpenCode did not stop in time.');
  const raw = readJson(OPENCODE_RUNS_PATH, {});
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.prototype.hasOwnProperty.call(raw, id)) {
    delete raw[id];
    try { writeDataJson(OPENCODE_RUNS_PATH, raw); } catch {   }
  }
  return {
    ok: true,
    provider: 'opencode',
    threadId: id,
    interrupted: true,
    status: 'interrupted',
    message: 'OpenCode run interrupted.',
  };
}

async function interruptDeepAi(threadId) {
  requireDeepAiHelper();
  const result = await runProcess(process.execPath, [deepaiHelperPath(), 'stop', '--thread', threadId, '--reason', 'Stopped from Harbor'], {
    timeoutMs: 45000,
    timeoutMessage: 'DeepAI did not stop the run in time.',
  });
  const parsed = parseJsonOutput(result.stdout);
  if (!parsed || parsed.ok !== true) {
    const failed = parsed && Array.isArray(parsed.results) ? parsed.results.find((entry) => entry && entry.ok === false) : null;
    const detail = (failed && failed.error) || (parsed && (parsed.error || parsed.message)) || collapse(result.stderr || result.stdout, 240) || `DeepAI helper exited ${result.code}`;
    throw new Error(detail);
  }
  return {
    ok: true,
    provider: 'deepai',
    threadId,
    interrupted: true,
    status: 'interrupted',
    message: 'DeepAI run interrupted.',
  };
}

export async function interruptChatMessage(provider, threadId) {
  const key = text(provider).toLowerCase();
  const id = text(threadId, 240);
  const builtin = key === 'deepai' || key === 'freebuff' || key === 'opencode';
  const custom = builtin ? null : (key.indexOf('custom-') === 0 ? await getCustomProvider(key).catch(() => null) : null);
  if (!builtin && !custom) throw new Error('Only DeepAI, OpenCode, Freebuff and custom provider chats can be interrupted.');
  if (!id) throw new Error('A conversation id is required.');
  if (custom) return interruptCustomChat(custom, id);
  if (key === 'deepai') return interruptDeepAi(id);
  if (key === 'opencode') {
    if (!SAFE_SESSION_ID.test(id)) throw new Error('OpenCode session id is not valid.');
    return interruptOpencode(id);
  }
  throw new Error('Freebuff chats cannot be interrupted from Harbor yet.');
}

export async function sendChatMessage(provider, threadId, message, attachments) {
  const key = text(provider).toLowerCase();
  const id = text(threadId, 240);
  const builtin = key === 'deepai' || key === 'freebuff' || key === 'opencode';
  const custom = builtin ? null : (key.indexOf('custom-') === 0 ? await getCustomProvider(key).catch(() => null) : null);
  if (!builtin && !custom) throw new Error('Only DeepAI, OpenCode, Freebuff and custom provider chats can receive messages.');
  if (!id) throw new Error('A conversation id is required.');
  const files = resolveChatAttachments(attachments);
  const rawBody = typeof message === 'string' ? message.trim() : '';
  const body = rawBody || (files.length ? 'Please review the attached files.' : '');
  if (!body) throw new Error('Write a message first.');
  if (body.length > 8000) throw new Error('Message is too long (8000 characters max).');
  if (custom) return sendCustomChat(custom, id, body, files);
  const prompt = withAttachmentNote(body, files);
  if (key === 'deepai') return sendDeepAi(id, prompt);
  if (key === 'opencode') return sendOpencode(id, prompt);
  return sendFreebuff(id, prompt);
}

export async function configureChatModel(provider, threadId, model, effort) {
  const key = text(provider).toLowerCase();
  const id = text(threadId, 240);
  const modelValue = text(model, 160);
  const effortValue = text(effort, 20) || 'max';
  if (!id) throw new Error('A conversation id is required.');
  const modelCheck = key.indexOf('custom-') === 0 ? SAFE_CUSTOM_MODEL_ID : SAFE_MODEL_ID;
  if (!modelValue || !modelCheck.test(modelValue)) throw new Error('Choose a valid model.');
  if (key.indexOf('custom-') === 0) {
    const custom = await getCustomProvider(key).catch(() => null);
    if (!custom) throw new Error('Provider not found.');
    const chat = readCustomChat(key, id);
    if (!chat) throw new Error('Chat not found.');
    const modelName = await customModelName(custom, modelValue);
    updateCustomChat(key, id, (record) => {
      record.model = modelValue;
      record.modelName = modelName;
      record.updatedAt = new Date().toISOString();
    });
    const prior = getChatOverride(key, id) || {};
    setChatOverride(key, id, { ...prior, model: modelValue, modelName });
    return {
      ok: true,
      provider: key,
      threadId: id,
      model: modelValue,
      modelName,
      effort: '',
      appliedTo: 'next-message',
      message: 'Model updated for the next message.',
    };
  }
  if (key === 'deepai') {
    const cleanModel = modelValue.startsWith('deepai/') ? modelValue.slice('deepai/'.length) : modelValue;
    if (!SAFE_MODEL_ID.test(cleanModel)) throw new Error('Choose a valid DeepAI model.');
    if (!EFFORT_VALUES.includes(effortValue)) throw new Error('DeepAI effort must be one of: ' + EFFORT_VALUES.join(', ') + '.');
    const parsed = await callDeepAiHelper([
      'configure', '--thread', id, '--model', cleanModel, '--effort', effortValue,
    ], 45000, 'DeepAI did not switch the model in time.');
    return {
      ok: true,
      provider: 'deepai',
      threadId: id,
      model: cleanModel,
      modelName: deepAiModelLabel(cleanModel) || cleanModel,
      effort: effortValue,
      message: 'Model updated.',
    };
  }
  if (key === 'opencode') {
    const fullModel = modelValue.startsWith('opencode/') ? modelValue : `opencode/${modelValue}`;
    if (!isSafeOpencodeModel(fullModel)) throw new Error('Choose a valid OpenCode model.');
    if (!OPENCODE_EFFORTS.includes(effortValue)) throw new Error('OpenCode effort must be low, high, or max.');
    const existing = getChatOverride('opencode', id) || {};
    setChatOverride('opencode', id, { ...existing, model: fullModel, effort: effortValue });
    return {
      ok: true,
      provider: 'opencode',
      threadId: id,
      model: fullModel,
      modelName: opencodeModelName(fullModel),
      effort: effortValue,
      message: 'Model updated for the next OpenCode message.',
    };
  }
  if (key === 'freebuff') {



    const resolved = resolveFreebuffModel(modelValue);
    if (!resolved.ok) throw new Error(resolved.error);
    const picked = resolveFreebuffEffort(resolved.model, effort);
    if (!picked.ok) throw new Error(picked.error);
    const known = scanFreebuffChats().some((chat) => chat.id === id)
      || freebuffRegistry().some((entry) => text(entry && entry.threadId, 200) === id);
    if (!known) throw new Error('Freebuff chat not found.');
    const existing = getChatOverride('freebuff', id) || {};
    const chats = scanFreebuffChats();
    const chat = chats.find((item) => item.id === id) || null;
    const chatMessages = chat ? chat.messages : [];
    const assistantCount = chatMessages.filter((message) => message.role === 'assistant').length;
    const pendingUser = chatMessages.length && chatMessages[chatMessages.length - 1].role === 'user' ? 1 : 0;
    const history = cleanFreebuffModelHistory(existing).slice(-19);
    if (!history.length) {
      let previousModel = text(existing.model, 160);
      let previousEffort = text(existing.effort, 20) || null;
      if (!previousModel && chat) {
        const settings = freebuffSettings();
        const match = mapFreebuffAgents(chats, freebuffRegistry(), settings).byChat.get(id) || null;
        const prior = freebuffChatSummary(chat, match, settings, existing);
        previousModel = text(prior.model, 160);
        previousEffort = previousEffort || text(prior.effort, 20) || null;
      }
      if (previousModel && previousModel !== 'unknown') {
        history.push({
          model: previousModel,
          modelName: freebuffModelName(previousModel) || previousModel,
          effort: previousEffort,
          afterAssistantCount: 0,
          at: existing.updatedAt || null,
        });
      }
    }
    const changed = !existing.model || existing.model !== resolved.model.id || existing.effort !== picked.effort;
    if (changed) {
      history.push({
        model: resolved.model.id,
        modelName: resolved.model.name || freebuffModelName(resolved.model.id) || resolved.model.id,
        effort: picked.effort,
        afterAssistantCount: assistantCount + pendingUser,
        at: new Date().toISOString(),
      });
    }
    setChatOverride('freebuff', id, {
      ...existing,
      model: resolved.model.id,
      modelKey: resolved.model.key,
      fixedEffort: Boolean(resolved.model.fixedEffort),
      effort: picked.effort,
      modelHistory: history,
    });
    return {
      ok: true,
      provider: 'freebuff',
      threadId: id,
      model: resolved.model.id,
      modelName: resolved.model.name || freebuffModelName(resolved.model.id),
      effort: picked.effort,
      appliedTo: 'next-message',
      message: 'Model updated for the next Freebuff message.',
    };
  }
  throw new Error('Model switching is only available for DeepAI, OpenCode, and Freebuff chats.');
}

export async function createChat(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Chat details are required.');
  const provider = text(input.provider, 40).toLowerCase();
  const rawMessage = typeof input.message === 'string' ? input.message.trim() : '';
  const files = resolveChatAttachments(input.attachments);
  const message = rawMessage || (files.length ? 'Please review the attached files.' : '');
  const explicitTitle = text(input.title, 80);
  const title = explicitTitle || text(message, 64);
  const modelValue = text(input.model, 160);
  const effortValue = text(input.effort, 20) || 'max';
  if (!message) throw new Error('Write a message first.');
  if (message.length > 8000) throw new Error('Message is too long (8000 characters max).');
  if (!title) throw new Error('Write a message first.');
  const modelCheck = provider.indexOf('custom-') === 0 ? SAFE_CUSTOM_MODEL_ID : SAFE_MODEL_ID;
  if (!modelValue || !modelCheck.test(modelValue)) throw new Error('Choose a valid model.');
  const prompt = withAttachmentNote(message, files);
  if (provider === 'deepai') {
    const cleanModel = modelValue.startsWith('deepai/') ? modelValue.slice('deepai/'.length) : modelValue;
    if (!SAFE_MODEL_ID.test(cleanModel)) throw new Error('Choose a valid DeepAI model.');
    if (!EFFORT_VALUES.includes(effortValue)) throw new Error('DeepAI effort must be one of: ' + EFFORT_VALUES.join(', ') + '.');
    const cwd = createChatFolder('deepai', title);
    let parsed;
    try {
      parsed = await callDeepAiHelper([
        'launch', '--prompt', prompt, '--title', title, '--model', cleanModel, '--effort', effortValue, '--cwd', cwd,
      ], 60000, 'DeepAI did not start the chat in time.');
      if (!parsed.threadId) throw new Error('DeepAI did not return a conversation id.');
    } catch (error) {
      removeEmptyChatFolder(cwd);
      throw error;
    }
    const threadId = String(parsed.threadId);
    try {
      const existing = getChatOverride('deepai', threadId) || {};
      setChatOverride('deepai', threadId, { ...existing, cwd });
    } catch {   }
    if (!explicitTitle) scheduleDeepAiTitleRegeneration(threadId);
    return {
      ok: true,
      provider: 'deepai',
      threadId,
      title,
      model: cleanModel,
      modelName: deepAiModelLabel(cleanModel) || cleanModel,
      effort: effortValue,
      status: parsed.status || 'running',
      cwd,
      message: 'Chat started.',
    };
  }
  if (provider === 'opencode') {
    const fullModel = modelValue.startsWith('opencode/') ? modelValue : `opencode/${modelValue}`;
    if (!isSafeOpencodeModel(fullModel)) throw new Error('Choose a valid OpenCode model.');
    if (!OPENCODE_EFFORTS.includes(effortValue)) throw new Error('OpenCode effort must be low, high, or max.');
    const cwd = resolveChatCwd(input.cwd);
    const sessionId = generateOpencodeSessionId();
    setChatOverride('opencode', sessionId, { model: fullModel, effort: effortValue, title, cwd });
    await startOpencodeRun({ sessionId, message: prompt, model: fullModel, effort: effortValue, title, cwd, newSession: true });
    return {
      ok: true,
      provider: 'opencode',
      threadId: sessionId,
      title,
      model: fullModel,
      modelName: opencodeModelName(fullModel),
      effort: effortValue,
      status: 'running',
      message: 'Chat started.',
    };
  }
  if (provider === 'freebuff') {
    const resolved = resolveFreebuffModel(modelValue);
    if (!resolved.ok) throw new Error(resolved.error);
    const picked = resolveFreebuffEffort(resolved.model, input.effort);
    if (!picked.ok) throw new Error(picked.error);
    const cwd = createChatFolder('freebuff', title);
    let started;
    try {
      started = await createFreebuffChat({
        cwd,
        message: prompt,
        model: resolved.model.id,
        modelKey: resolved.model.key,
        effort: picked.effort,
        fixedEffort: Boolean(resolved.model.fixedEffort),
      });
    } catch (error) {
      removeEmptyChatFolder(cwd);
      throw error;
    }
    try {
      const existing = getChatOverride('freebuff', started.threadId) || {};
      const modelName = resolved.model.name || freebuffModelName(resolved.model.id) || resolved.model.id;
      setChatOverride('freebuff', started.threadId, {
        ...existing,
        model: resolved.model.id,
        modelKey: resolved.model.key,
        fixedEffort: Boolean(resolved.model.fixedEffort),
        effort: picked.effort,
        title,
        cwd,
        modelHistory: Array.isArray(existing.modelHistory) && existing.modelHistory.length
          ? existing.modelHistory
          : [{ model: resolved.model.id, modelName, effort: picked.effort, afterAssistantCount: 0, at: new Date().toISOString() }],
      });
    } catch {   }
    return {
      ok: true,
      provider: 'freebuff',
      threadId: started.threadId,
      sessionId: started.sessionId,
      turnId: started.turnId,
      title,
      model: resolved.model.id,
      modelName: resolved.model.name || freebuffModelName(resolved.model.id),
      effort: picked.effort,
      status: started.state,
      cwd,
      modelVerification: started.modelVerification,
      message: 'Chat started.',
    };
  }
  if (provider.indexOf('custom-') === 0) {
    const custom = await getCustomProvider(provider).catch(() => null);
    if (!custom) throw new Error('Provider not found. Add it again in Settings.');
    const modelName = await customModelName(custom, modelValue);
    const chatId = `custom-${Date.now().toString(36)}${randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const prompt = customAttachmentPrompt(message, files);
    const assistantId = `a-${randomBytes(6).toString('hex')}`;
    const chat = {
      id: chatId,
      provider: custom.id,
      title,
      model: modelValue,
      modelName,
      effort: '',
      cwd: PROJECT_CWD,
      createdAt: now,
      updatedAt: now,
      running: true,
      messages: [
        {
          id: `u-${randomBytes(6).toString('hex')}`,
          role: 'user',
          text: message,
          apiText: prompt,
          attachments: files.map(publicAttachment),
          createdAt: now,
          streaming: false,
        },
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          model: modelValue,
          modelName,
          createdAt: now,
          streaming: true,
        },
      ],
    };
    writeCustomChat(custom.id, chat);
    scheduleCustomChatResponse(custom, chatId, assistantId);
    return {
      ok: true,
      provider: custom.id,
      threadId: chatId,
      title,
      model: modelValue,
      modelName,
      effort: '',
      status: 'running',
      cwd: PROJECT_CWD,
      message: 'Chat started.',
    };
  }
  throw new Error('Start a new chat with DeepAI, OpenCode, Freebuff, or a custom provider.');
}

export function conversationCacheInfo() {
  return { freebuffCached: freebuffCache.size };
}
