#!/usr/bin/env node
// Checks that background polls keep an unchanged view in place and rebuild
// changed views quietly, without entrance animations or a delayed scroll jump.
// Run: node tests/refresh-stability.test.mjs
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const readPublic = (name) => {
  const file = join(PUBLIC, name);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};
const app = readPublic('app.js');
const css = readPublic('ui-refresh.css');

function functionBlock(source, name) {
  const match = source.match(new RegExp(`function\\s+${name}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\}`));
  assert.ok(match, `app.js must define ${name}()`);
  return match[1];
}

function loadSignatureHelpers() {
  const start = app.indexOf('const LIVE_AGENT_STATUSES = new Set(');
  const endMarker = 'function currentViewSignature() {';
  const marker = app.indexOf(endMarker, start);
  assert.ok(start >= 0 && marker > start, 'app.js must define its refresh signature helpers');
  const end = app.indexOf('\n  }', marker);
  assert.ok(end > marker, 'currentViewSignature() must be a complete function');
  const source = app.slice(start, end + 4) + '\n  globalThis.__signature = currentViewSignature;';
  const sandbox = {
    app: { section: 'usage', data: null },
    isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'public/app.js#refresh-signature' });
  return { signature: sandbox.__signature, state: sandbox.app };
}

test('background polls skip the view rebuild when only timestamps and live chatter change', () => {
  const { signature, state } = loadSignatureHelpers();
  const base = {
    generatedAt: '2026-12-18T20:00:00.000Z',
    usageSeries: { generatedAt: '2026-12-18T19:59:00.000Z', providers: {} },
    providers: [{ id: 'freebuff', tokens: { total: 100 }, sessions: [{ id: 's1', updatedAt: '2026-12-18T19:00:00.000Z' }] }],
    agents: [{
      id: 'a1', provider: 'deepai', status: 'running', model: 'deepseek',
      updatedAt: '2026-12-18T19:59:00.000Z',
      lastMessageAt: '2026-12-18T19:59:00.000Z',
      lastMessage: 'Checking files',
      activity: { type: 'tool', title: 'Read', detail: 'server.mjs', at: '2026-12-18T19:59:00.000Z' },
      changedFiles: ['server.mjs'],
    }],
    connections: [{ id: 'freebuff', status: 'connected', checkedAt: '2026-12-18T19:00:00.000Z' }],
  };
  state.section = 'usage';
  state.data = base;
  const first = signature();

  const polled = {
    ...base,
    generatedAt: '2026-12-18T20:01:00.000Z',
    usageSeries: { generatedAt: '2026-12-18T20:01:00.000Z', providers: {} },
    agents: [{
      ...base.agents[0],
      updatedAt: '2026-12-18T20:01:00.000Z',
      lastMessageAt: '2026-12-18T20:01:00.000Z',
      lastMessage: 'Checking files and tests',
      activity: { type: 'tool', title: 'Bash', detail: 'node --test', at: '2026-12-18T20:01:00.000Z' },
      changedFiles: ['server.mjs', 'tests/ui-features.test.mjs'],
    }],
  };
  state.data = polled;
  assert.equal(signature(), first, 'generatedAt and live agent fields must not trigger a view rebuild');

  state.data = { ...polled, providers: [{ id: 'freebuff', tokens: { total: 101 }, sessions: base.providers[0].sessions }] };
  assert.notEqual(signature(), first, 'a token total change must trigger a rebuild');

  state.data = { ...polled, agents: [{ ...polled.agents[0], status: 'completed' }] };
  assert.notEqual(signature(), first, 'an agent status change must trigger a rebuild');

  state.data = { ...polled, agents: [{ ...polled.agents[0], lastMessage: '' }] };
  assert.notEqual(signature(), first, 'a last message appearing or disappearing must trigger a rebuild');

  state.data = { ...polled, agents: [{ ...polled.agents[0], activity: null }] };
  assert.notEqual(signature(), first, 'tool activity appearing or disappearing must trigger a rebuild');

  state.data = { ...polled, agents: [{ ...polled.agents[0], updatedAt: null }] };
  assert.notEqual(signature(), first, 'an agent timestamp appearing or disappearing must trigger a rebuild');

  state.data = { ...polled, agents: [{ ...polled.agents[0], status: 'completed' }] };
  const completed = signature();
  state.data = { ...polled, agents: [{ ...polled.agents[0], status: 'completed', lastMessage: 'Completed reply changed' }] };
  assert.notEqual(signature(), completed, 'completed agent message changes must trigger a rebuild');
  state.data = { ...polled, agents: [{ ...polled.agents[0], status: 'completed', updatedAt: '2026-12-18T20:02:00.000Z' }] };
  assert.notEqual(signature(), completed, 'completed agent timestamp changes must trigger a rebuild');

  state.data = polled;
  state.section = 'overview';
  assert.notEqual(signature(), first, 'switching sections must produce a different signature');
});

