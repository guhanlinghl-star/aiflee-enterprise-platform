# Astra 6.2：整体框架与模块架构

## A. 整体框架

| 层 | 名称 | 职责 | 允许依赖 | 禁止依赖 | 代表模块 |
|---|---|---|---|---|---|
| L6 | 交互 | 收集意图、预览影响、展示证据、发起确认 | L5 入口 API | 直连模型、领域写 API 或数据库 | 8 个前端页面、数字人界面 |
| L5 | 执行编排 | 意图 → IR → 校验 → 执行；管理工作流、Agent、重试与补偿 | L4 公开契约、L3 治理接口 | 直写领域库；把模型输出当授权 | IR 编译器、流程运行时、Agent 编排器 |
| L4 | 领域能力 | 执行业务命令、校验不变量、维护领域状态、产生事件 | L3 治理接口、L2 持久化端口；跨域仅用公开契约 | 跨域访问私库；循环同步调用；依赖 L5/L6 | 财务、供应链、HR、知识域模块 |
| L3 | 治理与控制 | 鉴权、分类/脱敏/额度、二次确认、审计、发布门禁 | L2 元数据与事件服务、L1 基础设施接口 | 回调领域私有逻辑；替代领域命令写业务状态 | AI 网关、策略引擎、确认服务、门禁执行器 |
| L2 | 数据与事件 | 管理对象定义、Schema 版本、事件链、血缘与存储端口 | L1 | 内嵌领域审批；反向依赖上层代码 | 179 对象本体注册表、事件总线、Schema 注册表 |
| L1 | 基础设施 | 运行时、存储、密钥、遥测、构建与部署 | 受管基础设施服务 | 业务规则、领域对象依赖 | 数据库、队列、密钥库、CI/CD 执行器 |

| 全局规则 | 约束 |
|---|---|
| 依赖方向 | 表中约束的是代码依赖。事件可触发上层流程，但发布者不依赖订阅者；142 模块逐一登记 `owner / layer / contracts / dataScope`。 |
| 写入路径 | `L6 → L5 → L4 → L2`。L4 在写入前调用 L3 校验；业务状态与 outbox 同事务提交，事件消费按幂等键去重。 |

## B. AI 原生五根支柱

| 支柱 | 机制 | 落点 | 验收断言 |
|---|---|---|---|
| 意图驱动执行 | 意图编成带版本的类型化 IR；先预览，再执行 | L5 IR 编译器、L4 命令契约 | 参数缺失、类型错误或命令未注册时，产生 **0 次业务写入** |
| Agent 编排 | 工具白名单、调用预算、超时；模型只提议，运行时决定是否调用 | L5 编排器、L3 AI 网关 | 非白名单工具、越权参数或超额请求均被拒；每次调用可按 `traceId` 追溯 |
| 证据与闸门 | 执行前用证据校验授权；发布前运行现有 7 项门禁 | L3 确认服务、审计链、CI | 二次确认绑定 `actor / action / target / payloadHash / expiry`；改参或过期须重确认。发布仅接受与候选版本绑定的 7/7 通过记录 |
| 数据治理 | 对象与字段分级；按租户、主体、用途决策；外发前脱敏 | L2 本体、L3 策略与 AI 网关 | 跨租户请求拒绝；禁止外发的原始字段不出现在模型请求、追踪日志或错误回显中 |
| 自治与熔断 | 按风险划分自治范围；按异常率、成本或策略拒绝率熔断 | L5 调度器、L3 配额与监控 | 触发配置阈值后停止发起新命令；在途任务可定位并进入核对或补偿，不被盲目重试 |

## C. 模块架构：固定 8 个部件

```yaml
# 类型模板；Ref 为可版本化的注册表引用，0..n 表示允许空列表但字段必填
capability: {id: string, owner: string, commands: "Ref[]", queries: "Ref[]"}
agent:      {tools: "Ref[0..n]", mode: "none|propose|bounded", budgetRef: "Ref|null"}
events:     {consumes: "Ref[0..n]", emits: "Ref[0..n]", dedupeKey: string}
contracts:  {schemas: "Ref[]", ir: "Ref|null", errors: "Ref[]"}
guard:      {policy: Ref, confirmOn: "Ref[0..n]", onDeny: "block|handoff"}
invariant:  {rules: "RuleRef[]", tests: "TestRef[]"}
ux:         {entry: string, preview: "Ref|null", receipt: Ref}
dataScope:  {objects: "Ref[]", partition: "string[]", modelFields: "allowlist:Ref"}
```

