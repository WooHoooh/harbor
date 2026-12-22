import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { hostname as osHostname, networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  deleteConnection,
  getConnections,
  getKnownProviders,
  saveConnection,
  testConnection,
} from './connections.mjs';
import { resolveProviderId } from './catalog.mjs';
import { detectInstalledProviders } from './detect.mjs';
import {
  MAX_ATTACHMENT_BYTES,
  configureChatModel,
  createChat,
  getConversation,
  getLiveSnapshot,
  interruptChatMessage,
  listConversations,
  renameConversation,
  sendChatMessage,
  setConversationChangeHook,
  storeChatAttachment,
} from './conversations.mjs';
import { getSpawnStatus, spawnAgents } from './spawn.mjs';
import {
  applyTermuxDeepAiSync,
  pollTermuxTask,
  reportTermuxTask,
  requestTermuxDeepAiFolder,
  rotateTermuxToken,
  termuxBridgeStatus,
  verifyTermuxToken,
} from './termux-bridge.mjs';
import { AuthError, createAuth } from './auth.mjs';
import { deepaiThreadsPath, freebuffAgentsPath } from './paths.mjs';
import { getWindowsStartupStatus, setWindowsStartup, windowsStartupSupported } from './setup.mjs';
import { createArtworkResolver } from './media-art.mjs';
import { applyUpdate, checkForUpdate } from './updater.mjs';
import { ensureFreebuffMcp, freebuffMcpAutoInstallEnabled, freebuffMcpStatus } from './mcp.mjs';
import {
  autoEnsureHarborDependencies,
  ensureHarborDependencies,
  harborDependencyStatus,
  harborDepsAutoInstallEnabled,
} from './dependencies.mjs';
import { usageSourceName } from './usage-sources.mjs';
import { estimateProviderUsageCost } from './pricing.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(String(process.env.HARBOR_DATA_DIR || path.join(ROOT, 'data')));
const PORT_ENV = String(process.env.HARBOR_PORT || '').trim()
  || String(process.env.AGENT_DECK_PORT || '').trim();
const PORT = Number(PORT_ENV || 5573);
const HOST_ENV = String(process.env.HARBOR_HOST || '').trim();
const HOST = HOST_ENV || '127.0.0.1';


const PUBLIC_HOSTS = String(process.env.HARBOR_PUBLIC_HOSTS || '')
  .split(/[\s,]+/)
  .map((value) => normalizeHost(value.replace(/:\d+$/, '')))
  .filter((value) => /^[a-z0-9.-]+$/.test(value));
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const WILDCARD_HOSTS = new Set(['0.0.0.0', '::']);
const REQUIRE_LAN = /^(1|true|yes)$/i.test(String(process.env.HARBOR_REQUIRE_LAN || '').trim());
const API_VERSION = 2;
const SERVER_VERSION = '1.0.0';
const PROBE_TIMEOUT_MS = 1000;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_DEEPAI_SYNC_BODY_BYTES = 17 * 1024 * 1024;
const COLLECTOR_CACHE_MS = 8000;
const LIVE_WAIT_MS = 1500;
const LIVE_WARM_MS = 2500;
const STARTED_AT = Date.now();
const AUTH = createAuth({ dataDir: DATA_DIR });

const DEEPAI_THREADS_PATH = deepaiThreadsPath();
const FREEBUFF_AGENTS_PATH = freebuffAgentsPath();
const AGENT_HISTORY_PATH = path.join(DATA_DIR, 'agent-history.json');
const PROJECT_CWD = ROOT.replace(/\\/g, '/');

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.htm', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
]);
const NO_CACHE_EXTENSIONS = new Set(['.html', '.htm', '.js', '.mjs', '.css', '.webmanifest']);

const COLLECTORS = [
  { id: 'claude', name: 'Claude', file: 'claude.mjs' },
  { id: 'codex', name: 'Codex', file: 'codex.mjs' },
  { id: 'freebuff', name: 'Freebuff', file: 'freebuff.mjs' },
  { id: 'opencode', name: 'OpenCode', file: 'opencode.mjs' },
  { id: 'deepai', name: 'DeepAI', file: 'deepai.mjs' },
];
const LIVE_DEFINITION = { id: 'live', name: 'Live agents' };

let collectorCache = null;
let collectorInflight = null;
let collectorGeneration = 0;
let liveCache = null;
let liveInflight = null;
let liveGeneration = 0;
let publicRootReal = null;




const STATE_CACHE_MS = 2500;
const STATE_STALE_MS = 60000;
const LIVE_SNAPSHOT_CACHE_MS = 2500;
const LIVE_SNAPSHOT_STALE_MS = 30000;
const CONVERSATIONS_CACHE_MS = 12000;
const CONVERSATIONS_STALE_MS = 120000;
const STATE_LIVE_SNAPSHOT_CACHE_MS = 4000;
const STATE_LIVE_SNAPSHOT_STALE_MS = 20000;
const COMPRESSIBLE_EXTENSIONS = new Set(['.html', '.htm', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.webmanifest', '.map']);
const STATIC_GZIP_CACHE_MAX_BYTES = 24 * 1024 * 1024;
const STATIC_GZIP_CACHE_MAX_FILE_BYTES = 4 * 1024 * 1024;
const staticGzipCache = new Map();
let staticGzipCacheBytes = 0;

function createSwrCache(refresh, freshMs, staleMs) {
  let entry = null;
  let inflight = null;
  let generation = 0;
  function run() {
    if (inflight) return inflight;
    const current = generation;
    const pending = Promise.resolve()
      .then(refresh)
      .then((value) => {
        if (current === generation) entry = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        if (inflight === pending) inflight = null;
      });
    inflight = pending;
    return pending;
  }
  return {
    async get() {
      if (entry) {
        const age = Date.now() - entry.at;
        if (age < freshMs) return entry.value;
        if (age < staleMs) {


          const timer = setTimeout(() => { run().catch(() => {}); }, 0);
          timer.unref?.();
          return entry.value;
        }
      }
      return run();
    },
    refresh: run,
    stale() {
      if (entry) entry.at = 0;
    },
    invalidate() {
      generation += 1;
      entry = null;
      inflight = null;
    },
  };
}

const stateCache = createSwrCache(() => buildState(), STATE_CACHE_MS, STATE_STALE_MS);
const liveSnapshotCache = createSwrCache(() => getLiveSnapshot(), LIVE_SNAPSHOT_CACHE_MS, LIVE_SNAPSHOT_STALE_MS);
const stateLiveSnapshotCache = createSwrCache(
  () => getLiveSnapshot({ includeCompleted: true }),
  STATE_LIVE_SNAPSHOT_CACHE_MS,
  STATE_LIVE_SNAPSHOT_STALE_MS
);
const conversationsCache = createSwrCache(() => listConversations(), CONVERSATIONS_CACHE_MS, CONVERSATIONS_STALE_MS);

function invalidateStateCache() {
  stateCache.invalidate();
}

function invalidateConversationCache() {
  conversationsCache.invalidate();
  liveSnapshotCache.invalidate();
  stateLiveSnapshotCache.invalidate();
}

setConversationChangeHook(invalidateConversationCache);

function acceptsGzip(request) {
  return /\bgzip\b/i.test(String((request && request.headers && request.headers['accept-encoding']) || ''));
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function cleanText(value, max = 300) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}






function rateLimitClientIp(request) {
  const remote = String(request.socket && request.socket.remoteAddress || '');
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (loopback) {
    const forwarded = cleanText(request.headers['cf-connecting-ip'], 64);
    if (/^[0-9a-fA-F:.]+$/.test(forwarded)) return forwarded;
  }
  return remote;
}

function normalizeHost(value) {
  return String(value || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

function isLoopbackAddress(value) {
  const address = String(value || '');
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}



function isLocalSetupRequest(request) {
  const remote = request.socket && request.socket.remoteAddress;
  if (!isLoopbackAddress(remote)) return false;
  if (request.headers['cf-connecting-ip'] || request.headers['x-forwarded-for'] || request.headers['forwarded']) return false;
  const hostHeader = String(request.headers.host || '').toLowerCase();
  try {
    const hostName = normalizeHost(new URL(`http://${hostHeader}`).hostname);
    return LOOPBACK_HOSTS.has(hostName);
  } catch {
    return false;
  }
}

function addInterfaceHosts(target) {
  try {
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries || []) {
        if (!entry || typeof entry.address !== 'string' || !entry.address) continue;
        const address = normalizeHost(entry.address.split('%')[0]);
        if (address) target.add(address);
      }
    }
  } catch {   }
  return target;
}

let allowedHostCache = { at: 0, names: new Set(LOOPBACK_HOSTS) };
function allowedHostNames() {
  const now = Date.now();
  if (now - allowedHostCache.at < 30000) return allowedHostCache.names;
  const names = new Set(LOOPBACK_HOSTS);
  try {
    const machineName = normalizeHost(osHostname());
    if (machineName) {
      names.add(machineName);
      names.add(`${machineName}.local`);
    }
  } catch {   }
  addInterfaceHosts(names);
  for (const publicHost of PUBLIC_HOSTS) names.add(publicHost);
  if (!WILDCARD_HOSTS.has(HOST)) {
    const configured = normalizeHost(HOST);
    if (configured) names.add(configured);
  }
  allowedHostCache = { at: now, names };
  return names;
}

function formatHostForUrl(host) {
  const value = String(host || '');
  return value.includes(':') && !value.startsWith('[') ? `[${value}]` : value;
}

function listeningUrls(port, boundAddress) {
  const actualHost = normalizeHost(boundAddress || HOST);
  const hosts = [];
  if (WILDCARD_HOSTS.has(actualHost)) {
    hosts.push('127.0.0.1');
    try {
      for (const entries of Object.values(networkInterfaces())) {
        for (const entry of entries || []) {
          if (!entry || entry.internal) continue;
          if (entry.family !== 'IPv4' && entry.family !== 4) continue;
          if (entry.address && !hosts.includes(entry.address)) hosts.push(entry.address);
        }
      }
    } catch {   }
  } else {
    hosts.push(actualHost === '::1' ? 'localhost' : actualHost);
  }
  return hosts.map((host) => `http://${formatHostForUrl(host)}:${port}`);
}








function probeAddresses(port, host) {
  const addresses = [];
  const add = (address) => {
    if (address && !addresses.includes(address)) addresses.push(address);
  };
  const configured = normalizeHost(host);
  if (configured === 'localhost') {
    add('127.0.0.1');
    add('::1');
  } else if (!WILDCARD_HOSTS.has(configured)) {
    add(configured);
  } else {
    add('127.0.0.1');
    add('::1');
  }


  addInterfaceHosts(new Set()).forEach((address) => {
    if (/^[0-9.]+$/.test(address)) add(address);
  });
  return addresses;
}

function probePort(port, host, { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {




    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const socket = connect({ host, port, autoSelectFamily: false });




    const timer = setTimeout(() => finish({ address: host, reachable: false, reason: 'timeout', unknown: true }), timeoutMs);
    socket.on('connect', () => finish({ address: host, reachable: true, reason: 'answer' }));
    socket.on('error', (error) => {
      const code = error && error.code;

      if (code === 'ECONNREFUSED') {
        finish({ address: host, reachable: false, reason: 'refused' });
        return;
      }
      finish({ address: host, reachable: false, reason: code || 'error', unknown: true });
    });
  });
}

async function findPortOccupants(port, host) {
  const addresses = probeAddresses(port, host);
  const results = await Promise.all(addresses.map((address) => probePort(port, address)));
  return { addresses, results };
}

function stalePortMessage(port, host, answered) {
  const seen = answered.map((result) => `${formatHostForUrl(result.address)}:${port} (${result.reason})`).join(', ');
  const steps = [
    'Close every Harbor window or terminal that runs server.mjs, then start Harbor exactly once.',
    `Windows: run restart-lan.cmd (wrapper for scripts/restart-harbor.ps1). It stops only node server.mjs listeners on port ${port} and starts Harbor again.`,
    `Or find and stop it yourself: netstat -ano | findstr ":${port}" on Windows, lsof -nP -iTCP:${port} -sTCP:LISTEN on macOS/Linux. Harbor never stops processes on its own.`,
  ];
  if (port !== 5573) steps.splice(1, 1);
  if (!WILDCARD_HOSTS.has(normalizeHost(host))) {
    steps.push('To run this instance on another port, set HARBOR_PORT, for example HARBOR_PORT=5580.');
  }
  const lines = [
    `Harbor cannot start: port ${port} is already in use. Something answered on ${seen}.`,
    'Only one Harbor instance should run at a time. An older Harbor started before this update',
    '(for example the old LAN mode that bound 0.0.0.0) keeps the port. Windows lets a new Harbor',
    'bind 127.0.0.1 beside it, so LAN requests keep reaching the stale server and newer API',
    'routes return 404.',
    'How to fix:',
    ...steps.map((line, index) => `  ${index + 1}. ${line}`),
  ];
  return lines;
}

function zeroTokens() {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}

function canonicalModelProvider(model) {
  if (!model || typeof model !== 'object' || Array.isArray(model)) return model;
  const provider = resolveProviderId(model.provider);
  if (!provider || provider === model.provider) return model;
  return { ...model, provider };
}

function canonicalModels(models) {
  return Array.isArray(models) ? models.map(canonicalModelProvider) : [];
}

function emptyProvider(definition, status, message) {
  return {
    id: definition.id,
    name: definition.name,
    status,
    tokens: zeroTokens(),
    costUsd: null,
    sessions: [],
    limits: [],
    models: [],
    agents: [],
    notes: [],
    errors: message ? [message] : [],
  };
}

function normalizeCollectorResult(definition, value) {
  if (Array.isArray(value)) {
    value = value.find((entry) => entry && entry.id === definition.id) || value[0];
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return emptyProvider(definition, 'error', `Collector ${definition.id} returned an invalid snapshot`);
  }

  return {
    ...value,
    id: typeof value.id === 'string' && value.id.trim() ? value.id.trim() : definition.id,
    name: typeof value.name === 'string' && value.name.trim() ? value.name.trim() : definition.name,
    status: typeof value.status === 'string' && value.status.trim() ? value.status.trim() : 'unknown',
    tokens: value.tokens && typeof value.tokens === 'object' && !Array.isArray(value.tokens)
      ? value.tokens
      : zeroTokens(),
    sessions: Array.isArray(value.sessions) ? value.sessions : [],
    limits: Array.isArray(value.limits) ? value.limits : [],
    models: canonicalModels(value.models),
    agents: Array.isArray(value.agents) ? value.agents : [],
    notes: Array.isArray(value.notes) ? value.notes : [],
    errors: Array.isArray(value.errors) ? value.errors : [],
  };
}

async function loadCollector(definition) {
  const filePath = path.join(ROOT, 'collectors', definition.file);
  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      return emptyProvider(definition, 'pending', `Collector ${definition.file} is not installed yet`);
    }
  } catch {
    return emptyProvider(definition, 'pending', `Collector ${definition.file} is not installed yet`);
  }

  try {
    const moduleUrl = new URL(`./collectors/${definition.file}`, import.meta.url);
    const module = await import(moduleUrl.href);
    const collect = typeof module.collect === 'function'
      ? module.collect
      : typeof module.default?.collect === 'function'
        ? module.default.collect
        : null;
    if (!collect) {
      return emptyProvider(definition, 'error', `Collector ${definition.id} does not export collect()`);
    }
    return normalizeCollectorResult(definition, await collect());
  } catch (error) {
    return emptyProvider(
      definition,
      'error',
      `Collector ${definition.id} failed: ${cleanText(error && error.message, 220) || 'unknown error'}`,
    );
  }
}

