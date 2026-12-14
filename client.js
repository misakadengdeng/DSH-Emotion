window.__ModuleLoader__.load({
  id: 'dsh-emotion',
  factory: function (require) {
    var React = require('react');
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;

    var sectionLabel = 'AI 的情绪';
    try {
      fetch('/api/emotion/state').then(function (r) { return r.json(); }).then(function (res) {
        if (res && res.ok && res.config && res.config.selfName) {
          sectionLabel = String(res.config.selfName) + '的情绪';
        }
      }).catch(function () {});
    } catch (e) {}

    var STYLE_ID = 'dsh-emotion-style';
    var CSS = [
      '.em-root { font-family: system-ui, -apple-system, sans-serif; color: var(--fg, #e5e7eb); display: flex; flex-direction: column; gap: 14px; padding: 4px 2px; }',
      '.em-card { background: var(--bg-elevated, rgba(255,255,255,0.04)); border: 1px solid var(--border, rgba(255,255,255,0.1)); border-radius: 10px; padding: 14px; }',
      '.em-header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }',
      '.em-title { font-size: 15px; font-weight: 600; margin: 0; }',
      '.em-sub { font-size: 12px; opacity: 0.72; }',
      '.em-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 3px 10px; border-radius: 999px; background: rgba(99,102,241,0.18); color: #a5b4fc; border: 1px solid rgba(99,102,241,0.35); }',
      '.em-grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-top: 10px; }',
      '.em-pad-box { background: rgba(0,0,0,0.18); border-radius: 8px; padding: 10px 12px; }',
      '.em-pad-val { font-size: 22px; font-weight: 700; margin-top: 4px; }',
      '.em-bar-row { display: flex; align-items: center; gap: 10px; margin: 7px 0; font-size: 13px; }',
      '.em-bar-label { width: 92px; flex-shrink: 0; opacity: 0.85; }',
      '.em-bar-track { flex: 1; height: 8px; border-radius: 99px; background: rgba(255,255,255,0.1); overflow: hidden; }',
      '.em-bar-fill { height: 100%; border-radius: 99px; transition: width 0.3s ease; }',
      '.em-bar-num { width: 42px; text-align: right; font-variant-numeric: tabular-nums; font-size: 12px; }',
      '.em-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }',
      '.em-btn { cursor: pointer; font-size: 12px; padding: 5px 11px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.06); color: inherit; }',
      '.em-btn:hover { background: rgba(255,255,255,0.14); }',
      '.em-btn-active { background: rgba(99,102,241,0.28); border-color: #818cf8; }',
      '.em-btn-danger { border-color: rgba(239,68,68,0.45); color: #fca5a5; }',
      '.em-toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; margin-right: 12px; }',
      '.em-input { font-size: 12px; padding: 4px 8px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.18); background: rgba(0,0,0,0.25); color: inherit; width: 130px; }',
      '.em-timeline-item { border-left: 2px solid rgba(129,140,248,0.5); padding: 4px 0 8px 12px; margin-left: 4px; font-size: 12px; }',
      '.em-pre { font-size: 11px; background: rgba(0,0,0,0.3); padding: 8px; border-radius: 6px; overflow-x: auto; white-space: pre-wrap; margin: 6px 0 0; }',
    ].join('\n');

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return;
      var el = document.createElement('style');
      el.id = STYLE_ID;
      el.textContent = CSS;
      document.head.appendChild(el);
    }

    var EXT_DIMS = [
      { key: 'curiosity', label: '好奇探索', color: '#38bdf8' },
      { key: 'affiliation_expression', label: '亲近表达', color: '#f472b6' },
      { key: 'load_signal', label: '压力/负荷', color: '#fb923c' },
      { key: 'engagement', label: '专注投入', color: '#4ade80' },
    ];

    function TrendChart(props) {
      var states = props.states || [];
      if (states.length < 2) {
        return h('div', { className: 'em-sub', style: { padding: '12px 0' } }, '暂无足够历史数据生成趋势曲线（至少需要 2 条记录）');
      }
      var W = 520;
      var H = 130;
      var pad = 12;

      function buildPath(key, min, max) {
        var parts = [];
        states.forEach(function (s, idx) {
          var v = s.dimensions ? s.dimensions[key] : null;
          if (v === null || v === undefined || !isFinite(v)) return;
          var x = pad + (idx / Math.max(1, states.length - 1)) * (W - pad * 2);
          var norm = (v - min) / (max - min);
          var y = H - pad - norm * (H - pad * 2);
          parts.push((parts.length === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1));
        });
        return parts.join(' ');
      }

      return h('svg', { viewBox: '0 0 ' + W + ' ' + H, style: { width: '100%', height: '130px', display: 'block' } },
        h('line', { x1: pad, y1: H / 2, x2: W - pad, y2: H / 2, stroke: 'rgba(255,255,255,0.1)', strokeDasharray: '4 4' }),
        h('path', { d: buildPath('pleasure', -100, 100), fill: 'none', stroke: '#60a5fa', strokeWidth: 2 }),
        h('path', { d: buildPath('dominance', 0, 100), fill: 'none', stroke: '#34d399', strokeWidth: 2 }),
        h('path', { d: buildPath('load_signal', 0, 100), fill: 'none', stroke: '#fb923c', strokeWidth: 1.8, strokeDasharray: '4 2' })
      );
    }

    function Section() {
      ensureStyle();
      var stateTuple = useState(null);
      var state = stateTuple[0], setState = stateTuple[1];

      var cfgTuple = useState(null);
      var config = cfgTuple[0], setConfig = cfgTuple[1];

      var histTuple = useState({ states: [], events: [] });
      var history = histTuple[0], setHistory = histTuple[1];

      var daysTuple = useState(7);
      var days = daysTuple[0], setDays = daysTuple[1];

      var probeTuple = useState(null);
      var probe = probeTuple[0], setProbe = probeTuple[1];

      var msgTuple = useState('');
      var msg = msgTuple[0], setMsg = msgTuple[1];

      function loadAll(targetDays) {
        var d = targetDays || days;
        fetch('/api/emotion/state')
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res.ok) {
              setState(res.state);
              setConfig(res.config);
              if (res.config && res.config.selfName) {
                sectionLabel = String(res.config.selfName) + '的情绪';
              }
            }
          })
          .catch(function (e) { setMsg('加载状态失败: ' + e.message); });

        fetch('/api/emotion/history?days=' + d)
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res.ok) setHistory({ states: res.states || [], events: res.events || [] });
          })
          .catch(function () {});
      }

      useEffect(function () { loadAll(days); }, [days]);

      function updateConfig(patch) {
        fetch('/api/emotion/config', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        })
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res.ok) {
              setConfig(res.config);
              if (res.config && res.config.selfName) {
                sectionLabel = String(res.config.selfName) + '的情绪';
              }
              setMsg('配置已保存（修改称呼后刷新页面生效）');
            }
          });
      }

      function triggerProbe() {
        fetch('/api/emotion/probe')
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res.ok) setProbe(res.probe);
          });
      }

      function triggerSelfReport() {
        setMsg('正在请求自评...');
        fetch('/api/emotion/self-report', { method: 'POST' })
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res.ok) {
              setState(res.state);
              setMsg('自评完成并已融合');
              loadAll(days);
            } else {
              setMsg(res.error || '自评失败（服务端未返回原因）');
            }
          })
          .catch(function (e) {
            setMsg('自评请求异常: ' + (e && e.message ? e.message : String(e)));
          });
      }

      function clearData() {
        if (!window.confirm('确认清空所有历史情绪记录与时间线？')) return;
        fetch('/api/emotion/clear', { method: 'POST' })
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res.ok) {
              setState(res.state);
              setHistory({ states: [], events: [] });
              setMsg('历史数据已重置');
            }
          });
      }

      if (!state || !config) {
        return h('div', { className: 'em-root' }, h('div', { className: 'em-card' }, '正在加载情绪引擎状态...'));
      }

      var dims = state.dimensions || {};
      var intent = state.intent || {};
      var intentLastUser = intent.lastUser || '——';

      var intentUserPoints = Array.isArray(intent.userPoints)
        ? intent.userPoints.filter(function (s) {
            return typeof s === 'string' && s.trim();
          })
        : [];

      var intentNextDo = Array.isArray(intent.nextDo)
        ? intent.nextDo
        : [];

      return h('div', { className: 'em-root' },
        // 1. 顶部概览 + PAD 核心卡
        h('div', { className: 'em-card' },
          h('div', { className: 'em-header' },
            h('div', null,
              h('h3', { className: 'em-title' }, 'DSH Emotion Engine · 状态观测面板'),
              h('div', { className: 'em-sub' }, '仅量化对话表达特征与运行时信号，不代表模型真实主观感受')
            ),
            h('span', { className: 'em-badge' }, (state.label || '平稳') + ' · ' + (state.stability || '稳定'))
          ),
          h('div', { className: 'em-grid-3' },
            h('div', { className: 'em-pad-box' },
              h('div', { className: 'em-sub' }, 'P · 愉悦倾向 (-100~100)'),
              h('div', { className: 'em-pad-val', style: { color: '#60a5fa' } }, dims.pleasure ?? '--')
            ),
            h('div', { className: 'em-pad-box' },
              h('div', { className: 'em-sub' }, 'A · 激活度 (0~100)'),
              h('div', { className: 'em-pad-val', style: { color: '#c084fc' } }, dims.arousal ?? '--')
            ),
            h('div', { className: 'em-pad-box' },
              h('div', { className: 'em-sub' }, 'D · 掌控感 (0~100)'),
              h('div', { className: 'em-pad-val', style: { color: '#34d399' } }, dims.dominance ?? '--')
            )
          ),
          h('div', { style: { marginTop: '12px' } },
            EXT_DIMS.map(function (item) {
              var val = dims[item.key];
              var pct = val === null || val === undefined ? 0 : Math.max(0, Math.min(100, val));
              return h('div', { key: item.key, className: 'em-bar-row' },
                h('span', { className: 'em-bar-label' }, item.label),
                h('div', { className: 'em-bar-track' },
                  h('div', { className: 'em-bar-fill', style: { width: pct + '%', background: item.color } })
                ),
                h('span', { className: 'em-bar-num' }, val === null || val === undefined ? 'N/A' : val)
              );
            })
          ),
          h('div', { className: 'em-sub', style: { marginTop: '8px' } },
            '双轨一致度: ' + (state.consistency !== null && state.consistency !== undefined ? state.consistency + '%' : '暂无自评对比') +
            ' | 更新时间: ' + (state.updated_at ? new Date(state.updated_at).toLocaleString() : '--')
          )
        ),

        // 1.5 接下来要做的事
        h('div', { className: 'em-card' },
          h('div', { className: 'em-title', style: { marginBottom: '8px' } }, '接下来要做的事'),
          h('div', { style: { fontSize: '13px', marginBottom: '6px', lineHeight: 1.5 } },
            h('div', { className: 'em-sub' }, '刚才' + (config.ownerName || '用户') + '说的：'),
            intentUserPoints.length > 0
              ? h('div', { className: 'em-intent-points' },
                  intentUserPoints.map(function (point, index) {
                    return h(
                      'div',
                      { key: index, className: 'em-intent-point' },
                      '· ' + point
                    );
                  })
                )
              : h('div', { className: 'em-intent-point' }, intentLastUser)
          ),
          h('div', { style: { fontSize: '13px', lineHeight: 1.5 } },
            h('div', { className: 'em-sub', style: { marginBottom: '4px' } }, '我接下来要做的：'),
            intentNextDo.length === 0
              ? h('div', { className: 'em-sub' }, '——')
              : intentNextDo.map(function (item, idx) {
                  return h('div', { key: idx, style: { paddingLeft: '8px' } }, '· ' + item);
                })
          ),
          h('div', { className: 'em-sub', style: { marginTop: '8px', textAlign: 'right' } },
            '更新时间: ' + (intent.updatedAt ? new Date(intent.updatedAt).toLocaleString() : '--')
          )
        ),

        // 2. 运行模式与低 Token 开关
        h('div', { className: 'em-card' },
          h('div', { className: 'em-title', style: { marginBottom: '8px' } }, '运行模式与 Token 控制'),
          h('div', { className: 'em-controls' },
            ['observe_only', 'companion', 'research'].map(function (m) {
              var labels = { observe_only: '纯观察 (0 Token)', companion: '轻量注入 (~35 Tok)', research: '研究模式' };
              return h('button', {
                key: m,
                className: 'em-btn ' + (config.mode === m ? 'em-btn-active' : ''),
                onClick: function () { updateConfig({ mode: m }); },
              }, labels[m]);
            }),
            h('button', { className: 'em-btn', onClick: function () { loadAll(days); } }, '刷新'),
            h('button', { className: 'em-btn', onClick: triggerSelfReport }, '手动触发自评'),
            h('button', { className: 'em-btn', onClick: triggerProbe }, 'Phase 0 探针诊断'),
            h('span', { className: 'em-sub' }, '先发一轮消息再点')
          ),
          h('div', { className: 'em-controls', style: { marginTop: '10px' } },
            h('label', { className: 'em-toggle' },
              h('input', {
                type: 'checkbox',
                checked: Boolean(config.enableInjection),
                onChange: function (e) { updateConfig({ enableInjection: e.target.checked }); },
              }),
              '开启极简情绪注入'
            ),
            h('label', { className: 'em-toggle' },
              h('input', {
                type: 'checkbox',
                checked: Boolean(config.enablePiggybackSelfReport),
                onChange: function (e) { updateConfig({ enablePiggybackSelfReport: e.target.checked }); },
              }),
              '开启末尾 [EMO] 极简标签自评'
            ),
            h('label', { className: 'em-toggle' },
              h('input', {
                type: 'checkbox',
                checked: Boolean(config.enableAsyncSelfReport),
                onChange: function (e) { updateConfig({ enableAsyncSelfReport: e.target.checked }); },
              }),
              '突变时触发异步 LLM 自评'
            )
          ),
          h('div', { className: 'em-controls', style: { marginTop: '8px' } },
            h('span', { className: 'em-sub' }, '异步自评小模型 (可选):'),
            h('input', {
              className: 'em-input',
              placeholder: 'provider (如 deepseek)',
              defaultValue: config.llmProvider || '',
              onBlur: function (e) { updateConfig({ llmProvider: e.target.value.trim() }); },
            }),
            h('input', {
              className: 'em-input',
              placeholder: 'model (如 deepseek-chat)',
              defaultValue: config.llmModel || '',
              onBlur: function (e) { updateConfig({ llmModel: e.target.value.trim() }); },
            })
          ),
          h('div', { className: 'em-controls', style: { marginTop: '8px' } },
            h('span', { className: 'em-sub' }, '称呼（「刚才 XX 说的」里显示）:'),
            h('input', {
              className: 'em-input',
              placeholder: '如 用户',
              defaultValue: config.ownerName || '用户',
              onBlur: function (e) { updateConfig({ ownerName: e.target.value.trim() || '用户' }); },
            }),
            h('span', { className: 'em-sub' }, '自我称呼（页签显示「XX 的情绪」）:'),
            h('input', {
              className: 'em-input',
              placeholder: 'AI',
              defaultValue: config.selfName || 'AI',
              onBlur: function (e) { updateConfig({ selfName: e.target.value.trim() || 'AI' }); },
            })
          ),
          msg ? h('div', { className: 'em-sub', style: { marginTop: '8px', color: '#93c5fd' } }, msg) : null,
          probe ? h('pre', { className: 'em-pre' }, JSON.stringify(probe, null, 2)) : null
        ),

        // 3. 情绪趋势曲线
        h('div', { className: 'em-card' },
          h('div', { className: 'em-header' },
            h('span', { className: 'em-title' }, '长期情绪趋势 (蓝:愉悦 / 绿:掌控 / 橙虚线:负荷)'),
            h('div', { className: 'em-controls', style: { marginTop: 0 } },
              h('button', { className: 'em-btn ' + (days === 7 ? 'em-btn-active' : ''), onClick: function () { setDays(7); } }, '7 天'),
              h('button', { className: 'em-btn ' + (days === 30 ? 'em-btn-active' : ''), onClick: function () { setDays(30); } }, '30 天'),
              h('a', { className: 'em-btn', href: '/api/emotion/export?format=csv&days=' + days, style: { textDecoration: 'none' } }, '导出 CSV'),
              h('a', { className: 'em-btn', href: '/api/emotion/export?format=json&days=' + days, style: { textDecoration: 'none' } }, '导出 JSON'),
              h('button', { className: 'em-btn em-btn-danger', onClick: clearData }, '清空数据')
            )
          ),
          h(TrendChart, { states: history.states })
        ),

        // 4. 情绪突变事件时间线
        h('div', { className: 'em-card' },
          h('div', { className: 'em-title', style: { marginBottom: '8px' } }, '情绪事件时间线（最近突变与自评节点）'),
          history.events.length === 0
            ? h('div', { className: 'em-sub' }, '暂无显著波动事件记录。开始对话或触发工具后将自动记录。')
            : history.events.slice(-15).reverse().map(function (ev) {
                return h('div', { key: ev.id, className: 'em-timeline-item' },
                  h('div', null,
                    h('strong', null, new Date(ev.timestamp).toLocaleString()),
                    ' · ',
                    ev.label_after || '',
                    ev.primary_dimension ? (' (' + ev.primary_dimension + ' Δ' + ev.max_delta + ')') : ''
                  ),
                  h('div', { className: 'em-sub' }, (ev.evidence || []).join(' | '))
                );
              })
        )
      );
    }

    function apply(ctx) {
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'emotion',
          order: 55,
          label: function () { return sectionLabel; },
        }, function (props) {
          return h(Section, props !== null && props !== undefined ? props : {});
        });
      });
    }

    var module = { exports: {} };
    module.exports = { name: 'emotion', inject: ['slots'], apply: apply };
    return module.exports;
  },
});
