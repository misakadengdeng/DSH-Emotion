export const SCHEMA_VERSION = '1.0.0';
export const PLUGIN_VERSION = '0.2.0';
export const ALGORITHM_VERSION = '1.0.0-mvp';

export const DIMENSIONS = [
  'pleasure',
  'arousal',
  'dominance',
  'curiosity',
  'affiliation_expression',
  'load_signal',
  'engagement',
];

export const DIMENSION_META = {
  pleasure:               { label: '愉悦倾向 (P)', min: -100, max: 100, baseline: 10, group: 'pad' },
  arousal:                { label: '激活度 (A)',   min: 0,    max: 100, baseline: 40, group: 'pad' },
  dominance:              { label: '掌控感 (D)',   min: 0,    max: 100, baseline: 60, group: 'pad' },
  curiosity:              { label: '好奇探索',     min: 0,    max: 100, baseline: 45, group: 'ext' },
  affiliation_expression: { label: '亲近表达',     min: 0,    max: 100, baseline: 50, group: 'ext' },
  load_signal:            { label: '压力/负荷',    min: 0,    max: 100, baseline: 15, group: 'ext' },
  engagement:             { label: '专注投入',     min: 0,    max: 100, baseline: 50, group: 'ext' },
};

export const DEFAULT_CONFIG = {
  // 「刚才 XX 说的」里显示的用户称呼（公开版默认「用户」）
  ownerName: '用户',
  // 设置页签显示「XX 的情绪」里的自我称呼（公开版默认「AI」）
  selfName: 'AI',
  // 运行预设: 'observe_only' | 'companion' | 'research'
  mode: 'observe_only',
  // 是否向主模型注入一行极简情绪状态 (~35 tokens)
  enableInjection: false,
  // 是否启用末尾极简标签自评搭车 (~15 tokens/轮)
  enablePiggybackSelfReport: false,
  // 是否在突变超过阈值时触发异步 LLM 自评 (需要配置 llmProvider & llmModel)
  enableAsyncSelfReport: false,
  llmProvider: '',
  llmModel: '',
  // 融合权重 (按来源静态默认，后续可扩展)
  weights: {
    runtime: 0.55,
    text: 0.45,
    self_report: 0.50,
  },
  // 平滑与衰减参数
  smoothing: {
    halfLifeMinutes: 180,     // 3 小时向基线衰减一半
    deadZone: 3,              // 绝对变化小于 3 视为噪声跳过
    maxStep: 18,              // 单次更新最大步长限幅
    eventDeltaThreshold: 12,  // 单维度变化 >= 12 记录时间线突变事件
  },
  // 隐私设置：是否脱敏证据文本
  redactEvidence: true,
  maxEvidenceLength: 80,
  // 可选：自定义脱敏正则（字符串数组，最多 50 条，每条 ≤200 字）
  redactPatterns: [],
};

export function mergeConfig(base, patch = {}) {
  const next = {
    ...base,
    ...patch,
    weights: { ...(base.weights || {}), ...(patch.weights || {}) },
    smoothing: { ...(base.smoothing || {}), ...(patch.smoothing || {}) },
  };
  // 参数校验：非法/越界值回退 base，防止 NaN 污染 state.json
  const num = (v, fallback, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  next.weights = {
    runtime: num(next.weights.runtime, base.weights?.runtime ?? 0.55, 0, 2),
    text: num(next.weights.text, base.weights?.text ?? 0.45, 0, 2),
    self_report: num(next.weights.self_report, base.weights?.self_report ?? 0.5, 0, 2),
  };
  next.smoothing = {
    halfLifeMinutes: num(next.smoothing.halfLifeMinutes, base.smoothing?.halfLifeMinutes ?? 180, 1, 100000),
    deadZone: num(next.smoothing.deadZone, base.smoothing?.deadZone ?? 3, 0, 100),
    maxStep: num(next.smoothing.maxStep, base.smoothing?.maxStep ?? 18, 0, 100),
    eventDeltaThreshold: num(next.smoothing.eventDeltaThreshold, base.smoothing?.eventDeltaThreshold ?? 12, 0, 100),
  };
  // 称呼：非空字符串、最长 20 字
  next.ownerName = (typeof next.ownerName === 'string' && next.ownerName.trim())
    ? next.ownerName.trim().slice(0, 20)
    : (base.ownerName || '用户');
  next.selfName = (typeof next.selfName === 'string' && next.selfName.trim())
    ? next.selfName.trim().slice(0, 20)
    : (base.selfName || 'AI');
  // 布尔严格校验：只接受真正的布尔值；"true"/"false" 字符串按字面转，其他类型回退 base
  const toBool = (v, fallback) => {
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
    return Boolean(fallback);
  };
  for (const k of ['enableInjection', 'enablePiggybackSelfReport', 'enableAsyncSelfReport', 'redactEvidence']) {
    next[k] = toBool(next[k], base[k]);
  }
  // 自定义脱敏规则：字符串数组，每条 ≤200 字、最多 50 条
  next.redactPatterns = Array.isArray(next.redactPatterns)
    ? next.redactPatterns.filter((x) => typeof x === 'string' && x.trim() && x.length <= 200).slice(0, 50)
    : (Array.isArray(base.redactPatterns) ? base.redactPatterns : []);
  // mode 白名单
  if (!['observe_only', 'companion', 'research'].includes(next.mode)) next.mode = base.mode || 'observe_only';
  // 预设联动默认值（若调用方仅切换 mode）：三个模式各自把开关设完整，避免切换残留
  if (patch.mode && patch.enableInjection === undefined && patch.enablePiggybackSelfReport === undefined) {
    if (patch.mode === 'observe_only') {
      next.enableInjection = false;
      next.enablePiggybackSelfReport = false;
    }
    if (patch.mode === 'companion') {
      next.enableInjection = true;
    }
    if (patch.mode === 'research') {
      next.enableInjection = false;
      next.enablePiggybackSelfReport = true; // 研究模式：无注入干扰下的双轨自评对照
    }
  }
  return next;
}
