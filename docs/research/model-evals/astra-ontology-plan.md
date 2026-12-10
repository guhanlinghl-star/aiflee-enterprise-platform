# Astra 6.2 本体与数据记录策略

# aiflee｜本体与数据记录策略

**设计决策：**以现有 142 份模块契约和 179 个本体对象为索引，补齐 607 个字段的语义字典，不另建一套业务模型。**按动作判定记录等级，而不是整表打标签**：采购单草稿可存快照，签发必须记事件，采购汇总可重建。

## A. 字段元模型：14 项

每个对象用稳定 `objectId` 关联模块契约，字典以 `objectId + 字典版本 + name` 定位字段。以下是单个字段描述符的 JSON Schema（Draft 2020-12），不是业务数据 Schema。

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "additionalProperties": false,
  "required": ["name","type","required","sensitivity","semantics","source","retention","mutability","owner","unit","precision","derivedFrom","validation","i18n"],
  "properties": {
    "name": {"type":"string","pattern":"^[a-z][a-z0-9_]*$"},
    "type": {"enum":["string","boolean","integer","decimal","date","timestamp","uuid","enum","object","array","pending"]},
    "required": {"enum":["always","optional","conditional","pending"]},
    "sensitivity": {"enum":["public","internal","confidential","restricted","pending"]},
    "semantics": {"type":["string","null"],"minLength":1},
    "source": {
      "type":"object","additionalProperties":false,
      "required":["kind","ref","pii","evidence"],
      "properties":{
        "kind":{"enum":["input","system","integration","derived","pending"]},
        "ref":{"type":["string","null"]},
        "pii":{"enum":["none","direct","indirect","sensitive","pending"]},
        "evidence":{"type":"object","additionalProperties":{
          "type":"object","additionalProperties":false,"required":["status","refs"],
          "properties":{
            "status":{"enum":["inferred","confirmed","pending","not_applicable"]},
            "refs":{"type":"array","items":{"type":"string"},"uniqueItems":true}
          }
        }}
      }
    },
    "retention": {"type":["string","null"],"description":"保留策略 ID"},
    "mutability": {"enum":["mutable","write_once","state_gated","append_only","computed","pending"]},
    "owner": {"type":["string","null"],"description":"责任角色 ID"},
    "unit": {"type":["string","null"],"description":"单位代码或币种/单位字段引用"},
    "precision": {
      "type":["object","null"],"additionalProperties":false,
      "required":["digits","scale","rounding"],
      "properties":{
        "digits":{"type":"integer","minimum":1},
        "scale":{"type":"integer","minimum":0},
        "rounding":{"enum":["HALF_UP","HALF_EVEN","DOWN","EXACT"]}
      }
    },
    "derivedFrom": {"type":"array","uniqueItems":true,"items":{"type":"string"}},
    "validation": {
      "type":"object","additionalProperties":false,"required":["ruleRefs"],
      "properties":{
        "ruleRefs":{"type":"array","uniqueItems":true,"items":{"type":"string"}},
        "requiredWhen":{"type":"string","minLength":1}
      }
    },
    "i18n": {"type":"object","additionalProperties":{"type":"string","minLength":1}}
  },
  "if":{"properties":{"required":{"const":"conditional"}}},
  "then":{"properties":{"validation":{"required":["requiredWhen"]}}}
}
```

**发布校验另做：**字段名在对象内唯一；单位、保留、规则、角色、血缘引用可解析；`scale ≤ digits`；`semantics` 写明业务含义、取值口径及空值含义。`source.evidence` 用字段描述符的 JSON Pointer 标记推断依据和确认状态，区分“未知”与“不适用”。保留策略注册表定义起算事件、期限、处置和法律保全优先级；`requiredWhen` 引用可执行规则，不写自然语言。

## B. 记录分级：证据价值 × 不可逆性 × 合规义务

三轴由责任人登记为版本化布尔标志，CI 不从对象名猜测。分类输入缺失或冲突时，阻断该动作契约发布。

| 轴 | 可自动判定的问题 |
|---|---|
| E：证据价值 | 动作是否被登记为建立权利义务、授权、会计结果，或争议中需证明“谁在何时决定了什么”？是则 `E=2`；否则有需保留的处理状态则 `E=1`；其余 `E=0`。 |
| I：不可逆性 | 是否已产生对外、资金或权限效力，只能通过冲销、撤销等补偿动作纠正？是则 `I=2`；否则覆盖会丢失需保留的状态则 `I=1`；其余 `I=0`。 |
| C：合规义务 | 适用法规、合同或内控是否要求逐笔留证？是则 `C=2`；仅要求特定时点留档或版本保留则 `C=1`；其余 `C=0`。 |

按顺序取首条命中：

1. **事件溯源**：`C=2 OR I=2 OR (E=2 AND I>=1)`。事件是动作事实源，状态由事件投影；纠错追加补偿事件。按法人和事件流记录序号、幂等键、主体、发生/写入时间、版本与因果引用；规范化后计算 `prev_hash/event_hash`，定期外部锚定并验链。敏感正文放受控存储，不上不可变链；链内只放最小证据及不透明引用。
2. **状态机 + 快照**：未命中上条，且 `E>=1 OR I>=1 OR C>=1`，或权威输入不能确定性重放。定义合法迁移、并发版本及关键节点快照；保留迁移元数据，不逐次存草稿改动。
3. **可派生/可重建**：三轴为零，且权威输入、计算规则版本和时间截点齐全，重建测试通过。缓存不是事实源；同一结果一旦正式发布，**发布动作**重新评级。

| 领域 | 事件溯源（20） | 状态机 + 快照（20） | 可派生/可重建（20） |
|---|---|---|---|
| 财务（4） | 凭证过账、红字冲销、反关账授权、年结封存 | 凭证草稿、对账差异工单、期末检查清单、未签发报表工作稿 | 科目余额表、账龄分桶、三表预览、累计发生额 |
| 供应链（4） | PO 对外签发、正式收货过账、退货出库过账、付款放行 | 请购单、询价方案、未签发 PO、到货质检任务 | 可用库存投影、未交量、三单匹配候选、供应商准时率 |
| HR（3） | 打卡提交及更正、产生劳动权益的请假审批决定、薪酬发放批准 | 待提交请假单、排班草稿、考勤异常处理单 | 工时汇总、假期余额、人力编制统计 |
| 权限（3） | 角色授予、角色撤销、紧急提权启停 | 待生效授权申请、角色调整草案、权限复核任务 | 有效权限矩阵、职责冲突视图、待复核账号列表 |
| 会议（3） | 正式决议生效、签署版纪要发布、决议撤销 | 议程草案、未签发纪要、行动项跟进单 | 从议程生成的日历视图、纪要全文索引、逾期行动项榜单 |
| AI 交互（3） | 随受控动作提交的 AI 决策证据、AI 工具授权变更、已批准 AI 内容的对外发布 | 用户选择保存的会话、待人工复核的 AI 建议、待发布 prompt 版本 | 调用成本汇总、从留存评分重算评测指标、从许可语料重建检索索引 |

## C. 607 字段补全与保护

**补全过程：**从目录生成 607 条带源坐标的描述符，合并 DDL、API 契约、校验代码、计算规则和数据流证据。不得用线上明文样本推断敏感性。

| 属性 | 自动推断与转人工条件 |
|---|---|
| 类型 | 由 DDL、API 类型及序列化实现交叉推断；有冲突、历史多形态或无子 Schema，标 `pending`，不兜底成 `string`。 |
| 必填 | 分别检查 API 缺省规则、应用校验、服务端赋值、DB `NOT NULL`。服务端必填不等于用户必输；按状态或动作变化用 `conditional + requiredWhen`。 |
| PII / 敏感度 | 用目录标签、生产者、数据流血缘和命名规则生成候选。自由文本、附件、AI 输入及未确认字段默认 `restricted`；不得因扫描未命中而降级。 |
| 单位 / 精度 | 优先读取币种/单位字段、DDL `DECIMAL(p,s)`、计算规则；小数位与舍入依据分别确认。财务金额禁用二进制浮点；数量和金额都不得按字段名猜单位。 |
| 口径 / 保留 / 可变性 | 从计算契约、保留策略和状态迁移代码给出候选；业务责任人确认口径，合规确认保留，模块责任人确认写入边界。 |

**待人工确认：**每项待确认生成工单 `{field_ref, attribute, candidates, evidence, owner, due_at}`。允许导入待确认字典，但受控动作涉及未确认的类型、必填、敏感度、保留策略或金额单位/精度时，不准上线。验收看确认状态，不只看覆盖率。

**各域必填最小集。**域码先按下表定义，接入时映射现有目录；字段集针对相应核心对象或动作，不强制落在每张表。租户上下文由服务端可信注入。

| 域 | 适用对象/动作 | 最小集 |
|---|---|---|
| F 财务 | 已过账分录行 | `legal_entity_id, journal_entry_id, line_no, ledger_account_id, accounting_date, currency_code, amount, entry_side` |
| S 供应链 | 已签发采购行 | `legal_entity_id, purchase_order_id, line_no, supplier_id, item_id, quantity, uom_code, ordered_at` |
| H HR | 考勤动作 | `legal_entity_id, employee_id, attendance_event_id, event_kind, occurred_at, timezone_id, source_channel` |
| C 协作/会议 | 正式会议 | `legal_entity_id, meeting_id, organizer_id, subject, starts_at, timezone_id, visibility` |
| P 权限 | 授权动作 | `legal_entity_id, grant_id, subject_id, role_id, scope_ref, granted_by, effective_from` |
| L 法务/合规 | 证据留档 | `legal_entity_id, record_id, record_type, obligation_ref, retention_policy_id, evidence_ref, captured_at` |
| I AI | AI 调用证据 | `legal_entity_id, invocation_id, purpose_code, model_id, model_version, prompt_version, input_ref, invoked_at` |
| O 运营 | 运营工单 | `legal_entity_id, work_item_id, work_type, status, owner_id, priority, created_at` |

- **必审计：**法人/租户、实际主体与代办主体、动作、对象与版本、时点、结果、原因、追踪 ID；受控动作再记审批/证据引用。金额、科目、收款方、薪资、权限范围等关键变化记授权可查的差异或密文引用。敏感读取、导出及权限变更也留痕；不把明文复制到通用日志。
- **必加密：**传输和存储全量加密；证件号、个人银行账号、薪资明细、健康信息、私密附件及受限 AI 内容另做字段级或对象级信封加密，按法人隔离密钥权限。密钥、口令、令牌只入秘密管理系统。
- **可脱敏展示：**证件/账号仅尾号，联系方式按角色掩码，人员名单按用途假名化，跨法人报表做聚合与小样本抑制。原文查看单独授权和审计；脱敏不能替代法人级 RBAC。

## D. AI 在六类动作中的位置

| 动作 | AI 可介入 | 不允许 AI 单独完成 |
|---|---|---|
| 创建 | 解析附件、补字段候选、生成草稿和缺项提示 | 以他人名义提交，或未经确认创建生效的合同、主数据或权限 |
| 审批 | 汇总差异、引用制度、给出建议和理由 | 批准、驳回、代签，或绕过职责分离 |
| 过账 | 推荐科目、税码、期间和分录，解释校验失败 | 写正式总账、冲销、改期间或放行付款 |
| 对账 | 提出匹配候选、标注差异和优先级 | 确认有差异的核销、生成生效调整分录或关闭争议 |
| 关账 | 汇总未完成项、解释异常、生成检查建议 | 正式关账、反关账、年结或豁免阻断项 |
| 发布 | 拟稿、校对、标出敏感内容和出处 | 对外发布、正式报送、发布签署版，或扩大可见范围 |

**统一 AI 证据：**凡采纳 AI 建议并形成业务动作，关联 `invocation_id`、prompt ID/版本、模型 ID/版本、输入和建议版本引用、置信度（注明来源；不可校准则 `null`）、支持该建议的引用及版本、策略版本、人工确认人/时间/决定。确认绑定**实际执行内容的版本**，内容变化则重审；仅建议尚未采纳时，人工确认字段为空。业务服务校验 RBAC、职责分离和确认记录，模型无生效写权限。确定性规则自动执行与 AI 决策分开授权、分开留痕。

## E. 成熟项目：只借局部

| GitHub 项目 | 许可 | 借什么 |
|---|---|---|
| `apache/jena` | Apache-2.0 | 借 SHACL 形状验证检查对象关系，不替换业务库。 |
| `ajv-validator/ajv` | MIT | 借 Draft 2020-12 校验及编译能力，跑字典和契约 CI。 |
| `open-metadata/OpenMetadata` | Apache-2.0 | 借术语、责任人、分类标签和审核流程模型，不引入整套目录平台。 |
| `OpenLineage/OpenLineage` | Apache-2.0 | 借列级血缘表达，区分直接输入与转换来源。 |
| `AxonFramework/AxonFramework`（4.x） | Apache-2.0 | 借聚合版本、事件升级和投影重放模式，不迁移运行时。 |
| `codenotary/immudb` | Apache-2.0 | 借可验证日志、证明校验及独立验链思路。 |
| `open-policy-agent/opa` | Apache-2.0 | 借策略即代码和决策测试；敏感输入不直接写决策日志。 |
| `Arize-ai/openinference` | Apache-2.0 | 借模型调用与检索引用的 trace 字段；默认不采集原始 prompt 正文。 |

## F. 首批施工清单

| # / 标题 | 产出文件 | 验收断言 | 依赖 |
|---|---|---|---|
| 1 字典契约 | `schema/field-dictionary.schema.json`、`registry/object-map.json` | 142 模块、179 对象映射无悬空引用；重复字段、非法引用、缺少条件规则均被拦截。 | 现有目录/契约 |
| 2 导入并标注 607 字段 | `tools/bootstrap_dictionary`、`dictionary/modules/*.json`、`reports/pending.json` | 原目录 607/607 可追溯且无重复映射；同一输入输出一致；冲突必生成待确认项。 | #1 |
| 3 域口径和保护策略 | `policy/domain-minimums.json`、`policy/retention.json`、`policy/field-controls.json` | 八域最小集有契约测试；未确认受限字段阻断上线；越权读、明文日志和未授权导出用例失败。 | #2 |
| 4 记录等级判定器 | `policy/recording-rules.rego`、`registry/action-recording.json` | 上述 60 例全通过；输入缺失拒绝发布；同一对象的草稿、签发、投影可得不同等级。 | #1、#3 |
| 5 财务事件链试点 | `events/finance/*.schema.json`、`migrations/finance_event_log.sql`、`tools/verify_chain` | 过账、冲销、反关账、年结与事件原子提交；重复请求不新增事件；篡改可检出；重放余额与账簿一致。复用现有封印锚点；旧数据只建切换基线，不伪造历史事件。 | #4、现有封印/锚点 |
| 6 P2P 快照与投影试点 | `state/p2p.transitions.json`、`projections/p2p/*.sql` | 非法迁移和旧版本覆盖被拒绝；可恢复签发前快照；删除并重建投影后结果相同。 | #4、P2P 契约 |
| 7 AI 证据与人工闸门 | `schema/ai-evidence.schema.json`、`policy/ai-action-gates.rego` | 六类动作均覆盖；AI 身份直调生效接口被拒；缺确认、确认版本过期、跨法人访问均失败。 | #3、#4 |
| 8 切换与回归门禁 | `ci/ontology-gates.yml`、`runbooks/recording-cutover.md` | 142/142 契约、24 关系、16 不变量及既有 234 测试全过；试点完成账簿核对、投影重建、密钥轮换和回切演练；回切不删除已记证据。 | #5、#6、#7 |