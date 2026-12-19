import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-mcp-'));
const mock = path.join(tempRoot, 'npm-mock.mjs');
fs.writeFileSync(mock, [
  "import fs from 'node:fs';",
  "import path from 'node:path';",
  "const args = process.argv.slice(2);",
  "fs.appendFileSync(process.env.HARBOR_TEST_CALLS, JSON.stringify(args) + '\\n');",
  "await new Promise((resolve) => setTimeout(resolve, Number(process.env.HARBOR_TEST_DELAY_MS || 0)));",
  "const mode = process.env.HARBOR_TEST_MODE || 'ok';",
  "function writeBridge(bridge, pkg, version) {",
  "  fs.mkdirSync(path.dirname(bridge), { recursive: true });",
  "  fs.writeFileSync(bridge, 'console.log(\"mcp\");\\n');",
  "  fs.mkdirSync(path.dirname(pkg), { recursive: true });",
  "  fs.writeFileSync(pkg, JSON.stringify({ name: 'freebuff-mcp', version }));",
  "}",
  "if (mode === 'fail') { console.error('mock npm failure'); process.exit(1); }",
  "if (args[0] === 'root') { console.log(''); process.exit(0); }",
  "const prefixIndex = args.indexOf('--prefix');",
  "if (prefixIndex >= 0) {",
  "  if (mode === 'fail-all') { console.error('mock local npm failure'); process.exit(1); }",
  "  const root = path.join(args[prefixIndex + 1], 'node_modules', 'freebuff-mcp');",
  "  writeBridge(path.join(root, 'dist', 'src', 'cli.js'), path.join(root, 'package.json'), process.env.HARBOR_TEST_VERSION || '7.7.7');",
  "  process.exit(0);",
  "}",
  "if (mode === 'local-fallback' || mode === 'fail-all') { console.error('global install blocked'); process.exit(9); }",
  "const bridge = process.env.HARBOR_FREEBUFF_BRIDGE;",
  "const pkg = process.env.HARBOR_FREEBUFF_PACKAGE;",
  "if (!bridge || !pkg) { console.error('global install blocked'); process.exit(9); }",
  "writeBridge(bridge, pkg, process.env.HARBOR_TEST_VERSION || '9.9.9');",
].join('\n'));

const fakeHome = path.join(tempRoot, 'home');
fs.mkdirSync(fakeHome, { recursive: true });
const saved = {};
const managedKeys = [
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'HARBOR_DATA_DIR', 'HARBOR_FREEBUFF_BRIDGE', 'HARBOR_FREEBUFF_PACKAGE', 'HARBOR_MCP_NPM_CLI',
  'HARBOR_MCP_AUTO_INSTALL', 'HARBOR_TEST_CALLS', 'HARBOR_TEST_MODE', 'HARBOR_TEST_DELAY_MS',
  'HARBOR_TEST_VERSION', 'npm_config_prefix', 'NPM_CONFIG_PREFIX',
];
for (const key of managedKeys) saved[key] = process.env[key];

process.env.HOME = fakeHome;
process.env.USERPROFILE = fakeHome;
process.env.APPDATA = path.join(fakeHome, 'AppData', 'Roaming');
process.env.LOCALAPPDATA = path.join(fakeHome, 'AppData', 'Local');
process.env.HARBOR_MCP_NPM_CLI = mock;

const paths = await import('../paths.mjs');
const mcp = await import('../mcp.mjs');

