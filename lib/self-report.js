import { DIMENSIONS, DIMENSION_META } from './config.js';
import { clamp, extractAssistantText, genId, nowIso, sanitizeText } from './utils.js';

/**
 * 1) 极简搭车标签解析器（0 额外请求，仅解析回复末尾的 [EMO:P,A,D,Cur,Aff,Load,Eng|简短自述]）
 */
const TAG_REGEX = /\[EMO:\s*([^\]]+)\]/i;

export function parsePiggybackSelfReport(newEvents, sessionId, config) {
  if (!Array.isArray(newEvents) || newEvents.length === 0) return null;

  for (let i = newEvents.length - 1; i >= 0; i--) {
    const ev = newEvents[i];
    if (ev?.type !== 'assistant/message') continue;
    const text = extractAssistantText(ev);
    const match = text.match(TAG_REGEX);
    if (!match) continue;

    const payload = match[1].trim();
    const [numsPart, notePart = ''] = payload.split('|');
    const parts = (numsPart || '').split(',').map((s) => s.trim());

    const dimensions = {};
    for (let idx = 0; idx < DIMENSIONS.length; idx++) {
      const dim = DIMENSIONS[idx];
      const raw = parts[idx];
      if (raw === undefined || raw === '' || raw.toLowerCase() === 'null' || raw === '-') {
        dimensions[dim] = null;
      } else {
        const num = Number(raw);
        if (Number.isFinite(num)) {
          const meta = DIMENSION_META[dim];
          dimensions[dim] = clamp(Math.round(num), meta.min, meta.max);
        } else {
          dimensions[dim] = null;
        }
      }
    }

    const missing = DIMENSIONS.filter((d) => dimensions[d] === null);
    if (missing.length === DIMENSIONS.length) continue;

    const note = sanitizeText(notePart, config.redactEvidence, config.maxEvidenceLength, config.redactPatterns);
    return {
      id: genId('obs'),
      source: 'self_report',
      timestamp: nowIso(),
      session_id: sessionId,
      dimensions,
      confidence: 0.70,
      evidence: note ? [`自评摘要: ${note}`] : ['来自回复末尾 [EMO] 极简标签'],
      missing_dimensions: missing,
    };
  }
  return null;
}

/**
 * 按顺序解析自评可用模型：
 * 1) 设置页 llmProvider + llmModel
 * 2) ctx.agentDefaultModel?.currentSelection?.()
 * 3) ctx.llm.listProviders() 第一个 + listModels(provider) 第一个
 * 4) 均失败返回明确错误
 */
export async function resolveSelfReportModel(ctx, config) {
  const cfgProvider = typeof config?.llmProvider === 'string' ? config.llmProvider.trim() : '';
  const cfgModel = typeof config?.llmModel === 'string' ? config.llmModel.trim() : '';
  if (cfgProvider && cfgModel) {
    return { ok: true, provider: cfgProvider, model: cfgModel };
  }

  try {
    const sel = await ctx?.agentDefaultModel?.currentSelection?.();
    if (sel?.provider && sel?.model) {
      return { ok: true, provider: sel.provider, model: sel.model };
    }
  } catch {}

  try {
    if (typeof ctx?.llm?.listProviders === 'function' && typeof ctx?.llm?.listModels === 'function') {
      const providers = await ctx.llm.listProviders();
      const firstProvider = Array.isArray(providers) ? providers[0] : null;
      const provider = typeof firstProvider === 'string'
        ? firstProvider
        : (firstProvider?.id || firstProvider?.name || firstProvider?.provider || '');

      if (provider) {
        const models = await ctx.llm.listModels(provider);
        const firstModel = Array.isArray(models) ? models[0] : null;
        const model = typeof firstModel === 'string'
          ? firstModel
          : (firstModel?.id || firstModel?.name || firstModel?.model || '');

        if (model) {
          return { ok: true, provider, model };
        }
      }
    }
  } catch {}

  return { ok: false, error: '无可用模型：请在设置页填 provider/model' };
}

/**
 * 异步自评发送给模型的摘要：字段白名单（label / 维度数值 / 脱敏后的证据）。
 * 不整段透传状态对象，避免额外字段（聊天片段等）被带出去。
 */
