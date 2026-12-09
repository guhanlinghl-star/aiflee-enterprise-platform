# GitHub 上还能用什么：按缺口选件，不按名气选

> 2026-12-05 · 与 v1.8 现状对齐（37 对象本体 / 16 模块操作 / 10 项对账）
> 原则：**能嵌的就嵌，不能嵌的只借模型不借代码；许可证先看，再谈功能。**

## 0. 选件规则（先立规矩，再看清单）

| 规则 | 说明 |
|---|---|
| 许可证优先 Apache-2.0 / MIT / BSD | 可闭源分发、可商用、无传染 |
| LGPL 只做「独立进程 + 动态链接」 | 不改它源码、不静态链接，才安全 |
| GPL / AGPL 只当**参照实现** | 抄它的数据模型与流程可以，抄代码不行 |
| 每引入一个件，必须回答三问 | 它替掉我们哪段代码？它失败时系统怎么降级？谁负责升级？ |
| 不引入「整套 ERP」 | 一套 ERP 进来，你的本体就归它了 |

## 1. 五个硬缺口 → 首选件

| 缺口 | 项目 | 许可 | 怎么用 | 风险 |
|---|---|---|---|---|
| 身份 / SSO | [Keycloak](https://github.com/keycloak/keycloak) | Apache-2.0 | 独立 IdP：OIDC 登录、组织与用户同步、离职禁用；我们的会话层改成验它的 token | 运维一个 Java 服务；领域配置要版本化 |
| 细粒度授权 | [OpenFGA](https://github.com/openfga/openfga) | Apache-2.0（CNCF 孵化，约 6k star） | 把「谁能看哪张单据的哪个字段」变成关系元组；后端只问 check/list | 权限数据在它库里，必须与业务写入同事务或补偿同步 |
| 流程引擎 | [Flowable](https://github.com/flowable/flowable-engine) | Apache-2.0 | BPMN 2.0：并行、加签、超时、补偿、版本迁移；我们只保留轻量状态机给闭环用 | Java 服务 + 自己的库；BPMN 建模需要人 |
| 流程建模前端 | [bpmn-js](https://github.com/bpmn-io/bpmn-js) | MIT（bpmn.io） | 浏览器里画 BPMN，导出 XML 给 Flowable | 只解决「画」，不解决「跑」 |
| 湖仓表格式 | [Apache Iceberg](https://github.com/apache/iceberg) | Apache-2.0 | 事实表权威存储：快照、时间旅行、隐藏分区 | 需要 Spark/Flink 或 Trino 才能写得舒服 |
| 流式湖仓 | [Apache Paimon](https://github.com/apache/paimon) | Apache-2.0 | CDC 实时入湖，做 ODS 的「可更新」层 | 与 Iceberg 双格式会增加运维面；非必要不双写 |
| OLAP | [StarRocks](https://github.com/StarRocks/starrocks) | Apache-2.0（CelerData 主导，非 ASF 项目） | 明细 + 聚合查询；物化视图顶 BI | 集群运维成本；小数据量属过度设计 |
| CDC | [Debezium](https://github.com/debezium/debezium) | Apache-2.0 | Postgres/MySQL → Kafka → 湖仓，带 schema 变更捕获 | 需要 Kafka；初期可直接用批量 ETL |
| 元数据与血缘 | [OpenMetadata](https://github.com/open-metadata/OpenMetadata) | Apache-2.0 | 数据目录、字段级血缘、质量规则、术语表 | 部署重（ES/MySQL）；可从「只导血缘」开始 |
| 血缘事件标准 | [OpenLineage](https://github.com/OpenLineage/OpenLineage) | Apache-2.0 | 作业运行时发事件，别自己造血缘格式 | 需要 collector（Marquez） |
| 向量检索 | [pgvector](https://github.com/pgvector/pgvector) | PostgreSQL 许可 | 与业务库同库做向量，避免多一套向量库 | 亿级向量要调索引参数；先做万级 |
| 图查询 | [Apache AGE](https://github.com/apache/age) | Apache-2.0 | Postgres 上的 openCypher，查关系路径 | 与 pgvector 同库要版本兼容验证 |
| 电子签 | [DocuSeal](https://github.com/docusealco/docuseal) | AGPL-3.0 | **只参照**其字段与签章模型；要用就单独部署并接受 AGPL | AGPL 对 SaaS 分发有传染性 |
| 低代码表单 | [Formily](https://github.com/alibaba/formily) / [form-js](https://github.com/bpmn-io/form-js) | MIT | 动态表单 schema 与渲染，替掉手写表单 | 只解决渲染，校验仍要后端 |

## 2. 可以「抄模型不抄代码」的参照实现

| 项目 | 许可 | 借什么 |
|---|---|---|
| [Odoo](https://github.com/odoo/odoo) | LGPL-3.0 | 会计科目表、单据流转、多币种与税的结构 |
| [ERPNext / Frappe](https://github.com/frappe/erpnext) | GPL-3.0 | 采购-收货-应付、销售-开票-应收的字段与状态机 |
| [Apache OFBiz](https://github.com/apache/ofbiz-framework) | Apache-2.0 | 实体关系（可合法借鉴代码）与订单/库存模型 |
| [Apache Fineract](https://github.com/apache/fineract) | Apache-2.0 | 利息、还款计划、账务过账的分录模板 |
| [Tryton](https://github.com/tryton/tryton) | GPL-3.0 | 模块化会计与期间关账的边界 |
| [RuoYi](https://github.com/yangzongzhuan/RuoYi) / [JeecgBoot](https://github.com/jeecgboot/JeecgBoot) | MIT / Apache-2.0 | 权限、菜单、代码生成的工程惯例（不引入整套） |
| [Plane](https://github.com/makeplane/plane) | AGPL-3.0 | 项目/周期/工时交互（只借 UX） |
| [Metabase](https://github.com/metabase/metabase) / [Superset](https://github.com/apache/superset) | AGPL / Apache-2.0 | BI 层：Superset 可嵌，Metabase 仅参照 |

## 3. 推荐采用顺序（按「解锁了什么」排）

| 步 | 引入 | 解锁 | 代价 |
|---|---|---|---|
| 1 | Keycloak | 真实员工能登录、离职即禁用 | 1 个服务 + 领域配置版本化 |
| 2 | OpenFGA | 字段/行级权限可证明，不再靠应用层 if | 权限同步链路 |
| 3 | PostgreSQL + pgvector | 多写者、并发、向量检索同库 | 迁移与压测 |
| 4 | Flowable | 并行/加签/超时/补偿 | BPMN 建模 + 版本迁移 |
| 5 | Debezium + Iceberg | 事实层可回溯、可时间旅行 | Kafka/Spark 运维 |
| 6 | StarRocks | BI 与聚合性能 | 集群 |
| 7 | OpenMetadata + OpenLineage | 指标口径与字段血缘可查 | 部署重，先只导血缘 |

**不要一次上七件。** 每件都要能独立回滚，否则第一件出问题就全线停。

## 4. 明确不建议引入的

| 项 | 原因 |
|---|---|
| 整套 Odoo / ERPNext 替换自研 | 你的本体、契约、审计全被它的模型接管，二次开发成本高于自研 |
| 自建 IAM | 密码、MFA、会话、审计四件套自己做必然出洞 |
| 自建 BPMN 引擎 | 并行/补偿/版本迁移的语义坑极深 |
| 自建 OLAP | 列存、向量化、物化视图不是三五人能维护的 |
| AGPL 组件嵌入 SaaS 主链路 | 分发即触发开源义务，法务风险 |
| 「大而全」数据中台产品 | 落地周期长，且不解决你的口径问题 |

## 5. 与当前代码的接口点（落地位置）

| 件 | 接入点 | 改动量 |
|---|---|---|
| Keycloak | `lib/platform/auth.mjs` 的 `issueToken/verifyToken` 换成验 JWT；`serve.mjs` 的 `/api/platform/login` 换成跳转 OIDC | 小 |
| OpenFGA | `auth.mjs` 的 `can()` 换成 FGA check；`maskRow` 依据 FGA 字段关系 | 中 |
| PostgreSQL | `lib/platform/db.mjs` 换驱动，SQL 基本兼容（自增改 identity、`PRAGMA` 换 `SET`） | 中 |
| Flowable | `lib/workflow/engine.mjs` 的 `start/decide` 改调 Flowable REST；实例表保留映射 | 中 |
| Debezium/Iceberg | 新增 `etl/cdc/`，`etl.mjs` 保留批量路径做对账基线 | 大 |
| pgvector | `doc_chunk` 加 `embedding vector(1024)`，检索改 `ORDER BY embedding <=> $1` | 小 |

## 6. 一句话

> **缺口用成熟件补，本体和口径必须自己拿。**
> 引件只借「别人踩过的坑」，不借「别人定义的世界」。

变更：2026-12-05 lead
