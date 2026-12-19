




import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', 'Cache', 'GPUCache', 'Code Cache']);

function envValue(env, name) {
  const value = env && Object.prototype.hasOwnProperty.call(env, name) ? env[name] : process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function expandHome(value, home) {
  if (!value) return '';
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2));
  return value;
}

function splitList(value, platform) {
  if (!value) return [];
  const separator = platform === 'win32' ? /[;,]/ : /[:,]/;
  return value.split(separator).map((item) => item.trim()).filter(Boolean);
}

function envPaths(env, name, home, platform, options = {}) {
  const raw = envValue(env, name);
  if (!raw) return [];
  const values = options.single ? [raw] : splitList(raw, platform);
  return values.map((item) => expandHome(item, home)).filter(Boolean);
}

function uniquePaths(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    if (!value) continue;
    const resolved = path.resolve(value);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
  }
  return out;
}

function statType(target) {
  try {
    const info = fs.statSync(target);
    if (info.isFile()) return 'file';
    if (info.isDirectory()) return 'dir';
  } catch {

  }
  return '';
}

function expandGlobRoots(values, pattern) {
  let current = values.slice();
  for (const segment of pattern.split('/').filter(Boolean)) {
    if (segment === '*') {
      const next = [];
      for (const dir of current) {
        if (statType(dir) !== 'dir') continue;
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { entries = []; }
        for (const entry of entries) {
          if (entry.isDirectory()) next.push(path.join(dir, entry.name));
        }
      }
      current = next;
    } else {
      current = current.map((dir) => path.join(dir, segment));
    }
  }
  return current;
}

function searchRoot(root, predicate, maxDepth, limit, found) {
  const type = statType(root);
  if (!type) return;
  if (type === 'file') {
    if (predicate(path.basename(root), path.basename(root), root)) found.add(path.resolve(root));
    return;
  }
  const queue = [{ dir: root, rel: '', depth: 0 }];
  while (queue.length && found.size < limit) {
    const { dir, rel, depth } = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (found.size >= limit) break;
      const full = path.join(dir, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (depth < maxDepth) queue.push({ dir: full, rel: childRel, depth: depth + 1 });
      } else if (entry.isFile()) {
        if (predicate(entry.name, childRel, full)) found.add(path.resolve(full));
      }
    }
  }
}

function configDirs(ctx, name) {
  const { home, env, platform } = ctx;
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [path.join(appData, name), path.join(home, '.config', name)];
  }
  if (platform === 'darwin') {
    return [
      path.join(home, 'Library', 'Application Support', name),
      path.join(home, '.config', name),
    ];
  }
  return [path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), name), path.join(home, '.config', name)];
}

function dataRoots(ctx) {
  const { home, env, platform } = ctx;
  const dataHome = env.XDG_DATA_HOME || (platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support')
    : platform === 'win32'
      ? (env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'))
      : path.join(home, '.local', 'share'));
  return uniquePaths([dataHome, path.join(home, '.local', 'share')]);
}

function dataDir(ctx, ...parts) {
  return uniquePaths(dataRoots(ctx).map((root) => path.join(root, ...parts)));
}

function sourceRoots(ctx, envNames, defaults, options = {}) {
  const configured = [];
  for (const name of envNames) {
    configured.push(...envPaths(ctx.env, name, ctx.home, ctx.platform, options));
  }
  return uniquePaths(configured.length ? configured : defaults);
}

function editorGlobalStorageRoots(ctx) {
  const { home, env, platform } = ctx;
  const editors = ['Code', 'Code - Insiders', 'Cursor', 'Windsurf', 'VSCodium'];
  const bases = [
    ...(platform === 'darwin' ? [path.join(home, 'Library', 'Application Support')] : []),
    path.join(env.XDG_CONFIG_HOME || path.join(home, '.config')),
    env.APPDATA || path.join(home, 'AppData', 'Roaming'),
    path.join(home, '.config'),
  ];
  const roots = [];
  for (const base of uniquePaths(bases)) {
    for (const editor of editors) {
      roots.push(path.join(base, editor, 'User', 'globalStorage', 'saoudrizwan.claude-dev'));
    }
  }
  return uniquePaths(roots);
}

function antigravityRoots(ctx) {
  const { home, env, platform } = ctx;
  const configured = envPaths(env, 'ANTIGRAVITY_DATA_DIR', home, platform);
  if (configured.length) return configured;
  const roots = [
    path.join(home, '.gemini', 'antigravity'),
    path.join(home, '.gemini', 'antigravity-cli'),
    path.join(home, '.gemini', 'antigravity-ide'),
    path.join(home, '.gemini', 'antigravity-backup'),
    path.join(home, '.gemini', 'antigravity-acp'),
    path.join(home, '.config', 'antigravity'),
    path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'antigravity'),
  ];
  const orca = envPaths(env, 'ORCA_USER_DATA_PATH', home, platform, { single: true });
  roots.push(...(orca.length ? orca : configDirs(ctx, 'orca')));
  roots.push(...expandGlobRoots([path.join(home, '.gemini', 'sessions')], '*'));
  const t3Home = uniquePaths([
    ...envPaths(env, 'T3CODE_HOME', home, platform, { single: true }),
    path.join(home, '.t3'),
  ]);
  for (const base of t3Home) {
    roots.push(...expandGlobRoots([path.join(base, 'userdata', 'providers', 'antigravity')], '*')
      .map((dir) => path.join(dir, 'antigravity-acp')));
    roots.push(...expandGlobRoots([path.join(base, 'dev', 'providers', 'antigravity')], '*')
      .map((dir) => path.join(dir, 'antigravity-acp')));
  }
  return uniquePaths(roots);
}

