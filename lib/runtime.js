import { DIMENSIONS } from './config.js';
import { clamp, genId, nowIso } from './utils.js';

/**
 * 运行时遥测采集器（0 Token，纯本地事件解析）
 * 只填充运行时能客观观测的维度，其余维度严格保持 null
 */
export function collectRuntimeObservation(newEvents, sessionId) {
  if (!Array.isArray(newEvents) || newEvents.length === 0) {
    return { observation: null, runtimeEvents: [] };
  }

  let toolCalls = 0;
  let toolSuccesses = 0;
  let toolErrors = 0;
  let retries = 0;
  let turnsEnded = 0;
  let stepsCount = 0;
  let aborted = 0;
  let lastToolErrored = false;

  const recentTools = [];
  const runtimeEvents = [];
  const evidence = [];

  for (const ev of newEvents) {
    const type = ev?.type || '';
    const data = ev?.data || {};
    const ts = ev?.time ? new Date(ev.time).toISOString() : nowIso();

    if (type === 'tool/call') {
      toolCalls++;
      const toolName = data.name || data.toolName || 'unknown_tool';
      // 只有上一次同名工具调用失败了，再调一次才算重试（正常连续调用同一工具不算）
      if (recentTools.length > 0 && recentTools[recentTools.length - 1] === toolName && lastToolErrored) {
        retries++;
      }
      recentTools.push(toolName);
      runtimeEvents.push({
        id: genId('rt'),
        seq: ev.seq ?? null,
        timestamp: ts,
        session_id: sessionId,
        event_type: 'tool_started',
        tool_name: toolName,
        is_error: false,
      });
    } else if (type === 'tool/result') {
      const isErr = Boolean(
        data.isError ||
        data.error ||
        (typeof data.status === 'string' && data.status.toLowerCase() === 'error')
      );
      const toolName = data.name || data.toolName || recentTools[recentTools.length - 1] || 'unknown_tool';
      if (isErr) {
        toolErrors++;
        evidence.push(`工具报错: ${toolName}`);
      } else {
        toolSuccesses++;
      }
      lastToolErrored = isErr;
      runtimeEvents.push({
        id: genId('rt'),
        seq: ev.seq ?? null,
        timestamp: ts,
        session_id: sessionId,
        event_type: isErr ? 'tool_failed' : 'tool_succeeded',
        tool_name: toolName,
        is_error: isErr,
      });
    } else if (type === 'step/start' || type === 'step/end') {
      stepsCount++;
    } else if (type === 'turn/end') {
      turnsEnded++;
      if (data.aborted || data.interrupted || data.reason === 'abort') {
        aborted++;
        evidence.push('回合被中断');
        runtimeEvents.push({
          id: genId('rt'),
          seq: ev.seq ?? null,
          timestamp: ts,
          session_id: sessionId,
          event_type: 'model_interrupted',
          tool_name: null,
          is_error: true,
        });
      }
    }
  }

  // 若本批次没有任何工具/步骤/中断事件，则不产出运行时观测
  if (toolCalls === 0 && toolSuccesses === 0 && toolErrors === 0 && aborted === 0 && stepsCount < 2) {
    return { observation: null, runtimeEvents };
  }

  // 计算运行时可观测维度（其余保持 null）
  const dimensions = {};
  for (const d of DIMENSIONS) dimensions[d] = null;

  // 压力/负荷信号：基础 15 + 报错*22 + 重试*12 + 中断*18 + 多步*2
  const load = clamp(15 + toolErrors * 22 + retries * 12 + aborted * 18 + Math.min(stepsCount, 10) * 2, 0, 100);
  dimensions.load_signal = load;

  // 掌控感：基础 62 + 成功*6 - 报错*16 - 重试*8 - 中断*12
  const dominance = clamp(62 + toolSuccesses * 6 - toolErrors * 16 - retries * 8 - aborted * 12, 0, 100);
  dimensions.dominance = dominance;

  // 激活度：基础 42 + 工具调用*7 + 报错*8 + 多步*3
  const arousal = clamp(42 + toolCalls * 7 + toolErrors * 8 + Math.min(stepsCount, 8) * 3, 0, 100);
  dimensions.arousal = arousal;

  // 专注投入：基础 52 + 工具调用*8 + 成功*4 + 多步*3
  const engagement = clamp(52 + toolCalls * 8 + toolSuccesses * 4 + Math.min(stepsCount, 8) * 3, 0, 100);
  dimensions.engagement = engagement;

  if (toolSuccesses > 0 && toolErrors === 0) {
    evidence.push(`工具执行成功 ×${toolSuccesses}`);
  }
  if (retries > 0) {
    evidence.push(`同类工具重试 ×${retries}`);
  }

  const missing = DIMENSIONS.filter((d) => dimensions[d] === null);
  // 客观运行时事件置信度较高
  const confidence = clamp(0.75 + Math.min(toolCalls + toolErrors, 4) * 0.05, 0.75, 0.95);

  return {
    observation: {
      id: genId('obs'),
      source: 'runtime',
      timestamp: nowIso(),
      session_id: sessionId,
      dimensions,
      confidence,
      evidence: evidence.slice(0, 6),
      missing_dimensions: missing,
      meta: { toolCalls, toolSuccesses, toolErrors, retries, aborted, turnsEnded },
    },
    runtimeEvents,
  };
}
