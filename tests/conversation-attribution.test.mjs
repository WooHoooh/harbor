

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const PROJECT_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))).replace(/\\/g, '/');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-attribution-'));
const dataDir = path.join(tempRoot, 'data');
const manicodeDir = path.join(tempRoot, 'manicode');
const deepaiDb = path.join(tempRoot, 'deepai.sqlite');
const opencodeDb = path.join(tempRoot, 'opencode.sqlite');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(manicodeDir, 'projects'), { recursive: true });

process.env.HARBOR_DATA_DIR = dataDir;
process.env.HARBOR_DEEPAI_DB = deepaiDb;
process.env.HARBOR_DEEPAI_THREADS = path.join(tempRoot, 'deepai-threads.json');
process.env.HARBOR_FREEBUFF_AGENTS = path.join(tempRoot, 'freebuff-agents.json');
process.env.HARBOR_MANICODE_DIR = manicodeDir;
process.env.HARBOR_OPENCODE_DB = opencodeDb;

function buildDeepAiFixture() {
  const db = new DatabaseSync(deepaiDb);
  db.exec(`
    CREATE TABLE orchestration_v2_projection_threads (
      thread_id TEXT PRIMARY KEY, title TEXT, created_at TEXT, updated_at TEXT,
      archived_at TEXT, deleted_at TEXT, payload_json TEXT
    );
    CREATE TABLE orchestration_v2_projection_messages (
      message_id TEXT, thread_id TEXT, role TEXT, payload_json TEXT,
      created_at TEXT, updated_at TEXT, streaming INTEGER
    );
    CREATE TABLE orchestration_v2_projection_runs (
      run_id TEXT, thread_id TEXT, ordinal INTEGER, provider TEXT, payload_json TEXT,
      status TEXT, requested_at TEXT, completed_at TEXT
    );
    CREATE TABLE orchestration_v2_projection_turn_items (
      turn_item_id TEXT, thread_id TEXT, type TEXT, status TEXT,
      payload_json TEXT, updated_at TEXT, ordinal INTEGER
    );
  `);
  const threadId = 'mcp:test-attribution';
  const run1 = 'run:thread:mcp%3Atest-attribution:ordinal:1';
  const run2 = 'run:thread:mcp%3Atest-attribution:ordinal:2';
  const now = '2026-12-18T10:00:00.000Z';
  db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, NULL, NULL, ?)').run(
    threadId,
    'Mixed models',
    now,
    now,
    JSON.stringify({
      modelSelection: { instanceId: 'deepai-deepseek', model: '["deepai","deepseek-v4.1-flash"]', options: [{ id: 'reasoning_effort', value: 'high' }] },
    }),
  );
  const insertMessage = db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?, ?, ?)');
  insertMessage.run('u1', threadId, 'user', JSON.stringify({ runId: run1, role: 'user', text: 'first prompt' }), '2026-12-18T10:00:01.000Z', '2026-12-18T10:00:01.000Z', 0);
  insertMessage.run('a1', threadId, 'assistant', JSON.stringify({ runId: run1, role: 'assistant', text: 'answer from Claude', streaming: false }), '2026-12-18T10:00:02.000Z', '2026-12-18T10:00:02.000Z', 0);
  insertMessage.run('u2', threadId, 'user', JSON.stringify({ runId: run2, role: 'user', text: 'second prompt' }), '2026-12-18T10:00:03.000Z', '2026-12-18T10:00:03.000Z', 0);
  insertMessage.run('a2', threadId, 'assistant', JSON.stringify({ runId: run2, role: 'assistant', text: 'answer from DeepSeek', streaming: true }), '2026-12-18T10:00:04.000Z', '2026-12-18T10:00:05.000Z', 1);
  const insertRun = db.prepare('INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, payload_json, status, requested_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const oldRun = 'run:thread:mcp%3Atest-attribution:ordinal:0';
  insertRun.run(oldRun, threadId, 0, 'deepai', JSON.stringify({
    id: oldRun, threadId, runId: oldRun,
    modelSelection: { instanceId: 'deepai', model: 'deepai/muse-ember', options: [{ id: 'thinking', value: 'max' }] },
  }), 'completed', '2026-12-10T23:18:00.000Z', '2026-12-10T23:18:02.000Z');
  insertRun.run(run1, threadId, 1, 'deepai', JSON.stringify({
    id: run1, threadId, runId: run1,
    modelSelection: { instanceId: 'deepai', model: 'deepai/claude-sonnet-5-5', options: [{ id: 'thinking', value: 'high' }] },
  }), 'completed', '2026-12-18T10:00:00.000Z', '2026-12-18T10:00:02.500Z');
  insertRun.run(run2, threadId, 2, 'deepai', JSON.stringify({
    id: run2, threadId, runId: run2,
    modelSelection: { instanceId: 'deepai-deepseek', model: '["deepai","deepseek-v4.1-flash"]', options: [{ id: 'reasoning_effort', value: 'max' }] },
  }), 'running', '2026-12-18T10:00:03.000Z', null);
  const insertItem = db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?, ?, ?)');
  insertItem.run('i-old-muse', threadId, 'reasoning', 'completed', JSON.stringify({
    runId: oldRun, text: 'Old Muse reasoning from a past run', streaming: true, updatedAt: '2026-12-10T23:18:01.000Z',
  }), '2026-12-10T23:18:01.000Z', 0);
  insertItem.run('i-reason', threadId, 'reasoning', 'in_progress', JSON.stringify({
    runId: run2, text: 'Checking the files now...', streaming: true, updatedAt: '2026-12-18T10:00:05.000Z',
  }), '2026-12-18T10:00:05.000Z', 1);
  insertItem.run('i-cmd', threadId, 'command_execution', 'in_progress', JSON.stringify({
    runId: run2, title: 'Ran command', input: 'node check.mjs', output: 'checking...', streaming: true, updatedAt: '2026-12-18T10:00:06.000Z',
  }), '2026-12-18T10:00:06.000Z', 2);
  insertItem.run('i-file', threadId, 'file_change', 'completed', JSON.stringify({
    runId: run2, title: 'Changed files', fileName: `${PROJECT_ROOT}/public/app.js`,
    oldStr: 'const oldValue = 1;', newStr: 'const newValue = 2;', updatedAt: '2026-12-18T10:00:05.500Z',
  }), '2026-12-18T10:00:05.500Z', 3);
  insertItem.run('i-handoff', threadId, 'handoff', 'completed', JSON.stringify({
    runId: run2, title: 'Provider handoff', updatedAt: '2026-12-18T10:00:06.000Z',
  }), '2026-12-18T10:00:06.000Z', 4);
  insertItem.run('i-notice', threadId, 'notification', 'completed', JSON.stringify({
    runId: run2, title: 'Context compacted', updatedAt: '2026-12-18T10:00:06.000Z',
  }), '2026-12-18T10:00:06.000Z', 5);

  const runningThreadId = 'mcp:test-running-without-reply';
  const runningOldRun = 'run:thread:mcp%3Atest-running-without-reply:ordinal:1';
  const runningNewRun = 'run:thread:mcp%3Atest-running-without-reply:ordinal:2';
  const fresh = new Date(Date.now() - 60000).toISOString();
  db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, NULL, NULL, ?)').run(
    runningThreadId, 'Running without reply', fresh, fresh,
    JSON.stringify({ modelSelection: { instanceId: 'deepai-deepseek', model: '["deepai","deepseek-v4.1-flash"]', options: [{ id: 'reasoning_effort', value: 'max' }] } }),
  );
  insertMessage.run('ru1', runningThreadId, 'user', JSON.stringify({ runId: runningOldRun, role: 'user', text: 'older prompt' }), '2026-12-10T23:18:00.000Z', '2026-12-10T23:18:00.000Z', 0);
  insertMessage.run('ra1', runningThreadId, 'assistant', JSON.stringify({ runId: runningOldRun, role: 'assistant', text: 'Old Muse answer', streaming: true }), '2026-12-10T23:18:01.000Z', '2026-12-10T23:18:01.500Z', 1);
  insertMessage.run('ru2', runningThreadId, 'user', JSON.stringify({ runId: runningNewRun, role: 'user', text: 'fresh prompt' }), fresh, fresh, 0);
  insertRun.run(runningOldRun, runningThreadId, 1, 'deepai', JSON.stringify({
    id: runningOldRun, threadId: runningThreadId, runId: runningOldRun,
    modelSelection: { instanceId: 'deepai', model: 'deepai/muse-ember', options: [{ id: 'thinking', value: 'max' }] },
  }), 'completed', '2026-12-10T23:18:00.000Z', '2026-12-10T23:18:02.000Z');
  insertRun.run(runningNewRun, runningThreadId, 2, 'deepai-deepseek', JSON.stringify({
    id: runningNewRun, threadId: runningThreadId, runId: runningNewRun,
    modelSelection: { instanceId: 'deepai-deepseek', model: '["deepai","deepseek-v4.1-flash"]', options: [{ id: 'reasoning_effort', value: 'max' }] },
  }), 'running', fresh, null);
  insertItem.run('ri-stale', runningThreadId, 'reasoning', 'completed', JSON.stringify({
    runId: runningOldRun, text: 'Old Muse reasoning from a dead run', streaming: true, updatedAt: '2026-12-10T23:18:01.000Z',
  }), '2026-12-10T23:18:01.000Z', 0);
  db.close();
}

