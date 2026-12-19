import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { appDataPath, envPath, freebuffBridgePath } from './paths.mjs';

const INSTALL_TIMEOUT_MS = 120000;
const PACKAGE_SPEC = 'freebuff-mcp@latest';

function clean(value, max = 240) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function freebuffMcpStatus() {
  const bridge = freebuffBridgePath();
  const packagePath = envPath(
    'HARBOR_FREEBUFF_PACKAGE',
    appDataPath('npm', 'node_modules', 'freebuff-mcp', 'package.json'),
  );
  let version = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) version = parsed.version.trim();
  } catch {
    version = null;
  }
  return {
    installed: fs.existsSync(bridge),
    bridge,
    packagePath,
    version,
  };
}

function npmInvocation(args) {
  const npmCliOverride = envPath('HARBOR_MCP_NPM_CLI', '');
  if (npmCliOverride) return { file: process.execPath, args: [npmCliOverride, ...args], shell: false };
  const bundled = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(bundled)) return { file: process.execPath, args: [bundled, ...args], shell: false };
  const npm = envPath('HARBOR_MCP_NPM', process.platform === 'win32' ? 'npm.cmd' : 'npm');
  return { file: npm, args, shell: process.platform === 'win32' };
}

function runNpm(args, timeoutMs) {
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

export async function ensureFreebuffMcp(options = {}) {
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
  const result = await runNpm(['install', '--global', spec], timeoutMs);
  const after = freebuffMcpStatus();
  if (after.installed) {
    return {
      ...after,
      ok: true,
      installed: true,
      alreadyInstalled: false,
    };
  }
  const detail = result.timedOut
    ? 'npm install timed out'
    : (result.error && result.error.message)
      || clean(result.stderr || result.stdout)
      || `npm exited with code ${result.code === null ? 'unknown' : result.code}`;
  return {
    ...after,
    ok: false,
    installed: false,
    alreadyInstalled: false,
    error: `Freebuff MCP bridge install failed: ${detail}`,
  };
}
