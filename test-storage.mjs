import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EmotionStorage } from './lib/storage.js';
import { createInitialState } from './lib/engine.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'emo-store-'));
const dir = path.join(tmp, 'plugin');
try {
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const s = new EmotionStorage(dir);
  const st = createInitialState();
  st.label = '测试状态';
  s.recordSnapshot(st, [{ source: 'text' }], [], { timestamp: new Date().toISOString(), primary_dimension: 'pleasure', max_delta: 5, evidence: ['x'] }, { sess: 7 });
  assert.ok(fs.existsSync(path.join(dir, 'data', 'state.json')), 'state.json 应已写入');
  assert.equal(fs.existsSync(path.join(dir, 'data', 'pending-snapshot.json')), false, '提交完成后 pending 应删除');

  const s2 = new EmotionStorage(dir);
  assert.equal(s2.loadState().label, '测试状态', '重载应读到状态');
  assert.equal(s2.loadCursors().sess, 7, '重载应读到游标');

  // 模拟中断留下的 pending：新实例构造时 recover
  const st2 = createInitialState();
  st2.label = '恢复状态';
  fs.writeFileSync(path.join(dir, 'data', 'pending-snapshot.json'), JSON.stringify({ version: 1, state: st2, cursors: { sess: 9 }, logs: [] }), 'utf8');
  const s3 = new EmotionStorage(dir);
  assert.equal(s3.loadState().label, '恢复状态', 'recover 应恢复 pending 状态');
  assert.equal(s3.loadCursors().sess, 9);
  assert.equal(fs.existsSync(path.join(dir, 'data', 'pending-snapshot.json')), false, '恢复后 pending 应删除');

  // 损坏的 pending：应抛错，不静默吞掉
  fs.writeFileSync(path.join(dir, 'data', 'pending-snapshot.json'), JSON.stringify({ version: 2 }), 'utf8');
  assert.throws(() => new EmotionStorage(dir), /Invalid pending snapshot/);

  console.log('test-storage: PASS');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}