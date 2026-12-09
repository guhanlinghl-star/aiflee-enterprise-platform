# -*- coding: utf-8 -*-
"""人员周边事实：上级关系、任职切片、汇报线、HRBP 覆盖、敏感信息。

这一段是"数据源"和"表格"的分水岭：
- 花名册只告诉你"现在是谁"，任职切片告诉你"什么时候变的、为什么变"；
- 汇报线不是查花名册的 direct_manager_id 就能得到，它有自己的有效期，
  否则一旦换上级，所有历史时点的组织效能分析全部失真；
- HRBP 覆盖关系是典型的"多对多带时间"，一个 HRBP 服务多个组织，
  一个组织也可能换过 HRBP。
"""
import random
from datetime import date, timedelta

import config as C

# 任职变动类型及其发生概率（5 年公司，人均约 1.3 段任职）
CHANGE_TYPES = [
    ("PROMOTE", 0.34, "晋升"),
    ("TRANSFER", 0.28, "调岗"),
    ("ACTING", 0.06, "代理"),
    ("SECONDMENT", 0.04, "借调"),
]

# 转正概率：绝大多数转正，少量延长试用或免试用
REGULAR_RATE = 0.90

POLITICAL = [("群众", 0.72), ("中共党员", 0.24), ("共青团员", 0.03), ("民主党派", 0.01)]
HOUSEHOLD = [("城镇", 0.66), ("农村", 0.34)]
BANKS = [
    ("招商银行", 22), ("中国工商银行", 20), ("中国建设银行", 16),
    ("中国银行", 12), ("交通银行", 9), ("中国农业银行", 8),
    ("浦发银行", 5), ("中信银行", 4), ("平安银行", 4),
]


def _weighted(rng, pairs):
    total = sum(w for _, w in pairs)
    r = rng.random() * total
    acc = 0.0
    for k, w in pairs:
        acc += w
        if r <= acc:
            return k
    return pairs[-1][0]


def _months_between(d1, d2):
    return (d2.year - d1.year) * 12 + (d2.month - d1.month) - (1 if d2.day < d1.day else 0)


GRADE_ORDER_LIST = ["P3", "P4", "P5", "P6", "P7", "P8", "P9", "M1", "M2", "M3", "M4"]


def _seniority(e):
    try:
        return GRADE_ORDER_LIST.index(e["grade_code"])
    except ValueError:
        return 3


def assign_managers(nodes, leaders, employees):
    """按组织树连管理链，并使管理幅度落在真实区间（6~14 人）。

    直接让"部门负责人管全部门"是不真实的：一个 56 人的大区不可能由
    一个 M2 直接带 55 个人。真实做法是内部再分小组，组长通常是
    高一级的 IC（技术负责人/组长），挂在管理岗下面。
    所以这里对超过 14 人的组织做二次分组建制，组长选自本组最资深者。
    """
    node_by_id = {n["org_id"]: n for n in nodes}
    lead_of = dict(leaders)
    by_org = {}
    for e in employees:
        by_org.setdefault(e["org_id"], []).append(e)

    root = nodes[0]
    squad_leads = []

    for org_id, members in by_org.items():
        org = node_by_id[org_id]
        node_leader = lead_of.get(org_id)
        if not node_leader:
            continue
        others = [m for m in members if m["emp_id"] != node_leader["emp_id"]]

        # 上级组织的负责人（负责人自己的上级在父组织，
        # 必须先连上，否则"只有负责人一个人"的部门会断链）
        parent_leader = lead_of.get(org["parent_org_id"])
        node_leader["direct_manager_id"] = (
            parent_leader["emp_id"] if parent_leader else "")

        if not others:
            continue

        if len(others) <= 14:
            for m in others:
                m["direct_manager_id"] = node_leader["emp_id"]
        else:
            # 分小组：每组 8~11 人，组长取组内最资深者
            n_squad = max(2, round(len(others) / 9.5))
            size = len(others) / n_squad
            # 按职级排序后均匀切分，让各组资历结构相近
            others_sorted = sorted(others, key=_seniority, reverse=True)
            squads = [[] for _ in range(n_squad)]
            for i, m in enumerate(others_sorted):
                squads[int(i / size) if size > 0 else 0 if i < n_squad else n_squad - 1].append(m)
            # 修正越界
            for sq in squads:
                if not sq:
                    continue
            squads = [sq for sq in squads if sq]
            for sq in squads:
                lead = sq[0]
                lead["direct_manager_id"] = node_leader["emp_id"]
                lead["_squad_lead"] = 1
                squad_leads.append(lead)
                for m in sq[1:]:
                    m["direct_manager_id"] = lead["emp_id"]
                    m["_squad_lead"] = 0

    ceo = lead_of.get(root["org_id"])
    if ceo:
        ceo["direct_manager_id"] = ""
    return employees


def assign_hrbp(nodes, employees, rng):
    """HRBP 覆盖：HRBP 部的员工按组织规模分配服务对象。"""
    node_by_id = {n["org_id"]: n for n in nodes}
    hrbp_pool = [e for e in employees
                 if e["_org"]["func_tag"] == "hr" and "HRBP" in e["_org"]["org_name"]]
    # 业务 HRBP 服务事业群，职能 HRBP 服务职能中心
    biz = [h for h in hrbp_pool if "业务" in h["_org"]["org_name"]] or hrbp_pool
    func = [h for h in hrbp_pool if "职能" in h["_org"]["org_name"]] or hrbp_pool

    # 需要覆盖的组织：事业群 + 中心（第 2、3 层），覆盖下级
    targets = [n for n in nodes if n["org_level"] in (2, 3)]
    targets.sort(key=lambda n: -n["total_hc"])

    bindings = []
    bid = 0
    for i, t in enumerate(targets):
        if t["org_level"] == 2:
            pool = biz
        else:
            pool = func if t["func_tag"] in (
                "hr", "fin", "legal", "admin", "strategy", "corp") else biz
        if not pool:
            continue
        h = pool[i % len(pool)]
        bid += 1
        served = t["total_hc"]
        bindings.append({
            "hrg_binding_id": f"HRG{bid:05d}",
            "hrg_emp_id": h["emp_id"],
            "org_id": t["org_id"],
            "hr_role": "HRBP" if "业务" in h["_org"]["org_name"] else "职能HRBP",
            "is_cover_subtree": 1,
            "start_date": max(C.FOUNDED + timedelta(days=60),
                              t["effective_from"]),
            "expire_date": None,
            "served_headcount": served,
            "hr_ratio": round(served / max(1, 1), 1),
            "is_primary": 1,
            "handover_emp_id": "",
            "handover_date": None,
            "binding_status": "有效",
        })
    # 每个组织找一个主责 HRBP，回溯写回花名册与组织表
    primary = {}
    for b in bindings:
        primary.setdefault(b["org_id"], b["hrg_emp_id"])
    for n in nodes:
        # 沿树上溯找最近的已覆盖组织
        cur = n
        while cur is not None:
            if cur["org_id"] in primary:
                n["hrbp_emp_id"] = primary[cur["org_id"]]
                break
            cur = node_by_id.get(cur["parent_org_id"])
        else:
            n["hrbp_emp_id"] = ""
    for e in employees:
        e["hrbp_emp_id"] = node_by_id[e["org_id"]].get("hrbp_emp_id", "")
    return bindings


