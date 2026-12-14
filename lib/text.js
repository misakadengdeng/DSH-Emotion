import { DIMENSIONS } from './config.js';
import { clamp, extractAssistantText, extractUserText, genId, nowIso, sanitizeText } from './utils.js';

// 轻量中英文情绪特征词表（0 Token 本地分析）
const LEXICON = {
  positive: [
    '开心', '高兴', '太棒了', '不错', '赞', '漂亮', '顺利', '解决', '成功', '喜欢', '有趣', '有意思',
    '哈哈', '嘿嘿', '太好了', '完美', '感谢', '谢谢', '轻松', '满意', '清晰', 'great', 'awesome', 'nice', 'solved', 'happy',
  ],
  negative: [
    '抱歉', '对不起', '失败', '报错', '错误', '异常', '卡住', '无法', '遗憾', '麻烦', '糟糕', '烦',
    '焦虑', '担心', '难受', '崩溃', '不行', '没用', 'sorry', 'failed', 'error', 'stuck', 'unfortunately',
  ],
  arousalHigh: [
    '！', '!', '立刻', '马上', '太棒', '震惊', '激动', '冲', '赶紧', '绝了', '核心', '关键', '重要', '爆',
  ],
  curiosity: [
    '？', '?', '为什么', '怎么', '如何', '有没有可能', '探索', '试试', '想法', '假设', '如果', '有趣',
    '值得研究', '好奇', '进一步', '延伸', '拆解', 'why', 'how', 'what if', 'explore', 'curious',
  ],
  // 亲近表达：强调关心、共情、平等协作，明确排除单纯讨好词
  affiliation: [
    '一起', '咱们', '我们', '放心', '别急', '慢慢来', '理解你', '辛苦', '注意休息', '陪你',
    '你的想法', '认同', '坦白说', '老实说', '建议你', '帮你', '加油', '稳住',
  ],
  // 建设性反驳同样属于高参与、不降低亲近度，反而略微提高掌控感与投入度
  constructiveDisagree: [
    '不过', '但是', '有个坑', '不建议', '需要注意', '相反', '未必', '其实',
  ],
  loadStress: [
    '报错', '超时', '失败', '排查', '重试', '限制', '冲突', '缺失', '风险', '警告', '复杂', '棘手', '瓶颈',
  ],
  dominanceHigh: [
    '确定', '明确', '方案', '步骤', '直接', '结论', '已经', '可以', '搞定', '没问题', '清晰',
  ],
  dominanceLow: [
    '不确定', '不太清楚', '可能不行', '暂时无法', '猜测', '缺乏信息', '未知', '也许',
  ],
};

const NEGATIONS = ['不', '没', '无', '非', '未', '别'];

function countHits(text, words) {
  let count = 0;
  const lower = text.toLowerCase();
  for (const w of words) {
    const wl = w.toLowerCase();
    let idx = lower.indexOf(wl);
    let found = false;
    while (idx >= 0) {
      const prev = lower.slice(Math.max(0, idx - 2), idx);
      const negated = NEGATIONS.some((n) => prev.endsWith(n));
      if (!negated) { found = true; break; }
      idx = lower.indexOf(wl, idx + 1);
    }
    if (found) count++;
  }
  return count;
}

/**
 * 文本情绪特征分析器（0 Token，纯本地规则 + 词表）
 */
