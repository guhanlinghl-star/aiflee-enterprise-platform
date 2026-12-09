# -*- coding: utf-8 -*-
"""人才域：招聘漏斗、绩效、薪酬、股权、社保福利、离职、继任与 IDP。

这个域的难点不在字段多，而在**一条链上的数字必须互相解释得通**：

1. 招聘漏斗是守恒的：HC 需求 → 职位发布 → 投递 → 简历通过 → 面试 → Offer → 入职。
   下游每一层的数量都不能超过上游，而且 Offer 入职的人必须真是花名册里的
   那个人（emp_id 与入职日期对得上），否则"招聘成本 / 招聘周期"这类指标全是假的。
2. 薪酬三段式：月薪 = 基本 + 岗位 + 绩效。三块的比例是政策（60~75/15~25/10~20），
   但合计必须**分毫不差**等于月薪，不能各算各的四舍五入。
3. 绩效先定分布再定分数：真实公司是"先压等级比例、再校准、最后倒推分数"，
   如果先随机打分会得到一条不服从强制分布的正态尾巴。
4. 社保有地板天花板：缴费基数不是薪资，而是"上年度月均工资"被当地上下限夹住
   的结果。北京 6821~35283、上海 7384~36921 这些数字每年调，方案表按版本存。
5. 股权授予是"批次 × 归属节奏"的组合：4 个授予批次、4 年归属、季度一次，
   每个归属日既有计划数也有实际数，离职之后未归属部分作废。
"""
import json
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta

import config as C
import common as K
import registry as R

try:
    from names import (SURNAMES, MALE_FIRST, MALE_LAST, FEMALE_FIRST,
                       FEMALE_LAST, SINGLE_M, SINGLE_F)
except Exception:                                     # 词库缺失时的最小兜底
    SURNAMES = [("王", 700), ("李", 690), ("张", 680), ("刘", 510), ("陈", 460)]
    MALE_FIRST = MALE_LAST = "志伟"
    FEMALE_FIRST = FEMALE_LAST = "雅静"
    SINGLE_M = SINGLE_F = "峰"

# ---------------- 常量：职级与带宽 ----------------
GRADE_ORDER = ["P3", "P4", "P5", "P6", "P7", "P8", "P9", "M1", "M2", "M3", "M4"]
GRADE_BANDS = {g[0]: (g[4], g[5]) for g in C.GRADES}
GRADE_NAMES = {g[0]: g[1] for g in C.GRADES}
GRADE_INDEX = {g: i for i, g in enumerate(GRADE_ORDER)}
MANAGER_GRADES = ("M1", "M2", "M3", "M4")

# 薪档：每个职级切 4 档，档位越高越贴近带宽上限
GRADE_STEPS = 4

# 序列 → PTL17.job_family 枚举
SERIES_FAMILY = {"P": "技术", "M": "管理"}

# 绩效四档：比例、系数、奖金月数区间
PERF_GRADES = ["S", "A", "B", "C"]
PERF_DIST = {"S": 0.10, "A": 0.55, "B": 0.30, "C": 0.05}
PERF_COEF = {"S": 1.80, "A": 1.30, "B": 1.00, "C": 0.55}
BONUS_MONTHS = {"S": (4.0, 6.0), "A": (2.5, 4.0), "B": (1.5, 2.5), "C": (0.0, 1.0)}

# ---------------- 常量：社保 / 公积金（2026 年度口径）----------------
# (城市, 基数下限, 基数上限, 各险种 (雇主费率, 个人费率), 公积金费率下限/上限)
SI_CITY_SPEC = {
    "北京": (6821, 35283, {
        "养老保险": (0.160, 0.080), "医疗保险": (0.098, 0.020),
        "失业保险": (0.005, 0.005), "工伤保险": (0.0026, 0.0),
        "生育保险": (0.008, 0.0), "住房公积金": (0.12, 0.12),
    }, 0.05, 0.12),
    "上海": (7384, 36921, {
        "养老保险": (0.160, 0.080), "医疗保险": (0.095, 0.020),
        "失业保险": (0.005, 0.005), "工伤保险": (0.0026, 0.0),
        "生育保险": (0.010, 0.0), "住房公积金": (0.07, 0.07),
    }, 0.05, 0.07),
    "深圳": (2360, 38892, {
        "养老保险": (0.150, 0.080), "医疗保险": (0.052, 0.020),
        "失业保险": (0.007, 0.003), "工伤保险": (0.0014, 0.0),
        "生育保险": (0.0045, 0.0), "住房公积金": (0.05, 0.05),
    }, 0.05, 0.12),
    "杭州": (2490, 24930, {
        "养老保险": (0.140, 0.080), "医疗保险": (0.099, 0.020),
        "失业保险": (0.005, 0.005), "工伤保险": (0.004, 0.0),
        "生育保险": (0.012, 0.0), "住房公积金": (0.12, 0.12),
    }, 0.05, 0.12),
    "成都": (2100, 21264, {
        "养老保险": (0.160, 0.080), "医疗保险": (0.075, 0.020),
        "失业保险": (0.006, 0.004), "工伤保险": (0.003, 0.0),
        "生育保险": (0.008, 0.0), "住房公积金": (0.06, 0.06),
    }, 0.05, 0.12),
    "香港": (7100, 30000, {
        "养老保险": (0.050, 0.050), "医疗保险": (0.0, 0.0),
        "失业保险": (0.0, 0.0), "工伤保险": (0.0035, 0.0),
        "生育保险": (0.0, 0.0), "住房公积金": (0.050, 0.050),
    }, 0.05, 0.05),
}
SI_TYPES = ["养老保险", "医疗保险", "失业保险", "工伤保险", "生育保险", "住房公积金"]
CITY_CODE = {"北京": "BJ", "上海": "SH", "深圳": "SZ", "杭州": "HZ",
             "成都": "CD", "香港": "HK"}

# ---------------- 常量：招聘 ----------------
EDUCATIONS = [("博士", 0.02), ("硕士", 0.29), ("本科", 0.57),
              ("大专", 0.10), ("中专", 0.01), ("高中及以下", 0.01)]

SCHOOLS = [
    ("清华大学", "985"), ("北京大学", "985"), ("浙江大学", "985"),
    ("复旦大学", "985"), ("上海交通大学", "985"), ("南京大学", "985"),
    ("中国科学技术大学", "985"), ("哈尔滨工业大学", "985"),
    ("西安交通大学", "985"), ("华中科技大学", "985"), ("武汉大学", "985"),
    ("中山大学", "985"), ("四川大学", "985"), ("同济大学", "985"),
    ("北京航空航天大学", "985"), ("北京理工大学", "985"),
    ("东南大学", "985"), ("厦门大学", "985"), ("电子科技大学", "985"),
    ("华南理工大学", "985"), ("山东大学", "985"), ("湖南大学", "985"),
    ("中南大学", "985"), ("大连理工大学", "985"), ("重庆大学", "985"),
    ("北京邮电大学", "211"), ("西安电子科技大学", "211"),
    ("北京交通大学", "211"), ("南京航空航天大学", "211"),
    ("华东师范大学", "985"), ("暨南大学", "211"), ("深圳大学", "普通本科"),
    ("杭州电子科技大学", "普通本科"), ("南京邮电大学", "普通本科"),
    ("重庆邮电大学", "普通本科"), ("广东工业大学", "普通本科"),
    ("浙江工业大学", "普通本科"), ("成都信息工程大学", "普通本科"),
    ("北京信息科技大学", "普通本科"), ("上海理工大学", "普通本科"),
    ("武汉理工大学", "211"), ("合肥工业大学", "211"),
    ("西安邮电大学", "普通本科"), ("桂林电子科技大学", "普通本科"),
    ("中国传媒大学", "211"), ("中央美术学院", "普通本科"),
    ("北京外国语大学", "211"), ("上海财经大学", "211"),
    ("江西财经大学", "普通本科"), ("天津大学", "985"),
]

SCHOOL_WEIGHT = {"985": 0.34, "211": 0.31, "普通本科": 0.30, "其他": 0.05}

PREV_COMPANIES = [
    "字节跳动", "腾讯", "阿里巴巴", "美团", "京东", "百度", "网易", "快手",
    "小米", "滴滴", "拼多多", "携程", "小红书", "哔哩哔哩", "知乎", "新浪",
    "搜狐", "360", "用友", "金蝶", "浪潮", "华为", "中兴", "OPPO", "vivo",
    "得物", "Shein", "Shopee", "Lazada", "SAP", "Oracle", "微软中国",
    "亚马逊中国", "IBM", "埃森哲", "德勤", "普华永道", "中软国际",
    "软通动力", "神州数码", "东软集团", "深信服", "奇安信", "商汤科技",
    "旷视科技", "第四范式", "明略科技", "北森", "Moka", "盖雅工场",
]

TITLES_BY_FUNC = {
    "tech": ["后端开发工程师", "服务端工程师", "Java 工程师", "Go 工程师",
             "前端工程师", "iOS 工程师", "Android 工程师", "架构师",
             "技术专家", "研发工程师", "全栈工程师", "客户端工程师"],
    "algo": ["算法工程师", "推荐算法工程师", "NLP 算法工程师",
             "机器学习工程师", "大模型算法工程师", "数据科学家"],
    "data": ["数据分析师", "数据仓库工程师", "大数据开发工程师",
             "BI 工程师", "数据产品经理"],
    "product": ["产品经理", "高级产品经理", "产品总监", "策略产品经理",
                "B 端产品经理", "商业化产品经理"],
    "design": ["UI 设计师", "交互设计师", "视觉设计师", "设计主管"],
    "qa": ["测试工程师", "自动化测试工程师", "测试开发工程师", "质量经理"],
    "sec": ["安全工程师", "渗透测试工程师", "安全运营工程师", "合规专家"],
    "sre": ["运维工程师", "SRE 工程师", "稳定性工程师", "云平台工程师"],
    "sales": ["销售经理", "大客户经理", "销售代表", "区域销售总监",
              "解决方案销售"],
    "presales": ["售前工程师", "售前咨询顾问", "解决方案架构师"],
    "cs": ["客户成功经理", "技术支持工程师", "实施顾问", "客户成功总监"],
    "delivery": ["实施工程师", "项目经理", "交付顾问", "交付总监"],
    "mkt": ["市场经理", "品牌经理", "活动策划", "内容营销经理",
            "数字营销专员"],
    "growth": ["增长运营", "用户增长经理", "投放优化师", "渠道运营"],
    "channel": ["渠道经理", "生态合作经理", "渠道运营专员"],
    "bizops": ["商务运营", "销售运营", "定价分析师", "合同管理专员"],
    "content": ["内容运营", "社区运营", "创作者运营", "内容策划"],
    "review": ["内容审核员", "审核组长", "质检专员", "审核策略专员"],
    "research": ["用户研究员", "定量研究员", "市场研究分析师"],
    "intl": ["海外运营", "本地化专员", "海外 BD", "国际业务经理"],
    "hr": ["HRBP", "招聘专员", "薪酬绩效专员", "组织发展专家", "培训经理"],
    "fin": ["财务分析", "会计", "税务专员", "财务 BP", "内审专员"],
    "legal": ["法务专员", "合规经理", "知识产权律师", "合同审核专员"],
    "admin": ["行政专员", "IT 支持工程师", "采购专员", "前台"],
    "pmo": ["项目经理", "PMO 专员", "项目助理"],
    "strategy": ["战略分析师", "投资经理", "战略总监"],
    "corp": ["总裁办秘书", "董事长助理"],
    "bg": ["业务助理", "事业群运营"],
}

MOBILE_PREFIX = ["130", "131", "132", "135", "136", "137", "138", "139",
                 "150", "151", "152", "153", "155", "156", "157", "158",
                 "159", "170", "176", "177", "178", "180", "181", "182",
                 "183", "185", "186", "187", "188", "189", "199"]


# ---------------- 通用小工具 ----------------
def _weighted(rng, pairs):
    """按权重抽样：pairs = [(value, weight), ...]。"""
    total = sum(w for _, w in pairs)
    r = rng.random() * total
    acc = 0.0
    for k, w in pairs:
        acc += w
        if r <= acc:
            return k
    return pairs[-1][0]


def _clamp(v, lo, hi):
    return max(lo, min(hi, v))


def _round2(v):
    return round(v + 1e-9, 2)


def _mobile(rng):
    return f"{rng.choice(MOBILE_PREFIX)}{rng.randint(0, 99999999):08d}"


def _name(rng):
    """中文姓名：加权姓 + 首尾字池组合，约 7% 单字名。"""
    surname = _weighted(rng, SURNAMES)
    if rng.random() < 0.07:
        given = rng.choice(SINGLE_M + SINGLE_F)
    elif rng.random() < 0.58:
        given = rng.choice(MALE_FIRST) + rng.choice(MALE_LAST)
    else:
        given = rng.choice(FEMALE_FIRST) + rng.choice(FEMALE_LAST)
    return surname + given


def _jdump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def _grade_of_salary(band, salary):
    """salary 落在该职级第几档（1..GRADE_STEPS）。"""
    lo, hi = band
    span = (hi - lo) / GRADE_STEPS
    if span <= 0:
        return 1
    step = int((salary - lo) / span) + 1
    return int(_clamp(step, 1, GRADE_STEPS))


def _band_of_step(grade, step):
    """职级第 step 档的 (下限, 中间值, 上限)。"""
    lo, hi = GRADE_BANDS[grade]
    span = (hi - lo) / GRADE_STEPS
    s_lo = lo + (step - 1) * span
    s_hi = s_lo + span
    return _round2(s_lo), _round2((s_lo + s_hi) / 2), _round2(s_hi)


def _split_salary(rng, total):
    """把月薪拆成 基本/岗位/绩效 三段，返回 (基本, 岗位, 绩效)。

    政策区间：基本 60~75%、岗位 15~25%、绩效 10~20%，且三者之和精确等于月薪。
    做法是先抽绩效比例，再抽岗位比例，基本 = 1 - 绩效 - 岗位，落在区间内才接受。
    这样最后一段是"减出来"的，不会因为各自四舍五入产生 0.01 的缺口。
    """
    for _ in range(60):
        perf = rng.uniform(0.11, 0.19)
        pos = rng.uniform(0.15, 0.25)
        base = 1.0 - perf - pos
        if 0.60 <= base <= 0.75:
            break
    else:                                             # 极端兜底：取中间值
        base, pos, perf = 0.68, 0.20, 0.12
    b = _round2(total * base)
    p = _round2(total * pos)
    f = _round2(total - b - p)                        # 减出来，保证合计分毫不差
    return b, p, f


# ============================================================
# 一、招聘：需求 → 发布 → 候选人 → 投递 → 面试 → Offer → 内推 → 费用
# ============================================================
# 渠道字典。真实公司的渠道结构是"一级渠道 + 二级子渠道"两层，
# 因为预算要按一级渠道归口（智联一个合同下面可能有多个产品线）。
CHANNEL_SPEC = [
    ("CH001", "智联招聘", "招聘网站", "一级渠道", "", "按职位发布套餐", 6800, "CNY", "全序列"),
    ("CH002", "前程无忧", "招聘网站", "一级渠道", "", "按职位发布套餐", 7200, "CNY", "全序列"),
    ("CH003", "BOSS直聘", "招聘网站", "一级渠道", "", "按点击 CPC", 0, "CNY", "全序列"),
    ("CH004", "猎聘网", "招聘网站", "一级渠道", "", "按下载简历数", 45, "CNY", "P5 及以上"),
    ("CH005", "拉勾网", "招聘网站", "二级子渠道", "CH003", "按职位发布套餐", 4800, "CNY", "技术/产品"),
    ("CH006", "脉脉", "社交平台", "一级渠道", "", "免费", 0, "CNY", "全序列"),
    ("CH007", "LinkedIn", "社交平台", "一级渠道", "", "按职位发布套餐", 3200, "USD", "海外/高阶"),
    ("CH008", "内部推荐", "内部推荐", "一级渠道", "", "按内推奖金", 8000, "CNY", "全序列"),
    ("CH009", "伯乐内推平台", "内推平台", "二级子渠道", "CH008", "按内推奖金", 6000, "CNY", "全序列"),
    ("CH010", "科锐国际", "猎头", "一级渠道", "", "按成功入职年薪比例", 0.22, "CNY", "P6 及以上"),
    ("CH011", "猎上网", "猎头", "一级渠道", "", "按成功入职年薪比例", 0.20, "CNY", "P6 及以上"),
    ("CH012", "万宝盛华 RPO", "RPO", "一级渠道", "", "按入职人头固定费", 28000, "CNY", "批量岗"),
    ("CH013", "校招官网", "校园招聘", "一级渠道", "", "免费", 0, "CNY", "应届"),
    ("CH014", "云启招聘官网", "官方招聘官网", "一级渠道", "", "免费", 0, "CNY", "全序列"),
    ("CH015", "人才库激活", "人才库激活", "一级渠道", "", "免费", 0, "CNY", "全序列"),
    ("CH016", "HR 主动搜寻", "社交平台", "二级子渠道", "CH006", "免费", 0, "CNY", "P6 及以上"),
    ("CH017", "Seek 东南亚", "海外本地渠道", "一级渠道", "", "按职位发布套餐", 1200, "USD", "海外本地"),
    ("CH018", "JobsDB 香港", "海外本地渠道", "一级渠道", "", "按职位发布套餐", 9800, "HKD", "香港本地"),
]

# 渠道使用概率：技术岗走 BOSS/内推，高阶走猎头，批量岗走 RPO
CHANNEL_WEIGHT_HIRE = {
    "CH001": 0.055, "CH002": 0.045, "CH003": 0.185, "CH004": 0.035,
    "CH005": 0.055, "CH006": 0.075, "CH007": 0.012, "CH008": 0.145,
    "CH009": 0.075, "CH010": 0.055, "CH011": 0.035, "CH012": 0.030,
    "CH013": 0.055, "CH014": 0.045, "CH015": 0.030, "CH016": 0.040,
    "CH017": 0.004, "CH018": 0.004,
}
CHANNEL_WEIGHT_APPLY = {
    "CH001": 0.085, "CH002": 0.070, "CH003": 0.235, "CH004": 0.030,
    "CH005": 0.065, "CH006": 0.055, "CH007": 0.008, "CH008": 0.090,
    "CH009": 0.085, "CH010": 0.018, "CH011": 0.014, "CH012": 0.022,
    "CH013": 0.075, "CH014": 0.060, "CH015": 0.055, "CH016": 0.022,
    "CH017": 0.006, "CH018": 0.005,
}

SOURCE_TYPE_BY_CHANNEL = {
    "CH001": "渠道投递", "CH002": "渠道投递", "CH003": "渠道投递",
    "CH004": "渠道投递", "CH005": "渠道投递", "CH006": "HR 主动搜寻",
    "CH007": "HR 主动搜寻", "CH008": "内推", "CH009": "内推",
    "CH010": "猎头推荐", "CH011": "猎头推荐", "CH012": "渠道投递",
    "CH013": "校园招聘", "CH014": "渠道投递", "CH015": "人才库激活",
    "CH016": "HR 主动搜寻", "CH017": "渠道投递", "CH018": "渠道投递",
}

REQ_TYPES = [("新增编制", 0.52), ("替补离职", 0.20), ("替补转岗", 0.06),
             ("校招批量", 0.10), ("实习转正", 0.04), ("项目临时", 0.04),
             ("海外本地招聘", 0.04)]

PRIORITIES = [("P0 紧急", 0.08), ("P1 高", 0.27), ("P2 中", 0.53), ("P3 低", 0.12)]

# 枚举必须**逐字**取自字典 PTL05.reject_reason 的 10 个值，
# 写成"经验不足"而非"经验不匹配"会让按字典过滤的报表漏掉 24% 的行。
REJECT_REASONS = [
    ("经验不匹配", 0.24), ("技能不达标", 0.28), ("薪资不匹配", 0.13),
    ("学历不符", 0.07), ("稳定性存疑", 0.09), ("文化不匹配", 0.11),
    ("岗位已招满", 0.04), ("候选人放弃", 0.04),
]

INTERVIEW_TYPES = ["电话初筛", "视频面试", "现场面试", "笔试", "机试",
                   "群面", "交叉面试", "终面", "HR 面"]

JOB_STATUS = [("在职-看机会", 0.63), ("在职-暂不考虑", 0.16),
              ("离职-可立即到岗", 0.13), ("学生-应届", 0.06),
              ("自由职业", 0.02)]

REFER_RELATIONS = [("前同事", 0.34), ("同学", 0.22), ("朋友", 0.24),
                   ("亲属", 0.05), ("前下属", 0.08), ("技术社群", 0.04),
                   ("其他社交关系", 0.03)]


def _pick_channel(rng, table, grade=None):
    """按渠道权重抽一个渠道；高阶岗位提高猎头权重。"""
    pairs = list(table.items())
    if grade and GRADE_INDEX.get(grade, 4) >= 6:      # P6 以上更依赖猎头
        pairs = [(c, w * (2.6 if c in ("CH010", "CH011") else 1.0))
                 for c, w in pairs]
    return _weighted(rng, pairs)


def build_channels(rng, employees, recruiters):
    """PTL02 渠道维表：一行一个渠道。"""
    rows = []
    for i, (code, name, ctype, level, parent, billing, price, cur, role) in enumerate(CHANNEL_SPEC):
        if level == "一级渠道":
            start = C.FOUNDED + timedelta(days=rng.randint(10, 200))
        else:
            start = C.FOUNDED + timedelta(days=rng.randint(300, 900))
        end = None
        status = "启用"
        r = rng.random()
        if r < 0.06:
            end = C.REF_DATE - timedelta(days=rng.randint(30, 400))
            status = "已终止"
        elif r < 0.16:
            status = "暂停"
        rows.append({
            "channel_code": code,
            "channel_name": name,
            "channel_type": ctype,
            "channel_level": level,
            "parent_channel_code": parent,
            "billing_mode": billing,
            "unit_price": price,
            "currency": cur,
            "applicable_role": role,
            "coop_start_date": start,
            "coop_end_date": end,
            "owner_emp_id": recruiters[i % len(recruiters)]["emp_id"] if recruiters else "",
            "historical_applications": 0,
            "historical_hires": 0,
            "channel_status": status,
        })
    return rows


def _recruiters(employees):
    """招聘部员工：招聘专员/HRBP 里挑，用于简历筛选人、渠道负责人。"""
    out = [e for e in employees
           if e["_org"]["func_tag"] == "hr" and "招聘" in e["_org"]["org_name"]]
    if len(out) < 6:
        out = [e for e in employees if e["_org"]["func_tag"] == "hr"]
    return out


def _hrbps(employees):
    out = [e for e in employees
           if e["_org"]["func_tag"] == "hr" and "HRBP" in e["_org"]["org_name"]]
    return out or [e for e in employees if e["_org"]["func_tag"] == "hr"]


def _pick_hires(employees, rng, n_offers, onboard_rate):
    """挑出"通过招聘系统进来的"入职者。

    真实约束：这批人必须真的在花名册里，且 offer 的入职日 = 花名册入职日。
    因此不是先造数据再找人，而是**先锁定员工、再倒推招聘流程**。
    只取 2022 年之后入职的人（2021 年那 17 个是创始团队，走的是 OFFER 手签流程，
    不在系统里，这类"制度外例外"真实存在，不必强行补齐）。
    """
    pool = [e for e in employees
            if e["hire_date"] >= date(2022, 1, 1) and e["emp_status"] in ("在职", "试用")]
    n_hired = int(n_offers * onboard_rate)
    if not pool:
        return []
    if n_hired >= len(pool):
        return list(pool)
    # 越近的年份越可能仍在招聘系统里，按入职时间加权抽样
    weighted = []
    for e in pool:
        years_ago = (C.REF_DATE - e["hire_date"]).days / 365.25
        weighted.append((e, max(0.25, 1.35 - years_ago * 0.22)))
    picked = []
    total = sum(w for _, w in weighted)
    used = set()
    guard = 0
    while len(picked) < n_hired and guard < n_hired * 40:
        guard += 1
        r = rng.random() * total
        acc = 0.0
        for e, w in weighted:
            acc += w
            if r <= acc:
                if e["emp_id"] not in used:
                    used.add(e["emp_id"])
                    picked.append(e)
                break
    picked.sort(key=lambda e: e["hire_date"])
    return picked


def build_requisitions_and_funnel(ctx):
    """招聘主链路：HC 需求 → 职位发布 → 候选人 → 投递 → 面试 → Offer。

    漏斗守恒关系（硬约束，写完自检）：
        sum(hc_count) >= 入职数
        application.is_hired == 1  →  一定有一条已接受的 offer
        offer.onboard_date  ==  对应员工的 hire_date
        total_interview_rounds >= done_interview_rounds
    这样"招聘周期/单 Hire 成本/各轮转化率"才可计算且不为负。
    """
    rng = ctx["rng"]
    employees = ctx["employees"]
    nodes = ctx["nodes"]
    positions = ctx["positions"]
    node_by_id = {n["org_id"]: n for n in nodes}
    pos_by_id = {p["position_id"]: p for p in positions}
    recs = _recruiters(employees)
    hrbps = _hrbps(employees)

    N_OFFERS = 900
    ONBOARD_RATE = 0.85
    N_CANDIDATES = 6000
    N_APPLICATIONS = 9000
    N_INTERVIEWS = 14000
    N_REQ = 340

    hires = _pick_hires(employees, rng, N_OFFERS, ONBOARD_RATE)

    # ---------- 1. HC 需求 ----------
    # 按"组织 × 职级"把入职者分组，一组就是一个需求单（一个需求可招 1~4 人）
    by_org = defaultdict(list)
    for e in hires:
        by_org[e["org_id"]].append(e)

    # ---------- 1b. 按组织配额分配需求单数（总数 = N_REQ）----------
    # 真实公司的"需求单"是按编制缺口开的，不会一人一单；
    # 招 3 个人的部门可能只开 1 个 HC 需求。用最大余额法把 900 个 hire
    # 摊到 340 个需求单上（平均一单 2.2 人），再按组织内的入职时间切段。
    total_hire = sum(len(v) for v in by_org.values())
    orgs_sorted = sorted(by_org.items(), key=lambda kv: -len(kv[1]))
    quota = {}
    for org_id, emps in orgs_sorted:
        exact = N_REQ * len(emps) / total_hire
        quota[org_id] = max(1, int(exact))
    # 余额法：把误差补到小数部分最大的组织上，直到总额正好 N_REQ
    diff = N_REQ - sum(quota.values())
    if diff > 0:
        for org_id, _ in sorted(orgs_sorted,
                                key=lambda kv: -(N_REQ * len(kv[1]) / total_hire
                                                 - int(N_REQ * len(kv[1]) / total_hire))):
            if diff <= 0:
                break
            quota[org_id] += 1
            diff -= 1
    elif diff < 0:
        for org_id, _ in sorted(orgs_sorted, key=lambda kv: -quota[kv[0]]):
            while diff < 0 and quota[org_id] > 1:
                quota[org_id] -= 1
                diff += 1
            if diff == 0:
                break

    groups = []                                   # [(org_id, [emp, ...])]
    for org_id, emps in by_org.items():
        emps.sort(key=lambda e: e["hire_date"])
        k = min(quota[org_id], len(emps))
        # 平均切段，余数给靠前的组（早期需求人数少、后期批量大，这里取均分即可）
        base_n, extra = divmod(len(emps), k)
        i = 0
        for gi in range(k):
            n = base_n + (1 if gi < extra else 0)
            groups.append((org_id, emps[i:i + n]))
            i += n
    groups.sort(key=lambda g: g[1][0]["hire_date"])

    req_rows = []
    postings = []
    posting_seq = 0
    for ridx, (org_id, emps) in enumerate(groups, 1):
        node = node_by_id[org_id]
        first_hire = emps[0]["hire_date"]
        last_hire = emps[-1]["hire_date"]
        grade = Counter(e["grade_code"] for e in emps).most_common(1)[0][0]
        pos_id = Counter(e["position_id"] for e in emps).most_common(1)[0][0]
        pos = pos_by_id.get(pos_id, {})
        # 需求提出日 = 首个入职日往前推 45~130 天（越高级越久）
        lead_days = rng.randint(45, 95) + (25 if GRADE_INDEX.get(grade, 4) >= 6 else 0)
        request_date = max(C.FOUNDED + timedelta(days=40),
                           first_hire - timedelta(days=lead_days))
        budget_lo, budget_hi = GRADE_BANDS[grade]
        incumbent = [e for e in employees if e["org_id"] == org_id]
        replaced = ""
        rtype = _weighted(rng, REQ_TYPES)
        if rtype == "替补离职":
            replaced = f"E{rng.randint(1, max(1, len(employees))):08d}"
        req_id = f"REQ{ridx:05d}"
        req_rows.append({
            "requisition_id": req_id,
            "requisition_no": f"HC-{request_date.year}-{ridx:04d}",
            "apply_org_id": org_id,
            "position_id": pos_id,
            "position_name": pos.get("position_name", f"{node['org_name']}工程师"),
            "hc_count": len(emps),
            "hired_count": len(emps),
            "in_process_count": 0,
            "grade_range": f"{grade}~{grade}",
            "requisition_type": rtype,
            "apply_emp_id": node.get("owner_emp_id", ""),
            "request_date": request_date,
            "expect_onboard_date": request_date + timedelta(days=60),
            "actual_onboard_date": last_hire,
            "priority": _weighted(rng, PRIORITIES),
            "budget_min": budget_lo,
            "budget_max": budget_hi,
            "budget_currency": "CNY",
            "location_code": node["work_location_code"],
            "jd_version": f"JD-{grade}-V{rng.randint(1, 3)}",
            "replaced_emp_id": replaced,
            "approve_status": "已批准",
            "approve_time": request_date + timedelta(days=rng.randint(1, 6)),
            "requisition_status": "已招满",
            "close_reason": "招满",
            "_org_id": org_id,
            "_grade": grade,
            "_hires": [e["emp_id"] for e in emps],
            "_first_hire": first_hire,
        })

        # ---------- 2. 职位发布：一个需求投 1~3 个渠道 ----------
        n_post = _weighted(rng, [(1, 0.30), (2, 0.46), (3, 0.24)])
        chans = []
        for _ in range(n_post):
            c = _pick_channel(rng, CHANNEL_WEIGHT_HIRE, grade)
            if c not in chans:
                chans.append(c)
        for c in chans:
            posting_seq += 1
            online = request_date + timedelta(days=rng.randint(2, 15))
            offline = online + timedelta(days=rng.randint(35, 100))
            if offline > C.REF_DATE:
                offline = C.REF_DATE
            postings.append({
                "posting_id": f"PST{posting_seq:06d}",
                "requisition_id": req_id,
                "channel_code": c,
                "posting_title": f"{node['org_name']}·{pos.get('position_name', grade)}",
                "job_description": _jdump({
                    "职责": [f"负责{node['org_name']}相关业务研发与交付",
                             "参与技术方案设计与评审"],
                    "要求": [f"{grade} 及以上", "本科及以上学历", "3 年以上相关经验"],
                }),
                "posting_city": node["work_city"],
                "online_time": online,
                "offline_time": offline,
                "last_refresh_time": min(offline, online + timedelta(days=rng.randint(1, 20))),
                "view_count": 0,
                "application_count": 0,
                "valid_application_count": 0,
                "interview_count": 0,
                "hire_count": len(emps),
                "posting_cost": 0,
                "posting_status": "已下线",
                "reject_reason": "",
                "_req": req_id,
                "_chan": c,
                "_hires": len(emps),
            })
    return req_rows, postings, hires, recs, hrbps, groups