def build_private(employees, rng):
    """敏感信息表：一人一行，与花名册 1:1。"""
    rows = []
    for e in employees:
        city = e["resident_city"]
        si_base = max(5000, min(36000, int(
            {"P3": 9000, "P4": 14000, "P5": 21000, "P6": 30000, "P7": 42000,
             "P8": 60000, "P9": 85000, "M1": 33000, "M2": 46000,
             "M3": 66000, "M4": 95000}.get(e["grade_code"], 20000) *
            rng.uniform(0.75, 1.05))))
        bank = _weighted(rng, BANKS)
        rows.append({
            "emp_id": e["emp_id"],
            "id_no_plain": e["_id_no"],
            "id_issuing_authority": f"{e['_id_no'][:2]}省公安厅",
            # 身份证签发日：16 周岁办证，且不能晚于数据基准日
            # （原实现直接用生日 + 最多 26 年，年轻人会算出未来日期）
            "id_issue_date": min(
                e["_birth"] + timedelta(days=int(rng.uniform(16, 26) * 365.25)),
                C.REF_DATE - timedelta(days=rng.randint(30, 900))),
            "household_type": _weighted(rng, HOUSEHOLD),
            "household_register_place": f"{e['_id_no'][:2]}省",
            "bank_card_no_cipher": "SM4:" + e["emp_id"] + "BANK",
            "bank_card_last4": f"{rng.randint(0, 9999):04d}",
            "bank_name": bank,
            "bank_branch_name": f"{bank}{city}{rng.choice(['分行营业部', '科技园支行', '望京支行', '张江支行', '南山支行'])}",
            "bank_city": city,
            "bank_account_type": "借记卡",
            "social_insurance_city": city if city != "香港" else "香港",
            "social_insurance_no": f"{e['_id_no'][:6]}{rng.randint(100000, 999999)}",
            "si_base_amount": si_base,
            "housing_fund_no": f"{rng.randint(10**8, 10**9 - 1)}",
            "hf_base_amount": si_base,
            "hf_rate_pct": rng.choice([5.0, 7.0, 8.0, 12.0]),
            "tax_resident_flag": "居民" if e["nationality"] == "中国" else "非居民",
            "special_deduction_amount": round(
                rng.choice([0, 1000, 1500, 2000, 3000, 4000]) * rng.uniform(0.8, 1.2), 2),
            "family_members_json": '{"spouse":%s,"children":%d}' % (
                "true" if e["marital_status"] == "已婚" else "false",
                rng.choice([0, 1, 1, 2])),
            "health_status": "良好" if rng.random() < 0.97 else "一般",
            "disability_level": "",
            "maternity_status": "孕产期" if (
                e["gender"] == "女" and rng.random() < 0.03) else "正常",
            "medical_exam_result": rng.choice(["合格", "合格", "合格", "复查合格"]),
            "medical_exam_date": C.REF_DATE - timedelta(days=rng.randint(20, 400)),
            "insurance_plan_code": "IP-STD-2026",
            "political_status": _weighted(rng, POLITICAL),
            "personnel_file_location": f"{city}人才服务中心",
            "secrecy_level": "涉密" if e["is_key_position"] and rng.random() < 0.2 else "非涉密",
        })
    return rows


def build_employment(employees, nodes, rng):
    """任职切片：每个员工从入职到基准日的连续任职段。

    构造方式：从当前状态（组织/岗位/职级）往回推。
    先决定这段任职里发生过几次晋升、几次调岗，再往前铺时间点，
    这样保证最后一段一定等于花名册上的当前值，不会自相矛盾。
    """
    node_by_id = {n["org_id"]: n for n in nodes}
    grade_order = ["P3", "P4", "P5", "P6", "P7", "P8", "P9", "M1", "M2", "M3", "M4"]

    # 每个组织下有哪些岗位（按职级），用于调岗时找目标岗位
    pos_by_org = {}
    for e in employees:
        pos_by_org.setdefault(e["org_id"], {})[e["grade_code"]] = e["position_id"]

    rows = []
    seq = 0
    for e in employees:
        hire = e["hire_date"]
        cur_grade = e["grade_code"]
        cur_org = e["org_id"]
        cur_pos = e["position_id"]

        # 决定历史变动次数：司龄越长越多，但 5 年公司整体偏少
        # 已离职的人，任职区间到离职日为止；在册的人到基准日
        term = e.get("termination_date") or None
        end_bound = term or C.REF_DATE
        tenure_years = e["service_months"] / 12
        if tenure_years < 1.0:
            n_change = 0
        elif tenure_years < 2.0:
            n_change = rng.choices([0, 1], [0.45, 0.55])[0]
        elif tenure_years < 3.5:
            n_change = rng.choices([0, 1, 2], [0.25, 0.50, 0.25])[0]
        else:
            n_change = rng.choices([0, 1, 2, 3], [0.15, 0.40, 0.33, 0.12])[0]

        # 起始职级：从当前往回推 n_promote 级
        # 代理（ACTING）：给管理者造"临时代管"的经历，真实公司里
        # 上级休假/离职交接期常见，且直接影响汇报关系的时间有效性
        if e["_is_leader"] and rng.random() < 0.22:
            n_change = max(n_change, 1)
        n_promote = min(n_change, rng.randint(0, n_change))
        try:
            ci = grade_order.index(cur_grade)
        except ValueError:
            ci = 4
        start_i = max(0, ci - n_promote)
        # 起点被 0 截断时，实际能晋升的级数要跟着收敛，
        # 否则会长出「P3→P4→P5」但花名册只到 P4 的矛盾（末段成了降级）
        n_promote = ci - start_i
        start_grade = grade_order[start_i]
        # 起始组织：调岗则不同
        n_transfer = max(0, n_change - n_promote)
        start_org = cur_org
        if n_transfer > 0:
            parent = node_by_id[cur_org]["parent_org_id"]
            sibs = [n for n in nodes if n["parent_org_id"] == parent
                    and n["is_leaf"] and n["org_id"] != cur_org]
            if not sibs:
                sibs = [n for n in nodes if n["is_leaf"] and n["org_id"] != cur_org]
            if sibs:
                start_org = rng.choice(sibs)["org_id"]
        start_node = node_by_id[start_org]
        start_pos = pos_by_org.get(start_org, {}).get(start_grade, "")

        # 铺变动时间点（转正也算一个节点）
        events = []
        probation_end = e["_probation_end"]
        if probation_end <= C.REF_DATE and rng.random() < REGULAR_RATE:
            events.append((probation_end, "REGULAR", None, None, None))
        # 变动点均匀分布在 [入职+试用期, 基准日前 60 天]
        lo = max(hire + timedelta(days=200),
                 C.FOUNDED + timedelta(days=200))
        hi = end_bound - timedelta(days=45)
        if hi > lo and n_change > 0:
            span = (hi - lo).days
            pts = sorted(rng.sample(range(span), min(n_change, span)))
            for i, off in enumerate(pts):
                d = lo + timedelta(days=off)
                # 先晋升后调岗，顺序符合职业发展直觉
                if i < n_promote:
                    ni = min(len(grade_order) - 1, grade_order.index(start_grade) + i + 1)
                    events.append((d, "PROMOTE", grade_order[ni], None, None))
                else:
                    events.append((d, "TRANSFER", None, cur_org, None))
            # 代理是"额外叠加"的经历，不占晋升/调岗名额
            if e["_is_leader"] and rng.random() < 0.30:
                d_act = lo + timedelta(days=rng.randint(0, max(1, span)))
                events.append((d_act, "ACTING", None, None, None))
        # 事件点必须落在任职区间内：离职者不能出现"离职之后又转正/晋升"
        events = [(d, typ, g, o, x) for (d, typ, g, o, x) in events
                  if hire < d < end_bound]
        events.sort(key=lambda x: x[0])

        # 展开成切片
        #
        # change_type 的语义：标「这一段的起点是由什么事件造成的」。
        # 曾经写成「这一段是被什么事件结束的」，结果是每人的第一段
        # （试用期那段）被打成「转正」，末段（至今在职）被打成「在职」、
        # 再被 registry 映射成「入职」——一个人身上同时出现
        # 「入职 2021-06-18」和「转正 2021-06-18」，转正日等于入职日；
        # 离职者的末段被打成「离职」，于是 PPL10 把离职生效日记在了
        # 这一段的 *起点*（即上一次异动日），1500 条离职日期全错。
        # 现在改为：段的起点标记 prev_type（第一段是「入职」，
        # 后续段是造成它的那个事件）。
        cur_g = start_grade
        cur_o = start_org
        cur_p = start_pos
        seg_start = hire
        seq_in_emp = 0
        prev_typ = "ENTRY"
        for d, typ, g, o, _ in events:
            if d <= seg_start:
                continue
            seq += 1
            seq_in_emp += 1
            # expire_date 按字典是"闭区间末日"，所以本段结束于下一段开始的前一天
            rows.append(_emp_slice(e, seq, seq_in_emp, seg_start,
                                   d - timedelta(days=1),
                                   cur_o, cur_p, cur_g, prev_typ, rng, node_by_id))
            # 事件生效
            if typ == "PROMOTE" and g:
                cur_g = g
            if typ == "TRANSFER" and o:
                # 调岗优先转到兄弟部门，没有则留在本部门换岗
                cur_o = o
            cur_p = pos_by_org.get(cur_o, {}).get(cur_g, cur_p)
            seg_start = d
            prev_typ = typ

        # 最后一段：到基准日，状态与花名册一致
        seq += 1
        seq_in_emp += 1
        # 离职者的末段要闭合到离职日；在册者留空表示"至今"，
        # 由 registry 统一填 2099-12-31 哨兵。
        # 末段的起点标记同样是 prev_typ（造成它的事件），不是「在职/离职」。
        rows.append(_emp_slice(e, seq, seq_in_emp, seg_start, term,
                               cur_o, cur_p, cur_g, prev_typ,
                               rng, node_by_id, final=True))

    # 修正：每人最后一段的组织/岗位/职级必须严格等于花名册。
    # 末段不再是「在职」这个标记（现在 change_type 标的是段起点事件），
    # 所以按 emp_id 取 start_date 最大的那一段来覆盖，杜绝回溯偏差。
    by_id = {e["emp_id"]: e for e in employees}
    last_of = {}
    for r in rows:
        cur = last_of.get(r["emp_id"])
        if cur is None or r["start_date"] > cur["start_date"]:
            last_of[r["emp_id"]] = r
    for emp_id, r in last_of.items():
        e = by_id[emp_id]
        r["org_id"] = e["org_id"]
        r["position_id"] = e["position_id"]
        r["grade_code"] = e["grade_code"]
        r["legal_entity_code"] = e["legal_entity_code"]
        r["work_location_code"] = e["work_location_code"]
    return rows


