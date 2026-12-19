import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectInstalledProviders } from './detect.mjs';
import { USAGE_SOURCES } from './usage-sources.mjs';
import { freebuffMcpStatus } from './mcp.mjs';
import {
  deepaiHelperPath,
  envPath,
  freebuffCliPath,
  freebuffContactHelperPath,
  homePath,
  manicodeDir,
  opencodeDbPath,
  opencodeExePath,
} from './paths.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(String(process.env.HARBOR_DATA_DIR || path.join(ROOT, 'data')));
const STORE_PATH = path.join(DATA_DIR, 'connections.json');

function deepAiRuntimePath() {
  return envPath('HARBOR_DEEPAI_RUNTIME', homePath('.deepai-code', 'userdata', 'server-runtime.json'));
}

function freebuffMetadataPath() {
  return envPath('HARBOR_FREEBUFF_METADATA', path.join(manicodeDir(), 'freebuff-metadata.json'));
}

const BASE_PROVIDERS = [
  { id: 'claude', name: 'Claude', mode: 'apiKey' },
  { id: 'codex', name: 'Codex', mode: 'apiKey' },
  { id: 'opencode', name: 'OpenCode', mode: 'local' },
  { id: 'deepai', name: 'DeepAI', mode: 'local' },
  { id: 'freebuff', name: 'Freebuff', mode: 'local' },
];
const CUSTOM_PROTOCOLS = ['openai', 'anthropic'];


const PROVIDERS = (() => {
  const map = new Map(BASE_PROVIDERS.map((provider) => [provider.id, provider]));
  for (const source of USAGE_SOURCES) {
    if (!map.has(source.id)) map.set(source.id, { id: source.id, name: source.name, mode: 'local' });
  }
  return Array.from(map.values());
})();
const PROVIDER_MAP = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

let cachedConfig = null;
let cachedConfigError = null;
let configLoad = null;
let saveQueue = Promise.resolve();

function emptyConfig() {
  return { version: 2, connections: {}, hidden: [], customProviders: [] };
}

function cloneConfig(config) {
  const connections = {};
  for (const [id, entry] of Object.entries(config.connections)) {
    connections[id] = { ...entry };
  }
  return { version: 2, connections, hidden: [...config.hidden], customProviders: config.customProviders.map((provider) => ({ ...provider })) };
}

function cleanText(value, max = 300) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

function getCustom(config, id) {
  return config.customProviders.find((provider) => provider.id === id);
}

function isKnownProvider(config, id) {
  return PROVIDER_MAP.has(id) || Boolean(getCustom(config, id));
}

function maskKey(apiKey) {
  if (typeof apiKey !== 'string' || !apiKey) return null;
  return `••••${apiKey.slice(-4)}`;
}

function normalizeBaseUrl(value) {
  if (typeof value !== 'string') {
    throw new Error('Base URL must be a string');
  }
  const raw = value.trim();
  if (!raw) {
    throw new Error('Base URL cannot be empty');
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Base URL is not a valid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Base URL must not contain credentials');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Base URL must not contain a query or fragment');
  }

  return parsed.toString().replace(/\/+$/, '');
}

function normalizeStoredBaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    return normalizeBaseUrl(value);
  } catch {
    return null;
  }
}

function normalizeConfig(value) {
  const out = emptyConfig();
  const source = value && typeof value === 'object' && value.connections && typeof value.connections === 'object'
    ? value.connections
    : {};

  for (const provider of PROVIDERS) {
    const entry = source[provider.id];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;

    const clean = {};
    if ((provider.mode === 'apiKey' || provider.id === 'opencode') && typeof entry.apiKey === 'string' && entry.apiKey.trim()) {
      clean.apiKey = entry.apiKey.trim();
    }
    const baseUrl = normalizeStoredBaseUrl(entry.baseUrl);
    if (baseUrl) clean.baseUrl = baseUrl;
    if (Object.keys(clean).length) out.connections[provider.id] = clean;
  }

  if (Array.isArray(value?.hidden)) {
    out.hidden = [...new Set(value.hidden.filter((id) => PROVIDER_MAP.has(id)))];
  }
  if (Array.isArray(value?.customProviders)) {
    const ids = new Set(PROVIDER_MAP.keys());
    for (const raw of value.customProviders) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const id = typeof raw.id === 'string' ? raw.id : '';
      const name = typeof raw.name === 'string' ? cleanText(raw.name, 60) : '';
      const mode = raw.mode === undefined ? 'apiKey' : raw.mode;
      if (!/^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || ids.has(id)
        || !name || !['apiKey', 'local'].includes(mode)) continue;
      ids.add(id);
      const protocol = raw.protocol === 'anthropic' ? 'anthropic' : 'openai';
      const provider = { id, name, mode, protocol };
      const baseUrl = normalizeStoredBaseUrl(raw.baseUrl);
      if (baseUrl) provider.baseUrl = baseUrl;
      if (typeof raw.apiKey === 'string' && raw.apiKey.trim()) provider.apiKey = raw.apiKey.trim();
      out.customProviders.push(provider);
    }
  }

  return out;
}

