import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  agentsMcpConfigPath,
  envPath,
  freebuffCliPath,
  freebuffContactHelperPath,
  harborLegacySkillDir,
  harborSkillDir,
  harborSkillSourceDir,
  homePath,
  localAppDataPath,
} from './paths.mjs';
import {
  autoEnsureFreebuffMcp,
  ensureFreebuffMcp,
  freebuffMcpStatus,
  runNpmCommand,
} from './mcp.mjs';

const SKILL_VERSION = '1.0.0';
const FREEBUFF_PACKAGE_SPEC = 'freebuff@latest';
const FREEBUFF_INSTALL_TIMEOUT_MS = 180000;
const DEEPAI_PAGE_URL = 'https://deepai.org/chat/ai-code';
const DEEPAI_DOWNLOAD_TIMEOUT_MS = 600000;
const DEEPAI_INSTALL_TIMEOUT_MS = 600000;
const DEEPAI_INSTALL_WAIT_MS = 30000;
const SKILL_FILES = [
  'SKILL.md',
  'FREEBUFF-CONTACT.md',
  'scripts/deepai-swarm.mjs',
  'scripts/freebuff-contact.mjs',
  'scripts/swarm-mcp.mjs',
];
const DEEPAI_GENERATED_FILES = [
  ['.deepai-code', 'userdata', 'deepai', 'opencode', 'AGENTS.md'],
  ['.deepai-code', 'userdata', 'deepai', 'pi', 'deepai', 'AGENTS.md'],
  ['.deepai-code', 'caches', 'codex.json'],
  ['.deepai-code', 'caches', 'deepai.json'],
];

function clean(value, max = 300) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function fileExists(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function dirExists(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForFile(file, timeoutMs) {
  const waitMs = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : DEEPAI_INSTALL_WAIT_MS;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (fileExists(file)) return true;
    await sleep(Math.min(250, Math.max(10, deadline - Date.now())));
  }
  return fileExists(file);
}

function npmFailure(result) {
  if (!result) return '';
  if (result.timedOut) return 'npm install timed out';
  const error = result.error && (result.error.message || String(result.error));
  if (error) return clean(error);
  return clean(result.stderr || result.stdout)
    || (result.code !== null && result.code !== undefined ? `npm exited with code ${result.code}` : '');
}

function runCommand(file, args, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ code: null, stdout: '', stderr: '', error });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      resolve({ code: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    timeout.unref?.();
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => { stdout = (stdout + chunk).slice(-200000); });
    child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk).slice(-200000); });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ code: null, stdout, stderr, error });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ code, stdout, stderr });
    });
  });
}

function readMcpConfig() {
  const file = agentsMcpConfigPath();
  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return { file, config: { mcpServers: {} }, exists: false, error: '' };
  }
  if (!raw.trim()) return { file, config: { mcpServers: {} }, exists: true, error: '' };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { file, config: null, exists: true, error: 'mcp.json is not a JSON object.' };
    }
    if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object' || Array.isArray(parsed.mcpServers)) {
      parsed.mcpServers = {};
    }
    return { file, config: parsed, exists: true, error: '' };
  } catch {
    return { file, config: null, exists: true, error: 'mcp.json is not valid JSON.' };
  }
}

