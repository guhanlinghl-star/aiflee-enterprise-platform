# 云启科技 · 人力资源全域模拟数据说明书

> 版本 v1.0　生成日 2026-11-09　数据截止日 **2026-10-31**
> 生成脚本：`build/sim/export.py`　审计报告：`output/sim_data/AUDIT_REPORT.md`
> 字段口径来源：`build/domains/`（全域数据字典 v1.0，259 张表 / 4,000+ 字段）

---

## 1. 这批数据是什么

一家虚构的互联网企业「**云启科技（Yunqi Technology）**」从 2021 年成立到 2026 年 10 月底的全域经营数据，用于 BI 建模、指标口径验证、数据治理演练、AI 取数/问数产品的冷启动验证。

| 项 | 值 |
|---|---|
| 公司 | 云启科技 / Yunqi Technology（域名 `yunqi-tech.com`） |
| 成立日 | 2021-06-18（`config.FOUNDED`） |
| 数据截止日 | 2026-10-31（`config.REF_DATE`） |
| 行业 | 互联网 / 企业服务（消费 App + SaaS + AI 平台三条业务线） |
| 人员规模 | 在册 **3,000 人**（历史累计 4,500 人，含 1,500 名已离职） |
| 法人主体 | 4 个：北京（主）、上海、深圳、香港 |
| 工作地 | 8 个：北京望京、北京中关村、上海张江、上海徐汇、深圳湾、杭州、成都、香港观塘 |
| 组织 | 147 个组织单元，最深 5 层（集团→事业群→中心→部门→组） |
| 岗位 / 职级 | 645 个岗位，11 档职级（P3–P9 专业线 + M1–M4 管理线） |
| 产品 | 18 个商业化产品，分 8 条产品线 |
| 数据规模 | 见第 4 节；当前已生成 **191 张表 / 约 190 万行**（全部完成后为 259 张表） |

**业务线分布（在册口径）**：消费业务 751 人、企业服务 SaaS 689 人、平台技术 587 人、商业化 452 人、国际化 140 人，其余为职能中心（HR 121 / 财务 79 / 法务合规 45 / 行政 69 / PMO 37 / 总裁办 11 / 战略投资 18）。

> 这套数据**不是随机噪声**。表之间有真实的外键关系，指标之间存在可验证的勾稽关系（工时合计 → 人力成本 → 项目毛利；招聘漏斗 → 入职 → 任职切片；绩效 → 调薪 → 奖金）。第 7 节列出了刻意设计的真实感细节。

---

## 2. 目录结构

```
output/sim_data/
├── csv/                              # 每表一个 CSV，UTF-8 with BOM（Excel 直接双击不乱码）
│   ├── PPL01_dim_employee.csv        # 命名规则：{表编码}_{英文表名}.csv
│   ├── PPL09_fact_employment.csv
│   ├── ...
│   └── PRJ10_fact_timesheet.csv
├── yunqi_hr.db                       # SQLite 单文件库，表名 = {表编码}_{英文表名}
├── TABLE_MANIFEST.tsv                # 表清单：编码/英文名/中文名/行数/字段数/CSV 绝对路径
└── AUDIT_REPORT.md                   # 数据质量审计报告（含修复优先级表）
```

生成侧源码：

```
build/
├── domains/                          # 数据字典 v1.0（SPEC + 10 个域模块，259 表）
│   ├── SPEC.py  _SAMPLE.py
│   ├── people_core.py                # PPL01-20 + ORG01-14
│   ├── people_ops.py                 # POP01-22 + PTL01-38
│   ├── project_domain.py             # PRJ01-37
│   ├── business_domain.py            # BIZ01-38
│   ├── product_domain.py             # PDT01-29
│   ├── finance_domain.py             # FIN01-35
│   └── strategy_domain.py            # STR01-16 + OKR01-10
└── sim/                              # 模拟数据生成器
    ├── CONTRACT.md                   # 生成契约（行数量级、口径、编码规则）
    ├── config.py                     # 公司常量、组织树、职级带宽、法人主体
    ├── common.py                     # Seq 主键发号、随机工具、日期工具
    ├── registry.py                   # 259 张表的元数据（英文名/主键/字段顺序/粒度）
    ├── export.py                     # 装配 + 导出 CSV/SQLite + 调审计
    ├── audit.py                      # 数据质量审计（可单独运行）
    └── *.py                          # 各域生成模块
```

**行数以 `TABLE_MANIFEST.tsv` 为唯一权威**——文档里的数字是某一时点的快照，重新生成后会有小幅波动（随机种子固定，但域模块迭代会改变行数）。

---

## 3. 怎么用

### 3.1 pandas 读 CSV（注意 BOM）

```python
import pandas as pd

emp = pd.read_csv("output/sim_data/csv/PPL01_dim_employee.csv", encoding="utf-8-sig")
emp.shape                      # (4500, 42)
emp["emp_status"].value_counts()
# 正式在职    2238
# 已离职      1500
# 试用期       762

# 在册口径（重要：不是 4500 人，是 3000 人）
active = emp[emp["emp_status"].isin(["正式在职", "试用期"])]
```

**务必带 `encoding="utf-8-sig"`**，否则第一列列名会带 `\ufeff` 前缀，`df["emp_id"]` 会 KeyError。

### 3.2 sqlite3 连接

```python
import sqlite3, pandas as pd

con = sqlite3.connect("output/sim_data/yunqi_hr.db", timeout=10)
cur = con.cursor()
cur.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
print(len(cur.fetchall()))

pd.read_sql("SELECT org_id, org_name, approved_headcount FROM ORG02_dim_org_unit LIMIT 5", con)
```

SQLite 表名统一为 **`{表编码}_{英文表名}`**，不是纯英文名：

```sql
SELECT * FROM PPL01_dim_employee WHERE emp_status IN ('正式在职','试用期');
```

> 若其他进程正在写库，打开会报 `database is locked`，务必加 `timeout=10`。

### 3.3 重新生成

```bash
cd /Users/ghl/Desktop/AI人力资源产品
/Users/ghl/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3 build/sim/export.py
```

`export.py` 按 `register_core → register_project → register_attendance → register_talent → register_business → register_product → register_finance → register_strategy` 顺序装配，最后自动调 `audit.run_audit(tables, ctx)`。

**只跑审计**（从 CSV 回读，不重建、不碰数据库）：

```bash
python3 build/sim/audit.py
```

结果完全可复现：`config.MASTER_SEED = 20261109`。

---

## 4. 表清单速览

> 行数为最近一次生成结果（191 表 / 2,250,935 行）。多次重新生成会有小幅波动，以 `TABLE_MANIFEST.tsv` 为准。标 **待补** 的域：生成模块尚在开发，表结构与字段口径已完整定义在 `build/domains/`，可直接对照。

### 人员主数据与任职（6/20 表 · 41,878 行）

| 编码 | 中文名 | 英文名 | 行数 | 粒度 |
|---|---|---|---:|---|
| PPL01 | 员工主数据表 | `dim_employee` | 4,500 | 一行一个自然人（含待入职、在职、离职、返聘，一人终身一行） |
| PPL02 | 员工敏感信息表 | `dim_employee_private` | 4,500 | 一行一个员工（与员工主数据一一对应） |
| PPL09 | 任职时间切片表 | `fact_employment` | 10,111 | 一行一个员工的一段连续任职（员工×组织×岗位×职级×主体，起止日闭开区间） |
| PPL11 | 汇报关系表 | `fact_reporting_line` | 10,111 | 一行一段汇报关系（员工×上级×汇报类型，起止日闭开区间） |
| PPL19 | 教育经历表 | `fact_education` | 5,998 | 一行一段学历经历（员工×一段就读） |
| PPL20 | 入职前工作经历表 | `fact_work_history` | 6,658 | 一行一段入职前工作经历（员工×一段任职） |

### 组织与岗位（6/14 表 · 1,125 行）

| 编码 | 中文名 | 英文名 | 行数 | 粒度 |
|---|---|---|---:|---|
| ORG02 | 组织单元表 | `dim_org_unit` | 147 | 一行一个当前有效的组织单元（部门/中心/事业群/虚拟组织） |
| ORG03 | 组织架构版本表 | `fact_org_unit_version` | 152 | 一行一个组织单元的一个 SCD2 版本（生效区间内属性不变） |
| ORG04 | 组织变更事件表 | `fact_org_change_event` | 5 | 一行一次组织变更事件（新设/合并/拆分/撤销/更名等） |
| ORG06 | 成本中心表 | `dim_cost_center` | 124 | 一行一个成本中心（财务核算维度） |
| ORG07 | 岗位表 | `dim_position` | 645 | 一行一个岗位（岗位ID，可被多人占用） |
| ORG13 | 组织 HRG 归属表 | `fact_org_hrg_binding` | 52 | 一行一个 HRG 对一个组织的一段服务期 |

