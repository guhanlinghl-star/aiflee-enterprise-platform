# 跨域语义一致性校验器

`build/checks/semantic_audit.py` 查的是**「单表内部都合法、但表与表之间语义矛盾」**的问题。

与 `build/sim/audit.py` 的分工：

| 校验器 | 查什么 | 例子 |
|---|---|---|
| `build/sim/audit.py` | **单表内**合法性 | 主键重复、外键孤儿、枚举漂移、必填为空、日期越过基准日、金额为负、比率越界 |
| `build/checks/semantic_audit.py`（本器） | **跨表**业务语义 | 合同签了但商机是输单、工时填报人不在项目成员里、快照工时对不上工时表 |

两者互补，不重叠。本器**不重复** audit.py 已查的项目。

## 用法

```bash
# 默认读 output/sim_data/yunqi_hr.db，写 output/sim_data/SEMANTIC_AUDIT.md
python3 build/checks/semantic_audit.py

# 指定快照（推荐：多人并行 export 时，先拷贝一份稳定快照再跑）
cp output/sim_data/yunqi_hr.db /tmp/snap.db
python3 build/checks/semantic_audit.py --db /tmp/snap.db

# 只跑某几组
python3 build/checks/semantic_audit.py --only G1,G8
```

**退出码**：`0` = 无 CRITICAL；`1` = 存在 CRITICAL。可直接接 CI。

**性能**：全库 259 表 / 243 万行，约 60 秒（全部用 SQL 聚合，Python 只处理聚合结果）。

## 分级口径

| 级别 | 判定 |
|---|---|
| `CRITICAL` | 数据错，业务上不可能发生。例：支付请求早于下单、输单商机挂着合同、状态链断链 |
| `MAJOR` | 口径可疑或链路断裂，需人确认。例：发票覆盖率异常、指标与明细对不上、截断导致公式不成立 |
| `MINOR` | 少量异常，可能在容忍区间。例：同日多条状态变更、折旧比例简化 |
| `INFO` | 有数字但不构成问题，供决策。这类会进报告的「需要 lead 决策的口径问题」一节 |

**本器不放宽阈值。** 每条检查的容差都写在检查函数里（多为 1 元 / 0.05% 这类取整级容差），
报告原样输出真实数字。**通过项也会把实测数字列出来**，证明它真的跑过而不是空跑。

## 9 组检查的判定公式

### G1 金额链路闭环

ToB 的钱从合同走到现金，要经过 8 个环节。任何一跳断裂，收入确认和应收都会错。

| 跳 | 从 | 到 | 判定 |
|---|---|---|---|
| 1 | `BIZ11.contract_amount`（含税） | `Σ BIZ13.order_amount` | 差 > 1 元 |
| 2 | `BIZ13.order_amount` | `Σ BIZ14.line_amount` | 差 > 0.01 元 |
| 3 | `BIZ13.order_amount` | `Σ BIZ15.subscription_amount`（1 单可拆 N 订阅） | 差 > 1 元 |
| 4 | `BIZ11.net_amount`（**不含税**） | `Σ FIN13.allocated_amount` | 差 > 1 元 |
| 5 | `FIN13.allocated_amount` | `Σ FIN14.plan_amount` | 差 > 1 元 |
| 6 | `FIN13` 分配额 | `Σ FIN16.amount_excl_tax`（仅 `ar_ap_flag='销项'`） | 差 > 1 元 |
| 7 | `FIN16.amount_incl_tax`（仅销项） | `FIN17.amount_orig`（逐笔对 invoice_id） | 差 > 1 元 |

**关键口径陷阱**：
- 第 4 跳必须用 `net_amount`（不含税）而不是 `contract_amount`（含税）。会计上履约义务按不含税交易价格拆分。用错口径会误报 13%/6% 的税率差。
- 第 6 跳必须过滤 `ar_ap_flag='销项'`。`FIN16` 是进销项合表（进项 1248 张 / 销项 7183 张），不过滤会把进项发票混进来。
- 第 3 跳允许订阅额 < 订单额：订单里的一次性收入（实施费、培训费）不进订阅。