function resetCase(name) {
  const dir = path.join(tempRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const key of managedKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  process.env.APPDATA = path.join(fakeHome, 'AppData', 'Roaming');
  process.env.LOCALAPPDATA = path.join(fakeHome, 'AppData', 'Local');
  delete process.env.npm_config_prefix;
  delete process.env.NPM_CONFIG_PREFIX;
  process.env.HARBOR_DATA_DIR = path.join(dir, 'data');
  process.env.HARBOR_TEST_CALLS = path.join(dir, 'calls.jsonl');
  process.env.HARBOR_MCP_NPM_CLI = mock;
  return dir;
}

function calls(caseDir) {
  const file = path.join(caseDir, 'calls.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function readPackage(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

after(() => {
  for (const key of managedKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('autoEnsureFreebuffMcp installs the bridge once and reports its version', async () => {
  const dir = resetCase('auto-install');
  const bridge = path.join(dir, 'bridge', 'dist', 'src', 'cli.js');
  const pkg = path.join(dir, 'bridge', 'package.json');
  process.env.HARBOR_FREEBUFF_BRIDGE = bridge;
  process.env.HARBOR_FREEBUFF_PACKAGE = pkg;
  process.env.HARBOR_MCP_AUTO_INSTALL = '1';
  process.env.HARBOR_TEST_VERSION = '9.9.9';

  assert.equal(mcp.freebuffMcpStatus().installed, false);
  assert.equal(mcp.freebuffMcpAutoInstallEnabled(), true);

  const first = await mcp.autoEnsureFreebuffMcp();
  assert.equal(first.ok, true);
  assert.equal(first.installed, true);
  assert.equal(first.alreadyInstalled, false);
  assert.equal(first.auto, true);
  assert.equal(first.version, '9.9.9');
  assert.equal(fs.existsSync(bridge), true);
  assert.equal(paths.freebuffBridgePath(), bridge);
  assert.deepEqual(calls(dir), [['install', '--global', 'freebuff-mcp@latest']]);

  const second = await mcp.autoEnsureFreebuffMcp();
  assert.equal(second.ok, true);
  assert.equal(second.installed, false);
  assert.equal(second.alreadyInstalled, true);
  assert.equal(second.auto, true);
  assert.equal(second.version, '9.9.9');
  assert.equal(calls(dir).length, 1);
});

test('concurrent install requests share one npm run', async () => {
  const dir = resetCase('concurrent');
  const bridge = path.join(dir, 'bridge', 'dist', 'src', 'cli.js');
  const pkg = path.join(dir, 'bridge', 'package.json');
  process.env.HARBOR_FREEBUFF_BRIDGE = bridge;
  process.env.HARBOR_FREEBUFF_PACKAGE = pkg;
  process.env.HARBOR_TEST_DELAY_MS = '250';
  process.env.HARBOR_TEST_VERSION = '5.5.5';

  const [left, right] = await Promise.all([mcp.ensureFreebuffMcp(), mcp.ensureFreebuffMcp()]);
  assert.equal(left.ok, true);
  assert.equal(right.ok, true);
  assert.equal(left.version, '5.5.5');
  assert.equal(right.version, '5.5.5');
  assert.equal(calls(dir).length, 1);
});

test('auto install is skipped when disabled or when a custom bridge path is set', async () => {
  const dir = resetCase('disabled');
  const bridge = path.join(dir, 'bridge', 'dist', 'src', 'cli.js');
  process.env.HARBOR_FREEBUFF_BRIDGE = bridge;
  process.env.HARBOR_FREEBUFF_PACKAGE = path.join(dir, 'bridge', 'package.json');
  process.env.HARBOR_MCP_AUTO_INSTALL = '0';

  assert.equal(mcp.freebuffMcpAutoInstallEnabled(), false);
  const result = await mcp.autoEnsureFreebuffMcp();
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.installed, false);
  assert.equal(calls(dir).length, 0);
  assert.equal(fs.existsSync(bridge), false);

  delete process.env.HARBOR_MCP_AUTO_INSTALL;
  assert.equal(mcp.freebuffMcpAutoInstallEnabled(), false);
  assert.equal((await mcp.autoEnsureFreebuffMcp()).skipped, true);
  assert.equal(calls(dir).length, 0);
});

test('install failure reports npm output and does not create a bridge', async () => {
  const dir = resetCase('failure');
  const bridge = path.join(dir, 'bridge', 'dist', 'src', 'cli.js');
  process.env.HARBOR_FREEBUFF_BRIDGE = bridge;
  process.env.HARBOR_FREEBUFF_PACKAGE = path.join(dir, 'bridge', 'package.json');
  process.env.HARBOR_TEST_MODE = 'fail';

  const result = await mcp.ensureFreebuffMcp();
  assert.equal(result.ok, false);
  assert.equal(result.installed, false);
  assert.match(result.error, /Freebuff MCP bridge install failed/);
  assert.match(result.error, /mock npm failure/);
  assert.equal(fs.existsSync(bridge), false);
  assert.equal(calls(dir).length, 1);
});

test('global install falls back to the user MCP folder under the Harbor data folder', async () => {
  const dir = resetCase('local-fallback');
  process.env.HARBOR_TEST_MODE = 'local-fallback';
  process.env.HARBOR_TEST_VERSION = '7.7.7';

  const result = await mcp.ensureFreebuffMcp();
  assert.equal(result.ok, true);
  assert.equal(result.installed, true);
  assert.equal(result.alreadyInstalled, false);
  assert.equal(result.fallback, 'local');
  assert.equal(result.version, '7.7.7');
  const localBridge = paths.freebuffLocalBridgePath();
  assert.equal(result.bridge, localBridge);
  assert.equal(fs.existsSync(localBridge), true);
  assert.equal(readPackage(result.packagePath).version, '7.7.7');
  assert.equal(paths.freebuffBridgePath(), localBridge);
  assert.deepEqual(calls(dir), [
    ['install', '--global', 'freebuff-mcp@latest'],
    ['root', '--global'],
    ['install', '--prefix', paths.freebuffLocalMcpDir(), '--no-save', '--no-package-lock', '--no-audit', '--no-fund', 'freebuff-mcp@latest'],
  ]);

  const second = await mcp.ensureFreebuffMcp();
  assert.equal(second.ok, true);
  assert.equal(second.alreadyInstalled, true);
  assert.equal(second.bridge, localBridge);
  assert.equal(calls(dir).length, 3);
});

test('install reports both npm failures when global and local installs fail', async () => {
  const dir = resetCase('fail-all');
  process.env.HARBOR_TEST_MODE = 'fail-all';
  const result = await mcp.ensureFreebuffMcp();
  assert.equal(result.ok, false);
  assert.match(result.error, /global install blocked/);
  assert.match(result.error, /mock local npm failure/);
  assert.equal(calls(dir).length, 3);
});
