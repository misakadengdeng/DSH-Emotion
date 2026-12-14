import assert from 'node:assert/strict';
import { sanitizeText } from './lib/utils.js';

let t = sanitizeText('联系 a@b.com 或 13800138000，sk-abcdefgh12345678', true, 200);
assert.ok(t.includes('[email]'), '应脱敏邮箱');
assert.ok(t.includes('[phone]'), '应脱敏手机号');
assert.ok(t.includes('[secret]') && !t.includes('sk-abcdefgh'), '应脱敏 sk- 密钥');

t = sanitizeText('token ghp_ABCDEFGHIJKLMNOPQRSTUVWX', true, 200);
assert.ok(t.includes('[secret]') && !t.includes('ghp_'), '应脱敏 GitHub token');

t = sanitizeText('AKIAABCDEFGHIJKLMNOP', true, 200);
assert.ok(t.includes('[secret]') && !t.includes('AKIA'), '应脱敏 AWS Access Key');

t = sanitizeText('AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456', true, 200);
assert.ok(t.includes('[secret]') && !t.includes('AIza'), '应脱敏 Google API Key');

t = sanitizeText('https://user:pass123@example.com/x', true, 200);
assert.ok(!t.includes('pass123'), '应脱敏 URL 内嵌口令');
assert.ok(t.includes('user'), '保留 URL 用户名部分');

t = sanitizeText('Authorization: Bearer abcdef1234567890', true, 200);
assert.ok(!t.includes('abcdef1234567890'), '应脱敏 Bearer token');

// 自定义脱敏规则
t = sanitizeText('my私钥ABC123', true, 200, ['ABC\\d+']);
assert.ok(t.includes('[redacted]'), '自定义规则应生效');

// 关闭脱敏时不改文本
t = sanitizeText('a@b.com', false, 200);
assert.ok(t.includes('a@b.com'), 'redact=false 时不脱敏');

// 超长截断仍生效
t = sanitizeText('x'.repeat(200), true, 80);
assert.ok(t.length <= 81, '应截断到 maxLen + 省略号');

console.log('test-sanitize: PASS');