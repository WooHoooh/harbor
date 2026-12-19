#!/usr/bin/env bun
// Reads the local Freebuff CLI sign-in and fetches the Freebuff account usage
// summary. Prints exactly one sanitized JSON line. The token is never printed,
// logged or written anywhere.

import fs from 'node:fs';
import path from 'node:path';
import { homePath } from '../paths.mjs';

const DEFAULT_MANICODE_DIR = homePath('.config', 'manicode');
const USAGE_URL = 'https://www.codebuff.com/api/v1/freebuff/usage-summary';
const TIMEOUT_MS = 12000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function num(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function text(value) {
  return typeof value === 'string' ? value : null;
}

function dateKey(value) {
  return typeof value === 'string' && DATE_KEY_RE.test(value) ? value : null;
}

function manicodeDir() {
  const override = typeof process.env.HARBOR_MANICODE_DIR === 'string'
    ? process.env.HARBOR_MANICODE_DIR.trim()
    : '';
  return path.resolve(override || DEFAULT_MANICODE_DIR);
}

function tokenNameForms(credentialsPath) {
  const absolute = path.resolve(credentialsPath);
  const forms = process.platform === 'win32'
    ? [
      absolute.replaceAll('/', '\\'),
      absolute,
      absolute.replaceAll('\\', '/'),
    ]
    : [absolute];
  return [...new Set(forms)];
}

function plaintextToken(credentials) {
  const direct = credentials && typeof credentials === 'object' ? credentials.default?.authToken : null;
  return typeof direct === 'string' && direct.trim() ? direct.trim() : null;
}

async function readToken(credentialsPath, credentials) {
  const direct = plaintextToken(credentials);
  if (direct) return direct;

  if (typeof Bun === 'undefined' || !Bun.secrets || typeof Bun.secrets.get !== 'function') {
    throw new Error('bun runtime required');
  }

  for (const name of tokenNameForms(credentialsPath)) {
    let value = null;
    try {
      value = await Bun.secrets.get({ service: 'freebuff-cli', name });
    } catch {
      value = null;
    }
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  throw new Error('no token in credentials');
}

function sanitizeStreak(streak) {
  const source = streak && typeof streak === 'object' ? streak : {};
  return {
    current: num(source.current),
    longest: num(source.longest),
    todayUsed: source.todayUsed === true,
  };
}

function sanitizeRecent(recent) {
  const source = recent && typeof recent === 'object' ? recent : {};
  return {
    days: num(source.days),
    messages: num(source.messages),
    inputTokens: num(source.inputTokens),
    cacheReadTokens: num(source.cacheReadTokens),
    outputTokens: num(source.outputTokens),
    totalTokens: num(source.totalTokens),
  };
}

function sanitizePeakDay(peakDay) {
  const source = peakDay && typeof peakDay === 'object' ? peakDay : {};
  return {
    date: dateKey(source.date),
    tokens: num(source.tokens),
  };
}

function sanitizeLifetimeDays(days) {
  if (!Array.isArray(days)) return [];
  return days
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({ date: dateKey(entry.date), tokens: num(entry.tokens) }))
    .filter((entry) => entry.date)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 2000);
}

function sanitizeLifetime(lifetime, allTimeActiveDays) {
  const source = lifetime && typeof lifetime === 'object' ? lifetime : {};
  // The live API returns lifetime.days as an array of daily buckets. The
  // contract keeps the active-day count in lifetime.days (a number) and exposes
  // the daily token buckets separately in lifetime.daily for the usage chart.
  let days = 0;
  if (typeof source.days === 'number') days = num(source.days);
  else if (Array.isArray(source.days)) days = source.days.length;
  else days = num(allTimeActiveDays);

  return {
    totalTokens: num(source.totalTokens),
    inputTokens: num(source.inputTokens),
    outputTokens: num(source.outputTokens),
    costUsd: num(source.costUsd),
    peakDay: sanitizePeakDay(source.peakDay),
    firstDate: dateKey(source.firstDate),
    days,
    daily: sanitizeLifetimeDays(source.days),
  };
}

function sanitizeSessions(models) {
  if (!Array.isArray(models)) return [];
  return models
    .filter((entry) => entry && typeof entry === 'object')
    .slice(0, 200)
    .map((entry) => ({
      model: text(entry.model),
      sessions: num(entry.sessions),
      units: num(entry.units),
    }));
}

function sanitize(payload) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const activeDates = Array.isArray(source.activeDates)
    ? source.activeDates.filter((value) => dateKey(value)).slice(0, 1000)
    : [];
  const allTimeActiveDays = num(source.allTimeActiveDays);
  return {
    ok: true,
    fetchedAt: new Date().toISOString(),
    timeZone: text(source.timeZone),
    todayDateKey: dateKey(source.todayDateKey),
    windowDays: num(source.windowDays),
    allTimeActiveDays,
    streak: sanitizeStreak(source.streak),
    activeDates,
    recent: sanitizeRecent(source.recent),
    lifetime: sanitizeLifetime(source.lifetime, allTimeActiveDays),
    sessionsByModel: sanitizeSessions(source.sessionsByModel),
  };
}

function safeError(error) {
  const name = error && typeof error.name === 'string' ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return 'request timed out';
  if (error instanceof SyntaxError) return 'invalid JSON response';
  const message = error && typeof error.message === 'string' ? error.message : '';
  if (/ENOENT|not found/i.test(message)) return 'credentials not found';
  if (/EACCES|EPERM/i.test(message)) return 'credentials unreadable';
  if (/bun runtime required/.test(message)) return 'bun runtime required';
  if (/no token in credentials/.test(message)) return 'no token in credentials';
  if (/response too large/i.test(message)) return 'response too large';
  if (error instanceof TypeError) return 'network error';
  return 'usage request failed';
}

async function fetchUsage(token) {
  const response = await fetch(USAGE_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) throw new Error(`http status ${response.status}`);

  const body = await response.text();
  if (body.length > MAX_RESPONSE_BYTES) throw new Error('response too large');
  return JSON.parse(body);
}

async function main() {
  const credentialsPath = path.join(manicodeDir(), 'credentials.json');
  let credentials;
  try {
    credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error && error.code === 'ENOENT') return { ok: false, error: 'credentials not found' };
    if (error && (error.code === 'EACCES' || error.code === 'EPERM')) return { ok: false, error: 'credentials unreadable' };
    return { ok: false, error: 'credentials unreadable' };
  }

  const token = await readToken(credentialsPath, credentials);
  const payload = await fetchUsage(token);
  return sanitize(payload);
}

let output;
try {
  output = await main();
} catch (error) {
  output = { ok: false, error: safeError(error) };
}

process.stdout.write(`${JSON.stringify(output)}\n`);
process.exit(0);
