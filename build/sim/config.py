# -*- coding: utf-8 -*-
"""模拟数据集全局配置：公司、时间、组织树、职级、岗位族、工作地。

设计原则：
1. 所有随机都从 MASTER_SEED 派生子种子，保证可复现；
2. 时间基准 REF_DATE = 2026-10-31，数据覆盖 2026 年 1-10 月；
3. 组织树按"公司 → 事业群 → 中心 → 部门 → 组"五层设计，叶子节点挂编制人数。
"""
from datetime import date

MASTER_SEED = 20261109

# ---------------- 时间 ----------------
REF_DATE = date(2026, 10, 31)      # 数据快照基准日（月末）
FY_START = date(2026, 1, 1)        # 当年起始
FY_YEAR = 2026
MONTHS = list(range(1, 11))        # 2026-01 ~ 2026-10，共 10 个月

# ---------------- 公司 ----------------
COMPANY_CN = "云启科技"
COMPANY_EN = "Yunqi Technology"
COMPANY_SHORT = "云启"
DOMAIN = "yunqi-tech.com"
# 五年期公司：2021 年成立，到 2026-10 正好五年出头。
# 这条约束会传导到所有地方——没有人司龄超过 5 年，
# 组织不会从 2015 年就存在，股权只有 4 个授予批次，绩效只跑了 3 个完整年度。
FOUNDED = date(2021, 6, 18)
INDUSTRY = "互联网/企业服务"

# 法人主体：(编码, 中文名, 简称, 城市, 社保缴纳地, 员工数占比, 成立日期)
# 五年期公司的扩张路径：北京总部先行，上海/深圳随后开城，香港做境外收单
LEGAL_ENTITIES = [
    ("LE-BJ-001", "云启科技（北京）有限公司", "北京主体", "北京", "北京", 0.58, date(2021, 6, 18)),
    ("LE-SH-002", "云启科技（上海）有限公司", "上海主体", "上海", "上海", 0.24, date(2022, 3, 9)),
    ("LE-SZ-003", "云启网络技术（深圳）有限公司", "深圳主体", "深圳", "深圳", 0.13, date(2023, 5, 16)),
    ("LE-HK-004", "云启科技（香港）有限公司", "香港主体", "香港", "香港", 0.05, date(2024, 9, 2)),
]

# 工作地：(编码, 城市, 办公点, 时区)
WORK_LOCATIONS = [
    ("WL-BJ-01", "北京", "望京 SOHO T3", "Asia/Shanghai"),
    ("WL-BJ-02", "北京", "中关村软件园二期", "Asia/Shanghai"),
    ("WL-SH-01", "上海", "张江人工智能岛", "Asia/Shanghai"),
    ("WL-SH-02", "上海", "徐汇滨江 AI  Tower", "Asia/Shanghai"),
    ("WL-SZ-01", "深圳", "深圳湾科技生态园", "Asia/Shanghai"),
    ("WL-HZ-01", "杭州", "未来科技城", "Asia/Shanghai"),
    ("WL-CD-01", "成都", "天府软件园 C 区", "Asia/Shanghai"),
    ("WL-HK-01", "香港", "观塘 One Bay East", "Asia/Hong_Kong"),
]

# ---------------- 职级 ----------------
# (职级编码, 职级名称, 序列, 层级序号, 薪酬带宽下限(月), 上限(月), 典型年限)
GRADES = [
    ("P3",  "助理级",   "P", 3,   9000,  14000, "0-1 年"),
    ("P4",  "初级",     "P", 4,  13000,  19000, "1-3 年"),
    ("P5",  "中级",     "P", 5,  19000,  29000, "3-5 年"),
    ("P6",  "高级",     "P", 6,  27000,  41000, "5-8 年"),
    ("P7",  "资深",     "P", 7,  39000,  59000, "8-11 年"),
    ("P8",  "专家",     "P", 8,  56000,  86000, "11-15 年"),
    ("P9",  "资深专家", "P", 9,  82000, 132000, "15 年以上"),
    ("M1",  "主管",     "M", 1,  31000,  46000, "带队 5-10 人"),
    ("M2",  "经理",     "M", 2,  43000,  66000, "带队 10-30 人"),
    ("M3",  "高级经理", "M", 3,  62000,  96000, "带队 30-80 人"),
    ("M4",  "总监",     "M", 4,  92000, 150000, "带队 80 人以上"),
]
GRADE_INDEX = {g[0]: i for i, g in enumerate(GRADES)}

