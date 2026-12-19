import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { detectInstalledProviders } from './detect.mjs';
import { envPath, homePath } from './paths.mjs';

const CODEX_CACHE = envPath('HARBOR_CODEX_MODELS_CACHE', homePath('.codex', 'models_cache.json'));
const DEEPAI_MODELS_JSON = envPath(
  'HARBOR_DEEPAI_MODELS_JSON',
  homePath('.deepai-code', 'userdata', 'deepai', 'pi', 'deepai', 'models.json'),
);
const DEEPAI_CATALOG_BIN = envPath(
  'HARBOR_DEEPAI_CATALOG_BIN',
  homePath('.deepai-code', 'userdata', 'secrets', 'deepai-model-catalog.bin'),
);

const LOGOS = {
  copilot: '/icons/copilot.svg',
  codex: '/icons/codex.svg',
  freebuff: '/icons/freebuff.svg',
  opencode: '/icons/opencode.svg',
  deepai: '/icons/deepai.svg',
  claude: '/icons/claude.svg',
};

// Claude is conditional: it is only listed when Claude usage data or a saved
// Claude connection exists. All other rows are shown only when detected.
const ALL_PROVIDERS = [
  {
    id: 'codex',
    name: 'Codex',
    shortName: 'Codex',
    color: '#0F9D87',
    accent: '#7DE3CF',
    tagline: 'Deep agentic coding with configurable reasoning.',
    description: 'OpenAI Codex models for terminal-first engineering, from fast everyday edits to extra-high reasoning on hard problems.',
    logo: LOGOS.codex,
    mode: 'local',
    connect: {
      mode: 'apiKey',
      label: 'Connect Codex',
      keyPlaceholder: 'sk-…',
      baseUrlPlaceholder: 'https://api.openai.com',
      help: 'Use an OpenAI API key. The optional base URL is only needed for a compatible gateway.',
    },
  },
  {
    id: 'freebuff',
    name: 'Freebuff',
    shortName: 'Freebuff',
    color: '#A3E635',
    accent: '#D9F99D',
    tagline: 'Free local agent, fast premium DeepSeek tiers.',
    description: 'Freebuff runs coding agents from this machine against DeepSeek V4.1 and Pro tiers, with premium fast modes when you need them.',
    logo: LOGOS.freebuff,
    mode: 'local',
    connect: {
      mode: 'local',
      label: 'Detect Freebuff',
      keyPlaceholder: '',
      baseUrlPlaceholder: '',
      help: 'Freebuff is detected from its local CLI and MCP bridge. No API key is stored here.',
    },
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    shortName: 'OpenCode',
    color: '#3B82F6',
    accent: '#93C5FD',
    tagline: 'Open terminal agents with local usage data.',
    description: 'OpenCode runs local terminal agents on free model routes with no API key. An API key is optional and only needed for OpenCode GO.',
    logo: LOGOS.opencode,
    mode: 'local',
    connect: {
      mode: 'local',
      label: 'Connect OpenCode',
      keyPlaceholder: 'OpenCode GO key (optional)',
      baseUrlPlaceholder: 'https://opencode.ai/zen (optional)',
      help: 'OpenCode works locally and needs no AI API key. Add a key only for OpenCode GO; a base URL is only needed for a compatible gateway.',
    },
  },
  {
    id: 'deepai',
    name: 'DeepAI',
    shortName: 'DeepAI',
    color: '#4F46E5',
    accent: '#A5B4FC',
    tagline: 'The local swarm, on DeepSeek V4.1 Flash.',
    description: 'DeepAI Code runs local agent threads on DeepSeek V4.1 Flash and Flash Fast, including the 1017 and 1214 builds.',
    logo: LOGOS.deepai,
    mode: 'local',
    connect: {
      mode: 'local',
      label: 'Detect DeepAI',
      keyPlaceholder: '',
      baseUrlPlaceholder: 'http://127.0.0.1:3773',
      help: 'DeepAI is detected from the local DeepAI Code runtime and transcripts. No API key is stored here.',
    },
  },
  {
    id: 'copilot',
    name: 'Copilot',
    shortName: 'Copilot',
    color: '#6E7681',
    accent: '#C9D1D9',
    tagline: 'GitHub Copilot CLI usage from local sessions.',
    description: 'GitHub Copilot coding sessions, read from local Copilot CLI event logs and cross-checked with ccusage.',
    logo: LOGOS.copilot,
    mode: 'local',
    connect: {
      mode: 'local',
      label: 'Detect Copilot',
      keyPlaceholder: '',
      baseUrlPlaceholder: '',
      help: 'Copilot is detected from local CLI session events. No API key is stored here.',
    },
  },
  {
    id: 'claude',
    name: 'Claude',
    shortName: 'Claude',
    color: '#C15F3C',
    accent: '#F4C7B5',
    tagline: 'Polished reasoning for long-horizon work.',
    description: 'Anthropic models for careful coding, review, and agentic planning, with high-context reasoning and measured tool use.',
    logo: LOGOS.claude,
    mode: 'apiKey',
    connect: {
      mode: 'apiKey',
      label: 'Connect Claude',
      keyPlaceholder: 'sk-ant-api03-…',
      baseUrlPlaceholder: 'https://api.anthropic.com',
      help: 'Only listed when Claude usage data or a saved Claude connection exists. A key stays in data/connections.json.',
    },
  },
];

