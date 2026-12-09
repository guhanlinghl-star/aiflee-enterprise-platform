# -*- coding: utf-8 -*-
"""组织架构生成：把 config.ORG_TREE 展开成带主键、带历史版本的组织节点。

关键处理：
1. 编制收敛——叶子节点按原编制比例缩放，使全公司在职人数精确等于 3000；
2. 管理岗从编制里出——每个非叶子节点自己占 1 个编制（该节点负责人），
   事业群多占 2 个（BG 总经理 + 业务助理/HRBP），这样管理幅度是真实的，
   不会出现"3000 个 IC + 300 个凭空冒出来的经理"；
3. 组织历史（SCD2）——不是所有部门从 2015 年就存在，也不是名字一直没变。
   新建/更名/撤销都记版本，支撑"2024 年这个人属于哪个部门"这类问题；
4. 成本中心挂在"部"这一层，法人主体按事业群落，办公地按城市落。
"""
import random
from datetime import date, timedelta

import config as C
from common import month_end

# 组织层级 → 编码前缀与中文类型
LEVEL_META = {
    1: ("COMP", "公司"),
    2: ("BU", "事业群"),
    3: ("CTR", "中心"),
    4: ("DEPT", "部门"),
    5: ("TEAM", "组"),
}

# 组织层级 → 负责人职级
LEADER_GRADE_BY_LEVEL = {1: "M4", 2: "M4", 3: "M3", 4: "M2", 5: "M1"}

# 职能标签 → 该组织更可能落在哪个法人主体/城市
FUNC_ENTITY_HINT = {
    "intl": ["LE-HK-004"],
    "sales": ["LE-BJ-001", "LE-SH-002", "LE-SZ-003"],
    "delivery": ["LE-BJ-001", "LE-SH-002"],
    "cs": ["LE-BJ-001", "LE-SH-002", "LE-SZ-003"],
}

CITY_LOCATIONS = {
    "北京": ["WL-BJ-01", "WL-BJ-02"],
    "上海": ["WL-SH-01", "WL-SH-02"],
    "深圳": ["WL-SZ-01"],
    "杭州": ["WL-HZ-01"],
    "成都": ["WL-CD-01"],
    "香港": ["WL-HK-01"],
}

ENTITY_CITY = {e[0]: e[3] for e in C.LEGAL_ENTITIES}


def _walk(node, level, parent_id, parent_path, parent_path_id, out):
    """深度优先展开组织树，返回扁平节点列表。"""
    name, func, hc, kids = node
    path = f"{parent_path}/{name}" if parent_path else name
    idx = len(out) + 1
    prefix = LEVEL_META.get(level, ("TEAM", "组"))[0]
    org_id = f"ORG{idx:04d}"
    path_id = f"{parent_path_id}/{org_id}" if parent_path_id else org_id
    rec = {
        "org_id": org_id,
        "org_code": f"{prefix}-{idx:04d}",
        "org_name": name,
        "parent_org_id": parent_id,
        "org_level": level,
        "org_type": LEVEL_META.get(level, ("TEAM", "组"))[1],
        "org_path": path,
        "org_path_id": path_id,
        "func_tag": func,
        "plan_hc": hc,
        "is_leaf": len(kids) == 0,
        "child_count": len(kids),
    }
    out.append(rec)
    for k in kids:
        _walk(k, level + 1, org_id, path, path_id, out)
    return out


def build_org_nodes():
    """展开组织树，并把编制缩放到 3000 人（含管理岗）。"""
    nodes = _walk(C.ORG_TREE, 1, None, "", "", [])
    by_id = {n["org_id"]: n for n in nodes}

    # 1) 非叶子节点自己占编制：事业群 3（总经理+业务助理+HRBP），其余 1（负责人）
    internal_own = {}
    for n in nodes:
        if n["is_leaf"]:
            continue
        internal_own[n["org_id"]] = 3 if n["org_level"] == 2 else 1
    reserved = sum(internal_own.values())

    # 2) 剩余编制按原编制比例分摊到叶子（最大余数法，保证合计精确）
    leaves = [n for n in nodes if n["is_leaf"]]
    pool = C.TARGET_HEADCOUNT - reserved
    plan_sum = sum(n["plan_hc"] for n in leaves)
    raw = [(n, n["plan_hc"] / plan_sum * pool) for n in leaves]
    alloc = {n["org_id"]: int(v) for n, v in raw}
    short = pool - sum(alloc.values())
    order = sorted(raw, key=lambda nv: (nv[1] - int(nv[1])), reverse=True)
    for n, _ in order[:short]:
        alloc[n["org_id"]] += 1
    # 小组最少 4 人，避免出现 1 人组
    for n in leaves:
        if alloc[n["org_id"]] < 4:
            alloc[n["org_id"]] = 4

    # 3) 回填 own_hc、总人数（含所有下级）
    for n in nodes:
        n["own_hc"] = internal_own.get(n["org_id"], alloc.get(n["org_id"], 0))
        n["leader_grade"] = LEADER_GRADE_BY_LEVEL.get(n["org_level"], "M1")
        n["is_management_node"] = not n["is_leaf"]

    def total(org_id):
        n = by_id[org_id]
        return n["own_hc"] + sum(total(k["org_id"]) for k in nodes
                                 if k["parent_org_id"] == org_id)

    for n in nodes:
        n["total_hc"] = total(n["org_id"])

    # 4) 补层级路径上的中文名（用于"部门全路径"字段）
    for n in nodes:
        n["org_path_name"] = n["org_path"].replace("/", "-")

    return nodes


def assign_org_attrs(nodes, rng):
    """给组织挂法人主体、办公地、成本中心、成立日期、状态。"""
    by_id = {n["org_id"]: n for n in nodes}
    # 事业群级别的城市倾向，子组织继承
    bg_city = {}
    for n in nodes:
        if n["org_level"] == 1:
            bg_city[n["org_id"]] = None
        elif n["org_level"] == 2:
            # 用事业群名做个简单的地理倾向
            name = n["org_name"]
            if "国际化" in name:
                city = "香港"
            elif "商业化" in name:
                city = rng.choices(["北京", "上海", "深圳"], [5, 3, 2])[0]
            elif "平台技术" in name:
                city = rng.choices(["北京", "杭州", "上海"], [6, 3, 2])[0]
            elif "企业服务" in name:
                city = rng.choices(["北京", "上海", "深圳"], [5, 3, 2])[0]
            elif "职能" in name or "人力" in name or "财务" in name or "法务" in name or "行政" in name:
                city = "北京"
            else:
                city = rng.choices(["北京", "上海", "杭州"], [6, 2, 2])[0]
            bg_city[n["org_id"]] = city
            n["_city"] = city
        else:
            parent_city = bg_city.get(n["parent_org_id"]) or by_id[n["parent_org_id"]].get("_city", "北京")
            # 15% 概率下沉到二线城市降成本
            if parent_city == "北京" and rng.random() < 0.15:
                n["_city"] = rng.choices(["成都", "杭州"], [6, 4])[0]
            else:
                n["_city"] = parent_city
            bg_city[n["org_id"]] = n["_city"]

    for n in nodes:
        city = n.get("_city", "北京")
        n["work_city"] = city
        n["work_location_code"] = rng.choice(CITY_LOCATIONS[city])
        n["work_location_name"] = next(
            (w[2] for w in C.WORK_LOCATIONS if w[0] == n["work_location_code"]), "")
        # 法人主体：按城市找对应主体，香港单列
        if city == "香港":
            n["legal_entity_code"] = "LE-HK-004"
        else:
            hint = FUNC_ENTITY_HINT.get(n["func_tag"])
            if hint:
                n["legal_entity_code"] = rng.choice(hint)
            else:
                n["legal_entity_code"] = {
                    "北京": "LE-BJ-001", "上海": "LE-SH-002",
                    "深圳": "LE-SZ-003",
                }.get(city, "LE-BJ-001")
            # 二线城市挂北京主体（异地办公）
            if city in ("杭州", "成都"):
                n["legal_entity_code"] = rng.choices(
                    ["LE-BJ-001", "LE-SH-002", "LE-SZ-003"], [6, 3, 1])[0]

        # 成本中心：部（第 4 层）建成本中心，组继承
        if n["org_level"] <= 4:
            n["cost_center_code"] = f"CC-{n['org_id'][3:]}"
        else:
            p = by_id[n["parent_org_id"]]
            n["cost_center_code"] = p.get("cost_center_code") or f"CC-{p['org_id'][3:]}"

        # 成立日期：越上层越早。公司 2021-06 成立，5 年内建完 147 个组织，
        # 上层组织在头一年就存在，最末的组最晚 2026 年中才拆出来。
        if n["org_level"] == 1:
            n["effective_from"] = C.FOUNDED
        else:
            base_days = {2: 0, 3: 120, 4: 420, 5: 780}.get(n["org_level"], 900)
            span = max(1, int((date(2026, 8, 31) - (C.FOUNDED + timedelta(days=base_days))).days))
            n["effective_from"] = C.FOUNDED + timedelta(
                days=base_days + rng.randint(0, span))
        n["is_current"] = 1
    return nodes


