import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { envPath, homePath } from '../paths.mjs';

const CCUSAGE_VERSION = '20.1.3';
const DEFAULT_DATA_DIR = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'data').replace(/\\/g, '/');
const CACHE_FILE = 'ccusage-cache.json';
const CACHE_VERSION = 1;
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_COMMAND_TIMEOUT_MS = 20 * 1000;
const DEFAULT_TOTAL_TIMEOUT_MS = 45 * 1000;
const DEFAULT_BUN_TIMEOUT_MS = 5 * 1000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const DEEP_AI_PI_SESSIONS = envPath(
  'HARBOR_DEEPAI_PI_DIR',
  homePath('.deepai-code', 'userdata', 'deepai', 'pi', 'deepai', 'sessions'),
);
const PROVIDER_ORDER = ['claude', 'codex', 'opencode', 'copilot', 'pi'];

function number(value) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round(value) {
  return Math.round(number(value) * 1e12) / 1e12;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function unique(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function uniqueErrors(values) {
  return unique(values.map((value) => String(value).trim()).filter(Boolean)).slice(0, 50);
}

function displayPath(value) {
  return path.resolve(value).replaceAll('\\', '/');
}

function expandHome(value) {
  if (!value) return value;
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function splitPathList(value) {
  if (!value) return [];
  const separator = process.platform === 'win32' ? /[;,]/ : /[:,]/;
  return String(value)
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean)
    .map(expandHome);
}

function exists(value) {
  try {
    return fs.existsSync(value);
  } catch {
    return false;
  }
}

function sourceList(paths) {
  return unique(paths.map(displayPath));
}

function envPathList(name) {
  return splitPathList(process.env[name]);
}

function resolveDataDir(value) {
  const raw = value || process.env.HARBOR_DATA_DIR || DEFAULT_DATA_DIR;
  return path.resolve(expandHome(String(raw)));
}

function resolveTimeout(value, fallback) {
  const timeout = number(value);
  return timeout > 0 ? timeout : fallback;
}

function buildProviderDefinitions(options = {}) {
  const home = os.homedir();
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  const xdgData = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const configuredPiPaths = Array.isArray(options.piPaths)
    ? options.piPaths
    : options.piPaths
      ? [options.piPaths]
      : [];

  const claudeConfigs = envPathList('CLAUDE_CONFIG_DIR');
  if (!claudeConfigs.length) {
    claudeConfigs.push(path.join(home, '.claude'), path.join(xdgConfig, 'claude'));
  }
  const claudeSources = [];
  for (const config of claudeConfigs) {
    if (path.basename(config).toLowerCase() === 'projects') {
      if (exists(config)) claudeSources.push(config);
      continue;
    }
    const projects = path.join(config, 'projects');
    if (exists(projects)) claudeSources.push(projects);
    else if (exists(config)) claudeSources.push(config);
  }

  const codexRoots = envPathList('CODEX_HOME');
  if (!codexRoots.length) codexRoots.push(path.join(home, '.codex'));
  const codexSources = [];
  for (const root of codexRoots) {
    const sessions = path.join(root, 'sessions');
    const archived = path.join(root, 'archived_sessions');
    if (exists(sessions)) codexSources.push(sessions);
    if (exists(archived)) codexSources.push(archived);
    if (!exists(sessions) && !exists(archived) && exists(root)) codexSources.push(root);
  }

  const openCodeRoot = path.join(xdgData, 'opencode');
  const openCodeDb = path.join(openCodeRoot, 'opencode.db');
  const openCodeSources = [];
  if (exists(openCodeDb)) openCodeSources.push(openCodeDb);
  else if (exists(openCodeRoot)) openCodeSources.push(openCodeRoot);

  const copilotRoot = envPathList('COPILOT_HOME')[0] || path.join(home, '.copilot');
  const copilotSessionState = path.join(copilotRoot, 'session-state');
  const copilotSources = [];
  if (exists(copilotSessionState)) copilotSources.push(copilotSessionState);
  else if (exists(copilotRoot)) copilotSources.push(copilotRoot);

  const piPaths = unique([
    path.join(home, '.pi', 'agent', 'sessions'),
    DEEP_AI_PI_SESSIONS,
    ...configuredPiPaths.map(expandHome),
  ])
    .filter(exists)
    .map((value) => path.resolve(value));

  return [
    {
      id: 'claude',
      label: 'Claude Code',
      sources: sourceList(claudeSources),
      piPaths: [],
    },
    {
      id: 'codex',
      label: 'Codex',
      sources: sourceList(codexSources),
      piPaths: [],
    },
    {
      id: 'opencode',
      label: 'OpenCode',
      sources: sourceList(openCodeSources),
      piPaths: [],
    },
    {
      id: 'copilot',
      label: 'GitHub Copilot CLI',
      sources: sourceList(copilotSources),
      piPaths: [],
    },
    {
      id: 'pi',
      label: 'pi-agent',
      sources: sourceList(piPaths),
      piPaths,
    },
  ];
}

function emptyProvider(definition, includeSessions = true) {
  return {
    detected: false,
    installed: definition.sources.length > 0,
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalCost: 0,
    days: 0,
    sessions: includeSessions ? 0 : null,
    lastActiveAt: null,
    sources: definition.sources,
  };
}

function emptyResult(providerDefinitions, includeSessions, errors, generatedAt = new Date().toISOString()) {
  const providers = {};
  for (const definition of providerDefinitions) {
    providers[definition.id] = emptyProvider(definition, includeSessions);
  }
  return {
    available: false,
    generatedAt,
    source: `ccusage@${CCUSAGE_VERSION}`,
    providers,
    detected: [],
    errors: uniqueErrors(errors),
  };
}

function providerArgs(definition, report, options) {
  const args = [definition.id, report, '--json', '--offline', '--no-color'];
  if (definition.id === 'pi' && definition.piPaths?.length) {
    args.push('--pi-path', definition.piPaths.join(','));
  }
  if (options.extraArgs?.length) args.push(...options.extraArgs);
  return args;
}

function parseJsonOutput(stdout, stderr, label) {
  const text = String(stdout || '').trim();
  if (!text) {
    throw new Error(`${label} returned no JSON output${stderr ? `: ${cleanOutput(stderr)}` : ''}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        // Fall through to the diagnostic below.
      }
    }
    throw new Error(`${label} returned invalid JSON: ${cleanOutput(text)}`);
  }
}

function cleanOutput(value) {
  return String(value || '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);
}

function killProcessTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {});
      killer.unref();
    } catch {
      // Fall back to child.kill below.
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // The process may have exited between the timeout and this call.
  }
}

function runProcess(command, args, options = {}) {
  const timeoutMs = Math.max(1, number(options.timeoutMs));
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, {
        windowsHide: true,
        env: options.env || process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(error);
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let timer = null;

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result);
    };

    timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      finish(new Error(`timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');

    const collect = (target, chunk) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const current = target === 'stdout' ? stdout : stderr;
      if (current.length >= MAX_OUTPUT_BYTES) return;
      const room = MAX_OUTPUT_BYTES - current.length;
      const piece = text.slice(0, room);
      if (target === 'stdout') stdout += piece;
      else stderr += piece;
    };

    child.stdout?.on('data', (chunk) => collect('stdout', chunk));
    child.stderr?.on('data', (chunk) => collect('stderr', chunk));
    child.on('error', (error) => finish(error));
    child.on('close', (code, signal) => {
      if (timedOut) return;
      finish(null, { code, signal, stdout, stderr });
    });
  });
}

async function detectBun(options, deadline) {
  const bunPath = expandHome(options.bunPath || process.env.CCUSAGE_BUN || 'bun');
  const bunTimeout = Math.min(
    resolveTimeout(options.bunTimeoutMs, DEFAULT_BUN_TIMEOUT_MS),
    deadline - Date.now(),
  );
  if (bunTimeout <= 0) throw new Error('overall ccusage timeout was exceeded before bun could start');

  let result;
  try {
    result = await runProcess(bunPath, ['--version'], {
      timeoutMs: bunTimeout,
      env: process.env,
    });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`bun was not found (${bunPath}); ccusage cannot be invoked without bun`);
    }
    throw new Error(`could not run ${bunPath}: ${error.message}`);
  }

  if (result.code !== 0) {
    throw new Error(
      `bun --version failed with exit code ${result.code}${result.stderr ? `: ${cleanOutput(result.stderr)}` : ''}`,
    );
  }

  const version = String(result.stdout || '').trim().split(/\r?\n/)[0] || 'unknown';
  return { bunPath, version };
}

