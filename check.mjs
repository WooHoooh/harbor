#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = dirname(fileURLToPath(import.meta.url));
const COLLECTORS = ['codex', 'claude', 'opencode', 'deepai', 'freebuff'];
const REQUIRED = [
  'server.mjs',
  'catalog.mjs',
  'detect.mjs',
  'usage-sources.mjs',
  'updater.mjs',
  'mcp.mjs',
  ...COLLECTORS.map((id) => `collectors/${id}.mjs`),
];
const SKIP_DIRS = new Set(['node_modules', 'data']);

const failures = [];
const passed = [];
const failedFiles = new Set();

function posixPath(file) {
  return relative(ROOT, file).split(sep).join('/');
}

function fail(file, message) {
  failures.push({ file: file || '', message: String(message).replace(/\s+$/, '') });
}

function pass(file, message) {
  passed.push({ file, message });
}

function firstLines(text, limit = 12) {
  const cleaned = String(text || '')
    .replaceAll(ROOT + sep, '')
    .replaceAll(ROOT, '.')
    .trim();
  if (!cleaned) return '';
  return cleaned.split(/\r?\n/).slice(0, limit).join('\n');
}

function syntaxErrorText(result) {
  if (result.error) return result.error.message;
  const detail = firstLines(result.stderr) || firstLines(result.stdout);
  if (detail) return detail;
  if (result.signal) return `node --check was terminated by ${result.signal}`;
  return `node --check exited with code ${result.status}`;
}

function collectMjsFiles(dir, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    fail(posixPath(dir) || '.', `cannot read directory: ${error.message}`);
    return found;
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectMjsFiles(join(dir, entry.name), found);
    } else if (entry.isFile() && entry.name.endsWith('.mjs')) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

function checkRequiredFiles() {
  for (const name of REQUIRED) {
    const file = resolve(ROOT, name);
    try {
      if (!existsSync(file) || !statSync(file).isFile()) {
        fail(name, 'missing required file');
        failedFiles.add(name);
      }
    } catch (error) {
      fail(name, `cannot access required file: ${error.message}`);
      failedFiles.add(name);
    }
  }
}

function checkSyntax(files) {
  console.log('Syntax (node --check)');
  if (files.length === 0) {
    console.log('  (no .mjs files found)');
    return;
  }

  for (const file of files) {
    const name = posixPath(file);
    const result = spawnSync(process.execPath, ['--check', file], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
    });

    if (result.error || result.status !== 0) {
      failedFiles.add(name);
      fail(name, `syntax check failed: ${syntaxErrorText(result)}`);
      console.log(`  FAIL  ${name}`);
    } else {
      pass(name, 'syntax ok');
      console.log(`  PASS  ${name}`);
    }
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function checkNonEmptyString(object, key, name, problems) {
  if (typeof object[key] !== 'string' || object[key].trim() === '') {
    problems.push(`${name}: ${key} must be a non-empty string`);
  }
}

function validateTokens(tokens, name, problems) {
  if (!isObject(tokens)) {
    problems.push(`${name}: tokens must be an object`);
    return;
  }

  const keys = Object.keys(tokens);
  if (keys.length === 0) {
    problems.push(`${name}: tokens must contain at least one token field`);
    return;
  }

  const walk = (value, path) => {
    if (value === null) return;
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value < 0) {
        problems.push(`${name}: ${path} must be a non-negative number or null`);
      }
      return;
    }
    if (Array.isArray(value) || isObject(value)) {
      const entries = Array.isArray(value)
        ? value.map((item, index) => [`${path}[${index}]`, item])
        : Object.entries(value).map(([key, item]) => [`${path}.${key}`, item]);
      for (const [childPath, childValue] of entries) walk(childValue, childPath);
      return;
    }
    problems.push(`${name}: ${path} must be a number or null`);
  };

  for (const [key, value] of Object.entries(tokens)) walk(value, `tokens.${key}`);
}