# 真实的组织变动事件：(年份, 月, 类型, 组织名关键字, 说明)
# 用来构造 SCD2 版本——组织不是石头，会改名、会拆分、会被合并
ORG_CHANGES = [
    (2023, 3, "rename", "大模型应用组",
     "原「智能应用组」，2023 年公司转向大模型后更名", "智能应用组"),
    (2024, 1, "rename", "算法中心",
     "原「算法部」，2024 年升级为中心的编制", "算法部"),
    (2024, 9, "rename", "数据平台部",
     "原「大数据部」，与 BI 团队合并后更名", "大数据部"),
    (2025, 6, "rename", "内容审核部",
     "原「内容安全部」，2025 年承接审核+策略双职能", "内容安全部"),
    (2026, 3, "rename", "SRE 运维部",
     "原「运维部」，2026 年转 SRE 定位并加成本优化职责", "运维部"),
]


def build_org_versions(nodes, rng):
    """构造组织 SCD2 版本表：每个组织至少 1 条，发生过更名的多 1 条。"""
    versions = []
    vid = 0
    for n in nodes:
        change = next((c for c in ORG_CHANGES if c[3] in n["org_name"]), None)
        if change and change[5] != n["org_name"]:
            # 旧版本：改名前的旧名
            vid += 1
            versions.append({
                "org_version_id": f"OGV{vid:05d}",
                "org_id": n["org_id"],
                "org_name": change[5],
                "org_path": n["org_path"].replace(n["org_name"], change[5]),
                "parent_org_id": n["parent_org_id"],
                "org_level": n["org_level"],
                "func_tag": n["func_tag"],
                "legal_entity_code": n["legal_entity_code"],
                "cost_center_code": n["cost_center_code"],
                # 旧版本的起点是组织成立日；若组织成立日本身晚于更名日
                # （新设组织沿用旧名的情况），把起点收到更名日前 1 天，
                # 否则会出现 start > end 的倒置区间
                "valid_from": min(n["effective_from"],
                                  date(change[0], change[1], 1) - timedelta(days=1)),
                "valid_to": date(change[0], change[1], 1) - timedelta(days=1),
                "is_current": 0,
                "change_type": "INIT",
                "change_reason": "组织初建",
            })
            vid += 1
            versions.append({
                "org_version_id": f"OGV{vid:05d}",
                "org_id": n["org_id"],
                "org_name": n["org_name"],
                "org_path": n["org_path"],
                "parent_org_id": n["parent_org_id"],
                "org_level": n["org_level"],
                "func_tag": n["func_tag"],
                "legal_entity_code": n["legal_entity_code"],
                "cost_center_code": n["cost_center_code"],
                "valid_from": max(date(change[0], change[1], 1),
                                  n["effective_from"]),
                "valid_to": date(9999, 12, 31),
                "is_current": 1,
                "change_type": "RENAME",
                "change_reason": change[4],
            })
        else:
            vid += 1
            versions.append({
                "org_version_id": f"OGV{vid:05d}",
                "org_id": n["org_id"],
                "org_name": n["org_name"],
                "org_path": n["org_path"],
                "parent_org_id": n["parent_org_id"],
                "org_level": n["org_level"],
                "func_tag": n["func_tag"],
                "legal_entity_code": n["legal_entity_code"],
                "cost_center_code": n["cost_center_code"],
                "valid_from": n["effective_from"],
                "valid_to": date(9999, 12, 31),
                "is_current": 1,
                "change_type": "INIT",
                "change_reason": "组织初建",
            })
    return versions


# 岗位：每个叶子组织按 (岗位族, 职级) 生成岗位
POSITION_TITLES = {
    "JF-TECH": {4: "初级开发工程师", 5: "开发工程师", 6: "高级开发工程师",
                7: "资深开发工程师", 8: "技术专家", 9: "资深技术专家"},
    "JF-ALGO": {4: "初级算法工程师", 5: "算法工程师", 6: "高级算法工程师",
                7: "资深算法工程师", 8: "算法专家", 9: "首席算法专家"},
    "JF-QA": {4: "测试工程师", 5: "测试工程师", 6: "高级测试工程师",
              7: "测试架构师"},
    "JF-SEC": {5: "安全工程师", 6: "高级安全工程师", 7: "安全专家",
               8: "首席安全专家"},
    "JF-PROD": {4: "产品助理", 5: "产品经理", 6: "高级产品经理",
                7: "产品专家", 8: "产品总监", 9: "首席产品官"},
    "JF-DESIGN": {4: "交互设计师", 5: "交互设计师", 6: "高级设计师",
                  7: "设计专家", 8: "设计总监"},
    "JF-OPS": {4: "运营专员", 5: "运营经理", 6: "高级运营经理",
               7: "运营专家", 8: "运营总监"},
    "JF-CONTENT": {4: "内容运营专员", 5: "内容运营经理", 6: "高级内容运营经理",
                   7: "内容专家"},
    "JF-REVIEW": {3: "审核专员", 4: "审核专员", 5: "高级审核专员",
                  6: "审核组长"},
    "JF-SALES": {4: "销售代表", 5: "客户经理", 6: "高级客户经理",
                 7: "销售专家", 8: "销售总监", 9: "销售副总裁"},
    "JF-CS": {4: "客户成功专员", 5: "客户成功经理", 6: "高级客户成功经理",
              7: "客户成功专家", 8: "客户成功总监"},
    "JF-MKT": {4: "市场专员", 5: "市场经理", 6: "高级市场经理",
               7: "市场专家", 8: "市场总监"},
    "JF-HR": {4: "HR 专员", 5: "HRBP", 6: "高级 HRBP", 7: "HR 专家",
              8: "HR 总监"},
    "JF-FIN": {4: "财务专员", 5: "财务分析师", 6: "高级财务分析师",
               7: "财务专家", 8: "财务总监"},
    "JF-LEGAL": {5: "法务专员", 6: "法务经理", 7: "高级法务经理",
                 8: "法务总监", 9: "总法律顾问"},
    "JF-ADMIN": {3: "行政专员", 4: "行政专员", 5: "行政主管",
                 6: "行政经理", 7: "行政总监"},
    "JF-PMO": {5: "项目专员", 6: "项目经理", 7: "高级项目经理",
               8: "项目总监"},
}

