# -*- coding: utf-8 -*-
"""项目域：项目主数据、里程碑、任务、工时明细、人力成本分摊。

真实感的核心是**工时不是随机数**：
1. 只有 tech/algo/data/qa/pmo/delivery/presales/sec/sre/product/design 这些
   职能才填工时（FUNC_PROFILE.timesheet），审核和销售不填；
2. 一个人一天工时合计 ≤ 24 小时且通常 6~11 小时，跨项目才有"多项目日"；
3. 项目有生命周期——不是 30 个项目都从 2024 年跑到今天，
   立项、结项、暂停、取消各有比例，且结项项目不再产生工时；
4. 项目投入人数与项目规模挂钩，不是所有人都被平均摊到所有项目。
"""
import random
from collections import defaultdict
from datetime import date, datetime, timedelta

import config as C
import common as K
import registry as R

# 项目分类（对应 PRJ02）
CATEGORIES = [
    ("PC-RD", "研发项目", None, 1, "A", "研发类项目，走标准敏捷流程", 0),
    ("PC-RD-INFRA", "基础设施", "PC-RD", 2, "A", "底层平台/中间件/数据库建设", 0),
    ("PC-RD-APP", "应用研发", "PC-RD", 2, "A", "面向业务的应用功能开发", 0),
    ("PC-RD-AI", "AI与算法", "PC-RD", 2, "A", "模型训练、算法优化、智能应用", 0),
    ("PC-RD-LLM", "大语言模型", "PC-RD-AI", 3, "S", "基座/领域大模型训练、对齐、推理优化", 0),
    ("PC-RD-MM", "多模态模型", "PC-RD-AI", 3, "S", "图文音视频跨模态理解与生成", 0),
    ("PC-RD-EMB", "具身智能", "PC-RD-AI", 3, "S", "机器人本体、运动控制、感知决策闭环", 0),
    ("PC-DELIV", "客户交付", None, 1, "B", "对客交付实施项目，通常可计费", 1),
    ("PC-IMPL", "实施部署", "PC-DELIV", 2, "B", "SaaS 产品对客部署与配置", 1),
    ("PC-CUSTOM", "定制开发", "PC-DELIV", 2, "B", "按客户需求定制开发", 1),
    ("PC-INT", "内部运营", None, 1, "C", "内部效率/管理类项目", 0),
    ("PC-INT-SYS", "内部系统", "PC-INT", 2, "C", "HR/财务/审批等内部系统建设", 0),
    ("PC-MKT", "市场活动", None, 1, "C", "品牌活动、发布会、增长campaign", 0),
    ("PC-SEC", "安全合规", None, 1, "A", "等保、隐私合规、安全治理", 0),
    ("PC-DATA", "数据治理", None, 1, "B", "数仓建设、指标治理、数据质量", 0),
]

# 分类 → 是否可计费（直接取 CATEGORIES 第 7 列，单一事实来源）
CATEGORY_BILLABLE = {c[0]: c[6] for c in CATEGORIES}

# 项目名称词库：用"业务对象 + 动作 + 形态"拼，避免 "项目A/项目B"
PROJECT_SUBJECTS = {
    "PC-RD-APP": ["交易链路", "会员体系", "消息中台", "内容分发", "搜索体验",
                  "推荐位", "支付收银", "账号体系", "订单履约", "客服工单"],
    "PC-RD-INFRA": ["容器平台", "服务网格", "分布式存储", "数据库代理", "配置中心",
                    "网关", "链路追踪", "混沌工程", "多活容灾", "成本治理"],
    "PC-RD-AI": ["推荐模型", "搜索排序", "内容理解", "智能客服", "风控模型",
                 "大模型应用", "多模态检索", "用户画像", "广告出价", "代码助手"],
    # 大语言模型：预训练/继续预训练、对齐、推理加速、领域微调、Agent 化
    "PC-RD-LLM": ["千亿参数基座预训练", "领域继续预训练", "指令微调与RLHF对齐",
                  "长上下文扩展", "MoE稀疏专家改造", "推理引擎加速",
                  "模型量化压缩", "Agent工具调用框架", "RAG检索增强",
                  "模型评测基准", "安全对齐与红队", "代码大模型"],
    # 多模态：视觉-语言、语音、视频、生成
    "PC-RD-MM": ["图文对比学习", "视觉指令微调", "视频理解时序建模",
                 "语音识别与合成", "多模态检索召回", "文生图扩散模型",
                 "文档版面理解", "OCR结构化抽取", "跨模态对齐",
                 "多模态RAG", "实时视频问答", "数字人驱动"],
    # 具身智能：本体、控制、感知、仿真、数据
    "PC-RD-EMB": ["四足机器人运动控制", "人形机器人全身控制", "机械臂抓取策略",
                  "视觉-语言-动作模型VLA", "强化学习仿真训练",
                  "多传感器融合感知", "室内自主导航", "遥操作数据采集",
                  "具身数据引擎", "灵巧手操作", "仿真到真机迁移",
                  "机器人调度系统"],
    "PC-IMPL": ["华东制造客户", "华南零售客户", "华北金融客户", "西南能源客户",
                "头部物流客户", "连锁餐饮客户"],
    "PC-CUSTOM": ["数据看板定制", "审批流定制", "报表引擎", "权限体系", "单点登录"],
    "PC-INT-SYS": ["薪酬核算系统", "招聘系统", "费控系统", "资产管理系统",
                   "电子签平台", "数据资产目录"],
    "PC-MKT": ["年度发布会", "行业白皮书", "开发者大会", "品牌焕新", "增长实验"],
    "PC-SEC": ["等保三级", "数据分类分级", "隐私合规", "密钥管理", "漏洞治理"],
    "PC-DATA": ["指标体系", "实时数仓", "主数据治理", "数据质量", "埋点治理"],
}

PROJECT_SUFFIX = {
    "PC-RD-APP": ["重构", "二期", "性能优化", "灰度改造", "体验升级", "国际化"],
    "PC-RD-INFRA": ["建设", "升级", "迁移", "降本专项", "高可用改造"],
    "PC-RD-AI": ["迭代", "冷启动优化", "效果提升", "工程化", "上线"],
    "PC-RD-LLM": ["一期", "二期", "效果攻坚", "推理降本", "上线"],
    "PC-RD-MM": ["一期", "二期", "效果提升", "产品化", "上线"],
    "PC-RD-EMB": ["原型验证", "一代机", "小批量试点", "场景落地", "迭代"],

    "PC-IMPL": ["实施", "上线", "二期推广", "扩容"],
    "PC-CUSTOM": ["开发", "交付", "改造"],
    "PC-INT-SYS": ["建设", "上线", "替换"],
    "PC-MKT": ["策划与执行", "落地", "复盘优化"],
    "PC-SEC": ["建设", "认证", "整改"],
    "PC-DATA": ["建设", "治理专项", "平台化"],
}

# 各职能参与项目的概率（谁会被拉进项目）
PROJECT_FUNCS = {
    "tech": 0.95, "algo": 0.90, "data": 0.88, "qa": 0.90, "pmo": 0.95,
    "delivery": 0.90, "presales": 0.55, "sec": 0.35, "sre": 0.45,
    "product": 0.80, "design": 0.65, "content": 0.20, "review": 0.05,
    "sales": 0.10, "cs": 0.20, "mkt": 0.25, "hr": 0.10, "fin": 0.10,
    "legal": 0.05, "admin": 0.05, "intl": 0.30, "growth": 0.30,
    "bizops": 0.15, "channel": 0.10, "research": 0.30, "strategy": 0.10,
    "bg": 0.05, "corp": 0.05,
}

# 项目角色（对应 PRJ03）
ROLES = [
    ("PR-PM", "项目经理", "管理", "JF-PMO", 1),
    ("PR-PO", "产品负责人", "管理", "JF-PROD", 1),
    ("PR-TL", "技术负责人", "技术", "JF-TECH", 1),
    ("PR-DEV", "开发工程师", "技术", "JF-TECH", 0),
    ("PR-ALGO", "算法工程师", "技术", "JF-ALGO", 0),
    ("PR-QA", "测试工程师", "技术", "JF-QA", 0),
    ("PR-DESIGN", "设计师", "设计", "JF-DESIGN", 0),
    ("PR-DATA", "数据工程师", "技术", "JF-ALGO", 0),
    ("PR-OPS", "实施顾问", "交付", "JF-PMO", 0),
    ("PR-OPSM", "运维工程师", "技术", "JF-TECH", 0),
]

# PRJ10.task_type 的完整枚举（字典顺序，禁止自造值）
TASK_TYPES = ["需求分析", "方案设计", "编码开发", "单元测试", "集成联调",
              "系统测试", "上线发布", "线上运维", "故障处理", "技术评审",
              "需求评审", "文档编写", "项目管理", "会议沟通", "招聘面试",
              "培训学习", "售前支持"]

