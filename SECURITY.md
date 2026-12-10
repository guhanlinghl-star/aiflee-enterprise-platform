# 安全说明

## 不提交的内容
- 样例库 `web/data/*.db`、备份、截图、音频（见 `.gitignore`）
- 任何真实密钥：代码只通过环境变量读取（`AIFLEE_EMBED_KEY` 等）

## 演示账号
`E002`–`E005` / `aiflee-{id}` 仅用于本地演示，**不要用于任何真实环境**。

## 权限模型
- 服务端鉴权：`x-platform-token` 由 `/api/platform/login` 签发
- 数据级：ACL 前置过滤（检索、缓存、证据返回都按请求角色过滤）
- 高风险动作：二次确认绑定 `actor/action/target/payloadHash/expiry`
- AI：分类 → 脱敏 → 额度 → 留痕 → 聚合抑制（k≥5）

## 报告问题
请开 issue 或私信维护者；不要在 issue 里贴真实数据。
