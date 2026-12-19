// setup.mjs - optional Windows "start with Windows" helper for first-run setup.
// The registry entry lives in HKLM, so changing it needs administrator rights.
// windows-startup.ps1 asks for elevation through UAC and returns one JSON line.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STARTUP_SCRIPT = path.join(ROOT, 'scripts', 'windows-startup.ps1');
const STARTUP_LAUNCHER = path.join(ROOT, 'scripts', 'start-hidden.vbs');
const STATUS_TIMEOUT_MS = 15000;
const CHANGE_TIMEOUT_MS = 180000;

function lastJsonLine(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index]);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Keep looking for the JSON result line.
    }
  }
  return null;
}

function runStartupScript(args, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy', 'Bypass',
      '-File', STARTUP_SCRIPT,
      ...args,
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* Already gone. */ }
      finish({ ok: false, enabled: false, error: 'The Windows startup helper timed out.' });
    }, timeoutMs);
    if (timer.unref) timer.unref();
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => {
      finish({ ok: false, enabled: false, error: error && error.message ? error.message : 'Could not run PowerShell.' });
    });
    child.on('close', (code) => {
      const parsed = lastJsonLine(stdout);
      if (parsed) {
        finish({
          ok: parsed.ok === true,
          enabled: parsed.enabled === true,
          message: typeof parsed.message === 'string' ? parsed.message : '',
          error: typeof parsed.error === 'string' ? parsed.error : '',
        });
        return;
      }
      const detail = String(stderr || stdout || '').trim().split(/\r?\n/).slice(-1)[0] || '';
      finish({
        ok: false,
        enabled: false,
        error: detail || `Windows startup helper exited with code ${code}.`,
      });
    });
  });
}

export function windowsStartupSupported() {
  return process.platform === 'win32' && existsSync(STARTUP_SCRIPT) && existsSync(STARTUP_LAUNCHER);
}

export async function getWindowsStartupStatus() {
  if (!windowsStartupSupported()) {
    return { supported: false, enabled: false, message: '' };
  }
  const result = await runStartupScript(['-Status'], STATUS_TIMEOUT_MS);
  return {
    supported: true,
    available: result.ok === true,
    enabled: result.ok === true && result.enabled === true,
    message: result.message || '',
    ...(result.ok ? {} : { error: result.error || 'Could not read the Windows startup setting.' }),
  };
}

export async function setWindowsStartup(enabled) {
  if (!windowsStartupSupported()) {
    return {
      ok: false,
      supported: false,
      enabled: false,
      error: 'Start with Windows is available on Windows only.',
    };
  }
  const result = await runStartupScript([enabled ? '-Enable' : '-Disable', '-Elevate'], CHANGE_TIMEOUT_MS);
  let status = { enabled: false };
  try { status = await getWindowsStartupStatus(); } catch { /* Report the change result below. */ }
  return {
    ok: result.ok === true,
    supported: true,
    enabled: status.enabled === true,
    message: result.message || '',
    error: result.error || (result.ok ? '' : 'Windows startup was not changed.'),
  };
}