function buildOpencodeFixture() {
  const db = new DatabaseSync(opencodeDb);
  db.exec(`
    CREATE TABLE session (
      id TEXT PRIMARY KEY, parent_id TEXT, title TEXT, directory TEXT, model TEXT,
      cost REAL, tokens_input INTEGER, tokens_output INTEGER, tokens_reasoning INTEGER,
      tokens_cache_read INTEGER, tokens_cache_write INTEGER, time_created INTEGER,
      time_updated INTEGER, time_compacting INTEGER
    );
    CREATE TABLE message (id TEXT, session_id TEXT, data TEXT, time_created INTEGER, time_updated INTEGER);
    CREATE TABLE part (message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER, time_updated INTEGER);
  `);
  const sessionId = 'ses_attribution1';
  db.prepare('INSERT INTO session VALUES (?, NULL, ?, ?, ?, 0, 10, 20, 0, 0, 0, ?, ?, NULL)').run(
    sessionId, 'Mixed OpenCode', PROJECT_ROOT, JSON.stringify({ id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: 'high' }), 1000, 5000,
  );
  const insertMessage = db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)');
  insertMessage.run('m1', sessionId, JSON.stringify({ role: 'user', model: { providerID: 'opencode', modelID: 'deepseek-v4.1-flash-free', variant: 'high' } }), 1100, 1100);
  insertMessage.run('m2', sessionId, JSON.stringify({ role: 'assistant', providerID: 'opencode', modelID: 'deepseek-v4.1-flash-free', variant: 'high' }), 1200, 1300);
  insertMessage.run('m3', sessionId, JSON.stringify({ role: 'user', model: { providerID: 'opencode', modelID: 'muse-ember-1.1-free', variant: 'max' } }), 2000, 2000);
  insertMessage.run('m4', sessionId, JSON.stringify({ role: 'assistant', providerID: 'opencode', modelID: 'muse-ember-1.1-free', variant: 'max', error: { name: 'ProviderError', data: { message: 'Rate limited' } } }), 2100, 2200);
  const insertPart = db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)');
  insertPart.run('m2', sessionId, JSON.stringify({ type: 'reasoning', text: 'OpenCode thought' }), 1210, 1210);
  insertPart.run('m2', sessionId, JSON.stringify({ type: 'text', text: 'OpenCode reply' }), 1220, 1220);
  insertPart.run('m2', sessionId, JSON.stringify({
    type: 'tool', tool: 'bash',
    state: { status: 'completed', input: { command: 'ls -la' }, output: 'file-a\nfile-b', time: { start: 1230, end: 1240 } },
  }), 1230, 1240);
  insertPart.run('m4', sessionId, JSON.stringify({
    type: 'tool', tool: 'edit',
    state: { status: 'running', input: { filePath: `${PROJECT_ROOT}/public/app.js` }, output: '' },
  }), 2300, 2300);
  db.close();
}

