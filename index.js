import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeConfig } from './lib/config.js';
import { collectRuntimeObservation } from './lib/runtime.js';
import { collectTextObservation } from './lib/text.js';
import { buildSelfReportBrief, parsePiggybackSelfReport, runAsyncSelfReport } from './lib/self-report.js';
import { fuseObservations } from './lib/engine.js';
import { EmotionStorage } from './lib/storage.js';
import { buildPromptInjection } from './lib/prompt.js';
import { extractAssistantText, extractUserText, nowIso, sanitizeText } from './lib/utils.js';

export const name = 'dsh-emotion';
export const inject = ['systemPrompt', 'webServer', 'llm'];

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---- HTTP 同源安全校验（与 dsh-private-kb 相同的做法，作为宿主鉴权之外的第二道防线） ----
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function parseLocalHost(rawHost) {
  if (typeof rawHost !== 'string') return null;
  const trimmed = rawHost.trim();
  if (!trimmed || /[@/\\?\s]/.test(trimmed)) return null;
  try {
    const u = new URL('http://' + trimmed);
    if (!LOCAL_HOSTNAMES.has(u.hostname.toLowerCase())) return null;
    return u;
  } catch { return null; }
}

export function isSameOrigin(rawOrigin, hostUrl) {
  if (rawOrigin === undefined || rawOrigin === null || rawOrigin === '') return true;
  if (typeof rawOrigin !== 'string') return false;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === 'null') return false;
  try {
    const o = new URL(trimmed);
    if (o.protocol !== 'http:' && o.protocol !== 'https:') return false;
    if (o.hostname.toLowerCase() !== hostUrl.hostname.toLowerCase()) return false;
    const gotPort = o.port || (o.protocol === 'https:' ? '443' : '80');
    const expectedPort = hostUrl.port || (o.protocol === 'https:' ? '443' : '80');
    return gotPort === expectedPort;
  } catch { return false; }
}

const ROUTE_METHODS = {
  '/state': ['GET'],
  '/history': ['GET'],
  '/config': ['POST'],
  '/probe': ['GET'],
  '/self-report': ['POST'],
  '/export': ['GET'],
  '/clear': ['POST'],
};