async function invokeCCUsage(runtime, args, options, deadline) {
  const remaining = Math.min(
    resolveTimeout(options.timeoutMs, DEFAULT_COMMAND_TIMEOUT_MS),
    deadline - Date.now(),
  );
  if (remaining <= 0) throw new Error('overall ccusage timeout was exceeded');

  const ccusageArgs = ['x', '--no-install', `ccusage@${CCUSAGE_VERSION}`, ...args];
  const env = {
    ...process.env,
    CCUSAGE_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    CI: process.env.CI || '1',
  };

  let result;
  try {
    result = await runProcess(runtime.bunPath, ccusageArgs, {
      timeoutMs: remaining,
      env,
    });
  } catch (error) {
    throw new Error(`bun x ccusage@${CCUSAGE_VERSION} ${args.join(' ')} failed: ${error.message}`);
  }

  if (result.code !== 0) {
    const diagnostic = cleanOutput(result.stderr || result.stdout);
    throw new Error(
      `ccusage ${args.join(' ')} exited ${result.code}${diagnostic ? `: ${diagnostic}` : ''}`,
    );
  }

  return parseJsonOutput(
    result.stdout,
    result.stderr,
    `ccusage ${args.join(' ')}`,
  );
}

function totalsFrom(report) {
  if (report?.totals && typeof report.totals === 'object') return report.totals;
  if (Array.isArray(report?.daily) && report.daily.length) {
    return report.daily.reduce(
      (sum, row) => {
        sum.inputTokens += number(row.inputTokens);
        sum.outputTokens += number(row.outputTokens);
        sum.cacheReadTokens += number(row.cacheReadTokens);
        sum.cacheCreationTokens += number(row.cacheCreationTokens);
        sum.totalTokens += number(row.totalTokens);
        sum.totalCost += number(row.totalCost ?? row.costUSD);
        return sum;
      },
      {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        totalTokens: 0,
        totalCost: 0,
      },
    );
  }
  if (Array.isArray(report?.sessions) && report.sessions.length) {
    return report.sessions.reduce(
      (sum, row) => {
        sum.inputTokens += number(row.inputTokens);
        sum.outputTokens += number(row.outputTokens);
        sum.cacheReadTokens += number(row.cacheReadTokens);
        sum.cacheCreationTokens += number(row.cacheCreationTokens);
        sum.totalTokens += number(row.totalTokens);
        sum.totalCost += number(row.totalCost ?? row.costUSD);
        return sum;
      },
      {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        totalTokens: 0,
        totalCost: 0,
      },
    );
  }
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
    totalCost: 0,
  };
}

function isoDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function dayFrom(value) {
  const iso = isoDate(value);
  return iso ? iso.slice(0, 10) : null;
}

function collectSessionFacts(rows) {
  const dates = new Set();
  let lastActiveAt = null;
  for (const row of rows) {
    for (const key of ['firstActivity', 'lastActivity', 'firstActiveAt', 'lastActiveAt']) {
      const day = dayFrom(row?.[key]);
      if (day) dates.add(day);
    }
    for (const key of ['lastActivity', 'lastActiveAt']) {
      const iso = isoDate(row?.[key]);
      if (iso && (!lastActiveAt || iso > lastActiveAt)) lastActiveAt = iso;
    }
  }
  return { dates, lastActiveAt };
}

async function probeProvider(definition, runtime, options, deadline) {
  const includeSessions = options.includeSessions !== false;
  const errors = [];

  const dailyTask = invokeCCUsage(
    runtime,
    providerArgs(definition, 'daily', options),
    options,
    deadline,
  );
  const sessionTask = includeSessions
    ? invokeCCUsage(runtime, providerArgs(definition, 'session', options), options, deadline)
    : Promise.resolve(null);

  const [dailyResult, sessionResult] = await Promise.allSettled([dailyTask, sessionTask]);

  let daily = null;
  let sessionReport = null;
  if (dailyResult.status === 'fulfilled') daily = dailyResult.value;
  else errors.push(`ccusage ${definition.id} daily failed: ${dailyResult.reason?.message || dailyResult.reason}`);

  if (includeSessions) {
    if (sessionResult.status === 'fulfilled') sessionReport = sessionResult.value;
    else errors.push(`ccusage ${definition.id} session failed: ${sessionResult.reason?.message || sessionResult.reason}`);
  }

  const dailyRows = Array.isArray(daily?.daily) ? daily.daily : [];
  const sessionRows = Array.isArray(sessionReport?.sessions) ? sessionReport.sessions : [];
  const facts = collectSessionFacts(sessionRows);
  const dailyTotals = daily ? totalsFrom(daily) : null;
  const sessionTotals = sessionReport ? totalsFrom(sessionReport) : null;
  const totals = dailyRows.length > 0
    ? dailyTotals
    : sessionTotals || dailyTotals || totalsFrom(null);
  const detected = dailyRows.length > 0 || sessionRows.length > 0 || number(totals.totalTokens) > 0;
  const installed = definition.sources.length > 0 || detected;

  const provider = {
    detected,
    installed,
    totalTokens: number(totals.totalTokens),
    inputTokens: number(totals.inputTokens),
    outputTokens: number(totals.outputTokens),
    cacheReadTokens: number(totals.cacheReadTokens),
    cacheCreationTokens: number(totals.cacheCreationTokens),
    totalCost: round(totals.totalCost ?? totals.costUSD),
    days: dailyRows.length || facts.dates.size,
    sessions: includeSessions ? sessionRows.length : null,
    lastActiveAt: facts.lastActiveAt,
    sources: definition.sources,
  };

  return {
    provider,
    success: dailyResult.status === 'fulfilled' || sessionResult.status === 'fulfilled',
    errors,
  };
}