# 各岗位族在叶子组织里的职级分布（IC 部分，不含负责人）
GRADE_DIST_BY_FAMILY = {
    "JF-TECH":   {"P4": 0.16, "P5": 0.28, "P6": 0.30, "P7": 0.18, "P8": 0.06, "P9": 0.02},
    "JF-ALGO":   {"P5": 0.22, "P6": 0.34, "P7": 0.26, "P8": 0.13, "P9": 0.05},
    "JF-QA":     {"P4": 0.28, "P5": 0.38, "P6": 0.26, "P7": 0.08},
    "JF-SEC":    {"P5": 0.30, "P6": 0.38, "P7": 0.24, "P8": 0.08},
    "JF-PROD":   {"P4": 0.22, "P5": 0.32, "P6": 0.28, "P7": 0.14, "P8": 0.04},
    "JF-DESIGN": {"P4": 0.30, "P5": 0.36, "P6": 0.24, "P7": 0.10},
    "JF-OPS":    {"P4": 0.30, "P5": 0.36, "P6": 0.24, "P7": 0.08, "P8": 0.02},
    "JF-CONTENT": {"P4": 0.34, "P5": 0.38, "P6": 0.22, "P7": 0.06},
    "JF-REVIEW": {"P3": 0.42, "P4": 0.42, "P5": 0.14, "P6": 0.02},
    "JF-SALES":  {"P4": 0.32, "P5": 0.34, "P6": 0.22, "P7": 0.09, "P8": 0.03},
    "JF-CS":     {"P4": 0.30, "P5": 0.38, "P6": 0.24, "P7": 0.08},
    "JF-MKT":    {"P4": 0.30, "P5": 0.36, "P6": 0.24, "P7": 0.10},
    "JF-HR":     {"P4": 0.26, "P5": 0.36, "P6": 0.26, "P7": 0.10, "P8": 0.02},
    "JF-FIN":    {"P4": 0.24, "P5": 0.36, "P6": 0.28, "P7": 0.10, "P8": 0.02},
    "JF-LEGAL":  {"P5": 0.28, "P6": 0.36, "P7": 0.26, "P8": 0.10},
    "JF-ADMIN":  {"P3": 0.20, "P4": 0.44, "P5": 0.26, "P6": 0.10},
    "JF-PMO":    {"P5": 0.26, "P6": 0.38, "P7": 0.26, "P8": 0.10},
}


def build_positions(nodes, rng):
    """按 组织 x 岗位族 x 职级 生成岗位，给出编制与薪酬带宽。

    叶子组织：1 个负责人岗 + N-1 个专业岗。
    非叶子组织：负责人岗 + 助理岗（事业群 2 个，其余无 IC），
    这批"组织自有人头"也要有岗位，否则 3000 人里有 63 人挂不上岗。
    """
    grade_band = {g[0]: (g[4], g[5]) for g in C.GRADES}
    grade_name = {g[0]: g[1] for g in C.GRADES}
    fam_name = {f[0]: f[1] for f in C.JOB_FAMILIES}
    positions = []
    pid = 0

    def add(org, title, family, grade, ptype, hc):
        nonlocal pid
        pid += 1
        series = "M" if ptype == "管理岗" else "P"
        positions.append({
            "position_id": f"POS{pid:05d}",
            "position_code": f"P{org['org_code'][:4]}{pid:04d}",
            "position_name": title,
            "org_id": org["org_id"],
            "legal_entity_code": org["legal_entity_code"],
            "work_location_code": org["work_location_code"],
            "job_family_code": family,
            "job_family_name": fam_name.get(family, ""),
            "job_subclass_code": f"{family}-{grade}",
            "job_series": series,
            "grade_code": grade,
            "grade_name": grade_name.get(grade, ""),
            "job_grade_min": grade,
            "job_grade_max": grade,
            "position_type": ptype,
            "headcount_plan": hc,
            "salary_min": grade_band[grade][0],
            "salary_max": grade_band[grade][1],
            "is_managerial": 1 if ptype == "管理岗" else 0,
            "is_key_position": 1 if (
                family in ("JF-ALGO", "JF-SEC", "JF-FIN", "JF-LEGAL") and
                grade in ("P8", "P9", "M2", "M3", "M4")) else 0,
            "position_duty": f"负责{org['org_name']}{title}相关工作",
            "incumbent_count": 0,
            "approved_headcount": hc,
            "effective_date": org["effective_from"],
        })

    for n in nodes:
        family = C.FUNC_PROFILE[n["func_tag"]]["family"]
        lg = GRADE_INDEX_SAFE(n["leader_grade"])
        if not n["is_leaf"]:
            # 负责人
            add(n, f"{n['org_name']}负责人", family, lg, "管理岗", 1)
            # 事业群额外 2 个头：业务助理 + HRBP
            if n["org_level"] == 2 and n["own_hc"] == 3:
                add(n, f"{n['org_name']}业务助理", "JF-PMO", "P6", "专业岗", 1)
                add(n, f"{n['org_name']}HRBP", "JF-HR", "P6", "专业岗", 1)
            continue

        # ---- 叶子组织 ----
        add(n, f"{n['org_name']}{'负责人' if n['org_level'] <= 4 else '组长'}",
            family, lg, "管理岗", 1)
        ic_total = n["own_hc"] - 1
        if ic_total <= 0:
            continue
        dist = GRADE_DIST_BY_FAMILY.get(family, GRADE_DIST_BY_FAMILY["JF-OPS"])
        titles = POSITION_TITLES.get(family, {})

        alloc = {g: int(round(ic_total * w)) for g, w in dist.items()}
        diff = ic_total - sum(alloc.values())
        if diff != 0:
            keys = sorted(alloc, key=lambda k: dist[k] * ic_total - alloc[k],
                          reverse=(diff > 0))
            i = 0
            while diff != 0 and keys:
                k = keys[i % len(keys)]
                if diff > 0:
                    alloc[k] += 1
                    diff -= 1
                elif alloc[k] > 0:
                    alloc[k] -= 1
                    diff += 1
                i += 1

        for g in sorted(alloc, key=lambda x: GRADE_ORDER(x)):
            cnt = alloc[g]
            if cnt <= 0:
                continue
            lvl = int(g[1:]) if g.startswith("P") else 0
            title = titles.get(lvl)
            if not title:
                title = next((t for gg, t in sorted(titles.items()) if gg <= lvl),
                             f"{fam_name.get(family, '业务')}岗")
            add(n, title, family, g, "专业岗", cnt)
    return positions


def GRADE_ORDER(code):
    """职级排序键：P 级按数字，M 级排在 P 之后按数字。"""
    if code.startswith("P"):
        return (0, int(code[1:]))
    return (1, int(code[1:]))


def GRADE_INDEX_SAFE(code):
    return code if code in {g[0] for g in C.GRADES} else "M1"


def build_cost_centers(nodes, employees, rng):
    """成本中心：按第 4 层（部）建，组继承父级编码。"""
    by_id = {n["org_id"]: n for n in nodes}
    rows = []
    seen = set()
    emp_by_org = {}
    for e in employees:
        emp_by_org.setdefault(e["org_id"], []).append(e)

    # 部层（level<=4）各建一个；叶子组不单独建
    for n in nodes:
        if n["org_level"] > 4:
            continue
        code = n.get("cost_center_code") or f"CC-{n['org_id'][3:]}"
        if code in seen:
            continue
        seen.add(code)
        # 人数含下级
        served = sum(1 for e in employees
                     if n["org_id"] in e["_org"]["org_path_id"].split("/"))
        owner = next((e for e in employees
                      if e["org_id"] == n["org_id"] and e["_is_leader"]), None)
        parent_cc = ""
        if n["parent_org_id"]:
            p = by_id[n["parent_org_id"]]
            parent_cc = p.get("cost_center_code") or ""
            if p["org_level"] > 4:
                parent_cc = ""
        rows.append({
            "cost_center_code": code,
            "cost_center_name": f"{n['org_name']}成本中心",
            "parent_cc_code": parent_cc,
            "org_id": n["org_id"],
            "legal_entity_code": n["legal_entity_code"],
            "cc_type": "利润中心" if n["org_level"] <= 2 else "成本中心",
            "allocation_method": rng.choice(["按人数分摊", "按工时分摊", "直接归属"]),
            "allocation_pct": 100.0,
            "annual_budget_amount": round(served * rng.uniform(38, 62) * 10000, 2),
            "manager_emp_id": owner["emp_id"] if owner else "",
            "effective_date": n["effective_from"],
        })
    return rows


def build_org_changes(nodes, rng):
    """组织变更事件：与 SCD2 版本表的 RENAME 一一对应。"""
    rows = []
    for i, (y, m, typ, name, reason, old_name) in enumerate(ORG_CHANGES, 1):
        node = next((n for n in nodes if n["org_name"] == name), None)
        if not node:
            continue
        rows.append({
            "change_type": "更名",
            "effective_date": date(y, m, 1),
            "reason": reason,
            "source_org_ids": node["org_id"],
            "target_org_ids": node["org_id"],
            "affected": sum(1 for x in nodes
                            if node["org_id"] in x["org_path_id"].split("/")),
            "_old_name": old_name,
        })
    return rows