### 人力运营域（22/22 表 · 330,769 行）

| 编码 | 中文名 | 英文名 | 行数 | 粒度 |
|---|---|---|---:|---|
| POP01 | 班次定义表 | `dim_shift` | 13 | 一行一个班次版本（班次编码+生效起始日唯一） |
| POP02 | 考勤组与规则表 | `dim_attendance_group` | 19 | 一行一个考勤组版本（考勤组ID+生效起始日唯一） |
| POP03 | 排班明细表 | `fact_schedule` | 42,217 | 一行一个员工×一个自然日的计划班次 |
| POP04 | 打卡流水表 | `fact_punch_record` | 97,392 | 一行一次打卡动作（员工×时间戳×打卡类型） |
| POP05 | 考勤日汇总表 | `dws_attendance_daily` | 122,462 | 一行一个员工×一个自然日的考勤结论 |
| POP06 | 加班单表 | `fact_overtime` | 16,042 | 一行一张加班/值班申请单 |
| POP07 | 假期类型表 | `dim_leave_type` | 14 | 一行一种假期类型（含历史失效版本） |
| POP08 | 请假单表 | `fact_leave_request` | 2,346 | 一行一张请假申请单（含销假后的最终状态） |
| POP09 | 假期额度快照表 | `snap_leave_quota` | 12,146 | 一行一个员工×假期类型×额度期间（月末快照） |
| POP10 | 出差与外勤申请表 | `fact_trip_apply` | 1,622 | 一行一张出差/外勤/居家办公申请单 |
| POP11 | 考勤异常申诉表 | `fact_attendance_exception` | 12,160 | 一行一次考勤异常及其申诉处理 |
| POP12 | 课程表 | `dim_course` | 32 | 一行一个课程版本（课程编码+版本号唯一） |
| POP13 | 培训班次表 | `fact_course_session` | 63 | 一行一个开班班次（同一课程可多期） |
| POP14 | 培训报名与出勤表 | `fact_training_enroll` | 2,112 | 一行一个员工×一个培训班次 |
| POP15 | 培训考试与认证表 | `fact_training_exam` | 1,906 | 一行一个员工×一次考试/认证认定 |
| POP16 | 证书字典表 | `dim_certificate` | 23 | 一行一种证书类型（含内部认证） |
| POP17 | 员工证书表 | `fact_employee_certificate` | 854 | 一行一张员工持有的证书（同一证书多次续期分别成行） |
| POP18 | 技能字典表 | `dim_skill` | 61 | 一行一个技能项（技能编码维度） |
| POP19 | 员工技能快照表 | `snap_employee_skill` | 16,988 | 一行一个员工×技能×数据日期 |
| POP20 | 技能评估记录表 | `fact_skill_assessment` | 2,023 | 一行一个员工×技能×一次评估 |
| POP21 | 讲师表 | `dim_trainer` | 47 | 一行一位讲师（内部员工或外部讲师） |
| POP22 | 培训成本明细表 | `fact_training_cost` | 227 | 一行一个培训班次×一类成本 |

### 人才发展域（33/38 表 · 281,005 行）

| 编码 | 中文名 | 英文名 | 行数 | 粒度 |
|---|---|---|---:|---|
| PTL01 | 招聘需求（HC）表 | `fact_hc_requisition` | 340 | 一行一个招聘需求（一个需求可覆盖多个 HC） |
| PTL02 | 招聘渠道表 | `dim_recruit_channel` | 18 | 一行一个招聘渠道（渠道编码维度） |
| PTL03 | 职位发布表 | `fact_job_posting` | 600 | 一行一个需求在一个渠道的一次发布 |
| PTL04 | 候选人表 | `fact_candidate` | 6,000 | 一行一个自然人候选人（跨职位复用同一 candidate_id） |
| PTL05 | 投递与流程表 | `fact_application` | 9,000 | 一行一个候选人×一个招聘需求（一次应聘流程） |
| PTL06 | 面试轮次表 | `fact_interview` | 14,647 | 一行一个候选人×一个需求×一轮面试 |
| PTL07 | Offer发放表 | `fact_offer` | 900 | 一行一份 Offer（同一候选人同一需求可多次发放，按版本区分） |
| PTL08 | 内推记录表 | `fact_referral` | 169 | 一行一条内推关系（推荐人×候选人×需求） |
| PTL09 | 招聘渠道费用表 | `fact_recruit_fee` | 551 | 一行一笔招聘费用（按需求/渠道/候选人结算） |
| PTL10 | 绩效周期表 | `dim_perf_cycle` | 4 | 一行一个考核周期（周期编码维度） |
| PTL11 | 绩效目标表 | `fact_perf_goal` | 15,297 | 一行一个员工×周期×一个目标项 |
| PTL12 | 绩效结果表 | `fact_perf_review` | 3,960 | 一行一个员工×一个考核周期（含校准后最终结果） |
| PTL13 | 360评价表 | `fact_feedback_360` | 12,987 | 一行一个被评人×一个评价人×一个周期 |
| PTL14 | 绩效校准会表 | `fact_perf_calibration` | 36 | 一行一个部门×一个周期的一次校准会 |
| PTL15 | 绩效申诉表 | `fact_perf_appeal` | 138 | 一行一个员工×一个周期的一次申诉 |
| PTL16 | 绩效改进计划表 | `fact_pip` | 135 | 一行一个员工×一个改进周期 |
| PTL17 | 薪级薪档表 | `dim_salary_grade` | 44 | 一行一个职级（职族×职级）的薪级带宽 |
| PTL18 | 员工薪资结构快照表 | `snap_salary_structure` | 7,622 | 一行一个员工×一个生效版本的薪资结构（月末快照） |
| PTL19 | 调薪记录表 | `fact_salary_adjust` | 4,622 | 一行一次调薪（员工×生效日×调薪类型） |
| PTL20 | 奖金发放表 | `fact_bonus` | 2,639 | 一行一个员工×一个奖金期间×一种奖金类型 |
| PTL21 | 股权/期权授予表 | `fact_equity_grant` | 482 | 一行一份授予协议（员工×授予批次×工具类型） |
| PTL22 | 股权归属明细表 | `fact_equity_vest` | 3,500 | 一行一个授予协议×一个归属批次 |
| PTL23 | 社保公积金方案表 | `dim_si_hf_plan` | 36 | 一行一个法人主体×城市×险种×生效版本的缴纳方案 |
| PTL24 | 社保公积金缴纳明细表 | `fact_si_hf_payment` | 145,026 | 一行一个员工×一个缴纳月×一个险种 |
| PTL25 | 福利方案表 | `dim_benefit_plan` | 12 | 一行一个福利方案版本（方案编码+生效起始日） |
| PTL26 | 福利参保与额度表 | `fact_benefit_enroll` | 36,000 | 一行一个员工×一个福利方案×一个福利期间 |
| PTL27 | 离职申请表 | `fact_resignation` | 1,538 | 一行一次离职流程（员工×离职发起时间） |
| PTL28 | 离职面谈表 | `fact_exit_interview` | 1,294 | 一行一次离职面谈（一次离职流程可多轮） |
| PTL29 | 离职交接表 | `fact_handover` | 9,757 | 一行一个离职流程×一类交接事项 |
| PTL30 | 离职补偿表 | `fact_severance` | 1,481 | 一行一个离职流程×一种补偿类型 |
| PTL31 | 返聘记录表 | `fact_rehire` | 38 | 一行一次返聘（员工×返聘入职日） |
| PTL33 | 继任计划表 | `fact_succession` | 236 | 一行一个关键岗位×一个继任候选人（含就绪度排序） |
| PTL34 | 个人发展计划表 | `fact_idp` | 1,896 | 一行一个员工×一个发展周期 |

### 项目域（37/37 表 · 478,780 行）

