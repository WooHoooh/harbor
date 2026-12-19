// tests/spawn.test.mjs - Harbor "+ Agents" supports DeepAI agents and Freebuff tasks.
// No real launches: freebuff tests use an empty fake helper that exits at once,
// DeepAI tests use a fake helper script that prints JSON, and validation tests
// fail before any spawn happens.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  freebuffPaths,
  deepaiPaths,
  freebuffBusy,
  freebuffTaskPrompt,
  getSpawnStatus,
  shortTitle,
  spawnAgents,
} from '../spawn.mjs';

const START_CWD = process.cwd();

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeLock(file, info) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(info));
}

const savedHelper = process.env.HARBOR_FREEBUFF_CONTACT;
const savedLock = process.env.HARBOR_FREEBUFF_LOCK;
const savedDeepAiHelper = process.env.HARBOR_DEEPAI_HELPER;
const tempDirs = [];

function useEnv(helper, lock, deepaiHelper) {
  if (helper === undefined) delete process.env.HARBOR_FREEBUFF_CONTACT;
  else process.env.HARBOR_FREEBUFF_CONTACT = helper;
  if (lock === undefined) delete process.env.HARBOR_FREEBUFF_LOCK;
  else process.env.HARBOR_FREEBUFF_LOCK = lock;
  if (deepaiHelper === undefined) delete process.env.HARBOR_DEEPAI_HELPER;
  else process.env.HARBOR_DEEPAI_HELPER = deepaiHelper;
}

function restoreEnv() {
  if (savedHelper === undefined) delete process.env.HARBOR_FREEBUFF_CONTACT;
  else process.env.HARBOR_FREEBUFF_CONTACT = savedHelper;
  if (savedLock === undefined) delete process.env.HARBOR_FREEBUFF_LOCK;
  else process.env.HARBOR_FREEBUFF_LOCK = savedLock;
  if (savedDeepAiHelper === undefined) delete process.env.HARBOR_DEEPAI_HELPER;
  else process.env.HARBOR_DEEPAI_HELPER = savedDeepAiHelper;
}

// Fake deepai-swarm helper: records each call in a log file and prints JSON.
function writeDeepAiHelper(dir, options = {}) {
  const file = path.join(dir, 'fake-deepai.mjs');
  const log = path.join(dir, 'deepai-calls.jsonl');
  const status = options.status || {
    ok: true, serverReady: true, authReady: true, freeSlots: 10, maxAgents: 10, minAgents: 3, running: [],
  };
  const launch = options.launch || {};
  const spawn = options.spawn || null;
  const source = [
    "import fs from 'node:fs';",
    'const args = process.argv.slice(2);',
    `fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');`,
    'const cmd = args[0];',
    `const status = ${JSON.stringify(status)};`,
    `const launch = ${JSON.stringify(launch)};`,
    `const spawn = ${JSON.stringify(spawn)};`,
    "if (cmd === 'status') { console.log(JSON.stringify(status)); process.exit(status.ok === false ? 1 : 0); }",
    "if (cmd === 'launch') {",
    "  const at = args.indexOf('--title');",
    "  const title = at >= 0 ? args[at + 1] : 'Fake agent';",
    "  const calls = fs.readFileSync(" + JSON.stringify(log) + ", 'utf8').split(/\\r?\\n/).filter(Boolean).length;",
    "  const base = { ok: true, threadId: 'mcp:fake-' + calls, runId: 'run:fake-' + calls, title, status: 'running', ...launch };",
    "  console.log(JSON.stringify(base));",
    "  process.exit(base.ok === false ? 1 : 0);",
    '}',
    "if (cmd === 'spawn') {",
    "  if (spawn) { console.log(JSON.stringify(spawn)); process.exit(spawn.ok === false ? 1 : 0); }",
    "  const at = args.indexOf('--count');",
    "  const count = at >= 0 ? Number(args[at + 1]) : 3;",
    "  const roles = ['Planner', 'Coder', 'Verifier', 'Critic', 'Analyst', 'Optimizer', 'Researcher', 'Reasoner', 'Executor', 'Coordinator'];",
    '  const launched = [];',
    "  for (let i = 0; i < count; i += 1) launched.push({ threadId: 'mcp:team-' + (i + 1), runId: 'run:team-' + (i + 1), title: roles[i % roles.length] + ': goal', role: roles[i % roles.length], status: 'running' });",
    '  console.log(JSON.stringify({ ok: true, requested: count, launched, failed: [] }));',
    '  process.exit(0);',
    '}',
    "console.log(JSON.stringify({ ok: false, error: 'unknown command' }));",
    'process.exit(1);',
    '',
  ].join('\n');
  fs.writeFileSync(file, source);
  return { file, log };
}

