import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const jsPath = resolve(root, "public/overview-analytics.js");
const cssPath = resolve(root, "public/overview-analytics.css");
const js = readFileSync(jsPath, "utf8");
const css = readFileSync(cssPath, "utf8");
const require = createRequire(import.meta.url);
const analytics = require(jsPath);

const REALISTIC_STATE = {
  generatedAt: "2026-02-11T18:00:00.000Z",
  detectedProviders: ["deepai", "codex", "freebuff"],
  providers: [
    {
      id: "deepai",
      name: "DeepAI",
      status: "connected",
      costUsd: 0.75,
      costEstimated: true,
      costSource: "Estimated at Claude Code API list prices (Claude Sonnet 5.5) (2026-12-19)",
      tokens: { input: 1200, output: 800, reasoning: 400, cacheRead: 600, cacheWrite: 100 },
      sessions: [{ id: "s1" }, { id: "s2" }, { id: "s3" }],
      models: [
        { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", tokens: { total: 2000 } },
        { id: "deepseek-v4.1-flash-fast", name: "DeepSeek V4.1 Flash Fast", tokens: { total: 500 } }
      ],
      limits: [
        {
          id: "deepai-theos",
          kind: "theos",
          label: "Theos",
          balance: 42.5,
          dailyAllowance: 100,
          usedPercent: 57.5,
          remainingPercent: 42.5,
          resetsAt: "2026-02-12T00:00:00.000Z",
          plan: "Pro"
        },
        {
          id: "deepai-usage",
          label: "DeepAI usage",
          usedPercent: null,
          note: "Usage is unlimited."
        }
      ]
    },
    {
      id: "codex",
      name: "Codex",
      status: "connected",
      costUsd: 3.5,
      tokens: { input: 2000, output: 1000, reasoning: 0, cacheRead: 500, cacheWrite: 0, total: 4000 },
      sessions: [{ id: "c1" }, { id: "c2" }],
      models: [{ id: "gpt-6-luna", name: "GPT-6-Luna", tokens: { total: 500 } }],
      limits: [{ id: "codex-weekly", kind: "window", label: "Weekly", usedPercent: 84.2 }]
    },
    {
      id: "freebuff",
      name: "Freebuff",
      status: "connected",
      tokens: { total: 500 },
      sessions: [{ id: "f1" }],
      models: [
        { id: "claude-opus-5.5", name: "Claude Opus 5.5" },
        { id: "claude-sonnet-5.5", name: "Claude Sonnet 5.5" },
        { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" }
      ],
      limits: [
        {
          id: "freebuff-weekly",
          label: "Weekly",
          usedPercent: 12,
          stale: true,
          note: "Last known value; API unavailable."
        }
      ],
      accountUsage: {
        lifetime: {
          totalTokens: 1234567,
          costUsd: 89.5,
          peakDay: { date: "2026-01-20", tokens: 150000 }
        },
        streak: { current: 4, longest: 12, todayUsed: true }
      }
    },
    { id: "claude", name: "Claude", status: "not_found", sessions: [], models: [] }
  ],
  agents: [
    { status: "RUNNING", provider: "codex", providerName: "Codex" },
    { status: "completed", provider: "deepai", providerName: "DeepAI" },
    { status: "Failed", provider: "codex", providerName: "Codex" },
    { status: "queued", provider: "claude" },
    { status: "ERROR", provider: "freebuff" }
  ],
  usageSeries: {
    providers: {
      deepai: {
        daily: [
          { date: "2026-02-04", tokens: 9999 },
          { date: "2026-02-05", tokens: 100 },
          { date: "2026-02-07", tokens: 300 },
          {
            date: "2026-02-11",
            tokens: 500,
            models: [
              { id: "deepseek-v4.1-flash", input: 300, output: 100, reasoning: 50, cacheRead: 50, total: 500 }
            ]
          },
          { date: "2026-02-11", tokens: -50 }
        ]
      },
      codex: {
        daily: [
          { date: "2026-02-06", tokens: 200 },
          { date: "2026-02-10", tokens: 1000 },
          { date: "2026-02-11", tokens: 700 }
        ]
      },
      freebuff: { daily: [{ date: "2026-02-11", tokens: 300 }] }
    }
  },
  catalog: {
    providers: [{ id: "deepai", name: "DeepAI" }],
    models: [{ id: "catalog-only", name: "Catalog only" }]
  }
};

function classTokens(node) {
  return String(node.className || "").split(/\s+/).filter(Boolean);
}

function walk(node, visit) {
  visit(node);
  node.childNodes.forEach((child) => walk(child, visit));
}

class FakeNode {
  constructor(document, tagName, namespaceURI) {
    this.ownerDocument = document;
    this.tagName = tagName.toUpperCase();
    this.namespaceURI = namespaceURI || null;
    this.childNodes = [];
    this.attributes = Object.create(null);
    this.style = {
      setProperty(name, value) {
        this[name] = value;
      }
    };
    this._className = "";
    this._text = "";
    this._listeners = Object.create(null);
  }

  addEventListener(type, listener) {
    if (!this._listeners[type]) this._listeners[type] = [];
    this._listeners[type].push(listener);
  }

  click() {
    (this._listeners.click || []).forEach((listener) => listener({ target: this }));
  }

  set className(value) {
    this._className = String(value);
  }

  get className() {
    return this._className;
  }

  set textContent(value) {
    this._text = String(value);
    this.childNodes = [];
  }

  get textContent() {
    if (this.childNodes.length) {
      return this.childNodes.map((child) => child.textContent).join("");
    }
    return this._text;
  }

  appendChild(child) {
    this.childNodes.push(child);
    return child;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === "class") this._className = String(value);
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name]
      : null;
  }
}