function validateCollector(result, id, name) {
  const problems = [];
  if (!isObject(result)) {
    fail(name, `collect() must return an object, got ${Array.isArray(result) ? 'array' : typeof result}`);
    return [];
  }

  for (const field of ['id', 'name', 'status']) {
    checkNonEmptyString(result, field, 'collector', problems);
  }

  validateTokens(result.tokens, 'collector', problems);

  for (const field of ['sessions', 'limits', 'models']) {
    if (!Array.isArray(result[field])) {
      problems.push(`collector: ${field} must be an array`);
    }
  }

  if (typeof result.id === 'string' && result.id.trim() && result.id !== id) {
    problems.push(`collector: id is "${result.id}", expected "${id}"`);
  }

  for (const problem of problems) fail(name, problem);
  if (problems.length === 0) {
    pass(name, `collect ok (${result.id}: ${result.sessions.length} sessions, ${result.limits.length} limits, ${result.models.length} models)`);
  }
  return problems;
}




function validateFreebuffAccountUsage(value, name) {
  const problems = [];
  if (value === undefined || value === null) return problems;
  if (!isObject(value)) {
    problems.push(`${name}: accountUsage must be an object or null`);
    return problems;
  }
  if (value.ok !== true) problems.push(`${name}: accountUsage.ok must be true when accountUsage is present`);

  for (const section of ['lifetime', 'recent', 'streak']) {
    if (!isObject(value[section])) problems.push(`${name}: accountUsage.${section} must be an object`);
  }
  if (isObject(value.lifetime)) {
    for (const field of ['totalTokens', 'inputTokens', 'outputTokens', 'costUsd', 'days']) {
      const amount = value.lifetime[field];
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
        problems.push(`${name}: accountUsage.lifetime.${field} must be a non-negative number`);
      }
    }
  }
  if (isObject(value.recent)) {
    for (const field of ['days', 'messages', 'totalTokens']) {
      const amount = value.recent[field];
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
        problems.push(`${name}: accountUsage.recent.${field} must be a non-negative number`);
      }
    }
  }
  if (isObject(value.streak)) {
    for (const field of ['current', 'longest']) {
      const amount = value.streak[field];
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
        problems.push(`${name}: accountUsage.streak.${field} must be a non-negative number`);
      }
    }
  }
  if (value.activeDates !== undefined && !Array.isArray(value.activeDates)) {
    problems.push(`${name}: accountUsage.activeDates must be an array when present`);
  }
  if (value.sessionsByModel !== undefined && !Array.isArray(value.sessionsByModel)) {
    problems.push(`${name}: accountUsage.sessionsByModel must be an array when present`);
  }
  if (isObject(value.lifetime) && value.lifetime.daily !== undefined) {
    if (!Array.isArray(value.lifetime.daily)) {
      problems.push(`${name}: accountUsage.lifetime.daily must be an array when present`);
    } else {
      for (const entry of value.lifetime.daily.slice(0, 50)) {
        if (!isObject(entry) || typeof entry.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)
          || typeof entry.tokens !== 'number' || !Number.isFinite(entry.tokens) || entry.tokens < 0) {
          problems.push(`${name}: accountUsage.lifetime.daily entries must be { date, tokens }`);
          break;
        }
      }
    }
  }
  return problems;
}

function validateCatalog(catalog, name) {
  const problems = [];
  if (!isObject(catalog)) {
    fail(name, `getCatalog() must return an object, got ${Array.isArray(catalog) ? 'array' : typeof catalog}`);
    return [];
  }
  if (!Array.isArray(catalog.providers)) problems.push('catalog: providers must be an array');
  if (!Array.isArray(catalog.models)) problems.push('catalog: models must be an array');
  if (problems.length) {
    for (const problem of problems) fail(name, problem);
    return problems;
  }

  const providerIds = new Set();
  for (const [index, provider] of catalog.providers.entries()) {
    if (!isObject(provider)) {
      problems.push(`catalog: providers[${index}] must be an object`);
      continue;
    }
    if (typeof provider.id !== 'string' || provider.id.trim() === '') {
      problems.push(`catalog: providers[${index}].id must be a non-empty string`);
      continue;
    }
    if (providerIds.has(provider.id)) {
      problems.push(`catalog: duplicate provider id "${provider.id}"`);
    }
    providerIds.add(provider.id);
  }

  const modelIds = new Set();
  for (const [index, model] of catalog.models.entries()) {
    if (!isObject(model)) {
      problems.push(`catalog: models[${index}] must be an object`);
      continue;
    }
    if (typeof model.provider !== 'string' || model.provider.trim() === '') {
      problems.push(`catalog: models[${index}].provider must be a non-empty string`);
    } else if (!providerIds.has(model.provider)) {
      problems.push(`catalog: models[${index}] ("${model.id || index}") references unknown provider "${model.provider}"`);
    }
    if (typeof model.id !== 'string' || model.id.trim() === '') {
      problems.push(`catalog: models[${index}].id must be a non-empty string`);
    } else {

      const scoped = `${model.provider || ''}::${model.id}`;
      if (modelIds.has(scoped)) {
        problems.push(`catalog: duplicate model id "${model.id}" for provider "${model.provider}"`);
      } else {
        modelIds.add(scoped);
      }
    }
    if (model.theosPerRequest !== undefined && (typeof model.theosPerRequest !== 'number' || !Number.isFinite(model.theosPerRequest) || model.theosPerRequest < 0)) {
      problems.push(`catalog: models[${index}] ("${model.id || index}") has invalid theosPerRequest`);
    }
    if (model.family !== undefined && (typeof model.family !== 'string' || model.family.trim() === '')) {
      problems.push(`catalog: models[${index}] ("${model.id || index}") has invalid family`);
    }
  }

  for (const problem of problems) fail(name, problem);
  if (problems.length === 0) {
    pass(name, `catalog ok (${catalog.providers.length} providers, ${catalog.models.length} models)`);
  }
  return problems;
}