const PROVIDER_ALIASES = new Map([
  [providerKey('deepai-deepseek'), 'deepai'],
  [providerKey('github-copilot'), 'copilot'],
  [providerKey('githubcopilot'), 'copilot'],
]);

function providerKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function resolveProviderId(value, knownIds = ALL_PROVIDERS.map((provider) => provider.id)) {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!raw) return '';
  const alias = PROVIDER_ALIASES.get(providerKey(raw));
  if (alias) return alias;
  const ids = Array.from(knownIds || []);
  const exact = ids.find((id) => id === raw);
  if (exact) return exact;
  const key = providerKey(raw);
  return ids.find((id) => providerKey(id) === key) || raw;
}

const CODEX_SPECS = [
  { id: 'gpt-reserve', name: 'GPT-Reserve', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], notes: 'Reserve capacity model for overflow work.' },
  { id: 'gpt-6-luna', name: 'GPT-6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], notes: 'General agentic coding model.' },
  { id: 'gpt-5.6-terra', name: 'GPT-5.6-Terra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], notes: 'Balanced agentic coding model with ultra delegation.' },
  { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], notes: 'Focused coding model for everyday tasks.' },
  { id: 'codex-auto-review', name: 'Codex Auto Review', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], notes: 'Specialized review model for automated checks.' },
];