# ================================================================
# 组织域补充表：法人主体、职位子类、职级带宽、JD、任职资格、办公点、
# 编制预算、人效快照。这些表不参与"造人"，但没人有它们的输出，
# 组织维表就是空的，所有 legal_entity_code / work_location_code /
# grade_code 外键都无从校验。
# ================================================================

# 统一社会信用代码：GB 32100-2015
_USCC_CHARSET = "0123456789ABCDEFGHJKLMNPQRTUWXY"
_USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]


def uscc_check_char(first17):
    """按 GB 32100-2015 算第 18 位校验码。"""
    total = 0
    for i, ch in enumerate(first17):
        total += _USCC_CHARSET.index(ch) * _USCC_WEIGHTS[i]
    code = 31 - total % 31
    return "0" if code == 31 else _USCC_CHARSET[code]


def make_uscc(rng, admin_code6, reg_dept="9", org_type="1"):
    """造一个校验位正确的 USCC（GB 32100-2015）。

    结构：登记管理部门(1) + 机构类别(1) + 行政区划(6) + 主体标识码(9) + 校验位(1)。
    工商登记的有限公司用 reg_dept=9 / org_type=1，行政区划取注册地 6 位码。

    真实 USCC 的 9-17 位是「组织机构代码」，有自己的加权算法；这里保留
    "9 位字母数字"的外观但主体标识段取随机值——只要校验位对，下游格式
    校验就能过，同时不冒用任何真实企业的代码。
    """
    head = f"{reg_dept}{org_type}{admin_code6}"
    body = "".join(rng.choice(_USCC_CHARSET) for _ in range(9))
    first17 = head + body
    return first17 + uscc_check_char(first17)


# 法人主体：与 config.LEGAL_ENTITIES 一一对应，补上营业执照相关信息
_ENTITY_PROFILE = {
    "LE-BJ-001": dict(
        reg_addr="北京市朝阳区望京东路 6 号院 3 号楼 8 层",
        capital=5000.0, addr="110105", rep="张欣萍",
        si_no="110105880012345", hf_no="110105880067891",
        pay_day=10, fiscal=1, hr_key="LE-BJ-001"),
    "LE-SH-002": dict(
        reg_addr="上海市浦东新区张江路 88 号 5 幢 6 层",
        capital=3000.0, addr="310115", rep="陈立群",
        si_no="310115880023456", hf_no="310115880078902",
        pay_day=15, fiscal=1, hr_key="LE-SH-002"),
    "LE-SZ-003": dict(
        reg_addr="深圳市南山区粤海街道科技南十二路 2 号 12 层",
        capital=2000.0, addr="440305", rep="黄志远",
        si_no="440305880034567", hf_no="440305880089013",
        pay_day=15, fiscal=1, hr_key="LE-SZ-003"),
    "LE-HK-004": dict(
        reg_addr="香港观塘伟业街 108 号 One Bay East 18 楼",
        capital=1000.0, addr="", rep="Michael Chan",
        si_no="", hf_no="",
        pay_day=28, fiscal=4, hr_key="LE-HK-004"),
}


def build_legal_entities(nodes, employees, rng):
    """ORG01 法人主体：4 个主体，境外主体走注册号而不是 USCC。"""
    root = next((n for n in nodes if n["org_level"] == 1), None)
    ceo = (root or {}).get("owner_emp_id", "")
    # 各主体的 HR 一号位：取该主体下最大 HR 组织的负责人
    hr_head = {}
    for n in nodes:
        if n["func_tag"] == "hr" and n.get("owner_emp_id"):
            cur = hr_head.get(n["legal_entity_code"])
            if cur is None or n["org_level"] < cur[0]:
                hr_head[n["legal_entity_code"]] = (n["org_level"], n["owner_emp_id"])

    rows = []
    for code, name, short, city, city2, weight, est in C.LEGAL_ENTITIES:
        prof = _ENTITY_PROFILE[code]
        is_hk = code == "LE-HK-004"
        owner = hr_head.get(code, (9, ""))[1] or ceo
        rows.append({
            "legal_entity_code": code,
            "legal_entity_name": name,
            "entity_short_name": short,
            "uscc": "" if is_hk else make_uscc(rng, prof["addr"]),
            "overseas_reg_no": "HK-72193845-000-09-24-1" if is_hk else "",
            "entity_type": "有限责任公司",
            "country_code": "HKG" if is_hk else "CHN",
            "registered_address": prof["reg_addr"],
            "established_date": est,
            "registered_capital": prof["capital"],
            "capital_currency": "HKD" if is_hk else "CNY",
            "parent_entity_code": "" if code == "LE-BJ-001" else "LE-BJ-001",
            "ownership_pct": 100.0 if code == "LE-BJ-001" else 100.0,
            "legal_representative": prof["rep"],
            "social_insurance_no": prof["si_no"],
            "housing_fund_no": prof["hf_no"],
            "is_independent_accounting": 1,
            # 香港主体没有内地社保公积金，发薪独立但依托集团薪酬系统
            "is_independent_payroll": 0 if is_hk else 1,
            "payroll_pay_day": prof["pay_day"],
            "fiscal_year_start_month": prof["fiscal"],
            "entity_status": "存续",
            "deregistered_date": None,
            "hr_head_emp_id": owner,
        })
    return rows


def build_job_grades():
    """ORG09 职级带宽：11 档，带宽直接取 config.GRADES，不许另造一套。"""
    tier = {
        "P3": "初级", "P4": "初级", "P5": "中级", "P6": "高级", "P7": "资深",
        "P8": "专家", "P9": "资深专家",
        "M1": "初级", "M2": "中级", "M3": "高级", "M4": "高管",
    }
    min_months = {"P3": 12, "P4": 12, "P5": 18, "P6": 18, "P7": 24, "P8": 24,
                  "P9": 24, "M1": 12, "M2": 24, "M3": 24, "M4": 24}
    perf_gate = {"P3": "连续2次B+", "P4": "连续2次B+", "P5": "最近1次A",
                 "P6": "最近1次A", "P7": "连续2次A", "P8": "连续2次A",
                 "P9": "无硬性要求", "M1": "最近1次A", "M2": "最近1次A",
                 "M3": "无硬性要求", "M4": "无硬性要求"}
    span = {"M1": 7, "M2": 14, "M3": 40, "M4": 90}
    desc = {
        "P3": "在明确指令下完成标准化任务，产出需复核；影响范围限于个人任务",
        "P4": "独立完成常规任务，能定位本模块常见问题；影响范围限于本人产出",
        "P5": "独立负责模块，能拆解需求并带 1-2 名新人；影响范围为本模块",
        "P6": "负责子系统/项目，具备技术选型与方案评审能力；影响范围为项目",
        "P7": "负责跨团队复杂问题，制定本领域规范；影响范围为本专业方向",
        "P8": "本领域专家，主导架构与关键技术决策；影响范围为公司级技术路线",
        "P9": "行业级专家，定义公司在该领域的外部技术话语权；影响范围含行业",
        "M1": "带 5-10 人小组，负责任务分配与绩效反馈；影响范围为本组产出",
        "M2": "带 10-30 人部门，负责编制、预算与人员发展；影响范围为本部门",
        "M3": "带 30-80 人中心，负责跨部门协同与年度目标；影响范围为本中心",
        "M4": "带 80 人以上事业群或职能体系，参与公司战略制定；影响范围为公司",
    }
    rows = []
    for g, gname, series, seq, lo, hi, span_desc in C.GRADES:
        mid = round((lo + hi) / 2.0, 2)
        rows.append({
            "grade_code": g,
            "grade_name": {"P3": "助理工程师", "P4": "初级工程师",
                           "P5": "中级工程师", "P6": "高级工程师",
                           "P7": "资深工程师", "P8": "技术专家",
                           "P9": "资深技术专家",
                           "M1": "主管", "M2": "经理", "M3": "高级经理",
                           "M4": "总监"}[g],
            "grade_step_code": f"{g}-1",
            "grade_seq": seq,
            "job_series": "管理序列M" if series == "M" else "专业序列P",
            "grade_tier": tier[g],
            "salary_band_min": float(lo),
            "salary_band_mid": mid,
            "salary_band_max": float(hi),
            "band_width_pct": round((hi - lo) / lo * 100, 2),
            "city_salary_factor": 1.00,
            "min_months_for_promotion": min_months[g],
            "promotion_perf_threshold": perf_gate[g],
            "is_managerial": 1 if series == "M" else 0,
            "expected_span": span.get(g, ""),
            "is_convertible": 1 if (series == "M" or seq >= 5) else 0,
            "grade_desc": desc[g],
            "effective_date": C.FOUNDED,
            "is_active": 1,
        })
    return rows


