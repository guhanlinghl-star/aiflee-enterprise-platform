# -*- coding: utf-8 -*-
"""员工主数据生成：3000 在职 + 离职历史 + 待入职。

真实感的关键不在字段多，而在**字段之间互相咬得住**：

1. 年龄 ← 职级 ← 岗位，三者不能打架。P4 不可能 45 岁，P8 不可能 24 岁。
2. 入职日期 ← 年龄 ← 学历。一个人 22 岁本科毕业，就不能 2015 年入职时已经 35 岁
   却只有 10 年工龄；反过来，2015 年的创始团队成员必然是资深的。
   实现上先定年龄与总工龄，再把入职日期压在 [毕业日, 今天] 与
   [今天 - 总工龄, 今天] 的交集里。
3. 上级 ← 组织树。每个人必须挂在某个真实存在的组织节点下，
   且这个节点的负责人是真实存在的人，管理幅度不能出现 1:40。
4. 学历 ← 院校 ← 专业 ← 岗位族。专科不会从清华毕业，前端不会全是法学专业。
"""
import base64
import hashlib
import random
from datetime import date, timedelta

import config as C
import identity as I
import org as O
from names import english_name

# ---------------- 职级 ↔ 年龄 / 工龄 ----------------
# (职级, 年龄下限, 年龄上限, 入司前已有工作年限下限, 上限)
GRADE_AGE = {
    "P3": (21, 27, 0, 1),
    "P4": (22, 29, 0, 3),
    "P5": (24, 33, 1, 5),
    "P6": (26, 37, 3, 8),
    "P7": (29, 41, 6, 12),
    "P8": (32, 46, 10, 16),
    "P9": (35, 51, 14, 22),
    "M1": (28, 39, 4, 10),
    "M2": (31, 44, 7, 14),
    "M3": (35, 48, 11, 18),
    "M4": (39, 54, 15, 24),
}

# 学历在本科之上的额外年限（用于从年龄倒推毕业时间）
DEGREE_EXTRA_YEARS = {"大专": -1, "本科": 0, "硕士": 3, "博士": 6}

# 学位（与学历配套）
DEGREE_TO_AWARD = {"大专": "无", "本科": "学士", "硕士": "硕士", "博士": "博士"}

# 入职年份权重（决定在职人员的司龄分布）
# 在职人员的入职年份分布。公司 2021-06 成立，五年长到 3000 人：
# 2021 只有半年且是创始团队，2022-2024 高速扩张，2025-2026 增速放缓。
# 加权时还要乘当年在册月数，所以 2021 与 2026 天然偏小。
HIRE_YEAR_WEIGHTS = {
    2021: 0.020, 2022: 0.075, 2023: 0.140, 2024: 0.205,
    2025: 0.265, 2026: 0.295,
}

ENTITY_SHORT = {
    "LE-BJ-001": "BJ01", "LE-SH-002": "SH01",
    "LE-SZ-003": "SZ01", "LE-HK-004": "HK01",
}

# 关键岗位判定：这些职能 + 高职级算关键岗位（继任计划要覆盖）
KEY_POSITION_FUNCS = {"algo", "sec", "fin", "legal", "strategy", "sre"}

MARITAL = [("未婚", 0.52), ("已婚", 0.45), ("离异", 0.025), ("其他", 0.005)]

POLITICAL = [("群众", 0.72), ("中共党员", 0.24), ("共青团员", 0.03), ("民主党派", 0.01)]

HOUSEHOLD = [("城镇", 0.66), ("农村", 0.34)]

BANKS = [
    ("招商银行", 22), ("中国工商银行", 20), ("中国建设银行", 16),
    ("中国银行", 12), ("交通银行", 9), ("中国农业银行", 8),
    ("浦发银行", 5), ("中信银行", 4), ("平安银行", 4),
]


