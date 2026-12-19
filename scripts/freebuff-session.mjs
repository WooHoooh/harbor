// Creates a short-lived Freebuff CLI config folder for one Harbor chat turn.
// The CLI reads model and reasoning from settings.json instead of the bridge's
// /model and /reasoning slash commands, which only open interactive pickers.
// The real CLI config is never changed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homePath } from '../paths.mjs';

const TOKEN_SCRIPT = fileURLToPath(new URL('./freebuff-token.mjs', import.meta.url));
const DEFAULT_MANICODE_DIR = homePath('.config', 'manicode');
const COPY_FILES = ['device-key.json', 'analytics-id.json', 'freebuff-metadata.json', 'recent-projects.json'];
const SETTINGS_MIGRATION = 'glm-5.3-flash-2026-09-05';

export function resolveBunPath() {
  const configured = typeof process.env.HARBOR_FREEBUFF_BUN === 'string'
    ? process.env.HARBOR_FREEBUFF_BUN.trim()
    : '';
  if (configured) return configured;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const bundled = path.join(
      process.env.LOCALAPPDATA,
      'Programs',
      '@codebufffreebuff-desktop',
      'resources',
      'bun',
      'bun.exe',
    );
    if (fs.existsSync(bundled)) return bundled;
  }
  return 'bun';
}

export function freebuffCliSettings(options = {}) {
  const modelKey = typeof options.modelKey === 'string' ? options.modelKey.trim() : '';
  const effort = typeof options.effort === 'string' ? options.effort.trim().toLowerCase() : '';
  const fixedEffort = Boolean(options.fixedEffort);
  const settings = {
    mode: 'DEFAULT',
    adsEnabled: true,
    hasSubmittedFirstPrompt: true,
    freebuffModelDefaultMigration: SETTINGS_MIGRATION,
  };
  if (modelKey) {
    settings.freebuffModelKey = modelKey;
    if (effort && !fixedEffort) {
      settings.freebuffCatalogReasoningEfforts = { [modelKey]: effort };
    }
  }
  return settings;
}

function readAuthToken(realConfigDir) {
  let credentials = null;
  try {
    credentials = JSON.parse(fs.readFileSync(path.join(realConfigDir, 'credentials.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Freebuff CLI sign-in was not found. Sign in to Freebuff, then try again.');
  }
  if (!credentials || typeof credentials !== 'object') {
    throw new Error('Freebuff CLI sign-in was not found. Sign in to Freebuff, then try again.');
  }
  const direct = credentials.default && typeof credentials.default.authToken === 'string'
    ? credentials.default.authToken.trim()
    : '';
  if (direct) return { credentials, token: direct };
  if (!fs.existsSync(TOKEN_SCRIPT)) {
    throw new Error('Freebuff sign-in helper is missing.');
  }
  const bun = resolveBunPath();
  const result = spawnSync(bun, [TOKEN_SCRIPT, 'get'], {
    encoding: 'utf8',
    timeout: 12000,
    windowsHide: true,
    env: { ...process.env, HARBOR_MANICODE_DIR: realConfigDir },
  });
  let parsed = null;
  try { parsed = JSON.parse(String(result.stdout || '').trim().split(/\r?\n/).pop() || '{}'); } catch { parsed = null; }
  if (!parsed || parsed.ok !== true || typeof parsed.token !== 'string' || !parsed.token.trim()) {
    throw new Error('Freebuff CLI sign-in was not found. Sign in to Freebuff, then try again.');
  }
  return { credentials, token: parsed.token.trim() };
}

function removeKeychainEntry(credentialsPath) {
  try {
    const bun = resolveBunPath();
    const winPath = path.resolve(credentialsPath).replaceAll('/', '\\');
    const slashPath = path.resolve(credentialsPath).replaceAll('\\', '/');
    for (const name of [...new Set([winPath, slashPath])]) {
      spawnSync(bun, [TOKEN_SCRIPT, 'delete'], {
        encoding: 'utf8',
        timeout: 6000,
        windowsHide: true,
        env: { ...process.env, HARBOR_FREEBUFF_KEYCHAIN_NAME: name },
      });
    }
  } catch { /* best effort */ }
}

export function createFreebuffSession(options = {}) {
  const realConfigDir = path.resolve(
    typeof process.env.HARBOR_MANICODE_DIR === 'string' && process.env.HARBOR_MANICODE_DIR.trim()
      ? process.env.HARBOR_MANICODE_DIR.trim()
      : DEFAULT_MANICODE_DIR,
  );
  const { credentials, token } = readAuthToken(realConfigDir);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-freebuff-'));
  const configDir = path.join(root, 'config');
  const credentialsPath = path.join(configDir, 'credentials.json');
  const projectsLink = path.join(configDir, 'projects');
  let cleaned = false;
  try {
    fs.mkdirSync(configDir, { recursive: true });
    for (const name of COPY_FILES) {
      const source = path.join(realConfigDir, name);
      if (!fs.existsSync(source)) continue;
      try { fs.copyFileSync(source, path.join(configDir, name)); } catch { /* optional metadata */ }
    }
    const base = credentials.default && typeof credentials.default === 'object' ? credentials.default : {};
    const { authToken: _drop, tokenStore: _dropStore, ...rest } = base;
    const tempCredentials = { ...credentials, default: { ...rest, authToken: token } };
    fs.writeFileSync(credentialsPath, JSON.stringify(tempCredentials, null, 2), { mode: 0o600 });
    fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify(freebuffCliSettings(options), null, 2));
    const realProjects = path.join(realConfigDir, 'projects');
    if (!fs.existsSync(realProjects)) {
      throw new Error('Freebuff projects folder was not found.');
    }
    fs.symlinkSync(realProjects, projectsLink, 'junction');
  } catch (error) {
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch { /* ignore */ }
    throw error;
  }
  return {
    root,
    configDir,
    credentialsPath,
    async cleanup() {
      if (cleaned) return;
      cleaned = true;
      // Let the bridge and CLI process exit before removing their config folder.
      await new Promise((resolve) => setTimeout(resolve, 900));
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const linkExists = () => {
        try { return fs.lstatSync(projectsLink); } catch { return null; }
      };
      // Remove credential and config files even if the projects junction stays
      // locked. Only regular files directly inside the session config folder
      // are touched, so the real Freebuff projects folder is never changed.
      const removeConfigFiles = () => {
        try {
          for (const entry of fs.readdirSync(configDir, { withFileTypes: true })) {
            if (!entry.isFile()) continue;
            try { fs.unlinkSync(path.join(configDir, entry.name)); } catch { /* retry later */ }
          }
        } catch { /* config folder may already be gone */ }
      };
      removeConfigFiles();
      for (let attempt = 0; attempt < 12 && linkExists(); attempt += 1) {
        try { fs.rmdirSync(projectsLink); } catch {
          try { fs.unlinkSync(projectsLink); } catch { /* retry below */ }
        }
        if (linkExists()) await sleep(200);
      }
      // Never recurse into a projects path that is still a link or folder: it
      // may point at the real Freebuff projects directory.
      const stillLinked = linkExists();
      if (!stillLinked) {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          try {
            fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
            break;
          } catch { await sleep(250); }
        }
      }
      removeConfigFiles();
      removeKeychainEntry(credentialsPath);
    },
  };
}