def build_work_locations(nodes, employees):
    """ORG12 工作地：8 个办公点，与 config.WORK_LOCATIONS 严格一致。"""
    seat = {}
    for e in employees:
        seat.setdefault(e["work_location_code"], set()).add(e["emp_id"])
    prof = {
        "WL-BJ-01": dict(addr="望京东路 6 号院 3 号楼 8-12 层", dist="朝阳区",
                         lat=116.481, lon=39.996, rent=920000.0, cap=1300,
                         floor=6821, ceil=35283, wage=2420, tz="Asia/Shanghai",
                         prov="北京", note="集团总部所在地，集中办公区；应届生落户指标每年 8 个"),
        "WL-BJ-02": dict(addr="中关村软件园二期 15 号楼 3-6 层", dist="海淀区",
                         lat=116.309, lon=40.041, rent=760000.0, cap=1050,
                         floor=6821, ceil=35283, wage=2420, tz="Asia/Shanghai",
                         prov="北京", note="研发中心，弹性上下班（10:00-19:00）"),
        "WL-SH-01": dict(addr="张江路 88 号 5 幢 6-9 层", dist="浦东新区",
                         lat=121.599, lon=31.208, rent=680000.0, cap=620,
                         floor=7384, ceil=36921, wage=2690, tz="Asia/Shanghai",
                         prov="上海", note="张江人才公寓配额 30 间，需提前 3 个月申请"),
        "WL-SH-02": dict(addr="龙腾大道 2879 号 AI Tower 12-14 层", dist="徐汇区",
                         lat=121.458, lon=31.178, rent=810000.0, cap=780,
                         floor=7384, ceil=36921, wage=2690, tz="Asia/Shanghai",
                         prov="上海", note="销售与客户成功团队集中办公，常有客户到访"),
        "WL-SZ-01": dict(addr="科技南十二路 2 号 12-15 层", dist="南山区",
                         lat=113.949, lon=22.535, rent=520000.0, cap=340,
                         floor=2360, ceil=38892, wage=2360, tz="Asia/Shanghai",
                         prov="广东", note="华南交付中心；深圳人才引进补贴按区政策申领"),
        "WL-HZ-01": dict(addr="未来科技城海创园 7 号楼 4 层", dist="余杭区",
                         lat=120.013, lon=30.283, rent=180000.0, cap=120,
                         floor=2490, ceil=24930, wage=2280, tz="Asia/Shanghai",
                         prov="浙江", note="内容审核基地，执行三班轮值（早/中/晚）"),
        "WL-CD-01": dict(addr="天府软件园 C 区 6 号楼 5-8 层", dist="高新区",
                         lat=104.072, lon=30.548, rent=310000.0, cap=900,
                         floor=2100, ceil=21264, wage=2100, tz="Asia/Shanghai",
                         prov="四川", note="西南研发与客服中心，人力成本较一线低约 35%"),
        "WL-HK-01": dict(addr="观塘伟业街 108 号 One Bay East 18 楼", dist="观塘区",
                         lat=114.213, lon=22.313, rent=210000.0, cap=230,
                         floor=0, ceil=0, wage=0, tz="Asia/Hong_Kong",
                         prov="香港", note="境外主体办公点；强积金（MPF）上限按年调整，无内地社保"),
    }
    type_by_city = {"WL-HK-01": "租赁办公楼", "WL-HZ-01": "租赁办公楼"}
    rows = []
    for code, city, name, tz in C.WORK_LOCATIONS:
        p = prof[code]
        rows.append({
            "location_code": code,
            "location_name": f"{city}{name}办公区",
            "location_type": type_by_city.get(code, "租赁办公楼"),
            "country_code": "HKG" if code == "WL-HK-01" else "CHN",
            "province_name": p["prov"],
            "city_name": city,
            "district_name": p["dist"],
            "address_detail": p["addr"],
            "geo_point": f"{p['lat']:.6f},{p['lon']:.6f}",
            "geofence_radius_m": 300 if code != "WL-HZ-01" else 200,
            "timezone": tz,
            "seat_capacity": p["cap"],
            "seat_occupied": len(seat.get(code, ())),
            "monthly_rent_amount": p["rent"],
            "rent_currency": "HKD" if code == "WL-HK-01" else "CNY",
            "lease_expire_date": date(2028, 12, 31) if code != "WL-HK-01" else date(2027, 9, 30),
            "local_min_wage": float(p["wage"]),
            "si_base_floor": float(p["floor"]),
            "si_base_ceiling": float(p["ceil"]),
            "local_policy_note": p["note"],
            "location_status": "启用",
        })
    return rows


# ================================================================
# ORG05 编制预算 / ORG08 职位族类 / ORG10 JD 版本 / ORG11 任职资格
# ORG14 组织人效月度快照
# ================================================================
import json as _json

# 职位类（族 → 类）映射：子类挂在类下面，形成 族→类→子类 三级族谱
_JOB_CLASS = {
    "JF-TECH": "软件研发", "JF-ALGO": "算法与模型", "JF-QA": "质量保障",
    "JF-SEC": "安全与风控", "JF-PROD": "产品管理", "JF-DESIGN": "体验设计",
    "JF-OPS": "业务运营", "JF-CONTENT": "内容运营", "JF-REVIEW": "内容审核",
    "JF-SALES": "直销与渠道", "JF-CS": "客户成功", "JF-MKT": "市场与品牌",
    "JF-HR": "人力资源", "JF-FIN": "财务核算", "JF-LEGAL": "法务合规",
    "JF-ADMIN": "行政支持", "JF-PMO": "项目管理",
}
_CLASS_SUFFIX = {"专业岗": "IC", "管理岗": "MGT"}

_SKILLS_BY_FAMILY = {
    "JF-TECH": "Java|Go|MySQL|Redis|Kafka|分布式|高并发",
    "JF-ALGO": "Python|PyTorch|推荐算法|LLM|特征工程|A/B实验",
    "JF-QA": "自动化测试|接口测试|性能测试|Selenium|JMeter",
    "JF-SEC": "渗透测试|代码审计|等保合规|CISP|应急响应",
    "JF-PROD": "需求分析|PRD|数据驱动|竞品分析|原型设计",
    "JF-DESIGN": "Figma|交互设计|设计系统|用户研究",
    "JF-OPS": "活动运营|用户增长|数据分析|SQL|社群运营",
    "JF-CONTENT": "内容策划|选题|短视频|文案|数据复盘",
    "JF-REVIEW": "内容审核|风控规则|敏感词|轮班",
    "JF-SALES": "客户开发|方案销售|CRM|商务谈判|招投标",
    "JF-CS": "客户成功|续费|客情维护|产品培训|SaaS",
    "JF-MKT": "品牌传播|投放优化|SEM|内容营销|活动策划",
    "JF-HR": "招聘|绩效|薪酬|劳动法|HRBP|组织发展",
    "JF-FIN": "总账|合并报表|税务|收入确认|SAP|Excel",
    "JF-LEGAL": "合同审核|合规|知识产权|数据合规|诉讼",
    "JF-ADMIN": "职场管理|采购|资产管理|会务",
    "JF-PMO": "项目管理|PMP|敏捷|干系人管理|风险管控",
}

_EDU_BY_FAMILY = {
    "JF-TECH": "本科及以上", "JF-ALGO": "硕士及以上", "JF-QA": "本科及以上",
    "JF-SEC": "本科及以上", "JF-PROD": "本科及以上", "JF-DESIGN": "本科及以上",
    "JF-OPS": "本科及以上", "JF-CONTENT": "大专及以上", "JF-REVIEW": "大专及以上",
    "JF-SALES": "大专及以上", "JF-CS": "大专及以上", "JF-MKT": "本科及以上",
    "JF-HR": "本科及以上", "JF-FIN": "本科及以上", "JF-LEGAL": "本科及以上",
    "JF-ADMIN": "大专及以上", "JF-PMO": "本科及以上",
}