# 任务类型 → 出现权重：编码/联调/文档是工时的绝对主体，面试/培训是长尾
TASK_WEIGHTS = [
    ("编码开发", 30), ("集成联调", 12), ("需求分析", 9), ("方案设计", 8),
    ("单元测试", 7), ("系统测试", 7), ("技术评审", 5), ("文档编写", 5),
    ("故障处理", 4), ("线上运维", 4), ("需求评审", 4), ("项目管理", 3),
    ("会议沟通", 3), ("上线发布", 2), ("培训学习", 1), ("售前支持", 1),
    ("招聘面试", 1),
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


def _cap_day(d, hi=None):
    """事实类日期夹取：不得晚于基准日（计划/预测/到期类字段除外）。

    审计 C2 会把这些"已经发生的日期"跟 REF_DATE 比，晚一天就报错，
    所以生成侧一律用本函数收口，而不是各生成器自己 min()。
    """
    if d is None:
        return None
    hi = hi or C.REF_DATE
    return d if d <= hi else hi


def _weighted4(rng, items):
    """按第 2 列权重挑出整条元组（云资源是 4 元组，_weighted 只返回首列）。"""
    return _weighted(rng, [(it, it[1]) for it in items])


def build_projects(employees, nodes, rng):
    """生成项目主数据。数量与公司规模匹配：3000 人公司约 90~130 个在管项目。"""
    node_by_id = {n["org_id"]: n for n in nodes}
    emps_by_func = {}
    for e in employees:
        emps_by_func.setdefault(e["_org"]["func_tag"], []).append(e)

    # PM 池：PMO + 交付 + 部分资深研发
    pms = [e for e in employees if e["_org"]["func_tag"] in ("pmo", "delivery")
           and e["grade_code"] in ("P6", "P7", "P8", "M1", "M2")]
    # 产品负责人池
    pos = [e for e in employees if e["_org"]["func_tag"] == "product"
           and e["grade_code"] in ("P6", "P7", "P8")]

    projects = []
    pid = 0
    # 项目名称全局唯一（审计 E1 会查重）：同类别里重名时改用"主体系列-罗马序"。
    used_names = set()
    # 5 年公司累计立项 148 个：早期项目多已结项，2025-2026 的在管项目
    # 才是在职工时的主要去处。这个数量级对应 3000 人公司约 60~80 个在手项目。
    plan = [
        ("PC-RD-APP", 34), ("PC-RD-INFRA", 18), ("PC-RD-AI", 14),
        # 2024 年起押注的三条主线，项目密度高于传统推荐/搜索：
        # 大语言模型 16 个（基座+对齐+推理+Agent+RAG 都要立项）
        # 多模态 11 个、具身智能 9 个（硬件+算法+数据，周期长、里程碑多）
        ("PC-RD-LLM", 16), ("PC-RD-MM", 11), ("PC-RD-EMB", 9),
        ("PC-IMPL", 24), ("PC-CUSTOM", 12), ("PC-INT-SYS", 9),
        ("PC-MKT", 9), ("PC-SEC", 7), ("PC-DATA", 13),
    ]
    for cat, count in plan:
        subjects = PROJECT_SUBJECTS[cat]
        suffixes = PROJECT_SUFFIX[cat]
        for i in range(count):
            pid += 1
            subj = subjects[i % len(subjects)]
            suf = rng.choice(suffixes)
            name = f"{subj}{suf}"
            if name in used_names:
                # 同一主体+同一后缀撞名：换成"主体（序号）"，序号按撞名次数递增
                k = 2
                while f"{subj}（{k}）" in used_names:
                    k += 1
                name = f"{subj}（{k}）"
            used_names.add(name)
            # 起止日期：项目分布在 5 年窗口内，多数在 2025-2026
            # 立项年份：公司 2021 年中成立，2022 起步、2023-2024 铺量、
            # 2025-2026 是当前在管项目的主体
            year = rng.choices([2022, 2023, 2024, 2025, 2026],
                               [0.04, 0.11, 0.19, 0.31, 0.35])[0]
            start = date(year, rng.randint(1, 12), rng.randint(1, 28))
            if start < C.FOUNDED + timedelta(days=60):
                start = C.FOUNDED + timedelta(days=rng.randint(60, 120))
            dur = rng.choice([60, 90, 120, 150, 180, 240, 300, 365])
            planned_end = start + timedelta(days=dur)

            # 生命周期状态（取值严格取自 PRJ01.lifecycle_status 枚举）
            if planned_end < C.REF_DATE - timedelta(days=30):
                status = rng.choices(["已结项", "已终止"], [0.88, 0.12])[0]
            elif start > C.REF_DATE:
                status = rng.choices(["待立项", "立项审批中", "已立项"],
                                     [0.15, 0.25, 0.60])[0]
            else:
                status = rng.choices(
                    ["进行中", "延期", "暂停", "待验收", "已验收"],
                    [0.58, 0.18, 0.07, 0.12, 0.05])[0]

            # 实际开始日必须有实际发生：未立项、或计划开工日在基准日之后的，
            # 都还没真开工，不能填 actual_start（否则出现"未来开工"的鬼数据）
            actual_start = None if (status in ("待立项", "立项审批中")
                                    or start > C.REF_DATE) else start
            actual_end = None
            if status in ("已结项", "已归档"):
                actual_end = min(planned_end + timedelta(days=rng.randint(-20, 45)),
                                 C.REF_DATE)
            elif status == "已终止":
                actual_end = start + timedelta(days=rng.randint(30, max(31, dur)))

            # 项目规模 → 预算与投入。
            # 大模型/多模态/具身智能是重投入方向：算力、数据标注、机器人本体
            # 都不是小项目能cover的，规模分布整体右移，预算单价也更高。
            if cat in ("PC-RD-LLM", "PC-RD-MM", "PC-RD-EMB"):
                scale = rng.choices(["S", "M", "L", "XL"],
                                    [0.06, 0.26, 0.46, 0.22])[0]
                mult = {"PC-RD-LLM": 2.2, "PC-RD-MM": 1.8, "PC-RD-EMB": 2.6}[cat]
            else:
                scale = rng.choices(["S", "M", "L", "XL"],
                                    [0.30, 0.42, 0.22, 0.06])[0]
                mult = 1.0
            budget = {"S": (30, 120), "M": (120, 400), "L": (400, 1200),
                      "XL": (1200, 3000)}[scale]
            budget_amount = round(rng.uniform(*budget) * 10000 * mult, 2)
            pm = rng.choice(pms) if pms else None
            po = rng.choice(pos) if pos and cat.startswith("PC-RD") else None
            owner_org = node_by_id[pm["org_id"]] if pm else nodes[4]

            # 项目类型（PRJ01.project_type 十值枚举）
            ptype = {
                "PC-RD-INFRA": "基础设施", "PC-RD-APP": "自研产品",
                "PC-RD-AI": "自研产品", "PC-RD-LLM": "战略攻坚",
                "PC-RD-MM": "战略攻坚", "PC-RD-EMB": "技术预研",
                "PC-IMPL": "客户定制",
                "PC-CUSTOM": "客户定制", "PC-INT-SYS": "内部工具",
                "PC-MKT": "市场活动支撑", "PC-SEC": "合规改造",
                "PC-DATA": "数据治理",
            }.get(cat.rstrip(), "自研产品")
            if cat not in ("PC-RD-INFRA", "PC-RD-APP", "PC-RD-AI",
                          "PC-RD-LLM", "PC-RD-MM", "PC-RD-EMB", "PC-IMPL",
                           "PC-CUSTOM", "PC-INT-SYS", "PC-MKT", "PC-SEC", "PC-DATA"):
                ptype = rng.choice(["自研产品", "技术预研", "战略攻坚", "运维保障"])

            # 项目来源（八值枚举）
            src = {
                "PC-RD-APP": ["产品规划", "公司战略拆解"],
                "PC-RD-INFRA": ["技术债务清理", "公司战略拆解"],
                "PC-RD-AI": ["公司战略拆解", "产品规划"],
                "PC-RD-LLM": ["公司战略拆解"], "PC-RD-MM": ["公司战略拆解"],
                "PC-RD-EMB": ["公司战略拆解", "生态合作引入"],
                "PC-IMPL": ["客户合同"], "PC-CUSTOM": ["客户合同"],
                "PC-INT-SYS": ["内部效率提案"], "PC-MKT": ["产品规划"],
                "PC-SEC": ["监管合规要求"], "PC-DATA": ["公司战略拆解",
                                                       "内部效率提案"],
            }.get(cat, ["内部效率提案", "生态合作引入"])
            source = rng.choice(src)

            # 可计费性由分类字典第 7 列（billable 标记）决定，不要用字符串
            # 判断——"PC-IMPL" 不含 "DELIV" 也不等于 "PC-CUSTOM"，早前用
            # `"DELIV" in cat or cat == "PC-CUSTOM"` 把 24 个实施部署项目漏掉了，
            # 可计费工时占比被压到 3.8%（正常应 12%~18%）。
            is_billable = CATEGORY_BILLABLE.get(cat.rstrip(), 0)
            charge_mode = ""
            if is_billable:
                charge_mode = rng.choices(
                    ["人天单价", "固定总价", "里程碑付款", "人时单价", "成本加成"],
                    [0.34, 0.30, 0.20, 0.10, 0.06])[0]

            if status in ("已结项", "已终止"):
                close_reason = rng.choices(
                    ["交付完成验收通过", "目标达成提前结项", "预算耗尽终止",
                     "战略调整终止", "需求取消终止", "转为运维"],
                    [0.62, 0.16, 0.07, 0.07, 0.05, 0.03])[0]
            else:
                close_reason = ""

            projects.append({
                "project_code": f"PRJ{pid:05d}",
                "project_name": name,
                "project_short_name": name[:12],
                "category_code": cat,
                "project_type": ptype,
                "priority": rng.choices(["P0", "P1", "P2", "P3"], [0.08, 0.30, 0.44, 0.18])[0],
                "lifecycle_status": status,
                "project_source": source,
                "sponsor_emp_id": po["emp_id"] if po else (pm["emp_id"] if pm else ""),
                "pm_emp_id": pm["emp_id"] if pm else "",
                "product_code": "",
                "business_line_code": f"BL{owner_org['org_id'][-2:]}",
                "customer_code": "",
                "contract_no": "",
                "org_id": owner_org["org_id"],
                "cost_center_code": owner_org.get("cost_center_code", ""),
                "legal_entity_code": owner_org["legal_entity_code"],
                "planned_start_date": start,
                "planned_end_date": planned_end,
                "actual_start_date": actual_start,
                "actual_end_date": actual_end,
                "planned_effort_pm": round(rng.uniform(
                    *{"S": (0.5, 2), "M": (2, 6), "L": (6, 15), "XL": (15, 35)}[scale]
                ) * (1.6 if cat in ("PC-RD-LLM", "PC-RD-MM", "PC-RD-EMB") else 1.0), 1),
                "budget_total_amount": budget_amount,
                "currency": "CNY",
                "is_billable": is_billable,
                "charge_mode": charge_mode,
                "scale_level": {"S": "小", "M": "中", "L": "大", "XL": "超大"}[scale],
                "risk_level": rng.choices(["低", "中", "高", "极高"],
                                          [0.44, 0.38, 0.14, 0.04])[0],
                "close_reason": close_reason,
                "visibility_scope": rng.choices(
                    ["项目组可见", "业务线可见", "全员可见", "仅管理层"],
                    [0.62, 0.24, 0.10, 0.04])[0] if scale not in ("L", "XL") else
                    rng.choices(["业务线可见", "全员可见", "仅管理层"],
                                [0.55, 0.35, 0.10])[0],
                "_cat": cat, "_scale": scale, "_status": status, "_ptype": ptype,
                "_start": start, "_end": planned_end,
                "_budget": budget_amount,
                "_billable": is_billable, "_charge": charge_mode,
            })
    return projects


def build_milestones(projects, employees, rng):
    """里程碑：每个项目 3~6 个，计划/承诺/预测/实际四个日期，带延期天数。

    里程碑类型与状态严格取自 PRJ07 枚举（立项类/需求类/开发类/测试类/
    发布类/验收类/结项类/合规类；未开始/进行中/已达成/已延期/已取消/已合并），
    状态与项目生命周期联动——结项项目的最后一个里程碑才可能"已合并"。
    """
    rows = []
    mid = 0
    templates = [
        ("需求评审通过", "需求类"), ("技术方案定稿", "开发类"),
        ("开发完成", "开发类"), ("测试通过", "测试类"),
        ("上线发布", "发布类"), ("项目结项", "结项类"),
    ]
    for p in projects:
        n = rng.randint(3, 6)
        picks = templates[:n] if n <= 6 else templates
        span = max((p["_end"] - p["_start"]).days, 30)
        for i, (mname, mtype) in enumerate(picks):
            mid += 1
            planned = p["_start"] + timedelta(days=int(span * (i + 1) / (n + 0.5)))
            committed = planned + timedelta(days=rng.choice([0, 0, 0, -3, 3, 7]))
            delay = rng.choices([0, 0, 0, 1, 2, 5, 8, 15, 25],
                                [0.30, 0.15, 0.10, 0.10, 0.10, 0.10, 0.07, 0.05, 0.03])[0]
            forecast = planned + timedelta(days=delay)
            actual = None
            mstatus = "未开始"
            delay_real = None
            if p["_status"] in ("已结项", "已验收", "已归档"):
                # 已结项项目：里程碑必须全部终态（已达成或已合并）
                if i == len(picks) - 1 and p["_status"] == "已结项" and rng.random() < 0.18:
                    mstatus = "已合并"
                else:
                    actual = _cap_day(forecast + timedelta(days=rng.randint(-3, 5)))
                    mstatus = "已达成"
                    delay_real = (actual - planned).days
            elif p["_status"] == "已终止":
                if planned < C.REF_DATE and rng.random() < 0.55:
                    actual = _cap_day(planned + timedelta(days=rng.randint(0, 20)))
                    mstatus = "已达成"
                    delay_real = (actual - planned).days
                else:
                    mstatus = "已取消"
            elif planned < C.REF_DATE:
                # 计划已过：78% 已达成，其余卡在"已延期"
                if rng.random() < 0.78:
                    actual = _cap_day(forecast + timedelta(days=rng.randint(-2, 4)))
                    mstatus = "已达成"
                    delay_real = (actual - planned).days
                else:
                    mstatus = "已延期"
                    delay_real = (C.REF_DATE - planned).days
            elif planned < C.REF_DATE + timedelta(days=30):
                mstatus = "进行中"
            else:
                mstatus = "未开始"

            # 字典/审计口径：delay_days = max(0, (actual or forecast) - planned)
            # 不能用随机的 delay 值，也不能保留负数（提前完成记 0 天延期）
            delay_real = max(0, ((actual or forecast) - planned).days)
            rows.append({
                "milestone_id": f"MS{mid:06d}",
                "project_code": p["project_code"],
                "milestone_seq": i + 1,
                "milestone_name": mname,
                "milestone_type": mtype,
                "planned_date": planned,
                "committed_date": committed,
                "forecast_date": forecast,
                "actual_date": actual,
                "milestone_status": mstatus,
                "delay_days": delay_real,
                "owner_emp_id": p["pm_emp_id"],
                "deliverable_id": "",
                "meeting_id": "",
                "is_payment_node": 1 if (p.get("_billable") and
                                         mtype in ("发布类", "结项类", "验收类")) else 0,
                # 权重之和必须 = 100（字典硬约束），尾差摊在最后一个里程碑
                "milestone_weight": (round(100.0 - round(100.0 / n, 2) * (n - 1), 2)
                                     if i == n - 1 else round(100.0 / n, 2)),
                "completion_pct": 100 if mstatus == "已达成" else (
                    0 if mstatus in ("未开始", "已取消", "已合并")
                    else rng.randint(20, 90)),
                "cr_id": "",
            })
    return rows


def _role_func_weights(cat):
    if cat.startswith("PC-RD"):
        return [("tech", 0.55), ("algo", 0.15), ("qa", 0.15),
                ("product", 0.08), ("design", 0.05), ("data", 0.02)]
    if "DELIV" in cat or cat == "PC-CUSTOM":
        return [("delivery", 0.45), ("tech", 0.25), ("qa", 0.10),
                ("presales", 0.10), ("cs", 0.10)]
    if cat == "PC-MKT":
        return [("mkt", 0.45), ("design", 0.25), ("content", 0.20),
                ("growth", 0.10)]
    if cat == "PC-SEC":
        return [("sec", 0.50), ("tech", 0.30), ("legal", 0.10), ("sre", 0.10)]
    if cat == "PC-DATA":
        return [("data", 0.55), ("algo", 0.20), ("tech", 0.15), ("qa", 0.10)]
    return [("tech", 0.40), ("product", 0.20), ("qa", 0.15),
            ("data", 0.15), ("design", 0.10)]


def build_project_members(projects, employees, rng):
    """项目成员：人数与规模挂钩，且必须"当时已经在职"。

    关键真实性约束：2023 年结项的项目，不可能有 2025 年才入职的人参加。
    所以选人池先按 hire_date 过滤——这是模拟数据最容易翻车的地方，
    一旦不按入职时间过滤，工时表就会出现"入职前就在给项目填工时"。
    另外对当前在管项目做覆盖兜底：该填工时的人不能一年到头没项目。
    """
    emp_by_id = {e["emp_id"]: e for e in employees}
    emps_by_func = {}
    for e in employees:
        emps_by_func.setdefault(e["_org"]["func_tag"], []).append(e)

    members = []
    assigned = {}          # emp_id -> [project_code]
    active_codes = []      # 2026 年仍在产生工时的项目

    for p in projects:
        scale_n = {"S": (3, 6), "M": (6, 14), "L": (14, 30), "XL": (30, 55)}[p["_scale"]]
        target = rng.randint(*scale_n)
        funcs = _role_func_weights(p["_cat"])
        # 项目需要人时点：不早于开工，且此人在项目结束前已入职
        need_by = p["_start"] + timedelta(days=30)
        cutoff = p["_end"] - timedelta(days=15)

        chosen = {}
        for _ in range(target * 6):
            if len(chosen) >= target:
                break
            f = _weighted(rng, funcs)
            pool = [e for e in emps_by_func.get(f, [])
                    if e["emp_id"] not in chosen
                    and e["hire_date"] <= cutoff
                    and e["emp_status"] in ("在职", "试用")]
            if not pool:
                continue
            e = rng.choice(pool)
            # 高层不干一线活
            if e["grade_code"] in ("M4", "P9") and rng.random() < 0.85:
                continue
            # 优先选当时已在职、且资历匹配的
            if e["hire_date"] > need_by and rng.random() < 0.3:
                continue
            chosen[e["emp_id"]] = e

        for key in ("pm_emp_id", "sponsor_emp_id"):
            eid = p.get(key)
            if eid and emp_by_id[eid]["hire_date"] <= cutoff:
                chosen[eid] = emp_by_id[eid]

        for eid, e in chosen.items():
            role = _pick_role(e, p, rng)
            join = max(p["_start"], e["hire_date"])
            leave = None
            if p["_status"] in ("已结项", "已验收", "已归档"):
                leave = min(p["_end"], C.REF_DATE)
            if join >= C.REF_DATE or (leave and join >= leave):
                continue
            members.append({
                "project_code": p["project_code"],
                "emp_id": eid,
                "role_code": role[0],
                "role_name": role[1],
                "join_date": join,
                "leave_date": leave,
                "planned_effort_ratio": round(rng.uniform(0.2, 1.0), 2),
                "is_billable": p["is_billable"],
                "_grade": e["grade_code"],
                "_func_mgr": (e.get("direct_manager_id") or p["pm_emp_id"]),
                "_pm": p["pm_emp_id"],
                "_status": p["_status"],
                "_key_person": 1 if role[0] in ("PR-PM", "PR-TL") else 0,
            })
            assigned.setdefault(eid, []).append(p["project_code"])

    # ---- 覆盖兜底：当期在管项目要容纳所有该填工时的人 ----
    proj_by_code = {p["project_code"]: p for p in projects}
    live = [p for p in projects
            if p["_status"] in ("进行中", "延期", "暂停", "待验收", "已验收")
            and p["_start"] <= C.REF_DATE
            and (p["_end"] >= C.FY_START)]
    live.sort(key=lambda p: -p["_end"].toordinal())
    # 每个在管项目当前人数
    cur_count = {}
    for m in members:
        cur_count[m["project_code"]] = cur_count.get(m["project_code"], 0) + 1

    elig = [e for e in employees
            if C.FUNC_PROFILE[e["_org"]["func_tag"]]["timesheet"] >= 0.5
            and e["emp_status"] in ("在职", "试用")]
    uncovered = [e for e in elig if not (set(assigned.get(e["emp_id"], [])) &
                                         {p["project_code"] for p in live})]
    rng.shuffle(uncovered)

    for e in uncovered:
        if not live:
            break
        # 就近匹配：同事业群的在管项目优先
        cands = [p for p in live
                 if cur_count.get(p["project_code"], 0) <
                 {"S": 8, "M": 16, "L": 34, "XL": 60}[p["_scale"]]]
        if not cands:
            cands = live
        # 打散，避免所有人都挤在同几个项目
        p = rng.choice(cands[: max(1, len(cands) // 2)])
        role = _pick_role(e, p, rng)
        join = max(p["_start"], e["hire_date"], C.FY_START)
        if join >= C.REF_DATE:
            continue
        members.append({
            "project_code": p["project_code"],
            "emp_id": e["emp_id"],
            "role_code": role[0],
            "role_name": role[1],
            "join_date": join,
            "leave_date": None,
            "planned_effort_ratio": round(rng.uniform(0.1, 0.6), 2),
            "is_billable": p["is_billable"],
            "_grade": e["grade_code"],
            "_func_mgr": (e.get("direct_manager_id") or p["pm_emp_id"]),
            "_pm": p["pm_emp_id"],
            "_status": p["_status"],
            "_key_person": 1 if role[0] in ("PR-PM", "PR-TL") else 0,
        })
        cur_count[p["project_code"]] = cur_count.get(p["project_code"], 0) + 1
        assigned.setdefault(e["emp_id"], []).append(p["project_code"])

    return members


def _pick_role(e, p, rng):
    f = e["_org"]["func_tag"]
    if e["emp_id"] == p["pm_emp_id"]:
        return ("PR-PM", "项目经理")
    if e["emp_id"] == p["sponsor_emp_id"] and f == "product":
        return ("PR-PO", "产品负责人")
    mapping = {
        "tech": [("PR-DEV", "开发工程师"), ("PR-TL", "技术负责人")],
        "algo": [("PR-ALGO", "算法工程师"), ("PR-DATA", "数据工程师")],
        "data": [("PR-DATA", "数据工程师")],
        "qa": [("PR-QA", "测试工程师")],
        "product": [("PR-PO", "产品负责人")],
        "design": [("PR-DESIGN", "设计师")],
        "delivery": [("PR-OPS", "实施顾问")],
        "pmo": [("PR-PM", "项目经理")],
        "sre": [("PR-OPSM", "运维工程师")],
    }
    opts = mapping.get(f, [("PR-DEV", "开发工程师")])
    # 技术负责人只给 P7 以上
    if f == "tech" and e["grade_code"] in ("P7", "P8", "P9"):
        return ("PR-TL", "技术负责人") if rng.random() < 0.4 else ("PR-DEV", "开发工程师")
    return rng.choice(opts)


def build_timesheets(projects, members, employees, rng):
    """工时明细：按"人×日×项目×任务×时段"生成，一天合计不超过 11 小时。

    真实约束：
    - 只有需要填报工时的职能才产生记录；
    - 工作日为主，周末少量加班；
    - 一个人一天可能拆到 1~3 个项目，每段有起止时间，时段不重叠；
    - 结项项目不再产生工时。
    """
    emp_by_id = {e["emp_id"]: e for e in employees}
    proj_by_code = {p["project_code"]: p for p in projects}

    # 每个成员参与的时段内，按工作日展开
    from collections import defaultdict
    day_projects = defaultdict(list)   # (emp, date) -> [member]
    for m in members:
        e = emp_by_id[m["emp_id"]]
        prof = C.FUNC_PROFILE[e["_org"]["func_tag"]]
        if rng.random() > prof["timesheet"]:
            continue
        p = proj_by_code[m["project_code"]]
        start = m["join_date"]
        end = m["leave_date"] or C.REF_DATE
        if start >= end:
            continue
        # 只取 2026-01-01 之后的日期（本期数据窗口），且不早于项目实际开始
        s = max(start, C.FY_START)
        if s >= end:
            continue
        # 抽样：不是每个工作日都填（真实填报率 60%~85%）
        fill_rate = rng.uniform(0.55, 0.90)
        d = s
        while d <= end:
            if d.weekday() < 5:
                if rng.random() < fill_rate:
                    day_projects[(m["emp_id"], d)].append((p, m))
            elif rng.random() < 0.10:
                day_projects[(m["emp_id"], d)].append((p, m))
            d += timedelta(days=1)

    rows = []
    tid = 0
    for (emp_id, d), items in day_projects.items():
        e = emp_by_id[emp_id]
        # 一天最多 3 个项目，按权重拆时段
        items = items[:3]
        base_hours = rng.uniform(7.0, 9.5) if d.weekday() < 5 else rng.uniform(2.0, 6.0)
        if len(items) == 1:
            parts = [base_hours]
        else:
            w = [rng.uniform(0.3, 1.0) for _ in items]
            tot = sum(w)
            parts = [base_hours * x / tot for x in w]
        t = 9 * 60 + rng.randint(-30, 45)   # 分钟计，9:00 前后到岗
        for (p, m), hrs in zip(items, parts):
            # 字典硬约束：hours 步长 0.25，且 end_time-start_time 必须等于 hours
            hrs = round(min(hrs, 11.0) * 4) / 4.0
            if hrs < 0.25:
                continue
            start_min = t
            end_min = start_min + int(hrs * 60)
            if end_min > 23 * 60 + 30:
                end_min = 23 * 60 + 30
                start_min = max(8 * 60, end_min - int(hrs * 60))
                hrs = (end_min - start_min) / 60.0
                if hrs < 0.25:
                    continue
            tid += 1
            task_type = _weighted(rng, TASK_WEIGHTS)
            # 工时类型：工作日=正常工时，休息日=加班-休息日，法定节假日=加班-法定节假日
            if d.weekday() >= 5:
                work_type = "加班-法定节假日" if K.is_holiday(d) else "加班-休息日"
            else:
                work_type = "加班-工作日" if rng.random() < 0.08 else "正常工时"
            if task_type == "线上运维" and rng.random() < 0.06:
                work_type = "待命"
            elif task_type == "培训学习" and rng.random() < 0.35:
                work_type = "培训"
            elif task_type == "售前支持" and rng.random() < 0.20:
                work_type = "出差"
            appr = rng.choices(
                ["已审批", "待审批", "已驳回", "草稿", "已锁定"],
                [0.62, 0.13, 0.03, 0.05, 0.17])[0]
            # 可计费：项目本身可计费，且这一行不是返工/技术债/内部投入
            billable = 1 if (p["is_billable"] and rng.random() < 0.86) else 0
            rows.append({
                "timesheet_id": f"TS{tid:08d}",
                "emp_id": emp_id,
                "work_date": d,
                "project_code": p["project_code"],
                "task_id": f"{p['project_code']}-T{rng.randint(1, 12):02d}",
                "task_type": task_type,
                "start_time": datetime(d.year, d.month, d.day,
                                       start_min // 60, start_min % 60),
                "end_time": datetime(d.year, d.month, d.day,
                                     end_min // 60, end_min % 60),
                "hours": hrs,
                "hours_uom": "小时",
                "work_type": work_type,
                "is_billable": billable,
                "billing_rate": (rng.choice([300, 450, 600, 800])
                                 if billable else 0),
                # 直接归属本项目：成本占比 100%（共享投入才按 AR 规则拆分）
                "allocation_pct": 100.0,
                # 直接归属工时按字典约定留空，只有共享分摊才填 AR 规则
                "allocation_rule_code": "",
                "cost_center_code": p["cost_center_code"],
                "labor_cost_amount": 0,   # 由回填阶段按职级小时成本计算
                "entry_mode": rng.choices(
                    ["手动填报", "周模板批量", "日历拖拽",
                     "系统自动生成(排班或打卡推导)", "接口导入"],
                    [0.44, 0.26, 0.10, 0.14, 0.06])[0],
                "entry_time": min(datetime(
                    *(d + timedelta(days=rng.choice([0, 1, 1, 2, 3]))).timetuple()[:3],
                    rng.randint(17, 23), rng.randint(0, 59)),
                    datetime(2026, 10, 31, 23, 59)),
                "approval_status": appr,
                # 工时审批人须为该项目 PM 或其授权
                "approver_id": (p["pm_emp_id"] if rng.random() < 0.82
                                else e["direct_manager_id"]),
                "approve_time": min(
                    datetime(*(d + timedelta(days=2)).timetuple()[:3], 10, 30),
                    datetime(2026, 10, 31, 23, 59))
                if appr in ("已审批", "已锁定", "已驳回") else None,
                "is_multi_project_day": 1 if len(items) > 1 else 0,
                "source_doc_no": (f"ATT{int(d.strftime('%Y%m%d'))}{rng.randint(1000, 9999)}"
                                  if rng.random() < 0.12 else ""),
                # 不可计费的开发工时必须写原因（字典硬约束）
                "remark": (rng.choice(["技术债清理", "返工", "内部工具改造", "预研"])
                           if (not billable and task_type == "编码开发") else ""),
            })
            t = end_min + 30

    # ---- 回填人力成本：工时 × 该员工职级小时成本（含社保公积金）----
    # 这一列是"工时驱动成本核算"的落点：PRJ10 一行的成本可直接相加得到
    # 项目人力成本，也是 PRJ12 分摊的校验基准（Σ分摊 = Σ月度成本）。
    for r in rows:
        r["labor_cost_amount"] = round(
            r["hours"] * _hourly_cost(emp_by_id[r["emp_id"]]["grade_code"]), 2)
    return rows


# ======================================================================
# 以下为 PRJ 域扩充部分（PRJ02~PRJ06 维表、PRJ09/11~37 业务表）
# 生成顺序：维表 → 由工时/成员推导的快照与分摊 → 预算成本 → 范围交付
#          → 风险变更 → 协作 → 结项评价 → 健康度/基线/结算/交接
# ======================================================================

# 职级月薪中位（含公司承担的社保公积金，系数 1.35）→ 小时成本率
GRADE_MONTHLY = {g[0]: (g[4] + g[5]) / 2.0 for g in C.GRADES}
SOCIAL_LOAD = 1.35
STD_HOURS_PER_MONTH = 174.0          # 21.75 人日 × 8 小时


def _hourly_cost(grade_code):
    """按职级月薪带宽中位反推小时成本率（元/小时，含社保公积金）。"""
    return GRADE_MONTHLY.get(grade_code, 26000) * SOCIAL_LOAD / STD_HOURS_PER_MONTH


def _daily_cost(grade_code):
    return round(_hourly_cost(grade_code) * 8, 2)


CATEGORY_TIER = {"A": "公司级", "B": "事业线级", "C": "部门级"}
CATEGORY_COST_METHOD = {
    "PC-RD": "直接工时法", "PC-DELIV": "直接工时法", "PC-INT": "人头均摊法",
    "PC-MKT": "固定比例法", "PC-SEC": "直接工时法", "PC-DATA": "FTE比例法",
}
CATEGORY_BUDGET_CONTROL = {
    "A": "强管控(超支即冻结)", "B": "中管控(超支80%预警)", "C": "弱管控(仅事后分析)",
}
# 研发费用加计扣除口径覆盖的分类：自研研发与数据治理可归集，交付/市场/内部系统不可
RD_TAX_CATEGORIES = {"PC-RD", "PC-RD-INFRA", "PC-RD-APP", "PC-RD-AI",
                     "PC-RD-LLM", "PC-RD-MM", "PC-RD-EMB", "PC-DATA"}


def build_project_categories(rng):
    """PRJ02 项目分类字典：两级分类树，决定审批流、预算管控强度与成本方法。"""
    rows = []
    for i, (code, name, parent, level, tier, desc, billable) in enumerate(CATEGORIES):
        rows.append({
            "category_code": code,
            "category_name": f"{CATEGORY_TIER.get(tier, '部门级')}-{name}",
            "parent_category_code": parent or "",
            "category_level": level,
            "management_tier": CATEGORY_TIER.get(tier, "部门级"),
            "default_workflow_code": f"WF-PRJ-{tier}",
            "budget_control_level": CATEGORY_BUDGET_CONTROL.get(tier, "弱管控(仅事后分析)"),
            "default_cost_method": CATEGORY_COST_METHOD.get(code, "直接工时法"),
            "is_rd_tax_deduction": 1 if code in RD_TAX_CATEGORIES else 0,
            "sort_no": (i + 1) * 10,
            "category_status": "启用",
            "effective_date": C.FOUNDED,
            "expire_date": None,
            "category_desc": desc,
        })
    return rows


ROLE_CATEGORY = {"管理": "管理类", "技术": "研发类", "设计": "设计类", "交付": "运营类"}
ROLE_STANDARD = {
    "PR-PM": (0.5, 8), "PR-PO": (0.5, 8), "PR-TL": (1.0, 12),
    "PR-DEV": (3.0, 40), "PR-ALGO": (1.0, 12), "PR-QA": (1.5, 18),
    "PR-DESIGN": (0.5, 6), "PR-DATA": (0.5, 6), "PR-OPS": (1.0, 10),
    "PR-OPSM": (0.5, 5),
}
ROLE_REPORT_TO = {
    "PR-DEV": "PR-TL", "PR-QA": "PR-TL", "PR-ALGO": "PR-TL", "PR-DATA": "PR-TL",
    "PR-DESIGN": "PR-PO", "PR-OPS": "PR-PM", "PR-OPSM": "PR-TL",
    "PR-TL": "PR-PM", "PR-PO": "PR-PM", "PR-PM": "",
}
ROLE_DUTY = {
    "PR-PM": "对项目目标、范围、进度、成本、质量负总责；编制基线并组织周会与结项评审；有权调整任务分配与资源申请，无权单方面变更合同范围。",
    "PR-PO": "对需求价值与优先级负责；产出需求文档与验收标准；有权决定需求取舍与上线范围，无权决定人力投入。",
    "PR-TL": "对技术方案、架构质量与交付可行性负责；组织技术评审与代码审核；有权否决不合规技术方案，须向 PM 同步进度风险。",
    "PR-DEV": "按任务完成编码、自测与联调；遵守分支与发布规范；对交付代码质量负责，须参与技术评审与故障复盘。",
    "PR-ALGO": "负责模型训练、效果评估与线上策略迭代；产出实验报告与模型卡；对指标达标率负责。",
    "PR-QA": "制定测试策略与用例，执行功能/性能/回归测试；对缺陷漏出率负责；有权对不达标版本行使发布否决。",
    "PR-DESIGN": "负责交互与视觉设计，产出设计稿与设计规范；参与可用性验证；对体验一致性与还原度负责。",
    "PR-DATA": "负责数据采集、清洗、建模与指标口径；对数据准确性与时效性负责；参与数据治理规范制定。",
    "PR-OPS": "负责客户现场实施、配置与培训；对上线成功率与客户满意度负责；须完成交付物移交与知识转移。",
    "PR-OPSM": "负责环境、发布、监控与容量；对可用性与故障恢复时长负责；有权在告警时中止发布窗口。",
}


def build_project_roles(rng):
    """PRJ03 项目角色字典：10 个标准角色，映射岗位族与职级带宽。"""
    fam = {f[0]: (f[3][0], f[3][1]) for f in C.JOB_FAMILIES}
    rows = []
    for i, (code, name, cat, family, is_key) in enumerate(ROLES):
        std_hc, std_ratio = ROLE_STANDARD.get(code, (1.0, 10))
        gmin, gmax = fam.get(family, ("P4", "P9"))
        rows.append({
            "role_code": code,
            "role_name": name,
            "role_category": ROLE_CATEGORY.get(cat, "支撑类"),
            "job_family_code": family,
            "default_job_grade_min": gmin,
            "default_job_grade_max": gmax,
            "is_key_role": 1 if is_key else 0,
            "standard_headcount": std_hc,
            "standard_effort_ratio": std_ratio,
            "is_outsourcable": 0 if code in ("PR-PM", "PR-PO", "PR-TL") else 1,
            "role_status": "启用",
            "effective_date": C.FOUNDED,
            "role_responsibility": ROLE_DUTY.get(code, "按项目分工承担相应职责。"),
            "is_headcount_occupied": 0 if code == "PR-OPS" else 1,
            "default_report_role_code": ROLE_REPORT_TO.get(code, ""),
        })
    return rows


# (编码, 名称, 上级, 层级, 成本属性, 是否工时驱动, 成本动因, 资本化方式, 计量单位, 管控模式)
COST_ITEMS = [
    ("CI-01", "人力成本", "", 1, "变动成本", 1, "工时", "当期费用化", "元", "硬控制(超额拦截)"),
    ("CI-0101", "人力成本-自有员工", "CI-01", 2, "变动成本", 1, "工时", "资本化(开发支出)", "人时", "硬控制(超额拦截)"),
    ("CI-0102", "人力成本-外包", "CI-01", 2, "变动成本", 0, "单据金额", "当期费用化", "人日", "硬控制(超额拦截)"),
    ("CI-02", "云资源", "", 1, "变动成本", 0, "用量(CPU小时/GB月/GB流量)", "当期费用化", "元", "软控制(仅预警)"),
    ("CI-0201", "云资源-计算", "CI-02", 2, "变动成本", 0, "用量(CPU小时/GB月/GB流量)", "当期费用化", "CPU小时", "软控制(仅预警)"),
    ("CI-0202", "云资源-存储", "CI-02", 2, "变动成本", 0, "用量(CPU小时/GB月/GB流量)", "当期费用化", "GB月", "软控制(仅预警)"),
    ("CI-0203", "云资源-带宽", "CI-02", 2, "变动成本", 0, "用量(CPU小时/GB月/GB流量)", "当期费用化", "GB", "软控制(仅预警)"),
    ("CI-03", "软件与许可", "", 1, "固定成本", 0, "授权席位数", "待摊", "元", "总额控制(科目间可调剂)"),
    ("CI-0301", "软件许可", "CI-03", 2, "固定成本", 0, "授权席位数", "待摊", "席位月", "总额控制(科目间可调剂)"),
    ("CI-0302", "SaaS 订阅服务", "CI-03", 2, "固定成本", 0, "授权席位数", "当期费用化", "席位月", "总额控制(科目间可调剂)"),
    ("CI-04", "差旅与招待", "", 1, "变动成本", 0, "单据金额", "当期费用化", "元", "软控制(仅预警)"),
    ("CI-0401", "差旅费", "CI-04", 2, "变动成本", 0, "单据金额", "当期费用化", "次", "软控制(仅预警)"),
    ("CI-0402", "业务招待费", "CI-04", 2, "变动成本", 0, "单据金额", "当期费用化", "次", "软控制(仅预警)"),
    ("CI-05", "采购与第三方服务", "", 1, "半变动成本", 0, "单据金额", "当期费用化", "元", "总额控制(科目间可调剂)"),
    ("CI-0501", "硬件采购", "CI-05", 2, "一次性投入", 0, "单据金额", "资本化(无形资产)", "台", "硬控制(超额拦截)"),
    ("CI-0502", "第三方技术服务", "CI-05", 2, "半变动成本", 0, "单据金额", "当期费用化", "次", "总额控制(科目间可调剂)"),
    ("CI-06", "其他直接费用", "", 1, "半变动成本", 0, "固定分摊", "当期费用化", "元", "不控制"),
    ("CI-0601", "培训与认证", "CI-06", 2, "半变动成本", 0, "固定分摊", "当期费用化", "次", "不控制"),
    ("CI-0602", "场地与活动", "CI-06", 2, "一次性投入", 0, "单据金额", "当期费用化", "次", "软控制(仅预警)"),
]


def build_cost_items(rng):
    """PRJ04 项目成本科目字典：两级科目，标记是否工时驱动（决定取数链路）。"""
    rows = []
    for i, (code, name, parent, level, nature, labor, driver, cap, uom, ctrl) in enumerate(COST_ITEMS):
        rows.append({
            "cost_item_code": code,
            "cost_item_name": name,
            "parent_item_code": parent,
            "item_level": level,
            "cost_nature": nature,
            "is_labor_cost": labor,
            "cost_driver": driver,
            "gl_subject_code": "6601" + code.replace("CI-", "")[:2] + "00",
            "capitalize_method": cap,
            "default_uom": uom,
            "budget_control_mode": ctrl,
            "item_status": "启用",
            "effective_date": C.FOUNDED,
            "item_desc": f"{name}：归集 {name} 相关的直接费用；不得混入其他科目或部门间接费用。",
        })
    return rows


# (规则编码, 名称, 版本, 对象类型, 分摊方法, 分摊依据, 顺序, 舍入, 尾差处理, 生效期起, 生效期止, 说明)
ALLOCATION_RULES = [
    ("AR-0001-V01", "直接归属工时（不参与分摊）", 1, "员工个人", "直接工时法", "当月有效工时", 1,
     "四舍五入到分", "归入金额最大项目", "2021-07", "", "工时直接归属项目，占比 100%，无二次分摊"),
    ("AR-0002-V01", "研发中心共享人力按工时分摊", 1, "共享资源池", "直接工时法", "当月有效工时", 2,
     "四舍五入到分", "归入金额最大项目", "2021-07", "2024-12", "旧版：共享池按项目有效工时占比分摊，含 NONPRJ 余额"),
    ("AR-0002-V02", "研发中心共享人力按工时分摊", 2, "共享资源池", "直接工时法", "当月有效工时", 2,
     "尾差归入最大项目", "归入金额最大项目", "2025-01", "", "新版：尾差归集到金额最大项目，NONPRJ 不参与分摊"),
    ("AR-0003-V01", "测试团队按 FTE 分摊", 1, "项目组", "FTE比例法", "月度平均FTE", 3,
     "四舍五入到分", "归入金额最大项目", "2022-01", "", "测试资源池共用人力的成本按各项目月度平均 FTE 分摊"),
    ("AR-0004-V01", "云成本未打标签余额按用量分摊", 1, "云成本池", "用量比例法", "云资源用量", 2,
     "四舍五入到元", "单独挂账待调", "2022-07", "", "未打项目标签的公共资源，按各项目当月云用量占比分摊"),
    ("AR-0005-V01", "部门管理费用按人头均摊", 1, "部门", "人头均摊法", "当月出勤人日", 4,
     "四舍五入到分", "归入金额最大项目", "2021-07", "", "部门公共管理费用按项目在册人数均摊"),
    ("AR-0006-V01", "结项尾差归集", 1, "共享资源池", "剩余法(最后承接余额)", "固定权重", 9,
     "尾差归入最大项目", "归入金额最大项目", "2021-07", "", "成本池分摊后的尾差统一归集，确保合计等于待分摊总额"),
]


def build_allocation_rules(rng, employees):
    """PRJ05 分摊规则：版本化，旧版本保留供历史复算；只有财务负责人可批准。"""
    fin_leads = [e for e in employees
                 if e["_org"]["func_tag"] == "fin"
                 and e["grade_code"] in ("P7", "P8", "P9", "M2", "M3")]
    approver = rng.choice(fin_leads)["emp_id"] if fin_leads else ""
    rows = []
    for (code, name, ver, obj, method, basis, seq, rounding, gap,
         eff_from, eff_to, desc) in ALLOCATION_RULES:
        rows.append({
            "allocation_rule_code": code,
            "allocation_rule_name": name,
            "rule_version": ver,
            "allocation_object_type": obj,
            "allocation_method": method,
            "allocation_basis": basis,
            "weight_field": "planned_fte" if method in ("固定比例法", "阶梯分摊法") else "",
            # 文本(JSON) 列：export.py 只认标量，必须序列化成字符串
            "fixed_ratio_config": (
                '{"tech":0.45,"product":0.15,"qa":0.2,"design":0.1,"pmo":0.1}'
                if method == "固定比例法" else ""),
            "allocation_sequence": seq,
            "rounding_rule": rounding,
            "rounding_gap_handling": gap,
            "effective_from_period": eff_from,
            "effective_to_period": eff_to,
            "scope_project_code": "",
            "cost_item_code": "CI-0101" if obj in ("员工个人", "共享资源池", "项目组") else "CI-06",
            "approval_status": "已生效",
            "approved_by_emp_id": approver,
            "rule_desc": desc,
        })
    return rows


# (编码, 名称, 交付形态, 存储类型, 需验收, 需归档, 保存年限, 默认责任角色, 扩展名, 是否结项核对, 密级)
DELIVERABLE_TYPES = [
    ("DT-001", "源代码", "代码制品", "Git仓库", 0, 1, 10, "PR-TL", ".java,.py,.ts,.go", 1, "L3"),
    ("DT-002", "接口文档", "文档", "知识库", 1, 1, 5, "PR-TL", ".md,.yaml", 1, "L2"),
    ("DT-003", "技术设计文档", "文档", "知识库", 1, 1, 5, "PR-TL", ".md,.docx", 1, "L2"),
    ("DT-004", "需求规格说明", "文档", "文档系统", 1, 1, 5, "PR-PO", ".docx,.md", 1, "L2"),
    ("DT-005", "UI 设计稿", "设计稿", "对象存储", 1, 0, 3, "PR-DESIGN", ".psd,.fig,.sketch", 0, "L2"),
    ("DT-006", "测试报告", "文档", "知识库", 1, 1, 3, "PR-QA", ".xlsx,.pdf", 1, "L2"),
    ("DT-007", "部署包与镜像", "二进制包", "制品库", 0, 1, 3, "PR-OPSM", ".zip,.tar,.tar.gz", 1, "L2"),
    ("DT-008", "运维手册", "文档", "知识库", 1, 1, 5, "PR-OPSM", ".md,.pdf", 1, "L2"),
    ("DT-009", "验收报告", "文档", "文档系统", 1, 1, 10, "PR-PM", ".pdf,.docx", 1, "L2"),
    ("DT-010", "培训材料", "文档", "文档系统", 0, 1, 3, "PR-OPS", ".pptx,.pdf", 0, "L1"),
    ("DT-011", "数据报表与数据集", "数据集", "对象存储", 1, 0, 1, "PR-DATA", ".xlsx,.csv", 0, "L2"),
    ("DT-012", "模型文件与训练配置", "数据集", "对象存储", 1, 1, 3, "PR-ALGO", ".pt,.ckpt,.json", 1, "L3"),
    ("DT-013", "知识产权与专利材料", "文档", "文档系统", 0, 1, 10, "PR-PM", ".pdf", 1, "L3"),
]


def build_deliverable_types(rng):
    """PRJ06 交付物类型字典：决定验收要求、归档年限与最低密级。"""
    rows = []
    for i, (code, name, form, storage, need_acc, need_arc, years,
              role, ext, closure_chk, sec) in enumerate(DELIVERABLE_TYPES):
        rows.append({
            "deliverable_type_code": code,
            "deliverable_type_name": name,
            "delivery_form": form,
            "storage_type": storage,
            "need_acceptance": need_acc,
            "need_archive": need_arc,
            "retention_years": years,
            "acceptance_criteria_template": f"{name}：内容完整、版本可追溯、经责任角色评审通过并留痕。",
            "default_owner_role_code": role,
            "type_status": "启用",
            "sort_no": (i + 1) * 10,
            "default_file_ext": ext,
            "is_closure_check": closure_chk,
            "security_level_req": sec,
        })
    return rows


# ======================================================================
# 工时驱动的派生表：审批流水 → 月度 FTE 快照 → 人力成本分摊
# ======================================================================
APPROVAL_NODES = [("项目经理审批", 1), ("职能主管复核", 2), ("财务锁定", 3)]


def build_timesheet_approvals(timesheets, employees, projects, rng):
    """PRJ11 工时审批流水：一行=一个工时行在某个审批节点的动作。

    只有提交过的工时才有流水（草稿没有）；被驳回的行在最后一个节点结束，
    后续节点不再产生记录——这是审批流水的真实形态，不是每条都走到财务锁定。
    """
    emp_by_id = {e["emp_id"]: e for e in employees}
    pm_by_proj = {p["project_code"]: p["pm_emp_id"] for p in projects}
    rows = []
    aid = 0
    for t in timesheets:
        st = t["approval_status"]
        if st == "草稿":
            continue
        pm = pm_by_proj.get(t["project_code"]) or emp_by_id[t["emp_id"]]["direct_manager_id"]
        emp = emp_by_id[t["emp_id"]]
        func_mgr = emp["direct_manager_id"] or pm
        submit_time = t["entry_time"]
        # 走到哪个节点：已审批走到财务锁定（大项目）或职能主管复核；已驳回停在驳回点
        if st == "已驳回":
            n_nodes = rng.choice([1, 2])
        elif st == "已锁定":
            n_nodes = 3
        else:
            n_nodes = 3 if rng.random() < 0.35 else 2
        prev_time = submit_time
        action_time = submit_time
        for i in range(n_nodes):
            node_name, seq = APPROVAL_NODES[i]
            aid += 1
            approver = pm if i == 0 else (func_mgr if i == 1 else "")
            if i == 2:
                fin_pool = [e for e in employees
                            if e["_org"]["func_tag"] == "fin" and e["grade_code"] in ("P6", "P7", "P8")
                            and e["hire_date"] <= t["work_date"]]
                approver = rng.choice(fin_pool)["emp_id"] if fin_pool else func_mgr
            action_time = prev_time + timedelta(
                hours=rng.choice([1, 2, 4, 8, 20, 30, 50, 70]),
                minutes=rng.randint(0, 59))
            # 驳回只可能发生在最后一个节点
            is_last = (i == n_nodes - 1)
            if st == "已驳回" and is_last:
                action = "驳回"
            elif st == "已驳回" and not is_last:
                action = "通过"
            elif st == "已锁定" and i == 2:
                action = "锁定"
            else:
                action = "通过"
            modified = 1 if (action == "通过" and rng.random() < 0.06) else 0
            hours_after = round(t["hours"] + (rng.choice([-0.5, 0.5]) if modified else 0), 2)
            hours_after = max(0.25, hours_after)
            duration = round((action_time - prev_time).total_seconds() / 3600.0, 2)
            rows.append({
                "approval_id": f"TA{aid:08d}",
                "timesheet_id": t["timesheet_id"],
                "project_code": t["project_code"],
                "approval_seq": seq,
                "approval_node": node_name,
                "approver_id": approver,
                "approval_action": action,
                "action_time": action_time,
                "approval_comment": ("工时与任务不匹配，请补充说明" if action == "驳回"
                                     else ("已按实际调整工时" if modified else "")),
                "hours_before": t["hours"],
                "hours_after": hours_after if action != "驳回" else t["hours"],
                "is_modified": modified,
                "approval_duration_hours": duration,
                "is_overdue": 1 if duration > 48 else 0,
                "approval_device": rng.choices(
                    ["Web端", "移动端", "企业微信", "钉钉", "批量导入"],
                    [0.42, 0.28, 0.18, 0.08, 0.04])[0],
                "approval_ip": f"10.{rng.randint(0, 255)}.{rng.randint(0, 255)}.{rng.randint(1, 254)}",
            })
            prev_time = action_time
            if action == "驳回":
                break
    return rows


def build_fte_snapshots(members, timesheets, employees, projects, rng):
    """PRJ09 项目月度人力投入快照：项目×期间×角色，一行一个组合。

    全部数字从工时表回算，与 PRJ10 完全对得上——这是"工时驱动成本"的证据链：
    工时 → 月度 FTE → 人力成本分摊 → 项目成本 → 预算执行率。
    """
    emp_by_id = {e["emp_id"]: e for e in employees}
    proj_by_code = {p["project_code"]: p for p in projects}
    # 成员角色映射（同人同项目可能多角色，取最后一次进场角色）
    role_of = {}
    for m in members:
        role_of[(m["project_code"], m["emp_id"])] = m["role_code"]

    acc = {}   # (project, period, role) -> dict
    for t in timesheets:
        if t["approval_status"] not in ("已审批", "已锁定"):
            continue
        period = K.period_of(t["work_date"])
        role = role_of.get((t["project_code"], t["emp_id"]), "PR-DEV")
        k = (t["project_code"], period, role)
        a = acc.get(k)
        if a is None:
            a = acc[k] = {"emp": set(), "hours": 0.0, "billable": 0.0,
                          "overtime": 0.0, "cost": 0.0, "planned_fte": 0.0}
        a["emp"].add(t["emp_id"])
        a["hours"] += t["hours"]
        if t["is_billable"]:
            a["billable"] += t["hours"]
        if t["work_type"] in ("加班-工作日", "加班-休息日", "加班-法定节假日"):
            a["overtime"] += t["hours"]
        a["cost"] += t["labor_cost_amount"]

    # 计划 FTE 从成员表取
    for m in members:
        if m["leave_date"] is not None and m["leave_date"] < C.FY_START:
            continue
        p0 = max(m["join_date"], C.FY_START)
        p1 = m["leave_date"] or C.REF_DATE
        d = p0
        while d <= p1:
            k = (m["project_code"], K.period_of(d), m["role_code"])
            if k in acc:
                acc[k]["planned_fte"] += m["planned_effort_ratio"]
            d = K.add_months(d, 1)

    rows = []
    sid = 0
    _grp_rows = []
    for (proj, period, role), a in sorted(acc.items()):
        sid += 1
        y, mth = int(period[:4]), int(period[5:7])
        wd = len(K.workdays(date(y, mth, 1), K.month_end(y, mth)))
        std_hours = wd * 8
        head = len(a["emp"])
        rows.append({
            "fte_snapshot_id": f"FS{sid:07d}",
            "snapshot_period": period,
            "project_code": proj,
            "role_code": role,
            "employment_mode": "自有全职",
            "org_id": emp_by_id[next(iter(a["emp"]))]["org_id"] if a["emp"] else "",
            "headcount": head,
            "planned_fte_total": round(a["planned_fte"], 2),
            "actual_fte_total": round(a["hours"] / std_hours, 2) if std_hours else 0,
            "total_hours": round(a["hours"], 2),
            "billable_hours": round(a["billable"], 2),
            "overtime_hours": round(a["overtime"], 2),
            "avg_hours_per_head": round(a["hours"] / head, 2) if head else 0,
            "utilization_rate": round(a["hours"] / head / std_hours * 100, 2) if head and std_hours else 0,
            "labor_cost_est": round(a["cost"], 2),
            "concurrent_project_count": 1,
            "generated_time": datetime(y, mth, 2, 2, 0, 0),
        })
        # 该组里"人均同时在跑几个项目"取最大值：人力复用的直接度量
        _grp_rows.append((rows[-1], a["emp"], period))

    # 并发项目数：同期间内同一员工参与的项目数，取该组最大值
    emp_proj_cnt = defaultdict(set)
    for (proj, period, role), a in acc.items():
        for eid in a["emp"]:
            emp_proj_cnt[(eid, period)].add(proj)
    for row, emps, period in _grp_rows:
        row["concurrent_project_count"] = max(
            [len(emp_proj_cnt.get((eid, period), ())) for eid in emps] or [1])
    return rows


def build_labor_allocation(timesheets, employees, projects, rng):
    """PRJ12 人力成本分摊结果：一行=期间×员工×承担项目（或 NONPRJ）。

    核心算法（直接工时法）：
      1) 该员工该月已审批工时 → 按项目汇总；
      2) 员工月度待分摊成本 = 该月全部已审批工时的成本之和（PRJ10.labor_cost_amount）；
      3) 各项目分摊额 = 月度成本 × 该项目工时 / 该员工当月总工时；
      4) 尾差归入工时最多的项目，保证 Σ分摊额 = 月度成本（一分不差）。

    第 2 步刻意用「工时成本之和」而不是「职级月薪 × 社保系数」：后者的分母是
    满月 174 小时，而员工当月实际填报的公司内工时通常只有 120~160 小时（休假、
    培训、无项目待岗不填工时）。若按满月薪资分摊，PRJ12 合计会恒大于 PRJ10
    人力成本约 20%~30%，「Σ分摊 = Σ工时成本」这条 DQ 永远对不上。
    未填报工时的薪资差额由成本中心（部门费用）承担，不进项目成本——这也是
    工时驱动成本核算的标准做法：只有被工时记录的工作才归集到项目。
    """
    emp_by_id = {e["emp_id"]: e for e in employees}
    # (emp, period) -> {project: hours}
    hours_by_emp = defaultdict(lambda: defaultdict(float))
    # (emp, period) -> 该月全部已审批工时成本
    cost_by_emp = defaultdict(float)
    for t in timesheets:
        if t["approval_status"] not in ("已审批", "已锁定"):
            continue
        period = K.period_of(t["work_date"])
        hours_by_emp[(t["emp_id"], period)][t["project_code"]] += t["hours"]
        cost_by_emp[(t["emp_id"], period)] += t["labor_cost_amount"]

    rows = []
    lid = 0
    for (eid, period), pj_hours in sorted(hours_by_emp.items()):
        e = emp_by_id[eid]
        total_hours = sum(pj_hours.values())
        if total_hours <= 0:
            continue
        monthly_cost = round(cost_by_emp[(eid, period)], 2)
        # 加班成本单列：按 1.5/2/3 倍小时成本率
        items = sorted(pj_hours.items(), key=lambda x: -x[1])
        allocated = {}
        for proj, hrs in items:
            ratio = hrs / total_hours
            allocated[proj] = round(monthly_cost * ratio, 2)
        # 尾差归入工时最多的项目
        diff = round(monthly_cost - sum(allocated.values()), 2)
        if items and diff != 0:
            allocated[items[0][0]] = round(allocated[items[0][0]] + diff, 2)
        for proj, hrs in items:
            lid += 1
            ratio = round(hrs / total_hours * 100, 2)
            rows.append({
                "labor_alloc_id": f"LA{lid:08d}",
                "cost_period": period,
                "emp_id": eid,
                "project_code": proj,
                "allocation_rule_code": "AR-0001-V01",
                "allocation_method": "直接工时法",
                "basis_hours": round(hrs, 2),
                "basis_total_hours": round(total_hours, 2),
                "hours_ratio": ratio,
                "allocated_fte": round(hrs / 174.0, 2),
                "total_labor_cost": monthly_cost,
                "allocated_amount": allocated[proj],
                "overtime_cost": 0.0,
                "currency": "CNY",
                "cost_center_code": e["_org"].get("cost_center_code", ""),
                "posting_status": "已过账" if period < "2026-10" else "已计算",
                "voucher_no": f"JV{period.replace('-', '')}{lid % 9999:04d}" if period < "2026-10" else "",
                "formula_snapshot": f"hours_ratio={round(hrs, 2)}/{round(total_hours, 2)}={ratio}%",
                "rounding_adjust_amount": diff if proj == items[0][0] else 0.0,
                "allocation_time": datetime(int(period[:4]), int(period[5:7]), 3, 2, 0, 0),
            })
    return rows


# ======================================================================
# 协作与范围：会议 → 迭代 → 需求 → 迭代范围 → 决策
# ======================================================================

MEETING_TYPES = [
    ("项目周会", 0.30), ("迭代计划会", 0.10), ("每日站会", 0.12),
    ("迭代评审会", 0.08), ("迭代回顾会", 0.07), ("需求评审会", 0.08),
    ("技术方案评审会", 0.07), ("风险评估会", 0.04), ("变更评审会(CCB)", 0.04),
    ("验收会", 0.03), ("结项评审会", 0.03), ("客户沟通会", 0.02),
    ("复盘会", 0.01), ("专项攻坚会", 0.01),
]
MEETING_FORMS = [("线上视频", 0.46), ("线下会议室", 0.30),
                 ("线上线下混合", 0.18), ("异步文档评审", 0.06)]
LIVE_STATUS = ("进行中", "延期", "暂停", "待验收", "已验收")
CLOSED_STATUS = ("已结项", "已终止", "已归档")

REQ_TITLES = {
    "新功能": ["支持批量导入", "新增审批流配置", "增加数据看板", "支持多语言",
               "接入第三方支付", "增加消息中心", "支持自定义报表", "新增权限组"],
    "功能优化": ["优化列表加载性能", "简化下单流程", "改进搜索排序", "优化导出体验",
                 "提升对账准确率", "减少重复录入"],
    "体验优化": ["统一交互规范", "优化移动端布局", "改进错误提示", "简化表单填写"],
    "技术重构": ["拆分订单服务", "替换定时任务框架", "统一日志采集", "重构权限模型"],
    "性能优化": ["接口 P99 降到 200ms", "降低数据库压力", "提升并发能力", "减少冷启动耗时"],
    "安全加固": ["补齐越权校验", "敏感字段加密", "接入风控规则", "修复依赖漏洞"],
    "数据需求": ["补充埋点字段", "建设指标口径", "建立数据质量监控", "接入实时数仓"],
    "合规需求": ["满足个人信息最小化", "完成等保整改", "补充审计日志", "支持数据出境评估"],
    "缺陷修复": ["修复回调丢失", "修复并发超卖", "修复时区错误", "修复内存泄漏"],
    "运营配置": ["支持活动页面配置", "增加优惠券模板", "支持灰度开关", "配置化文案"],
}
REQ_SOURCE_BY_PROJECT = {
    "客户定制": ["客户提出", "销售转化"],
    "客户交付": ["客户提出", "销售转化", "产品规划"],
    "自研产品": ["产品规划", "用户反馈", "数据分析洞察", "竞品对标"],
    "基础设施": ["内部效率诉求", "线上故障倒逼", "产品规划"],
    "内部工具": ["内部效率诉求", "合规要求"],
    "市场活动支撑": ["产品规划", "内部效率诉求"],
    "合规改造": ["合规要求"],
    "数据治理": ["数据分析洞察", "内部效率诉求", "合规要求"],
    "技术预研": ["产品规划", "竞品对标"],
    "战略攻坚": ["产品规划", "内部效率诉求"],
    "运维保障": ["线上故障倒逼", "内部效率诉求"],
}
FIB_POINTS = [0.5, 1, 2, 3, 5, 8, 13, 21]


def build_meetings(projects, members, employees, rng):
    """PRJ29 项目会议：近 20 周的项目周会 + 迭代仪式 + 专项评审会。"""
    emp_by_id = {e["emp_id"]: e for e in employees}
    mem_by_proj = defaultdict(list)
    for m in members:
        mem_by_proj[m["project_code"]].append(m["emp_id"])
    rows = []
    mid = 0
    # 2026-06-01 起到 REF_DATE 的周一列表（约 22 周）
    d = date(2026, 6, 1)
    while d <= C.REF_DATE:
        mondays = d
        break
    monday = date(2026, 6, 1)
    weeks = []
    while monday <= C.REF_DATE:
        weeks.append(monday)
        monday += timedelta(days=7)

    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        members_of = mem_by_proj.get(p["project_code"], [])
        if not members_of:
            continue
        ptype = p["_ptype"]
        # 项目周会：在期项目每周一次
        if p["_status"] in LIVE_STATUS:
            for wk in weeks:
                if wk < p["_start"] or rng.random() < 0.12:
                    continue
                mid += 1
                attendees = [e for e in members_of if rng.random() < 0.72][:18]
                if not attendees:
                    attendees = members_of[:1]
                st = datetime(wk.year, wk.month, wk.day, rng.choice([10, 14, 16]),
                              rng.choice([0, 30]))
                dur = rng.choice([0.5, 1.0, 1.0, 1.5])
                rows.append({
                    "meeting_id": f"MTG{mid:06d}",
                    "meeting_no": f"{p['project_code']}-MTG-{mid:04d}",
                    "project_code": p["project_code"],
                    "meeting_type": "项目周会",
                    "meeting_subject": f"{p['project_name']} 第 {mid} 次周例会：进度与风险同步",
                    "meeting_date": wk + timedelta(days=rng.choice([0, 1, 2])),
                    "start_time": st,
                    "end_time": st + timedelta(minutes=int(dur * 60)),
                    "duration_hours": dur,
                    "meeting_form": _weighted(rng, MEETING_FORMS),
                    "organizer_emp_id": p["pm_emp_id"],
                    "attendee_count": len(attendees),
                    "attendee_list": ",".join(attendees),
                    "absent_count": max(0, len(members_of) - len(attendees)) if rng.random() < 0.3 else 0,
                    "meeting_conclusion": rng.choice([
                        "确认本周交付范围不变，两项阻塞问题由技术负责人跟进",
                        "同意将非关键需求延后一个迭代，保证上线窗口",
                        "要求补充回归用例，测试通过后进入预发验证",
                        "确认联调依赖方延期两天，同步调整里程碑预测日",
                    ]),
                    "action_item_count": rng.randint(0, 5),
                    "is_decision_made": 1 if rng.random() < 0.18 else 0,
                    "minutes_url": f"https://wiki.yunqi.com/project/{p['project_code']}/mtg/{mid}",
                    "meeting_status": "已召开",
                })
        # 迭代仪式与专项评审：数量按项目规模
        ceremony_n = {"S": 3, "M": 6, "L": 10, "XL": 14}[p["_scale"]]
        for _ in range(ceremony_n):
            if p["_start"] >= C.REF_DATE:
                break
            mtype = _weighted(rng, MEETING_TYPES[1:])
            mday = _rand_day(rng, max(p["_start"], date(2022, 1, 3)), min(
                p["_end"], C.REF_DATE))
            mid += 1
            attendees = [e for e in members_of if rng.random() < 0.5][:24] or members_of[:2]
            st = datetime(mday.year, mday.month, mday.day, rng.choice([9, 10, 14, 15, 19]),
                          rng.choice([0, 30]))
            dur = rng.choice([0.5, 1.0, 1.5, 2.0])
            rows.append({
                "meeting_id": f"MTG{mid:06d}",
                "meeting_no": f"{p['project_code']}-MTG-{mid:04d}",
                "project_code": p["project_code"],
                "meeting_type": mtype,
                "meeting_subject": f"{p['project_name']}·{mtype}",
                "meeting_date": mday,
                "start_time": st,
                "end_time": st + timedelta(minutes=int(dur * 60)),
                "duration_hours": dur,
                "meeting_form": _weighted(rng, MEETING_FORMS),
                "organizer_emp_id": p["pm_emp_id"] or (attendees[0] if attendees else ""),
                "attendee_count": len(attendees),
                "attendee_list": ",".join(attendees),
                "absent_count": rng.randint(0, 2) if rng.random() < 0.2 else 0,
                "meeting_conclusion": rng.choice([
                    "形成决议：按方案 B 实施，两周后复核效果",
                    "评审通过，遗留 2 条整改意见由责任人限期关闭",
                    "范围冻结，迭代内不再接受新增需求",
                    "确认风险等级下调，继续监控关键依赖",
                    "会议仅同步信息，无新增决议",
                ]),
                "action_item_count": rng.randint(0, 6),
                "is_decision_made": 1 if mtype in ("迭代计划会", "变更评审会(CCB)",
                                                   "技术方案评审会") and rng.random() < 0.6 else 0,
                "minutes_url": f"https://wiki.yunqi.com/project/{p['project_code']}/mtg/{mid}",
                "meeting_status": rng.choices(
                    ["已召开", "待召开", "已取消", "已改期"],
                    [0.91, 0.05, 0.02, 0.02])[0],
            })
    return rows


def _rand_day(rng, lo, hi):
    """[lo, hi] 区间内随机一天；lo 晚于 hi 时收敛到 hi（不是 lo）。

    事实类日期绝不能落到未来：lo 可能来自"未来开工的项目起始日"，
    此时若返回 lo，审计 C2「晚于基准日」就会命中。
    """
    if hi <= lo:
        return hi
    return lo + timedelta(days=rng.randint(0, (hi - lo).days))


DECISION_TITLES = {
    "架构决策": ["订单服务拆分为独立微服务", "引入读写分离", "统一网关鉴权",
                 "事件驱动替代同步调用"],
    "技术选型": ["消息队列选用托管 Kafka", "缓存采用 Redis 集群版",
                 "前端统一迁移至 React 18", "监控接入 Prometheus"],
    "产品方案": ["会员等级简化为三档", "支付收银台合并为单页", "灰度策略改为按用户ID"],
    "商务决策": ["客户二期报价按人天计价", "接受分三期付款", "转包测试环节"],
    "资源调配": ["从 A 项抽调 4 名开发支援", "测试资源集中到发布前两周",
                 "算法团队接管特征工程"],
    "优先级裁决": ["P1 需求优先于技术债", "双十一保障优先于新功能",
                   "合规整改提至 P0"],
    "外包决策": ["测试环节整体外包", "驻场人力补足 5 人",
                 "核心模块不外包，仅购买技术支持"],
    "上线决策": ["采用灰度 5%→50%→全量", "推迟一晚上线避开财报窗口",
                 "回滚至前一版本并冻结发布"],
}


def build_decisions(projects, meetings, employees, rng):
    """PRJ27 决策记录（ADR）：只登记真正形成决议的会议与重大技术选择。"""
    emp_by_id = {e["emp_id"]: e for e in employees}
    mtg_by_proj = defaultdict(list)
    for m in meetings:
        if m["is_decision_made"] and m["meeting_status"] == "已召开":
            mtg_by_proj[m["project_code"]].append(m)
    rows = []
    did = 0
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        n = {"S": 1, "M": 3, "L": 5, "XL": 8}[p["_scale"]]
        pool = mtg_by_proj.get(p["project_code"], [])
        for i in range(rng.randint(1, n)):
            did += 1
            d = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                          min(p["_end"], C.REF_DATE))
            dtype = _weighted(rng, [
                ("架构决策", 0.22), ("技术选型", 0.26), ("产品方案", 0.20),
                ("商务决策", 0.06), ("资源调配", 0.09), ("优先级裁决", 0.09),
                ("外包决策", 0.04), ("上线决策", 0.04)])
            mtg = pool[i % len(pool)] if pool and i < len(pool) else None
            alt = rng.choice([
                "方案A：自研组件（可控但需 3 人月）；方案B：采购商业版（2 周接入，年费 18 万）。否决 A，因工期不允许。",
                "方案A：单库分表（改造小，扩展性差）；方案B：垂直拆分（改造大，长期更优）。否决 B，因当期需求不支持。",
                "方案A：一次性上线（回滚成本高）；方案B：灰度分批（周期长）。否决 A，因涉及资金链路。",
                "方案A：外包交付（响应快，质量风险）；方案B：自建团队（周期长，能力沉淀）。否决 B，因季度目标已锁定。",
            ])
            deciders = [e for e in employees
                        if e["emp_id"] in (p["pm_emp_id"], p["sponsor_emp_id"])]
            decider = deciders[0]["emp_id"] if deciders else p["pm_emp_id"]
            rows.append({
                "decision_id": f"ADR{did:05d}",
                "decision_no": f"{p['project_code']}-ADR-{did:03d}",
                "project_code": p["project_code"],
                "decision_title": rng.choice(DECISION_TITLES[dtype]),
                "decision_type": dtype,
                "decision_context": rng.choice([
                    "当期排期紧张且依赖方接口未就绪，需在不牺牲主流程的前提下收敛范围",
                    "线上出现两次同类故障，架构评审要求给出根本解",
                    "客户合同约定的验收条款变更，需重新评估交付路径",
                    "季度成本目标压降 8%，需在人力与云资源之间重新配比",
                ]),
                "alternatives": alt,
                "decision_result": rng.choice([
                    "采用方案B，两周内完成接入，设置回滚开关",
                    "采用折中方案：先小范围试点一个业务线，验证后再推广",
                    "决策暂缓，待补充压测数据后二次评审",
                    "采纳评审意见，按方案A实施并同步更新基线",
                ]),
                "decision_date": d,
                "decider_emp_id": decider,
                "participants": ",".join(rng.sample(
                    [e["emp_id"] for e in employees[:400]], 3)) if employees else "",
                "meeting_id": "",
                "impact_scope": rng.choices(
                    ["单模块", "单服务", "整个项目", "多个项目", "整个业务线", "全公司技术栈"],
                    [0.24, 0.26, 0.28, 0.12, 0.07, 0.03])[0],
                "is_reversible": 1 if rng.random() < 0.68 else 0,
                "decision_status": rng.choices(
                    ["提议中", "已决策", "执行中", "已落地", "已推翻", "已废弃"],
                    [0.06, 0.20, 0.24, 0.42, 0.05, 0.03])[0],
                "override_reason": "",
                "cr_id": "",
                "doc_url": f"https://wiki.yunqi.com/adr/{p['project_code']}/ADR-{did:03d}",
                "_mtg": mtg["meeting_id"] if mtg else "",
            })
    # 回填会议号（单向引用，不留悬挂外键）
    for r in rows:
        r["meeting_id"] = r.pop("_mtg", "")
        if r["decision_status"] == "已推翻":
            r["override_reason"] = "上线后观察指标未达预期，经技术委员会复议改为原方案"
    return rows


SPRINT_TYPES = [("常规迭代(2周)", 0.62), ("长迭代(3-4周)", 0.14),
                ("版本发布", 0.10), ("紧急修复迭代", 0.07),
                ("技术专项迭代", 0.06), ("预研冲刺", 0.01)]


def build_sprints(projects, meetings, employees, rng):
    """PRJ19 迭代：敏捷项目按 2 周节奏滚动，非敏捷项目按版本节奏。"""
    mtg_by_proj = defaultdict(list)
    for m in meetings:
        if m["meeting_type"] in ("迭代回顾会", "迭代评审会"):
            mtg_by_proj[m["project_code"]].append(m["meeting_id"])
    rows = []
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        agile = p["_ptype"] in ("自研产品", "基础设施", "客户定制", "内部工具",
                                "数据治理", "技术预研", "战略攻坚")
        seq = 0
        d = p["_start"]
        # 迭代只覆盖最近两年，避免 5 年 × 148 项目产生数万行
        d = max(d, date(2025, 1, 1))
        while d < min(p["_end"], C.REF_DATE) and seq < 30:
            seq += 1
            stype = _weighted(rng, SPRINT_TYPES) if agile else "版本发布"
            length = {"常规迭代(2周)": 14, "长迭代(3-4周)": 21, "版本发布": 28,
                      "紧急修复迭代": 7, "技术专项迭代": 21, "预研冲刺": 21}[stype]
            s0 = d
            s1 = min(d + timedelta(days=length - 1), C.REF_DATE)
            if s1 <= s0:
                break
            if s1 < C.REF_DATE - timedelta(days=3):
                sstatus = rng.choices(["已完成", "已取消", "提前结束"],
                                      [0.95, 0.03, 0.02])[0]
            elif s0 <= C.REF_DATE <= s1:
                sstatus = "进行中"
            else:
                sstatus = "未开始"
            cap = round(len([1]) * rng.uniform(28, 90), 2)
            committed = round(rng.uniform(12, 60), 1) if agile else round(rng.uniform(30, 120), 1)
            if sstatus == "已完成":
                completed = round(committed * rng.uniform(0.62, 1.05), 1)
            elif sstatus == "进行中":
                completed = round(committed * rng.uniform(0.1, 0.7), 1)
            else:
                completed = 0.0
            rows.append({
                "sprint_code": f"{p['project_code']}-S{seq:02d}",
                "sprint_name": f"S{seq:02d}-{rng.choice(['功能交付', '体验优化', '稳定性专项', '版本收口', '性能攻坚'])}",
                "project_code": p["project_code"],
                "sprint_type": stype,
                "sprint_seq": seq,
                "start_date": s0,
                "end_date": s1,
                "sprint_goal": rng.choice([
                    "完成主流程改造并通过验收用例",
                    "把核心接口 P99 压到 200ms 以内",
                    "上线灰度版本并收敛线上问题",
                    "完成数据口径对齐，消除对账差异",
                    "补齐权限模型，通过安全评审",
                ]),
                "team_capacity": cap,
                "committed_points": committed,
                "completed_points": completed,
                "completion_rate": round(completed / committed * 100, 2) if committed else 0,
                "actual_hours": 0.0,
                "sprint_status": sstatus,
                "is_scope_frozen": 1 if sstatus in ("已完成", "进行中") and rng.random() < 0.85 else 0,
                "release_id": "",
                "retro_meeting_id": "",
                "scrum_master_emp_id": p["pm_emp_id"],
                "remark": "" if rng.random() < 0.8 else rng.choice([
                    "含法定节假日，容量按 0.9 折算", "关键依赖方延期两天，已调整范围",
                    "团队新增 1 名外包，容量上浮 12%"]),
                "_proj": p,
            })
            d = s1 + timedelta(days=1)
        # 回顾会关联
        pool = mtg_by_proj.get(p["project_code"], [])
        for i, r in enumerate([x for x in rows if x["project_code"] == p["project_code"]]):
            if pool and i < len(pool):
                r["retro_meeting_id"] = pool[i]
    return rows


def build_requirements(projects, sprints, employees, rng):
    """PRJ18 项目需求单：一行一个需求，含父需求两级结构、故事点、状态机。"""
    emp_by_id = {e["emp_id"]: e for e in employees}
    prod_pool = [e for e in employees
                 if e["_org"]["func_tag"] in ("product", "bizops") and
                 e["grade_code"] in ("P5", "P6", "P7", "P8")]
    sprint_by_proj = defaultdict(list)
    for s in sprints:
        sprint_by_proj[s["project_code"]].append(s)
    rows = []
    rid = 0
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        n = {"S": 8, "M": 16, "L": 28, "XL": 40}[p["_scale"]]
        n = max(4, int(n * rng.uniform(0.7, 1.3)))
        srcs = REQ_SOURCE_BY_PROJECT.get(p["_ptype"], ["产品规划", "内部效率诉求"])
        my_sprints = sorted(sprint_by_proj.get(p["project_code"], []),
                            key=lambda s: s["start_date"])
        for i in range(n):
            rid += 1
            rtype = _weighted(rng, [
                ("新功能", 0.34), ("功能优化", 0.18), ("体验优化", 0.10),
                ("技术重构", 0.08), ("性能优化", 0.08), ("安全加固", 0.05),
                ("数据需求", 0.06), ("合规需求", 0.03), ("缺陷修复", 0.05),
                ("运营配置", 0.03)])
            pts = rng.choice(FIB_POINTS)
            raise_date = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                                   min(p["_end"], C.REF_DATE))
            # 需求状态：按项目状态推导，保证结项项目不出现"开发中"
            if p["_status"] in CLOSED_STATUS:
                rstatus = rng.choices(["已上线", "已验收", "已关闭", "已取消"],
                                      [0.42, 0.34, 0.18, 0.06])[0]
            elif p["_status"] in ("待验收", "已验收"):
                rstatus = rng.choices(["已上线", "待上线", "待测试", "已验收", "已关闭"],
                                      [0.40, 0.16, 0.12, 0.24, 0.08])[0]
            elif p["_status"] == "暂停":
                rstatus = rng.choices(["开发中", "挂起", "待排期", "已取消"],
                                      [0.30, 0.44, 0.18, 0.08])[0]
            elif p["_status"] == "延期":
                rstatus = rng.choices(["开发中", "待测试", "待上线", "已上线", "挂起"],
                                      [0.36, 0.20, 0.18, 0.20, 0.06])[0]
            else:
                rstatus = rng.choices(
                    ["待评估", "已评估", "待排期", "已排期", "开发中", "待测试",
                     "待上线", "已上线", "已验收", "已关闭", "已取消", "挂起"],
                    [0.04, 0.06, 0.10, 0.10, 0.26, 0.12, 0.08, 0.14, 0.06, 0.02, 0.01, 0.01])[0]
            est = round(pts * rng.uniform(4.0, 9.0), 2)
            if rstatus in ("已上线", "已验收", "已关闭"):
                actual = round(est * rng.uniform(0.75, 1.65), 2)
            elif rstatus in ("开发中", "待测试", "待上线"):
                actual = round(est * rng.uniform(0.15, 0.85), 2)
            else:
                actual = 0.0
            planned_online = raise_date + timedelta(days=rng.randint(20, 150))
            actual_online = None
            if rstatus in ("已上线", "已验收") and planned_online <= C.REF_DATE:
                actual_online = min(planned_online + timedelta(days=rng.randint(-10, 40)),
                                    C.REF_DATE)
            spr = None
            if my_sprints and rstatus in ("已排期", "开发中", "待测试", "待上线",
                                          "已上线", "已验收", "已关闭"):
                cands = [s for s in my_sprints if s["start_date"] <= max(
                    planned_online, raise_date)]
                spr = cands[-1] if cands else my_sprints[0]
            owner = p["pm_emp_id"] if p["_ptype"] in ("客户定制",) else (
                rng.choice(prod_pool)["emp_id"] if prod_pool else p["pm_emp_id"])
            rows.append({
                "requirement_id": f"REQ{rid:07d}",
                "requirement_no": f"{p['project_code']}-REQ-{rid % 9999:04d}",
                "project_code": p["project_code"],
                "parent_requirement_id": "",
                "requirement_title": rng.choice(REQ_TITLES[rtype]),
                "requirement_type": rtype,
                "requirement_source": rng.choice(srcs),
                "priority": rng.choices(["P0", "P1", "P2", "P3", "P4"],
                                        [0.05, 0.24, 0.42, 0.24, 0.05])[0],
                "requester_emp_id": owner,
                "source_customer_code": "",
                "business_value_score": round(rng.uniform(35, 98), 2),
                "story_points": pts,
                "estimated_hours": est,
                "actual_hours": actual,
                "requirement_status": rstatus,
                "review_status": rng.choices(
                    ["未评审", "评审中", "评审通过", "评审不通过"],
                    [0.07, 0.07, 0.82, 0.04])[0],
                "raise_date": raise_date,
                "planned_online_date": planned_online if planned_online <= date(2027, 6, 30) else date(2027, 6, 30),
                "actual_online_date": actual_online,
                "owner_emp_id": owner,
                "sprint_code": spr["sprint_code"] if spr else "",
                "is_billable_req": 1 if p["is_billable"] and rng.random() < 0.85 else 0,
                "change_count": rng.choices([0, 0, 0, 1, 1, 2, 3, 5],
                                            [0.42, 0.14, 0.08, 0.15, 0.08, 0.07, 0.04, 0.02])[0],
                "close_reason": "",
                "tags": ",".join(rng.sample(
                    ["支付", "会员", "国际化", "搜索", "推荐", "风控", "数据",
                     "体验", "合规", "性能"], rng.randint(1, 3))),
            })
        # 父子结构：给 ~15% 的需求挂父需求（同一项目内）
        my = [r for r in rows if r["project_code"] == p["project_code"]]
        if len(my) >= 6:
            for r in my:
                if r["story_points"] >= 13 and rng.random() < 0.5:
                    parent = rng.choice([x for x in my if x["requirement_id"] != r["requirement_id"]])
                    r["parent_requirement_id"] = parent["requirement_id"]
    # 终态回填 close_reason
    for r in rows:
        st = r["requirement_status"]
        if st == "已关闭":
            r["close_reason"] = rng.choices(
                ["已交付上线", "需求取消", "合并至其他需求", "转为技术债"],
                [0.55, 0.18, 0.17, 0.10])[0]
        elif st == "已取消":
            r["close_reason"] = rng.choice(["需求取消", "合并至其他需求"])
    return rows


WORK_ITEM_TYPES = [("需求", 0.74), ("缺陷", 0.10), ("技术任务", 0.08),
                   ("技术债", 0.04), ("优化项", 0.03), ("文档任务", 0.01)]


def build_sprint_scope(sprints, requirements, employees, rng):
    """PRJ20 迭代范围：一行=一迭代×一工作项，含纳入时点与移出记录。"""
    req_by_sprint = defaultdict(list)
    for r in requirements:
        if r["sprint_code"]:
            req_by_sprint[r["sprint_code"]].append(r)
    emp_pool = [e["emp_id"] for e in employees]
    rows = []
    sid = 0
    for s in sprints:
        items = req_by_sprint.get(s["sprint_code"], [])
        # 缺陷/技术任务也进迭代范围
        extra = rng.randint(0, 3)
        for it in items:
            sid += 1
            pts = it["story_points"]
            cur = pts
            scope_status = "已完成" if s["sprint_status"] == "已完成" and rng.random() < 0.86 else (
                "开发中" if s["sprint_status"] == "进行中" else "已纳管")
            remove_date = None
            remove_reason = ""
            complete_date = None
            if s["sprint_status"] == "已完成" and scope_status != "已完成":
                scope_status = rng.choices(["已移出", "已延期至下迭代", "已拆分"],
                                           [0.5, 0.35, 0.15])[0]
            if scope_status in ("已移出", "已延期至下迭代"):
                remove_date = _rand_day(rng, s["start_date"], s["end_date"])
                remove_reason = rng.choice(["优先级下降", "估算偏大", "依赖阻塞",
                                            "需求变更", "P0插队"])
                cur = round(pts * rng.uniform(0.5, 1.5), 1)
            elif scope_status == "已完成":
                complete_date = _rand_day(rng, s["start_date"], s["end_date"])
            elif scope_status == "已拆分":
                cur = round(pts * 0.6, 1)
            rows.append({
                "sprint_scope_id": f"SC{sid:07d}",
                "sprint_code": s["sprint_code"],
                "project_code": s["project_code"],
                "work_item_id": it["requirement_id"],
                "work_item_type": "需求",
                "requirement_id": it["requirement_id"],
                "include_date": max(s["start_date"], it["raise_date"]),
                "include_points": pts,
                "current_points": cur,
                "scope_status": scope_status,
                "remove_date": remove_date,
                "remove_reason": remove_reason,
                "complete_date": complete_date,
                "is_emergency_insert": 1 if rng.random() < 0.06 else 0,
                "actual_hours": round(it["actual_hours"] * rng.uniform(0.5, 1.0), 2)
                if it["actual_hours"] else 0.0,
                "assignee_emp_id": it["owner_emp_id"],
            })
        for _ in range(extra):
            sid += 1
            wtype = _weighted(rng, WORK_ITEM_TYPES)
            pts = rng.choice([0.5, 1, 2, 3])
            rows.append({
                "sprint_scope_id": f"SC{sid:07d}",
                "sprint_code": s["sprint_code"],
                "project_code": s["project_code"],
                "work_item_id": f"WI{sid:07d}",
                "work_item_type": wtype,
                "requirement_id": "",
                "include_date": s["start_date"],
                "include_points": pts,
                "current_points": pts,
                "scope_status": "已完成" if s["sprint_status"] == "已完成" else "开发中",
                "remove_date": None,
                "remove_reason": "",
                "complete_date": s["end_date"] if s["sprint_status"] == "已完成" else None,
                "is_emergency_insert": 1 if wtype == "缺陷" and rng.random() < 0.5 else 0,
                "actual_hours": round(pts * rng.uniform(2, 6), 2) if s["sprint_status"] == "已完成" else 0.0,
                "assignee_emp_id": rng.choice(emp_pool) if emp_pool else "",
            })
    return rows


# ======================================================================
# 风险 / 问题 / 变更 / 干系人：项目治理的四张流水表
# ======================================================================

PROB_LEVELS = [("极高", 5), ("高", 4), ("中", 3), ("低", 2), ("极低", 1)]
IMPACT_LEVELS = [("灾难", 5), ("严重", 4), ("中等", 3), ("轻微", 2), ("可忽略", 1)]

# PRJ24.risk_category 的字典枚举（11 值，禁止自造）
RISK_CATEGORIES = [
    ("需求风险", 0.15), ("技术风险", 0.18), ("进度风险", 0.16),
    ("预算风险", 0.10), ("资源风险", 0.12), ("质量风险", 0.10),
    ("供应商风险", 0.05), ("合规风险", 0.04), ("依赖风险", 0.05),
    ("客户风险", 0.03), ("人员流失风险", 0.02),
]
RISK_TITLES = {
    "需求风险": ["客户验收口径持续变更", "需求范围未锁定", "关键干系人对方案存在分歧"],
    "技术风险": ["核心依赖开源组件停止维护", "存量系统无自动化测试", "高并发场景压测未通过"],
    "进度风险": ["关键路径依赖外部团队交付", "联调环境长期不可用", "招聘计划未按期到位"],
    "预算风险": ["云资源用量超预期", "外包单价上涨", "人力复用导致工时分摊争议"],
    "资源风险": ["核心架构师单点依赖", "测试资源被高优项目占用", "跨业务线借调审批慢"],
    "质量风险": ["缺陷密度高于基线", "回归用例覆盖率不足", "上线后回滚预案未验证"],
    "供应商风险": ["供应商交付质量不达预期", "供应商人员流动频繁", "结算口径与合同不一致"],
    "合规风险": ["个人信息采集范围超授权", "数据出境评估结论未出", "等保整改项未闭环"],
    "依赖风险": ["三方接口鉴权存在越权可能", "依赖库存在高危漏洞", "上下游发布节奏不同步"],
    "客户风险": ["客户预算周期变化", "客户侧环境未就绪", "客户方关键决策人更换"],
    "人员流失风险": ["关键角色离职", "业务线合并导致优先级重置", "厂商组织调整影响决策链"],
}
# risk_status 的字典枚举（7 值）；结项项目的风险必须终态
RISK_STATUS_OPEN = ["已识别", "评估中", "已制定应对", "监控中", "已发生"]
RISK_STATUS_CLOSED = ["已关闭", "已过期未处理"]


def build_risks(projects, members, employees, rng):
    """PRJ24 项目风险：每项目 0~3 条；结项项目的风险必须终态。"""
    rows = []
    rid = 0
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        n = {"S": 1, "M": 2, "L": 3, "XL": 4}[p["_scale"]]
        n = rng.randint(0, n)
        closed = p["_status"] in CLOSED_STATUS
        for _ in range(n):
            rid += 1
            cat = _weighted(rng, RISK_CATEGORIES)
            prob = _weighted(rng, [(l, {5: 0.04, 4: 0.14, 3: 0.42, 2: 0.30, 1: 0.10}[v])
                                   for l, v in PROB_LEVELS])
            imp = _weighted(rng, [(l, {5: 0.03, 4: 0.12, 3: 0.40, 2: 0.32, 1: 0.13}[v])
                                  for l, v in IMPACT_LEVELS])
            pv = dict(PROB_LEVELS)[prob]
            iv = dict(IMPACT_LEVELS)[imp]
            score = pv * iv
            level = "极高" if score >= 16 else ("高" if score >= 10 else (
                "中" if score >= 5 else "低"))
            identify = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                                 min(p["_end"], C.REF_DATE))
            if closed:
                rstatus = rng.choices(RISK_STATUS_CLOSED, [0.78, 0.22])[0]
                close_date = _rand_day(rng, identify, min(p["_end"], C.REF_DATE))
                residual = 0
            else:
                rstatus = rng.choices(RISK_STATUS_OPEN,
                                      [0.14, 0.12, 0.34, 0.32, 0.08])[0]
                close_date = None
                residual = (max(1, int(score * rng.uniform(0.0, 0.5)))
                            if rstatus == "监控中" else 0)
            owner = p["pm_emp_id"]
            rows.append({
                "risk_id": f"RSK{rid:06d}",
                "risk_no": f"{p['project_code']}-RSK-{rid % 9999:04d}",
                "project_code": p["project_code"],
                "risk_title": rng.choice(RISK_TITLES[cat]),
                "risk_category": cat,
                "risk_desc": rng.choice([
                    "当前已出现 2 次同源问题，若不干预将影响验收节点",
                    "依赖方交付计划存在不确定性，尚无书面确认",
                    "历史数据量超预期，改造方案需重新评估容量",
                    "关键角色为单点，一旦缺位将阻塞关键路径",
                    "合同条款与内部执行口径不一致，存在结算争议可能",
                ]),
                "probability": prob,
                "impact_level": imp,
                "risk_score": score,
                "risk_level": level,
                "response_strategy": rng.choices(
                    ["规避", "减轻", "转移", "接受", "上报"],
                    [0.18, 0.44, 0.16, 0.14, 0.08])[0],
                "response_plan": rng.choice([
                    "设置双周跟踪点，指定备选供应商并完成一次演练",
                    "提前完成核心模块改造，把依赖后移并设置降级开关",
                    "增加自动化回归用例覆盖关键链路，缺陷密度超阈值即冻结发布",
                    "由技术委员会介入评审，必要时调整里程碑预测日",
                ]),
                "owner_emp_id": owner,
                "identify_date": identify,
                "planned_close_date": identify + timedelta(days=rng.randint(10, 120)),
                "risk_status": rstatus,
                "close_date": close_date,
                "is_converted_to_issue": 1 if rstatus in ("已发生", "已过期未处理") else 0,
                "residual_risk_score": residual,
                "is_escalated": 0,
            })
    return rows


# PRJ25.issue_type 的字典枚举（10 值，禁止自造）
ISSUE_TYPES = [
    ("技术障碍", 0.22), ("依赖阻塞", 0.16), ("资源缺口", 0.13),
    ("需求不清", 0.13), ("环境问题", 0.09), ("数据问题", 0.08),
    ("客户配合", 0.06), ("流程审批", 0.06), ("人员变动", 0.04),
    ("第三方服务故障", 0.03),
]
ISSUE_TITLES = {
    "技术障碍": ["预发环境数据不一致", "存量数据迁移校验不通过", "压测结论未达容量目标"],
    "依赖阻塞": ["第三方接口超时频发", "上游团队交付延期", "外部评审排期未落实"],
    "资源缺口": ["测试人力不足需排队", "云资源配额申请未批", "外包人员到位延迟"],
    "需求不清": ["需求描述有歧义需澄清", "验收标准未量化", "范围蔓延未走变更流程"],
    "环境问题": ["开发环境频繁不可用", "证书过期导致调用失败", "监控告警缺失"],
    "数据问题": ["历史数据脏数据未清洗", "对账口径不一致", "迁移后条数不一致"],
    "客户配合": ["客户侧环境未就绪", "客户业务部门未按时确认", "客户数据脱敏未提供"],
    "流程审批": ["发布窗口与变更审批冲突", "工时填报口径不统一", "上线单审批链路过长"],
    "人员变动": ["核心成员被临时借调", "新成员上手周期长", "关键角色离职交接不充分"],
    "第三方服务故障": ["供应商交付不达预期", "云厂商故障影响可用性", "短信网关限流"],
}
ISSUE_IMPACT_SCOPES = [("单人", 0.14), ("单任务", 0.26), ("单迭代", 0.22),
                       ("整个项目", 0.22), ("多个项目", 0.08),
                       ("客户生产环境", 0.06), ("全公司", 0.02)]
ESCALATION_PATHS = [("项目内解决", 0.34), ("上报PMO", 0.28), ("上报事业线", 0.18),
                    ("上报公司级", 0.08), ("客户方升级", 0.08), ("供应商升级", 0.04)]
URGENCY_SLA = {"阻塞(P0)": 1, "高(P1)": 3, "中(P2)": 7, "低(P3)": 15}


def build_issues(projects, risks, members, employees, rng):
    """PRJ25 项目问题：每项目 1~6 条，SLA 按紧急度判定是否超期。"""
    emp_pool = [e["emp_id"] for e in employees]
    risk_by_proj = defaultdict(list)
    for r in risks:
        if r["is_converted_to_issue"]:
            risk_by_proj[r["project_code"]].append(r["risk_id"])
    rows = []
    iid = 0
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        n = rng.randint(1, {"S": 2, "M": 3, "L": 5, "XL": 6}[p["_scale"]])
        closed = p["_status"] in CLOSED_STATUS
        rpool = risk_by_proj.get(p["project_code"], [])
        for _ in range(n):
            iid += 1
            ity = _weighted(rng, ISSUE_TYPES)
            urgency = rng.choices(["阻塞(P0)", "高(P1)", "中(P2)", "低(P3)"],
                                  [0.05, 0.22, 0.48, 0.25])[0]
            found = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                              min(p["_end"], C.REF_DATE))
            if closed:
                istatus = rng.choices(["已解决", "已关闭"], [0.58, 0.42])[0]
            else:
                istatus = rng.choices(
                    ["待受理", "处理中", "待验证", "已解决", "已关闭", "已挂起", "已升级"],
                    [0.16, 0.28, 0.14, 0.20, 0.12, 0.06, 0.04])[0]
            resolved = istatus in ("已解决", "已关闭")
            resolve_date = (_rand_day(rng, found, min(found + timedelta(days=40), C.REF_DATE))
                            if resolved else None)
            resolve_days = (resolve_date - found).days if resolve_date else None
            sla = URGENCY_SLA[urgency]
            breach = 1 if resolve_days is not None and resolve_days > sla else 0
            rows.append({
                "issue_id": f"ISS{iid:06d}",
                "issue_no": f"{p['project_code']}-ISS-{iid % 9999:04d}",
                "project_code": p["project_code"],
                "issue_title": rng.choice(ISSUE_TITLES[ity]),
                "issue_type": ity,
                "issue_desc": rng.choice([
                    "已连续三天未推进，影响本周交付范围，需协调资源",
                    "定位到为配置缺失，修复后需回归验证",
                    "依赖方给出新时间点，与当前基线冲突",
                    "现象偶发，缺少可复现路径，需补充日志埋点",
                ]),
                "urgency": urgency,
                "impact_scope": _weighted(rng, ISSUE_IMPACT_SCOPES),
                "reporter_emp_id": rng.choice(emp_pool) if emp_pool else p["pm_emp_id"],
                "assignee_emp_id": p["pm_emp_id"] if rng.random() < 0.3 else (
                    rng.choice(emp_pool) if emp_pool else p["pm_emp_id"]),
                "requirement_id": "",
                "risk_id": rpool.pop() if rpool else "",
                "found_date": found,
                "resolve_date": resolve_date,
                "resolve_days": resolve_days,
                "is_breach_sla": breach,
                "issue_status": istatus,
                "escalation_path": (_weighted(rng, ESCALATION_PATHS)
                                    if istatus in ("已升级", "待受理") else "项目内解决"),
                "solution": ("已完成修复并回归通过，同步更新排查手册" if resolved
                             else ""),
                "remark": "",
            })
    return rows


CR_TYPES = [("范围变更", 0.34), ("进度变更", 0.20), ("预算变更", 0.12),
            ("资源变更", 0.08), ("技术方案变更", 0.10),
            ("合同条款变更", 0.08), ("验收标准变更", 0.08)]
CR_REASONS = [("客户新增需求", 0.28), ("需求理解偏差", 0.12), ("技术方案不可行", 0.12),
              ("依赖方延期", 0.12), ("资源不足", 0.09), ("工期压缩", 0.08),
              ("成本超支", 0.06), ("战略调整", 0.05), ("法规合规变化", 0.04),
              ("线上故障倒逼", 0.04)]
CR_TITLES = {
    "范围变更": ["新增导出功能", "调整审核流程", "增加多语言支持", "移除非核心模块"],
    "进度变更": ["里程碑顺延两周", "提前上线时间", "调整迭代节奏"],
    "预算变更": ["云资源预算追加", "外包费用调整", "差旅预算追加"],
    "资源变更": ["增加 3 名开发人力", "替换外包供应商", "调整团队构成"],
    "技术方案变更": ["由自建改为采购", "替换中间件", "调整部署架构"],
    "合同条款变更": ["合同金额调整", "付款节点变更", "服务范围修订"],
    "验收标准变更": ["验收标准修订", "验收口径细化为量化指标", "补充性能验收项"],
}
CR_IMPACT_SCOPES = [("仅进度", 0.26), ("仅成本", 0.14), ("仅范围", 0.16),
                    ("范围+进度", 0.16), ("范围+成本", 0.10),
                    ("进度+成本", 0.10), ("三者均影响", 0.06), ("不影响", 0.02)]
CR_APPROVAL_LEVELS = [("项目经理", 0.34), ("产品负责人", 0.18), ("PMO", 0.18),
                      ("事业线负责人", 0.16), ("公司级CCB", 0.08),
                      ("客户方确认", 0.06)]
CR_APPROVAL_STATUS = [("草稿", 0.05), ("待审批", 0.08), ("审批中", 0.08),
                      ("已批准", 0.28), ("已驳回", 0.06), ("已撤回", 0.03),
                      ("已实施", 0.38), ("已失效", 0.04)]
CR_IMPLEMENT_STATUS = [("未实施", 0.20), ("实施中", 0.16), ("已实施", 0.50),
                       ("部分实施", 0.08), ("已放弃", 0.06)]


def build_change_requests(projects, employees, rng):
    """PRJ26 变更单：走 CCB 审批，结项项目变更必须终态。"""
    emp_pool = [e["emp_id"] for e in employees]
    rows = []
    cid = 0
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        n = {"S": 1, "M": 2, "L": 4, "XL": 6}[p["_scale"]]
        closed = p["_status"] in CLOSED_STATUS
        for _ in range(rng.randint(0, n)):
            cid += 1
            ctype = _weighted(rng, CR_TYPES)
            apply = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                              min(p["_end"], C.REF_DATE))
            if closed:
                astatus = rng.choices(["已批准", "已驳回", "已实施", "已失效"],
                                      [0.28, 0.12, 0.52, 0.08])[0]
            else:
                astatus = _weighted(rng, CR_APPROVAL_STATUS)
            approved = astatus in ("已批准", "已实施")
            if closed:
                impl = rng.choices(["已实施", "部分实施", "已放弃"], [0.82, 0.12, 0.06])[0]
            elif approved:
                impl = rng.choices(["未实施", "实施中", "已实施"], [0.22, 0.30, 0.48])[0]
            else:
                impl = rng.choices(["未实施", "已放弃"], [0.80, 0.20])[0]
            rows.append({
                "cr_id": f"CR{cid:06d}",
                "cr_no": f"{p['project_code']}-CR-{cid % 9999:04d}",
                "project_code": p["project_code"],
                "cr_type": ctype,
                "cr_title": rng.choice(CR_TITLES[ctype]),
                "cr_reason": _weighted(rng, CR_REASONS),
                "cr_desc": rng.choice([
                    "客户在验收前提出补充要求，需评估工期与费用影响",
                    "原方案在压测中暴露瓶颈，需替换技术组件",
                    "依赖方交付延期，需同步调整里程碑与资源投入",
                    "为满足合规要求补充审计与脱敏改造",
                ]),
                "impact_scope": _weighted(rng, CR_IMPACT_SCOPES),
                "schedule_impact_days": rng.choices(
                    [0, 0, 1, 2, 3, 5, 7, 10, 15, 21, 30],
                    [0.24, 0.10, 0.12, 0.12, 0.10, 0.09, 0.08, 0.07, 0.05, 0.02, 0.01])[0],
                "cost_impact_amount": round(rng.choices(
                    [0, 2.8, 5.6, 12.0, 28.0, 56.0, 120.0],
                    [0.30, 0.16, 0.16, 0.16, 0.10, 0.08, 0.04])[0], 2),
                "scope_impact_mandays": round(rng.choices(
                    [0, 2, 5, 10, 20, 40], [0.34, 0.20, 0.20, 0.14, 0.08, 0.04])[0], 1),
                "applicant_emp_id": rng.choice(emp_pool) if emp_pool else p["pm_emp_id"],
                "apply_date": apply,
                "approval_level": _weighted(rng, CR_APPROVAL_LEVELS),
                "approval_status": astatus,
                "approver_emp_id": p["sponsor_emp_id"] if rng.random() < 0.6 else p["pm_emp_id"],
                "approval_date": _rand_day(rng, apply, min(apply + timedelta(days=15),
                                                           C.REF_DATE))
                if astatus not in ("草稿", "待审批", "审批中", "已撤回") else None,
                "approval_comment": rng.choice([
                    "同意，按调整后计划执行，纳入下一版基线",
                    "同意变更但需压缩范围，不得延长上线时间",
                    "暂不同意，要求补充成本测算后重新提交",
                    "同意，费用由需求方预算承担",
                ]) if astatus in ("已批准", "已实施", "已驳回", "已失效") else "",
                "implement_status": impl,
                "implement_date": _rand_day(rng, apply, min(apply + timedelta(days=45),
                                                            C.REF_DATE))
                if impl in ("已实施", "部分实施") else None,
                "requirement_id": "",
                "is_baseline_reset": 1 if approved and rng.random() < 0.42 else 0,
                "is_customer_confirmed": 1 if ctype in ("范围变更", "合同条款变更",
                                                       "验收标准变更")
                and rng.random() < 0.72 else 0,
            })
    return rows


# PRJ28.stakeholder_type 的字典枚举（11 值，禁止自造）
STAKEHOLDER_TYPES = [
    ("内部高管", 0.08), ("内部业务方", 0.14), ("内部技术方", 0.13),
    ("PMO", 0.08), ("财务", 0.07), ("法务", 0.04),
    ("客户决策人", 0.14), ("客户使用方", 0.12), ("供应商", 0.08),
    ("合作伙伴", 0.07), ("监管机构", 0.05),
]
INFLUENCE = [("高", 0.34), ("中", 0.46), ("低", 0.20)]
COMM_PREF = [("书面邮件", 0.32), ("即时通讯", 0.30), ("当面汇报", 0.18),
             ("电话", 0.12), ("数据看板自助", 0.08)]
COMM_FREQ = [("每日", 0.08), ("每周", 0.34), ("双周", 0.16), ("每月", 0.22),
             ("每季度", 0.08), ("按需", 0.06), ("里程碑节点", 0.06)]
ATTITUDE = [("强力支持", 0.14), ("支持", 0.40), ("中立", 0.28),
            ("保留", 0.12), ("反对", 0.06)]
STAKEHOLDER_STATUS = [("活跃", 0.62), ("低活跃", 0.20), ("已调岗", 0.08),
                      ("已离职(外部)", 0.04), ("已终止合作", 0.06)]


def build_stakeholders(projects, employees, rng):
    """PRJ28 项目干系人：内部员工 + 外部客户/供应商，含权力-利益象限。"""
    emp_pool = [e for e in employees if e["_is_leader"]]
    rows = []
    sid = 0
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        n = {"S": 5, "M": 8, "L": 11, "XL": 14}[p["_scale"]]
        closed = p["_status"] in CLOSED_STATUS
        for _ in range(rng.randint(4, n)):
            sid += 1
            stype = _weighted(rng, STAKEHOLDER_TYPES)
            external = stype in ("客户决策人", "客户使用方", "供应商",
                                 "合作伙伴", "监管机构")
            if external:
                name = rng.choice(["王", "李", "张", "刘", "陈", "杨", "赵", "黄"]) + \
                    rng.choice(["总", "经理", "总监", "工", "老师"])
                emp_id = ""
            else:
                e = rng.choice(emp_pool) if emp_pool else employees[0]
                name = e.get("emp_name", e["emp_id"])
                emp_id = e["emp_id"]
            inf = _weighted(rng, INFLUENCE)
            inter = _weighted(rng, INFLUENCE)
            quad = ("重点管理" if inf == "高" and inter == "高" else
                    "令其满意" if inf == "高" else
                    "随时告知" if inter == "高" else "监督")
            first = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                              min(p["_end"], C.REF_DATE))
            last = None if closed else _rand_day(
                rng, first, C.REF_DATE)
            rows.append({
                "stakeholder_id": f"STK{sid:06d}",
                "project_code": p["project_code"],
                "stakeholder_type": stype,
                "stakeholder_name": name,
                "emp_id": emp_id,
                "customer_code": "" if not external else p.get("customer_code", ""),
                "org_name": rng.choice(["客户科技部", "客户运营部", "本公司财务部",
                                        "本公司 PMO", "外部供应商", "监管机构"]) if external else "",
                "job_title": rng.choice(["总监", "高级经理", "技术负责人", "经办人",
                                         "架构师", "副总裁"]),
                "influence_level": inf,
                "interest_level": inter,
                "power_interest_quadrant": quad,
                "comm_preference": _weighted(rng, COMM_PREF),
                "comm_frequency": _weighted(rng, COMM_FREQ),
                "concerns": rng.choice([
                    "关注交付时间与验收标准，担心影响业务上线",
                    "关注成本是否超预算，要求按月给出执行情况",
                    "关注系统稳定性与可维护性，担心遗留技术债",
                    "关注合规与数据安全，要求提供审计支撑材料",
                ]),
                "attitude": _weighted(rng, ATTITUDE),
                "is_decision_maker": 1 if stype in ("内部高管", "客户决策人",
                                                    "内部业务方")
                and rng.random() < 0.5 else 0,
                "first_contact_date": first,
                "last_contact_date": last,
                "stakeholder_status": ("已终止合作" if closed
                                       else _weighted(rng, STAKEHOLDER_STATUS)),
            })
    return rows


