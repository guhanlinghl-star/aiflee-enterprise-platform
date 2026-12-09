# FDE 通用企业数据底盘：多模型评估与最终架构

> 2026-12-04 · v0.1
> 评审模型：Astra 6.2、Sol（plan）、Fable 5.2（plan_review）、Opus 5.5（review）
> 原文：[research/model-evals/](research/model-evals/)
> 目标：上亿营收企业、FDE 多客户复制交付、结构化 + 非结构化、长期演进。

## 0. 结论：四模型共识 > 80%，只在一个 OLAP 上分歧

| 议题 | Astra | Sol | Fable | Opus | 最终取舍 |
|---|---|---|---|---|---|
| 数据面 | 单租户 | 单租户 | 单租户 | 单租户 | **单客户单租户**；控制面只收元数据 |
| 表格式 | Iceberg 主 | Iceberg 发布面 | 只留 Iceberg | Iceberg 唯一事实 | **Iceberg 唯一权威；Paimon 只做实时 ODS** |
| OLAP | Doris | StarRocks | StarRocks | StarRocks | **StarRocks**（3:1，Iceberg 外表/物化视图够用） |
| 批/流 | Spark + Doris | Spark + StarRocks | Spark + StarRocks | Spark + Flink | **Spark 批 + Flink 只做 CDC** |
| 对象模型 | 统一对象 | 统一对象 | 对象为交付中心 | 对象 YAML 编译 | **对象模型是主源，不统一源表** |
| 权限 | 检索前过滤 | 先授权再检索 | 单一策略源 | 策略即代码 | **对象层策略，下推到 OLAP/向量** |
| 目录/血缘 | OpenMetadata/OpenLineage | 同 | 同 | 同 | **OpenMetadata + OpenLineage** |
| 向量 | pgvector | pgvector | pgvector | pgvector | **pgvector，不先上 Milvus** |
| 图 | AGE 可选 | AGE 可选 | AGE 不进默认 | AGE 只做遍历 | **先边表+递归 CTE；AGE 后置** |
| 消息 | 不强调 | 不强调 | 不要默认 Kafka | 不要默认 Kafka | **先 Outbox/Flink CDC，不先 Kafka** |
| 联邦查询 | 可选 | 可选 | 不要 Trino | 可选 | **Trino 后置** |

**最终判断**：Fable 的“做减法”和 Opus 的“对象模型 + 权限即代码”最接近可施工；Sol 的控制面/数据面分离与 Astra 的“证据快照”补齐治理。合并后形成下面的架构。

## 1. 什么叫“FDE 数据底盘”

不是一套数据平台软件，而是**可复制交付的底盘**：

```
安装包 + 源适配器 + 对象模型 + 湖仓 + 语义/向量 + 权限 + 证据 + 升级
```

每个客户一套独立数据面；FDE 只带配置、映射包、扩展包，不改核心。客户数据不出客户环境；云端模型只收脱敏后的最小片段。

**与普通数据中台的区别**：
- 普通中台按项目定制；底盘按版本发行。
- 普通中台交付报表；底盘交付对象、契约、权限、证据、升级。
- 普通中台连数据库；底盘管“来源键→对象 ID→快照/文件哈希→证据”。

## 2. 最终架构

```
┌──────────────────────────────────────────────┐
│ 控制面（集中）：版本 / 模板 / 策略 / 许可 / 健康指标 │
│ 不收客户数据；客户侧 Agent 拉取               │
└──────────────────────────────────────────────┘
                     │ 版本/模板/策略
┌──────────────────────────────────────────────┐
│ 客户数据面（单租户）                          │
│  ┌────────────────────────────────────────┐  │
│  │ 接入：CDC / API / 文件 / 邮件 / 工单     │  │
│  │ 原始层：对象存储 raw（不可变）            │  │
│  │ 表格式：Iceberg（权威）+ Paimon（实时ODS）│  │
│  │ 计算：Spark 批 / Flink CDC / StarRocks  │  │
│  │ 对象：Postgres + 对象注册 + 映射契约      │  │
│  │ 语义：指标/对象/关系 + pgvector           │  │
│  │ 治理：OpenMetadata + OpenLineage          │  │
│  │ 权限：Keycloak + OpenFGA + 字段策略       │  │
│  │ 证据：快照 ID / 文件哈希 / 审批 / 审计    │  │
│  └────────────────────────────────────────┘  │
└──────────────────────────────────────────────┘
                     │ 脱敏最小片段
              ┌──────▼──────┐
              │ 模型网关     │
              │ 路由/脱敏/审计│
              └─────────────┘
```

