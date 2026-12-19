import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  estimateProviderUsageCost,
  estimateRowsCost,
  loadModelRateTable,
  resolveModelRate,
} from '../pricing.mjs';

test('pricing resolves DeepAI models and estimates provider costs from local rates', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'harbor-pricing-'));
  const file = path.join(dir, 'usage-model-rates.json');
  const rates = {
    fetchedAtMs: Date.UTC(2026, 11, 19),
    document: {
      'deepseek/deepseek-flash': {
        litellm_provider: 'deepseek',
        input_cost_per_token: 3e-7,
        output_cost_per_token: 1.2e-6,
        cache_read_input_token_cost: 6e-9,
      },
      'meta/muse-ember-1.0': {
        litellm_provider: 'meta',
        input_cost_per_token: 1e-7,
        output_cost_per_token: 5e-7,
        cache_read_input_token_cost: 4e-9,
      },
      'gpt-6-luna': {
        litellm_provider: 'openai',
        input_cost_per_token: 1e-7,
        output_cost_per_token: 5e-7,
        cache_read_input_token_cost: 1e-8,
      },
      'openai/gpt-6-luna': {
        litellm_provider: 'openai',
        input_cost_per_token: 1e-7,
        output_cost_per_token: 5e-7,
        cache_read_input_token_cost: 1e-8,
      },
      'dashscope/qwen3.8-flash': {
        litellm_provider: 'dashscope',
        input_cost_per_token: 1.5e-7,
        output_cost_per_token: 4.7e-7,
        cache_read_input_token_cost: 1.6e-8,
      },
      'claude-sonnet-5-5': {
        litellm_provider: 'anthropic',
        input_cost_per_token: 2e-6,
        output_cost_per_token: 1e-5,
        cache_read_input_token_cost: 1e-7,
        cache_creation_input_token_cost: 2.5e-6,
      },
    },
  };
  writeFileSync(file, JSON.stringify(rates), 'utf8');
  const previous = process.env.HARBOR_DEEPAI_RATES;
  process.env.HARBOR_DEEPAI_RATES = file;
  try {
    const table = loadModelRateTable();
    assert.ok(table);
    assert.equal(table.fetchedAt, '2026-12-19');
    assert.equal(resolveModelRate(table, 'deepseek-v4.1-flash').key, 'deepseek/deepseek-flash');
    assert.equal(resolveModelRate(table, 'deepseek-v4.1-flash-1214').key, 'deepseek/deepseek-flash');
    assert.equal(resolveModelRate(table, 'opencode/deepseek-v4.1-flash-free').key, 'deepseek/deepseek-flash');
    assert.equal(resolveModelRate(table, 'muse-ember').key, 'meta/muse-ember-1.0');
    assert.equal(resolveModelRate(table, 'qwen-3.8-flash').key, 'dashscope/qwen3.8-flash');

    const estimate = estimateRowsCost([
      {
        model: 'deepseek-v4.1-flash',
        tokens: { input: 1_000_000, output: 1_000_000, reasoning: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0 },
      },
    ], table);
    assert.equal(estimate.costUsd, 2.706);
    const qwenEstimate = estimateRowsCost([
      { model: 'qwen-3.8-flash', tokens: { input: 1_000_000, output: 1_000_000, reasoning: 0, cacheRead: 0, cacheWrite: 0 } },
    ], table);
    assert.equal(qwenEstimate.costUsd, 0.62);
    assert.equal(qwenEstimate.complete, true);

    const claudeBasis = estimateRowsCost([
      {
        model: 'deepseek-v4.1-flash',
        tokens: { input: 1_000_000, output: 1_000_000, reasoning: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0 },
      },
    ], table, {
      rateKey: 'claude-sonnet-5-5',
      source: 'Estimated at Claude Code API list prices (Claude Sonnet 5.5)',
    });
    assert.equal(claudeBasis.costUsd, 22.1);
    assert.equal(claudeBasis.complete, true);
    assert.deepEqual(claudeBasis.pricedModels.map((row) => row.rateKey), ['claude-sonnet-5-5']);
    assert.equal(claudeBasis.source, 'Estimated at Claude Code API list prices (Claude Sonnet 5.5) (2026-12-19)');
    const unknownAtClaude = estimateRowsCost([
      { model: 'mystery-model', tokens: { input: 1_000_000 } },
    ], table, { rateKey: 'claude-sonnet-5-5' });
    assert.equal(unknownAtClaude.costUsd, 2);
    assert.equal(unknownAtClaude.complete, true);
    assert.equal(estimate.complete, true);
    assert.deepEqual(estimate.pricedModels.map((row) => row.rateKey), ['deepseek/deepseek-flash']);

    const providerEstimate = estimateProviderUsageCost({
      models: [],
      sessions: [
        { model: 'openai/gpt-6-luna', tokens: { input: 1_000_000, output: 500_000 } },
      ],
    }, table);
    assert.equal(providerEstimate.costUsd, 0.35);
    assert.equal(providerEstimate.complete, true);

    const partial = estimateRowsCost([
      { model: 'deepseek-v4.1-flash', tokens: { input: 1_000_000 } },
      { model: 'unknown-model', tokens: { input: 1_000_000 } },
    ], table);
    assert.equal(partial.complete, false);
    assert.deepEqual(partial.unpricedModels, ['unknown-model']);
  } finally {
    if (previous === undefined) delete process.env.HARBOR_DEEPAI_RATES;
    else process.env.HARBOR_DEEPAI_RATES = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pricing handles a missing rate table safely', () => {
  const previous = process.env.HARBOR_DEEPAI_RATES;
  process.env.HARBOR_DEEPAI_RATES = path.join(tmpdir(), 'harbor-missing-rates-file.json');
  try {
    const table = loadModelRateTable();
    assert.equal(table, null);
    assert.equal(resolveModelRate(table, 'deepseek-v4.1-flash'), null);
    assert.equal(estimateRowsCost([{ model: 'deepseek-v4.1-flash', tokens: { input: 10 } }], table), null);
  } finally {
    if (previous === undefined) delete process.env.HARBOR_DEEPAI_RATES;
    else process.env.HARBOR_DEEPAI_RATES = previous;
  }
});