async function importModule(file, name) {
  try {
    return await import(pathToFileURL(file).href);
  } catch (error) {
    fail(name, `import failed: ${error?.message || error}`);
    return null;
  }
}

async function checkCollector(id) {
  const file = resolve(ROOT, 'collectors', `${id}.mjs`);
  const name = `collectors/${id}.mjs`;
  if (failedFiles.has(name) || !existsSync(file)) return;

  console.log(`Runtime: ${name}`);
  const mod = await importModule(file, name);
  if (!mod) {
    console.log(`  FAIL  ${name}`);
    return;
  }

  const collect = typeof mod.collect === 'function'
    ? mod.collect.bind(mod)
    : typeof mod.default?.collect === 'function'
      ? mod.default.collect.bind(mod.default)
      : null;
  if (!collect) {
    fail(name, 'does not export a collect() function');
    console.log(`  FAIL  ${name}`);
    return;
  }

  let result;
  const previousAccountMode = process.env.HARBOR_FREEBUFF_ACCOUNT;
  if (id === 'freebuff') process.env.HARBOR_FREEBUFF_ACCOUNT = 'off';
  try {
    result = await collect();
  } catch (error) {
    fail(name, `collect() threw: ${error?.message || error}`);
    console.log(`  FAIL  ${name}`);
    return;
  } finally {
    if (id === 'freebuff') {
      if (previousAccountMode === undefined) delete process.env.HARBOR_FREEBUFF_ACCOUNT;
      else process.env.HARBOR_FREEBUFF_ACCOUNT = previousAccountMode;
    }
  }

  const problems = validateCollector(result, id, name);
  if (id === 'freebuff' && isObject(result)) {
    const accountProblems = validateFreebuffAccountUsage(result.accountUsage, name);
    if (result.accountUsage !== null && result.accountUsage !== undefined) {
      accountProblems.push(`${name}: accountUsage must be null when HARBOR_FREEBUFF_ACCOUNT=off`);
    }
    for (const problem of accountProblems) fail(name, problem);
    if (problems.length === 0 && accountProblems.length === 0) {
      pass(name, 'collector works with HARBOR_FREEBUFF_ACCOUNT=off (optional accountUsage absent)');
      console.log(`  PASS  ${name}: account usage off is safe`);
    }
  }
  console.log(`  ${problems.length === 0 ? 'PASS' : 'FAIL'}  ${name}`);
}