### G2 时间线单调性

#### ToB 销售漏斗

```
线索建档 → MQL 认定 → SQL 认定 → 转商机 → 商机赢单 → 合同签署 → 订单下单 → 支付 → 开通 → 交付完成 → 订阅生效
            ↑                      ↑            ↑
       convert ≥ mql          contract_id    sign_date
```

| 检查 | 公式 |
|---|---|
| 线索转商机 ≥ MQL | `BIZ05.convert_time ≥ BIZ05.mql_time` |
| 商机赢单 ≤ 合同签署 | `BIZ07.actual_close_date ≥ BIZ11.sign_date` |
| **输单商机不应挂合同** | `BIZ07.opp_stage = '输单'` 时 `contract_id` 必须为空 |
| 合同生效 ≥ 签署 | `BIZ11.start_date ≥ BIZ11.sign_date` |
| 订单 ≥ 合同签署 | `DATE(BIZ13.order_time) ≥ BIZ11.sign_date` |
| 支付 ≥ 下单 | `BIZ13.pay_time ≥ BIZ13.order_time` |
| 完成 ≥ 支付 | `BIZ13.finish_time ≥ BIZ13.pay_time` |
| 开通 ≥ 支付 | `BIZ13.provision_time ≥ BIZ13.pay_time` |

#### ToC 交易

| 检查 | 公式 |
|---|---|
| 支付请求 ≥ 下单 | `BIZ19.request_time ≥ BIZ18.order_time` |
| 回调 ≥ 请求 | `BIZ19.callback_time ≥ BIZ19.request_time` |

#### 员工生命周期

```
入职(hire_date) → 试用期 → 转正(regular) → 调岗/晋升 → 待离职 → 离职(termination_date)
```

| 检查 | 公式 |
|---|---|
| 首次入职 ≤ 当前入职 | `PPL01.first_hire_date ≤ PPL01.hire_date` |
| 离职 ≥ 入职 | `PPL01.termination_date ≥ PPL01.hire_date` |
| 转正日晚于入职 | `PPL18.effective_date(to=正式在职) > PPL01.hire_date`（间隔 0 天为异常） |

### G3 状态机合法性

#### 员工状态机（PPL18）

```mermaid
stateDiagram-v2
    [*] --> 空建档
    空建档 --> 待入职: 建档
    待入职 --> 试用期: 到岗
    试用期 --> 正式在职: 转正
    试用期 --> 待离职: 试用期不通过/主动离职
    正式在职 --> 待离职: 提离职
    待离职 --> 已离职: 办结
    待离职 --> 正式在职: 撤回离职申请
    已离职 --> 待入职: 返聘
    已离职 --> [*]
```

| 检查 | 公式 |
|---|---|
| 流转合法性 | `(from_status, to_status)` ∈ 上表 8 条合法边 |
| 链首尾相接 | 按 `status_change_id` 排序，`LEAD(from_status) = to_status` |
| 末态 = 主数据 | PPL18 末态 = `PPL01.emp_status` |
| 同日多条 | `COUNT(*) GROUP BY (emp_id, effective_date) = 1`（建档+到岗同日是允许的，转正也是则异常） |

**注意排序字段**：本库的 `status_change_id` 是补零递增序号（`SS000000000001`），比 `effective_date` 可靠——因为入职当天会有 2~3 条同日记录，按日期排序会让 `LEAD()` 拿到错误顺序。

#### 项目生命周期 vs 里程碑（PRJ01 / PRJ07）

| 检查 | 公式 |
|---|---|
| 已结项无未完成里程碑 | `PRJ01.lifecycle_status = '已结项'` ⇒ 该项目的所有 `PRJ07.milestone_status ∈ {已完成, 已达成, 已取消, 已合并}` |
| 里程碑完成 ≤ 结项日 | `PRJ07.actual_date ≤ PRJ01.actual_end_date` |

