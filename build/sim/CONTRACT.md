# 模拟数据生成器 · 模块开发契约

> 所有 `build/sim/*.py` 域模块都必须遵守本契约。装配脚本 `build/sim/export.py`
> 依赖这些约定，任何偏离都会导致外键对不上或字段缺失。

## 1. 模块接口

每个域模块导出若干 `build_xxx(...)` 函数，**只返回 `list[dict]`**，不做 IO、不写文件、不打印统计。

```python
def build_ticket(customers, contracts, employees, rng):
    """一行一个工单。返回 list[dict]，key 必须是 BIZ24 的字段英文名。"""
    ...
    return rows
```

- 入参一律"上游已生成的列表 + `rng`"，不要自己 `random.seed()`。
- 模块顶层不得有随机数调用（否则 import 顺序改变结果就变了）。
- 只依赖 `config`、`common`、标准库。需要别的域数据就通过入参传进来。

## 2. 字段名必须与字典严格一致

目标表结构与字段英文名，**以 `build/domains/` 下的域模块为准**：

| 域模块 | 覆盖表 |
|---|---|
| `people_core.py` | PPL01–PPL20、ORG01–ORG14 |
| `people_ops.py` | POP01–POP22、PTL01–PTL38 |
| `project_domain.py` | PRJ01–PRJ37 |
| `business_domain.py` | BIZ01–BIZ38 |
| `product_domain.py` | PDT01–PDT29 |
| `finance_domain.py` | FIN01–FIN35 |
| `strategy_domain.py` | STR01–STR16、OKR01–OKR10 |

取字段名的方法：

```python
import sys; sys.path.insert(0, 'build/domains')
import business_domain as B
print([f[1] for f in B.FIELDS['BIZ24']])   # 该表全部英文名列
```

**禁止**：自己发明字段名、加字典里没有的列、把公共审计字段（`source_system`
/`create_time`/`update_time`/`is_deleted`）写进 rows —— 装配脚本统一追加。
但**允许**在 dict 里放以 `_` 开头的内部键（如 `_cat`、`_scale`），装配时会被剔除。

## 3. 主键

- 主键格式：`前缀 + 定宽序号`，用 `common.Seq`。例如 `Seq("TS", 8)` → `TS00000001`。
- 主键必须全局唯一，不得复用其他域的前缀（PRJ/BIZ/FIN 等前缀已被占用时要错开，
  例如工单用 `TKS`，订单用 `ORD`）。
- 外键必须指向真实存在的主键，且**不要**引用比本表晚生成的表。

## 4. 时间

- 基准日 `config.REF_DATE = 2026-10-31`，公司成立于 `config.FOUNDED = 2021-06-18`（五年期公司）。
- 任何日期都不得早于 2021-06-18（除非是员工入职前的历史经历），
  也不得晚于 `REF_DATE`（除非字段本身是"计划/未来"语义，如 `planned_end_date`）。
- 期间字段统一用 `"2026-03"` 格式（见 `common.period_of`）。
- 工作日判断用 `common.is_biz_day`（已内置 2026 年法定节假日）。

## 5. 员工字典（`employees` 列表元素）的可用键

上游 `employees.build_employees()` 产出的每个 dict 含：

```
emp_id / emp_no / emp_name / english_name / gender / birth_date / nationality
ethnicity / marital_status / highest_degree / graduate_school / major
graduation_date / mobile_no / work_email / personal_email / work_location_code
resident_city / legal_entity_code / org_id / position_id / grade_code
direct_manager_id / hrbp_emp_id / hire_date / first_hire_date / service_months
social_service_months / emp_status / employment_type / employee_category
is_key_position / is_rehire
_org{org_id,org_name,org_path,org_level,func_tag,legal_entity_code,
     cost_center_code,work_location_code,work_location_name,plan_hc,total_hc,is_leaf}
_position{position_id,position_name,...}
_is_leader / _probation_end / _university / _major / _degree
```

- 职能标签 `_org["func_tag"]` 取值：`tech/algo/data/qa/product/design/ops/sec/
  sales/cs/mkt/hr/fin/legal/admin/pmo/content/review/delivery/presales/sre/
  growth/bizops/channel/research/strategy/intl/bg/corp`
- 只有 `emp_status in ("在职","试用")` 的人才算在册；离职相关表要用 `termination_date`。
- 职级 `grade_code`：`P3 P4 P5 P6 P7 P8 P9 M1 M2 M3 M4`。

## 6. 数值合理性（会被校验脚本抽查）

| 规则 | 要求 |
|---|---|
| 月薪 | 落在 `config.GRADES` 该职级的带宽内（上下浮动不超过 ±15%） |
| 工时 | 单人单日合计 ≤ 12 小时；月合计 ≤ 230 小时 |
| 出勤 | 月出勤天数 ≤ 当月工作日数 |
| 绩效分布 | 4 档（S/A/B/C）约 10%/55%/30%/5%，不要均匀分布 |
| 离职率 | 与 `config.ATTRITION_BY_FUNC` 同量级 |
| 合同金额 | 单笔 5 万 ~ 5000 万；大客户合同才过千万 |
| 毛利率 | SaaS 60%~80%，实施 25%~45%，硬件/云资源转售 10%~25% |
| ARR/NRR | NRR 100%~130%，GRR 85%~95% |

## 7. 反模板化

- 名称用词库组合，禁止 `项目1/项目2`、`客户A/客户B`、`测试客户`。
- 数值必须带噪声，禁止所有记录用同一个值或等差序列。
- 分布要长尾：80% 的合同金额落在中位数附近，少数大单拉开差距。
- 同一实体在不同表里的属性要一致（合同客户 = 订单客户 = 回款客户）。

