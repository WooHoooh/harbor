import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  envPath,
  freebuffBridgePath,
  freebuffLocalBridgePath,
  freebuffLocalMcpDir,
  harborDataDir,
} from './paths.mjs';

const INSTALL_TIMEOUT_MS = 120000;
const ROOT_LOOKUP_TIMEOUT_MS = 15000;
const PACKAGE_SPEC = 'freebuff-mcp@latest';

function clean(value, max = 240) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function fileExists(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function packagePathForBridge(bridge) {
  const override = envPath('HARBOR_FREEBUFF_PACKAGE', '');
  if (override) return override;
  return path.resolve(bridge, '..', '..', '..', 'package.json');
}

export function freebuffMcpStatus() {
  const bridge = freebuffBridgePath();
  const packagePath = packagePathForBridge(bridge);
  let version = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) version = parsed.version.trim();
  } catch {
    version = null;
  }
  return {
    installed: fileExists(bridge),
    bridge,
    packagePath,
    version,
  };
}

export function freebuffMcpAutoInstallEnabled() {
  const raw = typeof process.env.HARBOR_MCP_AUTO_INSTALL === 'string'
    ? process.env.HARBOR_MCP_AUTO_INSTALL.trim().toLowerCase()
    : '';
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  return !envPath('HARBOR_FREEBUFF_BRIDGE', '');
}

function npmInvocation(args) {
  const npmCliOverride = envPath('HARBOR_MCP_NPM_CLI', '');
  if (npmCliOverride) return { file: process.execPath, args: [npmCliOverride, ...args], shell: false };
  const nodeDir = path.dirname(process.execPath);
  const bundledCandidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
    '/opt/homebrew/lib/node_modules/npm/bin/npm-cli.js',
  ];
  for (const candidate of bundledCandidates) {
    if (fileExists(candidate)) return { file: process.execPath, args: [candidate, ...args], shell: false };
  }
  const npm = envPath('HARBOR_MCP_NPM', process.platform === 'win32' ? 'npm.cmd' : 'npm');
  return { file: npm, args, shell: process.platform === 'win32' };
}

export function runNpmCommand(args, timeoutMs) {
  return new Promise((resolve) => {
    const invocation = npmInvocation(args);
    let child;
    try {
      child = spawn(invocation.file, invocation.args, {
        windowsHide: true,
        shell: invocation.shell,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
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
      try { child.kill(); } catch {}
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

function recordBridgePath(bridge) {
  if (!bridge) return;
  try {
    const dir = harborDataDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, 'mcp-bridge.json');
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ bridge: path.resolve(bridge) }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, file);
  } catch {}
}

async function findGlobalBridge(timeoutMs) {
  const result = await runNpmCommand(['root', '--global'], Math.min(timeoutMs, ROOT_LOOKUP_TIMEOUT_MS));
  if (result.code !== 0) return '';
  const lines = String(result.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const root = lines[index];
    if (!path.isAbsolute(root)) continue;
    const bridge = path.join(root, 'freebuff-mcp', 'dist', 'src', 'cli.js');
    if (fileExists(bridge)) return bridge;
  }
  return '';
}

function npmFailure(result) {
  if (!result) return '';
  if (result.timedOut) return 'npm install timed out';
  const error = result.error && (result.error.message || String(result.error));
  if (error) return clean(error);
  return clean(result.stderr || result.stdout)
    || (result.code !== null && result.code !== undefined ? `npm exited with code ${result.code}` : '');
}

async function installOnce(options) {
  const force = options.force === true;
  const before = freebuffMcpStatus();
  if (before.installed && !force) {
    return {
      ...before,
      ok: true,
      installed: false,
      alreadyInstalled: true,
    };
  }
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : INSTALL_TIMEOUT_MS;
  const spec = typeof options.package === 'string' && options.package.trim()
    ? options.package.trim()
    : PACKAGE_SPEC;
  const customBridge = envPath('HARBOR_FREEBUFF_BRIDGE', '');
  const global = await runNpmCommand(['install', '--global', spec], timeoutMs);
  let after = freebuffMcpStatus();
  if (!after.installed && !customBridge) {
    const found = await findGlobalBridge(timeoutMs);
    if (found) {
      recordBridgePath(found);
      after = freebuffMcpStatus();
    }
  }
  if (after.installed) {
    if (!customBridge) recordBridgePath(after.bridge);
    return {
      ...after,
      ok: true,
      installed: true,
      alreadyInstalled: false,
    };
  }

  let local = null;
  if (!customBridge && !global.timedOut && !global.error) {
    const localDir = freebuffLocalMcpDir();
    try {
      fs.mkdirSync(localDir, { recursive: true, mode: 0o700 });
    } catch {}
    local = await runNpmCommand(
      ['install', '--prefix', localDir, '--no-save', '--no-package-lock', '--no-audit', '--no-fund', spec],
      timeoutMs,
    );
    const localBridge = freebuffLocalBridgePath();
    if (fileExists(localBridge)) {
      recordBridgePath(localBridge);
      const localStatus = freebuffMcpStatus();
      if (localStatus.installed) {
        return {
          ...localStatus,
          ok: true,
          installed: true,
          alreadyInstalled: false,
          fallback: 'local',
        };
      }
    }
  }

  const details = [npmFailure(global), local ? npmFailure(local) : ''].filter(Boolean);
  const detail = details.join('; ') || 'npm install did not create the bridge file';
  return {
    ...after,
    ok: false,
    installed: false,
    alreadyInstalled: false,
    error: `Freebuff MCP bridge install failed: ${detail}`,
  };
}

let installInFlight = null;

export function ensureFreebuffMcp(options = {}) {
  if (installInFlight) return installInFlight;
  const run = installOnce(options).finally(() => {
    if (installInFlight === run) installInFlight = null;
  });
  installInFlight = run;
  return run;
}

export async function autoEnsureFreebuffMcp() {
  const before = freebuffMcpStatus();
  if (!freebuffMcpAutoInstallEnabled()) {
    return { ...before, ok: true, installed: false, alreadyInstalled: false, skipped: true, auto: true };
  }
  if (before.installed) {
    return { ...before, ok: true, installed: false, alreadyInstalled: true, auto: true };
  }
  const result = await ensureFreebuffMcp();
  return { ...result, auto: true };
}
