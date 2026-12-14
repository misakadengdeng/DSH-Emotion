import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, parseLocalHost, isSameOrigin } from './index.js';

// 纯函数校验
assert.ok(parseLocalHost('127.0.0.1:49741'), '本机 IP:port 应放行');
assert.ok(parseLocalHost('localhost:49741'), 'localhost:port 应放行');
assert.equal(parseLocalHost('evil.com'), null, '非本机 Host 应拒绝');
assert.equal(parseLocalHost('127.0.0.1.evil.com'), null, '伪装的 Host 应拒绝');
const hostUrl = parseLocalHost('127.0.0.1:49741');
assert.equal(isSameOrigin(undefined, hostUrl), true, '无 Origin 放行');
assert.equal(isSameOrigin('http://127.0.0.1:49741', hostUrl), true, '同源 Origin 放行');
assert.equal(isSameOrigin('http://evil.com', hostUrl), false, '跨源 Origin 拒绝');
assert.equal(isSameOrigin('null', hostUrl), false, 'null Origin 拒绝');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emo-sec-'));
let route = null;
const fakeCtx = {
  effect: (fn) => { fn(); return () => {}; },
  systemPrompt: { context: () => () => {} },
  llm: {},
  webServer: { register: (r) => { route = r; return () => {}; } },
};
try {
  apply(fakeCtx, { dataDir: tmpDir });
  assert.ok(route, '应注册 /api/emotion 路由');
  assert.equal(route.auth, 'required', '路由应显式声明 auth: required');

  function call(reqSpec) {
    return new Promise((resolve) => {
      const headers = {};
      const res = {
        statusCode: 0,
        headers,
        writeHead(status, hdrs) { this.statusCode = status; Object.assign(headers, hdrs || {}); return this; },
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        end(data) { resolve({ status: this.statusCode, headers, body: data ? Buffer.from(data).toString() : '' }); },
        writableEnded: false,
      };
      const req = { method: 'GET', url: '/api/emotion/state', headers: {} };
      Object.assign(req, reqSpec);
      Promise.resolve(route.handler(req, res)).catch((e) => resolve({ status: 500, body: String(e) }));
    });
  }

  const good = { host: '127.0.0.1:49741' };

  let r = await call({ headers: { host: 'evil.com' } });
  assert.equal(r.status, 403, '非本机 Host 应 403');

  r = await call({ headers: { host: '127.0.0.1:49741', origin: 'https://evil.com' } });
  assert.equal(r.status, 403, '跨源 Origin 应 403');

  r = await call({ method: 'DELETE', headers: good });
  assert.equal(r.status, 405, '不支持的方法应 405');

  r = await call({ method: 'POST', url: '/api/emotion/config', headers: { host: '127.0.0.1:49741', 'content-type': 'text/plain' } });
  assert.equal(r.status, 415, 'POST 非 JSON Content-Type 应 415');

  r = await call({ headers: good });
  assert.equal(r.status, 200, '正常同源 GET 应 200');
  const body = JSON.parse(r.body);
  assert.equal(body.ok, true);

  console.log('test-security: PASS');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}