# ---------------- 职位族 ----------------
# (编码, 名称, 序列倾向, 典型职级区间)
JOB_FAMILIES = [
    ("JF-TECH",  "技术研发",   "P", ("P4",  "P9")),
    ("JF-ALGO",  "算法数据",   "P", ("P5",  "P9")),
    ("JF-QA",    "质量保障",   "P", ("P4",  "P7")),
    ("JF-SEC",   "安全",       "P", ("P5",  "P8")),
    ("JF-PROD",  "产品",       "P", ("P4",  "P9")),
    ("JF-DESIGN", "设计",      "P", ("P4",  "P8")),
    ("JF-OPS",   "运营",       "P", ("P4",  "P8")),
    ("JF-CONTENT", "内容",     "P", ("P4",  "P7")),
    ("JF-REVIEW", "内容审核",  "P", ("P3",  "P6")),
    ("JF-SALES", "销售",       "P", ("P4",  "P9")),
    ("JF-CS",    "客户成功",   "P", ("P4",  "P8")),
    ("JF-MKT",   "市场",       "P", ("P4",  "P8")),
    ("JF-HR",    "人力资源",   "P", ("P4",  "P8")),
    ("JF-FIN",   "财务",       "P", ("P4",  "P8")),
    ("JF-LEGAL", "法务合规",   "P", ("P5",  "P9")),
    ("JF-ADMIN", "行政",       "P", ("P3",  "P7")),
    ("JF-PMO",   "项目管理",   "P", ("P5",  "P8")),
]

