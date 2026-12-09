# 企业数字化平台：完整方案与工程拆分

> 2026-12-04 · v0.1
> 目标：在现有 AI 人力资源产品（259 表数据仓 + 十个模块）之上，补齐文件管理、工作流、审批、权限/登录、连接器脚本化、AI 生成流程与数据中心，形成一个可生产的企业数字化平台。
> 说明：金额/周期/人数为方案假设；开源项目的许可证以仓库 LICENSE 与法务意见为准。

## 0. 结论：先建四块地基，再谈“全模块”

| 顺序 | 地基 | 为什么先做 |
|---|---|---|
| 1 | 身份/租户/权限 | 流程、数据、文件都依赖“谁是谁、能看什么” |
| 2 | 工作流 DSL + 审批运行时 | 没有它，所有模块都只是看板 |
| 3 | 连接器 manifest + 契约测试 | 没有它，接口会退化成“点界面配、每客户一套” |
| 4 | 数据中心（ODS/DWD/DWS/ADS） | 没有它，报表直连源库、口径不可追 |

**“画完流程图就能生产使用”是可达的，但有边界**：
- 标准审批（表单、或签/会签/依次、条件、超时、抄送）可以 100% 配置化。
- 涉及外部系统写回、复杂计算、文件归档的节点，必须有已发布的 connector/service；不能靠画布内联 HTTP。
- 复杂条件表达式、跨租户流程、金额/合规阈值，必须人工评审后才能发布。

## 0.1 GitHub 2024+ 1000 星检索（2026-12-04）

按 12 个 topic 检索 `created:>=2024-01-01 stars:>=1000`，命中 476 个，去重索引 253 个；完整索引与采纳表在 [research/README.md](research/README.md)。

**直接采用为基础设施**：Keycloak、OpenFGA、Flowable、bpmn-js、Formily、PostgreSQL、pgvector、Apache AGE、MinIO、Nextcloud、OpenMetadata、Kafka/Debezium、Temporal、DocuSeal。

**评估后采纳/参考**：AureusERP（MIT，Laravel ERP）、Open Mercato（MIT，AI 业务框架）、Carbon（制造 MES/QMS）、CordysCRM（AI CRM）、Superglue（系统连接）、Semantica（Graph-native 语义层）、FlowGram（流程画布）、Coze Studio/Astron Agent（Agent 工作台）、IDA Pro MCP/Ghidra MCP/LLM4Decompile（逆向实验室）。

**不采纳为底座**：AI 教程/模板集合、简历投递机器人、网站克隆器、无许可证项目、把 AGPL/GPL 直接链进闭源核心。

2T 硬盘已更新：`/Volumes/2T固态硬盘/AI-Coding-OS/registry/2024-1000star/`（索引）与 `selected/2024-1000star/`（少量 shallow clone）。

## 1. 开源选型矩阵