function readCalls(log) {
  if (!fs.existsSync(log)) return [];
  return fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

test.after(() => {
  restoreEnv();
  process.chdir(START_CWD);
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});

test('freebuffPaths and deepaiPaths respect their env overrides', () => {
  const helper = path.join(makeTempDir('harbor-spawn-helper-'), 'contact.mjs');
  const lock = path.join(makeTempDir('harbor-spawn-lock-'), 'contact.lock');
  const deepaiHelper = path.join(makeTempDir('harbor-spawn-deepai-'), 'swarm.mjs');
  tempDirs.push(path.dirname(helper), path.dirname(lock), path.dirname(deepaiHelper));
  useEnv(helper, lock, deepaiHelper);
  try {
    const paths = freebuffPaths();
    assert.equal(paths.helper, helper);
    assert.equal(paths.lock, lock);
    assert.equal(paths.cwd, START_CWD);
    const deepai = deepaiPaths();
    assert.equal(deepai.helper, deepaiHelper);
    assert.equal(deepai.cwd, START_CWD);
  } finally {
    restoreEnv();
  }
});

test('freebuffBusy is false without a lock file', () => {
  const dir = makeTempDir('harbor-spawn-nolock-');
  tempDirs.push(dir);
  useEnv(undefined, path.join(dir, 'contact.lock'));
  try {
    assert.equal(freebuffBusy(), false);
  } finally {
    restoreEnv();
  }
});

test('freebuffBusy detects a live lock and a busy status', async () => {
  const dir = makeTempDir('harbor-spawn-live-');
  tempDirs.push(dir);
  const lock = path.join(dir, 'contact.lock');
  writeLock(lock, { pid: process.pid, at: Date.now() });
  useEnv(undefined, lock);
  try {
    assert.equal(freebuffBusy(), true);
    const status = await getSpawnStatus();
    assert.equal(status.freebuffBusy, true);
    assert.equal(status.providers.freebuff.busy, true);
    assert.equal(status.providers.freebuff.running, 1);
  } finally {
    restoreEnv();
  }
});

test('freebuffBusy ignores stale and dead-owner locks', () => {
  const dir = makeTempDir('harbor-spawn-stale-');
  tempDirs.push(dir);
  const stale = path.join(dir, 'stale.lock');
  const dead = path.join(dir, 'dead.lock');
  writeLock(stale, { pid: process.pid, at: Date.now() - 21 * 60 * 1000 });
  writeLock(dead, { pid: 2147483646, at: Date.now() });

  useEnv(undefined, stale);
  try { assert.equal(freebuffBusy(), false); } finally { restoreEnv(); }
  useEnv(undefined, dead);
  try { assert.equal(freebuffBusy(), false); } finally { restoreEnv(); }
});

test('getSpawnStatus reports DeepAI and Freebuff', async () => {
  const dir = makeTempDir('harbor-spawn-status-');
  tempDirs.push(dir);
  const helper = path.join(dir, 'contact.mjs');
  const lock = path.join(dir, 'contact.lock');
  fs.writeFileSync(helper, '');
  const deepai = writeDeepAiHelper(dir, {
    status: {
      ok: true, serverReady: true, authReady: true, freeSlots: 7, maxAgents: 10, minAgents: 3,
      running: [
        { threadId: 'mcp:a', status: 'running' },
        { threadId: 'mcp:b', status: 'running' },
        { threadId: 'mcp:c', status: 'waiting' },
      ],
    },
  });
  useEnv(helper, lock, deepai.file);
  try {
    const status = await getSpawnStatus();
    assert.equal(status.ok, true);
    assert.equal(status.maxAgents, 11);
    assert.equal(status.projectFolder, START_CWD.replace(/\\/g, '/'));
    assert.equal(status.freebuffBusy, false);
    assert.deepEqual(Object.keys(status.providers), ['deepai', 'freebuff']);
    assert.deepEqual(status.providers.deepai, {
      available: true,
      helperReady: true,
      serverReady: true,
      authReady: true,
      busy: false,
      running: 3,
      freeSlots: 7,
      min: 1,
      max: 10,
      error: null,
    });
    assert.deepEqual(status.providers.freebuff, {
      available: true,
      helperReady: true,
      busy: false,
      max: 1,
      min: 1,
      running: 0,
    });
  } finally {
    restoreEnv();
  }
});

test('getSpawnStatus marks DeepAI busy when no slots are free', async () => {
  const dir = makeTempDir('harbor-spawn-status-busy-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir, {
    status: { ok: true, serverReady: true, authReady: true, freeSlots: 0, running: Array.from({ length: 10 }, (_, i) => ({ threadId: 'mcp:' + i, status: 'running' })) },
  });
  useEnv(undefined, path.join(dir, 'missing.lock'), deepai.file);
  try {
    const status = await getSpawnStatus();
    assert.equal(status.providers.deepai.busy, true);
    assert.equal(status.providers.deepai.running, 10);
    assert.equal(status.providers.deepai.freeSlots, 0);
    assert.equal(status.providers.deepai.available, true);
  } finally {
    restoreEnv();
  }
});

