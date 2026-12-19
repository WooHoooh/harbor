// DeepAI run status tests for conversations.mjs.
// A DeepAI turn stays "running" between steps while its latest run row is
// running and fresh, even after an intermediate assistant note + tool result.
// Uses a temporary SQLite fixture only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harbor-run-status-'));
const deepaiDb = path.join(tempRoot, 'deepai.sqlite');
process.env.HARBOR_DATA_DIR = path.join(tempRoot, 'data');
process.env.HARBOR_DEEPAI_DB = deepaiDb;
process.env.HARBOR_DEEPAI_THREADS = path.join(tempRoot, 'deepai-threads.json');
process.env.HARBOR_FREEBUFF_AGENTS = path.join(tempRoot, 'freebuff-agents.json');
process.env.HARBOR_MANICODE_DIR = path.join(tempRoot, 'manicode');
process.env.HARBOR_OPENCODE_DB = path.join(tempRoot, 'opencode.sqlite');
fs.mkdirSync(process.env.HARBOR_DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(process.env.HARBOR_MANICODE_DIR, 'projects'), { recursive: true });

const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const MODEL = '["deepai","deepseek-v4.1-flash"]';
const THREAD_PAYLOAD = JSON.stringify({
  modelSelection: { instanceId: 'deepai-deepseek', model: MODEL, options: [{ id: 'reasoning_effort', value: 'max' }] },
});

const RUNNING_ID = 'mcp:test-running-between';
const DONE_ID = 'mcp:test-run-completed';
const STALE_ID = 'mcp:test-run-stale';
const FRESH_ID = 'mcp:test-run-starting';