# ---------------- 组织树 ----------------
# 结构：(名称, 职能标签, 编制人数, [子节点...])
# 职能标签决定岗位族、职级分布、是否计工时、是否扛销售指标
ORG_TREE = (
    "云启科技", "corp", 0, [
        ("总裁办", "admin", 8, []),
        ("战略投资部", "strategy", 14, []),

        # ========== 事业群一：消费业务（C 端）==========
        ("消费业务事业群", "bg", 0, [
            ("消费产品部", "product", 46, [
                ("社交产品组", "product", 18, []),
                ("会员与权益组", "product", 14, []),
                ("商业化产品组", "product", 14, []),
            ]),
            ("消费研发中心", "tech", 0, [
                ("客户端研发部", "tech", 96, [
                    ("Android 组", "tech", 30, []),
                    ("iOS 组", "tech", 28, []),
                    ("前端组", "tech", 24, []),
                    ("跨端框架组", "tech", 14, []),
                ]),
                ("服务端研发部", "tech", 108, [
                    ("交易服务组", "tech", 32, []),
                    ("会员服务组", "tech", 26, []),
                    ("消息与 IM 组", "tech", 28, []),
                    ("内容服务组", "tech", 22, []),
                ]),
                ("消费数据部", "data", 34, [
                    ("增长数据组", "data", 18, []),
                    ("用户画像组", "data", 16, []),
                ]),
            ]),
            ("内容运营中心", "content", 0, [
                ("内容运营部", "content", 72, [
                    ("话题运营组", "content", 26, []),
                    ("创作者运营组", "content", 26, []),
                    ("活动运营组", "content", 20, []),
                ]),
                ("内容审核部", "review", 128, [
                    ("审核一组", "review", 44, []),
                    ("审核二组", "review", 42, []),
                    ("审核策略组", "review", 26, []),
                    ("质检与培训组", "review", 16, []),
                ]),
            ]),
            ("用户增长部", "growth", 58, [
                ("投放增长组", "growth", 24, []),
                ("裂变与活动组", "growth", 18, []),
                ("渠道增长组", "growth", 16, []),
            ]),
            ("用户研究部", "research", 20, [
                ("定量研究组", "research", 11, []),
                ("定性研究组", "research", 9, []),
            ]),
        ]),

        # ========== 事业群二：企业服务（SaaS）==========
        ("企业服务事业群", "bg", 0, [
            ("SaaS 产品部", "product", 64, [
                ("协作产品组", "product", 22, []),
                ("数据看板产品组", "product", 20, []),
                ("开放平台组", "product", 22, []),
            ]),
            ("SaaS 研发中心", "tech", 0, [
                ("应用研发部", "tech", 104, [
                    ("协作应用组", "tech", 34, []),
                    ("低代码引擎组", "tech", 30, []),
                    ("开放平台研发组", "tech", 26, []),
                    ("计费与订阅组", "tech", 14, []),
                ]),
                ("解决方案研发部", "tech", 62, [
                    ("行业方案一组", "tech", 32, []),
                    ("行业方案二组", "tech", 30, []),
                ]),
            ]),
            ("售前咨询部", "presales", 38, [
                ("华北售前组", "presales", 14, []),
                ("华东售前组", "presales", 13, []),
                ("华南售前组", "presales", 11, []),
            ]),
            ("客户成功部", "cs", 132, [
                ("大客户成功组", "cs", 44, []),
                ("成长客户成功组", "cs", 46, []),
                ("技术支持组", "cs", 42, []),
            ]),
            ("交付实施部", "delivery", 118, [
                ("交付一组", "delivery", 40, []),
                ("交付二组", "delivery", 38, []),
                ("交付三组", "delivery", 40, []),
            ]),
        ]),

        # ========== 事业群三：平台技术（中台）==========
        ("平台技术事业群", "bg", 0, [
            ("基础架构部", "tech", 118, [
                ("计算与容器组", "tech", 34, []),
                ("存储与数据库组", "tech", 32, []),
                ("中间件组", "tech", 28, []),
                ("网络与 CDN 组", "tech", 24, []),
            ]),
            ("数据平台部", "data", 96, [
                ("数仓与离线组", "data", 34, []),
                ("实时计算组", "data", 30, []),
                ("数据治理组", "data", 18, []),
                ("BI 与指标体系组", "data", 14, []),
            ]),
            ("算法中心", "algo", 82, [
                ("推荐算法组", "algo", 30, []),
                ("搜索算法组", "algo", 20, []),
                ("大模型应用组", "algo", 22, []),
                ("风控算法组", "algo", 10, []),
            ]),
            ("质量保障部", "qa", 58, [
                ("自动化测试组", "qa", 26, []),
                ("性能与稳定性组", "qa", 18, []),
                ("测试开发组", "qa", 14, []),
            ]),
            ("信息安全部", "sec", 42, [
                ("安全研发组", "sec", 18, []),
                ("安全运营组", "sec", 14, []),
                ("合规与隐私组", "sec", 10, []),
            ]),
            ("SRE 运维部", "sre", 44, [
                ("稳定性保障组", "sre", 24, []),
                ("成本优化组", "sre", 12, []),
                ("值班响应组", "sre", 8, []),
            ]),
        ]),

        # ========== 事业群四：商业化 ==========
        ("商业化事业群", "bg", 0, [
            ("销售部", "sales", 186, [
                ("华北销售大区", "sales", 56, []),
                ("华东销售大区", "sales", 54, []),
                ("华南销售大区", "sales", 40, []),
                ("线上销售组", "sales", 36, []),
            ]),
            ("市场部", "mkt", 68, [
                ("品牌市场组", "mkt", 20, []),
                ("数字营销组", "mkt", 24, []),
                ("活动与会展组", "mkt", 14, []),
                ("内容营销组", "mkt", 10, []),
            ]),
            ("渠道生态部", "channel", 44, [
                ("渠道管理组", "channel", 24, []),
                ("生态合作组", "channel", 20, []),
            ]),
            ("商务运营部", "bizops", 40, [
                ("合同与订单组", "bizops", 18, []),
                ("定价与政策组", "bizops", 12, []),
                ("销售运营组", "bizops", 10, []),
            ]),
        ]),

        # ========== 事业群五：国际化 ==========
        ("国际化事业群", "bg", 0, [
            ("海外产品部", "intl", 32, [
                ("东南亚产品组", "intl", 18, []),
                ("中东产品组", "intl", 14, []),
            ]),
            ("海外运营部", "intl", 44, [
                ("本地化运营组", "intl", 24, []),
                ("海外社区运营组", "intl", 20, []),
            ]),
            ("海外 BD 部", "intl", 26, [
                ("东南亚 BD 组", "intl", 14, []),
                ("中东 BD 组", "intl", 12, []),
            ]),
        ]),

        # ========== 职能中心 ==========
        ("人力资源中心", "hr", 0, [
            ("招聘部", "hr", 26, [
                ("技术招聘组", "hr", 14, []),
                ("非技术招聘组", "hr", 12, []),
            ]),
            ("HRBP 部", "hr", 30, [
                ("业务 HRBP 组", "hr", 20, []),
                ("职能 HRBP 组", "hr", 10, []),
            ]),
            ("薪酬绩效部", "hr", 14, []),
            ("组织发展部", "hr", 10, []),
            ("培训发展部", "hr", 9, []),
        ]),
        ("财务中心", "fin", 0, [
            ("会计核算部", "fin", 22, []),
            ("资金税务部", "fin", 12, []),
            ("财务 BP 部", "fin", 16, []),
            ("内审部", "fin", 8, []),
        ]),
        ("法务合规中心", "legal", 0, [
            ("法务部", "legal", 16, []),
            ("合规与隐私部", "legal", 10, []),
            ("知识产权组", "legal", 6, []),
        ]),
        ("行政中心", "admin", 0, [
            ("行政服务部", "admin", 24, []),
            ("IT 支持部", "admin", 14, []),
            ("采购部", "admin", 12, []),
        ]),
        ("项目管理办公室", "pmo", 26, [
            ("研发 PMO 组", "pmo", 16, []),
            ("业务 PMO 组", "pmo", 10, []),
        ]),
    ],
)

