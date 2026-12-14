import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, mergeConfig } from './lib/config.js';

// 布尔严格：字符串 "false" 不再被 Boolean() 转成 true
let c = mergeConfig(DEFAULT_CONFIG, { enableInjection: 'false' });
assert.equal(c.enableInjection, false, '字符串 "false" 应解析为 false');
c = mergeConfig(DEFAULT_CONFIG, { enableInjection: 'true' });
assert.equal(c.enableInjection, true, '字符串 "true" 应解析为 true');
c = mergeConfig(DEFAULT_CONFIG, { enableInjection: 1 });
assert.equal(c.enableInjection, false, '数字 1 应回退 base（不简单转布尔）');
c = mergeConfig(DEFAULT_CONFIG, { enableInjection: {} });
assert.equal(c.enableInjection, false, '对象应回退 base');
c = mergeConfig({ ...DEFAULT_CONFIG, enableInjection: true }, { enableInjection: 'nope' });
assert.equal(c.enableInjection, true, '非法值应回退 base 的值');

// 数值 clamp
c = mergeConfig(DEFAULT_CONFIG, { smoothing: { halfLifeMinutes: -5, deadZone: 999 } });
assert.equal(c.smoothing.halfLifeMinutes, 1);
assert.equal(c.smoothing.deadZone, 100);

// redactPatterns 校验
c = mergeConfig(DEFAULT_CONFIG, { redactPatterns: ['\\d{4}', 123, 'x'.repeat(500), 'a{2}'] });
assert.deepEqual(c.redactPatterns, ['\\d{4}', 'a{2}']);

// mode 白名单
c = mergeConfig(DEFAULT_CONFIG, { mode: 'hack' });
assert.equal(c.mode, 'observe_only');

console.log('test-config: PASS');