class FakeDocument {
  createElement(tagName) {
    return new FakeNode(this, tagName);
  }

  createElementNS(namespaceURI, tagName) {
    return new FakeNode(this, tagName, namespaceURI);
  }
}

test("module parses and exposes the requested API", () => {
  assert.equal(typeof analytics.buildAnalytics, "function");
  assert.equal(typeof analytics.render, "function");
  assert.deepEqual(Object.keys(analytics).sort(), ["buildAnalytics", "render"]);
  assert.match(js, /window\.HarborOverviewAnalytics\s*=\s*api/);
  assert.match(js, /module\.exports\s*=\s*api/);
});

test("buildAnalytics summarizes a realistic state", () => {
  const data = analytics.buildAnalytics(REALISTIC_STATE);

  assert.equal(data.anchorDate, "2026-02-11");
  assert.equal(data.tokens.input, 3200);
  assert.equal(data.tokens.output, 1800);
  assert.equal(data.tokens.reasoning, 400);
  assert.equal(data.tokens.cache, 1200);
  assert.equal(data.tokens.total, 7600);
  assert.equal(data.tokens.sources, 3);

  assert.deepEqual(
    data.tokens.daily.map((day) => [day.date, day.tokens]),
    [
      ["2026-02-05", 100],
      ["2026-02-06", 200],
      ["2026-02-07", 300],
      ["2026-02-08", 0],
      ["2026-02-09", 0],
      ["2026-02-10", 1000],
      ["2026-02-11", 1500]
    ]
  );
  assert.equal(data.tokens.today, 1500);
  assert.equal(data.tokens.sevenDayTotal, 3100);
  assert.equal(data.tokens.sevenDayAverage, 443);
  assert.equal(data.tokens.peakDay.tokens, 1500);
  assert.equal(data.tokens.peakDay.date, "2026-02-11");
  assert.equal(data.tokens.trend.delta, 500);
  assert.equal(data.tokens.trend.percent, 50);
  assert.equal(data.tokens.trend.direction, "up");

  assert.deepEqual(
    data.providers.map((provider) => [provider.id, provider.tokens, provider.share]),
    [
      ["codex", 4000, 52.6],
      ["deepai", 3100, 40.8],
      ["freebuff", 500, 6.6],
      ["claude", 0, 0]
    ]
  );
  assert.equal(data.providers[0].sessions, 2);
  assert.equal(data.providers[0].models, 1);
  assert.equal(data.providers[1].sessions, 3);

  assert.deepEqual(data.agents, {
    total: 5,
    running: 1,
    completed: 1,
    failed: 2,
    other: 1,
    busiestProvider: { name: "Codex", count: 2 }
  });

  assert.equal(data.models.count, 6);
  assert.equal(data.models.providerCount, 3);
  assert.equal(data.models.topModel.name, "DeepSeek V4.1 Flash");
  assert.equal(data.models.topModel.providerName, "DeepAI");
  assert.equal(data.models.topModel.tokens, 2000);

  assert.equal(data.limits.theos.balance, 42.5);
  assert.equal(data.limits.theos.allowance, 100);
  assert.equal(data.limits.theos.usedPercent, 57.5);
  assert.equal(data.limits.theos.plan, "Pro");
  assert.equal(data.limits.alerts.length, 2);
  assert.match(data.limits.alerts[0].reason, /High usage/);
  assert.match(data.limits.alerts[1].reason, /Stale/);
  assert.match(data.limits.alerts[1].reason, /Error/);

  assert.equal(data.freebuff.lifetimeTokens, 1234567);
  assert.equal(data.freebuff.savedUsd, 89.5);
  assert.equal(data.freebuff.streakCurrent, 4);
  assert.equal(data.freebuff.streakLongest, 12);
  assert.equal(data.freebuff.peakDay.date, "2026-01-20");

  assert.equal(data.spending.totalUsd, 93.75);
  assert.equal(data.spending.spentUsd, 93.75);
  assert.equal(data.spending.savedUsd, 93.75);
  assert.equal(data.spending.known, true);
  assert.equal(data.spending.spentKnown, true);
  assert.equal(data.spending.savedKnown, true);
  assert.equal(data.spending.freebuffIncluded, true);
  assert.equal(data.spending.freebuffUsd, 89.5);
  assert.equal(data.spending.freebuffSavedUsd, 89.5);
  assert.equal(data.spending.estimatedCount, 1);
  assert.deepEqual(data.spending.providers.map((provider) => [provider.id, provider.costUsd, provider.estimated]), [
    ["deepai", 0.75, true],
    ["codex", 3.5, false],
    ["freebuff", 89.5, false]
  ]);

  assert.equal(data.tokenDays.length, 6);
  assert.deepEqual(data.tokenDays.map((day) => day.date), [
    "2026-02-11",
    "2026-02-10",
    "2026-02-07",
    "2026-02-06",
    "2026-02-05",
    "2026-02-04"
  ]);
  const latestDay = data.tokenDays[0];
  assert.equal(latestDay.date, "2026-02-11");
  assert.equal(latestDay.shortDate, "11/02/26");
  assert.equal(latestDay.total, 1500);
  assert.equal(latestDay.modelsCount, 1);
  assert.equal(latestDay.models[0].name, "DeepSeek V4.1 Flash");
  assert.equal(latestDay.models[0].providerName, "DeepAI");
  assert.equal(latestDay.models[0].input, 300);
  assert.equal(latestDay.models[0].output, 100);
  assert.equal(latestDay.models[0].reasoning, 50);
  assert.equal(latestDay.models[0].cache, 50);
  assert.equal(latestDay.models[0].total, 500);
  assert.equal(data.tokenDaySummary.activeModels, 1);
});