| 类别 | 主选 | 备选 | 理由 | 许可证/风险 | 不要选谁 |
|---|---|---|---|---|---|
| ERP/企业管理 | Odoo 社区版 | ERPNext | Odoo 模块全、ORM/会计/制造/HR 成熟；ERPNext 财务制造完整 | Odoo 社区 LGPLv3，企业版 OEEL 专有需隔离；ERPNext GPLv3 | Twenty 只做 CRM；OpenBoxes 偏医疗物资 |
| 文件/文档 | Nextcloud | Seafile | Nextcloud 有 OIDC、外部存储、版本、协同生态；Seafile 同步性能强 | 两者 AGPLv3，商用分发需评估 | Paperless 只归档；Outline/Docmost 只知识库 |
| 对象存储 | MinIO | Ceph/S3 | S3 兼容、版本、生命周期、自托管 | MinIO AGPLv3 | 本地磁盘/NFS 做附件主存 |
| 低代码/内部工具 | NocoBase | Directus | 模型驱动、插件、权限、表单强 | NocoBase 商业插件需评估；Directus BSL 1.1 有商用限制 | Appsmith/ToolJet 偏页面拼装；Refine 需前端开发 |
| 工作流/BPM | Flowable | Temporal | Flowable 原生 BPMN/DMN、审批语义完整、Apache-2.0 | Flowable Apache-2.0；Temporal MIT | n8n/Node-RED 审计弱；Airflow 是批调度；Camunda 8 许可需评估 |
| 身份/登录 | Keycloak | Authentik | OIDC/SAML/LDAP/组织/联邦成熟 | Apache-2.0 | 自研登录、散落账号 |
| 权限 | OpenFGA | Casbin | ReBAC 适合对象/文档/审批实例层级授权 | Apache-2.0 | 纯 RBAC 硬编码复杂数据权限 |
| 表单 | Formily | JSON Forms | 动态 Schema、联动、校验强 | MIT | 每张表单手写前端 |
| 流程图 | bpmn-js | React Flow | 与 Flowable BPMN 对齐，标准可执行 | MIT | LogicFlow 非 BPMN，不做审批标准图 |
| OLTP | PostgreSQL | MySQL | 事务、JSONB、pgvector、AGE 同库 | PostgreSQL License | 低代码内置库承担核心账务 |
| OLAP | ClickHouse | Doris | 列存、聚合快、运维成熟 | Apache-2.0 | 报表直连源库 |
| 数据集成 | Debezium+Kafka | Airbyte | CDC 保留变更；Airbyte 补 API/批量 | Debezium/Kafka Apache-2.0；Airbyte 部分 ELv2 | 点对点定时抽数、无契约 |
| 元数据 | OpenMetadata | DataHub | 目录、血缘、质量、Owner 一体 | Apache-2.0 | 无元数据、无血缘 |
| 建模/指标 | dbt | Cube | dbt 做 SQL 转换与测试；Cube 做指标语义层 | Apache-2.0 | Excel 口径直接进报表 |
| 向量/图谱 | pgvector + Apache AGE | Milvus/Neo4j | 与 Postgres 同库，事务一致、运维简单 | PostgreSQL/Apache-2.0 | 过早引入多套专用库 |
| 电子签 | DocuSeal | Documenso | 自托管、API、审计、模板 | AGPLv3 | 闭源 SaaS 存核心合同 |

**结论**：PostgreSQL + MinIO + Kafka + Keycloak + Flowable + OpenFGA + Nextcloud + NocoBase 为基线；Odoo 做 ERP 参考/集成目标；DocuSeal 做签批补充。所有组件走 OIDC 与事件总线，不建烟囱。

## 2. 总体架构

```
门户 / 工作台（按角色“待我处理”）
  │
  ├── 身份：Keycloak（OIDC/SAML/MFA/员工登录）
  ├── 权限：OpenFGA（对象关系）+ 字段策略
  ├── 流程：Flowable（BPMN/DMN）+ bpmn-js 画布
  ├── 连接器：manifest → codegen → adapter → 契约测试
  ├── 文件：Nextcloud/Seafile + MinIO + Paperless + DocuSeal
  ├── 数据：Postgres（OLTP）+ ClickHouse（OLAP）+ Kafka/Debezium
  └── 元数据：OpenMetadata + dbt + Cube + pgvector/AGE
```

**统一原则**：
- 流程定义进 Git，生产只认发布快照；画布不能直接改生产。
- 连接器进 Git，生产禁止裸 URL/内联 HTTP。
- 权限默认拒绝，先租户/组织，再对象/字段。
- 所有写操作有幂等、回执、证据、审计。
- AI 只生成草案，发布必须人工签核。

## 3. 工作流 DSL 与运行时

### 3.1 DSL

机器可读 schema 已落盘：[spec/workflow.schema.json](spec/workflow.schema.json)；示例：[spec/examples/leave-approval.yaml](spec/examples/leave-approval.yaml)。

根字段：`workflowKey、version、status、title、variables、forms、policies、nodes、edges、metadata`。

节点类型：

| 类型 | 作用 | 必填 |
|---|---|---|
| `start` | 发起人范围、表单、幂等键 | formRef |
| `form` | 表单/附件/字段权限 | formRef |
| `approval` | 审批人策略、或签/会签/依次、超时 | assigneePolicy |
| `condition` | 白名单表达式分支 | condition |
| `parallel` | 分叉/汇聚 | config.mode |
| `timer` | 延时/到期 | timeoutSec |
| `service` | 调用 connectorRef.operationId | connectorRef |
| `subflow` | 引用已发布流程 | workflowKey+version |
| `end` | 终态/结果码/后置事件 | — |

**版本规则**：
- `workflowKey@version` 不可变；发布后只读。
- 实例绑定发布版本；回滚只切流量，不删旧版。
- 破坏性变更（改节点语义/字段/审批人规则）升 major；加可选字段升 minor。
- 发布前必须：schema 校验、静态检查、模拟运行、权限反例、diff 评审。

### 3.2 “画完就能用”的边界

