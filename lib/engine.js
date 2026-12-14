import { ALGORITHM_VERSION, DIMENSIONS, DIMENSION_META, PLUGIN_VERSION, SCHEMA_VERSION } from './config.js';
import { clamp, genId, nowIso, round1 } from './utils.js';

export function createInitialState() {
  const dimensions = {};
  for (const d of DIMENSIONS) {
    dimensions[d] = DIMENSION_META[d].baseline;
  }
  return {
    schema_version: SCHEMA_VERSION,
    plugin_version: PLUGIN_VERSION,
    algorithm_version: ALGORITHM_VERSION,
    updated_at: nowIso(),
    dimensions,
    label: '平稳待机',
    trend: 'steady',
    stability: '稳定',
    consistency: null,
    last_sources: {},
    last_evidence: [],
  };
}

/**
 * 1) 真实时间衰减：按半衰期向各维度基线平滑回归
 */
export function applyTimeDecay(currentDims, lastUpdatedIso, nowDate, halfLifeMinutes = 180) {
  const lastMs = Date.parse(lastUpdatedIso);
  if (!Number.isFinite(lastMs)) return { ...currentDims };
  const dtMinutes = Math.max(0, (nowDate.getTime() - lastMs) / 60000);
  if (dtMinutes < 1) return { ...currentDims };

  const factor = Math.pow(0.5, dtMinutes / Math.max(10, halfLifeMinutes));
  const decayed = {};
  for (const d of DIMENSIONS) {
    const base = DIMENSION_META[d].baseline;
    const cur = currentDims[d] ?? base;
    decayed[d] = round1(base + (cur - base) * factor);
  }
  return decayed;
}

/**
 * 2) 多来源融合（按维度独立融合，严格忽略 null，保留来源差异）
 */