| 编码 | 中文名 | 英文名 | 行数 | 粒度 |
|---|---|---|---:|---|
| PRJ01 | 项目主表 | `dim_project` | 176 | 一行一个项目（以立项审批通过的项目编码为唯一标识，含历史归档项目） |
| PRJ02 | 项目分类字典表 | `dim_project_category` | 15 | 一行一个项目分类（分类编码唯一，支持父子层级） |
| PRJ03 | 项目角色字典表 | `dim_project_role` | 10 | 一行一个项目角色（角色编码唯一） |
| PRJ04 | 项目成本科目字典表 | `dim_cost_item` | 19 | 一行一个成本科目（科目编码唯一，支持层级与财务科目映射） |
| PRJ05 | 工时与成本分摊规则表 | `dim_allocation_rule` | 7 | 一行一条分摊规则（规则编码+版本号唯一，同一规则多版本并存） |
| PRJ06 | 交付物类型字典表 | `dim_deliverable_type` | 13 | 一行一个交付物类型（类型编码唯一） |
| PRJ07 | 项目里程碑表 | `fact_project_milestone` | 809 | 一行一个项目的一个里程碑（项目编码+里程碑序号唯一） |
| PRJ08 | 项目成员进出场表 | `fact_project_member` | 3,526 | 一行一个成员在一个项目的一段连续投入期（进场日到场日，再次进场另起一行） |
| PRJ09 | 项目月度人力投入快照表 | `snap_project_fte_monthly` | 2,533 | 一行一个项目×月份×项目角色×用工方式的 FTE 汇总 |
| PRJ10 | 工时明细表 | `fact_timesheet` | 132,368 | 一行一个员工在一个工作日内对一个项目的一项任务投入的一个连续时段（人×日×项目×任务×时段） |
| PRJ11 | 工时审批流水表 | `fact_timesheet_approval` | 306,602 | 一行一次工时单审批动作（工时单×审批节点×审批人唯一） |
| PRJ12 | 人力成本分摊结果表 | `fact_labor_cost_allocation` | 8,951 | 一行一个成本期间×员工×承担项目（或成本中心）的分摊结果 |
| PRJ13 | 项目预算明细表 | `fact_project_budget` | 2,993 | 一行一个项目×预算版本×成本科目×期间的预算金额 |
| PRJ14 | 项目成本实际发生表 | `fact_project_cost` | 1,295 | 一行一笔项目成本发生（按凭证/结算单/分摊结果拆分到项目×科目×发生日） |
| PRJ15 | 云资源计量成本表 | `fact_cloud_resource_cost` | 1,115 | 一行一个项目×云账号×资源实例×账期×计费项的用量与金额 |
| PRJ16 | 外包结算表 | `fact_outsourcing_settlement` | 580 | 一行一份外包合同的一个人月/批次结算（结算单号+供应商+项目+账期唯一） |
| PRJ17 | 预算超支预警表 | `fact_budget_alert` | 314 | 一行一条预警事件（项目×成本科目×预警级别×触发时点唯一） |
| PRJ18 | 项目需求单表 | `fact_requirement` | 3,207 | 一行一个需求单（需求编号唯一，可跨迭代、可拆分父子需求） |
| PRJ19 | 迭代/版本表 | `dim_sprint` | 1,267 | 一行一个迭代或版本（迭代编码唯一，同一项目下迭代序号连续） |
| PRJ20 | 迭代范围表 | `fact_sprint_scope` | 4,223 | 一行一个迭代纳入的一个需求/缺陷（迭代编码+工作项唯一） |
| PRJ21 | 项目发布单表 | `fact_release` | 735 | 一行一次发布（发布单号唯一，一个发布可含多个需求与多个服务） |
| PRJ22 | 项目交付物表 | `fact_deliverable` | 973 | 一行一个交付物（交付物编号唯一，一个交付物可对应一个或多个需求） |
| PRJ23 | 项目验收表 | `fact_acceptance` | 253 | 一行一次验收（验收单号唯一，按验收范围可拆为多个验收批次） |
| PRJ24 | 项目风险登记册 | `fact_project_risk` | 203 | 一行一个风险条目（风险编号唯一，按识别轮次更新状态而非新增行） |
| PRJ25 | 项目问题单表 | `fact_project_issue` | 381 | 一行一个问题单（问题编号唯一，一个问题单可拆多个子任务） |
| PRJ26 | 项目变更请求表 | `fact_change_request` | 236 | 一行一个变更请求（CR 编号唯一，一个 CR 可含多条范围/进度/成本变更明细） |
| PRJ27 | 项目决策记录表 | `fact_decision_record` | 373 | 一行一条决策（决策编号唯一，记录一次架构/技术/商务决策） |
| PRJ28 | 项目干系人表 | `dim_stakeholder` | 1,048 | 一行一个项目的一个干系人（项目编码+干系人主体唯一，内部人/外部机构均覆盖） |
| PRJ29 | 项目会议表 | `fact_meeting` | 1,635 | 一行一次会议（会议编号唯一，一个会议的多个议题不拆行） |
| PRJ30 | 项目周报表 | `fact_weekly_report` | 338 | 一行一个项目一周的周报（项目编码+报告周唯一） |
| PRJ31 | 项目结项评审表 | `fact_project_closure` | 132 | 一行一个项目的一次结项评审（项目编码+评审轮次唯一） |
| PRJ32 | 项目复盘表 | `fact_retrospective` | 471 | 一行一次复盘会的一个结论项（复盘编号唯一，一次复盘可拆多条结论） |
| PRJ33 | 项目后评价表 | `fact_post_evaluation` | 240 | 一行一个项目在结项后一个评价周期（通常 3/6/12 个月）的后评价结果 |
| PRJ34 | 项目健康度周快照表 | `snap_project_health_weekly` | 338 | 一行一个项目一周的健康度评分与分项指标 |
| PRJ35 | 项目基线表 | `fact_project_baseline` | 1,100 | 一行一个项目×基线类型×基线版本（范围/进度/成本三类基线，版本递增） |
| PRJ36 | 可计费工时结算表 | `fact_billable_settlement` | 94 | 一行一个项目×结算周期×计费口径的可计费工时与结算金额 |
| PRJ37 | 项目交接表 | `fact_project_handover` | 207 | 一行一次交接（交接单号唯一，一次交接可含多个工作项/文档的移交清单） |

### 业务域（38/38 表 · 261,632 行）