async function collectLive(options, deadline, providerDefinitions) {
  let runtime;
  try {
    runtime = await detectBun(options, deadline);
  } catch (error) {
    return {
      runtime: null,
      results: [],
      successes: 0,
      errors: [error.message],
    };
  }

  const settled = await Promise.all(
    providerDefinitions.map(async (definition) => {
      try {
        return await probeProvider(definition, runtime, options, deadline);
      } catch (error) {
        return {
          provider: emptyProvider(definition, options.includeSessions !== false),
          success: false,
          errors: [`ccusage ${definition.id} failed: ${error.message}`],
        };
      }
    }),
  );

  return {
    runtime,
    results: settled,
    successes: settled.filter((result) => result.success).length,
    errors: settled.flatMap((result) => result.errors),
  };
}

function cachePayload(result, ttlMs) {
  const now = Date.now();
  return {
    version: CACHE_VERSION,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
    data: result,
  };
}

function validResult(value) {
  return Boolean(
    value
      && typeof value === 'object'
      && value.providers
      && typeof value.providers === 'object'
      && typeof value.available === 'boolean'
      && Array.isArray(value.detected)
      && Array.isArray(value.errors),
  );
}

function readCache(cachePath) {
  try {
    const payload = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (payload?.version !== CACHE_VERSION || !validResult(payload.data)) return null;
    const expiresAt = Date.parse(payload.expiresAt);
    if (Number.isNaN(expiresAt)) return null;
    return {
      ...payload,
      expiresAt,
      data: payload.data,
    };
  } catch {
    return null;
  }
}

function writeCache(cachePath, result, ttlMs) {
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  const tempPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = cachePayload(result, ttlMs);
  try {
    fs.writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    try {
      fs.renameSync(tempPath, cachePath);
    } catch {
      fs.rmSync(cachePath, { force: true });
      fs.renameSync(tempPath, cachePath);
    }
  } finally {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Best effort cleanup; the cache itself is already written.
    }
  }
}