async function runCollectors() {
  return { providers: await Promise.all(COLLECTORS.map((definition) => loadCollector(definition))) };
}



async function loadLiveAgents(definition) {
  const filePath = path.join(ROOT, 'collectors', 'live.mjs');
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return { agents: [], notes: [], errors: [] };
  } catch {
    return { agents: [], notes: [], errors: [] };
  }

  try {
    const moduleUrl = new URL('./collectors/live.mjs', import.meta.url);
    const module = await import(moduleUrl.href);
    const scan = typeof module.collectLiveAgents === 'function'
      ? module.collectLiveAgents
      : typeof module.default === 'function'
        ? module.default
        : null;
    if (!scan) {
      return { agents: [], notes: [], errors: [`Collector ${definition.id} does not export collectLiveAgents()`] };
    }
    const value = await scan();
    return {
      agents: Array.isArray(value && value.agents) ? value.agents : [],
      notes: Array.isArray(value && value.notes) ? value.notes : [],
      errors: Array.isArray(value && value.errors) ? value.errors : [],
    };
  } catch (error) {
    return {
      agents: [],
      notes: [],
      errors: [`Collector ${definition.id} failed: ${cleanText(error && error.message, 220) || 'unknown error'}`],
    };
  }
}



function warmLiveAgents(definition) {
  if (liveInflight || (liveCache && Date.now() - liveCache.at < LIVE_WARM_MS)) return;
  const generation = liveGeneration;
  const pending = loadLiveAgents(definition)
    .then((value) => {
      if (generation === liveGeneration) {
        liveCache = { at: Date.now(), value };
      }
      return value;
    })
    .catch(() => null)
    .finally(() => {
      if (liveInflight === pending) liveInflight = null;
    });
  liveInflight = pending;
}

async function getLiveAgents(definition) {
  if (!liveCache && liveInflight) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, LIVE_WAIT_MS, null);
      timer.unref?.();
    });
    await Promise.race([liveInflight, timeout]);
    clearTimeout(timer);
  }
  return liveCache ? liveCache.value : null;
}

function invalidateCollectors() {
  collectorGeneration += 1;
  collectorCache = null;
  collectorInflight = null;
  liveGeneration += 1;
  liveCache = null;
  liveInflight = null;
  stateCache.invalidate();
  stateLiveSnapshotCache.invalidate();
}

async function getCollectorState() {
  if (collectorCache && Date.now() - collectorCache.at < COLLECTOR_CACHE_MS) {
    return collectorCache.value;
  }
  if (collectorInflight) return collectorInflight;

  const generation = collectorGeneration;
  const pending = (async () => {
    const value = await runCollectors();
    if (generation === collectorGeneration) {
      collectorCache = { at: Date.now(), value };
    }
    return value;
  })();

  collectorInflight = pending;
  try {
    return await pending;
  } finally {
    if (collectorInflight === pending) collectorInflight = null;
  }
}

async function loadCatalog(notes, detected) {
  try {
    const moduleUrl = new URL('./catalog.mjs', import.meta.url);
    const module = await import(moduleUrl.href);
    if (typeof module.getCatalog !== 'function') {
      throw new Error('getCatalog() is not exported');
    }
    const catalog = module.getCatalog({ detected: detected ? Array.from(detected) : undefined });
    if (!catalog || !Array.isArray(catalog.providers) || !Array.isArray(catalog.models)) {
      throw new Error('catalog shape is invalid');
    }
    return { providers: catalog.providers, models: catalog.models };
  } catch (error) {
    notes.push(`Catalog unavailable: ${cleanText(error && error.message, 180) || 'unknown error'}`);
    return { providers: [], models: [] };
  }
}

async function loadCcUsage(notes) {
  try {
    const fileUrl = new URL('./collectors/ccusage.mjs', import.meta.url);
    const info = await stat(fileUrl);
    if (!info.isFile()) return null;
    const module = await import(fileUrl.href);
    if (typeof module.collectCCUsage !== 'function') return null;
    const value = await module.collectCCUsage({ dataDir: DATA_DIR });
    if (value && Array.isArray(value.errors)) {
      for (const error of value.errors.slice(0, 3)) notes.push(`ccusage: ${cleanText(error, 180)}`);
    }
    return value;
  } catch (error) {
    notes.push(`ccusage unavailable: ${cleanText(error && error.message, 180) || 'unknown error'}`);
    return null;
  }
}

function providerFromUsageSource(id, usage) {
  const name = usageSourceName(id) || id;
  const hasUsage = Boolean(usage && usage.detected);
  const total = hasUsage ? Number(usage.totalTokens) || 0 : 0;
  return normalizeCollectorResult({ id, name }, {
    id,
    name,
    status: 'local',
    tokens: {
      input: hasUsage ? Number(usage.inputTokens) || 0 : 0,
      output: hasUsage ? Number(usage.outputTokens) || 0 : 0,
      reasoning: 0,
      cacheRead: hasUsage ? Number(usage.cacheReadTokens) || 0 : 0,
      cacheWrite: hasUsage ? Number(usage.cacheCreationTokens) || 0 : 0,
      total,
    },
    costUsd: hasUsage && Number.isFinite(Number(usage.totalCost)) ? Number(usage.totalCost) : null,
    sessions: [],
    limits: [],
    models: [],
    agents: [],
    notes: [hasUsage ? 'Usage read from ccusage for this local source.' : 'Local usage files detected.'],
    errors: [],
  });
}

function ccusageSummary(provider) {
  return {
    detected: Boolean(provider.detected),
    totalTokens: Number(provider.totalTokens) || 0,
    inputTokens: Number(provider.inputTokens) || 0,
    outputTokens: Number(provider.outputTokens) || 0,
    cacheReadTokens: Number(provider.cacheReadTokens) || 0,
    cacheCreationTokens: Number(provider.cacheCreationTokens) || 0,
    totalCost: Number.isFinite(Number(provider.totalCost)) ? Number(provider.totalCost) : null,
    days: Number(provider.days) || 0,
    sessions: Number.isFinite(Number(provider.sessions)) ? Number(provider.sessions) : null,
    lastActiveAt: provider.lastActiveAt || null,
    sources: Array.isArray(provider.sources) ? provider.sources : [],
  };
}



function reconcileWithCcusage(provider, ccusage) {
  if (!provider || !ccusage || !ccusage.providers) return;
  const usage = ccusage.providers[provider.id];
  if (usage && usage.detected) {
    provider.ccusage = ccusageSummary(usage);
    const current = Number(provider.tokens && provider.tokens.total);
    const target = Number(usage.totalTokens);
    if (target > 0 && Number.isFinite(target) && Math.abs((Number.isFinite(current) ? current : 0) - target) > 0) {
      const reasoning = Number(provider.tokens && provider.tokens.reasoning) || 0;
      const ccInput = Number(usage.inputTokens) || 0;
      const ccOutput = Number(usage.outputTokens) || 0;
      const cacheRead = Number(usage.cacheReadTokens) || 0;
      const cacheWrite = Number(usage.cacheCreationTokens) || 0;


      let output = ccOutput;
      let parts = ccInput + output + reasoning + cacheRead + cacheWrite;
      if (parts !== target && reasoning > 0) {
        const adjusted = Math.max(0, ccOutput - reasoning);
        const candidate = ccInput + adjusted + reasoning + cacheRead + cacheWrite;
        if (candidate === target) { output = adjusted; parts = candidate; }
      }
      if (parts === target) {
        provider.tokens = { input: ccInput, output, reasoning, cacheRead, cacheWrite, total: target };
        provider.notes = Array.isArray(provider.notes) ? provider.notes : [];
        provider.notes.push(`Token totals reconciled with ccusage (${target.toLocaleString('en-US')} tokens).`);
      } else {
        provider.notes = Array.isArray(provider.notes) ? provider.notes : [];
        provider.notes.push(`ccusage reports ${target.toLocaleString('en-US')} tokens but its breakdown does not add up; kept local collector totals.`);
      }
    }
  }
  if (provider.id === 'deepai' && ccusage.providers.pi && ccusage.providers.pi.detected) {
    provider.ccusage = {
      ...ccusageSummary(ccusage.providers.pi),
      agent: 'pi',
      note: 'ccusage counts pi-direct DeepAI sessions only; the DeepAI collector adds DSH sessions.',
    };
  }
}

const DEEPAI_MODEL_LABELS = {
  'deepseek-v4.1-flash': 'DeepSeek V4.1 Flash 1214',
  'deepseek-v4.1-flash-fast': 'DeepSeek V4.1 Flash 1017 Fast',
  'deepseek-v4.1-flash-1214': 'DeepSeek V4.1 Flash 1214',
  'muse-ember': 'Meta Muse Ember 1.1',
  'muse-spark-1.3': 'Muse Spark 1.3',
  'muse-wonder': 'Muse Wonder',
};