# 字典口径：占用编制=1；兼任、借出、实习通常=0。
# 编制满足率的分母（approved_headcount）只认真正占坑的人，
# 把顾问/实习生算进去会让「编制满足率」虚高、超编预警失灵。
_NO_HEADCOUNT_TYPES = ("兼任", "借调", "实习")


def _emp_slice(e, seq, seq_in_emp, start, end, org_id, pos_id, grade,
               change_type, rng, node_by_id, final=False):
    node = node_by_id[org_id]
    a_type = "兼任" if e["employment_type"] == "兼职" else "主职"
    if e["employment_type"] == "实习":
        a_type = "实习"
    return {
        "employment_id": f"EMP{seq:06d}",
        "emp_id": e["emp_id"],
        "employment_seq": seq_in_emp,
        "start_date": start,
        "expire_date": end,
        "org_id": org_id,
        "position_id": pos_id,
        "grade_code": grade,
        "job_level_code": grade,
        "legal_entity_code": node["legal_entity_code"],
        "cost_center_code": node.get("cost_center_code", ""),
        "work_location_code": node["work_location_code"],
        "assignment_type": a_type,
        "is_headcount_occupied": 0 if a_type in _NO_HEADCOUNT_TYPES else 1,
        "manager_emp_id": e["direct_manager_id"],
        "source_change_id": f"CHG{seq:06d}",
        "change_type": {"ENTRY": "入职", "REGULAR": "转正", "PROMOTE": "晋升",
                        "TRANSFER": "调岗", "ACTING": "代理",
                        "SECONDMENT": "借调", "CURRENT": "在职",
                        "LEFT": "离职"}.get(change_type, change_type),
        "service_start_date": e["hire_date"],
        "fte": 0.5 if e["employment_type"] == "兼职" else 1.0,
        # 只有"末段且未闭合"才算在任；离职者的末段已闭合，状态是已结束
        "assignment_status": "在任" if (final and end is None) else "已结束",
    }


def build_reporting_lines(employees, employment_slices, rng):
    """汇报线：一段汇报关系一行，随任职切片变化。"""
    by_emp = {}
    for s in employment_slices:
        by_emp.setdefault(s["emp_id"], []).append(s)

    rows = []
    rid = 0
    for e in employees:
        slices = sorted(by_emp.get(e["emp_id"], []), key=lambda x: x["start_date"])
        depth = _depth_of(e, employees)
        for s in slices:
            rid += 1
            # 每一段任职记录上的 manager_emp_id 都是「当时的直接上级」，
            # 所以 reporting_type 一律是「直接汇报」。原来按
            # change_type in ("在职","转正") 判实线、其余判行政，是个错误：
            # 历史切片（晋升/调岗那段）同样是直接汇报关系，被打成行政汇报
            # 后，管理幅度统计（字典口径：只计直接汇报）会把历史上所有
            # 上级的下属数算成 0，管理幅度曲线整段消失。
            rows.append({
                "reporting_id": f"RPT{rid:06d}",
                "emp_id": e["emp_id"],
                "manager_emp_id": s["manager_emp_id"] or "",
                "reporting_type": "直接汇报",
                "reporting_depth": depth,
                "start_date": s["start_date"],
                "expire_date": s["expire_date"],
                "org_id": s["org_id"],
                "span_of_control": 0,   # 后面回填
                "is_approval_node": 0,
                "delegate_start_date": None,
                "delegate_end_date": None,
                "approval_change_id": "",
                "relation_status": "有效" if s["expire_date"] is None else "已失效",
            })
    # 回填管理幅度：每个上级当前有效关系下的下属数
    from collections import Counter
    cnt = Counter()
    for r in rows:
        if r["relation_status"] == "有效" and r["manager_emp_id"]:
            cnt[r["manager_emp_id"]] += 1
    for r in rows:
        r["span_of_control"] = cnt.get(r["emp_id"], 0)
    return rows


def _depth_of(e, employees):
    """汇报深度：沿 direct_manager_id 上溯。"""
    m = {x["emp_id"]: x["direct_manager_id"] for x in employees}
    d = 1
    cur = e["emp_id"]
    seen = set()
    while m.get(cur) and cur not in seen:
        seen.add(cur)
        cur = m[cur]
        d += 1
        if d > 20:
            break
    return d


# ================================================================
# 人员周边事实补齐：PPL03~PPL08 / PPL10 / PPL12~PPL18
# 全部从 employees（含离职）与 slices（PPL09）派生，保证跨表勾稽一致。
# ================================================================
import hashlib as _hashlib
import json as _json

_SURNAME = ["王", "李", "张", "刘", "陈", "杨", "黄", "赵", "吴", "周",
            "徐", "孙", "马", "朱", "胡", "郭", "何", "高", "林", "罗"]
_GIVEN = ["建国", "淑芬", "志强", "秀英", "伟", "芳", "军", "娜", "敏", "静",
          "丽", "勇", "艳", "杰", "娟", "涛", "明", "秀兰", "霞", "刚"]

_DISTRICTS = {
    "北京": ["朝阳区", "海淀区", "东城区", "西城区", "昌平区", "丰台区"],
    "上海": ["浦东新区", "徐汇区", "静安区", "闵行区", "杨浦区"],
    "深圳": ["南山区", "福田区", "宝安区", "龙岗区"],
    "杭州": ["余杭区", "西湖区", "滨江区", "拱墅区"],
    "成都": ["高新区", "武侯区", "锦江区", "成华区"],
    "香港": ["观塘区", "湾仔区", "油尖旺区"],
}
_STREETS = ["科技园南路", "望京东路", "天府大道中段", "张江路", "科技南十二路",
            "未来科技城海创园", "龙腾大道", "伟业街"]
_POSTCODE = {"北京": "100102", "上海": "201203", "深圳": "518057",
             "杭州": "311121", "成都": "610041", "香港": "999077"}


def _rand_name(rng, surname=""):
    return (surname or rng.choice(_SURNAME)) + rng.choice(_GIVEN)


def _city_of(e):
    return e.get("resident_city") or "北京"


def _cap(d, fallback=None):
    """把"已经发生"的业务日期截到基准日；超过基准日的返回 fallback。

    价值不在这一行，而在于统一口径：审计会拦所有 *_date > 2026-10-31
    的行，而 PPL 里大量日期是从 hire_date 推的（hire+45 天做首次面谈），
    2026 年 10 月入职的人自然溢出。要么证明它是"计划",要么截断。
    """
    if d is None:
        return fallback
    return d if d <= C.REF_DATE else fallback


def _floor(d, fallback=None):
    """公司成立日之前不存在任何业务动作，早于 FOUNDED 的推到成立日。

    创始人/001 号员工的入职日就是成立日，由它往前推 20 天做「建档」、
    往前 7 天做「转正申请」都会落到成立前——公司还没注册就有人建档了。
    """
    if d is None:
        return fallback
    return d if d >= C.FOUNDED else C.FOUNDED


def build_emergency_contacts(employees, rng):
    """PPL03 紧急联系人：每人 1~3 条，主联系人 98%。"""
    rows = []
    seq = 0
    for e in employees:
        n = 1
        r = rng.random()
        if r < 0.42:
            n = 2
        elif r < 0.52:
            n = 3
        married = e.get("marital_status") == "已婚"
        cands = (["配偶", "父亲", "母亲", "子女", "兄弟姐妹"] if married
                 else ["父亲", "母亲", "兄弟姐妹", "朋友", "其他亲属"])
        city = _city_of(e)
        for i in range(n):
            seq += 1
            rel = cands[i] if i < len(cands) else rng.choice(cands)
            is_spouse = rel == "配偶"
            rows.append({
                "contact_id": f"EC{seq:08d}",
                "emp_id": e["emp_id"],
                "contact_name": _rand_name(rng, e["emp_name"][:1] if rel in
                                           ("父亲", "母亲", "兄弟姐妹") else ""),
                "relation_type": rel,
                "contact_mobile": "1" + "".join(str(rng.randint(0, 9))
                                                for _ in range(10)),
                "contact_alt_phone": ("" if rng.random() < 0.82 else
                                      "0" + "".join(str(rng.randint(0, 9))
                                                    for _ in range(10))),
                "priority_no": i + 1,
                "is_legal_notifier": 1 if i == 0 else 0,
                "contact_employer": ("" if is_spouse or rel in ("父亲", "母亲")
                                     else "个体经营" if rng.random() < 0.2
                                     else "企业职员"),
                "contact_city": city if i == 0 else rng.choice(
                    list(_DISTRICTS)),
                "is_cohabiting": 1 if (is_spouse and rng.random() < 0.86)
                or (rel in ("父亲", "母亲") and rng.random() < 0.12) else 0,
                "knows_work_schedule": 1 if i == 0 else 0,
                "confirmed_date": _cap(e["hire_date"] + timedelta(
                    days=rng.randint(0, 20)), e["hire_date"]),
                "remark": "同城，便于突发情况联络" if i == 0 else "",
            })
    return rows