function buildFreebuffFixture() {
  const chatId = '2026-12-18T00-00-00.000Z';
  const dir = path.join(manicodeDir, 'projects', path.basename(PROJECT_ROOT), 'chats', chatId);
  fs.mkdirSync(dir, { recursive: true });
  const messages = [
    { id: 'u1', variant: 'user', content: 'first', timestamp: '10:00 AM' },
    {
      id: 'a1', variant: 'ai', timestamp: '10:00 AM', isComplete: true,
      blocks: [
        { type: 'text', textType: 'reasoning', content: 'Thought one' },
        { type: 'text', textType: 'text', content: 'First answer' },
        { type: 'tool', toolName: 'run_terminal_command', input: { command: 'echo hi' }, output: 'hi' },
      ],
    },
    { id: 'u2', variant: 'user', content: 'second', timestamp: '10:05 AM' },
    {
      id: 'a2', variant: 'ai', timestamp: '10:05 AM', isComplete: true,
      blocks: [
        { type: 'text', textType: 'text', content: 'Second answer' },
        { type: 'tool', toolName: 'write_file', input: { path: 'public/app.js' }, output: [{ type: 'content', content: { type: 'text', text: 'wrote rows' } }] },
      ],
    },
  ];
  fs.writeFileSync(path.join(dir, 'chat-messages.json'), JSON.stringify(messages, null, 2));
  fs.writeFileSync(path.join(dir, 'chat-title.txt'), 'Freebuff history');
  fs.writeFileSync(path.join(dir, 'chat-meta.json'), JSON.stringify({ messagesMtimeMs: 5000 }));
  fs.writeFileSync(path.join(manicodeDir, 'settings.json'), JSON.stringify({
    freebuffModel: 'deepseek/deepseek-v4-flash-fast',
    freebuffReasoningEfforts: { 'deepseek/deepseek-v4-flash-fast': 'max' },
  }));
  return { chatId, dir };
}