注意里程碑的完成态有两套词：建档初期用 `已达成`，后期用 `已完成`；取消态有 `已取消` 和 `已合并`。判定必须都算完成。

### G4 组织树完整性

| 检查 | 公式 |
|---|---|
| parent 存在 | `ORG02.parent_org_id` 非空时必须在 `ORG02.org_id` 里 |
| 无环 | 递归向上走，不能回到自身（深度上限 20 防死循环） |
| level 与路径一致 | `org_level = LENGTH(org_full_path) - LENGTH(REPLACE(org_full_path,'/','')) + 1` |
| 路径可推导 | `o.org_full_path = p.org_full_path \|\| '/' \|\| o.org_name` |
| 下游 org_id 存在 | `ORG07` / `ORG06` / `ORG13` 的 `org_id` ∈ `ORG02` |
| 叶子人数一致 | `ORG02.is_rollup=0` 时 `current_headcount = COUNT(PPL01 WHERE org_id AND emp_status<>'已离职')` |
| 汇总节点不挂人 | `is_rollup=1` 的组织不应有 `PPL01` 直接归属 |
| 编制预算一致 | `ORG05.headcount_type='正式编制'` 的 `approved_headcount = ORG02.approved_headcount` |
| 预算覆盖 | 每个 `org_status='启用'` 的组织都应有 `ORG05` 记录 |

**递归 CTE 写法**（防环）：

```sql
WITH RECURSIVE r(org_id, anc, depth) AS (
  SELECT org_id, parent_org_id, 1 FROM ORG02
   WHERE parent_org_id IS NOT NULL AND parent_org_id <> ''
  UNION ALL
  SELECT r.org_id, o.parent_org_id, r.depth+1
    FROM r JOIN ORG02 o ON o.org_id = r.anc
   WHERE o.parent_org_id IS NOT NULL AND o.parent_org_id <> ''
     AND r.depth < 20)          -- 必须有深度上限，否则真出现环会死循环
SELECT COUNT(*) FROM r WHERE anc = org_id;
```

### G5 人员归属一致性

`PPL09_fact_employment` 是**任职切片表**：一人多段，每段起止日期首尾相接。`PPL01` 是主数据，存"当前值"。

| 检查 | 公式 |
|---|---|
| 每段唯一生效 | 每人 `assignment_status='生效'` 的记录数 = 1 |
| 主数据 = 生效段 | `PPL01.org_id/position_id/grade_code = PPL09(生效段).同名字段` |
| 切片首尾相接 | 按 `employment_seq` 排序，`LEAD(start_date) = DATE(expire_date,'+1 day')`，**开放段（`2099-12-31`）除外** |
| manager 存在且非自指 | `PPL11.manager_emp_id` ∈ `PPL01.emp_id` 且 `≠ emp_id` |
| manager 在职覆盖 | `PPL11.start_date ≤ manager.termination_date` |
| HRBP 有组织绑定 | `PPL01.hrbp_emp_id` ∈ `ORG13.hrg_emp_id` |

**开放段哨兵值**：本库用 `2099-12-31` 而不是 `NULL` 表示"至今仍在"。判定断档时必须排除它，否则 `2099-12-31 + 1 天` 永远对不上下一段。

### G6 项目-人员-成本三角

三者是「项目 ⊃ 成员 ⊃ 工时 ⊃ 成本分摊」的包含关系。