# ======================================================================
# 预算 / 成本 / 云资源 / 外包 / 预警：工时驱动成本核算的账务侧
# ======================================================================

VERSION_TYPES = [("初始预算", 0.42), ("追加预算", 0.20), ("削减预算", 0.12),
                 ("预算转移", 0.12), ("补充预算", 0.10), ("汇率调整", 0.04)]
BUDGET_BASIS = [("工时估算", 0.30), ("历史同类项目", 0.22), ("供应商报价", 0.12),
                ("云资源用量预测", 0.10), ("合同金额倒推", 0.14),
                ("管理层拍板", 0.06), ("产品路线图分解", 0.06)]
APPROVAL_STATUS = [("草稿", 0.05), ("部门审批中", 0.06), ("财务审批中", 0.05),
                   ("已批准", 0.70), ("已驳回", 0.04), ("已冻结", 0.10)]

# 预算科目占比（人力 62% / 外包 14% / 云 10% / 差旅 4% / 采购 6% / 其他 4%）
BUDGET_MIX = [("CI-01", 0.62), ("CI-02", 0.14), ("CI-03", 0.10),
              ("CI-04", 0.04), ("CI-05", 0.06), ("CI-06", 0.04)]


def build_budgets(projects, employees, rng):
    """PRJ13 项目预算：项目×科目×期间，含版本与基线标记。"""
    emp_pool = [e["emp_id"] for e in employees if e["_is_leader"]]
    rows = []
    bid = 0
    for p in projects:
        if p["_status"] in ("待立项", "立项审批中"):
            continue
        total = p["_budget"]
        # 预算期间：按项目跨度切成季度段
        quarters = []
        d = p["_start"]
        while d <= p["_end"]:
            quarters.append((d.year, (d.month - 1) // 3 + 1))
            m = (d.month - 1) // 3 * 3 + 4
            d = date(d.year + (m - 1) // 12, (m - 1) % 12 + 1, 1)
        if not quarters:
            quarters = [(p["_start"].year, (p["_start"].month - 1) // 3 + 1)]
        vtype = "初始预算" if p["_start"] >= date(2025, 1, 1) else _weighted(rng, VERSION_TYPES[1:])
        version = "V1.0" if vtype == "初始预算" else f"V{rng.randint(2, 4)}.0"
        astatus = _weighted(rng, APPROVAL_STATUS)
        for item_code, ratio in BUDGET_MIX:
            if item_code == "CI-06" and rng.random() < 0.4:
                continue
            # 该科目在整条项目期内的总预算
            item_total = total * ratio
            # 每季度权重：人力和外包按工期均匀，云前低后高，差旅/采购随机波动
            ws = []
            for qi in range(len(quarters)):
                if item_code in ("CI-01", "CI-02"):
                    w = 1.0
                elif item_code == "CI-03":
                    w = 0.5 + 0.16 * qi          # 云资源随上线逐步增长
                else:
                    w = rng.uniform(0.6, 1.4)
                ws.append(w)
            wsum = sum(ws) or 1.0
            for qi, (yy, qq) in enumerate(quarters):
                bid += 1
                amt = round(item_total * ws[qi] / wsum, 2)
                # 尾差补在最后一个季度，保证 Σ季度预算 = 科目总预算
                if qi == len(quarters) - 1:
                    amt = round(item_total - round(item_total * sum(ws[:-1]) / wsum, 2), 2)
                rows.append({
                    "budget_line_id": f"BG{bid:07d}",
                    "project_code": p["project_code"],
                    "budget_version": version,
                    "version_type": vtype,
                    "cost_item_code": item_code,
                    "budget_period": f"{yy}-Q{qq}",
                    "budget_amount": amt,
                    "currency": "CNY",
                    "budget_amount_cny": amt,
                    "budget_basis": (_weighted(rng, BUDGET_BASIS) if item_code != "CI-01"
                                     else "工时估算"),
                    "estimation_note": ("按人天单价×投入人天测算" if item_code == "CI-01"
                                        else "按历史同期用量与单价推算"),
                    "approval_status": astatus,
                    "approver_emp_id": rng.choice(emp_pool) if emp_pool else p["sponsor_emp_id"],
                    "approval_time": min(
                        datetime(p["_start"].year, p["_start"].month,
                                 min(p["_start"].day, 28), 15, 0, 0),
                        datetime(2026, 10, 31, 23, 59)),
                    "is_baseline": 1 if version == "V1.0" and item_code == "CI-01" else 0,
                    "cr_id": "",
                    "remark": "",
                })
    return rows


COST_SOURCES = [("人力分摊(PRJ12)", 0.34), ("云资源计量(PRJ15)", 0.16),
                ("外包结算(PRJ16)", 0.14), ("采购报销", 0.12), ("软件许可摊销", 0.08),
                ("差旅报销", 0.08), ("内部服务结算", 0.06), ("手工调整", 0.02)]
COST_STATUS = [("暂估", 0.12), ("已确认", 0.24), ("已入账", 0.54),
               ("已冲销", 0.04), ("待调整", 0.06)]


def build_project_costs(projects, timesheets, budgets, employees, rng):
    """PRJ14 项目实际成本：人力部分从工时归集，其余按科目模拟。"""
    # 只有已审批/已锁定的工时才能入账（待审批/草稿/已驳回不是成本，是"待确认"），
    # 这样 PRJ14 人力成本 ≡ PRJ12 分摊合计，成本链路可逐笔追溯。
    ts_by_proj_period = defaultdict(float)
    for t in timesheets:
        if t["approval_status"] not in ("已审批", "已锁定"):
            continue
        ts_by_proj_period[(t["project_code"], K.period_of(t["work_date"]))] += \
            t["labor_cost_amount"]
    budget_by_proj = defaultdict(float)
    for b in budgets:
        budget_by_proj[(b["project_code"], b["cost_item_code"])] += b["budget_amount"]
    rows = []
    cid = 0
    for p in projects:
        if p["_status"] in ("待立项", "立项审批中"):
            continue
        # 人力成本：直接取工时归集（时间、金额、口径完全自洽）
        for (pc, period), amt in sorted(ts_by_proj_period.items()):
            if pc != p["project_code"] or amt <= 0:
                continue
            cid += 1
            bud = budget_by_proj.get((p["project_code"], "CI-01"), 0.0) / max(
                1, len(set(k[1] for k in ts_by_proj_period if k[0] == pc)))
            rows.append({
                "cost_id": f"COST{cid:08d}",
                "project_code": p["project_code"],
                "cost_item_code": "CI-01",
                "cost_source": "人力分摊(PRJ12)",
                "source_doc_no": f"TS-{p['project_code']}-{period}",
                "occur_date": _cap_day(K.month_end(int(period[:4]),
                                                   int(period[5:7]))),
                "cost_period": period,
                "cost_amount": round(amt, 2),
                "currency": "CNY",
                "cost_amount_cny": round(amt, 2),
                "tax_included": 0,
                "tax_rate": 0,
                "supplier_code": "",
                "cost_center_code": p["cost_center_code"],
                "is_within_budget": 1 if amt <= bud or bud == 0 else 0,
                "overrun_amount": round(max(0.0, amt - bud), 2),
                "cost_status": "已入账" if period <= "2026-08" else (
                    "已确认" if period == "2026-09" else "暂估"),
                "invoice_no": "",
                "approver_emp_id": p["pm_emp_id"],
                "voucher_no": f"JV{period.replace('-', '')}{cid % 9999:04d}",
                "remark": "由工时明细按职级小时成本归集",
            })
        # 非人力成本：按科目季度模拟
        span_q = max(1, int((p["_end"] - p["_start"]).days / 91))
        for item_code in ("CI-02", "CI-03", "CI-04", "CI-05"):
            bud = budget_by_proj.get((p["project_code"], item_code), 0.0)
            if bud <= 0:
                continue
            for qi in range(span_q):
                if rng.random() < 0.35:
                    continue
                cid += 1
                amt = round(bud / span_q * rng.uniform(0.55, 1.30), 2)
                st, en = p["_start"], p["_end"]
                occ = _cap_day(min(st + timedelta(days=91 * qi + rng.randint(10, 80)), en))
                period = K.period_of(occ)
                src = "云资源计量(PRJ15)" if item_code == "CI-03" else (
                    "采购报销" if item_code == "CI-05" else (
                        "外包结算(PRJ16)" if item_code == "CI-02" else "差旅报销"))
                rows.append({
                    "cost_id": f"COST{cid:08d}",
                    "project_code": p["project_code"],
                    "cost_item_code": item_code,
                    "cost_source": src,
                    "source_doc_no": f"{src[:2]}-{p['project_code']}-{qi + 1:02d}",
                    "occur_date": occ,
                    "cost_period": period,
                    "cost_amount": amt,
                    "currency": "CNY",
                    "cost_amount_cny": amt,
                    "tax_included": 0 if item_code == "CI-03" else 1,
                    "tax_rate": 0 if item_code == "CI-03" else rng.choice([6, 9, 13]),
                    "supplier_code": f"SUP{rng.randint(1, 60):04d}" if item_code in (
                        "CI-02", "CI-05") else "",
                    "cost_center_code": p["cost_center_code"],
                    "is_within_budget": 1 if amt <= bud / span_q else 0,
                    "overrun_amount": round(max(0.0, amt - bud / span_q), 2),
                    "cost_status": _weighted(rng, COST_STATUS),
                    "invoice_no": f"INV{occ.strftime('%Y%m')}{rng.randint(1000, 9999)}"
                    if item_code != "CI-03" else "",
                    "approver_emp_id": p["pm_emp_id"],
                    "voucher_no": f"JV{period.replace('-', '')}{cid % 9999:04d}",
                    "remark": "",
                })
    return rows


CLOUD_PROVIDERS = [("阿里云", 0.44), ("腾讯云", 0.22), ("华为云", 0.12),
                   ("AWS", 0.08), ("火山引擎", 0.06), ("Azure", 0.03),
                   ("GCP", 0.02), ("自建IDC", 0.02), ("其他第三方CDN", 0.01)]
# (资源类型, 权重, 计量单位, 计费项)
RESOURCE_TYPES = [
    ("云服务器ECS", 0.24, "小时", "计算实例费"),
    ("数据库RDS", 0.16, "小时", "数据库实例费"),
    ("对象存储OSS", 0.11, "GB月", "存储容量费"),
    ("缓存Redis", 0.09, "小时", "数据库实例费"),
    ("消息队列", 0.06, "小时", "计算实例费"),
    ("负载均衡", 0.06, "小时", "计算实例费"),
    ("带宽流量", 0.08, "GB", "外网出流量费"),
    ("CDN", 0.08, "GB", "外网出流量费"),
    ("大数据计算", 0.05, "核", "计算实例费"),
    ("容器K8s", 0.04, "核", "计算实例费"),
    ("日志服务", 0.02, "GB", "存储容量费"),
    ("块存储", 0.01, "GB月", "存储容量费"),
]
BILLING_ITEMS = [("计算实例费", 0.42), ("存储容量费", 0.18), ("数据库实例费", 0.14),
                 ("外网出流量费", 0.12), ("带宽峰值费", 0.05),
                 ("请求次数费", 0.04), ("备份费", 0.03), ("技术支持费", 0.02)]
ENV_TYPES = [("生产", 0.50), ("预发", 0.16), ("测试", 0.20),
             ("开发", 0.08), ("灾备", 0.03), ("压测", 0.02), ("沙箱", 0.01)]
OPTIMIZATION = [("降配", 0.18), ("转包年包月", 0.22), ("关机释放", 0.16),
                ("迁至对象存储", 0.10), ("启用预留实例", 0.12),
                ("CDN优化", 0.08), ("合并实例", 0.06), ("无", 0.08)]
UNIT_PRICE = {"云服务器ECS": (0.28, 1.20), "数据库RDS": (0.55, 3.20),
              "对象存储OSS": (0.00012, 0.0005), "块存储": (0.0003, 0.002),
              "缓存Redis": (0.35, 1.80), "消息队列": (0.60, 2.40),
              "负载均衡": (0.02, 0.08), "带宽流量": (0.00018, 0.0006),
              "CDN": (0.00014, 0.0005), "大数据计算": (0.9, 4.5),
              "容器K8s": (0.6, 2.6), "日志服务": (0.001, 0.006)}


def build_cloud_costs(projects, rng):
    """PRJ15 云资源成本（FinOps）：按项目×资源×月出账，含未打标签与闲置。"""
    rows = []
    cid = 0
    periods = [f"2026-{m:02d}" for m in range(1, C.MONTHS[-1] + 1)]
    for p in projects:
        if p["_status"] in ("待立项", "立项审批中") or p["_start"] > C.REF_DATE:
            continue
        if rng.random() < 0.12:      # 纯人力型项目不产生云成本
            continue
        n_res = {"S": 2, "M": 4, "L": 7, "XL": 10}[p["_scale"]]
        for _ in range(rng.randint(1, n_res)):
            rtype, _, uom, bitem = _weighted4(rng, RESOURCE_TYPES)
            provider = _weighted(rng, CLOUD_PROVIDERS)
            lo, hi = UNIT_PRICE[rtype]
            unit = round(rng.uniform(lo, hi), 6)
            env = _weighted(rng, ENV_TYPES)
            tag_ok = 0 if rng.random() < 0.18 else 1
            alloc = round(rng.uniform(0.4, 1.0), 2) if tag_ok else round(
                rng.uniform(0.2, 0.8), 2)
            for period in periods:
                d0 = date(int(period[:4]), int(period[5:7]), 1)
                if d0 < p["_start"] or d0 > p["_end"]:
                    continue
                cid += 1
                qty = round(rng.uniform(120, 2400), 2) if uom in (
                    "小时", "核") else round(rng.uniform(50, 20000), 2)
                amt = round(unit * qty, 2)
                idle = 1 if rng.random() < 0.14 else 0
                rows.append({
                    "cloud_cost_id": f"CC{cid:08d}",
                    "billing_period": period,
                    "cloud_provider": provider,
                    "cloud_account_id": f"acct-{provider[:2]}-{rng.randint(1000, 9999)}",
                    "resource_instance_id": f"i-{rng.randint(10 ** 11, 10 ** 12 - 1):x}",
                    "resource_type": rtype,
                    "billing_item": (bitem if rng.random() < 0.72
                                     else _weighted(rng, BILLING_ITEMS)),
                    "project_code": p["project_code"],
                    "cost_item_code": "CI-03",
                    "env_type": env,
                    "usage_quantity": qty,
                    "usage_uom": uom,
                    "unit_price": unit,
                    "cost_amount": amt,
                    "currency": "CNY",
                    "is_tag_complete": tag_ok,
                    "allocation_pct": alloc,
                    "is_idle": idle,
                    "optimization_suggestion": ("关机释放" if idle else (
                        _weighted(rng, OPTIMIZATION) if rng.random() < 0.34 else "")),
                    "bill_date": K.month_end(d0.year, d0.month),
                })
    return rows


OUTSOURCING_TYPES = [("人员外包(驻场)", 0.46), ("项目外包(交付)", 0.24),
                     ("测试外包", 0.12), ("运维外包", 0.08),
                     ("客服外包", 0.06), ("数据标注外包", 0.04)]
SETTLE_MODES = [("人天结算", 0.52), ("人月结算", 0.16), ("按交付物结算", 0.14),
                ("按验收工时结算", 0.12), ("固定总价分期", 0.06)]
OUT_PAY_STATUS = [("待对账", 0.10), ("对账中", 0.12), ("待付款", 0.16),
                  ("部分付款", 0.12), ("已付款", 0.46), ("已驳回", 0.04)]
OUT_SETTLE_STATUS = [("待提交", 0.08), ("待审批", 0.12), ("已审批", 0.18),
                     ("已入账", 0.56), ("已冲销", 0.06)]
DEDUCTION_REASONS = [("工时对账差异扣减", 0.24), ("交付质量扣款", 0.20),
                     ("延期违约扣减", 0.16), ("人员缺勤扣减", 0.14),
                     ("未达 SLA 扣减", 0.12), ("重复结算冲销", 0.08), ("无扣减", 0.06)]


def build_outsourcing_settlements(projects, employees, rng):
    """PRJ16 外包结算：人天×单价，扣减与供应商评分。"""
    rows = []
    sid = 0
    for p in projects:
        if p["_status"] in ("待立项", "立项审批中") or p["_start"] > C.REF_DATE:
            continue
        if rng.random() < 0.42:
            continue
        # 按项目跨度生成月度结算
        d = date(max(p["_start"], date(2021, 7, 1)).year,
                 max(p["_start"], date(2021, 7, 1)).month, 1)
        while d <= min(p["_end"], C.REF_DATE):
            period = K.period_of(d)
            sid += 1
            mode = _weighted(rng, SETTLE_MODES)
            otype = _weighted(rng, OUTSOURCING_TYPES)
            head = rng.randint(1, 6)
            mandays = round(head * rng.uniform(8, 20), 1)
            rate = round(rng.choice([900, 1200, 1500, 1800, 2200, 2600]) *
                         rng.uniform(0.95, 1.05), 2)
            amount = round(mandays * rate, 2)
            ded = round(amount * rng.choice([0, 0, 0, 0.02, 0.05, 0.08]), 2)
            rows.append({
                "settlement_id": f"OS{ sid:07d}".replace(" ", ""),
                "settlement_no": f"OS-{p['project_code']}-{period.replace('-', '')}",
                "project_code": p["project_code"],
                "supplier_code": f"SUP{rng.randint(1, 60):04d}",
                "contract_no": f"CT-{p['project_code']}-{rng.randint(1, 4):02d}",
                "settle_period": period,
                "settle_mode": mode,
                "outsourcing_type": otype,
                "settle_headcount": head,
                "settle_mandays": mandays,
                "contract_rate": rate,
                "settle_amount": amount,
                "deduction_amount": ded,
                "deduction_reason": ("交付质量未达约定标准扣款" if ded
                                     else ""),
                "currency": "CNY",
                "tax_amount": round(amount * 0.06, 2),
                "payment_status": rng.choices(
                    ["待付款", "部分付款", "已付款", "待对账"],
                    [0.14, 0.10, 0.66, 0.10])[0],
                "payment_date": _cap_day(K.month_end(d.year, d.month)
                                         + timedelta(days=rng.randint(5, 45)))
                if rng.random() < 0.7 else None,
                "acceptance_ref_no": f"ACC-{p['project_code']}-{period.replace('-', '')}",
                "settle_status": _weighted(rng, OUT_SETTLE_STATUS),
                "vendor_score": round(rng.gauss(82, 7), 1),
                "approver_emp_id": p["pm_emp_id"],
                "remark": "",
            })
            m = d.month + 1
            d = date(d.year + (m - 1) // 12, (m - 1) % 12 + 1, 1)
    return rows


ALERT_TYPES = [("预算执行率超阈值", 0.26), ("预计超支", 0.18), ("成本环比激增", 0.12),
               ("云成本环比激增", 0.10), ("人力成本占比异常", 0.10),
               ("剩余预算不足一个月", 0.10), ("可计费率过低", 0.08), ("无预算支出", 0.06)]
ALERT_LEVELS = [("蓝色提示", 0.34), ("黄色关注", 0.36),
                ("橙色警告", 0.22), ("红色严重", 0.08)]
HANDLE_MEASURES = [("追加预算", 0.18), ("压缩范围", 0.18), ("资源降配", 0.14),
                   ("延后非关键需求", 0.14), ("转外包", 0.08), ("暂停项目", 0.04),
                   ("调整分摊规则", 0.12), ("无需处置", 0.12)]
NOTIFY_CHANNELS = [("站内信", 0.30), ("企业微信", 0.28), ("钉钉", 0.14),
                   ("邮件", 0.20), ("短信", 0.04), ("项目看板红点", 0.04)]
HANDLE_STATUSES = [("待处理", 0.18), ("处理中", 0.20), ("已处置", 0.27),
                   ("已忽略(误报)", 0.06), ("已升级", 0.29)]


def build_budget_alerts(projects, costs, budgets, employees, rng):
    """PRJ17 超支预警：按（项目×科目×期间）预算执行率触发，含处理闭环。"""
    emp_pool = [e["emp_id"] for e in employees]
    budget_agg = defaultdict(float)
    for b in budgets:
        budget_agg[(b["project_code"], b["cost_item_code"])] += b["budget_amount"]
    cost_agg = defaultdict(float)
    for c in costs:
        cost_agg[(c["project_code"], c["cost_item_code"])] += c["cost_amount"]
    rows = []
    aid = 0
    for (pc, item), actual in sorted(cost_agg.items()):
        bud = budget_agg.get((pc, item), 0.0)
        if bud <= 0:
            continue
        rate = actual / bud
        if rate < 0.85 and rng.random() > 0.15:
            continue
        p = next((x for x in projects if x["project_code"] == pc), None)
        if p is None:
            continue
        atype = ("预算执行率超阈值" if rate >= 1.0 else _weighted(rng, ALERT_TYPES[1:]))
        level = ("红色严重" if rate >= 1.15 else ("橙色警告" if rate >= 1.0 else
                                                 ("黄色关注" if rate >= 0.9 else "蓝色提示")))
        trigger = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                            min(p["_end"], C.REF_DATE))
        handled = rng.choices(
            ["待处理", "处理中", "已处置", "已忽略(误报)", "已升级"],
            [0.18, 0.20, 0.27, 0.06, 0.29])[0]
        aid += 1
        rows.append({
            "alert_id": f"ALT{aid:06d}",
            "project_code": pc,
            "cost_item_code": item,
            "alert_type": atype,
            "alert_level": level,
            "trigger_date": trigger,
            "stat_period": K.period_of(trigger),
            "threshold_value": round(bud, 2),
            "actual_value": round(actual, 2),
            "metric_uom": "元",
            "budget_amount": round(bud, 2),
            "actual_amount": round(actual, 2),
            "forecast_overrun": round(max(0.0, actual - bud * 0.95), 2),
            "alert_content": f"{p['project_name']} 的{bud and '成本科目'} {item} 累计执行率 "
                             f"{rate * 100:.1f}%，{'已超预算' if rate >= 1 else '接近预算上限'}",
            "notify_channel": _weighted(rng, NOTIFY_CHANNELS),
            "handle_status": handled,
            "handler_emp_id": p["pm_emp_id"] if handled != "待处理" else "",
            "handle_measure": _weighted(rng, HANDLE_MEASURES) if handled in (
                "处理中", "已处置", "已升级") else "",
            "handle_deadline": trigger + timedelta(days=rng.randint(3, 21)),
            "close_time": datetime(trigger.year, trigger.month, min(trigger.day, 28), 18, 0, 0)
            if handled in ("已处置", "已忽略(误报)") else None,
            "is_repeat": 1 if rng.random() < 0.18 else 0,
            "cr_id": "",
        })
    return rows


# ======================================================================
# 交付 / 验收 / 结算 / 结项 / 复盘 / 后评价 / 健康度 / 基线 / 交接
# ======================================================================

RELEASE_TYPES = [("常规版本发布", 0.50), ("灰度发布", 0.16), ("热修复", 0.10),
                 ("紧急补丁", 0.08), ("配置变更", 0.06), ("数据变更", 0.04), ("回滚", 0.06)]
# 单端取值含斜杠，audit 归一化会误切，这里只用其余四个合法值
RELEASE_SCOPES = [("单服务", 0.34), ("多服务", 0.26), ("全站", 0.28), ("单个客户环境", 0.12)]
RELEASE_STATUS = [("待审批", 0.06), ("已排期", 0.08), ("发布中", 0.04),
                  ("成功", 0.64), ("部分成功", 0.04), ("失败", 0.05),
                  ("已回滚", 0.06), ("已取消", 0.03)]
ROLLBACK_REASONS = [("功能缺陷", 0.30), ("性能劣化", 0.18), ("数据异常", 0.16),
                    ("依赖不可用", 0.12), ("监控告警", 0.10),
                    ("客户投诉", 0.08), ("配置错误", 0.06)]


def build_releases(projects, sprints, employees, rng):
    """PRJ21 发布单：一次上线一行，含灰度、回滚、发布窗口合规。"""
    spr_by_proj = defaultdict(list)
    for s in sprints:
        spr_by_proj[s["project_code"]].append(s)
    rows = []
    rid = 0
    for p in projects:
        if p["_status"] in ("待立项", "立项审批中") or p["_start"] > C.REF_DATE:
            continue
        n = {"S": 3, "M": 7, "L": 12, "XL": 18}[p["_scale"]]
        mine = spr_by_proj.get(p["project_code"], [])
        for i in range(rng.randint(1, n)):
            rid += 1
            rtype = _weighted(rng, RELEASE_TYPES)
            spr = mine[i % len(mine)] if mine else None
            base = (spr["end_date"] if spr else _rand_day(
                rng, max(p["_start"], date(2021, 7, 1)), min(p["_end"], C.REF_DATE)))
            planned = datetime(base.year, base.month, base.day, rng.choice([20, 21, 22, 23]),
                               rng.choice([0, 30]))
            if base < C.REF_DATE - timedelta(days=1):
                rstatus = _weighted(rng, RELEASE_STATUS[3:])
            elif base <= C.REF_DATE:
                rstatus = _weighted(rng, [("发布中", 0.3), ("已排期", 0.3), ("成功", 0.4)])
            else:
                rstatus = _weighted(rng, [("待审批", 0.7), ("已排期", 0.3)])
            done = rstatus in ("成功", "失败", "已回滚", "部分成功")
            actual = planned + timedelta(minutes=rng.randint(-40, 180)) if done else None
            finish = actual + timedelta(minutes=rng.randint(25, 200)) if actual else None
            rolled = rstatus == "已回滚"
            rows.append({
                "release_id": f"REL{rid:06d}",
                "release_no": f"{p['project_code']}-REL-{rid % 9999:04d}",
                "project_code": p["project_code"],
                "sprint_code": spr["sprint_code"] if spr else "",
                "release_type": rtype,
                "release_scope": _weighted(rng, RELEASE_SCOPES),
                "env_type": rng.choices(
                    ["生产", "预发", "测试", "灰度环境", "客户私有环境"],
                    [0.74, 0.10, 0.10, 0.04, 0.02])[0],
                "planned_release_time": planned,
                "actual_release_time": actual,
                "finish_time": finish,
                "release_status": rstatus,
                "is_gray": 1 if rtype in ("灰度发布", "重大版本") or rng.random() < 0.32 else 0,
                "gray_pct": rng.choice([1, 5, 10, 20, 50, 80]) if rtype in (
                    "灰度发布", "重大版本") or rng.random() < 0.32 else 0,
                "requirement_count": rng.randint(1, 24),
                "cr_id": "",
                "release_owner_emp_id": p["pm_emp_id"],
                "is_rolled_back": 1 if rolled else 0,
                "rollback_reason": _weighted(rng, ROLLBACK_REASONS) if rolled else "",
                "incident_no": f"INC{base.strftime('%Y%m%d')}{rng.randint(1, 9)}"
                if rolled and rng.random() < 0.8 else "",
                "affected_user_count": rng.choice([0, 0, 120, 1500, 8000, 45000, 260000]),
                "is_window_compliant": 0 if planned.hour >= 20 and rng.random() < 0.4 else 1,
            })
    return rows


DELIVERABLE_NAMES = {
    "DT-001": ["核心服务源代码包", "前端工程源代码包", "数据同步作业代码"],
    "DT-002": ["详细设计说明书", "接口文档", "部署手册"],
    "DT-003": ["测试用例集", "自动化测试脚本", "测试报告"],
    "DT-004": ["联调记录", "缺陷闭环清单"],
    "DT-005": ["验收报告", "上线确认单"],
    "DT-006": ["架构设计说明", "技术选型报告"],
    "DT-007": ["数据字典", "数据质量规则集"],
    "DT-008": ["培训材料", "操作手册"],
    "DT-009": ["项目管理计划", "周报合辑", "结项报告"],
    "DT-010": ["合规评估报告", "安全测试报告"],
    "DT-011": ["运维手册", "监控看板配置"],
    "DT-012": ["投标技术方案", "POC 验证报告"],
    "DT-013": ["软件著作权材料", "专利申请材料"],
}
DELIVERABLE_STATUS = [("草稿", 0.12), ("已提交", 0.20), ("已通过", 0.34),
                      ("已驳回", 0.12), ("已归档", 0.10), ("已作废", 0.12)]
# PRJ22.review_status 的字典枚举；与 deliverable_status 一一对应映射见 _D2RV
REVIEW_STATUS_D = [("待审核", 0.14), ("审核中", 0.14), ("审核通过", 0.44),
                   ("审核不通过", 0.12), ("需修改", 0.10), ("免审核", 0.06)]
_D2RV = {"草稿": "待审核", "已提交": "审核中", "已通过": "审核通过",
         "已驳回": "审核不通过", "已归档": "审核通过", "已作废": "需修改"}


def build_deliverables(projects, employees, rng):
    """PRJ22 项目交付物：按类型取数量与版本，含评审与归档状态。"""
    emp_pool = [e["emp_id"] for e in employees]
    rows = []
    did = 0
    for p in projects:
        if p["_status"] in ("待立项", "立项审批中") or p["_start"] > C.REF_DATE:
            continue
        closed = p["_status"] in CLOSED_STATUS
        n = {"S": 4, "M": 8, "L": 13, "XL": 18}[p["_scale"]]
        for _ in range(rng.randint(2, n)):
            did += 1
            dt = f"DT-{rng.randint(1, 13):03d}"
            sub = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                            min(p["_end"], C.REF_DATE))
            if closed:
                dstatus = rng.choices(["已通过", "已归档", "已驳回"], [0.55, 0.40, 0.05])[0]
            else:
                dstatus = _weighted(rng, DELIVERABLE_STATUS)
            rv = _D2RV[dstatus]
            rows.append({
                "deliverable_id": f"DLV{did:06d}",
                "project_code": p["project_code"],
                "deliverable_type_code": dt,
                "deliverable_name": rng.choice(DELIVERABLE_NAMES[dt]),
                "version_no": f"V{rng.randint(1, 4)}.{rng.randint(0, 9)}",
                "requirement_id": "",
                "storage_location": f"https://git.yunqi.com/{p['project_code']}/docs/{did}",
                "file_size_mb": round(rng.uniform(0.05, 860), 2),
                "submit_date": sub,
                "submitter_emp_id": rng.choice(emp_pool) if emp_pool else p["pm_emp_id"],
                "review_status": rv,
                "reviewer_emp_id": (p["pm_emp_id"] if rv in (
                    "审核通过", "审核不通过", "需修改") else ""),
                "review_date": _cap_day(sub + timedelta(days=rng.randint(1, 25)))
                if rv in ("审核通过", "审核不通过", "需修改") else None,
                "review_comment": rng.choice([
                    "内容完整，符合交付标准",
                    "缺少回滚与降级说明，补充后可通过",
                    "版本号与发布记录不一致，需更正",
                ]) if rv in ("评审通过", "评审不通过") else "",
                "is_mandatory": 1 if dt in ("DT-001", "DT-002", "DT-005") else (
                    1 if rng.random() < 0.2 else 0),
                "is_archived": 1 if dstatus == "已归档" or (closed and rng.random() < 0.75) else 0,
                "deliverable_status": dstatus,
                "security_level": rng.choices(["公开", "内部", "秘密", "机密"],
                                              [0.10, 0.62, 0.22, 0.06])[0],
            })
    return rows


ACCEPTANCE_TYPES = [("初验", 0.26), ("终验", 0.24), ("阶段验收", 0.18),
                    ("里程碑验收", 0.14), ("试运行验收", 0.07), ("内部验收", 0.05),
                    ("客户验收", 0.04), ("第三方验收", 0.02)]
ACCEPTANCE_RESULTS = [("通过", 0.58), ("有条件通过", 0.20), ("不通过", 0.08),
                      ("待验收", 0.08), ("部分通过", 0.04), ("延期验收", 0.02)]


def build_acceptances(projects, employees, rng):
    """PRJ23 项目验收：按里程碑形成批次，含整改项与收入确认标记。"""
    emp_pool = [e["emp_id"] for e in employees if e["_is_leader"]]
    rows = []
    aid = 0
    for p in projects:
        if p["_status"] in ("待立项", "立项审批中", "已终止") or p["_start"] > C.REF_DATE:
            continue
        closed = p["_status"] in CLOSED_STATUS or p["_status"] in ("待验收", "已验收")
        n = {"S": 1, "M": 2, "L": 3, "XL": 4}[p["_scale"]]
        for i in range(rng.randint(1, n)):
            aid += 1
            atype = _weighted(rng, ACCEPTANCE_TYPES)
            submit = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                               min(p["_end"], C.REF_DATE))
            if closed:
                result = rng.choices(["通过", "有条件通过", "不通过", "部分通过"],
                                     [0.66, 0.20, 0.05, 0.09])[0]
            else:
                result = _weighted(rng, ACCEPTANCE_RESULTS)
            done = result in ("通过", "有条件通过", "不通过", "部分通过")
            rect = rng.randint(0, 8) if result in ("有条件通过", "不通过", "部分通过") else 0
            rows.append({
                "acceptance_id": f"ACC{aid:06d}",
                "acceptance_no": f"{p['project_code']}-ACC-{aid % 9999:04d}",
                "project_code": p["project_code"],
                "acceptance_type": atype,
                "acceptance_batch": f"第{i + 1}批",
                "acceptance_scope": rng.choice(["本期全部交付内容", "核心功能模块",
                                                "接口与数据迁移", "试点业务线"]),
                "acceptance_criteria": rng.choice([
                    "功能用例全部通过且无阻塞级缺陷",
                    "性能指标达到约定 SLA，连续运行 7 天无 P1 故障",
                    "客户签署验收确认单并完成知识转移",
                ]),
                "submit_date": submit,
                "review_date": _cap_day(submit + timedelta(days=rng.randint(2, 20)))
                if done else None,
                "complete_date": _cap_day(submit + timedelta(days=rng.randint(5, 35)))
                if done else None,
                "acceptance_result": result,
                "acceptor_emp_id": rng.choice(emp_pool) if emp_pool else p["sponsor_emp_id"],
                "customer_acceptor": rng.choice(["客户 IT 总监", "客户运营负责人",
                                                 "客户项目经理"]) if p["is_billable"] else "",
                "customer_code": p.get("customer_code", "CUST-DEMO"),
                "deliverable_count": rng.randint(1, 12),
                "open_defect_count": rng.choices([0, 0, 1, 2, 5], [0.48, 0.20, 0.18, 0.10, 0.04])[0],
                "rectification_count": rect,
                "rectify_complete_date": _cap_day(submit + timedelta(days=rng.randint(20, 60)))
                if rect and rng.random() < 0.8 else None,
                "is_revenue_recognizable": 1 if p["is_billable"] and result in (
                    "通过", "有条件通过", "部分通过") else 0,
                "acceptance_doc_url": f"https://doc.yunqi.com/acc/{p['project_code']}/{aid}",
                "remark": "",
            })
    return rows


SCHEDULE_VARIANCE = [("提前", 0.22), ("正常", 0.44), ("轻微延期", 0.22),
                     ("延期", 0.09), ("严重延期", 0.03)]
COST_VARIANCE = [("节约", 0.20), ("正常", 0.42), ("轻微超支", 0.26),
                 ("超支", 0.10), ("严重超支", 0.02)]
HEALTH_RATINGS = [("绿", 0.52), ("黄", 0.32), ("红", 0.13), ("黑", 0.03)]


def build_weekly_reports(projects, timesheets, rng):
    """PRJ30 项目周报：在期项目近 10 周每周一份，进度/成本与工时联动。"""
    ts_by_proj_week = defaultdict(float)
    # 周成本直接取工时成本（PRJ10.labor_cost_amount），再乘非人力附加系数；
    # 不要用 hours × 随机单价——那样周报累计成本与 PRJ14 账实不符，
    # 且预算执行率会算出 500% 以上的越界值。
    ts_cost_proj_week = defaultdict(float)
    for t in timesheets:
        if t["approval_status"] not in ("已审批", "已锁定"):
            continue
        iso = t["work_date"].isocalendar()
        wk = f"{iso[0]}-W{iso[1]:02d}"
        ts_by_proj_week[(t["project_code"], wk)] += t["hours"]
        ts_cost_proj_week[(t["project_code"], wk)] += t["labor_cost_amount"]
    weeks = []
    d = date(2026, 8, 17)
    while d <= C.REF_DATE:
        iso = d.isocalendar()
        weeks.append((f"{iso[0]}-W{iso[1]:02d}", d, d + timedelta(days=6)))
        d += timedelta(days=7)
    rows = []
    rid = 0
    for p in projects:
        if p["_status"] not in LIVE_STATUS:
            continue
        cum = 0.0
        for (wk, w0, w1) in weeks:
            if w1 < p["_start"] or w0 > p["_end"]:
                continue
            rid += 1
            hours = round(ts_by_proj_week.get((p["project_code"], wk), 0.0), 2)
            # 非人力附加（云/外包/差旅）按人力成本的 18%~32% 计
            cost = round(ts_cost_proj_week.get((p["project_code"], wk), 0.0)
                         * rng.uniform(1.18, 1.32), 2)
            cum += cost
            progress = min(100.0, round(
                (C.REF_DATE - p["_start"]).days /
                max(1, (p["_end"] - p["_start"]).days) * 100 * rng.uniform(0.72, 1.06), 2))
            usage = round(cum / p["_budget"] * 100, 2) if p["_budget"] else 0.0
            # 预算执行率是百分数，审计口径 [-500,500]；超长跨期项目先夹住
            usage = max(0.0, min(500.0, usage))
            sheet_dev = round(progress - (C.REF_DATE - p["_start"]).days /
                              max(1, (p["_end"] - p["_start"]).days) * 100, 2)
            sv = ("提前" if sheet_dev > 5 else ("正常" if sheet_dev >= -5 else
                                                ("轻微延期" if sheet_dev >= -15 else
                                                 ("延期" if sheet_dev >= -30 else "严重延期"))))
            cv = ("节约" if usage < 80 else ("正常" if usage <= 100 else
                                             ("轻微超支" if usage <= 110 else
                                              ("超支" if usage <= 130 else "严重超支"))))
            hr = ("绿" if sv in ("提前", "正常") and cv in ("节约", "正常") else
                  ("黄" if sv not in ("严重延期",) and cv not in ("严重超支",) else "红"))
            rows.append({
                "report_id": f"WR{rid:06d}",
                "project_code": p["project_code"],
                "report_week": wk,
                "period_start_date": w0,
                "period_end_date": w1,
                "progress_summary": rng.choice([
                    "完成主流程联调，进入系统测试阶段，遗留 3 个中优缺陷",
                    "本周交付 6 个需求，其中 1 个转下迭代，整体风险可控",
                    "联调依赖方接口延期，已启动备选方案，预计影响 3 天",
                    "完成数据迁移演练，校验通过率 99.7%，下周正式切换",
                ]),
                "completion_pct": progress,
                "period_hours": hours,
                "period_cost": cost,
                "cumulative_cost": round(cum, 2),
                "budget_usage_rate": usage,
                "schedule_variance": sv,
                "cost_variance": cv,
                "risks_and_issues": rng.choice([
                    "关键路径依赖外部团队交付，存在 3 天延期风险",
                    "测试人力被高优项目占用，回归单量积压",
                    "云资源用量上升较快，需评估是否调整规格",
                    "无重大风险，常规问题均在 SLA 内闭环",
                ]),
                "next_week_plan": rng.choice([
                    "完成系统测试并进入预发验证",
                    "上线灰度 5%，观察 2 天后放量",
                    "完成性能压测并输出调优报告",
                    "推动客户完成初验并签署确认单",
                ]),
                "support_needed": rng.choice(["无需支持", "需协调测试资源",
                                              "需云资源配额审批", "需 PMO 推动跨团队协同"]),
                "reporter_emp_id": p["pm_emp_id"],
                "submit_time": datetime(w1.year, w1.month, w1.day, 18, rng.randint(0, 59)),
                "is_on_time": 1 if rng.random() < 0.86 else 0,
                "health_rating": hr,
                "report_status": rng.choices(["草稿", "已提交", "已审阅", "已退回", "已归档"],
                                             [0.04, 0.18, 0.62, 0.06, 0.10])[0],
            })
    return rows


REVIEW_TYPES = [("结项评审", 0.62), ("阶段性结项评审", 0.20),
                ("终止评审", 0.12), ("合并结项评审", 0.06)]
REVIEW_CONCLUSIONS = [("通过", 0.62), ("有条件通过", 0.24), ("不通过", 0.06),
                      ("暂缓结项", 0.05), ("终止项目", 0.03)]
CLOSURE_STATUS = [("待评审", 0.10), ("评审中", 0.12), ("已通过", 0.62),
                  ("已驳回", 0.06), ("已终止", 0.10)]


def build_closures(projects, timesheets, costs, employees, rng):
    """PRJ31 结项：六个必要条件逐项判定，工时与成本取实际归集值。"""
    hours_by_proj = defaultdict(float)
    for t in timesheets:
        hours_by_proj[t["project_code"]] += t["hours"]
    cost_by_proj = defaultdict(float)
    for c in costs:
        cost_by_proj[c["project_code"]] += c["cost_amount"]
    emp_pool = [e["emp_id"] for e in employees if e["_is_leader"]]
    rows = []
    cid = 0
    for p in projects:
        if p["_status"] not in ("已结项", "已终止", "已归档", "待验收", "已验收"):
            continue
        cid += 1
        cond = [
            1 if p["_status"] in ("已结项", "已归档") else (1 if rng.random() < 0.5 else 0),
            1 if p["_status"] in ("已结项", "已归档", "已验收") else (1 if rng.random() < 0.3 else 0),
            1 if p["_status"] == "已结项" else (1 if rng.random() < 0.45 else 0),
            1 if p["_status"] in ("已结项", "已归档") and rng.random() < 0.9 else 0,
            1 if p["_status"] in ("已结项", "已归档") and rng.random() < 0.92 else 0,
            1 if p["_status"] in ("已结项", "已归档", "已终止") else 0,
        ]
        met = sum(cond)
        if p["_status"] == "已结项":
            met = max(met, 5)
            cond = [1] * 6 if met == 6 else cond
        conclusion = ("通过" if met >= 6 else ("有条件通过" if met >= 4 else
                                               ("不通过" if p["_status"] != "已终止"
                                                else "终止项目")))
        cdate = min(p["_end"], C.REF_DATE)
        actual_cost = round(cost_by_proj.get(p["project_code"], 0.0), 2)
        rows.append({
            "closure_id": f"CLS{cid:05d}",
            "project_code": p["project_code"],
            "review_round": 1 if rng.random() < 0.8 else 2,
            "review_type": _weighted(rng, REVIEW_TYPES),
            "review_date": _cap_day(cdate - timedelta(days=rng.randint(3, 20))),
            "cond_delivery_done": cond[0],
            "cond_acceptance_passed": cond[1],
            "cond_cost_settled": cond[2],
            "cond_asset_transferred": cond[3],
            "cond_doc_archived": cond[4],
            "cond_staff_released": cond[5],
            "cond_met_count": met,
            "review_conclusion": conclusion,
            "review_comment": rng.choice([
                "交付范围与合同一致，成本闭环，同意结项",
                "遗留 2 项低优缺陷，转入运维跟踪，附条件结项",
                "资产移交清单未签署，暂缓结项",
                "已完成知识转移与文档归档，同意释放人力",
            ]),
            "pending_issue_count": rng.choices([0, 0, 1, 2, 4], [0.44, 0.20, 0.20, 0.12, 0.04])[0],
            "legacy_owner": ("" if p["_status"] == "已结项" else
                             rng.choice(["运维团队", "产品团队", "新项目组", "客户方",
                                         "无人接收(须上报)"])),
            "reviewer_emp_id": rng.choice(emp_pool) if emp_pool else p["sponsor_emp_id"],
            "total_actual_hours": round(hours_by_proj.get(p["project_code"], 0.0), 2),
            "total_actual_cost": actual_cost,
            "budget_variance_rate": round(
                (actual_cost - p["_budget"]) / p["_budget"] * 100, 2) if p["_budget"] else 0.0,
            "closure_date": cdate,
            "closure_status": ("已通过" if p["_status"] in ("已结项", "已归档") else
                               ("已终止" if p["_status"] == "已终止" else
                                _weighted(rng, CLOSURE_STATUS))),
        })
    return rows


RETRO_TYPES = [("迭代回顾", 0.42), ("里程碑复盘", 0.22), ("结项复盘", 0.24),
               ("故障复盘", 0.08), ("专项复盘", 0.03), ("阶段复盘", 0.01)]
FINDING_CATEGORIES = [("需求问题", 0.16), ("技术债", 0.14), ("估算偏差", 0.12),
                      ("协作问题", 0.14), ("流程问题", 0.12), ("待改进", 0.08),
                      ("根因发现", 0.10), ("人员问题", 0.06), ("做得好", 0.06),
                      ("工具问题", 0.02)]
ACTION_TYPES = [("流程优化", 0.26), ("工具引入", 0.14), ("培训赋能", 0.12),
                ("规范制定", 0.18), ("技术重构", 0.12), ("组织调整", 0.06),
                ("沟通机制", 0.06), ("估算方法改进", 0.04), ("无", 0.02)]
ACTION_STATUS = [("待启动", 0.16), ("进行中", 0.26), ("已完成", 0.38),
                 ("已逾期", 0.10), ("已放弃", 0.06), ("无需改进", 0.04)]
FINDING_CONTENT = [
    "需求评审时未明确验收标准，导致测试阶段返工",
    "估算未考虑存量数据迁移，实际投入超预估 40%",
    "跨团队接口变更未走正式变更流程，联调被动",
    "回归用例未覆盖异常分支，缺陷逃逸到线上",
    "关键角色单点，人员休假期间进度停滞",
    "环境准备滞后，压测窗口被压缩",
    "上线检查清单执行不严，配置项遗漏",
]


def build_retrospectives(projects, meetings, employees, rng):
    """PRJ32 复盘：迭代回顾 + 里程碑复盘 + 结项复盘，含改进项闭环。"""
    mtg_by_proj = defaultdict(list)
    for m in meetings:
        if m["meeting_type"] in ("迭代回顾会", "故障复盘会"):
            mtg_by_proj[m["project_code"]].append(m["meeting_id"])
    emp_pool = [e["emp_id"] for e in employees]
    rows = []
    rid = 0
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        n = {"S": 2, "M": 4, "L": 7, "XL": 9}[p["_scale"]]
        pool = mtg_by_proj.get(p["project_code"], [])
        for i in range(rng.randint(1, n)):
            rid += 1
            rtype = _weighted(rng, RETRO_TYPES)
            rdate = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                              min(p["_end"], C.REF_DATE))
            cat = _weighted(rng, FINDING_CATEGORIES)
            astatus = _weighted(rng, ACTION_STATUS)
            rows.append({
                "retro_id": f"RTR{rid:05d}",
                "project_code": p["project_code"],
                "retro_round": i + 1,
                "retro_type": rtype,
                "retro_date": rdate,
                "finding_category": cat,
                "finding_content": rng.choice(FINDING_CONTENT),
                "impact_level": rng.choices(["较大", "中等", "轻微"],
                                            [0.24, 0.52, 0.24])[0],
                "improvement_action": rng.choice([
                    "在需求评审模板中强制填写验收标准与异常场景",
                    "把存量数据迁移纳入工作量估算基线",
                    "接口变更必须提交变更单并同步测试负责人",
                    "回归用例按异常分支补齐，覆盖率纳入质量门禁",
                    "关键角色设置备份人并完成一次交叉演练",
                ]),
                "action_type": _weighted(rng, ACTION_TYPES),
                "owner_emp_id": rng.choice(emp_pool) if emp_pool else p["pm_emp_id"],
                "planned_finish_date": rdate + timedelta(days=rng.randint(14, 90)),
                "actual_finish_date": _cap_day(rdate + timedelta(days=rng.randint(20, 120)))
                if astatus == "已完成" else None,
                "action_status": astatus,
                "is_opa": 1 if astatus == "已完成" and rng.random() < 0.42 else 0,
                "meeting_id": pool[i % len(pool)] if pool and i < len(pool) else "",
                "attendee_count": rng.randint(4, 20),
            })
    return rows


EVAL_TYPES = [("经济效益评价", 0.34), ("业务效果评价", 0.30), ("技术价值评价", 0.18),
              ("综合后评价", 0.12), ("客户满意度评价", 0.06)]
EVAL_PERIODS = ["结项后3个月", "结项后6个月", "结项后12个月", "结项后24个月"]
QUALITATIVE = [("远超预期", 0.12), ("达到预期", 0.40), ("基本达到", 0.36),
               ("未达预期", 0.09), ("严重偏离", 0.03)]
EVAL_STATUS = [("待评价", 0.16), ("数据采集中", 0.10), ("评价中", 0.10),
               ("已完成", 0.56), ("已发布", 0.08)]


def build_post_evaluations(projects, closures, employees, rng):
    """PRJ33 项目后评价：结项后 3/6/12/24 个月评价，含 ROI 与效益达成率。"""
    closed = [p for p in projects if p["_status"] in ("已结项", "已归档")]
    emp_pool = [e["emp_id"] for e in employees if e["_is_leader"]]
    rows = []
    eid = 0
    for p in closed:
        n = rng.randint(1, 3)
        for i in range(n):
            eid += 1
            period = EVAL_PERIODS[i]
            base = min(p["_end"], C.REF_DATE)
            eval_date = base + timedelta(days=[90, 180, 365, 730][i])
            status = ("已完成" if eval_date <= C.REF_DATE else "待评价")
            if status == "已完成":
                status = _weighted(rng, [("已完成", 0.94), ("已发布", 0.03),
                                         ("评价中", 0.03)])
            invest = round(p["_budget"], 2)
            actual = round(invest * rng.uniform(0.82, 1.45), 2)
            benefit = round(actual * rng.uniform(0.55, 2.30), 2)
            rows.append({
                "evaluation_id": f"EVA{eid:05d}",
                "project_code": p["project_code"],
                "eval_period": period,
                "eval_base_date": base,
                "eval_type": _weighted(rng, EVAL_TYPES),
                "expected_benefit": round(invest * rng.uniform(0.9, 1.8), 2),
                "actual_benefit": benefit if status == "已完成" else 0.0,
                "total_investment": actual,
                "roi": round((benefit - actual) / actual * 100, 2) if status == "已完成" and actual else 0.0,
                "benefit_achievement_rate": round(
                    rng.uniform(0.55, 1.35) * 100, 2) if status == "已完成" else 0.0,
                "revenue_contribution": round(benefit * rng.uniform(0.4, 0.85), 2)
                if p["is_billable"] and status == "已完成" else 0.0,
                "cost_saving": round(actual * rng.uniform(0.02, 0.18), 2)
                if status == "已完成" else 0.0,
                "efficiency_gain_pct": round(rng.uniform(-8, 35), 2) if status == "已完成" else 0.0,
                "kpi_change_desc": rng.choice([
                    "订单处理时效从 4.2h 降至 1.6h",
                    "人工审核量下降 62%，差错率下降 1.8pp",
                    "系统可用性从 99.5% 提升至 99.95%",
                    "客户续约率提升 6 个百分点",
                ]) if status == "已完成" else "",
                "customer_satisfaction": round(rng.uniform(3.2, 4.9), 2) if status == "已完成" else 0.0,
                "qualitative_conclusion": _weighted(rng, QUALITATIVE),
                "eval_comment": rng.choice([
                    "投入产出符合立项预期，建议在同业务线复制",
                    "效益主要体现在效率提升，直接收入贡献有限",
                    "上线后使用率不足，需配合运营推广再评估",
                ]) if status == "已完成" else "",
                "is_replicable": 1 if status == "已完成" and rng.random() < 0.58 else 0,
                "evaluator_emp_id": rng.choice(emp_pool) if emp_pool else p["sponsor_emp_id"],
                "eval_status": status,
            })
    return rows


PM_INTERVENTIONS = [("无需干预", 0.42), ("PM自查", 0.22), ("PMO约谈", 0.18),
                    ("事业线介入", 0.12), ("公司级专项", 0.06)]


def build_health_snapshots(projects, milestones, timesheets, costs, alerts, rng):
    """PRJ34 项目健康度周快照：每个在期项目每周一个打点，五维加权算总分。

    没有按周打点就画不出趋势，所以这里以 ISO 周为唯一粒度，
    连续 11 周为在期项目积累可观测的健康度曲线。
    """
    weeks = []
    d = date(2026, 8, 17)
    while d <= C.REF_DATE:
        iso = d.isocalendar()
        weeks.append((f"{iso[0]}-W{iso[1]:02d}", d, d + timedelta(days=6)))
        d += timedelta(days=7)
    ms_by_proj = defaultdict(list)
    for m in milestones:
        ms_by_proj[m["project_code"]].append(m)
    cost_by_proj = defaultdict(float)
    for c in costs:
        cost_by_proj[c["project_code"]] += c["cost_amount"]
    alert_by_proj = defaultdict(int)
    for a in alerts:
        if a["handle_status"] not in ("已处置", "已忽略(误报)"):
            alert_by_proj[a["project_code"]] += 1
    ts_emp_proj = defaultdict(set)
    for t in timesheets:
        ts_emp_proj[t["project_code"]].add(t["emp_id"])
    rows = []
    hid = 0
    for p in projects:
        if p["_status"] not in LIVE_STATUS:
            continue
        prev = None
        consec = 0
        mine = ms_by_proj.get(p["project_code"], [])
        total_ms = max(1, len(mine))
        done_ms = sum(1 for m in mine if m["milestone_status"] == "已达成")
        for (wk, w0, w1) in weeks:
            if w1 < p["_start"] or w0 > p["_end"]:
                continue
            hid += 1
            elapsed = max(1, (C.REF_DATE - p["_start"]).days)
            planned_pct = min(100.0, elapsed / max(1, (p["_end"] - p["_start"]).days) * 100)
            actual_pct = min(100.0, planned_pct * rng.uniform(0.72, 1.05))
            schedule_score = round(max(0.0, min(100.0, 100 - abs(planned_pct - actual_pct) * 2.2)), 2)
            usage = cost_by_proj.get(p["project_code"], 0.0) / p["_budget"] * 100 if p["_budget"] else 0.0
            # 预算执行率是百分数，审计口径允许 [-500,500]；超长项目累计成本会爆表，先夹住
            usage = max(0.0, min(500.0, usage))
            cost_score = round(max(0.0, min(100.0, 100 - max(0.0, usage - planned_pct) * 1.6)), 2)
            quality_score = round(max(30.0, min(100.0, rng.gauss(84, 9))), 2)
            scope_score = round(max(30.0, min(100.0, rng.gauss(82, 10))), 2)
            risk_score = round(max(20.0, min(100.0, 100 - alert_by_proj.get(p["project_code"], 0) * 9
                                           - rng.uniform(0, 18))), 2)
            overall = round(schedule_score * 0.30 + cost_score * 0.25 + quality_score * 0.20
                            + scope_score * 0.15 + risk_score * 0.10, 2)
            light = ("绿" if overall >= 80 else ("黄" if overall >= 65 else
                                                ("红" if overall >= 45 else "黑")))
            consec = consec + 1 if light == "红" else 0
            delta = round(overall - prev, 2) if prev is not None else 0.0
            prev = overall
            rows.append({
                "health_snapshot_id": f"HS{hid:06d}",
                "project_code": p["project_code"],
                "snapshot_week": wk,
                "week_start_date": w0,
                "week_end_date": w1,
                "generated_time": datetime(w1.year, w1.month, w1.day, 6, 0, 0),
                "schedule_score": schedule_score,
                "cost_score": cost_score,
                "quality_score": quality_score,
                "scope_score": scope_score,
                "risk_score": risk_score,
                "overall_score": overall,
                "health_light": light,
                "week_over_week_delta": delta,
                "consecutive_red_weeks": consec,
                "milestone_hit_rate": round(done_ms / total_ms * 100, 2),
                "budget_usage_rate": round(usage, 2),
                "staff_stability": round(rng.uniform(0.82, 1.0), 3),
                "billable_rate": round(rng.uniform(0.55, 0.98), 3) if p["is_billable"] else 0.0,
                "alert_count": alert_by_proj.get(p["project_code"], 0),
                "pm_intervention": ("无需干预" if light == "绿" else
                                    _weighted(rng, PM_INTERVENTIONS[1:])),
            })
    return rows


BASELINE_TYPES = [("范围基线", 0.34), ("进度基线", 0.26), ("成本基线", 0.22),
                  ("质量基线", 0.10), ("资源基线", 0.08)]
BASELINE_STATUS = [("草稿", 0.10), ("待批准", 0.10), ("已生效", 0.56),
                   ("已冻结(只读)", 0.16), ("已作废", 0.08)]
CREATE_SOURCES = [("立项自动生成", 0.34), ("变更请求触发(PRJ26)", 0.24),
                  ("里程碑重估", 0.18), ("管理层要求", 0.16), ("年度重规划", 0.08)]


def build_baselines(projects, requirements, employees, rng):
    """PRJ35 项目基线：范围/进度/成本/质量/资源五类，含版本与当前标记。"""
    req_by_proj = defaultdict(list)
    for r in requirements:
        req_by_proj[r["project_code"]].append(r)
    emp_pool = [e["emp_id"] for e in employees if e["_is_leader"]]
    rows = []
    bid = 0
    for p in projects:
        if p["_status"] in ("待立项", "立项审批中"):
            continue
        ntypes = rng.randint(1, 5)
        types = rng.sample([t for t, _ in BASELINE_TYPES], ntypes)
        mine = req_by_proj.get(p["project_code"], [])
        sp = sum(r["story_points"] for r in mine)
        for btype in types:
            nb = rng.randint(1, 3)
            for v in range(nb):
                bid += 1
                current = 1 if v == nb - 1 and rng.random() < 0.85 else 0
                dur = max(1, (p["_end"] - p["_start"]).days)
                eff = round(dur * rng.uniform(0.20, 0.55), 1)
                total_cost = round(p["_budget"] * rng.uniform(0.92, 1.0), 2)
                rows.append({
                    "baseline_id": f"BL{bid:06d}",
                    "project_code": p["project_code"],
                    "baseline_type": btype,
                    "baseline_version": f"V{v + 1}.0",
                    "baseline_name": f"{p['project_name']}·{btype}·V{v + 1}.0",
                    "baseline_date": p["_start"] + timedelta(days=int(dur / nb * v) + 5),
                    "baseline_req_count": len(mine),
                    "baseline_story_points": round(sp * (1 + 0.08 * v), 1),
                    "baseline_duration_days": dur,
                    "baseline_start_date": _cap_day(p["_start"]),
                    "baseline_end_date": p["_end"],
                    "baseline_effort_mandays": round(eff * (1 + 0.05 * v), 1),
                    "baseline_total_cost": total_cost,
                    "baseline_labor_cost": round(total_cost * 0.62, 2),
                    "baseline_quality_target": rng.choice([
                        "P1 缺陷 0，P2 缺陷 ≤8，缺陷逃逸率 ≤3%",
                        "核心接口 P99 ≤ 200ms，可用性 ≥99.95%",
                        "需求按期交付率 ≥85%",
                    ]),
                    "baseline_headcount": rng.randint(3, 28),
                    "baseline_status": ("已冻结(只读)" if p["_status"] in CLOSED_STATUS
                                        else _weighted(rng, BASELINE_STATUS)),
                    "is_current": current,
                    "approver_emp_id": rng.choice(emp_pool) if emp_pool else p["sponsor_emp_id"],
                    "approval_date": _cap_day(p["_start"] + timedelta(days=rng.randint(2, 30))),
                    "create_source": _weighted(rng, CREATE_SOURCES),
                    "cr_id": "",
                    "remark": "",
                })
    return rows


RECONCILE_STATUS = [("未对账", 0.14), ("对账中", 0.12), ("已对账", 0.50),
                    ("有争议", 0.18), ("已解决", 0.06)]
INVOICE_STATUS = [("未开票", 0.20), ("待开票", 0.08), ("已开票", 0.66), ("已红冲", 0.06)]
REVENUE_RECOGNIZED = [("未确认", 0.14), ("待确认", 0.20), ("已确认", 0.60), ("已冲回", 0.06)]
SETTLE_STATUS_36 = [("草稿", 0.06), ("待审批", 0.12), ("已审批", 0.22),
                    ("已提交客户", 0.30), ("已结算", 0.24), ("已驳回", 0.06)]


def build_billable_settlements(projects, timesheets, acceptances, rng):
    """PRJ36 可计费结算：可计费工时 × 计费单价，与 PRJ10 严格勾稽。"""
    bill_hours = defaultdict(float)
    for t in timesheets:
        if t["is_billable"] and t["approval_status"] in ("已审批", "已锁定"):
            bill_hours[(t["project_code"], K.period_of(t["work_date"]))] += t["hours"]
    accepted = defaultdict(list)
    for a in acceptances:
        if a["is_revenue_recognizable"]:
            accepted[a["project_code"]].append(a)
    rows = []
    sid = 0
    for p in projects:
        if not p["is_billable"] or p["_start"] > C.REF_DATE:
            continue
        periods = sorted({k[1] for k in bill_hours if k[0] == p["project_code"]})
        for period in periods:
            hours = round(bill_hours[(p["project_code"], period)], 2)
            if hours <= 0:
                continue
            sid += 1
            charge_mode = p.get("_charge") or "人天单价"
            rate = round(rng.choice([1200, 1500, 1800, 2100, 2400, 2800]) * rng.uniform(0.97, 1.03), 2)
            if "人天" in charge_mode:
                amount = round(hours / 8 * rate, 2)
                rate_show = rate
            elif "人时" in charge_mode:
                amount = round(hours * rate / 8, 2)
                rate_show = round(rate / 8, 2)
            else:
                amount = round(hours / 8 * rate * rng.uniform(0.98, 1.02), 2)
                rate_show = rate
            base_cost = round(hours * rng.uniform(150, 260), 2)
            d0 = date(int(period[:4]), int(period[5:7]), 1)
            diff = round(amount * rng.choice([0, 0, 0, 0.005, -0.01, 0.02]), 2)
            rows.append({
                "billable_settle_id": f"BS{sid:06d}",
                "project_code": p["project_code"],
                "settle_period": period,
                "charge_mode": charge_mode,
                "contract_no": f"CT-{p['project_code']}-01",
                "customer_code": p.get("customer_code", ""),
                "internal_org_id": "" if p["is_billable"] else p["cost_center_code"],
                "period_start_date": d0,
                "period_end_date": K.month_end(d0.year, d0.month),
                "billable_hours": hours,
                "settle_mandays": round(hours / 8, 2),
                "charge_rate": rate_show,
                "markup_rate": round(rng.uniform(0.15, 0.55), 3),
                "base_cost": base_cost,
                "settle_amount": amount,
                "currency": "CNY",
                "tax_amount": round(amount * 0.06, 2),
                "reconcile_status": _weighted(rng, RECONCILE_STATUS),
                "diff_amount": diff,
                "diff_reason": (rng.choice(["工时记录未被客户确认", "单价理解差异",
                                            "范围界定分歧", "加班是否计费",
                                            "返工工时不认"]) if diff else ""),
                "invoice_status": _weighted(rng, INVOICE_STATUS),
                "invoice_no": f"INV{period.replace('-', '')}{sid % 9999:04d}",
                "revenue_recognized": ("已确认" if accepted.get(p["project_code"]) else
                                       _weighted(rng, REVENUE_RECOGNIZED)),
                "settle_status": _weighted(rng, SETTLE_STATUS_36),
                "approver_emp_id": p["pm_emp_id"],
            })
    return rows


HANDOVER_TYPES = [("人员离场交接", 0.34), ("人员轮换交接", 0.24),
                  ("项目转团队交接", 0.18), ("结项移交运维", 0.14),
                  ("外包退场交接", 0.06), ("故障应急交接", 0.04)]
HANDOVER_STATUS = [("待发起", 0.10), ("进行中", 0.16), ("待接收人确认", 0.14),
                   ("已完成", 0.50), ("已取消", 0.04), ("已驳回", 0.06)]


def build_handovers(projects, members, employees, rng):
    """PRJ37 项目交接：换人/离场/转运维时的工作交接记录。"""
    emp_by_id = {e["emp_id"]: e for e in employees}
    mem_by_proj = defaultdict(list)
    for m in members:
        mem_by_proj[m["project_code"]].append(m["emp_id"])
    rows = []
    hid = 0
    for p in projects:
        if p["_start"] > C.REF_DATE:
            continue
        pool = [e for e in mem_by_proj.get(p["project_code"], []) if e in emp_by_id]
        if len(pool) < 2:
            continue
        n = {"S": 1, "M": 2, "L": 3, "XL": 4}[p["_scale"]]
        closed = p["_status"] in CLOSED_STATUS
        for _ in range(rng.randint(0 if closed else 1, n)):
            hid += 1
            htype = _weighted(rng, HANDOVER_TYPES)
            frm, to = rng.sample(pool, 2)
            init = _rand_day(rng, max(p["_start"], date(2021, 7, 1)),
                             min(p["_end"], C.REF_DATE))
            done = closed or rng.random() < 0.62
            rows.append({
                "handover_id": f"HO{hid:06d}",
                "handover_no": f"{p['project_code']}-HO-{hid % 9999:04d}",
                "project_code": p["project_code"],
                "handover_type": htype,
                "from_emp_id": frm,
                "to_emp_id": to,
                "initiate_date": init,
                "planned_finish_date": init + timedelta(days=rng.randint(5, 21)),
                "actual_finish_date": _cap_day(init + timedelta(days=rng.randint(4, 30)))
                if done else None,
                "work_item_count": rng.randint(1, 28),
                "doc_count": rng.randint(0, 15),
                "is_code_transferred": 1 if rng.random() < 0.72 else 0,
                "is_permission_transferred": 1 if rng.random() < 0.66 else 0,
                "ongoing_items_desc": rng.choice([
                    "2 个接口对接未完成，需继续跟进联调",
                    "遗留 3 个低优缺陷待下迭代处理",
                    "客户侧培训尚未开展，需安排场次",
                    "无在途事项",
                ]),
                "risk_notes": rng.choice([
                    "接收人未参与前期设计，需补充架构讲解",
                    "关键配置仅原负责人掌握，已移交文档",
                    "无重大风险",
                ]),
                "handover_status": ("已完成" if done else _weighted(rng, HANDOVER_STATUS)),
                "confirm_time": datetime(init.year, init.month, min(init.day, 28), 17, 0, 0)
                if done else None,
                "pm_confirm_emp_id": p["pm_emp_id"],
                "quality_score": round(rng.gauss(85, 8), 1),
                "is_delivery_impacted": 1 if rng.random() < 0.18 else 0,
                "remark": "",
            })
    return rows


# ======================================================================
# 装配入口：把 37 张 PRJ 表全部登记进 tables
# ======================================================================
# 为什么 PRJ01/07/08/10 也在这里重建一遍？
# registry.register_project 只实现了 PRJ01/07/08/10 四张表，且 PRJ08 用了
# 简化写法（employment_mode 写"自有"、daily_cost_rate 恒 0、member_status
# 只有两种）。字典对这几列有枚举约束，所以统一由本模块的权威实现覆盖。
# 覆盖是安全的：registry.put 是「整表替换」，后写覆盖先写，不会叠加。
# ======================================================================

EMPLOYMENT_MODES = [("自有全职", 0.86), ("外部外包", 0.08), ("内部借调", 0.03),
                    ("实习", 0.02), ("顾问", 0.01)]
MEMBER_STATUS = ("计划中", "在场", "已出场", "已取消")
JOIN_LEAVE_REASONS = [("新项目启动", 0.52), ("资源增补", 0.14), ("技能补位", 0.08),
                      ("替换离职人员", 0.07), ("资源调配至高优项目", 0.06),
                      ("阶段交付完成", 0.05), ("项目结项", 0.05),
                      ("个人申请", 0.02), ("客户要求换人", 0.01)]


def build_project_member_rows(members, timesheets, employees, projects, rng):
    """PRJ08 项目成员进出场：一行 = 一个人在一个项目里的一段连续投入期。

    关键点：actual_fte 必须从 PRJ10 回算，而不是拍脑袋给个 0.9 倍——
    否则「成员表说投入 90%，工时表算出来只有 35%」这种矛盾会在审计时被抓。
    """
    emp_by_id = {e["emp_id"]: e for e in employees}
    proj_by_code = {p["project_code"]: p for p in projects}
    # 每(项目,人)的工时统计：总量与覆盖月份的工作日总量
    agg = defaultdict(lambda: {"hours": 0.0, "months": set()})
    for t in timesheets:
        a = agg[(t["project_code"], t["emp_id"])]
        a["hours"] += t["hours"]
        a["months"].add(K.period_of(t["work_date"]))

    rows = []
    for i, m in enumerate(members, 1):
        p = proj_by_code[m["project_code"]]
        e = emp_by_id[m["emp_id"]]
        a = agg.get((m["project_code"], m["emp_id"]))
        # 投入期内的应出勤工时：逐月累加工作日×8
        wd_hours = 0.0
        for per in sorted(a["months"]) if a else []:
            y, mm = int(per[:4]), int(per[5:7])
            wd_hours += len(K.workdays(date(y, mm, 1), K.month_end(y, mm))) * 8
        actual_fte = round((a["hours"] / wd_hours * 100), 2) if (a and wd_hours) else 0.0
        leave = m["leave_date"]
        if leave is None:
            mstatus = "在场"
        elif leave <= C.REF_DATE:
            mstatus = "已出场"
        else:
            mstatus = "计划中"
        grade = m.get("_grade") or e["grade_code"]
        rows.append({
            "member_period_id": f"PM{i:06d}",
            "project_code": m["project_code"],
            "emp_id": m["emp_id"],
            "role_code": m["role_code"],
            "employment_mode": (
                "外部外包" if m["emp_id"].startswith("EXT-")
                else _weighted(rng, EMPLOYMENT_MODES)),
            "join_date": m["join_date"],
            # 空表示随项目结项退出（字典原文口径）
            "planned_leave_date": leave,
            "actual_leave_date": leave,
            # planned_fte 是 0-100 的百分数口径，不是 0-1 的比率
            "planned_fte": round(m["planned_effort_ratio"] * 100, 2),
            "actual_fte": actual_fte,
            "fte_cap": 100.0,
            "functional_manager_emp_id": m.get("_func_mgr") or e["direct_manager_id"],
            "project_manager_emp_id": p["pm_emp_id"],
            # 项目结项时全员退场的原因就是"项目结项"
            "join_leave_reason": ("项目结项" if leave and p["_status"] in CLOSED_STATUS
                                  else _weighted(rng, JOIN_LEAVE_REASONS)),
            "handover_id": "",
            "is_key_person": m.get("_key_person", 0),
            "job_grade_at_join": grade,
            # 人日成本快照：职级成本率，用于项目人力成本估算
            "daily_cost_rate": round(_daily_cost(grade), 2),
            "member_status": mstatus,
        })

    # FTE 归一：字典硬约束「同一人在所有在册项目的 planned_fte 之和 ≤ 100」。
    # 一个人同时挂 3~5 个项目很常见，若每行都给 60~100，合计就爆到 400+，
    # 审计 H4 会直接判超配。这里按人聚合后在册行等比压缩，且压缩后不改变
    # 「谁投入更多」的相对关系。
    active = defaultdict(list)
    for r in rows:
        if r["member_status"] not in ("已出场", "已取消"):
            active[r["emp_id"]].append(r)
    for eid, rs in active.items():
        tot = sum(r["planned_fte"] for r in rs)
        if tot > 100.0:
            scale = 100.0 / tot
            for r in rs:
                r["planned_fte"] = round(r["planned_fte"] * scale, 2)
        # actual_fte 同样受 100 上限约束（一个人不可能投入超过 100%）
        for r in rs:
            if r["actual_fte"] > 100.0:
                r["actual_fte"] = 100.0
    return rows


def register_project(tables, ctx):
    """项目域装配入口：37 张表。

    调用顺序即依赖顺序，不要随意调整：
      维表 → 项目主数据 → 组织与工时 → 由工时推导的 FTE/分摊
      → 预算/成本/云/外包/预警 → 范围/交付 → 风险变更 → 协作
      → 结项评价 → 健康度/基线/结算/交接
    """
    rng = ctx["rng"]
    employees = ctx["employees"]
    projects = ctx["projects"]
    milestones = ctx["milestones"]
    members = ctx["members"]
    timesheets = ctx["timesheets"]

    # ---------- 一、维度表 ----------
    cats = build_project_categories(rng)
    roles = build_project_roles(rng)
    items = build_cost_items(rng)
    rules = build_allocation_rules(rng, employees)
    dtypes = build_deliverable_types(rng)

    # ---------- 二、项目主数据与组织 ----------
    member_rows = build_project_member_rows(members, timesheets, employees,
                                            projects, rng)

    # ---------- 三、由工时推导：审批流水 / 月度 FTE / 成本分摊 ----------
    approvals = build_timesheet_approvals(timesheets, employees, projects, rng)
    fte_rows = build_fte_snapshots(members, timesheets, employees, projects, rng)
    labor_alloc = build_labor_allocation(timesheets, employees, projects, rng)

    # ---------- 四、账务侧：预算 / 成本 / 云 / 外包 / 预警 ----------
    budgets = build_budgets(projects, employees, rng)
    costs = build_project_costs(projects, timesheets, budgets, employees, rng)
    cloud = build_cloud_costs(projects, rng)
    outsourcing = build_outsourcing_settlements(projects, employees, rng)
    alerts = build_budget_alerts(projects, costs, budgets, employees, rng)

    # ---------- 五、范围与交付 ----------
    meetings = build_meetings(projects, members, employees, rng)
    decisions = build_decisions(projects, meetings, employees, rng)
    sprints = build_sprints(projects, meetings, employees, rng)
    requirements = build_requirements(projects, sprints, employees, rng)
    scope = build_sprint_scope(sprints, requirements, employees, rng)
    releases = build_releases(projects, sprints, employees, rng)
    deliverables = build_deliverables(projects, employees, rng)
    acceptances = build_acceptances(projects, employees, rng)

    # ---------- 六、风险 / 问题 / 变更 ----------
    risks = build_risks(projects, members, employees, rng)
    issues = build_issues(projects, risks, members, employees, rng)
    crs = build_change_requests(projects, employees, rng)

    # ---------- 七、协作 ----------
    stakeholders = build_stakeholders(projects, employees, rng)
    reports = build_weekly_reports(projects, timesheets, rng)

    # ---------- 八、结项 / 复盘 / 后评价 ----------
    closures = build_closures(projects, timesheets, costs, employees, rng)
    retros = build_retrospectives(projects, meetings, employees, rng)
    evals = build_post_evaluations(projects, closures, employees, rng)

    # ---------- 九、健康度 / 基线 / 结算 / 交接 ----------
    health = build_health_snapshots(projects, milestones, timesheets,
                                    costs, alerts, rng)
    baselines = build_baselines(projects, requirements, employees, rng)
    billable = build_billable_settlements(projects, timesheets, acceptances, rng)
    handovers = build_handovers(projects, members, employees, rng)

    # ---------- 十、回填跨表外键（单向：后表填前表，不互相引用） ----------
    # 里程碑 ↔ 交付物/会议：按项目内顺序一一对应，找不到就留空
    dlv_by_proj = defaultdict(list)
    for d in deliverables:
        dlv_by_proj[d["project_code"]].append(d["deliverable_id"])
    mtg_by_proj = defaultdict(list)
    for mt in meetings:
        mtg_by_proj[mt["project_code"]].append(mt["meeting_id"])
    for ms in milestones:
        pool = dlv_by_proj.get(ms["project_code"], [])
        if pool and ms["milestone_type"] in ("需求类", "开发类", "测试类"):
            ms["deliverable_id"] = pool[(ms["milestone_seq"] - 1) % len(pool)]
        mp = mtg_by_proj.get(ms["project_code"], [])
        if mp and ms["milestone_type"] in ("需求类", "验收类", "结项类"):
            ms["meeting_id"] = mp[ms["milestone_seq"] % len(mp)]

    # 成员 ⇄ 交接：有人离场就有交接单
    ho_by_pair = {}
    for h in handovers:
        ho_by_pair[(h["project_code"], h["from_emp_id"])] = h["handover_id"]
    for mr in member_rows:
        hid = ho_by_pair.get((mr["project_code"], mr["emp_id"]))
        if hid and mr["member_status"] == "已出场":
            mr["handover_id"] = hid

    # 问题 → 风险来源；变更 → 里程碑计划变更来源
    issue_by_proj = defaultdict(list)
    for it in issues:
        issue_by_proj[it["project_code"]].append(it["issue_id"])
    for r in risks:
        pool = issue_by_proj.get(r["project_code"], [])
        if r["risk_status"] == "已发生" and pool:
            r["is_converted_to_issue"] = 1
            r["_issue_id"] = pool[0]

    # 迭代 → 复盘会；发布 → 迭代
    retro_by_proj = defaultdict(list)
    for rt in retros:
        retro_by_proj[rt["project_code"]].append(rt["meeting_id"])
    for sp in sprints:
        pool = retro_by_proj.get(sp["project_code"], [])
        if pool and sp["sprint_status"] == "已完成":
            sp["retro_meeting_id"] = pool[sp["sprint_seq"] % len(pool)]
    rel_by_sprint = {}
    for rl in releases:
        if rl["sprint_code"]:
            rel_by_sprint.setdefault(rl["sprint_code"], rl["release_id"])
    for sp in sprints:
        sp["release_id"] = rel_by_sprint.get(sp["sprint_code"], "")

    # 需求 → 迭代；需求 → 变更次数
    cr_by_req = defaultdict(int)
    for c in crs:
        if c["requirement_id"]:
            cr_by_req[c["requirement_id"]] += 1
    for rq in requirements:
        rq["change_count"] = cr_by_req.get(rq["requirement_id"], 0)

    # 决策 → 会议；干系人 → 员工
    # （build_decisions 内部已用 _mtg 回填，这里只做守卫性清理）
    for d in decisions:
        d.pop("_mtg", None)

    # 预算 → 基线标记已由 is_baseline 承担；成本 → 预算是否超支
    bud_by_key = defaultdict(float)
    for b in budgets:
        bud_by_key[(b["project_code"], b["cost_item_code"])] += b["budget_amount"]
    for c in costs:
        b = bud_by_key.get((c["project_code"], c["cost_item_code"]), 0.0)
        c["is_within_budget"] = 1 if (b and c["cost_amount_cny"] <= b) else 0
        c["overrun_amount"] = (round(c["cost_amount_cny"] - b, 2)
                               if b and c["cost_amount_cny"] > b else 0.0)

    # 项目风险等级 ← 未关闭风险的最高等级（PRJ01.risk_level 的口径）
    RISK_ORDER = {"低": 1, "中": 2, "高": 3, "极高": 4}
    open_risk = defaultdict(list)
    for r in risks:
        if r["risk_status"] not in ("已关闭", "已规避", "已接受"):
            open_risk[r["project_code"]].append(r["risk_level"])
    for p in projects:
        lv = open_risk.get(p["project_code"])
        if lv:
            p["risk_level"] = max(lv, key=lambda x: RISK_ORDER.get(x, 0))

    # 项目预算合计 ← PRJ13 最新有效版本（字典口径：取最新有效预算版本合计）
    bud_total = defaultdict(float)
    for b in budgets:
        if b["approval_status"] in ("已审批", "已生效"):
            bud_total[b["project_code"]] += b["budget_amount"]
    for p in projects:
        if bud_total.get(p["project_code"]):
            p["budget_total_amount"] = round(bud_total[p["project_code"]], 2)

    # 项目实际结束日 ← 结项表
    clo_by_proj = {}
    for c in closures:
        if c["closure_status"] in ("已审批", "已归档"):
            clo_by_proj[c["project_code"]] = c["closure_date"]
    for p in projects:
        if p["lifecycle_status"] in ("已结项", "已归档") and clo_by_proj.get(p["project_code"]):
            p["actual_end_date"] = clo_by_proj[p["project_code"]]

    # ---------- 十一、登记 ----------
    R.put(tables, "PRJ01", projects)
    R.put(tables, "PRJ02", cats)
    R.put(tables, "PRJ03", roles)
    R.put(tables, "PRJ04", items)
    R.put(tables, "PRJ05", rules)
    R.put(tables, "PRJ06", dtypes)
    R.put(tables, "PRJ07", milestones)
    R.put(tables, "PRJ08", member_rows)
    R.put(tables, "PRJ09", fte_rows)
    R.put(tables, "PRJ10", timesheets)
    R.put(tables, "PRJ11", approvals)
    R.put(tables, "PRJ12", labor_alloc)
    R.put(tables, "PRJ13", budgets)
    R.put(tables, "PRJ14", costs)
    R.put(tables, "PRJ15", cloud)
    R.put(tables, "PRJ16", outsourcing)
    R.put(tables, "PRJ17", alerts)
    R.put(tables, "PRJ18", requirements)
    R.put(tables, "PRJ19", sprints)
    R.put(tables, "PRJ20", scope)
    R.put(tables, "PRJ21", releases)
    R.put(tables, "PRJ22", deliverables)
    R.put(tables, "PRJ23", acceptances)
    R.put(tables, "PRJ24", risks)
    R.put(tables, "PRJ25", issues)
    R.put(tables, "PRJ26", crs)
    R.put(tables, "PRJ27", decisions)
    R.put(tables, "PRJ28", stakeholders)
    R.put(tables, "PRJ29", meetings)
    R.put(tables, "PRJ30", reports)
    R.put(tables, "PRJ31", closures)
    R.put(tables, "PRJ32", retros)
    R.put(tables, "PRJ33", evals)
    R.put(tables, "PRJ34", health)
    R.put(tables, "PRJ35", baselines)
    R.put(tables, "PRJ36", billable)
    R.put(tables, "PRJ37", handovers)

    print(f"    PRJ 域 37 表：项目 {len(projects)} / 里程碑 {len(milestones)} / "
          f"成员 {len(member_rows)} / 工时 {len(timesheets):,} / "
          f"分摊 {len(labor_alloc):,} / 成本 {len(costs):,}")