export function apply(ctx, initConfig = {}) {
  const dataDirOverride = typeof initConfig?.dataDir === 'string' && initConfig.dataDir.trim() ? initConfig.dataDir : undefined;
  const { dataDir: _ignoredDataDir, ...configInput } = initConfig || {};
  const storage = dataDirOverride ? new EmotionStorage(__dirname, dataDirOverride) : new EmotionStorage(__dirname);
  let config = storage.loadConfig(configInput);
  let currentState = storage.loadState();
  let cursors = storage.loadCursors();
  let generation = 0;
  function syncPending() {
    if (storage.recover()) {
      currentState = storage.loadState();
      cursors = storage.loadCursors();
    }
  }
  function commit(state, obs, runtime, event, next = cursors, history = true) {
    storage.recordSnapshot(state, obs, runtime, event, next, history);
    currentState = state;
    cursors = next;
  }
  let asyncSelfReportRunning = false;
  let lastAsyncSelfReportAt = 0;
  const ASYNC_COOLDOWN_MS = 5 * 60 * 1000;

  // Phase 0 探针缓存：记录最近一次捕捉到的 session 事件结构
  let lastProbeSnapshot = {
    captured_at: null,
    has_llm: Boolean(ctx?.llm),
    has_llm_stream: typeof ctx?.llm?.stream === 'function',
    has_webServer: Boolean(ctx?.webServer),
    last_events_sample: [],
    tool_result_keys: [],
  };

  function processSessionEvents(session) {
    syncPending();
    const events = session?.snapshotEvents?.() || [];
    if (!Array.isArray(events) || events.length === 0) return;

    // 更新 Phase 0 探针数据
    const tail3 = events.slice(-3).map((ev) => ({
      type: ev?.type,
      seq: ev?.seq,
      data_keys: ev?.data && typeof ev.data === 'object' ? Object.keys(ev.data) : [],
    }));
    const toolResEv = events.findLast((ev) => ev?.type === 'tool/result');
    lastProbeSnapshot = {
      captured_at: nowIso(),
      has_llm: Boolean(ctx?.llm),
      has_llm_stream: typeof ctx?.llm?.stream === 'function',
      has_webServer: Boolean(ctx?.webServer),
      total_events_in_session: events.length,
      last_events_sample: tail3,
      tool_result_keys: toolResEv?.data && typeof toolResEv.data === 'object' ? Object.keys(toolResEv.data) : [],
      tool_result_has_isError: Boolean(toolResEv?.data && 'isError' in toolResEv.data),
    };

    const sessionId = session?.id || session?.sessionId || 'default';
    const lastSeq = typeof cursors[sessionId] === 'number' ? cursors[sessionId] : -1;
    const rawNew = events.filter((ev) => typeof ev?.seq === 'number' ? ev.seq > lastSeq : false);
    // 冷启动：老会话首次只取最近 15 条，避免历史积压把指标打满
    const newEvents = (lastSeq === -1 && rawNew.length > 15) ? rawNew.slice(-15) : rawNew;

    if (newEvents.length === 0) return;

    const maxSeq = newEvents.reduce((n, ev) => Math.max(n, ev.seq), lastSeq);

    // 0 Token 本地提取「接下来要做的事」
    const nextIntent = extractIntent(newEvents, currentState.intent, config);

    // 三源独立采集
    const { observation: rtObs, runtimeEvents } = collectRuntimeObservation(newEvents, sessionId);
    const textObs = collectTextObservation(newEvents, sessionId, config);
    const piggyObs = parsePiggybackSelfReport(newEvents, sessionId, config);

    const obsList = [rtObs, textObs, piggyObs].filter(Boolean);
    if (obsList.length === 0 && runtimeEvents.length === 0) {
      commit(nextIntent ? { ...currentState, intent: nextIntent } : currentState,
        [], [], null, { ...cursors, [sessionId]: maxSeq }, false);
      return;
    }

    const { nextState, timelineEvent } = fuseObservations(currentState, obsList, config);
    commit(nextIntent ? { ...nextState, intent: nextIntent } : nextState,
      obsList, runtimeEvents, timelineEvent, { ...cursors, [sessionId]: maxSeq });

    // 突变触发异步自评（仅当用户显式开启，不阻塞当前回复；5 分钟冷却 + 并发锁）
    if (
      config.enableAsyncSelfReport &&
      !piggyObs &&
      timelineEvent &&
      timelineEvent.max_delta >= config.smoothing.eventDeltaThreshold &&
      !asyncSelfReportRunning &&
      Date.now() - lastAsyncSelfReportAt >= ASYNC_COOLDOWN_MS
    ) {
      asyncSelfReportRunning = true;
      const started = generation;
      lastAsyncSelfReportAt = Date.now();
      const brief = buildSelfReportBrief(currentState, timelineEvent, config);
      runAsyncSelfReport(ctx, config, brief, sessionId)
        .then((res) => {
          if (started !== generation) return;
          syncPending();
          if (res.ok && res.observation) {
            const prevIntent = currentState.intent;
            const fused = fuseObservations(currentState, [res.observation], config);
            commit(prevIntent ? { ...fused.nextState, intent: prevIntent } : fused.nextState,
              [res.observation], [], fused.timelineEvent);
          }
        })
        .catch(() => {})
        .finally(() => { asyncSelfReportRunning = false; });
    }
  }

  // ① 系统提示注入（兼做零开销事件采集入口）
  ctx.effect(() => ctx.systemPrompt.context({
    name: 'emotion:prefetch',
    order: 950,
    text: (context) => {
      try {
        const session = context?.agent?.session;
        if (session) {
          processSessionEvents(session);
        }
        return buildPromptInjection(currentState, config);
      } catch (err) {
        console.error('[dsh-emotion] prefetch error:', err);
        return '';
      }
    },
  }), 'dsh-emotion: prefetch');

  // ② 设置页同源 API
  ctx.webServer.register({
    kind: 'prefix',
    path: '/api/emotion',
    // DSH WebServer 的 route auth 默认就是 'required'（宿主 Connection 先做来源检查 + 凭据认证）；显式写出意图
    auth: 'required',
    handler: async (req, res) => {
      // 插件层第二道防线：只放行本机 Host 的同源请求
      const hostUrl = parseLocalHost(req.headers?.host);
      if (!hostUrl) return json(res, 403, { ok: false, error: '禁止非本地 Host 访问' });
      if (!isSameOrigin(req.headers?.origin, hostUrl)) return json(res, 403, { ok: false, error: '禁止跨源请求' });

      const [rawPath, queryStr = ''] = (req.url ?? '').split('?');
      const route = rawPath.slice('/api/emotion'.length) || '/';
      const params = new URLSearchParams(queryStr);

      const allowedMethods = ROUTE_METHODS[route];
      if (!allowedMethods) return json(res, 404, { ok: false, error: 'not found: ' + route });
      if (!allowedMethods.includes(req.method)) {
        res.setHeader?.('allow', allowedMethods.join(', '));
        return json(res, 405, { ok: false, error: '不支持的请求方法: ' + req.method });
      }
      if (req.method === 'POST') {
        const ct = String(req.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase();
        if (ct !== 'application/json') return json(res, 415, { ok: false, error: 'Content-Type 必须为 application/json' });
      }

      try {
        syncPending();
        if (route === '/state' && req.method === 'GET') {
          return json(res, 200, { ok: true, state: currentState, config });
        }

        if (route === '/history' && req.method === 'GET') {
          const days = Math.min(90, Math.max(1, Number(params.get('days')) || 7));
          const history = storage.getHistory(days);
          return json(res, 200, { ok: true, days, ...history });
        }

        if (route === '/config' && req.method === 'POST') {
          const body = await readJsonBody(req);
          config = mergeConfig(config, body);
          storage.saveConfig(config);
          return json(res, 200, { ok: true, config });
        }

        if (route === '/probe' && req.method === 'GET') {
          return json(res, 200, { ok: true, probe: lastProbeSnapshot });
        }

        if (route === '/self-report' && req.method === 'POST') {
          if (asyncSelfReportRunning) {
            return json(res, 409, { ok: false, error: '自评正在进行中，请稍候' });
          }
          const started = generation;
          asyncSelfReportRunning = true;
          try {
            const brief = buildSelfReportBrief(currentState, null, config);
            const resReport = await runAsyncSelfReport(ctx, config, brief, 'manual');
            if (started !== generation) return json(res, 409, { ok: false, error: '已清空，忽略旧自评' });
            syncPending();
            if (!resReport.ok) {
              return json(res, 400, resReport);
            }
            const prevIntent = currentState.intent;
            const fused = fuseObservations(currentState, [resReport.observation], config);
            commit(prevIntent ? { ...fused.nextState, intent: prevIntent } : fused.nextState,
              [resReport.observation], [], fused.timelineEvent);
            return json(res, 200, { ok: true, state: currentState, observation: resReport.observation });
          } finally {
            asyncSelfReportRunning = false;
          }
        }

        if (route === '/export' && req.method === 'GET') {
          const format = params.get('format') === 'csv' ? 'csv' : 'json';
          const days = Math.min(365, Math.max(1, Number(params.get('days')) || 30));
          const payload = storage.exportData(format, days);
          const bytes = Buffer.from(payload, 'utf8');
          res.writeHead(200, {
            'content-type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
            'content-disposition': `attachment; filename="dsh-emotion-${days}d.${format === 'csv' ? 'csv' : 'json'}"`,
            'content-length': String(bytes.length),
          });
          return res.end(bytes);
        }

        if (route === '/clear' && req.method === 'POST') {
          generation++;
          syncPending();
          currentState = storage.clearAll(cursors);
          return json(res, 200, { ok: true, state: currentState });
        }

        return json(res, 404, { ok: false, error: 'not found' });
      } catch (e) {
        return json(res, e?.status ?? 500, { ok: false, error: e?.message ?? String(e) });
      }
    },
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let stopped = false;
    req.on('data', chunk => {
      if (stopped) return;
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 256 * 1024) {
        stopped = true;
        chunks.length = 0;
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        return;
      }
      chunks.push(bytes);
    });
    req.on('end', () => {
      if (stopped) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('invalid json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  const bytes = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(bytes.length),
    'cache-control': 'no-store',
  });
  res.end(bytes);
}

const NEXT_DO_KEYWORDS = [
  '接下来', '下一步', '然后', '我来', '我会', '先', '再', '待办', '马上', '继续', '开始做',
];

function clipText(text, maxLen) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? clean.slice(0, maxLen) + '…' : clean;
}

function extractUserPoints(text, config = {}) {
  const stripped = String(text || '')
    .replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder\s*>/gi, '')
    .trim();

  if (!stripped) return [];

  const sentences = stripped
    .split(/(?<=[。！？!?])|\r?\n/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 2);

  return sentences
    .slice(0, 3)
    .map((s) => sanitizeText(s.slice(0, 60), config.redactEvidence !== false, 60, config.redactPatterns))
    .filter(Boolean);
}

function extractNextDo(assistantText, config = {}) {
  // 去掉末尾可能附带的 [EMO:...] 搭车标签，避免没命中关键词时误抓标签
  const stripped = String(assistantText || '').replace(/\[EMO:\s*[^\]]+\]/gi, '').trim();
  if (!stripped) return [];

  const sentences = stripped
    .split(/(?<=[。！？!?])|\r?\n/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (sentences.length === 0) return [];

  const isQuestion = (s) => /[？?]\s*$/.test(s);
  const matched = sentences.filter((s) => !isQuestion(s) && NEXT_DO_KEYWORDS.some((kw) => s.includes(kw)));
  const picked = matched.length > 0 ? matched.slice(0, 2) : sentences.slice(-1).filter((s) => !isQuestion(s));
  return picked.map((s) => sanitizeText(s, config.redactEvidence !== false, 80, config.redactPatterns)).filter(Boolean);
}

function extractIntent(newEvents, prevIntent, config = {}) {
  let lastUser = null;
  let lastUserRaw = null;
  let lastAssistant = null;

  for (let i = newEvents.length - 1; i >= 0; i--) {
    const ev = newEvents[i];

    if (lastUser === null && ev?.type === 'user/message') {
      const srcKind = ev?.data?.source?.kind
        ? String(ev.data.source.kind)
        : '';

      if (srcKind && srcKind !== 'user') continue;

      const t = extractUserText(ev).trim();

      if (t) {
        lastUserRaw = t;
        lastUser = sanitizeText(
          t,
          config.redactEvidence !== false,
          100,
          config.redactPatterns
        );
      }
    }

    if (lastAssistant === null && ev?.type === 'assistant/message') {
      const t = extractAssistantText(ev).trim();
      if (t) lastAssistant = t;
    }

    if (lastUser !== null && lastAssistant !== null) break;
  }

  const nextDoList = lastAssistant !== null
    ? extractNextDo(lastAssistant, config)
    : null;

  if (lastUser === null && (!nextDoList || nextDoList.length === 0)) {
    return prevIntent || null;
  }

  const userPoints = lastUserRaw !== null
    ? extractUserPoints(lastUserRaw, config)
    : (Array.isArray(prevIntent?.userPoints)
        ? prevIntent.userPoints
        : []);

  return {
    lastUser: lastUser !== null
      ? lastUser
      : (prevIntent?.lastUser || ''),

    userPoints,

    nextDo: nextDoList && nextDoList.length > 0
      ? nextDoList
      : (prevIntent?.nextDo || []),

    updatedAt: nowIso(),
  };
}

export default { name, inject, apply };