| 流程类型 | 能否零代码 | 条件 |
|---|---|---|
| 请假/报销/采购申请/入职 | 可以 | 表单 + 审批 + 通知 + 附件 |
| 需要写 ERP/CRM/HRMS | 半自动 | 必须引用已发布 connector action |
| 金额/合规条件复杂 | 需评审 | 条件表达式白名单 + 人工签核 |
| 跨租户/跨法人 | 需评审 | 权限与数据边界显式声明 |
| 长事务/补偿 | 需工程 | Flowable 服务任务 + 补偿/重试 |

### 3.3 审批语义

- 模式：或签（any）、会签（all）、依次（sequence）。
- 审批人：用户/角色/直属经理/组织负责人/字段值/组；支持代理与转交。
- 加签：前加签/后加签；会签最低通过数。
- 条件：`days > 3`、`amount >= 5000`、`org.type == 'sales'`；只允许白名单函数与变量。
- 超时：提醒 → 升级 → 自动通过/拒绝（按流程配置，默认不自动通过）。
- 撤回：仅发起人、未完成节点；已产生外部写回需补偿。
- 重复提交：`workflowKey + businessKey + version` 唯一；幂等返回同一实例。
- 职责分离：发起人不能审批自己；金额/采购/付款节点强制双人。
- 审计：每次提交、审批、转交、加签、撤回、超时、写回都写事件。

## 4. 权限与员工登录

### 4.1 认证

- Keycloak 作为 IdP：OIDC/SAML、LDAP/AD、企业微信/钉钉/飞书联邦（按客户）。
- 员工登录：SSO 优先；本地账号仅演示/应急；MFA 对 HR/财务/管理员强制。
- 组织/人员同步：从 PPL01/PPL09/ORG02 同步到 Keycloak 用户/组；离职即禁用。
- 会话：短 token + refresh；管理员会话更短；登录/失败/锁定审计。

### 4.2 授权

- **RBAC**：角色（employee/manager/hrbp/finance/admin）→ 功能权限。
- **ReBAC**：OpenFGA 管对象关系：`user:alice member org:ou1`、`doc:1 parent folder:hr`、`approval:123 subject leave:456`。
- **字段级**：薪资、身份证、银行账号、合同金额单独策略；默认脱敏。
- **租户**：所有表带 `tenant_id`；RLS + OpenFGA 双保险。
- **审批职责分离**：发起人/审批人/付款人不能同一人；代理需有效期。

## 5. 连接器脚本化（不再“点界面配接口”）

### 5.1 Manifest

示例：[spec/connector.schema.yaml](spec/connector.schema.yaml)。

一份 manifest 包含：
- `connector/version/baseUrl/auth`
- `objects`：读路径、分页、ID、字段映射
- `actions`：路径、方法、幂等键、输入输出
- `tests`：fixtures、contract 用例
- `rateLimit/retry/timeout`
- `owner/secretRef`

### 5.2 工程化流水线

```
manifest.yaml
  → schema 校验
  → codegen（TS/Rust adapter + 类型 + mock）
  → 契约测试（fixtures + sandbox）
  → CI（breaking change 检查）
  → 发布 connectorRef@version
  → 流程只能引用已发布版本
```

命令（设计）：
```
wb connector init beisen
wb connector gen beisen
wb connector test beisen --sandbox
wb connector publish beisen@1.0.0
```

**禁止**：生产流程内联 HTTP、在低代码里手填 URL、连接器版本漂移、密钥进 Git。

## 6. AI 快速建立任务流

### 6.1 流程

1. 用户用自然语言描述：“员工请假超过 3 天，经理审批后 HRBP 会签，抄送考勤”。
2. AI 解析：意图、对象、表单字段、审批人、条件、动作。
3. 生成 **DSL 草案**（不是直接生成 BPMN/代码）。
4. 静态校验：schema、节点连通、条件白名单、审批人可解析、connector 已发布。
5. 权限检查：发起人范围、审批人范围、字段可见性、职责分离。
6. 模拟：用样例数据跑一遍，显示每个节点谁审、什么条件、写回什么。
7. 人工确认：画布 diff + 风险提示 + 签核。
8. 发布 `workflowKey@version`，绑定表单/连接器版本。
9. 运行监控：实例、超时、失败、越权拒绝。

### 6.2 防幻觉/防越权