def build_addresses(employees, rng):
    """PPL04 员工住址：每人 1~2 条（户籍 + 现居）。"""
    rows = []
    seq = 0
    for e in employees:
        city = _city_of(e)
        prov = {"北京": "北京", "上海": "上海", "深圳": "广东", "杭州": "浙江",
                "成都": "四川", "香港": "香港"}.get(city, "北京")
        hk = city == "香港"
        h_type = "城镇" if hk else (
            "城镇" if rng.random() < 0.68 else "农村")
        n = 2 if rng.random() < 0.55 else 1
        for i in range(n):
            seq += 1
            is_now = i == 1 or n == 1
            seq_t = "现居住地址" if is_now else "户籍地址"
            dist = rng.choice(_DISTRICTS.get(city, ["朝阳区"]))
            rows.append({
                "address_id": f"AD{seq:08d}",
                "emp_id": e["emp_id"],
                "address_type": seq_t,
                "country_code": "HKG" if hk else "CHN",
                "province_name": prov,
                "city_name": city,
                "district_name": dist,
                "address_detail": (f"{dist}{rng.choice(_STREETS)}"
                                   f"{rng.randint(1, 99)} 号 "
                                   f"{rng.randint(1, 30)} 号楼 "
                                   f"{rng.randint(101, 2908)} 室"),
                "postal_code": _POSTCODE.get(city, "100102"),
                "residence_type": (rng.choice(["租赁", "自有住房", "公司宿舍"])
                                   if is_now else "自有住房"),
                # 户籍地址的「入住日期」没有业务意义（那是出生落户），
                # 字典要求的是「现居地址起租/入住日期」，用于个税住房租金扣除。
                # 历史地址统一取入职日，避免早早早于公司成立日。
                "move_in_date": (_cap(e["hire_date"] + timedelta(
                    days=rng.randint(0, 120)), e["first_hire_date"])
                    if is_now else e["hire_date"]),
                "is_default": 1 if is_now else 0,
                "effective_date": (_cap(e["hire_date"] + timedelta(
                    days=rng.randint(0, 60)), e["hire_date"])
                    if is_now else e["hire_date"]),
                "expire_date": None,
            })
    return rows


def build_documents(employees, private, rng):
    """PPL05 证件与附件：身份证正反面+学历+体检+合同扫描件等。"""
    pv = {p["emp_id"]: p for p in private}
    rows = []
    seq = 0
    for e in employees:
        p = pv.get(e["emp_id"], {})
        hk = e.get("legal_entity_code") == "LE-HK-004"
        types = ["身份证正面", "身份证反面", "学历证书", "学位证书" if
                 e.get("highest_degree_awarded") not in ("无", "") else "学信网验证报告",
                 "体检报告", "银行卡照", "保密协议扫描件"]
        if e.get("employee_category") == "外包":
            types.append("职业资格证书")
        if hk:
            types.append("护照信息页")
        if rng.random() < 0.35:
            types.append("户口本本人页")
        if e.get("is_key_position") == 1 and rng.random() < 0.5:
            types.append("竞业协议扫描件")
        upload_base = e["hire_date"] - timedelta(days=rng.randint(5, 40))
        for t in types:
            seq += 1
            req = 1 if t in ("身份证正面", "身份证反面", "学历证书",
                             "体检报告") else 0
            no_ok = rng.random() > 0.02
            issue = (p.get("id_issue_date") if t.startswith("身份证")
                     else e["graduation_date"] if t in ("学历证书", "学位证书",
                                                        "学信网验证报告")
                     else upload_base)
            ver = ("核验通过" if no_ok else "核验不通过")
            if t == "体检报告" and rng.random() < 0.1:
                ver = "待核验"
            rows.append({
                "doc_id": f"DOC{seq:010d}",
                "emp_id": e["emp_id"],
                "doc_type": t,
                "doc_no": (p.get("id_no_plain", "")[-8:] if t.startswith("身份证")
                           else f"{t[:2].upper()}{seq:08d}"),
                "issuing_org": ("北京市公安局朝阳分局" if t.startswith("身份证")
                                and not hk else
                                ("香港入境事务处" if hk else
                                 f"{e.get('graduate_school', '')}" if
                                 "学历" in t or "学位" in t else
                                 e.get("work_location_code", ""))),
                "issue_date": issue,
                "file_url": f"https://hr-files.yunqi-tech.com/doc/{e['emp_id']}/{seq:06d}.pdf",
                "file_hash": _hashlib.sha256(
                    f"{e['emp_id']}-{t}-{seq}".encode()).hexdigest(),
                "ocr_result_json": _json.dumps(
                    {"name": e["emp_name"], "doc_type": t,
                     "confidence": round(rng.uniform(0.86, 0.99), 4)},
                    ensure_ascii=False),
                "verify_status": ver,
                "verify_method": ("公安部接口" if t.startswith("身份证")
                                  else "学信网接口" if "学历" in t or "学位" in t or t == "学信网验证报告"
                                  else "人工审核"),
                "verify_time": (upload_base + timedelta(days=rng.randint(0, 5))
                                if ver != "待核验" else None),
                "verifier_emp_id": e.get("hrbp_emp_id", ""),
                "upload_time": upload_base + timedelta(days=rng.randint(0, 3)),
                "valid_until": (e["_birth"] + timedelta(days=365 * 46)
                                if t.startswith("身份证") else None),
                "is_required": req,
                "is_original": 1 if t in ("学历证书", "学位证书") else 0,
            })
    return rows


def build_labor_contracts(employees, slices, rng):
    """PPL06 劳动合同：每人 1~2 份（续签），末份 is_current 由状态表达。"""
    ent_prefix = {"LE-BJ-001": "BJ01", "LE-SH-002": "SH01",
                  "LE-SZ-003": "SZ01", "LE-HK-004": "HK01"}
    rows = []
    seq = 0
    for e in employees:
        hire = e["hire_date"]
        term = e.get("termination_date")
        le = e.get("legal_entity_code") or "LE-BJ-001"
        prefix = ent_prefix.get(le, "BJ01")
        cat = e.get("employee_category")
        ctype = {"外包": "劳务派遣协议", "实习": "实习协议",
                 "顾问": "顾问协议"}.get(cat, "固定期限")
        months = {True: 36, False: 36}[True]
        if e.get("grade_code", "").startswith("M") and rng.random() < 0.4:
            ctype = "无固定期限"
        # 第一份合同
        prob_months = 6 if e.get("grade_code", "P5")[:2] in ("P3", "P4", "P5") else 3
        if cat in ("实习", "顾问"):
            prob_months = 0
        end1 = hire + timedelta(days=int(months * 30.44)) - timedelta(days=1)
        # 5 年以上的老员工会有一次续签
        renewed = (end1 < date(2026, 10, 31)) and rng.random() < 0.62
        seq += 1
        c1id = f"CT{seq:010d}"
        status1 = "已续签" if renewed else (
            "已终止" if term and term <= end1 else
            ("生效中" if not term else "已终止"))
        rows.append({
            "contract_id": c1id,
            "emp_id": e["emp_id"],
            "contract_no": f"{prefix}-{hire.year}-{seq:05d}",
            "sign_seq": 1,
            "contract_type": ctype,
            "legal_entity_code": le,
            "employment_record_no": f"ER{seq:010d}",
            "start_date": hire,
            "end_date": None if ctype == "无固定期限" else end1,
            "actual_end_date": (min(term, end1) if term and term <= end1
                               else (term if term else None)),
            "probation_months": prob_months,
            "probation_salary_pct": 80.0 if prob_months else 100.0,
            "is_esigned": 1 if rng.random() < 0.78 else 0,
            "esigned_evidence_no": f"ES{seq:012d}" if rng.random() < 0.78 else "",
            "sign_time": (hire - timedelta(days=rng.randint(1, 12))),
            "contract_status": status1,
            "renew_to_contract_id": "",
            "terminate_reason": ("" if status1 == "生效中" else
                                ("员工辞职" if e.get("termination_type") == "主动离职"
                                 else "协商解除" if e.get("termination_type") == "协商解除"
                                 else "公司单方解除" if e.get("termination_type") == "公司辞退"
                                 else "合同到期不续")),
            "severance_amount": (round(e.get("_monthly_mid", 0) or 0, 2)
                                 if term and rng.random() < 0.4 else 0),
            "is_entity_transfer": 1 if rng.random() < 0.04 else 0,
            "agreed_work_location": e.get("work_location_code", ""),
            "contract_file_url": f"https://hr-files.yunqi-tech.com/contract/{c1id}.pdf",
        })
        if renewed:
            seq += 1
            c2id = f"CT{seq:010d}"
            start2 = end1 + timedelta(days=1)
            end2 = start2 + timedelta(days=int(36 * 30.44)) - timedelta(days=1)
            rows.append({
                "contract_id": c2id,
                "emp_id": e["emp_id"],
                "contract_no": f"{prefix}-{start2.year}-{seq:05d}",
                "sign_seq": 2,
                "contract_type": ctype,
                "legal_entity_code": le,
                "employment_record_no": f"ER{seq:010d}",
                "start_date": start2,
                "end_date": None if ctype == "无固定期限" else end2,
                "actual_end_date": (term if term and term <= end2 else None),
                "probation_months": 0,
                "probation_salary_pct": 100.0,
                "is_esigned": 1,
                "esigned_evidence_no": f"ES{seq:012d}",
                "sign_time": start2 - timedelta(days=rng.randint(1, 10)),
                "contract_status": ("已终止" if term else
                                    ("已到期未续" if end2 < date(2026, 10, 31)
                                     else "生效中")),
                "renew_to_contract_id": "",
                "terminate_reason": ("员工辞职" if term and
                                     e.get("termination_type") == "主动离职"
                                     else "协商解除" if term else ""),
                "severance_amount": 0,
                "is_entity_transfer": 0,
                "agreed_work_location": e.get("work_location_code", ""),
                "contract_file_url": f"https://hr-files.yunqi-tech.com/contract/{c2id}.pdf",
            })
            # 前一份合同指向续签后的那一份
            rows[-2]["renew_to_contract_id"] = c2id
    return rows