| 编码 | 中文名 | 英文名 | 行数 | 粒度 |
|---|---|---|---:|---|
| BIZ01 | 客户主数据表 | `dim_customer` | 1,200 | 一行一个客户（企业客户按法人/采购主体，个人用户按实名自然人） |
| BIZ02 | 客户账号表 | `dim_customer_account` | 2,112 | 一行一个可登录账号（客户×账号，ToB 子账号与 ToC 用户账号统一） |
| BIZ03 | 客户联系人表 | `dim_customer_contact` | 2,901 | 一行一个联系人（一个客户×一个自然人，同一人多角色合并为一行） |
| BIZ04 | 行业分类表 | `dim_industry` | 60 | 一行一个行业分类节点（GB/T 4754 门类/大类/中类/小类四级中的一级节点） |
| BIZ05 | 线索表 | `fact_lead` | 2,858 | 一行一条线索（一次可识别的潜在需求来源，未成交前唯一） |
| BIZ06 | 线索触点表 | `fact_lead_touch` | 11,887 | 一行一次触点（一条线索×一个渠道×一次触点时间；匿名访问按设备/会话唯一） |
| BIZ07 | 商机表 | `fact_opportunity` | 4,772 | 一行一个销售商机（一个客户×一个可独立赢单的采购意向） |
| BIZ08 | 商机阶段流转表 | `fact_opportunity_stage` | 23,372 | 一行一次阶段变更（商机×变更前后阶段×变更时间） |
| BIZ09 | 竞品情报表 | `fact_competitor_intel` | 2,164 | 一行一条竞品情报（商机×竞品×情报获取时间） |
| BIZ10 | 销售预测表 | `fact_sales_forecast` | 331 | 一行一个预测周期×一个销售负责人×一个预测类别（同一周期多次提交按版本号区分） |
| BIZ11 | 销售合同表 | `fact_contract` | 1,926 | 一行一份销售合同（一份合同文本，含框架协议；续签生成新合同行并以原合同ID串联） |
| BIZ12 | 合同变更与折扣审批表 | `fact_contract_change` | 794 | 一行一次合同变更申请（一份合同×一次变更，含金额/期限/范围/折扣/终止） |
| BIZ13 | 订单表 | `fact_order` | 3,152 | 一行一张订单（一次下单动作，自下单至交付闭环） |
| BIZ14 | 订单明细行表 | `fact_order_item` | 4,672 | 一行一个订单商品行（订单×SKU×价格项，同 SKU 不同起止期拆行） |
| BIZ15 | 订阅表 | `fact_subscription` | 3,826 | 一行一个订阅实例（客户×产品版本×计费周期，同一客户同产品不同版本分别成行） |
| BIZ16 | 订阅事件表 | `fact_subscription_event` | 10,079 | 一行一次订阅变更事件（一个订阅×一个事件类型×一个生效时间） |
| BIZ17 | 回款计划与账期表 | `fact_receivable_plan` | 3,666 | 一行一个回款期次（合同/订单×期次序号，同客户多合同分别成行） |
| BIZ18 | 交易单表 | `fact_transaction` | 26,000 | 一行一笔交易单（ToC 一次购买/扣费/充值行为，含业务单号唯一） |
| BIZ19 | 支付流水表 | `fact_payment` | 28,477 | 一行一次支付动作（一笔交易×一个支付渠道×一次扣款请求，重试按新流水记录） |
| BIZ20 | 退款表 | `fact_refund` | 2,083 | 一行一笔退款（一笔支付/交易×一次退款请求，多次部分退款分别成行） |
| BIZ21 | 对账表 | `fact_reconciliation` | 3,104 | 一行一个对账单元（对账日×支付渠道×结算批次） |
| BIZ22 | 渠道分成表 | `fact_channel_commission` | 236 | 一行一个渠道×一个结算周期×一个客户合同（分成结算单） |
| BIZ23 | SLA 服务策略表 | `dim_sla_policy` | 96 | 一行一条 SLA 策略（客户等级×产品线×工单优先级 的唯一组合，按生效期版本化） |
| BIZ24 | 工单表 | `fact_ticket` | 11,695 | 一行一个工单（一次客户服务请求，重开工单生成新工单并以 parent_ticket_id 关联） |
| BIZ25 | 服务记录表 | `fact_service_record` | 6,928 | 一行一次服务动作（一个工单/客户×一次服务执行，含实施、巡检、培训、回访） |
| BIZ26 | 客户健康分快照表 | `snap_customer_health` | 39,120 | 一行一个客户×一个产品线×一个快照日（每日全量快照） |
| BIZ27 | NPS 调研表 | `fact_nps_survey` | 1,833 | 一行一个受访人×一次调研回收（同一调研波次同一人只计一次） |
| BIZ28 | 流失预警表 | `fact_churn_warning` | 5,220 | 一行一个客户×一个订阅×一次预警评估（同一订阅同一天只保留一条） |
| BIZ29 | 营销渠道表 | `dim_marketing_channel` | 60 | 一行一个可投放/可归因渠道（渠道平台×投放方式的最细可结算单元） |
| BIZ30 | 营销活动表 | `fact_campaign` | 96 | 一行一个营销活动（一次有独立预算与周期的市场动作） |
| BIZ31 | 投放花费表 | `fact_ad_spend` | 909 | 一行一个投放账户×一个计划×一天的花费与效果（按日粒度归集） |
| BIZ32 | 归因结果表 | `fact_attribution` | 37,018 | 一行一个转化事件×一个归因模型×一个触点（记录该触点分得的权重与金额） |
| BIZ33 | 价格表 | `dim_price_list` | 210 | 一行一个价格项（产品SKU×计费周期×区域×客户等级×价格类型，按生效期版本化） |
| BIZ34 | 返点表 | `fact_rebate` | 236 | 一行一个返点对象×一个返点周期×一条返点政策（结算单） |
| BIZ35 | 销售提成表 | `fact_sales_commission` | 3,650 | 一行一个销售×一个结算周期×一笔合同/订单的提成计算（同单多人按 split_ratio 拆分） |
| BIZ36 | 客户产品使用表 | `fact_customer_product` | 1,133 | 一行一个客户×一个产品×一个统计日（按日快照式事实，同客户同产品同日唯一） |
| BIZ37 | 客户项目关联表 | `fact_customer_project` | 36 | 一行一个客户交付项目关联（客户×项目×合同，一个项目服务多客户时按客户拆行） |
| BIZ38 | 订阅指标月度汇总表 | `dws_subscription_metric_month` | 13,720 | 一行一个客户×一个产品线×一个统计月（月结后不再变更，重算生成新批次） |

### 产品域（14/29 表 · 115,416 行）

| 编码 | 中文名 | 英文名 | 行数 | 粒度 |
|---|---|---|---:|---|
| PDT01 | 产品线表 | `dim_product_line` | 8 | 一行一条产品线（一个可独立核算盈亏的产品族群） |
| PDT02 | 产品主数据表 | `dim_product` | 18 | 一行一个产品（一个可独立发布与计费的软件产品/服务） |
| PDT03 | 产品模块表 | `dim_product_module` | 90 | 一行一个产品模块（产品下的功能分区，最多五级） |
| PDT04 | 功能点表 | `dim_feature` | 415 | 一行一个功能点（可被独立使用、独立埋点、独立开关的最小功能单元） |
| PDT05 | 产品版本表 | `dim_product_version` | 289 | 一行一个版本（一个产品在某一端的一次版本发布单元） |
| PDT06 | 埋点事件字典表 | `dim_tracking_event` | 647 | 一行一个埋点事件（事件ID + 上报端 的唯一组合，同一事件在不同端可有独立定义） |
| PDT07 | 事件属性字典表 | `dim_tracking_property` | 1,918 | 一行一个事件属性的一个取值来源定义（事件ID + 属性名 + 属性作用域） |
| PDT10 | 指标口径定义表 | `dim_metric_definition` | 45 | 一行一个指标（指标编码唯一，含同名不同口径的版本区分） |
| PDT14 | 需求单事实表 | `fact_product_requirement` | 2,242 | 一行一个需求单（一次提交的需求，含后续变更版本按版本单独成行） |
| PDT16 | 发布单事实表 | `fact_product_release` | 171 | 一行一次发布（一个版本在一个环境的一次上线操作） |
| PDT18 | 埋点事件明细表 | `fact_event_log` | 74,590 | 一行一次事件上报（一条原始埋点日志，含服务端补齐的设备与用户属性） |
| PDT19 | 功能使用日汇总表 | `fact_feature_usage_daily` | 34,494 | 一行一个功能点在一个自然日在一端的汇总（功能 × 日期 × 端 × 版本） |
| PDT22 | AB实验表 | `fact_ab_experiment` | 119 | 一行一个实验（实验ID唯一，一个实验只有一个主指标与一个结论） |
| PDT29 | 产品收入成本月汇总表 | `fact_product_revenue_monthly` | 370 | 一行一个产品在一个会计月份的收支汇总（产品 × 月份 × 收入类型） |

### 财务域（35/35 表 · 740,330 行）

