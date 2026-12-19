#!/usr/bin/env node
// harbor MCP stdio server (no dependencies).
// One call to swarm_spawn launches 3-10 top-level DeepAI Code conversations.
// Tools: swarm_spawn, swarm_status, swarm_wait, swarm_read, swarm_send, swarm_stop.

import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import {
  MIN_AGENTS, MAX_AGENTS, ROLE_NAMES, MODELS, EFFORTS, buildSpawnTasks, spawnBatch, statusInfo,
  waitThreads, readThreads, sendThread, interruptThreads, normalizeThreadIds,
} from './deepai-swarm.mjs';

const VERSION = '1.1.0';
const THREAD_IDS_SCHEMA = { type: 'array', minItems: 1, maxItems: MAX_AGENTS, items: { type: 'string' } };

const TOOLS = [
  {
    name: 'swarm_spawn',
    description: 'Spawn 3-10 top-level DeepAI Code agents in ONE call. Give a goal (optional count 3-10) or explicit agents. Enforces minimum 3, maximum 10, and the 10-agent running cap. cwd is required and must be the absolute project folder.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'Overall goal. The helper writes a role brief for each selected agent.' },
        count: { type: 'integer', minimum: MIN_AGENTS, maximum: MAX_AGENTS, description: 'Number of agents: 3 to 10 (default 3).' },
        roles: { type: 'array', items: { type: 'string', enum: ROLE_NAMES }, minItems: MIN_AGENTS, maxItems: MAX_AGENTS, uniqueItems: true, description: 'Explicit roles. Must match count and contain 3-10 unique roles.' },
        agents: {
          type: 'array', minItems: MIN_AGENTS, maxItems: MAX_AGENTS,
          items: {
            type: 'object',
            properties: {
              role: { type: 'string', enum: ROLE_NAMES },
              title: { type: 'string' },
              prompt: { type: 'string' },
            },
            required: ['prompt'],
          },
          description: 'Explicit jobs {role?, title?, prompt}. Use this instead of goal/count/roles.',
        },
        cwd: { type: 'string', description: 'REQUIRED absolute project folder for the agents.' },
        projectTitle: { type: 'string', description: 'Title for a newly registered project.' },
        model: { type: 'string', enum: Object.keys(MODELS), description: 'Default deepseek-v4.1-flash (DeepSeek V4.1 Flash 1017).' },
        effort: { type: 'string', enum: EFFORTS, description: 'Thinking effort. Default max.' },
      },
      required: ['cwd'],
      additionalProperties: false,
    },
  },
  {
    name: 'swarm_status',
    description: 'Check the DeepAI Code app, sign-in, running agents, free slots and valid roles.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'swarm_wait',
    description: 'Wait for one or more agent threads in one call. timeoutMs is 0 to 900000 (default 100000). Timed out agents keep working.',
    inputSchema: {
      type: 'object',
      properties: {
        threadIds: THREAD_IDS_SCHEMA,
        timeoutMs: { type: 'integer', minimum: 0, maximum: 900000 },
      },
      required: ['threadIds'],
      additionalProperties: false,
    },
  },
  {
    name: 'swarm_read',
    description: 'Read the last assistant reply from one or more agent threads in one call.',
    inputSchema: {
      type: 'object',
      properties: {
        threadIds: THREAD_IDS_SCHEMA,
        all: { type: 'boolean', description: 'Include all text messages.' },
      },
      required: ['threadIds'],
      additionalProperties: false,
    },
  },
  {
    name: 'swarm_send',
    description: 'Send a follow-up message to an existing agent conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string' },
        prompt: { type: 'string' },
        title: { type: 'string' },
      },
      required: ['threadId', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'swarm_stop',
    description: 'Interrupt one or more running agent threads in one call.',
    inputSchema: {
      type: 'object',
      properties: {
        threadIds: THREAD_IDS_SCHEMA,
        reason: { type: 'string' },
      },
      required: ['threadIds'],
      additionalProperties: false,
    },
  },
];

async function callSwarmTool(name, args = {}) {
  if (name === 'swarm_spawn') {
    if (!args.cwd || !path.isAbsolute(String(args.cwd))) throw new Error('cwd is required: pass the absolute project folder.');
    let stat = null;
    try { stat = fs.statSync(String(args.cwd)); } catch {}
    if (!stat || !stat.isDirectory()) throw new Error('cwd is not an existing folder: ' + args.cwd);
    if (!args.agents && !args.tasks && !args.goal) throw new Error('Provide goal (+ optional count 3-10 or roles), or agents with 3-10 items.');
    const tasks = buildSpawnTasks({ agents: args.agents, goal: args.goal, count: args.count, roles: args.roles });
    return spawnBatch({
      tasks,
      cwd: String(args.cwd),
      model: args.model,
      effort: args.effort,
      'project-title': args.projectTitle,
    });
  }
  if (name === 'swarm_status') return statusInfo();
  if (name === 'swarm_wait') return waitThreads(normalizeThreadIds(args.threadIds), { timeoutMs: args.timeoutMs });
  if (name === 'swarm_read') return readThreads(normalizeThreadIds(args.threadIds), { all: !!args.all });
  if (name === 'swarm_send') return sendThread(args.threadId, args.prompt, { title: args.title });
  if (name === 'swarm_stop') return interruptThreads(normalizeThreadIds(args.threadIds), { reason: args.reason });
  throw new Error('Unknown tool "' + name + '".');
}

function writeMessage(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleMessage(msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return;
  if (msg.id === undefined || msg.id === null) return; // notification
  const id = msg.id;
  try {
    if (msg.method === 'initialize') {
      const params = msg.params || {};
      writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'harbor', version: VERSION },
          instructions: 'DeepAI Code swarm control. Swarm size is ' + MIN_AGENTS + '-' + MAX_AGENTS + ' agents; max ' + MAX_AGENTS + ' running at once. Use swarm_spawn with cwd set to the project folder. One call launches multiple agents.',
        },
      });
      return;
    }
    if (msg.method === 'ping') {
      writeMessage({ jsonrpc: '2.0', id, result: {} });
      return;
    }
    if (msg.method === 'tools/list') {
      writeMessage({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }
    if (msg.method === 'tools/call') {
      const params = msg.params || {};
      try {
        const out = await callSwarmTool(params.name, params.arguments || {});
        const result = { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
        if (out && typeof out === 'object' && !Array.isArray(out)) result.structuredContent = out;
        if (out && out.ok === false) result.isError = true;
        writeMessage({ jsonrpc: '2.0', id, result });
      } catch (err) {
        const error = String((err && err.message) || err).slice(0, 1500);
        writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error }, null, 2) }],
            isError: true,
          },
        });
      }
      return;
    }
    writeMessage({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + msg.method } });
  } catch (err) {
    writeMessage({ jsonrpc: '2.0', id, error: { code: -32603, message: String((err && err.message) || err) } });
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); } catch { return; }
  handleMessage(msg).catch(() => {});
});