def build_agreements(employees, contracts, rng):
    """PPL07 专项协议：竞业/保密/培训服务期等。"""
    by_emp = {}
    for c in contracts:
        by_emp.setdefault(c["emp_id"], []).append(c)
    rows = []
    seq = 0
    for e in employees:
        cl = by_emp.get(e["emp_id"])
        if not cl:
            continue
        c = cl[-1]
        grade = e.get("grade_code", "P5")
        n = 0
        types = []
        if rng.random() < 0.62:
            types.append("保密协议")
        if (e.get("is_key_position") == 1 or grade in ("P8", "P9", "M2", "M3", "M4")) \
                and rng.random() < 0.55:
            types.append("竞业限制")
        if e.get("employee_category") == "正式" and rng.random() < 0.08:
            types.append("培训服务期")
        if rng.random() < 0.05:
            types.append("知识产权归属")
        for t in types:
            seq += 1
            n += 1
            # 协议与合同同步签署；合同起日可能在未来（已签未生效），
            # 但"签署日"是已发生的业务时点，必须截到基准日
            sign = _cap(c["start_date"] + timedelta(days=rng.randint(0, 3)),
                        C.REF_DATE)
            months = 24 if t == "竞业限制" else (36 if t == "培训服务期" else 0)
            rows.append({
                "agreement_id": f"AG{seq:010d}",
                "emp_id": e["emp_id"],
                "contract_id": c["contract_id"],
                "agreement_type": t,
                "legal_entity_code": c["legal_entity_code"],
                "sign_date": sign,
                "effective_date": sign,
                "end_date": (sign + timedelta(days=int(months * 30.44))
                             if months else None),
                "restrict_scope": ("与公司主营业务存在竞争关系的企业；"
                                   "互联网企业服务、SaaS、数据智能领域"
                                   if t == "竞业限制" else
                                   "公司商业秘密、客户名单、源代码、算法模型"),
                "noncompete_monthly_amount": (
                    round((e.get("_salary_mid") or 20000.0) * 0.3, 2)
                    if t == "竞业限制" else 0),
                "compensation_pay_mode": ("离职后按月支付" if t == "竞业限制"
                                          else ""),
                "penalty_amount": (round(rng.uniform(200000, 1000000), 2)
                                   if t in ("竞业限制", "培训服务期") else 0),
                "training_cost_amount": (round(rng.uniform(30000, 180000), 2)
                                         if t == "培训服务期" else 0),
                "service_period_months": months,
                "is_noncompete_activated": 0,
                "agreement_status": "生效中" if not e.get("termination_date")
                else ("已履行完毕" if t == "保密协议" else "已解除"),
                "release_mode": ("" if not e.get("termination_date") else
                                 "到期自然终止"),
                "agreement_file_url": f"https://hr-files.yunqi-tech.com/agreement/{seq:06d}.pdf",
            })
    return rows


def build_probation(employees, contracts, slices, rng):
    """PPL08 试用期与转正评估：与 PPL09 的「转正」切片一一对应。"""
    c_by_emp = {}
    for c in contracts:
        c_by_emp.setdefault(c["emp_id"], c)
    # 谁有「转正」切片 → 谁走完试用期
    regular_at = {}
    for s in slices:
        if s.get("change_type") == "转正":
            regular_at.setdefault(s["emp_id"], s["start_date"])
    rows = []
    seq = 0
    for e in employees:
        cat = e.get("employee_category")
        if cat in ("顾问",):
            continue
        start = e["hire_date"]
        p_end = e.get("_probation_end") or (start + timedelta(days=180))
        c = c_by_emp.get(e["emp_id"])
        seq += 1
        conv = regular_at.get(e["emp_id"])
        term = e.get("termination_date")
        # 内存里的 emp_status 是短词：在职 / 试用 / 已离职
        still_probation = e.get("emp_status") == "试用"
        # 延期判定按「试用期结束日是否已过基准日」而不是随机数：
        # 只有当试用期真的走完了，才可能谈转正/延长
        ended = p_end <= C.REF_DATE
        if conv and conv <= C.REF_DATE:
            result = "提前转正" if (conv - start).days < 150 else "按期转正"
            status = "已转正"
            conv_date = conv
        elif term and term <= p_end:
            result = "离职"
            status = "已终止"
            conv_date = None
        elif term:
            result = "按期转正"
            status = "已转正"
            conv_date = min(p_end, term)
        elif still_probation and not ended:
            # 还在试用期内且期未满：这是"进行中"，不是"已转正"。
            # 之前这里落到 else 把 conv_date 截成基准日，造出 723 个
            # 「已按期转正但状态还是试用期」的自相矛盾记录。
            result = "按期转正"
            status = "进行中"
            conv_date = None
        elif still_probation and ended:
            # 期已满但仍是试用：真实系统里是待评估/延长
            result = "延长试用"
            status = "已延长"
            conv_date = None
        else:
            # 走到这里说明 emp_status 已是「在职」，即已在册正职：
            # 无论 PPL09 有没有留转正切片，他都必然已经转正过。
            # 再随机分一个「延长试用」会造出「已延长却已在职」的矛盾。
            result = "按期转正"
            status = "已转正"
            conv_date = _cap(p_end)
        mentor = ""
        # 导师一般同组织、高一级
        rows.append({
            "probation_id": f"PB{seq:010d}",
            "emp_id": e["emp_id"],
            "contract_id": c["contract_id"] if c else "",
            "probation_start_date": start,
            # 试用期结束日是"已发生/在途"的业务时点，超过基准日的按基准日截
            "probation_end_date": _cap(p_end + timedelta(days=90)
                                       if result == "延长试用" else p_end,
                                       C.REF_DATE),
            "is_extended": 1 if result == "延长试用" else 0,
            "mentor_emp_id": e.get("direct_manager_id", ""),
            "onboarding_completion_pct": round(rng.uniform(78, 100), 2),
            "review1_date": _cap(start + timedelta(days=45), C.REF_DATE),
            "review1_score": round(rng.uniform(3.0, 4.6), 1),
            "review2_date": _cap(start + timedelta(days=105), C.REF_DATE),
            "review2_score": round(rng.uniform(3.2, 4.8), 1),
            "conversion_apply_date": (_floor(conv_date - timedelta(days=7))
                                      if conv_date else None),
            "conversion_result": result,
            "conversion_date": conv_date,
            "reject_reason": ("能力不匹配" if result == "离职" and
                              rng.random() < 0.5 else ""),
            "evaluator_emp_id": e.get("direct_manager_id", ""),
            "probation_status": status,
        })
    return rows