async function readJsonArray(filePath, label, notes) {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'));
    if (!Array.isArray(parsed)) {
      notes.push(`${label} is not an array`);
      return [];
    }
    return parsed;
  } catch (error) {
    if (!error || error.code !== 'ENOENT') {
      notes.push(`${label} could not be read`);
    }
    return [];
  }
}

function textField(value, fallback = '') {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function deepAiAgents(entries, provider) {
  const agents = [];
  const sessionsByThread = new Map();
  if (provider && Array.isArray(provider.sessions)) {
    for (const session of provider.sessions) {
      if (session && session.kind === 'thread' && session.id) sessionsByThread.set(String(session.id), session);
    }
  }
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const threadId = textField(entry.threadId);
    if (!threadId) continue;
    const session = sessionsByThread.get(threadId) || null;
    const rawTitle = textField(entry.title);
    const title = rawTitle && rawTitle !== threadId && !rawTitle.startsWith('mcp:')
      ? rawTitle
      : textField(session && session.title) || rawTitle || 'DeepAI thread';
    const model = textField(entry.model) || textField(session && session.model) || 'deepseek-v4.1-flash';
    const modelName = textField(entry.modelName) || DEEPAI_MODEL_LABELS[model] || model;
    const cwd = textField(entry.cwd) || PROJECT_CWD;
    agents.push({
      id: `deepai:${threadId}`,
      name: title,
      provider: 'deepai',
      providerName: 'DeepAI',
      model,
      modelName,
      effort: textField(entry.effort) || textField(session && session.effort) || null,
      status: textField(entry.status) || 'running',
      task: title,
      role: textField(entry.role) || 'Swarm agent',
      cwd,
      runtime: 'DeepAI Code desktop (local)',
      host: '127.0.0.1',
      startedAt: textField(entry.startedAt) || null,
      threadId,
      link: `t3-thread://v1/${threadId}`,
      chatUrl: `t3-thread://v1/${threadId}`,
      codeUrl: `vscode://file/${cwd.replace(/\\/g, '/')}`,
      source: 'DeepAI Code local state',
    });
  }
  return agents;
}

function freebuffAgents(entries) {
  const agents = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const name = textField(entry.title) || textField(entry.name) || textField(entry.agent, 'Freebuff agent');
    const rawStatus = textField(entry.status, 'starting').toLowerCase();
    const status = rawStatus === 'starting' || rawStatus === 'configured' ? 'starting' : rawStatus;
    const agentId = textField(entry.agent) || textField(entry.sessionId) || textField(entry.threadId) || name;
    const cwd = textField(entry.cwd) || PROJECT_CWD;
    agents.push({
      id: `freebuff:${agentId}`,
      name,
      provider: 'freebuff',
      providerName: 'Freebuff',
      model: textField(entry.model) || null,
      modelName: textField(entry.modelName) || textField(entry.model) || null,
      effort: textField(entry.effort) || null,
      status,
      task: textField(entry.task) || name,
      role: textField(entry.role) || 'Swarm agent',
      cwd,
      runtime: textField(entry.runtime) || 'Freebuff CLI (local)',
      host: '127.0.0.1',
      startedAt: textField(entry.startedAt) || null,
      threadId: textField(entry.threadId) || null,
      link: textField(entry.link) || null,
      chatUrl: textField(entry.chatUrl) || 'freebuff://',
      codeUrl: textField(entry.codeUrl) || `vscode://file/${cwd.replace(/\\/g, '/')}`,
      source: 'Freebuff MCP CLI',
    });
  }
  return agents;
}

function normalizeHistoryAgents(entries) {
  const agents = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const provider = textField(entry.provider, 'deepai');
    const providerName = textField(entry.providerName, provider === 'deepai' ? 'DeepAI' : provider);
    const name = textField(entry.name) || textField(entry.title, 'Completed agent');
    const threadId = textField(entry.threadId);
    const id = textField(entry.id) || `${provider}:${threadId || name}`;
    const cwd = textField(entry.cwd) || PROJECT_CWD;
    const chatUrl = textField(entry.chatUrl) || textField(entry.link) || (threadId ? `t3-thread://v1/${threadId}` : null);
    agents.push({
      ...entry,
      id,
      name,
      provider,
      providerName,
      task: textField(entry.task) || name,
      role: textField(entry.role, 'Swarm agent'),
      status: textField(entry.status, 'completed'),
      cwd,
      runtime: textField(entry.runtime, provider === 'deepai' ? 'DeepAI Code desktop (local)' : 'Local runtime'),
      host: textField(entry.host, '127.0.0.1'),
      threadId,
      link: textField(entry.link) || chatUrl,
      chatUrl,
      codeUrl: textField(entry.codeUrl) || `vscode://file/${cwd.replace(/\\/g, '/')}`,
      source: textField(entry.source, provider === 'deepai' ? 'DeepAI Code local state' : providerName),
    });
  }
  return agents;
}

function normalizeCollectedAgent(agent, provider) {
  const fallbackName = provider.name;
  const rawModel = typeof agent.model === 'object' && agent.model
    ? textField(agent.model.id) || textField(agent.model.name)
    : agent.model;
  return {
    ...agent,
    id: textField(agent.id),
    name: textField(agent.name) || textField(agent.title),
    provider: textField(agent.provider, provider.id),
    providerName: textField(agent.providerName, provider.name),
    model: textField(rawModel) || null,
    modelName: textField(agent.modelName) || textField(rawModel) || null,
    effort: textField(agent.effort) || null,
    status: textField(agent.status, 'unknown'),
    task: textField(agent.task),
    startedAt: textField(agent.startedAt) || null,
    threadId: textField(agent.threadId) || null,
    link: typeof agent.link === 'string' ? agent.link : null,
    source: textField(agent.source, provider.name),
  };
}

function enrichAgents(agents, snapshots) {
  if (!Array.isArray(snapshots) || !snapshots.length) return agents;
  const byKey = new Map();
  for (const snap of snapshots) {
    if (!snap || !snap.provider) continue;
    const provider = keyOf(snap.provider);
    for (const id of [snap.threadId, snap.conversationId, snap.registryThreadId]) {
      if (id) byKey.set(`${provider}|${id}`, snap);
    }
  }
  for (const agent of agents) {
    const provider = keyOf(agent.provider);
    const ids = [agent.threadId, agent.conversationId].filter(Boolean);
    let snap = null;
    for (const id of ids) {
      snap = byKey.get(`${provider}|${id}`);
      if (snap) break;
    }
    if (!snap) continue;
    if (snap.conversationId) agent.conversationId = snap.conversationId;
    if (agent.provider === 'freebuff' && snap.conversationId) agent.threadId = snap.conversationId;
    if (snap.lastMessage) agent.lastMessage = snap.lastMessage;
    if (snap.lastMessageAt) agent.lastMessageAt = snap.lastMessageAt;
    if (snap.activity) agent.activity = snap.activity;
    if (Array.isArray(snap.changedFiles)) agent.changedFiles = snap.changedFiles;
    if (snap.model && (!agent.model || agent.model === 'unknown')) {
      agent.model = snap.model;
      agent.modelName = snap.modelName || agent.modelName;
    }
    if (snap.effort && !agent.effort) agent.effort = snap.effort;
    if (snap.updatedAt) agent.updatedAt = snap.updatedAt;
    if (snap.status && ['running', 'starting', 'completed', 'error', 'failed', 'archived'].includes(String(snap.status).toLowerCase())) {
      agent.status = snap.status;
    }
  }
  return agents;
}

