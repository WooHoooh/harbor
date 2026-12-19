import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-paths-helpers-'));
const dataDir = path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });

const env = {
  HARBOR_DATA_DIR: dataDir,
  HARBOR_DEEPAI_HELPER: path.join(root, 'deepai-swarm.mjs'),
  HARBOR_FREEBUFF_CONTACT: path.join(root, 'freebuff-contact.mjs'),
  HARBOR_FREEBUFF_LOCK: path.join(root, 'freebuff-contact.lock'),
  HARBOR_FREEBUFF_BRIDGE: path.join(root, 'bridge.js'),
  HARBOR_FREEBUFF_CLI: path.join(root, 'freebuff.exe'),
  HARBOR_OPENCODE_EXE: path.join(root, 'opencode.exe'),
  HARBOR_OPENCODE_DB: path.join(root, 'opencode.db'),
  HARBOR_DEEPAI_RUNTIME: path.join(root, 'server-runtime.json'),
  HARBOR_CHATS_DIR: path.join(root, 'chats'),
};
for (const [key, value] of Object.entries(env)) process.env[key] = value;

fs.writeFileSync(env.HARBOR_DEEPAI_RUNTIME, JSON.stringify({ origin: 'http://127.0.0.1:43210' }));
fs.writeFileSync(path.join(dataDir, 'connections.json'), JSON.stringify({
  version: 2,
  connections: {
    deepai: { baseUrl: 'http://127.0.0.1:43210' },
    opencode: { apiKey: 'oc-key', baseUrl: 'http://127.0.0.1:43210' },
    freebuff: { baseUrl: 'http://127.0.0.1:43210' },
  },
  hidden: [],
  customProviders: [],
}));

const paths = await import('../paths.mjs');
const spawn = await import('../spawn.mjs');
const connections = await import('../connections.mjs');

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

test('helper paths use documented environment overrides in paths.mjs and spawn.mjs', () => {
  assert.equal(paths.deepaiHelperPath(), env.HARBOR_DEEPAI_HELPER);
  assert.equal(paths.freebuffContactHelperPath(), env.HARBOR_FREEBUFF_CONTACT);
  assert.equal(paths.freebuffLockPath(), env.HARBOR_FREEBUFF_LOCK);
  assert.equal(paths.freebuffBridgePath(), env.HARBOR_FREEBUFF_BRIDGE);
  assert.equal(paths.freebuffCliPath(), env.HARBOR_FREEBUFF_CLI);
  assert.equal(paths.opencodeExePath(), env.HARBOR_OPENCODE_EXE);
  assert.equal(paths.opencodeDbPath(), env.HARBOR_OPENCODE_DB);
  assert.deepEqual(spawn.deepaiPaths(), {
    helper: env.HARBOR_DEEPAI_HELPER,
    cwd: path.resolve(env.HARBOR_CHATS_DIR),
  });
  assert.deepEqual(spawn.freebuffPaths(), {
    helper: env.HARBOR_FREEBUFF_CONTACT,
    lock: env.HARBOR_FREEBUFF_LOCK,
    cwd: path.resolve(env.HARBOR_CHATS_DIR),
  });
  assert.match(paths.harborSkillDir(), /[\\/]\.agents[\\/]skills[\\/]harbor$/);
});

test('missing helpers give clear errors and spawn status says they are not ready', async () => {
  await assert.rejects(
    () => spawn.spawnAgents({ provider: 'deepai', prompt: 'Check the repo' }),
    /DeepAI helper was not found.*HARBOR_DEEPAI_HELPER/,
  );
  await assert.rejects(
    () => spawn.spawnAgents({ provider: 'freebuff', prompt: 'Check the repo' }),
    /Freebuff contact helper was not found.*HARBOR_FREEBUFF_CONTACT/,
  );
  const status = await spawn.getSpawnStatus();
  assert.equal(status.providers.deepai.helperReady, false);
  assert.equal(status.providers.deepai.available, false);
  assert.equal(status.providers.freebuff.helperReady, false);
  assert.equal(status.providers.freebuff.available, false);
});

test('connection status explains missing helper scripts and updates when they appear', async () => {
  let list = await connections.getConnections();
  let deepai = list.find((entry) => entry.id === 'deepai');
  let opencode = list.find((entry) => entry.id === 'opencode');
  assert.ok(deepai, 'deepai connection should be listed for a saved entry');
  assert.equal(deepai.configured, false);
  assert.equal(deepai.status, 'not_configured');
  assert.match(deepai.message, /HARBOR_DEEPAI_HELPER/);

  assert.ok(opencode, 'opencode connection should be listed for a saved key');
  assert.equal(opencode.configured, false);
  assert.equal(opencode.status, 'not_configured');
  assert.match(opencode.message, /HARBOR_OPENCODE_EXE/);

  fs.writeFileSync(env.HARBOR_DEEPAI_HELPER, '// test helper\n');
  fs.writeFileSync(env.HARBOR_OPENCODE_EXE, '');
  list = await connections.getConnections();
  deepai = list.find((entry) => entry.id === 'deepai');
  opencode = list.find((entry) => entry.id === 'opencode');
  assert.equal(deepai.configured, true);
  assert.equal(deepai.status, 'local');
  assert.equal(deepai.message, 'Local DeepAI runtime found');
  assert.equal(opencode.configured, true);
  assert.match(opencode.message, /OpenCode GO key/);

  fs.writeFileSync(env.HARBOR_FREEBUFF_CLI, '');
  fs.writeFileSync(env.HARBOR_FREEBUFF_BRIDGE, '');
  list = await connections.getConnections();
  let freebuff = list.find((entry) => entry.id === 'freebuff');
  assert.ok(freebuff, 'freebuff connection should be listed for a saved entry');
  assert.equal(freebuff.configured, true);
  assert.equal(freebuff.status, 'local');
  assert.match(freebuff.message, /agent spawn helper not found.*HARBOR_FREEBUFF_CONTACT/);

  fs.writeFileSync(env.HARBOR_FREEBUFF_CONTACT, '// test helper\n');
  list = await connections.getConnections();
  freebuff = list.find((entry) => entry.id === 'freebuff');
  assert.equal(freebuff.configured, true);
  assert.doesNotMatch(freebuff.message, /agent spawn helper not found/);
});