async function checkCatalog() {
  const file = resolve(ROOT, 'catalog.mjs');
  const name = 'catalog.mjs';
  if (failedFiles.has(name) || !existsSync(file)) return;

  console.log(`Runtime: ${name}`);
  const mod = await importModule(file, name);
  if (!mod) {
    console.log(`  FAIL  ${name}`);
    return;
  }

  const getCatalog = typeof mod.getCatalog === 'function'
    ? mod.getCatalog.bind(mod)
    : typeof mod.default?.getCatalog === 'function'
      ? mod.default.getCatalog.bind(mod.default)
      : null;
  if (!getCatalog) {
    fail(name, 'does not export a getCatalog() function');
    console.log(`  FAIL  ${name}`);
    return;
  }

  let catalog;
  try {
    catalog = await getCatalog();
  } catch (error) {
    fail(name, `getCatalog() threw: ${error?.message || error}`);
    console.log(`  FAIL  ${name}`);
    return;
  }

  const problems = validateCatalog(catalog, name);
  if (catalog.providers.some((provider) => provider.id === 'claude')) {
    fail(name, 'catalog: claude must not be listed when no Claude usage data exists');
  }
  if (typeof mod.resolveProviderId !== 'function' || mod.resolveProviderId('deepai-deepseek') !== 'deepai') {
    problems.push('resolveProviderId: deepai-deepseek must resolve to deepai');
    fail(name, 'resolveProviderId: deepai-deepseek must resolve to deepai');
  } else {
    pass(name, 'provider alias deepai-deepseek resolves to deepai');
    console.log('  PASS  provider alias deepai-deepseek -> deepai');
  }
  console.log(`  ${problems.length === 0 ? 'PASS' : 'FAIL'}  ${name}`);
}

async function checkLiveClassification() {
  const name = 'collectors/live.mjs classification';
  const file = resolve(ROOT, 'collectors', 'live.mjs');
  const mod = await importModule(file, name);
  if (!mod || typeof mod.classifyProcessRow !== 'function') {
    fail(name, 'does not export classifyProcessRow()');
    return;
  }

  const fixtures = [
    ['node.exe', 'node C:\\tools\\freebuff-mcp\\cli.js serve', 'helper'],
    ['bun.exe', 'bun C:\\app\\node_modules\\@codebufffreebuff-desktop\\orchestrator\\index.js', 'helper'],
    ['Freebuff.exe', '"C:\\Program Files\\Freebuff\\Freebuff.exe" --app-shell', 'helper'],
    ['codex-windows-sandbox-service.exe', 'codex-windows-sandbox-service.exe', 'helper'],
    ['codex.exe', 'codex --task "Implement endpoint"', 'agent'],
    ['opencode.exe', 'opencode run "Fix test"', 'agent'],
    ['node.exe', 'node C:\\agent\\node_modules\\@deepseek-ai\\dsh\\bin\\bin.mjs --thread t-1', 'agent'],
    ['python.exe', 'python helper.py --provider codex', 'ignore'],
    ['node.exe', 'node helper.js opencode', 'ignore'],
  ];
  const problems = [];
  for (const [Name, CommandLine, expected] of fixtures) {
    const actual = mod.classifyProcessRow({ ProcessId: 900001, ParentProcessId: 1, Name, CommandLine }).kind;
    if (actual !== expected) problems.push(`${Name} expected ${expected}, got ${actual}`);
  }
  if (problems.length) fail(name, problems.join('; '));
  else {
    pass(name, `${fixtures.length} helper/agent process classifications passed`);
    console.log(`  PASS  ${fixtures.length} live helper/agent process classifications`);
  }
}

