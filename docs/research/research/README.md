# 2024 至今 1000+ 星项目索引（企业数字化相关）

> 检索时间：2026-12-04（Asia/Shanghai）
> 方法：GitHub Search API，`created:>=2024-01-01 stars:>=1000 topic:<类>`，按 stars 降序取前 100。
> 命中：**476** 个仓库；去重后索引 **253** 个（部分 topic 不足 100）。
> 声明：这是“按 topic 的相关检索”，不是 GitHub 全站穷举；stars 只代表关注度，不代表质量、活跃度、许可证或可商用。

## 1. 分类命中

| 类 | topic | 命中数 | 索引数 |
|---|---|---:|---:|
| ERP | `erp` | 7 | 7 |
| CRM | `crm` | 9 | 9 |
| HR | `hr` | 1 | 1 |
| 工作流 | `workflow` | 57 | 57 |
| 低代码 | `low-code` | 17 | 17 |
| 文件管理 | `file-management` | 5 | 5 |
| 身份 | `identity` | 2 | 2 |
| 数据工程 | `data-engineering` | 14 | 14 |
| AI Agent | `ai-agent` | 309 | 100 |
| 逆向工程 | `reverse-engineering` | 54 | 54 |
| 企业软件 | `enterprise-software` | 1 | 1 |
| BPM | `bpm` | 0 | 0 |

**注意**：`ai-agent` 309 个里大量是教程、套壳、模板、单点工具，不能因为星多就当企业底座；`file-management` 的 2024+ 高星项目多是桌面整理器，不是企业文件同步。

## 2. 采纳清单（详见 adoption.md）

### 2.1 直接采用为基础设施（成熟、许可证清晰）

