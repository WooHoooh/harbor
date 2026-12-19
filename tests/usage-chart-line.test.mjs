import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const jsPath = resolve(root, "public/usage-chart-line.js");
const source = readFileSync(jsPath, "utf8");
const require = createRequire(import.meta.url);
const api = require(jsPath);

const DEFAULT_PLOT = { left: 64, right: 902, top: 18, bottom: 238 };

function numericPairs(path) {
  const values = (path.match(/-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/gi) || []).map(Number);
  assert.equal(values.length % 2, 0, `expected coordinate pairs in ${path}`);
  const pairs = [];
  for (let i = 0; i < values.length; i += 2) pairs.push({ x: values[i], y: values[i + 1] });
  return pairs;
}

function assertFinitePath(path) {
  assert.doesNotMatch(path, /NaN|Infinity/, path);
  for (const pair of numericPairs(path)) {
    assert.ok(Number.isFinite(pair.x), `finite x in ${path}`);
    assert.ok(Number.isFinite(pair.y), `finite y in ${path}`);
  }
}

function assertPathInBounds(path, plot) {
  for (const pair of numericPairs(path)) {
    assert.ok(pair.x >= plot.left - 0.02 && pair.x <= plot.right + 0.02, `x ${pair.x} in bounds`);
    assert.ok(pair.y >= plot.top - 0.02 && pair.y <= plot.bottom + 0.02, `y ${pair.y} in bounds`);
  }
}

function bucketTokens(values) {
  return values.map((tokens) => ({ tokens }));
}