# 职能标签 → 岗位族 / 是否扛销售指标 / 是否需填报工时 / 出勤形态
FUNC_PROFILE = {
    "tech":      dict(family="JF-TECH",   sales=0.0, timesheet=0.95, remote=0.35),
    "data":      dict(family="JF-ALGO",   sales=0.0, timesheet=0.90, remote=0.30),
    "algo":      dict(family="JF-ALGO",   sales=0.0, timesheet=0.90, remote=0.30),
    "qa":        dict(family="JF-QA",     sales=0.0, timesheet=0.90, remote=0.25),
    "sec":       dict(family="JF-SEC",    sales=0.0, timesheet=0.85, remote=0.20),
    "sre":       dict(family="JF-TECH",   sales=0.0, timesheet=0.80, remote=0.15),
    "product":   dict(family="JF-PROD",   sales=0.0, timesheet=0.60, remote=0.40),
    "design":    dict(family="JF-DESIGN", sales=0.0, timesheet=0.55, remote=0.45),
    "content":   dict(family="JF-CONTENT", sales=0.0, timesheet=0.35, remote=0.20),
    "review":    dict(family="JF-REVIEW", sales=0.0, timesheet=0.30, remote=0.05),
    "growth":    dict(family="JF-OPS",    sales=0.35, timesheet=0.40, remote=0.25),
    "research":  dict(family="JF-OPS",    sales=0.0, timesheet=0.50, remote=0.35),
    "sales":     dict(family="JF-SALES",  sales=1.0, timesheet=0.15, remote=0.10),
    "presales":  dict(family="JF-SALES",  sales=0.5, timesheet=0.40, remote=0.20),
    "cs":        dict(family="JF-CS",     sales=0.25, timesheet=0.45, remote=0.20),
    "delivery":  dict(family="JF-PMO",    sales=0.0, timesheet=0.95, remote=0.10),
    "mkt":       dict(family="JF-MKT",    sales=0.15, timesheet=0.35, remote=0.25),
    "channel":   dict(family="JF-SALES",  sales=0.6, timesheet=0.25, remote=0.15),
    "bizops":    dict(family="JF-OPS",    sales=0.0, timesheet=0.30, remote=0.25),
    "intl":      dict(family="JF-OPS",    sales=0.2, timesheet=0.35, remote=0.20),
    "hr":        dict(family="JF-HR",     sales=0.0, timesheet=0.25, remote=0.25),
    "fin":       dict(family="JF-FIN",    sales=0.0, timesheet=0.25, remote=0.20),
    "legal":     dict(family="JF-LEGAL",  sales=0.0, timesheet=0.20, remote=0.20),
    "admin":     dict(family="JF-ADMIN",  sales=0.0, timesheet=0.15, remote=0.05),
    "pmo":       dict(family="JF-PMO",    sales=0.0, timesheet=0.80, remote=0.25),
    "strategy":  dict(family="JF-FIN",    sales=0.0, timesheet=0.20, remote=0.30),
    "corp":      dict(family="JF-ADMIN",  sales=0.0, timesheet=0.10, remote=0.20),
    "bg":        dict(family="JF-ADMIN",  sales=0.0, timesheet=0.10, remote=0.20),
}

# 目标人数 3000，但允许自然溢出——真实公司花名册不会正好整数，
# 生成器按编制比例分配后四舍五入，最终人数落在 2950~3050 之间即视为达标。
TARGET_HEADCOUNT = 3000
HEADCOUNT_TOLERANCE = 60

# 离职率（按职能差异化，研发/审核/销售流动快）
# 已离职人员数量目标：约在职人数的一半。
# 五年期公司累计招聘 ≈ 在册 3000 + 离职 1500，年化招聘率约 30%，
# 与互联网行业 25%~35% 的区间吻合。
LEAVER_TARGET = 1500

ATTRITION_BY_FUNC = {
    "review": 0.42, "sales": 0.30, "content": 0.24, "cs": 0.20,
    "delivery": 0.18, "tech": 0.15, "data": 0.14, "algo": 0.12,
    "qa": 0.16, "sec": 0.10, "sre": 0.13, "product": 0.13,
    "design": 0.15, "growth": 0.19, "mkt": 0.18, "hr": 0.14,
    "fin": 0.11, "legal": 0.09, "admin": 0.17, "pmo": 0.12,
    "presales": 0.17, "channel": 0.16, "bizops": 0.14,
    "intl": 0.20, "research": 0.15, "strategy": 0.08, "corp": 0.06,
}
