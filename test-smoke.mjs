import assert from 'node:assert/strict';
import { collectTextObservation } from './lib/text.js';
import { collectRuntimeObservation } from './lib/runtime.js';
import { createInitialState, fuseObservations } from './lib/engine.js';
import { DEFAULT_CONFIG } from './lib/config.js';

const events = [
  { type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: '酱酱，今天这个报错又失败了，我有点焦虑' }] } },
  { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: '别急，我陪你一起排查这个报错，不哭。' }, { type: 'text', text: '我们先看日志，确定失败点在哪儿。' }] } } },
];
const t = collectTextObservation(events, 'test', DEFAULT_CONFIG);
console.log('text obs:', t ? JSON.stringify({ dims: t.dimensions, conf: t.confidence, ev: t.evidence }) : null);
assert.ok(t, 'text observation should be produced');
assert.equal(typeof t.confidence, 'number', 'text observation confidence should be a number');
assert.equal(typeof t.dimensions?.pleasure, 'number', 'text observation should include pleasure');
assert.ok(Array.isArray(t.evidence) && t.evidence.length > 0, 'text observation should include evidence');

const rtEvents = [
  { type: 'tool/call', seq: 3, data: { name: 'toolA' } },
  { type: 'tool/result', seq: 4, data: { isError: true } },
  { type: 'tool/call', seq: 5, data: { name: 'toolA' } },
  { type: 'tool/result', seq: 6, data: { isError: true } },
  { type: 'turn/end', seq: 7, data: {} },
];
const rt = collectRuntimeObservation(rtEvents, 'test');
console.log('runtime obs:', rt.observation ? JSON.stringify({ dims: rt.observation.dimensions, conf: rt.observation.confidence }) : null);
assert.ok(rt.observation, 'runtime observation should be produced');
assert.equal(typeof rt.observation.confidence, 'number', 'runtime observation confidence should be a number');

const st = createInitialState();
const fused = fuseObservations(st, [t, rt.observation].filter(Boolean), DEFAULT_CONFIG);
console.log('fused:', JSON.stringify({ dims: fused.nextState.dimensions, label: fused.nextState.label, stability: fused.nextState.stability }));
console.log('event:', fused.timelineEvent ? '有' : '无');
assert.ok(fused.nextState, 'fused state should be returned');
assert.equal(typeof fused.nextState.label, 'string', 'fused state label should be a string');
assert.ok(fused.nextState.label.length > 0, 'fused state label should not be empty');
assert.ok(fused.timelineEvent, 'fused result should include a timeline event');

console.log('test-smoke: PASS');