```yaml
voucher:
  capability: {id: fin.voucher, owner: finance, commands: [Draft, Post], queries: [Get]}
  agent: {tools: [Draft], mode: propose, budgetRef: budget.fin}
  events: {consumes: [], emits: [VoucherPosted.v1], dedupeKey: commandId}
  contracts: {schemas: [Voucher.v1], ir: VoucherPost.v1, errors: [PeriodClosed, Unbalanced]}
  guard: {policy: fin.post, confirmOn: [Post], onDeny: block}
  invariant: {rules: [DebitEqualsCredit, PeriodOpenAtWrite, UniquePosting], tests: [fin.post.spec]}
  ux: {entry: 凭证页, preview: VoucherDiff.v1, receipt: PostingReceipt.v1}
  dataScope: {objects: [Voucher, Ledger], partition: [tenant, legalEntity], modelFields: "allowlist:fin.draft"}

procureToPay:
  capability: {id: scm.p2p, owner: supply-chain, commands: [Start, Match, RequestPayment], queries: [Status]}
  agent: {tools: [Status, MatchPreview], mode: propose, budgetRef: budget.p2p}
  events: {consumes: [GoodsReceived.v1, InvoiceAccepted.v1, PaymentSettled.v1], emits: [PaymentRequested.v1], dedupeKey: eventId}
  contracts: {schemas: [PurchaseOrder.v1, PaymentRequest.v1], ir: P2P.v1, errors: [MatchFailed, DuplicatePayment]}
  guard: {policy: p2p.separationOfDuties, confirmOn: [RequestPayment], onDeny: handoff}
  invariant: {rules: [ThreeWayMatch, UniquePayableClaim], tests: [p2p.match.spec, p2p.idempotency.spec]}
  ux: {entry: 采购工作台, preview: MatchEvidence.v1, receipt: PaymentStatus.v1}
  dataScope: {objects: [PurchaseOrder, GoodsReceipt, Invoice, Payable], partition: [tenant, legalEntity], modelFields: "allowlist:p2p.summary"}

digitalHumanSupport:
  capability: {id: cx.avatar, owner: customer-service, commands: [Reply, Handoff], queries: [SearchPublishedKB]}
  agent: {tools: [SearchPublishedKB, Reply, Handoff], mode: bounded, budgetRef: budget.cx}
  events: {consumes: [], emits: [ReplySent.v1, HandoffRequested.v1], dedupeKey: turnId}
  contracts: {schemas: [SupportSession.v1, SupportReply.v1], ir: SupportTurn.v1, errors: [NoEvidence, IdentityRequired]}
  guard: {policy: cx.readOnlyAndRedact, confirmOn: [], onDeny: handoff}
  invariant: {rules: [CitePublishedKBOrHandoff, NoAccountMutation, VerifyBeforePrivateRead], tests: [cx.grounding.spec, cx.privacy.spec]}
  ux: {entry: 数字人客服, preview: null, receipt: ReplyWithSources.v1}
  dataScope: {objects: [SupportSession, PublishedKB], partition: [tenant, session], modelFields: "allowlist:cx.redacted"}
```

## D. 施工 Loop

| 状态 | 输入 | 自动动作 | 退出条件 → 下一状态 | 失败回滚 |
|---|---|---|---|---|
| `PLAN` | 模块清单、本体、现有门禁、286 项测试目录 | 盘点依赖与缺口；生成小批次任务、验收断言、回滚方案 | 负责人接受范围与风险等级 → `BUILD` | 缺 owner、契约或回滚方案 → `BLOCKED`；不改代码 |
| `BUILD` | 已批准任务、模块模板 | 在隔离分支生成契约、实现、测试及迁移草案 | 候选提交可构建 → `VERIFY` | 保留失败证据；撤销本批变更或限次修复 |
| `VERIFY` | 候选提交、测试基线、7 项门禁定义 | 跑现有回归及新增断言；校验依赖、权限、事件重放和回滚 | 回归通过，发布前可判定的门禁通过 → `RELEASE` | 绑定失败证据 → `BUILD`；超重试预算 → `BLOCKED` |
| `RELEASE` | 固定制品、审批、灰度与回滚配置 | 仅在审批和门禁允许的范围内灰度；收集运行期证据 | 放量前 7/7 门禁通过且观察窗达标 → `CLOSE` | 停止放量、关开关、回切制品；已提交副作用按预案核对或补偿 |
| `CLOSE` | 发布证据、遥测、模块登记 | 回写版本、覆盖率、变更记录与剩余缺口 | 本批验收项关闭且证据归档 → `DONE`；有下一批 → `PLAN` | 证据缺失不标完成；线上异常回 `RELEASE` 执行止损 |
| `BLOCKED` | 失败证据、责任人、阻断原因 | 停止写入与自动重试，通知责任人 | 人工处置并留下证据 → 返回阻断前状态 | 不自动解封、不扩大权限 |

| 绝不自动做 | 执行边界 |
|---|---|
| 自批、自授权、绕门禁 | 不代人二次确认，不扩大权限，不改低阈值，不删测试或伪造证据，不用模型判断替代审批。 |
| 发起不可逆或高影响生产操作 | 不自动付款、最终过账、调整薪资、解雇、删改生产数据、执行不可逆迁移或对外发送敏感信息；仅可生成预览、证据与待审批指令。 |
| 对未知结果盲重试 | 超时先按幂等键查实际状态；无法确认就冻结并交人工核对。不删除已发生的事件来冒充回滚。 |

| 12 周排程 | 可交付结果 |
|---|---|
| W1–2 | 142 模块与 179 对象对账；固化 7 项门禁、286 项测试基线；为三条试点链指定负责人和验收断言。 |
| W3–6 | 三条试点链端到端跑通：凭证到已审批过账、采购到已审批付款请求、客服到有证据回复或转人工。 |
| W7–10 | 按风险和依赖分批接入重点模块；验证隔离、幂等、回放、熔断和补偿。 |
| W11–12 | 试点灰度与回滚演练；交付证据、运行手册、模块接入清单及未迁移批次计划。 |

| **能否作为 12 周施工基线：能。验收范围是三条试点链上线、治理与发布闭环可复用、重点模块按批接入；不承诺 142 模块全部迁移。** |