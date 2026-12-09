# opus 评估原文

## 1) 5 个关键架构决策

1. **Iceberg 作为唯一事实表格式**：Paimon 只承接 CDC 入湖的 ODS 层，再定期合并进 Iceberg。不做双格式并行。原因是只保留一套 Catalog 和快照语义，证据可以精确指向某个 snapshot。
2. **OLAP 只选 StarRocks**：放弃 Doris+StarRocks 双栈，Trino 首期不上。StarRocks 的 Iceberg 外表和物化视图足以覆盖 BI 与湖查询，少一个引擎就少一套权限和运维。
3. **对象模型以代码为主源**：客户、员工、合同、项目、产品等核心对象用 YAML 定义，编译成 Iceberg 表、指标和 PG 映射。放弃按客户手搓宽表。AGE 只做关系遍历，不做主存储。
4. **权限策略即代码**：一份分级分类+行列策略，同时编译到 StarRocks 和 pgvector 检索过滤。放弃 Ranger 全家桶。AI 权限在检索时过滤，不靠 prompt 约束。
5. **控制面只管元数据**：控制面下发模板、版本和策略，客户侧 Agent 拉取执行，数据不出客户。云端模型只接收脱敏后的最小片段，每条回答附“源文件/行+快照ID”。放弃独立向量库，千万级 chunk 内 pgvector 足够。

## 2) 易忽略的 3 个风险

- **湖表维护缺失**：小文件、快照膨胀会拖垮性能和成本。
  - 止损：交付包内置 compaction、快照过期、孤儿文件清理作业，并设置 SLO 告警。
- **敏感信息经向量泄露**：薪酬、合同条款被 embedding 后绕过原系统权限。
  - 止损：入湖时完成分级；L3 及以上字段不做向量化；ACL 随 chunk 继承；用越权检索用例做 CI 门禁。
- **客户分叉导致无法升级**：FDE 在核心层就地定制，各客户版本逐渐分化。
  - 止损：严格分为核心层和扩展层；仅支持 N-2 版本；升级前跑契约测试。

## 3) 开源选型

**必须用**
- Iceberg + REST Catalog（Polaris/Gravitino）：统一元数据入口。
- Flink CDC + Paimon：低侵入实时入湖。
- Spark：重批处理与表维护。
- StarRocks：唯一的服务层查询引擎。
- Postgres + pgvector：对象索引与检索，事务和向量合一。
- OpenMetadata + OpenLineage：部署比 DataHub 轻，自带术语表和质量模块。

**可选**
- Trino：异构联邦源多于 5 个时再上。
- AGE：图查询需求明确后再启用。
- dbt-core：需要 SQL 变换规范化时使用。
- DolphinScheduler/Airflow：调度。
- Docling/Unstructured：文档解析。
- Soda：数据质量检查。

**不要**
- DataHub：与 OpenMetadata 二选一，它依赖 Kafka+ES，部署过重。
- Hudi/Delta：避免引入第三种表格式。
- Doris+StarRocks 并存：重复建设。
- Milvus 等独立向量库：权限需要另做一套。
- 新建 Hive Metastore：与 REST Catalog 方向冲突。
- 无存量时自建 Kafka：Flink CDC 可直连。

## 4) 3 年演进

- **Y1**：可复制底盘+核心对象模型 v1，打通 259 表映射和权限，单客户 4 周内上线。
- **Y2**：非结构化数据对象化。合同、邮件、工单抽取后挂接到核心对象，实现带权限、带证据的 AI 检索。
- **Y3**：产品化升级与行业模板。跨客户自动升级，沉淀行业对象和指标包。

## 5) FDE 交付套件 8 项资产

1. IaC/Helm 一键部署，含 S/M/L 规格档。
2. 主流 ERP/HR/CRM 源适配器及 259 表映射模板。
3. 统一对象模型与指标定义代码库。
4. 分级分类+权限策略模板，附越权测试集。
5. 数据质量规则与财务对账脚本。
6. 湖表维护作业、监控大盘与运维 Runbook。
7. AI 检索评测集、红队用例和审计证据包模板。
8. 验收清单、版本矩阵与升级/回滚工具。