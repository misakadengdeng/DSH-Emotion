# dsh-emotion · DSH Emotion Engine

给 DeepSeek Harness（DSH）用的情绪状态观测插件：七维情绪指标、运行时遥测、本地词表分析、可选情绪注入与可视化面板。

> 本插件量化的是 AI 在对话中的**情绪表达状态**，不宣称测量到模型真实的主观感受。

## 特性

- **七维情绪指标**：愉悦（P）/ 激活（A）/ 掌控（D）/ 好奇探索 / 亲近表达 / 压力负荷 / 专注投入
- **三源采集（默认为本地分析，不额外调用模型 API）**
  - `runtime`：运行时遥测——本地解析会话事件（工具报错、重试、中断等）
  - `text`：本地词表 + 特征分析（中英文情绪词、否定词过滤、长度特征）
  - `self_report`：可选——回复末尾 `[EMO:...]` 标签搭车，或手动/突变时异步 LLM 自评
- **融合引擎**：按维度独立融合（严格忽略缺失值）→ 时间衰减（半衰期 180 分钟）→ 噪声死区 → 单步限幅 → 带迟滞的状态标签 → 双轨一致度
- **「接下来要做的事」卡片**：本地提取（不调 API；最近一条用户消息 + 从回复中抽取的待办句）
- **设置页面板**：PAD 三格 + 四维进度条 + 趋势曲线（SVG）+ 事件时间线 + 模式/开关控制
- **本地存储**：`data/` 下 JSONL/JSON，7/30 天查询，CSV/JSON 导出

## 安装

运行环境：Node 18+；DSH 需支持 Cordis bundle 的版本。

1. 把本目录放进 DSH 的本地插件目录，例如 `~/.dsh/local-plugins/dsh-emotion/`
2. 在 DSH profile 的 `package.json` 里挂上：
   - `dependencies` 加 `"dsh-emotion": "link:<绝对路径>/dsh-emotion"`
   - `dsh.profile.bundles` 加 `"dsh-emotion"`
   - 执行 `pnpm install`
3. 重启 DSH
4. 打开设置页，左侧出现「**AI 的情绪**」页签（可在面板里改称呼）

## 配置（默认值）

| 配置 | 默认 | 说明 |
|---|---|---|
| `ownerName` | `用户` | 面板里「刚才 XX 说的」显示的称呼 |
| `selfName` | `AI` | 页签「XX 的情绪」显示的称呼 |
| `mode` | `observe_only` | `observe_only`（默认，本地分析）/ `companion`（注入）/ `research`（无注入 + 自评标签） |
| `enableInjection` | `false` | 每轮向系统提示注入一行极简情绪状态 |
| `enablePiggybackSelfReport` | `false` | 回复末尾附 `[EMO:...]` 极简标签自评 |
| `enableAsyncSelfReport` | `false` | 突变时异步 LLM 自评（5 分钟冷却） |
| `llmProvider` / `llmModel` | 空 | 留空时自动解析（默认模型选择 → 第一个可用 provider/model） |
| `smoothing` | 见代码 | `halfLifeMinutes: 180`、`deadZone: 3`、`maxStep: 18`、`eventDeltaThreshold: 12` |
| `redactEvidence` | `true` | 证据 / intent 文本脱敏（邮箱、手机号、`sk-`、GitHub / AWS / Google / Slack token、JWT、Bearer 等） |
| `redactPatterns` | `[]` | 自定义脱敏正则（字符串数组，最多 50 条、每条 ≤200 字） |

## Token 成本

| 模式 / 开关 | 额外 API 请求 | 预计额外 Token / 轮 |
|---|---|---|
| 默认 `observe_only`（全关） | 0 | **0** |
| 开启「极简情绪注入」 | 0 | ~45–70 Input |
| 开启「末尾 [EMO] 标签自评」 | 0 | ~35 Input + ~20 Output |
| 开启「突变异步 LLM 自评」 | 仅突变时 +1 | ~200–300 / 次（5 分钟冷却） |

## 数据与隐私

- 数据文件保存在本地 `data/` 目录，插件不主动外发；唯一会发出去的是开启异步 LLM 自评时的精简状态摘要（见下）
- `data/` 已被 `.gitignore` 忽略；**不要把 `data/` 提交到仓库**（含聊天摘要与情绪记录）
- evidence、intent.lastUser、intent.nextDo 做了基础脱敏（邮箱 / 手机号 / `sk-` 密钥样式）
- ⚠️ 开启「异步 LLM 自评」（`enableAsyncSelfReport`，或手动点「手动触发自评」）时，**精简的状态摘要会发送给你所配置的模型服务商**；不开则不会发出任何请求

## 已知限制

- 指标是本地启发式（词表 + 遥测融合）算的，不是临床量表，也不代表模型的真实主观感受
- 文本分析以中英词表为主，否定词只做简单规则；反讽、上下文语义会漏判
- 运行时遥测依赖 DSH 的会话事件结构，DSH 大版本升级后可能需要适配
- 设置页只为 web profile 提供（client 的 `platform: web`）
- 数据只存本地 `data/`，无云端同步；跨设备要自己拷

## 文件结构

```
dsh-emotion/
├── package.json / cordis.patch.yml / index.js / client.js / README.md / LICENSE
├── lib/config.js        # 维度定义、默认配置、mergeConfig 校验
├── lib/utils.js         # 脱敏、事件文本提取
├── lib/runtime.js       # 运行时遥测
├── lib/text.js          # 本地词表分析（含否定词过滤）
├── lib/self-report.js   # [EMO] 标签 / 异步 LLM 自评 + 模型解析链
├── lib/engine.js        # 融合引擎
├── lib/storage.js       # JSONL 持久化（原子写）、导出
└── lib/prompt.js        # 可选注入构造
```

## 许可

MIT License，见 [LICENSE](./LICENSE)。
