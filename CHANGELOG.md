# Changelog

## 0.2.0 — 2026-12-15

- 安全：`/api/emotion` 路由显式 `auth: 'required'`（宿主鉴权），handler 层加 Host / Origin 校验、方法白名单（405）、POST Content-Type 校验（415）
- 脱敏：`sanitizeText` 扩充常见密钥格式（GitHub / AWS / Google / Slack / Stripe / JWT / Bearer / URL 内嵌口令），支持 `redactPatterns` 自定义正则
- 异步自评摘要改为字段白名单（`buildSelfReportBrief`）
- 配置布尔值严格校验（`"false"` 不再被 `Boolean()` 转成 `true`）
- 新增测试：config / sanitize / security / storage / selfreport

## 0.1.0 — 2026-12-15

- 首次公开版本
- 七维情绪指标、三源采集（runtime / text / self_report）、融合引擎
- 设置页：PAD 三格、四维进度条、趋势曲线、事件时间线
- 「接下来要做的事」卡片（本地提取）
- 本地 JSONL/JSON 存储、原子写、CSV/JSON 导出