import assert from 'node:assert/strict';
import { buildSelfReportBrief, runAsyncSelfReport } from './lib/self-report.js';
import { DEFAULT_CONFIG } from './lib/config.js';

const state = {
  label: '平稳协作',
  dimensions: { pleasure: 10, arousal: 40, dominance: 60, curiosity: 45, affiliation_expression: 50, load_signal: 15, engagement: 50 },
  last_evidence: ['联系方式 a@b.com', 'key sk-abcdefgh12345678'],
  updated_at: new Date().toISOString(),
};
let brief = buildSelfReportBrief(state, null, DEFAULT_CONFIG);
assert.ok(brief.includes('当前融合标签:平稳协作'), 'brief 应含标签');
assert.ok(!brief.includes('a@b.com'), 'brief 应脱敏邮箱');
assert.ok(!brief.includes('sk-abcdefgh'), 'brief 应脱敏密钥');
assert.ok(brief.includes('维度:'), 'brief 应含维度白名单');
assert.ok(!brief.includes('last_evidence'), 'brief 只透传白名单字段名');

// 自定义脱敏规则
brief = buildSelfReportBrief({ ...state, last_evidence: ['my私钥ABC123'] }, null, { ...DEFAULT_CONFIG, redactPatterns: ['ABC\\d+'] });
assert.ok(brief.includes('[redacted]'), '自定义脱敏规则应生效');

// fake LLM 成功
const okCtx = {
  llm: {
    stream: () => (async function* () {
      yield { type: 'text-delta', text: '{"pleasure":5,"arousal":20,"dominance":70,"curiosity":60,"affiliation_expression":55,"load_signal":10,"engagement":65,"note":"测试"}' };
      yield { type: 'finish' };
    })(),
  },
};
const res = await runAsyncSelfReport(okCtx, { ...DEFAULT_CONFIG, llmProvider: 'p', llmModel: 'm' }, 'brief', 's1');
assert.equal(res.ok, true, '自评应成功');
assert.equal(res.observation.source, 'self_report');
assert.equal(res.observation.dimensions.pleasure, 5);

// fake LLM 报错
const errCtx = {
  llm: {
    stream: () => (async function* () {
      yield { type: 'error', error: { message: 'boom' } };
    })(),
  },
};
const res2 = await runAsyncSelfReport(errCtx, { ...DEFAULT_CONFIG, llmProvider: 'p', llmModel: 'm' }, 'brief', 's1');
assert.equal(res2.ok, false);
assert.ok(res2.error.includes('boom'), '应透传模型错误');

// 无可用模型
const noModelCtx = { llm: { stream: () => { throw new Error('should not be called'); } } };
const res3 = await runAsyncSelfReport(noModelCtx, { ...DEFAULT_CONFIG, llmProvider: '', llmModel: '' }, 'brief', 's1');
assert.equal(res3.ok, false);
assert.ok(res3.error.includes('无可用模型'), '无可用模型应明确报错');

console.log('test-selfreport: PASS');