### 2.1 七个不可动摇的原则

1. **单客户单租户数据面**；控制面不存客户数据。
2. **Iceberg 是唯一权威表格式**；Paimon 只做实时 ODS，单向合并，不双写。
3. **一个 OLAP**：StarRocks；不并装 Doris。
4. **对象模型是主源**：不把 259 张源表硬拼宽表；源表→对象映射版本化。
5. **先授权，再检索，再出境**：ACL 继承到 chunk；模型只收最小片段。
6. **证据不可缺**：每个结论能指到 Iceberg snapshot / 文件哈希 / 审批记录。
7. **FDE 交付的是发行版，不是项目**：核心层不可改，差异进扩展层；支持 N-2。

## 3. 存储与计算：最终选型

| 层 | 选择 | 说明 |
|---|---|---|
| 对象存储 | S3/OSS/COS + MinIO（自托管） | 唯一持久化底座；raw/lake/ai/archive 分桶 |
| 表格式 | Iceberg + REST Catalog | 快照/时间旅行/多引擎；Hive Metastore 不新建 |
| 实时 ODS | Paimon（可选） | 仅分钟级 CDC；单向合并 Iceberg |
| 批处理 | Spark | ETL/回填/ML/表维护 |
| 流 | Flink CDC | 只做入湖/实时 ODS，不写复杂业务逻辑 |
| OLAP | **StarRocks** | 唯一服务层；Iceberg 外表/物化视图 |
| OLTP | PostgreSQL | 对象注册、映射、元数据、任务 |
| 向量 | pgvector | 与对象/权限同库；不先上 Milvus |
| 图 | 边表 + 递归 CTE | AGE 后置，压测有收益再上 |
| 调度 | Airflow/DolphinScheduler（可选） | 需发 OpenLineage 事件 |
| 建模 | dbt（可选） | SQL 变换与测试 |
| 治理 | OpenMetadata + OpenLineage | 不并装 DataHub |

**不要进默认栈**：Hudi/Delta、Doris+StarRocks 并存、Milvus、Neo4j、DataHub、Hive Metastore/HDFS/YARN、Kafka 作默认总线、Trino 首期。

## 4. 对象模型：交付中心

- 核心对象：Employee、OrgUnit、Supplier、Customer、Item、Contract、PurchaseRequest、PurchaseOrder、Payment、Project、Document、ApprovalInstance、Task、Event。
- 每个对象：`objectType / ownerDomain / systemOfRecord / schemaVersion / lifecycle / fields / relations / access`。
- 对象定义用 YAML/JSON 进 Git；编译生成 Iceberg 表、Postgres 注册、指标、权限策略。
- 259 张源表按域渐进映射；先 20 张核心表，不一次全接。
- 文件挂对象：`document.object_type/object_id`；chunk 继承 ACL。
- 图谱只做关系/影响/血缘，不做事实主存。

## 5. 权限、证据、AI 检索

- 身份：Keycloak/OIDC；组织/人员从 HR 主数据同步。
- 授权：OpenFGA 关系 + 字段策略；同一下推 StarRocks 行列权限和 pgvector 检索过滤。
- 检索：ACL 前置过滤；chunk 带 `acl_hash/source_version`；撤权/删除级联重建，设 SLA。
- 证据：Iceberg snapshot ID、文件哈希、解析版本、审批人、策略版本、模型版本。
- 出境：数据分级；L3+ 不向量化/不出客户；网关脱敏 + 审计；高密级走本地模型或拒答。

## 6. FDE 交付套件（8 项）