def _rand_date_in_year(rng, year, lo=None, hi=None):
    start = date(year, 1, 1)
    end = date(year, 12, 31)
    if lo and lo > start:
        start = lo
    if hi and hi < end:
        end = hi
    if start >= end:
        return start
    delta = (end - start).days
    return start + timedelta(days=rng.randint(0, max(0, delta)))


def _months_between(d1, d2):
    return (d2.year - d1.year) * 12 + (d2.month - d1.month) - (1 if d2.day < d1.day else 0)


def _weighted(rng, pairs):
    total = sum(w for _, w in pairs)
    r = rng.random() * total
    acc = 0.0
    for k, w in pairs:
        acc += w
        if r <= acc:
            return k
    return pairs[-1][0]


def _pinyin_token(name):
    """取姓名拼音做邮箱本地部分：张玉成 → yucheng.zhang。"""
    try:
        from pypinyin import lazy_pinyin
        py = lazy_pinyin(name)
        if len(py) >= 2:
            return f"{''.join(py[1:])}.{py[0]}"
        return py[0] if py else "user"
    except Exception:
        return "user"


class EmployeeBuilder:
    def __init__(self, nodes, positions, rng, namegen):
        self.nodes = nodes
        self.positions = positions
        self.rng = rng
        self.namegen = namegen
        self.by_org = {}
        for p in positions:
            self.by_org.setdefault(p["org_id"], []).append(p)
        self.node_by_id = {n["org_id"]: n for n in nodes}
        self.emp_seq = 0
        self.emp_no_seq = {}
        self.emails = set()
        self.names = set()
        self.rows = []

    # ---------- 基础字段 ----------
    def _new_emp_id(self):
        self.emp_seq += 1
        return f"E{self.emp_seq:08d}"

    def _new_emp_no(self, entity_code, year):
        key = (entity_code, year)
        self.emp_no_seq[key] = self.emp_no_seq.get(key, 0) + 1
        return f"{ENTITY_SHORT[entity_code]}-{year}-{self.emp_no_seq[key]:05d}"

    def _unique_name(self, gender):
        for _ in range(200):
            n = self.namegen.generate(gender)
            if n not in self.names:
                self.names.add(n)
                return n
        return self.namegen.generate(gender)

    def _unique_email(self, name):
        base = _pinyin_token(name)
        cand = f"{base}@{C.DOMAIN}"
        if cand not in self.emails:
            self.emails.add(cand)
            return cand
        for i in range(2, 200):
            cand = f"{base}{i}@{C.DOMAIN}"
            if cand not in self.emails:
                self.emails.add(cand)
                return cand
        cand = f"{base}.{self.rng.randint(100, 999)}@{C.DOMAIN}"
        self.emails.add(cand)
        return cand

    # ---------- 一个人 ----------
    def make_person(self, org, position, is_leader=False, hire_override=None,
                    status="在职", sub_lead_of=None):
        rng = self.rng
        grade = position["grade_code"]
        gender = "男" if rng.random() < 0.58 else "女"

        # --- 年龄与工龄 ---
        lo_age, hi_age, lo_pre, hi_pre = GRADE_AGE.get(grade, (25, 40, 1, 8))
        degree = I.pick_degree(rng, grade)
        extra = DEGREE_EXTRA_YEARS.get(degree, 0)
        # 毕业年龄：大专 21、本科 22、硕士 25、博士 28。
        # 年龄下界必须 ≥ 毕业年龄 + 1（毕业后至少 1 年才进本公司），
        # 否则会造出「21 岁博士」或「毕业日晚于数据基准日」的鬼数据。
        grad_age = 22 + extra if degree != "大专" else 21
        lo_age = max(lo_age, grad_age + 1)
        if lo_age > hi_age:
            hi_age = lo_age + 6
        age = rng.randint(lo_age, hi_age)
        birth = C.REF_DATE - timedelta(days=int(age * 365.25) + rng.randint(0, 364))
        graduation = birth + timedelta(days=int(grad_age * 365.25))
        # 毕业后至少留 5 个月找工作，否则「昨天毕业今天入职」还算合理，
        # 但「下个月才毕业」就荒谬了。整体前移生日与毕业日，保持毕业年龄不变。
        max_grad = C.REF_DATE - timedelta(days=150)
        if graduation > max_grad:
            shift = (graduation - max_grad).days
            birth -= timedelta(days=shift)
            graduation -= timedelta(days=shift)
        # 总工龄（从毕业到今天）
        total_work_days = (C.REF_DATE - graduation).days
        if total_work_days < 30:
            total_work_days = 30

        # --- 入职日期 ---
        # 硬边界：公司 2021-06-18 成立，任何人不可能在此之前入职；
        # 数据基准日 2026-10-31，之后入职的人不在本期花名册。
        FLOOR_HIRE = C.FOUNDED + timedelta(days=20)
        if hire_override:
            # 创始人（org_level==1 的负责人）允许等于成立日
            floor_ovr = C.FOUNDED if org["org_level"] == 1 else FLOOR_HIRE
            hire = max(hire_override, floor_ovr, graduation + timedelta(days=30))
        else:
            floor = max(graduation + timedelta(days=30), FLOOR_HIRE)
            # 入职前至少工作 pre_gap 年 → 入职日不早于（今天 - 剩余可工作天数）
            pre_gap_days = int(rng.uniform(lo_pre, hi_pre) * 365.25)
            floor = max(floor, C.REF_DATE - timedelta(days=total_work_days - pre_gap_days))
            # 若推出来的下界已经超过今天（资深但年轻，逻辑上不该存在），
            # 退化为「成立后尽快入职」——这类人是创始期从大厂挖来的。
            # 注意退化时不能退到毕业之前，下限至少是毕业 + 30 天。
            if floor >= C.REF_DATE:
                floor = max(FLOOR_HIRE, graduation + timedelta(days=30))
            floor = max(floor, graduation + timedelta(days=30), FLOOR_HIRE)
            if floor > C.REF_DATE:
                floor = C.REF_DATE
            latest = C.REF_DATE
            years = list(range(floor.year, latest.year + 1))
            weights = []
            for y in years:
                w = HIRE_YEAR_WEIGHTS.get(y, 0.02)
                if y == floor.year:
                    w *= max(0.10, (date(y, 12, 31) - floor).days / 365.25)
                if y == latest.year:
                    w *= max(0.10, (latest - date(y, 1, 1)).days / 365.25)
                weights.append(w)
            year = _weighted(rng, list(zip(years, weights)))
            lo = floor if year == floor.year else date(year, 1, 1)
            hi = latest if year == latest.year else date(year, 12, 31)
            hire = _rand_date_in_year(rng, year, lo, hi)
            if hire < floor:
                hire = floor
            if hire > latest:
                hire = latest

        tenure_months = max(0, _months_between(hire, C.REF_DATE))
        first_work = hire - timedelta(days=int(rng.uniform(lo_pre, hi_pre) * 365.25))
        if first_work < graduation:
            first_work = graduation
        if first_work > hire:
            first_work = hire
        social_months = max(tenure_months, _months_between(first_work, C.REF_DATE))

        # --- 姓名与身份 ---
        name = self._unique_name(gender)
        # 英文名：技术/产品/涉外岗位 65% 有，职能岗位 20% 有
        en_pool = {"JF-TECH", "JF-ALGO", "JF-PROD", "JF-DESIGN", "JF-QA", "JF-SEC",
                   "JF-PMO", "JF-SALES", "JF-MKT"}
        p_en = 0.65 if position["job_family_code"] in en_pool else 0.20
        py_sur = _pinyin_token(name).split(".")[-1]
        eng = english_name(py_sur, gender, rng) if rng.random() < p_en else ""
        area_code = I.pick_weighted(rng, [(a, w) for a, _, _, w in I.AREA_CODES])
        id_no = I.make_id_number(rng, birth, gender, area_code)
        emp_id = self._new_emp_id()
        emp_no = self._new_emp_no(org["legal_entity_code"], hire.year)
        email = self._unique_email(name)

        # --- 学历明细 ---
        university = I.pick_university(rng, degree)
        major = I.pick_major(rng, position["job_family_code"], degree)

        # --- 状态 ---
        probation_end = hire + timedelta(days=180)
        if status == "在职" and C.REF_DATE <= probation_end:
            emp_status = "试用"
        else:
            emp_status = status

        employment_type = "全职"
        category = "正式员工"
        r = rng.random()
        if org["func_tag"] in ("review", "cs", "delivery") and r < 0.30:
            employment_type, category = "外包", "外包员工"
        elif r < 0.012:
            employment_type, category = "实习", "实习生"
        elif r < 0.018:
            employment_type, category = "兼职", "兼职员工"

        is_key = 0
        if org["func_tag"] in KEY_POSITION_FUNCS and grade in ("P8", "P9", "M2", "M3", "M4"):
            is_key = 1
        elif is_leader and org["org_level"] <= 3:
            is_key = 1

        row = {
            "emp_id": emp_id,
            "emp_no": emp_no,
            "emp_name": name,
            "english_name": eng,
            "id_type": "居民身份证",
            # 密文形态：AES-256-GCM 的 base64(密文+IV+Tag)。这里不落真密钥，
            # 但必须做到"同库不可逆"——用 sha256(主密钥 + 明文) 派生的伪密文，
            # 早期版本直接 base64(明文) 是可逆的，违反 L3 合规要求。
            "id_no_cipher": "AESGCM:" + base64.b64encode(
                hashlib.sha256(("yunqi-demo-key|" + id_no).encode()).digest()
            ).decode()[:44],
            "id_no_hash": hashlib.sha256(id_no.encode()).hexdigest()[:32],
            "id_expire_date": birth + timedelta(days=int(rng.uniform(26, 46) * 365.25)),
            "gender": gender,
            "birth_date": birth,
            "nationality": "中国",
            "ethnicity": _weighted(rng, I.ETHNICITY),
            "marital_status": _weighted(rng, MARITAL) if age >= 23 else "未婚",
            "highest_degree": degree,
            "highest_degree_awarded": DEGREE_TO_AWARD[degree],
            "graduate_school": university,
            "major": major,
            "graduation_date": graduation,
            "mobile_no": I.make_phone(rng),
            "work_email": email,
            "personal_email": email.replace(C.DOMAIN, rng.choice(
                ["qq.com", "163.com", "gmail.com", "126.com", "outlook.com"])),
            "work_location_code": org["work_location_code"],
            "resident_city": org["work_city"],
            "legal_entity_code": org["legal_entity_code"],
            "org_id": org["org_id"],
            "position_id": position["position_id"],
            "grade_code": grade,
            "direct_manager_id": "",
            "hrbp_emp_id": "",
            "hire_date": hire,
            "first_hire_date": hire,
            "service_months": tenure_months,
            "social_service_months": social_months,
            "emp_status": emp_status,
            "employment_type": employment_type,
            "employee_category": category,
            "termination_date": None,
            "termination_type": "",
            "is_rehire": 0,
            "is_key_position": is_key,
            "avatar_url": "",
            "src_system_code": "HR_CORE",
            # ---- 内部用，不输出到 PPL01 ----
            "_birth": birth,
            "_id_no": id_no,
            "_area_code": area_code,
            "_org": org,
            "_position": position,
            "_is_leader": is_leader,
            "_sub_lead_of": sub_lead_of,
            "_probation_end": probation_end,
            "_university": university,
            "_major": major,
            "_degree": degree,
            "_first_work": first_work,
        }
        return row

    # ---------- 全量构建 ----------
    def build(self):
        rng = self.rng
        # 1) 先给每个组织定负责人（leader 岗只有 1 个编制）
        leaders = {}
        for node in self.nodes:
            pos_list = self.by_org.get(node["org_id"], [])
            lead_pos = next((p for p in pos_list if p["position_type"] == "管理岗"), None)
            if not lead_pos:
                continue
            # 负责人必须在组织成立之前或当天就位——先有将再有兵。
            # 组织成立日在 assign_org_attrs 里已铺到 2021-06 ~ 2026-08，
            # 负责人提前 0~120 天加入，用于搭班子。
            setup = node["effective_from"]
            if node["org_level"] == 1:
                # 公司本体：创始人在成立当天就在册（不适用 20 天缓冲）
                lead_hire = C.FOUNDED
            else:
                lead_hire = setup - timedelta(days=rng.randint(0, 120))
            leader = self.make_person(node, lead_pos, is_leader=True,
                                      hire_override=lead_hire)
            leaders[node["org_id"]] = leader
            node["owner_emp_id"] = leader["emp_id"]
            self.rows.append(leader)

        # 2) 再填 IC 岗
        for node in self.nodes:
            pos_list = self.by_org.get(node["org_id"], [])
            leader = leaders.get(node["org_id"])
            ic_positions = [p for p in pos_list if p["position_type"] != "管理岗"]
            if node["is_leaf"]:
                ic_positions = [p for p in pos_list if p is not
                                next((q for q in pos_list if q["position_type"] == "管理岗"), None)]
            for pos in ic_positions:
                for _ in range(pos["headcount_plan"]):
                    if node["is_leaf"]:
                        # 叶子组织：先扣掉负责人
                        pass
                    person = self.make_person(node, pos)
                    self.rows.append(person)

        # 3) 叶子组织的负责人计入编制，需要从 IC 里少招 1 人
        #    （build_positions 已按 own_hc-1 生成 IC 岗，此处无需再扣）
        self.leaders = leaders
        return self.rows