- AI 只能使用**已注册的对象/动作/连接器**；未知项必须提问，不得编造。
- 生成结果必须过 schema + 静态检查 + 模拟；失败不得发布。
- 生成流程带 `aiGenerated: true` 标记；高风险节点（金额/付款/权限）强制人工评审。
- 全量保存 prompt、模型版本、生成 DSL、diff、审批人，便于复盘。
- 评测集：20 个标准流程 + 10 个反例（越权/缺审批/死循环/无 connector）。

## 7. 数据中心设计

```
源系统/259 表 → ODS（原始/CDC）→ DWD（对象/事实）→ DWS（域汇总）→ ADS（指标/报表）
                              ↘ 元数据/血缘/质量
                              ↘ pgvector（文档/技能/JD） + AGE（对象图）
```

| 层 | 存什么 | 存储 |
|---|---|---|
| ODS | 原始快照/变更、批次、水位 | Postgres 分区 + MinIO 原始文件 |
| DWD | 员工/组织/岗位/项目/发票/订单等规范对象 | Postgres `core/hr/fin/scm/crm` |
| DWS | 员工 360、客户 360、项目 P&L、应收账龄 | ClickHouse/Doris 或 Postgres 物化视图 |
| ADS | 指标、驾驶舱、报告 | Cube + BI/前端 |
| 向量 | JD/SOP/报告/合同块 | pgvector（HNSW） |
| 图谱 | 人-组织-岗位-项目-技能-订单-发票 | `graph.edge` + AGE 只读 |

**质量门**：
- 数据契约（字段/类型/枚举/可空/口径）版本化。
- 质量规则：空值、唯一、参照、时间单调、金额守恒、跨表对账。
- 259 表先接 20 张核心表；`SEMANTIC_AUDIT` 的 23 条不通过（8 CRITICAL）作为接库闸门。
- 报表只读 DWS/ADS，禁止直连源库。
- 血缘从 Kafka→ODS→DWD→DWS→ADS 自动采集；OpenMetadata 展示。
- 备份：3-2-1、Postgres PITR、MinIO 版本/跨域复制；季度恢复演练。

## 8. 文件与知识

| 需求 | 选型 | 接入 |
|---|---|---|
| 文件同步/共享 | Nextcloud（备选 Seafile） | OIDC、WebDAV、S3 外部存储 |
| 对象存储 | MinIO | S3 API、版本、生命周期 |
| 扫描/OCR/归档 | Paperless-ngx | 监听目录/API，回写对象 ID |
| 知识库 | Outline/Docmost | OIDC、API、全文/向量 |
| 电子签 | DocuSeal | API、模板、审计 |

**权限**：文件/文件夹映射 OpenFGA；对象附件通过 `object_type/object_id` 关联；下载/分享/外链都审计；DLP/病毒扫描；保留与删除策略。

## 9. 模块与门户

已有企业门户：`/enterprise`，AI 人力资源独立；财务/销售/供应链/项目归“经营管理”；产品/战略/数据归“产品与战略”。详见 [13-HR产品整合与其他模块设计](../FDE产品设计/13-HR产品整合与其他模块设计.md)。

每个模块统一模板：`manifest.yaml + domain + app + adapters + evals + ui`；只写对象/链接/Action/函数/接口，不各造一套。

## 10. 工程拆分（八条线）

| 线 | 内容 | 交付 | 依赖 | 估算 |
|---|---|---|---|---|
| WP0 | 工程基线 | Git、CI、环境、密钥、feature flag、可观测 | — | 1 周 |
| WP1 | 身份/租户/权限 | Keycloak realm、OIDC、OpenFGA、RLS、审计 | WP0 | 2–3 周 |
| WP2 | 工作流 DSL/画布 | schema、编译器、bpmn-js 画布、校验器 | WP1 | 3–4 周 |
| WP3 | 审批运行时 | Flowable 部署、实例状态机、超时/代理/加签 | WP2 | 3–4 周 |
| WP4 | 连接器/文件 | manifest、codegen、契约测试、Nextcloud/MinIO | WP1 | 3–4 周 |
| WP5 | 数据中心 | 20 表→ODS/DWD、元数据、质量、DWS/ADS | WP0 | 4–6 周 |
| WP6 | HR 垂直切片 | 招聘/入职/假勤/绩效 + 4 个流程 | WP2/3/4/5 | 4–6 周 |
| WP7 | 财务/销售/项目 | 应收/商机/工时只读 + 3 个流程 | WP5/6 | 6–8 周 |
| WP8 | AI 生成/治理 | 生成器、模拟、评测、发布门 | WP2/3/6 | 3–4 周 |

**顺序**：WP0 → WP1 → WP2/WP4 并行 → WP3 → WP6（垂直切片）→ WP5 并行 → WP7 → WP8。