| 检查 | 公式 |
|---|---|
| 成员加入 ≥ 入职 | `PRJ08.join_date ≥ PPL01.hire_date` |
| 成员加入 ≤ 离职 | `PRJ08.join_date ≤ PPL01.termination_date` |
| 工时填报人是成员 | `PRJ10(emp_id, project_code)` ∈ `PRJ08(emp_id, project_code)` |
| 工时日期 ≥ 入职 | `PRJ10.work_date ≥ PPL01.hire_date` |
| 工时落在成员期 | `PRJ08.join_date ≤ PRJ10.work_date ≤ COALESCE(PRJ08.actual_leave_date, +∞)` |
| 分摊有工时支撑 | `PRJ12(emp_id, project_code, cost_period)` 在 `PRJ10` 有同月同人同项目工时 |
| 分摊金额恒等 | `PRJ12.allocated_amount = total_labor_cost × hours_ratio` |
| 分摊比例恒等 | `PRJ12.hours_ratio = basis_hours / basis_total_hours` |
| 上游项目存在 | `PRJ08/PRJ09/PRJ10.project_code` ∈ `PRJ01` |

**跨表月份对齐**：`PRJ12.cost_period` 是 `YYYY-MM`，`PRJ10.work_date` 是 `YYYY-MM-DD`，要用 `SUBSTR(work_date,1,7)` 对齐，不能直接 `=`。

### G7 产品-客户-订阅三角

| 检查 | 公式 |
|---|---|
| 订阅产品存在 | `BIZ15.product_code` ∈ `PDT02.product_code` |
| 订单行产品存在 | `BIZ14.product_code` ∈ `PDT02.product_code` |
| 客户产品订阅存在 | `BIZ36.subscription_id` ∈ `BIZ15.subscription_id` |
| 两表产品一致 | `BIZ36.product_code = BIZ15(同 subscription_id).product_code` |
| 毛利恒等 | `PDT29.gross_profit = net_revenue − total_cost` |
| 净收入恒等 | `PDT29.net_revenue = revenue_amount − refund_amount` |

**注意**：`PDT29`（产品维度收入，含 ToC/广告/内部结算）与 `FIN14`（合同履约维度收入，只有 ToB）**本来就不应相等**。若要比，只能用 `PDT29.revenue_type='订阅收入'` 的子集对齐 `FIN14`。直接比总额会误报。

### G8 指标自洽

#### BIZ38 订阅指标（DWS 汇总表）

明细在 `BIZ15`（订阅当前态）+ `BIZ16`（订阅事件流），`BIZ38` 是按「客户 × 产品线 × 月」汇总的指标表。全部指标必须能从明细重算。

| 指标 | 公式 |
|---|---|
| `mrr_end` | `mrr_begin + mrr_new + mrr_expansion − mrr_contraction − mrr_churn + mrr_reactivation` |
| `arr_end` | `mrr_end × 12` |
| `nrr_pct` | `(mrr_begin + mrr_expansion − mrr_contraction − mrr_churn) / mrr_begin × 100` |
| `grr_pct` | `(mrr_begin − mrr_contraction − mrr_churn) / mrr_begin × 100`（不含扩张） |
| `mrr_churn_rate` | `mrr_churn / mrr_begin × 100` |
| 月度净变动 | `Σ BIZ38(mrr_new+expansion−contraction−churn+reactivation)` = `Σ BIZ16.mrr_delta`（同月） |

**分母保护**：`mrr_begin` 接近 0 时 NRR/GRR 会除爆（曾出现 −1.3 亿 %）。字典规定「期初为 0 不计算」，本器只在 `mrr_begin > 1` 的行上校验公式，`mrr_begin ≤ 1` 的行要求指标留空。

#### PRJ09 项目 FTE 快照

| 指标 | 公式 |
|---|---|
| `actual_fte_total` | `total_hours / (当月工作日 × 8)` |
| `total_hours` | 应等于 `PRJ10` 同项目同月的工时合计 |
| `billable_hours` 占比 | 应等于 `PRJ10` 的 `is_billable=1` 工时占比（容差 5 个百分点） |