buildDeepAiFixture();
buildOpencodeFixture();
const freebuff = buildFreebuffFixture();
const conversations = await import('../conversations.mjs');

test.after(() => {
  try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch {   }
});

test('DeepAI replies keep the model of the run that wrote them', async () => {
  const conversation = await conversations.getConversation('deepai', 'mcp:test-attribution');
  assert.ok(conversation, 'DeepAI fixture conversation must load');
  const replies = conversation.messages.filter((message) => message.role === 'assistant');
  assert.equal(replies.length, 2);
  assert.equal(replies[0].model, 'claude-sonnet-5-5');
  assert.equal(replies[0].modelName, 'Claude Sonnet 5.5');
  assert.equal(replies[0].effort, 'high');
  assert.equal(replies[1].model, 'deepseek-v4.1-flash');
  assert.equal(replies[1].modelName, 'DeepSeek V4.1 Flash 1214');
  assert.equal(replies[1].effort, 'max');
  assert.equal(conversation.model, 'deepseek-v4.1-flash', 'thread model still reflects the current model');
  assert.equal(conversation.messages.length, 4, 'stale activity from an old run must not be appended as a new message');
  assert.equal(conversation.messages.some((message) => message.model === 'muse-ember'), false, 'old run model must not show up as a phantom agent');
  assert.equal(conversation.messages.some((message) => /Old Muse reasoning/.test(message.thinking || '')), false);
});

test('DeepAI old replies stay idle when the newest run has only a user message', async () => {
  const conversation = await conversations.getConversation('deepai', 'mcp:test-running-without-reply');
  assert.ok(conversation, 'DeepAI running fixture conversation must load');
  assert.equal(conversation.status, 'running');
  assert.equal(conversation.running, true);
  assert.equal(conversation.messages.length, 3, 'no phantom assistant message may be appended for the running run');
  const oldReply = conversation.messages.find((message) => message.role === 'assistant');
  assert.equal(oldReply.model, 'muse-ember');
  assert.equal(oldReply.streaming, false, 'the previous run must not be marked Working');
  assert.equal(oldReply.thinkingLive, false, 'stale reasoning from the previous run must not stay live');
  assert.match(oldReply.thinking, /Old Muse reasoning from a dead run/);
  assert.equal(conversation.messages.some((message) => message.role === 'assistant' && message.streaming), false);
});