**团队假设**：平台架构 1、后端 2–3、前端 1–2、数据 1–2、安全/SRE 1、FDE/产品 1–2（8–12 人）。MVP 6–9 个月；全模块 12–18 个月。

## 11. 最容易失败的五点

1. **不做垂直切片，一次替换 ERP** → 先做“请假+审批+附件+审计”6 周闭环。
2. **点界面配接口** → manifest 必须进 Git；生产禁裸 URL；CI 契约测试。
3. **流程版本与实例混乱** → 发布快照不可变，实例绑版本；回滚切流量不删旧版。
4. **权限事后补** → 默认拒绝；Keycloak 认证 + OpenFGA 关系 + 字段策略前置。
5. **数据质量与 AI 幻觉** → 259 表先做契约/质量门；AI 生成必须 schema/模拟/人工签核/灰度。

## 12. 头两周（可直接开工）

| 天 | 交付 | 验收 |
|---|---|---|
| 1–2 | Git 基线、CI、密钥、环境 | 干净 clone 可跑；无密钥入库 |
| 3–4 | Keycloak realm + 员工 OIDC 登录 + 组织同步 | 员工 SSO；离职禁用；跨租户拒绝 |
| 5–6 | `workflow.schema.json` + 请假 DSL + 校验器 | schema 校验失败可定位；示例通过 |
| 7–8 | Flowable 部署请假流程 + bpmn-js 画布 | 发起→经理→HRBP→抄送→结束；版本绑定 |
| 9–10 | 连接器 manifest + mock + 契约测试 | 重复审批幂等；失败有回执 |
| 11–12 | 20 表只读 API + 审计 | 同一员工/组织/请假与源库一致 |
| 13–14 | 演示 + 复盘 | 一条链路可复现；问题清单 |

## 13. 仓库内已落盘

- [workflow.schema.json](spec/workflow.schema.json)：DSL Schema
- [leave-approval.yaml](spec/examples/leave-approval.yaml)：请假审批示例
- [connector.schema.yaml](spec/connector.schema.yaml)：连接器 manifest 示例

变更：2026-12-04 lead 基于 v4.1-flash 选型评审与企业门户现状整理。

## 14. 当前进度（2026-12-04）

**已完成**
- GitHub 2024+ 1000 星相关项目检索：476 命中 / 253 去重索引；采纳清单见 `research/adoption.md`。
- 2T 硬盘更新：索引 `AI-Coding-OS/registry/2024-1000star/`，selected shallow clone 328MB（AureusERP、Semantica、FlowGram、CordysCRM、IDA Pro MCP、Ghidra MCP）。
- 平台架构、工作流 DSL Schema、请假审批示例、连接器 manifest 示例。
- 企业门户 `/enterprise` 与板块注册表已上线（本地生产 8797）。
- 可运行审批切片 `/workflow`：请假（经理→HRBP）+ 采购（经理→5 万以上财务）；表单由流程定义动态渲染；带权限/职责分离/审计。
- 连接器 manifest 校验 + codegen + mock sandbox + 契约测试；`/api/connectors`；平台板块已展示“集成连接器”。
- 数据底盘套件：`data-chassis/`（5 份契约、校验器、合成数据生成器、compose、20 表映射）。
- `/datasets` 数据契约页与 `/api/datasets` 已上线；25 条对象/流程/权限/连接器/契约测试通过。
- 员工目录/角色权限（demo）：employee / manager / hrbp / hr / finance；生产替换 Keycloak/OpenFGA。
- 对象注册表 `/objects`：Employee / LeaveRequest / PurchaseRequest，含字段/关系/Owner/SoR；12 条回归测试。
- 采购申请流程：经理 → 5 万以上财务；表单由流程定义动态渲染。

**未完成**
- Keycloak 员工登录、OpenFGA 权限、RLS。
- Flowable 审批运行时、bpmn-js 画布、DSL 编译器。
- 连接器 codegen/契约测试、文件服务、数据中心 ETL。
- HR 四个工作台与财务/销售/项目 Action。

**下一步顺序**
1. WP0 工程基线（Git/CI/密钥/环境）。
2. WP1 身份/权限（Keycloak realm、OIDC、OpenFGA、RLS）。
3. WP2 DSL 校验器/编译器 + 请假流程端到端。
4. WP4 连接器 manifest + 契约测试。
5. WP5 20 表→ODS/DWD。
6. WP6 HR 垂直切片。
