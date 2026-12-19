// Read the real DeepAI Theos balance from the local DeepAI Code account.
// The desktop app seals deepai-account.bin (DAS1: AES-256-GCM with a fixed app
// key) or stores plain JSON. The API key stays in memory and is never logged.
import { createDecipheriv, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envPath, homePath } from '../paths.mjs';

const ACCOUNT_PATHS = [
  envPath(
    'HARBOR_DEEPAI_ACCOUNT',
    homePath('.deepai-code', 'userdata', 'secrets', 'deepai-account.bin'),
  ),
  envPath(
    'HARBOR_DEEPAI_ACCOUNT_MANAGED',
    homePath('.deepai-code', 'userdata', 'secrets', 'deepai-account-user-managed.bin'),
  ),
];
const THEOS_URL = 'https://api.deepai.org/deepai_code/theos';
const LANE = '10';
const CACHE_MS = 30_000;
const DATA_DIR = process.env.HARBOR_DATA_DIR
  ? path.resolve(process.env.HARBOR_DATA_DIR)
  : fileURLToPath(new URL('../data/', import.meta.url));
const CACHE_PATH = path.join(DATA_DIR, 'theos-cache.json');
let memoryCache = null;

async function readDiskCache() {
  try {
    const saved = JSON.parse(await readFile(CACHE_PATH, 'utf8'));
    if (saved && saved.value && saved.value.available === true) return saved;
  } catch {
    // No cache yet, or the cache is unreadable. Fall through to the API.
  }
  return null;
}

async function writeDiskCache(value) {
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(CACHE_PATH, `${JSON.stringify({ savedAt: new Date().toISOString(), value }, null, 2)}\n`, 'utf8');
  } catch {
    // The cache is best effort; a live response is still returned.
  }
}

function openAccount(bytes) {
  const tag = bytes.subarray(0, 4).toString('latin1');
  if (tag === 'DAS1') {
    const key = createHash('sha256').update('deepai-code saved secret v1').digest();
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(4, 16));
    decipher.setAuthTag(bytes.subarray(16, 32));
    const plain = Buffer.concat([decipher.update(bytes.subarray(32)), decipher.final()]);
    const inner = plain.subarray(0, 4).toString('latin1');
    if (inner === 'DAS2' || inner === 'DAS3') return null; // OS keychain sealed
    return JSON.parse(plain.toString('utf8'));
  }
  if (tag === 'DAS2' || tag === 'DAS3') return null;
  return JSON.parse(bytes.toString('utf8'));
}

async function readAccount() {
  for (const file of ACCOUNT_PATHS) {
    try {
      const account = openAccount(await readFile(file));
      if (account && typeof account.apiKey === 'string' && account.apiKey.trim()) {
        return { apiKey: account.apiKey.trim(), username: account.username || null, isPro: Boolean(account.isPro), source: file };
      }
    } catch (error) {
      if (error && error.code === 'ENOENT') continue;
      if (file.endsWith('user-managed.bin')) continue;
    }
  }
  return null;
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export async function collectTheos(options = {}) {
  const now = Date.now();
  const cacheMs = Number.isFinite(options.cacheMs) ? options.cacheMs : CACHE_MS;
  if (!options.force && memoryCache && now - memoryCache.at < cacheMs) return memoryCache.value;

  const account = await readAccount();
  if (!account) {
    return { available: false, error: 'DeepAI account credentials were not found on this machine.' };
  }

  let lastError = null;
  for (const lane of [LANE, '6', '4']) {
    try {
      const response = await fetch(THEOS_URL, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'DeepAI-Code/0.3.60',
          'Api-Key': account.apiKey,
          'X-DeepAI-Code-Theos': lane,
        },
        signal: AbortSignal.timeout(9000),
      });
      if (!response.ok) {
        lastError = `DeepAI Theos returned HTTP ${response.status}`;
        continue;
      }
      const payload = await response.json();
      const balance = toNumber(payload.balance);
      const granted = toNumber(payload.granted);
      const purchased = toNumber(payload.purchased);
      const banking = payload.banking && typeof payload.banking === 'object' ? payload.banking : null;
      const refreshAt = typeof payload.refresh_at === 'string' && !Number.isNaN(Date.parse(payload.refresh_at)) ? payload.refresh_at : null;
      const percentRaw = granted > 0 ? (balance / granted) * 100 : 0;
      const value = {
        available: true,
        source: 'DeepAI /deepai_code/theos',
        account: account.username,
        isPro: account.isPro,
        enabled: payload.enabled !== false,
        balance,
        purchased,
        granted,
        dailyAllowance: granted,
        remainingPercent: Math.max(0, Math.min(100, Math.round(percentRaw))),
        percentRaw: Math.round(percentRaw * 10) / 10,
        refreshAt,
        bankedTheos: banking ? toNumber(banking.theos) : null,
        bankedCents: banking ? toNumber(banking.cents) : null,
        laneVersion: payload.lane_version ?? null,
        unlimitedUsage: true,
        fetchedAt: new Date().toISOString(),
        checkoutUrl: 'https://deepai.org/account',
      };
      memoryCache = { at: now, value };
      await writeDiskCache(value);
      return value;
    } catch (error) {
      lastError = error && error.name === 'TimeoutError' ? 'DeepAI Theos request timed out' : (error && error.message) || 'DeepAI Theos request failed';
    }
  }
  const cached = await readDiskCache();
  if (cached) {
    const value = { ...cached.value, stale: true, fetchedAt: cached.value.fetchedAt || cached.savedAt, lastAttemptAt: new Date().toISOString(), error: lastError || 'DeepAI Theos request failed' };
    memoryCache = { at: now, value };
    return value;
  }
  return { available: false, error: lastError || 'DeepAI Theos request failed' };
}
