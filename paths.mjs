// paths.mjs - default file locations for the current user.
// Every default is built from the user's home folder so Harbor works for any
// Windows account. Each path can be overridden with a HARBOR_* env variable.

import { homedir } from 'node:os';
import path from 'node:path';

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

export function manicodeDir() {
  return envPath('HARBOR_MANICODE_DIR', homePath('.config', 'manicode'));
}

export function freebuffBridgePath() {
  return envPath(
    'HARBOR_FREEBUFF_BRIDGE',
    appDataPath('npm', 'node_modules', 'freebuff-mcp', 'dist', 'src', 'cli.js'),
  );
}

export function freebuffCliPath() {
  return envPath('HARBOR_FREEBUFF_CLI', path.join(manicodeDir(), 'freebuff.exe'));
}

export function opencodeDbPath() {
  return envPath('HARBOR_OPENCODE_DB', homePath('.local', 'share', 'opencode', 'opencode.db'));
}

export function deepaiDbPath() {
  return envPath('HARBOR_DEEPAI_DB', homePath('.deepai-code', 'userdata', 'statev2.sqlite'));
}

export function deepaiThreadsPath() {
  return envPath(
    'HARBOR_DEEPAI_THREADS',
    homePath('.agents', 'skills', 'xqc-swarm', '.state', 'deepai-threads.json'),
  );
}

export function freebuffAgentsPath() {
  return envPath(
    'HARBOR_FREEBUFF_AGENTS',
    homePath('.agents', 'skills', 'xqc-swarm', '.state', 'freebuff-agents.json'),
  );
}

export function deepaiHelperPath() {
  return envPath(
    'HARBOR_DEEPAI_HELPER',
    homePath('.agents', 'skills', 'xqc-swarm', 'scripts', 'deepai-swarm.mjs'),
  );
}