async function loadConfig() {
  if (cachedConfig) return cachedConfig;
  if (configLoad) return configLoad;

  configLoad = (async () => {
    try {
      const raw = await readFile(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      cachedConfig = normalizeConfig(parsed);
      cachedConfigError = null;
    } catch (error) {
      cachedConfig = emptyConfig();
      cachedConfigError = error && error.code === 'ENOENT'
        ? null
        : 'Connections store could not be read';
    } finally {
      configLoad = null;
    }
    return cachedConfig;
  })();

  return configLoad;
}

async function writeConfig(config) {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporary = path.join(DATA_DIR, `.connections.${process.pid}.${Date.now()}.tmp`);
  const payload = `${JSON.stringify(config, null, 2)}\n`;

  try {
    await writeFile(temporary, payload, { encoding: 'utf8', mode: 0o600 });
    await chmod(temporary, 0o600).catch(() => {});
    await rename(temporary, STORE_PATH);
    await chmod(STORE_PATH, 0o600).catch(() => {});
  } catch {
    await unlink(temporary).catch(() => {});
    throw new Error('Could not save connections');
  }
}

function queueMutation(task) {
  const result = saveQueue.then(task, task);
  saveQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function fileExists(filePath) {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

async function readFreebuffVersion(packagePath) {
  try {
    const parsed = JSON.parse(await readFile(freebuffMetadataPath(), 'utf8'));
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
      return cleanText(parsed.version, 40);
    }
  } catch {

  }

  if (packagePath) {
    try {
      const parsed = JSON.parse(await readFile(packagePath, 'utf8'));
      if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
        return cleanText(parsed.version, 40);
      }
    } catch {

    }
  }

  return null;
}

async function readDeepAiRuntime() {
  const runtimePath = deepAiRuntimePath();
  const exists = await fileExists(runtimePath);
  if (!exists) return { exists: false, origin: null, error: null };

  try {
    const parsed = JSON.parse(await readFile(runtimePath, 'utf8'));
    let origin = null;

    if (parsed && typeof parsed.origin === 'string' && parsed.origin.trim()) {
      try {
        const url = new URL(parsed.origin.trim());
        if (url.protocol === 'http:' || url.protocol === 'https:') {
          origin = url.toString().replace(/\/+$/, '');
        }
      } catch {
        origin = null;
      }
    }

    if (!origin && parsed && parsed.host && parsed.port !== undefined) {
      try {
        const url = new URL(`http://${parsed.host}:${parsed.port}`);
        origin = url.toString().replace(/\/+$/, '');
      } catch {
        origin = null;
      }
    }

    return { exists: true, origin, error: origin ? null : 'DeepAI runtime origin is missing' };
  } catch {
    return { exists: true, origin: null, error: 'DeepAI runtime file could not be read' };
  }
}

async function buildSafeConnection(provider, config, detection) {
  const entry = config.connections[provider.id] || {};
  const builtin = PROVIDER_MAP.has(provider.id);
  const apiKey = builtin ? entry.apiKey : provider.apiKey;
  const savedBaseUrl = builtin ? entry.baseUrl : provider.baseUrl;
  const maskedKey = apiKey ? maskKey(apiKey) : null;
  const programs = detection || detectInstalledProviders().programs;
  let baseUrl = savedBaseUrl || null;
  let configured = false;
  let status = 'not_configured';
  let message = '';
  const extra = {};

  if (cachedConfigError) {
    return {
      id: provider.id,
      name: provider.name,
      mode: provider.mode,
      ...(builtin ? {} : { protocol: provider.protocol === 'anthropic' ? 'anthropic' : 'openai' }),
      builtin,
      configured: Boolean(entry.apiKey) || Boolean(entry.baseUrl),
      baseUrl,
      maskedKey,
      status: 'error',
      message: cachedConfigError,
    };
  }

  if (!builtin) {

    configured = true;
    status = apiKey ? 'connected' : 'local';
    message = apiKey ? '' : 'No API key needed';
  } else if (provider.id === 'claude') {
    const claudeData = Boolean(programs.claude && programs.claude.detected);
    configured = Boolean(entry.apiKey);
    if (configured) { status = 'connected'; message = 'API key saved'; }
    else if (claudeData) { configured = true; status = 'local'; message = 'Local Claude usage data found'; }
    else { status = 'not_configured'; message = 'No Claude usage data found'; }
  } else if (provider.id === 'codex') {
    configured = Boolean(entry.apiKey);
    status = configured ? 'connected' : 'not_configured';
    message = configured ? 'API key saved' : 'API key not configured';
  } else if (provider.id === 'opencode') {
    const [localData, exeExists] = await Promise.all([
      fileExists(opencodeDbPath()),
      fileExists(opencodeExePath()),
    ]);
    if (!exeExists) {
      configured = false;
      status = 'not_configured';
      message = entry.apiKey
        ? 'OpenCode GO key saved, but OpenCode CLI was not found. Set HARBOR_OPENCODE_EXE.'
        : 'OpenCode CLI was not found. Set HARBOR_OPENCODE_EXE.';
    } else if (localData || entry.apiKey) {
      configured = true;
      if (entry.apiKey && entry.baseUrl) {
        status = localData ? 'local' : 'connected';
        message = 'OpenCode GO key and base URL saved';
      } else if (entry.apiKey) {
        status = localData ? 'local' : 'connected';
        message = localData ? 'Local OpenCode ready; OpenCode GO key saved' : 'OpenCode GO key saved';
      } else {
        status = 'local';
        message = 'Local OpenCode ready (no API key needed)';
      }
    } else {
      status = 'not_configured';
      message = 'OpenCode local database not found';
    }
  } else if (provider.id === 'deepai') {
    const runtime = await readDeepAiRuntime();
    const helperReady = await fileExists(deepaiHelperPath());
    if (runtime.exists && runtime.origin) {
      baseUrl = baseUrl || runtime.origin;
      if (helperReady) {
        configured = true;
        status = 'local';
        message = 'Local DeepAI runtime found';
      } else {
        configured = false;
        status = 'not_configured';
        message = 'DeepAI helper was not found. Set HARBOR_DEEPAI_HELPER to the deepai-swarm.mjs helper.';
      }
    } else if (runtime.exists) {
      status = 'error';
      message = runtime.error || 'DeepAI runtime is unavailable';
    } else {
      status = 'not_configured';
      message = 'DeepAI local runtime not found';
    }
  } else if (provider.id === 'freebuff') {
    const mcp = freebuffMcpStatus();
    const [exeExists, contactExists] = await Promise.all([
      fileExists(freebuffCliPath()),
      fileExists(freebuffContactHelperPath()),
    ]);
    const bridgeExists = mcp.installed;
    extra.mcpInstalled = bridgeExists;
    extra.mcpVersion = mcp.version || null;
    if (exeExists && bridgeExists) {
      configured = true;
      status = 'local';
      const version = await readFreebuffVersion(mcp.packagePath);
      const base = version ? `Local Freebuff CLI found (v${version})` : 'Local Freebuff CLI found';
      message = contactExists ? base : `${base}; agent spawn helper not found (set HARBOR_FREEBUFF_CONTACT)`;
    } else if (exeExists) {
      status = 'not_configured';
      message = 'Freebuff MCP bridge is missing. Install it in Settings or set HARBOR_FREEBUFF_BRIDGE.';
    } else if (bridgeExists) {
      status = 'not_configured';
      message = 'Freebuff CLI was not found. Install Freebuff or set HARBOR_FREEBUFF_CLI.';
    } else {
      status = 'not_configured';
      message = 'Freebuff local install not found';
    }
  } else {

    const localData = Boolean(programs[provider.id] && programs[provider.id].detected);
    configured = localData;
    status = localData ? 'local' : 'not_configured';
    message = localData ? `Local ${provider.name} usage data found` : `No local ${provider.name} data found`;
  }

  return {
    id: provider.id,
    name: provider.name,
    mode: provider.mode,
    ...(builtin ? {} : { protocol: provider.protocol === 'anthropic' ? 'anthropic' : 'openai' }),
    builtin,
    configured,
    baseUrl,
    maskedKey,
    status,
    message,
    ...extra,
  };
}

function providerAvailable(provider, config, detection) {
  const entry = config.connections[provider.id] || {};
  return Boolean(detection[provider.id]?.detected || entry.apiKey || entry.baseUrl);
}

export async function getConnections() {
  const config = await loadConfig();
  const detection = detectInstalledProviders().programs;
  const providers = [
    ...PROVIDERS.filter((provider) => !config.hidden.includes(provider.id)
      && providerAvailable(provider, config, detection)),
    ...config.customProviders,
  ];
  return Promise.all(providers.map((provider) => buildSafeConnection(provider, config, detection)));
}

export async function getKnownProviders() {
  const config = await loadConfig();
  const detection = detectInstalledProviders().programs;
  const customProviders = await Promise.all(config.customProviders.map(async (provider) => {
    const info = await getCustomProviderModels(provider);
    return {
      id: provider.id,
      name: provider.name,
      mode: provider.mode,
      protocol: provider.protocol === 'anthropic' ? 'anthropic' : 'openai',
      builtin: false,
      active: true,
      models: info.models,
      modelsError: info.models.length ? (info.warning || '') : (info.error || info.warning || 'No chat models found.'),
      modelsSource: info.source || '',
    };
  }));
  return [
    ...PROVIDERS.filter((provider) => providerAvailable(provider, config, detection) || config.hidden.includes(provider.id))
      .map((provider) => ({ ...provider, builtin: true, active: !config.hidden.includes(provider.id) })),
    ...customProviders,
  ];
}

export async function getCustomProvider(id) {
  const key = cleanText(id, 80).toLowerCase();
  if (!/^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)) return null;
  const config = await loadConfig();
  const custom = getCustom(config, key);
  return custom ? { ...custom } : null;
}