| 编码 | 中文名 | 英文名 | 行数 | 粒度 |
|---|---|---|---:|---|
| FIN01 | 会计科目表 | `dim_account_subject` | 207 | 一行一个会计科目（最细到四级明细科目） |
| FIN02 | 核算维度组合表 | `dim_dimension_combo` | 8,929 | 一行一个唯一核算维度组合（主体×部门×项目×产品×客户×供应商×员工×成本中心的非空取值组合） |
| FIN03 | 会计期间表 | `dim_accounting_period` | 244 | 一行一个主体（或集团）的一个会计期间 |
| FIN04 | 币种汇率表 | `dim_exchange_rate` | 389 | 一行一个币种对×汇率类型×生效日 |
| FIN05 | 总账凭证头表 | `fact_gl_voucher` | 7,695 | 一行一张会计凭证（凭证头，借贷合计平衡） |
| FIN06 | 总账凭证行表 | `fact_gl_voucher_line` | 123,336 | 一行一张凭证的一行分录（一借一贷或一借多贷的单个分录） |
| FIN07 | 期末结账任务表 | `fact_period_close` | 2,444 | 一行一个主体×会计期间×结账步骤 |
| FIN08 | 供应商主数据表 | `dim_supplier` | 600 | 一行一个供应商（同一法人供应商多签约主体合并为一个供应商，按签约主体拆分子账户） |
| FIN09 | 成本池分摊规则表 | `dim_cost_pool_rule` | 12 | 一行一个分摊规则的一个版本 |
| FIN10 | 成本分摊执行表 | `fact_cost_allocation` | 5,662 | 一行一个分摊规则×期间×来源成本中心×接收维度的一次分摊结果 |
| FIN11 | 人力成本归集表 | `fact_labor_cost` | 69,715 | 一行一个主体×期间×部门×项目×员工×成本类型 |
| FIN12 | 云成本分摊表 | `fact_cloud_cost_allocation` | 2,012 | 一行一个期间×云账号×资源类型×资源标签的分摊归集结果 |
| FIN13 | 履约义务表 | `fact_performance_obligation` | 10,571 | 一行一份合同中的一个可明确区分履约义务 |
| FIN14 | 收入确认计划表 | `fact_revenue_schedule` | 106,491 | 一行一个履约义务×一个确认期间的计划与实际确认额 |
| FIN15 | 递延收入余额快照表 | `fact_deferred_revenue_balance` | 55,940 | 一行一个主体×合同×履约义务×月末快照 |
| FIN16 | 发票表 | `fact_invoice` | 51,137 | 一行一张发票（含销项与进项，红冲单独成行） |
| FIN17 | 应收明细表 | `fact_ar_item` | 49,732 | 一行一笔应收（一张发票或一张合同结算单形成的单项债权） |
| FIN18 | 应收账龄快照表 | `snap_ar_aging` | 43,031 | 一行一个主体×客户×账龄段×月末快照 |
| FIN19 | 坏账计提及核销表 | `fact_bad_debt_provision` | 17,485 | 一行一个主体×客户×期间×计提方法的一次计提/转回/核销 |
| FIN20 | 应付明细表 | `fact_ap_item` | 1,248 | 一行一笔应付（一张发票或一张验收单形成的单项债务） |
| FIN21 | 账务往来对账表 | `fact_ledger_reconciliation` | 673 | 一行一个主体×对方单位×期间×对账类型 |
| FIN22 | 银行账户表 | `dim_bank_account` | 15 | 一行一个银行账户（含第三方支付账户） |
| FIN23 | 资金流水表 | `fact_cash_transaction` | 1,025 | 一行一个银行账户的一笔收支流水（银行回单或支付通道流水） |
| FIN24 | 收付款单表 | `fact_payment_order` | 1,025 | 一行一张收付款单据（一次请款/一次收款登记） |
| FIN25 | 预算明细表 | `fact_budget` | 2,250 | 一行一个预算版本×期间×主体×预算科目×核算维度组合的预算数 |
| FIN26 | 预算执行汇总表 | `dws_budget_execution` | 2,250 | 一行一个预算维度组合×期间 的预算数/实际数/承诺数/差异 |
| FIN27 | 滚动预测表 | `fact_rolling_forecast` | 45 | 一行一个预测批次×主体×期间×预测科目×维度组合 |
| FIN28 | 税金计提及申报表 | `fact_tax_accrual` | 909 | 一行一个主体×期间×税种×税目 |
| FIN29 | 资产卡片表 | `dim_fixed_asset` | 8,072 | 一行一张资产卡片（一项固定资产、无形资产或长期待摊费用） |
| FIN30 | 折旧摊销明细表 | `fact_depreciation` | 162,395 | 一行一张资产卡片×一个期间的折旧/摊销计提 |
| FIN31 | 资产处置表 | `fact_asset_disposal` | 295 | 一行一张资产处置单（一项资产的一次处置） |
| FIN32 | 合并抵消分录表 | `fact_consolidation_elimination` | 158 | 一行一个合并批次×抵消类型×抵消分录行 |
| FIN33 | 报表项目表 | `dim_report_item` | 76 | 一行一张报表的一个行项目 |
| FIN34 | 票据台账表 | `fact_bill_ledger` | 56 | 一行一张应收/应付票据的当前持有状态 |
| FIN35 | 财务报表数据表 | `fact_financial_statement` | 4,206 | 一行一个报表×报表项目×主体×期间×数据来源的金额 |

### 战略域（0/16 表，**待补**）

### OKR域（0/10 表，**待补**）

<!--TOT 191 2250935-->

---

## 5. 核心关联键与 Join 示例

### 5.1 十个关键键

| 键 | 主表 | 含义 | 当前覆盖 |
|---|---|---|---:|
| `emp_id` | PPL01 | 员工唯一标识，形如 `E00000001` | 48 张表 |
| `org_id` | ORG02 | 组织单元，形如 `ORG0001` | 39 张表 |
| `project_code` | PRJ01 | 项目，形如 `PRJ00001` | 44 张表 |
| `legal_entity_code` | ORG01 | 法人主体，形如 `LE-BJ-001` | 40 张表 |
| `product_id` | PDT02 | 产品，形如 `PD100001` | 21 张表 |
| `period_code` | FIN03 | 会计期间，形如 `LE-BJ-001-202604` | 19 张表 |
| `cost_center_code` | ORG06 | 成本中心，形如 `CC-1001` | 19 张表 |
| `customer_id` | BIZ01 | 客户，值形如 `CB20230429000001`（`CB` 企业 / `CG` 渠道 / `CH` 政府） | 40 张表 |
| `position_id` | ORG07 | 岗位，形如 `POS00001` | 6 张表 |
| `grade_code` | ORG09 | 职级，形如 `P5` / `M2` | 6 张表 |

另有两个高频非主数据键：`contract_id`（15 张表，→ BIZ11，但财务侧编码不匹配，见 8.1）与 `supplier_id`（8 张表，→ FIN08）；
还有 `order_id`（9 张表，→ BIZ13）、`candidate_id`（6 张表，→ PTL04）、`work_location_code`（4 张表）、`hrbp_emp_id`（3 张表）。

**两个需注意的键**：

- `contract_id` **两侧编码不一致**：`BIZ11_dim` 的合同号是 `HT2100000001`（HT + 10 位），财务域 `FIN13/14/15/16/17` 写的是 `HT000001`（HT + 6 位），**命中率 0%**。想打通「合同 → 收入确认」必须自己建映射，或按合同金额+客户+日期做模糊匹配。
- `customer_id` 已可用（40 张表贯通、100% 命中 `BIZ01`），但注意 `BIZ01` 的三种前缀代表三种客户类型：`CB` 企业客户（1,080）、`CG` 渠道伙伴（108）、`CH` 政府/公共机构（12）。
- `objective_id` 目前**零引用**（OKR 域尚未生成）。

### 5.2 常用 Join

**① 在册员工带组织与岗位**（最高频）

```sql
SELECT e.emp_id, e.emp_name, o.org_name, p.position_name, e.grade_code
FROM PPL01_dim_employee e
JOIN ORG02_dim_org_unit o ON e.org_id = o.org_id
JOIN ORG07_dim_position p ON e.position_id = p.position_id
WHERE e.emp_status IN ('正式在职','试用期');
```

**② 员工任职历史（SCD2 取某日快照）**

```sql
SELECT emp_id, org_id, position_id, grade_code
FROM PPL09_fact_employment
WHERE start_date <= '2026-06-30'
  AND (expire_date = '2099-12-31' OR expire_date IS NULL OR expire_date >= '2026-06-30')
  AND assignment_type = '主职';
```

**③ 项目人力成本（工时 → 成本）**

```sql
SELECT t.project_code, pr.project_name,
       COUNT(DISTINCT t.emp_id) AS headcount,
       SUM(t.hours)             AS total_hours,
       SUM(t.labor_cost_amount) AS labor_cost
FROM PRJ10_fact_timesheet t
JOIN PRJ01_dim_project pr ON t.project_code = pr.project_code
WHERE t.approval_status IN ('已审批','已锁定')
GROUP BY t.project_code
ORDER BY labor_cost DESC LIMIT 20;
```

**④ 招聘漏斗（需求 → 投递 → 面试 → Offer）**

```sql
SELECT r.requisition_no, r.position_name, r.hc_count,
       (SELECT COUNT(*) FROM PTL05_fact_application a WHERE a.requisition_id = r.requisition_id) AS applications,
       (SELECT COUNT(*) FROM PTL07_fact_offer       f WHERE f.requisition_id = r.requisition_id) AS offers
FROM PTL01_fact_hc_requisition r
ORDER BY r.request_date DESC;
```

**⑤ 绩效 → 调薪 → 奖金 的联动**

```sql
SELECT r.emp_id, r.cycle_code, r.final_grade,
       a.adjust_type, a.adjust_amount, a.new_monthly_salary,
       b.bonus_type,  b.bonus_amount
FROM PTL12_fact_perf_review r
LEFT JOIN PTL19_fact_salary_adjust a
       ON a.emp_id = r.emp_id
      AND a.effective_date >= r.cycle_end_date
      AND a.effective_date <  date(r.cycle_end_date, '+90 day')
LEFT JOIN PTL20_fact_bonus b
       ON b.emp_id = r.emp_id AND b.cycle_code = r.cycle_code;
```

**⑥ 商机 → 合同 → 订单 → 订阅 → 回款（商务主链，全部 100% 可 join）**

```sql
SELECT c.customer_name, o.opp_name, ct.contract_no, ct.contract_amount,
       so.order_no, so.order_amount,
       sub.subscription_status, sub.mrr_amount, sub.arr_amount,
       ar.due_amount, ar.received_amount
FROM BIZ01_dim_customer c
JOIN BIZ07_fact_opportunity o  ON o.customer_id = c.customer_id AND o.opp_stage = '赢单'
JOIN BIZ11_fact_contract ct    ON ct.opp_id = o.opp_id
JOIN BIZ13_fact_order so       ON so.contract_id = ct.contract_id
LEFT JOIN BIZ15_fact_subscription sub ON sub.order_id = so.order_id
LEFT JOIN BIZ17_fact_receivable ar    ON ar.contract_id = ct.contract_id
WHERE ct.contract_status = '执行中'
LIMIT 50;
```