test('getSpawnStatus marks DeepAI unavailable without the helper', async () => {
  const dir = makeTempDir('harbor-spawn-nohelper-');
  tempDirs.push(dir);
  useEnv(path.join(dir, 'missing-contact.mjs'), path.join(dir, 'contact.lock'), path.join(dir, 'missing-deepai.mjs'));
  try {
    const status = await getSpawnStatus();
    assert.equal(status.providers.freebuff.available, false);
    assert.equal(status.providers.freebuff.helperReady, false);
    assert.equal(status.providers.freebuff.max, 1);
    assert.equal(status.providers.deepai.available, false);
    assert.equal(status.providers.deepai.helperReady, false);
    assert.equal(status.providers.deepai.freeSlots, 10);
    assert.equal(status.providers.deepai.busy, false);
  } finally {
    restoreEnv();
  }
});

test('getSpawnStatus reports a DeepAI status probe failure safely', async () => {
  const dir = makeTempDir('harbor-spawn-badstatus-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir, { status: { ok: false, error: 'app not ready' } });
  useEnv(undefined, path.join(dir, 'contact.lock'), deepai.file);
  try {
    const status = await getSpawnStatus();
    assert.equal(status.providers.deepai.available, true);
    assert.equal(status.providers.deepai.serverReady, false);
    assert.match(status.providers.deepai.error, /app not ready/);
  } finally {
    restoreEnv();
  }
});

test('spawnAgents rejects missing or malformed input', async () => {
  await assert.rejects(spawnAgents(), /Spawn details are required/);
  await assert.rejects(spawnAgents(null), /Spawn details are required/);
  await assert.rejects(spawnAgents([]), /Spawn details are required/);
  await assert.rejects(spawnAgents('goal'), /Spawn details are required/);
});

test('spawnAgents rejects an empty goal', async () => {
  await assert.rejects(spawnAgents({ prompt: '' }), /Write a goal/);
  await assert.rejects(spawnAgents({ prompt: '   \n ' }), /Write a goal/);
  await assert.rejects(spawnAgents({ prompt: 42 }), /Write a goal/);
  await assert.rejects(spawnAgents({ provider: 'deepai', prompt: '' }), /Write a goal/);
});

test('spawnAgents rejects an unknown provider', async () => {
  await assert.rejects(spawnAgents({ provider: 'opencode', prompt: 'Run the tests' }), /Choose DeepAI or Freebuff/);
  await assert.rejects(spawnAgents({ provider: 'claude', prompt: 'Run the tests' }), /Choose DeepAI or Freebuff/);
});

test('spawnAgents rejects more than one Freebuff agent (one task at a time)', async () => {
  const dir = makeTempDir('harbor-spawn-count-');
  tempDirs.push(dir);
  useEnv(path.join(dir, 'contact.mjs'), path.join(dir, 'contact.lock'));
  try {
    await assert.rejects(spawnAgents({ prompt: 'Run the tests', count: 2 }), /one task at a time/);
    await assert.rejects(spawnAgents({ provider: 'freebuff', prompt: 'Run the tests', count: 15 }), /one task at a time/);
    await assert.rejects(spawnAgents({ prompt: 'Run the tests', count: 0 }), /whole number/);
    await assert.rejects(spawnAgents({ prompt: 'Run the tests', count: 1.5 }), /whole number/);
    await assert.rejects(spawnAgents({ prompt: 'Run the tests', count: 'two' }), /whole number/);
  } finally {
    restoreEnv();
  }
});

test('spawnAgents rejects a working folder that does not exist', async () => {
  const dir = makeTempDir('harbor-spawn-cwd-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir);
  useEnv(path.join(dir, 'contact.mjs'), path.join(dir, 'contact.lock'), deepai.file);
  try {
    await assert.rejects(
      spawnAgents({ prompt: 'Run the tests', cwd: path.join(dir, 'nope') }),
      /Working folder does not exist/,
    );
    await assert.rejects(
      spawnAgents({ provider: 'deepai', prompt: 'Run the tests', cwd: path.join(dir, 'nope') }),
      /Working folder does not exist/,
    );
  } finally {
    restoreEnv();
  }
});

test('spawnAgents rejects a busy Freebuff lock before starting anything', async () => {
  const dir = makeTempDir('harbor-spawn-busy-');
  tempDirs.push(dir);
  const helper = path.join(dir, 'contact.mjs');
  const lock = path.join(dir, 'contact.lock');
  fs.writeFileSync(helper, 'process.exit(0);\n');
  writeLock(lock, { pid: process.pid, at: Date.now() });
  useEnv(helper, lock);
  try {
    await assert.rejects(spawnAgents({ prompt: 'Run the tests' }), /already running/);
  } finally {
    restoreEnv();
  }
});

test('spawnAgents rejects a missing Freebuff helper', async () => {
  const dir = makeTempDir('harbor-spawn-missing-');
  tempDirs.push(dir);
  useEnv(path.join(dir, 'missing-contact.mjs'), path.join(dir, 'contact.lock'));
  try {
    await assert.rejects(spawnAgents({ prompt: 'Run the tests' }), /helper was not found/);
  } finally {
    restoreEnv();
  }
});

test('spawnAgents launches one detached Freebuff task and reports it', async () => {
  const dir = makeTempDir('harbor-spawn-launch-');
  tempDirs.push(dir);
  const helper = path.join(dir, 'fake-contact.mjs');
  const lock = path.join(dir, 'contact.lock');
  // Empty file: Node exits at once, so nothing is launched and no lock is taken.
  fs.writeFileSync(helper, '');
  useEnv(helper, lock);
  try {
    const result = await spawnAgents({ prompt: 'Run the tests and report back' });
    assert.equal(result.ok, true);
    assert.equal(result.requested, 1);
    assert.equal(result.provider, 'freebuff');
    assert.deepEqual(result.distribution, { freebuff: 1 });
    assert.equal(result.failed.length, 0);
    assert.equal(result.launched.length, 1);
    const task = result.launched[0];
    assert.equal(task.provider, 'freebuff');
    assert.equal(task.threadId, null);
    assert.equal(task.status, 'starting');
    assert.equal(task.title, 'Run the tests and report back');
    assert.match(task.note, /one task at a time/i);
    assert.match(result.message, /Freebuff/);
  } finally {
    restoreEnv();
  }
});

test('DeepAI spawn validates count, model, effort, and helper', async () => {
  const dir = makeTempDir('harbor-spawn-deepai-validate-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir);
  useEnv(undefined, path.join(dir, 'contact.lock'), deepai.file);
  try {
    await assert.rejects(spawnAgents({ provider: 'deepai', prompt: 'Fix it', count: 0 }), /whole number/);
    await assert.rejects(spawnAgents({ provider: 'deepai', prompt: 'Fix it', count: 11 }), /whole number from 1 to 10/);
    await assert.rejects(spawnAgents({ provider: 'deepai', prompt: 'Fix it', count: 1.5 }), /whole number/);
    await assert.rejects(spawnAgents({ provider: 'deepai', prompt: 'Fix it', count: 'two' }), /whole number/);
    await assert.rejects(spawnAgents({ provider: 'deepai', prompt: 'Fix it', model: 'bad model!' }), /valid DeepAI model/);
    await assert.rejects(spawnAgents({ provider: 'deepai', prompt: 'Fix it', effort: 'ultra' }), /effort must be one of/);
    assert.equal(readCalls(deepai.log).length, 0, 'validation failures must not call the helper');
  } finally {
    restoreEnv();
  }
  useEnv(undefined, path.join(dir, 'contact.lock'), path.join(dir, 'missing-deepai.mjs'));
  try {
    await assert.rejects(spawnAgents({ provider: 'deepai', prompt: 'Fix it' }), /DeepAI helper was not found/);
  } finally {
    restoreEnv();
  }
});

test('DeepAI count 1 launches one chat with the chosen model and effort', async () => {
  const dir = makeTempDir('harbor-spawn-deepai-one-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir, { launch: { threadId: 'mcp:single-1', title: 'Fix the header' } });
  useEnv(undefined, path.join(dir, 'contact.lock'), deepai.file);
  try {
    const result = await spawnAgents({
      provider: 'deepai',
      prompt: 'Fix the header',
      count: 1,
      model: 'deepai/deepseek-v4.1-flash-1214',
      effort: 'high',
      cwd: dir,
    });
    assert.equal(result.ok, true);
    assert.equal(result.provider, 'deepai');
    assert.equal(result.requested, 1);
    assert.deepEqual(result.distribution, { deepai: 1 });
    assert.equal(result.launched.length, 1);
    const item = result.launched[0];
    assert.equal(item.provider, 'deepai');
    assert.equal(item.threadId, 'mcp:single-1');
    assert.equal(item.model, 'deepseek-v4.1-flash-1214');
    assert.equal(item.effort, 'high');
    assert.equal(item.status, 'running');
    assert.match(result.message, /Spawned 1 DeepAI agent\./);
    const calls = readCalls(deepai.log);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'launch');
    assert.ok(calls[0].includes('deepseek-v4.1-flash-1214'));
    assert.ok(calls[0].includes('high'));
    assert.ok(calls[0].includes(dir));
  } finally {
    restoreEnv();
  }
});

test('DeepAI count 2 starts two separate chats', async () => {
  const dir = makeTempDir('harbor-spawn-deepai-two-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir);
  useEnv(undefined, path.join(dir, 'contact.lock'), deepai.file);
  try {
    const result = await spawnAgents({ provider: 'deepai', prompt: 'Audit the CSS', count: 2, cwd: dir });
    assert.equal(result.ok, true);
    assert.equal(result.launched.length, 2);
    assert.deepEqual(result.launched.map((item) => item.threadId), ['mcp:fake-1', 'mcp:fake-2']);
    assert.equal(result.failed.length, 0);
    const calls = readCalls(deepai.log);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call[0] === 'launch'));
    const titles = result.launched.map((item) => item.title);
    assert.match(titles[0], /1\/2$/);
    assert.match(titles[1], /2\/2$/);
    assert.ok(result.launched.every((item) => item.note === 'Separate chat'));
    assert.match(result.message, /Spawned 2 DeepAI agents\./);
  } finally {
    restoreEnv();
  }
});

test('DeepAI count 3 to 10 starts a role team through the helper spawn command', async () => {
  const dir = makeTempDir('harbor-spawn-deepai-team-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir);
  useEnv(undefined, path.join(dir, 'contact.lock'), deepai.file);
  try {
    const result = await spawnAgents({
      provider: 'deepai',
      prompt: 'Ship the feature',
      count: 3,
      model: 'deepseek-v4.1-flash',
      effort: 'max',
      cwd: dir,
    });
    assert.equal(result.ok, true);
    assert.equal(result.requested, 3);
    assert.equal(result.launched.length, 3);
    assert.deepEqual(result.launched.map((item) => item.role), ['Planner', 'Coder', 'Verifier']);
    assert.equal(result.launched[0].provider, 'deepai');
    assert.equal(result.launched[0].threadId, 'mcp:team-1');
    assert.equal(result.launched[0].note, 'Planner agent');
    assert.equal(result.failed.length, 0);
    assert.match(result.message, /Spawned 3 DeepAI agents\./);
    const calls = readCalls(deepai.log);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'spawn');
    assert.ok(calls[0].includes('3'));
    assert.ok(calls[0].includes('deepseek-v4.1-flash'));
    assert.ok(calls[0].includes('max'));
  } finally {
    restoreEnv();
  }
});

test('DeepAI partial team results keep launched and failed agents', async () => {
  const dir = makeTempDir('harbor-spawn-deepai-partial-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir, {
    spawn: {
      ok: true,
      partial: true,
      requested: 3,
      launched: [{ threadId: 'mcp:team-1', runId: 'run:team-1', title: 'Planner: goal', role: 'Planner', status: 'running' }],
      failed: [{ title: 'Coder: goal', role: 'Coder', error: 'agent limit reached' }],
      notAttempted: 1,
    },
  });
  useEnv(undefined, path.join(dir, 'contact.lock'), deepai.file);
  try {
    const result = await spawnAgents({ provider: 'deepai', prompt: 'goal', count: 3, cwd: dir });
    assert.equal(result.ok, true);
    assert.equal(result.launched.length, 1);
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].provider, 'deepai');
    assert.match(result.failed[0].error, /agent limit reached/);
    assert.equal(result.message, 'Spawned 1 of 3 DeepAI agents. 1 not started.');
  } finally {
    restoreEnv();
  }
});

