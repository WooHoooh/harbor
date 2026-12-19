// scripts/freebuff-new.mjs - start one new Freebuff CLI chat from Harbor with a
// chosen model and reasoning effort. Reads { cwd, text, model, modelKey, effort,
// fixedEffort } from stdin, prints one JSON line once the message is accepted,
// then keeps the bridge alive until the turn finishes.
//
// The Freebuff CLI takes model and effort from its settings file, not from the
// bridge's /model and /reasoning slash commands (those only open pickers). Each
// turn runs with a temporary config folder that holds the chosen catalog key
// and effort, so Harbor never edits the user's real Freebuff settings.

import { spawn } from 'node:child_process';
import { createFreebuffSession } from './freebuff-session.mjs';
import { freebuffBridgePath, freebuffCliPath } from '../paths.mjs';

const BRIDGE = freebuffBridgePath();
const CLI = freebuffCliPath();
const ROOT = process.env.HARBOR_FREEBUFF_ROOT || process.cwd();
const TERMINAL = new Set(['completed', 'complete', 'done', 'failed', 'cancelled', 'canceled', 'rate_limited', 'error']);
const MAX_MODEL_CHARS = 200;
const MAX_EFFORT_CHARS = 20;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); } catch (error) { reject(error); }
    });
    process.stdin.on('error', reject);
  });
}

function bridgeError(result, fallback) {
  if (!result || typeof result !== 'object') return fallback;
  const message = typeof result.message === 'string' ? result.message : typeof result.error === 'string' ? result.error : '';
  const recovery = typeof result.recovery === 'string' && result.recovery.trim() ? ` ${result.recovery.trim()}` : '';
  return message ? `${message}${recovery}` : fallback;
}

class Bridge {
  constructor(configDir) {
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.child = spawn(process.execPath, [BRIDGE, 'serve'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      env: {
        ...process.env,
        FREEBUFF_PROJECT_ROOT: ROOT,
        FREEBUFF_MCP_CLI_MODE: 'pty',
        FREEBUFF_CLI_PATH: CLI,
        FREEBUFF_CONFIG_DIR: configDir,
      },
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let index;
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index).trim();
        this.buffer = this.buffer.slice(index + 1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id !== undefined && this.pending.has(message.id)) {
          const pending = this.pending.get(message.id);
          this.pending.delete(message.id);
          clearTimeout(pending.timer);
          pending.resolve(message);
        } else if (message.id !== undefined && message.method) {
          this.write({ jsonrpc: '2.0', id: message.id, result: {} });
        }
      }
    });
    this.child.on('exit', () => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Freebuff bridge exited.'));
      }
      this.pending.clear();
    });
  }
  write(value) {
    try { this.child.stdin.write(`${JSON.stringify(value)}\n`); } catch { /* ignore */ }
  }
  request(method, params, timeoutMs = 60000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Freebuff bridge timed out (${method}).`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }
  async init() {
    const response = await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'harbor-browser-chat', version: '1.0' },
    });
    if (response.error) throw new Error(response.error.message || 'Freebuff bridge initialize failed.');
    this.write({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }
  async tool(name, args, timeoutMs = 60000) {
    const response = await this.request('tools/call', { name, arguments: args }, timeoutMs);
    if (response.error) throw new Error(response.error.message || `${name} failed`);
    const result = response.result || {};
    if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
    const text = (result.content || []).filter((item) => item.type === 'text').map((item) => item.text).join('\n');
    try { return JSON.parse(text); } catch { return { text, isError: result.isError }; }
  }
  close() {
    try { this.child.kill(); } catch { /* ignore */ }
  }
}

async function main() {
  const input = await readStdin();
  const cwd = typeof input.cwd === 'string' && input.cwd.trim() ? input.cwd.trim() : ROOT;
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  const model = typeof input.model === 'string' ? input.model.trim().slice(0, MAX_MODEL_CHARS) : '';
  const modelKey = typeof input.modelKey === 'string' ? input.modelKey.trim().slice(0, 80) : '';
  const effort = typeof input.effort === 'string' ? input.effort.trim().toLowerCase().slice(0, MAX_EFFORT_CHARS) : '';
  const fixedEffort = Boolean(input.fixedEffort);
  if (!text) throw new Error('text is required.');
  if (model && !modelKey) throw new Error('Freebuff model key is missing. Pick the model again.');
  const session = createFreebuffSession({ modelKey, effort, fixedEffort });
  const bridge = new Bridge(session.configDir);
  try {
    await bridge.init();
    const created = await bridge.tool('create_thread', { cwd }, 120000);
    if (!created || created.ok === false) {
      throw new Error(bridgeError(created, 'Freebuff could not start a new chat.'));
    }
    const sessionId = typeof created.sessionId === 'string' ? created.sessionId : '';
    const threadId = typeof created.threadId === 'string' && created.threadId
      ? created.threadId
      : typeof created.backendSessionId === 'string' ? created.backendSessionId : '';
    if (!sessionId && !threadId) throw new Error('Freebuff did not return a session for the new chat.');
    const target = sessionId ? { sessionId } : { threadId };
    const sent = await bridge.tool('send_message', { ...target, text }, 60000);
    if (!sent || sent.ok === false) throw new Error(bridgeError(sent, 'Freebuff rejected the message.'));
    process.stdout.write(`${JSON.stringify({
      ok: true,
      threadId: threadId || null,
      sessionId: sessionId || null,
      turnId: sent.turnId || null,
      state: sent.state || 'running',
      model: model || null,
      modelKey: modelKey || null,
      effort: effort || null,
      modelVerification: modelKey ? 'configured' : 'default',
    })}\n`);
    const turnId = sent.turnId;
    if (!turnId) return;
    for (let i = 0; i < 600; i += 1) {
      await sleep(3000);
      let got;
      try {
        got = await bridge.tool('get_turn', { turnId, limit: 10 }, 30000);
      } catch {
        continue;
      }
      const state = String((got && got.turn && got.turn.state) || (got && got.state) || '').toLowerCase();
      if (TERMINAL.has(state)) return;
    }
  } finally {
    bridge.close();
    await session.cleanup();
  }
}

main().catch((error) => {
  try {
    process.stdout.write(`${JSON.stringify({ ok: false, error: (error && error.message) || String(error) })}\n`);
  } catch { /* ignore */ }
  process.exitCode = 1;
});
