#!/usr/bin/env bun
// Reads the Freebuff CLI sign-in token for Harbor's isolated Freebuff sessions.
// The token is printed once as JSON to stdout and is never logged. The "delete"
// mode removes a temporary keychain entry after a session finishes.

import fs from 'node:fs';
import path from 'node:path';
import { homePath } from '../paths.mjs';

const DEFAULT_MANICODE_DIR = homePath('.config', 'manicode');

function manicodeDir() {
  const override = typeof process.env.HARBOR_MANICODE_DIR === 'string'
    ? process.env.HARBOR_MANICODE_DIR.trim()
    : '';
  return path.resolve(override || DEFAULT_MANICODE_DIR);
}

function tokenNameForms(credentialsPath) {
  const absolute = path.resolve(credentialsPath);
  const forms = process.platform === 'win32'
    ? [absolute.replaceAll('/', '\\'), absolute, absolute.replaceAll('\\', '/')]
    : [absolute];
  return [...new Set(forms)];
}

async function deleteSecret(name) {
  if (!name || typeof Bun === 'undefined' || !Bun.secrets || typeof Bun.secrets.delete !== 'function') {
    return { ok: false, error: 'keychain unavailable' };
  }
  try {
    await Bun.secrets.delete({ service: 'freebuff-cli', name });
    return { ok: true };
  } catch {
    return { ok: false, error: 'delete failed' };
  }
}

async function getToken() {
  const credentialsPath = path.join(manicodeDir(), 'credentials.json');
  let credentials = null;
  try {
    credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: 'credentials not found' };
  }
  const direct = credentials && typeof credentials === 'object' ? credentials.default?.authToken : null;
  if (typeof direct === 'string' && direct.trim()) return { ok: true, token: direct.trim() };
  if (typeof Bun === 'undefined' || !Bun.secrets || typeof Bun.secrets.get !== 'function') {
    return { ok: false, error: 'bun runtime required' };
  }
  for (const name of tokenNameForms(credentialsPath)) {
    try {
      const value = await Bun.secrets.get({ service: 'freebuff-cli', name });
      if (typeof value === 'string' && value.trim()) return { ok: true, token: value.trim() };
    } catch { /* try the next path form */ }
  }
  return { ok: false, error: 'no token in credentials' };
}

let output;
try {
  if (process.argv[2] === 'delete') {
    output = await deleteSecret(process.env.HARBOR_FREEBUFF_KEYCHAIN_NAME || '');
  } else {
    output = await getToken();
  }
} catch {
  output = { ok: false, error: 'token lookup failed' };
}
process.stdout.write(`${JSON.stringify(output)}\n`);
process.exit(0);