const CLAUDE_SPECS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode', 'ultrathink'], notes: 'Flagship model for deep coding and review.' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode', 'ultrathink'], notes: 'Balanced flagship model for agentic work.' },
  { id: 'claude-fable-5-1', name: 'Claude Fable 5.1', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'], notes: 'Creative long-context model with strong tool use.' },
  { id: 'claude-opus-4-6', name: 'Claude Opus 4.6', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode', 'ultrathink'], notes: 'Previous-generation Opus with extended reasoning.' },
  { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], notes: 'Fast, dependable model for coding tasks.' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts: ['low', 'medium', 'high', 'max'], notes: 'Low-latency model for small edits and checks.' },
  { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', efforts: ['low', 'medium', 'high'], notes: 'Compact model for quick, inexpensive tasks.' },
];

function modelFamily(id, name) {
  const text = `${id || ''} ${name || ''}`.toLowerCase();
  if (/deepseek/.test(text)) return 'DeepSeek';
  if (/qwen/.test(text)) return 'Qwen';
  if (/minimax/.test(text)) return 'MiniMax';
  if (/glm|z-ai/.test(text)) return 'GLM';
  if (/claude|anthropic|fbc\//.test(text)) return 'Claude';
  if (/gpt|openai|\bo3\b|codex/.test(text)) return 'GPT';
  if (/gemini|google/.test(text)) return 'Gemini';
  if (/kimi|moonshot|crof\//.test(text)) return 'Kimi';
  if (/mimo/.test(text)) return 'MiMo';
  if (/muse/.test(text)) return 'Muse';
  if (/grok|x-ai/.test(text)) return 'Grok';
  if (/mistral|codestral/.test(text)) return 'Mistral';
  if (/llama|meta-llama/.test(text)) return 'Llama';
  if (/solar|upstage/.test(text)) return 'Solar';
  if (/ox-alpha/.test(text)) return 'Ox';
  if (/space-bunny/.test(text)) return 'Space Bunny';
  if (/glyph/.test(text)) return 'Glyph';
  if (/inkling/.test(text)) return 'Inkling';
  if (/ergo/.test(text)) return 'Ergo';
  if (/step/.test(text)) return 'Step';
  if (/deepai/.test(text)) return 'DeepAI';
  return 'Other';
}

function formatTheosAmount(value) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function freebuffModel(row) {
  const [id, name, options = {}] = row;
  const efforts = Array.isArray(options.efforts) && options.efforts.length ? options.efforts : ['high'];
  return {
    id,
    provider: 'freebuff',
    name,
    label: name,
    family: modelFamily(id, name),
    key: options.key || null,
    efforts,
    defaultEffort: options.defaultEffort || efforts[efforts.length - 1],
    fixedEffort: Boolean(options.fixedEffort),
    contextWindow: options.contextWindow === undefined ? null : options.contextWindow,
    notes: options.notes || 'Listed by the current Freebuff model catalog.',
    source: 'Freebuff model catalog',
  };
}

// Current Freebuff model catalog. Keys and efforts match the live catalog the
// installed Freebuff CLI uses; the key is what selectModel reads in settings.
// Models without configurable efforts publish one fixed reasoning level.
const FREEBUFF_SPECS = [
  ['deepseek/deepseek-v4-flash-fast', 'DeepSeek V4.1 Flash Fast', { key: 'm-096e75164d', contextWindow: 1048576, efforts: ['minimal', 'low', 'high', 'max'], defaultEffort: 'low', notes: 'Fastest · Freebuff default.' }],
  ['deepseek/deepseek-v4-flash', 'DeepSeek V4.1 Flash', { key: 'm-8db1ccbba6', contextWindow: 1048576, efforts: ['minimal', 'low', 'high'], defaultEffort: 'low', notes: 'Steady speed.' }],
  ['openai/gpt-6-luna', 'GPT-6 Luna', { key: 'm-5a5d0e255e', contextWindow: 1000000, efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'high', notes: 'Strong all-around · paid plan.' }],
  ['upstage/solar-mini4', 'Solar Mini 4.5', { key: 'm-69307952f8', contextWindow: 500000, efforts: ['high'], defaultEffort: 'high', fixedEffort: true, notes: 'Fast and light · fixed reasoning.' }],
  ['upstage/solar-pro4', 'Solar Pro 4', { key: 'm-9a7e098cc1', contextWindow: 500000, efforts: ['high'], defaultEffort: 'high', fixedEffort: true, notes: 'Upstage flagship · fixed reasoning.' }],
  ['meta/muse-spark-1.3-contributor', 'Muse Spark 1.3', { key: 'm-ffcbc2bcf3', contextWindow: 1000000, efforts: ['low', 'medium', 'high'], defaultEffort: 'high', notes: 'Falls back to DeepSeek V4.1 Flash when busy.' }],
  ['openai/gpt-6.1-terra', 'GPT-6.1 Terra', { key: 'm-7d6e1b3ae0', contextWindow: 1000000, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', notes: 'OpenAI · 2 sessions a day.' }],
  ['deepseek/deepseek-v4.1-flash-efficient', 'DeepSeek V4.1 Flash Efficient', { key: 'm-61c26317cc', efforts: ['low'], defaultEffort: 'low', fixedEffort: true, notes: 'Cheapest · fixed low reasoning.' }],
  ['stealth/glyph-cluster', 'Glyph Cluster', { key: 'm-02244092cb', contextWindow: 256000, efforts: ['high'], defaultEffort: 'high', fixedEffort: true, notes: 'Stealth preview · fixed reasoning.' }],
  ['nvidia/nemotron-3.5-lightning', 'Nemotron 3.5 Lightning', { key: 'm-ddc687c50f', contextWindow: 256000, efforts: ['high'], defaultEffort: 'high', fixedEffort: true, notes: 'Fast · fixed reasoning.' }],
  ['recursive/beam-1.0', 'Beam 1.0', { key: 'm-9877f4d3ee', contextWindow: 256000, efforts: ['high'], defaultEffort: 'high', fixedEffort: true, notes: 'Reflection · coding · fixed reasoning.' }],
  ['recursive/flint-1.1', 'Flint 1.1', { key: 'm-52d8f320d5', contextWindow: 256000, efforts: ['high'], defaultEffort: 'high', fixedEffort: true, notes: 'Recursive · coding · fixed reasoning.' }],
  ['anthropic/claude-haiku-5.5', 'Claude Haiku 5.5 · 100k context', { key: 'm-5b6a604eb6', contextWindow: 100000, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', notes: 'Anthropic · fast · 100k context.' }],
  ['meta/muse-ember', 'Muse Ember', { key: 'm-7e3441b13b', contextWindow: 375000, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', notes: 'Meta · fast.' }],
].map(freebuffModel);

const OPENCODE_SPECS = [
  { id: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash 1214 Free', efforts: ['low', 'high', 'max'], notes: 'Free OpenCode route for DeepSeek V4.1 Flash.' },
  { id: 'opencode/big-pickle', name: 'Big Pickle', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/flint-v1.1-free', name: 'Flint v1.1 Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/hy4-flash-free', name: 'HY4 Flash Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/iceman-free', name: 'Iceman Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/mimo-v2.6-flash-free', name: 'MiMo v2.6 Flash Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/muse-ember-1.1-free', name: 'Meta Muse Ember 1.1 Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/nemotron-3.5-lightning-free', name: 'Nemotron 3.5 Lightning Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/nemotron-3.5-super-vl-free', name: 'Nemotron 3.5 Super VL Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/subq-savant-1.4-free', name: 'SubQ Savant 1.4 Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
  { id: 'opencode/tidepool-alpha-free', name: 'Tidepool Alpha Free', efforts: ['low', 'high', 'max'], notes: 'Observed free OpenCode model.' },
];

const DEEPAI_FALLBACK_SPECS = [
  { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash 1214', contextWindow: 320000, maxTokens: 131072, input: ['text', 'image'], reasoning: true, premier: false, theosPerRequest: '0' },
  { id: 'deepseek-v4.1-flash-fast', name: 'DeepSeek V4.1 Flash 1017 Fast', contextWindow: 320000, maxTokens: 131072, input: ['text', 'image'], reasoning: true, premier: true, theosPerRequest: '2' },
];

function toTheosNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

const DEEPAI_DISPLAY_NAMES = {
  'muse-ember': 'Meta Muse Ember 1.1',
};

function deepAiCatalogModel(raw) {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const overrideName = DEEPAI_DISPLAY_NAMES[id];
  const name = overrideName || (typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id);
  const theos = toTheosNumber(raw.theosPerRequest);
  const contextWindow = Number(raw.contextWindow);
  const maxTokens = Number(raw.maxTokens);
  return {
    id,
    provider: 'deepai',
    name,
    label: name,
    family: modelFamily(id, name),
    efforts: raw.reasoning === false ? [] : ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    contextWindow: Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : null,
    maxTokens: Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : null,
    reasoning: raw.reasoning !== false,
    input: Array.isArray(raw.input) && raw.input.length
      ? raw.input.filter((item) => typeof item === 'string' && item.trim())
      : ['text'],
    premier: raw.premier === true || theos > 0,
    theosPerRequest: theos,
    free: theos === 0,
    notes: theos === 0
      ? 'Free in DeepAI Code. No Theos per request.'
      : `${formatTheosAmount(theos)} Theos per request in DeepAI Code.`,
    source: 'DeepAI local model catalog',
  };
}

function readDeepAiPiModels() {
  try {
    const parsed = JSON.parse(readFileSync(DEEPAI_MODELS_JSON, 'utf8'));
    const models = parsed && parsed.providers && parsed.providers.deepai && parsed.providers.deepai.models;
    if (Array.isArray(models) && models.length) return models;
  } catch {
    // Fall through to the sealed catalog or the built-in fallback list.
  }
  return [];
}

function readDeepAiSealedCatalog() {
  try {
    const bytes = readFileSync(DEEPAI_CATALOG_BIN);
    const tag = bytes.subarray(0, 4).toString('latin1');
    let parsed = null;
    if (tag === 'DAS1') {
      const key = createHash('sha256').update('deepai-code saved secret v1').digest();
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(4, 16));
      decipher.setAuthTag(bytes.subarray(16, 32));
      const plain = Buffer.concat([decipher.update(bytes.subarray(32)), decipher.final()]);
      const inner = plain.subarray(0, 4).toString('latin1');
      if (inner === 'DAS2' || inner === 'DAS3') return []; // OS keychain sealed
      parsed = JSON.parse(plain.toString('utf8'));
    } else if (tag !== 'DAS2' && tag !== 'DAS3') {
      parsed = JSON.parse(bytes.toString('utf8'));
    }
    if (parsed && Array.isArray(parsed.models)) return parsed.models;
  } catch {
    // The sealed cache may be absent or locked to the OS keychain.
  }
  return [];
}

function readDeepAiModels() {
  const piModels = readDeepAiPiModels();
  const sealedModels = piModels.length ? [] : readDeepAiSealedCatalog();
  const source = piModels.length ? piModels : sealedModels;
  const rows = source.length ? source : DEEPAI_FALLBACK_SPECS;
  return rows
    .filter((model) => model && typeof model.id === 'string' && model.id.trim())
    .map(deepAiCatalogModel);
}

function normalizeEfforts(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  const efforts = [];
  for (const level of value) {
    const effort = typeof level === 'string' ? level : level && typeof level.effort === 'string' ? level.effort : '';
    const clean = effort.trim();
    if (clean && !efforts.includes(clean)) efforts.push(clean);
  }
  return efforts.length ? efforts : [...fallback];
}

function readCodexModels() {
  let cache = null;
  try {
    const parsed = JSON.parse(readFileSync(CODEX_CACHE, 'utf8'));
    if (Array.isArray(parsed && parsed.models)) cache = parsed.models;
  } catch {
    cache = null;
  }
  const byId = new Map();
  const bySlug = new Map();
  if (cache) {
    for (const model of cache) {
      if (!model || typeof model !== 'object') continue;
      if (typeof model.id === 'string') byId.set(model.id, model);
      if (typeof model.slug === 'string') bySlug.set(model.slug, model);
    }
  }
  return CODEX_SPECS.map((spec) => {
    const record = byId.get(spec.id) || bySlug.get(spec.id) || null;
    const name = record && typeof record.display_name === 'string' && record.display_name.trim()
      ? record.display_name.trim()
      : spec.name;
    return {
      id: spec.id,
      provider: 'codex',
      name,
      label: name,
      efforts: normalizeEfforts(record && record.supported_reasoning_levels, spec.efforts),
      defaultEffort: 'medium',
      contextWindow: 272000,
      notes: spec.notes,
    };
  });
}

function fixedModels(specs, provider, defaults) {
  return specs.map((spec) => ({
    id: spec.id,
    provider,
    name: spec.name,
    label: spec.name,
    efforts: [...(spec.efforts || defaults.efforts)],
    defaultEffort: spec.defaultEffort || defaults.defaultEffort,
    contextWindow: spec.contextWindow === undefined ? defaults.contextWindow : spec.contextWindow,
    notes: spec.notes || defaults.notes,
  }));
}

/**
 * Return the catalog for the providers that are actually available.
 * options.detected: iterable of provider ids (from local detection + ccusage).
 * options.include: extra provider ids to include (e.g. saved connections).
 * options.all: include every known provider regardless of detection.
 */
export function getCatalog(options = {}) {
  let active;
  if (options.all === true) {
    active = new Set(ALL_PROVIDERS.map((provider) => provider.id));
  } else {
    const detected = options.detected === undefined
      ? detectInstalledProviders().ids
      : Array.from(options.detected || []);
    active = new Set([...detected, ...Array.from(options.include || [])]);
  }

  const codexModels = active.has('codex') ? readCodexModels() : [];
  const claudeModels = active.has('claude')
    ? fixedModels(CLAUDE_SPECS, 'claude', {
        efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode', 'ultrathink'],
        defaultEffort: 'high',
        contextWindow: 200000,
      })
    : [];
  const freebuffModels = active.has('freebuff') ? FREEBUFF_SPECS.map((model) => ({ ...model })) : [];
  const opencodeModels = active.has('opencode')
    ? fixedModels(OPENCODE_SPECS, 'opencode', {
        efforts: ['low', 'high', 'max'],
        defaultEffort: 'high',
        contextWindow: null,
      })
    : [];
  const deepaiModels = active.has('deepai') ? readDeepAiModels() : [];

  return {
    providers: ALL_PROVIDERS.filter((provider) => active.has(provider.id)).map((provider) => ({
      ...provider,
      connect: { ...provider.connect },
    })),
    models: [
      ...deepaiModels,
      ...codexModels,
      ...claudeModels,
      ...freebuffModels,
      ...opencodeModels,
    ],
  };
}
