# -*- coding: utf-8 -*-
"""履历类：教育经历、入司前工作经历。

这两张表看着简单，但有个坑：教育经历必须和"最高学历/毕业院校/专业"对得上，
入职前工作经历的总年限必须能解释"社会工龄 - 司龄"。
否则同一个人在花名册、教育经历、工作经历三处的说法互相矛盾。
"""
import random
from datetime import date, timedelta

import common as K
import config as C
import identity as I

# 本科院校 → 可能的研究生院校（同层次或更高一档）
DEGREE_SEQ = ["大专", "本科", "硕士", "博士"]


def _shift_months(d, n):
    """日期按月平移，自动处理月末越界。"""
    y = d.year + (d.month - 1 + n) // 12
    m = (d.month - 1 + n) % 12 + 1
    day = min(d.day, [31, 29 if (y % 4 == 0 and y % 100 != 0) or y % 400 == 0 else 28,
                      31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1])
    return date(y, m, day)


def build_education(employees, rng):
    rows = []
    eid = 0
    for e in employees:
        deg = e["_degree"]
        uni = e["_university"]
        major = e["_major"]
        grad = e["graduation_date"]
        birth = e["_birth"]

        # 学历链条：博士有本硕，硕士有本科，本科及以下只有最高学历本身
        chain = []
        if deg == "博士":
            chain = ["本科", "硕士", "博士"]
        elif deg == "硕士":
            chain = ["本科", "硕士"]
        else:
            chain = [deg]

        # 从最高学历往前倒推
        cur_end = grad
        segs = []
        for i, d in enumerate(reversed(chain)):
            dur = {"大专": 3, "本科": 4, "硕士": 3, "博士": 4}[d]
            # 硕博可能延期
            if d in ("硕士", "博士") and rng.random() < 0.18:
                dur += 1
            start = date(cur_end.year - dur, 9, 1)
            segs.append((d, start, cur_end))
            cur_end = start - timedelta(days=1)

        for i, (d, start, end) in enumerate(segs):
            eid += 1
            if d == chain[-1]:
                school, maj = uni, major
            else:
                school = I.pick_university(rng, d)
                maj = I.pick_major(rng, e["_org"]["func_tag"], d)
            is_full = 1
            # 少量在职学历（非全日制）
            if d in ("硕士",) and rng.random() < 0.12:
                is_full = 0
            rows.append({
                "education_id": f"EDU{eid:06d}",
                "emp_id": e["emp_id"],
                "education_seq": i + 1,
                "degree": d,
                "degree_awarded": d,
                "school_name": school,
                "school_country": "中国" if "海外" not in school else "海外",
                "major_name": maj,
                "major_category": {"计算机科学与技术": "工学", "软件工程": "工学",
                                   "信息管理与信息系统": "管理学",
                                   "工商管理": "管理学", "会计学": "管理学",
                                   "金融学": "经济学", "法学": "法学",
                                   "新闻传播学": "文学", "数学与应用数学": "理学",
                                   }.get(maj, "工学"),
                "start_date": start,
                "end_date": end,
                "is_full_time": is_full,
                "study_mode": "全日制" if is_full else "非全日制",
                "is_highest": 1 if d == chain[-1] else 0,
                "thesis_title": "",
                "honors": rng.choice(["", "", "", "校级奖学金", "优秀毕业生", "国家奖学金"]),
                "cert_no": f"{rng.randint(10**10, 10**11 - 1)}",
                "verify_status": "已核验",
            })
    return rows


