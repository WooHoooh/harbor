



import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HARBOR_ROOT = path.dirname(fileURLToPath(import.meta.url));

export function homePath(...segments) {
  return path.join(homedir(), ...segments);
}

export function appDataPath(...segments) {
  const base = process.env.APPDATA || homePath('AppData', 'Roaming');
  return path.join(base, ...segments);
}

export function localAppDataPath(...segments) {
  const base = process.env.LOCALAPPDATA || homePath('AppData', 'Local');
  return path.join(base, ...segments);
}

export function envPath(name, fallback) {
  const raw = typeof process.env[name] === 'string' ? process.env[name].trim() : '';
  return raw ? path.resolve(raw) : fallback;
}

export function chatsRootPath() {
  return envPath('HARBOR_CHATS_DIR', path.join(path.dirname(HARBOR_ROOT), 'HarborChats'));
}

export function manicodeDir() {
  return envPath('HARBOR_MANICODE_DIR', homePath('.config', 'manicode'));
}

export function harborDataDir() {
  return envPath('HARBOR_DATA_DIR', path.join(HARBOR_ROOT, 'data'));
}

export function freebuffLocalMcpDir() {
  return envPath('HARBOR_FREEBUFF_MCP_DIR', path.join(harborDataDir(), 'mcp'));
}

function freebuffBridgeFile(modulesRoot) {
  return path.join(modulesRoot, 'freebuff-mcp', 'dist', 'src', 'cli.js');
}

export function freebuffLocalBridgePath() {
  return freebuffBridgeFile(path.join(freebuffLocalMcpDir(), 'node_modules'));
}

function recordedFreebuffBridgePath() {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(harborDataDir(), 'mcp-bridge.json'), 'utf8'));
    const raw = parsed && typeof parsed.bridge === 'string' ? parsed.bridge.trim() : '';
    return raw ? path.resolve(raw) : '';
  } catch {
    return '';
  }
}

export function freebuffBridgeCandidates() {
  const candidates = [];
  const recorded = recordedFreebuffBridgePath();
  if (recorded) candidates.push(recorded);
  const prefix = typeof process.env.npm_config_prefix === 'string'
    ? process.env.npm_config_prefix.trim()
    : typeof process.env.NPM_CONFIG_PREFIX === 'string' ? process.env.NPM_CONFIG_PREFIX.trim() : '';
  const roots = [];
  if (process.platform === 'win32') {
    roots.push(appDataPath('npm', 'node_modules'));
    if (prefix) roots.push(path.join(path.resolve(prefix), 'node_modules'));
  } else {
    roots.push(path.resolve(path.dirname(process.execPath), '..', 'lib', 'node_modules'));
    roots.push('/usr/local/lib/node_modules');
    roots.push('/opt/homebrew/lib/node_modules');
    roots.push(path.join(homePath('.npm-global'), 'lib', 'node_modules'));
    roots.push(path.join(homePath('.local'), 'lib', 'node_modules'));
    if (prefix) roots.push(path.join(path.resolve(prefix), 'lib', 'node_modules'));
  }
  roots.push(path.join(freebuffLocalMcpDir(), 'node_modules'));
  roots.push(appDataPath('npm', 'node_modules'));
  for (const root of roots) candidates.push(freebuffBridgeFile(root));
  return Array.from(new Set(candidates.map((value) => path.resolve(value))));
}

function firstExistingPath(candidates) {
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate);
    } catch {
      return false;
    }
  }) || '';
}

export function freebuffBridgePath() {
  const override = envPath('HARBOR_FREEBUFF_BRIDGE', '');
  if (override) return override;
  const candidates = freebuffBridgeCandidates();
  return firstExistingPath(candidates) || candidates[0];
}

