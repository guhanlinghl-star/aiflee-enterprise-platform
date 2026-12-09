# 企业平台交付状态（2026-12-04）

> 结论：**当前平台可交付的是“模块页面 + 对象/契约 + 合成数据测试 + 审批/权限/连接器首版”**；Keycloak/Flowable/数据面运行时因本机无 Docker/IdP 未执行，已列阻塞与验收条件。

## 1. 模块交付矩阵（15 个）

| 分组 | 模块 | 路由 | 状态 | 数据契约 | 说明 |
|---|---|---|---|---|---|
| 独立 | AI 人力资源 | `/` | live | hr.employee / hr.leave_request | 现有 3,000 人/147 组织/61 技能 |
| 经营 | 财务 | `/module?m=finance` | beta | finance.invoice | 发票/应收/账龄示例 |
| 经营 | 销售 | `/module?m=sales` | beta | sales.order | 订单/商机/回款 |
| 经营 | 供应链 | `/module?m=supply` | design | supply.supplier / supply.purchase_order | 采购/库存/物流 |
| 经营 | 合同 | `/module?m=contract` | beta | legal.contract | 台账/履约/印章 |
| 经营 | 资产 | `/module?m=asset` | beta | asset.asset | 固定资产/IT 资产 |
| 经营 | 项目 | `/module?m=project` | beta | project.project | 项目/工时/风险 |
| 产品 | 产品 | `/module?m=product` | beta | product.requirement | 需求/版本/缺陷 |
| 产品 | 战略 | `/module?m=strategy` | beta | strategy.okr | 目标/KR/经营会 |
| 平台 | 流程与审批 | `/workflow` | beta | workflow.instance | 请假/采购，权限/职责分离 |
| 平台 | 对象模型 | `/objects` | beta | 3 objects | Employee/LeaveRequest/PurchaseRequest |
| 平台 | 集成连接器 | `/module?m=connector` | beta | attendance manifest | manifest/codegen/mock/契约 |
| 平台 | 数据契约 | `/datasets` | beta | 14 datasets | 来源/主键/质量/SLA/血缘 |
| 平台 | 文件与知识 | `/module?m=knowledge` | beta | knowledge.document | 文档/ACL/检索 |
| 平台 | 数据资产 | `/module?m=data` | beta | assets.json | 259 表/18 资产 |

## 2. 数据测试

- 14 个数据集 / 79 字段 / 38 条质量规则。
- 合成数据 140 行（每集 10 行），确定性生成。
- 测试覆盖：契约校验、主键唯一、必填、范围、枚举、领域覆盖。
- 28 条测试通过：`node --test web/tests/*.test.mjs`。
- 报告：[DATA-TEST-REPORT.md](DATA-TEST-REPORT.md)

## 3. 已交付能力

- 企业门户 15 模块，分组：AI 人力资源 / 经营 / 产品 / 平台。
- 对象注册表：字段/关系/Owner/SoR/生命周期。
- 流程引擎：请假、采购；条件分支、审批历史、权限/职责分离。
- 连接器：manifest 校验、codegen、mock sandbox、契约测试。
- 数据契约：14 份、校验器、合成数据生成器。
- 数据底盘套件：5 份初始契约、compose 参考编排、20 表映射、FDE 交付清单。
- 生产 8797：health 200；门户/流程/对象/契约页可用。

## 4. 明确阻塞（本机无法完成）

| 阻塞 | 原因 | 需要什么 | 验收条件 |
|---|---|---|---|
| Keycloak 员工登录 | 本机无 Docker/IdP | 一台有 Docker 的机器 | OIDC 登录、组织同步、离职禁用、越权拒绝 |
| OpenFGA 权限 | 未部署服务 | 同 Keycloak 环境 | 对象/字段/审批关系授权；越权用例零放行 |
| Flowable/bpmn-js | 当前是自研最小状态机 | Java + Flowable 环境 | BPMN 部署、并行/加签/超时/补偿；实例绑版本 |
| Iceberg/StarRocks/Spark | 本机无 Docker/Postgres/Spark | Docker 主机 | compose 起服务；Iceberg 写读；StarRocks 外表查询 |
| 连接器真实写回 | 只有 mock sandbox | 客户 sandbox 账号 | 写回、回执、回读、对账、限流 |
| 真实企业数据 | 目前全部合成 | 客户授权 | 数据分级/脱敏/权限/审计通过 |

## 5. 本机验证命令

```bash
node --test web/tests/*.test.mjs        # 28 pass
node web/build/modules.mjs               # 15 modules
node web/build/connector-gen.mjs         # 生成连接器客户端
node -e "..."                            # 生产 API 验证见下
```

生产：
```bash
curl 127.0.0.1:8797/__health             # 200
# 登录后：
# /api/datasets -> 14
# /api/objects -> 3
# /api/workflows -> 2
# /api/connectors -> 1
```

## 6. 下一步（有 Docker 的机器）

1. `data-chassis/docker compose up -d`。
2. 按 5 份契约生成数据写 Iceberg。
3. Spark 读、StarRocks 外表查。
4. 20 表 ETL + OpenLineage。
5. Keycloak + OpenFGA + Flowable。
6. 连接器真实 sandbox 写回。

变更：2026-12-04 lead。