export function fuseObservations(prevState, observations, config) {
  const now = new Date();
  const baseDims = applyTimeDecay(
    prevState.dimensions,
    prevState.updated_at,
    now,
    config.smoothing.halfLifeMinutes
  );

  const validObs = (observations || []).filter(Boolean);
  if (validObs.length === 0) {
    return {
      nextState: { ...prevState, dimensions: baseDims, updated_at: now.toISOString() },
      timelineEvent: null,
    };
  }

  const nextDims = { ...baseDims };
  const sourceBreakdown = {};
  const deltas = {};
  let maxAbsDelta = 0;
  let primaryChangedDim = null;

  for (const dim of DIMENSIONS) {
    const meta = DIMENSION_META[dim];
    let weightedSum = 0;
    let totalWeight = 0;
    const dimSources = {};

    for (const obs of validObs) {
      const val = obs.dimensions?.[dim];
      if (val === null || val === undefined || !Number.isFinite(val)) continue;
      const baseW = config.weights?.[obs.source] ?? 0.5;
      const conf = Number.isFinite(obs.confidence) ? obs.confidence : 0.5;
      const w = baseW * conf;
      weightedSum += val * w;
      totalWeight += w;
      dimSources[obs.source] = val;
    }

    if (totalWeight > 0) {
      const target = weightedSum / totalWeight;
      const rawDelta = target - baseDims[dim];

      // 死区滤波：微弱抖动跳过
      if (Math.abs(rawDelta) >= config.smoothing.deadZone) {
        // 单步限幅：防止剧烈跳变
        const step = clamp(rawDelta, -config.smoothing.maxStep, config.smoothing.maxStep);
        nextDims[dim] = round1(clamp(baseDims[dim] + step, meta.min, meta.max));
        deltas[dim] = round1(nextDims[dim] - baseDims[dim]);
        if (Math.abs(deltas[dim]) > maxAbsDelta) {
          maxAbsDelta = Math.abs(deltas[dim]);
          primaryChangedDim = dim;
        }
      }
      sourceBreakdown[dim] = dimSources;
    }
  }

  // 计算双轨一致度（若同时存在 self_report 与 text/runtime；没有同批客观源时，回退对比衰减后的基线状态）
  let consistency = prevState.consistency;
  const diffs = [];
  for (const dim of DIMENSIONS) {
    const s = sourceBreakdown[dim];
    if (s && s.self_report !== undefined) {
      const otherVals = [s.text, s.runtime].filter((v) => v !== undefined);
      const refVal = otherVals.length > 0
        ? otherVals.reduce((a, b) => a + b, 0) / otherVals.length
        : baseDims[dim];
      if (Number.isFinite(refVal)) {
        const span = DIMENSION_META[dim].max - DIMENSION_META[dim].min;
        diffs.push(Math.abs(s.self_report - refVal) / span);
      }
    }
  }
  if (diffs.length > 0) {
    const avgDiff = diffs.reduce((a, b) => a + b, 0) / diffs.length;
    consistency = Math.round(clamp((1 - avgDiff * 1.5) * 100, 0, 100));
  }

  // 汇总证据
  const evidence = validObs.flatMap((o) => (o.evidence || []).map((e) => `[${o.source}] ${e}`)).slice(0, 8);

  // 规则生成状态标签（带迟滞保护）
  const label = deriveStatusLabel(nextDims, prevState.label);
  const pDelta = (nextDims.pleasure ?? 0) - (prevState.dimensions.pleasure ?? 0);
  const trend = pDelta >= 3 ? 'up' : pDelta <= -3 ? 'down' : 'steady';

  const nextState = {
    schema_version: SCHEMA_VERSION,
    plugin_version: PLUGIN_VERSION,
    algorithm_version: ALGORITHM_VERSION,
    updated_at: now.toISOString(),
    dimensions: nextDims,
    label,
    trend,
    stability: maxAbsDelta >= 14 ? '波动偏大' : maxAbsDelta >= 7 ? '温和变化' : '较稳定',
    consistency,
    last_sources: Object.fromEntries(validObs.map((o) => [o.source, { confidence: o.confidence, timestamp: o.timestamp }])),
    last_evidence: evidence,
  };

  // 若任意维度变动超过事件阈值，或包含工具报错/自评，生成时间线事件
  const hasErrorEvidence = validObs.some((o) => o.source === 'runtime' && (o.meta?.toolErrors > 0 || o.meta?.aborted > 0));
  const hasSelfReport = validObs.some((o) => o.source === 'self_report');
  let timelineEvent = null;

  if (maxAbsDelta >= config.smoothing.eventDeltaThreshold || hasErrorEvidence || hasSelfReport) {
    timelineEvent = {
      id: genId('evt'),
      schema_version: SCHEMA_VERSION,
      algorithm_version: ALGORITHM_VERSION,
      timestamp: now.toISOString(),
      session_id: validObs[0]?.session_id || 'default',
      trigger_type: hasErrorEvidence ? 'runtime_alert' : hasSelfReport ? 'self_report' : 'state_shift',
      primary_dimension: primaryChangedDim,
      max_delta: round1(maxAbsDelta),
      before: baseDims,
      after: nextDims,
      deltas,
      label_after: label,
      sources: validObs.map((o) => o.source),
      evidence,
    };
  }

  return { nextState, timelineEvent };
}

/**
 * 规则化状态标签（含迟滞区间，避免边界反复闪烁）
 */
function deriveStatusLabel(dims, prevLabel = '') {
  const { pleasure: p, arousal: a, dominance: d, load_signal: load, curiosity: cur, engagement: eng } = dims;

  // 高负荷优先提示
  if (load >= 65 || (prevLabel.includes('负荷偏高') && load >= 56)) {
    return d < 45 ? '高压受阻 · 负荷偏高' : '专注攻坚 · 负荷偏高';
  }
  if (p >= 35 && eng >= 60) {
    return cur >= 60 ? '积极投入 · 探索活跃' : '积极流畅 · 高掌控';
  }
  if (p <= -20) {
    return a >= 55 ? '紧张承压 · 需排查' : '偏低落 · 节奏放缓';
  }
  if (cur >= 65 && a >= 50) {
    return '好奇探索 · 思维活跃';
  }
  if (d >= 70 && load <= 30) {
    return '从容稳健 · 掌控良好';
  }
  return '平稳协作 · 状态中性';
}