export function freebuffCliPath() {
  const override = envPath('HARBOR_FREEBUFF_CLI', '');
  if (override) return override;
  const dir = manicodeDir();
  const candidates = [
    path.join(dir, process.platform === 'win32' ? 'freebuff.exe' : 'freebuff'),
    path.join(dir, 'freebuff.exe'),
  ];
  const pathValue = typeof process.env.PATH === 'string' ? process.env.PATH : '';
  for (const entry of pathValue.split(path.delimiter)) {
    if (!entry) continue;
    if (process.platform === 'win32') {
      candidates.push(path.join(entry, 'freebuff.exe'));
      candidates.push(path.join(entry, 'freebuff.cmd'));
      candidates.push(path.join(entry, 'freebuff'));
    } else {
      candidates.push(path.join(entry, 'freebuff'));
    }
  }
  if (process.platform === 'win32') {
    candidates.push(appDataPath('npm', 'freebuff.exe'));
    candidates.push(appDataPath('npm', 'freebuff.cmd'));
    candidates.push(appDataPath('npm', 'freebuff'));
  } else {
    candidates.push(homePath('.npm-global', 'bin', 'freebuff'));
    candidates.push(homePath('.local', 'bin', 'freebuff'));
    candidates.push('/usr/local/bin/freebuff');
    candidates.push('/opt/homebrew/bin/freebuff');
  }
  const unique = Array.from(new Set(candidates.map((value) => path.resolve(value))));
  return firstExistingPath(unique) || unique[0];
}

export function opencodeDbPath() {
  return envPath('HARBOR_OPENCODE_DB', homePath('.local', 'share', 'opencode', 'opencode.db'));
}

export function opencodeExePath() {
  return envPath(
    'HARBOR_OPENCODE_EXE',
    appDataPath('npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'),
  );
}

export function harborSkillDir() {
  return envPath('HARBOR_SKILL_DIR', homePath('.agents', 'skills', 'harbor'));
}

export function harborLegacySkillDir() {
  return homePath('.agents', 'skills', 'xqc-swarm');
}

export function harborSkillSourceDir() {
  return path.join(HARBOR_ROOT, 'skills', 'harbor');
}

export function agentsMcpConfigPath() {
  return envPath('HARBOR_AGENTS_MCP', homePath('.agents', 'mcp.json'));
}

function directoryExists(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function skillFile(...segments) {
  const primary = path.join(harborSkillDir(), ...segments);
  if (fs.existsSync(primary)) return primary;
  const legacy = path.join(harborLegacySkillDir(), ...segments);
  return fs.existsSync(legacy) ? legacy : primary;
}

export function skillStateDir() {
  const primary = harborSkillDir();
  if (directoryExists(primary)) return primary;
  const legacy = harborLegacySkillDir();
  return directoryExists(legacy) ? legacy : primary;
}

function skillStateFile(name) {
  return path.join(skillStateDir(), '.state', name);
}

export function freebuffContactHelperPath() {
  return envPath('HARBOR_FREEBUFF_CONTACT', skillFile('scripts', 'freebuff-contact.mjs'));
}

export function freebuffLockPath() {
  return envPath('HARBOR_FREEBUFF_LOCK', skillStateFile('freebuff-contact.lock'));
}

export function deepaiDbPath() {
  return envPath('HARBOR_DEEPAI_DB', homePath('.deepai-code', 'userdata', 'statev2.sqlite'));
}

export function deepaiModelRatesPath() {
  return envPath(
    'HARBOR_DEEPAI_RATES',
    homePath('.deepai-code', 'userdata', 'usage-model-rates.json'),
  );
}

export function deepaiThreadsPath() {
  return envPath('HARBOR_DEEPAI_THREADS', skillStateFile('deepai-threads.json'));
}

export function freebuffAgentsPath() {
  return envPath('HARBOR_FREEBUFF_AGENTS', skillStateFile('freebuff-agents.json'));
}

export function termuxBridgePath() {
  return envPath('HARBOR_TERMUX_BRIDGE', path.join(harborDataDir(), 'termux-bridge.json'));
}

export function deepaiHelperPath() {
  return envPath('HARBOR_DEEPAI_HELPER', skillFile('scripts', 'deepai-swarm.mjs'));
}

export function deepaiAuthPath() {
  return envPath('HARBOR_DEEPAI_AUTH', skillStateFile('deepai-auth.json'));
}

export function deepaiRuntimePath() {
  return envPath(
    'HARBOR_DEEPAI_RUNTIME',
    homePath('.deepai-code', 'userdata', 'server-runtime.json'),
  );
}