def build_job_changes(employees, slices, nodes, rng):
    """PPL10 员工异动事件：与 PPL09 的切片一一对应（除「在职」末段）。"""
    node_by_id = {n["org_id"]: n for n in nodes}
    by_emp = {}
    for s in slices:
        by_emp.setdefault(s["emp_id"], []).append(s)
    for v in by_emp.values():
        v.sort(key=lambda x: x["start_date"])
    # 转正/调岗/晋升/借调/入职/离职 都要有事件
    rows = []
    seq = 0
    REASON = {
        "转正": ["绩效优秀"],
        "调岗": ["组织调整", "业务扩张", "个人发展", "项目结束"],
        "晋升": ["绩效优秀", "业务扩张"],
        "借调": ["项目结束", "业务扩张"],
        "入职": ["业务扩张", "组织调整"],
        "离职": ["个人发展", "薪酬倒挂", "家庭原因", "绩效不达标",
                "业务收缩", "竞业回避"],
    }
    for e in employees:
        segs = by_emp.get(e["emp_id"], [])
        for i, s in enumerate(segs):
            ct = s.get("change_type")
            if not ct:
                continue
            seq += 1
            prev = segs[i - 1] if i > 0 else None
            # change_type 标的是「本段的起点事件」，所以事件生效日就是
            # 本段的 start_date。第一段是「入职」，生效日即 hire_date。
            eff = s["start_date"]
            # PPL10.change_type 的字典枚举里没有「代理」——临时代管在
            # 异动事件上应记为「兼任开始」，否则字典过滤会漏掉这批人
            typ = {"转正": "转正", "调岗": "调岗", "晋升": "晋升",
                   "借调": "借调", "入职": "入职", "离职": "离职",
                   "代理": "兼任开始"}.get(ct, ct)
            rows.append({
                "change_id": f"CH{seq:012d}",
                "change_no": f"{'TR' if typ != '离职' else 'LV'}{eff.year}"
                             f"{eff.month:02d}{seq:06d}",
                "emp_id": e["emp_id"],
                "change_type": typ,
                "change_reason": rng.choice(REASON.get(typ, ["组织调整"])),
                "apply_date": _floor(eff - timedelta(days=rng.randint(5, 25))),
                "approve_date": _floor(eff - timedelta(days=rng.randint(1, 4))),
                "effective_date": eff,
                "before_org_id": prev["org_id"] if prev else "",
                "after_org_id": s["org_id"],
                "before_position_id": prev["position_id"] if prev else "",
                "after_position_id": s["position_id"],
                "before_grade_code": prev["grade_code"] if prev else "",
                "after_grade_code": s["grade_code"],
                "before_legal_entity_code": prev["legal_entity_code"] if prev else "",
                "after_legal_entity_code": s["legal_entity_code"],
                "before_manager_emp_id": prev.get("manager_emp_id", "") if prev else "",
                "after_manager_emp_id": s.get("manager_emp_id", ""),
                "is_cross_city": (1 if prev and
                                  node_by_id.get(prev["org_id"], {}).get("work_city")
                                  != node_by_id.get(s["org_id"], {}).get("work_city")
                                  else 0),
                "approval_status": "已生效",
                "monthly_salary_delta": (round(rng.uniform(1500, 9000), 2)
                                         if typ == "晋升" else 0),
                "operator_emp_id": e.get("hrbp_emp_id", ""),
            })
        # 离职事件：切片只描述「任职区间」，不承载离职动作本身，
        # 所以离职要单独补一条事件，生效日 = termination_date。
        term = e.get("termination_date")
        if term:
            seq += 1
            last = segs[-1] if segs else None
            rows.append({
                "change_id": f"CH{seq:012d}",
                "change_no": f"LV{term.year}{term.month:02d}{seq:06d}",
                "emp_id": e["emp_id"],
                "change_type": "离职",
                "change_reason": rng.choice(REASON["离职"]),
                "apply_date": _floor(term - timedelta(days=rng.randint(25, 45))),
                "approve_date": _floor(term - timedelta(days=rng.randint(1, 5))),
                "effective_date": term,
                "before_org_id": last["org_id"] if last else e["org_id"],
                "after_org_id": "",
                "before_position_id": last["position_id"] if last else "",
                "after_position_id": "",
                "before_grade_code": last["grade_code"] if last else "",
                "after_grade_code": "",
                "before_legal_entity_code": last["legal_entity_code"] if last else "",
                "after_legal_entity_code": "",
                "before_manager_emp_id": last.get("manager_emp_id", "") if last else "",
                "after_manager_emp_id": "",
                "is_cross_city": 0,
                "approval_status": "已生效",
                "monthly_salary_delta": 0,
                "operator_emp_id": e.get("hrbp_emp_id", ""),
            })
    return rows


def build_secondments(employees, slices, nodes, rng):
    """PPL12 借调与外派：借调期间原任职主体不变（keep_headcount=1），
    所以不会在 PPL09 里新增切片，这里独立成单。

    生成规则贴近互联网公司真实场景：客户驻场最多（交付/实施岗），
    其次是集团内跨主体借调（京沪深互借），海外派遣只给少数关键岗。
    """
    node_by_id = {n["org_id"]: n for n in nodes}
    # 内存里的 emp_status 是短词（在职/试用），落库时才归一为
    # 正式在职/试用期，这里必须按内存值判断，否则一单都出不来
    active = [e for e in employees
              if e["emp_status"] in ("在职", "试用")
              and e.get("employment_type") == "全职"]
    if not active:
        return []

    # 借调/外派的候选池：交付实施、客户成功、技术支持、销售更容易被派出
    weights = []
    for e in active:
        fam = (e.get("_position") or {}).get("job_family_code", "")
        w = {"JF-CS": 5.0, "JF-TECH": 2.0, "JF-PROD": 1.5, "JF-SALES": 2.5,
             "JF-OPS": 2.0, "JF-ALGO": 1.2}.get(fam, 0.6)
        if e.get("_is_leader"):
            w *= 0.5
        weights.append(w)

    # 32 单借调 + 14 单海外派驻，量级与 3000 人公司相称（约 1.5%）
    n_domestic = 32
    n_overseas = 14
    picked = set()
    rows = []
    seq = 0

    def _pick():
        for _ in range(200):
            e = rng.choices(active, weights)[0]
            if e["emp_id"] not in picked:
                picked.add(e["emp_id"])
                return e
        return None

    # --- 境内借调 / 客户驻场 ---
    for _ in range(n_domestic):
        e = _pick()
        if not e:
            break
        cur = node_by_id.get(e["org_id"], {})
        # 借调到同层级的兄弟组织（跨部门作战，不动主体）
        sibs = [n for n in nodes
                if n["org_level"] == cur.get("org_level")
                and n["org_id"] != e["org_id"]]
        to_node = rng.choice(sibs) if sibs else cur
        typ = "客户驻场" if rng.random() < 0.45 else "境内借调"
        start = C.FOUNDED + timedelta(
            days=rng.randint(120, max(121, (C.REF_DATE - C.FOUNDED).days - 200)))
        dur = rng.randint(60, 300)
        planned = start + timedelta(days=dur)
        closed = planned <= C.REF_DATE
        seq += 1
        rows.append({
            "secondment_id": f"SD{seq:012d}",
            "emp_id": e["emp_id"],
            "secondment_type": typ,
            "from_org_id": e["org_id"],
            "to_org_id": to_node["org_id"],
            "receiving_party_name": (
                to_node.get("org_name", "") if typ == "境内借调"
                else rng.choice([
                    "恒瑞制造集团数字化中心", "中远海运物流信息部",
                    "招商银行零售科技部", "国家电网某省电力公司",
                    "字节跳动飞书生态合作部", "美的集团 IoT 事业部"])),
            "to_legal_entity_code": (
                to_node.get("legal_entity_code", "") if typ == "境内借调"
                else e["legal_entity_code"]),
            "start_date": start,
            "planned_end_date": planned,
            "actual_end_date": (planned if closed else None),
            "destination_country": "中国",
            "destination_city": to_node.get("work_city", e["resident_city"]),
            "allowance_amount": round(rng.uniform(1500, 6000), 2),
            "allowance_currency": "CNY",
            "cost_bearer": ("接收方全额" if typ == "境内借调" else "项目成本"),
            "keep_headcount": 1,
            "visa_type": "无需签证",
            "visa_expire_date": None,
            "secondment_status": "已结束" if closed else "进行中",
            "return_position_id": e["position_id"],
        })

    # --- 海外派遣：主要去香港主体，少数去新加坡/日本客户现场 ---
    hk_nodes = [n for n in nodes if n.get("legal_entity_code") == "LE-HK-004"]
    for _ in range(n_overseas):
        e = _pick()
        if not e:
            break
        hk = rng.random() < 0.62
        dest = (rng.choice(["中国香港", "新加坡", "日本", "美国"]) if not hk
                else "中国香港")
        to_node = rng.choice(hk_nodes) if (hk and hk_nodes) else node_by_id.get(e["org_id"], {})
        start = C.FOUNDED + timedelta(
            days=rng.randint(200, max(201, (C.REF_DATE - C.FOUNDED).days - 300)))
        dur = rng.randint(365, 730)
        planned = start + timedelta(days=dur)
        closed = planned <= C.REF_DATE
        typ = "海外长期派驻" if dur > 540 else "跨境外派"
        seq += 1
        rows.append({
            "secondment_id": f"SD{seq:012d}",
            "emp_id": e["emp_id"],
            "secondment_type": typ,
            "from_org_id": e["org_id"],
            "to_org_id": to_node.get("org_id", e["org_id"]),
            "receiving_party_name": to_node.get("org_name", "云启科技（香港）有限公司"),
            "to_legal_entity_code": "LE-HK-004" if hk else e["legal_entity_code"],
            "start_date": start,
            "planned_end_date": planned,
            "actual_end_date": (planned if closed else None),
            "destination_country": dest,
            "destination_city": {"中国香港": "香港", "新加坡": "新加坡",
                                 "日本": "东京", "美国": "旧金山"}.get(dest, "香港"),
            "allowance_amount": round(rng.uniform(8000, 25000), 2),
            "allowance_currency": "HKD" if hk else "USD",
            "cost_bearer": "派出方全额" if hk else "双方各半",
            "keep_headcount": 1,
            "visa_type": "内部调动签证" if hk else "工作签证",
            "visa_expire_date": start + timedelta(days=365 * 2 + 30),
            "secondment_status": "已结束" if closed else "进行中",
            "return_position_id": e["position_id"],
        })
    return rows


