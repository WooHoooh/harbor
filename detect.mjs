// Local provider detection for Harbor. Read-only filesystem probes. Claude is
// only reported when real Claude usage data exists; an empty ~/.claude folder
// alone is not evidence that Claude is installed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const ORDER = ['codex', 'freebuff', 'opencode', 'deepai', 'copilot', 'claude'];

function exists(target) {
  try { return fs.existsSync(target); } catch { return false; }
}

function hasFile(root, predicate, maxDepth = 5) {
  let found = false;
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length && !found) {
    const { dir, depth } = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && predicate(entry.name)) { found = true; break; }
      if (entry.isDirectory() && depth < maxDepth) stack.push({ dir: full, depth: depth + 1 });
    }
  }
  return found;
}

function localDetection() {
  const codexRoot = process.env.CODEX_HOME || path.join(HOME, '.codex');
  const codexSessions = path.join(codexRoot, 'sessions');
  const codexArchived = path.join(codexRoot, 'archived_sessions');
  const codexDetected = (exists(codexSessions) && hasFile(codexSessions, (name) => /\.jsonl(\.zst)?$/i.test(name), 7))
    || (exists(codexArchived) && hasFile(codexArchived, (name) => /\.jsonl(\.zst)?$/i.test(name), 4));

  const freebuffCli = path.join(HOME, '.config', 'manicode', 'freebuff.exe');
  const freebuffProjects = path.join(HOME, '.config', 'manicode', 'projects');
  const freebuffDetected = exists(freebuffCli) || (exists(freebuffProjects) && hasFile(freebuffProjects, (name) => name === 'chat-messages.json', 6));

  const opencodeDb = path.join(HOME, '.local', 'share', 'opencode', 'opencode.db');
  const opencodeDetected = exists(opencodeDb);

  const deepaiBase = path.join(HOME, '.deepai-code', 'userdata');
  const deepaiPi = path.join(deepaiBase, 'deepai', 'pi', 'deepai', 'sessions');
  const deepaiDsh = path.join(deepaiBase, 'deepai', 'dsh', 'sessions');
  const deepaiDetected = exists(path.join(deepaiBase, 'statev2.sqlite'))
    || exists(path.join(deepaiBase, 'server-runtime.json'))
    || (exists(deepaiPi) && hasFile(deepaiPi, (name) => name.endsWith('.jsonl'), 5))
    || (exists(deepaiDsh) && hasFile(deepaiDsh, (name) => name.includes('session'), 6));

  const copilotState = path.join(HOME, '.copilot', 'session-state');
  const copilotDetected = exists(copilotState) && hasFile(copilotState, (name) => name === 'events.jsonl', 4);

  const claudeRoot = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
  const claudeProjects = path.join(claudeRoot, 'projects');
  const claudeDetected = exists(claudeProjects) && hasFile(claudeProjects, (name) => name.endsWith('.jsonl'), 6);

  return {
    codex: { detected: codexDetected, sources: [codexSessions], reason: codexDetected ? 'Codex session files found' : 'No Codex session files found' },
    freebuff: { detected: freebuffDetected, sources: [freebuffCli], reason: freebuffDetected ? 'Freebuff CLI found' : 'Freebuff CLI not found' },
    opencode: { detected: opencodeDetected, sources: [opencodeDb], reason: opencodeDetected ? 'OpenCode database found' : 'OpenCode database not found' },
    deepai: { detected: deepaiDetected, sources: [deepaiBase], reason: deepaiDetected ? 'DeepAI Code local data found' : 'DeepAI Code local data not found' },
    copilot: { detected: copilotDetected, sources: [copilotState], reason: copilotDetected ? 'Copilot session events found' : 'Copilot session events not found' },
    claude: { detected: claudeDetected, sources: [claudeProjects], reason: claudeDetected ? 'Claude usage files found' : 'No Claude usage data found' },
  };
}

/**
 * Detect which providers exist on this machine. `ccusage` is the optional
 * `providers` object from collectors/ccusage.mjs; its `detected` flags are
 * merged with local filesystem evidence so the catalog only lists providers
 * that are actually present.
 */
export function detectInstalledProviders(options = {}) {
  const local = localDetection();
  const programs = {};
  for (const id of ORDER) {
    const base = local[id];
    const usage = options.ccusage && typeof options.ccusage === 'object' ? options.ccusage[id] : null;
    const fromUsage = Boolean(usage && usage.detected);
    const sources = Array.from(new Set([
      ...(base.sources || []),
      ...(usage && Array.isArray(usage.sources) ? usage.sources : []),
    ]));
    programs[id] = {
      detected: Boolean(base.detected || fromUsage),
      local: Boolean(base.detected),
      viaCcusage: fromUsage,
      sources,
      reason: fromUsage && usage && typeof usage.totalTokens === 'number' && usage.totalTokens > 0
        ? 'Usage found in ccusage'
        : base.reason,
    };
  }
  return { ids: ORDER.filter((id) => programs[id].detected), programs };
}