test("buildAnalytics builds day/mm/yy token days with per-model breakdowns from sessions", () => {
  const state = {
    generatedAt: "2026-12-18T12:00:00.000Z",
    providers: [
      {
        id: "deepai",
        name: "DeepAI",
        models: [],
        sessions: []
      },
      {
        id: "codex",
        name: "Codex",
        models: [{ id: "gpt-6-luna", name: "GPT-6 Luna" }],
        sessions: [
          { model: "gpt-6-luna", totalTokens: 300, tokens: { input: 200, output: 100 }, updatedAt: "2026-12-18T10:00:00.000Z" },
          { model: "gpt-6-luna", totalTokens: 100, tokens: { input: 80, output: 20 }, updatedAt: "2026-12-18T11:00:00.000Z" }
        ]
      },
      {
        id: "freebuff",
        name: "Freebuff",
        models: [{ id: "claude-opus-5.5", name: "Claude Opus 5.5" }],
        sessions: [
          {
            model: "claude-opus-5.5",
            totalTokens: 50,
            tokens: { input: 20, output: 15, reasoning: 5, cacheRead: 10 },
            updatedAt: "2026-12-17T09:00:00.000Z"
          }
        ]
      }
    ],
    catalog: {
      models: [{ id: "claude-sonnet-5-5", provider: "deepai", name: "Claude Sonnet 5.5" }]
    },
    usageSeries: {
      providers: {
        deepai: {
          daily: [
            {
              date: "2026-12-18",
              tokens: 500,
              models: [
                { id: "claude-sonnet-5-5", input: 350, output: 100, reasoning: 30, cacheRead: 20, cacheWrite: 0, total: 500 }
              ]
            }
          ]
        },
        codex: { daily: [{ date: "2026-12-18", tokens: 400 }] },
        freebuff: { daily: [{ date: "2026-12-17", tokens: 50 }] }
      }
    }
  };

  const data = analytics.buildAnalytics(state);
  assert.deepEqual(data.tokenDays.map((day) => day.shortDate), ["18/12/26", "17/12/26"]);
  assert.equal(data.tokenDaySummary.activeModels, 3);

  const today = data.tokenDays[0];
  assert.equal(today.total, 900);
  assert.equal(today.modelsCount, 2);
  assert.deepEqual(today.models.map((model) => [model.name, model.providerName, model.total]), [
    ["Claude Sonnet 5.5", "DeepAI", 500],
    ["GPT-6 Luna", "Codex", 400]
  ]);
  assert.equal(today.models[0].input, 350);
  assert.equal(today.models[0].output, 100);
  assert.equal(today.models[0].reasoning, 30);
  assert.equal(today.models[0].cache, 20);
  assert.equal(today.models[1].input, 280);
  assert.equal(today.models[1].output, 120);

  const yesterday = data.tokenDays[1];
  assert.equal(yesterday.total, 50);
  assert.equal(yesterday.modelsCount, 1);
  assert.equal(yesterday.models[0].name, "Claude Opus 5.5");
  assert.equal(yesterday.models[0].cache, 10);
});

