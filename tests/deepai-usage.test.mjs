import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parsePiFile, scanUsage } from '../collectors/deepai-usage.mjs';

test('DeepAI pi usage tracks per-day per-model token buckets', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'harbor-pi-usage-'));
  try {
    const file = path.join(dir, 'session.jsonl');
    const lines = [
      { type: 'session', id: 's1', cwd: 'C:/work/demo' },
      { type: 'model_change', modelId: 'model-a', timestamp: '2026-12-17T10:00:00.000Z' },
      {
        type: 'message',
        id: 'm1',
        timestamp: '2026-12-17T10:05:00.000Z',
        message: {
          role: 'assistant',
          model: 'model-a',
          responseId: 'r1',
          usage: { input: 100, output: 60, reasoning: 10, cacheRead: 30, totalTokens: 200 }
        }
      },
      { type: 'model_change', modelId: 'model-b', timestamp: '2026-12-18T09:00:00.000Z' },
      {
        type: 'message',
        id: 'm2',
        timestamp: '2026-12-18T09:05:00.000Z',
        message: {
          role: 'assistant',
          model: 'model-b',
          responseId: 'r2',
          usage: { input: 10, output: 5, totalTokens: 15 }
        }
      }
    ];
    writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');

    const session = parsePiFile(file);
    assert.equal(session.tokens.total, 215);
    assert.equal(session.byDay.get('2026-12-17').total, 200);
    assert.equal(session.byDay.get('2026-12-18').total, 15);
    const day1 = session.byDayModel.get('2026-12-17');
    assert.deepEqual([...day1.keys()], ['model-a']);
    assert.deepEqual(day1.get('model-a'), {
      input: 100,
      output: 50,
      reasoning: 10,
      cacheRead: 30,
      cacheWrite: 0,
      total: 200
    });
    const day2 = session.byDayModel.get('2026-12-18');
    assert.deepEqual([...day2.keys()], ['model-b']);
    assert.equal(day2.get('model-b').total, 15);

    const scanned = await scanUsage({
      piDir: dir,
      dshDir: path.join(dir, 'missing-dsh'),
      zstd: null
    });
    assert.equal(scanned.totals.total, 215);
    assert.equal(scanned.byDay.get('2026-12-17').total, 200);
    assert.equal(scanned.byDayModel.get('2026-12-17').get('model-a').input, 100);
    assert.equal(scanned.byDayModel.get('2026-12-17').get('model-a').output, 50);
    assert.equal(scanned.byDayModel.get('2026-12-18').get('model-b').total, 15);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