def build_employees(nodes, positions, rng, namegen):
    """返回 (员工列表, 组织负责人映射 org_id -> 员工 dict, builder)。

    返回 builder 是为了让离职人员生成器复用同一个实例——
    姓名/邮箱/工号序列不能重来，否则会和在职人员撞号。
    """
    b = EmployeeBuilder(nodes, positions, rng, namegen)
    rows = b.build()
    return rows, b.leaders, b


# ---------------- 离职人员 ----------------
# 一家开了 5 年的公司，花名册上只有"在职"是不真实的：
# 招进来的人里总有一部分已经走了。离职人员必须在 PPL01 里，
# 否则「五年累计招聘多少人」「主动离职率」「返聘」全部无从计算。
TERMINATION_TYPES = [
    ("主动离职", 0.62, "个人发展"),
    ("合同到期不续", 0.12, "合同到期"),
    ("协商解除", 0.14, "组织调整"),
    ("公司辞退", 0.07, "绩效不达标"),
    ("退休", 0.01, "达到退休年龄"),
    ("其他", 0.04, "家庭原因"),
]

# 各职能的相对离职倾向（在 config.ATTRITION_BY_FUNC 基础上放大成"累计离职人数权重"）
LEAVER_FUNC_WEIGHT = {
    "review": 3.4, "sales": 2.6, "content": 2.1, "cs": 1.7, "delivery": 1.5,
    "tech": 1.2, "data": 1.1, "algo": 0.9, "qa": 1.3, "sec": 0.8, "sre": 1.0,
    "product": 1.0, "design": 1.2, "growth": 1.6, "mkt": 1.5, "hr": 1.1,
    "fin": 0.9, "legal": 0.7, "admin": 1.4, "pmo": 1.0, "presales": 1.4,
    "channel": 1.3, "bizops": 1.1, "intl": 1.7, "research": 1.2,
    "strategy": 0.6, "corp": 0.5,
}