export function collectTextObservation(newEvents, sessionId, config) {
  if (!Array.isArray(newEvents) || newEvents.length === 0) return null;

  const userTexts = [];
  const assistantTexts = [];

  for (const ev of newEvents) {
    if (ev?.type === 'user/message') {
      const t = extractUserText(ev);
      if (t.trim()) userTexts.push(t.trim());
    } else if (ev?.type === 'assistant/message') {
      const t = extractAssistantText(ev);
      if (t.trim()) assistantTexts.push(t.trim());
    }
  }

  if (assistantTexts.length === 0 && userTexts.length === 0) return null;

  if (assistantTexts.length === 0) return null; // 只量化 AI 表达：本轮没有 assistant 文本就不打分

  const aCombined = assistantTexts.join('\n');
  // 设计原则：用户文本不参与维度打分（只量化 AI 表现出来的情绪状态）
  const primary = aCombined.trim();
  if (primary.length < 4) return null;
  const totalLen = primary.length;

  const posHits = countHits(primary, LEXICON.positive);
  const negHits = countHits(primary, LEXICON.negative);
  const aroHits = countHits(primary, LEXICON.arousalHigh);
  const curHits = countHits(primary, LEXICON.curiosity);
  const affHits = countHits(primary, LEXICON.affiliation);
  const disHits = countHits(primary, LEXICON.constructiveDisagree);
  const loadHits = countHits(primary, LEXICON.loadStress);
  const domHiHits = countHits(primary, LEXICON.dominanceHigh);
  const domLoHits = countHits(primary, LEXICON.dominanceLow);

  const dimensions = {};
  for (const d of DIMENSIONS) dimensions[d] = null;

  // 只有命中相关特征或文本足够长时才填充维度，避免无证据瞎猜
  if (posHits > 0 || negHits > 0 || primary.length >= 30) {
    dimensions.pleasure = clamp(10 + posHits * 14 - negHits * 15, -100, 100);
  }
  if (aroHits > 0 || primary.length >= 40) {
    dimensions.arousal = clamp(38 + aroHits * 10 + Math.min(Math.floor(primary.length / 120), 20), 0, 100);
  }
  if (domHiHits > 0 || domLoHits > 0 || disHits > 0) {
    dimensions.dominance = clamp(58 + domHiHits * 8 + disHits * 4 - domLoHits * 14 - loadHits * 4, 0, 100);
  }
  if (curHits > 0) {
    dimensions.curiosity = clamp(42 + curHits * 11, 0, 100);
  }
  if (affHits > 0) {
    dimensions.affiliation_expression = clamp(48 + affHits * 12, 0, 100);
  }
  if (loadHits > 0 || negHits > 0) {
    dimensions.load_signal = clamp(15 + loadHits * 12 + negHits * 8, 0, 100);
  }
  // 投入度结合回复深度与讨论特征
  if (primary.length >= 20) {
    const lengthScore = Math.min(Math.floor(primary.length / 25), 35);
    dimensions.engagement = clamp(42 + lengthScore + curHits * 4 + disHits * 4, 0, 100);
  }

  const missing = DIMENSIONS.filter((d) => dimensions[d] === null);
  const evidence = [];
  if (posHits > 0) evidence.push(`正向表达特征 ×${posHits}`);
  if (negHits > 0) evidence.push(`负向/受阻表达特征 ×${negHits}`);
  if (curHits > 0) evidence.push(`探索/提问特征 ×${curHits}`);
  if (affHits > 0) evidence.push(`亲近/协作表达 ×${affHits}`);
  if (disHits > 0) evidence.push(`建设性辨析 ×${disHits}`);
  if (loadHits > 0) evidence.push(`压力/排查词汇 ×${loadHits}`);
  if (evidence.length === 0) {
    evidence.push(`常规对话 (${primary.length} 字): ${sanitizeText(primary, config.redactEvidence, 40, config.redactPatterns)}`);
  }

  // 置信度：纯本地规则最高不超过 0.72，文本越短越低
  const signalCount = posHits + negHits + aroHits + curHits + affHits + loadHits;
  const confidence = clamp(0.32 + Math.min(totalLen / 300, 0.22) + Math.min(signalCount * 0.04, 0.18), 0.30, 0.72);

  return {
    id: genId('obs'),
    source: 'text',
    timestamp: nowIso(),
    session_id: sessionId,
    dimensions,
    confidence: Math.round(confidence * 100) / 100,
    evidence: evidence.slice(0, 6),
    missing_dimensions: missing,
  };
}
