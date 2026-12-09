# 交付结果与 Opus 5.5 终审（v1.2）

> 2026-12-05
> 结论：**可交付 POC，0 条 POC 级 blocker；试点前 5 项为“部分关闭”。**

## 1. Opus 终审原文

见 [research/model-evals/opus-final-v1.2.md](research/model-evals/opus-final-v1.2.md)

分项：H 通过 · C1 身份 有债 · C2 授权/SoD 有债 · C3 财务 通过 · C4 闭环 通过(有债) · C7 数据/ETL 通过 · C8 审计 有债 · C9 运维 有债。

## 2. 本轮实际新增（可运行，非文档）

| 模块 | 内容 | 证据 |
|---|---|---|
| 运行库 | `platform.db` 32 表 | 建库脚本 `web/build/init-platform.mjs` |
| 合成数据 | 31 员工 / 21 采购申请 / 21 销售订单 / 8 合同 / 12 资产 / 13 候选人 | `/api/platform/status` |
| 复式记账 | 56 凭证 / 123 分录 / 试算 2,609,360 = 2,609,360（整数分） | `/api/platform/trial-balance` |
| 采购闭环 | 申请→审批→下单→收货→付款（5 步） | `/api/platform/loops` |
| 订单到回款 | 下单→开票→收款核销（3 步） | 同上 |
| 招聘闭环 | 筛选→面试→offer→入职→试用→转正（6 步） | 同上 |
| ETL | 14/14 契约落 DWD，34,386 行，对账差异 0 | `/api/platform/etl` |
| 审计 | 88 条哈希链 + 库外锚点，链完整、锚点匹配 | `/api/platform/audit` |
| 身份 | 口令 scrypt 校验、token 签发、失败入链；错/缺口令 401 | `/api/platform/login` |
| 权限 | 8 角色、字段脱敏、SoD 按角色解析 | 单测 + 403 实测 |
| 运维 | 加密备份、恢复演练、健康检查 5 项、PII 扫描 | `scripts/ops/*` |
| 交付 | version.json、install.sh、rollback.sh | `scripts/fde/*` |

测试：**56 条全通过**。

## 3. 与 v1.1 相比关闭了什么

| Opus 条款 | v1.1 | v1.2 |
|---|---|---|
| 登录验凭证 | 只要员工号 | 必须口令（scrypt），错/缺 401，失败入链 |
| 锚点外置 | 同库 | 库内 + 库外 `anchors.jsonl`，缺失 fail-closed |
| 审计覆盖 | 凭证/ETL/闭环 | 增加登录成功/失败 |
| SoD | 写死员工 ID | 按角色解析，自动选三个不同人 |
| PII 扫描 | 身份证/银行卡 | 增加手机号/薪资，扫库+备份 |

## 4. 试点前仍需关闭（Opus 列明）

1. 生产缺 `AIFLEE_SESSION_SECRET` 时拒绝启动；登录限速/锁定。
2. 锚点真正异机或 WORM；定时锚定，且重锚前先验证。
3. 补 401/403、备份/恢复审计事件；所有业务写入与审计同事务。
4. 单点 API 走同一套 SoD；执行人必须是会话用户，不由系统代选。
5. PII 扫描加阳性对照（金丝雀），覆盖 API 响应与自由文本列。

## 5. 边界（未变）

未部署 Keycloak/OpenFGA/Flowable/Iceberg/StarRocks/Spark；SQLite 单机单写者；合成数据；未上生产。

## 6. 复现命令

```bash
node web/build/init-platform.mjs --force      # 建库+合成数据+过账+ETL+锚定
node --test web/tests/*.test.mjs              # 56 条
node scripts/ops/health.mjs                   # 5 项健康
AIFLEE_BACKUP_PASSPHRASE=dev-pass node scripts/ops/backup.mjs
AIFLEE_BACKUP_PASSPHRASE=dev-pass node scripts/ops/restore-drill.mjs
node scripts/ops/pii-scan.mjs                 # 0 命中
bash scripts/fde/install.sh                   # FDE 安装自检
```

入口：`http://127.0.0.1:8797/operations`（平台登录 E002 / `aiflee-E002`）