> 这条链内部完全自洽（`customer_id`/`opp_id`/`contract_id`/`order_id` 逐级命中），只有跨到财务域时才断（见 8.1）。

**⑦ 组织层级汇总（用路径字段，避免递归 CTE）**

```sql
-- org_full_path 形如「云启科技/平台技术事业群/基础架构部」
SELECT org_id, org_name, org_level, approved_headcount, current_headcount
FROM ORG02_dim_org_unit
WHERE org_full_path LIKE '%平台技术事业群%'
ORDER BY org_level, org_id;
```

> `org_full_path_id` 是同一路径的 ID 版（`ORG0001/ORG0004/ORG0017`），前缀匹配比递归 CTE 快得多。

---

## 6. 关键口径说明

口径是这批数据最容易踩坑的地方。以下每条都对应到具体字段。

### 6.1 在册人数（最易错）

```python
在册 = PPL01[emp_status in ("正式在职", "试用期")]      # 3,000 人
离职 = PPL01[emp_status == "已离职"]                  # 1,500 人
全表 = 4,500 人
```

- `PPL01` 是**一人终身一行**的主数据，含历史离职者。直接 `count(*)` 得到 4,500。
- `PPL09` 是任职切片，`assignment_status = '生效'` 的才是在任（3,000 条主职 + 少量兼任）。
- 组织表 `ORG02.current_headcount` 已回填（合计 3,000），可直接用；但它是**快照值**，要算历史某天的人数仍须走 `PPL09` 按区间取。

### 6.2 司龄

```
司龄（月）= (统计基准日 - first_hire_date) / 30.44
```

- 用 `first_hire_date`（集团首入日）而非 `hire_date`（本段合同入职日）——返聘员工的第二段合同会严重低估司龄。
- 已离职员工司龄**冻结在 `termination_date`**，不随基准日增长。
- `service_months` 已按上述口径预计算；`social_service_months` 是累计工龄（含入职前），用于年假额度。

实测：在册司龄中位 **1.08 年**、均值 1.39 年；< 0.5 年 770 人、0.5–1 年 555 人、1–2 年 868 人、2–3 年 449 人、3–5 年 345 人、5 年以上 13 人。与「2021 年成立、只有 5 年历史」的公司形态一致。

### 6.3 绩效档位

| 档位 | 含义 | 目标占比 | 实测（PTL12，3,960 行） |
|---|---|---:|---:|
| S | 卓越（超额完成，可破格晋升） | 10% | 397（10.0%） |
| A | 优秀（超预期） | 55% | 2,177（55.0%） |
| B | 达标（符合预期） | 30% | 1,188（30.0%） |
| C | 待改进（触发 PIP） | 5% | 198（5.0%） |

- 强制分布只作用于**同职级同职能**内部，跨部门直接比 S 比例没有意义。
- 198 名 C 档中 139 人进入 `PTL16`（PIP），138 人走 `PTL15` 申诉。
- 周期：`PC2023` / `PC2024` / `PC2025`（年度）、`PC2026H1`（半年）。2026 下半年尚未考核，`PC2026H1` 是最后一次。

### 6.4 MRR / ARR（业务域接入后生效）

```
MRR = Σ(当月生效订阅的月度经常性收入)      # 不含一次性实施费、硬件、培训
ARR = MRR × 12                              # 不是「过去 12 个月收入合计」
NRR = (期初客户群本期 MRR) / (期初客户群上期 MRR) × 100%    # 含增购、降级、流失
GRR = (期初 MRR - 流失 - 降级) / 期初 MRR × 100%             # 不含增购
```

契约目标区间：NRR 100%–130%、GRR 85%–95%（`CONTRACT.md:97`）。SaaS 毛利率 60%–80%、实施 25%–45%、硬件/云转售 10%–25%。

**实测（业务域已接入，共 1,952 份合同、11,793 张工单）**：

- 合同总额 **10.16 亿元**，均价 520 万；状态：执行中 1,026 / 已到期 733 / 已终止 128 / 已签署 65。
- 订阅 `BIZ15` 3,831 条：活跃 694 + 试用中 491，活跃订阅 MRR 约 **1,727 万元**、ARR 约 **2.07 亿元**（与合同总额 10.16 亿相比，年化经常性收入占比约 20%，符合「项目型 + 订阅型混合」的企业服务结构）。
- 商机赢单率 **46.5%**（赢单 1,952 / 输单 2,243）——比 SaaS 行业均值偏高，因为 `BIZ07` 里沉淀了 8 个阶段的存量商机，只有已关闭的才计入分母。
- ⚠️ `BIZ38` 的 `nrr_pct` / `grr_pct` / `mrr_churn_rate` 有 52 / 32 / 32 行越界（实测极值从 −151,814,147% 到 +33,567,000%），原因是分母 `mrr_begin` 接近 0 时的除零放大。**这几个字段目前不可信**，需要用 `BIZ15` 的 MRR 流水自行重算。

### 6.5 FTE（人力投入当量）

```
FTE = 投入工时 / 标准工时
单人单月标准工时 = 21.75 工作日 × 8 小时 ≈ 174 小时
```

- `PRJ08.planned_fte` 记的是**百分数**（10–100 表示 0.10–1.00 人月），加总前除以 100。
- `PRJ09` 是项目×月份×角色的月度 FTE 快照，做趋势分析优先用它，而不是自己从工时分摊。
- 同一人同一期间所有项目 FTE 之和应 ≤ 100。实测 1,506 名「在场」成员中只有 7 人合计 100.01（浮点误差级别），**实质无超配**——此前 182 人超配（最高 462）的版本已修复。注意成员状态值实际是「在场 / 已出场」而非「在组 / 已离组」。

### 6.6 工时

- `PRJ10.hours` 单人单日 ≤ 12 小时，单人单月 ≤ 230 小时。
- 实测：132,368 行，合计 902,352 小时，中位 7.75 小时/条，最大 9.5 小时（符合 ≤12 小时约束）。
- `allocation_pct` 是同一人当日跨项目的分摊百分比，同人同日合计应为 100。实测最大值正好 100.0，**0 行越界**（此前 5 万行 > 100 的版本已修复）。
- `is_billable=1` 的工时才进 `PRJ36` 可计费结算。

### 6.7 考勤

- 应出勤日由 `POP05.should_attend` 标记（122,462 行全部为 1，即表内已剔除周末与节假日）。
- **出勤率** = (正常 + 迟到 + 早退 + 出差 + 居家办公 + 外勤) / 应出勤 = **95.7%**
- 迟到率（含「迟到且早退」）= **7.6%**，偏高但符合互联网公司弹性工作制的实际。
- 异常分布（`POP05.attendance_status`）：正常 92,281 / 早退 12,046 / 迟到 8,233 / 请假 4,941 / 出差 3,028 / 迟到且早退 1,086 / 居家办公 383 / 外勤 189 / 未打卡异常 156 / 旷工 119。
- 加班以「申请单」为口径：`POP06` 16,042 张，申请 37,262 小时、批准 31,065 小时、实际 30,123 小时——**批准 < 申请**是真实审批行为，别把申请量当加班量。
- 请假 `POP08` 2,346 单 / 6,319 天；考勤异常申诉 `POP11` 12,160 条中 4,563 条发起申诉（38%）。

### 6.8 薪酬

- 在册 3,000 人的年度现金目标（`PTL18.annual_cash_target` 最新版本）合计约 **11.60 亿元**，人均 **38.7 万元**——对一家 3,000 人的企业服务公司是合理量级。超带宽（`is_over_band=1`）15 人。
- `range_penetration` 中位 0.38（薪酬在带宽内的位置，0.5 为带中位值）；超带宽约 20 人（`is_over_band=1`，需 `over_band_approval_no`）。
- 月薪须落在 `config.GRADES` 带宽 ±15% 内。

### 6.9 编制

- `ORG02.approved_headcount` **只在叶子组织（`is_rollup=0`，104 个）上是真实值**，合计 2,937 个编制。
- 全表 147 行合计 12,385 是逐级累加的结果，**不能直接加总**。
- 编制利用率 = 在册 3,000 / 叶子编制 2,937 = **102%**（合理区间 60%–160%）。轻微超编符合「在册已超编制、编制来不及批」的实际。

---

## 7. 刻意埋的真实感设计

这些不是 bug，是为了让数据「像真的」。做数据探查时看到它们不要当成异常。