test('changed data on a poll or Refresh rebuilds quietly and restores scroll synchronously', () => {
  const load = functionBlock(app, 'loadState');
  assert.match(load, /const\s+sameView\s*=\s*Boolean\(app\.data\)\s*&&\s*currentViewSignature\(\)\s*===\s*app\.renderedSignature/, 'loadState must compare the rendered signature');
  assert.match(load, /const\s+keepContent\s*=\s*Boolean\(app\.data\)\s*&&\s*\(sameView\s*\|\|/, 'an unchanged signature must keep the current content even on a forced refresh');
  assert.match(load, /typing \|\| \(silent && chatHomeReady\)/, 'existing typing and Chat home guards must remain');

  assert.match(load, /const\s+hadData\s*=\s*Boolean\(app\.data\)/, 'loadState must remember whether a previous view existed');
  assert.match(load, /renderAll\(\{\s*preserveScroll:\s*hadData\s*\}\)/, 'the first data load must animate while later refreshes preserve scroll');

  const renderAll = functionBlock(app, 'renderAll');
  assert.match(renderAll, /renderContent\(\{\s*quiet:\s*preserve\s*\}\)/, 'renderAll must pass preserveScroll as the quiet flag');
  assert.match(renderAll, /window\.scrollTo\(scrollX,\s*scroll\)/, 'renderAll must restore scroll synchronously');
  assert.doesNotMatch(renderAll, /requestAnimationFrame/, 'scroll restore must not wait for a later frame');
  assert.match(renderAll, /captureTokenDayState\s*\(/, 'Dashboard open day rows must still be captured');
  assert.match(renderAll, /restoreTokenDayState\s*\(/, 'Dashboard open day rows must still be restored');

  const content = functionBlock(app, 'renderContent');
  assert.match(content, /app\.renderedSignature\s*=\s*currentViewSignature\(\)/, 'renderContent must record the rendered signature');
  assert.match(content, /rendered\s*===\s*false\)\s*app\.renderedSignature\s*=\s*""/, 'a failed view render must clear the recorded signature');
  const view = functionBlock(app, 'renderContentView');
  assert.match(view, /is-stable/, 'quiet views must get the is-stable class');
  assert.match(view, /app\.quietRender\s*=\s*quiet/, 'view builders must know a quiet render is in progress');
  assert.match(view, /app\.quietRender\s*=\s*false/, 'the quiet render flag must reset after building');
  assert.match(view, /renderedOk\s*=\s*false/, 'a failed view builder must report failure');
  assert.match(app, /app\.usageChartKey\s*!==\s*animationKey\s*&&\s*!quiet/, 'quiet rebuilds must not replay the usage bar animation');
});

test('relative agent times stay fresh without rebuilding the view', () => {
  const row = functionBlock(app, 'createAgentRow');
  assert.match(row, /data-live-agent-time",\s*"row"/, 'agent rows must mark their relative time label');
  const card = functionBlock(app, 'createAgentCard');
  assert.match(card, /data-live-agent-time",\s*"card"/, 'agent cards must mark their relative time label');
  const update = functionBlock(app, 'updateLiveDom');
  assert.match(update, /updateLiveTimeDom\s*\(/, 'live DOM updates must refresh relative times');
  const time = functionBlock(app, 'updateLiveTimeDom');
  assert.match(time, /data-live-agent-time/, 'time updater must find marked labels');
  assert.match(time, /formatRelative\s*\(/, 'time updater must recompute relative labels');
  const live = functionBlock(app, 'fetchLive');
  assert.match(live, /else\s*\{\s*updateLiveTimeDom\(\);\s*\}/, 'live polling must refresh relative times even when the live signature is unchanged');
});

test('quiet views disable entrance animations in CSS', () => {
  assert.match(css, /\.view\.is-stable\s*,[\s\S]*?\.view\.is-stable \.agent-card[\s\S]*?\.view\.is-stable \.usage-bar[\s\S]*?animation:\s*none\s*!important/, 'stable views must not run entrance animations');
  assert.match(css, /\.view\.is-stable \.usage-trend-line/, 'stable usage trend lines must not animate');
  assert.match(css, /\.view\.is-stable \.theos-bar-fill/, 'stable limit bars must not animate');
});
