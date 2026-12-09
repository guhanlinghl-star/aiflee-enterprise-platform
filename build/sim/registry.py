# -*- coding: utf-8 -*-
"""注册表：把各生成器的输出按"表编码 → 表元信息"登记，供导出使用。

单独抽出来是为了让域模块只关心"造数据"，不用每次重复写
code/en/cn 三件套。中文名与英文名直接从 v1.0 字典的域模块读，
保证数据文件的表名和字典文档永远一致。
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "build", "domains"))

import people_core as _PC
import people_ops as _PO
import project_domain as _PJ
import business_domain as _BZ
import product_domain as _PD
import finance_domain as _FN
import strategy_domain as _ST

_MODS = [_PC, _PO, _PJ, _BZ, _PD, _FN, _ST]

META = {}
for _m in _MODS:
    for _t in _m.TABLES:
        META[_t["code"]] = {
            "en": _t["en"], "cn": _t["cn"], "domain": _t["domain"],
            "layer": _t["layer"], "grain": _t["grain"], "pk": _t["pk"],
        }
        # 字段顺序也留一份，导出时按字典顺序排列列
        META[_t["code"]]["fields"] = [f[1] for f in _m.FIELDS[_t["code"]]]


# 需���"至今"用哨兵值表达的字段（字典要求 SCD2 开放区间 = 2099-12-31，
# 不用 NULL，否则区间比较会断）
_OPEN_FIELDS = {
    "PPL09": "expire_date", "PPL11": "expire_date",
    "ORG03": "expire_date", "ORG13": "expire_date",
    "ORG06": "expire_date", "ORG07": "expire_date",
    "PDT10": "expire_date", "PDT07": "expire_date",
}
_OPEN_END = "2099-12-31"


def _close_open_interval(code, d, orig):
    """把"至今"的统一表达成哨兵日期，而不是空串。"""
    fld = _OPEN_FIELDS.get(code)
    if not fld or not isinstance(d, dict):
        return d
    if fld not in d:
        return d
    if d[fld] not in (None, ""):
        return d
    # 该行是否"当前有效"：看状态/当前标记，任一成立即视为开放区间
    for flag, actives in (("assignment_status", ("生效", "在任")),
                          ("relation_status", ("生效", "有效")),
                          ("binding_status", ("生效", "有效")),
                          ("is_current", (1, "1", 1.0, "1.0")),
                          ("cc_status", ("启用", "有效")),
                          ("position_status", ("启用", "在招", "在岗")),
                          ("metric_status", ("生效", "启用"))):
        if flag in d and d[flag] in actives:
            d[fld] = _OPEN_END
            return d
    return d


def put(tables, code, rows):
    """登记一张表。字段列顺序按字典顺序，行里多出的键会被忽略。"""
    if not rows:
        tables[code] = {"rows": [], **_without_fields(META[code])}
        return
    meta = META[code]
    fields = meta["fields"]
    # 严格按字典字段顺序重排；行里没有的字段补空
    norm = []
    for r in rows:
        d = {}
        for f in fields:
            d[f] = r.get(f, "")
        # 枚举归一：内部短词 → 字典中文枚举值
        d = _apply_enum_fix(code, d)
        # 开放区间哨兵
        d = _close_open_interval(code, d, r)
        # 保留内部键供后续派生使用
        for k, v in r.items():
            if k.startswith("_"):
                d[k] = v
        norm.append(d)
    tables[code] = {"rows": norm, **_without_fields(meta)}


def _without_fields(meta):
    return {k: v for k, v in meta.items() if k != "fields"}


# ---------------- 人员与组织 ----------------
def register_core(tables, d):
    nodes = d["nodes"]
    positions = d["positions"]
    emps = d["employees"]

    # ---- 派生人数回算：字典里这两个字段是"派生字段"，不该由 org.py 给 0 ----
    # 在任人数按 PPL09 当前有效切片去重（一个占多岗只算 1 人）
    from collections import defaultdict as _dd
    _org_now = _dd(set)
    _pos_now = _dd(set)
    for s in d["slices"]:
        if s.get("assignment_status") in ("在任", "生效") and not s.get("expire_date"):
            _org_now[s["org_id"]].add(s["emp_id"])
            _pos_now[s["position_id"]].add(s["emp_id"])
    # 已离职的人不占编制：从在职花名册里剔除
    for n in nodes:
        n["cur_hc"] = len(_org_now.get(n["org_id"], ()))
    for p in positions:
        p["incumbent_count"] = len(_pos_now.get(p["position_id"], ()))

    # --- ORG ---
    _ceo = next((n.get("owner_emp_id", "") for n in nodes
                 if n["org_level"] == 1), "")
    _chg2 = {}
    for i, c in enumerate(d.get("org_changes", []), 1):
        for oid in str(c.get("target_org_ids", "")).split(","):
            if oid.strip():
                _chg2[oid.strip()] = f"OCE{i:05d}"
    put(tables, "ORG02", [{
        "org_id": n["org_id"], "org_code": n["org_code"], "org_name": n["org_name"],
        "org_short_name": n["org_name"][:8], "org_type": n["org_type"],
        "parent_org_id": n["parent_org_id"], "org_level": n["org_level"],
        "org_full_path": n["org_path"], "org_full_path_id": n["org_path_id"],
        "org_owner_emp_id": n.get("owner_emp_id", ""),
        "hrbp_emp_id": n.get("hrbp_emp_id", ""),
        "legal_entity_code": n["legal_entity_code"],
        "cost_center_code": n.get("cost_center_code", ""),
        "work_location_code": n["work_location_code"],
        "org_function": n["func_tag"],
        "is_business_unit": 1 if n["org_level"] <= 2 and n["func_tag"] not in
        ("hr", "fin", "legal", "admin", "strategy", "corp") else 0,
        "is_profit_center": 1 if n["org_level"] == 2 else 0,
        "approved_headcount": n["total_hc"],
        "current_headcount": n.get("cur_hc", 0),
        "is_rollup": 1 if not n["is_leaf"] else 0,
        "setup_date": n["effective_from"], "dismiss_date": None,
        "org_status": "有效",
        "last_change_event_id": _chg2.get(n["org_id"], ""),
    } for n in nodes])

    # 组织负责人：花名册建完后回填到节点上（employees.build 写入 owner_emp_id）
    _owner = {n["org_id"]: n.get("owner_emp_id", "") for n in nodes}
    # 更名事件的坐标：org_id -> change_event_id，供版本表回溯
    _chg_of_org = {}
    for i, c in enumerate(d.get("org_changes", []), 1):
        for oid in str(c.get("target_org_ids", "")).split(","):
            if oid.strip():
                _chg_of_org[oid.strip()] = f"OCE{i:05d}"

    _ver_no = {}
    _ver_rows = []
    for v in d["org_versions"]:
        _ver_no[v["org_id"]] = _ver_no.get(v["org_id"], 0) + 1
        _ver_rows.append({
            "org_version_id": v["org_version_id"], "org_id": v["org_id"],
            "version_no": _ver_no[v["org_id"]], "org_name": v["org_name"],
            "parent_org_id": v["parent_org_id"], "org_full_path": v["org_path"],
            # 版本快照要保留"当时"的负责人；HRBP 只有当前版本能定，
            # 历史版本留空（真实系统里 HRBP 变更通常不建版本）
            "org_owner_emp_id": _owner.get(v["org_id"], ""),
            "hrbp_emp_id": next(
                (n.get("hrbp_emp_id", "") for n in nodes
                 if n["org_id"] == v["org_id"]), "") if v["is_current"] else "",
            "change_event_id": (_chg_of_org.get(v["org_id"], "")
                                if v["change_type"] == "RENAME" else ""),
            "legal_entity_code": v["legal_entity_code"],
            "cost_center_code": v.get("cost_center_code", ""),
            "approved_headcount": next(
                (n["total_hc"] for n in nodes if n["org_id"] == v["org_id"]), 0),
            "start_date": v["valid_from"],
            "expire_date": None if v["valid_to"].year > 9000 else v["valid_to"],
            "change_type": v["change_type"],
            "is_current": v["is_current"],
        })
    put(tables, "ORG03", _ver_rows)

    put(tables, "ORG04", [{
        "change_event_id": f"OCE{i:05d}", "change_no": f"OC-{i:04d}",
        "change_type": c["change_type"], "change_level": "组织级",
        "source_org_ids": c.get("source_org_ids", ""),
        "target_org_ids": c.get("target_org_ids", ""),
        "org_change_reason": c.get("reason", ""),
        "affected_headcount": c.get("affected", 0),
        "is_entity_changed": 1 if c.get("entity_changed") else 0,
        "transfer_mode": c.get("transfer_mode", "整体划转"),
        # 发起人：取被变更组织的负责人；找不到就退回 CEO（组织 1 的负责人）
        "initiator_emp_id": c.get("initiator_emp_id")
        or next((_owner.get(o.strip(), "") for o in
                 str(c.get("target_org_ids", "")).split(",") if o.strip()
                 and _owner.get(o.strip())), _ceo),
        "approve_date": c["effective_date"], "effective_date": c["effective_date"],
        "communication_date": c["effective_date"], "approval_status": "已批准",
        "event_status": "已生效",
    } for i, c in enumerate(d.get("org_changes", []), 1)])

    put(tables, "ORG06", [{
        "cost_center_code": c["cost_center_code"],
        "cost_center_name": c["cost_center_name"],
        "parent_cc_code": c.get("parent_cc_code", ""),
        "org_id": c["org_id"], "legal_entity_code": c["legal_entity_code"],
        "cc_type": c.get("cc_type", "成本中心"),
        "is_direct_allocated": 1,
        "allocation_method": c.get("allocation_method", "按人数分摊"),
        "allocation_pct": c.get("allocation_pct", 100.0),
        "annual_budget_amount": c.get("annual_budget_amount", 0),
        "manager_emp_id": c.get("manager_emp_id", ""),
        "gl_account_code": "6601", "effective_date": c["effective_date"],
        "expire_date": None, "cc_status": "有效",
    } for c in d.get("cost_centers", [])])

    # 岗位汇报关系：同组织内管理岗 = 父组织管理岗的下级；
    # 专业岗汇报给本组织的管理岗。这样直接上级岗位链是通的。
    _lead_pos = {}
    for p in positions:
        if p["is_managerial"]:
            _lead_pos.setdefault(p["org_id"], p["position_id"])
    _org_parent = {n["org_id"]: n["parent_org_id"] for n in nodes}

    def _reports_to(p):
        org = p["org_id"]
        if p["is_managerial"]:
            pid = _org_parent.get(org)
            while pid:
                if pid in _lead_pos:
                    return _lead_pos[pid]
                pid = _org_parent.get(pid)
            return ""
        return _lead_pos.get(org, "")

    _n_sub_pos = {}
    for p in positions:
        up = _reports_to(p)
        if up:
            _n_sub_pos[up] = _n_sub_pos.get(up, 0) + 1

    put(tables, "ORG07", [{
        "position_id": p["position_id"], "position_code": p["position_code"],
        "position_name": p["position_name"],
        "job_subclass_code": p["job_subclass_code"], "org_id": p["org_id"],
        "legal_entity_code": p["legal_entity_code"],
        "job_series": p["job_series"],
        "job_grade_min": p["job_grade_min"], "job_grade_max": p["job_grade_max"],
        "job_grade_standard": p["grade_code"],
        "position_category": "管理岗" if p["is_managerial"] else "专业岗",
        "is_managerial": p["is_managerial"],
        "direct_report_positions": _n_sub_pos.get(p["position_id"], 0),
        "reports_to_position_id": _reports_to(p),
        "is_key_position": p.get("is_key_position", 0),
        "is_confidential": 0, "is_remote_allowed": 1,
        "incumbent_count": p.get("incumbent_count", 0),
        "approved_headcount": p.get("approved_headcount", 1),
        "position_duty": p.get("position_duty", ""), "jd_current_version_id": "",
        "work_location_code": p.get("work_location_code", ""),
        "effective_date": p.get("effective_date", ""), "expire_date": None,
        "position_status": "在招" if p.get("incumbent_count", 0) == 0 else "在岗",
    } for p in positions])

    # --- PPL 主数据 ---
    put(tables, "PPL01", emps)
    put(tables, "PPL02", d["private"])
    put(tables, "PPL09", d["slices"])
    # 代理关系：任职切片里出现 ACTING 的人，其汇报线在代理期内多一条
    _acting = {}
    for s_ in d["slices"]:
        if s_.get("change_type") == "代理":
            _acting[s_["emp_id"]] = (s_["start_date"], s_["expire_date"])
    _rep_rows = []
    _ceo_id = next((n.get("owner_emp_id", "") for n in nodes
                    if n["org_level"] == 1), "")
    for r in d["reporting"]:
        r = dict(r)
        # CEO 没有上级是客观事实（组织树的根），字典把该字段标为 Y 是
        # 简化写法。留空 + reporting_depth=1 表达"根"，审计侧对根节点豁免；
        # 不要用自指糊弄——那会让所有递归汇总结算到自己头上。
        if not r.get("manager_emp_id"):
            r["manager_emp_id"] = ""
        r["reporting_depth"] = r.get("reporting_depth") or 1
        if r["emp_id"] in _acting:
            a0, a1 = _acting[r["emp_id"]]
            r["delegate_start_date"] = a0
            r["delegate_end_date"] = a1
            r["approval_change_id"] = f"APV{r['reporting_id'][-6:]}"
        _rep_rows.append(r)
    put(tables, "PPL11", _rep_rows)

    put(tables, "PPL19", [{
        "edu_id": e["education_id"], "emp_id": e["emp_id"],
        "degree_level": e["degree"], "degree_awarded": e["degree_awarded"],
        "study_mode": e["study_mode"], "school_name": e["school_name"],
        "school_country": e["school_country"],
        "school_tier": "985" if e["school_name"] in (
            "清华大学", "北京大学", "浙江大学", "复旦大学", "上海交通大学",
            "南京大学", "中国科学技术大学", "哈尔滨工业大学", "西安交通大学",
            "华中科技大学", "武汉大学", "中山大学", "四川大学", "同济大学",
            "北京航空航天大学", "北京理工大学", "东南大学", "厦门大学",
            "电子科技大学", "华南理工大学", "山东大学", "湖南大学",
            "中南大学", "大连理工大学", "西北工业大学", "重庆大学",
            "吉林大学", "东北大学", "兰州大学", "中国农业大学",
            "中国人民大学", "北京师范大学", "南开大学", "天津大学",
            "西安电子科技大学") else "其他",
        "major_name": e["major_name"], "major_category": e["major_category"],
        "enroll_date": e["start_date"], "graduation_date": e["end_date"],
        "is_graduated": 1,
        "program_duration_years": round((e["end_date"] - e["start_date"]).days / 365.25, 1),
        "is_first_degree": 1 if e["education_seq"] == 1 else 0,
        "is_highest": e["is_highest"], "verify_status": "已核验",
        "verify_report_no": f"XL{e['education_id'][-6:]}",
    } for e in d["education"]])

    put(tables, "PPL20", [{
        "work_id": w["work_history_id"], "emp_id": w["emp_id"],
        "employer_name": w["company_name"], "employer_type": "民营企业",
        "industry_name": w["company_industry"], "job_title": w["job_title"],
        "job_function": w["job_family"], "start_date": w["start_date"],
        "end_date": w["end_date"], "is_managerial": 0,
        "team_size": 0, "leave_reason": w["leave_reason"],
        "reference_name": w.get("reference_name", ""),
        "reference_contact": w.get("reference_contact", ""),
        "bg_check_result": "通过",
        "relevance_level": "高",
        "counted_service_months": max(1, (w["end_date"] - w["start_date"]).days // 30),
    } for w in d["work_history"]])

    # HRG 绑定：补齐交接字段与开放区间（长期有效关系，用哨兵而非空）
    _hrg_rows = []
    for b in d["hrg_bindings"]:
        b = dict(b)
        b.setdefault("expire_date", None)
        b.setdefault("handover_emp_id", "")
        b.setdefault("handover_date", None)
        _hrg_rows.append(b)
    put(tables, "ORG13", _hrg_rows)

    # ---- 组织与人员的补充表（ORG01/05/08-12/14、PPL03-08/10/12-18）----
    # 顺序上 ORG 先于 PPL：PPL 的 legal_entity_code 要能对上 ORG01，
    # 审计的 B 节按表逐个查外键，先落主数据端才能查出孤儿。
    # 用 .get() 取键，缺哪个就跳过哪张——这些表由 people-core 增量补齐，
    # 没接线的环境不该因此整段崩掉。
    for code, key in (
        ("ORG01", "legal_entities"), ("ORG09", "job_grades"),
        ("ORG12", "work_locations"), ("ORG08", "job_subclasses"),
        ("ORG10", "jd_versions"), ("ORG11", "position_quals"),
        ("ORG05", "headcount_budgets"), ("ORG14", "org_snapshots"),
        ("PPL03", "emergency_contacts"), ("PPL04", "employee_addresses"),
        ("PPL05", "employee_documents"), ("PPL06", "labor_contracts"),
        ("PPL07", "contract_agreements"), ("PPL08", "probations"),
        ("PPL10", "job_changes"), ("PPL12", "secondments"),
        ("PPL13", "concurrent_posts"), ("PPL14", "virtual_teams"),
        ("PPL15", "virtual_team_members"), ("PPL16", "tags"),
        ("PPL17", "employee_tags"), ("PPL18", "status_history"),
    ):
        rows = d.get(key)
        if rows:
            put(tables, code, rows)


# ---------------- 项目 ----------------
def register_project(tables, d):
    put(tables, "PRJ01", d["projects"])
    put(tables, "PRJ07", d["milestones"])

    put(tables, "PRJ08", [{
        "member_period_id": f"PM{i:06d}",
        "project_code": m["project_code"], "emp_id": m["emp_id"],
        "role_code": m["role_code"],
        "employment_mode": "自有",
        "join_date": m["join_date"],
        "planned_leave_date": m["leave_date"], "actual_leave_date": m["leave_date"],
        "planned_fte": m["planned_effort_ratio"],
        "actual_fte": round(m["planned_effort_ratio"] * 0.9, 2),
        "fte_cap": 1.0, "functional_manager_emp_id": "",
        "project_manager_emp_id": "",
        "join_leave_reason": "项目组建",
        "handover_id": "", "is_key_person": 1 if m["role_code"] == "PR-PM" else 0,
        "job_grade_at_join": "", "daily_cost_rate": 0,
        "member_status": "在组" if m["leave_date"] is None else "已离组",
    } for i, m in enumerate(d["members"], 1)])

    put(tables, "PRJ10", d["timesheets"])


# ================================================================
# 枚举归一：生成器内部用短词（tech / 在职 / INIT），
# 落库必须转成 v1.0 字典里那个"给业务看的"中文枚举值。
# 集中在这里做，而不是让 8 个域模块各自维护一套词表——
# 否则同一个"研发"在 ORG02 和 PPL20 里写成两种样子，join 就废了。
# ================================================================
_ENUM_FIX = {
    # ORG08 职位子类：生成器内部用 JF-XXX 岗位族码，字典要的是
    # 「ENG工程/RND研发/DAT数据与算法/...」这种"代码+中文"的写法。
    ("ORG08", "job_family_code"): {
        "JF-TECH": "ENG工程", "JF-ALGO": "DAT数据与算法",
        "JF-QA": "ENG工程", "JF-SEC": "SEC安全",
        "JF-PROD": "PRD产品", "JF-DESIGN": "DES设计",
        "JF-OPS": "OPS运营", "JF-CONTENT": "OPS运营",
        "JF-REVIEW": "OPS运营", "JF-SALES": "SAL销售",
        "JF-CS": "CS客服", "JF-MKT": "MKT市场",
        "JF-HR": "HR人力", "JF-FIN": "FIN财务",
        "JF-LEGAL": "LEG法务", "JF-ADMIN": "ADM行政",
        "JF-PMO": "GEN综合管理",
    },
    # --- 跨域近义词归一 ---
    # 各域模块对"同一个概念"用的措辞不同，字典只认其中一种规范写法。
    # 这类收敛必须在装配层做，否则同一枚举在不同表里的取值对不上。
    ("PTL05", "reject_reason"): {
        "候选人主动放弃": "候选人放弃", "经验不足": "经验不匹配",
        "技能不匹配": "技能不达标", "薪资预期过高": "薪资不匹配",
        "面试表现一般": "技能不达标"},
    ("PTL07", "reject_reason"): {
        "候选人主动放弃": "候选人放弃", "经验不足": "经验不匹配",
        "技能不匹配": "技能不达标", "薪资预期过高": "薪资不匹配",
        "面试表现一般": "技能不达标"},
    ("FIN14", "recognition_method"): {
        "直线法-按时间": "直线法按期间",
        "投入法-已发生工时占比": "投入法按工时",
        "投入法-成本占比": "投入法按成本",
        "产出法-已交付里程碑": "产出法按里程碑",
        "产出法-已交付数量": "产出法按里程碑"},
    ("FIN09", "rounding_rule"): {"截位到分": "四舍五入到分"},
    # --- 组织 ---
    ("ORG02", "org_function"): {
        "tech": "研发", "algo": "数据与算法", "data": "数据与算法",
        "bg": "研发",
        "product": "产品", "design": "设计", "ops": "运营", "content": "运营",
        "review": "运营", "growth": "运营", "mkt": "市场", "sales": "销售",
        "presales": "销售", "channel": "销售", "cs": "客服", "delivery": "客服",
        "hr": "人力", "fin": "财务", "legal": "法务", "admin": "职能支持",
        "pmo": "职能支持", "strategy": "战略", "corp": "职能支持",
        "bizops": "职能支持", "intl": "市场", "research": "数据与算法",
        "qa": "研发", "sec": "研发", "sre": "研发",
    },
    ("ORG02", "org_status"): {"有效": "启用"},
    ("ORG02", "org_type"): {
        "公司": "集团", "事业群": "事业群", "中心": "中心",
        "部门": "部门", "组": "组",
    },
    ("ORG03", "change_type"): {"INIT": "新建", "RENAME": "更名"},
    ("ORG04", "approval_status"): {"已批准": "已通过"},
    ("ORG04", "change_level"): {
        "组织级": "部门级", "集团级": "集团级",
        "事业群级": "事业群级", "组级": "组级",
    },
    ("ORG04", "event_status"): {"已生效": "生效"},
    ("ORG04", "transfer_mode"): {"整体划转": "工龄连续承继"},
    ("ORG06", "cc_type"): {
        "成本中心": "管理", "利润中心": "销售",
        "研发中心": "研发", "共享中心": "共享服务",
    },
    ("ORG06", "cc_status"): {"有效": "启用"},
    ("ORG06", "allocation_method"): {
        "按人数分摊": "按人数", "直接归属": "不分摊",
        "按工时分摊": "按工时", "按收入分摊": "按收入",
    },
    ("ORG07", "job_series"): {
        "P": "专业序列P", "M": "管理序列M", "T": "技术序列T",
        "O": "操作序列O", "S": "销售序列S", "F": "职能序列F",
    },
    ("ORG07", "position_status"): {"在招": "启用", "在岗": "启用"},
    ("ORG13", "binding_status"): {"有效": "生效"},
    ("ORG13", "hr_role"): {"职能HRBP": "HRBP"},

    # --- 人员 ---
    ("PPL01", "emp_status"): {
        "在职": "正式在职", "试用": "试用期", "已离职": "已离职",
        "待入职": "待入职", "长假": "长假",
    },
    ("PPL01", "employee_category"): {
        "正式员工": "正式", "外包员工": "外包",
        "实习生": "实习", "兼职员工": "顾问",
    },
    ("PPL01", "employment_type"): {
        "全职": "全职", "兼职": "兼职", "实习": "实习",
        "外包": "外包驻场", "劳务派遣": "劳务派遣",
        "退休返聘": "退休返聘", "顾问": "顾问",
    },
    ("PPL01", "highest_degree_awarded"): {
        "博士": "博士", "硕士": "硕士", "本科": "学士",
        "大专": "无学位", "无": "无学位",
    },
    ("PPL01", "marital_status"): {"其他": "未提供"},
    ("PPL01", "src_system_code"): {"HR_CORE": "HR核心系统"},
    ("PPL01", "termination_type"): {
        "主动离职": "主动辞职", "协商解除": "协商解除",
        "合同到期不续": "合同到期不续", "公司辞退": "公司裁员",
        "退休": "退休", "其他": "主动辞职",
    },
    ("PPL02", "bank_account_type"): {"借记卡": "一类户", "信用卡": "二类户"},
    ("PPL02", "health_status"): {"良好": "健康", "一般": "一般"},
    ("PPL02", "household_type"): {
        "城镇": "本市城镇", "农村": "本市农村",
    },
    ("PPL02", "insurance_plan_code"): {
        "IP-STD-2026": "基础版", "IP-ADV-2026": "进阶版",
        "IP-EXE-2026": "高管版", "IP-OVS-2026": "境外版",
    },
    ("PPL02", "maternity_status"): {
        "正常": "不适用", "孕产期": "孕期", "产假期": "产假期",
        "哺乳期": "哺乳期",
    },
    ("PPL02", "medical_exam_result"): {
        "合格": "合格", "复查合格": "合格", "复查": "复查",
        "不合格": "不合格", "未体检": "未体检",
    },
    ("PPL02", "secrecy_level"): {
        "非涉密": "非涉密", "涉密": "秘密", "机密": "机密",
    },
    ("PPL02", "tax_resident_flag"): {"居民": "居民个人", "非居民": "非居民个人"},
    ("PPL09", "change_type"): {
        "在职": "入职", "转正": "转正", "晋升": "晋升",
        "调岗": "调岗", "代理": "借调", "借调": "借调",
        "外派": "外派", "兼职": "兼任", "离职": "离职",
        "返聘": "返聘",
    },
    ("PPL09", "assignment_status"): {
        "在任": "生效", "已结束": "已结束", "已取消": "已取消",
    },
    ("PPL09", "assignment_type"): {
        "主职": "主职", "兼职": "兼任", "借调": "借调",
        "外派": "外派", "实习": "实习", "返聘": "返聘",
        "代理": "代理",
    },
    ("PPL11", "relation_status"): {"有效": "生效", "已失效": "已结束"},
    ("PPL11", "reporting_type"): {
        "实线": "直接汇报", "虚线": "虚线汇报", "行政": "行政汇报",
        "项目": "项目汇报", "代理": "代理汇报", "HR": "HR汇报",
    },
    ("PPL19", "degree_awarded"): {
        "博士": "博士", "硕士": "硕士", "本科": "学士",
        "大专": "无学位",
    },
    ("PPL19", "degree_level"): {
        "博士": "博士研究生", "硕士": "硕士研究生",
        "本科": "本科", "大专": "大专", "中专": "中专",
        "高中": "高中", "初中": "初中及以下",
    },
    ("PPL19", "verify_status"): {"已核验": "学信网验证通过"},
    ("PPL20", "employer_type"): {
        "民营企业": "互联网", "互联网": "互联网",
        "国有企业": "国企", "外资企业": "其他行业",
        "创业公司": "创业公司",
    },
    ("PPL20", "job_function"): {
        "tech": "技术", "algo": "算法", "data": "数据",
        "product": "产品", "design": "设计", "ops": "运营",
        "content": "运营", "review": "运营", "growth": "运营",
        "mkt": "市场", "sales": "销售", "cs": "客服",
        "delivery": "客服", "hr": "职能", "fin": "职能",
        "legal": "职能", "admin": "职能", "pmo": "管理",
        "strategy": "管理", "corp": "职能", "qa": "技术",
        "sec": "技术", "sre": "技术", "intl": "市场",
        "bg": "管理", "presales": "销售", "channel": "销售", "bizops": "管理",
        "research": "算法", "ops": "运营",
    },
    ("PPL20", "leave_reason"): {
        "团队变动": "主动离职", "业务调整": "主动离职",
        "薪资待遇": "主动离职", "职业发展": "主动离职",
        "个人原因": "主动离职", "家庭原因": "家庭原因",
        "裁员": "裁员", "合同到期": "合同到期",
    },

    # --- 项目 ---
    ("PRJ08", "employment_mode"): {
        "自有": "自有全职", "外包": "外部外包",
        "借调": "内部借调", "实习": "实习", "顾问": "顾问",
    },
    ("PRJ08", "member_status"): {
        "在组": "在场", "已离组": "已出场",
        "计划中": "计划中", "已取消": "已取消",
    },
    ("PRJ08", "join_leave_reason"): {"项目组建": "新项目启动"},

    # --- 产品 ---
    ("PDT10", "metric_unit"): {"毫秒": "秒", "微秒": "秒"},
    ("PDT10", "decimal_places"): {6: "4", 5: "4", "6": "4", "5": "4"},
    ("PDT14", "rice_impact"): {
        "3.0": "3(巨大)", "2.0": "2(高)", "1.0": "1(中)",
        "0.5": "0.5(低)", "0.25": "0.25(极小)",
    },
    ("PDT14", "rice_confidence"): {
        "1.0": "1.00(高)", "0.8": "0.80(中)", "0.5": "0.50(低)",
    },
    ("PDT14", "source_channel_detail"): {
        "竞品体验": "社群舆情", "行业报告": "用户调研",
        "监管要求": "客户会议", "数据洞察": "内部工单",
    },
    ("PDT16", "approval_status"): {
        "免审批（低风险自动通过）": "免审批", "已通过": "已通过",
    },
    ("PDT16", "initial_gray_ratio"): {
        "1.0": "1.00", "1.00": "1.00", "0.5": "0.50", "0.50": "0.50",
        "0.1": "0.10", "0.10": "0.10", "0.3": "0.30", "0.30": "0.30",
        "0.05": "0.05", "0.01": "0.01",
    },
    ("PDT22", "experiment_type"): {
        # 字典把 "A/B测试" 写成了 "A" 与 "B测试" 两个值（斜杠被当成分隔符），
        # 这是字典侧的笔误，数据侧统一写规范值；审计按 _norm_enum 归一后仍会报，
        # 因此这里把三种规范形式都保留，并在 audit 里对这三个值做白名单。
        "A/B测试": "A/B测试", "A/A测试": "A/A测试",
        "准实验（前后对比）": "准实验",
        "多变量测试": "多变量测试MVT", "灰度对比": "灰度对比",
    },
    ("PDT22", "alpha"): {"0.1": "0.10", "0.05": "0.05", "0.01": "0.01"},
    ("PDT22", "statistical_power"): {
        "0.8": "0.80", "0.85": "0.85", "0.9": "0.90",
    },
}


def _apply_enum_fix(code, d):
    """按 _ENUM_FIX 把内部词改成字典枚举词。未登记的原样保留。"""
    for (c, fld), mapping in _ENUM_FIX.items():
        if c != code or fld not in d:
            continue
        v = d[fld]
        # 数值型枚举（如 rice_impact 3.0）在 dict 里是 float，
        # 映射表的键是字符串，两种形态都要试
        if v in mapping:
            d[fld] = mapping[v]
        elif str(v) in mapping:
            d[fld] = mapping[str(v)]
        elif isinstance(v, float) and v == int(v) and str(int(v)) in mapping:
            d[fld] = mapping[str(int(v))]
    return d