1. **2021 年成立，但司龄 5 年以上只有 13 人**——公司只有 5 年历史，老员工集中在 P7 以上和创始团队。
2. **1,074 人次晋升、1,196 人次调岗、3,309 人次转正**（`PPL09.change_type`）——创业公司晋升节奏快，尤其 P4→P5、P5→P6 两档；部分晋升是「先给 title 后补薪」。
3. **年均流失率约 21%**（4 年内 1,500 人离职 / 累计约 7,000 人年）。职能线流失最高（审核 42%、销售 30%、内容 24%），战略与职能最低（8%、6%）——符合互联网一线运营岗高流动的实际。
4. **里程碑延期 518/809（64%）**——真实项目按时交付率很少超过 60%，延期集中在「客户定制」类项目（需求变更频繁）。
5. **薪酬超带宽 15 人**（`PTL18.is_over_band=1`，当前段 3,000 人）——空降、稀缺算法岗、或历史遗留，每条都有 `over_band_approval_no`。
6. **2026 年入职 1,180 人（占全表 26%）**——高速扩张期，也是在册司龄中位只有 1.08 年的原因。
7. **外包 255 人 + 实习 45 人 + 顾问 30 人**混在 `PPL01` 里，靠 `employee_category` 区分；做人均效能分析必须先剔除（否则分母虚高）。
8. **香港主体 204 人**——用于验证跨境个税、强积金（MPF）与 `tax_resident_flag` 的处理逻辑。
9. **绩效强分布 + PIP 135 人 + 申诉 138 条**——C 档 → PIP → 部分转岗/离职，这条链路可追踪。
10. **考勤异常约 1.2 万条，其中 4,563 条申诉（38%）**——申诉率极高是有意为之，为了测试「异常→申诉→改判」的完整流程；改判结果覆盖 正常/不计考勤/出差/外勤/居家办公/请假 六种。
11. **工时审批流水 306,602 行 vs 工时 132,368 行**——平均每张工时单 2.32 个审批节点（组长→PM→财务），符合三级审批。
12. **项目状态覆盖 10 种**（已结项 119 / 进行中 23 / 已终止 8 / 延期 7 / 已立项 6 / 立项审批中 5 / 待验收 4 / 暂停 2 / 已验收 1 / 待立项 1）——不是只有「进行中/已完成」两种。
13. **客户生命周期完整**（`BIZ01`，1,200 家）——S 级 62 / A 级 230 / B 级 476 / C 级 432；活跃 330 / 潜在客户 320 / 已成交 247 / 意向客户 148 / 流失 82 / 沉默 73，客户状态与生命周期阶段不一一对应（真实 CRM 就是这样）。规模上中型（50-299 人）632 家最多，超大型（1000 人以上）153 家。
14. **商务主链完全自洽**（`BIZ07 → BIZ11 → BIZ13 → BIZ15 → BIZ17`）——3,157 张订单 100% 能回溯到商机与客户；商机赢单率 46.5%（赢单 1,952 / 输单 2,243），合同总额 10.16 亿元（1,952 份，均价 520 万），活跃订阅 MRR 1,727 万 / ARR 2.07 亿。
15. **合同状态有 4 种且分布合理**（执行中 1,026 / 已到期 733 / 已终止 128 / 已签署 65）——不是「全部在执行中」，做 ARR 拆解时要按状态过滤。
16. **工单状态机完整**（`BIZ24`，11,793 张）——已关闭 7,015 / 已解决 3,632 / 处理中 504 / 待客户确认 330 / 待受理 203 / 已重开 109，"已重开" 是真实客服系统才会有的状态。
17. **部分事实日期允许在未来**（`BIZ11.end_date` 568 行、`BIZ15.end_date` 1,156 行晚于 2026-10-31）——合同/订阅的**到期日**本来就是未来的时间点，审计里把这类记为 C2 错误是判定过严，按 `end_date` 语义应豁免。

---

## 8. 已知局限

用这批数据做分析前必须知道以下简化。完整清单与修复优先级见 `AUDIT_REPORT.md`。

### 8.1 覆盖不完整

当前 **191 / 259 张表**已生成，下列表尚未接入：

| 域 | 已生成 | 缺少的表 |
|---|---|---|
| 战略域 STR | **0 / 16** | 全部 16 张——战略主题、目标、举措、项目承接、资源配置、执行监控、竞争情报、风险 |
| OKR 域 | **0 / 10** | 全部 10 张——目标、关键结果、进度快照、对齐关系 |
| 产品域 PDT | 14 / 29 | PDT08/09/11/12/13/15/17/20/21/23/24/25/26/27/28 |
| 人员主数据 PPL | 6 / 20 | PPL03/04 联系方式与地址、证件 PPL05、合同 PPL06、协议 PPL07、试用期 PPL08、异动 PPL10、借调 PPL12、兼任 PPL13、虚拟团队 PPL14/15、标签 PPL16/17、状态流水 PPL18 |
| 组织 ORG | 6 / 14 | 法人主体 **ORG01**、编制预算 ORG05、职位族 ORG08、职级 ORG09、JD ORG10、任职资格 ORG11、工作地 **ORG12**、人效快照 ORG14 |
| 人才发展 PTL | 33 / 38 | PTL32/35/36/37/38 |

> 业务域（38）、财务域（35）、项目域（37）、人力运营域（22）已**全部生成**。

**由此产生的空洞**（做分析前必须知道）：

- `PRJ01.customer_code`、`PRJ01.contract_no` 全表 176 行**全为空**——项目与商务合同至今没打通。
- `customer_id` 已贯通 40 张表（业务域 29 + 财务域 11），`BIZ01` 的 1,200 个客户号在财务侧 **100% 可命中**（此前 70% 孤儿的版本已修复）。
- **`contract_id` 是当前最严重的断链**：`BIZ11` 用 `HT2100000001`（HT + 10 位），而 `FIN13/14/15/16/17` 用 `HT000001`（HT + 6 位），两边**命中率 0%**——财务的合同收入确认挂不到商务合同上。要么统一编码宽度，要么建一张映射表。审计里记为 B1 错误（100% 孤儿）。
- `order_id` / `objective_id` 仍**完全没有事实表引用**（OKR 域未生成，审计记为 B0 跳过）。
- `legal_entity_code`、`work_location_code`、`grade_code` 三个键在事实表里被广泛使用（分别出现在 39 / 4 / 6 张表），但对应维表 ORG01 / ORG12 / ORG09 **尚未导出**。做维度关联时需要手工维护枚举——四个主体的编码与名称见 `config.LEGAL_ENTITIES`，八个工作地见 `config.WORK_LOCATIONS`，11 档职级带宽见 `config.GRADES`。

### 8.2 派生字段未回填

以下字段是「应该由上游算出来、但生成器没回填」的。用之前自己重算，别直接取。

| 表.字段 | 现状 | 影响 | 替代做法 |
|---|---|---|---|
| `PRJ07.delay_days` | 802 行中 102 行与回算不符（均为「已达成」且提前完成，存 0 但按公式应为负 → 字典要求负记 0，这里其实是**对的**；真正不符的是把提前量记成了 0 而公式要求 max(0, …)） | 差异很小，可忽略 | 需要精确值时自己按 `max(0, coalesce(actual,forecast,today) - planned)` 重算 |
| `PPL11.span_of_control` | 管理者本人行与直接汇报人数一致（426 名管理者全部对上） | ✅ 可用 | — |

**已修复、可直接用**（此前版本的文档说它们是 0，现已回填）：`ORG02.current_headcount` 合计 3,000、`ORG07.incumbent_count` 合计 3,000、`ORG13.expire_date` 全部 `2099-12-31`、`PPL11.span_of_control` 已复核。

**替代做法**（不依赖派生字段时）：

```sql
-- 组织实际人数：直接从任职切片取，永远以此为准
SELECT org_id, COUNT(DISTINCT emp_id) AS hc
FROM PPL09_fact_employment
WHERE assignment_status = '生效' AND assignment_type = '主职'
GROUP BY org_id;

-- 真实管理幅度（直接汇报人数）
SELECT manager_emp_id, COUNT(*) AS span
FROM PPL11_fact_reporting_line
WHERE relation_status = '生效'
GROUP BY manager_emp_id;
```

### 8.3 区间与哨兵

- **SCD2 当前有效段的 `expire_date` 应为 `2099-12-31`**，部分表（`PPL09`/`PPL11`/`ORG03`/`ORG13`）曾写空值。判断「当前有效」时**同时兼容 NULL 和 2099-12-31**：

```sql
WHERE (expire_date = '2099-12-31' OR expire_date IS NULL OR expire_date > '2026-10-31')
```

- `ORG03` 有 2 行 `start_date > expire_date`（区间方向反了），使用前过滤。