function buildUsageSeries(providers) {
  const out = { generatedAt: new Date().toISOString(), providers: {} };
  const tokenCount = (value) => {
    const count = Number(value);
    return Number.isFinite(count) && count > 0 ? count : 0;
  };
  const readModelTokens = (raw, totalOverride) => {
    const source = raw && typeof raw === 'object' ? raw : {};
    const input = tokenCount(source.input);
    const output = tokenCount(source.output);
    const reasoning = tokenCount(source.reasoning);
    const cacheRead = tokenCount(source.cacheRead);
    const cacheWrite = tokenCount(source.cacheWrite);
    const reported = tokenCount(source.total) || input + output + reasoning + cacheRead + cacheWrite;
    const total = totalOverride !== undefined && totalOverride !== null ? tokenCount(totalOverride) || reported : reported;
    return { input, output, reasoning, cacheRead, cacheWrite, total };
  };
  const cleanModel = (raw) => {
    if (!raw || typeof raw !== 'object') return null;
    const source = raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : raw;
    const toks = readModelTokens(source, raw.totalTokens);
    if (!(toks.total > 0)) return null;
    const id = String(raw.id || raw.model || raw.name || 'unknown').trim().slice(0, 120) || 'unknown';
    const name = String(raw.name || raw.modelName || '').trim().slice(0, 160);
    return { id, ...(name ? { name } : {}), ...toks };
  };
  for (const provider of providers) {
    if (!provider || !provider.id) continue;
    const sessions = Array.isArray(provider.sessions) ? provider.sessions : [];
    const sessionPoints = [];
    for (const session of sessions) {
      if (!session || typeof session !== 'object') continue;
      const rawTokens = session.tokens && typeof session.tokens === 'object' ? session.tokens : {};
      const components = readModelTokens(rawTokens);
      const total = tokenCount(session.totalTokens ?? rawTokens.total) || components.total;
      if (!(total > 0)) continue;
      const ts = Date.parse((session.updatedAt || session.createdAt) || '');
      if (!Number.isFinite(ts)) continue;
      const model = String(session.model || session.modelId || session.modelName || '').trim().slice(0, 120);
      const modelName = String(session.modelName || '').trim().slice(0, 160);
      sessionPoints.push({
        ts,
        tokens: total,
        ...(model ? { model } : {}),
        ...(modelName ? { modelName } : {}),
        breakdown: {
          input: components.input,
          output: components.output,
          reasoning: components.reasoning,
          cacheRead: components.cacheRead,
          cacheWrite: components.cacheWrite,
        },
      });
    }
    sessionPoints.sort((a, b) => a.ts - b.ts);
    let daily = [];
    let hourly = [];
    let source = 'session timestamps';
    const series = provider.usageSeries;
    if (series && Array.isArray(series.buckets) && series.buckets.length) {
      daily = series.buckets
        .map((bucket) => {
          const date = String(bucket.date || '');
          const tokens = Number(bucket.tokens) || 0;
          const models = Array.isArray(bucket.models)
            ? bucket.models.map(cleanModel).filter(Boolean).sort((a, b) => b.total - a.total)
            : [];
          return models.length ? { date, tokens, models } : { date, tokens };
        })
        .filter((bucket) => bucket.date && bucket.tokens > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
      source = series.source || 'usage records';
    }
    if (series && Array.isArray(series.hourly) && series.hourly.length) {
      hourly = series.hourly
        .map((bucket) => ({ hour: String(bucket.hour || ''), tokens: Number(bucket.tokens) || 0 }))
        .filter((bucket) => /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(bucket.hour) && bucket.tokens > 0)
        .sort((a, b) => a.hour.localeCompare(b.hour));
    }
    if (!daily.length) {
      const byDate = new Map();
      const byDateModels = new Map();
      for (const point of sessionPoints) {
        const date = new Date(point.ts).toISOString().slice(0, 10);
        byDate.set(date, (byDate.get(date) || 0) + point.tokens);
        const key = point.model || 'unknown';
        let modelMap = byDateModels.get(date);
        if (!modelMap) {
          modelMap = new Map();
          byDateModels.set(date, modelMap);
        }
        const existing = modelMap.get(key) || {
          id: key,
          ...(point.modelName ? { name: point.modelName } : {}),
          input: 0,
          output: 0,
          reasoning: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0,
        };
        existing.input += point.breakdown?.input || 0;
        existing.output += point.breakdown?.output || 0;
        existing.reasoning += point.breakdown?.reasoning || 0;
        existing.cacheRead += point.breakdown?.cacheRead || 0;
        existing.cacheWrite += point.breakdown?.cacheWrite || 0;
        existing.total += point.tokens;
        modelMap.set(key, existing);
      }
      daily = [...byDate.entries()]
        .map(([date, tokens]) => {
          const models = [...((byDateModels.get(date) || new Map()).values())].sort((a, b) => b.total - a.total);
          return models.length ? { date, tokens, models } : { date, tokens };
        })
        .sort((a, b) => a.date.localeCompare(b.date));
    }
    if (!hourly.length) {
      const byHour = new Map();
      for (const point of sessionPoints) {
        const hour = new Date(point.ts).toISOString().slice(0, 13);
        byHour.set(hour, (byHour.get(hour) || 0) + point.tokens);
      }
      hourly = [...byHour.entries()].map(([hour, tokens]) => ({ hour, tokens })).sort((a, b) => a.hour.localeCompare(b.hour));
    }
    out.providers[provider.id] = { daily, hourly, sessions: sessionPoints, source };
  }
  return out;
}

function sortAgents(agents) {
  return agents.sort((left, right) => {
    const leftRunning = String(left.status || '').toLowerCase() === 'running' ? 0 : 1;
    const rightRunning = String(right.status || '').toLowerCase() === 'running' ? 0 : 1;
    if (leftRunning !== rightRunning) return leftRunning - rightRunning;

    const leftTime = Date.parse(left.startedAt || '');
    const rightTime = Date.parse(right.startedAt || '');
    const leftValid = Number.isFinite(leftTime);
    const rightValid = Number.isFinite(rightTime);
    if (leftValid && rightValid && leftTime !== rightTime) return rightTime - leftTime;
    if (leftValid && !rightValid) return -1;
    if (!leftValid && rightValid) return 1;
    return 0;
  });
}

function keyOf(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isLoopbackRequest(request) {
  const remote = String((request.socket && request.socket.remoteAddress) || '');
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}

function termuxBridgeToken(request) {
  const header = String(request.headers['x-harbor-bridge-token'] || '').trim();
  if (header) return header;
  const auth = String(request.headers.authorization || request.headers.Authorization || '').trim();
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  return match ? match[1].trim() : '';
}

function normalizeStatus(provider, status) {
  const raw = String(status || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!raw) return 'unknown';
  if (provider === 'freebuff' && (raw === 'starting' || raw === 'configured')) return 'starting';
  return raw;
}

function livePid(agent) {
  const pid = agent && agent.pid;
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function mergeLiveAgents(agents, live) {
  if (!live) return agents;
  const notes = agents.notes;
  const providersById = new Map();
  const providersByKey = new Map();
  for (const provider of agents.providers) {
    providersById.set(provider.id, provider);
    providersByKey.set(keyOf(provider.id), provider);
    providersByKey.set(keyOf(provider.name), provider);
  }

  const byId = new Map();
  const byThread = new Map();
  const pids = new Set();
  for (const agent of agents.list) {
    byId.set(agent.id, agent);
    if (agent.threadId) byThread.set(`${agent.provider}|${agent.threadId}`, agent);
    const pid = livePid(agent);
    if (pid !== null) pids.add(pid);
  }

  for (const entry of live.agents) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (entry.shared === true) continue;
    const providerId = textField(entry.provider);
    const provider = providersById.get(providerId) || providersByKey.get(keyOf(providerId));
    if (!provider) continue;

    const agent = normalizeCollectedAgent(entry, provider);
    const pid = livePid(entry);
    const isProcess = Boolean(textField(agent.id).startsWith('proc:')) || pid !== null;
    const threadKey = agent.threadId ? `${provider.id}|${agent.threadId}` : '';
    agent.provider = provider.id;
    agent.providerName = provider.name;
    agent.status = normalizeStatus(provider.id, agent.status);
    if (!agent.name) agent.name = pid !== null ? `${provider.name} process` : `${provider.name} agent`;
    if (!agent.task) agent.task = agent.name;
    if (!agent.source) agent.source = 'Local process scan';
    if (threadKey && byThread.has(threadKey)) continue;

    if (isProcess) {
      if (pid !== null && pids.has(pid)) continue;
      agent.id = agent.id || `proc:${pid}:${provider.id}`;
      if (!textField(entry.source)) agent.source = 'Local process scan';
      if (byId.has(agent.id)) continue;
      if (pid !== null) pids.add(pid);
      if (provider.id === 'deepai') {
        agent.model ||= 'deepseek-v4.1-flash';
        agent.modelName ||= 'DeepSeek V4.1 Flash 1214';
      }
      byId.set(agent.id, agent);
      if (threadKey) byThread.set(threadKey, agent);
      agents.list.push(agent);
      continue;
    }

    if (byId.has(agent.id)) continue;
    byId.set(agent.id, agent);
    if (threadKey) byThread.set(threadKey, agent);
    agents.list.push(agent);
  }

  for (const error of live.errors) notes.push(cleanText(error, 200));
  return agents;
}

function hasProviderCost(provider) {
  if (!provider || typeof provider !== 'object') return false;
  if (provider.costUsd !== null && provider.costUsd !== undefined) {
    const cost = Number(provider.costUsd);
    if (Number.isFinite(cost) && cost >= 0) return true;
  }
  if (provider.ccusage && provider.ccusage.totalCost !== null && provider.ccusage.totalCost !== undefined) {
    const ccusageCost = Number(provider.ccusage.totalCost);
    if (Number.isFinite(ccusageCost) && ccusageCost >= 0) return true;
  }
  return false;
}

function freebuffSavedCost(provider) {
  if (!provider || typeof provider !== 'object') return null;
  const usage = provider.accountUsage && typeof provider.accountUsage === 'object' ? provider.accountUsage : null;
  const lifetime = usage && usage.lifetime && typeof usage.lifetime === 'object' ? usage.lifetime : null;
  if (!lifetime) return null;
  const saved = Number(lifetime.costUsd);
  return Number.isFinite(saved) && saved >= 0 ? saved : null;
}

function estimateMissingProviderCosts(providers) {
  if (!Array.isArray(providers)) return;
  for (const provider of providers) {
    if (!provider || !provider.id) continue;
    if (hasProviderCost(provider)) continue;
    if (provider.id === 'freebuff' && freebuffSavedCost(provider) !== null) continue;
    const estimate = estimateProviderUsageCost(provider);
    if (!estimate || estimate.costUsd === null) continue;
    provider.costUsd = estimate.costUsd;
    provider.costEstimated = true;
    provider.costSource = estimate.source;
    if (!estimate.complete) provider.costEstimatedPartial = true;
    provider.notes = Array.isArray(provider.notes) ? provider.notes : [];
    const suffix = estimate.complete ? '' : ` (partial; unpriced: ${estimate.unpricedModels.join(', ')})`;
    provider.notes.push(`Usage cost estimated at published API list prices: $${estimate.costUsd.toFixed(4)}${suffix}.`);
  }
}

async function buildState() {
  const notes = [];
  warmLiveAgents(LIVE_DEFINITION);
  const [collectorState, connections, deepAiEntries, freebuffEntries, historyEntries, live, ccusage, localDetection, liveSnapshot] = await Promise.all([
    getCollectorState(),
    getConnections().catch((error) => {
      notes.push(`Connections unavailable: ${cleanText(error && error.message, 180) || 'unknown error'}`);
      return [];
    }),
    readJsonArray(DEEPAI_THREADS_PATH, 'DeepAI thread state', notes),
    readJsonArray(FREEBUFF_AGENTS_PATH, 'Freebuff agent state', notes),
    readJsonArray(AGENT_HISTORY_PATH, 'Agent history', notes),
    getLiveAgents(LIVE_DEFINITION),
    loadCcUsage(notes),
    Promise.resolve(detectInstalledProviders()),
    stateLiveSnapshotCache.get().catch(() => ({ agents: [] })),
  ]);

  const detection = detectInstalledProviders({ ccusage: ccusage && ccusage.providers });
  const activeIds = new Set(detection.ids);
  for (const connection of connections) {
    if (connection && connection.id) activeIds.add(connection.id);
  }
  for (const provider of collectorState.providers) {
    if (!provider || !provider.id) continue;
    if (provider.status === 'local' && provider.id !== 'claude') activeIds.add(provider.id);
    if (provider.id === 'claude' && detection.programs.claude.detected) activeIds.add('claude');
  }
  const providers = collectorState.providers.filter((provider) => activeIds.has(provider.id));
  const covered = new Set(collectorState.providers.map((provider) => provider.id));
  for (const id of detection.ids) {
    if (covered.has(id)) continue;

    const piSources = id === 'pi' && Array.isArray(detection.programs.pi?.sources) ? detection.programs.pi.sources : [];
    if (id === 'pi' && piSources.length && piSources.every((value) => /deepai-code/i.test(value))) continue;
    const usage = ccusage && ccusage.providers ? ccusage.providers[id] : null;
    providers.push(providerFromUsageSource(id, usage));
  }
  for (const provider of providers) reconcileWithCcusage(provider, ccusage);
  estimateMissingProviderCosts(providers);
  const catalog = await loadCatalog(notes, activeIds);
  const deepaiProvider = providers.find((provider) => provider.id === 'deepai') || null;

  const byId = new Map();
  const addAgent = (agent) => {
    if (agent && !byId.has(agent.id)) byId.set(agent.id, agent);
  };

  for (const agent of deepAiAgents(deepAiEntries, deepaiProvider)) addAgent(agent);
  for (const agent of freebuffAgents(freebuffEntries)) addAgent(agent);
  for (const provider of providers) {
    for (const rawAgent of provider.agents) {
      if (!rawAgent || typeof rawAgent !== 'object' || Array.isArray(rawAgent)) continue;
      const agent = normalizeCollectedAgent(rawAgent, provider);
      if (!agent.id) {
        agent.id = `${provider.id}:${agent.threadId || agent.startedAt || agent.name}`;
      }


      agent.name ||= agent.task || `${provider.name} agent`;
      agent.task ||= agent.name;
      agent.modelName ||= agent.model;
      agent.source ||= provider.name;
      agent.link ??= null;
      agent.status ||= 'unknown';
      addAgent(agent);
    }
  }

  for (const agent of normalizeHistoryAgents(historyEntries)) addAgent(agent);
  const liveProviders = providers.slice();
  if (!liveProviders.some((provider) => provider.id === 'freebuff')) {
    liveProviders.push({ id: 'freebuff', name: 'Freebuff' });
  }
  const agents = mergeLiveAgents({ list: [...byId.values()], providers: liveProviders }, live);
  enrichAgents(agents.list, liveSnapshot && liveSnapshot.agents);

  return {
    generatedAt: new Date().toISOString(),
    cwd: PROJECT_CWD,
    agents: sortAgents(agents.list),
    providers,
    usageSeries: buildUsageSeries(providers),
    connections,
    catalog,
    detectedProviders: Array.from(activeIds),
    detection: Object.fromEntries(Object.entries(detection.programs).map(([id, info]) => [id, {
      detected: Boolean(info.detected),
      viaCcusage: Boolean(info.viaCcusage),
      reason: info.reason,
    }])),
    ccusage: ccusage ? {
      available: Boolean(ccusage.available),
      generatedAt: ccusage.generatedAt || null,
      source: ccusage.source || null,
      detected: Array.isArray(ccusage.detected) ? ccusage.detected : [],
    } : null,
    notes,
  };
}

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  let body = Buffer.from(JSON.stringify(payload));
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  };
  if (body.length >= 1024 && acceptsGzip(response.req)) {
    body = gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = headers['Vary'] ? `${headers['Vary']}, Accept-Encoding` : 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;
  response.writeHead(statusCode, headers);
  if (response.req.method === 'HEAD') {
    response.end();
  } else {
    response.end(body);
  }
}

function sendText(response, statusCode, text, extraHeaders = {}) {
  const body = `${text}\n`;
  response.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  if (response.req.method === 'HEAD') {
    response.end();
  } else {
    response.end(body);
  }
}

function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const limit = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0 ? Number(maxBytes) : MAX_BODY_BYTES;
  return new Promise((resolve, reject) => {
    const contentType = String(request.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      request.resume();
      reject(new HttpError(415, 'Content-Type must be application/json'));
      return;
    }
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      request.resume();
      reject(new HttpError(413, `Request body is too large (${Math.round(limit / 1024)}KB max)`));
      return;
    }

    const chunks = [];
    let size = 0;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    request.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        chunks.length = 0;
        fail(new HttpError(413, `Request body is too large (${Math.round(limit / 1024)}KB max)`));
        return;
      }
      chunks.push(chunk);
    });

    request.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text));
      } catch {
        reject(new HttpError(400, 'Invalid JSON body'));
      }
    });

    request.on('error', () => {
      fail(new HttpError(400, 'Could not read request body'));
    });
  });
}

function readRawBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const limit = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0 ? Number(maxBytes) : MAX_ATTACHMENT_BYTES;
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      request.resume();
      reject(new HttpError(413, 'File is too large (12MB max)'));
      return;
    }

    const chunks = [];
    let size = 0;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    request.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        chunks.length = 0;
        fail(new HttpError(413, 'File is too large (12MB max)'));
        return;
      }
      chunks.push(chunk);
    });

    request.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    request.on('error', () => {
      fail(new HttpError(400, 'Could not read the uploaded file'));
    });
  });
}

function providerFromPath(pathname) {
  const prefix = '/api/connections/';
  if (!pathname.startsWith(prefix)) return '';
  const raw = pathname.slice(prefix.length);
  if (!raw || raw.includes('/')) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return '';
  }
}

function identity() {
  return {
    service: 'harbor',
    apiVersion: API_VERSION,
    serverVersion: SERVER_VERSION,
    startedAt: new Date(STARTED_AT).toISOString(),
    pid: process.pid,
  };
}

function authErrorHeaders(error) {
  return error && error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {};
}

function authErrorPayload(error) {
  const payload = {
    ok: false,
    error: error && error.message ? error.message : 'Authentication failed',
    code: error && error.code ? error.code : 'auth_error',
  };
  if (error && Number.isFinite(error.retryAfter) && error.retryAfter > 0) payload.retryAfter = error.retryAfter;
  if (error && error.attemptsRemaining !== undefined) payload.attemptsRemaining = error.attemptsRemaining;
  return payload;
}

function sendAuthFailure(response, error) {
  if (error instanceof AuthError) {
    sendJson(response, error.status || 500, authErrorPayload(error), authErrorHeaders(error));
    return;
  }
  if (error instanceof HttpError) {
    sendJson(response, error.status, { ok: false, error: error.message });
    return;
  }
  console.error(`Auth request failed: ${cleanText(error && error.message, 200) || 'unknown error'}`);
  sendJson(response, 500, { ok: false, error: 'Authentication request failed' });
}

const MEDIA_SCRIPT = path.join(ROOT, 'scripts', 'media-session.ps1');
const MEDIA_ACTIONS = new Set(['playpause', 'play', 'pause', 'next', 'previous']);
const MEDIA_DISABLED = /^(1|true|yes)$/i.test(String(process.env.HARBOR_MEDIA_DISABLED || '').trim());
const MEDIA_STALE_GRACE_MS = 12000;
let mediaBridge = null;
let mediaStatusCache = { at: 0, payload: null };
let mediaLastGood = { at: 0, payload: null };
const mediaArtResolver = createArtworkResolver();

function mediaUnavailable(reason) {
  return {
    ok: true,
    available: false,
    platform: process.platform,
    sessions: 0,
    session: null,
    error: cleanText(reason, 200) || 'Media session unavailable.',
  };
}

function failMediaPending(state, error) {
  const pending = state.pending.splice(0);
  for (const entry of pending) {
    clearTimeout(entry.timer);
    entry.reject(error);
  }
}

function stopMediaBridge() {
  const state = mediaBridge;
  mediaBridge = null;
  if (!state) return;
  state.alive = false;
  failMediaPending(state, new Error('Media helper stopped.'));
  try { state.child.stdin.write('exit\n'); } catch {   }
  try { state.child.kill(); } catch {   }
}

function getMediaBridge() {
  if (process.platform !== 'win32' || MEDIA_DISABLED) return null;
  if (mediaBridge && mediaBridge.alive) return mediaBridge;
  let child;
  try {
    child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', MEDIA_SCRIPT, '-Serve', '-ParentPid', String(process.pid),
    ], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch {
    return null;
  }
  const state = { child, alive: true, buffer: '', pending: [], stderr: '' };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    state.buffer += chunk;
    if (state.buffer.length > 2 * 1024 * 1024) state.buffer = state.buffer.slice(-1024 * 1024);
    let index;
    while ((index = state.buffer.indexOf('\n')) >= 0) {
      const line = state.buffer.slice(0, index).trim();
      state.buffer = state.buffer.slice(index + 1);
      if (!line) continue;
      const entry = state.pending.shift();
      if (!entry) continue;
      clearTimeout(entry.timer);
      try {
        entry.resolve(JSON.parse(line));
      } catch {
        entry.reject(new Error('Media helper sent an invalid reply.'));
      }
    }
  });
  child.stderr.on('data', (chunk) => { state.stderr = (state.stderr + chunk).slice(-2000); });
  const handleGone = () => {
    if (!state.alive && !state.pending.length) return;
    state.alive = false;
    failMediaPending(state, new Error('Media helper stopped.'));
    if (mediaBridge === state) mediaBridge = null;
  };
  child.on('error', handleGone);
  child.on('exit', handleGone);
  child.stdin.on('error', handleGone);
  mediaBridge = state;
  return state;
}

function mediaRequest(command, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const bridge = getMediaBridge();
    if (!bridge) {
      resolve(null);
      return;
    }
    let settled = false;
    const entry = { resolve: null, reject: null, timer: null };
    entry.resolve = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(entry.timer);
      resolve(value);
    };
    entry.reject = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(entry.timer);
      reject(error);
    };
    entry.timer = setTimeout(() => {
      entry.reject(new Error('Media helper timed out.'));


      if (mediaBridge === bridge) stopMediaBridge();
    }, timeoutMs);
    if (entry.timer.unref) entry.timer.unref();
    bridge.pending.push(entry);
    try {
      bridge.child.stdin.write(`${command}\n`);
    } catch (error) {
      const index = bridge.pending.indexOf(entry);
      if (index >= 0) bridge.pending.splice(index, 1);
      entry.reject(error);
    }
  });
}

const AUDIO_LEVELS_SCRIPT = path.join(ROOT, 'scripts', 'audio-levels.ps1');
const AUDIO_LEVELS_DISABLED = /^(1|true|yes)$/i.test(String(process.env.HARBOR_AUDIO_LEVELS_DISABLED || '').trim());
const AUDIO_LEVELS_FRESH_MS = 1200;
const AUDIO_LEVELS_IDLE_MS = 15000;
const AUDIO_LEVELS_BARS = 48;
let audioLevelsBridge = null;
let audioLevelsLastRequestAt = 0;
let audioLevelsRetryAt = 0;
let audioLevelsIdleTimer = null;
let audioLevelsLastError = '';

function audioLevelsUnavailable(reason) {
  return {
    ok: true,
    available: false,
    active: false,
    bands: [],
    rms: 0,
    platform: process.platform,
    error: cleanText(reason, 200) || 'Audio levels unavailable.',
  };
}

function settleAudioLevelsWaiters(state) {
  const waiters = state.waiters.splice(0);
  for (const entry of waiters) {
    clearTimeout(entry.timer);
    entry.resolve();
  }
}

function stopAudioLevelsBridge() {
  const state = audioLevelsBridge;
  audioLevelsBridge = null;
  if (audioLevelsIdleTimer) {
    clearInterval(audioLevelsIdleTimer);
    audioLevelsIdleTimer = null;
  }
  if (!state) return;
  state.alive = false;
  settleAudioLevelsWaiters(state);
  try { state.child.kill(); } catch {   }
}

function ensureAudioLevelsIdleTimer() {
  if (audioLevelsIdleTimer) return;
  audioLevelsIdleTimer = setInterval(() => {
    if (!audioLevelsBridge) return;
    if (Date.now() - audioLevelsLastRequestAt > AUDIO_LEVELS_IDLE_MS) stopAudioLevelsBridge();
  }, 5000);
  if (audioLevelsIdleTimer.unref) audioLevelsIdleTimer.unref();
}

function getAudioLevelsBridge() {
  if (process.platform !== 'win32' || AUDIO_LEVELS_DISABLED) return null;
  if (audioLevelsBridge && audioLevelsBridge.alive) return audioLevelsBridge;
  if (Date.now() < audioLevelsRetryAt) return null;
  let child;
  try {
    child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', AUDIO_LEVELS_SCRIPT, '-ParentPid', String(process.pid),
    ], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch {
    audioLevelsRetryAt = Date.now() + 15000;
    return null;
  }
  const state = { child, alive: true, buffer: '', latest: null, latestAt: 0, error: '', stderr: '', waiters: [] };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    state.buffer += chunk;
    if (state.buffer.length > 1024 * 1024) state.buffer = state.buffer.slice(-512 * 1024);
    let index;
    while ((index = state.buffer.indexOf('\n')) >= 0) {
      const line = state.buffer.slice(0, index).trim();
      state.buffer = state.buffer.slice(index + 1);
      if (!line) continue;
      let payload;
      try { payload = JSON.parse(line); } catch { continue; }
      if (!payload || typeof payload !== 'object') continue;
      if (payload.available === true && Array.isArray(payload.bands)) {
        const bands = [];
        for (let i = 0; i < AUDIO_LEVELS_BARS; i++) {
          const value = Number(payload.bands[i]);
          bands.push(Number.isFinite(value) ? Math.max(0, Math.min(255, Math.round(value))) : 0);
        }
        const rms = Number(payload.rms);
        state.latest = { bands, active: payload.active === true, rms: Number.isFinite(rms) ? rms : 0 };
        state.latestAt = Date.now();
        state.error = '';
        audioLevelsLastError = '';
        settleAudioLevelsWaiters(state);
      } else if (payload.recovering === true) {
        state.error = cleanText(payload.error, 200) || 'Audio output is changing.';
        audioLevelsLastError = state.error;
        state.latest = null;
        state.latestAt = 0;
        settleAudioLevelsWaiters(state);
      } else {
        state.error = cleanText(payload.error, 200) || 'Audio levels unavailable.';
        audioLevelsLastError = state.error;
        state.latest = null;
        state.latestAt = 0;
        audioLevelsRetryAt = Date.now() + 30000;
        settleAudioLevelsWaiters(state);
        try { state.child.kill(); } catch {   }
      }
    }
  });
  child.stderr.on('data', (chunk) => { state.stderr = (state.stderr + chunk).slice(-2000); });
  const handleGone = () => {
    if (!state.alive) return;
    state.alive = false;
    if (audioLevelsBridge === state) audioLevelsBridge = null;
    if (audioLevelsRetryAt < Date.now()) audioLevelsRetryAt = Date.now() + 5000;
    if (!state.error) state.error = cleanText(state.stderr, 200) || 'Audio levels helper stopped.';
    if (!audioLevelsLastError) audioLevelsLastError = state.error;
    settleAudioLevelsWaiters(state);
  };
  child.on('error', handleGone);
  child.on('exit', handleGone);
  audioLevelsBridge = state;
  return state;
}

function waitForAudioLevels(state, timeoutMs) {
  if (!state || state.latest) return Promise.resolve();
  return new Promise((resolve) => {
    const entry = { resolve, timer: null };
    entry.timer = setTimeout(() => {
      const index = state.waiters.indexOf(entry);
      if (index >= 0) state.waiters.splice(index, 1);
      resolve();
    }, timeoutMs);
    if (entry.timer.unref) entry.timer.unref();
    state.waiters.push(entry);
  });
}

function audioLevelsSnapshot() {
  if (process.platform !== 'win32' || AUDIO_LEVELS_DISABLED) {
    return audioLevelsUnavailable(AUDIO_LEVELS_DISABLED ? 'Audio level capture is off.' : 'Audio level capture is available on Windows only.');
  }
  const bridge = audioLevelsBridge;
  if (bridge && bridge.latest && Date.now() - bridge.latestAt < AUDIO_LEVELS_FRESH_MS) {
    return {
      ok: true,
      available: true,
      active: bridge.latest.active === true,
      bands: bridge.latest.bands,
      rms: bridge.latest.rms,
      platform: process.platform,
    };
  }
  if (bridge && bridge.alive) {
    return { ok: true, available: false, active: false, bands: [], rms: 0, pending: true, platform: process.platform, error: bridge.error || '' };
  }
  return audioLevelsUnavailable((bridge && bridge.error) || audioLevelsLastError || 'Audio levels unavailable.');
}