function deepAiPiSessions(ctx) {
  return envPaths(ctx.env, 'HARBOR_DEEPAI_PI_DIR', ctx.home, ctx.platform, { single: true })
    .concat([path.join(ctx.home, '.deepai-code', 'userdata', 'deepai', 'pi', 'deepai', 'sessions')]);
}



export const USAGE_SOURCES = [
  {
    id: 'opencode',
    name: 'OpenCode',
    ccusage: true,
    env: ['OPENCODE_DATA_DIR'],
    roots: (ctx) => {
      const configured = envPaths(ctx.env, 'OPENCODE_DATA_DIR', ctx.home, ctx.platform);
      if (configured.length) return configured;
      const xdg = envValue(ctx.env, 'XDG_DATA_HOME');
      return uniquePaths([
        ...(xdg ? [path.join(xdg, 'opencode')] : []),
        path.join(ctx.home, '.local', 'share', 'opencode'),
      ]);
    },
    match: (name, rel) => name === 'opencode.db'
      || /^opencode-[a-z0-9_-]+\.db$/i.test(name)
      || (name.endsWith('.json') && rel.includes('/storage/message/')),
    maxDepth: 6,
  },
  {
    id: 'deepai',
    name: 'DeepAI',
    ccusage: false,
    env: ['HARBOR_DEEPAI_PI_DIR'],
    roots: (ctx) => uniquePaths([
      ...envPaths(ctx.env, 'HARBOR_DEEPAI_DATA_DIR', ctx.home, ctx.platform, { single: true }),
      ...(envValue(ctx.env, 'HARBOR_DEEPAI_PI_DIR') ? [] : [path.join(ctx.home, '.deepai-code', 'userdata')]),
    ]),
    match: (name, rel) => rel === 'statev2.sqlite'
      || rel === 'server-runtime.json'
      || (name.endsWith('.jsonl') && rel.includes('/pi/deepai/sessions/'))
      || (rel.includes('/dsh/sessions/') && name.includes('session')),
    maxDepth: 8,
  },
  {
    id: 'freebuff',
    name: 'Freebuff',
    ccusage: false,
    env: ['FREEBUFF_DATA_DIR'],
    roots: (ctx) => sourceRoots(ctx, ['FREEBUFF_DATA_DIR'], [path.join(ctx.home, '.config', 'manicode')]),
    match: (name, rel) => name === 'freebuff.exe'
      || name === 'freebuff'
      || (name === 'chat-messages.json' && rel.includes('projects')),
    maxDepth: 7,
  },
  {
    id: 'codex',
    name: 'Codex',
    ccusage: true,
    env: ['CODEX_HOME'],
    roots: (ctx) => sourceRoots(ctx, ['CODEX_HOME'], [path.join(ctx.home, '.codex')], { single: true }),
    match: (name, rel) => /\.jsonl(\.zst)?$/i.test(name)
      && (rel.includes('sessions/') || rel.includes('archived_sessions/') || /^(sessions|archived_sessions)\//.test(rel)),
    maxDepth: 8,
  },
  {
    id: 'claude',
    name: 'Claude',
    ccusage: true,
    env: ['CLAUDE_CONFIG_DIR'],
    roots: (ctx) => {
      const configured = envPaths(ctx.env, 'CLAUDE_CONFIG_DIR', ctx.home, ctx.platform);
      if (configured.length) return configured;
      return uniquePaths([
        path.join(ctx.home, '.claude'),
        path.join(ctx.env.XDG_CONFIG_HOME || path.join(ctx.home, '.config'), 'claude'),
        path.join(ctx.home, '.config', 'claude'),
      ]);
    },
    match: (name, rel) => name.endsWith('.jsonl') && rel.includes('projects/'),
    rootBasenameMatch: 'projects',
    maxDepth: 7,
  },
  {
    id: 'copilot',
    name: 'Copilot',
    ccusage: true,
    env: ['COPILOT_HOME', 'COPILOT_OTEL_FILE_EXPORTER_PATH'],
    roots: (ctx) => {
      const roots = sourceRoots(ctx, ['COPILOT_HOME'], [path.join(ctx.home, '.copilot')], { single: true });
      const otel = envValue(ctx.env, 'COPILOT_OTEL_FILE_EXPORTER_PATH');
      if (otel) roots.push(expandHome(otel, ctx.home));
      return uniquePaths(roots);
    },
    match: (name, rel) => (name === 'events.jsonl' && rel.includes('session-state/'))
      || (name.endsWith('.jsonl') && rel.includes('otel/'))
      || name === 'session-store.db',
    maxDepth: 6,
  },
  {
    id: 'amp',
    name: 'Amp',
    ccusage: true,
    env: ['AMP_DATA_DIR'],
    roots: (ctx) => sourceRoots(ctx, ['AMP_DATA_DIR'], [path.join(ctx.home, '.local', 'share', 'amp')]),
    match: (name, rel) => /^T-.*\.json$/i.test(name) && rel.includes('threads/'),
    maxDepth: 4,
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    ccusage: true,
    env: ['ANTIGRAVITY_DATA_DIR', 'ORCA_USER_DATA_PATH', 'T3CODE_HOME'],
    roots: antigravityRoots,
    match: (name) => name.endsWith('.db'),
    maxDepth: 6,
  },
  {
    id: 'cline',
    name: 'Cline',
    ccusage: true,
    env: ['CLINE_DATA_DIR'],
    roots: (ctx) => {
      const configured = envPaths(ctx.env, 'CLINE_DATA_DIR', ctx.home, ctx.platform);
      return uniquePaths(configured.length ? configured : [path.join(ctx.home, '.cline'), ...editorGlobalStorageRoots(ctx)]);
    },
    match: (name) => name === 'ui_messages.json' || name.endsWith('.messages.json'),
    maxDepth: 8,
  },
  {
    id: 'codebuff',
    name: 'Codebuff',
    ccusage: true,
    env: ['CODEBUFF_DATA_DIR'],
    roots: (ctx) => {
      const configured = envPaths(ctx.env, 'CODEBUFF_DATA_DIR', ctx.home, ctx.platform);
      if (configured.length) {
        return uniquePaths(configured.map((root) => (path.basename(root) === 'projects' ? root : path.join(root, 'projects'))));
      }



      return uniquePaths([
        path.join(ctx.home, '.config', 'manicode-dev'),
        path.join(ctx.home, '.config', 'manicode-staging'),
      ]);
    },
    match: (name, rel) => name === 'chat-messages.json' && rel.includes('projects'),
    maxDepth: 7,
  },
  {
    id: 'droid',
    name: 'Droid',
    ccusage: true,
    env: ['DROID_SESSIONS_DIR'],
    roots: (ctx) => sourceRoots(ctx, ['DROID_SESSIONS_DIR'], [path.join(ctx.home, '.factory', 'sessions')]),
    match: (name) => name.endsWith('.settings.json'),
    maxDepth: 8,
  },
  {
    id: 'dsh',
    name: 'DeepSeek Harness',
    ccusage: true,
    env: ['DSH_HOME'],
    roots: (ctx) => sourceRoots(ctx, ['DSH_HOME'], [path.join(ctx.home, '.dsh')]),
    match: (name, rel) => rel.includes('sessions/') && (/^session\.v?\d*\.?jsonl(\.zstd)?$/i.test(name) || name === 'session.jsonl'),
    maxDepth: 7,
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    ccusage: true,
    env: ['GEMINI_DATA_DIR', 'GEMINI_CLI_HOME'],
    roots: (ctx) => {
      const configured = envPaths(ctx.env, 'GEMINI_DATA_DIR', ctx.home, ctx.platform);
      if (configured.length) return configured;
      const cliHome = envPaths(ctx.env, 'GEMINI_CLI_HOME', ctx.home, ctx.platform, { single: true });
      return uniquePaths([
        ...cliHome.flatMap((root) => [path.join(root, 'tmp'), path.join(root, '.gemini', 'tmp')]),
        path.join(ctx.home, '.gemini', 'tmp'),
      ]);
    },
    match: (name) => name.endsWith('.json') || name.endsWith('.jsonl'),
    maxDepth: 7,
  },
  {
    id: 'goose',
    name: 'Goose',
    ccusage: true,
    env: ['GOOSE_PATH_ROOT'],
    roots: (ctx) => {
      const configured = envPaths(ctx.env, 'GOOSE_PATH_ROOT', ctx.home, ctx.platform, { single: true });
      if (configured.length) return configured.map((root) => path.join(root, 'data', 'sessions'));
      return [
        ...dataDir(ctx, 'goose', 'sessions'),
        ...dataDir(ctx, 'Block', 'goose', 'sessions'),
        path.join(ctx.home, '.local', 'share', 'goose', 'sessions'),
        path.join(ctx.home, '.local', 'share', 'Block', 'goose', 'sessions'),
      ];
    },
    match: (name) => name === 'sessions.db',
    maxDepth: 3,
  },
  {
    id: 'grok',
    name: 'Grok',
    ccusage: true,
    env: ['GROK_HOME'],
    roots: (ctx) => sourceRoots(ctx, ['GROK_HOME'], [path.join(ctx.home, '.grok')], { single: true }),
    match: (name, rel) => name.endsWith('.jsonl') && rel.includes('sessions/'),
    maxDepth: 6,
  },
  {
    id: 'hermes',
    name: 'Hermes',
    ccusage: true,
    env: ['HERMES_HOME'],
    roots: (ctx) => sourceRoots(ctx, ['HERMES_HOME'], [path.join(ctx.home, '.hermes')]),
    match: (name) => name === 'state.db',
    maxDepth: 3,
  },
  {
    id: 'kilo',
    name: 'Kilo',
    ccusage: true,
    env: ['KILO_DATA_DIR'],
    roots: (ctx) => sourceRoots(ctx, ['KILO_DATA_DIR'], [path.join(ctx.home, '.local', 'share', 'kilo')]),
    match: (name) => name === 'kilo.db',
    maxDepth: 3,
  },
  {
    id: 'kimi',
    name: 'Kimi',
    ccusage: true,
    env: ['KIMI_DATA_DIR'],
    roots: (ctx) => sourceRoots(ctx, ['KIMI_DATA_DIR'], [
      path.join(ctx.home, '.kimi'),
      path.join(ctx.home, '.kimi-code'),
    ]),
    match: (name) => name === 'wire.jsonl',
    maxDepth: 8,
  },
  {
    id: 'openclaw',
    name: 'OpenClaw',
    ccusage: true,
    env: ['OPENCLAW_DIR'],
    roots: (ctx) => sourceRoots(ctx, ['OPENCLAW_DIR'], [
      path.join(ctx.home, '.openclaw'),
      path.join(ctx.home, '.clawdbot'),
      path.join(ctx.home, '.moltbot'),
      path.join(ctx.home, '.moldbot'),
    ]),
    match: (name) => /\.jsonl(\.deleted\.|\.reset\.)?/i.test(name) || name === 'openclaw-agent.sqlite',
    maxDepth: 8,
  },
  {
    id: 'pi',
    name: 'Pi',
    ccusage: true,


    env: ['PI_AGENT_DIR', 'PI_CODING_AGENT_DIR'],
    roots: (ctx) => {
      const configured = [];
      for (const name of ['PI_AGENT_DIR', 'PI_CODING_AGENT_DIR']) {
        for (const root of envPaths(ctx.env, name, ctx.home, ctx.platform)) {
          configured.push(path.basename(root) === 'sessions' ? root : path.join(root, 'sessions'));
        }
      }
      if (configured.length) return uniquePaths(configured);
      return uniquePaths([
        path.join(ctx.home, '.pi', 'agent', 'sessions'),
      ]);
    },
    match: (name) => name.endsWith('.jsonl'),
    maxDepth: 9,
  },
  {
    id: 'qwen',
    name: 'Qwen',
    ccusage: true,
    env: ['QWEN_DATA_DIR'],
    roots: (ctx) => sourceRoots(ctx, ['QWEN_DATA_DIR'], [path.join(ctx.home, '.qwen')]),
    match: (name, rel) => name.endsWith('.jsonl') && rel.includes('projects/'),
    maxDepth: 8,
  },
  {
    id: 'zcode',
    name: 'ZCode',
    ccusage: true,
    env: ['ZCODE_HOME'],
    roots: (ctx) => sourceRoots(ctx, ['ZCODE_HOME'], [path.join(ctx.home, '.zcode')]),
    match: (name, rel) => name === 'db.sqlite' && rel.includes('cli/db/'),
    maxDepth: 5,
  },
];

const SOURCE_MAP = new Map(USAGE_SOURCES.map((source) => [source.id, source]));

export function usageSourceDefinition(id) {
  return SOURCE_MAP.get(String(id || '').trim().toLowerCase()) || null;
}

export function usageSourceName(id) {
  const source = usageSourceDefinition(id);
  return source ? source.name : String(id || '');
}

export function usageSourceIds() {
  return USAGE_SOURCES.map((source) => source.id);
}

export function ccusageSourceIds() {
  return USAGE_SOURCES.filter((source) => source.ccusage).map((source) => source.id);
}





export function detectUsageSources(options = {}) {
  const ctx = {
    home: options.home || os.homedir(),
    env: options.env || process.env,
    platform: options.platform || process.platform,
  };
  const sources = [];
  const programs = {};
  const ids = [];
  for (const source of USAGE_SOURCES) {
    let roots = [];
    try { roots = uniquePaths(source.roots(ctx) || []); } catch { roots = []; }
    const found = new Set();
    const limit = 40;
    for (const root of roots) {
      if (found.size >= limit) break;
      const base = statType(root) === 'dir' ? path.basename(root).toLowerCase() : '';
      const match = source.rootBasenameMatch && base === source.rootBasenameMatch
        ? (name) => source.match(name, `${source.rootBasenameMatch}/${name}`, path.join(root, name))
        : (name, rel, full) => source.match(name, rel, full);
      searchRoot(root, match, source.maxDepth || 6, limit, found);
    }
    let paths = Array.from(found);
    if (source.id === 'pi') {

      const deepAiHome = path.resolve(ctx.home, '.deepai-code');
      const textKey = (value) => (ctx.platform === 'win32' ? value.toLowerCase() : value);
      const deepAiKey = textKey(deepAiHome);
      paths = paths.filter((file) => {
        const key = textKey(path.resolve(file));
        return key !== deepAiKey && !key.startsWith(deepAiKey + path.sep);
      });
    }
    const detected = paths.length > 0;
    const entry = {
      id: source.id,
      name: source.name,
      ccusage: Boolean(source.ccusage),
      env: source.env ? source.env.slice() : [],
      detected,
      sources: paths,
      roots,
      reason: detected
        ? `${source.name} usage files found`
        : `No ${source.name} usage files found`,
    };
    sources.push(entry);
    programs[source.id] = {
      detected,
      local: detected,
      viaCcusage: false,
      sources: paths,
      reason: entry.reason,
    };
    if (detected) ids.push(source.id);
  }
  return { sources, ids, programs };
}