export async function saveConnection(input) {
  return queueMutation(async () => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error('A provider is required');
    }
    const config = await loadConfig();
    if (cachedConfigError) {
      throw new Error(cachedConfigError);
    }

    if (typeof input.provider === 'string' && input.provider) {
      const provider = PROVIDER_MAP.get(input.provider);
      const custom = getCustom(config, input.provider);
      if (!provider && !custom) throw new Error('Unknown provider');
      const next = cloneConfig(config);
      if (provider) next.hidden = next.hidden.filter((id) => id !== provider.id);
      const entry = provider
        ? { ...(next.connections[provider.id] || {}) }
        : { ...custom };
      const mode = provider?.mode || custom.mode;

      if ((!provider || mode === 'apiKey' || provider.id === 'opencode') && Object.prototype.hasOwnProperty.call(input, 'apiKey')) {
        if (input.apiKey !== undefined && input.apiKey !== null && typeof input.apiKey !== 'string') {
          throw new Error('API key must be a string');
        }
        if (typeof input.apiKey === 'string' && input.apiKey.trim()) entry.apiKey = input.apiKey.trim();
      }
      if (Object.prototype.hasOwnProperty.call(input, 'baseUrl')) {
        if (input.baseUrl === null || input.baseUrl === '') delete entry.baseUrl;
        else if (input.baseUrl !== undefined) entry.baseUrl = normalizeBaseUrl(input.baseUrl);
      }
      if (provider) {
        if (Object.keys(entry).length) next.connections[provider.id] = entry;
        else delete next.connections[provider.id];
      } else {
        if (Object.prototype.hasOwnProperty.call(input, 'protocol')) {
          if (!CUSTOM_PROTOCOLS.includes(input.protocol)) throw new Error('SDK must be openai or anthropic');
          entry.protocol = input.protocol;
        }
        const index = next.customProviders.findIndex((item) => item.id === custom.id);
        next.customProviders[index] = { ...entry, mode, protocol: entry.protocol === 'anthropic' ? 'anthropic' : 'openai' };
      }
      await writeConfig(next);
      cachedConfig = next;
      if (!provider && custom) customModelsCache.delete(custom.id);
      return buildSafeConnection(provider || next.customProviders.find((item) => item.id === custom.id), next);
    }

    const rawName = typeof input.name === 'string' ? input.name.trim() : '';
    if (!rawName || rawName.length > 60) throw new Error('Name must be 1 to 60 characters');
    const name = cleanText(rawName, 60);
    if (!name) throw new Error('Name must be 1 to 60 characters');
    const mode = input.mode === undefined ? 'apiKey' : input.mode;
    if (!['apiKey', 'local'].includes(mode)) throw new Error('Mode must be apiKey or local');
    const protocol = input.protocol === undefined ? 'openai' : input.protocol;
    if (!CUSTOM_PROTOCOLS.includes(protocol)) throw new Error('SDK must be openai or anthropic');
    const explicitId = typeof input.id === 'string';
    const baseId = explicitId
      ? input.id
      : `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
    let id = baseId;
    if (!/^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('Custom id must be a safe slug');
    if (explicitId && isKnownProvider(config, id)) throw new Error('Provider id is already in use');
    if (!explicitId) {
      let suffix = 2;
      while (isKnownProvider(config, id)) id = `${baseId}-${suffix++}`;
    }
    const custom = { id, name, mode, protocol };
    if (input.baseUrl !== undefined && input.baseUrl !== null && input.baseUrl !== '') custom.baseUrl = normalizeBaseUrl(input.baseUrl);
    if (input.apiKey !== undefined && input.apiKey !== null) {
      if (typeof input.apiKey !== 'string') throw new Error('API key must be a string');
      if (input.apiKey.trim()) custom.apiKey = input.apiKey.trim();
    }
    const next = cloneConfig(config);
    next.customProviders.push(custom);
    await writeConfig(next);
    cachedConfig = next;
    customModelsCache.delete(id);
    return buildSafeConnection(custom, next);
  });
}

export async function deleteConnection(providerId) {
  return queueMutation(async () => {
    const config = await loadConfig();
    if (cachedConfigError) {
      throw new Error(cachedConfigError);
    }
    if (!isKnownProvider(config, providerId)) throw new Error('Unknown provider');

    const next = cloneConfig(config);
    if (PROVIDER_MAP.has(providerId)) {
      if (!next.hidden.includes(providerId)) next.hidden.push(providerId);
      delete next.connections[providerId];
    } else {
      next.customProviders = next.customProviders.filter((provider) => provider.id !== providerId);
      customModelsCache.delete(providerId);
    }
    await writeConfig(next);
    cachedConfig = next;
    return { ok: true };
  });
}

const CUSTOM_MODELS_TTL_MS = 5 * 60 * 1000;
const customModelsCache = new Map();
const NON_CHAT_MODEL_PATTERN = /(?:^|[\/_.-])(embed|embedding|embeddings|whisper|tts|speech|transcribe|dall-e|dalle|moderation|rerank|sora|imagen|veo|flux|stable-diffusion|realtime|audio|video|image)(?:$|[\/_.-])/i;
const CHAT_ENDPOINT_TYPES = new Set(['openai', 'openai-response', 'openai-responses', 'anthropic', 'anthropic-messages', 'messages']);

function modelLabel(value, id) {
  const label = cleanText(value, 160);
  if (!label || label === id) return id;
  return label;
}

function isChatModelId(id) {
  const value = cleanText(id, 200);
  if (!value || /\s/.test(value)) return false;
  return !NON_CHAT_MODEL_PATTERN.test(value);
}

function chatModelFromItem(item, options = {}) {
  if (typeof item === 'string') {
    const id = cleanText(item, 200);
    return isChatModelId(id) ? { id, label: id } : null;
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const rawId = item.id || item.model || item.model_name || item.name || item.slug;
  if (typeof rawId !== 'string') return null;
  const id = cleanText(rawId, 200);
  if (!isChatModelId(id)) return null;

  const tags = typeof item.tags === 'string' ? item.tags : '';
  if (tags) {
    const tagList = tags.split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean);
    if (tagList.length && !tagList.includes('text') && !tagList.includes('chat')) return null;
  }
  const endpoints = Array.isArray(item.supported_endpoint_types)
    ? item.supported_endpoint_types.map((value) => cleanText(value, 40).toLowerCase())
    : [];
  if (endpoints.length && !endpoints.some((value) => CHAT_ENDPOINT_TYPES.has(value))) return null;

  if (options.pricing) {
    const hasChatTag = /(?:^|,)\s*(text|chat)\s*(?:,|$)/i.test(tags);
    const hasChatEndpoint = endpoints.some((value) => CHAT_ENDPOINT_TYPES.has(value));
    if (tags && !hasChatTag) return null;
    if (!hasChatTag && !hasChatEndpoint) return null;
  }

  const labelSource = options.pricing ? '' : (item.display_name || item.displayName || item.title || item.label || item.name);
  return { id, label: modelLabel(labelSource, id) };
}

function parseModelPayload(payload, options = {}) {
  let rows = [];
  if (Array.isArray(payload)) rows = payload;
  else if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.data)) rows = payload.data;
    else if (Array.isArray(payload.models)) rows = payload.models;
    else if (Array.isArray(payload.items)) rows = payload.items;
  }
  const map = new Map();
  for (const row of rows) {
    const model = chatModelFromItem(row, options);
    if (!model || map.has(model.id)) continue;
    map.set(model.id, model);
  }
  return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' })).slice(0, 600);
}

function modelErrorDetail(payload, rawText) {
  let detail = '';
  if (payload && typeof payload === 'object') {
    const error = payload.error;
    if (typeof error === 'string') detail = error;
    else if (error && typeof error === 'object') detail = error.message || error.code || error.type || '';
    if (!detail) detail = payload.message || payload.detail || payload.error_description || '';
  }
  if (!detail && typeof rawText === 'string' && rawText && !/^\s*</.test(rawText)) detail = rawText;
  return cleanText(String(detail || ''), 180);
}

async function fetchModelPayload(url, headers, label) {
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...headers },
      redirect: 'follow',
      signal: AbortSignal.timeout(7000),
    });
  } catch (error) {
    const timedOut = error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    const failure = new Error(timedOut ? `${label} timed out` : `${label} could not be reached: ${cleanText(error && error.message, 120) || 'network error'}`);
    failure.status = 0;
    throw failure;
  }
  const rawText = await response.text().catch(() => '');
  let payload = null;
  if (rawText) {
    try { payload = JSON.parse(rawText); } catch { payload = null; }
  }
  if (!response.ok) {
    const detail = modelErrorDetail(payload, rawText);
    const failure = new Error(`${label} returned HTTP ${response.status}${detail ? ': ' + detail : ''}`);
    failure.status = response.status;
    throw failure;
  }
  return payload;
}

function openAiModelsUrls(baseUrl) {
  const base = baseUrl.replace(/\/+$/, '');
  const urls = [`${base}/models`];
  if (!/\/v1$/i.test(base)) urls.push(`${base}/v1/models`);
  return urls;
}

async function discoverCustomModels(custom) {
  const baseUrl = cleanText(custom.baseUrl, 400).replace(/\/+$/, '');
  if (!baseUrl) throw new Error('Add a base URL to list models.');
  const protocol = custom.protocol === 'anthropic' ? 'anthropic' : 'openai';
  const label = `${custom.name || 'Provider'} API`;
  let primaryError = null;
  let models = [];
  if (protocol === 'anthropic') {
    const base = baseUrl.replace(/\/v1$/i, '');
    const headers = { 'anthropic-version': '2023-06-01' };
    if (custom.apiKey) headers['x-api-key'] = custom.apiKey;
    try {
      const payload = await fetchModelPayload(`${base}/v1/models`, headers, label);
      models = parseModelPayload(payload);
    } catch (error) { primaryError = error; }
  } else {
    const headers = custom.apiKey ? { Authorization: `Bearer ${custom.apiKey}` } : {};
    const urls = openAiModelsUrls(baseUrl);
    for (let index = 0; index < urls.length; index += 1) {
      try {
        const payload = await fetchModelPayload(urls[index], headers, label);
        models = parseModelPayload(payload);
        primaryError = null;
        break;
      } catch (error) {
        primaryError = error;
        if (![404, 405].includes(error.status)) break;
      }
    }
  }
  if (models.length) return { models, source: 'api', warning: '' };

  let pricingModels = [];
  try {
    const origin = new URL(baseUrl).origin;
    const payload = await fetchModelPayload(`${origin}/api/pricing`, {}, `${custom.name || 'Provider'} pricing`);
    pricingModels = parseModelPayload(payload, { pricing: true });
  } catch { pricingModels = []; }
  if (pricingModels.length) {
    const reason = primaryError ? cleanText(primaryError.message, 160) : 'The models endpoint returned no chat models';
    return {
      models: pricingModels,
      source: 'pricing',
      warning: `${reason}. Models come from the public pricing list instead.`,
    };
  }
  throw primaryError || new Error('No chat models were returned by the provider API or its public pricing list.');
}

export async function getCustomProviderModels(custom) {
  const key = cleanText(custom && custom.id, 80).toLowerCase();
  if (!key) return { models: [], error: 'Provider id is missing.', warning: '', source: '' };
  const cached = customModelsCache.get(key);
  const fresh = cached && Date.now() - cached.at < CUSTOM_MODELS_TTL_MS
    && cached.baseUrl === custom.baseUrl && cached.protocol === custom.protocol
    && cached.hasKey === Boolean(custom.apiKey);
  if (fresh) return cached.value;
  try {
    const discovered = await discoverCustomModels(custom);
    const value = { models: discovered.models, error: '', warning: discovered.warning || '', source: discovered.source || 'api' };
    customModelsCache.set(key, { at: Date.now(), baseUrl: custom.baseUrl, protocol: custom.protocol, hasKey: Boolean(custom.apiKey), value });
    return value;
  } catch (error) {
    const message = cleanText(error && error.message, 240) || 'Could not list models for this provider.';
    if (cached && cached.value && Array.isArray(cached.value.models) && cached.value.models.length) {
      const value = { ...cached.value, warning: `Could not refresh models: ${message}` };
      customModelsCache.set(key, { ...cached, at: Date.now(), value });
      return value;
    }
    return { models: [], error: message, warning: '', source: '' };
  }
}

function modelCount(payload) {
  if (Array.isArray(payload)) return payload.length;
  if (!payload || typeof payload !== 'object') return undefined;
  if (Array.isArray(payload.data)) return payload.data.length;
  if (Array.isArray(payload.models)) return payload.models.length;
  if (Array.isArray(payload.items)) return payload.items.length;
  return undefined;
}

function networkFailure(error, startedAt) {
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const timedOut = error && (error.name === 'TimeoutError' || error.name === 'AbortError');
  return {
    ok: false,
    status: 'error',
    message: timedOut ? 'Request timed out after 8 seconds' : cleanText(error && error.message, 180) || 'Network request failed',
    latencyMs,
  };
}

async function fetchModelList(url, headers, label) {
  const startedAt = Date.now();
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);

    if (!response.ok) {
      return {
        ok: false,
        status: 'error',
        message: `${label} returned HTTP ${response.status}`,
        latencyMs,
      };
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    const result = {
      ok: true,
      status: 'connected',
      message: `${label} reachable`,
      latencyMs,
    };
    const count = modelCount(payload);
    if (count !== undefined) result.modelCount = count;
    return result;
  } catch (error) {
    return networkFailure(error, startedAt);
  }
}

export async function testConnection(providerId) {
  const config = await loadConfig();
  if (!isKnownProvider(config, providerId)) throw new Error('Unknown provider');
  if (cachedConfigError) {
    return {
      ok: false,
      status: 'error',
      message: cachedConfigError,
      latencyMs: 0,
    };
  }

  const provider = PROVIDER_MAP.get(providerId);
  const custom = provider ? null : getCustom(config, providerId);
  const entry = config.connections[providerId] || {};
  const startedAt = Date.now();

  if (custom) {
    if (!custom.baseUrl) {
      return { ok: false, status: 'not_configured', message: 'Base URL is required to test this provider', latencyMs: 0 };
    }
    const protocol = custom.protocol === 'anthropic' ? 'anthropic' : 'openai';
    if (protocol === 'anthropic') {
      const base = custom.baseUrl.replace(/\/v1$/i, '');
      const headers = { 'anthropic-version': '2023-06-01' };
      if (custom.apiKey) headers['x-api-key'] = custom.apiKey;
      return fetchModelList(`${base}/v1/models`, headers, `${custom.name} API`);
    }
    const headers = custom.apiKey ? { Authorization: `Bearer ${custom.apiKey}` } : {};
    return fetchModelList(`${custom.baseUrl}/models`, headers, `${custom.name} API`);
  }

  if (providerId === 'claude') {
    if (!entry.apiKey) {
      const claudeData = detectInstalledProviders().programs.claude.detected;
      return {
        ok: claudeData,
        status: claudeData ? 'local' : 'not_configured',
        message: claudeData ? 'Local Claude usage data found' : 'Claude API key not configured',
        latencyMs: 0,
      };
    }
    const baseUrl = entry.baseUrl || 'https://api.anthropic.com';
    return fetchModelList(`${baseUrl}/v1/models`, {
      'x-api-key': entry.apiKey,
      'anthropic-version': '2023-06-01',
    }, 'Claude API');
  }

  if (providerId === 'codex') {
    if (!entry.apiKey) {
      return {
        ok: false,
        status: 'not_configured',
        message: 'Codex API key not configured',
        latencyMs: 0,
      };
    }
    const baseUrl = entry.baseUrl || 'https://api.openai.com';
    return fetchModelList(`${baseUrl}/v1/models`, {
      Authorization: `Bearer ${entry.apiKey}`,
    }, 'Codex API');
  }

  if (providerId === 'opencode') {


    if (entry.apiKey && entry.baseUrl) {
      return fetchModelList(`${entry.baseUrl}/v1/models`, {
        Authorization: `Bearer ${entry.apiKey}`,
      }, 'OpenCode GO API');
    }
    if (await fileExists(opencodeDbPath())) {
      return {
        ok: true,
        status: 'local',
        message: entry.apiKey ? 'Local OpenCode ready; OpenCode GO key saved' : 'Local OpenCode ready (no API key needed)',
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }
    if (entry.apiKey) {
      return {
        ok: true,
        status: 'connected',
        message: 'OpenCode GO key saved (local OpenCode data not found)',
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }
    return {
      ok: false,
      status: 'not_configured',
      message: 'OpenCode CLI or local data not found',
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  if (providerId === 'deepai') {
    const runtime = await readDeepAiRuntime();
    if (!runtime.exists) {
      return {
        ok: false,
        status: 'not_configured',
        message: 'DeepAI local runtime not found',
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }
    if (!runtime.origin) {
      return {
        ok: false,
        status: 'error',
        message: runtime.error || 'DeepAI runtime origin is unavailable',
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    try {
      const response = await fetch(`${runtime.origin}/.well-known/t3/environment`, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(8000),
      });
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (response.status !== 200) {
        return {
          ok: false,
          status: 'error',
          message: `DeepAI runtime returned HTTP ${response.status}`,
          latencyMs,
        };
      }

      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!payload || typeof payload.serverVersion !== 'string' || !payload.serverVersion) {
        return {
          ok: false,
          status: 'error',
          message: 'DeepAI runtime did not report serverVersion',
          latencyMs,
        };
      }

      return {
        ok: true,
        status: 'local',
        message: `DeepAI runtime ready (v${cleanText(payload.serverVersion, 40)})`,
        latencyMs,
      };
    } catch (error) {
      return networkFailure(error, startedAt);
    }
  }

  if (providerId === 'freebuff') {
    const mcp = freebuffMcpStatus();
    const exeExists = await fileExists(freebuffCliPath());
    const bridgeExists = mcp.installed;
    const latencyMs = Math.max(0, Date.now() - startedAt);

    if (!exeExists && !bridgeExists) {
      return {
        ok: false,
        status: 'not_configured',
        message: 'Freebuff local install not found',
        latencyMs,
      };
    }
    if (!exeExists) {
      return {
        ok: false,
        status: 'not_configured',
        message: 'Freebuff CLI was not found. Install Freebuff or set HARBOR_FREEBUFF_CLI.',
        latencyMs,
      };
    }
    if (!bridgeExists) {
      return {
        ok: false,
        status: 'not_configured',
        message: 'Freebuff MCP bridge is missing. Install it in Settings or set HARBOR_FREEBUFF_BRIDGE.',
        latencyMs,
      };
    }

    const version = await readFreebuffVersion(mcp.packagePath);
    return {
      ok: true,
      status: 'local',
      message: version ? `Freebuff local CLI ready (v${version})` : 'Freebuff local CLI ready',
      latencyMs,
    };
  }


  const localData = Boolean(detectInstalledProviders().programs[providerId] && detectInstalledProviders().programs[providerId].detected);
  const label = provider ? provider.name : providerId;
  return {
    ok: localData,
    status: localData ? 'local' : 'not_configured',
    message: localData ? `Local ${label} usage data found` : `${label} is not configured`,
    latencyMs: Math.max(0, Date.now() - startedAt),
  };
}