function buildFixture() {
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
      run_id TEXT, thread_id TEXT, ordinal INTEGER, provider TEXT, status TEXT,
      requested_at TEXT, completed_at TEXT, payload_json TEXT
    );
    CREATE TABLE orchestration_v2_projection_turn_items (
      turn_item_id TEXT, thread_id TEXT, type TEXT, status TEXT,
      payload_json TEXT, updated_at TEXT, ordinal INTEGER
    );
  `);
  const addThread = db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, NULL, NULL, ?)');
  const addMessage = db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?, ?, ?)');
  const addRun = db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const addItem = db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?, ?, ?)');
  const runPayload = (runId) => JSON.stringify({
    id: runId, runId, modelSelection: { instanceId: 'deepai-deepseek', model: MODEL, options: [] },
  });

  // 1. Real shape of the bug: assistant wrote a note, a tool command completed
  // after it, and the run row is still running.
  const runId = 'run:thread:mcp%3Atest-running-between:ordinal:1';
  const started = ago(12);
  const noteAt = ago(3);
  const toolAt = ago(1);
  addThread.run(RUNNING_ID, 'Running between steps', started, toolAt, THREAD_PAYLOAD);
  addMessage.run('run-u1', RUNNING_ID, 'user', JSON.stringify({ runId, role: 'user', text: 'fix it' }), started, started, 0);
  addMessage.run('run-a1', RUNNING_ID, 'assistant', JSON.stringify({ runId, role: 'assistant', text: 'Next I will run the tests.', streaming: false }), noteAt, noteAt, 0);
  addRun.run(runId, RUNNING_ID, 1, 'deepai-deepseek', 'running', started, null, runPayload(runId));
  addItem.run('run-i1', RUNNING_ID, 'command_execution', 'completed', JSON.stringify({
    runId, title: 'Ran command', command: 'node check.mjs', updatedAt: toolAt,
  }), toolAt, 1);

  // 2. Same message shape, but the run completed: a finished chat stays finished.
  const doneRun = 'run:thread:mcp%3Atest-run-completed:ordinal:1';
  const doneStart = ago(40);
  const doneReply = ago(35);
  const doneEnd = ago(34);
  addThread.run(DONE_ID, 'Finished run', doneStart, doneEnd, THREAD_PAYLOAD);
  addMessage.run('done-u1', DONE_ID, 'user', JSON.stringify({ runId: doneRun, role: 'user', text: 'hello' }), doneStart, doneStart, 0);
  addMessage.run('done-a1', DONE_ID, 'assistant', JSON.stringify({ runId: doneRun, role: 'assistant', text: 'Done.', streaming: false }), doneReply, doneReply, 0);
  addRun.run(doneRun, DONE_ID, 1, 'deepai-deepseek', 'completed', doneStart, doneEnd, runPayload(doneRun));
  addItem.run('done-i1', DONE_ID, 'command_execution', 'completed', JSON.stringify({
    runId: doneRun, title: 'Ran command', command: 'echo hi', updatedAt: doneReply,
  }), doneReply, 1);

  // 3. A "running" row left behind long ago must not keep a chat live forever.
  const staleRun = 'run:thread:mcp%3Atest-run-stale:ordinal:1';
  const staleAt = ago(180);
  addThread.run(STALE_ID, 'Stale running row', staleAt, staleAt, THREAD_PAYLOAD);
  addMessage.run('stale-u1', STALE_ID, 'user', JSON.stringify({ runId: staleRun, role: 'user', text: 'old prompt' }), staleAt, staleAt, 0);
  addMessage.run('stale-a1', STALE_ID, 'assistant', JSON.stringify({ runId: staleRun, role: 'assistant', text: 'Working on it.', streaming: false }), staleAt, staleAt, 0);
  addRun.run(staleRun, STALE_ID, 1, 'deepai-deepseek', 'running', staleAt, null, runPayload(staleRun));
  addItem.run('stale-i1', STALE_ID, 'command_execution', 'completed', JSON.stringify({
    runId: staleRun, title: 'Ran command', command: 'sleep 1', updatedAt: staleAt,
  }), staleAt, 1);

  // 4. A fresh run that only has its user prompt stored so far.
  const freshRun = 'run:thread:mcp%3Atest-run-starting:ordinal:1';
  const freshAt = ago(0.3);
  addThread.run(FRESH_ID, 'Fresh run', freshAt, freshAt, THREAD_PAYLOAD);
  addMessage.run('fresh-u1', FRESH_ID, 'user', JSON.stringify({ runId: freshRun, role: 'user', text: 'new prompt' }), freshAt, freshAt, 0);
  addRun.run(freshRun, FRESH_ID, 1, 'deepai-deepseek', 'running', freshAt, null, runPayload(freshRun));
  db.close();
}

buildFixture();
const conversations = await import('../conversations.mjs');

test.after(() => {
  try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('DeepAI chat stays running between steps while its latest run is running', async () => {
  const list = await conversations.listConversations();
  const byId = new Map(list.conversations.map((item) => [item.id, item]));
  assert.equal(byId.get(RUNNING_ID).status, 'running', 'assistant note + completed tool item must not finish the turn');
  assert.equal(byId.get(FRESH_ID).status, 'running', 'fresh run with only the user prompt is running');
  assert.equal(byId.get(DONE_ID).status, 'completed', 'completed run stays completed');
  assert.equal(byId.get(STALE_ID).status, 'completed', 'stale running row must not keep a chat live');
  assert.ok(list.counts.running >= 2);

  const running = await conversations.getConversation('deepai', RUNNING_ID);
  assert.equal(running.status, 'running');
  assert.equal(running.running, true);
  const lastReply = running.messages.filter((message) => message.role === 'assistant').at(-1);
  assert.equal(lastReply.streaming, true, 'active run keeps the latest reply live');

  const done = await conversations.getConversation('deepai', DONE_ID);
  assert.equal(done.status, 'completed');
  assert.equal(done.running, false);

  const stale = await conversations.getConversation('deepai', STALE_ID);
  assert.equal(stale.status, 'completed');

  const starting = await conversations.getConversation('deepai', FRESH_ID);
  assert.equal(starting.status, 'running');

  const live = await conversations.getLiveSnapshot();
  const liveIds = live.agents.map((agent) => agent.id);
  assert.ok(liveIds.includes(RUNNING_ID), 'running-between-steps chat appears in live agents');
  assert.ok(liveIds.includes(FRESH_ID));
  assert.equal(liveIds.includes(DONE_ID), false);
  assert.equal(liveIds.includes(STALE_ID), false);
});
