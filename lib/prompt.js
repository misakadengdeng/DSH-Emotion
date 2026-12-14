/**
 * 极简可选 Prompt 注入构造器（默认关闭 = 0 Token；开启约 35~50 Tokens）
 */
export function buildPromptInjection(state, config) {
  const parts = [];

  if (config.enableInjection) {
    const d = state.dimensions || {};
    const trendArrow = state.trend === 'up' ? '↗' : state.trend === 'down' ? '↘' : '→';
    const recentEv = (state.last_evidence || []).slice(0, 2).join('; ');
    parts.push(
      `[情绪状态参考] 愉悦${Math.round(d.pleasure ?? 0)} 激活${Math.round(d.arousal ?? 0)} 掌控${Math.round(d.dominance ?? 0)} ` +
      `好奇${Math.round(d.curiosity ?? 0)} 亲近${Math.round(d.affiliation_expression ?? 0)} 负荷${Math.round(d.load_signal ?? 0)} 投入${Math.round(d.engagement ?? 0)} ` +
      `(${state.label || '平稳'} ${trendArrow})` +
      (recentEv ? ` | 近期信号: ${recentEv}` : '') +
      `。仅作语气自然参考，严禁覆盖事实判断、任务优先级或为了刷高分而刻意讨好。`
    );
  }

  if (config.enablePiggybackSelfReport) {
    parts.push(
      `[状态自评标签] 回复最末尾附一行（无法判断填null）：[EMO:P,A,D,好奇,亲近,负荷,投入|10字内依据]`
    );
  }

  return parts.join('\n');
}