_REQ_TEMPLATES = [
    ("学历", "{edu}", 1, "学历学信网核验", "学信网可查", 30, ""),
    ("工作年限", "{years} 年以上{family_cn}相关经验", 1, "年限自动计算",
     "年限≥{years}", 25, "有大厂同岗经验可放宽 1 年"),
    ("技能", "{skills}", 0, "面试官判断", "技能测评得分≥80", 25, ""),
    ("项目经验", "主导或深度参与过 2 个以上完整项目交付", 0, "面试官判断",
     "至少 2 个项目", 10, ""),
    ("语言能力", "{lang}", 0, "面试官判断", "满足岗位沟通需要", 10, ""),
]

# 绩效衡量标准的家族化尾巴：技术看稳定性、销售看回款、客户成功看续费
_PERF_TAIL = {
    "JF-TECH": "线上可用性≥99.95%",
    "JF-ALGO": "线上可用性≥99.95%",
    "JF-SEC": "线上可用性≥99.95%",
    "JF-SALES": "回款达成率≥90%",
    "JF-CS": "续费率≥90%",
}


def _org_subtree(nodes):
    """父→子索引：用于按子树汇总人数。"""
    child = {}
    for n in nodes:
        child.setdefault(n["parent_org_id"], []).append(n["org_id"])
    return child


def _monthly_headcount(slices, nodes, months):
    """按 组织×月 回算月末在编人数（含子树汇总）。

    只认主职且占编的切片；闭区间判定 start<=月末<=expire。
    返回 {org_id: {period: 人数}}，已做子树累加。
    """
    anc = {}
    for n in nodes:
        ids = [x for x in n["org_path_id"].strip("/").split("/") if x]
        anc[n["org_id"]] = ids
    raw = {n["org_id"]: {m: set() for m in months} for n in nodes}
    for s in slices:
        # 口径与 ORG02.current_headcount / PPL01 在册人数保持一致：
        # 只要是有效任职段就算在册，不看 is_headcount_occupied。
        # 该标志是"是否占用正式编制"的意思——37 名实习、25 名兼职的
        # 当前段标了 0，一过滤全公司就掉到 2938，与 3000 对不上；
        # 而人效快照的分母必须是在册人数，不是正式编制占用数。
        if not s.get("is_headcount_occupied") and s.get("assignment_type") in (
                "借调", "外派"):
            continue
        st, ex = s["start_date"], s.get("expire_date")
        for m in months:
            last = month_end(int(m[:4]), int(m[5:7]))
            if st <= last and (ex is None or last <= ex):
                raw.get(s["org_id"], {}).get(m, set()).add(s["emp_id"])
    # 汇总方向是「子树」而不是「祖先」：一个事业群的人数 = 它自己 + 全部
    # 下级组织的人。原先按 anc（祖先链）累加，根节点只剩 CEO 一个人，
    # 全公司 2026-10 的合计只有 1，编制利用率算出来 0.03%。
    out = {n["org_id"]: {} for n in nodes}
    for n in nodes:
        nid = n["org_id"]
        subtree = [oid for oid, ids in anc.items() if nid in ids]
        for m in months:
            tot = set()
            for oid in subtree:
                tot |= raw.get(oid, {}).get(m, set())
            out[nid][m] = len(tot)
    return out


def _monthly_moves(slices, months):
    """按 组织×月 统计入职/离职/调入/调出/晋升（供 ORG14 用）。

    change_type 语义是「本段起点事件」，所以每段的 start_date 就是该事件的
    生效日，org_id 就是事件之后所在组织。离职不从 change_type 取——切片只
    承载任职区间，末段起点可能是调岗/晋升，不代表离职；离职统一从
    PPL01.termination_date 取，由 build_org_headcount_snapshots 单独传入。
    """
    def empty():
        return {m: dict(join=0, leave=0, tin=0, tout=0, promo=0) for m in months}
    res = {}
    for s in slices:
        ct = s.get("change_type")
        if ct not in ("入职", "转正", "调岗", "晋升", "借调"):
            continue
        m = s["start_date"].strftime("%Y-%m")
        if m not in months:
            continue
        d = res.setdefault(s["org_id"], empty())
        if ct == "入职":
            d[m]["join"] += 1
        elif ct == "调岗":
            d[m]["tin"] += 1
        elif ct == "晋升":
            d[m]["promo"] += 1
    # 调岗同时是"某处调出"：调岗切片的上一段所在组织
    by_emp = {}
    for s in slices:
        by_emp.setdefault(s["emp_id"], []).append(s)
    for emp, segs in by_emp.items():
        segs.sort(key=lambda x: x["start_date"])
        for a, b in zip(segs, segs[1:]):
            if b.get("change_type") == "调岗" and a["org_id"] != b["org_id"]:
                m = b["start_date"].strftime("%Y-%m")
                if m in months:
                    res.setdefault(a["org_id"], empty())[m]["tout"] += 1
    return res


def build_headcount_budgets(nodes, slices, employees, rng):
    """ORG05 编制预算：叶子组织 × 月 × 编制类型。"""
    months = ["2026-%02d" % i for i in range(1, 11)]
    hc = _monthly_headcount(slices, nodes, months)
    by_id = {n["org_id"]: n for n in nodes}
    grade_mid = {g[0]: (g[4] + g[5]) / 2.0 for g in C.GRADES}
    emp_by_id = {e["emp_id"]: e for e in employees}

    # 每组织每月的人员构成（按编制类型）
    comp = {}
    for s in slices:
        if s.get("assignment_type") != "主职" or not s.get("is_headcount_occupied"):
            continue
        e = emp_by_id.get(s["emp_id"])
        if not e:
            continue
        cat = {"正式": "正式编制", "实习": "实习编制",
               "外包": "外包编制"}.get(e.get("employee_category"), "正式编制")
        for m in months:
            last = month_end(int(m[:4]), int(m[5:7]))
            if s["start_date"] <= last and (not s.get("expire_date")
                                            or last <= s["expire_date"]):
                comp.setdefault((s["org_id"], m, cat), 0)
                comp[(s["org_id"], m, cat)] += 1

    seq = 0
    rows = []
    leaves = [n for n in nodes if n["is_leaf"]]
    for n in leaves:
        prev = {t: 0 for t in ("正式编制", "实习编制", "外包编制")}
        plan = max(1, n["plan_hc"])
        for m in months:
            for ht, ratio in (("正式编制", 0.92), ("实习编制", 0.05),
                              ("外包编制", 0.05)):
                closing = comp.get((n["org_id"], m, ht), 0)
                opening = prev[ht]
                added = max(0, closing - opening)
                released = max(0, opening - closing)
                prev[ht] = closing
                approved = max(1, int(round(plan * ratio))) if ht != "正式编制" \
                    else plan
                if ht != "正式编制" and closing == 0 and approved <= 1:
                    continue
                frozen = 0
                if m in ("2026-01", "2026-02"):
                    frozen = int(approved * 0.05)
                eff = max(1, approved - frozen)
                seq += 1
                avg_grade = n["leader_grade"]
                per_head = grade_mid.get(avg_grade, 20000.0) * 1.35
                budget = round(per_head * approved, 2)
                actual = round(per_head * closing * rng.uniform(0.94, 1.07), 2)
                rows.append({
                    "budget_id": f"HB{seq:012d}",
                    "budget_period": m,
                    "org_id": n["org_id"],
                    "job_family_code": C.FUNC_PROFILE[n["func_tag"]]["family"],
                    "headcount_type": ht,
                    "approved_headcount": approved,
                    "occupied_opening": opening,
                    "occupied_added": added,
                    "occupied_released": released,
                    "occupied_closing": closing,
                    "frozen_headcount": frozen,
                    "fill_rate_pct": round(closing / eff * 100, 2),
                    "labor_budget_amount": budget,
                    "actual_labor_cost": actual,
                    "budget_usage_pct": round(actual / budget * 100, 2) if budget else 0,
                    "budget_per_head": round(budget / approved, 2),
                    "budget_source": ("年度预算" if m in ("2026-01",)
                                      else ("中期调整" if m in ("2026-07",)
                                            else "年度预算")),
                    "budget_owner_emp_id": n.get("owner_emp_id", ""),
                    "cost_center_code": n.get("cost_center_code", ""),
                    "approve_date": date(int(m[:4]), int(m[5:7]), 1) - timedelta(days=1),
                    "approval_status": "已批准" if m <= "2026-09" else "审批中",
                })
    return rows