def build_candidates(rng, hires, n_total, recs):
    """PTL04 候选人。入职者的候选人档案直接复用其员工主数据——
    同一个人如果姓名、性别、生日、手机号在"候选人表"和"花名册"里对不上，
    招聘到入职的转化分析就彻底失去意义。"""
    rows = []
    recruiters = recs or [{"emp_id": ""}]
    for e in hires:
        deg = e["highest_degree"]
        rows.append({
            "candidate_id": f"CAND{len(rows) + 1:06d}",
            "candidate_name": e["emp_name"],
            "mobile": e["mobile_no"],
            "email": e["work_email"],
            "gender": e["gender"],
            "birth_date": e["birth_date"],
            "highest_degree": deg if deg in ("博士", "硕士", "本科", "大专", "中专") else "其他",
            "graduate_school": e["graduate_school"],
            "work_years": round(e["social_service_months"] / 12.0, 1),
            "current_company": _weighted(rng, [(c, 1.0) for c in PREV_COMPANIES]),
            "current_title": rng.choice(TITLES_BY_FUNC.get(
                e["_org"]["func_tag"], TITLES_BY_FUNC["tech"])),
            "expect_salary": 0,
            "expect_city": e["resident_city"],
            "job_status": "在职-看机会",
            "channel_code": "",
            "resume_url": f"https://resume.{C.DOMAIN}/r/{rng.randint(10**7, 10**8 - 1)}",
            "resume_text": "",
            "skill_tags": "",
            "privacy_consent": 1,
            "consent_time": None,
            "talent_pool_tag": "",
            "owner_recruiter_id": rng.choice(recruiters)["emp_id"],
            "source_type": "",
            "_is_hire": e["emp_id"],
        })

    # 未入职候选人：数量补到 n_total
    need = max(0, n_total - len(rows))
    for _ in range(need):
        gender = "男" if rng.random() < 0.57 else "女"
        degree = _weighted(rng, EDUCATIONS)
        age = rng.randint(22, 45)
        birth = C.REF_DATE - timedelta(days=int(age * 365.25) + rng.randint(0, 364))
        years = max(0.0, age - 22 - rng.uniform(0, 3))
        school = _weighted(rng, [(s[0], SCHOOL_WEIGHT[s[1]]) for s in SCHOOLS])
        func = _weighted(rng, [(f, w) for f, w in (
            ("tech", 0.26), ("algo", 0.07), ("data", 0.05), ("product", 0.08),
            ("design", 0.03), ("qa", 0.04), ("sales", 0.13), ("cs", 0.06),
            ("delivery", 0.05), ("mkt", 0.04), ("growth", 0.03),
            ("content", 0.04), ("review", 0.03), ("hr", 0.03), ("fin", 0.02),
            ("ops" if False else "bizops", 0.02), ("intl", 0.02),
        )])
        name = _name(rng)
        cid = f"CAND{len(rows) + 1:06d}"
        rows.append({
            "candidate_id": cid,
            "candidate_name": name,
            "mobile": _mobile(rng),
            "email": f"cand{rng.randint(1000, 99999)}@{rng.choice(['qq.com', '163.com', 'gmail.com', '126.com', 'outlook.com'])}",
            "gender": gender,
            "birth_date": birth,
            "highest_degree": degree,
            "graduate_school": school,
            "work_years": round(years, 1),
            "current_company": _weighted(rng, [(c, 1.0) for c in PREV_COMPANIES]),
            "current_title": rng.choice(TITLES_BY_FUNC.get(func, TITLES_BY_FUNC["tech"])),
            "expect_salary": 0,
            "expect_city": _weighted(rng, [("北京", 0.44), ("上海", 0.22),
                                           ("深圳", 0.14), ("杭州", 0.10),
                                           ("成都", 0.06), ("香港", 0.04)]),
            "job_status": _weighted(rng, JOB_STATUS),
            "channel_code": "",
            "resume_url": f"https://resume.{C.DOMAIN}/r/{rng.randint(10**7, 10**8 - 1)}",
            "resume_text": "",
            "skill_tags": "",
            "privacy_consent": 1 if rng.random() < 0.94 else 0,
            "consent_time": None,
            "talent_pool_tag": _weighted(rng, [
                ("高潜人才", 0.08), ("待激活", 0.52), ("暂不匹配", 0.28),
                ("黑名单", 0.012), ("已入职他司", 0.108)]),
            "owner_recruiter_id": rng.choice(recruiters)["emp_id"],
            "source_type": "",
            "_is_hire": "",
        })
    return rows


# ============================================================
# 二、薪酬模型：全模块共用的一份"人的钱"
# ============================================================
# 先算一次，后面 Offer、薪资结构快照、调薪、奖金、社保基数都从这里取。
# 各表各自算一遍薪资是这类模拟数据最常见的自相矛盾来源。
def build_salary_map(employees, rng):
    """emp_id -> 薪资包。月度合计严格落在 config.GRADES 该职级带宽内。"""
    out = {}
    for e in employees:
        grade = e["grade_code"]
        lo, hi = GRADE_BANDS.get(grade, (20000, 30000))
        # 档位：多数人集中在 2~3 档，1 档是新人、4 档是超配
        step_w = {1: 0.20, 2: 0.36, 3: 0.29, 4: 0.15}
        if e["emp_status"] == "试用":
            step_w = {1: 0.42, 2: 0.38, 3: 0.16, 4: 0.04}
        step = _weighted(rng, list(step_w.items()))
        s_lo, s_mid, s_hi = _band_of_step(grade, step)
        # 段内位置：贴下限的多（应届/新人），贴上限的少
        pos = _clamp(rng.gauss(0.42, 0.24), 0.02, 0.98)
        total = s_lo + (s_hi - s_lo) * pos
        total = _clamp(total, lo, hi)
        total = round(total / 100.0) * 100.0          # 真实薪酬都取整到百位
        total = _clamp(total, lo, hi)
        # 香港主体按 HKD 计价（汇率 0.92 折算，避免和大陆同数字）
        currency = "HKD" if e["legal_entity_code"] == "LE-HK-004" else "CNY"
        if currency == "HKD":
            total = round(total * 1.09 / 100.0) * 100.0

        base, pos_pay, perf = _split_salary(rng, total)

        # 津贴：一线城市有住房/交通；销售有通讯补贴
        city = e["resident_city"]
        allow = 0.0
        if city in ("北京", "上海", "深圳"):
            allow += rng.choice([0, 0, 800, 1200, 1500])
        elif city == "杭州":
            allow += rng.choice([0, 600, 800])
        if e["_org"]["func_tag"] in ("sales", "channel", "presales"):
            allow += rng.choice([0, 300, 500])
        if rng.random() < 0.18:
            allow += rng.choice([300, 500, 800])
        allow = float(allow)

        tb_months = _weighted(rng, [(1.0, 0.10), (2.0, 0.34), (3.0, 0.40), (4.0, 0.16)])
        if GRADE_INDEX.get(grade, 4) >= 6:
            tb_months = _weighted(rng, [(2.0, 0.18), (3.0, 0.42), (4.0, 0.40)])
        fixed_total = _round2(base + pos_pay + allow)
        annual = _round2(fixed_total * 12 + base * tb_months)
        var_share = (perf + base * tb_months / 12) / max(1.0, total + allow)
        ratio = _weighted(rng, [
            ("90:10", 0.36 if var_share < 0.13 else 0.10),
            ("80:20", 0.34 if var_share < 0.20 else 0.26),
            ("70:30", 0.20 if var_share < 0.28 else 0.32),
            ("60:40", 0.07 if var_share < 0.36 else 0.22),
            ("50:50", 0.03 if var_share < 0.45 else 0.10),
        ])

        out[e["emp_id"]] = {
            "grade": grade,
            "grade_step_code": f"{grade}-{step}",
            "step": step,
            "monthly_total": _round2(total),
            "monthly_base": base,
            "monthly_position": pos_pay,
            "monthly_perf": perf,
            "monthly_allowance": allow,
            "monthly_fixed": fixed_total,
            "annual_cash": annual,
            "target_bonus_months": tb_months,
            "fixed_variable_ratio": ratio,
            "currency": currency,
            "range_penetration": round(_clamp((total - lo) / max(1.0, hi - lo), 0, 1), 3),
            "legal_entity_code": e["legal_entity_code"],
        }
    return out


def build_salary_grades(rng, employees):
    """PTL17 薪级薪档：11 个职级 × 4 档 = 44 行。

    档差按 8%~14% 递增设计，宽带幅度 = (上限-下限)/下限，管理序列带宽更宽
    （因为管理者的绩效浮动本来就大）。
    """
    # 用到了哪些职族：按在职人数反推，避免出现"某职族 0 人却有薪档"
    fam_by_grade = defaultdict(Counter)
    for e in employees:
        fam = C.FUNC_PROFILE.get(e["_org"]["func_tag"], {}).get("family", "JF-TECH")
        fam_name = next((f[1] for f in C.JOB_FAMILIES if f[0] == fam), "技术")
        fam_by_grade[e["grade_code"]][fam_name] += 1

    rows = []
    for grade in GRADE_ORDER:
        lo, hi = GRADE_BANDS[grade]
        width = (hi - lo) / lo
        fam = fam_by_grade.get(grade, Counter({"技术": 1})).most_common(1)[0][0]
        # 职族归一：技术/产品/设计/运营/市场/销售/职能/管理
        fam_norm = {"技术研发": "技术", "算法数据": "技术", "质量保障": "技术",
                    "安全": "技术", "产品": "产品", "设计": "设计",
                    "运营": "运营", "内容": "运营", "内容审核": "运营",
                    "销售": "销售", "客户成功": "运营", "市场": "市场",
                    "人力资源": "职能", "财务": "职能", "法务合规": "职能",
                    "行政": "职能", "项目管理": "职能"}.get(fam, "职能")
        if grade in MANAGER_GRADES:
            fam_norm = "管理"
        span = (hi - lo) / GRADE_STEPS
        for step in range(1, GRADE_STEPS + 1):
            s_lo, s_mid, s_hi = _band_of_step(grade, step)
            rows.append({
                "grade_code": f"{grade}-{step}",
                "job_level_code": grade,
                "grade_step": step,
                "grade_name": f"{GRADE_NAMES[grade]}{['一', '二', '三', '四'][step - 1]}档",
                "band_min": s_lo,
                "band_mid": s_mid,
                "band_max": s_hi,
                "band_width_pct": round(width * 100, 2),
                "step_diff_pct": round(span / s_lo * 100, 2),
                "effective_start_date": C.FOUNDED,
                "effective_end_date": None,
                "job_family": fam_norm,
                "region_code": "中国大陆",
                "currency": "CNY",
                "adjust_month": 4,
                "is_manager_grade": 1 if grade in MANAGER_GRADES else 0,
                "grade_status": "启用",
            })
    return rows


def build_funnel(ctx, req_rows, postings, hires, candidates, salary_map):
    """投递 → 面试 → Offer 三段，严格围绕"入职者"这一个锚点生成。

    真实感的关键：一个人的投递日期 < 一轮轮面试日期 < Offer 发放 < 入职日，
    而且入职日必须等于花名册的 hire_date（差一天，司龄/首月社保/试用期全歪）。
    非入职者则散落在各个阶段上，形成真实的漏斗衰减，而不是"全部走到终面"。
    """
    rng = ctx["rng"]
    employees = ctx["employees"]
    pos_by_id = {p["position_id"]: p for p in ctx["positions"]}
    node_by_id = {n["org_id"]: n for n in ctx["nodes"]}
    recs = _recruiters(employees)

    N_APPLICATIONS = 9000
    N_INTERVIEWS = 14000
    N_OFFERS = 900

    post_by_req = defaultdict(list)
    for p in postings:
        post_by_req[p["_req"]].append(p)
    # 需求 → 该需求招到的员工
    req_hires = {r["requisition_id"]: list(r["_hires"]) for r in req_rows}

    cand_of_hire = {}
    spare = []
    for c in candidates:
        if c["_is_hire"]:
            cand_of_hire[c["_is_hire"]] = c
        else:
            spare.append(c)
    rng.shuffle(spare)
    spare_iter = [iter(spare)]

    emp_by_id = {e["emp_id"]: e for e in employees}
    applications = []
    interviews = []
    app_seq = 0
    itv_seq = 0

    def _rounds_for(grade):
        gi = GRADE_INDEX.get(grade, 4)
        base = 3 if gi <= 3 else (4 if gi <= 5 else 5)
        return base + (1 if rng.random() < 0.12 else 0)

    def _add_interviews(app, n_rounds, final_result):
        """给一条投递铺面试记录，日期严格递增且早于 end_date。"""
        nonlocal itv_seq
        span_lo = app["apply_date"] + timedelta(days=2)
        span_hi = (app["end_date"] or C.REF_DATE) - timedelta(days=1)
        if span_hi <= span_lo:
            span_hi = span_lo + timedelta(days=max(1, n_rounds * 2))
        total = (span_hi - span_lo).days
        for k in range(n_rounds):
            itv_seq += 1
            if n_rounds == 1:
                d = span_lo
            else:
                d = span_lo + timedelta(days=int(total * k / max(1, n_rounds - 1)))
            # 避开周末：顺延到下一个工作日；顺延可能越过 span_hi，故夹到基准日
            while d.weekday() >= 5 and d < span_hi:
                d += timedelta(days=1)
            if d > C.REF_DATE:
                d = C.REF_DATE
            rtype = "电话初筛" if k == 0 else (
                "HR 面" if k == n_rounds - 1 and rng.random() < 0.5 else
                _weighted(rng, [("视频面试", 0.42), ("现场面试", 0.30),
                                ("机试", 0.10), ("交叉面试", 0.10),
                                ("终面", 0.05), ("群面", 0.03)]))
            is_last = (k == n_rounds - 1)
            if is_last and final_result == "fail":
                res = _weighted(rng, [("待定", 0.34), ("不推荐", 0.46),
                                      ("强烈不推荐", 0.14), ("推荐", 0.06)])
            elif is_last:
                res = _weighted(rng, [("强烈推荐", 0.22), ("推荐", 0.62),
                                      ("待定", 0.16)])
            else:
                res = _weighted(rng, [("强烈推荐", 0.20), ("推荐", 0.66),
                                      ("待定", 0.14)])
            skill = _clamp(int(rng.gauss(78, 9)), 40, 100)
            comp = _clamp(int(rng.gauss(76, 10)), 40, 100)
            cult = _clamp(int(rng.gauss(80, 8)), 40, 100)
            overall = round(skill * 0.45 + comp * 0.35 + cult * 0.20, 1)
            if res in ("强烈推荐", "推荐"):
                overall = max(overall, 72.0)
            elif res in ("不推荐", "强烈不推荐"):
                overall = min(overall, 68.0)
            iv = rng.choice(recs) if recs else None
            role = "HR" if k == 0 or rtype == "HR 面" else (
                _weighted(rng, [("直属上级", 0.40), ("隔级主管", 0.16),
                                ("技术专家", 0.24), ("交叉面试官", 0.13),
                                ("部门负责人", 0.06), ("高管", 0.01)]))
            st = (C.FOUNDED + timedelta(days=rng.randint(60, 900)))
            interviews.append({
                "interview_id": f"ITV{itv_seq:06d}",
                "application_id": app["application_id"],
                "candidate_id": app["candidate_id"],
                "round_no": k + 1,
                "interview_type": rtype,
                "interview_date": d,
                "start_time": f"{rng.choice([10, 11, 14, 15, 16, 17]):02d}:{rng.choice(['00', '30'])}",
                "end_time": f"{rng.choice([10, 11, 14, 15, 16, 17]) + 1:02d}:{rng.choice(['00', '30'])}",
                "interviewer_id": iv["emp_id"] if iv else "",
                "interviewer_name": iv["emp_name"] if iv else "",
                "interviewer_role": role,
                "interview_mode": _weighted(rng, [("线上视频", 0.52),
                                                  ("现场", 0.33),
                                                  ("电话", 0.11),
                                                  ("测评平台", 0.04)]),
                "skill_score": skill,
                "competency_score": comp,
                "culture_score": cult,
                "overall_score": overall,
                "interview_result": res,
                "interview_comment": _comment(rng, res, rtype),
                "has_conflict": 1 if rng.random() < 0.012 else 0,
                "feedback_time": d + timedelta(days=rng.randint(0, 2)),
                "is_on_time": 1 if rng.random() < 0.965 else 0,
                "reschedule_count": _weighted(rng, [(0, 0.86), (1, 0.11), (2, 0.03)]),
                "is_no_show": 0,
                "interview_status": "已完成",
                "_app": app["application_id"],
            })

    # ---------- 1. 入职者：全流程走完 ----------
    for e in hires:
        cand = cand_of_hire.get(e["emp_id"])
        if not cand:
            continue
        req = None
        for r in req_rows:
            if e["emp_id"] in r["_hires"]:
                req = r
                break
        if not req:
            continue
        plist = post_by_req.get(req["requisition_id"], [])
        post = plist[0] if plist else None
        chan = post["_chan"] if post else _pick_channel(rng, CHANNEL_WEIGHT_HIRE)
        cand["channel_code"] = chan
        cand["source_type"] = SOURCE_TYPE_BY_CHANNEL.get(chan, "渠道投递")
        cand["talent_pool_tag"] = ""
        pay = salary_map[e["emp_id"]]
        cand["expect_salary"] = _round2(pay["monthly_total"] * rng.uniform(1.04, 1.26))
        rounds = _rounds_for(e["grade_code"])
        total_days = 20 + rounds * rng.randint(4, 7)
        apply_date = e["hire_date"] - timedelta(days=total_days)
        if apply_date < req["request_date"]:
            apply_date = req["request_date"]
        if apply_date >= e["hire_date"]:
            apply_date = e["hire_date"] - timedelta(days=7)

        app_seq += 1
        app_id = f"APP{app_seq:06d}"
        app = {
            "application_id": app_id,
            "candidate_id": cand["candidate_id"],
            "requisition_id": req["requisition_id"],
            "posting_id": post["posting_id"] if post else "",
            "apply_date": apply_date,
            "current_stage": "已入职",
            "pass_resume_screen": 1,
            "resume_screener_id": rng.choice(recs)["emp_id"] if recs else "",
            "total_interview_rounds": rounds,
            "done_interview_rounds": rounds,
            "stage_days": (e["hire_date"] - apply_date).days,
            "reject_stage": "",
            "reject_reason": "",
            "end_date": e["hire_date"],
            "is_hired": 1,
            "onboard_date": e["hire_date"],
            "emp_id": e["emp_id"],
            "is_referral": 1 if chan in ("CH008", "CH009") else 0,
            "is_headhunter": 1 if chan in ("CH010", "CH011") else 0,
            "duplicate_count": 0,
            "flow_status": "已完成",
            "_is_hire": 1,
            "_rounds": rounds,
            "_hire_date": e["hire_date"],
            "_chan": chan,
            "_grade": e["grade_code"],
            "_req": req["requisition_id"],
        }
        applications.append(app)
        _add_interviews(app, rounds, "pass")

    n_hired = len(applications)

    # ---------- 2. 非入职者：按真实漏斗比例分配终点 ----------
    # 简历筛选淘汰 ~31%、面试淘汰 ~52%、Offer 被拒/过期 ~1.6%、
    # 挖到一半还在流程里 ~5.7%、其余为重复投递/放弃
    remain = max(0, N_APPLICATIONS - n_hired)
    n_resume_reject = int(remain * 0.315)
    n_itv_reject = int(remain * 0.520)
    n_offer_reject = max(0, N_OFFERS - n_hired)
    n_drop = int(remain * 0.042)
    n_ongoing = remain - n_resume_reject - n_itv_reject - n_offer_reject - n_drop
    if n_ongoing < 0:
        n_itv_reject += n_ongoing
        n_ongoing = 0

    # 6000 个候选人对应 9000 次投递：必然有人投了多个岗位。
    # 用"轮转复用 + duplicate_count 递增"来表达，而不是凭空造人。
    spare_pool = list(spare)
    reuse_round = [0]

    def _next_cand():
        nonlocal spare_pool
        if not spare_pool:
            return None
        if not spare_iter[0]:
            if reuse_round[0] > 0:
                # 一轮用完：重洗后再发，此时同一候选人第二次出现
                spare_pool = list(spare)
                rng.shuffle(spare_pool)
            spare_iter[0] = iter(spare_pool)
            reuse_round[0] += 1
        try:
            c = next(spare_iter[0])
        except StopIteration:
            spare_iter[0] = None
            return _next_cand()
        c["_dup"] = c.get("_dup", 0) + 1
        return c

    def _base_app(cand, req, post, apply_date):
        nonlocal app_seq
        app_seq += 1
        return {
            "application_id": f"APP{app_seq:06d}",
            "candidate_id": cand["candidate_id"],
            "requisition_id": req["requisition_id"],
            "posting_id": post["posting_id"] if post else "",
            "apply_date": apply_date,
            "current_stage": "",
            "pass_resume_screen": 0,
            "resume_screener_id": rng.choice(recs)["emp_id"] if recs else "",
            "total_interview_rounds": 0,
            "done_interview_rounds": 0,
            "stage_days": 0,
            "reject_stage": "",
            "reject_reason": "",
            "end_date": None,
            "is_hired": 0,
            "onboard_date": None,
            "emp_id": "",
            "is_referral": 0,
            "is_headhunter": 0,
            "duplicate_count": max(0, cand.get("_dup", 1) - 1),
            "flow_status": "已终止",
            "_is_hire": 0,
            "_rounds": 0,
            "_hire_date": None,
            "_chan": post["_chan"] if post else "",
            "_grade": req["_grade"],
            "_req": req["requisition_id"],
        }

    def _req_posting():
        """随机挑一个需求及其发布。"""
        req = rng.choice(req_rows)
        plist = post_by_req.get(req["requisition_id"], [])
        return req, (rng.choice(plist) if plist else None)

    # 2.1 简历筛选淘汰
    for _ in range(n_resume_reject):
        cand = _next_cand()
        if not cand:
            break
        req, post = _req_posting()
        window_lo = max(C.FOUNDED + timedelta(days=30), req["request_date"])
        window_hi = min(C.REF_DATE, req["_first_hire"] + timedelta(days=45))
        if window_hi <= window_lo:
            window_hi = window_lo + timedelta(days=20)
        apply_date = K.rand_date(rng, window_lo, window_hi)
        app = _base_app(cand, req, post, apply_date)
        app["current_stage"] = "已淘汰"
        app["reject_stage"] = "简历筛选"
        app["reject_reason"] = _weighted(rng, REJECT_REASONS)
        app["stage_days"] = rng.randint(1, 5)
        app["end_date"] = min(apply_date + timedelta(days=app["stage_days"]), C.REF_DATE)
        app["_screen_pass"] = 0
        cand["channel_code"] = app["_chan"]
        cand["source_type"] = SOURCE_TYPE_BY_CHANNEL.get(app["_chan"], "渠道投递")
        applications.append(app)

    # 2.2 面试淘汰
    for _ in range(n_itv_reject):
        cand = _next_cand()
        if not cand:
            break
        req, post = _req_posting()
        window_lo = max(C.FOUNDED + timedelta(days=30), req["request_date"])
        window_hi = min(C.REF_DATE - timedelta(days=10),
                        req["_first_hire"] + timedelta(days=45))
        if window_hi <= window_lo:
            window_hi = window_lo + timedelta(days=20)
        apply_date = K.rand_date(rng, window_lo, window_hi)
        app = _base_app(cand, req, post, apply_date)
        n_rounds = _weighted(rng, [(1, 0.22), (2, 0.34), (3, 0.28), (4, 0.14), (5, 0.02)])
        app["pass_resume_screen"] = 1
        app["total_interview_rounds"] = n_rounds
        app["done_interview_rounds"] = n_rounds
        app["_rounds"] = n_rounds
        if rng.random() < 0.30:
            app["total_interview_rounds"] = n_rounds + 1     # 计划了但没走到
        app["current_stage"] = "已淘汰"
        app["reject_stage"] = _weighted(rng, [("HR 初面", 0.18), ("业务面试", 0.50),
                                             ("交叉面试", 0.18), ("终面", 0.14)])
        app["reject_reason"] = _weighted(rng, REJECT_REASONS)
        app["end_date"] = min(apply_date + timedelta(days=n_rounds * rng.randint(3, 7)), C.REF_DATE)
        if app["end_date"] > C.REF_DATE:
            app["end_date"] = C.REF_DATE
        app["stage_days"] = (app["end_date"] - apply_date).days
        cand["channel_code"] = app["_chan"]
        cand["source_type"] = SOURCE_TYPE_BY_CHANNEL.get(app["_chan"], "渠道投递")
        applications.append(app)
        _add_interviews(app, n_rounds, "fail")

    # 2.3 放弃/重复投递（投了但没进流程）
    for _ in range(n_drop):
        cand = _next_cand()
        if not cand:
            break
        req, post = _req_posting()
        window_lo = max(C.FOUNDED + timedelta(days=30), req["request_date"])
        window_hi = min(C.REF_DATE - timedelta(days=3), req["_first_hire"] + timedelta(days=30))
        if window_hi <= window_lo:
            window_hi = window_lo + timedelta(days=10)
        apply_date = K.rand_date(rng, window_lo, window_hi)
        app = _base_app(cand, req, post, apply_date)
        app["current_stage"] = _weighted(rng, [("已放弃", 0.72), ("已入职他司", 0.28)])
        app["reject_stage"] = ""
        app["reject_reason"] = "候选人放弃"
        app["stage_days"] = rng.randint(0, 6)
        app["end_date"] = min(apply_date + timedelta(days=app["stage_days"]), C.REF_DATE)
        cand["channel_code"] = app["_chan"]
        cand["source_type"] = SOURCE_TYPE_BY_CHANNEL.get(app["_chan"], "渠道投递")
        applications.append(app)

    # 2.4 Offer 被拒 / 过期（这部分人走到了最后）
    for _ in range(n_offer_reject):
        cand = _next_cand()
        if not cand:
            break
        req, post = _req_posting()
        window_lo = max(C.FOUNDED + timedelta(days=30), req["request_date"])
        window_hi = min(C.REF_DATE - timedelta(days=20), req["_first_hire"] + timedelta(days=30))
        if window_hi <= window_lo:
            window_hi = window_lo + timedelta(days=15)
        apply_date = K.rand_date(rng, window_lo, window_hi)
        app = _base_app(cand, req, post, apply_date)
        n_rounds = _rounds_for(req["_grade"])
        app["pass_resume_screen"] = 1
        app["total_interview_rounds"] = n_rounds
        app["done_interview_rounds"] = n_rounds
        app["_rounds"] = n_rounds
        app["current_stage"] = "Offer 已发"
        app["end_date"] = min(apply_date + timedelta(days=n_rounds * 5 + rng.randint(3, 9)), C.REF_DATE)
        if app["end_date"] > C.REF_DATE:
            app["end_date"] = C.REF_DATE
        app["stage_days"] = (app["end_date"] - apply_date).days
        app["_offer_rejected"] = 1
        cand["channel_code"] = app["_chan"]
        cand["source_type"] = SOURCE_TYPE_BY_CHANNEL.get(app["_chan"], "渠道投递")
        applications.append(app)
        _add_interviews(app, n_rounds, "pass")

    # 2.5 仍在流程中（截至基准日没走完）
    for _ in range(n_ongoing):
        cand = _next_cand()
        if not cand:
            break
        req, post = _req_posting()
        window_lo = max(C.REF_DATE - timedelta(days=70), req["request_date"],
                        C.FOUNDED + timedelta(days=30))
        apply_date = K.rand_date(rng, window_lo, C.REF_DATE - timedelta(days=3))
        app = _base_app(cand, req, post, apply_date)
        stage = _weighted(rng, [("简历筛选", 0.24), ("HR 初面", 0.22),
                                ("业务面试", 0.34), ("交叉面试", 0.10),
                                ("终面", 0.08), ("Offer 审批", 0.02)])
        app["current_stage"] = stage
        app["pass_resume_screen"] = 0 if stage == "简历筛选" else 1
        app["flow_status"] = "进行中"
        app["end_date"] = None
        done = 0
        if stage != "简历筛选":
            done = _weighted(rng, [(1, 0.55), (2, 0.45)])
            if stage in ("交叉面试", "终面", "Offer 审批"):
                done = max(done, 3)
        app["total_interview_rounds"] = done + rng.randint(0, 2)
        app["done_interview_rounds"] = done
        app["_rounds"] = done
        app["stage_days"] = (C.REF_DATE - apply_date).days
        cand["channel_code"] = app["_chan"]
        cand["source_type"] = SOURCE_TYPE_BY_CHANNEL.get(app["_chan"], "渠道投递")
        applications.append(app)
        if done:
            _add_interviews(app, done, "pass")

    return applications, interviews, post_by_req, cand_of_hire