def build_work_history(employees, rng):
    """入司前工作经历：条数与"社会工龄 - 司龄"匹配。"""
    # 互联网行业常见去向
    COMPANIES = [
        ("字节跳动", "互联网"), ("腾讯", "互联网"), ("阿里巴巴", "互联网"),
        ("美团", "互联网"), ("京东", "互联网"), ("百度", "互联网"),
        ("网易", "互联网"), ("快手", "互联网"), ("滴滴", "互联网"),
        ("小米", "硬件"), ("华为", "通信"), ("中兴", "通信"),
        ("用友网络", "企业服务"), ("金蝶软件", "企业服务"), ("浪潮信息", "企业服务"),
        ("神州数码", "IT服务"), ("中软国际", "IT服务"), ("软通动力", "IT服务"),
        ("中国移动", "通信"), ("中国电信", "通信"), ("招商银行", "金融"),
        ("平安科技", "金融科技"), ("微众银行", "金融科技"), ("蚂蚁集团", "金融科技"),
        ("携程", "互联网"), ("哔哩哔哩", "互联网"), ("小红书", "互联网"),
        ("商汤科技", "AI"), ("旷视科技", "AI"), ("第四范式", "AI"),
        ("SAP", "外企"), ("Oracle", "外企"), ("微软", "外企"), ("IBM", "外企"),
        ("埃森哲", "咨询"), ("德勤", "咨询"), ("普华永道", "咨询"),
    ]
    TITLES = {
        "tech": ["后端开发工程师", "前端开发工程师", "服务端工程师", "架构师",
                 "技术专家", "研发工程师"],
        "algo": ["算法工程师", "机器学习工程师", "数据科学家", "推荐算法工程师"],
        "data": ["数据分析师", "数据仓库工程师", "BI 工程师", "数据开发工程师"],
        "qa": ["测试工程师", "测试开发工程师", "质量工程师"],
        "product": ["产品经理", "高级产品经理", "产品专家"],
        "design": ["UI 设计师", "交互设计师", "视觉设计师"],
        "ops": ["运维工程师", "SRE", "系统工程师"],
        "sec": ["安全工程师", "安全研究员"],
        "sales": ["销售经理", "客户经理", "大客户销售"],
        "cs": ["客户成功经理", "售后工程师", "技术支持"],
        "mkt": ["市场经理", "品牌经理", "增长运营"],
        "hr": ["HRBP", "招聘专员", "薪酬绩效专员", "人力资源经理"],
        "fin": ["财务专员", "财务经理", "核算会计"],
        "legal": ["法务专员", "法务经理", "合规经理"],
        "admin": ["行政专员", "行政主管"],
        "pmo": ["项目经理", "PMO", "项目助理"],
        "content": ["内容运营", "编辑"],
        "review": ["内容审核员", "审核组长"],
    }

    rows = []
    wid = 0
    for e in employees:
        func = e["_org"]["func_tag"]
        social_m = max(0, e["social_service_months"])
        tenure_m = max(0, e["service_months"])
        pre_m = social_m - tenure_m
        # 入司前经历总月数
        if pre_m < 8:
            n = 0
        elif pre_m < 30:
            n = 1
        elif pre_m < 72:
            n = rng.choices([1, 2], [0.55, 0.45])[0]
        elif pre_m < 132:
            n = rng.choices([2, 3], [0.6, 0.4])[0]
        else:
            n = rng.choices([2, 3, 4], [0.35, 0.45, 0.20])[0]

        if n == 0:
            continue

        # 把 pre_m 个月切成 n 段（越早的段越长，符合"早年久、近年跳槽快"）
        weights = [1.0 / (i + 1) for i in range(n)]
        tot = sum(weights)
        seg_months = [max(3, int(pre_m * w / tot)) for w in weights]
        # 日期从入职日往前倒推
        cursor = e["hire_date"]
        titles = TITLES.get(func, ["工程师"])
        for i in range(n):
            m = seg_months[i]
            end = cursor - timedelta(days=rng.randint(10, 45))
            start = _shift_months(end, -m)
            if start < date(2005, 1, 1):
                start = date(2005, 1, 1)
            # 下界收敛后必须重新校验顺序，否则会写出 start > end 的倒置经历
            if start >= end:
                end = min(end, C.REF_DATE)
                start = max(date(2005, 1, 1), end - timedelta(days=90))
                if start >= end:
                    continue
            comp, ind = rng.choice(COMPANIES)
            wid += 1
            rows.append({
                "work_history_id": f"WH{wid:06d}",
                "emp_id": e["emp_id"],
                "history_seq": n - i,      # 越早的序号越大
                "company_name": comp,
                "company_industry": ind,
                "company_size": rng.choice(["1000人以上", "500-1000人", "100-500人", "50-100人"]),
                "job_title": rng.choice(titles),
                "job_family": func,
                "start_date": start,
                "end_date": end,
                "is_internship": 0,
                "report_to_title": rng.choice(["技术总监", "部门经理", "CTO", "VP"]),
                "leave_reason": rng.choice(["职业发展", "业务调整", "团队变动",
                                            "薪资待遇", "个人原因"]),
                "salary_range": rng.choice(["15-25K", "25-35K", "35-50K", "50-70K"]),
                "reference_check": rng.choice(["已核实", "未核实"]),
                "verify_status": "已核验",
                "remark": "",
            })
            cursor = start
    return rows


def build_internship(employees, rng):
    """实习经历：只有校招生/低职级概率高。"""
    rows = []
    iid = 0
    for e in employees:
        if e["grade_code"] not in ("P3", "P4", "P5"):
            continue
        p = {"P3": 0.55, "P4": 0.42, "P5": 0.28}[e["grade_code"]]
        if rng.random() > p:
            continue
        n = rng.choices([1, 2], [0.72, 0.28])[0]
        cursor = e["graduation_date"]
        for i in range(n):
            iid += 1
            end = cursor - timedelta(days=rng.randint(30, 200))
            start = end - timedelta(days=rng.randint(60, 180))
            rows.append({
                "internship_id": f"INT{iid:06d}",
                "emp_id": e["emp_id"],
                "seq_no": i + 1,
                "company_name": rng.choice([
                    "字节跳动", "腾讯", "阿里巴巴", "美团", "百度", "网易",
                    "商汤科技", "中科院计算所", "微软亚洲研究院"]),
                "department": rng.choice(["基础架构部", "推荐算法组", "数据平台部",
                                          "客户端研发部", "产品部"]),
                "job_title": rng.choice(["实习生", "研发实习生", "算法实习生",
                                         "产品实习生"]),
                "start_date": start,
                "end_date": end,
                "duration_months": max(1, (end - start).days // 30),
                "is_converted": 1 if rng.random() < 0.35 else 0,
                "mentor_name": "",
                "performance": rng.choice(["优秀", "良好", "良好", "合格"]),
                "certificate_no": "",
            })
            cursor = start
    return rows
