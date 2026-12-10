# aiflee · AI 原生企业平台（开源原型）

一家 11,500 人互联网公司的 AI 原生操作系统原型：账务 / 供应链 / HR / 知识 / 招聘 / AI 治理，以及一条**可观测的数据加工与检索流水线**。

> 这是工程原型，不是生产就绪产品。所有数字都可复跑，`docs/` 里记录了每个决定与欠账。

## 快速开始

```bash
node web/serve.mjs                 # http://127.0.0.1:8797
node --test web/tests/*.test.mjs   # 319 tests
node scripts/qa/release-gate.mjs   # 9 gates
```

样例数据不入库（352MB），用脚本生成：

```bash
node scripts/data/gen-company.mjs   # 主数据
node scripts/data/gen-company4.mjs  # 招聘/岗位/动态角色
```

## 有什么

| 能力 | 说明 |
|---|---|
| **本体** | 179 对象 / 24 关系 / 16 不变量；字段字典 612 字段 |
| **账务** | 52 科目、凭证/分录/余额表/三表/账龄/反关账/年结；凭证封印 + 库外锚点 |
| **AI 治理** | 分类 → 脱敏 → 额度 → 留痕 → 聚合抑制（k≥5）；二次确认绑内容哈希 |
| **AI 闭环** | 日报 → 风险 → 月报草稿 → 人工确认 |
| **数据引擎** | 28 模块蓝图（DAG 无环）+ 12 个加工 Agent + 端到端 ingest |
| **检索** | BM25 + 加权 RRF + IDF-late 重排 + 结构化/标签/图路由；120 题基准进门禁 |
| **图谱** | 双时态边（valid/recorded）+ canonical 实体链接 + 有界多跳 |
| **安全** | ACL 前置过滤、租户隔离骨架、熔断与配额 |

## 页面

`/enterprise` 门户 · `/company` 经营全景 · `/strategy` 战略沙盘 · `/talent` 人才 · `/ai-org` AI 组织 · `/ai-governance` AI 治理 · `/pipeline` 加工检索流水线 · `/dataflow` 模块流转图 · `/roadmap` 28 模块路线图 · `/future` 未来界面形态

## 文档

`docs/` 下有 50+ 篇设计文档（架构、检索评审、上亿库搭建、门禁与欠账清单）。
建议从 `docs/64-AI原生总体架构与施工Loop.md`、`docs/76-检索逐方法优化与工作台提升图.md`、`docs/77-标记法与上亿数据库搭建.md` 开始。

## License

MIT（见 `LICENSE`）。通过 HTTP 适配器接入的第三方组件（含 AGPL）不在本仓库内。