async function handleApi(request, response, url) {
  const pathname = url.pathname;
  const method = request.method || 'GET';
  const head = method === 'GET' || method === 'HEAD';



  if (pathname === '/api/version' && head) {
    sendJson(response, 200, identity());
    return;
  }

  if (pathname === '/api/auth/status' && head) {
    const status = AUTH.status(request);
    const headers = status.setCookies && status.setCookies.length ? { 'Set-Cookie': status.setCookies } : {};
    sendJson(response, 200, {
      ok: true,
      configured: Boolean(status.configured),
      authenticated: Boolean(status.authenticated),
      deviceId: status.deviceId,
      ...identity(),
    }, headers);
    return;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'PIN and device ID are required');
      }
      const result = AUTH.login({
        pin: body.pin,
        deviceId: body.deviceId,
        req: request,
        ip: rateLimitClientIp(request),
        userAgent: request.headers['user-agent'],
      });
      const headers = result.setCookies && result.setCookies.length ? { 'Set-Cookie': result.setCookies } : {};
      sendJson(response, 200, { ok: true, authenticated: true, deviceId: result.deviceId }, headers);
    } catch (error) {
      sendAuthFailure(response, error);
    }
    return;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const result = AUTH.logout(request);
    const headers = result.setCookies && result.setCookies.length ? { 'Set-Cookie': result.setCookies } : {};
    sendJson(response, 200, { ok: true, authenticated: false }, headers);
    return;
  }

  if (pathname === '/api/auth/change-pin' && method === 'POST') {
    try {
      if (!AUTH.authenticate(request).authenticated) {
        sendJson(response, 401, { ok: false, error: 'Authentication required', code: 'unauthenticated' });
        return;
      }
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'Current PIN and new PIN are required');
      }
      AUTH.changePin({ currentPin: body.currentPin, newPin: body.newPin, req: request });
      sendJson(response, 200, { ok: true, message: 'PIN updated.' });
    } catch (error) {
      sendAuthFailure(response, error);
    }
    return;
  }

  if (pathname.startsWith('/api/auth/')) {
    sendJson(response, 404, { ok: false, error: 'Not found' });
    return;
  }



  if (pathname === '/api/setup/status' && head) {
    if (!isLocalSetupRequest(request)) {
      sendJson(response, 403, { ok: false, error: 'Setup is available on this computer only. Open http://127.0.0.1:5573/setup on the computer that runs Harbor.' });
      return;
    }
    try {
      const status = AUTH.status(request);
      let startup = { supported: false, available: false, enabled: false, message: '' };
      try { startup = await getWindowsStartupStatus(); } catch { startup = { supported: windowsStartupSupported(), available: false, enabled: false, message: '' }; }
      const headers = status.setCookies && status.setCookies.length ? { 'Set-Cookie': status.setCookies } : {};
      sendJson(response, 200, {
        ok: true,
        configured: Boolean(status.configured),
        authenticated: Boolean(status.authenticated),
        deviceId: status.deviceId,
        platform: process.platform,
        startup,
        ...identity(),
      }, headers);
    } catch (error) {
      sendAuthFailure(response, error);
    }
    return;
  }

  if (pathname === '/api/setup' && method === 'POST') {
    if (!isLocalSetupRequest(request)) {
      sendJson(response, 403, { ok: false, error: 'Setup is available on this computer only.' });
      return;
    }
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'Enter a PIN to set up Harbor.');
      }
      const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
      const confirmPin = typeof body.confirmPin === 'string' ? body.confirmPin.trim() : pin;
      if (confirmPin !== pin) throw new HttpError(400, 'The PINs do not match.');


      const setup = AUTH.setupPin({
        pin,
        req: request,
        userAgent: request.headers['user-agent'],
      });
      let startup = { requested: Boolean(body.startWithWindows), supported: windowsStartupSupported(), enabled: false, message: '', error: '' };
      if (body.startWithWindows) {
        const result = await setWindowsStartup(true);
        startup = {
          requested: true,
          supported: result.supported === true,
          enabled: result.ok === true && result.enabled === true,
          message: result.message || '',
          error: result.error || '',
        };
      } else if (startup.supported) {
        try {
          const status = await getWindowsStartupStatus();
          startup.enabled = status.enabled === true;
          startup.message = status.message || '';
        } catch {   }
      }
      invalidateStateCache();
      const cookies = setup.setCookies || [];
      sendJson(response, 200, {
        ok: true,
        configured: true,
        authenticated: true,
        deviceId: setup.deviceId,
        startup,
        ...identity(),
      }, cookies.length ? { 'Set-Cookie': cookies } : {});
    } catch (error) {
      sendAuthFailure(response, error);
    }
    return;
  }

  if (pathname === '/api/setup/startup' && method === 'POST') {
    if (!isLocalSetupRequest(request)) {
      sendJson(response, 403, { ok: false, error: 'Setup is available on this computer only.' });
      return;
    }
    if (!AUTH.authenticate(request).authenticated) {
      sendJson(response, 401, { ok: false, error: 'Unlock Harbor to change this setting.', code: 'unauthenticated' });
      return;
    }
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || typeof body.enabled !== 'boolean') {
        throw new HttpError(400, 'Choose whether Harbor starts with Windows.');
      }
      const result = await setWindowsStartup(body.enabled);
      sendJson(response, result.ok === true ? 200 : 500, {
        ok: result.ok === true,
        supported: result.supported === true,
        enabled: result.ok === true && result.enabled === true,
        message: result.message || '',
        error: result.ok === true ? '' : (result.error || 'Windows startup was not changed.'),
      });
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { ok: false, error: error.message });
      } else {
        sendJson(response, 500, { ok: false, error: cleanText(error && error.message, 240) || 'Windows startup was not changed.' });
      }
    }
    return;
  }

  if (['/api/termux/poll', '/api/termux/report', '/api/termux/ping', '/api/termux/deepai/sync', '/api/termux/deepai/folder'].includes(pathname)) {
    if (!isLoopbackRequest(request)) {
      sendJson(response, 403, { ok: false, error: 'The Termux bridge accepts loopback requests only.' });
      return;
    }
    if (method !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'Method not allowed' }, { Allow: 'POST' });
      return;
    }
    if (!verifyTermuxToken(termuxBridgeToken(request))) {
      sendJson(response, 401, { ok: false, error: 'Invalid Termux bridge token. Copy the current token from Harbor Settings.' });
      return;
    }
    try {
      const body = await readJsonBody(request, pathname === '/api/termux/deepai/sync' ? MAX_DEEPAI_SYNC_BODY_BYTES : MAX_BODY_BYTES);
      if (pathname === '/api/termux/ping') {
        sendJson(response, 200, { ok: true, serverTime: new Date().toISOString() });
      } else if (pathname === '/api/termux/deepai/sync') {
        const result = applyTermuxDeepAiSync(body && typeof body === 'object' ? body.deepai : null);
        invalidateConversationCache();
        invalidateStateCache();
        liveSnapshotCache.invalidate();
        stateLiveSnapshotCache.invalidate();
        sendJson(response, 200, result);
      } else if (pathname === '/api/termux/deepai/folder') {
        const result = await requestTermuxDeepAiFolder(body && typeof body === 'object' ? body.path : '');
        sendJson(response, 200, { ...result, ok: true });
      } else if (pathname === '/api/termux/poll') {
        const controller = new AbortController();
        response.once('close', () => controller.abort());
        const result = await pollTermuxTask({
          helper: body && typeof body === 'object' ? body.helper : null,
          waitMs: body && typeof body === 'object' ? body.waitMs : 0,
          signal: controller.signal,
        });
        if (!response.writableEnded) sendJson(response, 200, result);
      } else {
        const result = reportTermuxTask(body && typeof body === 'object' ? body : {});
        invalidateConversationCache();
        invalidateStateCache();
        liveSnapshotCache.invalidate();
        stateLiveSnapshotCache.invalidate();
        sendJson(response, 200, result);
      }
    } catch (error) {
      const message = cleanText(error && error.message, 300) || 'Termux bridge request failed.';
      const status = error instanceof HttpError ? error.status : 400;
      if (!response.writableEnded) sendJson(response, status, { ok: false, error: message });
    }
    return;
  }

  if (!AUTH.authenticate(request).authenticated) {
    sendJson(response, 401, { ok: false, error: 'Enter your PIN to unlock Harbor.', code: 'unauthenticated' });
    return;
  }

  if (pathname === '/api/health' && head) {
    sendJson(response, 200, {
      ok: true,
      service: 'harbor',
      version: SERVER_VERSION,
      uptimeSec: Math.floor((Date.now() - STARTED_AT) / 1000),
      ...identity(),
    });
    return;
  }

  if (pathname === '/api/update/check' && head) {
    try {
      sendJson(response, 200, await checkForUpdate());
    } catch (error) {
      sendJson(response, 502, { ok: false, error: cleanText(error && error.message, 220) || 'Could not check for updates' });
    }
    return;
  }

  if (pathname === '/api/update/apply' && method === 'POST') {
    try {
      const result = await applyUpdate();
      sendJson(response, 200, result);
    } catch (error) {
      sendJson(response, 500, { ok: false, error: cleanText(error && error.message, 220) || 'Could not update Harbor' });
    }
    return;
  }

  if (pathname === '/api/dependencies' && head) {
    sendJson(response, 200, {
      ...harborDependencyStatus(),
      autoInstall: harborDepsAutoInstallEnabled(),
    });
    return;
  }

  if (pathname === '/api/dependencies/install' && method === 'POST') {
    try {
      const result = await ensureHarborDependencies();
      invalidateStateCache();
      sendJson(response, 200, result);
    } catch (error) {
      sendJson(response, 500, {
        ok: false,
        error: cleanText(error && error.message, 240) || 'Could not install Harbor dependencies',
      });
    }
    return;
  }

  if (pathname === '/api/mcp/freebuff' && head) {
    sendJson(response, 200, {
      ok: true,
      ...freebuffMcpStatus(),
      autoInstall: freebuffMcpAutoInstallEnabled(),
    });
    return;
  }

  if (pathname === '/api/mcp/freebuff/install' && method === 'POST') {
    try {
      const result = await ensureFreebuffMcp();
      invalidateStateCache();
      sendJson(response, 200, result);
    } catch (error) {
      sendJson(response, 500, {
        ok: false,
        error: cleanText(error && error.message, 240) || 'Could not install the Freebuff MCP bridge',
      });
    }
    return;
  }

  if (pathname === '/api/termux/status' && head) {
    sendJson(response, 200, termuxBridgeStatus({ includeToken: true }));
    return;
  }

  if (pathname === '/api/termux/token/rotate' && method === 'POST') {
    try {
      sendJson(response, 200, rotateTermuxToken());
    } catch (error) {
      sendJson(response, 500, { ok: false, error: cleanText(error && error.message, 240) || 'Could not replace the Termux bridge token.' });
    }
    return;
  }

  if (pathname === '/api/state' && head) {
    sendJson(response, 200, await stateCache.get());
    return;
  }

  if (pathname === '/api/live' && head) {
    sendJson(response, 200, await liveSnapshotCache.get());
    return;
  }

  if (pathname === '/api/conversations' && head) {
    sendJson(response, 200, await conversationsCache.get());
    return;
  }

  if (pathname === '/api/chat' && head) {
    const provider = String(url.searchParams.get('provider') || '').trim().toLowerCase();
    const id = String(url.searchParams.get('id') || '').trim();
    if (!provider || !id) {
      sendJson(response, 400, { ok: false, error: 'provider and id are required' });
      return;
    }
    const conversation = await getConversation(provider, id);
    if (!conversation) {
      sendJson(response, 404, { ok: false, error: 'Conversation not found' });
      return;
    }
    sendJson(response, 200, conversation);
    return;
  }

  if (pathname === '/api/chat/upload' && method === 'POST') {
    try {
      const name = url.searchParams.get('name') || 'file';
      const mime = cleanText(request.headers['content-type'], 120) || 'application/octet-stream';
      const data = await readRawBody(request, MAX_ATTACHMENT_BYTES);
      const attachment = storeChatAttachment({ name, data, mime });
      sendJson(response, 200, { ok: true, attachment });
    } catch (error) {
      const message = cleanText(error && error.message, 300) || 'Could not upload the file';
      const status = error instanceof HttpError ? error.status
        : /large|empty|invalid/i.test(message) ? 400 : 500;
      sendJson(response, status, { ok: false, error: message });
    }
    return;
  }

  if (pathname === '/api/chat/send' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'A chat message is required');
      }
      const result = await sendChatMessage(body.provider, body.threadId || body.id, body.message, body.attachments);
      invalidateConversationCache();
      sendJson(response, 200, result);
    } catch (error) {
      const message = cleanText(error && error.message, 300) || 'Could not send the message';
      const status = error instanceof HttpError ? error.status
        : /required|write a message|too long|only deepai|only deepai, opencode|invalid|not valid|not found|choose|valid model|effort|did not start|was not found|attachment|too many|wait for/i.test(message) ? 400 : 502;
      sendJson(response, status, { ok: false, error: message });
    }
    return;
  }

  if (pathname === '/api/chat/new' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'Chat details are required');
      }
      const result = await createChat(body);
      invalidateConversationCache();
      sendJson(response, 200, result);
    } catch (error) {
      const message = cleanText(error && error.message, 300) || 'Could not start the chat';
      const status = error instanceof HttpError ? error.status
        : /required|write a message|too long|choose|valid|must be|does not exist|not found|not ready|did not start|start a new chat|invalid|would not start|was not found|attachment|too many/i.test(message) ? 400 : 502;
      sendJson(response, status, { ok: false, error: message });
    }
    return;
  }

  if (pathname === '/api/chat/model' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'Model details are required');
      }
      const result = await configureChatModel(body.provider, body.threadId || body.id, body.model, body.effort);
      invalidateConversationCache();
      invalidateStateCache();
      sendJson(response, 200, result);
    } catch (error) {
      const message = cleanText(error && error.message, 300) || 'Could not change the model';
      const status = error instanceof HttpError ? error.status
        : /required|choose|valid|must be|freebuff sets|not found|did not switch|invalid/i.test(message) ? 400 : 502;
      sendJson(response, status, { ok: false, error: message });
    }
    return;
  }

  if (pathname === '/api/chat/title' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'Chat details are required');
      }
      const result = await renameConversation(body.provider, body.threadId || body.id, body.title);
      invalidateConversationCache();
      sendJson(response, 200, result);
    } catch (error) {
      const message = cleanText(error && error.message, 300) || 'Could not rename the chat';
      const status = error instanceof HttpError ? error.status
        : /required|write a title|not found|only deepai/i.test(message) ? 400 : 500;
      sendJson(response, status, { ok: false, error: message });
    }
    return;
  }

  if (pathname === '/api/chat/interrupt' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'Chat details are required');
      }
      const result = await interruptChatMessage(body.provider, body.threadId || body.id);
      invalidateConversationCache();
      invalidateStateCache();
      sendJson(response, 200, result);
    } catch (error) {
      const message = cleanText(error && error.message, 300) || 'Could not interrupt the run';
      const status = error instanceof HttpError ? error.status
        : /required|only deepai|not valid|not found|not running|not support/i.test(message) ? 400 : 502;
      sendJson(response, status, { ok: false, error: message });
    }
    return;
  }

  if (pathname === '/api/media' && head) {
    if (process.platform !== 'win32' || MEDIA_DISABLED) {
      sendJson(response, 200, mediaUnavailable(MEDIA_DISABLED ? 'Media controls are off.' : 'Media controls are available on Windows only.'));
      return;
    }
    if (mediaStatusCache.payload && Date.now() - mediaStatusCache.at < 600) {
      sendJson(response, 200, mediaStatusCache.payload);
      return;
    }


    const heldPayload = () => {
      if (!mediaLastGood.payload || Date.now() - mediaLastGood.at >= MEDIA_STALE_GRACE_MS) return null;
      return { ...mediaLastGood.payload, held: true };
    };
    try {
      const result = await mediaRequest('status');
      if (result && typeof result === 'object' && result.ok && result.available) {
        mediaLastGood = { at: Date.now(), payload: result };
        mediaStatusCache = { at: Date.now(), payload: result };
        sendJson(response, 200, result);
        return;
      }
      const held = heldPayload();
      if (held) {
        sendJson(response, 200, held);
        return;
      }
      const payload = result && typeof result === 'object' && result.ok
        ? mediaUnavailable('No media session found.')
        : mediaUnavailable(result && result.error ? result.error : 'Media session unavailable.');
      mediaStatusCache = { at: Date.now(), payload };
      sendJson(response, 200, payload);
    } catch (error) {
      const held = heldPayload();
      if (held) {
        sendJson(response, 200, held);
        return;
      }
      mediaStatusCache = { at: 0, payload: null };
      sendJson(response, 200, mediaUnavailable(error && error.message ? error.message : 'Media session unavailable.'));
    }
    return;
  }

  if (pathname === '/api/media/art' && head) {
    if (process.platform !== 'win32' || MEDIA_DISABLED) {
      sendJson(response, 200, { ok: true, artwork: '', source: '' });
      return;
    }
    const title = cleanText(url.searchParams.get('title'), 200);
    const artist = cleanText(url.searchParams.get('artist'), 160);
    if (!title) {
      sendJson(response, 200, { ok: true, artwork: '', source: '' });
      return;
    }
    try {
      const entry = await mediaArtResolver.resolve({ title, artist });
      sendJson(response, 200, { ok: true, artwork: entry.artwork || '', source: entry.source || '' });
    } catch (error) {
      sendJson(response, 200, { ok: false, artwork: '', source: '', error: cleanText(error && error.message, 160) || 'Artwork lookup failed.' });
    }
    return;
  }

  if (pathname === '/api/media/action' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'Choose a media action.');
      }
      const action = cleanText(body.action, 30).toLowerCase();
      if (!MEDIA_ACTIONS.has(action)) throw new HttpError(400, 'Choose play, pause, next, or previous.');
      if (process.platform !== 'win32' || MEDIA_DISABLED) {
        sendJson(response, 200, { ok: false, error: 'Media controls are not available on this server.' });
        return;
      }
      const result = await mediaRequest(action, 6000);
      mediaStatusCache = { at: 0, payload: null };
      if (!result || typeof result !== 'object') {
        sendJson(response, 200, { ok: false, error: 'The media helper did not answer.' });
        return;
      }
      sendJson(response, 200, result);
    } catch (error) {
      const status = error instanceof HttpError ? error.status
        : /invalid|choose/i.test(String(error && error.message || '')) ? 400 : 500;
      sendJson(response, status, { ok: false, error: cleanText(error && error.message, 200) || 'Could not control media.' });
    }
    return;
  }

  if (pathname === '/api/audio/levels' && head) {
    if (process.platform !== 'win32' || AUDIO_LEVELS_DISABLED) {
      sendJson(response, 200, audioLevelsUnavailable(AUDIO_LEVELS_DISABLED ? 'Audio level capture is off.' : 'Audio level capture is available on Windows only.'));
      return;
    }
    audioLevelsLastRequestAt = Date.now();
    ensureAudioLevelsIdleTimer();
    const bridge = getAudioLevelsBridge();
    if (bridge && !bridge.latest) await waitForAudioLevels(bridge, 1500);
    sendJson(response, 200, audioLevelsSnapshot());
    return;
  }

  if (pathname === '/api/agents/spawn' && head) {
    sendJson(response, 200, await getSpawnStatus());
    return;
  }

  if (pathname === '/api/agents/spawn' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'Spawn details are required');
      }
      const result = await spawnAgents(body);
      invalidateCollectors();
      invalidateConversationCache();
      invalidateStateCache();
      sendJson(response, 200, result);
    } catch (error) {
      const message = cleanText(error && error.message, 300) || 'Could not spawn the agents';
      const status = error instanceof HttpError ? error.status
        : /required|write a goal|must be|whole number|valid|choose|free slot|slots|agent limit|limit reached|one task at a time|not ready|not found|was not found|does not exist|already running|already queued|distribution|reduce deepai|no opencode|no agents|invalid|not connected|offline|termux/i.test(message) ? 400 : 502;
      sendJson(response, status, { ok: false, error: message });
    }
    return;
  }

  if (pathname === '/api/connections' && (method === 'GET' || head)) {
    sendJson(response, 200, await getConnections());
    return;
  }

  if (pathname === '/api/providers' && (method === 'GET' || head)) {
    sendJson(response, 200, { ok: true, providers: await getKnownProviders() });
    return;
  }

  if (pathname === '/api/connections' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      const connection = await saveConnection(body);
      invalidateStateCache();
      sendJson(response, 200, { ok: true, connection });
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { ok: false, error: error.message });
      } else {
        const message = cleanText(error && error.message, 220) || 'Could not save connection';
        sendJson(response, message === 'Could not save connections' ? 500 : 400, { ok: false, error: message });
      }
    }
    return;
  }

  if (pathname === '/api/connections/test' && method === 'POST') {
    try {
      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'A provider is required');
      }
      if (typeof body.provider !== 'string' || !body.provider.trim()) {
        throw new HttpError(400, 'A provider is required');
      }
      const result = await testConnection(body.provider.trim());
      sendJson(response, 200, result);
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { ok: false, error: error.message });
      } else {
        sendJson(response, 400, {
          ok: false,
          error: cleanText(error && error.message, 220) || 'Connection test failed',
        });
      }
    }
    return;
  }

  if (pathname === '/api/refresh' && method === 'POST') {
    invalidateCollectors();
    liveSnapshotCache.stale();
    conversationsCache.stale();


    stateCache.refresh().catch(() => {});
    sendJson(response, 200, { ok: true });
    return;
  }

  const deleteProvider = providerFromPath(pathname);
  if (deleteProvider && method === 'DELETE') {
    try {
      await deleteConnection(deleteProvider);
      invalidateStateCache();
      sendJson(response, 200, { ok: true });
    } catch (error) {
      const message = cleanText(error && error.message, 220) || 'Could not delete connection';
      sendJson(response, message === 'Unknown provider' ? 400 : 500, { ok: false, error: message });
    }
    return;
  }

  if (pathname.startsWith('/api/')) {
    if (['/api/version', '/api/health', '/api/state', '/api/live', '/api/conversations', '/api/chat', '/api/chat/upload', '/api/chat/send', '/api/chat/new', '/api/chat/model', '/api/chat/title', '/api/chat/interrupt', '/api/media', '/api/media/art', '/api/media/action', '/api/audio/levels', '/api/agents/spawn', '/api/connections', '/api/providers', '/api/connections/test', '/api/dependencies', '/api/dependencies/install', '/api/mcp/freebuff', '/api/mcp/freebuff/install', '/api/refresh', '/api/update/check', '/api/update/apply', '/api/termux/status', '/api/termux/token/rotate', '/api/termux/poll', '/api/termux/report', '/api/termux/ping', '/api/termux/deepai/sync', '/api/termux/deepai/folder', '/api/auth/status', '/api/auth/login', '/api/auth/logout', '/api/auth/change-pin', '/api/setup/status', '/api/setup', '/api/setup/startup'].includes(pathname)
      || deleteProvider) {
      const allowByPath = {
        '/api/version': 'GET, HEAD',
        '/api/auth/status': 'GET, HEAD',
        '/api/auth/login': 'POST',
        '/api/auth/logout': 'POST',
        '/api/auth/change-pin': 'POST',
        '/api/setup/status': 'GET, HEAD',
        '/api/setup': 'POST',
        '/api/setup/startup': 'POST',
        '/api/health': 'GET, HEAD',
        '/api/state': 'GET, HEAD',
        '/api/live': 'GET, HEAD',
        '/api/conversations': 'GET, HEAD',
        '/api/chat': 'GET, HEAD',
        '/api/chat/upload': 'POST',
        '/api/chat/send': 'POST',
        '/api/chat/new': 'POST',
        '/api/chat/model': 'POST',
        '/api/chat/title': 'POST',
        '/api/chat/interrupt': 'POST',
        '/api/media': 'GET, HEAD',
        '/api/media/art': 'GET, HEAD',
        '/api/media/action': 'POST',
        '/api/audio/levels': 'GET, HEAD',
        '/api/agents/spawn': 'GET, POST',
        '/api/connections': 'GET, POST',
        '/api/providers': 'GET, HEAD',
        '/api/connections/test': 'POST',
        '/api/dependencies': 'GET, HEAD',
        '/api/dependencies/install': 'POST',
        '/api/mcp/freebuff': 'GET, HEAD',
        '/api/mcp/freebuff/install': 'POST',
        '/api/refresh': 'POST',
        '/api/update/check': 'GET, HEAD',
        '/api/update/apply': 'POST',
        '/api/termux/status': 'GET, HEAD',
        '/api/termux/token/rotate': 'POST',
        '/api/termux/poll': 'POST',
        '/api/termux/report': 'POST',
        '/api/termux/ping': 'POST',
        '/api/termux/deepai/sync': 'POST',
        '/api/termux/deepai/folder': 'POST',
      };
      const allow = deleteProvider ? 'DELETE' : allowByPath[pathname] || 'GET, HEAD';
      sendJson(response, 405, { ok: false, error: 'Method not allowed' }, { Allow: allow });
    } else {
      sendJson(response, 404, { ok: false, error: 'Not found' });
    }
    return;
  }

  sendJson(response, 404, { ok: false, error: 'Not found' });
}