### 8.4 枚举口径不一致（**本次数据最大的系统性问题**）

字典 v1.0 定义的是中文业务语言，各域生成器是自己另起的一套取值，两边没对齐。审计逐字段比对，**13 个字段、约 2.2 万行**漂移。按影响行数排序：

| 表.字段 | v1.0 字典枚举 | 数据实际（样例） | 影响行数 |
|---|---|---|---|
| `BIZ08.from_stage` | 初步接触 / 需求确认 / 方案报价 / 商务谈判 / 合同审批 / 赢单 / 输单 / 搁置（首次进入为「无」） | 多了「无」以外的都合规，唯「无」4,795 行被判漂移（字典把它写在备注里没进枚举头） | 4,795 / 23,447 |
| `BIZ09.intel_type` | 报价信息 / 产品功能 / 交付周期 / 实施团队 / 客户评价 / 合同条款 / 组织变动 / 融资并购 / 市场活动 | 竞品报价 / 竞品方案 / 竞品产品发布 / 竞品案例 / 竞品组织变动 / 客户内部倾向 | 2,206 / 2,206 |
| `BIZ02.seat_type` | 管理员 / 普通成员 / 只读成员 / 外部协作 / API调用方 | 管理员席位 / 普通席位 | 2,117 / 2,117 |
| `BIZ02.auth_type` | 手机号验证码 / 密码 / 微信授权 / 企业SSO / 钉钉授权 | 企业授权 | 2,117 / 2,117 |
| `BIZ02.account_type` | 主账号 / 子账号 / API账号 / 试用账号 / 服务账号 | 企业管理员 / 企业成员 | 2,117 / 2,117 |
| `BIZ08.change_reason` | 客户确认需求 / 方案通过 / 报价接受 / 进入法务 / 客户要求重新评估 | 合同签署 | 1,952 / 23,447 |
| `BIZ11.payment_method` | 银行转账 / 银行承兑 / 商业承兑 / 支票 / 信用金 / 第三方支付 / 预充值扣减 | 对公转账 / 账期后付 / 支付宝 / 微信支付 / 银行承兑 / 银联 / 余额抵扣 / 渠道代收 | 1,871 / 1,952 |
| `BIZ09.intel_source` | 客户告知 / 竞品公开报价单 / 招投标公告 / 渠道伙伴 / 行业媒体 | 销售一线 / 公开渠道 / 行业报告 | 1,448 / 2,206 |
| `BIZ14.unit` | 个 / 席位 / 账号 / GB / 万次 / 人天 / 月 / 年 / 套 | 培训服务 / 实施服务 / 短信包（把服务名写进了计量单位） | 844 / 4,667 |
| `FIN28.tax_rate` | 0 / 1 / 3 / 5 / 6 / 9 / 13 / 15 / 25（百分数） | 实际取值 `0.03, 2.0, 3.0, 6.0, 7.0, 8.25, 15.0`——**同一列混记两种量纲**（`0.03` 是小数比例、`6.0` 是百分数），且含字典外的 2/7/8.25 | 385 / 897 |
| `BIZ02.account_status` | 正常 / 冻结 / 封禁 / 已注销 / 待激活 | 已停用 | 150 / 2,117 |
| `POP19.certified_level` | L1 / L2 / L3 / L4 / L5 | Y（布尔值混进等级枚举） | 81 / 16,988 |
| `PDT29.other_cost` | 第三方服务 / 内容版权 / 审核外包 / 推广投放 / 技术服务订阅 | 二十万级的浮点金额（金额写进了成本类型字段） | 370 / 370 |

**怎么用**：`SELECT DISTINCT` 看实际值，**不要照抄字典枚举写 IN 列表**。这属于字典与实现的契约缺口，两种修法都可以（改生成器对齐字典，或反向更新字典并留变更记录），关键是要**先统一再取数**。

另外几处「口径一致、字面不同」的（判断时不按字典字面写死）：

- `PPL01.emp_status` 实际是「正式在职 / 试用期 / 已离职」，字典写「在职 / 试用 / 离职」——判断在册用 `emp_status IN ('正式在职','试用期')`。
- `PTL12.final_grade` 实际只有 S/A/B/C 四档，字典是 S/A/B+/B/C/D 六档——用四档做分布分析没问题，但和历史口径合并时要注意 B+ 缺失。

### 8.5 时间边界

- 部分**事实日期**晚于基准日 2026-10-31，做当期分析要统一过滤 `<= '2026-10-31'`：
  `BIZ15.end_date` 1,156 行、`BIZ11.end_date` 568 行、`BIZ12.approve_time` 117 行、`BIZ11.start_date` 80 行、`BIZ01.last_active_date` 67 行、`BIZ01.last_deal_date` 61 行、`BIZ17.received_date` 32 行、`BIZ16.event_date` / `BIZ30.start_date` 各 1 行，以及项目域的 `PRJ14.occur_date` 140 / `PRJ35.approval_date` 49 / `PRJ32.actual_finish_date` 40 等。
  **注意**：`BIZ11.end_date`（合同到期日）、`BIZ15.end_date`（订阅到期日）本来就该在未来，这两条是审计判定过严，不必修。
- `PRJ10.approve_time` 曾有 1,085 行晚于基准日，现已由生成器修掉。
- `planned_*` / `forecast_*` / `committed_*` / `target_*` 前缀的日期**本来就该在未来**，不要当异常。

### 8.6 安全与合规（重要）

- `PPL02` 是敏感信息表，含身份证、银行卡、社保、家庭成员、健康、孕产等 27 个 L3 级字段。
- ✅ `PPL01.id_no_cipher` 已是 `AESGCM:` 前缀的密文（4,500/4,500 行），不再能直接还原明文。
- ⚠️ **`PPL01.id_no_hash` 是无盐 sha256**——实测 300/300 条与 `sha256(id_no_plain)` 直接吻合，可被彩虹表反查。上线前应改为 `sha256(salt || id_no)`，salt 存 KMS。
- ⚠️ `PPL02.bank_card_no_cipher` 仍是伪值（形如 `SM4:E00000001BANK`），**不可用于任何银行卡校验**，也不要据此做「卡号归属行」类分析。
- 对外交付时 `PPL01` 与 `PPL02` 必须拆包，只给脱敏视图——两张表用同一个 `emp_id`，同库同导出等于没脱敏。

### 8.7 统计关系不是严格因果

- 绩效档位 → 调薪幅度 → 晋升 三者相关但非函数关系；真实企业里也有「绩效 A 没调薪」的情况（预算冻结）。
- 招聘漏斗的转化率按渠道分层后差异很大，全站平均转化率没有业务含义。
- 工时与产出之间没有建立映射，「人效」只能用「每 FTE 收入」这类粗口径。
- 考勤异常与真实绩效之间**没有**人为相关，不要试图从中找因果。

### 8.8 规模与性能

- 全量 CSV 约 **354 MB**（191 张表 / 190 万行）；SQLite 单文件 `yunqi_hr.db` 约 400 MB（含页开销与索引开销）。
- 最大的几张表：`PRJ11`（306,602 行）、`FIN30` 折旧摊销（162,395）、`PTL24` 社保明细（145,026）、`PRJ10` 工时（132,368）、`POP05` 考勤日汇总（122,462）、`POP04` 打卡流水（97,392）。全表加载进 pandas 前先做列裁剪。
- `PRJ10` × `PRJ11` 的 join 会生成约 4,200 万行中间结果，务必先按 `project_code` 或月份过滤。
- SQLite 已建表但**未建索引**，大表按非主键字段查询会全表扫描，建议自行 `CREATE INDEX`。

---

## 附：审计报告怎么看

`output/sim_data/AUDIT_REPORT.md` 按 **A 主键 / B 外键 / C 时间 / D 数值 / E 唯一性 / F 分布 / G 字典契约 / H 跨表勾稽 / I 安全** 九段组织，每项标 ✅ / ❌ / ⚠️：

- ❌ = 数据不可用，必须修（如主键重复、外键 100% 孤儿、金额为负）
- ⚠️ = 数据可用但违反契约或常识（如枚举字面不同、派生字段未回填）
- ℹ️ = 提示，不判错（如业务编码形态本就多样）

文末「**修复优先级**」表按「受影响行数 × 是否影响取数」排序：P0 会算错数、P1 会漏数据、P2 只是不像真的。按这个顺序修，投入产出比最高。

当前一轮的结果：**33 个 ❌ / 4 个 ⚠️**。❌ 主要集中在业务域（4 张表主键重复）与财务↔业务衔接（`contract_id` 100% 孤儿），详见第 8.1 与第 8.4 节。