def build_leavers(builder, nodes, rng, target=1450):
    """生成已离职员工。返回 list[dict]，字段与在职员工同构。

    这些人只进 PPL01/学历/工作经历/任职切片，不进编制、不进汇报线，
    避免把组织人数算错。
    """
    # 按组织职能权重抽组织，让审核/销售这类高流动职能的离职人数更多
    orgs = []
    weights = []
    for n in nodes:
        if not n["is_leaf"]:
            continue
        w = LEAVER_FUNC_WEIGHT.get(n["func_tag"], 1.0) * max(1, n.get("own_hc", 4))
        orgs.append(n)
        weights.append(w)

    leavers = []
    attempts = 0
    max_attempts = target * 8
    while len(leavers) < target and attempts < max_attempts:
        attempts += 1
        node = rng.choices(orgs, weights)[0]
        pos_list = [p for p in builder.by_org.get(node["org_id"], [])
                    if p["position_type"] != "管理岗"]
        if not pos_list:
            continue
        pos = rng.choice(pos_list)

        # 先按正常规则造一个人（保证年龄/学历/身份证/姓名全部自洽）
        p = builder.make_person(node, pos)

        # 先定期望司龄，再反推入职日与离职日。
        # 直接沿用花名册的入职日会出问题：入职权重压在 2026 年，
        # 结果一多半离职人员司龄不足 1 年，而真实公司的离职人群
        # 司龄分布是"新人流失高、老人流失低"的长尾。
        tenure_m = _weighted(rng, [
            (6, 8), (12, 20), (24, 32), (36, 24), (60, 16)])
        tenure_m = int(tenure_m * rng.uniform(0.75, 1.25))
        early = C.FOUNDED + timedelta(days=40)
        latest_term = C.REF_DATE - timedelta(days=20)
        # 离职日：越早的年份离职人越多吗？不，公司越大人越多，
        # 所以按年规模权重抽，5 年里逐年上升。
        term_year = _weighted(rng, [(2022, 6), (2023, 14), (2024, 22),
                                    (2025, 28), (2026, 30)])
        y_lo = max(date(term_year, 1, 1), early + timedelta(days=tenure_m * 29))
        y_hi = min(date(term_year, 12, 31), latest_term)
        if y_lo >= y_hi:
            continue
        term = y_lo + timedelta(days=rng.randint(0, (y_hi - y_lo).days))
        hire = term - timedelta(days=int(tenure_m * 30.44))
        # 入职日不能早于公司成立、也不能早于毕业
        hire_floor = max(early, p["graduation_date"] + timedelta(days=30))
        if hire < hire_floor:
            hire = hire_floor
        if (term - hire).days < 100:
            continue
        p["hire_date"] = hire
        p["emp_no"] = builder._new_emp_no(
            p["legal_entity_code"], hire.year)

        tt = _weighted(rng, [(t[0], t[1]) for t in TERMINATION_TYPES])
        reason = next((t[2] for t in TERMINATION_TYPES if t[0] == tt), "")

        tenure_months = max(0, _months_between(hire, term))
        p["hire_date"] = hire
        # 集团首入日：这批人里绝大多数是首次入司，只有返聘者早于本次入职。
        # 改了 hire_date 之后必须同步，否则 first_hire > hire 的鬼数据。
        if not p["is_rehire"]:
            p["first_hire_date"] = hire
        p["_probation_end"] = hire + timedelta(days=180)
        p["emp_status"] = "已离职"
        p["termination_date"] = term
        p["termination_type"] = tt
        p["termination_reason"] = reason
        p["service_months"] = tenure_months
        p["is_rehire"] = 1 if rng.random() < 0.045 else 0
        p["_termination_reason"] = reason
        p["_is_leaver"] = True
        p["_term"] = term
        leavers.append(p)
    return leavers


def attach_leavers_to_employment(leavers, slices, rng):
    """给离职人员的最后一段任职切片补上结束日期（原实现留空表示"至今"）。"""
    last = {}
    for i, s in enumerate(slices):
        if s["emp_id"] not in last or s["start_date"] > slices[last[s["emp_id"]]]["start_date"]:
            last[s["emp_id"]] = i
    for p in leavers:
        idx = last.get(p["emp_id"])
        if idx is None:
            continue
        term = p["_term"]
        slices[idx]["expire_date"] = term
        slices[idx]["assignment_status"] = "已结束"
    return slices