test("usage-chart-line.js parses", () => {
  const result = spawnSync(process.execPath, ["--check", jsPath], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("source is dependency-free ASCII", () => {
  assert.ok(/^[\x00-\x7f]*$/.test(source), "source contains non-ASCII characters");
  assert.doesNotMatch(source, /\bfetch\s*\(|\bimport\s*\(/);
});

test("browser global and CommonJS exports are available", () => {
  assert.equal(typeof api.geometry, "function");
  assert.equal(typeof api.smoothPath, "function");

  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox, { filename: jsPath });
  const browserApi = sandbox.window.HarborUsageLine;
  assert.equal(typeof browserApi, "object");
  assert.equal(typeof browserApi.geometry, "function");
  assert.equal(typeof browserApi.smoothPath, "function");
  const browserResult = browserApi.geometry(bucketTokens([0, 10]));
  assert.equal(browserResult.points.length, 2);
  assert.equal(browserResult.points[1].y, DEFAULT_PLOT.top);
});

for (const count of [7, 24, 90]) {
  test(`geometry centers, smooths, and bounds ${count} buckets`, () => {
    const values = Array.from({ length: count }, (_, index) => index * 25);
    const result = api.geometry(bucketTokens(values));

    assert.equal(result.points.length, count);
    assert.match(result.linePath, /^M /);
    assert.match(result.linePath, / C /);
    assert.match(result.areaPath, /^M /);
    assert.match(result.areaPath, / Z$/);
    assertFinitePath(result.linePath);
    assertFinitePath(result.areaPath);
    assertPathInBounds(result.linePath, DEFAULT_PLOT);
    assertPathInBounds(result.areaPath, DEFAULT_PLOT);

    const plotWidth = DEFAULT_PLOT.right - DEFAULT_PLOT.left;
    let previousY = Infinity;
    for (let index = 0; index < result.points.length; index += 1) {
      const point = result.points[index];
      assert.equal(point.index, index);
      assert.equal(point.value, values[index]);
      assert.ok(point.x >= DEFAULT_PLOT.left && point.x <= DEFAULT_PLOT.right);
      assert.ok(point.y >= DEFAULT_PLOT.top && point.y <= DEFAULT_PLOT.bottom);
      assert.ok(point.y <= previousY + 1e-9, "larger token buckets must not sit lower");
      const expectedX = DEFAULT_PLOT.left + ((index + 0.5) / count) * plotWidth;
      assert.ok(Math.abs(point.x - expectedX) < 1e-9, "point sits at slot center");
      previousY = point.y;
    }

    assert.equal(result.points[0].y, DEFAULT_PLOT.bottom);
    assert.equal(result.points[count - 1].y, DEFAULT_PLOT.top);
  });
}

test("all-zero buckets render a finite flat baseline", () => {
  const result = api.geometry(bucketTokens([0, 0, 0, 0, 0]));
  assert.equal(result.points.length, 5);
  for (const point of result.points) {
    assert.equal(point.value, 0);
    assert.equal(point.y, DEFAULT_PLOT.bottom);
  }
  assertFinitePath(result.linePath);
  assertFinitePath(result.areaPath);
  assertPathInBounds(result.linePath, DEFAULT_PLOT);
  assertPathInBounds(result.areaPath, DEFAULT_PLOT);
  for (const pair of numericPairs(result.linePath)) {
    assert.equal(pair.y, DEFAULT_PLOT.bottom);
  }
});

test("mixed zero and positive buckets stay inside the plot", () => {
  const values = [0, 12, 0, 24, 0, 6, 0];
  const result = api.geometry(bucketTokens(values));
  assert.equal(result.points.length, values.length);
  assert.equal(result.points[0].y, DEFAULT_PLOT.bottom);
  assert.equal(result.points[3].y, DEFAULT_PLOT.top);
  assert.equal(result.points[2].y, DEFAULT_PLOT.bottom);
  for (const point of result.points) {
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
    assert.ok(point.y >= DEFAULT_PLOT.top && point.y <= DEFAULT_PLOT.bottom);
  }
  assertFinitePath(result.linePath);
  assertFinitePath(result.areaPath);
  assertPathInBounds(result.linePath, DEFAULT_PLOT);
  assertPathInBounds(result.areaPath, DEFAULT_PLOT);
});

test("one bucket returns a safe path and a closed area", () => {
  const result = api.geometry([{ tokens: 42 }]);
  assert.equal(result.points.length, 1);
  assert.equal(result.points[0].index, 0);
  assert.equal(result.points[0].value, 42);
  assert.equal(result.points[0].y, DEFAULT_PLOT.top);
  assert.match(result.linePath, /^M /);
  assert.match(result.areaPath, /^M /);
  assert.match(result.areaPath, / Z$/);
  assertFinitePath(result.linePath);
  assertFinitePath(result.areaPath);
  assertPathInBounds(result.linePath, DEFAULT_PLOT);
  assertPathInBounds(result.areaPath, DEFAULT_PLOT);
});

test("empty and missing buckets return empty paths", () => {
  for (const buckets of [[], null, undefined]) {
    const result = api.geometry(buckets);
    assert.deepEqual(result.points, []);
    assert.equal(result.linePath, "");
    assert.equal(result.areaPath, "");
  }
});

test("custom dimensions and margins are respected", () => {
  const plot = { left: 20, right: 310, top: 5, bottom: 125 };
  const result = api.geometry(bucketTokens([0, 10, 20]), {
    width: 320,
    height: 140,
    margin: { left: 20, right: 10, top: 5, bottom: 15 }
  });

  for (const point of result.points) {
    assert.ok(point.x >= plot.left && point.x <= plot.right);
    assert.ok(point.y >= plot.top && point.y <= plot.bottom);
  }
  assert.equal(result.points[0].y, plot.bottom);
  assert.equal(result.points[2].y, plot.top);
  assertFinitePath(result.linePath);
  assertFinitePath(result.areaPath);
  assertPathInBounds(result.linePath, plot);
  assertPathInBounds(result.areaPath, plot);
});

test("invalid token values fall back to zero without NaN", () => {
  const result = api.geometry([
    { tokens: "12" },
    { tokens: NaN },
    { tokens: Infinity },
    { tokens: -4 },
    {},
    null
  ]);
  for (const point of result.points) {
    assert.equal(point.value, 0);
    assert.equal(point.y, DEFAULT_PLOT.bottom);
    assert.ok(Number.isFinite(point.x));
  }
  assertFinitePath(result.linePath);
  assertFinitePath(result.areaPath);
});

test("smoothPath handles empty, single, and multiple points", () => {
  assert.equal(api.smoothPath([]), "");
  assert.equal(api.smoothPath([{ x: 10, y: 20 }]), "M 10 20");

  const path = api.smoothPath([
    { x: 0, y: 100 },
    { x: 40, y: 60 },
    { x: 80, y: 60 },
    { x: 120, y: 20 }
  ]);
  assert.match(path, /^M 0 100 C /);
  assertFinitePath(path);

  const descending = api.smoothPath([
    { x: 20, y: 10 },
    { x: 10, y: 20 },
    { x: 5, y: 15 }
  ]);
  assert.equal(descending, "M 20 10 L 10 20 L 5 15");
  assertFinitePath(descending);
});

test("maxValue fixes the scale to match the bar axis ceiling", () => {
  const result = api.geometry(bucketTokens([0, 50, 100]), { maxValue: 200 });
  const plotHeight = DEFAULT_PLOT.bottom - DEFAULT_PLOT.top;
  const expectedMid = DEFAULT_PLOT.top + (1 - 50 / 200) * plotHeight;
  const expectedPeak = DEFAULT_PLOT.top + (1 - 100 / 200) * plotHeight;
  assert.ok(Math.abs(result.points[1].y - expectedMid) < 1e-9);
  assert.ok(Math.abs(result.points[2].y - expectedPeak) < 1e-9);
  assertFinitePath(result.linePath);
  assertPathInBounds(result.linePath, DEFAULT_PLOT);

  // A maxValue below the data peak never clips the line.
  const normal = api.geometry(bucketTokens([0, 50, 100]), { maxValue: 60 });
  assert.equal(normal.points[2].y, DEFAULT_PLOT.top);
});

test("invalid options fall back to finite defaults", () => {
  const result = api.geometry(bucketTokens([1, 5, 10]), {
    width: NaN,
    height: "280",
    margin: { left: Infinity, right: "18", top: -3, bottom: undefined }
  });
  const plot = { left: 64, right: 902, top: 0, bottom: 238 };
  assertFinitePath(result.linePath);
  assertFinitePath(result.areaPath);
  for (const point of result.points) {
    assert.ok(point.x >= plot.left && point.x <= plot.right);
    assert.ok(point.y >= plot.top && point.y <= plot.bottom);
  }
});