**分母必须用当月实际工作日×8，不是固定 173.33。**
我最初按 `2080 小时/年 ÷ 12 = 173.33` 校验，误报 1932 行。实测本库按月产能浮动：
2 月 160h、5 月 168h、7 月 184h、其余 176h（对应 20/21/23/22 个工作日）。用固定除数
会让 2 月和 7 月全部「不通过」——**是检查器错，不是数据错**。

**粒度**：`PRJ09` 是「项目 × 月 × 角色」，同一项目同一月有多行（每角色一行）。校验工时合计时必须先 `SUM(total_hours) GROUP BY (project_code, snapshot_period)` 再和 `PRJ10` 比。

### G9 战略-项目-OKR 承接

```
战略周期(STR01) → 战略主题(STR02) → 战略目标(STR03) → 必赢战役(STR05) → 举措(STR06) → 项目(PRJ01)
                        ↓                                    ↓
                  战略解码(STR07)                        OKR 目标(OKR02) → 关键结果(OKR03)
                        ↓                                    ↓
                     组织(ORG02)                        OKR 对齐(OKR05)
```

| 检查 | 公式 |
|---|---|
| 解码组织存在 | `STR07.org_id` ∈ `ORG02.org_id` |
| 举措项目存在 | `STR06.project_code` 非空时 ∈ `PRJ01.project_code` |
| OKR owner 是员工 | `OKR02.owner_emp_id` ∈ `PPL01.emp_id` |
| 对齐实体按类型解析 | 见下 |
| 无环 | 递归 `from_obj_id → to_obj_id`，不能回到起点（深度上限 12） |
| 不跨周期 | 对齐两端 `OKR02.okr_cycle_id` 相同 |
| 深度与路径一致 | `align_depth = align_path 按 '/' 拆分的段数`（字典口径：公司级=1，每向下分解一级 +1） |
| 路径末段指向自身 | `align_path` 末段 = `to_obj_id` |
| 路径无重复段 | `align_path` 不允许相邻重复段（如 `A/A/B`） |

**`align_path` 的分隔符是 `/` 不是 `>`。** 我最初写成 `REPLACE(align_path,'>','')`，
导致 324 条全部「路径段数=1」，误报 144 条。另外本库的 `align_path` 有 206 条相邻重复段
（`O-2024-C-02/O-2024-C-02/O-2024-B-01`），是拼接时把当前节点重复写了一次——
这是真数据缺陷，不是检查口径问题。

#### 多态外键（必读坑）

`OKR05` 的 `from_obj_id` / `to_obj_id` 是**多态外键**——指向哪张表由 `from_obj_type` / `to_obj_type` 决定：

| obj_type | 实际目标表 | 主键 |
|---|---|---|
| `OKR目标` | `OKR02_dim_okr_objective` | `objective_id` |
| `关键结果` | `OKR03_dim_okr_key_result` | `kr_id` |
| `战略目标` | `STR03_fact_strategy_objective` | `str_obj_id` |

**直接 `JOIN OKR02` 会误报 235 条「解析失败」**（因为 108 条 KR + 19 条战略目标本来就不在 OKR02 里）。必须按 `obj_type` 分发到对应表才能正确校验。

本库三类实体前缀不重叠，可用于快速识别：
- `O-2024-C-01` / `O-2025-C-01` / `O-2026-C-01` → OKR 目标
- `KR-2024-C-01-01` → 关键结果
- `OBJ-2024-001` → 战略目标

## 实现上的几个坑（写给后来改这个脚本的人）

1. **不能用 `not str(v).strip()` 判空** —— `0` 和 `0.0` 会被判成空值。要用
   ```python
   def _s(v):
       if v is None: return ""
       if isinstance(v, str): return v.strip()
       return str(v).strip()
   ```
   本器把"是否为空"的判定交给 SQL 的 `IS NULL OR = ''`，避免这个问题。