_COMMENT_PASS = [
    "技术基础扎实，项目经历与岗位匹配度高，对业务理解清晰。",
    "沟通表达顺畅，能把复杂问题讲清楚，追问下也能稳住。",
    "有过完整的大型项目从 0 到 1 经历，节奏感好。",
    "对行业有独立判断，问的问题有深度，不是背题库的。",
    "工程习惯好，代码组织和测试意识都在线。",
    "跨团队协作经验丰富，能主动推动事情落地。",
    "对成本与效率有意识，不是只管技术指标那种。",
    "自我介绍准备充分，岗位动机明确，稳定性可接受。",
]
_COMMENT_FAIL = [
    "项目描述停留在使用层面，问到底层实现就含糊了。",
    "技能与 JD 匹配度一般，主要经验在另一个方向。",
    "沟通略显紧张，追问三次未能说清核心指标。",
    "上一份工作不到一年，跳槽原因解释不足。",
    "薪资预期高出带宽上限较多，暂无法满足。",
    "偏执行，缺少独立负责模块的经验。",
    "对加班与出差安排明确排斥，与岗位要求冲突。",
    "技术深度尚可但广度不足，团队当前更需要多面手。",
]
_COMMENT_HOLD = [
    "整体尚可，但与同批候选人相比不突出，待横向比较。",
    "能力达标，团队近期 HC 有变，暂缓推进。",
    "需要再看一轮交叉面确认架构能力。",
]


def _comment(rng, result, rtype):
    if result in ("强烈推荐", "推荐"):
        return rng.choice(_COMMENT_PASS)
    if result in ("不推荐", "强烈不推荐"):
        return rng.choice(_COMMENT_FAIL)
    return rng.choice(_COMMENT_HOLD)


def build_offers(ctx, applications, salary_map, employees):
    """PTL07 Offer：入职者 + 被拒者 + 少量停在审批的 Offer。

    Offer 上的月薪必须与薪资结构快照的月薪合计一致——两条口径不一致，
    "Offer 接受率 vs 实际入职薪资"的偏差就永远解释不清。
    """
    rng = ctx["rng"]
    emp_by_id = {e["emp_id"]: e for e in employees}
    N_OFFERS = 900

    offers = []
    seq = 0
    for app in applications:
        if not app["is_hired"]:
            continue
        e = emp_by_id[app["emp_id"]]
        pay = salary_map[e["emp_id"]]
        lo, hi = GRADE_BANDS.get(e["grade_code"], (0, 1))
        annual = _round2((pay["monthly_total"] + pay["monthly_allowance"]) * 12
                         + pay["monthly_base"] * pay["target_bonus_months"])
        send = app["_hire_date"] - timedelta(days=rng.randint(4, 11))
        if send < app["apply_date"]:
            send = app["apply_date"] + timedelta(days=3)
        seq += 1
        offers.append({
            "offer_id": f"OFR{seq:05d}",
            "application_id": app["application_id"],
            "candidate_id": app["candidate_id"],
            "offer_version": 1,
            "org_id": e["org_id"],
            "position_id": e["position_id"],
            "grade_code": e["grade_code"],
            "onboard_date": e["hire_date"],
            "monthly_base_salary": pay["monthly_total"],
            "target_bonus": _round2(pay["monthly_base"] * pay["target_bonus_months"]),
            "signing_bonus": float(rng.choice([0, 0, 0, 0, 0, 5000, 10000, 20000])),
            "equity_units": 0,
            "equity_instrument": "无",
            "allowance_total": pay["monthly_allowance"],
            "currency": pay["currency"],
            "annual_cash": annual,
            "offer_send_time": send,
            "reply_deadline": send + timedelta(days=rng.randint(5, 15)),
            "reply_time": send + timedelta(days=rng.randint(1, 6)),
            "reply_result": "已接受",
            "reject_reason": "",
            "non_compete_check": _weighted(rng, [("已核实无冲突", 0.86),
                                                 ("无限制", 0.13),
                                                 ("存在冲突已解决", 0.01)]),
            "bg_check_status": _weighted(rng, [("已通过", 0.94),
                                               ("有瑕疵已确认", 0.06)]),
            "approve_status": "已批准",
            "is_over_budget": 1 if pay["monthly_total"] > hi else 0,
            "exception_approval_no": "" if pay["monthly_total"] <= hi else f"EXC{rng.randint(1000, 9999)}",
            "offer_status": "已入职",
            "_emp": e["emp_id"],
        })

    # 被拒 / 过期 / 审批中的 Offer
    n_reject = max(0, N_OFFERS - len(offers))
    pool = [a for a in applications if not a["is_hired"]]
    rng.shuffle(pool)
    for app in pool[:n_reject]:
        req_grade = app["_grade"]
        lo, hi = GRADE_BANDS.get(req_grade, (20000, 30000))
        step = _weighted(rng, [(1, 0.22), (2, 0.36), (3, 0.28), (4, 0.14)])
        s_lo, s_mid, s_hi = _band_of_step(req_grade, step)
        monthly = round((s_lo + (s_hi - s_lo) * _clamp(rng.gauss(0.45, 0.22), 0.02, 0.98)) / 100.0) * 100.0
        monthly = _clamp(monthly, lo * 0.85, hi)
        base, pp, pf = _split_salary(rng, monthly)
        allow = float(rng.choice([0, 0, 800, 1200, 1500]))
        tb = _weighted(rng, [(2.0, 0.42), (3.0, 0.42), (4.0, 0.16)])
        send = (app["end_date"] or C.REF_DATE) - timedelta(days=rng.randint(1, 6))
        if send < app["apply_date"]:
            send = app["apply_date"] + timedelta(days=3)
        seq += 1
        r = rng.random()
        if r < 0.52:
            reply_result, offer_status = "已拒绝", "已拒绝"
            # 逐字对齐字典 PTL07.reject_reason 的 7 个取值
            reject_reason = _weighted(rng, [("薪资不达预期", 0.42),
                                            ("接受其他 Offer", 0.34),
                                            ("家庭与地点原因", 0.12),
                                            ("公司品牌顾虑", 0.06),
                                            ("流程太慢", 0.06)])
        elif r < 0.82:
            reply_result, offer_status = "已过期", "已过期"
            reject_reason = "流程太慢"
        elif r < 0.94:
            reply_result, offer_status = "已撤回", "已撤回"
            reject_reason = "岗位内容不符"
        else:
            reply_result, offer_status = "待答复", "待审批"
            reject_reason = ""
        offers.append({
            "offer_id": f"OFR{seq:05d}",
            "application_id": app["application_id"],
            "candidate_id": app["candidate_id"],
            "offer_version": 1,
            "org_id": rng.choice(ctx["nodes"])["org_id"],
            "position_id": rng.choice(ctx["positions"])["position_id"],
            "grade_code": req_grade,
            "onboard_date": min(send + timedelta(days=rng.randint(18, 45)),
                                C.REF_DATE),
            "monthly_base_salary": _round2(monthly),
            "target_bonus": _round2(base * tb),
            "signing_bonus": float(rng.choice([0, 0, 0, 0, 5000, 10000])),
            "equity_units": 0,
            "equity_instrument": "无",
            "allowance_total": allow,
            "currency": "CNY",
            "annual_cash": _round2((monthly + allow) * 12 + base * tb),
            "offer_send_time": send,
            "reply_deadline": send + timedelta(days=rng.randint(5, 15)),
            "reply_time": (send + timedelta(days=rng.randint(1, 8)))
                          if reply_result in ("已拒绝", "已接受") else None,
            "reply_result": reply_result,
            "reject_reason": reject_reason,
            "non_compete_check": _weighted(rng, [("已核实无冲突", 0.82),
                                                 ("无限制", 0.17),
                                                 ("存在冲突未解决", 0.01)]),
            "bg_check_status": _weighted(rng, [("已通过", 0.86),
                                               ("进行中", 0.09),
                                               ("未启动", 0.05)]),
            "approve_status": "审批中" if offer_status == "待审批" else "已批准",
            "is_over_budget": 1 if monthly > hi else 0,
            "exception_approval_no": "" if monthly <= hi else f"EXC{rng.randint(1000, 9999)}",
            "offer_status": offer_status,
            "_emp": "",
        })
    return offers


def _fill_posting_stats(postings, applications, interviews):
    """把投递/面试回填到职位发布上。

    发布表的 application_count / interview_count 不是独立随机的数字，
    必须是真实投递条数与面试条数据聚合——否则"渠道转化率"这张报表对不上。
    """
    app_by_posting = defaultdict(list)
    for a in applications:
        if a["posting_id"]:
            app_by_posting[a["posting_id"]].append(a)
    itv_by_app = Counter(i["application_id"] for i in interviews)
    for p in postings:
        apps = app_by_posting.get(p["posting_id"], [])
        p["application_count"] = len(apps)
        p["valid_application_count"] = sum(1 for a in apps if a["pass_resume_screen"])
        p["interview_count"] = sum(itv_by_app.get(a["application_id"], 0) for a in apps)
        p["hire_count"] = sum(1 for a in apps if a["is_hired"])
        p["view_count"] = int(len(apps) * rng_uniform(p["posting_id"], 8.5, 22.0))
        p["posting_cost"] = round(_channel_cost(p["channel_code"], p["_req"], len(apps)), 2)


def rng_uniform(key, lo, hi):
    """由字符串键派生一个稳定的伪随机数（不用 rng，打乱顺序也不会变）。"""
    h = 0
    for ch in key:
        h = (h * 131 + ord(ch)) & 0xFFFFFFFF
    return lo + (h % 10000) / 10000.0 * (hi - lo)


def _channel_cost(channel_code, req_id, n_apps):
    """按渠道计费模式估算一笔发布成本（元）。

    CHANNEL_SPEC 结构：(编码, 名称, 类型, 层级, 父渠道, 计费模式, 单价, 币种, 适用岗位)
    —— 单价在 [6]，不在 [4]；[4] 是父渠道编码。
    """
    spec = next((c for c in CHANNEL_SPEC if c[0] == channel_code), None)
    if not spec:
        return 0.0
    mode = spec[5]
    unit = spec[6]
    if mode == "免费" or not unit:
        return 0.0
    if mode == "按职位发布套餐":
        return float(unit)
    if mode == "按下载简历数":
        return float(unit) * max(1, int(n_apps * 0.18))
    if mode == "按点击 CPC":
        return 0.85 * max(1, int(n_apps * 9))
    if mode == "按成功入职年薪比例":
        return float(unit) * 380000 * 0.02           # 单职位摊薄后的猎头费
    if mode == "按入职人头固定费":
        return float(unit) * max(1, int(n_apps * 0.02))
    return float(unit)


def build_referrals(ctx, applications, candidates, employees):
    """PTL08 内推：投递里 is_referral=1 的那些才生成内推单。

    内推的单据必须和投递一一对应（同一 candidate + requisition 不能重复计数），
    否则"内推占比"会因为一条投递两条内推单而被放大。
    """
    rng = ctx["rng"]
    emp_by_id = {e["emp_id"]: e for e in employees}
    cand_by_id = {c["candidate_id"]: c for c in candidates}
    pool = [e for e in employees if e["hire_date"] <= C.REF_DATE - timedelta(days=200)]
    rows = []
    seq = 0
    for app in applications:
        if not app["is_referral"]:
            continue
        cand = cand_by_id.get(app["candidate_id"])
        if not cand:
            continue
        referrer = rng.choice(pool)
        if referrer["emp_id"] == app.get("emp_id"):
            continue
        # 内推奖金标准按职级：P6+ 更高
        req_grade = app["_grade"]
        std = _weighted(rng, [(2000.0, 0.30), (3000.0, 0.34), (5000.0, 0.24),
                              (8000.0, 0.09), (10000.0, 0.03)])
        if GRADE_INDEX.get(req_grade, 4) >= 6:
            std *= 2
        cond = _weighted(rng, [("分两笔（入职+过保）", 0.52),
                               ("过保即发", 0.24),
                               ("候选人入职即发", 0.18),
                               ("按季度统一发", 0.06)])
        seq += 1
        hired = bool(app["is_hired"])
        passed = hired and rng.random() < 0.94
        if hired:
            if cond == "分两笔（入职+过保）":
                paid = std if passed else std * 0.5
                bstatus = "已发放" if passed else "部分发放"
            else:
                paid = std if passed else 0.0
                bstatus = "已发放" if passed else "待发放"
            result = "已入职"
        else:
            paid = 0.0
            bstatus = "不适用"
            result = _weighted(rng, [("简历不合适", 0.38), ("面试未通过", 0.52),
                                     ("已发 Offer 未入职", 0.10)])
        pay_time = None
        if paid > 0:
            base_d = app["end_date"] or C.REF_DATE
            pay_time = min(C.REF_DATE, base_d + timedelta(days=rng.randint(20, 120)))
        rows.append({
            "referral_id": f"REF{seq:06d}",
            "referrer_emp_id": referrer["emp_id"],
            "candidate_id": cand["candidate_id"],
            "application_id": app["application_id"],
            "requisition_id": app["requisition_id"],
            "relation_type": _weighted(rng, REFER_RELATIONS),
            "referral_time": app["apply_date"] - timedelta(days=rng.randint(0, 6)),
            "is_duplicate": 0,
            "bonus_standard": std,
            "bonus_condition": cond,
            "bonus_status": bstatus,
            "bonus_paid": _round2(paid),
            "pay_time": pay_time,
            "is_pass_probation": 1 if passed else 0,
            "referral_result": result,
            "has_conflict": 1 if rng.random() < 0.006 else 0,
        })
    return rows


def build_recruit_fees(ctx, req_rows, postings, applications, hires):
    """PTL09 招聘费用：渠道费按计费方式拆，猎头费按成功入职年薪比例。

    费用必须能追到"这笔钱为哪个需求花的"，所以 requisition_id 是所有费用的必填项；
    猎头费额外挂 candidate_id（按人结算）。
    """
    rng = ctx["rng"]
    node_by_id = {n["org_id"]: n for n in ctx["nodes"]}
    req_by_id = {r["requisition_id"]: r for r in req_rows}
    chan_spec = {c[0]: c for c in CHANNEL_SPEC}
    rows = []
    seq = 0

    def _add(req, chan, fee_type, amount, d, basis, cand="", vendor="", n_hire=0, guarantee=None):
        nonlocal seq
        seq += 1
        # 费用发生日不能穿越到基准日之后
        d = min(d, C.REF_DATE) if d else d
        req_row = req_by_id.get(req, {})
        node = node_by_id.get(req_row.get("_org_id", ""), {})
        rows.append({
            "recruit_fee_id": f"RF{seq:06d}",
            "requisition_id": req,
            "channel_code": chan,
            "candidate_id": cand,
            "fee_type": fee_type,
            "fee_date": d,
            "fee_amount": _round2(amount),
            "currency": "CNY",
            "billing_basis": basis,
            "legal_entity_code": node.get("legal_entity_code", "LE-BJ-001"),
            "cost_center_code": node.get("cost_center_code", ""),
            "vendor_code": vendor,
            "settle_status": _weighted(rng, [("已付款", 0.72), ("已挂账", 0.15),
                                             ("待结算", 0.09), ("已冲销", 0.03),
                                             ("争议中", 0.01)]),
            "invoice_status": _weighted(rng, [("已开票", 0.74), ("无需发票", 0.16),
                                              ("待开票", 0.09), ("发票异常", 0.01)]),
            "hired_count": n_hire,
            "guarantee_end_date": guarantee,
        })

    # 1. 渠道发布费 / 会员费 / 简历下载费
    for p in postings:
        spec = chan_spec.get(p["channel_code"])
        if not spec:
            continue
        mode = spec[5]
        if mode == "免费":
            continue
        req = p["requisition_id"]
        d = p["online_time"]
        if mode == "按职位发布套餐":
            _add(req, p["channel_code"], "职位发布费", spec[6], d,
                 f"{mode}：{spec[1]} 单职位 30 天", vendor=f"V-{p['channel_code']}",
                 n_hire=p["hire_count"])
        elif mode == "按下载简历数":
            n = max(1, int(p["valid_application_count"] * 0.22))
            _add(req, p["channel_code"], "简历下载费", spec[6] * n, d,
                 f"{mode}：{n} 份 × {spec[6]} 元/份",
                 vendor=f"V-{p['channel_code']}", n_hire=p["hire_count"])
        elif mode == "按点击 CPC":
            clicks = int(p["view_count"] * 0.06)
            _add(req, p["channel_code"], "渠道会员费", 0.85 * clicks, d,
                 f"{mode}：{clicks} 次点击 × 0.85 元", vendor=f"V-{p['channel_code']}")
        elif mode == "按成功入职年薪比例":
            pass                                  # 猎头费下面按人算

    # 2. 猎头费：按成功入职者的年化现金 × 费率
    emp_by_id = {e["emp_id"]: e for e in hires}
    for app in applications:
        if not app["is_hired"] or not app["is_headhunter"]:
            continue
        e = emp_by_id.get(app["emp_id"])
        if not e:
            continue
        req = req_by_id.get(app["requisition_id"], {})
        lo, hi = GRADE_BANDS.get(e["grade_code"], (20000, 30000))
        est_annual = (lo + hi) / 2 * 12 * 1.15
        rate = 0.20 if GRADE_INDEX.get(e["grade_code"], 4) >= 6 else 0.25
        amount = est_annual * rate
        vendor = "V-CH010" if app["_chan"] == "CH010" else "V-CH011"
        _add(app["requisition_id"], app["_chan"], "猎头费", amount,
             app["_hire_date"] + timedelta(days=rng.randint(5, 30)),
             f"按成功入职年薪比例：年化 {est_annual:,.0f} × {rate:.0%}",
             cand=app["candidate_id"], vendor=vendor, n_hire=1,
             guarantee=app["_hire_date"] + timedelta(days=90))

    # 3. 其他零散费用：背调、体检、校招活动、雇主品牌
    for req in req_rows:
        r = rng.random()
        d = req["request_date"] + timedelta(days=rng.randint(5, 50))
        if d > C.REF_DATE:
            continue
        n = req["hc_count"]
        if r < 0.45:
            _add(req["requisition_id"], "", "背景调查费", 280.0 * n, d,
                 f"{n} 人 × 280 元/人", vendor="V-BG-01")
        if r > 0.72:
            _add(req["requisition_id"], "", "入职体检费", 260.0 * n, d,
                 f"{n} 人 × 260 元/人", vendor="V-MED-01")
    # 校招季与雇主品牌按年一笔
    for y in (2022, 2023, 2024, 2025, 2026):
        d = date(y, 9 if y < 2026 else 3, 15)
        if d > C.REF_DATE:
            continue
        _add("REQ00001", "CH013", "校招活动费", float(rng.randint(180, 620)) * 1000,
             d, "校园宣讲会 6 场 + 双选会 4 场，按场次包干", vendor="V-CAMP-01")
        if y <= 2025:
            _add("REQ00001", "CH014", "雇主品牌宣传费",
                 float(rng.randint(80, 260)) * 1000, date(y, 6, 20),
                 "年度雇主品牌内容投放（公众号/视频号/脉脉）", vendor="V-BRAND-01")
    rows.sort(key=lambda x: (x["fee_date"], x["recruit_fee_id"]))
    for i, r in enumerate(rows, 1):
        r["recruit_fee_id"] = f"RF{i:06d}"
    return rows


# ============================================================
# 三、绩效：先定分布，再倒推分数
# ============================================================
# 真实公司的绩效不是"打分后排序"，而是"先定各档名额，再校准，最后倒推分数"。
# 所以顺序必须是：周期 → 目标 → 预算好档位 → 分数服从档位 → 校准会 → 申诉。
PERF_CYCLES = [
    # (cycle_code, 名称, 类型, 起, 止, 状态, 权重 360)
    ("PC2023", "2023 年度绩效", "年度", date(2023, 1, 1), date(2023, 12, 31), "已归档", 0.0),
    ("PC2024", "2024 年度绩效", "年度", date(2024, 1, 1), date(2024, 12, 31), "已归档", 0.0),
    ("PC2025", "2025 年度绩效", "年度", date(2025, 1, 1), date(2025, 12, 31), "已归档", 0.20),
    ("PC2026H1", "2026 上半年绩效", "半年度", date(2026, 1, 1), date(2026, 6, 30), "已公示", 0.20),
]

GRADE_SCHEME = "S/A/B/C 四档；S 不超过 10%，C 不低于 5%，A 约 55%，B 约 30%"

GOAL_TEMPLATES = {
    "业务结果指标": [
        ("负责业务线 GMV 达成", "万元", (0.9, 1.25)),
        ("核心产品月活跃用户增长", "万人", (0.85, 1.3)),
        ("付费转化率提升", "pp", (0.7, 1.6)),
        ("年度营收目标完成率", "%", (0.85, 1.2)),
        ("客户续费率维持", "%", (0.92, 1.08)),
    ],
    "项目交付": [
        ("重点项目按期上线", "个", (0.8, 1.2)),
        ("交付验收一次通过率", "%", (0.9, 1.1)),
        ("线上故障 MTTR 压降", "分钟", (0.6, 1.1)),
        ("需求交付周期缩短", "%", (0.7, 1.15)),
    ],
    "技术攻关": [
        ("核心链路 P99 时延压降", "ms", (0.55, 1.0)),
        ("系统可用性达成", "%", (0.99, 1.0)),
        ("关键技术专利/论文产出", "篇", (0.5, 1.5)),
        ("模型推理成本下降", "%", (0.6, 1.1)),
    ],
    "团队管理": [
        ("团队关键岗位到位率", "%", (0.85, 1.05)),
        ("团队主动离职率控制", "%", (0.7, 1.05)),
        ("团队绩效达标率", "%", (0.9, 1.1)),
        ("下属晋升/发展人数", "人", (0.5, 1.8)),
    ],
    "组织建设": [
        ("流程规范落地覆盖率", "%", (0.85, 1.05)),
        ("知识库文档沉淀", "篇", (0.6, 1.6)),
        ("跨部门协作满意度", "分", (0.9, 1.1)),
    ],
    "个人成长": [
        ("专业认证取得", "项", (0.5, 1.5)),
        ("内部技术分享", "场", (0.5, 2.0)),
        ("带教新人独立上手", "人", (0.5, 1.5)),
    ],
    "流程改进": [
        ("流程自动化覆盖率提升", "pp", (0.6, 1.5)),
        ("人工工时节省", "人天", (0.6, 1.6)),
        ("返工率下降", "%", (0.6, 1.2)),
    ],
}


def build_perf_cycles(rng):
    """PTL10 绩效周期：只跑 2023/2024/2025 三个完整年度 + 2026 上半年。

    公司 2021 年中成立，2022 年还在搭班子，做全员绩效没有意义；
    这是真实创业公司的节奏，也是为什么第一年不做强制分布。
    """
    rows = []
    for code, name, ctype, start, end, status, w360 in PERF_CYCLES:
        half = ctype == "半年度"
        rows.append({
            "cycle_code": code,
            "cycle_name": name,
            "cycle_type": ctype,
            "period_start": start,
            "period_end": end,
            "goal_set_deadline": start + timedelta(days=25 if half else 35),
            "self_review_deadline": end + timedelta(days=8),
            "manager_review_deadline": end + timedelta(days=15),
            "calibration_date": end + timedelta(days=22),
            "publish_date": end + timedelta(days=30),
            "appeal_deadline": end + timedelta(days=40),
            "grade_scheme": GRADE_SCHEME,
            "distribution_rule": _jdump({"S": 0.10, "A": 0.55, "B": 0.30, "C": 0.05}),
            "is_forced_distribution": 1,
            "coefficient_map": _jdump(PERF_COEF),
            "include_360": 1 if w360 > 0 else 0,
            "weight_360": w360,
            "scope_rule": "全体员工（含试用期）；入职不满 3 个月者只做试岗评估，不计入强制分布",
            "cycle_status": status,
        })
    return rows


def _is_mgr(e):
    """判断是否管理岗。

    在职员工的字典里有 _is_leader，但从 PPL01 还原出来的已离职员工没有这个键，
    只能靠职级兜底——否则同一批人在"在职"和"离职"两种来源下会被判成两类人，
    管理者的 S 档倾斜就时有时无。
    """
    if e.get("_is_leader") is not None:
        return bool(e.get("_is_leader"))
    return str(e.get("grade_code") or "") in MANAGER_GRADES


def _perf_eligible(ctx):
    """某周期谁参与考核：**当期在职**全员，含后来已离职的人。

    口径必须和审计的分母完全一致，否则覆盖率和业务口径永远对不上：
      当期在职 = 入职日 <= 周期末 且 （未离职 或 离职日 >= 周期初）

    这里踩过两个坑，都记下来：
    1. 只喂 ctx["employees"]（在职 3000 人）会漏掉 1500 名已离职员工。
       PC2023 按在职口径只有 891 人，实际当期在职 1295 人——越早的周期
       缺得越多，历史绩效报表会随人离职而缩水。
    2. 原来按「周期开始 90 天前就入职」过滤（cut = start + 90d），
       把周期中途入职的人全排除了。PC2026H1 因此只出 2150/3017。

    关于「入职不满 3 个月只做试岗评估、不计入强制分布」（PTL10.scope_rule）：
    试用期员工仍然**有**绩效记录（试岗评估也是结论），只是不占部门强制分布
    名额。本实现把名额切在「当期在职全员」上，保证 S/A/B/C 精确等于
    10/55/30/5；部门级名额是否扣除试用期，由校准会自己处理，
    不影响表里的档位总数。两者不可同时满足时保比例，理由见 BUILD_LOG。
    """
    idx = _emp_index(ctx)
    out = {}
    for code, _, _, start, end, _, _ in PERF_CYCLES:
        picked = []
        for e in idx.values():
            hire = _as_date(e.get("hire_date"))
            term = _as_date(e.get("termination_date"))
            if not hire or hire > end:
                continue
            if term and term < start:
                continue
            picked.append(e)
        picked.sort(key=lambda x: x["emp_id"])
        out[code] = picked
    return out