1. 版本锁定安装包：Docker Compose/Helm、IaC、离线包、S/M/L 规格。
2. 源适配器与 CDC 模板：ERP/HR/CRM/邮件/工单。
3. 对象模型包：核心对象、关系、ID 规则、259 表映射模板、扩展规范。
4. 批流作业与回填/对账脚手架：Iceberg/Paimon/StarRocks。
5. 权限与模型网关策略包：角色模板、字段策略、脱敏规则、越权测试集。
6. 目录/血缘/审计证据模板：OpenMetadata/OpenLineage、证据包导出。
7. 质量套件：财务勾稽、数据测试、AI 检索评测集、红队用例。
8. 运维 Runbook：监控、备份恢复、升级回滚、灾备演练。

## 7. 三年演进

| 年 | 只做一件最重要的事 | 验收 |
|---|---|---|
| Y1 | 可复制底盘 + 对象模型 v1 + 20 表映射，3 家客户跑通 | 第 3 家交付周期 ≤ 首家的 1/3 |
| Y2 | 非结构化对象化：合同/邮件/工单挂对象，带权限/证据的 AI 检索 | 撤权/删除 SLA；答案可溯源 |
| Y3 | 对象上的 Action + 行业模板 + 跨客户升级 | N-2 升级；行业包复用 |

## 8. 最容易失败的点

1. **向量是无权限副本**：撤权不传播 → 检索前 ACL + 撤权 SLA。
2. **CDC 重放/漏删**：主键变更/删除标记/位点对账 → 对账失败冻结发布。
3. **客户分叉**：核心层就地改 → 核心/扩展分层，N-2，契约测试。
4. **云端模型隐性出境**：RAG 上下文即数据 → 分级/脱敏/审计/本地模型。
5. **湖表维护缺失**：小文件/快照膨胀 → compaction/expire 内置，SLO 告警。
6. **控制面爆炸半径**：集中执行 → 只下发版本/策略，客户侧执行。

## 9. 与现有 aiflee 平台的关系

已落地：
- 对象注册表（Employee/LeaveRequest/PurchaseRequest）
- 流程/审批（请假、采购）
- 权限（demo 员工目录/角色）
- 连接器 manifest/codegen/mock/契约测试
- 企业门户

数据底盘待落地：
- Iceberg/StarRocks/Postgres 数据面安装包。
- 20 表→对象映射与数据契约。
- OpenMetadata/OpenLineage。
- pgvector/ACL 检索。
- FDE 交付套件。

## 10. 首个 90 天施工

| 周 | 交付 | 验收 |
|---|---|---|
| 1–2 | 单客户 Docker Compose：MinIO + Postgres + Iceberg REST + Spark + StarRocks | 一张 Iceberg 表可写/读/时间旅行 |
| 3–4 | 对象模型 v1 + 20 表映射 + 数据契约 | 员工/供应商/采购申请 3 对象可查 |
| 5–6 | 2 个源 CDC → Flink → Paimon/Iceberg | 延迟/重复/删除可解释 |
| 7–8 | OpenLineage/OpenMetadata + 权限策略 | 字段级血缘可见；越权拒绝 |
| 9–10 | 文件→OCR→chunk→pgvector；ACL 前置 | 检索命中且不越权 |
| 11–12 | 备份/升级/回滚/压测 + FDE 交付包 | 恢复演练通过；第 2 客户可复制 |

## 11. 最终选型清单

**必须**：Iceberg、Spark、Flink CDC、StarRocks、PostgreSQL、pgvector、OpenMetadata、OpenLineage、Keycloak、OpenFGA、MinIO/S3、Airflow（可选）、dbt（可选）。

**可选**：Paimon（实时 ODS）、Trino（多源联邦）、AGE（图查询刚需）、Docling/Unstructured（文档解析）、Soda/Great Expectations（质量）。

**不要默认**：DataHub、Hudi/Delta、Milvus、Neo4j、Doris（与 StarRocks 二选一）、Kafka（无必要不建）、Hive Metastore/HDFS/YARN。

变更：2026-12-04 lead，基于 Astra 6.2 / Sol / Fable 5.2 / Opus 5.5 四模型评估合并。