async function getPublicRoot() {
  if (publicRootReal) return publicRootReal;
  try {
    publicRootReal = await realpath(PUBLIC_DIR);
    return publicRootReal;
  } catch {
    return null;
  }
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative !== ''
    && relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative);
}

async function serveStatic(request, response, pathname) {
  const method = request.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    sendText(response, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendText(response, 400, 'Bad request');
    return;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    sendText(response, 403, 'Forbidden');
    return;
  }


  if (decoded === '/setup/') {
    response.writeHead(302, { Location: '/setup', 'Cache-Control': 'no-store' });
    response.end();
    return;
  }

  let relativePath = decoded === '/' ? 'index.html' : decoded === '/setup' ? 'setup.html' : decoded.replace(/^\/+/, '');
  if (!relativePath) relativePath = 'index.html';

  const candidate = path.resolve(PUBLIC_DIR, relativePath);
  if (!isInside(PUBLIC_DIR, candidate) && candidate !== path.join(PUBLIC_DIR, 'index.html')) {
    sendText(response, 403, 'Forbidden');
    return;
  }

  const publicRoot = await getPublicRoot();
  if (!publicRoot) {
    sendText(response, 404, 'Not found');
    return;
  }

  let realFile;
  try {
    realFile = await realpath(candidate);
  } catch {
    sendText(response, 404, 'Not found');
    return;
  }

  if (!isInside(publicRoot, realFile)) {
    sendText(response, 403, 'Forbidden');
    return;
  }

  let info;
  try {
    info = await stat(realFile);
  } catch {
    sendText(response, 404, 'Not found');
    return;
  }
  if (!info.isFile()) {
    sendText(response, 404, 'Not found');
    return;
  }

  const extension = path.extname(realFile).toLowerCase();
  const contentType = MIME_TYPES.get(extension) || 'application/octet-stream';
  const cacheControl = NO_CACHE_EXTENSIONS.has(extension) ? 'no-cache' : 'public, max-age=300';
  const compressible = COMPRESSIBLE_EXTENSIONS.has(extension);
  const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const lastModified = info.mtime.toUTCString();
  const baseHeaders = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'ETag': etag,
    'Last-Modified': lastModified,
    'X-Content-Type-Options': 'nosniff',
  };
  if (compressible) baseHeaders['Vary'] = 'Accept-Encoding';

  const ifNoneMatch = String(request.headers['if-none-match'] || '');
  const ifModifiedSince = Date.parse(String(request.headers['if-modified-since'] || ''));
  const notModified = (ifNoneMatch && ifNoneMatch.split(',').map((value) => value.trim()).includes(etag))
    || (!ifNoneMatch && Number.isFinite(ifModifiedSince) && Math.floor(info.mtimeMs / 1000) * 1000 <= ifModifiedSince);
  if (notModified) {
    response.writeHead(304, {
      'Cache-Control': cacheControl,
      'ETag': etag,
      'Last-Modified': lastModified,
      ...(compressible ? { Vary: 'Accept-Encoding' } : {}),
    });
    response.end();
    return;
  }

  if (compressible && acceptsGzip(request) && info.size <= STATIC_GZIP_CACHE_MAX_FILE_BYTES) {
    let cached = staticGzipCache.get(realFile);
    if (!cached || cached.mtimeMs !== info.mtimeMs || cached.size !== info.size) {
      try {
        const packed = gzipSync(await readFile(realFile));
        const previous = staticGzipCache.get(realFile);
        if (previous) staticGzipCacheBytes -= previous.body.length;
        cached = { mtimeMs: info.mtimeMs, size: info.size, body: packed };
        if (staticGzipCacheBytes + packed.length <= STATIC_GZIP_CACHE_MAX_BYTES) {
          staticGzipCache.set(realFile, cached);
          staticGzipCacheBytes += packed.length;
        }
      } catch {
        cached = null;
      }
    }
    if (cached && cached.body) {
      response.writeHead(200, {
        ...baseHeaders,
        'Content-Encoding': 'gzip',
        'Content-Length': cached.body.length,
      });
      if (method === 'HEAD') response.end();
      else response.end(cached.body);
      return;
    }
  }

  response.writeHead(200, {
    ...baseHeaders,
    'Content-Length': info.size,
  });

  if (method === 'HEAD') {
    response.end();
    return;
  }

  const stream = createReadStream(realFile);
  stream.on('error', () => {
    if (!response.headersSent) {
      sendText(response, 500, 'Internal server error');
    } else {
      response.destroy();
    }
  });
  stream.pipe(response);
}