## 8. 交付方式

1. 只写 `build/sim/<你的模块>.py`，**不要**碰别的模块、不要改 `config.py`。
2. 写完自己跑一次冒烟测试（直接 python 执行，打印行数与字段完整性），确认：
   - 行数合理（见下表）；
   - 每行 key 集合 == 字典该表字段集合（可用下面的断言）；
   - 无 None 主键、无重复主键。
3. 在 `build/sim/BUILD_LOG.md` 末尾追加一节，记录表名/行数/关键分布。

冒烟测试模板：

```python
import sys; sys.path.insert(0, 'build/sim'); sys.path.insert(0, 'build/domains')
import business_domain as B
rows = build_ticket(...)
want = {f[1] for f in B.FIELDS['BIZ24']}
got = {k for k in rows[0] if not k.startswith('_')}
assert got == want, (want - got, got - want)
```

## 9. 目标行数量级（3000 人 / 5 年公司 / 数据窗口 2026-01~10）

| 表 | 目标行数 |
|---|---|
| PDim 类（客户、产品、供应商、科目…） | 数十 ~ 数百 |
| 合同 | ~600 |
| 订单 | ~4500 |
| 订阅 | ~900 |
| 回款/应收明细 | ~3000 |
| 工单 | ~9000 |
| 埋点日汇总 | 按"功能×日"聚合，控制在 5 万以内 |
| 凭证行 | ~4 万 |
| 考勤日汇总 | 3000 人 × 200 工作日 ≈ 55 万（**必须抽样或按人聚合，不要全量明细**） |
| 打卡流水 | 同上，控制在 30 万以内 |

## 10. 模块骨架（照这个写，装配脚本会自动发现）

```python
# -*- coding: utf-8 -*-
"""<域>：一句话说明。"""
import random
from datetime import date, timedelta

import config as C
import common as K
import registry as R


def build_ticket(customers, employees, rng):
    """一行一个工单。返回 list[dict]，key = BIZ24 字段英文名。"""
    rows = []
    seq = K.Seq("TKS", 7)
    for c in customers:
        ...
        rows.append({...})
    return rows


def register_business(tables, ctx):
    """装配入口。ctx 见第 11 节。用 R.put(tables, "BIZ24", rows) 登记。"""
    rng = ctx["rng"]
    rows = build_ticket(ctx["customers"], ctx["employees"], rng)
    R.put(tables, "BIZ24", rows)
    ctx["tickets"] = rows          # 下游域要用就放回 ctx
```

`R.put(tables, code, rows)` 会：
- 按字典字段顺序重排列、补空；
- 自动填 `en/cn/domain/layer/grain/pk`，导出文件名形如 `BIZ24_fact_ticket.csv`；
- 剔除 `_` 开头的内部键。

## 11. `ctx` 里已有的上游数据（截至你的模块执行时）

| key | 类型 | 说明 |
|---|---|---|
| `rng` | `random.Random` | 全局唯一随机源，**必须用它**，不要新建 |
| `nodes` | list[dict] | 147 个组织节点，含 `org_id/org_name/org_path/org_level/func_tag/legal_entity_code/cost_center_code/work_location_code/total_hc/is_leaf` |
| `positions` | list[dict] | 645 个岗位，含 `position_id/position_name/org_id/job_family_code/grade_code/salary_min/salary_max` |
| `employees` | list[dict] | ~3000 人，键见第 5 节 |
| `leaders` | dict | `org_id -> 员工 dict`（147 个组织负责人） |
| `projects` | list[dict] | ~148 个项目，含 `project_code/project_name/_cat/_scale/_status/_start/_end/pm_emp_id/is_billable/budget_total_amount` |
| `members` | list[dict] | 项目成员（`project_code/emp_id/role_code/join_date/leave_date`） |
| `timesheets` | list[dict] | 工时明细（`emp_id/work_date/project_code/hours/task_type`） |
| `milestones` | list[dict] | 里程碑 |
| `slices` | list[dict] | 任职切片（PPL09 风格） |

执行顺序固定：`register_core` → `register_project` → `register_attendance` →
`register_talent` → `register_business` → `register_product` → `register_finance`
→ `register_strategy`。**后面的域可以用前面写回 ctx 的数据。**

## 12. 自检脚本

```bash
cd /Users/ghl/Desktop/AI人力资源产品
/Users/ghl/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3 build/sim/export.py
```

跑通后会打印每表行数，产物在 `output/sim_data/csv/` 与 `output/sim_data/yunqi_hr.db`。
如果别的域还没实现，会打印 `· skip xxx（模块未实现）`，这是正常的。

单独测你自己的模块：

```python
import sys; sys.path.insert(0,'build/sim'); sys.path.insert(0,'build/domains')
import random, config as C, common as K, registry as R
import org as O, employees as E, people as PE, history as H, project as PJ
from names import NameGenerator
rng = random.Random(C.MASTER_SEED)
nodes = O.assign_org_attrs(O.build_org_nodes(), rng)
positions = O.build_positions(nodes, rng)
emps, leaders = E.build_employees(nodes, positions, rng, NameGenerator(C.MASTER_SEED))
emps = PE.assign_managers(nodes, leaders, emps)
projects = PJ.build_projects(emps, nodes, rng)
mems = PJ.build_project_members(projects, emps, rng)
# ... 然后调你自己模块的函数
```