function resultWithProviders(providerDefinitions, live, includeSessions) {
  const providers = {};
  for (let index = 0; index < providerDefinitions.length; index += 1) {
    const definition = providerDefinitions[index];
    providers[definition.id] = live.results[index]?.provider || emptyProvider(definition, includeSessions);
  }

  const generatedAt = new Date().toISOString();
  return {
    available: live.successes > 0,
    generatedAt,
    source: live.runtime
      ? `ccusage@${CCUSAGE_VERSION} via bun x --no-install (offline, bun ${live.runtime.version})`
      : `ccusage@${CCUSAGE_VERSION} (unavailable)`,
    providers,
    detected: PROVIDER_ORDER.filter((id) => providers[id]?.detected),
    errors: uniqueErrors(live.errors),
  };
}

export async function collectCCUsage(options = {}) {
  const providerDefinitions = buildProviderDefinitions(options);
  const includeSessions = options.includeSessions !== false;
  const dataDir = resolveDataDir(options.dataDir);
  const cachePath = path.join(dataDir, CACHE_FILE);
  const cacheTtlMs = Math.max(
    0,
    options.cacheTtlMs === undefined ? DEFAULT_CACHE_TTL_MS : number(options.cacheTtlMs),
  );
  const totalTimeoutMs = resolveTimeout(options.totalTimeoutMs, DEFAULT_TOTAL_TIMEOUT_MS);
  const deadline = Date.now() + totalTimeoutMs;

  const cached = readCache(cachePath);
  if (cached && cached.expiresAt > Date.now()) {
    return clone(cached.data);
  }

  const live = await collectLive(options, deadline, providerDefinitions);
  if (live.successes > 0) {
    const result = resultWithProviders(providerDefinitions, live, includeSessions);
    result.available = true;
    try {
      writeCache(cachePath, result, cacheTtlMs);
    } catch (error) {
      result.errors = uniqueErrors([...result.errors, `cache write failed at ${cachePath}: ${error.message}`]);
    }
    return result;
  }

  const liveErrors = live.errors.length
    ? live.errors
    : ['ccusage could not be invoked; bun or the cached ccusage package is unavailable'];

  if (cached) {
    const stale = clone(cached.data);
    stale.errors = uniqueErrors([
      ...(Array.isArray(stale.errors) ? stale.errors : []),
      ...liveErrors,
      `Live ccusage refresh failed; served stale cache from ${cached.createdAt || stale.generatedAt}.`,
    ]);
    return stale;
  }

  return emptyResult(providerDefinitions, includeSessions, liveErrors);
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  const modulePath = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(entry) === fs.realpathSync(modulePath);
  } catch {
    return path.resolve(entry) === modulePath;
  }
}

function formatProviderLine(id, provider) {
  return [
    id.padEnd(9),
    `detected=${String(provider.detected).padEnd(5)}`,
    `installed=${String(provider.installed).padEnd(5)}`,
    `tokens=${provider.totalTokens}`,
    `days=${provider.days}`,
    `sessions=${provider.sessions ?? 'n/a'}`,
    `cost=$${provider.totalCost}`,
    `last=${provider.lastActiveAt || 'n/a'}`,
  ].join(' ');
}