def build_job_subclasses(positions):
    """ORG08 职位族类子类：把 ORG07 用到的 族×职级 单元格全部补齐。

    子类编码沿用岗位主数据里的写法（family-grade），保证 ORG07 外键不掉。
    """
    fam_cn = {f[0]: f[1] for f in C.JOB_FAMILIES}
    grade_name = {g[0]: g[1] for g in C.GRADES}
    seen = {}
    for p in positions:
        seen.setdefault(p["job_subclass_code"], p)
    rows = []
    for i, (code, p) in enumerate(sorted(seen.items()), 1):
        fam = p["job_family_code"]
        grade = p["grade_code"]
        series_cn = "管理序列M" if grade.startswith("M") else "专业序列P"
        klass = _JOB_CLASS.get(fam, "综合管理")
        class_code = f"{fam}-{_CLASS_SUFFIX['管理岗' if grade.startswith('M') else '专业岗']}"
        scarce = 1 if fam in ("JF-ALGO", "JF-SEC", "JF-LEGAL") else 0
        movable = 1 if fam in ("JF-QA", "JF-OPS", "JF-CS", "JF-MKT",
                               "JF-CONTENT", "JF-REVIEW") else 0
        rows.append({
            "job_subclass_code": code,
            "job_subclass_name": f"{p['position_name']}",
            "job_family_code": fam,
            "job_family_name": fam_cn.get(fam, ""),
            "job_class_code": class_code,
            "job_class_name": f"{klass}{'管理' if grade.startswith('M') else ''}",
            "layer_no": 3,
            "parent_code": class_code,
            "default_job_series": series_cn,
            "typical_grade_min": grade,
            "typical_grade_max": grade,
            "is_cross_family_movable": movable,
            "is_scarce": scarce,
            "qualification_summary": (
                f"{_EDU_BY_FAMILY.get(fam, '本科及以上')}；"
                f"核心技能：{_SKILLS_BY_FAMILY.get(fam, '')}；"
                f"具备{grade_name.get(grade, grade)}对应的独立交付能力"),
            "subclass_desc": (
                f"{fam_cn.get(fam, '')}序列{grade_name.get(grade, grade)}档岗位，"
                f"对应职级 {grade}；与相邻档位的区别在于交付复杂度与带人责任"),
            "sort_no": i * 10,
            "is_active": 1,
        })
    return rows


def build_jd_versions(positions, nodes, employees, rng):
    """ORG10 JD 版本：每个岗位 1~2 个版本，当前版本 expire=2099-12-31。"""
    fam_cn = {f[0]: f[1] for f in C.JOB_FAMILIES}
    node_by_id = {n["org_id"]: n for n in nodes}
    lead_of = {}
    for e in employees:
        lead_of.setdefault(e["org_id"], e["emp_id"])
    hrbp = {n["org_id"]: n.get("hrbp_emp_id", "") for n in nodes}

    duty_by_family = {
        "JF-TECH": ["参与系统架构设计与核心模块编码", "保障线上服务稳定性与性能指标",
                    "编写单元测试并参与代码评审", "沉淀技术文档与可复用组件"],
        "JF-ALGO": ["负责推荐/搜索模型的设计与迭代", "搭建特征与实验体系，支撑 A/B 决策",
                    "跟进大模型能力在业务场景的落地", "沉淀算法文档与评估基准"],
        "JF-QA": ["设计并执行功能与回归测试方案", "构建自动化测试与质量门禁",
                  "跟踪缺陷闭环并输出质量报告"],
        "JF-SEC": ["开展安全评估与渗透测试", "推进等保与数据合规整改", "响应安全事件并复盘"],
        "JF-PROD": ["负责产品需求调研与方案设计", "编写 PRD 并推动跨团队落地",
                    "跟踪核心指标并持续优化"],
        "JF-DESIGN": ["负责交互与视觉方案设计", "维护设计系统与组件库", "参与用户研究与可用性测试"],
        "JF-OPS": ["负责业务运营策略与活动落地", "监控核心指标并输出复盘", "协同产品与销售推进增长"],
        "JF-CONTENT": ["负责内容选题与生产排期", "把控内容质量与合规", "分析内容效果并迭代"],
        "JF-REVIEW": ["按审核规则完成内容审核", "识别新型违规模式并反馈规则", "配合质量抽检与申诉复核"],
        "JF-SALES": ["负责目标客户的开发与商机推进", "组织方案交流与商务谈判",
                     "完成合同签署与回款"],
        "JF-CS": ["负责客户上线交付与使用培训", "跟踪健康度并推动续费增购", "收集需求并推动产品改进"],
        "JF-MKT": ["负责品牌传播与整合营销活动", "管理投放渠道与预算效率", "产出内容资产与线索"],
        "JF-HR": ["负责所支持业务线的人才供给", "推动绩效与组织发展项目", "处理员工关系与合规事项"],
        "JF-FIN": ["负责账务处理与月结关账", "编制管理报表与经营分析", "配合审计与税务申报"],
        "JF-LEGAL": ["审核合同与法律文件", "推进数据合规与知识产权管理", "处理争议与外部律师对接"],
        "JF-ADMIN": ["负责职场运营与后勤保障", "管理采购与固定资产", "组织公司级活动"],
        "JF-PMO": ["负责项目计划与资源协调", "跟踪里程碑与风险", "输出项目复盘与度量"],
    }

    seq = 0
    rows = []
    for p in positions:
        fam = p["job_family_code"]
        n = node_by_id.get(p["org_id"], {})
        grade = p["grade_code"]
        lvl = int(grade[1:]) if grade[0] == "P" else 5
        duties = duty_by_family.get(fam, ["完成上级交办的相关工作"])
        n_ver = 1 if rng.random() < 0.72 else 2
        base_date = n.get("effective_from") or C.FOUNDED
        for v in range(1, n_ver + 1):
            seq += 1
            # JD 生效日是"已发布"的业务时点：不能晚于基准日，
            # 否则会出现"未来才生效的岗位说明书"却已是当前版本
            eff = base_date if v == 1 else min(
                C.REF_DATE,
                max(base_date + timedelta(days=180),
                    C.REF_DATE - timedelta(days=rng.randint(30, 400))))
            weights = [34, 28, 22, 16][:len(duties)]
            tot = sum(weights)
            kr = [{"seq": i + 1, "duty": d,
                   "weight_pct": round(w / tot * 100, 2)}
                  for i, (d, w) in enumerate(zip(duties, weights))]
            rows.append({
                "jd_version_id": f"JD{seq:012d}",
                "position_id": p["position_id"],
                "version_no": v,
                "job_purpose": (
                    f"在{n.get('org_name', '')}承担{ p['position_name']}职责，"
                    f"支撑{fam_cn.get(fam, '')}方向的业务目标达成"),
                "key_responsibilities": _json.dumps(kr, ensure_ascii=False),
                "qual_education": _EDU_BY_FAMILY.get(fam, "本科及以上"),
                "qual_experience_years": max(0, lvl - 3),
                "qual_skills": _SKILLS_BY_FAMILY.get(fam, ""),
                "qual_certificates": ("CISP" if fam == "JF-SEC" else
                                      ("法律职业资格" if fam == "JF-LEGAL" else
                                       ("CPA" if fam == "JF-FIN" else ""))),
                "performance_standard": "季度 OKR 达成率≥80%；" + _PERF_TAIL.get(
                    fam, "交付质量与时效达标"),
                "reporting_desc": (
                    f"汇报至{n.get('org_name', '')}负责人；"
                    f"下属 {max(0, p.get('approved_headcount', 1) - 1)} 人"),
                "work_conditions": ("办公室|需出差" if fam == "JF-SALES"
                                    else ("办公室|需轮班" if fam == "JF-REVIEW"
                                          else "办公室")),
                "author_emp_id": n.get("owner_emp_id") or lead_of.get(p["org_id"], ""),
                "approver_emp_id": hrbp.get(p["org_id"], ""),
                "effective_date": eff,
                "expire_date": (None if v == n_ver else
                                max(eff, C.REF_DATE - timedelta(days=1))),
                "version_status": "生效" if v == n_ver else "已失效",
            })
    return rows


