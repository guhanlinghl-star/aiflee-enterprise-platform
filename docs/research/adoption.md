# 采纳决策表

| 项目 | 角色 | 决策 | 理由 | 隔离/退出 |
|---|---|---|---|---|
| Keycloak | 身份 | 采用 | OIDC/SAML/联邦成熟 | 独立服务；可换 Authentik |
| OpenFGA | 权限 | 采用 | ReBAC 适合对象/文档/审批 | 独立服务；可换 SpiceDB |
| Flowable | 审批运行时 | 采用 | BPMN/DMN 标准、Apache-2 | 独立服务；流程可导出 |
| bpmn-js | 画布 | 采用 | 与 Flowable 对齐 | 前端库；可换 React Flow |
| Formily | 表单 | 采用 | 动态 Schema/联动 | 前端库；可换 JSON Forms |
| PostgreSQL | OLTP | 采用 | 事务/JSONB/扩展 | 标准 SQL；可迁 |
| pgvector | 向量 | 采用 | 与业务同库 | 可迁 Milvus |
| Apache AGE | 图 | 可选 | 同库 Cypher | 可迁 Neo4j |
| MinIO | 对象存储 | 采用 | S3 兼容 | 可换 S3/Ceph |
| Nextcloud | 文件 | 采用 | OIDC/共享/版本 | 可换 Seafile |
| OpenMetadata | 元数据 | 采用 | 目录/血缘/质量 | 可换 DataHub |
| Kafka/Debezium | CDC | 采用 | 事实源头 | 可换 Pulsar |
| Temporal | 长事务 | 采用 | 服务编排 | 可换 Flowable 服务任务 |
| DocuSeal | 电子签 | 采用 | 自托管/API/审计 | 可换 Documenso |
| AureusERP | ERP 参考 | 评估 | MIT、新、模块全 | 不直接替换 259 表 |
| Open Mercato | 业务框架 | 评估 | MIT、Action 设计 | 参考 |
| Carbon | 制造 MES/QMS | 评估 | 单 schema 参考 | 许可待查 |
| CordysCRM | AI CRM | 评估 | 中文企业场景 | 许可待查 |
| Superglue | 系统连接 | 评估 | AI 迁移/连接 | 许可待查 |
| Semantica | 语义层 | 评估 | Graph-native | 与自研本体二选一 |
| FlowGram | 流程画布 | 评估 | 可视化强 | 与 bpmn-js 二选一 |
| Coze Studio | Agent 工作台 | 参考 | Apache-2 | 不进审批核心 |
| Astron Agent | Agent 工作流 | 评估 | 企业级 | 不进审批核心 |
| IDA Pro MCP / Ghidra MCP | 逆向 AI | 采用到实验室 | 工具 | 不进业务主链 |