test("buildAnalytics keeps all token days and reports the full count", () => {
  const daily = Array.from({ length: 45 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10),
    tokens: index + 1
  }));
  const data = analytics.buildAnalytics({
    generatedAt: "2026-11-20T12:00:00.000Z",
    providers: [],
    usageSeries: { providers: { deepai: { daily } } }
  });

  assert.equal(data.tokenDays.length, 46);
  assert.equal(data.tokenDaySummary.dayCount, data.tokenDays.length);
  assert.equal(data.tokenDays[0].date, "2026-11-20");
  assert.equal(data.tokenDays[0].total, 0);
  assert.equal(data.tokenDays[1].date, "2026-11-14");
  assert.equal(data.tokenDays[data.tokenDays.length - 1].date, "2026-10-01");
  assert.equal(data.tokenDays[data.tokenDays.length - 1].shortDate, "01/10/26");
});

test("buildAnalytics handles empty and malformed state", () => {
  for (const input of [undefined, null, [], "nope", 42]) {
    const data = analytics.buildAnalytics(input);
    assert.equal(data.tokens.total, 0);
    assert.equal(data.tokens.today, 0);
    assert.equal(data.tokens.daily.length, 7);
    assert.ok(data.tokens.daily.every((day) => day.tokens === 0));
    assert.equal(data.agents.total, 0);
    assert.equal(data.providers.length, 0);
    assert.equal(data.models.count, 0);
    assert.equal(data.limits.theos, null);
    assert.deepEqual(data.limits.alerts, []);
    assert.equal(data.freebuff, null);
  }

  const malformed = {
    generatedAt: "not-a-date",
    providers: [
      null,
      "nope",
      {
        id: "weird",
        tokens: { input: "oops", total: "NaN" },
        models: "nope",
        limits: "nope",
        sessions: {}
      },
      { id: "freebuff", name: "Freebuff", accountUsage: { lifetime: "bad", streak: 5 } }
    ],
    agents: "not-an-array",
    usageSeries: { providers: { weird: { daily: "nope" } } },
    catalog: null
  };
  const data = analytics.buildAnalytics(malformed);
  assert.equal(data.tokens.total, 0);
  assert.ok(data.tokens.daily.every((day) => day.tokens === 0));
  assert.equal(data.agents.total, 0);
  assert.equal(data.models.count, 0);
  assert.deepEqual(data.limits.alerts, []);
  assert.equal(data.freebuff.lifetimeTokens, 0);
  assert.equal(data.freebuff.savedUsd, 0);
  assert.equal(data.providers.length, 2);
});

test("buildAnalytics falls back to the catalog model count", () => {
  const data = analytics.buildAnalytics({
    catalog: {
      models: [{ id: "a" }, { id: "b" }, { id: "c" }],
      providers: [{ id: "x", name: "X" }]
    }
  });
  assert.equal(data.models.count, 3);
  assert.equal(data.models.providerCount, 1);
  assert.equal(data.models.topModel, null);
});