function samePath(a, b) {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

export function harborSkillStatus() {
  const target = harborSkillDir();
  const source = harborSkillSourceDir();
  const missing = SKILL_FILES.filter((entry) => !fileExists(path.join(target, entry)));
  const legacyDir = harborLegacySkillDir();
  const legacyPresent = !samePath(legacyDir, target) && dirExists(legacyDir);
  const mcp = readMcpConfig();
  const entry = mcp.config && mcp.config.mcpServers ? mcp.config.mcpServers.harbor : null;
  const expectedScript = path.resolve(target, 'scripts', 'swarm-mcp.mjs');
  const mcpRegistered = Boolean(entry && Array.isArray(entry.args) && entry.args.some((arg) => (
    typeof arg === 'string' && arg.trim() && samePath(arg.trim().replace(/^["']|["']$/g, ''), expectedScript)
  )));
  return {
    installed: missing.length === 0,
    path: target,
    source,
    missing,
    legacyPresent,
    mcpRegistered,
    mcpConfigPath: mcp.file,
    mcpError: mcp.error || '',
    version: SKILL_VERSION,
  };
}

function copyFileIfChanged(source, target, executable) {
  const data = fs.readFileSync(source);
  let existing = null;
  try { existing = fs.readFileSync(target); } catch { existing = null; }
  let changed = false;
  if (!existing || !existing.equals(data)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    changed = true;
  }
  if (executable) {
    try { fs.chmodSync(target, 0o755); } catch { /* ignore */ }
  }
  return changed;
}

function copyMissingTree(source, target) {
  if (!dirExists(source)) return false;
  fs.mkdirSync(target, { recursive: true });
  let changed = false;
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (copyMissingTree(from, to)) changed = true;
    } else if (entry.isFile() && !fs.existsSync(to)) {
      fs.copyFileSync(from, to);
      changed = true;
    }
  }
  return changed;
}

function migrateLegacyMentions(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const next = text.replace(/xqc[- ]swarm/gi, (match) => {
      if (match === match.toUpperCase()) return 'HARBOR';
      if (/^[A-Z]/.test(match)) return 'Harbor';
      return 'harbor';
    });
    if (next === text) return false;
    fs.writeFileSync(file, next);
    return true;
  } catch {
    return false;
  }
}

function updateAgentsMcp(target) {
  const read = readMcpConfig();
  if (!read.config) return { updated: false, error: read.error };
  const servers = read.config.mcpServers;
  let changed = false;
  if (Object.prototype.hasOwnProperty.call(servers, 'xqc-swarm')) {
    delete servers['xqc-swarm'];
    changed = true;
  }
  const harborEntry = {
    command: process.execPath,
    args: [path.join(target, 'scripts', 'swarm-mcp.mjs')],
  };
  if (JSON.stringify(servers.harbor) !== JSON.stringify(harborEntry)) {
    servers.harbor = harborEntry;
    changed = true;
  }
  const mcp = freebuffMcpStatus();
  const cli = freebuffCliPath();
  if (mcp.installed && fileExists(cli)) {
    const existing = servers.freebuff && typeof servers.freebuff === 'object' && !Array.isArray(servers.freebuff)
      ? servers.freebuff
      : {};
    const existingEnv = existing.env && typeof existing.env === 'object' && !Array.isArray(existing.env)
      ? existing.env
      : {};
    const freebuffEntry = {
      ...existing,
      command: process.execPath,
      args: [mcp.bridge, 'serve'],
      env: {
        ...existingEnv,
        FREEBUFF_MCP_CLI_MODE: existingEnv.FREEBUFF_MCP_CLI_MODE || 'pty',
        FREEBUFF_CLI_PATH: cli,
      },
    };
    if (JSON.stringify(existing) !== JSON.stringify(freebuffEntry)) {
      servers.freebuff = freebuffEntry;
      changed = true;
    }
  }
  if (!changed) return { updated: false, error: '' };
  try {
    fs.mkdirSync(path.dirname(read.file), { recursive: true });
    const temp = `${read.file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(read.config, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, read.file);
    return { updated: true, error: '' };
  } catch (error) {
    return { updated: false, error: clean(error && error.message, 200) || 'Could not write mcp.json.' };
  }
}

export async function ensureHarborSkill() {
  const source = harborSkillSourceDir();
  const target = harborSkillDir();
  const sourceMissing = SKILL_FILES.filter((entry) => !fileExists(path.join(source, entry)));
  if (sourceMissing.length) {
    return {
      ok: false,
      installed: false,
      alreadyInstalled: false,
      changed: false,
      error: `Bundled Harbor skill is missing files: ${sourceMissing.join(', ')}`,
      ...harborSkillStatus(),
    };
  }
  let migratedFrom = '';
  const legacyDir = harborLegacySkillDir();
  if (!samePath(legacyDir, target) && dirExists(legacyDir)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!dirExists(target)) {
      try {
        fs.renameSync(legacyDir, target);
        migratedFrom = legacyDir;
      } catch {
        copyMissingTree(legacyDir, target);
        try { fs.rmSync(legacyDir, { recursive: true, force: true }); migratedFrom = legacyDir; } catch { /* ignore */ }
      }
    } else {
      copyMissingTree(legacyDir, target);
      try { fs.rmSync(legacyDir, { recursive: true, force: true }); migratedFrom = legacyDir; } catch { /* ignore */ }
    }
  }
  fs.mkdirSync(target, { recursive: true });
  let filesChanged = false;
  for (const entry of SKILL_FILES) {
    if (copyFileIfChanged(path.join(source, entry), path.join(target, entry), entry.endsWith('.mjs'))) {
      filesChanged = true;
    }
  }
  const mcp = updateAgentsMcp(target);
  let docsChanged = false;
  for (const file of [
    homePath('.agents', 'AGENTS.md'),
    homePath('.agents', 'skills', 'freebuff', 'SKILL.md'),
  ]) {
    if (migrateLegacyMentions(file)) docsChanged = true;
  }
  let generatedUpdated = 0;
  for (const parts of DEEPAI_GENERATED_FILES) {
    if (migrateLegacyMentions(homePath(...parts))) generatedUpdated += 1;
  }
  const changed = Boolean(migratedFrom || filesChanged || mcp.updated || docsChanged || generatedUpdated);
  const status = harborSkillStatus();
  const result = {
    installed: status.installed,
    alreadyInstalled: !changed,
    changed,
    migrated: Boolean(migratedFrom),
    migratedFrom: migratedFrom || null,
    filesChanged,
    mcpUpdated: mcp.updated,
    docsUpdated: docsChanged,
    generatedUpdated,
    target,
    version: SKILL_VERSION,
  };
  if (mcp.error) {
    return {
      ...result,
      ok: false,
      alreadyInstalled: false,
      warning: mcp.error,
      error: `MCP server was not registered: ${mcp.error}`,
    };
  }
  return { ok: true, ...result };
}

export async function installFreebuffCli(options = {}) {
  const cli = options.cliPath || freebuffCliPath();
  if (fileExists(cli) && options.force !== true) {
    return { ok: true, installed: false, alreadyInstalled: true, cli };
  }
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : FREEBUFF_INSTALL_TIMEOUT_MS;
  const runNpm = typeof options.runNpm === 'function' ? options.runNpm : runNpmCommand;
  const result = await runNpm(['install', '--global', FREEBUFF_PACKAGE_SPEC], timeoutMs);
  const after = fileExists(cli) ? cli : freebuffCliPath();
  if (fileExists(after)) {
    return { ok: true, installed: true, alreadyInstalled: false, cli: after };
  }
  const detail = npmFailure(result);
  return {
    ok: false,
    installed: false,
    alreadyInstalled: false,
    cli: after,
    error: `Freebuff CLI install failed: ${detail || 'the freebuff command was not found after npm install'}`,
  };
}

export function deepAiAppCandidates(platform = process.platform, env = process.env) {
  const rawOverride = typeof env.HARBOR_DEEPAI_APP === 'string' ? env.HARBOR_DEEPAI_APP.trim() : '';
  const override = rawOverride ? path.resolve(rawOverride) : '';
  if (override) return [override];
  if (platform === 'win32') {
    const local = typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim()
      ? path.resolve(env.LOCALAPPDATA)
      : localAppDataPath();
    return [path.join(local, 'Programs', 'deepai-code-desktop', 'DeepAI Code.exe')];
  }
  const home = typeof env.HOME === 'string' && env.HOME.trim()
    ? env.HOME
    : typeof env.USERPROFILE === 'string' && env.USERPROFILE.trim() ? env.USERPROFILE : os.homedir();
  if (platform === 'darwin') {
    return [
      '/Applications/DeepAI Code.app/Contents/MacOS/DeepAI Code',
      path.join(home, 'Applications', 'DeepAI Code.app', 'Contents', 'MacOS', 'DeepAI Code'),
    ];
  }
  return [path.join(home, '.local', 'bin', 'deepai-code'), '/opt/DeepAI Code/deepai-code'];
}

export function deepAiAppPath(platform = process.platform, env = process.env) {
  const candidates = deepAiAppCandidates(platform, env);
  return candidates.find((candidate) => fileExists(candidate)) || candidates[0];
}

export function deepAiCliPath(platform = process.platform) {
  return homePath('.deepai-code', 'bin', platform === 'win32' ? 'deepai.cmd' : 'deepai');
}

export function deepAiDownloadUrl(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') {
    return arch === 'arm64'
      ? 'https://deepai.org/download/deepai-code/windows-arm64'
      : 'https://deepai.org/download/deepai-code/windows-x64';
  }
  if (platform === 'darwin') {
    return arch === 'arm64'
      ? 'https://deepai.org/download/deepai-code/mac-apple-silicon'
      : 'https://deepai.org/download/deepai-code/mac-intel';
  }
  return arch === 'arm64'
    ? 'https://deepai.org/download/deepai-code/linux-arm64'
    : 'https://deepai.org/download/deepai-code/linux-x64';
}

async function defaultDownload(url, dest, timeoutMs) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Harbor' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`DeepAI Code download returned HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!data.length) throw new Error('DeepAI Code download was empty.');
  fs.writeFileSync(dest, data);
}

export async function installDeepAiCode(options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const env = options.env || process.env;
  const candidates = options.appPath ? [options.appPath] : deepAiAppCandidates(platform, env);
  const existing = candidates.find((candidate) => fileExists(candidate));
  if (existing && options.force !== true) {
    return { ok: true, installed: false, alreadyInstalled: true, appPath: existing };
  }
  let appPath = existing || candidates[0];
  const url = deepAiDownloadUrl(platform, arch);
  const download = typeof options.download === 'function' ? options.download : defaultDownload;
  const runInstaller = typeof options.runInstaller === 'function'
    ? options.runInstaller
    : (file, args, timeoutMs) => runCommand(file, args, timeoutMs);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-deepai-'));
  try {
    if (platform === 'linux') {
      const image = path.join(tempDir, 'DeepAI-Code.AppImage');
      await download(url, image, DEEPAI_DOWNLOAD_TIMEOUT_MS);
      if (!fileExists(image)) throw new Error('DeepAI Code AppImage was not saved.');
      fs.mkdirSync(path.dirname(appPath), { recursive: true });
      fs.copyFileSync(image, appPath);
      fs.chmodSync(appPath, 0o755);
      if (!fileExists(appPath)) throw new Error('DeepAI Code AppImage was copied, but the app was not found.');
      return { ok: true, installed: true, alreadyInstalled: false, appPath, url };
    }
    if (platform === 'win32') {
      const installer = path.join(tempDir, 'DeepAI-Code-Setup.exe');
      await download(url, installer, DEEPAI_DOWNLOAD_TIMEOUT_MS);
      if (!fileExists(installer)) throw new Error('DeepAI Code installer was not saved.');
      const result = await runInstaller(installer, ['/S'], DEEPAI_INSTALL_TIMEOUT_MS);
      if (result && result.error) throw new Error(result.error.message || String(result.error));
      if (result && typeof result.code === 'number' && result.code !== 0) {
        const detail = clean(result.stderr, 160);
        throw new Error(`installer exited with code ${result.code}${detail ? ': ' + detail : ''}`);
      }
      await waitForFile(appPath, options.waitMs);
      if (!fileExists(appPath)) {
        throw new Error('the installer finished, but DeepAI Code was not found. Open DeepAI Code once, then try again.');
      }
      return { ok: true, installed: true, alreadyInstalled: false, appPath, url };
    }
    const image = path.join(tempDir, 'DeepAI-Code.dmg');
    const mount = path.join(tempDir, 'mount');
    fs.mkdirSync(mount, { recursive: true });
    await download(url, image, DEEPAI_DOWNLOAD_TIMEOUT_MS);
    if (!fileExists(image)) throw new Error('DeepAI Code disk image was not saved.');
    const attach = await runCommand('hdiutil', ['attach', image, '-nobrowse', '-noautoopen', '-mountpoint', mount], 60000);
    if (attach.error || attach.code !== 0) throw new Error(`could not open the disk image${attach.stderr ? ': ' + clean(attach.stderr, 160) : ''}`);
    try {
      const appName = fs.readdirSync(mount).find((name) => name.endsWith('.app'));
      if (!appName) throw new Error('the disk image did not contain DeepAI Code.');
      let destRoot = '/Applications';
      try {
        fs.accessSync(destRoot, fs.constants.W_OK);
      } catch {
        destRoot = path.join(os.homedir(), 'Applications');
        fs.mkdirSync(destRoot, { recursive: true });
      }
      const destination = path.join(destRoot, appName);
      fs.cpSync(path.join(mount, appName), destination, { recursive: true, force: true });
      appPath = path.join(destination, 'Contents', 'MacOS', 'DeepAI Code');
      if (!fileExists(appPath)) {
        appPath = path.join(destination, 'Contents', 'MacOS', appName.replace(/\.app$/i, ''));
      }
      if (!fileExists(appPath)) throw new Error('DeepAI Code was copied, but its app binary was not found.');
      return { ok: true, installed: true, alreadyInstalled: false, appPath, url };
    } finally {
      await runCommand('hdiutil', ['detach', mount, '-force'], 30000);
    }
  } catch (error) {
    return {
      ok: false,
      installed: false,
      alreadyInstalled: false,
      appPath,
      url,
      error: `DeepAI Code install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
    };
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export function harborDepsAutoInstallEnabled() {
  const raw = typeof process.env.HARBOR_DEPS_AUTO_INSTALL === 'string'
    ? process.env.HARBOR_DEPS_AUTO_INSTALL.trim().toLowerCase()
    : '';
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  return true;
}

export function harborDependencyStatus() {
  const skill = harborSkillStatus();
  const freebuffMcp = freebuffMcpStatus();
  const cli = freebuffCliPath();
  const cliInstalled = fileExists(cli);
  const appPath = deepAiAppPath();
  const appInstalled = fileExists(appPath);
  const ready = Boolean(skill.installed && skill.mcpRegistered && cliInstalled && freebuffMcp.installed && appInstalled);
  return {
    ok: true,
    ready,
    skill,
    freebuff: {
      installed: cliInstalled && freebuffMcp.installed,
      cliInstalled,
      cli,
      mcpInstalled: freebuffMcp.installed,
      mcpVersion: freebuffMcp.version || null,
      bridge: freebuffMcp.bridge,
      helperInstalled: fileExists(freebuffContactHelperPath()),
    },
    deepai: {
      installed: appInstalled,
      appPath,
      cliPath: deepAiCliPath(),
    },
  };
}

function buildInstallResult(components, auto) {
  const { freebuffCli, freebuffMcp, deepai, skill } = components;
  const status = harborDependencyStatus();
  const ok = Boolean(freebuffCli && freebuffCli.ok && freebuffMcp && freebuffMcp.ok && deepai && deepai.ok && skill && skill.ok && status.ready);
  const installedParts = [];
  if (skill && skill.ok && skill.changed) {
    installedParts.push(skill.migrated ? 'Harbor skill (renamed)' : 'Harbor skill');
  }
  if (freebuffCli && freebuffCli.ok && freebuffCli.installed) installedParts.push('Freebuff CLI');
  if (freebuffMcp && freebuffMcp.ok && freebuffMcp.installed) installedParts.push('Freebuff MCP bridge');
  if (deepai && deepai.ok && deepai.installed) installedParts.push('DeepAI Code');
  const failures = [freebuffCli, freebuffMcp, deepai, skill]
    .filter((entry) => entry && entry.ok === false && entry.error)
    .map((entry) => entry.error);
  let message = '';
  if (installedParts.length === 1) message = `Installed ${installedParts[0]}.`;
  else if (installedParts.length > 1) {
    message = `Installed ${installedParts.slice(0, -1).join(', ')}, and ${installedParts[installedParts.length - 1]}.`;
  }
  if (failures.length) message += `${message ? ' ' : ''}${failures.join(' ')}`;
  if (!message) message = ok ? 'All dependencies are already installed.' : 'Some dependencies could not be installed.';
  return {
    ...status,
    ok,
    auto: Boolean(auto),
    changed: installedParts.length > 0,
    alreadyInstalled: ok && installedParts.length === 0,
    components,
    message,
    ...(deepai && deepai.manual ? { manualDeepaiUrl: DEEPAI_PAGE_URL } : {}),
  };
}

export async function installHarborDependencies(options = {}) {
  const freebuffCli = await installFreebuffCli(options.freebuff || {}).catch((error) => ({
    ok: false,
    installed: false,
    alreadyInstalled: false,
    error: `Freebuff CLI install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
  }));
  const freebuffMcp = await ensureFreebuffMcp(options.mcp || {}).catch((error) => ({
    ok: false,
    installed: false,
    alreadyInstalled: false,
    error: `Freebuff MCP bridge install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
  }));
  const deepai = await installDeepAiCode(options.deepai || {}).catch((error) => ({
    ok: false,
    installed: false,
    alreadyInstalled: false,
    error: `DeepAI Code install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
  }));
  const skill = await ensureHarborSkill().catch((error) => ({
    ok: false,
    installed: false,
    alreadyInstalled: false,
    changed: false,
    error: `Harbor skill install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
  }));
  return buildInstallResult({ freebuffCli, freebuffMcp, deepai, skill }, Boolean(options.auto));
}

export const ensureHarborDependencies = installHarborDependencies;

export async function autoEnsureHarborDependencies() {
  const freebuffMcp = await autoEnsureFreebuffMcp().catch((error) => ({
    ok: false,
    installed: false,
    alreadyInstalled: false,
    error: `Freebuff MCP bridge install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
  }));
  const status = harborDependencyStatus();
  if (!harborDepsAutoInstallEnabled()) {
    return {
      ...status,
      ok: freebuffMcp.ok !== false,
      auto: true,
      skipped: true,
      skippedDependencies: true,
      alreadyInstalled: status.ready,
      components: { freebuffMcp },
      message: freebuffMcp.installed ? 'Freebuff MCP bridge installed.' : '',
    };
  }
  const needsSkill = !status.skill.installed || !status.skill.mcpRegistered || status.skill.legacyPresent;
  const needsFreebuff = !status.freebuff.cliInstalled;
  const needsDeepai = !status.deepai.installed;
  if (!needsSkill && !needsFreebuff && !needsDeepai) {
    return {
      ...status,
      ok: freebuffMcp.ok !== false,
      auto: true,
      alreadyInstalled: status.ready && freebuffMcp.ok !== false,
      changed: Boolean(freebuffMcp && freebuffMcp.installed),
      components: { freebuffMcp },
      message: freebuffMcp.installed ? 'Freebuff MCP bridge installed.' : '',
    };
  }
  const freebuffCli = needsFreebuff
    ? await installFreebuffCli().catch((error) => ({
      ok: false,
      installed: false,
      alreadyInstalled: false,
      error: `Freebuff CLI install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
    }))
    : { ok: true, installed: false, alreadyInstalled: true, cli: freebuffCliPath() };
  const deepai = needsDeepai
    ? await installDeepAiCode().catch((error) => ({
      ok: false,
      installed: false,
      alreadyInstalled: false,
      error: `DeepAI Code install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
    }))
    : { ok: true, installed: false, alreadyInstalled: true, appPath: deepAiAppPath() };
  const skill = await ensureHarborSkill().catch((error) => ({
    ok: false,
    installed: false,
    alreadyInstalled: false,
    changed: false,
    error: `Harbor skill install failed: ${clean(error && error.message, 240) || 'unknown error'}`,
  }));
  return buildInstallResult({ freebuffCli, freebuffMcp, deepai, skill }, true);
}