2. **枚举比对不能直接 `=`** —— 字典里的枚举带括号注释（`大型(300-999人)`、`S级(战略)`、`A(热)`），要先用
   `re.sub(r"[（(][^）)]*[）)]", "", v)` 去掉注释再比。本器不查枚举（那是 audit.py 的活），但改脚本时若加枚举检查需注意。

3. **递归 CTE 必须有深度上限** —— `WHERE depth < 20`。真出现环时，没上限会跑到 SQLite 的递归限制后报错，而不是干净地返回「有环」。

4. **同一天多条记录要按 ID 排序而不是日期排序** —— `PPL18` / `PPL09` / `PPL11` 的 ID 都是补零递增（`SS000000000001`），比 `effective_date` 精确。

5. **共享 CSV 目录是多进程共享写** —— 多人同时跑 `export.py` 时，`output/sim_data/` 会被互相覆盖，读到的表可能来自不同批次（曾见 BIZ01 是 10:52 版本、BIZ07 是 10:50 版本，导致误报 4686 个孤儿）。**校验前先拷一份快照**：
   ```bash
   cp output/sim_data/yunqi_hr.db /tmp/snap.db
   python3 build/checks/semantic_audit.py --db /tmp/snap.db
   ```
   （lead 已给 `export.py` 加了 `SIM_OUT` 环境变量支持，也可用 `SIM_OUT=/tmp/sim_xxx` 分目录跑。）

6. **`FIN16` 进销项合表** —— 任何发票相关的勾稽都要先过滤 `ar_ap_flag='销项'`，否则会混入进项。

7. **派生量的分母必须从数据里反推，不能凭经验写常数** —— 我两次踩这个坑：
   - `PRJ09.actual_fte_total` 我按 `2080/12 = 173.33` 校验，实测本库按当月工作日×8 算（160~184 浮动），误报 1932 行。
   - 判断"分子与分母是否自洽"前，先跑一次 `SELECT 派生值, 分子/分母` 看比值分布；比值集中在某个非预期常数（如 175.98、160.01）就说明分母口径不同。

8. **路径类字段先确认分隔符** —— `align_path` 用 `/` 分隔，我按 `>` 写导致 324 条全部误判。查之前先 `SELECT align_path FROM ... LIMIT 3` 看一眼真实形态，不要照抄 mermaid 图或别人的习惯。

9. **`INFO` 级别不等于「需要决策」** —— 早期实现里每条检查都是 `CRITICAL if affected else INFO`，导致**所有通过的检查**都变成 INFO 并被收进「需要 lead 决策」一节，输出成「0/5750 个订单的金额 ≠ 行金额」这种自相矛盾的话。正确做法是给 `Finding` 加独立的 `decision` 布尔位，只有真正的口径分歧才置位：
   ```python
   @dataclass
   class Finding:
       ...
       decision: bool = False    # 只有显式标注的才进「需要决策」一节
   ```
   判定用 `if not f.decision: continue`，而不是 `if f.severity != INFO: continue`。

## 扩展方式

加一条检查只要三步：

```python
# 1. 在对应 check_gN() 里加
g.add(Finding(
    "G1",                                  # 组号
    "检查项名称",                            # 会出现在报告表格里
    CRITICAL,                              # 级别
    ["BIZ11", "BIZ13"],                    # 涉及表
    affected_rows,                         # 影响行数，0 表示通过
    total_rows,                            # 基数
    f"{affected}/{total} 条不满足 XXX",      # 判定说明（写清口径与实测数字）
    samples,                               # [[v1,v2,v3], ...] 最多 3 条
    "建议动作",                              # 业务上该怎么修
    decision=False,                        # True = 口径分歧，进「需要 lead 决策」一节
))

# 2. 在 CHECKS 列表里注册（如果要新开一组）
```

模型只在 `Conn.q()` / `Conn.scalar()` 上做 SQL 聚合，**不要**把明细 `SELECT *` 拉进 Python 再算——243 万行会吃掉几个 GB 内存且慢 10 倍以上。
