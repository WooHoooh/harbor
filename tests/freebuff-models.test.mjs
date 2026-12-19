// Tests for Freebuff model/effort validation in conversations.mjs. Pure logic
// only: no bridge process is spawned, no chat is created, and no real
// registry/chat data is read or written.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getCatalog } from '../catalog.mjs';
import { freebuffModelName, resolveFreebuffEffort, resolveFreebuffModel } from '../conversations.mjs';

const FREEBUFF_MODELS = getCatalog({ detected: [], include: ['freebuff'] }).models
  .filter((model) => model.provider === 'freebuff');

function catalogModel(id) {
  return FREEBUFF_MODELS.find((model) => model.id === id) || null;
}

// The catalog mirrors the live Freebuff CLI catalog: every model carries a
// runtime key, a display name, and the efforts the CLI actually accepts.
test('catalog publishes the current Freebuff model list with runtime keys', () => {
  assert.equal(FREEBUFF_MODELS.length, 14, `expected 14 Freebuff models, got ${FREEBUFF_MODELS.length}`);
  const keys = new Set();
  for (const model of FREEBUFF_MODELS) {
    assert.match(model.id, /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/, `unsafe catalog id ${model.id}`);
    assert.ok(model.id.includes('/'), `${model.id} should be provider-prefixed`);
    assert.ok(typeof model.name === 'string' && model.name.trim(), `${model.id} needs a display name`);
    assert.match(model.key || '', /^m-[a-f0-9]{10}$/, `${model.id} needs a runtime catalog key`);
    assert.equal(keys.has(model.key), false, `${model.key} must be unique`);
    keys.add(model.key);
    assert.ok(Array.isArray(model.efforts) && model.efforts.length, `${model.id} needs at least one effort`);
    assert.ok(model.efforts.includes(model.defaultEffort), `${model.id} default effort must be a published effort`);
  }
});

test('resolveFreebuffModel accepts real catalog ids', () => {
  for (const id of ['deepseek/deepseek-v4-flash-fast', 'openai/gpt-6-luna', 'anthropic/claude-haiku-5.5', 'upstage/solar-pro4']) {
    const resolved = resolveFreebuffModel(id);
    assert.equal(resolved.ok, true, `${id}: ${resolved.error}`);
    assert.equal(resolved.model.id, id);
    assert.equal(resolved.model.provider, 'freebuff');
    assert.ok(resolved.model.key);
  }
});

test('resolveFreebuffModel normalizes case and exact display names', () => {
  const upper = resolveFreebuffModel('ANTHROPIC/CLAUDE-HAIKU-5.5');
  assert.equal(upper.ok, true, upper.error);
  assert.equal(upper.model.id, 'anthropic/claude-haiku-5.5');

  const byName = resolveFreebuffModel('Claude Haiku 5.5 · 100k context');
  assert.equal(byName.ok, true, byName.error);
  assert.equal(byName.model.id, 'anthropic/claude-haiku-5.5');
});

test('resolveFreebuffModel rejects unknown and unsafe ids without guessing', () => {
  const unknown = resolveFreebuffModel('deepseek/deepseek-v9-not-real');
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /not a Freebuff model/);
  assert.match(unknown.error, /catalog ids/);

  for (const bad of ['', '   ', 'has space/model', 'model;rm -rf', 'x'.repeat(200), null, 42]) {
    const resolved = resolveFreebuffModel(bad);
    assert.equal(resolved.ok, false, `expected rejection for ${JSON.stringify(bad)}`);
    assert.ok(resolved.error.length > 0);
  }
});

test('resolveFreebuffEffort enforces each model effort list', () => {
  const flash = catalogModel('deepseek/deepseek-v4-flash-fast');
  assert.deepEqual(flash.efforts, ['minimal', 'low', 'high', 'max']);
  assert.equal(flash.defaultEffort, 'low');

  const ok = resolveFreebuffEffort(flash, 'max');
  assert.deepEqual(ok, { ok: true, effort: 'max' });

  const bad = resolveFreebuffEffort(flash, 'ultra');
  assert.equal(bad.ok, false);
  assert.match(bad.error, /minimal, low, high, max/);
  assert.match(bad.error, /ultra/);

  // No effort means the catalog default, never an invented level.
  const fallback = resolveFreebuffEffort(flash, '');
  assert.deepEqual(fallback, { ok: true, effort: 'low' });
});

test('resolveFreebuffEffort respects model effort lists and fixed efforts', () => {
  const luna = catalogModel('openai/gpt-6-luna');
  assert.deepEqual(luna.efforts, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(resolveFreebuffEffort(luna, 'xhigh').ok, true);
  assert.equal(resolveFreebuffEffort(luna, 'max').ok, false);

  // Fixed-effort models publish one level and ignore the requested level.
  const solar = catalogModel('upstage/solar-mini4');
  assert.equal(solar.fixedEffort, true);
  assert.deepEqual(resolveFreebuffEffort(solar, ''), { ok: true, effort: 'high' });
  assert.deepEqual(resolveFreebuffEffort(solar, 'low'), { ok: true, effort: 'high' });

  const efficient = catalogModel('deepseek/deepseek-v4.1-flash-efficient');
  assert.equal(efficient.fixedEffort, true);
  assert.deepEqual(resolveFreebuffEffort(efficient, 'max'), { ok: true, effort: 'low' });
});

test('resolveFreebuffEffort requires a real model row', () => {
  for (const model of [null, undefined, {}, { id: '' }, 'deepseek/deepseek-v4-flash']) {
    const resolved = resolveFreebuffEffort(model, 'high');
    assert.equal(resolved.ok, false, `expected rejection for ${JSON.stringify(model)}`);
    assert.match(resolved.error, /model/);
  }
});

test('freebuffModelName prefers catalog names and always returns a label', () => {
  assert.equal(freebuffModelName('anthropic/claude-haiku-5.5'), 'Claude Haiku 5.5 · 100k context');
  assert.equal(freebuffModelName('openai/gpt-6-luna'), 'GPT-6 Luna');
  assert.equal(freebuffModelName('deepseek/deepseek-v4-flash'), 'DeepSeek V4.1 Flash');
  assert.equal(freebuffModelName('upstage/solar-mini4'), 'Solar Mini 4.5');
  // Case-insensitive lookup still resolves the catalog row.
  assert.equal(freebuffModelName('DEEPSEEK/DEEPSEEK-V4-FLASH-FAST'), 'DeepSeek V4.1 Flash Fast');
  // Unknown but well-formed ids degrade to a readable tail instead of a blank.
  assert.equal(freebuffModelName('vendor/unknown-model-9'), 'Unknown Model 9');
  assert.equal(freebuffModelName(''), '');
});