async function handleRequest(request, response) {
  let url;
  try {
    url = new URL(request.url || '/', 'http://127.0.0.1');
  } catch {
    sendText(response, 400, 'Bad request');
    return;
  }

  const hostHeader = String(request.headers.host || '').toLowerCase();
  const hostName = normalizeHost(hostHeader.replace(/:\d+$/, ''));
  if (!hostHeader || !allowedHostNames().has(hostName)) {
    sendJson(response, 403, { ok: false, error: 'Forbidden host' });
    return;
  }
  const method = request.method || 'GET';
  const origin = request.headers.origin;
  if (origin && method !== 'GET' && method !== 'HEAD') {
    let originHost = '';
    try { originHost = new URL(origin).host.toLowerCase(); } catch { originHost = ''; }
    if (!originHost || originHost !== hostHeader) {
      sendJson(response, 403, { ok: false, error: 'Cross-origin request blocked' });
      return;
    }
  }

  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    await handleApi(request, response, url);
    return;
  }

  await serveStatic(request, response, url.pathname);
}

function handleFailure(response, error) {
  if (response.destroyed) return;
  if (response.headersSent) {
    response.destroy();
    return;
  }
  if (error instanceof HttpError) {
    sendJson(response, error.status, { ok: false, error: error.message });
    return;
  }
  console.error(`Request failed: ${cleanText(error && error.message, 200) || 'unknown error'}`);
  sendJson(response, 500, { ok: false, error: 'Internal server error' });
}

if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  console.error('Invalid port configuration; set HARBOR_PORT (AGENT_DECK_PORT is also supported) to an integer from 0 to 65535.');
  process.exit(1);
}

const server = createServer((request, response) => {
  handleRequest(request, response).catch((error) => handleFailure(response, error));
});

server.on('error', (error) => {
  const code = error && error.code;
  if (code === 'EADDRINUSE' || code === 'EACCES') {
    if (code === 'EADDRINUSE') {
      console.error(`Harbor cannot start: port ${PORT} is already in use by another process on ${formatHostForUrl(HOST)}.`);
      console.error('Close every Harbor window or terminal that runs server.mjs, then start Harbor exactly once (start-lan.cmd for LAN). Never run two Harbor instances on one port.');
    } else {
      console.error(`Harbor cannot listen on ${formatHostForUrl(HOST)}:${PORT} (EACCES: permission denied). Pick another HARBOR_PORT or an address you may bind.`);
    }
  } else {
    console.error(`Server error: ${cleanText(error && error.message, 200) || 'unknown error'}`);
  }
  process.exitCode = 1;
});



let unknownPortLimits = '';

async function start() {
  if (REQUIRE_LAN && !WILDCARD_HOSTS.has(normalizeHost(HOST))) {
    console.error(`Harbor cannot start in LAN mode: HARBOR_HOST must be 0.0.0.0 or :: (it is ${formatHostForUrl(HOST)}). Double-click harbor-lan.bat or use start-lan.cmd.`);
    process.exit(1);
  }
  if (Number.isInteger(PORT) && PORT > 0) {
    const { results } = await findPortOccupants(PORT, HOST);
    const answered = results.filter((result) => result.reachable);
    if (answered.length) {
      for (const line of stalePortMessage(PORT, HOST, answered)) console.error(line);
      process.exit(1);
    }


    const unknown = results.filter((result) => result.unknown);
    if (unknown.length) {
      unknownPortLimits = `Could not probe ${unknown.map((result) => `${formatHostForUrl(result.address)}:${PORT} (${result.reason})`).join(', ')} before binding.`;
    }
  }

  server.once('error', (error) => {


    if (error && error.code === 'EADDRINUSE') {
      process.exitCode = 1;
      process.exit(1);
      return;
    }
    server.emit('error', error);
  });
  server.listen(PORT, HOST, () => {
    const address = server.address();
    const boundPort = address && typeof address === 'object' ? address.port : PORT;
    const boundAddress = address && typeof address === 'object' ? address.address : HOST;
    console.log(`Harbor listening on ${listeningUrls(boundPort, boundAddress).join(' and ')}`);
    console.log(`Harbor API v${API_VERSION} (server ${SERVER_VERSION}, pid ${process.pid}, started ${new Date(STARTED_AT).toISOString()})`);
    if (unknownPortLimits) {
      console.log(`Note: ${unknownPortLimits} The bind succeeded on its own address; the unprobed address could not be confirmed free.`);
    }
    if (WILDCARD_HOSTS.has(boundAddress)) {
      console.log('LAN access is on. Devices on your local network can open these addresses. Use only networks you trust.');
    } else if (WILDCARD_HOSTS.has(HOST)) {
      const message = `LAN access was requested with HARBOR_HOST=${HOST}, but Node bound to ${boundAddress}. Start Harbor from a normal terminal by double-clicking harbor-lan.bat (or start-lan.cmd) to listen on the LAN.`;
      if (REQUIRE_LAN) {
        console.error(message);
        console.error('Harbor stopped because LAN mode was required and no LAN address was bound.');
        server.close(() => process.exit(1));
        const timer = setTimeout(() => process.exit(1), 2000);
        timer.unref();
        return;
      }
      console.log(message);
    }
    if (PUBLIC_HOSTS.length) {
      console.log(`Public host names allowed: ${PUBLIC_HOSTS.join(', ')}. Requests with other Host names are rejected.`);
    }

    stateCache.refresh().catch(() => {});
    liveSnapshotCache.refresh().catch(() => {});
    conversationsCache.refresh().catch(() => {});
    void autoEnsureHarborDependencies().then((result) => {
      if (result && result.changed) {
        invalidateStateCache();
        console.log(result.message || 'Harbor dependencies updated.');
      } else if (result && result.ok === false) {
        console.error(result.message || 'Harbor dependency install failed.');
      } else if (result && result.components && result.components.freebuffMcp && result.components.freebuffMcp.installed) {
        invalidateStateCache();
        const installed = result.components.freebuffMcp;
        const version = installed.version ? ` (v${installed.version})` : '';
        const place = installed.fallback === 'local' ? ' in the Harbor data folder' : '';
        console.log(`Freebuff MCP bridge installed${version}${place}.`);
      }
    }).catch((error) => {
      console.error(`Harbor dependencies: ${cleanText(error && error.message, 240) || 'install failed'}`);
    });
  });
}

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down.`);
  stopMediaBridge();
  stopAudioLevelsBridge();
  server.close(() => {
    process.exit(0);
  });
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  const timer = setTimeout(() => {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    process.exit(1);
  }, 5000);
  timer.unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('exit', () => {
  stopMediaBridge();
  stopAudioLevelsBridge();
});

await start();