async function checkConnectionStore() {
  const name = 'connections.mjs storage';
  const report = (ok, message) => {
    (ok ? pass : fail)(name, message);
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}: ${message}`);
  };
  const tempDir = mkdtempSync(join(tmpdir(), 'harbor-check-data-'));
  const storePath = join(tempDir, 'connections.json');
  const previousDataDir = process.env.HARBOR_DATA_DIR;
  const legacyKey = 'check-legacy-key-0123456789';
  try {
    writeFileSync(storePath, JSON.stringify({ version: 1, connections: { claude: { apiKey: legacyKey } } }));
    process.env.HARBOR_DATA_DIR = tempDir;
    const moduleUrl = `${pathToFileURL(resolve(ROOT, 'connections.mjs')).href}?check=${process.pid}-${Date.now()}`;
    const mod = await import(moduleUrl);
    let connections = await mod.getConnections();
    let claude = connections.find((row) => row.id === 'claude');
    const legacyOk = claude?.configured === true && claude?.builtin === true
      && !JSON.stringify(claude).includes(legacyKey);
    report(legacyOk, legacyOk ? 'loads v1 credentials and returns only a masked key' : 'v1 credential compatibility failed');

    const added = await mod.saveConnection({ name: 'Check Gateway', mode: 'local' });
    const missingUrlTest = await mod.testConnection(added.id);
    await mod.saveConnection({ provider: added.id, baseUrl: 'http://127.0.0.1:10' });
    connections = await mod.getConnections();
    const customOk = added.id === 'custom-check-gateway'
      && connections.some((row) => row.id === added.id && !row.builtin && row.mode === 'local' && row.configured);
    report(customOk, customOk ? 'adds, updates, and lists a custom provider' : 'custom provider add/update failed');

    const known = await mod.getKnownProviders();
    const customKnownOk = known.some((row) => row.id === added.id && row.active && !row.builtin)
      && missingUrlTest.ok === false && /base url/i.test(missingUrlTest.message);
    report(customKnownOk, customKnownOk ? 'lists custom metadata and reports a missing test URL' : 'custom provider metadata/test failed');

    const keyless = await mod.saveConnection({ name: 'Check Keyless', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:10' });
    const keylessRow = (await mod.getConnections()).find((row) => row.id === keyless.id);
    const keylessOk = keylessRow?.configured === true && keylessRow?.protocol === 'anthropic'
      && !keylessRow?.maskedKey && keyless?.protocol === 'anthropic';
    report(keylessOk, keylessOk ? 'custom providers accept the Anthropic SDK with no API key' : 'keyless custom provider failed');

    await mod.deleteConnection(keyless.id);
    await mod.deleteConnection(added.id);
    await mod.deleteConnection('claude');
    const persistedAfterDelete = JSON.parse(readFileSync(storePath, 'utf8'));
    const removeOk = !(await mod.getConnections()).some((row) => row.id === added.id || row.id === 'claude')
      && (await mod.getKnownProviders()).some((row) => row.id === 'claude' && row.active === false)
      && !JSON.stringify(persistedAfterDelete).includes(legacyKey)
      && persistedAfterDelete.version === 2;
    report(removeOk, removeOk ? 'deletes custom providers and hides built-ins while removing keys' : 'provider removal persistence failed');

    await mod.deleteConnection('deepai');
    const hiddenOk = !(await mod.getConnections()).some((row) => row.id === 'deepai')
      && (await mod.getKnownProviders()).some((row) => row.id === 'deepai' && row.active === false);
    report(hiddenOk, hiddenOk ? 'hides a detected built-in provider' : 'hidden built-in provider failed');
    await mod.saveConnection({ provider: 'deepai' });
    const restoredOk = (await mod.getConnections()).some((row) => row.id === 'deepai')
      && (await mod.getKnownProviders()).some((row) => row.id === 'deepai' && row.active);
    report(restoredOk, restoredOk ? 'restores a hidden detected built-in' : 'built-in restore failed');
  } catch (error) {
    fail(name, `storage check threw: ${error?.message || error}`);
  } finally {
    if (previousDataDir === undefined) delete process.env.HARBOR_DATA_DIR;
    else process.env.HARBOR_DATA_DIR = previousDataDir;
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  console.log(`Harbor check: ${ROOT}`);
  console.log('');

  checkRequiredFiles();
  const files = collectMjsFiles(ROOT);
  console.log(`Found ${files.length} .mjs file(s), skipping node_modules/ and data/.\n`);
  checkSyntax(files);

  console.log('\nRuntime (imports and shapes)');
  if (failedFiles.size === REQUIRED.length) {
    console.log('  Skipped runtime checks because required files are missing.');
  } else {
    for (const id of COLLECTORS) await checkCollector(id);
    await checkCatalog();
    await checkLiveClassification();
    await checkConnectionStore();
  }

  console.log('');
  if (failures.length > 0) {
    console.log(`FAIL: ${failures.length} issue(s)`);
    for (const failure of failures) {
      console.log(`  - ${failure.file ? `${failure.file}: ` : ''}${failure.message}`);
    }
    console.log(`Checked ${files.length} .mjs file(s).`);
    process.exitCode = 1;
  } else {
    console.log(`PASS: ${files.length} .mjs file(s) passed syntax; ${passed.length} checks passed, including ${COLLECTORS.length} collector(s), catalog, and connection storage.`);
    process.exitCode = 0;
  }
}

main().catch((error) => {
  console.error(`\nFAIL: checker crashed: ${error?.stack || error}`);
  process.exitCode = 1;
});
