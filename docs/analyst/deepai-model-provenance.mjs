// Analyst probe: where does a DeepAI thread's model/effort live, and does it change
// across runs? Read-only: opens the DeepAI state DB with readOnly + query_only.
// Usage: node docs/analyst/deepai-model-provenance.mjs [threadId...]
import { DatabaseSync } from 'node:sqlite';
import { deepaiDbPath } from '../../paths.mjs';

const DB = deepaiDbPath();
const db = new DatabaseSync(DB, { readOnly: true });
db.exec('PRAGMA query_only = ON');

const args = process.argv.slice(2);
const threadIds = args.length
  ? args
  : db.prepare('SELECT thread_id FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 8').all().map((r) => r.thread_id);

function cols(table) {
  try { return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name); } catch { return []; }
}

console.log('== thread table columns ==\n' + cols('orchestration_v2_projection_threads').join(', '));
for (const table of ['orchestration_v2_projection_runs', 'orchestration_v2_projection_thread_messages']) {
  const c = cols(table);
  if (c.length) console.log(`\n== ${table} columns ==\n` + c.join(', '));
}

for (const id of threadIds) {
  const row = db.prepare('SELECT * FROM orchestration_v2_projection_threads WHERE thread_id = ?').get(id);
  if (!row) { console.log(`\n## ${id}: not found`); continue; }
  let payload = {};
  try { payload = JSON.parse(row.payload_json || '{}'); } catch { /* ignore */ }
  console.log(`\n## ${id}`);
  console.log('  title:', String(row.title || '').slice(0, 70));
  console.log('  modelSelection:', JSON.stringify(payload.modelSelection || null).slice(0, 400));
  const otherKeys = Object.keys(payload).filter((k) => /model|effort|reason/i.test(k));
  for (const key of otherKeys) console.log(`  payload.${key}:`, JSON.stringify(payload[key]).slice(0, 300));
  for (const runCol of ['model', 'effort', 'model_id', 'reasoning_effort']) {
    if (cols('orchestration_v2_projection_runs').includes(runCol)) {
      const vals = db.prepare(`SELECT DISTINCT ${runCol} AS v FROM orchestration_v2_projection_runs WHERE thread_id = ? LIMIT 10`).all(id);
      console.log(`  runs.${runCol}:`, vals.map((v) => v.v).join(' | ') || '(none)');
    }
  }
  const runCount = db.prepare('SELECT COUNT(*) AS c FROM orchestration_v2_projection_runs WHERE thread_id = ?').get(id).c;
  console.log('  runs:', runCount);
}