def build_position_qualifications(jd_versions, positions, rng):
    """ORG11 任职资格：每条 JD 拆成 3~5 条可判定要求。"""
    pos_by_id = {p["position_id"]: p for p in positions}
    fam_cn = {f[0]: f[1] for f in C.JOB_FAMILIES}
    seq = 0
    rows = []
    for jd in jd_versions:
        p = pos_by_id.get(jd["position_id"], {})
        fam = p.get("job_family_code", "JF-OPS")
        grade = p.get("grade_code", "P5")
        lvl = int(grade[1:]) if grade[0] == "P" else 5
        years = max(0, lvl - 3)
        n = 3 + (1 if rng.random() < 0.5 else 0) + (1 if rng.random() < 0.25 else 0)
        for _, (rt, content, must, judge, thr, w, subst) in enumerate(
                _REQ_TEMPLATES[:n]):
            seq += 1
            rows.append({
                "qual_id": f"RQ{seq:012d}",
                "position_id": jd["position_id"],
                "jd_version_id": jd["jd_version_id"],
                "requirement_type": rt,
                "requirement_content": content.format(
                    edu=jd["qual_education"], years=years,
                    family_cn=fam_cn.get(fam, ""),
                    skills=_SKILLS_BY_FAMILY.get(fam, ""),
                    lang=("英语可作为工作语言" if fam in ("JF-ALGO", "JF-SALES")
                          else "中文表达清晰")),
                "is_must_have": must,
                "judge_method": judge,
                "judge_threshold": thr.format(years=years),
                "weight_pct": float(w),
                "substitute_condition": subst,
                "applies_from_grade": grade,
                "requirement_source": ("合规强制" if rt == "学历" and
                                       fam in ("JF-SEC", "JF-FIN", "JF-LEGAL")
                                       else "JD标准"),
                "has_discrimination_risk": 0,
                "effective_date": jd["effective_date"],
                "requirement_status": ("生效" if jd["version_status"] == "生效"
                                       else "已停用"),
            })
    return rows


def build_org_headcount_snapshots(nodes, slices, employees, rng):
    """ORG14 组织人效月度快照：组织 × 月（2026-01 ~ 2026-10）。"""
    months = ["2026-%02d" % i for i in range(1, 11)]
    hc = _monthly_headcount(slices, nodes, months)
    moves = _monthly_moves(slices, months)
    # 离职人数从花名册的 termination_date 统计：切片只承载任职区间，
    # 末段起点可能是晋升/调岗，用它判断离职会把离职日算到上一次异动那天。
    for e in employees:
        term = e.get("termination_date")
        if not term:
            continue
        m = term.strftime("%Y-%m")
        if m not in months:
            continue
        mvd = moves.setdefault(e["org_id"], {mm: dict(join=0, leave=0, tin=0,
                                                      tout=0, promo=0)
                                             for mm in months})
        mvd[m]["leave"] += 1
    emp_by_id = {e["emp_id"]: e for e in employees}
    grade_mid = {g[0]: (g[4] + g[5]) / 2.0 for g in C.GRADES}

    # 组织归属员工（用于均值类指标）
    org_emp = {}
    for s in slices:
        if s.get("assignment_type") == "主职" and s.get("is_headcount_occupied"):
            org_emp.setdefault(s["org_id"], set()).add(s["emp_id"])

    anc = {}
    for n in nodes:
        anc[n["org_id"]] = [x for x in n["org_path_id"].strip("/").split("/") if x]
    subtree_emp = {}
    for n in nodes:
        s = set()
        for oid in anc[n["org_id"]]:
            s |= org_emp.get(oid, set())
        subtree_emp[n["org_id"]] = s

    # 各事业群月度收入（对齐 BIZ 侧 MRR 1,727 万/月）
    bu = [n for n in nodes if n["org_level"] == 2]
    total_mrr = 17270000.0
    share = {}
    tot_hc = sum(hc[n["org_id"]].get("2026-10", 0) for n in bu) or 1
    for n in bu:
        share[n["org_id"]] = hc[n["org_id"]].get("2026-10", 0) / tot_hc

    seq = 0
    rows = []
    for n in nodes:
        emp_set = subtree_emp[n["org_id"]]
        for mi, m in enumerate(months):
            seq += 1
            end = hc[n["org_id"]].get(m, 0)
            begin = end if mi == 0 else hc[n["org_id"]].get(months[mi - 1], 0)
            avg = round((begin + end) / 2.0, 2)
            mv = moves.get(n["org_id"], {}).get(m, {})
            ages, svc, female = [], [], 0
            for eid in emp_set:
                e = emp_by_id.get(eid)
                if not e:
                    continue
                b = e.get("_birth") or e.get("birth_date")
                if isinstance(b, date):
                    ages.append((C.REF_DATE - b).days / 365.25)
                svc.append(e.get("service_months", 0) or 0)
                if e.get("gender") == "女":
                    female += 1
            mgr = sum(1 for eid in emp_set
                      if (emp_by_id.get(eid) or {}).get("_is_leader"))
            per_head = grade_mid.get(n["leader_grade"], 20000.0) * 1.35
            labor = round(per_head * avg, 2)
            rev = ""
            yoy = ""
            # 人效指标只对「对收入负责」的层级有意义：集团（1 级）看全公司，
            # 事业群（2 级）看自己那块盘子；职能中心不背收入，留空比填 0 诚实
            # （填 0 会被下游算成"人均产出 0 元"的灾难性结论）。
            if n["org_level"] == 1:
                rev = round(total_mrr * (1.0 + 0.012 * mi) / max(avg, 1), 2)
                yoy = round(rng.uniform(4.0, 26.0), 2)
            elif n["org_level"] == 2 and n["org_id"] in share:
                base = total_mrr * share[n["org_id"]]
                growth = 1.0 + 0.012 * mi
                rev = round(base * growth / max(avg, 1), 2)
                yoy = round(rng.uniform(4.0, 26.0), 2)
            rows.append({
                "snapshot_id": f"OS{m.replace('-', '')}{seq:06d}",
                "stat_month": m,
                "stat_date": month_end(int(m[:4]), int(m[5:7])),
                "batch_no": f"OS{month_end(int(m[:4]), int(m[5:7])).strftime('%Y%m%d')}-001",
                "org_id": n["org_id"],
                "org_full_path": n["org_path"],
                "headcount_begin": begin,
                "headcount_end": end,
                "headcount_avg": avg,
                "join_count": mv.get("join", 0),
                "leave_count": mv.get("leave", 0),
                "transfer_in_count": mv.get("tin", 0),
                "transfer_out_count": mv.get("tout", 0),
                "promotion_count": mv.get("promo", 0),
                "approved_headcount": n["total_hc"],
                "fill_rate_pct": round(end / n["total_hc"] * 100, 2) if n["total_hc"] else 0,
                "avg_service_months": round(sum(svc) / len(svc), 1) if svc else 0,
                "avg_age": round(sum(ages) / len(ages), 1) if ages else 0,
                "female_pct": round(female / len(emp_set) * 100, 2) if emp_set else 0,
                "manager_count": mgr,
                "avg_span_of_control": round(end / mgr, 2) if mgr else 0,
                "labor_cost_amount": labor,
                "labor_cost_per_head": round(labor / avg, 2) if avg else 0,
                "revenue_per_head": rev,
                "revenue_per_head_yoy_pct": yoy,
                "voluntary_turnover_pct": (
                    round(mv.get("leave", 0) / avg * 100, 2) if avg else 0),
                "snapshot_status": "已发布" if m <= "2026-09" else "初稿",
            })
    return rows