export function buildSelfReportBrief(state, timelineEvent, config = {}) {
  const redact = config.redactEvidence !== false;
  const patterns = config.redactPatterns;
  const label = sanitizeText(String(state?.label ?? ''), redact, 60, patterns);
  const parts = [`当前融合标签:${label}`];

  if (timelineEvent && typeof timelineEvent === 'object') {
    const dim = String(timelineEvent.primary_dimension ?? '').replace(/[^a-z_]/gi, '').slice(0, 40);
    const delta = Number.isFinite(timelineEvent.max_delta) ? timelineEvent.max_delta : 0;
    const ev = Array.isArray(timelineEvent.evidence)
      ? timelineEvent.evidence.slice(0, 5)
          .map((e) => sanitizeText(String(e), redact, 120, patterns))
          .filter(Boolean).join(' | ')
      : '';
    parts.push(`变动维度:${dim}(${delta})`);
    if (ev) parts.push(`证据:${ev}`);
  } else {
    const dims = {};
    for (const d of DIMENSIONS) {
      const v = state?.dimensions?.[d];
      if (typeof v === 'number' && Number.isFinite(v)) dims[d] = v;
    }
    const ev = Array.isArray(state?.last_evidence)
      ? state.last_evidence.slice(0, 5)
          .map((e) => sanitizeText(String(e), redact, 120, patterns))
          .filter(Boolean).join(' | ')
      : '';
    parts.push(`维度:${JSON.stringify(dims)}`);
    if (ev) parts.push(`近期证据:${ev}`);
  }
  return parts.join('; ');
}
/**
 * 2) 按需异步 LLM 自评（仅在手动触发或突变超阈值时调用，只传极简上下文摘要）
 */
export async function runAsyncSelfReport(ctx, config, summaryContext, sessionId) {
  if (!ctx?.llm || typeof ctx.llm.stream !== 'function') {
    return { ok: false, error: 'ctx.llm.stream 不可用' };
  }

  const resolved = await resolveSelfReportModel(ctx, config);
  if (!resolved.ok) {
    return resolved;
  }

  const systemPrompt = [
    '你是 DSH 状态自评模块。请仅根据提供的近期交互摘要，客观估计当前对话呈现出的表达状态与任务掌控状态。',
    '不要声称拥有人类真实感受，无法判断的维度必须填 null。',
    '仅输出合法 JSON，不要任何多余文字：',
    '{"pleasure":-100..100|null,"arousal":0..100|null,"dominance":0..100|null,"curiosity":0..100|null,"affiliation_expression":0..100|null,"load_signal":0..100|null,"engagement":0..100|null,"note":"20字以内依据"}',
  ].join('\n');

  let rawOut = '';
  try {
    const stream = ctx.llm.stream({
      provider: resolved.provider,
      model: resolved.model,
      system: systemPrompt,
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: summaryContext }],
        },
      ],
    });

    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        rawOut += chunk.text;
      }
      if (chunk?.type === 'error') {
        const errMsg = chunk.error?.message || chunk.message || String(chunk.error || 'stream error');
        return { ok: false, error: `模型流报错 (${resolved.provider}/${resolved.model}): ${errMsg}` };
      }
      if (chunk?.type === 'finish') break;
    }
  } catch (e) {
    return { ok: false, error: `模型调用失败 (${resolved.provider}/${resolved.model}): ${e?.message ?? String(e)}` };
  }

  const jsonMatch = rawOut.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return { ok: false, error: '自评输出未包含合法 JSON', raw: rawOut.slice(0, 200) };
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch (e) {
    return { ok: false, error: `JSON 解析失败: ${e.message}` };
  }

  const dimensions = {};
  for (const dim of DIMENSIONS) {
    const val = parsed[dim];
    if (val === null || val === undefined || !Number.isFinite(Number(val))) {
      dimensions[dim] = null;
    } else {
      const meta = DIMENSION_META[dim];
      dimensions[dim] = clamp(Math.round(Number(val)), meta.min, meta.max);
    }
  }

  const missing = DIMENSIONS.filter((d) => dimensions[d] === null);
  const note = sanitizeText(parsed.note || '', config.redactEvidence, config.maxEvidenceLength, config.redactPatterns);

  return {
    ok: true,
    observation: {
      id: genId('obs'),
      source: 'self_report',
      timestamp: nowIso(),
      session_id: sessionId,
      dimensions,
      confidence: 0.78,
      evidence: note ? [`异步自评: ${note}`] : ['异步结构化自评'],
      missing_dimensions: missing,
    },
  };
}