def build_concurrent_posts(employees, nodes, rng):
    """PPL13 兼任职务：法定代表人、董事、工会主席等。"""
    by_le = {}
    for e in employees:
        by_le.setdefault(e.get("legal_entity_code"), []).append(e)
    rows = []
    seq = 0
    # 每个主体一个法定代表人（取该主体最高职级管理者）
    for le, emps in by_le.items():
        cand = [e for e in emps if not e.get("termination_date")]
        if not cand:
            continue
        cand.sort(key=lambda x: (x.get("grade_code", "P5")[0] == "M",
                                 x.get("grade_code", "P5")), reverse=True)
        boss = cand[0]
        seq += 1
        rows.append({
            "concurrent_id": f"CP{seq:012d}",
            "emp_id": boss["emp_id"],
            "concurrent_type": "法定代表人",
            "org_id": boss["org_id"],
            "position_id": boss["position_id"],
            "concurrent_org_name": le,
            "is_internal": 1,
            "appoint_date": C.FOUNDED if le == "LE-BJ-001" else C.FOUNDED +
            timedelta(days=200),
            "term_start_date": C.FOUNDED,
            "term_end_date": None,
            "is_paid": 0,
            "allowance_amount": 0,
            "appoint_doc_no": f"GW-{le}-{seq:04d}",
            "reg_filing_status": "已备案",
            "has_conflict_interest": 0,
            "concurrent_status": "生效",
        })
    # 内部讲师、技术委员会委员、工会主席等
    pool = [e for e in employees if not e.get("termination_date")]
    for typ, ratio in (("内部讲师", 0.035), ("技术委员会委员", 0.012),
                       ("工会主席", 0.004), ("安全负责人", 0.006),
                       ("党支部书记", 0.005)):
        n = max(1, int(len(pool) * ratio))
        for e in rng.sample(pool, min(n, len(pool))):
            seq += 1
            start = _cap(e["hire_date"] + timedelta(days=rng.randint(60, 500)),
                        C.REF_DATE)
            rows.append({
                "concurrent_id": f"CP{seq:012d}",
                "emp_id": e["emp_id"],
                "concurrent_type": typ,
                "org_id": e["org_id"],
                "position_id": e["position_id"],
                "concurrent_org_name": "",
                "is_internal": 1,
                "appoint_date": start,
                "term_start_date": start,
                "term_end_date": start + timedelta(days=365),
                "is_paid": 1 if typ == "内部讲师" else 0,
                "allowance_amount": (round(rng.uniform(500, 3000), 2)
                                     if typ == "内部讲师" else 0),
                "appoint_doc_no": f"GW-{seq:06d}",
                "reg_filing_status": ("无需备案" if typ == "内部讲师"
                                      else "已备案"),
                "has_conflict_interest": 0,
                "concurrent_status": "生效",
            })
    return rows


def build_virtual_teams(employees, nodes, projects, rng):
    """PPL14/PPL15 虚拟团队：跨部门作战单元（不是项目组）。"""
    pool = [e for e in employees if not e.get("termination_date")]
    themes = [
        ("AI 大模型应用攻坚组", "任务突击队"),
        ("数据安全与合规专项组", "专项工作组"),
        ("数字化转型委员会", "虚拟事业部"),
        ("应届生培养项目组", "项目组"),
        ("技术委员会", "技术委员会"),
        ("客户成功 SOP 工作组", "专项工作组"),
        ("品牌焕新项目组", "项目组"),
        ("开源社区运营组", "社区兴趣组"),
        ("成本优化专项组", "任务突击队"),
        ("海外拓展筹备组", "专项工作组"),
    ]
    teams = []
    members = []
    tseq = 0
    mseq = 0
    for name, typ in themes:
        tseq += 1
        sponsor = rng.choice(pool)
        owner = rng.choice(pool)
        setup = max(C.FOUNDED + timedelta(days=90),
                    C.REF_DATE - timedelta(days=rng.randint(120, 900)))
        n_mem = rng.randint(6, 22)
        chosen = rng.sample(pool, min(n_mem, len(pool)))
        teams.append({
            "team_id": f"VT{tseq:010d}",
            "team_name": name,
            "team_type": typ,
            "org_id": owner["org_id"],
            "project_code": (rng.choice(projects)["project_code"]
                             if typ in ("项目组",) and projects else ""),
            "sponsor_emp_id": sponsor["emp_id"],
            "owner_emp_id": owner["emp_id"],
            "setup_date": setup,
            "planned_dissolve_date": setup + timedelta(days=rng.randint(180, 720)),
            "actual_dissolve_date": None,
            "team_objective": (f"围绕「{name.replace('组', '')}」目标，"
                               "打通跨部门协作，形成可复用的方法与交付物"),
            "is_virtual_headcount": 1,
            "team_status": ("运行中" if rng.random() < 0.8 else "已解散"),
            "member_count": len(chosen) + 1,
        })
        # 负责人
        mseq += 1
        members.append({
            "member_id": f"VM{mseq:012d}",
            "team_id": f"VT{tseq:010d}",
            "emp_id": owner["emp_id"],
            "team_role": "负责人",
            "allocation_pct": round(rng.uniform(20, 40), 2),
            "fte": 0,
            "join_date": setup,
            "leave_date": None,
            "leave_reason": "",
            "join_channel": "负责人邀请",
            "is_cost_allocated": 1,
            "member_status": "生效",
        })
        for e in chosen:
            if e["emp_id"] == owner["emp_id"]:
                continue
            mseq += 1
            alloc = round(rng.uniform(5, 25), 2)
            members.append({
                "member_id": f"VM{mseq:012d}",
                "team_id": f"VT{tseq:010d}",
                "emp_id": e["emp_id"],
                "team_role": ("核心成员" if rng.random() < 0.3 else "普通成员"),
                "allocation_pct": alloc,
                "fte": round(alloc / 100.0, 4),
                "join_date": (setup + timedelta(days=rng.randint(0, 40))
                              if rng.random() < 0.7 else e["hire_date"]),
                "leave_date": None,
                "leave_reason": "",
                "join_channel": rng.choice(["负责人邀请", "系统分派", "自主申请"]),
                "is_cost_allocated": 1,
                "member_status": "生效",
            })
    for m in members:
        if m["team_role"] == "负责人":
            m["fte"] = round(m["allocation_pct"] / 100.0, 4)
    return teams, members


# PPL16.assign_mode（打标方式）→ PPL17.assign_source（打标来源）
_ASSIGN_SRC = {
    "人工打标": "HRBP",
    "规则自动": "系统规则",
    "模型预测": "模型预测",
    "系统同步": "系统规则",
    "员工自评": "员工自评",
}