test('DeepAI messages include live thinking, terminal execution, and code changes', async () => {
  const conversation = await conversations.getConversation('deepai', 'mcp:test-attribution');
  const reply = conversation.messages.filter((message) => message.role === 'assistant')[1];
  assert.equal(reply.thinking, 'Checking the files now...');
  assert.equal(reply.thinkingLive, true);
  assert.equal(reply.streaming, true, 'active run item marks the reply live');
  assert.equal(reply.tools.length, 1, 'lifecycle records must not appear as tool cards');
  const terminal = reply.tools.find((tool) => tool.type === 'command_execution');
  assert.ok(terminal, 'command execution must attach to the reply');
  assert.equal(reply.tools.some((tool) => /handoff|Context compacted/i.test(tool.toolName || '')), false);
  assert.equal(terminal.toolName, 'terminal');
  assert.equal(terminal.inputPreview, 'node check.mjs');
  assert.equal(terminal.outputPreview, 'checking...');
  assert.equal(terminal.status, 'running');
  assert.equal(reply.changes.length, 1);
  assert.equal(reply.changes[0].fileName, 'public/app.js');
  assert.match(reply.changes[0].oldStr, /oldValue/);
  assert.match(reply.changes[0].newStr, /newValue/);
});

test('OpenCode replies keep per-message models and running tool status', async () => {
  const conversation = await conversations.getConversation('opencode', 'ses_attribution1');
  assert.ok(conversation, 'OpenCode fixture conversation must load');
  const replies = conversation.messages.filter((message) => message.role === 'assistant');
  assert.equal(replies.length, 2);
  assert.equal(replies[0].model, 'opencode/deepseek-v4.1-flash-free');
  assert.equal(replies[0].effort, 'high');
  assert.equal(replies[0].tools[0].toolName, 'bash');
  assert.equal(replies[0].tools[0].inputPreview, 'ls -la');
  assert.equal(replies[0].tools[0].outputPreview, 'file-a\nfile-b');
  assert.equal(replies[1].model, 'opencode/muse-ember-1.1-free');
  assert.equal(replies[1].tools[0].status, 'running');
  assert.equal(replies[1].streaming, true);
  assert.deepEqual(replies[1].changedFiles, ['public/app.js']);
});

test('Freebuff keeps earlier replies on the old model after a model switch', async () => {
  const before = await conversations.getConversation('freebuff', freebuff.chatId);
  assert.ok(before, 'Freebuff fixture conversation must load');
  assert.equal(before.messages.filter((message) => message.role === 'assistant').length, 2);
  assert.equal(before.messages.filter((message) => message.role === 'assistant')[1].tools[0].outputPreview, 'wrote rows');
  const switched = await conversations.configureChatModel('freebuff', freebuff.chatId, 'deepseek/deepseek-v4-flash', 'high');
  assert.equal(switched.model, 'deepseek/deepseek-v4-flash');
  const afterSwitch = await conversations.getConversation('freebuff', freebuff.chatId);
  const oldReplies = afterSwitch.messages.filter((message) => message.role === 'assistant');
  assert.equal(oldReplies[0].model, 'deepseek/deepseek-v4-flash-fast', 'existing replies must not be relabeled');
  assert.equal(oldReplies[1].model, 'deepseek/deepseek-v4-flash-fast');

  const raw = JSON.parse(fs.readFileSync(path.join(freebuff.dir, 'chat-messages.json'), 'utf8'));
  raw.push({ id: 'u3', variant: 'user', content: 'third', timestamp: '10:10 AM' });
  raw.push({ id: 'a3', variant: 'ai', timestamp: '10:10 AM', isComplete: true, blocks: [{ type: 'text', textType: 'text', content: 'Third answer' }] });
  fs.writeFileSync(path.join(freebuff.dir, 'chat-messages.json'), JSON.stringify(raw, null, 2));
  const afterNewReply = await conversations.getConversation('freebuff', freebuff.chatId);
  const replies = afterNewReply.messages.filter((message) => message.role === 'assistant');
  assert.equal(replies.length, 3);
  assert.equal(replies[2].model, 'deepseek/deepseek-v4-flash');
  assert.equal(replies[2].modelName, 'DeepSeek V4.1 Flash');
});
