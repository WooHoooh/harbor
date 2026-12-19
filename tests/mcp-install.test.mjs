import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureFreebuffMcp, freebuffMcpStatus } from '../mcp.mjs';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-mcp-'));
const savedEnv = {};
for (const key of ['HARBOR_FREEBUFF_BRIDGE', 'HARBOR_FREEBUFF_PACKAGE', 'HARBOR_MCP_NPM_CLI', 'HARBOR_TEST_CALLS', 'HARBOR_TEST_NPM_FAIL']) {
  savedEnv[key] = process.env[key];
}

function setupCase(name) {
  const dir = path.join(tempRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  const bridge = path.join(dir, 'bridge', 'dist', 'src', 'cli.js');
  const packageJson = path.join(dir, 'package.json');
  const calls = path.join(dir, 'calls.jsonl');
  const mock = path.join(tempRoot, 'npm-mock.mjs');
  fs.writeFileSync(mock, [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "fs.appendFileSync(process.env.HARBOR_TEST_CALLS, JSON.stringify(process.argv.slice(2)) + '\\n');",
    "if (process.env.HARBOR_TEST_NPM_FAIL === '1') { console.error('mock npm failure'); process.exit(1); }",
    "const bridge = process.env.HARBOR_FREEBUFF_BRIDGE;",
    "const pkg = process.env.HARBOR_FREEBUFF_PACKAGE;",
    "fs.mkdirSync(path.dirname(bridge), { recursive: true });",
    "fs.writeFileSync(bridge, 'console.log(\"mcp\");\\n');",
    "fs.mkdirSync(path.dirname(pkg), { recursive: true });",
    "fs.writeFileSync(pkg, JSON.stringify({ name: 'freebuff-mcp', version: '9.9.9' }));",
  ].join('\n'));
  process.env.HARBOR_FREEBUFF_BRIDGE = bridge;
  process.env.HARBOR_FREEBUFF_PACKAGE = packageJson;
  process.env.HARBOR_MCP_NPM_CLI = mock;
  process.env.HARBOR_TEST_CALLS = calls;
  delete process.env.HARBOR_TEST_NPM_FAIL;
  return { bridge, packageJson, calls };
}

test.after(() => {
  for (const key of Object.keys(savedEnv)) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch {}
});

test('ensureFreebuffMcp installs the bridge with npm and skips a second install', async () => {
  const env = setupCase('install');
  assert.equal(freebuffMcpStatus().installed, false);
  const first = await ensureFreebuffMcp();
  assert.equal(first.ok, true);
  assert.equal(first.installed, true);
  assert.equal(first.alreadyInstalled, false);
  assert.equal(first.version, '9.9.9');
  assert.equal(fs.existsSync(env.bridge), true);
  const calls = fs.readFileSync(env.calls, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['install', '--global', 'freebuff-mcp@latest']);

  const second = await ensureFreebuffMcp();
  assert.equal(second.ok, true);
  assert.equal(second.installed, false);
  assert.equal(second.alreadyInstalled, true);
  assert.equal(second.version, '9.9.9');
  assert.equal(fs.readFileSync(env.calls, 'utf8').trim().split('\n').length, 1);
});

test('updater installs the MCP bridge and returns its status', () => {
  const source = fs.readFileSync(new URL('../updater.mjs', import.meta.url), 'utf8');
  assert.match(source, /import \{ ensureFreebuffMcp \} from '\.\/mcp\.mjs'/);
  const apply = source.slice(source.indexOf('export async function applyUpdate'));
  const copyIndex = apply.indexOf('installTreeWithRollback');
  const mcpIndex = apply.indexOf('ensureFreebuffMcp');
  assert.ok(copyIndex > 0 && mcpIndex > copyIndex, 'applyUpdate must install the MCP bridge after copying files');
  assert.match(apply, /\bconst mcp = await ensureFreebuffMcp\(\)\.catch/);
  assert.match(apply, /\bmcp,/);
  assert.match(apply, /Update installed\. Restart Harbor to finish\.' \+ mcpNote/);
});

test('ensureFreebuffMcp reports a failed npm install', async () => {
  const env = setupCase('failure');
  process.env.HARBOR_TEST_NPM_FAIL = '1';
  const result = await ensureFreebuffMcp();
  assert.equal(result.ok, false);
  assert.equal(result.installed, false);
  assert.match(result.error, /Freebuff MCP bridge install failed/);
  assert.match(result.error, /mock npm failure/);
  assert.equal(fs.existsSync(env.bridge), false);
  delete process.env.HARBOR_TEST_NPM_FAIL;
});