test('DeepAI spawn failure returns ok false with the helper error', async () => {
  const dir = makeTempDir('harbor-spawn-deepai-fail-');
  tempDirs.push(dir);
  const deepai = writeDeepAiHelper(dir, {
    spawn: { ok: false, error: 'not enough free slots: 10 of 10 DeepAI Code agents are running; 0 slot(s) free, requested 3.' },
  });
  useEnv(undefined, path.join(dir, 'contact.lock'), deepai.file);
  try {
    const result = await spawnAgents({ provider: 'deepai', prompt: 'goal', count: 3, cwd: dir });
    assert.equal(result.ok, false);
    assert.equal(result.launched.length, 0);
    assert.equal(result.failed.length, 1);
    assert.match(result.failed[0].error, /not enough free slots/);
    assert.equal(result.message, 'DeepAI did not start any agents.');
  } finally {
    restoreEnv();
  }
});

test('prompt helpers shape the task text safely', () => {
  assert.equal(shortTitle(''), 'Freebuff agent');
  assert.equal(shortTitle('', 40, 'DeepAI agent'), 'DeepAI agent');
  assert.equal(shortTitle('  fix   the   header  '), 'fix the header');
  assert.ok(shortTitle('x'.repeat(100)).length <= 60);
  assert.match(freebuffTaskPrompt('Do the thing'), /^Do the thing\n\nYou are a Freebuff agent spawned from Harbor\./);
});