| 项目 | 作用 | 许可 |
|---|---|---|
| [Keycloak](https://github.com/keycloak/keycloak) | OIDC/员工登录/联邦 | Apache-2.0 |
| [OpenFGA](https://github.com/openfga/openfga) | 对象/文档/审批关系权限 | Apache-2.0 |
| [Flowable](https://github.com/flowable/flowable-engine) | BPMN/DMN 审批运行时 | Apache-2.0 |
| [bpmn-js](https://github.com/bpmn-io/bpmn-js) | 可执行流程图编辑器 | MIT |
| [Formily](https://github.com/alibaba/formily) | 动态表单/联动/校验 | MIT |
| [PostgreSQL](https://github.com/postgres/postgres) | OLTP 主库 | PostgreSQL |
| [pgvector](https://github.com/pgvector/pgvector) | 向量检索 | PostgreSQL |
| [Apache AGE](https://github.com/apache/age) | 图查询（可选） | Apache-2.0 |
| [MinIO](https://github.com/minio/minio) | S3 对象存储 | AGPL-3.0 |
| [Nextcloud](https://github.com/nextcloud/server) | 文件同步/共享 | AGPL-3.0 |
| [OpenMetadata](https://github.com/open-metadata/OpenMetadata) | 元数据/血缘 | Apache-2.0 |
| [Kafka](https://github.com/apache/kafka) / [Debezium](https://github.com/debezium/debezium) | 事件/CDC | Apache-2.0 |
| [Temporal](https://github.com/temporalio/temporal) | 长事务/数据管道编排 | MIT |
| [DocuSeal](https://github.com/docusealco/docuseal) | 电子签 | AGPL-3.0 |

### 2.2 评估后采纳/参考（2024+ 新项目）

| 项目 | 星 | 创建 | 许可 | 判断 |
|---|---:|---|---|---|
| [AureusERP](https://github.com/aureuserp/aureuserp) | 12.3k | 2025-01 | MIT | 新一代 Laravel ERP；可参考模块/权限；不建议直接替换现有 259 表 |
| [Open Mercato](https://github.com/open-mercato/open-mercato) | 2.0k | 2025-09 | MIT | AI 工程化业务应用框架；参考对象/Action 设计 |
| [Carbon](https://github.com/crbnos/carbon) | 2.9k | 2024-06 | 需查 | 制造 ERP/MES/QMS 单 Postgres schema；参考，不直接生产 |
| [CordysCRM](https://github.com/1Panel-dev/CordysCRM) | 2.9k | 2025-08 | 需查 | AI CRM，中文企业场景；评估数据模型/UI |
| [Superglue](https://github.com/superglue-ai/superglue) | 2.1k | 2025-01 | 需查 | AI 连接/迁移企业系统；参考连接器思路 |
| [Semantica](https://github.com/semantica-agi/semantica) | 15.0k | 2025-06 | MIT | Graph-native 语义层；评估本体/检索 |
| [FlowGram](https://github.com/bytedance/flowgram.ai) | 8.6k | 2025-02 | MIT | 可视化流程框架；与 bpmn-js 二选一 |
| [Coze Studio](https://github.com/coze-dev/coze-studio) | 21.8k | 2025-06 | Apache-2.0 | Agent 工作台；只做 AI 编排，不做审批核心 |
| [Astron Agent](https://github.com/iflytek/astron-agent) | 8.9k | 2025-09 | Apache-2.0 | 企业级 agentic workflow；评估 |
| [IDA Pro MCP](https://github.com/mrexodia/ida-pro-mcp) | 13.7k | 2025-03 | MIT | 逆向工程 AI 助手 |
| [Ghidra MCP](https://github.com/bethington/ghidra-mcp) | 6.4k | 2025-08 | Apache-2.0 | Ghidra AI 工具 |
| [LLM4Decompile](https://github.com/albertan017/LLM4Decompile) | 7.3k | 2024-02 | MIT | LLM 反编译研究 |
| [ReaVideo](https://github.com/JuneYaooo/rea-video) | 16.1k | 2026-10 | Apache-2.0 | 视频逆向；偏内容，不进企业核心 |

### 2.3 明确不采纳为底座

- AI 教程/电子书/模板集合（如 `ai-agent-book`、`awesome-n8n-templates`）：学习可以，生产不行。
- 单点 AI 工具（VoiceStudio、简历投递机器人、网站克隆器）：与企业交易/审批无关。
- 无许可证/NOASSERTION 且无明确授权的项目：先用后审是风险。
- GPL/AGPL 项目直接链接进闭源核心：除非独立进程/接口隔离并过法务。

## 3. 现有 2T 硬盘上的逆向工程

`/Volumes/2T固态硬盘/逆向工程` 已有：

- `NationalSecurityAgency__ghidra`（436M）
- `radareorg__radare2`（100M）
- `rea`（106M）、`morluto__rea`（116M）、`re-three-years`（2.5G）
- `iBotPeaches__Apktool`（84M）、`Douyin_TikTok_Download_API`、`MoneyPrinterTurbo`、`GVS5H-study`、`_auth-research`、`relab`、`relab-rea`

**采纳到平台侧的**：Ghidra/radare2 做二进制分析；IDA Pro MCP/Ghidra MCP 做 AI 辅助；REA 做逆向流程。**不把逆向工具放进企业业务主链**，只作为独立实验室。

## 4. 许可证红线

- AGPL：MinIO、Nextcloud、DocuSeal、Skyvern、Cordys?（需查）——独立服务/接口隔离，不在闭源主链链接。
- GPL：ERPNext、部分 RE 工具——分发/修改需评估。
- NOASSERTION：Carbon、CordysCRM、Superglue 等——先读 LICENSE，再决定。
- 无许可证：默认不可商用。

## 5. 下一步

1. 把本索引同步到项目 `enterprise-platform/research/`。
2. 只对采纳清单做 shallow clone/评估，不把 253 个全下载。
3. 先做 WP0/WP1（工程基线 + 身份权限），再做 WP2（DSL/画布）。
4. 每采纳一个项目，必须写明：许可证、隔离方式、替换成本、退出路径。

变更：2026-12-04 lead，GitHub Search API + 2T 硬盘盘点。

## 6. 已缓存到硬盘的 selected（328MB，shallow clone）

`/Volumes/2T固态硬盘/AI-Coding-OS/selected/2024-1000star/`

| 目录 | 项目 | 用途 |
|---|---|---|
| `aureuserp_aureuserp` | AureusERP | 参考 ERP 模块/权限 |
| `semantica-agi_semantica` | Semantica | Graph-native 语义层 |
| `bytedance_flowgram.ai` | FlowGram | 可视化流程画布 |
| `1Panel-dev_CordysCRM` | CordysCRM | AI CRM 参考 |
| `mrexodia_ida-pro-mcp` | IDA Pro MCP | 逆向 AI 工具 |
| `bethington_ghidra-mcp` | Ghidra MCP | 逆向 AI 工具 |

均为 2026-12-03 最新提交；只读参考，未接入生产。
