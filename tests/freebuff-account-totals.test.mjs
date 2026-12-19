import test from "node:test";
import assert from "node:assert/strict";
import { combineAccountUsage } from "../collectors/freebuff.mjs";

function localResult() {
  return {
    tokens: {
      input: 33017462,
      output: 22015,
      reasoning: 0,
      cacheRead: 1782784,
      cacheWrite: 0,
      total: 34822261,
    },
    estimatedInputTokens: 32988162,
    usageScope: "exact-summary-calls-plus-estimated-step-input",
    usageBreakdown: { estimatedAgentSteps: { steps: 2, promptTokens: 32988162, includedIn: "tokens.input" } },
    sessions: [{ id: "a" }, { id: "b" }],
    notes: [],
  };
}

test("combineAccountUsage puts Desktop, CLI and web lifetime totals into provider totals", () => {
  const result = localResult();
  const usage = {
    lifetime: {
      totalTokens: 2530275783,
      inputTokens: 2510369497,
      outputTokens: 19906286,
      days: 25,
      daily: [
        { date: "2026-12-18", tokens: 3718491 },
        { date: "2026-11-03", tokens: 50729 },
        { date: "2026-12-17", tokens: 357848152 },
        { date: "bad-date", tokens: 500 },
        { date: "2026-12-16", tokens: 0 },
      ],
    },
  };

  assert.equal(combineAccountUsage(result, usage), true);
  assert.deepEqual(result.tokens, {
    input: 2510369497,
    output: 19906286,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 2530275783,
  });
  assert.equal(result.estimatedInputTokens, 0);
  assert.equal(result.usageScope, "account-lifetime-desktop-cli-web");
  assert.equal(result.usageBreakdown.estimatedAgentSteps.includedIn, "localCliTokens");
  assert.equal(result.tokens.input + result.tokens.output, result.tokens.total);
  assert.equal(result.sessions.length, 2);
  assert.deepEqual(result.usageSeries, {
    granularity: "day",
    source: "Freebuff account daily totals (Desktop, CLI and web); hourly split from local CLI sessions",
    buckets: [
      { date: "2026-11-03", tokens: 50729 },
      { date: "2026-12-17", tokens: 357848152 },
      { date: "2026-12-18", tokens: 3718491 },
    ],
  });
});

test("combineAccountUsage keeps local CLI totals when the account lifetime is empty", () => {
  const result = localResult();
  const before = structuredClone(result.tokens);

  assert.equal(combineAccountUsage(result, { lifetime: { totalTokens: 0, daily: [{ date: "2026-12-18", tokens: 10 }] } }), false);
  assert.deepEqual(result.tokens, before);
  assert.equal(result.estimatedInputTokens, 32988162);
  assert.equal(result.usageSeries, undefined);
});

test("combineAccountUsage derives and clamps input when lifetime fields are incomplete", () => {
  const derived = { tokens: { total: 1 } };
  assert.equal(combineAccountUsage(derived, { lifetime: { totalTokens: 1000, outputTokens: 200 } }), true);
  assert.equal(derived.tokens.input, 800);
  assert.equal(derived.tokens.output, 200);
  assert.equal(derived.tokens.total, 1000);
  assert.equal(derived.usageSeries, undefined);

  const clamped = { tokens: { total: 1 } };
  assert.equal(combineAccountUsage(clamped, { lifetime: { totalTokens: 1000, inputTokens: 950, outputTokens: 200 } }), true);
  assert.equal(clamped.tokens.input, 800);
  assert.equal(clamped.tokens.output, 200);
  assert.equal(clamped.tokens.input + clamped.tokens.output, 1000);
});