async function runSelfTest() {
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push({ name, ok: true });
    } catch (error) {
      checks.push({ name, ok: false, error: error.message });
    }
  };

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-ccusage-selftest-'));
  const previousDataDir = process.env.HARBOR_DATA_DIR;
  let result = null;
  let second = null;
  let cachePath = path.join(tempDir, CACHE_FILE);

  try {
    process.env.HARBOR_DATA_DIR = tempDir;
    result = await collectCCUsage({ cacheTtlMs: DEFAULT_CACHE_TTL_MS });
    second = await collectCCUsage({ cacheTtlMs: DEFAULT_CACHE_TTL_MS });
    cachePath = path.join(tempDir, CACHE_FILE);

    check('HARBOR_DATA_DIR is honored for the cache', () => {
      assert.equal(fs.existsSync(cachePath), true);
    });

    check('result has the requested top-level shape', () => {
      assert.equal(typeof result.available, 'boolean');
      assert.equal(typeof result.generatedAt, 'string');
      assert.equal(typeof result.source, 'string');
      assert.equal(typeof result.providers, 'object');
      assert.ok(Array.isArray(result.detected));
      assert.ok(Array.isArray(result.errors));
      assert.deepEqual(Object.keys(result.providers), PROVIDER_ORDER);
    });

    check('detected is derived from provider flags', () => {
      assert.deepEqual(
        result.detected,
        PROVIDER_ORDER.filter((id) => result.providers[id].detected),
      );
    });

    check('Claude has no usage and is not detected', () => {
      assert.equal(result.providers.claude.detected, false);
      assert.equal(result.providers.claude.totalTokens, 0);
      assert.equal(result.providers.claude.totalCost, 0);
      assert.equal(result.providers.claude.days, 0);
    });

    for (const id of ['codex', 'opencode', 'copilot']) {
      check(`${id} has real token usage`, () => {
        assert.equal(result.providers[id].detected, true);
        assert.ok(result.providers[id].totalTokens > 0);
        assert.ok(result.providers[id].days > 0);
      });
    }

    if (exists(DEEP_AI_PI_SESSIONS)) {
      check('pi DeepAI sessions are detected without a second provider', () => {
        assert.equal(result.providers.pi.detected, true);
        assert.ok(result.providers.pi.totalTokens > 0);
        assert.ok(result.providers.pi.sessions > 0);
        assert.ok(result.providers.pi.sources.some((value) => value.includes('.deepai-code')));
      });
    }

    check('provider totals are internally plausible', () => {
      for (const id of PROVIDER_ORDER) {
        const provider = result.providers[id];
        assert.ok(provider.totalTokens >= provider.inputTokens + provider.outputTokens);
        assert.ok(provider.totalCost >= 0);
      }
    });

    check('second call is served from the fresh disk cache', () => {
      assert.equal(second.generatedAt, result.generatedAt);
      assert.equal(second.providers.codex.totalTokens, result.providers.codex.totalTokens);
      assert.equal(second.available, result.available);
    });

    const staleData = clone(result);
    staleData.generatedAt = '2000-01-01T00:00:00.000Z';
    staleData.source = 'synthetic stale cache';
    writeCache(cachePath, staleData, -1000);
    const stale = await collectCCUsage({
      dataDir: tempDir,
      bunPath: 'ccusage-selftest-no-such-bun',
      bunTimeoutMs: 250,
      timeoutMs: 250,
      totalTimeoutMs: 750,
    });
    check('stale cache is served when ccusage cannot run', () => {
      assert.equal(stale.generatedAt, staleData.generatedAt);
      assert.equal(stale.providers.codex.totalTokens, result.providers.codex.totalTokens);
      assert.ok(stale.errors.some((error) => error.toLowerCase().includes('stale cache')));
    });

    console.log('ccusage collector self-test');
    console.log(`available: ${result.available}`);
    console.log(`source: ${result.source}`);
    console.log(`generatedAt: ${result.generatedAt}`);
    console.log(`detected: ${result.detected.join(', ') || '(none)'}`);
    for (const id of PROVIDER_ORDER) {
      console.log(formatProviderLine(id, result.providers[id]));
      console.log(`  sources: ${result.providers[id].sources.join(', ') || '(none)'}`);
    }
    console.log(`cache: ${displayPath(cachePath)} (TTL ${Math.round(DEFAULT_CACHE_TTL_MS / 1000)}s)`);
    if (result.errors.length) console.log(`errors: ${result.errors.join(' | ')}`);

    const failed = checks.filter((item) => !item.ok);
    console.log(`checks: ${checks.length - failed.length}/${checks.length} passed`);
    for (const item of failed) console.log(`FAIL ${item.name}: ${item.error}`);
    return failed.length === 0;
  } catch (error) {
    console.error(`self-test crashed: ${error.stack || error.message}`);
    return false;
  } finally {
    if (previousDataDir === undefined) delete process.env.HARBOR_DATA_DIR;
    else process.env.HARBOR_DATA_DIR = previousDataDir;
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // The temp directory is safe to leave behind if Windows still has a handle open.
    }
  }
}

if (isMainModule()) {
  const ok = await runSelfTest();
  process.exitCode = ok ? 0 : 1;
}