_TAGS = [
    # (code, name, category, value_type, value_domain, assign_mode)
    ("SKL001", "Java 后端", "技能标签", "等级型", "L1|L2|L3|L4|L5", "员工自评"),
    ("SKL002", "Go 语言", "技能标签", "等级型", "L1|L2|L3|L4|L5", "员工自评"),
    ("SKL003", "大模型应用", "技能标签", "等级型", "L1|L2|L3|L4|L5", "模型预测"),
    ("SKL004", "数据分析", "技能标签", "等级型", "L1|L2|L3|L4|L5", "员工自评"),
    ("SKL005", "项目管理", "技能标签", "等级型", "L1|L2|L3|L4|L5", "人工打标"),
    ("CMP001", "结构化表达", "能力标签", "等级型", "L1|L2|L3|L4|L5", "人工打标"),
    ("CMP002", "跨部门协作", "能力标签", "等级型", "L1|L2|L3|L4|L5", "人工打标"),
    ("CMP003", "学习敏锐度", "能力标签", "等级型", "L1|L2|L3|L4|L5", "人工打标"),
    ("TAL001", "高潜人才", "人才标签", "枚举型", "高潜|核心骨干|待观察|一般", "人工打标"),
    ("TAL002", "继任者", "人才标签", "枚举型", "就绪|1-2年|3年以上", "人工打标"),
    ("TAL003", "关键岗位保留对象", "人才标签", "布尔型", "", "规则自动"),
    ("IDT001", "校招生", "身份标签", "布尔型", "", "系统同步"),
    ("IDT002", "返聘员工", "身份标签", "布尔型", "", "系统同步"),
    ("IDT003", "外包人员", "身份标签", "布尔型", "", "系统同步"),
    ("RISK001", "离职风险高", "风险标签", "枚举型", "高|中|低", "模型预测"),
    ("RISK002", "绩效待改进", "风险标签", "枚举型", "PIP|待观察|已解除", "规则自动"),
    ("RISK003", "合规风险", "风险标签", "枚举型", "高|中|低", "人工打标"),
    ("ORG001", "核心项目成员", "项目经验标签", "枚举型", "战投级|公司级|部门级", "规则自动"),
    ("ORG002", "跨地域协作", "组织标签", "布尔型", "", "规则自动"),
    ("ORG003", "管理者", "组织标签", "布尔型", "", "系统同步"),
]


def build_tags(employees, rng):
    """PPL16 员工标签字典：20 个标签，分 5 个维度。"""
    rows = []
    for i, (code, name, cat, vtype, domain, mode) in enumerate(_TAGS, 1):
        rows.append({
            "tag_code": code,
            "tag_name": name,
            "tag_category": cat,
            "parent_tag_code": "",
            "tag_level": 1,
            "value_type": vtype,
            "value_domain": domain,
            "assign_mode": mode,
            "source_system_code": ("HR核心系统" if mode == "系统同步"
                                   else "绩效系统" if "绩效" in name
                                   else "项目系统" if cat == "项目经验标签"
                                   else "人工维护"),
            "is_sensitive": 1 if cat == "风险标签" else 0,
            "is_expirable": 1,
            "default_valid_months": 12 if cat in ("能力标签", "风险标签") else 24,
            "is_reusable": 1,
            "tag_desc": f"{cat}维度下的「{name}」，用于人才画像与匹配检索",
            "owner_emp_id": rng.choice(employees)["emp_id"] if employees else "",
            "tag_status": "启用",
        })
    return rows


def build_employee_tags(employees, tags, rng):
    """PPL17 员工打标记录：按标签的适用人群打标。"""
    live = [e for e in employees if not e.get("termination_date")]
    cats = {t["tag_code"]: t for t in tags}
    rows = []
    seq = 0

    def add(emp, code, value, source, conf):
        nonlocal seq
        seq += 1
        t = cats[code]
        months = int(t["default_valid_months"])
        # 打标发生在入职后的某个管理节点上，属已发生事实；
        # 入职不满 30 天的人往后推会溢出基准日，按入职日兜底
        eff = _cap(emp["hire_date"] + timedelta(days=rng.randint(30, 400)),
                   emp["hire_date"])
        rows.append({
            "emp_tag_id": f"ET{seq:012d}",
            "emp_id": emp["emp_id"],
            "tag_code": code,
            "tag_value": value,
            "confidence_score": round(conf, 4),
            # PPL17.assign_source 与 PPL16.assign_mode 是两套不同的枚举：
            # 打标方式讲「怎么打的」，打标来源讲「谁打的」。不能直接搬。
            "assign_source": _ASSIGN_SRC.get(t["assign_mode"], "系统规则"),
            "assigner_emp_id": emp.get("direct_manager_id", "") or emp["emp_id"],
            "effective_date": eff,
            "expire_date": eff + timedelta(days=int(months * 30.44)),
            "is_employee_confirmed": 1 if rng.random() < 0.7 else 0,
            "evidence_url": "",
            "review_date": _cap(eff + timedelta(days=180), C.REF_DATE),
            "tag_record_status": "生效",
        })

    # 技能标签：按岗位族匹配
    fam_skill = {"JF-TECH": ["SKL001", "SKL002"], "JF-ALGO": ["SKL003", "SKL004"],
                 "JF-QA": ["SKL004"], "JF-PROD": ["SKL004", "SKL005"],
                 "JF-SALES": ["SKL005"], "JF-CS": ["SKL005"],
                 "JF-PMO": ["SKL005"], "JF-OPS": ["SKL004"]}
    for e in live:
        pos = e.get("_position") or {}
        fam = pos.get("job_family_code", "")
        for code in fam_skill.get(fam, []):
            add(e, code, f"L{rng.randint(2, 5)}", "员工自评",
                rng.uniform(0.6, 0.95))
        if rng.random() < 0.55:
            add(e, "CMP001", f"L{rng.randint(2, 5)}", "人才盘点会",
                rng.uniform(0.65, 0.95))
        if rng.random() < 0.35:
            add(e, "CMP002", f"L{rng.randint(2, 5)}", "人才盘点会",
                rng.uniform(0.6, 0.9))
    # 身份标签
    for e in live:
        if e.get("employee_category") == "外包":
            add(e, "IDT003", "Y", "系统同步", 1.0)
        if rng.random() < 0.16:
            add(e, "IDT001", "Y", "系统同步", 1.0)
        if e.get("is_rehire") == 1:
            add(e, "IDT002", "Y", "系统同步", 1.0)
        if (e.get("_is_leader") or ""):
            add(e, "ORG003", "Y", "系统同步", 1.0)
    # 人才标签：高潜 12%、继任者 6%
    hi = rng.sample(live, min(int(len(live) * 0.12), len(live)))
    for e in hi:
        add(e, "TAL001", rng.choice(["高潜", "核心骨干"]), "人才盘点会",
            rng.uniform(0.7, 0.95))
        if rng.random() < 0.4:
            add(e, "TAL002", rng.choice(["就绪", "1-2年", "3年以上"]),
                "人才盘点会", rng.uniform(0.65, 0.9))
    # 风险标签
    for e in rng.sample(live, min(int(len(live) * 0.18), len(live))):
        add(e, "RISK001", rng.choice(["高", "中", "低"]), "模型预测",
            rng.uniform(0.55, 0.92))
    return rows


def build_status_history(employees, slices, rng):
    """PPL18 员工状态变更流水：建档 → 试用期 → 正式在职 →（离职）。"""
    rows = []
    seq = 0

    def add(emp, frm, to, eff, reason, days=0, unpaid=0):
        nonlocal seq
        seq += 1
        rows.append({
            "status_change_id": f"SS{seq:012d}",
            "emp_id": emp["emp_id"],
            "from_status": frm,
            "to_status": to,
            "effective_date": eff,
            "change_reason": reason,
            "related_change_id": "",
            "expected_duration_days": days,
            "is_unpaid": unpaid,
            "is_si_retained": 1 if unpaid else 0,
            "operator_emp_id": emp.get("hrbp_emp_id", ""),
            "approval_no": f"APV{seq:010d}",
        })

    regular_at = {}
    for s in slices:
        if s.get("change_type") == "转正":
            regular_at.setdefault(s["emp_id"], s["start_date"])
    for e in employees:
        hire = e["hire_date"]
        term = e.get("termination_date")
        # 建档时「变更前状态」是"无"——人还不存在，字典允许该字段取「空(建档)」，
        # 但要求必填 Y 不能留空字符串。用「空(建档)」这个字典原词表达。
        add(e, "空(建档)", "待入职",
            _floor(hire - timedelta(days=rng.randint(3, 20))),
            "入职建档")
        add(e, "待入职", "试用期", hire, "试用期开始")
        conv = regular_at.get(e["emp_id"])
        if conv or term:
            add(e, "试用期", "正式在职", conv or min(
                hire + timedelta(days=180), term), "转正")
        if term:
            add(e, "正式在职", "待离职", term - timedelta(days=30), "提交离职")
            add(e, "待离职", "已离职", term, "离职生效")
    return rows