test("render appends accessible cards without HTML injection", () => {
  const document = new FakeDocument();
  const container = document.createElement("div");
  const state = {
    ...REALISTIC_STATE,
    providers: REALISTIC_STATE.providers.map((provider, index) => index === 0
      ? { ...provider, name: "<img src=x onerror=alert(1)>" }
      : provider)
  };
  const section = analytics.render(container, state);

  assert.equal(container.childNodes.length, 1);
  assert.equal(section, container.childNodes[0]);
  assert.equal(section.tagName, "SECTION");
  assert.ok(classTokens(section).includes("overview-analytics"));
  assert.ok(section.getAttribute("aria-labelledby"));

  const classes = new Set();
  const tags = [];
  walk(section, (node) => {
    classTokens(node).forEach((token) => classes.add(token));
    tags.push(node.tagName.toLowerCase());
  });

  for (const name of [
    "ov-grid", "ov-card", "ov-card-head", "ov-card-title", "ov-card-note",
    "ov-kpi-grid", "ov-kpi", "ov-kpi-value", "ov-kpi-label", "ov-kpi-meta",
    "ov-spend", "ov-spend-main", "ov-spend-value",
    "ov-spend-label", "ov-spend-meta", "ov-spend-breakdown", "ov-spend-row", "ov-spend-row-name",
    "ov-spend-row-meta", "ov-spend-row-value",
    "ov-spark", "ov-bar-list", "ov-bar-row", "ov-bar-label", "ov-bar-track",
    "ov-bar-fill", "ov-bar-value", "ov-status-list", "ov-pill",
    "ov-token-day-list", "ov-token-day", "ov-token-day-summary", "ov-token-day-date",
    "ov-token-day-meta", "ov-token-day-total", "ov-token-day-body", "ov-token-model",
    "ov-token-model-name", "ov-token-model-provider", "ov-token-model-total", "ov-token-parts", "ov-token-part"
  ]) {
    assert.ok(classes.has(name), `missing class ${name}`);
  }

  assert.ok(tags.includes("svg"));
  assert.ok(tags.includes("rect"));
  assert.ok(tags.includes("h2"));
  assert.ok(tags.includes("h3"));
  assert.match(section.textContent, /Usage analytics/);
  assert.match(section.textContent, /7\.6K/);
  assert.match(section.textContent, /1\.5K/);
  assert.match(section.textContent, /52\.6%/);
  assert.match(section.textContent, /Theos balance/);
  assert.match(section.textContent, /Model spend/);
  assert.match(section.textContent, /\$93\.75/);
  assert.match(section.textContent, /\$3\.50/);
  assert.match(section.textContent, /\$0\.75/);
  assert.match(section.textContent, /Freebuff saved/);
  assert.match(section.textContent, /Estimated at Claude Code API prices/);
  assert.match(section.textContent, /Current streak/);
  assert.match(section.textContent, /Tokens by day/);
  assert.match(section.textContent, /11\/02\/26/);
  assert.match(section.textContent, /DeepSeek V4\.1 Flash/);
  assert.match(section.textContent, /Input\s*300/);
  assert.match(section.textContent, /<img src=x onerror=alert\(1\)>/);
  assert.doesNotMatch(section.textContent, /\[object Object\]/);
});

test("model spend shows one combined spent and saved total", () => {
  const data = analytics.buildAnalytics(REALISTIC_STATE);
  assert.equal(data.spending.spentUsd, data.spending.savedUsd);
  assert.equal(data.spending.spentUsd, data.spending.totalUsd);
  const document = new FakeDocument();
  const section = analytics.render(document.createElement("div"), REALISTIC_STATE);
  let valueNode = null;
  let viewChoices = 0;
  walk(section, (node) => {
    if (classTokens(node).includes("ov-spend-value")) valueNode = node;
    if (node.getAttribute("data-spend-view")) viewChoices += 1;
  });
  assert.ok(valueNode);
  assert.equal(valueNode.textContent, "$93.75");
  assert.equal(viewChoices, 0);
  assert.match(section.textContent, /Spent & saved/);
  assert.match(section.textContent, /All providers/);
  assert.match(section.textContent, /Freebuff saved included/);
  assert.match(section.textContent, /Freebuff saved value/);
  assert.match(section.textContent, /Estimated at Claude Code API prices/);
});

test("model spend falls back to ccusage, model level costs, and handles missing Freebuff data", () => {
  const data = analytics.buildAnalytics({
    providers: [
      { id: "codex", name: "Codex", costUsd: null, ccusage: { totalCost: 1.25 }, models: [] },
      { id: "custom", name: "Custom", models: [{ id: "a", costUsd: 0.4 }, { id: "b", costUsd: 0.6 }] },
      { id: "freebuff", name: "Freebuff", accountUsage: { lifetime: "bad" } }
    ]
  });
  assert.equal(data.spending.totalUsd, 2.25);
  assert.equal(data.spending.spentUsd, 2.25);
  assert.equal(data.spending.savedUsd, 2.25);
  assert.equal(data.spending.known, true);
  assert.equal(data.spending.spentKnown, true);
  assert.equal(data.spending.savedKnown, true);
  assert.equal(data.spending.freebuffIncluded, true);
  assert.equal(data.spending.freebuffUsd, 0);
  assert.equal(data.spending.freebuffSavedUsd, 0);
  assert.equal(data.spending.providers.find((provider) => provider.id === "codex").costUsd, 1.25);
  assert.equal(data.spending.providers.find((provider) => provider.id === "custom").costUsd, 1);
});

