# AI 原生总体架构 · 模块八部件 · 施工 Loop

> 2026-12-07 · Astra 6.2 出框架 · 286 测试 · 门禁 PASS · Loop 已跑 2 轮

## 一、总体框架（六层，Astra 定）

| 层 | 名称 | 职责 | 允许依赖 | 禁止 |
|---|---|---|---|---|
| **L6** | 交互 | 收集意图、预览影响、展示证据、发起确认 | L5 API | 直连模型/领域写 API/数据库 |
| **L5** | 执行编排 | 意图→IR→校验→执行；工作流/Agent/重试/补偿 | L4 公开契约、L3 治理 | 直写领域库；把模型输出当授权 |
| **L4** | 领域能力 | 业务命令、不变量、状态、事件 | L3、L2 端口 | 跨域私库；循环同步调用 |
| **L3** | 治理与控制 | 鉴权/分类脱敏/额度/二次确认/审计/门禁 | L2 元数据、L1 设施 | 回调领域私有逻辑 |
| **L2** | 数据与事件 | 对象定义、Schema 版本、事件链、血缘 | L1 | 内嵌审批、反向依赖上层 |
| **L1** | 基础设施 | 运行时、存储、密钥、遥测、CI/CD | 受管设施 | 业务规则 |

**写入路径**：`L6 → L5 → L4 → L2`；L4 写入前调 L3 校验；业务状态与 outbox **同事务**；事件按幂等键去重。

## 二、五根支柱（每根都有验收断言）

| 支柱 | 机制 | 验收 |
|---|---|---|
| **意图驱动执行** | 意图编成带版本的类型化 IR，先预览再执行 | 参数缺失/类型错/命令未注册 → **0 次业务写入** |
| **Agent 编排** | 工具白名单、调用预算、超时；模型只提议 | 非白名单工具/越权参数/超额 → 拒；可 `traceId` 追溯 |
| **证据与闸门** | 执行前证据校验；发布前跑 7 项门禁 | 二次确认绑 `actor/action/target/payloadHash/expiry`；改参或过期须重确认 |
| **数据治理** | 对象与字段分级；按租户/主体/用途决策 | 跨租户拒绝；禁外发字段不出现在模型请求、日志、错误回显 |
| **自治与熔断** | 风险分级自治；异常率/成本/拒绝率触发熔断 | 触阈即停发新命令；在途任务可定位，不盲重试 |

## 三、模块 = 8 个部件（模板 + 实例）

```yaml
capability: {id, owner, commands, queries}
agent:      {tools, mode: none|propose|bounded, budgetRef}
events:     {consumes, emits, dedupeKey}
contracts:  {schemas, ir, errors}
guard:      {policy, confirmOn, onDeny: block|handoff}
invariant:  {rules, tests}
ux:         {entry, preview, receipt}
dataScope:  {objects, partition, modelFields}
```

三个实例（Astra 给的，已入蓝图）：

**凭证**：capability `fin.voucher` · agent `propose` · events `VoucherPosted.v1` · guard `fin.post` 需二次确认 · invariant `DebitEqualsCredit / PeriodOpenAtWrite` · dataScope `tenant+legalEntity`。
**采购到付款**：`scm.p2p` · `propose` · 消费 `GoodsReceived/InvoiceAccepted/PaymentSettled` · guard `separationOfDuties` · invariant `ThreeWayMatch`。
**数字人客服**：`cx.avatar` · `bounded` · guard `readOnlyAndRedact`（无需确认但只能只读）· invariant `CitePublishedKBOrHandoff / NoAccountMutation`。

## 四、施工 Loop（已实现并跑通）

```
PLAN → BUILD → VERIFY → RELEASE → CLOSE → (PLAN 或 DONE)
           ↘ 失败证据 ↗        ↘ BLOCKED（人工处置）
```

**自动做的**：抽公共代码、跑回归、跑门禁、写证据。
**绝不自动**：自批/自授权/绕门禁 · 付款/最终过账/调薪/解雇/删生产数据/不可逆迁移/对外发敏感信息 · 未知结果盲重试（先按幂等键查实际状态）。

**首两轮结果**：

| 轮 | DONE | BLOCKED（正确拒绝） |
|---|---|---|
| 1 | D1 抽 `web/lib/ui.js` · D2 蓝图校验 · D3 回归 · D4 门禁 | D5 样例库移出 · D6 合并薪酬表 |
| 2 | 幂等重跑，四项仍 DONE | D5/D6 仍 BLOCKED（需人工签字） |

## 五、模块缺口（蓝图评分）

`blueprint.json` 对 142 模块逐条打分（contract / guard / 状态机 / 不变量）：
- 全部有 capability 与 ux
- 缺 **不变量口径** 的居多（只 GL-02/SC-05/AP-03 有明确规则）
- 缺事件级的按域分布

## 六、12 周基线（Astra 给，我认可）

| 周 | 交付 |
|---|---|
| W1–2 | 142 模块与 179 对象对账；固化门禁与测试基线；三条试点链指定负责人 |
| W3–6 | 三条试点链端到端：凭证→已审批过账、采购→已审批付款请求、客服→有证据回复或转人工 |
| W7–10 | 按风险分批接入重点模块；验隔离/幂等/回放/熔断/补偿 |
| W11–12 | 灰度与回滚演练；交付证据与运行手册 |

**范围承诺**：三条试点链上线 + 治理与发布闭环可复用 + 重点模块按批接入；**不承诺 142 模块全部迁移**。

## 七、验收

- 测试 **286 全过**；门禁 **PASS**；站点 200
- 提交 `23e9af6`
- Astra 原文：`research/model-evals/astra-architecture.md`
- 蓝图：`web/data/architecture/blueprint.json`
- Loop 状态：`backups/loop-state.json`、`backups/loop-journal.jsonl`

变更：2026-12-07 lead
