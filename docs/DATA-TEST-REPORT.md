# 全模块数据测试报告

> 2026-12-04 · 合成数据，不是真实企业数据

| 数据集 | 对象 | 契约 | 合成行 | 主键 |
|---|---|---|---:|---|
| asset.asset | Asset | PASS | 10 | 唯一 |
| finance.invoice | Invoice | PASS | 10 | 唯一 |
| hr.employee | Employee | PASS | 10 | 唯一 |
| hr.leave_request | LeaveRequest | PASS | 10 | 唯一 |
| knowledge.document | Document | PASS | 10 | 唯一 |
| legal.contract | Contract | PASS | 10 | 唯一 |
| procurement.purchase_request | PurchaseRequest | PASS | 10 | 唯一 |
| product.requirement | Requirement | PASS | 10 | 唯一 |
| project.project | Project | PASS | 10 | 唯一 |
| sales.order | SalesOrder | PASS | 10 | 唯一 |
| strategy.okr | Objective | PASS | 10 | 唯一 |
| supply.purchase_order | PurchaseOrder | PASS | 10 | 唯一 |
| supply.supplier | Supplier | PASS | 10 | 唯一 |
| workflow.instance | ApprovalInstance | PASS | 10 | 唯一 |

合计：14 个数据集 / 140 行合成数据；契约全部通过。

测试命令：`node --test web/tests/*.test.mjs`。