test("model spend keeps tiny nonzero costs visible", () => {
  const document = new FakeDocument();
  const section = analytics.render(document.createElement("div"), {
    providers: [
      { id: "tiny", name: "Tiny", costUsd: 0.0012, models: [] },
      { id: "freebuff", name: "Freebuff", accountUsage: { lifetime: { costUsd: 1 } } }
    ]
  });
  assert.match(section.textContent, /\$0\.0012/);
  assert.match(section.textContent, /Freebuff saved value/);
  assert.match(section.textContent, /Spent & saved/);
});

test("render exactNumbers option shows full comma-separated token counts", () => {
  const document = new FakeDocument();
  const container = document.createElement("div");
  const section = analytics.render(container, REALISTIC_STATE, { exactNumbers: true });
  const text = section.textContent;
  assert.match(text, /7,600/);
  assert.match(text, /1,500/);
  assert.match(text, /4,000/);
  assert.match(text, /1,234,567/);
  assert.match(text, /3,100/);
  assert.doesNotMatch(text, /7\.6K|1\.5K|4K|1\.23M|3\.1K/);
});

test("render handles empty and unusable containers safely", () => {
  const document = new FakeDocument();
  const container = document.createElement("div");
  const section = analytics.render(container, null);
  assert.ok(section);
  assert.match(section.textContent, /Usage analytics/);
  assert.match(section.textContent, /No provider tokens reported/);
  assert.match(section.textContent, /No agents reported/);
  assert.match(section.textContent, /No limit data reported/);
  assert.match(section.textContent, /No Freebuff account data reported/);
  assert.match(section.textContent, /No daily token history reported/);

  const classes = new Set();
  walk(section, (node) => classTokens(node).forEach((token) => classes.add(token)));
  assert.ok(classes.has("ov-empty"));

  assert.equal(analytics.render(null, REALISTIC_STATE), null);
  assert.equal(analytics.render({}, REALISTIC_STATE), null);
});

test("DOM writes use textContent and the SVG namespace", () => {
  assert.doesNotMatch(js, /\.innerHTML\s*=/);
  assert.doesNotMatch(js, /\binsertAdjacentHTML\b|\bouterHTML\s*=|document\.write/);
  assert.match(js, /createElementNS\(SVG_NS,\s*tag\)/);
  assert.match(js, /textContent\s*=\s*String\(content\)/);
  assert.doesNotMatch(js, /\bfetch\s*\(|\bimport\s*\(/);
});

test("stylesheet defines the requested classes and responsive grid", () => {
  for (const name of [
    "ov-grid", "ov-card", "ov-card-head", "ov-card-title", "ov-card-note",
    "ov-kpi-grid", "ov-kpi", "ov-kpi-value", "ov-kpi-label", "ov-kpi-meta",
    "ov-spend", "ov-spend-main", "ov-spend-value",
    "ov-spend-label", "ov-spend-meta", "ov-spend-breakdown", "ov-spend-row", "ov-spend-row-name",
    "ov-spend-row-meta", "ov-spend-row-value",
    "ov-spark", "ov-bar-list", "ov-bar-row", "ov-bar-label", "ov-bar-track",
    "ov-bar-fill", "ov-bar-value", "ov-status-list", "ov-pill", "ov-empty",
    "ov-token-day-list", "ov-token-day", "ov-token-day-summary", "ov-token-day-date",
    "ov-token-day-meta", "ov-token-day-total", "ov-token-day-body", "ov-token-model",
    "ov-token-model-name", "ov-token-model-provider", "ov-token-model-total", "ov-token-parts", "ov-token-part"
  ]) {
    assert.match(css, new RegExp(`\\.${name}\\b`), `missing .${name}`);
  }
  assert.match(css, /\.ov-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,/);
  assert.match(css, /@media \(max-width: 720px\)[\s\S]*?\.ov-grid\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(css, /url\(\s*["']?https?:/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i);
});