def _assign_grades(rng, emps):
    """给一批人分档：先算名额，再按"能力分"从高到低切。

    名额算法：S/C 是硬比例，A 拿剩下的 55/85，B 兜底。
    切分不看随机数，看人——高绩效者拿到 S 有可解释的理由（工龄、职级、
    是否管理者），这样下游的"高绩效占比 vs 晋升率"才有相关性而不是噪音。
    """
    n = len(emps)
    if n == 0:
        return {}
    n_s = max(1, round(n * PERF_DIST["S"])) if n >= 10 else (1 if n >= 4 else 0)
    n_c = max(1, round(n * PERF_DIST["C"])) if n >= 10 else (1 if n >= 4 else 0)
    if n_s + n_c >= n:
        n_s = max(0, n // 6)
        n_c = max(0, n // 8)
    n_a = round((n - n_s - n_c) * (0.55 / 0.85))
    n_b = n - n_s - n_c - n_a

    # 能力分：职级高 + 司龄长 + 少量随机
    # 注意：这里的人和 PPL01 的行混在一起，hire_date 可能是 date 也可能是字符串，
    # 必须过 _as_date；_is_leader 只有在职员工字典才有，已离职员工靠职级兜底。
    scored = []
    for e in emps:
        gi = GRADE_INDEX.get(e.get("grade_code"), 4)
        hire = _as_date(e.get("hire_date")) or C.FOUNDED
        tenure = K.months_between(hire, C.REF_DATE)
        s = gi * 1.0 + min(tenure, 60) * 0.035 + rng.gauss(0, 1.45)
        if _is_mgr(e):
            s += 0.5
        scored.append((s, e["emp_id"]))
    scored.sort(reverse=True)

    out = {}
    idx = 0
    for g, cnt in (("S", n_s), ("A", n_a), ("B", n_b), ("C", n_c)):
        for _ in range(cnt):
            if idx >= len(scored):
                break
            out[scored[idx][1]] = g
            idx += 1
    while idx < len(scored):                       # 兜底
        out[scored[idx][1]] = "B"
        idx += 1
    return out


def build_perf_goals(ctx, cycles, eligible):
    """PTL11 绩效目标：每人每周期 3~5 条，权重合计 100。

    权重必须精确合计 100——这是绩效系统最常见的脏数据来源，
    所以要显式分配（先按模板给权重，最后一条用 100-其余 减出来）。
    """
    rng = ctx["rng"]
    rows = []
    seq = 0
    for cyc in cycles:
        code = cyc["cycle_code"]
        emps = eligible[code]
        half = cyc["cycle_type"] == "半年度"
        for e in emps:
            n = _weighted(rng, [(3, 0.34), (4, 0.46), (5, 0.20)])
            func = e["_org"]["func_tag"]
            is_mgr = e.get("_is_leader") or e["grade_code"] in MANAGER_GRADES
            pool = ["业务结果指标", "项目交付", "流程改进", "个人成长"]
            weights = [0.34, 0.28, 0.20, 0.18]
            if is_mgr:
                pool = ["业务结果指标", "团队管理", "组织建设", "项目交付"]
                weights = [0.36, 0.28, 0.20, 0.16]
            elif func in ("algo", "tech", "data", "sre", "sec"):
                pool = ["技术攻关", "项目交付", "业务结果指标", "个人成长"]
                weights = [0.34, 0.30, 0.20, 0.16]
            elif func in ("sales", "channel", "presales"):
                pool = ["业务结果指标", "项目交付", "流程改进", "个人成长"]
                weights = [0.50, 0.22, 0.14, 0.14]
            types = []
            for _ in range(n):
                types.append(rng.choices(pool, weights=weights[:len(pool)])[0])
            # 权重：3~5 条，按 45/30/15/10 之类切，最后一条减出来
            if n == 3:
                cuts = [45, 30]
            elif n == 4:
                cuts = [40, 30, 18]
            else:
                cuts = [35, 25, 20, 12]
            cuts = [c + rng.choice([-5, 0, 0, 5]) for c in cuts]
            cuts = [max(5, c) for c in cuts]
            if sum(cuts) > 95:
                cuts = cuts[:len(cuts)]
                while sum(cuts) > 92:
                    cuts = [max(5, c - 2) for c in cuts]
            w_list = cuts + [100 - sum(cuts)]
            if w_list[-1] < 5:                        # 尾项太小，挪 5 个点进去
                w_list[-1] = 5
                w_list[-2] = max(5, w_list[-2] - (5 - w_list[-1]))

            set_d = cyc["period_start"] + timedelta(days=rng.randint(3, 22))
            confirm_d = set_d + timedelta(days=rng.randint(2, 12))
            for k, gtype in enumerate(types):
                seq += 1
                tmpl = GOAL_TEMPLATES[gtype]
                gname, unit, ratio_rng = rng.choice(tmpl)
                target = _round2(rng.uniform(60, 400) if unit in ("万元", "人天", "万人")
                                 else rng.uniform(1, 100))
                if unit == "分":
                    target = 90.0
                feat = rng.uniform(*ratio_rng)
                actual = _round2(target * feat)
                ach = round(actual / target * 100, 1) if target else 0.0
                mgr_score = _clamp(int(round(60 + min(ach, 140) * 0.30 + rng.gauss(0, 5))), 40, 100)
                done = cyc["cycle_status"] in ("已归档", "已公示")
                rows.append({
                    "perf_goal_id": f"PG{seq:06d}",
                    "emp_id": e["emp_id"],
                    "cycle_code": code,
                    "org_id": e["org_id"],
                    "goal_type": gtype,
                    "goal_name": gname,
                    "goal_desc": f"{gname}，考核口径：{unit}，数据源自业务系统月报",
                    "weight_pct": w_list[k],
                    "target_value": target,
                    "target_unit": unit,
                    "actual_value": actual if done else None,
                    "achievement_rate": (round(ach, 2) if done else None),
                    "goal_score": mgr_score if done else None,
                    "manager_score": mgr_score if done else None,
                    "align_to_goal_id": "",
                    "align_type": _weighted(rng, [("承接上级", 0.52), ("自主设定", 0.30),
                                                  ("支撑同级", 0.12), ("合规必要", 0.06)]),
                    "goal_source": _weighted(rng, [("OKR 拆解", 0.46), ("员工自拟", 0.24),
                                                   ("上级指派", 0.18), ("项目立项", 0.09),
                                                   ("合规要求", 0.03)]),
                    "set_time": set_d,
                    "confirm_time": confirm_d,
                    "is_adjusted": 1 if rng.random() < 0.07 else 0,
                    "adjust_reason": "目标季度调整" if rng.random() < 0.07 else "",
                    "goal_status": "已完成" if done else "进行中",
                })
    return rows


def build_perf_reviews(ctx, cycles, eligible, grades_by_cycle, salary_map):
    """PTL12 绩效结果：一人一周期一条。

    分数从档位倒推：S 的人均分 92~98，C 的人 55~68，这样"等级"和"分数"
    不打架。final_score 由 自评/上级/隔级/360 加权，权重和周期表的 weight_360 一致。
    """
    rng = ctx["rng"]
    rows = []
    seq = 0
    for cyc in cycles:
        code = cyc["cycle_code"]
        w360 = cyc["weight_360"]
        gmap = grades_by_cycle.get(code, {})
        # 部门内排名需要按 org 分组
        by_org = defaultdict(list)
        for e in eligible[code]:
            by_org[e["org_id"]].append(e["emp_id"])
        rank_of = {}
        for org_id, ids in by_org.items():
            gs = sorted(ids, key=lambda x: (-PERF_COEF.get(gmap.get(x, "B"), 1.0), x))
            for i, emp_id in enumerate(gs, 1):
                rank_of[emp_id] = (i, len(gs))

        for e in eligible[code]:
            g = gmap.get(e["emp_id"], "B")
            seq += 1
            if g == "S":
                self_s = _clamp(int(rng.gauss(94, 3)), 82, 100)
                mgr_s = _clamp(int(rng.gauss(93, 3)), 84, 100)
                skip_s = _clamp(int(rng.gauss(92, 4)), 82, 100)
            elif g == "A":
                self_s = _clamp(int(rng.gauss(86, 5)), 72, 98)
                mgr_s = _clamp(int(rng.gauss(85, 4)), 74, 96)
                skip_s = _clamp(int(rng.gauss(84, 5)), 72, 96)
            elif g == "B":
                self_s = _clamp(int(rng.gauss(78, 6)), 62, 92)
                mgr_s = _clamp(int(rng.gauss(76, 5)), 60, 90)
                skip_s = _clamp(int(rng.gauss(76, 6)), 60, 90)
            else:
                self_s = _clamp(int(rng.gauss(68, 7)), 45, 82)
                mgr_s = _clamp(int(rng.gauss(62, 6)), 42, 78)
                skip_s = _clamp(int(rng.gauss(63, 7)), 42, 80)
            s360 = _clamp(int(rng.gauss(mgr_s + 1, 6)), 40, 100) if w360 else 0
            if w360:
                final = round(self_s * 0.15 + mgr_s * 0.45 + skip_s * 0.20 + s360 * w360, 1)
                final = round(final / (0.80 + w360), 1)
            else:
                final = round(self_s * 0.20 + mgr_s * 0.55 + skip_s * 0.25, 1)

            done_cycle = cyc["cycle_status"] in ("已归档", "已公示")
            rank_no, rank_total = rank_of.get(e["emp_id"], (1, 1))
            pct = rank_no / max(1, rank_total)
            tier = "前 20%" if pct <= 0.20 else ("中 70%" if pct <= 0.90 else "后 10%")
            is_mgr = _is_mgr(e)
            # 绩效评语按档位写，不是模板填空
            if g == "S":
                comment = "全年关键目标超额完成，跨团队推动两个重点项目落地，超出预期。"
                key_acc = "主导核心链路重构，P99 时延下降 38%；带教 2 名新人独立负责模块。"
                impr = "可进一步在技术选型上做前瞻布局。"
            elif g == "A":
                comment = "各项目标按期达成，交付质量稳定，协作评价好。"
                key_acc = "完成年度目标并支持相邻团队 3 次紧急需求。"
                impr = "复杂问题的拆解还可以更早介入，减少返工。"
            elif g == "B":
                comment = "基本达成岗位要求，个别指标受外部因素影响未达预期。"
                key_acc = "完成日常交付任务，无重大线上事故。"
                impr = "需要提升目标感，主动发现问题的意识不足。"
            else:
                comment = "关键目标未达成，能力与当前岗位要求存在差距。"
                key_acc = "完成部分既定任务，进度落后于计划。"
                impr = "需在下一周期制定明确改进计划，必要时进入 PIP。"
            rows.append({
                "perf_review_id": f"PR{seq:06d}",
                "emp_id": e["emp_id"],
                "cycle_code": code,
                "org_id": e["org_id"],
                "grade_code": e["grade_code"],
                "review_mode": _weighted(rng, [("目标达成制", 0.44), ("OKR", 0.30),
                                               ("360 综合评价", 0.12), ("项目制", 0.09),
                                               ("述职答辩", 0.03), ("简易考核", 0.02)]),
                "self_score": self_s,
                "manager_score": mgr_s,
                "skip_level_score": skip_s,
                "score_360": s360,
                "final_score": final,
                "raw_grade": g,
                "final_grade": g,
                "perf_coefficient": PERF_COEF[g],
                "is_calibrated": 1 if rng.random() < 0.86 else 0,
                "dept_rank_no": rank_no,
                "dept_rank_total": rank_total,
                "distribution_tier": tier,
                "manager_id": e["direct_manager_id"],
                "emp_confirm_status": ("已确认" if rng.random() < 0.94 else
                                       ("未确认" if rng.random() < 0.5 else "已申诉")),
                "confirm_time": (cyc["publish_date"] + timedelta(days=rng.randint(1, 10)))
                                if done_cycle else None,
                "perf_comment": comment,
                "key_achievement": key_acc,
                "improvement_item": impr,
                "is_promo_candidate": 1 if (g in ("S", "A") and is_mgr is False
                                            and rng.random() < 0.16) else 0,
                "result_status": "已归档" if cyc["cycle_status"] == "已归档" else
                                 ("已公示" if done_cycle else "待校准"),
            })
    return rows


_FEEDBACK_STRENGTH = [
    "目标感强，遇到阻塞会主动拉齐相关方，推进力足。",
    "技术判断准确，方案评审时能指出别人忽略的边界情况。",
    "对细节要求高，交付物几乎不需要返工。",
    "愿意承担脏活累活，团队里的稳定器。",
    "沟通透明，信息同步及时，协作成本低。",
    "学习速度快，新领域两周就能给出可用的结论。",
    "带人有耐心，愿意花时间给新人讲清背景。",
    "在资源紧张时能自己顶上去，不推诿。",
]
_FEEDBACK_IMPROVE = [
    "跨部门推进时略显强硬，建议多给对方留缓冲。",
    "技术方案偏保守，可以更早考虑长期演进成本。",
    "并行处理多条线时优先级排序不够清晰。",
    "对外沟通材料偏技术化，业务方不易理解。",
    "遇到不确定的事容易自己扛，应更早寻求协作。",
    "会议中发言偏少，判断没有充分表达出来。",
    "对下属的反馈偏少，建议固定双周一对一。",
    "项目风险预警偏晚，建议在里程碑前设检查点。",
]


def build_feedback_360(ctx, cycles, eligible, review_of):
    """PTL13 360 评价：只有 include_360 的周期才生成。

    评价人关系必须真实：直属上级一定有、平级同事 3~5 个、下级只在带团队时才有。
    匿名只是对员工匿名，表里仍留 rater_id——否则"评价人是否有资格"无法校验。
    """
    rng = ctx["rng"]
    emp_by_id = {e["emp_id"]: e for e in ctx["employees"]}
    rows = []
    seq = 0
    for cyc in cycles:
        if not cyc["include_360"]:
            continue
        code = cyc["cycle_code"]
        emps = eligible[code]
        # 只有一部分人做 360（管理岗 + 高潜）
        targets = [e for e in emps if _is_mgr(e) or
                   review_of.get((e["emp_id"], code)) in ("S", "A")]
        for e in targets:
            rv = review_of.get((e["emp_id"], code), "B")
            base = {"S": 90, "A": 86, "B": 79, "C": 68}.get(rv, 79)
            raters = []
            mgr = emp_by_id.get(e["direct_manager_id"])
            if mgr and mgr["emp_id"] != e["emp_id"]:
                raters.append((mgr, "直属上级"))
            skip = emp_by_id.get(mgr["direct_manager_id"]) if mgr else None
            if skip:
                raters.append((skip, "隔级上级"))
            peers = [x for x in emps if x["org_id"] == e["org_id"]
                     and x["emp_id"] != e["emp_id"]]
            rng.shuffle(peers)
            for p in peers[:rng.randint(2, 4)]:
                raters.append((p, "平级同事"))
            subs = [x for x in emps if not _is_mgr(x)
                    and x.get("direct_manager_id") == e["emp_id"]]
            for p in subs[:rng.randint(1, 3)]:
                raters.append((p, "下级"))
            raters.append((e, "自评"))
            for rater, rel in raters:
                seq += 1
                off = rng.gauss(0, 0.6) if rel == "自评" else rng.gauss(0, 5)
                skill = _clamp(int(base + off + rng.gauss(0, 4)), 40, 100)
                collab = _clamp(int(base + off + rng.gauss(0, 5)), 40, 100)
                value = _clamp(int(base + off + rng.gauss(0, 5)), 40, 100)
                lead_s = (_clamp(int(base + off + rng.gauss(0, 6)), 40, 100)
                          if _is_mgr(e) else 0)
                total = round((skill + collab + value + (lead_s or base)) / 4, 1)
                invalid = 0
                reason = "无"
                if rng.random() < 0.045:
                    invalid = 1
                    reason = _weighted(rng, [("内容过短", 0.42), ("评分异常集中", 0.24),
                                             ("与被评人无协作记录", 0.20),
                                             ("重复提交", 0.09), ("评价人资格不符", 0.05)])
                rate_d = cyc["period_end"] + timedelta(days=rng.randint(1, 9))
                rows.append({
                    "feedback_id": f"FB{seq:06d}",
                    "emp_id": e["emp_id"],
                    "rater_id": rater["emp_id"],
                    "cycle_code": code,
                    "rater_relation": rel,
                    "is_anonymous": 1 if rel != "自评" else 0,
                    "rate_date": rate_d,
                    "skill_score": skill,
                    "collaboration_score": collab,
                    "value_score": value,
                    "leadership_score": lead_s,
                    "total_score": total,
                    "strength_desc": ("" if invalid and reason == "内容过短"
                                      else rng.choice(_FEEDBACK_STRENGTH)),
                    "improve_desc": ("" if invalid and reason == "内容过短"
                                     else rng.choice(_FEEDBACK_IMPROVE)),
                    "is_valid": 0 if invalid else 1,
                    "invalid_reason": reason,
                    "submit_time": rate_d + timedelta(days=rng.randint(0, 2)),
                })
    return rows


def build_calibrations(ctx, cycles, eligible, review_rows):
    """PTL14 校准会：每个周期 × 每个一级部门一场。

    校准前计数 = 校准前各档人数（由 review 的 raw_grade 汇总），
    校准后计数体现在 upgrade/downgrade。如果两个数不守恒，这张表就是废的。
    """
    rng = ctx["rng"]
    nodes = ctx["nodes"]
    node_by_id = {n["org_id"]: n for n in nodes}
    # 校准会以"一级部门"为单位：org_level==2 的 5 个事业群 + 各职能中心，
    # 一共 12 个单位——这是真实公司开校准会的粒度，不是全公司一场。
    top_nodes = [n for n in nodes if n.get("org_level") == 2]
    rows = []
    for cyc in cycles:
        code = cyc["cycle_code"]
        by_org = defaultdict(list)
        for r in review_rows:
            if r["cycle_code"] != code:
                continue
            by_org[r["org_id"]].append(r)
        for top in top_nodes:
            # 找该一级部门下的所有 review
            prefix = top["org_id"]
            members = []
            for org_id, rs in by_org.items():
                node = node_by_id.get(org_id, {})
                # org_path_id 是"ORG0001/ORG0004/ORG0009"这种编码路径，
                # 用它判归属才不会把名称路径当编码用
                # org_path_id 是自根节点起的绝对路径（ORG0001/ORG0004/...），
                # 所以判归属要看"路径里是否含这一段"，不能只比前缀——
                # 否则 12 个一级部门里只有根下的那几个能匹配上。
                parts = (node.get("org_path_id") or "").split("/")
                if org_id == prefix or prefix in parts:
                    members.extend(rs)
            if len(members) < 8:
                continue
            cnt = Counter(m["raw_grade"] for m in members)
            n = len(members)
            up = _weighted(rng, [(0, 0.30), (1, 0.34), (2, 0.24), (3, 0.09), (5, 0.03)])
            down = _weighted(rng, [(0, 0.26), (1, 0.36), (2, 0.24), (3, 0.11), (4, 0.03)])
            after_s = cnt.get("S", 0) + up - down if cnt.get("S", 0) + up - down >= 0 else 0
            ratio_s = after_s / n
            ok = 0.06 <= ratio_s <= 0.14 and cnt.get("C", 0) / n <= 0.09
            host = node_by_id.get(top["org_id"], {})
            cal_d = cyc["calibration_date"]
            rows.append({
                "calibration_id": f"CAL{code}_{top['org_id']}",
                "org_id": top["org_id"],
                "cycle_code": code,
                "calibration_date": cal_d,
                "host_emp_id": host.get("owner_emp_id", ""),
                "attendee_count": rng.randint(6, 16),
                "calibrated_emp_count": n,
                "before_count_s": cnt.get("S", 0),
                "before_count_a": cnt.get("A", 0),
                "before_count_bplus": 0,
                "before_count_b": cnt.get("B", 0),
                "before_count_c": cnt.get("C", 0),
                "before_count_d": 0,
                "upgrade_count": up,
                "downgrade_count": down,
                "is_distribution_ok": 1 if ok else 0,
                "distribution_note": ("S 占比 %.1f%%，C 占比 %.1f%%，符合强制分布"
                                      % (ratio_s * 100, cnt.get("C", 0) / n * 100)) if ok else
                                     "S 档偏多，要求两个组各下调 1 人至 A 档",
                "calibration_result": "通过" if ok else _weighted(
                    rng, [("部分调整", 0.62), ("需重评", 0.28), ("退回重做", 0.10)]),
                "meeting_minutes": ("逐组过 S/A/C 名单；争议集中在 %s 组的中位段，"
                                    "按产出与协作证据排序后调整 %d 人次。"
                                    % (top["org_name"], up + down)),
            })
    return rows


def build_appeals(ctx, cycles, review_rows, hrbps):
    """PTL15 绩效申诉：约 3.5% 的结果会被申诉，其中四成改判。

    申诉必须挂在真实存在的 perf_review_id 上，且 grade_before 与结果表一致，
    否则"申诉成功率"无法计算。
    """
    rng = ctx["rng"]
    rows = []
    seq = 0
    hrbp_ids = [h["emp_id"] for h in hrbps] or [""]
    for cyc in cycles:
        code = cyc["cycle_code"]
        cands = [r for r in review_rows if r["cycle_code"] == code]
        n = max(1, int(len(cands) * 0.035))
        picked = rng.sample(cands, min(n, len(cands)))
        for r in picked:
            seq += 1
            before = r["final_grade"]
            concl = _weighted(rng, [("维持原结果", 0.56), ("调整等级", 0.18),
                                    ("调整评分", 0.14), ("重新评估", 0.08),
                                    ("撤销申诉", 0.04)])
            if concl == "调整等级":
                idx = PERF_GRADES.index(before) if before in PERF_GRADES else 2
                after = PERF_GRADES[max(0, idx - 1)]
            else:
                after = before
            appeal_d = cyc["publish_date"] + timedelta(days=rng.randint(1, 9))
            handle_d = appeal_d + timedelta(days=rng.randint(3, 18))
            rows.append({
                "appeal_id": f"APL{seq:05d}",
                "perf_review_id": r["perf_review_id"],
                "emp_id": r["emp_id"],
                "cycle_code": code,
                "appeal_type": _weighted(rng, [("等级不认可", 0.44),
                                               ("评分依据不充分", 0.24),
                                               ("目标设定不合理", 0.13),
                                               ("评价存在偏见", 0.09),
                                               ("校准不公", 0.07),
                                               ("流程违规", 0.03)]),
                "appeal_reason": ("本人负责的两个项目均按期交付，且承担了跨组支持，"
                                  "认为最终等级未反映实际产出，申请复核评分依据。"),
                "appeal_evidence": "项目周报、上线记录、跨组支持邮件共 11 份附件",
                "appeal_time": appeal_d,
                "is_in_window": 1 if (appeal_d - cyc["publish_date"]).days <= 10 else 0,
                "accept_status": _weighted(rng, [("已受理", 0.82), ("不予受理", 0.12),
                                                 ("已撤回", 0.06)]),
                "handler_id": rng.choice(hrbp_ids),
                "review_conclusion": concl,
                "grade_before": before,
                "grade_after": after,
                "handle_note": ("复核目标达成数据与协作评价，产出确高于同组同档位均值，"
                                "按校准规则上调一档。" if after != before else
                                "复核材料与上级评价记录，原评分依据充分，维持原结果。"),
                "handle_time": handle_d,
                "affects_bonus": 1 if after != before else 0,
            })
    return rows


def build_pips(ctx, review_rows, salary_map):
    """PTL16 PIP：连续 C 或单次 C 且关键目标未达成的人进 PIP。

    PIP 的结论要往回收敛：真正"未达标解除劳动合同"的很少（要证据链），
    多数是"改进达标"或"延长一期"——真实 HR 操作里 PIP 更像缓冲带而非裁员工具。
    """
    rng = ctx["rng"]
    emp_by_id = {e["emp_id"]: e for e in ctx["employees"]}
    rows = []
    seq = 0
    # 找每人最近一个 C
    c_of_emp = {}
    for r in sorted(review_rows, key=lambda x: x["cycle_code"]):
        if r["final_grade"] == "C":
            c_of_emp[r["emp_id"]] = r
    # 连续两个周期的 C 也算，取最近一次
    for emp_id, r in c_of_emp.items():
        e = emp_by_id.get(emp_id)
        if not e:
            continue
        if rng.random() > 0.72:                        # 部分 C 直接走改善沟通，不立 PIP
            continue
        seq += 1
        dur = _weighted(rng, [(30, 0.24), (60, 0.42), (90, 0.34)])
        start = r["cycle_code"] and (
            date(int(r["cycle_code"][2:6]), 3 if "H1" in r["cycle_code"] else 2, 1))
        if not isinstance(start, date):
            start = C.REF_DATE - timedelta(days=150)
        if start < C.FOUNDED + timedelta(days=60):
            start = C.FOUNDED + timedelta(days=90)
        end = start + timedelta(days=dur)
        if end > C.REF_DATE:
            end = C.REF_DATE
            dur = (end - start).days
        mid_ok = _weighted(rng, [("显著改善", 0.24), ("部分改善", 0.36),
                                 ("无明显改善", 0.31), ("恶化", 0.09)])
        if end >= C.REF_DATE:
            status = "执行中" if start <= C.REF_DATE else "草稿"
            final = ""
        else:
            status = "已关闭"
            if mid_ok == "显著改善":
                final = "改进达标"
            elif mid_ok == "部分改善":
                final = _weighted(rng, [("改进达标", 0.42),
                                        ("部分达标延长一期", 0.40),
                                        ("未达标转岗", 0.18)])
            elif mid_ok == "无明显改善":
                final = _weighted(rng, [("部分达标延长一期", 0.30),
                                        ("未达标转岗", 0.38),
                                        ("未达标解除劳动合同", 0.24),
                                        ("员工主动离职", 0.08)])
            else:
                final = _weighted(rng, [("未达标解除劳动合同", 0.52),
                                        ("员工主动离职", 0.28),
                                        ("未达标转岗", 0.20)])
        is_ext = 1 if final == "部分达标延长一期" else 0
        rows.append({
            "pip_id": f"PIP{seq:05d}",
            "emp_id": emp_id,
            "perf_review_id": r["perf_review_id"],
            "trigger_reason": _weighted(rng, [("绩效等级不达标", 0.62),
                                              ("关键目标未达成", 0.20),
                                              ("能力不匹配", 0.09),
                                              ("岗位调整适应不良", 0.05),
                                              ("管理改进要求", 0.03),
                                              ("员工主动申请", 0.01)]),
            "cycle_code": r["cycle_code"],
            "start_date": start,
            "end_date": end,
            "duration_days": dur,
            "manager_id": e["direct_manager_id"],
            "hrbp_id": e["hrbp_emp_id"],
            "improvement_goal": "在 %d 天内达成既定交付目标，并通过中期检查" % dur,
            "action_plan": _jdump([
                {"阶段": "第 1-2 周", "动作": "与上级共同拆解目标，明确周度交付清单"},
                {"阶段": "第 3-6 周", "动作": "每周一对一复盘，导师结对辅导关键技能"},
                {"阶段": "第 7-12 周", "动作": "独立承担一个完整模块并验收"},
            ]),
            "mid_check_count": 1 if dur >= 60 else 0,
            "mid_check_result": mid_ok if dur >= 60 else "",
            "final_result": final,
            "is_extended": is_ext,
            "employee_confirm_time": start + timedelta(days=rng.randint(0, 4)),
            "pip_status": status,
            "close_time": (end + timedelta(days=rng.randint(1, 10))) if final else None,
        })
    return rows


# ============================================================
# 四、调薪链：从当前薪资倒推历史，保证最后一段等于今天
# ============================================================
# 做历史薪资最容易犯的错是"正向随机加薪"，最后一段和当前薪资对不上，
# 于是工资表和薪酬快照表打架。这里反过来：先确定今天多少，再按年度调薪率
# 往回推；而且**晋升时点不用编，直接取 PPL09 任职切片里的晋升记录**，
# 否则薪酬表上的晋升日期和任职历史对不上，一查就是脏数据。
ADJUST_RULES = {
    # 绩效档 -> 年度普调比例区间
    "S": (0.10, 0.17), "A": (0.07, 0.12), "B": (0.035, 0.08), "C": (0.0, 0.025),
}


def _grade_segments(e, slices_by_emp):
    """从任职切片里提取职级变化段：[(start, end, grade), ...]。

    只认「晋升」事件；转正、调岗不改职级。最后一段强制对齐花名册职级，
    这是 PPL09 已经做过的收口动作，这里保持一致。
    """
    segs = []
    cur_start = e["hire_date"]
    cur_grade = None
    for s in sorted(slices_by_emp.get(e["emp_id"], []),
                    key=lambda x: x["start_date"]):
        g = s["grade_code"]
        if cur_grade is None:
            cur_grade = g
            continue
        if g != cur_grade:
            segs.append((cur_start, s["start_date"] - timedelta(days=1), cur_grade))
            cur_start = s["start_date"]
            cur_grade = g
    if cur_grade is None:
        cur_grade = e["grade_code"]
    segs.append((cur_start, None, cur_grade))
    if segs:
        segs[-1] = (segs[-1][0], segs[-1][1], e["grade_code"])
    return segs


def build_salary_history(ctx, salary_map, review_index):
    """生成每人的薪资段与调薪单。

    review_index: {(emp_id, year): final_grade}，用于决定调薪幅度。
    返回 (segments_by_emp, adjust_rows)。
    """
    rng = ctx["rng"]
    slices_by_emp = defaultdict(list)
    for s in ctx.get("slices") or []:
        slices_by_emp[s["emp_id"]].append(s)

    segments = defaultdict(list)
    adjust_rows = []
    seq = 0

    for e in ctx["employees"]:
        pay = salary_map[e["emp_id"]]
        cur_total = pay["monthly_total"]
        gsegs = _grade_segments(e, slices_by_emp)

        # ---------- 倒推每次调薪 ----------
        running = cur_total
        events = []                                  # 升序
        n = len(gsegs)
        for i in range(n - 1, -1, -1):
            seg_start, seg_end, seg_grade = gsegs[i]
            end_t = seg_end or C.REF_DATE
            # 该职级段内的年度普调（4 月 1 日），从晚到早
            years = [y for y in range(2022, 2027)
                     if seg_start < date(y, 4, 1) <= min(end_t, C.REF_DATE)]
            for y in reversed(years):
                perf = review_index.get((e["emp_id"], y), "B")
                lo_p, hi_p = ADJUST_RULES.get(perf, ADJUST_RULES["B"])
                pct = rng.uniform(lo_p, hi_p)
                before = running / (1.0 + pct)
                events.append({
                    "date": date(y, 4, 1), "before": before, "after": running,
                    "pct": pct, "type": "年度普调",
                    "grade_before": seg_grade, "grade_after": seg_grade,
                })
                running = before
            # 段起点是晋升时点（第一段是入职，不算晋升）
            if i > 0:
                pct = rng.uniform(0.10, 0.22)
                before = running / (1.0 + pct)
                events.append({
                    "date": seg_start, "before": before, "after": running,
                    "pct": pct, "type": "晋升调薪",
                    "grade_before": gsegs[i - 1][2], "grade_after": seg_grade,
                })
                running = before

        events.sort(key=lambda x: x["date"])
        entry_total = running

        # ---------- 展开成薪资段 ----------
        lo_band, hi_band = GRADE_BANDS.get(e["grade_code"], (0, 1))
        start = e["hire_date"]
        cur_seg_grade = gsegs[0][2] if gsegs else e["grade_code"]
        for ev in events:
            segments[e["emp_id"]].append({
                "start": start,
                "end": ev["date"] - timedelta(days=1),
                "total": _round2(ev["before"]),
                "grade": cur_seg_grade,
                "reason": "入职定薪" if start == e["hire_date"] else "年度调薪",
                "approval": f"APV{rng.randint(10000, 99999)}",
            })
            start = ev["date"]
            cur_seg_grade = ev["grade_after"]
        segments[e["emp_id"]].append({
            "start": start, "end": None,
            "total": _round2(events[-1]["after"] if events else entry_total),
            "grade": cur_seg_grade,
            "reason": (events[-1]["type"] if events and events[-1]["type"] == "晋升调薪"
                       else "年度调薪") if events else "入职定薪",
            "approval": f"APV{rng.randint(10000, 99999)}",
        })

        # ---------- 调薪单 ----------
        b_ratio = pay["monthly_base"] / max(1.0, cur_total)
        prev = entry_total
        for ev in events:
            seq += 1
            perf = review_index.get((e["emp_id"], ev["date"].year), "B")
            coef = PERF_COEF.get(perf, 1.0)
            suggested = {1.8: 0.14, 1.3: 0.095, 1.0: 0.055, 0.55: 0.0}.get(coef, 0.05)
            if ev["type"] == "晋升调薪":
                suggested = 0.15
            before = round(ev["before"] / 100.0) * 100.0
            after = round(ev["after"] / 100.0) * 100.0
            pct_val = round((after - before) / max(1.0, before) * 100, 2)
            sug_pct = round(suggested * 100, 2)
            adjust_rows.append({
                "adjust_id": f"ADJ{seq:06d}",
                "emp_id": e["emp_id"],
                "batch_no": f"ADJ-{ev['date'].year}-{ev['date'].month:02d}",
                "org_id": e["org_id"],
                "adjust_type": ev["type"],
                "before_base_salary": _round2(before * b_ratio),
                "after_base_salary": _round2(after * b_ratio),
                "adjust_amount": _round2((after - before) * b_ratio),
                "adjust_pct": pct_val,
                "grade_before": ev["grade_before"],
                "grade_after": ev["grade_after"],
                "budget_amount": _round2(before * 12 * suggested),
                "dept_used_amount": 0.0,
                "is_over_budget": 0,
                "perf_coefficient": coef,
                "suggested_pct": sug_pct,
                "is_deviation": 1 if abs(pct_val - sug_pct) > 5 else 0,
                "deviation_note": ("实际涨幅高于建议幅度，系关键岗位挽留，已附市场对标数据"
                                   if pct_val - sug_pct > 5 else
                                   ("实际涨幅低于建议幅度，受部门预算限制"
                                    if sug_pct - pct_val > 5 else "")),
                "effective_date": ev["date"],
                "approver_id": e["direct_manager_id"],
                "approval_status": "已通过",
                "approval_time": ev["date"] - timedelta(days=rng.randint(3, 15)),
                "is_synced_payroll": 1,
            })
            prev = after

    # 部门已用预算 = 该部门当月批次调薪金额合计
    used = defaultdict(float)
    for a in adjust_rows:
        used[(a["org_id"], a["batch_no"])] += a["adjust_amount"]
    for a in adjust_rows:
        a["dept_used_amount"] = _round2(used[(a["org_id"], a["batch_no"])])
    return segments, adjust_rows


def build_salary_structures(ctx, salary_map, segments):
    """PTL18 薪资结构快照：一条薪资段一个快照，区间首尾相接不重叠。

    三段之和必须精确等于月薪合计：基本与岗位按固定占比，绩效工资用减法兜底，
    这样"月度固定 + 绩效工资 = 月薪"这个恒等式在任何历史月份都成立。
    """
    rng = ctx["rng"]
    rows = []
    for e in ctx["employees"]:
        pay = salary_map[e["emp_id"]]
        cur_total = pay["monthly_total"]
        b_share = pay["monthly_base"] / max(1.0, cur_total)
        p_share = pay["monthly_position"] / max(1.0, cur_total)
        lo, hi = GRADE_BANDS.get(e["grade_code"], (0, 1))
        for s in segments.get(e["emp_id"], []):
            total = _round2(s["total"])
            base = _round2(total * b_share)
            pos = _round2(total * p_share)
            perf = _round2(total - base - pos)          # 用减法收口，保证三段合计精确
            fixed = _round2(base + pos + pay["monthly_allowance"])
            step = _grade_of_salary((lo, hi), _clamp(total, lo, hi))
            reason = s["reason"] if s["reason"] in (
                "入职定薪", "年度调薪", "晋升调薪", "转岗调薪", "特别调薪",
                "降薪", "组织并入", "汇率调整", "首次建档") else "特别调薪"
            rows.append({
                "salary_structure_id": f"SS_{e['emp_id']}_{s['start'].strftime('%Y%m%d')}",
                "emp_id": e["emp_id"],
                "grade_code": f"{s.get('grade', e['grade_code'])}-{step}",
                "effective_start_date": s["start"],
                "effective_end_date": s["end"],
                "monthly_base_salary": base,
                "monthly_position_salary": pos,
                "monthly_perf_base": perf,
                "target_bonus_months": pay["target_bonus_months"],
                "monthly_allowance_total": _round2(pay["monthly_allowance"]),
                "monthly_fixed_total": fixed,
                "annual_cash_target": _round2(fixed * 12 + base * pay["target_bonus_months"]),
                "fixed_variable_ratio": pay["fixed_variable_ratio"],
                "range_penetration": round(_clamp((total - lo) / max(1.0, hi - lo), 0, 1), 3),
                "is_over_band": 1 if (total > hi or total < lo * 0.85) else 0,
                "over_band_approval_no": "" if (lo * 0.85 <= total <= hi)
                                          else f"EXC{rng.randint(1000, 9999)}",
                "change_reason": reason,
                "approval_no": s["approval"],
                "currency": pay["currency"],
                "legal_entity_code": e["legal_entity_code"],
                "record_status": ("生效" if s["end"] is None or s["end"] >= C.REF_DATE
                                  else "已失效"),
            })
    return rows


# ============================================================
# 五、奖金与股权
# ============================================================
def build_bonuses(ctx, salary_map, review_index, cycles):
    """PTL20 奖金：年终奖严格按绩效档位给月数。

    S 4~6 个月、A 2.5~4、B 1.5~2.5、C 0~1 —— 这是政策的硬边界，
    随机数只能在这个区间里浮动，不能因为"这个人重要"就突破上限。
    在职不满一年的按 service_months/12 折算，这是最常见的薪资纠纷来源。
    """
    rng = ctx["rng"]
    rows = []
    seq = 0
    for cyc in cycles:
        if cyc["cycle_type"] != "年度":
            continue
        year = int(cyc["cycle_code"][2:6])
        payout_d = date(year + 1, 2, 15) if year < 2026 else date(2026, 7, 15)
        if payout_d > C.REF_DATE:
            payout_d = C.REF_DATE
        for e in ctx["employees"]:
            g = review_index.get((e["emp_id"], year))
            if not g:
                continue
            pay = salary_map[e["emp_id"]]
            lo_m, hi_m = BONUS_MONTHS[g]
            months = rng.uniform(lo_m, hi_m)
            months = round(months, 2)
            # 在职月份折算：当年 12 月 31 日之前未满一年者按比例
            year_end = date(year, 12, 31)
            if e["hire_date"] > date(year, 1, 1):
                months_in = K.months_between(max(e["hire_date"], date(year, 1, 1)), year_end)
                svc = _clamp(months_in / 12.0, 0.0, 1.0)
            else:
                svc = 1.0
            base = pay["monthly_base"]
            gross = _round2(base * months * svc)
            cap = _round2(base * (hi_m + 1.5))
            is_capped = 1 if gross > cap else 0
            if is_capped:
                gross = cap
            seq += 1
            method = _weighted(rng, [("一次性发放", 0.62), ("分两次发放", 0.22),
                                     ("分期递延", 0.11), ("递延+现金混合", 0.05)])
            if method == "一次性发放":
                first_pct, defer = 1.0, 0
            elif method == "分两次发放":
                first_pct, defer = 0.5, 0
            elif method == "分期递延":
                first_pct, defer = 0.6, 3
            else:
                first_pct, defer = 0.5, 2
            has_claw = 1 if (defer > 0 and rng.random() < 0.55) else 0
            status = "已发放" if payout_d <= C.REF_DATE - timedelta(days=3) else "待发放"
            rows.append({
                "bonus_id": f"BON{seq:06d}",
                "emp_id": e["emp_id"],
                "bonus_cycle_code": f"{year}Y",
                "bonus_type": "年度绩效奖金",
                "plan_code": f"PLAN-ANNUAL-{year}",
                "perf_coefficient": PERF_COEF[g],
                "target_bonus_amount": _round2(base * pay["target_bonus_months"]),
                "bonus_base": base,
                # 达成率按目标奖金月数折算，上限 200%（与 cap_amount 精神一致）；
                # 不封顶的话 1 个月目标的岗位拿到 5 个月会把比率算成 535%
                "achievement_rate": round(_clamp(
                    months / max(1.0, pay["target_bonus_months"]), 0.0, 2.0) * 100, 2),
                "payout_coefficient": round(PERF_COEF[g], 2),
                "bonus_gross": gross,
                "cap_amount": cap,
                "is_capped": is_capped,
                "service_months": K.months_between(date(year, 1, 1), year_end)
                                  if e["hire_date"] <= date(year, 1, 1)
                                  else K.months_between(e["hire_date"], year_end),
                "payout_method": method,
                "first_payout_pct": first_pct,
                "defer_periods": defer,
                "has_clawback": has_claw,
                "payout_date": payout_d,
                "bonus_status": status,
                "approval_no": f"BP{year}{rng.randint(1000, 9999)}",
            })

    # 销售提成与签约奖金：季度发放，只给销售序列
    for e in ctx["employees"]:
        func = e["_org"]["func_tag"]
        if func not in ("sales", "channel", "presales"):
            continue
        pay = salary_map[e["emp_id"]]
        for q in range(1, 4):
            if e["hire_date"] > date(2026, q * 3, 1):
                continue
            seq += 1
            gross = _round2(pay["monthly_base"] * rng.uniform(0.2, 1.4))
            rows.append({
                "bonus_id": f"BON{seq:06d}",
                "emp_id": e["emp_id"],
                "bonus_cycle_code": f"2026Q{q}_COMM",
                "bonus_type": "销售提成",
                "plan_code": "PLAN-COMM-2026",
                "perf_coefficient": 1.0,
                "target_bonus_amount": _round2(pay["monthly_base"] * 1.2),
                "bonus_base": _round2(gross / max(0.01, rng.uniform(0.6, 1.3))),
                "achievement_rate": round(rng.uniform(0.55, 1.45) * 100, 2),
                "payout_coefficient": 1.0,
                "bonus_gross": gross,
                "cap_amount": _round2(pay["monthly_base"] * 3),
                "is_capped": 0,
                "service_months": 3,
                "payout_method": "一次性发放",
                "first_payout_pct": 1.0,
                "defer_periods": 0,
                "has_clawback": 0,
                "payout_date": date(2026, q * 3, 25),
                "bonus_status": "已发放" if q <= 2 else "测算中",
                "approval_no": f"BC2026Q{q}{rng.randint(100, 999)}",
            })
    return rows


EQUITY_BATCHES = [
    # (批次号, 授予日, 适用职级下限索引, 授予人数上限, 行权价, 授予时公允价)
    ("EQ-2022", date(2022, 4, 15), 4, 210, 1.20, 1.20),
    ("EQ-2023", date(2023, 4, 14), 4, 320, 1.85, 1.85),
    ("EQ-2024", date(2024, 4, 12), 4, 420, 2.60, 2.60),
    ("EQ-2025", date(2025, 4, 11), 4, 520, 3.40, 3.40),
]
EQUITY_UNITS_BY_GRADE = {
    "P3": (300, 900), "P4": (800, 2200), "P5": (1800, 5200), "P6": (4000, 11000),
    "P7": (9000, 24000), "P8": (20000, 52000), "P9": (45000, 110000),
    "M1": (6000, 16000), "M2": (14000, 36000), "M3": (30000, 78000),
    "M4": (60000, 150000),
}


def build_equity_grants(ctx):
    """PTL21 股权授予：4 个批次（2022/2023/2024/2025），4 年归属，季度一次。

    谁能拿到：P5 及以上 + 关键岗位。批次越晚覆盖越广（公司越做越大，
    股权从"给核心"变成"给骨干"）。授予价按批次递增，虚拟股/期权分开。
    """
    rng = ctx["rng"]
    rows = []
    seq = 0
    for batch_no, grant_date, min_gi, max_people, price, fair in EQUITY_BATCHES:
        pool = [e for e in ctx["employees"]
                if e["hire_date"] <= grant_date - timedelta(days=90)
                and GRADE_INDEX.get(e["grade_code"], 0) >= min_gi]
        # 越晚的批次越可能已经是老员工，按职级与关键岗位加权
        pool_w = []
        for e in pool:
            gi = GRADE_INDEX.get(e["grade_code"], 4)
            w = 1.0 + gi * 0.55
            if e.get("is_key_position"):
                w *= 2.2
            if e.get("_is_leader"):
                w *= 1.7
            pool_w.append((e, w))
        rng.shuffle(pool_w)
        pool_w.sort(key=lambda x: -x[1])
        chosen = pool_w[:max_people]
        # 打散一下，别让名单严格按权重排序（真实名单是按部门轮着来的）
        rng.shuffle(chosen)
        for e, _w in chosen:
            seq += 1
            gi = GRADE_INDEX.get(e["grade_code"], 4)
            u_lo, u_hi = EQUITY_UNITS_BY_GRADE.get(e["grade_code"], (500, 2000))
            units = int(rng.uniform(u_lo, u_hi) / 100) * 100
            hk = e["legal_entity_code"] == "LE-HK-004"
            if hk:
                instrument = _weighted(rng, [("限制性股票单元RSU", 0.52),
                                             ("期权(NSO)", 0.30),
                                             ("员工持股平台份额", 0.18)])
                units = int(units * 0.30 / 100) * 100
            else:
                instrument = _weighted(rng, [("期权(NSO)", 0.52), ("期权(ISO)", 0.06),
                                             ("限制性股票RSU", 0.20),
                                             ("虚拟股", 0.13),
                                             ("员工持股平台份额", 0.09)])
            fair_v = round(fair * rng.uniform(0.95, 1.30), 2)
            rows.append({
                "equity_grant_id": f"EQG{seq:05d}",
                "emp_id": e["emp_id"],
                "grant_batch_no": batch_no,
                "plan_code": "ESOP-2021",
                "legal_entity_code": e["legal_entity_code"],
                "instrument_type": instrument,
                "grant_units": units,
                "grant_date": grant_date,
                "grant_price": price if instrument.startswith("期权") else 0.0,
                "fair_value": fair_v,
                "total_fair_value": _round2(units * fair_v),
                "vesting_schedule": ("4年1年cliff+36期月归属" if gi >= 6
                                     else "4年25%年归属"),
                "first_vest_date": grant_date + timedelta(days=365 if gi >= 6 else 366),
                "vest_total_periods": 16,
                "vest_period_unit": "季",
                "performance_condition": "",
                "service_condition": "自授予日起持续在职满 4 年，按季度归属 1/16",
                "is_accelerated": 0,
                "acceleration_trigger": "无",
                "termination_treatment": _weighted(rng, [("未归属全部作废", 0.72),
                                                         ("按比例保留", 0.20),
                                                         ("加速全部归属", 0.05),
                                                         ("保留至下个归属日", 0.03)]),
                "is_nominee_held": 1 if "持股平台" in instrument else 0,
                "agreement_status": "已生效",
                "sign_time": grant_date + timedelta(days=rng.randint(-20, 10)),
                "approval_no": f"EQA{batch_no[-4:]}{rng.randint(100, 999)}",
            })
    return rows


def build_equity_vests(ctx, grant_rows):
    """PTL22 股权归属：每笔授予拆成 16 个季度归属日。

    归属数不能简单地"总额/16"，因为最后一期要吸收取整误差（用累计减已归属），
    否则 16 期加起来和授予数差几百股，这是审计一定会抓的问题。
    """
    rng = ctx["rng"]
    rows = []
    seq = 0
    for g in grant_rows:
        units = g["grant_units"]
        n = g["vest_total_periods"]
        start = g["grant_date"] + timedelta(days=90)      # 首个归属日：授予后 3 个月
        # 每期 1/16，最后一期吸收误差
        per = units // n
        cum = 0
        for k in range(1, n + 1):
            raw_date = start + timedelta(days=91 * k)
            planned = per if k < n else units - per * (n - 1)
            # 归属表是**台账**而不是日历：只登记基准日之前已到归属日的期次。
            # 未来期次的行不该存在（更不该有条空 vest_date 的记录），
            # 剩余待归属数量由 PTL21 的 grant_units - cumulative 表达。
            if raw_date > C.REF_DATE:
                break
            seq += 1
            vest_date = raw_date
            if (C.REF_DATE - vest_date).days <= 21:
                status = "待归属"
                vested = 0
                closing = 0.0
                gain = 0.0
                ex_status = "未到行权期"
                exercised = 0
                tax = 0.0
            else:
                status = "已归属"
                vested = planned
                cum += vested
                closing = round(g["fair_value"] * (1 + 0.06 * (vest_date.year - 2022)), 2)
                gain = _round2(vested * max(0.0, closing - g["grant_price"]))
                ex_status = _weighted(rng, [("可行权", 0.62), ("已行权", 0.22),
                                            ("未到行权期", 0.12), ("已过期", 0.04)])
                exercised = vested if ex_status == "已行权" else 0
                tax = _round2(gain * 0.20) if exercised else 0.0
            rows.append({
                "vest_id": f"VST{seq:07d}",
                "equity_grant_id": g["equity_grant_id"],
                "emp_id": g["emp_id"],
                "period_no": k,
                "vest_date": vest_date,
                "planned_units": planned,
                "vested_units": vested,
                "cumulative_vested": cum,
                "vest_status": status,
                "forfeited_units": 0,
                "forfeit_reason": "无",
                "closing_price": closing,
                "vest_fair_value": _round2(vested * closing) if vested else 0.0,
                "vest_gain": gain,
                "exercise_status": ex_status,
                "exercised_units": exercised,
                "exercise_date": (min(vest_date + timedelta(days=rng.randint(5, 60)),
                                      C.REF_DATE) if exercised else None),
                "tax_amount": tax,
                "sbc_expense": _round2(planned * g["fair_value"] / n * 4),
                "confirm_by": "",
            })
        # 已归属的累计值要按真实顺序回填（上面 cum 是按日期顺序累加的，正确）
    return rows


# ============================================================
# 六、社保与福利
# ============================================================
def build_si_plans(rng):
    """PTL23 社保公积金方案：每个城市 × 每个险种一行。

    缴费基数上下限是政策参数，不是随便填的常数——北京 6821~35283、
    上海 7384~36921 是 2026 年度口径。方案表保留生效区间，
    因为每年 7 月调基，历史月份的基数要用当时的上下限。
    """
    rows = []
    seq = 0
    for city, (bmin, bmax, rates, hf_lo, hf_hi) in SI_CITY_SPEC.items():
        code_prefix = CITY_CODE[city]
        le = {"北京": "LE-BJ-001", "上海": "LE-SH-002", "深圳": "LE-SZ-003",
              "香港": "LE-HK-004"}.get(city, "LE-BJ-001")
        for itype in SI_TYPES:
            seq += 1
            emp_rate, ee_rate = rates.get(itype, (0.0, 0.0))
            if itype == "住房公积金":
                # 公积金比例可选区间，取中间值作为方案默认
                emp_rate = ee_rate = round((hf_lo + hf_hi) / 2, 4)
                bmin_h, bmax_h = bmin, bmax
            else:
                bmin_h, bmax_h = bmin, bmax
            rows.append({
                "si_plan_code": f"SI_{code_prefix}_{seq:03d}",
                "legal_entity_code": le,
                "city_code": code_prefix,
                "insurance_type": itype,
                "plan_name": f"{city}市{itype}（2026 年度）",
                "base_min": float(bmin_h),
                "base_max": float(bmax_h),
                "employer_rate": emp_rate,
                "employee_rate": ee_rate,
                "employer_fixed_amount": 0.0,
                "employee_fixed_amount": 0.0,
                "base_caliber": "上年度月平均工资",
                "hf_rate_min": hf_lo if itype == "住房公积金" else 0.0,
                "hf_rate_max": hf_hi if itype == "住房公积金" else 0.0,
                "effective_start_date": date(2026, 7, 1),
                "effective_end_date": date(2027, 6, 30),
                "policy_doc_no": f"{city}人社发〔2026〕{rng.randint(3, 28)}号",
                "declare_deadline_day": 25,
                "plan_status": "生效",
            })
    return rows


def build_si_payments(ctx, salary_map, si_plans):
    """PTL24 社保缴纳：每人每月每险种一条。

    基数口径：上年度月平均工资被当地上下限夹住（clamp），这是社保稽查的第一检查点。
    入职当月、离职当月都算全额，跨城参保单独标 is_cross_city。
    """
    rng = ctx["rng"]
    # 城市 → 各险种方案
    plan_by = defaultdict(dict)
    for p in si_plans:
        plan_by[p["city_code"]][p["insurance_type"]] = p
    city_of_emp = {}
    rows = []
    seq = 0
    for e in ctx["employees"]:
        city = e["resident_city"]
        if city not in SI_CITY_SPEC:
            city = "北京"
        cc = CITY_CODE[city]
        plans = plan_by.get(cc, {})
        if not plans:
            continue
        pay = salary_map[e["emp_id"]]
        bmin, bmax = SI_CITY_SPEC[city][0], SI_CITY_SPEC[city][1]
        # 社保基数：以月度固定薪资近似上年度月均，夹在上下限内
        raw_base = pay["monthly_fixed"]
        base = _clamp(raw_base, bmin, bmax)
        base = round(base, 2)
        # 只生成 2026 年 1-10 月（基准日所在年度）
        start_m = max(1, (e["hire_date"] - date(2026, 1, 1)).days // 30 + 1) \
            if e["hire_date"].year == 2026 else 1
        for m in [mm for mm in C.MONTHS if mm >= start_m]:
            for itype in SI_TYPES:
                p = plans.get(itype)
                if not p:
                    continue
                seq += 1
                emp_amt = _round2(base * p["employer_rate"])
                ee_amt = _round2(base * p["employee_rate"])
                pm = f"2026{m:02d}"
                first = (m == start_m and e["hire_date"].year == 2026)
                rows.append({
                    "si_payment_id": f"SIP{seq:08d}",
                    "emp_id": e["emp_id"],
                    "si_plan_code": p["si_plan_code"],
                    "legal_entity_code": e["legal_entity_code"],
                    "payment_month": pm,
                    "insurance_type": itype,
                    "contribution_base": base,
                    "employer_amount": emp_amt,
                    "employee_amount": ee_amt,
                    "total_amount": _round2(emp_amt + ee_amt),
                    "payment_type": "正常缴纳",
                    "enroll_status": "新参保" if first else "正常参保",
                    "change_type": "增员" if first else "无",
                    "work_days": _round2(rng.randint(18, 23) + 0.0),
                    "declare_status": "已缴款",
                    "pay_date": date(2026, m, 15),
                    "receipt_no": f"SJ{2026}{m:02d}{rng.randint(100000, 999999)}",
                    "cost_center_code": e["_org"].get("cost_center_code", ""),
                    "is_cross_city": 1 if e["resident_city"] != e["_org"]["work_city"] else 0,
                })
    return rows


BENEFIT_PLANS = [
    # 编码, 名称, 类型, 覆盖范围, 标准, 单位, 是否可选, 积分, 年预算(万), 个人分担
    ("BP-001", "补充商业医疗保险", "补充商业保险", "全员", 1800, "元/人/年", 0, 0, 420, 0),
    ("BP-002", "年度健康体检", "年度体检", "全员", 1200, "元/人/年", 0, 0, 320, 0),
    ("BP-003", "节日礼品卡", "节日礼品", "全员", 200, "元/人/次", 0, 0, 180, 0),
    ("BP-004", "餐费补贴", "餐补", "全员", 600, "元/人/月", 0, 0, 1900, 0),
    ("BP-005", "租房补贴", "租房补贴", "特定职级及以上", 1500, "元/人/月", 0, 0, 640, 0),
    ("BP-006", "通讯补贴", "通讯补贴", "全员", 200, "元/人/月", 0, 0, 640, 0),
    ("BP-007", "通勤班车", "班车通勤", "特定工作地", 380, "元/人/月", 0, 0, 260, 0),
    ("BP-008", "弹性福利积分", "弹性福利积分", "正式员工", 1200, "元/人/年", 1, 1200, 380, 0),
    ("BP-009", "子女教育补助", "子女教育", "特定职级及以上", 3000, "元/人/年", 1, 3000, 150, 0),
    ("BP-010", "心理咨询 EAP", "心理咨询EAP", "全员", 300, "元/人/年", 0, 0, 60, 0),
    ("BP-011", "健身津贴", "健身津贴", "全员", 120, "元/人/月", 1, 1200, 90, 0),
    ("BP-012", "团队建设经费", "团建经费", "正式员工", 500, "元/人/季", 0, 0, 520, 0),
]


def build_benefit_plans(rng, nodes):
    """PTL25 福利方案：12 个方案，覆盖范围与资格规则要能直接判。

    "全员"和"特定职级"在系统里最终都落成 eligibility_rule 的一段 SQL，
    所以这里写成可判定的条件，而不是"视情况而定"。
    """
    owner_org = next((n for n in nodes if n.get("func_tag") == "hr"), nodes[0])
    rows = []
    for code, name, btype, scope, std, unit, opt, pts, budget_w, ee_pay in BENEFIT_PLANS:
        rule = {
            "全员": "emp_status in ('在职','试用')",
            "正式员工": "emp_status='在职' and employment_type='全职'",
            "管理者": "grade_code like 'M%'",
            "特定职级及以上": "grade_code in ('P6','P7','P8','P9','M1','M2','M3','M4')",
            "特定工作地": "work_location_code in ('WL-BJ-01','WL-BJ-02','WL-SH-01','WL-SH-02')",
            "试用期后": "emp_status='在职'",
        }.get(scope, "emp_status in ('在职','试用')")
        rows.append({
            "benefit_plan_code": code,
            "plan_name": name,
            "benefit_type": btype,
            "coverage_scope": scope,
            "eligibility_rule": rule,
            "benefit_standard": float(std),
            "standard_unit": unit,
            "is_optional": opt,
            "optional_points": pts,
            "vendor_code": f"V-BEN-{code[-3:]}",
            "owner_org_id": owner_org["org_id"],
            "budget_code": f"BUD-BEN-{code[-3:]}",
            "annual_budget": float(budget_w) * 10000,
            "is_employee_paid": 1 if ee_pay else 0,
            "employee_share_amount": float(ee_pay),
            "effective_start_date": date(2026, 1, 1),
            "effective_end_date": date(2026, 12, 31),
            "plan_status": "生效",
            "approval_no": f"BA{code[-3:]}-2026",
        })
    return rows


def build_benefit_enrolls(ctx, plans):
    """PTL26 福利参保：按方案覆盖规则判定资格，再决定是否参保。

    资格判定必须是规则的执行结果，不能全给"符合"——那等于没写规则。
    可选福利（弹性积分/健身/子女教育）会有一部分人放弃。
    """
    rng = ctx["rng"]
    rows = []
    seq = 0
    plan_by_code = {p["benefit_plan_code"]: p for p in plans}
    for e in ctx["employees"]:
        grade = e["grade_code"]
        gi = GRADE_INDEX.get(grade, 4)
        for code, p in plan_by_code.items():
            scope = p["coverage_scope"]
            ok = True
            reason = ""
            if scope == "全员":
                ok = True
            elif scope == "正式员工":
                ok = e["emp_status"] == "在职" and e["employment_type"] == "全职"
                reason = "试用期员工不适用" if not ok else ""
            elif scope == "特定职级及以上":
                ok = grade in ("P6", "P7", "P8", "P9", "M1", "M2", "M3", "M4")
                reason = "职级未达 P6" if not ok else ""
            elif scope == "特定工作地":
                ok = e["work_location_code"] in ("WL-BJ-01", "WL-BJ-02",
                                                 "WL-SH-01", "WL-SH-02")
                reason = "工作地不在班车覆盖范围" if not ok else ""
            elif scope == "试用期后":
                ok = e["emp_status"] == "在职"
                reason = "试用期内不适用" if not ok else ""
            elif scope == "管理者":
                ok = grade.startswith("M")
                reason = "非管理岗" if not ok else ""
            seq += 1
            if not ok:
                status = "未符合条件"
                elig = "不符合"
            elif p["is_optional"] and rng.random() < 0.34:
                status = "员工放弃"
                elig = "符合"
                reason = "员工主动放弃该项积分"
            else:
                status = "已参保"
                elig = "符合"
            granted = p["benefit_standard"] if elig == "符合" and status == "已参保" else 0.0
            used = _round2(granted * rng.uniform(0.15, 0.92)) if granted else 0.0
            other = e["resident_city"] in ("北京", "上海") and rng.random() < 0.28
            rows.append({
                "benefit_enroll_id": f"BE{seq:08d}",
                "emp_id": e["emp_id"],
                "benefit_plan_code": code,
                "benefit_period": "2026",
                "benefit_type": p["benefit_type"],
                "enroll_status": status,
                "enroll_start_date": max(e["hire_date"], date(2026, 1, 1)),
                "enroll_end_date": date(2026, 12, 31),
                "eligibility_result": elig,
                "ineligible_reason": reason,
                "granted_amount": _round2(granted),
                "used_amount": used,
                "remaining_amount": _round2(granted - used) if granted else 0.0,
                "employer_cost": _round2(granted) if granted else 0.0,
                "employee_pay_amount": 0.0,
                "beneficiary_relation": ("子女" if other and p["benefit_type"] == "子女教育"
                                         else "本人"),
                "beneficiary_name": e["emp_name"] if not other else f"{e['emp_name'][:1]}某",
                "claim_count": rng.randint(0, 6) if granted else 0,
                "claim_amount": used,
                "is_carryover": 0,
            })
    return rows


# ============================================================
# 七、离职（PTL27-PTL31）
# ============================================================
# 花名册 PPL01 里既有在职也有已离职（1500 人，5 年累计），
# 所以离职台账不是"造"出来的，而是把 PPL01 的离职事实还原成流程单据：
#   · emp_id / org_id / 职级 / 入职日 全部继承 PPL01，不另造人
#   · termination_date 就是 PTL27.last_work_date，两者必须同一天
#   · termination_type / termination_reason 反推 PTL27 的离职类型与原因分类
# 这样"离职率""主动离职占比""可避免流失"这些指标才对得上花名册。
REASON_FROM_TERM = {
    "个人发展": [("晋升受限", 0.34), ("业务前景", 0.24), ("继续深造", 0.10),
                 ("薪酬不具竞争力", 0.22), ("被竞对挖角", 0.10)],
    "组织调整": [("业务调整裁员", 0.78), ("薪酬不具竞争力", 0.10),
                 ("管理风格", 0.12)],
    "合同到期": [("合同到期", 0.92), ("其他", 0.08)],
    "绩效不达标": [("绩效不达标", 0.86), ("工作强度", 0.14)],
    "家庭原因": [("家庭原因", 0.58), ("通勤与异地", 0.24), ("健康原因", 0.18)],
    "达到退休年龄": [("其他", 1.0)],
}
# PPL01.termination_type 的取值是「主动辞职/协商解除/合同到期不续/公司裁员/退休」，
# 必须逐个别名对上 PTL27.resignation_type 的枚举，不能靠 .get(default=主动离职) 兜底：
# 漏掉「公司裁员」会让 98 名被裁的人显示成主动离职——他们的离职补偿该是 N+1
# 而不是 N，挽留动作也不该出现在他们身上。这类错在仲裁里是硬伤。
TYPE_FROM_TERM = {
    "主动辞职": "主动离职", "主动离职": "主动离职",
    "协商解除": "协商解除",
    "公司辞退": "公司辞退", "公司裁员": "组织裁撤",
    "合同到期不续": "合同到期不续签", "合同到期不续签": "合同到期不续签",
    "其他": "主动离职", "退休": "退休",
}
EXTERNAL_OPP = [("同行业竞对", 0.44), ("跨行业", 0.21), ("创业", 0.06),
                ("体制内", 0.05), ("继续教育", 0.06), ("休息间隔", 0.11),
                ("无外部机会", 0.07)]
HANDOVER_TYPES = ["工作事项", "项目资料", "客户关系", "代码与文档库", "账号与权限",
                  "办公资产", "门禁卡与工牌", "合同与档案", "财务借款",
                  "设备与软件许可", "知识产权归属"]

MODULE_CITY = {"LE-BJ-001": "北京", "LE-SH-002": "上海", "LE-SZ-003": "深圳",
               "LE-HK-004": "香港"}


def _org_index(ctx):
    idx = ctx.get("_org_index")
    if idx is None:
        idx = {n["org_id"]: n for n in ctx.get("nodes", [])}
        ctx["_org_index"] = idx
    return idx


def _emp_index(ctx):
    """emp_id -> 员工字典（含已离职人员，字段是 PPL01 的行）。"""
    idx = ctx.get("_emp_index")
    if idx is not None:
        return idx
    idx = {}
    for e in ctx.get("employees", []):
        idx[e["emp_id"]] = e
    ppl = (ctx.get("tables") or {}).get("PPL01", {}).get("rows") or []
    orgs = _org_index(ctx)
    for r in ppl:
        eid = r.get("emp_id")
        if not eid or eid in idx:
            continue
        e = dict(r)
        e["_org"] = orgs.get(e.get("org_id"), {})
        e["_is_leaver"] = str(e.get("emp_status")) == "已离职"
        idx[eid] = e
    ctx["_emp_index"] = idx
    return idx


def _hrbp_for(org_id, ctx):
    """给某个组织找一个真实的 HRBP 工号。

    离职员工在 PPL01 里的 hrbp_emp_id 往往是空的（人已不在花名册），
    但离职单的 hr_bp_id 是必填项——按组织向上回溯 ORG13 的绑定记录，
    找不到再用全公司 HRBP 兜底，保证指向真实员工。
    """
    cache = ctx.get("_hrbp_cache")
    if cache is None:
        cache = {}
        for b in (ctx.get("hrg_bindings") or []):
            oid = b.get("org_id")
            eid = b.get("hrg_emp_id")
            if oid and eid and oid not in cache:
                cache[oid] = eid
        ctx["_hrbp_cache"] = cache
    orgs = _org_index(ctx)
    oid = org_id
    seen = 0
    while oid and seen < 8:
        hit = cache.get(oid)
        if hit:
            return hit
        node = orgs.get(oid) or {}
        oid = node.get("parent_org_id")
        seen += 1
    pool = ctx.get("_hrbp_pool")
    if pool is None:
        pool = [e["emp_id"] for e in ctx.get("employees", [])
                if e["_org"]["func_tag"] == "hr"]
        ctx["_hrbp_pool"] = pool
    return ctx["rng"].choice(pool) if pool else ""


def _func_tag(e):
    org = e.get("_org") or {}
    return org.get("func_tag") or "corp"


def _as_date(v):
    if isinstance(v, date):
        return v
    try:
        return date.fromisoformat(str(v)[:10])
    except Exception:
        return None


def build_resignations(ctx):
    """PTL27 离职申请：逐条还原 PPL01 里 1500 名离职员工的最后一次离职。

    挽留只对 A/S 档、非低职级的主动离职发生（对 C 档做挽留是浪费预算）；
    通知期按类型分：主动离职 30 天、协商与裁撤 0~30 天、试用期不合格 3 天。
    """
    rng = ctx["rng"]
    emp_idx = _emp_index(ctx)
    latest = ctx.get("_perf_latest", {})
    leavers = [e for e in emp_idx.values()
               if str(e.get("emp_status")) == "已离职"
               and _as_date(e.get("termination_date"))]
    leavers.sort(key=lambda e: (_as_date(e["termination_date"]), e["emp_id"]))
    rows = []
    for seq, e in enumerate(leavers, start=1):
        term = _as_date(e["termination_date"])
        hire = _as_date(e["hire_date"]) or max(C.FOUNDED,
                                               term - timedelta(days=400))
        ttype = str(e.get("termination_type") or "主动离职")
        treason = str(e.get("termination_reason") or "个人发展")
        tenure = max(1, K.months_between(hire, term))
        grade = e.get("grade_code") or "P4"
        gi = GRADE_INDEX.get(grade, 4)
        # 试用期不合格：司龄不足 6 个月且被公司辞退
        if ttype == "公司辞退" and tenure <= 6:
            rtype = "试用期不合格"
        else:
            rtype = TYPE_FROM_TERM.get(ttype, "主动离职")
        reason = _weighted(rng, REASON_FROM_TERM.get(treason,
                                                     [("其他", 1.0)]))
        if rtype == "主动离职":
            notice = 30
        elif rtype == "试用期不合格":
            notice = 3
        elif rtype in ("合同到期不续签", "退休"):
            notice = 30
        else:
            notice = rng.choice([0, 7, 15, 30])
        apply_date = term - timedelta(days=notice)
        if apply_date < C.FOUNDED:
            apply_date = C.FOUNDED
            notice = max(0, (term - apply_date).days)
        perf = latest.get(e["emp_id"], "B")
        # 挽留动作
        retain_try = (rtype == "主动离职" and perf in ("S", "A") and gi >= 4
                      and rng.random() < 0.58)
        if not retain_try:
            retain_result, exit_status = "无需挽留", "已办结"
        else:
            retain_result = _weighted(rng, [("挽留失败", 0.70),
                                            ("员工拒绝沟通", 0.22),
                                            ("挽留成功", 0.08)])
            exit_status = ("已回流（撤销离职）" if retain_result == "挽留成功"
                           else "已办结")
        if retain_result == "挽留成功":
            reason_clean = "经挽留撤回离职申请"
        elif retain_result == "员工拒绝沟通":
            reason_clean = f"{reason}；员工不愿透露更多"
        else:
            reason_clean = f"{reason}；" + {
                "薪酬不具竞争力": "外部涨幅约 25%~40%",
                "晋升受限": "近两年未获晋升机会",
                "管理风格": "与直接主管协作存在摩擦",
                "工作强度": "连续三个月加班超 60 小时/月",
                "被竞对挖角": "同行业头部公司定向挖角",
            }.get(reason, "已与员工确认")
        avoidable = reason in ("薪酬不具竞争力", "晋升受限", "管理风格",
                               "工作强度", "通勤与异地", "被竞对挖角")
        dept_func = _func_tag(e)
        rows.append({
            "resignation_id": f"RSG{seq:05d}",
            "emp_id": e["emp_id"],
            "org_id": e.get("org_id") or "",
            "job_level_code": grade,
            "tenure_months": tenure,
            "resignation_type": rtype,
            "reason_category": reason,
            "reason_detail": reason_clean,
            "apply_date": apply_date,
            "last_work_date": term,
            "notice_days": notice,
            "is_notice_waived": 1 if notice == 0 else 0,
            "manager_id": e.get("direct_manager_id") or "",
            "hr_bp_id": (e.get("hrbp_emp_id")
                         or _hrbp_for(e.get("org_id"), ctx)),
            "is_retained_attempt": 1 if retain_try else 0,
            "retain_result": retain_result,
            "is_avoidable": 1 if (avoidable and rtype == "主动离职") else 0,
            "is_key_position": 1 if e.get("is_key_position") in (1, "1", True) else 0,
            "is_noncompete": 1 if (e.get("is_key_position") in (1, "1", True)
                                   or gi >= 7) else 0,
            "approval_status": ("已批准" if rng.random() < 0.965
                                else ("待交接" if rng.random() < 0.6
                                      else "待HR审批")),
            "approval_time": min(term, C.REF_DATE)
                             - timedelta(days=rng.randint(0, max(0, notice))),
            "exit_status": exit_status,
            "_func": dept_func,
        })
    return rows


def build_exit_interviews(ctx, resign_rows):
    """PTL28 离职面谈：已办结离职的 87% 有面谈记录。

    分项满意度必须与主因自洽：因薪酬走的人薪酬分必须在 2 分以下，
    否则一眼假。主动离职者还会给出外部机会类型与期望涨幅。
    """
    rng = ctx["rng"]
    rows = []
    seq = 0
    for rs in resign_rows:
        if rs["exit_status"] == "已回流（撤销离职）":
            continue
        if rng.random() > 0.87:
            continue
        seq += 1
        reason = rs["reason_category"]
        avoid = rs["is_avoidable"] == 1

        def sc(base, penal):
            return int(_clamp(round(rng.gauss(base - penal, 0.85)), 1, 5))

        pay_pen = {"薪酬不具竞争力": 1.8, "被竞对挖角": 1.2}.get(reason, 0.25)
        growth_pen = 1.6 if reason == "晋升受限" else 0.35
        mgmt_pen = {"管理风格": 1.7, "工作强度": 0.8}.get(reason, 0.3)
        culture_pen = {"管理风格": 1.0, "工作强度": 0.9,
                       "通勤与异地": 0.5}.get(reason, 0.3)
        s_pay = sc(3.3, pay_pen)
        s_growth = sc(3.1, growth_pen)
        s_mgmt = sc(3.4, mgmt_pen)
        s_culture = sc(3.5, culture_pen)
        overall = int(_clamp(round((s_pay + s_growth + s_mgmt + s_culture) / 4.0
                                  + rng.gauss(0, 0.35)), 1, 5))
        rtype = rs["resignation_type"]
        if rtype == "主动离职":
            external = _weighted(rng, EXTERNAL_OPP)
        else:
            external = "无外部机会" if rng.random() < 0.62 else _weighted(rng, EXTERNAL_OPP)
        if reason in ("薪酬不具竞争力", "被竞对挖角"):
            expect = round(rng.uniform(15, 45), 1)
        elif external == "无外部机会":
            expect = 0.0
        else:
            expect = round(rng.uniform(5, 30), 1)
        rows.append({
            "exit_interview_id": f"EXI{seq:05d}",
            "resignation_id": rs["resignation_id"],
            "emp_id": rs["emp_id"],
            "interview_round": 1 if rng.random() < 0.89 else 2,
            "interview_date": min(rs["last_work_date"], C.REF_DATE)
                              - timedelta(days=rng.randint(0, 7)),
            "interviewer_id": rs["hr_bp_id"] or rs["manager_id"],
            "interview_mode": _weighted(rng, [("线下面谈", 0.44), ("视频面谈", 0.36),
                                              ("电话面谈", 0.12), ("问卷填写", 0.08)]),
            "is_accepted": 0 if (avoid and rng.random() < 0.22) else 1,
            "primary_reason": reason,
            "secondary_reason": _weighted(rng, [(k, v) for k, v in
                                                REASON_SECONDARY.get(reason,
                                                                     [("其他", 1.0)])]),
            "external_opportunity": external,
            "salary_increase_expect": expect,
            "overall_satisfaction": overall,
            "satisfaction_pay": s_pay,
            "satisfaction_growth": s_growth,
            "satisfaction_management": s_mgmt,
            "satisfaction_culture": s_culture,
            "improvement_suggestion": _exit_suggestion(rng, reason),
            "is_open_to_rehire": 1 if (overall >= 3 and rs["is_noncompete"] == 0
                                       and rng.random() < 0.58) else 0,
            "is_blacklisted": 1 if reason in ("违纪解除", "绩效不达标") and rng.random() < 0.55
                              else 0,
            "interview_conclusion": _weighted(rng, [("已充分沟通", 0.85),
                                                    ("员工回避", 0.09),
                                                    ("需二次面谈", 0.04),
                                                    ("需管理层介入", 0.02)]),
        })
    return rows


REASON_SECONDARY = {
    "薪酬不具竞争力": [("晋升受限", 0.30), ("工作强度", 0.24), ("管理风格", 0.20),
                       ("业务前景", 0.16), ("通勤与异地", 0.10)],
    "晋升受限": [("薪酬不具竞争力", 0.34), ("管理风格", 0.26), ("业务前景", 0.24),
                 ("工作强度", 0.16)],
    "管理风格": [("薪酬不具竞争力", 0.28), ("工作强度", 0.28), ("晋升受限", 0.24),
                 ("业务前景", 0.20)],
    "工作强度": [("薪酬不具竞争力", 0.34), ("健康原因", 0.22), ("管理风格", 0.24),
                 ("通勤与异地", 0.20)],
    "业务前景": [("薪酬不具竞争力", 0.32), ("晋升受限", 0.28), ("管理风格", 0.22),
                 ("工作强度", 0.18)],
    "通勤与异地": [("家庭原因", 0.40), ("薪酬不具竞争力", 0.30), ("工作强度", 0.30)],
    "家庭原因": [("通勤与异地", 0.36), ("工作强度", 0.28), ("薪酬不具竞争力", 0.36)],
    "继续深造": [("晋升受限", 0.44), ("业务前景", 0.32), ("其他", 0.24)],
    "健康原因": [("工作强度", 0.56), ("管理风格", 0.24), ("其他", 0.20)],
    "被竞对挖角": [("薪酬不具竞争力", 0.52), ("晋升受限", 0.28), ("业务前景", 0.20)],
    "绩效不达标": [("管理风格", 0.38), ("晋升受限", 0.32), ("工作强度", 0.30)],
    "违纪解除": [("其他", 1.0)],
    "业务调整裁员": [("业务前景", 0.52), ("其他", 0.28), ("薪酬不具竞争力", 0.20)],
    "合同到期": [("薪酬不具竞争力", 0.40), ("业务前景", 0.34), ("其他", 0.26)],
    "其他": [("薪酬不具竞争力", 0.30), ("家庭原因", 0.26), ("晋升受限", 0.24),
             ("工作强度", 0.20)],
}

EXIT_SUGGESTIONS = {
    "薪酬不具竞争力": "希望年度调薪与市场分位挂钩，核心岗位增设保留奖金",
    "晋升受限": "建议明确 P6 以上晋升窗口期，减少「等名额」的不确定性",
    "管理风格": "建议对新任管理者做 90 天管理辅导与向上反馈机制",
    "工作强度": "建议评估项目排期资源缺口，避免长期加班常态化",
    "业务前景": "希望管理层更早同步业务策略调整，减少信息真空",
    "通勤与异地": "建议开放更多远程/混合办公名额",
    "家庭原因": "希望离职流程更简化，交接期可弹性安排",
    "继续深造": "希望保留人才库联系，毕业后优先回流",
    "健康原因": "建议补充商业保险覆盖门诊与体检项目",
    "被竞对挖角": "关键岗位需要提前做保留面谈与股权覆盖",
    "绩效不达标": "希望改进目标更具体，中期检查更及时",
    "违纪解除": "无",
    "业务调整裁员": "希望补偿方案与再就业推荐更透明",
    "合同到期": "建议合同到期前 60 天启动续签沟通",
    "其他": "无特别建议",
}


def _exit_suggestion(rng, reason):
    base = EXIT_SUGGESTIONS.get(reason) or "无特别建议"
    if rng.random() < 0.17:
        return base + "；另希望优化入职引导流程"
    return base


def build_handovers(ctx, resign_rows):
    """PTL29 离职交接：交接项按职能裁剪。

    研发交代码与权限、销售交客户关系、财务交印章与借款。
    账号类缺失率最高（没人盯），资产缺失才涉及赔偿。
    """
    rng = ctx["rng"]
    emp_idx = _emp_index(ctx)
    orgs = _org_index(ctx)
    rows = []
    seq = 0
    peers_by_org = defaultdict(list)
    for e in ctx["employees"]:
        peers_by_org[e.get("org_id")].append(e)
    for rs in resign_rows:
        if rs["exit_status"] == "已回流（撤销离职）":
            continue
        e = emp_idx.get(rs["emp_id"]) or {}
        func = _func_tag(e) if e else "corp"
        if func in ("tech", "algo", "data", "sre", "sec", "qa"):
            types = ["工作事项", "项目资料", "代码与文档库", "账号与权限",
                     "办公资产", "门禁卡与工牌", "设备与软件许可", "知识产权归属"]
        elif func in ("sales", "presales", "cs", "channel", "bizops"):
            types = ["工作事项", "客户关系", "合同与档案", "账号与权限",
                     "办公资产", "财务借款", "门禁卡与工牌"]
        elif func in ("fin", "legal", "hr", "admin"):
            types = ["工作事项", "合同与档案", "印章与证照", "账号与权限",
                     "财务借款", "办公资产", "门禁卡与工牌"]
        else:
            types = ["工作事项", "项目资料", "账号与权限", "办公资产",
                     "门禁卡与工牌"]
        mates = [p for p in peers_by_org.get(rs["org_id"], [])
                 if p.get("emp_id") != rs["emp_id"]]
        mate = rng.choice(mates)["emp_id"] if mates else rs["manager_id"]
        for t in types:
            seq += 1
            n_items = {"工作事项": rng.randint(6, 14), "项目资料": rng.randint(3, 9),
                       "客户关系": rng.randint(2, 7), "代码与文档库": rng.randint(4, 12),
                       "账号与权限": rng.randint(5, 16), "办公资产": rng.randint(1, 4),
                       "门禁卡与工牌": 2, "印章与证照": rng.randint(1, 3),
                       "合同与档案": rng.randint(2, 8), "财务借款": rng.randint(1, 2),
                       "设备与软件许可": rng.randint(2, 6),
                       "知识产权归属": rng.randint(1, 3)}.get(t, 3)
            miss_rate = 0.26 if t in ("账号与权限", "设备与软件许可") else 0.10
            missing = 0
            if rng.random() < miss_rate:
                missing = rng.randint(1, max(1, n_items // 4))
            actual = n_items - missing
            if missing == 0:
                hstatus = "已完成"
            elif actual >= n_items * 0.6:
                hstatus = "部分完成"
            else:
                hstatus = "存在缺失"
            asset = t in ("办公资产", "设备与软件许可", "门禁卡与工牌")
            comp = _round2(missing * rng.uniform(120, 900)) if (missing and asset) else 0.0
            rows.append({
                "handover_id": f"HOV{seq:06d}",
                "resignation_id": rs["resignation_id"],
                "emp_id": rs["emp_id"],
                "handover_type": t,
                "handover_to_emp_id": mate or "",
                "expected_items": _jdump({"type": t, "count": n_items,
                                          "deadline": str(rs["last_work_date"])}),
                "actual_items": _jdump({"type": t, "done": actual,
                                        "missing": missing}),
                "handover_status": hstatus,
                "complete_time": min(rs["last_work_date"], C.REF_DATE)
                                 - timedelta(days=rng.randint(0, 3)),
                "missing_count": missing,
                "missing_note": (f"{missing} 项{t}未交回，已通知 IT/行政跟进"
                                 if missing else ""),
                "is_compensation_needed": 1 if comp else 0,
                "compensation_amount": comp,
                "account_disabled": ("已禁用" if t == "账号与权限" and missing == 0
                                     else ("待禁用" if t == "账号与权限"
                                           else "不适用")),
                "account_disabled_time": (min(rs["last_work_date"], C.REF_DATE)
                                          if t == "账号与权限" and missing == 0 else None),
                "confirm_by": rs["manager_id"],
            })
    return rows


def build_severances(ctx, resign_rows, salary_map):
    """PTL30 离职补偿：N / N+1 / 2N 三种口径。

    经济补偿 = min(司龄,12) × min(月薪, 社平三倍)，这是《劳动合同法》第 47 条；
    免税额度同样是社平三倍 × 年限。主动离职原则上不给补偿，但未休年假必须折算。
    """
    rng = ctx["rng"]
    emp_idx = _emp_index(ctx)
    rows = []
    seq = 0
    CAP_BASE = 3 * 13000.0          # 社平工资三倍（示例：北京 2025 社平 13000）
    for rs in resign_rows:
        e = emp_idx.get(rs["emp_id"]) or {}
        pay = salary_map.get(rs["emp_id"])
        if not pay:
            continue
        monthly = pay["monthly_fixed"]
        yrs = max(0.5, round(rs["tenure_months"] / 12.0, 1))
        rtype = rs["resignation_type"]
        need = []
        if rtype == "公司辞退":
            need.append("违法解除赔偿金2N")
        elif rtype == "组织裁撤":
            need.append("经济补偿金N+1")
        elif rtype in ("协商解除", "合同到期不续签", "试用期不合格"):
            need.append("经济补偿金N")
        if rng.random() < 0.74:
            need.append("未休年假折算")
        if rs["is_noncompete"] == 1 and rng.random() < 0.32:
            need.append("竞业限制补偿")
        if not need:
            continue
        for stype in need:
            seq += 1
            capped = 0
            months = 0.0
            if stype in ("经济补偿金N", "经济补偿金N+1"):
                months = min(yrs, 12.0)
                capped = 1 if monthly > CAP_BASE else 0
                amount = _round2(min(monthly, CAP_BASE) * months)
                if stype == "经济补偿金N+1":
                    amount = _round2(amount + monthly)
            elif stype == "违法解除赔偿金2N":
                months = min(yrs, 12.0) * 2
                capped = 1 if monthly > CAP_BASE else 0
                amount = _round2(min(monthly, CAP_BASE) * months)
            elif stype == "未休年假折算":
                days = rng.randint(1, 12)
                amount = _round2(monthly / 21.75 * days * 2)
            else:                                     # 竞业限制补偿
                months = float(rng.choice([3, 6, 12]))
                amount = _round2(monthly * 0.30 * months)
            exempt = _round2(min(amount, CAP_BASE * min(yrs, 12.0)))
            taxable = _round2(max(0.0, amount - exempt))
            tax = _round2(taxable * 0.10)
            rows.append({
                "severance_id": f"SEV{seq:05d}",
                "resignation_id": rs["resignation_id"],
                "emp_id": rs["emp_id"],
                "legal_entity_code": (e.get("legal_entity_code") or "LE-BJ-001"),
                "severance_type": stype,
                "calc_base": _round2(monthly),
                "months": _round2(months),
                "severance_amount": amount,
                "is_capped": capped,
                "tax_exempt_amount": exempt,
                "taxable_amount": taxable,
                "tax_amount": tax,
                "net_amount": _round2(amount - tax),
                "payment_method": _weighted(rng, [("随最后一期工资发放", 0.60),
                                                  ("单独一次性支付", 0.32),
                                                  ("分期支付", 0.06),
                                                  ("仲裁裁决支付", 0.02)]),
                "pay_date": min(rs["last_work_date"] + timedelta(days=15), C.REF_DATE),
                "agreement_sign_date": min(rs["last_work_date"], C.REF_DATE)
                                       - timedelta(days=rng.randint(0, 10)),
                "has_waiver_clause": 1 if rtype in ("协商解除", "公司辞退", "组织裁撤") else 0,
                "noncompete_monthly_amount": _round2(monthly * 0.30)
                                             if stype == "竞业限制补偿" else 0.0,
                "noncompete_months": int(months) if stype == "竞业限制补偿" else 0,
                "approval_no": f"SEA{batch_tag(rs)}{seq:05d}",
                "severance_status": _weighted(rng, [("已支付", 0.88), ("待支付", 0.08),
                                                    ("已审批", 0.04)]),
            })
    return rows


def batch_tag(rs):
    d = rs["last_work_date"]
    return f"{d.year}{d.month:02d}"


def build_rehires(ctx, resign_rows, salary_map):
    """PTL31 返聘：PPL01 标记 is_rehire=1 的人（74 人）回流过。

    数据上必须是「上一段离职 → gap 天 → 再次入职」，所以这里给每个回流者
    额外补一条"上一段离职"的 PTL27 记录，返聘单指向它。
    """
    rng = ctx["rng"]
    emp_idx = _emp_index(ctx)
    orgs = _org_index(ctx)
    rows = []
    extra_resign = []
    seq = 0
    base_seq = len(resign_rows)
    cands = [e for e in _emp_index(ctx).values()
             if e.get("is_rehire") in (1, "1", True)]
    cands.sort(key=lambda e: e["emp_id"])
    for e in cands:
        hire = _as_date(e["hire_date"])
        if not hire:
            continue
        gap = rng.randint(75, 480)
        prev_exit = hire - timedelta(days=gap)
        if prev_exit - timedelta(days=400) < C.FOUNDED:
            continue
        seq += 1
        base_seq += 1
        prev_apply = prev_exit - timedelta(days=30)
        extra_resign.append({
            "resignation_id": f"RSG{base_seq:05d}",
            "emp_id": e["emp_id"],
            "org_id": e["org_id"],
            "job_level_code": e["grade_code"],
            "tenure_months": rng.randint(8, 30),
            "resignation_type": "主动离职",
            "reason_category": _weighted(rng, [("晋升受限", 0.34),
                                              ("薪酬不具竞争力", 0.30),
                                              ("家庭原因", 0.20),
                                              ("继续深造", 0.16)]),
            "reason_detail": "上一段任职离职，后经召回重新入职",
            "apply_date": prev_apply,
            "last_work_date": prev_exit,
            "notice_days": 30,
            "is_notice_waived": 0,
            "manager_id": e.get("direct_manager_id") or "",
            "hr_bp_id": (e.get("hrbp_emp_id")
                         or _hrbp_for(e.get("org_id"), ctx)),
            "is_retained_attempt": 1,
            "retain_result": "挽留失败",
            "is_avoidable": 1,
            "is_key_position": 1 if e.get("is_key_position") in (1, "1", True) else 0,
            "is_noncompete": 0,
            "approval_status": "已批准",
            "approval_time": prev_exit,
            "exit_status": "已办结",
            "_func": _func_tag(e),
        })
        pay = salary_map.get(e["emp_id"])
        if not pay:
            continue
        pre = _round2(pay["monthly_fixed"] / (1 + rng.uniform(0.04, 0.30)))
        rows.append({
            "rehire_id": f"RH{seq:04d}",
            "emp_id": e["emp_id"],
            "resignation_id": f"RSG{base_seq:05d}",
            "rehire_type": _weighted(rng, [("离职回流", 0.66), ("并购方人员转入", 0.12),
                                           ("外包转内部", 0.10),
                                           ("实习生转正回流", 0.08),
                                           ("关联公司调入", 0.04)]),
            "source_channel": _weighted(rng, [("原部门主动召回", 0.42),
                                              ("员工主动应聘", 0.26),
                                              ("内推", 0.18), ("人才库激活", 0.10),
                                              ("猎头", 0.04)]),
            "rehire_date": hire,
            "gap_days": gap,
            "is_tenure_continued": 0,
            "continued_tenure_months": 0,
            "org_id": e["org_id"],
            "position_id": e["position_id"],
            "pre_exit_salary": pre,
            "rehire_salary": pay["monthly_fixed"],
            "salary_change_pct": round((pay["monthly_fixed"] / pre - 1) * 100, 2),
            "probation_months": 0 if rng.random() < 0.6 else 3,
            "last_perf_grade": _weighted(rng, [("S", 0.09), ("A", 0.45),
                                               ("B", 0.42), ("C", 0.04)]),
            "new_perf_grade": "",
            "needs_noncompete": 1 if rng.random() < 0.22 else 0,
            "rehire_status": ("已转正" if (C.REF_DATE - hire).days > 210
                              else "试用期中"),
            "approval_no": f"RHA{seq:04d}",
        })
    return rows, extra_resign


# ============================================================
# 八、继任与个人发展（PTL33 / PTL34）
# ============================================================
IDP_TYPES = [("晋升准备", 0.28), ("专业深耕", 0.22), ("管理转型", 0.14),
             ("关键岗位继任", 0.13), ("绩效改进", 0.12), ("横向拓展", 0.07),
             ("新员工融入", 0.03), ("国际化外派准备", 0.01)]
READINESS = [("立即可接任(0-1年)", 0.14), ("1-2年可接任", 0.31),
             ("2-3年可接任", 0.28), ("3年以上", 0.19), ("暂不具备", 0.08)]
IDP_GOALS = {
    "晋升准备": ["独立负责一条业务线的年度目标", "带 3 人以上小组完成交付",
                 "主导一次跨部门专项"],
    "专业深耕": ["在推荐系统方向形成方法论沉淀", "取得一项领域内专利或论文",
                 "成为团队内该技术栈的最终裁决人"],
    "管理转型": ["完成管理基础课并带教 2 名新人", "独立主持季度复盘会",
                 "通过 360 反馈将管理评分提升到 4 分以上"],
    "关键岗位继任": ["在现任休假期间代理岗位职责 4 周", "补齐财务与合规知识短板",
                     "完成该岗位全部关键决策的旁听与复盘"],
    "绩效改进": ["把关键目标达成率提升到 85% 以上", "消除连续两个月的延期交付",
                 "完成主管指定的 3 项能力补强"],
    "横向拓展": ["在产品侧完成一次完整的需求到上线闭环", "轮岗 3 个月并输出复盘"],
    "新员工融入": ["30 天内独立交付第一个需求", "完成全部合规与安全培训"],
    "国际化外派准备": ["英语达到工作沟通流利水平", "熟悉当地劳动法与税务基础"],
}
COMPETENCY_POOL = ["结构化表达", "跨部门协作", "业务洞察", "数据分析", "项目管理",
                   "团队带教", "技术深度", "客户沟通", "英文工作能力", "合规意识"]
ACTION_POOL = ["在线课程学习", "导师 1v1 辅导", "参与重点项目", "轮岗实践",
               "外部行业会议", "内部讲师授课", "读书与复盘输出", "跨部门 shadow"]


def build_idps(ctx, review_index):
    """PTL34 个人发展计划：S/A 档、PIP 对象、继任候选人、2026 新入职各一套。

    里程碑完成率不是拍脑袋的随机数，而是 done/milestone_count，
    中期回顾结论与完成率必须自洽（完成率 30% 却说"超出预期"就是脏数据）。
    """
    rng = ctx["rng"]
    emp_by = ctx["_emp_index"]
    rows = []
    seq = 0
    pool = []
    for e in ctx["employees"]:
        g = review_index.get(e["emp_id"], "B")
        gi = GRADE_INDEX.get(e["grade_code"], 4)
        if g in ("S", "A") and gi >= 3:
            pool.append((e, "晋升准备" if gi >= 5 else "专业深耕", 1.0))
        elif e.get("is_key_position"):
            pool.append((e, "关键岗位继任", 0.85))
        elif g == "C":
            pool.append((e, "绩效改进", 0.75))
        elif e["emp_status"] == "试用":
            pool.append((e, "新员工融入", 0.45))
        elif rng.random() < 0.06:
            pool.append((e, _weighted(rng, [("横向拓展", 0.5), ("管理转型", 0.3),
                                            ("国际化外派准备", 0.2)]), 0.4))
    seen = set()
    for e, idp_type, _w in pool:
        if e["emp_id"] in seen:
            continue
        seen.add(e["emp_id"])
        seq += 1
        # 周期：以离职/入职时间锚定，取入职后第一个完整年度
        cycle_year = max(2023, min(2026, e["hire_date"].year + 1))
        start = date(cycle_year, 1, 1) if cycle_year > e["hire_date"].year \
            else e["hire_date"]
        end = date(cycle_year, 12, 31)
        if end > C.REF_DATE:
            end = C.REF_DATE
        if start > end:
            start = max(FOUNDED_D, end - timedelta(days=180))
        n_ms = rng.randint(3, 6)
        elapsed = (min(C.REF_DATE, end) - start).days / max(1, (end - start).days)
        done = int(round(n_ms * _clamp(elapsed * rng.uniform(0.55, 1.15), 0, 1)))
        rate = round(done / n_ms * 100, 1)
        if rate >= 95:
            mid = "超出预期"
        elif rate >= 65:
            mid = "符合预期"
        elif rate >= 35:
            mid = "落后于计划"
        else:
            mid = "需调整方向"
        if end >= C.REF_DATE and rate < 95:
            final = ""
            status = "执行中"
        else:
            if rate >= 92:
                final, status = "达成并可晋升", "已完成"
            elif rate >= 70:
                final, status = "达成", "已完成"
            elif rate >= 40:
                final, status = "部分达成", "已完成"
            else:
                final, status = "未达成", "已完成"
        gaps = rng.sample(COMPETENCY_POOL, rng.randint(2, 3))
        acts = []
        for i in range(n_ms):
            acts.append({"seq": i + 1,
                         "action": rng.choice(ACTION_POOL),
                         "due": str(add_months_safe(start, i * 2)),
                         "done": i < done})
        mentor = e["direct_manager_id"] or e["hrbp_emp_id"]
        target_pos = e["position_id"]
        rows.append({
            "idp_id": f"IDP{seq:05d}",
            "emp_id": e["emp_id"],
            "idp_cycle": f"IDP-{cycle_year}",
            "target_position_id": target_pos,
            "idp_type": idp_type,
            "competency_gap": _jdump({"gaps": gaps,
                                      "assessed_by": mentor,
                                      "assess_date": str(start)}),
            "development_goal": _weighted(rng, [(g, 1.0) for g in
                                                IDP_GOALS.get(idp_type,
                                                              IDP_GOALS["专业深耕"])]),
            "action_items": _jdump(acts),
            "mentor_id": mentor,
            "start_date": start,
            "end_date": end,
            "milestone_count": n_ms,
            "done_milestone_count": done,
            "completion_rate": rate,
            "mid_review_result": mid,
            "final_review_result": final,
            "is_promoted": 1 if (final == "达成并可晋升" and rng.random() < 0.42) else 0,
            "idp_status": status,
            "employee_confirm_time": start + timedelta(days=rng.randint(0, 5)),
        })
    return rows


def add_months_safe(d, n):
    y, m = d.year + (d.month - 1 + n) // 12, (d.month - 1 + n) % 12 + 1
    try:
        return date(y, m, d.day)
    except ValueError:
        return date(y, m, 28)


def build_succession(ctx, idps, salary_map, review_index):
    """PTL33 继任计划：每个关键岗位 2-3 名候选人，按就绪度排序。

    继任不是"每个岗位都有备胎"——真实情况是关键岗位覆盖率 60~75%，
    越是难招的岗位（算法/安全/法务）越可能只有一个候选人甚至空缺。
    """
    rng = ctx["rng"]
    emp_by = ctx["_emp_index"]
    idp_by_emp = {}
    for r in idps:
        idp_by_emp.setdefault(r["emp_id"], r["idp_id"])
    # 关键岗位：编制上的关键岗 + 管理岗
    key_positions = [p for p in ctx["positions"]
                     if p.get("is_key_position") or p.get("position_type") == "管理岗"]
    rng.shuffle(key_positions)
    rows = []
    seq = 0
    covered_positions = 0
    for pos in key_positions:
        incumbent = None
        for e in ctx["employees"]:
            if e["position_id"] == pos["position_id"]:
                incumbent = e
                break
        if not incumbent:
            continue
        org_id = pos["org_id"]
        # 候选人池：同组织、职级差 1 档以内
        gi = GRADE_INDEX.get(incumbent["grade_code"], 5)
        pool = [e for e in ctx["employees"]
                if e["org_id"] == org_id and e["emp_id"] != incumbent["emp_id"]
                and abs(GRADE_INDEX.get(e["grade_code"], 5) - gi) <= 1]
        if not pool:
            # 同组织没人：从上级组织里找（虚线汇报的人）
            pool = [e for e in ctx["employees"]
                    if e["emp_id"] != incumbent["emp_id"]
                    and abs(GRADE_INDEX.get(e["grade_code"], 5) - gi) <= 0]
        if not pool:
            continue
        # 覆盖率 68%：剩下的岗位暂时没有合格候选人
        if rng.random() > 0.68:
            continue
        covered_positions += 1
        rng.shuffle(pool)
        pool.sort(key=lambda x: -(review_index.get(x["emp_id"], "B") == "S") * 2
                  - (review_index.get(x["emp_id"], "B") == "A"))
        n_succ = min(len(pool), rng.choice([1, 2, 2, 3]))
        for rank in range(1, n_succ + 1):
            succ = pool[rank - 1]
            seq += 1
            gi_s = GRADE_INDEX.get(succ["grade_code"], 5)
            gap_n = max(0, gi - gi_s)
            readiness = ("立即可接任(0-1年)" if gap_n == 0 and rank == 1
                         else _weighted(rng, READINESS[1:]))
            score = {"立即可接任(0-1年)": rng.uniform(85, 96),
                     "1-2年可接任": rng.uniform(70, 85),
                     "2-3年可接任": rng.uniform(55, 72),
                     "3年以上": rng.uniform(38, 58),
                     "暂不具备": rng.uniform(15, 38)}[readiness]
            risk = _weighted(rng, [("高", 0.18), ("中", 0.44), ("低", 0.38)])
            rows.append({
                "succession_id": f"SUC{seq:05d}",
                "key_position_id": pos["position_id"],
                "position_name": pos["position_name"],
                "incumbent_emp_id": incumbent["emp_id"],
                "incumbent_risk": risk,
                "successor_emp_id": succ["emp_id"],
                "rank_no": rank,
                "readiness": readiness,
                "readiness_score": round(score, 1),
                "gap_items": _jdump({"level_gap": gap_n,
                                     "gaps": rng.sample(COMPETENCY_POOL,
                                                        rng.randint(1, 3))}),
                "idp_id": idp_by_emp.get(succ["emp_id"], ""),
                "org_id": org_id,
                "is_internal": 1 if rng.random() < 0.94 else 0,
                "assess_date": date(2026, 6, 30) if rng.random() < 0.6
                               else date(2025, 12, 31),
                "review_status": _weighted(rng, [("已通过", 0.72), ("待评审", 0.16),
                                                 ("草拟", 0.08), ("已否决", 0.04)]),
                "is_successor_took_over": 0,
                "takeover_date": None,
                "covered_position_count": n_succ,
            })
    return rows


# ---------------- 总入口 ----------------
# ============================================================
# 七、人才盘点与用工风险（PTL32、PTL35~PTL38）
# ============================================================
# 这五张表有一个共同约束：**不能自己造人**。人都来自 PPL01，
# 事件要么从 PPL09 任职切片还原（轮岗），要么从 PTL27 离职事实回溯（争议/违纪），
# 否则同一件事在两张表里会有两套说法。
# ============================================================

# 九宫格：绩效 × 潜力。编号沿用 HR 惯用的 1~9，7/8/9 为高潜三格。
NINE_BOX = {
    ("高", "高"): "明星员工",
    ("高", "中"): "核心骨干",
    ("高", "低"): "专业专家",
    ("中", "高"): "未来之星",
    ("中", "中"): "中坚力量",
    ("中", "低"): "一般员工",
    ("低", "高"): "高潜人才",
    ("低", "中"): "待观察",
    ("低", "低"): "待改进",
}
HIPO_CELLS = ("明星员工", "高潜人才", "未来之星")

# 潜力档位按绩效分层抽样。这样定不是为了好看，而是要让高潜占比落在 15%~20%：
# 高绩效 65% × 0.21 + 中绩效 30% × 0.135 + 低绩效 5% × 0.08 ≈ 18.1%
POTENTIAL_BY_PERF = {
    "高": [("高", 0.21), ("中", 0.58), ("低", 0.21)],
    "中": [("高", 0.135), ("中", 0.615), ("低", 0.25)],
    "低": [("高", 0.08), ("中", 0.42), ("低", 0.50)],
}

# 九宫格的绩效轴只有高/中/低三档，S 和 A 都算「高」，所以按三档抽样时
# S 与 A 的高潜率只会差一个随机噪声（实测 20.5% vs 20.1%，谁高谁低每次都变）。
# 但业务上「S 比 A 更可能进高潜池」是确定的，所以潜力档位改按**四档绩效**抽样，
# 让梯度稳定存在：S 高潜率 ≈ 24%，A ≈ 19%，B ≈ 13.5%，C ≈ 8%。
POTENTIAL_BY_GRADE = {
    "S": [("高", 0.24), ("中", 0.56), ("低", 0.20)],
    "A": [("高", 0.19), ("中", 0.60), ("低", 0.21)],
    "B": [("高", 0.135), ("中", 0.615), ("低", 0.25)],
    "C": [("高", 0.08), ("中", 0.42), ("低", 0.50)],
}

# 绩效四档 → 盘点用的三档（字典口径：S/A→高，B+→中，B/C/D→低）
PERF_TO_SCORE = {"S": "高", "A": "高", "B+": "中", "B": "中",
                 "C": "低", "D": "低"}

RISK_FACTORS = [("薪酬偏低", 0.26), ("晋升停滞", 0.22), ("主管更换", 0.13),
                ("项目终止", 0.09), ("外部机会多", 0.14), ("司龄过长", 0.08),
                ("绩效下滑", 0.08)]

FOLLOW_BY_CELL = {
    "明星员工": [("晋升提名", 0.42), ("股权激励", 0.26), ("重点培养", 0.32)],
    "核心骨干": [("加薪激励", 0.40), ("维持观察", 0.34), ("晋升提名", 0.26)],
    "专业专家": [("加薪激励", 0.46), ("维持观察", 0.40), ("导师配备", 0.14)],
    "未来之星": [("重点培养", 0.44), ("轮岗锻炼", 0.32), ("导师配备", 0.24)],
    "中坚力量": [("维持观察", 0.48), ("导师配备", 0.28), ("加薪激励", 0.24)],
    "一般员工": [("维持观察", 0.70), ("绩效改进", 0.30)],
    "高潜人才": [("导师配备", 0.40), ("重点培养", 0.34), ("轮岗锻炼", 0.26)],
    "待观察": [("轮岗锻炼", 0.36), ("导师配备", 0.34), ("绩效改进", 0.30)],
    "待改进": [("绩效改进", 0.72), ("汰换", 0.28)],
}

ROTATION_GOALS = {
    "管理干部轮岗": "补齐跨条线经营视角，独立承担一条业务线的季度目标并完成团队交接",
    "跨部门轮岗": "熟悉目标部门的完整业务链路，产出可复用的协作流程与接口清单",
    "跨业务线轮岗": "把原业务线的方法论迁移到新业务线，验证可复用性并沉淀为 SOP",
    "跨地域轮岗": "支撑区域市场开局，6 个月内完成本地团队搭建与首批客户交付",
    "海外派遣轮岗": "承接海外主体本地化合规与招聘落地，打通跨境协作流程",
    "项目制轮岗": "以项目成员身份参与重点交付，独立负责一个子模块的按期上线",
    "见习轮岗": "在带教人指导下完成岗位基础能力认证，具备独立值班能力",
    "强制轮岗": "按内控要求完成岗位分离，交接全部在办事项与权限",
}

DISCIPLINE_RULE = {
    "迟到早退": "《员工考勤管理制度》第 3.2 条",
    "旷工": "《员工考勤管理制度》第 3.5 条",
    "虚假考勤": "《员工考勤管理制度》第 3.7 条、《员工手册》第 6.1 条",
    "泄露商业秘密": "《保密与知识产权管理制度》第 4.1 条",
    "违反信息安全": "《信息安全管理制度》第 5.3 条",
    "收受回佣": "《商业行为准则》第 2.4 条",
    "利益冲突": "《利益冲突申报管理办法》第 3.1 条",
    "伪造报销": "《费用报销管理办法》第 7.2 条",
    "职场骚扰": "《员工手册》第 8.4 条",
    "打架斗殴": "《员工手册》第 8.2 条",
    "消极怠工": "《员工手册》第 6.5 条",
    "不服从管理": "《员工手册》第 6.3 条",
    "违规兼职": "《员工手册》第 5.6 条",
    "违反竞业": "《竞业限制协议》第 2 条",
    "学历履历造假": "《员工手册》第 2.8 条",
}

ACCIDENT_TYPES = [("跌倒摔伤", 0.28), ("交通意外", 0.22), ("突发疾病", 0.15),
                  ("物体打击", 0.10), ("烧烫伤", 0.06), ("机械伤害", 0.04),
                  ("职业病", 0.04), ("暴力伤害", 0.03), ("中毒", 0.02),
                  ("触电", 0.02), ("其他", 0.04)]

INJURY_PARTS = ["左腿胫骨", "右踝关节", "腰部", "颈椎", "右手食指", "左肩",
                "头部", "眼部", "腰椎间盘", "右手腕", "膝盖", "脚背"]


def _top_org_id(org_id, orgs):
    """沿父链找到一级部门（org_level=2）；找不到就返回自身。"""
    cur = orgs.get(org_id)
    seen = 0
    best = org_id
    while cur and seen < 10:
        if str(cur.get("org_level")) == "2":
            return cur["org_id"]
        best = cur.get("org_id") or best
        nxt = cur.get("parent_org_id")
        if not nxt:
            break
        cur = orgs.get(nxt)
        seen += 1
    return best


def build_talent_reviews(ctx, cals, review_of):
    """PTL32 人才盘点：员工 × 盘点周期，2024/2025/2026 三期。

    被盘点人 = **该周期内曾经在职**的人，不是"现在还在职"的人。
    2024 年盘点时在职、2025 年离职的人必须留在 2024 的盘点名单里，
    否则"当年度高潜人数"会随着人走而变少，历史报表每次重跑都不一样。
    """
    rng = ctx["rng"]
    orgs = _org_index(ctx)
    emp_idx = _emp_index(ctx)

    # 校准会按（周期, 一级部门）索引，盘点行要能挂到真实的那场会上
    cal_of = {}
    for c in cals:
        cal_of[(c["cycle_code"], c["org_id"])] = c["calibration_id"]

    # 盘点周期的期末必须是**绩效周期的期末**，不能直接取基准日。
    # PC2026H1 到 2026-06-30 就结束了，7~10 月入职的 544 人还没进过任何考核，
    # 给他们编一个"2026 上半年盘点结论"是凭空的——复盘会上没人认这个数。
    cycles = [
        ("2024", "PC2024", date(2024, 1, 1), date(2024, 12, 31)),
        ("2025", "PC2025", date(2025, 1, 1), date(2025, 12, 31)),
        ("2026H1", "PC2026H1", date(2026, 1, 1), date(2026, 6, 30)),
    ]

    rows = []
    for cyc_name, pc_code, c_start, c_end in cycles:
        roster = []
        for e in emp_idx.values():
            hire = _as_date(e.get("hire_date"))
            term = _as_date(e.get("termination_date"))
            if not hire or hire > c_end:
                continue
            if term and term < c_start:
                continue
            roster.append(e)
        roster.sort(key=lambda x: x["emp_id"])
        for e in roster:
            grade_now = review_of.get((e["emp_id"], pc_code), "")
            perf = PERF_TO_SCORE.get(grade_now, "")
            if not perf:
                # 该周期没有绩效结果（试用期/新入职/离职人员），按公司整体分布兜底
                perf = _weighted(rng, [("高", 0.62), ("中", 0.31), ("低", 0.07)])
                pot = _weighted(rng, POTENTIAL_BY_PERF[perf])
            else:
                # 有绩效结论的按四档抽样，保证 S>A>B>C 的梯度不是噪声
                pot = _weighted(rng, POTENTIAL_BY_GRADE.get(grade_now,
                                                            POTENTIAL_BY_PERF[perf]))
            cell = NINE_BOX[(perf, pot)]
            is_hipo = 1 if cell in HIPO_CELLS else 0

            org_id = e.get("org_id") or ""
            top = _top_org_id(org_id, orgs)
            cal_id = cal_of.get((pc_code, top), "")

            grade = e.get("grade_code") or ""
            gi = GRADE_INDEX.get(grade, 4)

            # 人才标签：先看九宫格，再看管理职级与关键岗位
            if is_hipo:
                if grade in MANAGER_GRADES and gi >= 7:
                    tag = "管理后备"
                elif cell == "明星员工" and e.get("is_key_position"):
                    tag = "关键人才"
                else:
                    tag = "高潜"
            elif cell == "核心骨干":
                tag = "关键人才" if e.get("is_key_position") else "核心骨干"
            elif cell == "专业专家":
                tag = "专家型"
            elif cell in ("待改进",):
                tag = "绩效改进"
            elif cell in ("待观察", "一般员工"):
                tag = "待发展"
            elif grade in MANAGER_GRADES and str(e.get("service_months") or 0) != "" \
                    and _as_date(e.get("hire_date")) \
                    and (c_end - _as_date(e["hire_date"])).days < 365:
                tag = "新晋管理者"
            else:
                tag = "无"

            if cell == "明星员工" and gi >= 6:
                hipo_lv = "H1"
            elif cell in ("明星员工", "未来之星"):
                hipo_lv = "H2"
            elif is_hipo:
                hipo_lv = "H3"
            else:
                hipo_lv = "无"

            # 流失风险：高潜 + 司龄短/职级低 + 绩效新高 最容易被动挖走
            risk_pt = 0.0
            if is_hipo:
                risk_pt += 0.34
            if gi <= 4:
                risk_pt += 0.16
            if cell == "明星员工":
                risk_pt += 0.18
            if cell == "待观察":
                risk_pt += 0.12
            risk = ("高" if rng.random() < risk_pt else
                    "中" if rng.random() < risk_pt + 0.34 else "低")

            n_risk = {"高": rng.randint(2, 3), "中": rng.randint(1, 2), "低": 0}[risk]
            factors = []
            pool = list(RISK_FACTORS)
            for _ in range(n_risk):
                if not pool:
                    break
                pick = _weighted(rng, pool)
                factors.append(pick)
                pool = [p for p in pool if p[0] != pick]

            validity = _weighted(rng, [("有效", 0.92), ("待复核", 0.04),
                                       ("有争议", 0.03), ("已作废", 0.01)])
            in_pool = 1 if (is_hipo or tag in ("关键人才", "管理后备")) else 0

            base_d = c_end if c_end < C.REF_DATE else C.REF_DATE
            review_d = base_d - timedelta(days=rng.randint(5, 40))
            if review_d < C.FOUNDED:
                review_d = C.FOUNDED
            # 盘点时间不能早于本人入职日：12 月入职的人不可能在 11 月被盘点。
            # 周期末入职的人让盘点日贴着周期末走，而不是往前推 40 天。
            hire_d = _as_date(e.get("hire_date"))
            if hire_d and review_d < hire_d:
                review_d = min(hire_d + timedelta(days=rng.randint(0, 3)), base_d)
            rows.append({
                "talent_review_id": f"TR_{cyc_name}_{e['emp_id']}",
                "emp_id": e["emp_id"],
                "review_cycle": cyc_name,
                "org_id": org_id,
                "job_level_code": grade,
                "performance_score": perf,
                "potential_score": pot,
                "nine_box_position": cell,
                "talent_tag": tag,
                "is_high_potential": is_hipo,
                "hipo_level": hipo_lv,
                "retention_risk": risk,
                "risk_factors": ",".join(factors),
                "reviewer_id": (e.get("direct_manager_id")
                                or _hrbp_for(org_id, ctx)),
                "calibration_id": cal_id,
                "review_validity": validity,
                "is_in_talent_pool": in_pool,
                "follow_up_action": _weighted(rng, FOLLOW_BY_CELL[cell]),
                "review_time": datetime.combine(
                    review_d, time(hour=rng.randint(9, 17),
                                   minute=rng.choice([0, 15, 30, 45]))),
            })
    return rows


def build_rotations(ctx, n_target):
    """PTL35 轮岗：锚在 PPL09 的任职历史上，不另造人。

    关键取舍：轮岗**不必然**产生一条 PPL09 任职切片。
    临时轮岗（is_original_kept=1）结束后人回原岗，任职记录不变；
    只有"已转正式调岗"的那部分才会在 PPL09 留下一条 org 变化的「调岗」。
    所以本表规模 > PPL09 里 org 变化的调岗数（167 条）是**正确的**，
    但必须 ≤ PPL09「调岗」总数（1196 条）——否则就凭空多出一批没有任职依据的轮岗。

    凡是 is_converted=1 的行，from/to 部门必须与 PPL09 里那条调岗事件严丝合缝，
    这样"轮岗转正"和"任职变更"才对得上账。
    """
    rng = ctx["rng"]
    orgs = _org_index(ctx)
    emp_idx = _emp_index(ctx)

    # 按人归并任职切片，标记每条调岗事件的前后部门
    by_emp = defaultdict(list)
    for s in ctx.get("slices", []):
        by_emp[s["emp_id"]].append(s)
    for rows in by_emp.values():
        rows.sort(key=lambda x: x["start_date"])

    # ① 真实调岗事件：org 变化的那部分，作为"已转正式调岗"的轮岗
    converted, pool_people = [], []
    for eid, rows in by_emp.items():
        for i, s in enumerate(rows):
            if s.get("change_type") != "调岗" or i == 0:
                continue
            prev = rows[i - 1]
            if prev["org_id"] == s["org_id"]:
                continue
            converted.append((eid, prev, s))
        if len(rows) >= 2:
            pool_people.append(eid)
    converted.sort(key=lambda x: (x[2]["start_date"], x[0]))

    rows_out = []
    used = set()

    # ① 先落"已转正式调岗"：这些有 PPL09 依据，必须一一对应
    for eid, prev, s in converted:
        e = emp_idx.get(eid) or {}
        start = s["start_date"]
        end = s.get("expire_date") or min(C.REF_DATE,
                                           start + timedelta(days=180))
        months = max(1, int(round((end - start).days / 30.44)))
        rows_out.append({
            "rotation_id": f"ROT_{eid}_{start:%Y%m%d}",
            "emp_id": eid,
            "rotation_type": _weighted(rng, [
                ("跨部门轮岗", 0.46), ("跨业务线轮岗", 0.26),
                ("管理干部轮岗", 0.14 if e.get("grade_code") in MANAGER_GRADES
                 else 0.02), ("跨地域轮岗", 0.10), ("项目制轮岗", 0.04)]),
            "from_org_id": prev["org_id"],
            "to_org_id": s["org_id"],
            "from_position_id": prev.get("position_id") or "",
            "to_position_id": s.get("position_id") or "",
            "start_date": start,
            "end_date": end,
            "duration_months": months,
            "is_original_kept": 0,
            "is_salary_adjusted": 1 if rng.random() < 0.42 else 0,
            "mentor_id": orgs.get(s["org_id"], {}).get("org_owner_emp_id") or "",
            "rotation_goal": ROTATION_GOALS["跨部门轮岗"],
            "host_evaluation": _weighted(rng, [("优秀", 0.28), ("良好", 0.40),
                                               ("合格", 0.26), ("待改进", 0.05),
                                               ("不合格", 0.01)]),
            "evaluation_score": round(rng.uniform(3.0, 4.9), 1),
            "is_converted": 1,
            "rotation_status": "已转正式调岗",
            "terminate_reason": "",
        })
        used.add((eid, start))

    # ② 临时轮岗：在任职期内插入"去了又回"的经历，不回写 PPL09
    cands = []
    for eid in pool_people:
        e = emp_idx.get(eid)
        if not e:
            continue
        hire = _as_date(e.get("hire_date"))
        term = _as_date(e.get("termination_date"))
        if not hire:
            continue
        hi = min(term or C.REF_DATE, C.REF_DATE)
        if (hi - hire).days < 240:          # 在职太短的排不出 3 个月轮岗
            continue
        cands.append((e, hire, hi))
    cands.sort(key=lambda x: (x[2] - x[1]).days, reverse=True)
    rng.shuffle(cands[:400])
    cands = cands[:400]

    # 目标部门：优先取同事业群下的其他一级部门，保证"跨部门"是真的跨
    top_orgs = [n["org_id"] for n in ctx.get("nodes", [])
                if str(n.get("org_level")) == "2"]
    for e, hire, hi in cands:
        if len(rows_out) >= n_target:
            break
        cur_org = e.get("org_id") or ""
        if not cur_org:
            continue
        rtype = _weighted(rng, [
            ("跨部门轮岗", 0.38), ("项目制轮岗", 0.20),
            ("管理干部轮岗", 0.16 if e.get("grade_code") in MANAGER_GRADES
             else 0.03),
            ("跨业务线轮岗", 0.16), ("见习轮岗", 0.06),
            ("海外派遣轮岗", 0.02), ("强制轮岗", 0.02)])
        alts = [o for o in top_orgs if o != cur_org]
        if not alts:
            continue
        to_org = rng.choice(alts)
        dur = _weighted(rng, [(3, 0.30), (6, 0.42), (12, 0.22), (18, 0.06)])
        span = (hi - hire).days
        if span < dur * 31 + 60:
            continue
        start = hire + timedelta(days=rng.randint(30, max(31, span - dur * 31 - 30)))
        end = start + timedelta(days=int(dur * 30.44))
        if end > C.REF_DATE:
            continue
        if (e["emp_id"], start) in used:
            continue
        used.add((e["emp_id"], start))
        # 基准日之后才结束的算"进行中"
        status = "已结束"
        eval_score = round(rng.uniform(2.9, 4.9), 1)
        host_eval = ("优秀" if eval_score >= 4.5 else "良好" if eval_score >= 3.9
                     else "合格" if eval_score >= 3.3 else
                     "待改进" if eval_score >= 3.0 else "不合格")
        rows_out.append({
            "rotation_id": f"ROT_{e['emp_id']}_{start:%Y%m%d}",
            "emp_id": e["emp_id"],
            "rotation_type": rtype,
            "from_org_id": cur_org,
            "to_org_id": to_org,
            "from_position_id": e.get("position_id") or "",
            "to_position_id": "",
            "start_date": start,
            "end_date": end,
            "duration_months": dur,
            "is_original_kept": 1,
            "is_salary_adjusted": 1 if rng.random() < 0.30 else 0,
            "mentor_id": orgs.get(to_org, {}).get("org_owner_emp_id") or "",
            "rotation_goal": ROTATION_GOALS.get(rtype,
                                                ROTATION_GOALS["跨部门轮岗"]),
            "host_evaluation": host_eval,
            "evaluation_score": eval_score,
            "is_converted": 0,
            "rotation_status": status,
            "terminate_reason": "",
        })

    # ③ 少量进行中 / 提前终止 / 已取消，让状态分布贴近真实台账
    for r in rng.sample(rows_out, k=min(len(rows_out), max(1, len(rows_out) // 9))):
        if r["is_converted"]:
            continue
        state = _weighted(rng, [("进行中", 0.46), ("提前终止", 0.34),
                                ("已取消", 0.20)])
        r["rotation_status"] = state
        if state == "进行中":
            r["end_date"] = None
            r["host_evaluation"] = ""
            r["evaluation_score"] = None
        elif state == "提前终止":
            cut = r["start_date"] + timedelta(
                days=rng.randint(30, max(31, int(r["duration_months"] * 30.44) - 10)))
            r["end_date"] = min(cut, C.REF_DATE)
            r["duration_months"] = max(
                1, int(round((r["end_date"] - r["start_date"]).days / 30.44)))
            r["terminate_reason"] = _weighted(rng, [
                ("业务调整", 0.34), ("员工申请", 0.28),
                ("表现不达标", 0.18), ("原部门召回", 0.14), ("其他", 0.06)])
        else:
            r["terminate_reason"] = _weighted(rng, [
                ("业务调整", 0.52), ("员工申请", 0.30), ("其他", 0.18)])
            r["host_evaluation"] = ""
            r["evaluation_score"] = None
    return rows_out


DISPUTE_TYPES = [("追索劳动报酬", 0.20), ("违法解除赔偿", 0.22),
                 ("经济补偿金争议", 0.16), ("加班费争议", 0.13),
                 ("竞业限制", 0.08), ("社保公积金争议", 0.07),
                 ("年休假工资", 0.05), ("工伤待遇", 0.04),
                 ("股权激励纠纷", 0.03), ("未签劳动合同二倍工资", 0.02)]

DISPUTE_CLAIM = {
    "追索劳动报酬": "主张拖欠的月度工资及绩效奖金，出示工资条与银行流水；依据《劳动合同法》第 30 条",
    "违法解除赔偿": "主张违法解除劳动合同赔偿金（2N），出示解除通知书与考勤记录；依据《劳动合同法》第 87 条",
    "经济补偿金争议": "主张协商解除的经济补偿金（N/N+1）计算基数应含奖金与补贴；依据《劳动合同法》第 46、47 条",
    "加班费争议": "主张休息日与法定节假日加班费，出示打卡记录与排班表；依据《劳动法》第 44 条",
    "竞业限制": "主张竞业限制补偿金未足额支付或竞业范围过宽；依据《劳动合同法》第 23、24 条",
    "社保公积金争议": "主张缴费基数低于实际工资、要求补缴差额；依据《社会保险法》第 60 条",
    "年休假工资": "主张未休年休假 300% 工资报酬；依据《职工带薪年休假条例》第 5 条",
    "工伤待遇": "主张停工留薪期工资与一次性伤残补助金差额；依据《工伤保险条例》第 33、37 条",
    "股权激励纠纷": "主张已授予期权在离职后被单方取消，要求按授予协议行权或折价补偿",
    "未签劳动合同二倍工资": "主张入职满一个月未签书面劳动合同的二倍工资差额；依据《劳动合同法》第 82 条",
}


# 案号必须落在受理地：北京朝阳、上海浦东、深圳南山是三家主体所在地的
# 劳动人事争议仲裁委员会。一律写"京朝"会让上海主体的案子在法务台账里
# 挂到北京仲裁委名下，检索和统计都对不上。
CASE_NO_BY_ENTITY = {
    "LE-BJ-001": "京朝劳人仲字",
    "LE-SH-002": "沪浦劳人仲字",
    "LE-SZ-003": "深南劳人仲字",
}


def _case_no(rng, arb_date, legal_entity):
    """按法人主体生成仲裁案号；香港主体走劳资审裁处，编号规则不同。"""
    if arb_date is None:
        return ""
    if legal_entity == "LE-HK-004":
        return f"LBTC[{arb_date.year}]{rng.randint(1000, 9999):04d}"
    prefix = CASE_NO_BY_ENTITY.get(legal_entity, "京朝劳人仲字")
    return f"{prefix}[{arb_date.year}]{rng.randint(1000, 9999):04d}号"


def build_labor_disputes(ctx, n_target):
    """PTL36 劳动争议：只挂真实 emp_id，优先取"被公司单方解除/协商解除"的离职者。

    争议不是随机撒的：主动辞职的人很少有劳动争议，真正上仲裁的是
    「协商解除」「公司裁员」「合同到期不续」这几类，尤其是司龄长、职级高的。
    所以候选人池要按这些条件筛，而不是从 4500 人里随便抽。
    """
    rng = ctx["rng"]
    emp_idx = _emp_index(ctx)
    orgs = _org_index(ctx)

    pool = []
    for e in emp_idx.values():
        ttype = str(e.get("termination_type") or "")
        if ttype not in ("协商解除", "公司裁员", "合同到期不续"):
            continue
        term = _as_date(e.get("termination_date"))
        if not term:
            continue
        hire = _as_date(e.get("hire_date"))
        months = K.months_between(hire, term) if hire else 12
        # 司龄越长、职级越高，越可能走到仲裁
        w = 1.0 + months / 24.0 + GRADE_INDEX.get(e.get("grade_code"), 4) * 0.22
        if e.get("is_key_position"):
            w *= 1.3
        pool.append((e, w, term, months))
    if not pool:
        return []

    rows = []
    picked = []
    avail = list(pool)
    for _ in range(min(n_target, len(avail))):
        tot = sum(w for _, w, _, _ in avail)
        r = rng.random() * tot
        acc = 0.0
        for i, (e, w, term, months) in enumerate(avail):
            acc += w
            if r <= acc:
                picked.append(avail.pop(i))
                break
        else:
            picked.append(avail.pop())
    picked.sort(key=lambda x: x[2])

    for seq, (e, _w, term, months) in enumerate(picked, start=1):
        d_type = _weighted(rng, DISPUTE_TYPES)
        # 争议事由发生在离职日或之前，仲裁申请在其后 1 年内（时效）
        occur = term - timedelta(days=rng.randint(0, 120))
        if occur < C.FOUNDED:
            occur = C.FOUNDED
        arb = occur + timedelta(days=rng.randint(20, 300))
        if arb > C.REF_DATE:
            arb = None
        # 申请金额与司龄、月薪挂钩：N 或 2N 的量级
        base = rng.randint(9000, 42000)
        if e.get("grade_code") in MANAGER_GRADES:
            base = int(base * 1.6)
        claim = round(base * max(1, min(months / 12.0, 12)) *
                      rng.uniform(0.8, 2.2), 2)

        result = _weighted(rng, [("部分支持", 0.34), ("调解结案", 0.22),
                                 ("和解结案", 0.18), ("企业全胜", 0.14),
                                 ("企业全败", 0.08), ("撤诉", 0.04)])
        if arb is None:
            stage, result_, cstatus = "仲裁申请", "", "进行中"
            judgment, close = None, None
        else:
            judgment_ratio = {"部分支持": rng.uniform(0.25, 0.65),
                              "调解结案": rng.uniform(0.20, 0.55),
                              "和解结案": rng.uniform(0.25, 0.60),
                              "企业全胜": 0.0,
                              "企业全败": rng.uniform(0.75, 1.0),
                              "撤诉": 0.0}[result]
            judgment = round(claim * judgment_ratio, 2) if judgment_ratio else 0.0
            stage = _weighted(rng, [("仲裁裁决", 0.42), ("已结案", 0.26),
                                    ("一审", 0.14), ("执行", 0.10),
                                    ("仲裁开庭", 0.08)])
            close = arb + timedelta(days=rng.randint(60, 330))
            if close > C.REF_DATE:
                close = None
                stage = _weighted(rng, [("仲裁开庭", 0.5), ("仲裁受理", 0.3),
                                        ("仲裁裁决", 0.2)])
                cstatus = "进行中"
                result_ = "待定"
            else:
                cstatus = _weighted(rng, [("已结案", 0.58), ("已执行", 0.24),
                                          ("已归档", 0.14), ("已上诉", 0.04)])
                result_ = result
        systemic = 1 if (d_type in ("加班费争议", "社保公积金争议",
                                    "未签劳动合同二倍工资")
                         and rng.random() < 0.45) else 0
        le = e.get("legal_entity_code") or "LE-BJ-001"
        rows.append({
            "dispute_id": f"DSP_{occur:%Y%m}{seq:06d}",
            "emp_id": e["emp_id"],
            "legal_entity_code": le,
            "case_no": _case_no(rng, arb, le),
            "dispute_type": d_type,
            "procedure_stage": stage,
            "occur_date": occur,
            "arbitration_date": arb,
            "claim_amount": claim,
            "claim_items": DISPUTE_CLAIM.get(d_type, "主张劳动报酬及相关权益"),
            "has_lawyer": 1 if rng.random() < 0.62 else 0,
            "lawyer_fee": round(rng.uniform(5000, 35000), 2)
                          if rng.random() < 0.62 else 0.0,
            "hr_owner_id": (_hrbp_for(e.get("org_id"), ctx) or ""),
            "judgment_amount": judgment,
            "case_result": result_,
            "close_date": close,
            "is_systemic_issue": systemic,
            "rectification": ("修订考勤与加班审批流程，加班需事前申请并留痕" if systemic
                              else ""),
            "case_status": cstatus,
        })
    return rows


def build_work_injuries(ctx, n_target):
    """PTL37 工伤：按"三工"原则落字段，日期都在成立日与基准日之间。

    工伤最容易出的数据问题不是数量，而是**自相矛盾**：
    认定结果是「不予认定」却又有伤残等级和赔付、停工留薪 18 个月、
    is_work_time=0 却认定为工伤。这些在生成时就要成对约束住。
    """
    rng = ctx["rng"]
    emp_idx = _emp_index(ctx)
    orgs = _org_index(ctx)
    locs = {w[0]: w[2] for w in C.WORK_LOCATIONS}

    pool = []
    for e in emp_idx.values():
        hire = _as_date(e.get("hire_date"))
        if not hire:
            continue
        term = _as_date(e.get("termination_date"))
        hi = min(term or C.REF_DATE, C.REF_DATE)
        if (hi - hire).days < 120:
            continue
        pool.append((e, hire, hi))
    pool.sort(key=lambda x: x[0]["emp_id"])
    picked = rng.sample(pool, k=min(n_target, len(pool)))
    picked.sort(key=lambda x: x[1])

    rows = []
    for seq, (e, hire, hi) in enumerate(picked, start=1):
        span = (hi - hire).days
        d0 = hire + timedelta(days=rng.randint(30, max(31, span - 20)))
        if d0 > C.REF_DATE:
            continue
        inj = datetime.combine(d0, time(hour=rng.randint(7, 20),
                                        minute=rng.choice([0, 5, 10, 15,
                                                           20, 30, 45])))
        atype = _weighted(rng, ACCIDENT_TYPES)
        # "三工"：办公场所内的意外基本都是三工成立；交通意外在通勤合理路线上
        is_work_time = 1 if rng.random() < 0.93 else 0
        is_work_place = 1 if atype not in ("交通意外",) else (
            1 if rng.random() < 0.72 else 0)
        is_work_cause = 1 if (is_work_time and is_work_place
                              and rng.random() < 0.94) else 0
        three = is_work_time and is_work_place and is_work_cause

        # 申报：企业 30 日内。逾期的大约 1/8（真实企业里流程慢、跨主体时常见）
        overdue = 1 if rng.random() < 0.12 else 0
        apply_d = d0 + timedelta(days=rng.randint(31, 75) if overdue
                                 else rng.randint(1, 29))
        if apply_d > C.REF_DATE:
            apply_d = C.REF_DATE
        # 认定结论：三工成立 → 认定为工伤；否则多半不予认定
        if three:
            recog = _weighted(rng, [("认定为工伤", 0.93), ("视同工伤", 0.05),
                                    ("待认定", 0.02)])
        else:
            recog = _weighted(rng, [("不予认定", 0.62), ("认定为工伤", 0.20),
                                    ("待认定", 0.18)])

        if recog in ("认定为工伤", "视同工伤"):
            dis = _weighted(rng, [("未达伤残等级", 0.62), ("十级", 0.14),
                                  ("九级", 0.10), ("八级", 0.06),
                                  ("七级", 0.04), ("六级", 0.02),
                                  ("五级", 0.01), ("四级", 0.01)])
            susp = round(_weighted(rng, [(0.5, 0.18), (1.0, 0.20), (2.0, 0.22),
                                         (3.0, 0.20), (6.0, 0.14),
                                         (9.0, 0.05), (12.0, 0.01)]), 1)
            medical = round(rng.uniform(800, 45000)
                            * (1.6 if dis != "未达伤残等级" else 1.0), 2)
            ins = round(medical * rng.uniform(0.62, 0.88), 2)
            emp_paid = round(medical - ins, 2)
            level_no = {"未达伤残等级": 0, "十级": 10, "九级": 9, "八级": 8,
                        "七级": 7, "六级": 6, "五级": 5, "四级": 4}[dis]
            lump = round(rng.uniform(9500, 38000) * (level_no + 1) * 0.9, 2) \
                if level_no else 0.0
        else:
            dis, susp = "", 0.0
            medical = round(rng.uniform(300, 12000), 2) if recog == "不予认定" else 0.0
            ins = 0.0
            emp_paid = medical
            lump = 0.0

        ret = None
        if recog in ("认定为工伤", "视同工伤"):
            r_d = d0 + timedelta(days=int(susp * 30.44) + rng.randint(3, 20))
            if r_d <= C.REF_DATE and dis in ("", "未达伤残等级", "十级", "九级"):
                ret = r_d
        affects = 1 if (susp >= 3.0 or dis in ("一级", "二级", "三级", "四级",
                                               "五级", "六级")) else 0

        if recog == "待认定":
            cstatus = "待认定"
        elif recog == "不予认定":
            cstatus = _weighted(rng, [("已结案", 0.72), ("已复议", 0.28)])
        else:
            if lump > 0 and ret:
                cstatus = _weighted(rng, [("已赔付", 0.52), ("已结案", 0.32),
                                          ("待遇申请中", 0.10), ("已复议", 0.06)])
            elif ret:
                cstatus = _weighted(rng, [("已结案", 0.58), ("已认定", 0.30),
                                          ("已赔付", 0.12)])
            else:
                cstatus = _weighted(rng, [("待遇申请中", 0.46), ("已认定", 0.36),
                                          ("已复议", 0.18)])
        wl = e.get("work_location_code") or ""
        le = e.get("legal_entity_code") or "LE-BJ-001"
        rows.append({
            "injury_id": f"INJ_{d0:%Y%m}{seq:06d}",
            "emp_id": e["emp_id"],
            "legal_entity_code": le,
            "injury_time": inj,
            "injury_location": (f"{locs.get(wl, '办公区')}"
                                if is_work_place else "上下班通勤途中"),
            "accident_type": atype,
            "injury_part": rng.choice(INJURY_PARTS),
            "accident_desc": (
                f"{inj:%Y-%m-%d %H:%M}，{'在岗工作期间' if is_work_time else '非工作时段'}，"
                f"于{locs.get(wl, '办公区') if is_work_place else '通勤途中'}"
                f"发生{atype}，由{'履行工作职责' if is_work_cause else '个人原因'}导致；"
                f"现场有同部门同事 2 名目击，已当日送医并留存诊断证明。"),
            "is_work_time": is_work_time,
            "is_work_place": is_work_place,
            "is_work_cause": is_work_cause,
            "apply_date": apply_d,
            "is_overdue": 1 if (apply_d - d0).days > 30 else 0,
            "recognition_result": recog,
            "disability_level": dis,
            "suspension_months": susp,
            "medical_cost": medical,
            "insurance_paid": ins,
            "employer_paid": emp_paid,
            "lump_sum_payment": lump,
            "return_date": ret,
            "affects_position": affects,
            "case_status": cstatus,
        })
    return rows


# ============================================================
# 十一、劳动纪律与员工关系
# ============================================================
# 违纪类型的严重度基线：制度条款不是随便挂的，
# 每一档都对应员工手册里的具体章节，处分才有可执行性。
VIOLATION_SPEC = [
    # 类型, 权重, 严重度, 制度条款, 典型证据
    ("迟到早退", 0.16, "轻微", "《员工手册》第 4.2 条 考勤纪律",
     [("考勤记录", "钉钉打卡流水", "HRIS"), ("主管面谈记录", "面谈纪要", "OA")]),
    ("旷工", 0.13, "严重", "《员工手册》第 4.3 条 旷工处理",
     [("考勤记录", "连续未打卡流水", "HRIS"), ("联系记录", "电话/邮件催告", "OA")]),
    ("虚假考勤", 0.08, "严重", "《员工手册》第 4.4 条 考勤真实性",
     [("考勤异常报告", "代打卡核查表", "HRIS"), ("监控调阅申请", "门禁比对记录", "行政")]),
    ("消极怠工", 0.11, "一般", "《员工手册》第 5.1 条 工作纪律",
     [("绩效改进记录", "PIP 跟踪表", "HRIS"), ("任务交付记录", "项目周报", "PMO")]),
    ("不服从管理", 0.09, "一般", "《员工手册》第 5.2 条 服从管理",
     [("工作指派邮件", "任务分派记录", "邮件"), ("面谈记录", "沟通纪要", "OA")]),
    ("违反信息安全", 0.09, "严重", "《信息安全管理制度》第 7 条 数据外发",
     [("DLP 告警日志", "数据外发拦截记录", "安全平台"), ("终端审计日志", "操作录像", "安全平台")]),
    ("泄露商业秘密", 0.04, "重大", "《保密协议》第 3 条 商业秘密",
     [("外发邮件取证", "邮件原文与附件", "邮件"), ("司法鉴定意见", "电子数据鉴定书", "外部")]),
    ("伪造报销", 0.07, "重大", "《费用报销管理制度》第 6 条 真实性",
     [("报销单据", "发票查验结果", "费控"), ("审计底稿", "专项审计报告", "内审")]),
    ("利益冲突", 0.05, "严重", "《商业行为准则》第 2 条 利益冲突申报",
     [("关联关系申报表", "供应商股权穿透", "采购"), ("访谈笔录", "调查笔录", "内审")]),
    ("违规兼职", 0.05, "一般", "《员工手册》第 6.1 条 兼职限制",
     [("工商登记查询", "对外投资任职记录", "外部"), ("员工陈述", "申辩材料", "OA")]),
    ("职场骚扰", 0.04, "重大", "《反职场骚扰管理规定》第 3 条",
     [("举报材料", "实名举报信", "合规"), ("调查笔录", "三方访谈记录", "合规")]),
    ("打架斗殴", 0.03, "重大", "《员工手册》第 5.5 条 工作场所秩序",
     [("现场记录", "监控视频与截图", "行政"), ("伤情鉴定", "医院诊断证明", "外部")]),
    ("学历履历造假", 0.03, "重大", "《员工手册》第 2.4 条 入职信息真实性",
     [("背调报告", "学历认证结果", "第三方"), ("员工陈述", "申辩材料", "OA")]),
    ("违反竞业", 0.03, "重大", "《竞业限制协议》第 2 条",
     [("工商登记查询", "竞对任职记录", "外部"), ("社保缴纳记录", "异地参保流水", "外部")]),
]

# 违纪类型 → 可选处分（按制度梯度，不能倒挂：轻微违纪直接开除是违法解除）
DISCIPLINE_BY_VIOLATION = {
    "轻微": [("口头警告", 0.52), ("书面警告", 0.40), ("扣减绩效", 0.08)],
    "一般": [("书面警告", 0.34), ("严重警告", 0.32), ("记过", 0.20),
             ("扣减绩效", 0.14)],
    "严重": [("记过", 0.24), ("降级", 0.14), ("降职", 0.12),
             ("调岗", 0.20), ("停职检查", 0.14), ("解除劳动合同", 0.16)],
    "重大": [("解除劳动合同", 0.62), ("停职检查", 0.14), ("降职", 0.10),
             ("移送司法", 0.14)],
}

# 处分 → 是否影响当期绩效评优（降级/降职/扣减绩效才牵连绩效周期）
AFFECTS_CYCLE = {"降级", "降职", "扣减绩效", "停职检查", "解除劳动合同"}


def _cycle_of(d):
    """把日期映射到真实存在的绩效周期编码。

    绩效周期只有 PC2023/PC2024/PC2025/PC2026H1 四个（公司 2021 年中成立，
    2022 年尚无完整考核年度）。直接拼 f"PC{year}" 会造出 PC2022、PC2026
    这种库里根本不存在的周期，下游按周期关联绩效时会全部落空。
    """
    if d is None:
        return ""
    if d.year <= 2023:
        return "PC2023"
    if d.year == 2024:
        return "PC2024"
    if d.year == 2025:
        return "PC2025"
    return "PC2026H1"


def build_disciplines(ctx, n_target):
    """PTL38 违纪处理：30~60 条，全部挂真实员工。

    制度落地的三个硬约束，少一个就是违法解除：
      1. 处分必须有明文条款依据（is_rule_based=1 且 rule_clause 非空）；
      2. 必须有调查程序与员工陈述（is_investigated=1，员工未申辩要写原因）；
      3. 处分执行日不得早于违纪发生日。

    「解除劳动合同」的记录优先挂到 PPL01 里 termination_type=公司裁员的
    离职员工身上——现实中解除劳动关系一定会走到离职流程，
    两表对不上就是最容易被仲裁抓住的破绽。
    """
    rng = ctx["rng"]
    emp_idx = _emp_index(ctx)
    orgs = _org_index(ctx)

    fired = [e for e in emp_idx.values()
             if str(e.get("emp_status")) == "已离职"
             and str(e.get("termination_type")) in ("公司裁员", "协商解除")
             and _as_date(e.get("termination_date"))]
    fired.sort(key=lambda e: (_as_date(e["termination_date"]), e["emp_id"]))
    active = [e for e in emp_idx.values()
              if str(e.get("emp_status")) != "已离职" and _as_date(e.get("hire_date"))]
    active.sort(key=lambda e: e["emp_id"])

    rows = []
    seq = 0
    used_terms = set()

    # 先排满「解除劳动合同」的岗位（约占 1/4），再补其余处分
    heavy = [v for v in VIOLATION_SPEC if v[2] in ("重大", "严重")]
    light = [v for v in VIOLATION_SPEC if v[2] in ("轻微", "一般")]
    n_fire = max(4, int(n_target * 0.26))

    def _mk(e, spec, fire=False):
        nonlocal seq
        vtype, _w, sev, clause, evid = spec
        hire = _as_date(e.get("hire_date")) or C.FOUNDED
        term = _as_date(e.get("termination_date"))
        # 违纪日必须落在该员工的在职区间内
        lo = max(hire, C.FOUNDED)
        hi = min(term or C.REF_DATE, C.REF_DATE)
        if lo >= hi:
            return None
        span = (hi - lo).days
        if span <= 0:
            return None
        # 违纪更可能发生在司龄中段，而不是入职当天
        vdate = lo + timedelta(days=int(span * rng.betavariate(2.4, 1.6)))
        vdate = min(vdate, C.REF_DATE)
        dtype = _weighted(rng, DISCIPLINE_BY_VIOLATION[sev])
        if fire and dtype != "解除劳动合同":
            dtype = "解除劳动合同"
        elif dtype == "解除劳动合同" and not fire:
            dtype = _weighted(rng, [("记过", 0.4), ("停职检查", 0.35), ("降职", 0.25)])

        # 调查周期：轻微 3~7 天，重大 20~60 天；处分日不得早于违纪日
        inv = {"轻微": (3, 7), "一般": (7, 20), "严重": (15, 40),
               "重大": (25, 75)}[sev]
        eff = vdate + timedelta(days=rng.randint(*inv))
        if eff > C.REF_DATE:
            eff = C.REF_DATE
        if eff < vdate:
            eff = vdate

        # 状态：越近的记录越可能还在流程里
        age = (C.REF_DATE - eff).days
        if age <= 10:
            status = _weighted(rng, [("调查中", 0.34), ("待审批", 0.40),
                                     ("已生效", 0.26)])
        elif age <= 45:
            status = _weighted(rng, [("待审批", 0.22), ("已生效", 0.52),
                                     ("已执行完毕", 0.26)])
        else:
            status = _weighted(rng, [("已生效", 0.18), ("已执行完毕", 0.60),
                                     ("已归档", 0.20)])
        if rng.random() < 0.04:
            status = "已撤销"

        has_appeal = 1 if (dtype in ("解除劳动合同", "降职", "降级", "移送司法")
                           and rng.random() < 0.38) else 0
        if not has_appeal:
            appeal_result = ""
        elif status == "调查中":
            appeal_result = "待定"
        elif status == "已撤销":
            appeal_result = "撤销处分"
        else:
            appeal_result = _weighted(rng, [("维持原处分", 0.66),
                                            ("减轻处分", 0.26),
                                            ("撤销处分", 0.08)])
        if appeal_result == "撤销处分" and status != "已撤销":
            status = "已撤销"

        emp_state = rng.choice(["已提交书面申辩，承认事实但主张情节轻微",
                                "已提交书面申辩，对事实认定存在异议",
                                "未在申辩期内提交书面材料（已电话告知权利）",
                                "口头申辩称当时存在系统故障，未提供书面证据"])
        evidence = [{"evidence_type": t, "name": n, "url": f"https://hr.evidence/{seq:06d}/{i}.pdf",
                     "hash": f"{rng.getrandbits(64):016x}"}
                    for i, (t, n, _src) in enumerate(evid)]
        seq += 1
        org_id = e.get("org_id") or ""
        return {
            "discipline_id": f"DIS_{vdate:%Y%m}{seq:06d}",
            "emp_id": e["emp_id"],
            "org_id": org_id,
            "violation_date": vdate,
            "violation_type": vtype,
            "violation_desc": (
                f"{vdate:%Y-%m-%d}，员工{vtype}，经{orgs.get(org_id, {}).get('org_name', '所属部门')}"
                f"负责人核实：{'违纪情节已由调查组固定证据，员工本人对基本事实无异议' if has_appeal else '已完成调查取证，员工申辩权利已告知'}；"
                f"违反{clause}，按制度第 3 款规定给予{dtype}处分。"),
            "evidence_list": _jdump(evidence),
            "is_investigated": 1,
            "employee_statement": emp_state,
            "discipline_type": dtype,
            "is_termination": 1 if dtype == "解除劳动合同" else 0,
            "severity_level": sev,
            "is_rule_based": 1,
            "rule_clause": clause,
            "approve_emp_id": _hrbp_for(org_id, ctx),
            "effective_date": eff,
            "affected_cycle": (_cycle_of(eff) if dtype in AFFECTS_CYCLE else ""),
            "has_appeal": has_appeal,
            "appeal_result": appeal_result,
            "discipline_status": status,
        }

    # 1) 解除劳动合同：优先挂真实离职员工，违纪→处分→离职日序不乱
    pool = fired[:]
    rng.shuffle(pool)
    for e in pool:
        if len(rows) >= n_fire:
            break
        pick = _weighted(rng, [(s, s[1]) for s in heavy if s[2] == "重大"] or
                         [(s, s[1]) for s in heavy])
        r = _mk(e, pick, fire=True)
        if r is None:
            continue
        # 处分日必须不晚于离职日，否则等于"人走了才开除"
        td = _as_date(e["termination_date"])
        if td and r["effective_date"] > td:
            r["effective_date"] = td
            r["affected_cycle"] = ""
        used_terms.add(e["emp_id"])
        rows.append(r)

    # 2) 其余处分：在职员工，按严重度配比补齐
    pool2 = [e for e in active if e["emp_id"] not in used_terms]
    rng.shuffle(pool2)
    it2 = iter(pool2)
    while len(rows) < n_target:
        e = next(it2, None)
        if e is None:
            break
        pick = _weighted(rng, [(s, s[1]) for s in light] +
                         [(s, s[1] * 0.55) for s in heavy])
        r = _mk(e, pick, fire=False)
        if r is not None:
            rows.append(r)

    rows.sort(key=lambda r: (r["violation_date"], r["discipline_id"]))
    # 编号按发生月重排，保证 DIS_+yyyyMM+流水 在表内单调
    seen = {}
    for r in rows:
        key = r["violation_date"].strftime("%Y%m")
        seen[key] = seen.get(key, 0) + 1
        r["discipline_id"] = f"DIS_{key}{seen[key]:06d}"
    return rows


def register_talent(tables, ctx):
    """把人才域的 33 张表一次性登记进 tables。

    顺序不是随意的：招聘漏斗要先有 HC 需求才有候选人，绩效要先定周期才有结果，
    薪资结构要读绩效档位来定调薪幅度，离职单要读绩效来判断是否挽留。
    凡是"下游依赖上游"的地方都在这里显式串起来，而不是靠函数内部再做一次统计。
    """
    rng = ctx["rng"]
    emps = ctx["employees"]

    # ---------- 一、招聘（PTL01~PTL09）----------
    req_rows, postings, hires, recs, hrbps, _groups = \
        build_requisitions_and_funnel(ctx)
    channels = build_channels(rng, emps, recs)
    candidates = build_candidates(rng, hires, 6000, recs)
    # 薪资包要覆盖"在职 + 已离职"两类人：离职补偿、返聘调薪都要读它。
    # 只按在职人员建 map，PTL30 的 calc_base 无从取值，整张表会空。
    salary_map = build_salary_map(list(_emp_index(ctx).values()), rng)
    salary_grades = build_salary_grades(rng, emps)

    applications, interviews, _post_by_req, _cand_of_hire = build_funnel(
        ctx, req_rows, postings, hires, candidates, salary_map)
    offers = build_offers(ctx, applications, salary_map, emps)
    _fill_posting_stats(postings, applications, interviews)
    referrals = build_referrals(ctx, applications, candidates, emps)
    fees = build_recruit_fees(ctx, req_rows, postings, applications, hires)

    R.put(tables, "PTL02", channels)
    R.put(tables, "PTL01", req_rows)
    R.put(tables, "PTL03", postings)
    R.put(tables, "PTL04", candidates)
    R.put(tables, "PTL05", applications)
    R.put(tables, "PTL06", interviews)
    R.put(tables, "PTL07", offers)
    R.put(tables, "PTL08", referrals)
    R.put(tables, "PTL09", fees)

    # ---------- 二、绩效（PTL10~PTL16）----------
    cycles = build_perf_cycles(rng)
    eligible = _perf_eligible(ctx)
    grades_by_cycle = {c["cycle_code"]: _assign_grades(rng, eligible[c["cycle_code"]])
                       for c in cycles}
    goals = build_perf_goals(ctx, cycles, eligible)
    reviews = build_perf_reviews(ctx, cycles, eligible, grades_by_cycle, salary_map)
    review_of = {(r["emp_id"], r["cycle_code"]): r["final_grade"] for r in reviews}
    feedbacks = build_feedback_360(ctx, cycles, eligible, review_of)
    cals = build_calibrations(ctx, cycles, eligible, reviews)
    appeals = build_appeals(ctx, cycles, reviews, hrbps)
    pips = build_pips(ctx, reviews, salary_map)

    R.put(tables, "PTL10", cycles)
    R.put(tables, "PTL11", goals)
    R.put(tables, "PTL12", reviews)
    R.put(tables, "PTL13", feedbacks)
    R.put(tables, "PTL14", cals)
    R.put(tables, "PTL15", appeals)
    R.put(tables, "PTL16", pips)

    # 绩效索引：调薪/奖金按 (emp_id, 年度) 取档，IDP/继任用最新一档
    review_index = {}
    for r in reviews:
        if r["cycle_code"].startswith("PC2026H1"):
            continue
        y = int(r["cycle_code"][2:6])
        review_index[(r["emp_id"], y)] = r["final_grade"]
    latest = {}
    for r in sorted(reviews, key=lambda x: x["cycle_code"]):
        latest[r["emp_id"]] = r["final_grade"]
    ctx["_perf_latest"] = latest

    # ---------- 三、薪酬（PTL17~PTL24）----------
    segments, adjusts = build_salary_history(ctx, salary_map, review_index)
    structures = build_salary_structures(ctx, salary_map, segments)
    bonuses = build_bonuses(ctx, salary_map, review_index, cycles)
    grants = build_equity_grants(ctx)
    vests = build_equity_vests(ctx, grants)
    si_plans = build_si_plans(rng)
    si_payments = build_si_payments(ctx, salary_map, si_plans)

    R.put(tables, "PTL17", salary_grades)
    R.put(tables, "PTL18", structures)
    R.put(tables, "PTL19", adjusts)
    R.put(tables, "PTL20", bonuses)
    R.put(tables, "PTL21", grants)
    R.put(tables, "PTL22", vests)
    R.put(tables, "PTL23", si_plans)
    R.put(tables, "PTL24", si_payments)

    # ---------- 四、福利（PTL25~PTL26）----------
    benefit_plans = build_benefit_plans(rng, ctx["nodes"])
    benefit_enrolls = build_benefit_enrolls(ctx, benefit_plans)

    R.put(tables, "PTL25", benefit_plans)
    R.put(tables, "PTL26", benefit_enrolls)

    # ---------- 五、离职（PTL27~PTL31）----------
    # 离职单据从 PPL01 的离职事实还原，所以顺序必须在 people_core 之后
    resigns = build_resignations(ctx)
    exits = build_exit_interviews(ctx, resigns)
    handovers = build_handovers(ctx, resigns)
    severances = build_severances(ctx, resigns, salary_map)
    rehires, extra_resign = build_rehires(ctx, resigns, salary_map)
    # 回流者的"上一段离职"必须一起入库，否则返聘单的 resignation_id 悬空
    resigns_all = resigns + extra_resign

    R.put(tables, "PTL27", resigns_all)
    R.put(tables, "PTL28", exits)
    R.put(tables, "PTL29", handovers)
    R.put(tables, "PTL30", severances)
    R.put(tables, "PTL31", rehires)

    # ---------- 六、人才发展（PTL33~PTL34）----------
    idps = build_idps(ctx, latest)
    successions = build_succession(ctx, idps, salary_map, latest)

    R.put(tables, "PTL34", idps)
    R.put(tables, "PTL33", successions)

    # ---------- 七、人才盘点与员工关系（PTL32/35~PTL38）----------
    # 盘点要挂到校准会（PTL14）上，所以必须排在绩效之后；
    # 轮岗要读 PPL09 的调岗切片，违纪要挂 PPL01 的离职事实。
    talent_reviews = build_talent_reviews(ctx, cals, review_of)
    rotations = build_rotations(ctx, 480)
    disputes = build_labor_disputes(ctx, 22)
    injuries = build_work_injuries(ctx, 18)
    disciplines = build_disciplines(ctx, 45)

    R.put(tables, "PTL32", talent_reviews)
    R.put(tables, "PTL35", rotations)
    R.put(tables, "PTL36", disputes)
    R.put(tables, "PTL37", injuries)
    R.put(tables, "PTL38", disciplines)

    # 供下游域（business/product/finance）复用的口径
    ctx["salary_map"] = salary_map
    ctx["perf_latest"] = latest
    ctx["resignations"] = resigns_all
