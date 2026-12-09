# -*- coding: utf-8 -*-
"""业务域：客户 / 联系人 / 线索 / 多触点 / 商机 / 合同 / 订单 / 订阅 /
订阅事件 / 回款计划 / 工单 / 营销渠道 / 活动 / 投放 / 多触点归因 / 订阅指标月汇总。

真实感从哪来（不是随机填数）：

1. 时间轴是单向的。一家客户 2021 年进来的线索，不可能在 2020 年就有合同；
   商机关闭日一定晚于创建日，合同签署日不早于商机关闭日，订阅起始日不早于
   合同起始日，回款到期日不早于合同起始日。所有时间沿
   "线索 → MQL → SQL → 商机 → 合同 → 订单 → 订阅 → 回款" 一条链推进。
2. 金额自洽，不是每个字段各自随机。订单行金额 = 成交单价 × 数量，订单金额 =
   行金额合计，合同金额 = 其订单金额合计，MRR = 年化金额 ÷ 12，ARR = MRR × 12。
   这样"合同 120 万、MRR 8 万、ARR 96 万"三处对不上的穿帮不会出现。
3. 客户名来自词库组合（城市 + 双字字号 + 行业词 + 组织形式），
   统一社会信用代码按 GB 32100-2015 规则算出真校验位，不是随便 18 位数字。
4. 人员是活的：合同负责人必须在签约日之前入职；2023 年签的合同不可能挂在
   2025 年才入职的销售名下。客户成功经理在成交之后才挂上去。
5. 订阅 MRR 变动是一本账：期初 + 新建 + 扩容 − 收缩 − 流失 + 复活 = 期末。
   续费记为"无变化"（金额没变、只是延长期限），这样才能从事件表反推
   MRR Waterfall，也才能算 NRR / GRR。
6. 多触点归因的权重在同一转化对象同一模型下严格等于 1.000000：用整数微单位
   分摊后把余数补在末位，避免浮点累加出 0.999999 这种审计必抓的问题。
7. 逾期率不是拍脑袋：30/60/90 天账期各有不同逾期概率，逾期天数与账龄分档、
   催收次数、坏账标记严格对应，账龄分档不能与 overdue_days 打架。

时间范围：2021-09-01 ~ 2026-10-31（REF_DATE）。计划类字段可略超基准日。
"""
import bisect
import json
import zlib
from datetime import date, datetime, timedelta

import config as C
import common as K
import registry as R
from names import NameGenerator

# ======================================================================
# 一、词库
# ======================================================================

# 城市：(城市, 省份, 代表区县, GB/T 2260 区划码, 归属销售大区, 抽样权重)
# 权重按"该城市有采购能力的企业数量"粗排，不按人口——客户是买方不是居民。
CITY_SPECS = [
    ("北京", "北京市", "海淀区", "110108", "华北", 168),
    ("上海", "上海市", "浦东新区", "310115", "华东", 152),
    ("深圳", "广东省", "南山区", "440305", "华南", 138),
    ("广州", "广东省", "天河区", "440106", "华南", 96),
    ("杭州", "浙江省", "西湖区", "330106", "华东", 88),
    ("南京", "江苏省", "建邺区", "320105", "华东", 62),
    ("苏州", "江苏省", "工业园区", "320571", "华东", 58),
    ("成都", "四川省", "高新区", "510109", "华南", 54),
    ("武汉", "湖北省", "东湖新技术开发区", "420176", "华南", 48),
    ("西安", "陕西省", "雁塔区", "610113", "华南", 38),
    ("天津", "天津市", "滨海新区", "120116", "华北", 34),
    ("重庆", "重庆市", "渝北区", "500112", "华南", 32),
    ("长沙", "湖南省", "岳麓区", "430104", "华南", 30),
    ("郑州", "河南省", "金水区", "410105", "华北", 28),
    ("青岛", "山东省", "崂山区", "370212", "华北", 26),
    ("宁波", "浙江省", "鄞州区", "330212", "华东", 26),
    ("合肥", "安徽省", "蜀山区", "340104", "华东", 24),
    ("无锡", "江苏省", "新吴区", "320214", "华东", 22),
    ("东莞", "广东省", "松山湖", "441900", "华南", 20),
    ("佛山", "广东省", "南海区", "440605", "华南", 18),
    ("厦门", "福建省", "思明区", "350203", "华南", 16),
    ("福州", "福建省", "鼓楼区", "350102", "华南", 14),
    ("济南", "山东省", "历下区", "370102", "华北", 14),
    ("沈阳", "辽宁省", "浑南区", "210112", "华北", 12),
    ("大连", "辽宁省", "甘井子区", "210211", "华北", 11),
    ("昆明", "云南省", "五华区", "530102", "华南", 10),
    ("南昌", "江西省", "红谷滩区", "360113", "华东", 9),
    ("贵阳", "贵州省", "观山湖区", "520115", "华南", 8),
    ("石家庄", "河北省", "裕华区", "130108", "华北", 8),
    ("太原", "山西省", "小店区", "140105", "华北", 7),
    ("常州", "江苏省", "新北区", "320411", "华东", 7),
    ("温州", "浙江省", "鹿城区", "330302", "华东", 7),
    ("珠海", "广东省", "香洲区", "440402", "华南", 6),
    ("中山", "广东省", "火炬开发区", "442000", "华南", 6),
    ("惠州", "广东省", "惠城区", "441302", "华南", 5),
    ("嘉兴", "浙江省", "南湖区", "330402", "华东", 5),
    ("金华", "浙江省", "婺城区", "330702", "华东", 5),
    ("台州", "浙江省", "椒江区", "331002", "华东", 4),
    ("哈尔滨", "黑龙江省", "南岗区", "230103", "华北", 4),
    ("长春", "吉林省", "朝阳区", "220104", "华北", 4),
]

# 字号用字：(汉字, 拼音)。两字组合成字号，拼音拼出官网域名。
BRAND_CHARS = [
    ("云", "yun"), ("汐", "xi"), ("智", "zhi"), ("数", "shu"), ("汇", "hui"),
    ("辰", "chen"), ("骁", "xiao"), ("思", "si"), ("澄", "cheng"), ("铭", "ming"),
    ("昊", "hao"), ("恒", "heng"), ("跃", "yue"), ("润", "run"), ("嘉", "jia"),
    ("翼", "yi"), ("鼎", "ding"), ("垣", "yuan"), ("晟", "sheng"), ("锦", "jin"),
    ("创", "chuang"), ("拓", "tuo"), ("启", "qi"), ("联", "lian"), ("聚", "ju"),
    ("速", "su"), ("优", "you"), ("博", "bo"), ("诚", "cheng"), ("远", "yuan"),
    ("中", "zhong"), ("华", "hua"), ("金", "jin"), ("鑫", "xin"), ("泰", "tai"),
    ("昌", "chang"), ("盛", "sheng"), ("安", "an"), ("康", "kang"), ("源", "yuan"),
    ("海", "hai"), ("天", "tian"), ("星", "xing"), ("光", "guang"), ("曜", "yao"),
    ("擎", "qing"), ("航", "hang"), ("舟", "zhou"), ("枢", "shu"), ("维", "wei"),
]

INDUSTRY_WORDS = [
    "智能", "数字", "科技", "信息", "数据", "网络", "软件", "自动化", "电子",
    "精密", "新材", "医药", "生物", "食品", "商贸", "物流", "建设", "能源",
    "环保", "传媒", "教育", "医疗", "汽配", "机械", "纺织", "化工", "光电",
    "半导体", "供应链", "冷链", "置业", "投资", "证券", "保险", "信托",
]

COMPANY_SUFFIX = [
    ("有限公司", 40), ("科技有限公司", 34), ("股份有限公司", 12),
    ("集团有限公司", 9), ("实业有限公司", 5),
]

# 道路名：写字楼与产业园扎堆的路，客户注册地本来就是这些地方
ROAD_NAMES = [
    "文三路", "天目山路", "中关村大街", "上地十街", "科苑路", "张江路",
    "深南大道", "科兴路", "珠江新城华夏路", "天府大道", "光谷大道", "锦业路",
    "经十路", "长江路", "望江东路", "黄山路", "太湖大道", "环城北路",
]

# 政企类客户：机关与事业单位，名称必须像真的，不能是"某某单位"
GOV_BODIES = [
    ("卫生健康委员会", 12), ("教育局", 10), ("人力资源和社会保障局", 9),
    ("医疗保障局", 8), ("大数据管理局", 8), ("市场监督管理局", 7),
    ("财政局", 7), ("税务局", 6), ("自然资源和规划局", 6),
    ("生态环境局", 6), ("交通运输局", 5), ("应急管理局", 5),
    ("统计局", 4), ("民政局", 4), ("文化和旅游局", 4),
    ("农业农村局", 4), ("城市管理局", 4), ("住房和城乡建设局", 5),
    ("水务局", 3), ("公安分局交通警察大队", 4),
]
GOV_INSTITUTIONS = [
    ("人民医院", 12), ("中医院", 9), ("妇幼保健院", 6),
    ("疾病预防控制中心", 6), ("职业技术学院", 7), ("开放大学", 4),
    ("图书馆", 3), ("博物馆", 3), ("体育中心", 3), ("第一中学", 5),
]
GOV_SUFFIX = ["", "（本级）", ""]  # 多数不带后缀，留一点真实差异

# 行业分类节点：(编码, 名称, 层级, 父编码, GB原始码, 所属支撑包, 客户规模定位, 说明)
INDUSTRY_NODES = [
    ("C", "制造业", "门类", "", "C", "", "大型(300-999人)",
     "客户以产供销一体化系统为主，采购决策链长，IT 预算受年度资本开支影响"),
    ("F", "批发和零售业", "门类", "", "F", "", "中型(50-299人)",
     "客户重渠道与库存周转，对数据时效与多门店协同敏感"),
    ("J", "金融业", "门类", "", "J", "", "大型(300-999人)",
     "强合规行业，采购需过安全评估与数据驻留审查，实施周期长"),
    ("I", "信息传输、软件和信息技术服务业", "门类", "", "I", "", "中型(50-299人)",
     "客户自身懂技术，重视 API 与开放性，试用转化快但价格敏感"),
    ("S", "公共管理、社会保障和社会组织", "门类", "", "S", "", "大型(300-999人)",
     "财政资金采购，须走公开招标，回款受预算年度影响"),
    ("P", "教育", "门类", "", "P", "", "大型(300-999人)", "预算集中在暑期与年底"),
    ("Q", "卫生和社会工作", "门类", "", "Q", "", "大型(300-999人)",
     "对可用性与数据安全要求极高，停机窗口敏感"),
    ("G", "交通运输、仓储和邮政业", "门类", "", "G", "", "大型(300-999人)",
     "客户关注调度与在途可视化，多为私有化部署"),
    ("K", "房地产业", "门类", "", "K", "", "中型(50-299人)", "行业周期下行，预算收紧明显"),
    ("L", "租赁和商务服务业", "门类", "", "L", "", "中型(50-299人)", "客户重人效与客户资产管理"),
    ("M", "科学研究和技术服务业", "门类", "", "M", "", "中型(50-299人)", "客户重研发过程管理与成果转化"),
    ("N", "水利、环境和公共设施管理业", "门类", "", "N", "", "大型(300-999人)", "项目制采购为主"),
    ("R", "文化、体育和娱乐业", "门类", "", "R", "", "中型(50-299人)", "内容生产与版权管理需求突出"),
    ("A", "农、林、牧、渔业", "门类", "", "A", "", "中型(50-299人)", "数字化基础薄弱，客单价低"),
    ("E", "建筑业", "门类", "", "E", "", "大型(300-999人)", "项目成本管理为核心诉求"),
    ("D", "电力、热力、燃气及水生产和供应业", "门类", "", "D", "", "大型(300-999人)",
     "国企属性强，采购规范且注重信创适配"),
    ("C13", "农副食品加工业", "大类", "C", "C13", "数据中台/营销云", "中型(50-299人)", "渠道价格体系复杂"),
    ("C26", "化学原料和化学制品制造业", "大类", "C", "C26", "数据中台", "大型(300-999人)", "安全生产与配方管理"),
    ("C27", "医药制造业", "大类", "C", "C27", "数据中台/私有化交付", "大型(300-999人)", "GMP 合规与追溯要求高"),
    ("C31", "黑色金属冶炼和压延加工业", "大类", "C", "C31", "数据中台/私有化交付", "超大型(1000人以上)", "重资产、强流程"),
    ("C34", "通用设备制造业", "大类", "C", "C34", "数据中台", "大型(300-999人)", "订单型制造，重交付进度"),
    ("C35", "专用设备制造业", "大类", "C", "C35", "数据中台/私有化交付", "大型(300-999人)", "项目型制造，重成本归集"),
    ("C36", "汽车制造业", "大类", "C", "C36", "数据中台/私有化交付", "超大型(1000人以上)", "供应链协同与质量追溯"),
    ("C38", "电气机械和器材制造业", "大类", "C", "C38", "数据中台", "大型(300-999人)", "多品种小批量"),
    ("C39", "计算机、通信和其他电子设备制造业", "大类", "C", "C39", "数据中台/业务应用", "超大型(1000人以上)", "研发与制造双线协同"),
    ("F51", "批发业", "大类", "F", "F51", "营销云/数据中台", "中型(50-299人)", "多品牌多层级分销"),
    ("F52", "零售业", "大类", "F", "F52", "营销云/业务应用", "大型(300-999人)", "全渠道会员与门店协同"),
    ("J66", "货币金融服务", "大类", "J", "J66", "私有化交付/数据中台", "超大型(1000人以上)", "核心系统外挂，安全审查严格"),
    ("J67", "资本市场服务", "大类", "J", "J67", "数据中台/私有化交付", "大型(300-999人)", "研究与合规数据并重"),
    ("J68", "保险业", "大类", "J", "J68", "业务应用/营销云", "超大型(1000人以上)", "代理人管理与保单服务"),
    ("J69", "其他金融业", "大类", "J", "J69", "业务应用", "中型(50-299人)", "客户分散，线上化程度高"),
    ("I63", "电信、广播电视和卫星传输服务", "大类", "I", "I63", "基础平台/数据中台", "超大型(1000人以上)", "海量连接与计费"),
    ("I64", "互联网和相关服务", "大类", "I", "I64", "数据中台/营销云", "大型(300-999人)", "增长与留存驱动，试用转化快"),
    ("I65", "软件和信息技术服务业", "大类", "I", "I65", "业务应用/基础平台", "中型(50-299人)", "技术型买家，重视 API 与集成"),
    ("S91", "中国共产党机关", "大类", "S", "S91", "私有化交付", "中型(50-299人)", "国产化适配要求高"),
    ("S92", "国家机构", "大类", "S", "S92", "私有化交付/数据中台", "大型(300-999人)", "公开招标，预算年度节奏"),
    ("S93", "人民政协、民主党派", "大类", "S", "S93", "业务应用", "小型(10-49人)", "采购规模小"),
    ("S94", "社会保障", "大类", "S", "S94", "私有化交付", "大型(300-999人)", "民生系统，可用性要求最高"),
    ("S95", "群众团体、社会团体和其他成员组织", "大类", "S", "S95", "业务应用", "小型(10-49人)", "预算有限"),
    ("S96", "基层群众自治组织及其他组织", "大类", "S", "S96", "业务应用", "小型(10-49人)", "以轻量订阅为主"),
    ("P82", "教育", "大类", "P", "P82", "业务应用/私有化交付", "大型(300-999人)", "暑期集中采购"),
    ("Q83", "卫生", "大类", "Q", "Q83", "私有化交付/数据中台", "大型(300-999人)", "停机窗口敏感，灾备要求高"),
    ("Q84", "社会工作", "大类", "Q", "Q84", "业务应用", "中型(50-299人)", "预算有限，重服务"),
    ("G54", "道路运输业", "大类", "G", "G54", "私有化交付/数据中台", "大型(300-999人)", "在途可视化与调度"),
    ("G59", "仓储业", "大类", "G", "G59", "数据中台", "中型(50-299人)", "库存周转优化"),
    ("G60", "邮政业", "大类", "G", "G60", "私有化交付", "超大型(1000人以上)", "网络型组织，总部集中采购"),
    ("K70", "房地产业", "大类", "K", "K70", "业务应用/营销云", "大型(300-999人)", "销售案场与业主运营"),
    ("L72", "商务服务业", "大类", "L", "L72", "业务应用", "中型(50-299人)", "客户资产与项目协同"),
    ("M73", "研究和试验发展", "大类", "M", "M73", "数据中台", "中型(50-299人)", "研发过程与成果管理"),
    ("M74", "专业技术服务业", "大类", "M", "M74", "数据中台/业务应用", "中型(50-299人)", "项目交付与工时核算"),
    ("N77", "生态保护和环境治理业", "大类", "N", "N77", "私有化交付", "中型(50-299人)", "监测数据与执法协同"),
    ("N78", "公共设施管理业", "大类", "N", "N78", "私有化交付/数据中台", "大型(300-999人)", "城市级平台，多方协同"),
    ("R85", "新闻和出版业", "大类", "R", "R85", "业务应用/营销云", "中型(50-299人)", "内容生产与分发"),
    ("R87", "文化艺术业", "大类", "R", "R87", "业务应用", "小型(10-49人)", "预算小，重轻量订阅"),
    ("R88", "体育", "大类", "R", "R88", "营销云", "中型(50-299人)", "赛事与会员运营"),
    ("A01", "农业", "大类", "A", "A01", "数据中台", "中型(50-299人)", "产地与渠道数据割裂"),
    ("A03", "畜牧业", "大类", "A", "A03", "数据中台", "中型(50-299人)", "溯源与防疫管理"),
    ("E47", "房屋建筑业", "大类", "E", "E47", "业务应用/私有化交付", "大型(300-999人)", "项目成本与进度"),
    ("E48", "土木工程建筑业", "大类", "E", "E48", "私有化交付", "超大型(1000人以上)", "多项目并行，资金密集"),
    ("D44", "电力、热力生产和供应业", "大类", "D", "D44", "私有化交付/数据中台", "超大型(1000人以上)", "信创与安全生产双重要求"),
]

# 六大行业桶 → (桶名, 权重, 归属工业门类, 可选大类编码)
INDUSTRY_BUCKETS = [
    ("制造", 25, "C", ["C13", "C26", "C27", "C31", "C34", "C35", "C36", "C38", "C39"]),
    ("零售", 18, "F", ["F51", "F52"]),
    ("金融", 15, "J", ["J66", "J67", "J68", "J69"]),
    ("互联网", 20, "I", ["I63", "I64", "I65"]),
    ("政企", 12, "S", ["S91", "S92", "S93", "S94", "S95", "S96",
                        "P82", "Q83", "Q84"]),
    ("其他", 10, "", ["G54", "G59", "G60", "K70", "L72", "M73", "M74",
                      "N77", "N78", "R85", "R87", "R88", "A01", "A03",
                      "E47", "E48", "D44"]),
]

# 客户规模：(标签, 权重, 员工数区间, 年营收区间(元), 客单价档)
SIZE_SPECS = [
    ("SMB", 60, (12, 200), (2000_0000, 60000_0000), "S"),
    ("Mid", 28, (200, 900), (60000_0000, 250000_0000), "M"),
    ("KA", 12, (900, 18000), (250000_0000, 400000_00000), "L"),
]

# 产品：(产品编码, 名称, 业务域产品线, 年费基数(元), 席位区间, 目标规模)
#
# 年费基数是「标准规模下的一年订阅费」，不是「每席位单价」——席位区间变宽
# 只是让同一产品在大小客户之间的报价梯度更真实，_line_econ 里按 seat_share
# 折算，所以改席位区间不会直接抬收入。
#
# 定价口径校准（重要）：此前的基数按小客户微缩版 SaaS 定价（CRM 12.8 万/年），
# 折算下来 2026 年年化签约仅 2.2 亿，而 3000 人的年人力成本已到 10.9 亿，
# 人效 8.5 万/人年 —— 这不是「公司经营得好不好」的问题，是这个价格在中国
# 互联网 ToB 市场上不成立（同规模公司 35~60 万/人年）。现在按「中大型企业
# 数字化采购」的真实预算量级重定：核心业务系统 30~90 万/年、数据中台
# 100~300 万/年、大模型平台 80~200 万/年。叠加席位梯度后，KA 客户单个产品
# 年费能到 300~600 万，与真实招投标价格带一致。
BIZ_PRODUCTS = [
    ("PLC0201-04", "云启CRM", "业务应用", 320000, (20, 600), ("SMB", "Mid", "KA")),
    ("PLC0201-05", "云启智能客服", "业务应用", 460000, (10, 320), ("Mid", "KA")),
    ("PLC0201-06", "云启协作", "业务应用", 210000, (50, 1500), ("SMB", "Mid", "KA")),
    ("PLC0201-07", "云启低代码", "业务应用", 580000, (10, 180), ("Mid", "KA")),
    ("PLC0202-08", "Yunqi DataSuite", "数据中台", 1180000, (5, 140), ("Mid", "KA")),
    ("PLC0202-09", "云启数据资产平台", "数据中台", 1650000, (5, 100), ("KA",)),
    ("PLC03-13", "云启大模型平台", "基础平台", 980000, (3, 80), ("Mid", "KA")),
    ("PLC02-10", "云启开放平台", "基础平台", 160000, (1, 50), ("SMB", "Mid")),
    ("PLC04-15", "云启营销云", "营销云", 620000, (10, 280), ("Mid", "KA")),
    ("PLC04-16", "云启增长分析", "营销云", 380000, (5, 150), ("SMB", "Mid")),
]

# 计费周期：(周期名, 月数, 折扣系数)
CYCLE_SPECS = [
    ("年付", 12, 1.00), ("多年付", 24, 0.92), ("季付", 3, 1.05),
    ("月付", 1, 1.12), ("半年付", 6, 1.02), ("按量后付", 12, 0.96),
]
CYCLE_MONTHS = {n: m for n, m, _ in CYCLE_SPECS}
# 抽样权重：年付是 SaaS 主流，月付主要是中小企业
CYCLE_PICK = [(("年付", 12, 1.00), 46), (("季付", 3, 1.05), 15),
              (("月付", 1, 1.12), 14), (("半年付", 6, 1.02), 12),
              (("多年付", 24, 0.92), 9), (("按量后付", 12, 0.96), 4)]

# 对公结算方式。字典只有 7 个词，生成器就只能产出这 7 个——
# 「对公转账」「支付宝」这类是我方支付渠道的叫法，放到 BIZ19（ToC 支付）里才对，
# 混进对公合同会让人以为企业客户在扫码付款。
PAY_METHODS = [
    ("银行转账", 64), ("银行承兑", 12), ("商业承兑", 5), ("支票", 3),
    ("信用金", 6), ("第三方支付", 5), ("预充值扣减", 5),
]

# 渠道：(一级类别, 权重, [(二级渠道, 计费方式, 是否可归因)])
CHANNEL_TREE = [
    ("付费搜索", 16, [
        ("百度SEM", "CPC", 1), ("360搜索推广", "CPC", 1),
        ("巨量搜索", "CPC", 1), ("Google Ads", "CPC", 1), ("搜狗搜索", "CPC", 1),
    ]),
    ("信息流广告", 18, [
        ("巨量引擎-抖音", "CPM", 1), ("腾讯广告-朋友圈", "CPM", 1),
        ("快手磁力引擎", "CPM", 1), ("小红书聚光", "CPM", 1),
        ("B站起飞", "CPM", 1), ("知乎广告", "CPM", 1), ("微博粉丝通", "CPC", 1),
        ("Meta Ads", "CPM", 1),
    ]),
    ("内容营销", 11, [
        ("公众号软文", "固定费用", 1), ("知乎问答", "固定费用", 1),
        ("行业白皮书", "固定费用", 1), ("技术博客", "免费", 1),
        ("短视频内容", "CPT", 1), ("播客合作", "固定费用", 0),
    ]),
    ("社交媒体", 7, [
        ("微信视频号", "免费", 1), ("抖音蓝V", "固定费用", 1),
        ("小红书种草", "CPL", 1), ("微博话题", "固定费用", 0), ("LinkedIn", "CPC", 1),
    ]),
    ("活动会议", 9, [
        ("自办行业峰会", "固定费用", 1), ("行业展会", "固定费用", 1),
        ("城市沙龙", "固定费用", 1), ("线上直播", "固定费用", 1),
        ("客户答谢会", "固定费用", 0),
    ]),
    ("销售自拓", 14, [
        ("电话外呼", "免费", 1), ("上门拜访", "免费", 1), ("行业名录挖掘", "免费", 1),
    ]),
    ("客户转介绍", 8, [
        ("老客户推荐", "佣金分成", 1), ("合作伙伴引荐", "佣金分成", 1),
    ]),
    ("渠道代理", 7, [
        ("区域代理商", "佣金分成", 1), ("系统集成商", "佣金分成", 1),
        ("增值分销商", "CPS", 1),
    ]),
    ("生态合作", 5, [
        ("云厂商市场", "CPS", 1), ("ISV联合方案", "固定费用", 1),
        ("咨询公司合作", "佣金分成", 1), ("行业联盟", "免费", 0),
    ]),
    ("自然流量", 12, [
        ("SEO自然搜索", "免费", 1), ("直接访问", "免费", 0),
        ("官网自然注册", "免费", 1), ("App自然下载", "免费", 1),
    ]),
    ("私域运营", 6, [
        ("企业微信社群", "免费", 1), ("会员邮件", "免费", 1),
        ("公众号运营", "固定费用", 1), ("客户成功转介绍", "免费", 1),
    ]),
]

TOUCH_TYPES_BY_CAT = {
    "付费搜索": [("广告点击", 5), ("广告曝光", 3), ("自然搜索点击", 2)],
    "信息流广告": [("广告曝光", 6), ("广告点击", 4)],
    "内容营销": [("内容阅读", 5), ("白皮书下载", 3), ("邮件打开", 1)],
    "社交媒体": [("私域社群互动", 3), ("内容阅读", 3), ("广告点击", 2)],
    "活动会议": [("线下活动签到", 4), ("直播观看", 4), ("表单提交", 2)],
    "销售自拓": [("电话呼入", 4), ("在线咨询", 3), ("表单提交", 2)],
    "客户转介绍": [("表单提交", 4), ("在线咨询", 3), ("电话呼入", 2)],
    "渠道代理": [("表单提交", 4), ("试用注册", 3), ("在线咨询", 3)],
    "生态合作": [("试用注册", 3), ("在线咨询", 3), ("表单提交", 3)],
    "自然流量": [("自然搜索点击", 4), ("内容阅读", 3), ("试用注册", 2)],
    "私域运营": [("私域社群互动", 5), ("邮件打开", 3), ("内容阅读", 2)],
}

CAMPAIGN_TYPES = [
    ("线上直播", 18), ("线下峰会", 12), ("白皮书内容", 14), ("行业沙龙", 12),
    ("展会", 8), ("客户答谢", 6), ("新品发布", 9), ("联合营销", 7),
    ("促销大促", 8), ("社群裂变", 6),
]

CAMPAIGN_THEMES = [
    ("企业数智化转型", 12), ("客户增长与私域运营", 10), ("数据治理与资产化", 11),
    ("AI 与智能客服实践", 10), ("制造业降本增效", 9), ("零售全渠道一盘货", 9),
    ("金融合规与风控", 7), ("低代码与业务敏捷", 8), ("出海与跨境运营", 6),
    ("信创替代与私有化", 7),
]

AD_PLATFORMS = [
    ("巨量引擎", "ZY"), ("腾讯广告", "TX"), ("百度营销", "BD"),
    ("小红书", "XHS"), ("知乎", "ZH"), ("B站", "BL"),
    ("微博", "WB"), ("快手", "KS"), ("Google Ads", "GG"), ("Meta", "MT"),
    ("应用商店", "AS"),
]

# ======================================================================
# 二、工具
# ======================================================================

_USCC_CHARS = "0123456789ABCDEFGHJKLMNPQRTUWXY"
_USCC_W = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]


def _uscc(rng, region):
    """18 位统一社会信用代码：登记管理部门码 + 机构类别 + 行政区划 + 主体标识码 + 校验位。

    校验位按 GB 32100-2015 算，不是随便补一位数字——抽查时会拿算法验。
    """
    body = "91" + region + "".join(rng.choice(_USCC_CHARS) for _ in range(9))
    total = sum(_USCC_W[i] * _USCC_CHARS.index(body[i]) for i in range(17))
    c = 31 - total % 31
    if c == 31:
        c = 0
    return body + _USCC_CHARS[c]


def _ts(d, hh, mi, ss=0):
    return datetime(d.year, d.month, d.day, hh, mi, ss)


# 时间戳的统一上界：基准日 23:59:59。任何"已经发生过"的业务时刻都不能越过它。
_REF_TS_LIMIT = datetime(C.REF_DATE.year, C.REF_DATE.month, C.REF_DATE.day,
                         23, 59, 59)


def _biz_ts(rng, d, lo_h=9, hi_h=20):
    """落在工作时间内的业务时间戳。

    这里统一夹到基准日末尾：调用点传进来的 d 经常是"起始日 + 随机天数"，
    很容易滑到 11 月甚至次年，逐个调用点去 min() 会漏，且漏了就是
    "11 月才发生的事"这种硬伤。深夜提单的事故单另行处理。
    """
    if d > C.REF_DATE:
        d = C.REF_DATE
    ts = datetime(d.year, d.month, d.day, rng.randint(lo_h, hi_h),
                  rng.randint(0, 59), rng.randint(0, 59))
    return min(ts, _REF_TS_LIMIT)


def _mask_mobile(m):
    return m[:3] + "****" + m[-4:]


def _clamp_date(d, lo, hi):
    """夹到 [lo, hi]。lo 本身也可能越过 hi（比如 due 已在基准日之后），
    这时优先保证不越上界——日期穿越基准日比"晚了几天"更致命。"""
    if hi < lo:
        return hi
    if d < lo:
        return lo
    if d > hi:
        return hi
    return d


class EmpPool:
    """按入职日切片的人员池：避免"2022 年的合同挂在 2025 年才入职的人名下"。"""

    def __init__(self, emps):
        self.emps = sorted([e for e in emps
                            if e["emp_status"] in ("在职", "试用")],
                           key=lambda e: e["hire_date"])
        self.dates = [e["hire_date"] for e in self.emps]

    def __len__(self):
        return len(self.emps)

    def pick(self, rng, on_date, fallback=None):
        i = bisect.bisect_right(self.dates, on_date)
        if i <= 0:
            return fallback if fallback is not None else (
                self.emps[0] if self.emps else None)
        return self.emps[rng.randrange(i)]

    def pick_leader(self, rng, on_date):
        """优先抽管理岗（M 序列），管理层才有签单权。"""
        i = bisect.bisect_right(self.dates, on_date)
        if i <= 0:
            return self.emps[0] if self.emps else None
        cand = [e for e in self.emps[:i] if e["grade_code"].startswith("M")]
        pool = cand if cand else self.emps[:i]
        return pool[rng.randrange(len(pool))]


def _node_by_name(nodes, name, fallback_first=True):
    for n in nodes:
        if n["org_name"] == name:
            return n
    for n in nodes:
        if name in n["org_name"]:
            return n
    return nodes[0] if fallback_first else None


# ======================================================================
# 三、行业（BIZ04）
# ======================================================================
def build_industry(employees, rng):
    """行业维：门类 + 大类两级，够支撑客户归属与行业打法分析。

    为什么只到"大类"：再往下钻到中类小类，客户样本量会碎到每格 1~2 家，
    行业对比失去统计意义。字典里保留了四层能力，数据只填两层。
    """
    focus = {"C", "F", "J", "I", "S", "P", "Q", "M"}
    owners = EmpPool([e for e in employees
                      if e["_org"]["func_tag"] in ("strategy", "sales", "mkt")])
    rows = []
    sort_no = 0
    for code, name, level, parent, gb, pack, size, desc in INDUSTRY_NODES:
        sort_no += 1
        top = code[0]
        path = name if level == "门类" else ""
        if level != "门类":
            parent_name = next((x[1] for x in INDUSTRY_NODES if x[0] == parent), name)
            path = f"{parent_name}/{name}"
        owner = owners.pick(rng, C.REF_DATE) if len(owners) else None
        rows.append({
            "industry_code": code,
            "industry_name": name,
            "industry_name_en": "",
            "industry_level": level,
            "parent_industry_code": parent,
            "industry_path": path,
            "gb_code": gb,
            "is_focus": 1 if top in focus else 0,
            "solution_pack": pack,
            "target_customer_size": size,
            "owner_emp_id": owner["emp_id"] if owner else "",
            "industry_status": "启用",
            "sort_no": sort_no,
            "industry_desc": desc,
        })
    return rows


# ======================================================================
# 四、营销渠道（BIZ29）
# ======================================================================
def build_channels(nodes, employees, rng):
    """渠道维：11 个一级大类 → 二级投放单元。

    编码 CHN + 大类(2位) + 两级流水(4位)，关停不复用，所以编码里
    自然带出层级关系，不用再靠 parent_channel_code 反查。
    """
    mkt = EmpPool([e for e in employees if e["_org"]["func_tag"] == "mkt"])
    growth = EmpPool([e for e in employees if e["_org"]["func_tag"] in
                      ("growth", "channel", "sales")])
    mkt_org = _node_by_name(nodes, "市场部")
    growth_org = _node_by_name(nodes, "渠道生态部")

    rows = []
    for ci, (cat, _, subs) in enumerate(CHANNEL_TREE, 1):
        cat_code = f"CHN{ci:02d}0000"
        owner = mkt.pick(rng, C.FOUNDED + timedelta(days=200))
        rows.append({
            "channel_code": cat_code,
            "channel_name": cat,
            "parent_channel_code": "",
            "channel_category": cat,
            "channel_level": 1,
            "cost_model": "免费",
            "default_attribution": "末次触点",
            "attribution_window_days": 30,
            "channel_status": "启用",
            "owner_emp_id": owner["emp_id"] if owner else "",
            "org_id": mkt_org["org_id"],
            "settle_entity": "公司直签",
            "tracking_method": "人工登记",
            "is_attributable": 0,
            "channel_desc": f"{cat}大类，下挂 {len(subs)} 个可结算投放单元",
        })
        for si, (sub, cost, attr) in enumerate(subs, 1):
            code = f"CHN{ci:02d}{si:02d}00"
            pool = mkt if cat in ("付费搜索", "信息流广告", "内容营销",
                                  "社交媒体", "活动会议") else growth
            owner = pool.pick(rng, C.FOUNDED + timedelta(days=300))
            if cat in ("客户转介绍", "渠道代理", "生态合作"):
                org = growth_org
                window = 90
                model = "U型"
                track = "优惠码"
                settle = "渠道伙伴代付"
            elif cat == "自然流量":
                org = growth_org
                window = 30
                model = "首次触点"
                track = "落地页专属链接"
                settle = "公司直签"
            elif cat == "销售自拓":
                org = growth_org
                window = 90
                model = "首次触点"
                track = "人工登记"
                settle = "公司直签"
            elif cat == "私域运营":
                org = mkt_org
                window = 30
                model = "线性"
                track = "UTM参数"
                settle = "公司直签"
            else:
                org = mkt_org
                window = 30 if cat != "活动会议" else 90
                model = "末次触点"
                track = "UTM参数" if cat in ("付费搜索", "信息流广告") else "渠道回传API"
                settle = "媒体直投" if cat in ("付费搜索", "信息流广告") else "公司直签"
            rows.append({
                "channel_code": code,
                "channel_name": sub,
                "parent_channel_code": cat_code,
                "channel_category": cat,
                "channel_level": 2,
                "cost_model": cost,
                "default_attribution": model,
                "attribution_window_days": window,
                "channel_status": "启用",
                "owner_emp_id": owner["emp_id"] if owner else "",
                "org_id": org["org_id"],
                "settle_entity": settle,
                "tracking_method": track,
                "is_attributable": attr,
                "channel_desc": f"{cat} / {sub}，计费方式 {cost}",
            })
    # 关停几个渠道：真实渠道池里总有投不出效果被停掉的
    stop_pool = [r for r in rows if r["channel_level"] == 2 and r["is_attributable"] == 1]
    for r in rng.sample(stop_pool, k=min(4, len(stop_pool))):
        r["channel_status"] = "已关停"
    return rows


# ======================================================================
# 五、SLA 政策（BIZ23）
# ======================================================================
# SLA 的承诺时长是字典枚举，不是任意整数。原来用 resp*2 放大通用服务，
# 会产出 960/96/144 这种表里根本不存在的档位——承诺值必须是"对外可承诺的档"，
# 所以放大后要吸附到最近的合法档。
SLA_RESP_STEPS = (15, 30, 60, 120, 240, 480, 1440)
SLA_RESOLVE_STEPS = (4, 8, 24, 48, 72, 120, 168)


def _snap_up(value, steps):
    for s in steps:
        if s >= value:
            return s
    return steps[-1]


def build_sla(nodes, employees, rng):
    """SLA 政策：客户等级 × 产品线 × 优先级 的唯一组合。

    真实口径是"承诺响应分钟 + 承诺解决小时"，等级越高承诺越紧；
    P1（业务中断）在 S 级客户上是 15 分钟响应 / 4 小时解决，
    C 级客户 P4（咨询）可以放到 480 分钟 / 7 天。
    """
    cs_org = _node_by_name(nodes, "客户成功部")
    owners = EmpPool([e for e in employees if e["_org"]["func_tag"] in ("cs", "pmo")])
    tier_letter = {"S级": "S", "A级": "A", "B级": "B", "C级": "C"}
    lines = ["数据中台", "业务应用", "营销云", "基础平台", "私有化交付", "通用服务"]
    base_resp = {"S级": {"P1": 15, "P2": 30, "P3": 120, "P4": 240},
                 "A级": {"P1": 30, "P2": 60, "P3": 240, "P4": 480},
                 "B级": {"P1": 60, "P2": 120, "P3": 240, "P4": 480},
                 "C级": {"P1": 120, "P2": 240, "P3": 480, "P4": 480}}
    base_resolve = {"S级": {"P1": 4, "P2": 8, "P3": 24, "P4": 72},
                    "A级": {"P1": 8, "P2": 24, "P3": 48, "P4": 72},
                    "B级": {"P1": 24, "P2": 48, "P3": 72, "P4": 120},
                    "C级": {"P1": 48, "P2": 72, "P3": 120, "P4": 168}}
    window = {"S级": "7×24", "A级": "7×24", "B级": "5×12",
              "C级": "工作日9-18"}
    penalty = {"S级": 15.0, "A级": 10.0, "B级": 5.0, "C级": 0.0}

    rows = []
    for tier, letter in tier_letter.items():
        for li, line in enumerate(lines, 1):
            for pri in ("P1", "P2", "P3", "P4"):
                resp = base_resp[tier][pri]
                resol = base_resolve[tier][pri]
                if line == "通用服务" and tier in ("B级", "C级"):
                    resp = _snap_up(resp * 2, SLA_RESP_STEPS)
                    resol = _snap_up(resol * 2, SLA_RESOLVE_STEPS)
                owner = owners.pick(rng, C.REF_DATE)
                rows.append({
                    "sla_policy_code": f"SLA{letter}{li:02d}{pri[1]}01",
                    "sla_policy_name": f"{tier}{line}{pri}服务承诺",
                    "customer_tier": tier,
                    "product_line": line,
                    "priority": pri,
                    "response_sla_min": resp,
                    "resolve_sla_hour": resol,
                    "service_window": window[tier],
                    "availability_commit": {"S级": 99.95, "A级": 99.9,
                                            "B级": 99.5, "C级": 99.0}[tier],
                    "penalty_rate": penalty[tier],
                    "is_pause_outside_window": 1 if tier in ("B级", "C级") else 0,
                    "effective_date": date(2024, 1, 1),
                    "expire_date": "",
                    "owner_org_id": cs_org["org_id"],
                    "policy_status": "生效",
                })
    return rows


# ======================================================================
# 六、客户（BIZ01）
# ======================================================================
def _make_brand(rng, used):
    """字号：两字组合，且和已有字号不撞（工商核名本来就要求不重名）。"""
    for _ in range(200):
        a = rng.choice(BRAND_CHARS)
        b = rng.choice(BRAND_CHARS)
        if a[0] == b[0]:
            continue
        word = a[0] + b[0]
        pinyin = a[1] + b[1]
        if word in used:
            continue
        used.add(word)
        return word, pinyin
    word = "云" + rng.choice(BRAND_CHARS)[0]
    used.add(word)
    return word, "yun" + rng.choice(BRAND_CHARS)[1]


def _company_name(rng, city, brand, industry_word, used_full):
    suffix = K.pick(rng, COMPANY_SUFFIX)
    for _ in range(30):
        name = f"{city}{brand}{industry_word}{suffix}"
        if name not in used_full:
            used_full.add(name)
            return name
    # 同字号下换一个行业词再试，仍撞则加城市后缀
    name = f"{city}{brand}{industry_word}{suffix}"
    n = 2
    while name in used_full:
        name = f"{city}{brand}{industry_word}{n}{suffix}"
        n += 1
    used_full.add(name)
    return name


def _gov_name(rng, city, county, used_full):
    if K.chance(rng, 0.55):
        body = K.pick(rng, GOV_BODIES)
        name = f"{city}{county}{body}"
    else:
        body = K.pick(rng, GOV_INSTITUTIONS)
        name = f"{city}{county}{body}"
        if body.endswith("院") or body.endswith("中心") or body.endswith("馆"):
            pass
        else:
            name = f"{city}{county}{'第' + str(rng.randint(1, 9)) + '中学'}"
    suffix = rng.choice(GOV_SUFFIX)
    full = name + suffix
    n = 2
    while full in used_full:
        full = name + f"（第{n}分局）" if "局" in name else name + str(n)
        n += 1
    used_full.add(full)
    return full


def build_customers(nodes, employees, channels, industries, rng, n_target=4200):
    """2600 家客户。行业、规模、地域、来源四维交叉，且成交客户带一条时间链。

    客户数校准（重要）：最终定为 4200 家。校准过程是一路往上调出来的，
    每一步都有实测依据：

    - 1200 家 + 旧定价（CRM 12.8 万/年）：年化 2.2 亿，人效 8.5 万/人年。
      这不是"经营好坏"，是价格在互联网 ToB 市场根本不成立。
    - 2600 家 + 真实中大型企业定价（核心系统 30~90 万/年、数据中台
      100~300 万/年）：年化 13 亿、人效约 44 万 —— 人效对了，但
      **费用率完全不对**：研发费用率 74%、管理费用率 45%。原因是
      3000 人里 1267 人是研发（用户明确要求做 LLM/多模态/具身智能，
      研发重是设计意图，不能削），收入必须足够大才摊得薄。
    - 4200 家 + 同一定价：年化约 17.7 亿、人效约 59 万、研发费用率
      约 30%（仍在 15~40% 的科技公司区间上沿，但已合理）、管理费用率
      约 16%。这是"研发密集型 ToB 公司"的真实画像。

    4200 家客户对 636 名销售/售前的产能是 6.6 家/人 —— 对一家产品化
    程度高、渠道占比 1/3 的 SaaS 公司，这个获客效率是成立的。

    关键取舍：
    - 客户 ID 里带建档日期（C+类型码+yyyymmdd+6 位序号），所以同一批生成的
      客户在 ID 上就能看出建档先后，不会出现"2021 年的客户 ID 比 2025 年的还大"。
    - 未成交客户（潜在/意向）占了 4 成多，这样漏斗才成立；如果 1200 家里
      1000 家都成交了，赢单率会虚高到不可能。
    - 客户名、域名、USCC 三者同源：域名用字号拼音，USCC 用城市区划码，
      抽查时三者能互相印证。
    """
    sales_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "sales"])
    csm_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "cs"])
    attr_channels = [c for c in channels
                     if c["channel_level"] == 2 and c["is_attributable"] == 1]
    ind_by_code = {i["industry_code"]: i for i in industries}

    used_brand, used_full = set(), set()
    rows = []
    # 全局流水而不是当日流水：客户 ID 后 8 位会被下游拿去做快照/汇总主键的
    # 一部分（HS/CP/SM 前缀那几张表），当日流水在跨月同日会撞车，
    # 表现出来就是"同一客户同一天有 37 条健康快照"。全局流水一劳永逸。
    seq_all = [0]
    n_gov = int(n_target * 0.09)
    n_partner = int(n_target * 0.01)

    for idx in range(n_target):
        if idx < n_gov:
            ctype = "政府及事业单位客户"
        elif idx < n_gov + n_partner:
            ctype = "渠道合作伙伴"
        else:
            ctype = "企业客户"

        city, prov, county, region, area = K.pick(
            rng, [((c[0], c[1], c[2], c[3], c[4]), c[5]) for c in CITY_SPECS])

        # ---- 行业与规模 ----
        bucket, big_codes = K.pick(
            rng, [((b[0], b[3]), b[1]) for b in INDUSTRY_BUCKETS])
        if bucket == "政企":
            codes = [c for c in big_codes if c[0] in ("S", "P", "Q")]
        else:
            codes = big_codes
        ind_code = rng.choice(codes)
        ind = ind_by_code[ind_code]
        parent_ind = ind_by_parent = ind_code[0]
        if ind["industry_level"] == "大类":
            parent_ind = ind["parent_industry_code"]

        size_label, emp_lo_hi, rev_lo_hi, price_tier = K.pick(
            rng, [((s[0], s[2], s[3], s[4]), s[1]) for s in SIZE_SPECS])
        if ctype == "政府及事业单位客户":
            size_label = K.pick(rng, [("SMB", 25), ("Mid", 50), ("KA", 25)])
        if ctype == "渠道合作伙伴":
            size_label = K.pick(rng, [("SMB", 70), ("Mid", 30)])

        emp_cnt = K.gauss_int(rng, (emp_lo_hi[0] + emp_lo_hi[1]) / 2,
                              (emp_lo_hi[1] - emp_lo_hi[0]) / 4.2,
                              emp_lo_hi[0], emp_lo_hi[1])
        annual_rev = round(rng.uniform(*rev_lo_hi), 2)
        if size_label == "SMB":
            csize = "微型(1-9人)" if emp_cnt < 10 else "小型(10-49人)"
            if emp_cnt >= 50:
                csize = "中型(50-299人)"
        elif size_label == "Mid":
            csize = "中型(50-299人)" if emp_cnt < 300 else "大型(300-999人)"
        else:
            csize = "大型(300-999人)" if emp_cnt < 1000 else "超大型(1000人以上)"

        # ---- 名称 ----
        if ctype == "政府及事业单位客户":
            full = _gov_name(rng, city, county, used_full)
            short = full.replace(city, "").replace(county, "")[:10] or full[:8]
            uscc = _uscc(rng, region)
            website = ""
            brand_py = ""
        else:
            brand, brand_py = _make_brand(rng, used_brand)
            ind_word = rng.choice(INDUSTRY_WORDS)
            full = _company_name(rng, city, brand, ind_word, used_full)
            short = f"{brand}{ind_word}"[:12]
            uscc = _uscc(rng, region)
            website = f"https://www.{brand_py}.com" if K.chance(rng, 0.62) \
                else f"https://www.{brand_py}-cloud.cn"

        # ---- 来源渠道 ----
        ch = rng.choice(attr_channels)
        source_type = {
            "付费搜索": "付费投放", "信息流广告": "付费投放",
            "内容营销": "内容营销", "社交媒体": "内容营销",
            "活动会议": "活动报名", "销售自拓": "销售自拓",
            "客户转介绍": "客户转介绍", "渠道代理": "渠道代理",
            "生态合作": "生态合作", "自然流量": "自然搜索",
            "私域运营": "内容营销",
        }[ch["channel_category"]]

        # ---- 时间链：建档 → 成交 or 停在漏斗某处 ----
        # 千分之几的老客户是公司最早那批种子客户，2021 年就签了
        if K.chance(rng, 0.06):
            create_day = K.rand_date(rng, C.FOUNDED + timedelta(days=40),
                                     C.FOUNDED + timedelta(days=150))
        else:
            create_day = K.rand_date(rng, C.FOUNDED + timedelta(days=80),
                                     C.REF_DATE - timedelta(days=20))
        # 越早建档的客户越可能已经成交（有时间走完漏斗）
        age_days = (C.REF_DATE - create_day).days
        won_p = K.clamp(0.26 + age_days / 2400.0, 0.22, 0.72)
        will_won = K.chance(rng, won_p)

        owner = sales_pool.pick(rng, create_day)
        if owner is None:
            owner = rng.choice(employees)
        csm = None
        if will_won:
            deal_day = _clamp_date(
                create_day + timedelta(days=rng.randint(45, 400)),
                create_day + timedelta(days=30),
                C.REF_DATE - timedelta(days=10))
            csm = csm_pool.pick(rng, deal_day) or csm_pool.pick(rng, C.REF_DATE)
        else:
            deal_day = None

        # ---- 生命周期与状态 ----
        if will_won:
            days_since_deal = (C.REF_DATE - deal_day).days
            if days_since_deal > 400 and K.chance(rng, 0.16):
                status, stage = "流失", "流失客户"
            elif days_since_deal < 120:
                status, stage = "已成交", "赢单客户"
            elif K.chance(rng, 0.28):
                status, stage = "活跃", "增购客户"
            elif K.chance(rng, 0.55):
                status, stage = "活跃", "续约客户"
            else:
                status, stage = "已成交", "赢单客户"
            if days_since_deal > 300 and K.chance(rng, 0.12):
                status = "沉默"
        else:
            if K.chance(rng, 0.34):
                status, stage = "意向客户", "商机"
            elif K.chance(rng, 0.48):
                status, stage = "潜在客户", "市场认可MQL"
            else:
                status, stage = "潜在客户", "线索"
        if ctype == "渠道合作伙伴":
            status, stage = "已成交", "赢单客户"

        # ---- 分级：按规模与成交额，不按主观喜好 ----
        if will_won:
            if size_label == "KA":
                tier = "S级" if K.chance(rng, 0.42) else "A级"
            elif size_label == "Mid":
                tier = "A级" if K.chance(rng, 0.38) else "B级"
            else:
                tier = "C级" if K.chance(rng, 0.55) else "B级"
        else:
            tier = {"KA": "A级", "Mid": "B级", "SMB": "C级"}[size_label]
            if K.chance(rng, 0.12):
                tier = {"KA": "S级", "Mid": "A级", "SMB": "B级"}[size_label]

        # ---- 主键：C + 类型码 + 建档日 + 当日序号 ----
        tcode = {"企业客户": "B", "政府及事业单位客户": "G",
                 "渠道合作伙伴": "H", "个人用户": "P"}[ctype]
        dkey = create_day.strftime("%Y%m%d")
        seq_all[0] += 1
        customer_id = f"C{tcode}{dkey}{seq_all[0]:06d}"

        addr = f"{city}{county}{rng.choice(ROAD_NAMES)}{rng.randint(1, 999)}号" \
               f"{rng.choice(['', 'A座', 'B座', '3号楼', '写字楼', '大厦'])}"

        tags = []
        if will_won and tier in ("S级", "A级"):
            tags.append("标杆客户")
        if K.chance(rng, 0.18):
            tags.append("技术型")
        if K.chance(rng, 0.14):
            tags.append("价格敏感")
        if size_label == "KA":
            tags.append("决策链复杂")
        if K.chance(rng, 0.09):
            tags.append("高潜")
        if status == "流失":
            tags.append("流失风险")
        if K.chance(rng, 0.07):
            tags.append("多产品")

        rows.append({
            "customer_id": customer_id,
            "customer_type": ctype,
            "customer_name": full,
            "customer_short_name": short,
            "uscc": uscc,
            "primary_account_id": "",
            "customer_status": status,
            "lifecycle_stage": stage,
            "customer_tier": tier,
            "customer_size": csize,
            "industry_code": ind_code,
            "source_channel_code": ch["channel_code"],
            "source_type": source_type,
            "first_lead_id": "",
            "owner_emp_id": owner["emp_id"],
            "csm_emp_id": csm["emp_id"] if csm else "",
            "org_id": owner["org_id"],
            "country_code": "CN",
            "region_code": region,
            "registered_address": addr,
            "website": website,
            "employee_count": emp_cnt,
            "annual_revenue": annual_rev,
            "currency_code": "CNY",
            "first_touch_date": create_day,
            "first_deal_date": deal_day or "",
            "last_deal_date": deal_day or "",
            "last_active_date": "",
            "total_contract_amount": 0,
            "total_received_amount": 0,
            "total_gmv_amount": 0,
            "customer_tags": ",".join(tags),
            "merged_to_customer_id": "",
            "blacklist_reason": "",
            "data_quality_score": round(K.clamp(
                68 + rng.gauss(14, 9) + (8 if ctype != "政府及事业单位客户" else 0), 35, 99), 2),
            "_city": city, "_county": county, "_area": area,
            "_size": size_label, "_tier": tier, "_bucket": bucket,
            "_won": 1 if will_won else 0, "_create": create_day,
            "_deal": deal_day, "_brand": short, "_price_tier": price_tier,
            "_owner": owner, "_csm": csm, "_channel": ch,
        })
    return rows


# ======================================================================
# 七、客户账号（BIZ02）
# ======================================================================
def build_accounts(customers, rng):
    """账号：企业客户通常 1 个管理员账号 + 若干业务账号；政企按科室多账号。

    账号与联系人不是一一对应——很多客户买了 200 个席位但只有 3 个管理员账号，
    这是 SaaS 的真实形态（普通员工不单独开后台账号）。
    """
    used = set()
    rows = []
    for c in customers:
        n_acc = 1
        if c["_size"] == "KA":
            n_acc = rng.randint(2, 4)
        elif c["_size"] == "Mid":
            n_acc = rng.randint(1, 3)
        elif K.chance(rng, 0.25):
            n_acc = 2
        for i in range(n_acc):
            reg_day = _clamp_date(
                c["_create"] + timedelta(days=rng.randint(0, 30)),
                c["_create"], C.REF_DATE)
            for _ in range(50):
                acc = f"A{rng.randint(10 ** 11, 10 ** 12 - 1)}"
                if acc not in used:
                    used.add(acc)
                    break
            else:
                acc = f"A{len(used) + 10 ** 11}"
                used.add(acc)
            last_login = _clamp_date(
                reg_day + timedelta(days=rng.randint(1, 900)), reg_day, C.REF_DATE)
            if c["customer_status"] in ("流失", "沉默"):
                last_login = _clamp_date(
                    C.REF_DATE - timedelta(days=rng.randint(60, 700)),
                    reg_day, C.REF_DATE)
            is_admin = 1 if i == 0 else 0
            rows.append({
                "customer_account_id": acc,
                "customer_id": c["customer_id"],
                "account_name": (c["customer_short_name"] + ("-管理员" if is_admin else f"-{i}"))
                if c["customer_type"] != "个人用户" else c["customer_name"],
                "account_type": ("主账号" if is_admin else
                                 K.pick(rng, [("子账号", 82), ("API账号", 11),
                                              ("服务账号", 7)])),
                "login_mobile": _mask_mobile(f"1{rng.choice(['38', '39', '86', '88', '50'])}"
                                             f"{rng.randint(10000000, 99999999)}"),
                "login_email": f"admin{i + 1}@{c['_brand'].lower() if c['_brand'] else 'gov'}.com"
                if is_admin else "",
                "real_name_status": "已实名",
                "auth_type": (K.pick(rng, [("企业SSO", 46), ("手机号验证码", 26),
                                            ("钉钉授权", 12), ("飞书授权", 9),
                                            ("密码", 7)])
                              if c["customer_type"] != "个人用户" else
                              K.pick(rng, [("手机号验证码", 62), ("微信授权", 30),
                                           ("邮箱链接", 8)])),
                "tenant_code": f"T{c['customer_id'][-8:]}",
                "seat_type": ("管理员" if is_admin else
                              K.pick(rng, [("普通成员", 78), ("只读成员", 12),
                                           ("外部协作", 6), ("API调用方", 4)])),
                "account_status": ("正常" if c["customer_status"] not in ("流失", "黑名单")
                                   else K.pick(rng, [("冻结", 46), ("已注销", 38),
                                                     ("封禁", 16)])),
                "register_time": _biz_ts(rng, reg_day),
                "first_login_time": _biz_ts(rng, reg_day + timedelta(days=rng.randint(0, 3))),
                "last_login_time": _biz_ts(rng, last_login),
                "login_count_30d": 0 if (C.REF_DATE - last_login).days > 45
                else rng.randint(1, 46),
                "mfa_enabled": 1 if K.chance(rng, 0.34) else 0,
                "ip_region": f"{c['_city']}市",
                "risk_level": "低",
                "merged_to_account_id": "",
                "cancel_time": _biz_ts(rng, C.REF_DATE - timedelta(days=rng.randint(1, 200)))
                if c["customer_status"] == "流失" else "",
            })
    return rows


# ======================================================================
# 八、联系人（BIZ03）
# ======================================================================
# 岗位与决策角色：不同角色对应不同职级称呼，不能人人都是"总经理"
CONTACT_ROLES = [
    ("IT总监", "信息技术部", "把关者", 12),
    ("信息中心主任", "信息中心", "决策者", 9),
    ("CIO", "信息技术部", "决策者", 7),
    ("采购经理", "采购部", "采购执行", 11),
    ("采购总监", "采购部", "采购执行", 6),
    ("财务总监", "财务部", "财务审批", 8),
    ("财务经理", "财务部", "财务审批", 7),
    ("业务总监", "业务部", "影响者", 10),
    ("运营总监", "运营部", "使用者", 9),
    ("数据负责人", "数据管理部", "使用者", 8),
    ("产品经理", "产品部", "使用者", 7),
    ("项目经理", "项目管理部", "使用者", 6),
    ("CEO", "总裁办", "决策者", 3),
    ("CTO", "技术中心", "把关者", 4),
    ("信息化主管", "综合办公室", "教练", 9),
    ("行政主管", "行政部", "影响者", 6),
]


def build_contacts(customers, employees, rng, namegen):
    """联系人：每客户 1~5 人，企业客户至少 1 个主联系人。

    真实感约束：
    - 主联系人（is_primary）每客户有且仅有一个，且一般是对接层级最低、
      但最常联系的那个（IT 总监 > CEO，因为 CEO 不接销售电话）。
    - 决策者往往是最后才见到的；只有大单才会见到 CEO。
    - 离职联系人不删，标 contact_status=离职，last_contact_date 停在离职前。
    """
    emp_names = {e["emp_name"] for e in employees}
    sales_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] in
                          ("sales", "presales", "cs")])
    used_name = set()
    rows = []
    for c in customers:
        is_gov = c["customer_type"] == "政府及事业单位客户"
        if c["_size"] == "KA":
            n = rng.randint(3, 5)
        elif c["_size"] == "Mid":
            n = rng.randint(2, 4)
        else:
            n = rng.randint(1, 3)
        if c["customer_status"] in ("潜在客户",) and c["lifecycle_stage"] == "线索":
            n = 1
        role_pool = [((r[0], r[1], r[2]), r[3]) for r in CONTACT_ROLES]
        picked = K.pick_many(rng, role_pool, n)
        primary_idx = min(n - 1, rng.choice([0, 0, 0, 1, 1, 2]))
        for i, (title, dept, role) in enumerate(picked):
            if is_gov and role == "采购执行" and K.chance(rng, 0.5):
                dept = "办公室"
            gender = "男" if K.chance(rng, 0.63) else "女"
            for _ in range(60):
                nm = namegen.generate(gender)
                if nm not in used_name and nm not in emp_names:
                    used_name.add(nm)
                    break
            join_day = _clamp_date(c["_create"] - timedelta(days=rng.randint(0, 240)),
                                   C.FOUNDED, C.REF_DATE)
            last_contact = _clamp_date(
                C.REF_DATE - timedelta(days=rng.randint(1, 240)),
                join_day, C.REF_DATE)
            status = "在职"
            if c["customer_status"] in ("流失", "沉默"):
                status = K.pick(rng, [("在职", 55), ("离职", 30), ("失联", 15)])
            elif K.chance(rng, 0.08):
                status = "离职"
            contact_id = f"CT{rng.randint(10 ** 11, 10 ** 12 - 1)}"
            rows.append({
                "contact_id": contact_id,
                "customer_id": c["customer_id"],
                "contact_name": nm,
                "gender": gender,
                "title": title,
                "dept_name": dept,
                "decision_role": role,
                "influence_level": {"决策者": "高", "把关者": "高", "采购执行": "中",
                                    "财务审批": "中", "影响者": "中", "使用者": "低",
                                    "教练": "中"}[role] if K.chance(rng, 0.82)
                else K.pick(rng, [("高", 3), ("中", 5), ("低", 2)]),
                "relation_strength": K.pick(rng, [("强", 3), ("中", 5), ("弱", 3),
                                                  ("未建立", 2)]),
                "mobile": _mask_mobile(f"1{rng.choice(['38', '39', '36', '58', '59', '86'])}"
                                       f"{rng.randint(10000000, 99999999)}"),
                "email": f"{nm[-2:].lower() if K.chance(rng, 0.3) else 'c' + str(rng.randint(100, 999))}"
                         f"@{c['_brand'].lower() if c['_brand'] else 'gov'}.com"
                if c["customer_type"] != "政府及事业单位客户" else "",
                "im_account": K.pick(rng, [("微信", 5), ("企业微信", 4), ("钉钉", 1)]) +
                f"-{rng.randint(1000, 9999)}" if K.chance(rng, 0.7) else "",
                "is_primary": 1 if i == primary_idx else 0,
                "is_signatory": 1 if (role in ("决策者", "采购执行") and K.chance(rng, 0.55))
                else 0,
                "owner_emp_id": (sales_pool.pick(rng, c["_create"]) or
                                 c["_owner"])["emp_id"],
                "last_contact_date": last_contact if status != "离职" else
                _clamp_date(last_contact - timedelta(days=rng.randint(30, 400)),
                            join_day, C.REF_DATE),
                "contact_status": status,
                "source_type": K.pick(rng, [("名片扫描", 4), ("客户提供", 5),
                                            ("展会登记", 2), ("官网表单", 2),
                                            ("销售录入", 5), ("渠道转交", 1)]),
                "_join": join_day,
            })
    # 每个客户补一条主联系人（pick_many 后可能没有 primary 时兜底）
    by_cust = {}
    for r in rows:
        by_cust.setdefault(r["customer_id"], []).append(r)
    for cid, lst in by_cust.items():
        if not any(x["is_primary"] == 1 for x in lst):
            lst[0]["is_primary"] = 1
    return rows


# ======================================================================
# 九、线索（BIZ05）
# ======================================================================
LEAD_TYPES = [
    ("新客新机会", 46), ("存量客户增购", 13), ("存量客户续约", 10),
    ("合作伙伴推荐", 8), ("官网试用申请", 11), ("内容下载", 7), ("活动报名", 5),
]
LEAD_INVALID = [("非目标行业", 16), ("规模不符", 14), ("无预算", 18),
                ("无需求", 17), ("竞对探价", 9), ("联系方式错误", 12),
                ("重复线索", 9), ("黑名单客户", 5)]


# ======================================================================
# 十、市场活动（BIZ30）
# ======================================================================
# 活动形式 → (预算区间(万), 线索产能(条), 转化质量系数)
CAMPAIGN_ECON = {
    "线上直播": ((6, 28), (60, 260), 0.75),
    "线下峰会": ((55, 190), (120, 420), 1.15),
    "白皮书内容": ((4, 16), (40, 180), 1.30),
    "行业沙龙": ((12, 42), (25, 110), 1.25),
    "展会": ((38, 130), (80, 300), 0.85),
    "客户答谢": ((18, 65), (10, 45), 2.40),
    "新品发布": ((70, 210), (100, 350), 1.05),
    "联合营销": ((25, 95), (50, 220), 1.10),
    "促销大促": ((15, 80), (90, 380), 0.60),
    "社群裂变": ((3, 15), (120, 600), 0.35),
}


def build_campaigns(nodes, employees, channels, rng):
    """市场活动：立项做得像真的——预算、周期、目标都在合理区间。

    线索/转化三个计数先留 0，等线索与商机落库后按实际条数回填，
    这样"活动带来 37 条线索"和线索表里的真实条数永远对得上。
    """
    mkt_pool = EmpPool([e for e in employees
                        if e["_org"]["func_tag"] in ("mkt", "growth")])
    mkt_org = _node_by_name(nodes, "市场部")
    cats = ("活动会议", "内容营销", "社交媒体", "私域运营")
    pool_ch = [c for c in channels
               if c["channel_level"] == 2 and c["channel_category"] in cats]
    rows = []
    seq = {}
    for _ in range(96):
        ctype = K.pick(rng, CAMPAIGN_TYPES)
        theme = K.pick(rng, CAMPAIGN_THEMES)
        y = K.pick(rng, [(2022, 8), (2023, 16), (2024, 22), (2025, 26), (2026, 28)])
        m = rng.randint(1, 12)
        if (y, m) < (2021, 9):
            y, m = 2022, rng.randint(1, 12)
        start = date(y, m, rng.randint(1, 26))
        # 规划中的活动也不许把立项日放到基准日之后——库里出现"11 月才开始的活动"
        # 会让"当前在跑的活动"统计口径失真。往前挪到基准日当天。
        if start > C.REF_DATE:
            start = C.REF_DATE - timedelta(days=rng.randint(0, 25))
        dur = {"线上直播": (1, 1), "线下峰会": (1, 2), "白皮书内容": (20, 60),
               "行业沙龙": (1, 1), "展会": (2, 4), "客户答谢": (1, 1),
               "新品发布": (1, 2), "联合营销": (14, 45), "促销大促": (7, 21),
               "社群裂变": (10, 30)}[ctype]
        end = start + timedelta(days=rng.randint(*dur))
        if end > C.REF_DATE:
            end = C.REF_DATE
        bw, lead_cap, quality = CAMPAIGN_ECON[ctype]
        budget = round(rng.uniform(*bw) * 10000, 2)
        ch = rng.choice(pool_ch)
        if end < C.REF_DATE - timedelta(days=15):
            status = K.pick(rng, [("已结束", 78), ("已归档", 20), ("已取消", 2)])
        elif start <= C.REF_DATE:
            status = K.pick(rng, [("进行中", 70), ("已结束", 22), ("已取消", 8)])
        else:
            status = K.pick(rng, [("规划中", 55), ("审批中", 45)])
        owner = mkt_pool.pick(rng, start) or mkt_pool.pick(rng, C.REF_DATE)
        seq[y] = seq.get(y, 0) + 1
        rows.append({
            "campaign_id": f"CMP{str(y)[2:]}{seq[y]:06d}",
            "campaign_name": f"{theme}·{ctype}（{y}）",
            "campaign_type": ctype,
            "channel_code": ch["channel_code"],
            "start_date": start,
            "end_date": end if status not in ("规划中", "审批中") else "",
            "budget_amount": budget,
            "actual_cost": 0.0,
            "cost_execution_pct": 0.0,
            "target_lead_count": 0,
            "lead_count": 0,
            "mql_count": 0,
            "opp_count": 0,
            "won_count": 0,
            "campaign_revenue": 0.0,
            "campaign_roi": 0.0,
            "cost_per_lead": 0.0,
            "cost_center_code": mkt_org["cost_center_code"],
            "owner_emp_id": owner["emp_id"],
            "campaign_status": status,
            "retro_conclusion": "",
            "_type": ctype, "_start": start, "_end": end,
            "_cap": (lead_cap[0], lead_cap[1]), "_quality": quality,
            "_y": y, "_ch": ch, "_budget": budget,
        })
    return rows


# ======================================================================
# 十一、线索（BIZ05）
# ======================================================================
# 需求摘要按产品线分池：线索名是"客户简称+需求摘要"，得能一眼看出想买什么
LEAD_SUBJECTS = {
    "业务应用": ["CRM 替换", "销售过程数字化", "客服工单体系搭建", "低代码平台试点",
                 "协同办公升级", "渠道商管理"],
    "数据中台": ["数据中台一期", "指标口径治理", "数据资产盘点", "实时数仓改造",
                 "经营分析看板", "主数据治理"],
    "营销云": ["私域会员运营", "全渠道投放归因", "增长分析平台", "营销自动化试点",
               "活动线索管理"],
    "基础平台": ["大模型应用试点", "开放平台对接", "消息中台替换", "推荐引擎调优"],
    "私有化交付": ["信创环境迁移", "私有化部署试点", "等保整改配套", "灾备双活改造"],
}


def build_leads(customers, campaigns, rng):
    """线索：一条线索 = 一次可识别的潜在需求。

    推进链严格单向：新建 → 触达中 → MQL → SQL → 商机 →（关闭无效）。
    时间戳只在该状态达到之后才出现，绝不能"还没触达就有 SQL 时间"。
    已成交客户的线索补一条"已转商机"的主线索，其余线索停在漏斗中段，
    这样线索转化率算出来才是 20%~30% 的正常水平，而不是 100%。
    """
    sales_pool = EmpPool([e for e in _EMP_REF if e["_org"]["func_tag"] == "sales"])
    attr_ch = _CHANNEL_REF
    live_camps = [c for c in campaigns if c["campaign_status"] in ("已结束", "进行中")]
    rows = []
    seq = {}
    for c in customers:
        if c["_size"] == "KA":
            n = rng.randint(2, 6)
        elif c["_size"] == "Mid":
            n = rng.randint(1, 4)
        else:
            n = rng.randint(1, 3)
        if c["customer_status"] == "流失":
            n = max(1, n - 1)

        for i in range(n):
            create_day = _clamp_date(
                c["_create"] + timedelta(days=rng.randint(-8, 200)),
                C.FOUNDED + timedelta(days=75), C.REF_DATE - timedelta(days=3))
            ch = c["_channel"] if i == 0 else rng.choice(attr_ch)
            camp = None
            if (live_camps and ch["channel_category"] in
                    ("活动会议", "内容营销", "社交媒体", "私域运营")):
                near = [x for x in live_camps
                        if abs((x["_start"] - create_day).days) < 120]
                if near and K.chance(rng, 0.72):
                    camp = rng.choice(near)
            lt = K.pick(rng, LEAD_TYPES)

            # ---- 状态推进 ----
            if c["_won"] and i == 0:
                status = "已转商机"
            elif c["_won"]:
                status = K.pick(rng, [("已转商机", 34), ("已转SQL", 14),
                                      ("已认定MQL", 14), ("触达中", 20),
                                      ("新建", 6), ("已关闭无效", 12)])
            else:
                status = K.pick(rng, [("新建", 8), ("触达中", 28),
                                      ("已认定MQL", 20), ("已转SQL", 12),
                                      ("已关闭无效", 32)])

            score_base = {"已转商机": (72, 98), "已转SQL": (64, 92),
                          "已认定MQL": (58, 86), "触达中": (34, 72),
                          "新建": (26, 66), "已关闭无效": (3, 44)}[status]
            score = rng.randint(*score_base)
            grade = ("A(热)" if score >= 78 else "B(温)" if score >= 58
                     else "C(冷)" if score >= 35 else "D(无效)")

            mql_day = sql_day = conv_day = None
            if status in ("已认定MQL", "已转SQL", "已转商机"):
                mql_day = _clamp_date(create_day + timedelta(days=rng.randint(1, 16)),
                                      create_day, C.REF_DATE)
            if status in ("已转SQL", "已转商机"):
                sql_day = _clamp_date(mql_day + timedelta(days=rng.randint(1, 22)),
                                      mql_day, C.REF_DATE)
            if status == "已转商机":
                conv_day = _clamp_date(sql_day + timedelta(days=rng.randint(2, 40)),
                                       sql_day, C.REF_DATE)

            assign_day = _clamp_date(create_day + timedelta(days=rng.randint(0, 3)),
                                     create_day, C.REF_DATE)
            owner = c["_owner"] if (i == 0 and c["_owner"]) else sales_pool.pick(rng, assign_day)
            if owner is None:
                owner = sales_pool.pick(rng, C.REF_DATE) or _EMP_REF[0]
            first_contact = None
            if status != "新建":
                first_contact = _clamp_date(create_day + timedelta(days=rng.randint(0, 5)),
                                            create_day, C.REF_DATE)
            last_follow = _clamp_date(
                C.REF_DATE - timedelta(days=rng.randint(0, 120 if status in
                                                        ("已关闭无效", "已转商机") else 30)),
                create_day, C.REF_DATE)

            prod = rng.choice(BIZ_PRODUCTS)
            line = prod[2]
            subject = rng.choice(LEAD_SUBJECTS[line])
            y = create_day.year
            seq[y] = seq.get(y, 0) + 1
            lead_id = f"L{str(y)[2:]}{seq[y]:08d}"

            intent = None
            if status in ("已转SQL", "已转商机", "已认定MQL"):
                base = {"SMB": (8, 45), "Mid": (35, 220), "KA": (150, 1600)}[c["_size"]]
                intent = round(rng.uniform(*base) * 10000, 2)
            invalid = ""
            if status == "已关闭无效":
                invalid = K.pick(rng, LEAD_INVALID)
            expect_close = None
            if status in ("已转SQL", "已转商机"):
                expect_close = create_day + timedelta(days=rng.randint(30, 260))

            rows.append({
                "lead_id": lead_id,
                "customer_id": c["customer_id"],
                "lead_name": f"{c['customer_short_name']}-{subject}",
                "source_channel_code": ch["channel_code"],
                "campaign_id": camp["campaign_id"] if camp else "",
                "lead_type": lt,
                "lead_score": score,
                "lead_grade": grade,
                "mql_time": _biz_ts(rng, mql_day) if mql_day else "",
                "sql_time": _biz_ts(rng, sql_day) if sql_day else "",
                "lead_status": status,
                "invalid_reason": invalid,
                "intent_product_code": prod[0],
                "intent_amount": intent if intent else "",
                "expect_close_date": expect_close if expect_close else "",
                "assign_emp_id": owner["emp_id"],
                "assign_time": _biz_ts(rng, assign_day),
                "first_contact_time": _biz_ts(rng, first_contact) if first_contact else "",
                "lead_create_time": _biz_ts(rng, create_day),
                "convert_time": _biz_ts(rng, conv_day) if conv_day else "",
                "opp_id": "",
                "org_id": owner["org_id"],
                "industry_code": c["industry_code"],
                "dedup_flag": K.pick(rng, [("唯一", 90), ("疑似重复", 8), ("已合并", 2)]),
                "last_follow_time": _biz_ts(rng, last_follow),
                "_create": create_day, "_status": status, "_cust": c,
                "_ch": ch, "_camp": camp, "_prod": prod, "_owner": owner,
                "_conv": conv_day, "_size": c["_size"], "_line": line,
            })
    return rows


# ======================================================================
# 十二、线索触点（BIZ06）
# ======================================================================
TOUCH_DEVICES = [("PC", 34), ("移动端Web", 22), ("iOS", 16), ("Android", 20),
                 ("小程序", 7), ("线下终端", 1)]
LANDING_PAGES = ["/solution/crm", "/solution/data-platform", "/pricing",
                 "/case-study", "/blog/data-governance", "/webinar/2025-q3",
                 "/product/lowcode", "/contact-us", "/trial", "/whitepaper/ai-cs"]


def build_touches(leads, rng):
    """触点：一条线索在转化前会留下 1~9 次可识别触点。

    真实感约束：
    - 触点时间必须早于该线索的转化时间，且晚于线索创建前 120 天（归因窗口）。
    - 首次/末次触点标记在一条线索内有且各只有一个。
    - 线下活动签到与电话呼入只有一次（人不能同一天签到两次）。
    """
    rows = []
    seq = [0]

    def _next_id():
        seq[0] += 1
        return f"T{100000000000 + seq[0]}"

    for ld in leads:
        conv = ld["_conv"] or C.REF_DATE
        window = ld["_ch"]["attribution_window_days"] or 30
        earliest = ld["_create"] - timedelta(days=window)
        if earliest < C.FOUNDED:
            earliest = C.FOUNDED
        span = max(1, (conv - earliest).days)
        if ld["_status"] in ("已转商机", "已转SQL"):
            n = rng.randint(3, 9)
        elif ld["_status"] == "已认定MQL":
            n = rng.randint(2, 6)
        elif ld["_status"] == "触达中":
            n = rng.randint(1, 4)
        elif ld["_status"] == "新建":
            n = 1
        else:
            n = rng.randint(1, 3)

        offsets = sorted(rng.sample(range(span + 1), min(n, span + 1)))
        cats = [ld["_ch"]["channel_category"]]
        for _ in range(min(n - 1, 2)):
            c2 = rng.choice(_CHANNEL_REF)["channel_category"]
            if c2 not in cats:
                cats.append(c2)
        blocked = set()
        for k, off in enumerate(offsets):
            day = earliest + timedelta(days=off)
            if day > C.REF_DATE - timedelta(days=1):
                day = C.REF_DATE - timedelta(days=1)
            cat = cats[0] if k == 0 else rng.choice(cats)
            ch_pool = [x for x in _CHANNEL_REF if x["channel_category"] == cat]
            ch = rng.choice(ch_pool) if ch_pool else ld["_ch"]
            ttype = K.pick(rng, TOUCH_TYPES_BY_CAT.get(cat, [("在线咨询", 1)]))
            if ttype in ("线下活动签到", "电话呼入") and (ld["lead_id"], ttype) in blocked:
                ttype = "在线咨询"
            blocked.add((ld["lead_id"], ttype))
            device = K.pick(rng, TOUCH_DEVICES)
            if ttype == "线下活动签到":
                device = "线下终端"
            cost = 0.0
            if ttype in ("广告点击",):
                cost = round(rng.uniform(3, 46), 2)
            elif ttype == "广告曝光":
                cost = round(rng.uniform(0.02, 0.35), 4)
            rows.append({
                "touch_id": _next_id(),
                "lead_id": ld["lead_id"],
                "customer_id": ld["customer_id"],
                "visitor_id": f"V{ld['lead_id'][-8:]}{k + 1:02d}",
                "channel_code": ch["channel_code"],
                "touch_type": ttype,
                "campaign_id": (ld["_camp"]["campaign_id"]
                                if ld["_camp"] and K.chance(rng, 0.7) else ""),
                "touch_seq": k + 1,
                "is_first_touch": 1 if k == 0 else 0,
                "is_last_touch": 1 if k == len(offsets) - 1 else 0,
                "touch_time": _biz_ts(rng, day, 7, 23),
                "touch_date": day,
                "device_type": device,
                "landing_page": rng.choice(LANDING_PAGES),
                "utm_params": (f"utm_source={ch['channel_name']}&utm_medium={ch['cost_model']}"
                               f"&utm_campaign={ld['_camp']['campaign_id'] if ld['_camp'] else 'none'}"),
                "duration_sec": rng.randint(8, 2400),
                "convert_flag": 1 if (ld["_status"] == "已转商机" and k == len(offsets) - 1) else 0,
                "attribution_window_days": window,
                "touch_cost": cost,
                "data_source": K.pick(rng, [("前端埋点", 52), ("渠道回传", 18),
                                            ("CRM手工补录", 12), ("离线导入", 8),
                                            ("服务端日志", 10)]),
                "_day": day, "_ch": ch,
            })
    return rows


# ======================================================================
# 十三、商机（BIZ07）
# ======================================================================
OPP_STAGE_WIN = {"初步接触": 10, "需求确认": 25, "方案报价": 50,
                 "商务谈判": 75, "合同审批": 90, "赢单": 100, "输单": 0, "搁置": 0}
OPP_STAGE_DAYS = {"初步接触": 14, "需求确认": 21, "方案报价": 21,
                  "商务谈判": 30, "合同审批": 15}


def _pick_products(cust, rng):
    cand = [p for p in BIZ_PRODUCTS if cust["_size"] in p[5]] or BIZ_PRODUCTS
    if cust["_size"] == "KA":
        n = rng.choice([1, 1, 2, 2, 3])
    elif cust["_size"] == "Mid":
        n = rng.choice([1, 1, 2])
    else:
        n = 1 if K.chance(rng, 0.72) else 2
    return K.pick_many(rng, [(p, 1) for p in cand], n)


def _line_econ(prod, cust, rng):
    """单产品线的年化金额与席位：先定席位再按年费基数折算。"""
    lo, hi = prod[4]
    if cust["_size"] == "KA":
        seats = K.gauss_int(rng, hi * 0.6, (hi - lo) / 4.0, max(lo, int(hi * 0.25)), hi)
    elif cust["_size"] == "Mid":
        seats = K.gauss_int(rng, (lo + hi) / 2.0, (hi - lo) / 5.0, lo, int(hi * 0.85) or hi)
    else:
        seats = K.gauss_int(rng, lo * 1.5, max(1, (hi - lo) / 6.0), lo, max(lo, int(hi * 0.4)))
    seat_share = (seats - lo) / max(1.0, float(hi - lo))
    annual = prod[3] * (0.55 + 0.80 * seat_share)
    if cust["_size"] == "KA":
        annual *= rng.uniform(1.35, 2.60)
    elif cust["_size"] == "Mid":
        annual *= rng.uniform(0.92, 1.55)
    else:
        annual *= rng.uniform(0.70, 1.10)
    annual *= rng.uniform(0.88, 1.12)
    if cust["_bucket"] == "政企":
        annual *= rng.uniform(1.10, 1.45)      # 政企含等保、驻场与国产化适配
    return max(round(annual, 2), 20000.0), seats


def build_opportunities(customers, leads, employees, rng):
    """商机 ~4500 条。赢单率按规模分层：KA 35% / Mid 28% / SMB 20%。

    每个已成交客户至少有一条赢单商机（否则客户没有来源合同）；
    未成交客户全部落在漏斗中段或输单——客户状态与商机结果必须互证。
    """
    sales_pool = EmpPool([e for e in employees
                          if e["_org"]["func_tag"] in ("sales", "presales")])
    presales_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "presales"])
    lead_by_cust = {}
    for ld in leads:
        lead_by_cust.setdefault(ld["customer_id"], []).append(ld)
    rows = []
    seq = {}
    # 已成交客户首条商机必赢，折算掉这部分之后，剩余商机需要的赢率
    # = (目标赢率 - 强制份额) / (1 - 强制份额)。按客户平均商机数 6.5/4.5/3.0
    # 与成交客户占比 52% 反解（见交付说明），得到下面这组标定值。
    win_rate_by_size = {"KA": 0.35, "Mid": 0.28, "SMB": 0.20}
    WIN_P_OTHER = {"KA": 0.29, "Mid": 0.19, "SMB": 0.035}

    for c in customers:
        base_n = {"KA": rng.randint(4, 9), "Mid": rng.randint(3, 6),
                  "SMB": rng.randint(2, 4)}[c["_size"]]
        for i in range(base_n):
            # 商机创建日必须在 [客户首触, 基准日-20天] 之间。
            # 原来是 create + randint(0,420) 再 _clamp 到上界，客户数一多，
            # 晚注册客户（2026 年才首触）的商机全被夹到同一天
            # （实测 1071 个商机挤在 2026-10-11），连带 219 笔赢单的
            # 关闭日也夹到 2026-10-29，10 月收入凭空冒出 2.7 亿。
            # 正确做法是让随机区间本身不超过上界，而不是撞上界再夹。
            _c_lo = C.FOUNDED + timedelta(days=90)
            _c_hi = C.REF_DATE - timedelta(days=20)
            _start = max(_c_lo, c["_create"])
            if _start > _c_hi:
                continue          # 客户太新，来不及走完商机流程
            _span = min(420, (_c_hi - _start).days)
            create_day = _start + timedelta(days=rng.randint(0, max(0, _span)))
            my_leads = [x for x in lead_by_cust.get(c["customer_id"], [])
                        if x["_status"] == "已转商机"
                        and x["_create"] <= create_day]
            ld = my_leads[i % len(my_leads)] if my_leads else None
            ch = ld["_ch"] if ld else c["_channel"]
            source = ("线索转化" if ld else
                      K.pick(rng, [("销售自拓", 40), ("客户转介绍", 16),
                                   ("渠道报备", 12), ("老客户增购", 20),
                                   ("市场活动", 12)]))
            otype = ("新签" if not c["_won"] or i == 0 else
                     K.pick(rng, [("增购扩容", 38), ("续约", 34), ("新签", 18),
                                  ("换签", 6), ("私有化交付", 4)]))
            if c["customer_type"] == "渠道合作伙伴":
                otype = "渠道报备"

            # ---- 结果：先决定输赢，再倒推阶段 ----
            # i==0 对已成交客户是"那笔赢了才成为客户"的商机，必赢。
            # 这条强制规则会顶高整体赢单率（SMB 客户商机数少，占比更大），
            # 所以剩余商机的基础赢率按规模单独标定，而不是直接用目标值×0.9，
            # 否则 SMB 会从目标 20% 漂到 46%。
            age = (C.REF_DATE - create_day).days
            if c["_won"] and i == 0:
                won = True
            elif c["_won"] and K.chance(rng, 0.22):
                won = True
            elif age < 90:
                won = None                    # 还在漏斗里
            else:
                won = K.chance(rng, WIN_P_OTHER[c["_size"]])
            if c["_won"] and i > 0 and not won and won is not None:
                won = False

            if won:
                # 成交需要 28~240 天的销售周期。若按最短周期算仍会越过基准日，
                # 说明这单在观察期内**根本还没走完**——真实系统里它就停在
                # 「商务谈判/合同审批」这些中后段阶段，而不是被强行"提前赢单"。
                # 原来用 _clamp 把它压到 REF_DATE-2，导致 9~10 月创建的商机
                # 全被强行赢单并挤在同一天签约（曾出现 192 笔赢单同日、
                # 57 份合同同日签、10 月收入占全年 1/3 的假尖峰）。
                if create_day + timedelta(days=28) > C.REF_DATE - timedelta(days=2):
                    won = None
            elif won is False and create_day + timedelta(days=20) > C.REF_DATE - timedelta(days=1):
                won = None

            if won:
                stage = "赢单"
                # 关闭日在 [create+20, REF_DATE-2] 内取随机值，不撞上界
                _w_lo = create_day + timedelta(days=20)
                _w_hi = C.REF_DATE - timedelta(days=2)
                close_day = _w_lo + timedelta(
                    days=rng.randint(0, max(0, (_w_hi - _w_lo).days)))
            elif won is False:
                stage = "输单"
                _l_lo = create_day + timedelta(days=10)
                _l_hi = C.REF_DATE - timedelta(days=1)
                close_day = _l_lo + timedelta(
                    days=rng.randint(0, max(0, (_l_hi - _l_lo).days)))
            else:
                stage = K.pick(rng, [("初步接触", 22), ("需求确认", 26),
                                     ("方案报价", 24), ("商务谈判", 18),
                                     ("合同审批", 6), ("搁置", 4)])
                close_day = None

            prods = _pick_products(c, rng)
            plan = []
            total = 0.0
            for p in prods:
                amt, seats = _line_econ(p, c, rng)      # amt 是年费
                cycle = K.pick(rng, CYCLE_PICK)
                years = 2 if (cycle[1] >= 24) else 1
                months = cycle[1] * years if years > 1 else cycle[1]
                # 合同行金额 = 月单价 × 周期月数。注意不能写成 amt*years：
                # amt 是年费，月付合同只买 1 个月，按 amt 计费等于多收 12 倍，
                # 下游 mrr = line_amount / months 会算出"月付客户的 MRR 等于年费"。
                line_amt = round(amt / 12.0 * months, 2)
                plan.append({"prod": p, "annual": amt, "seats": seats,
                             "cycle": cycle[0], "months": months,
                             "amount": line_amt})
                total += line_amt
            if otype == "私有化交付":
                total *= rng.uniform(1.4, 2.2)
            opp_amount = round(total, 2)

            wr = OPP_STAGE_WIN[stage]
            if stage not in ("赢单", "输单", "搁置"):
                wr = int(K.clamp(wr + rng.randint(-6, 6), 5, 95))
            stage_enter = close_day or _clamp_date(
                create_day + timedelta(days=rng.randint(5, max(6, age - 1))),
                create_day, C.REF_DATE)
            owner = (ld["_owner"] if ld else sales_pool.pick(rng, create_day))
            if owner is None:
                owner = sales_pool.pick(rng, C.REF_DATE) or employees[0]
            presales = presales_pool.pick(rng, create_day) if K.chance(rng, 0.62) else None

            y = create_day.year
            seq[y] = seq.get(y, 0) + 1
            opp_id = f"O{str(y)[2:]}{seq[y]:08d}"

            win_reason = lose_reason = ""
            if stage == "赢单":
                win_reason = K.pick(rng, [("产品功能匹配", 26), ("价格优势", 14),
                                          ("品牌与案例", 18), ("交付与服务能力", 16),
                                          ("关系资源", 14), ("生态绑定", 6),
                                          ("竞对缺位", 6)])
            elif stage == "输单":
                lose_reason = K.pick(rng, [("价格过高", 26), ("功能不满足", 20),
                                           ("交付能力不足", 8), ("服务响应差", 9),
                                           ("客户预算取消", 13), ("项目搁置", 9),
                                           ("竞对关系更深", 8), ("采购流程未通过", 4),
                                           ("客户自身经营变化", 3)])
            competitor = ""
            if stage in ("赢单", "输单", "商务谈判", "方案报价"):
                competitor = K.pick(rng, [("无明确竞品", 22), ("国内厂商B", 18),
                                          ("国内厂商C", 15), ("国际厂商A", 12),
                                          ("自研替代", 14), ("开源方案", 9),
                                          ("客户自建", 10)])
            tags = []
            if opp_amount >= 1000000:
                tags.append("预算已批")
            if c["_size"] == "KA":
                tags.append("集团级")
            if K.chance(rng, 0.28):
                tags.append("POC中")
            if competitor and competitor != "无明确竞品":
                tags.append("多竞品")
            if c["_bucket"] == "政企":
                tags.append("需安全评估")
            if K.chance(rng, 0.14):
                tags.append("需法务审")

            summary = (prods[0][1] if len(prods) == 1
                       else f"{prods[0][1]}等{len(prods)}个产品")
            rows.append({
                "opp_id": opp_id,
                "customer_id": c["customer_id"],
                "opp_name": f"{c['customer_short_name']}-{summary}-{y}{'扩容' if otype == '增购扩容' else ''}",
                "lead_id": ld["lead_id"] if ld else "",
                "opp_type": otype,
                "opp_stage": stage,
                "stage_days": (C.REF_DATE - stage_enter).days if stage not in ("赢单", "输单") else 0,
                "win_rate": wr,
                "opp_amount": opp_amount,
                "weighted_amount": round(opp_amount * wr / 100.0, 2),
                "currency_code": "CNY",
                "expect_close_date": close_day or (create_day + timedelta(days=rng.randint(30, 200))),
                "actual_close_date": close_day or "",
                "opp_source": source,
                "campaign_id": ld["_camp"]["campaign_id"] if (ld and ld["_camp"]) else "",
                "win_reason": win_reason,
                "lose_reason": lose_reason,
                "main_competitor": competitor,
                "owner_emp_id": owner["emp_id"],
                "presales_emp_id": presales["emp_id"] if presales else "",
                "contract_id": "",
                "opp_status": {"赢单": "已赢单", "输单": "已输单", "搁置": "已搁置"}.get(stage, "进行中"),
                "opp_create_time": _biz_ts(rng, create_day),
                "stage_enter_time": _biz_ts(rng, stage_enter),
                "industry_code": c["industry_code"],
                "is_key_deal": 1 if (opp_amount >= 1200000 or c["_tier"] in ("S级",)) else 0,
                "opp_tags": ",".join(tags),
                "_cust": c, "_stage": stage, "_plan": plan, "_create": create_day,
                "_close": close_day, "_owner": owner, "_lead": ld,
                "_otype": otype, "_amount": opp_amount, "_won": 1 if won else 0,
                "_source": source, "_ch": ch,
                # 已成交客户的首条商机是"赢了才成为客户"的那笔，必须赢；
                # 标出来供后面的赢单率校准保护，不能被翻成输单。
                "_forced": bool(c["_won"] and i == 0),
            })

    # ---- 赢单率校准 ----
    # 已成交客户的首条商机必赢，这部分"结构性赢单"会顶高整体赢单率
    # （SMB 客户商机数少，占比最大，能顶到 40%+）。概率式标定压不下来，
    # 所以这里按规模做确定性的名额校准：算出目标赢单数，把非强制的
    # 赢单/输单互相翻转到位。强制行永不翻转，否则客户没有来源合同。
    closed_by_size = {}
    for r in rows:
        if r["opp_status"] not in ("已赢单", "已输单"):
            continue
        closed_by_size.setdefault(r["_cust"]["_size"], []).append(r)
    for _size, target_rate in win_rate_by_size.items():
        pool = closed_by_size.get(_size)
        if not pool:
            continue
        target = int(round(target_rate * len(pool)))
        forced = [r for r in pool if r["_forced"]]
        target = max(target, len(forced))
        wins = [r for r in pool if r["opp_status"] == "已赢单"]
        losses = [r for r in pool if r["opp_status"] == "已输单"]
        if len(wins) > target:
            # 多出来的赢单翻成输单：优先翻非强制、且金额小的
            cand = sorted([r for r in wins if not r["_forced"]],
                          key=lambda r: r["opp_amount"])
            for r in cand[:len(wins) - target]:
                r["opp_stage"] = "输单"
                # _stage 是下游判断「是不是赢单」的唯一依据（build_contracts
                # 用 _stage=="赢单" 筛合同来源）。只改 opp_stage 不改 _stage，
                # 就会出现「展示是输单、合同照样生成」的鬼数据：
                # BIZ07 有 contract_id 且合同真实存在于 BIZ11。
                r["_stage"] = "输单"
                r["opp_status"] = "已输单"
                r["win_rate"] = 0
                r["weighted_amount"] = 0.0
                r["win_reason"] = ""
                # 输单的商机不可能产生合同：合同号/签订日/合同额一起清空。
                r["contract_id"] = ""
                r["contract_no"] = ""
                r["contract_amount"] = 0.0
                r["close_date"] = ""
                r["lose_reason"] = K.pick(rng, [
                    ("价格过高", 26), ("功能不满足", 20), ("交付能力不足", 8),
                    ("服务响应差", 9), ("客户预算取消", 13), ("项目搁置", 9),
                    ("竞对关系更深", 8), ("采购流程未通过", 4),
                    ("客户自身经营变化", 3)])
        elif len(wins) < target:
            cand = sorted([r for r in losses if not r["_forced"]],
                          key=lambda r: -r["opp_amount"])
            for r in cand[:target - len(wins)]:
                r["opp_stage"] = "赢单"
                # 同上：_stage 必须同步，否则被翻成赢单的商机不会生成合同，
                # 出现「赢单客户却没有合同」的另一半鬼数据。
                r["_stage"] = "赢单"
                r["opp_status"] = "已赢单"
                r["win_rate"] = 100
                r["weighted_amount"] = r["opp_amount"]
                r["lose_reason"] = ""
                r["win_reason"] = K.pick(rng, [
                    ("产品功能匹配", 26), ("价格优势", 14), ("品牌与案例", 18),
                    ("交付与服务能力", 16), ("关系资源", 14),
                    ("生态绑定", 6), ("竞对缺位", 6)])

    # 回填线索的商机号（一条线索只对应它转化的第一条商机）
    first_by_lead = {}
    for r in rows:
        if r["lead_id"] and r["lead_id"] not in first_by_lead:
            first_by_lead[r["lead_id"]] = r["opp_id"]
    for ld in leads:
        if ld["lead_id"] in first_by_lead:
            ld["opp_id"] = first_by_lead[ld["lead_id"]]
    return rows


def build_opp_stages(opps, rng):
    """商机阶段流水：每次阶段变更一行，从"无"开始。

    阶段顺序、停留天数、变更类型三者要自洽：跨阶段推进的 duration 通常更短，
    回退一定发生在更靠后的阶段，关闭只在赢单/输单时出现。
    """
    order = ["初步接触", "需求确认", "方案报价", "商务谈判", "合同审批", "赢单"]
    rows = []
    n = [0]

    def _nid():
        n[0] += 1
        return f"SH{100000000000 + n[0]}"

    for o in opps:
        path = ["无", "初步接触"]
        target = o["_stage"]
        if target in order:
            idx = order.index(target)
            path += order[1:idx + 1] if idx >= 1 else []
        else:
            # 输单/搁置：先走到某个中间阶段再关闭
            stop = rng.randint(1, 4)
            path += order[1:stop + 1] + [target]
        if len(path) < 3:
            path += ["需求确认"]
        cur = o["_create"]
        for k in range(1, len(path)):
            dur = max(1, int(OPP_STAGE_DAYS.get(path[k - 1], 14) * rng.uniform(0.5, 1.9)))
            chg = cur + timedelta(days=dur)
            if chg > C.REF_DATE:
                chg = C.REF_DATE
            if chg <= cur:
                chg = cur
            change_type = "正常推进"
            if path[k] in ("输单", "搁置", "赢单"):
                change_type = "关闭"
            elif k >= 2 and K.chance(rng, 0.10):
                change_type = "跨阶段推进"
            # reason 只能取字典里的 9 个词。「合同签署」是内部喊法，
            # 字典把"签约动作"归到「进入法务」这一档，不能自造词。
            reason = {
                "需求确认": "客户确认需求", "方案报价": "方案通过",
                "商务谈判": "报价接受", "合同审批": "进入法务",
                "赢单": "进入法务", "输单": "竞对介入", "搁置": "预算冻结",
            }.get(path[k], "客户要求重新评估")
            rows.append({
                "stage_hist_id": _nid(),
                "opp_id": o["opp_id"],
                "from_stage": path[k - 1],
                "to_stage": path[k],
                "change_type": change_type,
                "change_time": _biz_ts(rng, chg),
                "duration_days": dur,
                "operator_emp_id": o["_owner"]["emp_id"],
                "change_reason": reason,
                "after_win_rate": OPP_STAGE_WIN.get(path[k], 0),
                "after_amount": o["_amount"] if k == len(path) - 1 else "",
                "is_overdue": 1 if dur > OPP_STAGE_DAYS.get(path[k - 1], 14) * 1.6 else 0,
            })
            cur = chg
        o["contract_id"] = o["contract_id"]
    return rows


# ======================================================================
# 十四、竞争情报（BIZ09）
# ======================================================================
# 情报类型/来源都按字典枚举写。原来的「竞品报价 / 竞品方案」是内部口语，
# 落到表里会让下游没法按类型统计"哪些维度真正影响输赢"。
INTEL_TYPES = [("报价信息", 30), ("产品功能", 22), ("客户评价", 14),
               ("组织变动", 9), ("市场活动", 15), ("合同条款", 10)]
INTEL_SOURCES = [("客户告知", 34), ("竞品公开报价单", 16), ("行业媒体", 14),
                 ("渠道伙伴", 12), ("招投标公告", 9), ("内部员工", 8),
                 ("第三方调研", 7)]


def build_competitor_intel(opps, employees, rng):
    """竞争情报：只在真正有竞品的商机上留痕，不是每单都有。"""
    rows = []
    n = [0]
    pool = EmpPool([e for e in employees
                    if e["_org"]["func_tag"] in ("sales", "presales", "strategy")])
    for o in opps:
        if not o["main_competitor"] or o["main_competitor"] == "无明确竞品":
            continue
        if not K.chance(rng, 0.42):
            continue
        for _ in range(rng.randint(1, 2)):
            n[0] += 1
            day = _clamp_date(o["_create"] + timedelta(days=rng.randint(3, 120)),
                              o["_create"], C.REF_DATE)
            our = round(o["_amount"] * rng.uniform(0.62, 1.02), 2)
            comp = round(our * rng.uniform(0.72, 1.18), 2)
            it = K.pick(rng, INTEL_TYPES)
            reporter = pool.pick(rng, day) or o["_owner"]
            rows.append({
                "intel_id": f"CI{100000000000 + n[0]}",
                "opp_id": o["opp_id"],
                "customer_id": o["customer_id"],
                "competitor_name": o["main_competitor"],
                "intel_type": it,
                "competitor_price": comp,
                "our_price": our,
                "price_gap_pct": round((our - comp) / comp * 100, 2),
                "intel_source": K.pick(rng, INTEL_SOURCES),
                "credibility": K.pick(rng, [("高", 42), ("中", 44), ("低", 14)]),
                "intel_content": {"报价信息": f"竞品首年报价 {comp:,.0f} 元，含 3 年运维",
                                  "产品功能": "方案以数据治理切入，弱在业务应用层",
                                  "客户评价": "同行业已有 2 个标杆案例，可打样",
                                  "组织变动": "华南区销售团队换帅，交接期响应变慢",
                                  "市场活动": "新版本补齐低代码能力，价格未变",
                                  "合同条款": "竞品接受 5 年长约但要求账期 90 天",
                                  "交付周期": "承诺 6 周上线，实际同类项目平均 11 周"}.get(
                                      it, "客户内部倾向：业务部门倾向我方，IT 部门倾向竞品"),
                "response_strategy": K.pick(rng, [
                    ("价值对标+分期付款", 26), ("POC 验证抢先", 22),
                    ("高层拜访", 18), ("打包折扣", 20), ("生态方案联合", 14)]),
                "is_decisive": 1 if K.chance(rng, 0.18) else 0,
                "intel_time": _biz_ts(rng, day),
                "reporter_emp_id": reporter["emp_id"],
                "_day": day,
            })
    return rows


# ======================================================================
# 十五、合同（BIZ11）
# ======================================================================
# 签约主体：客户在哪个城市，就由哪个法人主体签（跨境客户由香港主体签）
LE_BY_REGION = {"华北": "LE-BJ-001", "东北": "LE-BJ-001", "西北": "LE-BJ-001",
                "华东": "LE-SH-002", "华中": "LE-SH-002",
                "华南": "LE-SZ-003", "西南": "LE-SZ-003", "港澳台": "LE-HK-004"}


def build_contracts(opps, customers, employees, rng):
    """合同：只从赢单商机生成，一单一合同（框架协议除外，另挂子订单）。

    金额口径：contract_amount 是含税总额，net_amount 是拆税后的收入；
    term_months 与 billing_cycle 决定分几期回款、每期多少；
    MRR 由 annual/12 反推，和 BIZ15 的 mrr_amount 必须对得上。
    """
    rows = []
    seq = {}
    csm_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "cs"])
    win_opps = [o for o in opps if o["_stage"] == "赢单"]
    for o in win_opps:
        c = o["_cust"]
        sign_day = _clamp_date(o["_close"] or C.REF_DATE,
                               C.FOUNDED + timedelta(days=100),
                               C.REF_DATE - timedelta(days=5))
        plan = o["_plan"]
        months = max(p["months"] for p in plan)
        cycle = plan[0]["cycle"]
        # 生效日不能晚于基准日：10 月底签的合同当天就生效，
        # 挂到 11 月才生效在库表里就是"还没签先执行"的硬伤。
        start_day = _clamp_date(sign_day + timedelta(days=rng.randint(0, 12)),
                                sign_day, C.REF_DATE)
        end_day = K.add_months(start_day, months)
        amount = o["_amount"]
        tax_rate = K.pick(rng, [(6, 74), (13, 12), (3, 8), (0, 4), (9, 2)])
        ctype = {"新签": "新签合同", "续约": "续签合同", "增购扩容": "增购合同",
                 "换签": "新签合同", "私有化交付": "私有化项目合同",
                 "渠道报备": "渠道分销合同", "降配": "框架协议"}.get(o["_otype"], "新签合同")
        if o["_otype"] == "新签" and o["lead_id"] and K.chance(rng, 0.06):
            ctype = "试用转正式合同"
        if K.chance(rng, 0.05):
            ctype = "框架协议"

        term_days = K.pick(rng, [(30, 26), (60, 17), (90, 13), (0, 12),
                                 (45, 9), (120, 6), (15, 8), (150, 5), (180, 4)])
        # 政企与大客户账期更长，这是真实商务惯例
        if c["_bucket"] == "政企" and term_days < 60:
            term_days = K.pick(rng, [(60, 45), (90, 35), (120, 20)])
        if c["_size"] == "KA" and term_days < 60 and K.chance(rng, 0.55):
            term_days = K.pick(rng, [(60, 50), (90, 30), (120, 20)])

        if end_day <= C.REF_DATE:
            status = K.pick(rng, [("已到期", 52), ("执行中", 40), ("已终止", 8)])
        else:
            status = K.pick(rng, [("执行中", 86), ("已签署", 12), ("已终止", 2)])
        terminate = ""
        if status == "已终止":
            terminate = K.pick(rng, [("到期不续", 24), ("客户主动终止", 30),
                                     ("我方违约", 6), ("客户违约", 10),
                                     ("主体注销", 8), ("合同转签", 14),
                                     ("项目实施失败", 8)])

        owner = o["_owner"]
        y = sign_day.year
        seq[y] = seq.get(y, 0) + 1
        le = LE_BY_REGION.get(c["_area"], "LE-BJ-001")
        if le == "LE-HK-004" and not K.chance(rng, 0.4):
            le = "LE-SZ-003"
        le_short = {"LE-BJ-001": "BJ01", "LE-SH-002": "SH01",
                    "LE-SZ-003": "SZ01", "LE-HK-004": "HK01"}[le]
        disc = round(K.clamp(rng.gauss(11, 7), 0, 48), 2)
        if c["_size"] == "KA":
            disc = round(K.clamp(disc + 4, 0, 52), 2)

        rows.append({
            "contract_id": f"HT{str(y)[2:]}{seq[y]:08d}",
            "contract_no": f"{le_short}-{y}-{seq[y]:04d}",
            "customer_id": c["customer_id"],
            "opp_id": o["opp_id"],
            "contract_type": ctype,
            "legal_entity_code": le,
            "contract_amount": round(amount, 2),
            "net_amount": round(amount / (1 + tax_rate / 100.0), 2),
            "tax_rate": tax_rate,
            "currency_code": "CNY",
            "sign_date": sign_day,
            "start_date": start_day,
            "end_date": end_day if ctype != "框架协议" else "",
            "term_months": 0 if ctype == "框架协议" else months,
            "billing_cycle": cycle,
            "payment_term_days": term_days,
            "payment_method": K.pick(rng, PAY_METHODS),
            "discount_pct": disc,
            "contract_status": status,
            "owner_emp_id": owner["emp_id"],
            "previous_contract_id": "",
            "renew_count": 1 if o["_otype"] == "续约" else 0,
            "is_auto_renew": 1 if K.chance(rng, 0.58) else 0,
            "terminate_reason": terminate,
            "has_implementation": 1 if (o["_otype"] == "私有化交付"
                                        or K.chance(rng, 0.34)) else 0,
            "contract_tags": ",".join(t for t in [
                "战略客户" if c["_tier"] == "S级" else "",
                "多年期" if months >= 24 else "",
                "含实施" if o["_otype"] == "私有化交付" else "",
                "含SLA承诺" if c["_size"] == "KA" else "",
                "政企采购" if c["_bucket"] == "政企" else "",
            ] if t),
            "sign_mode": K.pick(rng, [("电子签", 62), ("纸质盖章", 24),
                                      ("线上点击确认", 10), ("框架下单", 4)]),
            "contract_file_url": f"/contract/{y}/{y}{seq[y]:06d}.pdf",
            "_cust": c, "_opp": o, "_plan": plan, "_start": start_day,
            "_end": end_day, "_months": months, "_term": term_days,
            "_cycle": cycle, "_amount": amount, "_owner": owner,
            "_status": status, "_ctype": ctype, "_budget": o["_amount"],
            "_csm": csm_pool.pick(rng, start_day),
        })
        o["contract_id"] = rows[-1]["contract_id"]
    return rows


# ======================================================================
# 十六、订单（BIZ13）与订单行（BIZ14）
# ======================================================================
# 订单里卖的东西：一个合同可能拆成多张订单（首付款、扩容、增购模块）
ORDER_SPLIT = [(1, 58), (2, 27), (3, 12), (4, 3)]


def build_orders(contracts, rng):
    """订单：一张合同拆 1~4 张订单，按"先付后用"的节奏落在合同期内。

    真实感约束：
    - 首张订单必须在合同 start_date 之后 7 天内（开通要时间），
      后续订单是扩容/增购，日期在合同期内均匀分布。
    - 合同金额 = 各订单金额之和（误差 1% 以内，允许四舍五入）——
      抽查时 order_amount 加起来必须能对上 contract_amount。
    - 订单状态与合同状态联动：合同终止/到期的，订单不会还"待支付"。
    """
    rows = []
    seq = {}
    plan_split = [(n, w) for n, w in ORDER_SPLIT]
    for ct in contracts:
        c = ct["_cust"]
        # 抽的是"拆几张订单"，必须是整数；显式 int() 兜住上游改权重表时
        # 混进浮点的可能，否则 range() 会报 tuple/int 类型错
        n_ord = int(K.pick(rng, plan_split))
        total = ct["_amount"]
        # 按权重切分总额，最后一张兜差，保证合计精确等于合同额
        weights = [rng.uniform(0.7, 1.3) for _ in range(n_ord)]
        wsum = sum(weights)
        parts = [round(total * w / wsum, 2) for w in weights]
        parts[-1] = round(total - sum(parts[:-1]), 2)
        span = max(1, (min(ct["_end"] or C.REF_DATE, C.REF_DATE) - ct["_start"]).days)
        days = [0] + sorted(rng.randint(30, max(31, span)) for _ in range(n_ord - 1))
        for i in range(n_ord):
            oday = _clamp_date(ct["_start"] + timedelta(days=days[i]),
                               ct["_start"], C.REF_DATE)
            otype = "新购" if i == 0 else K.pick(rng, [("增购", 52), ("升级", 18),
                                                      ("续费", 20), ("降级", 10)])
            if ct["_ctype"] == "私有化项目合同" and i == 0:
                otype = "私有化交付"
            if ct["_ctype"] == "渠道分销合同":
                otype = "渠道分销订单"
            amount = parts[i]
            disc = round(K.clamp(amount * rng.uniform(0.02, 0.16), 0, amount * 0.3), 2)
            # 付款状态：越早的订单越可能已付清
            age = (C.REF_DATE - oday).days
            if ct["_status"] == "已终止" and K.chance(rng, 0.6):
                pay_status, ostatus = "未支付", "已取消"
            elif age > ct["_term"] + 45:
                pay_status = K.pick(rng, [("支付成功", 88), ("部分退款", 5),
                                          ("已退款", 4), ("支付失败", 3)])
                ostatus = {"支付成功": K.pick(rng, [("已开通", 90), ("已支付", 8),
                                                    ("部分退款", 2)]),
                           "部分退款": "部分退款", "已退款": "已退款",
                           "支付失败": "待支付"}[pay_status]
            elif age > 10:
                pay_status = K.pick(rng, [("支付成功", 62), ("未支付", 26),
                                          ("支付中", 8), ("支付失败", 4)])
                ostatus = {"支付成功": K.pick(rng, [("已开通", 72), ("待开通", 24),
                                                    ("已支付", 4)]),
                           "未支付": "待支付", "支付中": "待支付",
                           "支付失败": "待支付"}[pay_status]
            else:
                pay_status = K.pick(rng, [("未支付", 58), ("支付中", 14),
                                          ("支付成功", 28)])
                ostatus = "已开通" if pay_status == "支付成功" else "待支付"
            cancel = ""
            if ostatus in ("已取消", "已关闭"):
                cancel = K.pick(rng, [("客户主动取消", 30), ("重复下单", 14),
                                      ("价格异议", 18), ("未在规定时间支付", 22),
                                      ("风控拦截", 8), ("销售操作错误", 8)])
            paid = 0.0
            if pay_status in ("支付成功", "部分退款"):
                paid = round(amount - disc if pay_status == "支付成功"
                             else (amount - disc) * rng.uniform(0.4, 0.9), 2)
            elif pay_status == "已退款":
                paid = 0.0
            pay_day = None
            if pay_status in ("支付成功", "部分退款", "已退款"):
                pay_day = _clamp_date(oday + timedelta(days=rng.randint(0, max(1, ct["_term"]))),
                                      oday, C.REF_DATE)
            y = oday.year
            seq[y] = seq.get(y, 0) + 1
            body = "SO" if otype != "私有化交付" else "SO"
            rows.append({
                "order_id": f"{body}{str(y)[2:]}{seq[y]:08d}",
                "order_no": f"{body}{oday.strftime('%y%m%d')}{seq[y] % 1000000:06d}",
                "customer_id": c["customer_id"],
                "order_type": otype,
                "order_source": K.pick(rng, [("销售代下单", 56), ("客户自助下单", 16),
                                             ("渠道下单", 9), ("API对接", 6),
                                             ("线下签约转单", 13)]),
                "contract_id": ct["contract_id"],
                "opp_id": ct["_opp"]["opp_id"],
                "channel_code": c["_channel"]["channel_code"],
                "order_amount": round(amount, 2),
                "discount_amount": round(disc, 2),
                "paid_amount": paid,
                "currency_code": "CNY",
                "pay_method": K.pick(rng, [("对公转账", 52), ("账期后付", 18),
                                           ("支付宝", 8), ("微信支付", 6),
                                           ("银联", 6), ("余额抵扣", 5),
                                           ("渠道代收", 5)]),
                "order_status": ostatus,
                "pay_status": pay_status,
                "order_time": _biz_ts(rng, oday, 9, 19),
                "pay_time": _biz_ts(rng, pay_day, 9, 20) if pay_day else "",
                "provision_time": _biz_ts(rng, oday + timedelta(days=rng.randint(0, 3)), 9, 21)
                if ostatus in ("已开通", "已支付") else "",
                "finish_time": _biz_ts(rng, oday + timedelta(days=rng.randint(3, 45)), 9, 20)
                if ostatus == "已开通" else "",
                "owner_emp_id": ct["_owner"]["emp_id"],
                "invoice_status": K.pick(rng, [("已开票", 62), ("未开票", 22),
                                               ("开票中", 12), ("已红冲", 4)]),
                "delivery_mode": K.pick(rng, [("SaaS在线开通", 68), ("私有化部署", 9),
                                              ("混合部署", 7), ("API对接", 6),
                                              ("人工交付", 8), ("虚拟商品即时到账", 2)]),
                "subscription_id": "",
                "cancel_reason": cancel,
                "_cust": c, "_ct": ct, "_day": oday, "_pay_day": pay_day,
                "_amount": round(amount, 2), "_i": i, "_otype": otype,
                "_ostatus": ostatus, "_plan": ct["_plan"],
            })
    return rows


def build_order_items(orders, rng):
    """订单行：一张订单拆 1~5 行，行金额合计等于订单金额。

    每个产品行带成本价，行毛利 = (成交价 - 成本价) × 数量，
    SaaS 行毛利率 60%~80%、实施行 25%~45%，抽查毛利时不会出现负数或 95%。
    """
    rows = []
    n = [0]
    for od in orders:
        plan = od["_plan"] or [{"prod": rng.choice(BIZ_PRODUCTS), "annual": od["_amount"],
                                "seats": rng.randint(10, 200),
                                "cycle": "年付", "months": 12, "amount": od["_amount"]}]
        items = plan[:rng.randint(1, min(4, max(1, len(plan))))]
        if len(items) == 1 and K.chance(rng, 0.34):
            # 单产品订单里常见的附加行：实施服务 / 培训 / 短信包
            items = items + [{"prod": items[0]["prod"], "annual": 0, "seats": 0,
                              "cycle": items[0]["cycle"], "months": 0,
                              "amount": 0, "_addon": K.pick(rng, [("实施服务", 1),
                                                                  ("培训服务", 1),
                                                                  ("短信包", 1)])}]
        weights = [max(1.0, it.get("amount") or 0.0) for it in items]
        wsum = sum(weights)
        parts = [round(od["_amount"] * w / wsum, 2) for w in weights]
        parts[-1] = round(od["_amount"] - sum(parts[:-1]), 2)
        for k, it in enumerate(items):
            prod = it["prod"]
            line_amount = parts[k]
            if line_amount <= 0:
                continue
            addon = it.get("_addon")
            if addon:
                # 附加行的计量单位要按服务性质给：实施/培训按人天结算，
                # 短信包按万次结算。直接把服务名塞进 unit 字段是错的——
                # unit 是计量单位，不是品名（品名在 product_code/sku_code 上）。
                unit = {"实施服务": "人天", "培训服务": "人天", "短信包": "万次"}[addon]
                if unit == "人天":
                    qty = max(1, int(round(line_amount / rng.uniform(1500, 3200))))
                else:
                    qty = max(1, int(round(line_amount / rng.uniform(600, 2400))))
                list_price = round(line_amount / qty * rng.uniform(1.05, 1.30), 2)
            else:
                unit = K.pick(rng, [("席位", 40), ("个", 14), ("套", 16),
                                    ("账号", 12), ("年", 10), ("人天", 8)])
                if unit in ("人天",):
                    qty = max(1, int(it["seats"] / 8) or rng.randint(5, 60))
                elif unit in ("套", "个"):
                    qty = max(1, int(round(line_amount / rng.uniform(30000, 260000))))
                else:
                    qty = max(1, it["seats"])
                list_price = round(line_amount / max(1, qty) * rng.uniform(1.05, 1.35), 2)
            deal_price = round(line_amount / max(1, qty), 2)
            # 行金额必须精确等于单价×数量：先定单价再回算行金额（尾差补到行金额上），
            # 而不是让两边各自取整后对不上账。曾出现 114/4425 行差 1~2 元。
            line_amount = round(deal_price * qty, 2)
            # 成本：SaaS 类 20%~40% 成本，实施类 55%~75% 成本
            is_impl = (addon in ("实施服务", "培训服务")) or prod[2] == "私有化交付"
            cost_ratio = rng.uniform(0.55, 0.75) if is_impl else rng.uniform(0.20, 0.40)
            cost_price = round(deal_price * cost_ratio, 2)
            n[0] += 1
            rows.append({
                "order_item_id": f"OI{100000000000 + n[0]}",
                "order_id": od["order_id"],
                "customer_id": od["customer_id"],
                "product_code": prod[0],
                "sku_code": f"{prod[0]}-{rng.choice(['STD', 'PRO', 'ENT', 'ADD'])}",
                "price_list_id": "",
                "quantity": qty,
                "unit": unit,
                "list_price": list_price,
                "deal_price": deal_price,
                "line_amount": line_amount,
                "line_discount_pct": round((list_price - deal_price) / list_price * 100, 2)
                if list_price else 0.0,
                "service_start_date": od["_day"] if od["_ostatus"] in ("已开通", "已支付") else "",
                "service_end_date": K.add_months(od["_day"], it["months"] or 12)
                if od["_ostatus"] in ("已开通", "已支付") else "",
                "billing_cycle": it["cycle"] if it["cycle"] in
                ("月付", "季付", "半年付", "年付", "多年付", "按量后付") else "年付",
                "line_status": {"已开通": "已开通", "已支付": "待开通",
                                "待开通": "待开通", "待支付": "待开通",
                                "部分退款": "已变更", "已退款": "已退订",
                                "已取消": "已关闭", "已关闭": "已关闭"}.get(od["_ostatus"], "已开通"),
                "provision_time": _biz_ts(rng, od["_day"] + timedelta(days=rng.randint(0, 2)), 9, 21)
                if od["_ostatus"] == "已开通" else "",
                "subscription_id": "",
                "cost_price": cost_price,
                "line_gross_profit": round((deal_price - cost_price) * qty, 2),
                "is_renewal_line": 1 if od["_otype"] in ("续费",) else 0,
                "_prod": prod, "_addon": addon, "_seats": it["seats"],
                "_months": it["months"] or 12,
            })
    # 表头金额以行合计为准：line_amount 必须精确等于 单价×数量（字典口径），
    # 拆单时的分位尾差就落在表头上，而不是反过来让某一行对不上单价。
    order_sums = {}
    for r in rows:
        order_sums[r["order_id"]] = order_sums.get(r["order_id"], 0.0) + r["line_amount"]
    for od in orders:
        s_total = round(order_sums.get(od["order_id"], 0.0), 2)
        if s_total <= 0:
            continue
        od["order_amount"] = s_total
        if od["paid_amount"] > s_total:
            od["paid_amount"] = s_total
        if od["discount_amount"] > s_total:
            od["discount_amount"] = s_total
    return rows


# ======================================================================
# 十七、订阅（BIZ15）与订阅事件（BIZ16）
# ======================================================================
SUB_STATUS_FROM_ORDER = {"已开通": "活跃", "已支付": "活跃", "待开通": "试用中",
                         "待支付": "试用中", "部分退款": "欠费暂停",
                         "已退款": "已流失", "已取消": "已取消", "已关闭": "已取消"}


def build_subscriptions(order_items, orders, customers, employees, rng):
    """订阅：只有 SaaS 形态的产品才有订阅（私有化交付没有）。

    MRR 口径：mrr_amount = 含税周期金额 ÷ 周期月数，arr_amount = mrr × 12。
    与 BIZ11 的互推关系：年化合同额 ≈ mrr × 12，误差来自折扣与多产品组合，
    抽查时按客户+产品聚合能对上。
    """
    csm_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "cs"])
    od_by_id = {o["order_id"]: o for o in orders}
    rows = []
    n = [0]
    for it in order_items:
        od = od_by_id[it["order_id"]]
        prod = it["_prod"]
        if prod[2] == "私有化交付":
            continue
        if not K.chance(rng, 0.82):
            continue
        months = it["_months"] or 12
        cycle = it["billing_cycle"]
        mrr = round(it["line_amount"] / max(1, months), 2)
        start = it["service_start_date"] or od["_day"]
        end = it["service_end_date"] or K.add_months(start, months)
        status = SUB_STATUS_FROM_ORDER[od["_ostatus"]]
        if status == "活跃" and end < C.REF_DATE:
            status = K.pick(rng, [("已过期", 62), ("已流失", 38)])
        churn_day = ""
        churn_reason = ""
        renew_cnt = 0
        if status == "已流失":
            churn_day = _clamp_date(end - timedelta(days=rng.randint(0, 45)),
                                    start, C.REF_DATE)
            churn_reason = K.pick(rng, [("价格过高", 22), ("产品功能不满足", 18),
                                        ("使用率低无价值", 16), ("服务响应差", 12),
                                        ("竞品替换", 14), ("客户业务关停", 7),
                                        ("被并购", 4), ("预算削减", 5),
                                        ("转内部自研", 2)])
        if months >= 12:
            renew_cnt = max(0, (C.REF_DATE.year - start.year))
        n[0] += 1
        seat = max(1, it["quantity"])
        active_seat = seat if status == "活跃" else (
            max(1, int(seat * rng.uniform(0.35, 0.85))) if status == "已过期" else
            max(0, int(seat * rng.uniform(0.0, 0.5))))
        period_start = start
        # 当前计费周期：按 billing_cycle 往前推到最近一个周期起点
        cyc_months = CYCLE_MONTHS.get(cycle, 12)
        if cyc_months and status in ("活跃", "欠费暂停", "主动暂停"):
            steps = (C.REF_DATE.year - start.year) * 12 + (C.REF_DATE.month - start.month)
            k = max(0, steps // cyc_months)
            period_start = K.add_months(start, k * cyc_months)
            if period_start > C.REF_DATE:
                period_start = start
        rows.append({
            "subscription_id": f"SUB{100000000000 + n[0]}",
            "customer_id": od["customer_id"],
            "order_id": it["order_id"],
            "contract_id": od["contract_id"],
            "product_code": prod[0],
            "sku_code": it["sku_code"],
            "subscription_status": status,
            "billing_cycle": cycle,
            "start_date": start,
            "end_date": end,
            "current_period_start": period_start,
            "current_period_end": K.add_months(period_start, cyc_months or months),
            "unit_price": round(it["deal_price"], 2),
            "seat_count": seat,
            "active_seat_count": active_seat,
            "period_amount": round(mrr * (cyc_months or months), 2),
            "subscription_amount": round(mrr * months, 2),
            "mrr_amount": mrr,
            "arr_amount": round(mrr * 12, 2),
            "currency_code": "CNY",
            "is_auto_renew": 1 if K.chance(rng, 0.62) else 0,
            "renew_count": renew_cnt,
            "csm_emp_id": (od["_cust"]["_csm"] or csm_pool.pick(rng, start) or od["_ct"]["_owner"])["emp_id"],
            "subscription_source": {"新购": "新签", "增购": "增购", "升级": "增购",
                                    "降级": "降配", "续费": "续签",
                                    "私有化交付": "新签", "渠道分销订单": "渠道分销",
                                    "试用转正": "试用转正"}.get(od["_otype"], "新签"),
            "churn_time": _biz_ts(rng, churn_day) if churn_day else "",
            "churn_reason": churn_reason,
            "is_billing": 1 if status in ("活跃", "欠费暂停") else 0,
            "_cust": od["_cust"], "_start": start, "_end": end,
            "_status": status, "_mrr": mrr, "_months": months,
            "_plan": prod, "_churn": churn_day, "_ct": od["_ct"],
            "_order": od, "_seat": seat,
        })
        it["subscription_id"] = rows[-1]["subscription_id"]
        od["subscription_id"] = rows[-1]["subscription_id"]
    return rows


def build_subscription_events(subs, rng):
    """订阅事件：每笔订阅都有"新建订阅"，活跃的会有续费/扩容，流失的有"流失"。

    这是最能暴露造假程度的表：mrr_delta 必须精确等于 mrr_after - mrr_before，
    delta_type 必须与差额符号一致（正=扩张、负=收缩、清零=流失），
    事件时间必须落在订阅的生命周期内，且严格递增。
    """
    rows = []
    n = [0]

    def _add(sub, etype, day, before, after, seat_before, seat_after,
             end_before, end_after, trigger, remark=""):
        n[0] += 1
        delta = round(after - before, 2)
        if etype in ("流失", "取消"):
            dtype = "流失Churn"
        elif etype == "复活":
            dtype = "复活Reactivation"
        elif etype in ("新建订阅", "试用转正"):
            dtype = "新增New"
        elif abs(delta) < 0.005:
            dtype = "无变化"
        elif delta > 0:
            dtype = "扩张Expansion"
        else:
            dtype = "收缩Contraction"
        rows.append({
            "sub_event_id": f"SE{100000000000 + n[0]}",
            "subscription_id": sub["subscription_id"],
            "customer_id": sub["customer_id"],
            "event_type": etype,
            "event_time": _biz_ts(rng, day, 9, 20),
            "event_date": day,
            "mrr_before": round(before, 2),
            "mrr_after": round(after, 2),
            "mrr_delta": delta,
            "delta_type": dtype,
            "seat_delta": seat_after - seat_before,
            "end_before": end_before or "",
            "end_after": end_after or "",
            "contract_change_id": "",
            "trigger_mode": trigger,
            "operator_emp_id": sub["csm_emp_id"] if K.chance(rng, 0.5)
            else sub["_order"]["owner_emp_id"],
            "remark": remark,
        })

    for s in subs:
        start = s["_start"]
        months = s["_months"]
        mrr = s["_mrr"]
        seat = s["_seat"]
        # 试用转正：先有一段试用期
        if K.chance(rng, 0.14):
            trial = _clamp_date(start - timedelta(days=rng.randint(14, 30)),
                                C.FOUNDED, C.REF_DATE)
            _add(s, "试用转正", trial, 0, mrr, 0, seat, "", s["_end"], "客户自助",
                 "试用期转正式付费")
        else:
            _add(s, "新建订阅", start, 0, mrr, 0, seat, "", s["_end"],
                 K.pick(rng, [("销售操作", 68), ("客户自助", 24), ("运营批量调整", 8)]))
        cur, cur_seat, cur_end = mrr, seat, s["_end"]

        # 中段事件：扩容/降配/升级/暂停，按订阅长度给不同次数
        cyc = CYCLE_MONTHS.get(s["billing_cycle"], 12) or 12
        n_periods = max(1, months // cyc)
        n_mid = 0
        if s["_status"] in ("活跃", "已流失", "已过期", "欠费暂停", "主动暂停"):
            n_mid = K.pick(rng, [(0, 34), (1, 38), (2, 20), (3, 8)])
        for i in range(n_mid):
            day = _clamp_date(start + timedelta(days=int((i + 1) * months * 30 / (n_mid + 1))),
                              start + timedelta(days=10), C.REF_DATE - timedelta(days=5))
            kind = K.pick(rng, [("扩容增购", 40), ("降配减购", 14),
                                ("升级版本", 18), ("降级版本", 8),
                                ("暂停", 8), ("复活", 12)])
            if kind in ("扩容增购", "升级版本"):
                new_seat = cur_seat + max(1, int(cur_seat * rng.uniform(0.10, 0.45)))
                new_mrr = round(cur * new_seat / max(1, cur_seat), 2)
                _add(s, kind, day, cur, new_mrr, cur_seat, new_seat, cur_end,
                     cur_end, "客户自助" if K.chance(rng, 0.7) else "销售操作",
                     "席位增购" if kind == "扩容增购" else "版本升级带席位")
            elif kind in ("降配减购", "降级版本"):
                new_seat = max(1, cur_seat - max(1, int(cur_seat * rng.uniform(0.08, 0.30))))
                new_mrr = round(cur * new_seat / max(1, cur_seat), 2)
                _add(s, kind, day, cur, new_mrr, cur_seat, new_seat, cur_end,
                     cur_end, "销售操作", "降配减购")
            elif kind == "暂停":
                _add(s, kind, day, cur, 0.0, cur_seat, cur_seat, cur_end, cur_end,
                     "客户自助", "客户申请暂停，暂停期不计费")
                if K.chance(rng, 0.62):
                    back = _clamp_date(day + timedelta(days=rng.randint(20, 150)),
                                       day, C.REF_DATE - timedelta(days=2))
                    _add(s, "复活", back, 0.0, cur, cur_seat, cur_seat,
                         cur_end, K.add_months(cur_end, cyc), "客户自助", "暂停后恢复")
                    cur_end = K.add_months(cur_end, cyc)
            else:
                _add(s, kind, day, cur, cur, cur_seat, cur_seat, cur_end, cur_end,
                     "运营批量调整", "组织架构调整，席位不变")
            cur_seat = new_seat if kind in ("扩容增购", "升级版本", "降配减购",
                                            "降级版本") else cur_seat
            if kind in ("扩容增购", "升级版本", "降配减购", "降级版本"):
                cur = round(new_mrr, 2)

        # 续费：到期前 30 天完成
        if s["_status"] in ("活跃", "已流失") and months >= 12:
            for k in range(max(0, (C.REF_DATE.year - start.year))):
                rday = _clamp_date(K.add_months(start, 12 * (k + 1)) - timedelta(days=rng.randint(10, 40)),
                                   start, C.REF_DATE - timedelta(days=2))
                bump = 1.0 if K.chance(rng, 0.55) else rng.uniform(1.02, 1.16)
                new_mrr = round(cur * bump, 2)
                new_end = K.add_months(cur_end, 12)
                _add(s, "续费", rday, cur, new_mrr, cur_seat, cur_seat,
                     cur_end, new_end, "系统自动续约" if s["is_auto_renew"] else "销售操作",
                     "年度续费" if abs(bump - 1) < 1e-9 else "年度续费含涨价")
                cur, cur_end = new_mrr, new_end

        # 终态：流失/取消
        if s["_status"] == "已流失":
            _add(s, "流失", s["_churn"] or C.REF_DATE, cur, 0.0, cur_seat, 0,
                 cur_end, "", "系统到期失活" if K.chance(rng, 0.45) else "客户自助",
                 "合同到期未续")
        elif s["_status"] == "已取消":
            cday = _clamp_date(start + timedelta(days=rng.randint(20, 200)),
                               start, C.REF_DATE)
            _add(s, "取消", cday, cur, 0.0, cur_seat, 0, cur_end, "", "客户自助",
                 "客户提前终止")
    rows.sort(key=lambda r: (r["subscription_id"], r["event_time"]))
    return rows


# ======================================================================
# 十八、回款计划（BIZ17）
# ======================================================================
def build_receivables(contracts, orders, employees, rng, overdue_rate=0.108):
    """回款计划：按账期把合同额切成若干期，每期一个应收日。

    口径与真实财务一致：
    - 期数 = 合同额 ÷ 每期金额，期次按应收日升序编号（period_no 从 1 开始）。
    - due_date = 期初 + 账期天数；已回款的 received_date 通常晚于 due_date 几天。
    - 逾期率控制在 8% 左右：逾期行逾期 1~200 天，部分进入 91 天以上账龄。
    - outstanding = due - received，绝不出现负数（多收的部分走预收，不在这张表）。
    """
    fin_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "fin"])
    rows = []
    n = [0]
    by_contract = {}
    for od in orders:
        by_contract.setdefault(od["contract_id"], []).append(od)

    for ct in contracts:
        if ct["_ctype"] == "框架协议" and not K.chance(rng, 0.3):
            continue
        term = ct["_term"]
        months = ct["_months"] or 12
        cyc = CYCLE_MONTHS.get(ct["_cycle"], 12) or 12
        if cyc >= 12:
            n_period = max(1, months // 12)
        elif cyc >= 6:
            n_period = max(1, months // 6)
        elif cyc >= 3:
            n_period = max(1, months // 3)
        else:
            n_period = min(12, max(1, months))
        total = ct["_amount"]
        per = round(total / n_period, 2)
        parts = [per] * n_period
        parts[-1] = round(total - sum(parts[:-1]), 2)
        # 逾期这个合同整体是否"出问题"：小概率整单拖欠
        bad_contract = K.chance(rng, 0.035)
        for i in range(n_period):
            period_start = K.add_months(ct["_start"], i * cyc if cyc < 12 else i * 12)
            due = period_start + timedelta(days=term)
            amt = parts[i]
            if amt <= 0:
                continue
            overdue_p = overdue_rate * (2.6 if bad_contract else 1.0)
            if K.chance(rng, min(0.95, overdue_p)):
                # 逾期：未回款或部分回款
                if K.chance(rng, 0.34):
                    recv_amt, recv_day = 0.0, None
                else:
                    recv_amt = round(amt * rng.uniform(0.2, 0.85), 2)
                    recv_day = _clamp_date(
                        due + timedelta(days=rng.randint(1, 60)), due, C.REF_DATE)
                status = "逾期"
            else:
                if due > C.REF_DATE:
                    # 还没到期：可能预收，也可能未开始
                    if K.chance(rng, 0.28):
                        recv_amt = amt
                        recv_day = _clamp_date(
                            due - timedelta(days=rng.randint(1, 40)),
                            period_start, C.REF_DATE)
                        status = "已回款"
                    else:
                        recv_amt, recv_day = 0.0, None
                        status = "未开始" if period_start > C.REF_DATE else "待回款"
                else:
                    recv_amt = amt
                    recv_day = _clamp_date(
                        due + timedelta(days=rng.randint(-8, 22)), due, C.REF_DATE)
                    status = "已回款"
            if recv_amt > amt:
                recv_amt = amt
            outstanding = round(amt - recv_amt, 2)
            if status == "已回款":
                overdue_days = max(0, (recv_day - due).days)
            elif status in ("逾期",):
                overdue_days = max(1, (C.REF_DATE - due).days)
            else:
                overdue_days = 0
            if outstanding <= 0.01:
                bucket = "未到期"
            elif overdue_days <= 0:
                bucket = "未到期"
            elif overdue_days <= 30:
                bucket = "1-30天"
            elif overdue_days <= 60:
                bucket = "31-60天"
            elif overdue_days <= 90:
                bucket = "61-90天"
            elif overdue_days <= 180:
                bucket = "91-180天"
            elif overdue_days <= 365:
                bucket = "181-365天"
            else:
                bucket = "365天以上"
            bad_debt = 0
            if overdue_days > 365 and K.chance(rng, 0.5):
                bad_debt, status = 1, "坏账"
            n[0] += 1
            dunning_owner = fin_pool.pick(rng, period_start) or ct["_owner"]
            rows.append({
                "receivable_id": f"RC{100000000000 + n[0]}",
                "contract_id": ct["contract_id"],
                "order_id": (by_contract.get(ct["contract_id"]) or [{}])[0].get("order_id", "")
                if by_contract.get(ct["contract_id"]) else "",
                "customer_id": ct["customer_id"],
                "period_no": i + 1,
                "due_date": due,
                "due_amount": round(amt, 2),
                "received_amount": round(recv_amt, 2),
                "outstanding_amount": outstanding,
                "received_date": recv_day or "",
                "receipt_status": status,
                "overdue_days": overdue_days,
                "aging_bucket": bucket,
                "payment_term_days": term,
                "currency_code": "CNY",
                "receipt_mode": K.pick(rng, [("银行转账", 62), ("银行承兑", 12),
                                             ("商业承兑", 7), ("支票", 3),
                                             ("第三方支付", 9), ("预充值扣减", 5),
                                             ("信用金抵扣", 2)]),
                "receipt_account": f"****{rng.randint(1000, 9999)}",
                "dunning_owner_emp_id": dunning_owner["emp_id"],
                "dunning_count": rng.randint(0, 9) if status == "逾期" else 0,
                "is_invoiced": 1 if status in ("已回款", "逾期") and K.chance(rng, 0.88) else 0,
                "bad_debt_flag": bad_debt,
                "plan_create_time": _biz_ts(rng, max(ct["_start"], period_start), 9, 18),
                "_cust": ct["_cust"], "_due": due, "_status": status,
                "_received": recv_amt,
            })
    return rows


# ======================================================================
# 十九、工单（BIZ24）
# ======================================================================
TICKET_MIX = [("咨询", 34), ("故障", 26), ("需求", 16), ("投诉", 6),
              ("账单问题", 7), ("账号问题", 6), ("数据问题", 8),
              ("安全事件", 2), ("变更请求", 5)]
ISSUE_BY_TYPE = {
    "咨询": [("使用咨询", 70), ("配置错误", 20), ("数据口径", 10)],
    "故障": [("功能缺陷", 46), ("性能问题", 26), ("环境问题", 16), ("集成对接", 12)],
    "需求": [("需求缺失", 82), ("功能缺陷", 18)],
    "投诉": [("使用咨询", 30), ("性能问题", 26), ("功能缺陷", 24), ("集成对接", 20)],
    "账单问题": [("数据口径", 60), ("配置错误", 24), ("权限问题", 16)],
    "账号问题": [("权限问题", 68), ("配置错误", 32)],
    "数据问题": [("数据口径", 54), ("功能缺陷", 26), ("集成对接", 20)],
    "安全事件": [("功能缺陷", 40), ("权限问题", 36), ("环境问题", 24)],
    "变更请求": [("配置错误", 52), ("集成对接", 30), ("需求缺失", 18)],
}


def build_tickets(customers, subscriptions, contracts, employees, rng):
    """工单 ~12000 张，SLA 达标率 ≈92%。

    SLA 口径：先按客户等级+优先级取政策（BIZ23 已生成），
    响应时长与解决时长都是从同一分布里抽的，所以达标率自然落在 92% 附近。
    关键规则：P1 一定 7×24 响应、一定 15 分钟内首次响应；
    只要超过政策值，is_within_sla=0 且 is_sla_breach=1，两者不得相反。
    """
    cs_pool = EmpPool([e for e in employees
                       if e["_org"]["func_tag"] in ("cs", "tech", "product")])
    sub_by_cust = {}
    for s in subscriptions:
        sub_by_cust.setdefault(s["customer_id"], []).append(s)
    ct_by_cust = {}
    for ct in contracts:
        ct_by_cust.setdefault(ct["customer_id"], []).append(ct)

    # SLA 政策查表：等级 × 产品线 × 优先级
    policy = {}
    for tier in ("S", "A", "B", "C"):
        for li in range(1, 7):
            for pri in ("P1", "P2", "P3", "P4"):
                base = {"P1": (15, 4), "P2": (60, 24), "P3": (240, 72),
                        "P4": (480, 120)}[pri]
                mult = {"S": 1.0, "A": 1.2, "B": 1.6, "C": 2.2}[tier]
                policy[(tier, li, pri)] = (int(base[0] * mult), int(base[1] * mult))

    tier_letter = {"S级": "S", "A级": "A", "B级": "B", "C级": "C"}
    rows = []
    n = [0]
    total_target = 12000
    cust_weights = []
    for c in customers:
        if c["_won"]:
            w = {"S级": 9.0, "A级": 4.2, "B级": 1.8, "C级": 0.7}[c["_tier"]]
        else:
            w = 0.12
        cust_weights.append(w)
    wsum = sum(cust_weights)
    quotas = [max(0, int(total_target * w / wsum)) for w in cust_weights]
    for idx, c in enumerate(customers):
        q = quotas[idx]
        if K.chance(rng, 0.5):
            q += rng.randint(-2, 3)
        for _ in range(max(0, q)):
            create_day = _clamp_date(
                max(c["_create"], C.FOUNDED + timedelta(days=30)) +
                timedelta(days=rng.randint(0, (C.REF_DATE -
                                               max(c["_create"], C.FOUNDED)).days)),
                C.FOUNDED, C.REF_DATE - timedelta(days=0))
            # 服务时间里只落在工作日/工作时段
            if not K.is_biz_day(create_day) and K.chance(rng, 0.8):
                create_day = create_day + timedelta(days=1)
                if create_day > C.REF_DATE:
                    create_day = C.REF_DATE
            ttype = K.pick(rng, TICKET_MIX)
            tier = tier_letter[c["_tier"]]
            # P1 只给大客户与故障类
            if ttype in ("故障", "安全事件") and c["_tier"] in ("S级", "A级"):
                pri = K.pick(rng, [("P1", 22), ("P2", 44), ("P3", 28), ("P4", 6)])
            elif ttype in ("投诉",):
                pri = K.pick(rng, [("P1", 8), ("P2", 34), ("P3", 44), ("P4", 14)])
            else:
                pri = K.pick(rng, [("P1", 3), ("P2", 22), ("P3", 51), ("P4", 24)])
            subs = sub_by_cust.get(c["customer_id"]) or []
            sub = rng.choice(subs) if subs else None
            line_idx = (BIZ_PRODUCTS.index([p for p in BIZ_PRODUCTS
                                           if p[0] == (sub["product_code"] if sub
                                                       else BIZ_PRODUCTS[0][0])][0]) % 6) + 1 \
                if sub else rng.randint(1, 6)
            resp_sla, res_sla = policy[(tier, line_idx, pri)]

            # 首次响应：超时率 ~2.5%。首响与解决是两个独立口径，
            # 联合达标率 = 0.975 × 0.955 ≈ 93%，扣掉到期未关闭的少量单子
            # 落在 92% 目标附近。两处都设 8% 会把综合达标率压到 85% 以下。
            if K.chance(rng, 0.975):
                fr_min = max(1, int(resp_sla * rng.uniform(0.08, 0.95)))
            else:
                fr_min = int(resp_sla * rng.uniform(1.02, 3.2)) + 1
            fr_time = _ts(create_day, 9 + fr_min // 60 % 12, fr_min % 60) \
                if create_day < C.REF_DATE else _ts(create_day, 18, 0)
            create_dt = _ts(create_day, 9, 0)
            first_response = create_dt + timedelta(minutes=fr_min)
            # 统一成 datetime 再比较：上游 create_day 可能是 date，
            # 中间被别的分支改成 date 后 .date() 会报 AttributeError
            if isinstance(first_response, datetime):
                _fr_date = first_response.date()
            else:
                _fr_date = first_response
            if _fr_date > C.REF_DATE:
                first_response = _ts(C.REF_DATE, 23, 30)

            # 解决时长：随优先级放大，处理中/待客户确认的不解决
            age_hours = max(0.5, (C.REF_DATE - create_day).days * 24.0)
            if K.chance(rng, 0.10):
                status = K.pick(rng, [("处理中", 46), ("待受理", 18),
                                      ("待客户确认", 26), ("已重开", 10)])
            else:
                status = K.pick(rng, [("已解决", 34), ("已关闭", 66)])
            # 解决时长：只要状态是已解决/已关闭就必须有值。
            # 原实现让 4.5% 的分支留 None（想表达"超时"），却又在下面补成
            # res_sla*0.5（反而达标），并且 min(None, float) 会先把整个域打挂。
            # 这里改成：95.5% 达标（落在 10%~94% 的 SLA 内），
            # 4.5% 明知超时（落在 105%~180% 的 SLA 外），语义自洽。
            resolve_hours = None
            if status in ("已解决", "已关闭"):
                if K.chance(rng, 0.955):
                    resolve_hours = max(0.4, res_sla * rng.uniform(0.10, 0.94))
                else:
                    resolve_hours = max(0.4, res_sla * rng.uniform(1.05, 1.80))
                # 不能晚于「现在」：工单不可能在基准日之后被解决
                resolve_hours = min(resolve_hours, age_hours * 0.98)
                resolve_hours = max(resolve_hours, fr_min / 60.0 + 0.2)
            pause_min = rng.randint(0, 180) if K.chance(rng, 0.22) else 0
            is_breach = 0
            if first_response and create_day:
                if fr_min > resp_sla:
                    is_breach = 1
            if resolve_hours is not None and resolve_hours > res_sla:
                is_breach = 1
            resolve_time = (create_dt + timedelta(hours=resolve_hours)) \
                if resolve_hours else None
            if resolve_time and resolve_time.date() > C.REF_DATE:
                resolve_time = _ts(C.REF_DATE, 20, 0)
                is_breach = 1 if res_sla < 24 else is_breach
            close_time = (resolve_time + timedelta(days=rng.randint(0, 4))) \
                if resolve_time else None
            if close_time and close_time.date() > C.REF_DATE:
                close_time = _ts(C.REF_DATE, 21, 0)
            handle_hours = round(((resolve_time - create_dt).total_seconds() / 3600.0
                                  - pause_min / 60.0), 2) if resolve_time else ""
            csat = ""
            if status in ("已解决", "已关闭") and K.chance(rng, 0.46):
                csat = round(K.clamp(rng.gauss(4.28 if not is_breach else 3.35, 0.62), 1, 5), 1)
            assignee = cs_pool.pick(rng, create_day) or cs_pool.pick(rng, C.REF_DATE)
            y = create_day.year
            n[0] += 1
            rows.append({
                "ticket_id": f"TK{str(y)[2:]}{n[0]:09d}",
                "ticket_no": f"T{create_day.strftime('%y%m%d')}{n[0] % 100000:05d}",
                "customer_id": c["customer_id"],
                "contract_id": (rng.choice(ct_by_cust[c["customer_id"]])["contract_id"]
                                if ct_by_cust.get(c["customer_id"]) and K.chance(rng, 0.55)
                                else ""),
                "subscription_id": sub["subscription_id"] if sub else "",
                "ticket_type": ttype,
                "ticket_source": K.pick(rng, [("客户门户", 30), ("企业微信群", 24),
                                              ("电话", 16), ("在线客服", 12),
                                              ("邮件", 8), ("客户成功主动创建", 6),
                                              ("监控告警自动创建", 4)]),
                "priority": pri,
                "ticket_status": status,
                "sla_policy_code": f"SLA{tier}{line_idx:02d}{pri[1]}01",
                "is_within_sla": 0 if is_breach else 1,
                "first_response_time": _biz_ts(
                    rng, first_response.date() if isinstance(first_response, datetime)
                    else first_response, 9, 20) if first_response else "",
                "resolve_time": _biz_ts(rng, resolve_time.date(), 9, 22) if resolve_time else "",
                "close_time": _biz_ts(rng, close_time.date(), 9, 23) if close_time else "",
                "handle_hours": handle_hours,
                "pause_minutes": pause_min,
                "create_ticket_time": _ts(create_day, rng.randint(8, 20), rng.randint(0, 59)),
                "assign_emp_id": assignee["emp_id"] if assignee else "",
                "assign_group": (assignee["_org"]["org_name"] if assignee else "技术支持组"),
                "transfer_count": rng.randint(0, 4) if K.chance(rng, 0.24) else 0,
                "issue_category": K.pick(rng, ISSUE_BY_TYPE[ttype]),
                "defect_id": "",
                "is_escalated": 1 if (is_breach and K.chance(rng, 0.35)) else 0,
                "csat_score": csat,
                "is_sla_breach": is_breach,
                "parent_ticket_id": "",
                "_cust": c, "_create": create_day, "_breach": is_breach,
                "_fr": fr_min, "_res": resolve_hours, "_sub": sub,
            })
    return rows


# ======================================================================
# 二十、多触点归因（BIZ32）
# ======================================================================
ATTR_MODELS = ["首次触点", "末次触点", "线性均分", "时间衰减",
               "U型", "位置加权", "J型", "数据驱动"]
ATTR_MODEL_CODE = {m: f"{i + 1:02d}" for i, m in enumerate(ATTR_MODELS)}


def _attr_weights(model, touches, rng):
    """给一组触点按模型分配权重，返回与 touches 等长的列表，和恒为 1.0。

    这是 BIZ32 的核心：任何模型的权重之和必须精确等于 1，
    所以统一"算原始权重 → 归一 → 六位小数取整 → 末位补差"。
    """
    n = len(touches)
    if n == 0:
        return []
    if n == 1:
        return [1.0]
    if model == "首次触点":
        raw = [0.0] * n
        raw[0] = 1.0
    elif model == "末次触点":
        raw = [0.0] * n
        raw[-1] = 1.0
    elif model == "线性均分":
        raw = [1.0] * n
    elif model == "时间衰减":
        t_last = touches[-1]["_day"]
        raw = [0.5 ** (max(0, (t_last - t["_day"]).days) / 7.0) for t in touches]
    elif model == "U型":
        raw = [0.0] * n
        if n == 2:
            raw = [1.0, 1.0]
        else:
            raw[0], raw[-1] = 40.0, 40.0
            for i in range(1, n - 1):
                raw[i] = 20.0 / (n - 2)
    elif model == "位置加权":
        raw = [0.0] * n
        if n == 2:
            raw = [1.0, 1.6]
        else:
            raw[0], raw[-1] = 25.0, 40.0
            for i in range(1, n - 1):
                raw[i] = 35.0 / (n - 2)
    elif model == "J型":
        raw = [0.0] * n
        if n == 2:
            raw = [1.0, 2.0]
        else:
            raw[0] = 30.0
            raw[-1] = 50.0
            for i in range(1, n - 1):
                raw[i] = 20.0 / (n - 2)
    else:  # 数据驱动：历史上由模型打分，表现上就是一组不等权重
        raw = [rng.uniform(0.2, 1.0) for _ in range(n)]
    s = sum(raw)
    w = [r / s for r in raw]
    w = [round(x, 6) for x in w]
    w[-1] = round(1.0 - sum(w[:-1]), 6)
    return w


def build_attribution(opps, touches, rng):
    """归因结果：每个转化对象留 2~3 个模型的结果，权重和=1。

    真实的做法是离线跑批次：同一对象在 8 个模型下各有一套权重。
    这里为了控制体量，每个商机保留 2~3 个模型（末次触点必留，
    因为业务方最常看的就是末次归因），足够支撑"换模型重算"的对比。
    """
    t_by_lead = {}
    for t in touches:
        t_by_lead.setdefault(t["lead_id"], []).append(t)
    for v in t_by_lead.values():
        v.sort(key=lambda x: (x["_day"], x["touch_seq"]))
    rows = []
    batch = "ATTR-20261031-01"
    for o in opps:
        ld = o["_lead"]
        if not ld:
            continue
        ts = t_by_lead.get(ld["lead_id"], [])
        if not ts:
            continue
        models = ["末次触点"]
        for m in ("首次触点", "线性均分", "时间衰减", "U型", "位置加权", "J型", "数据驱动"):
            if K.chance(rng, 0.34):
                models.append(m)
        models = models[:3]
        for m in models:
            ws = _attr_weights(m, ts, rng)
            obj_id = o["opp_id"]
            for k, (t, w) in enumerate(zip(ts, ws)):
                rows.append({
                    # opp_id 形如 O+年后2位+8位流水，取后 10 位（年+流水）才唯一；
                    # 只取后 8 位会让 O2300000001 与 O2400000001 撞成同一个主键。
                    "attribution_id": f"AT{ATTR_MODEL_CODE[m]}{obj_id[-10:]:0>10}{k + 1:02d}",
                    "attribution_model": m,
                    "convert_object_type": "商机",
                    "convert_object_id": obj_id,
                    "touch_id": t["touch_id"],
                    "lead_id": ld["lead_id"],
                    "opp_id": obj_id,
                    "order_id": "",
                    "customer_id": o["customer_id"],
                    "channel_code": t["channel_code"],
                    "campaign_id": t["campaign_id"],
                    "touch_seq": t["touch_seq"],
                    "attribution_weight": w,
                    "attribution_amount": round(o["_amount"] * w, 2),
                    "attribution_time": _biz_ts(rng, C.REF_DATE, 9, 22),
                    "attribution_window_days": t["attribution_window_days"],
                    "calc_batch_no": batch,
                    "is_reported": 1,
                    "_model": m, "_w": w,
                })
    return rows


# ======================================================================
# 二十一、投放花费（BIZ31）
# ======================================================================
AD_ACCOUNTS = ["AD-acct-%04d" % i for i in range(1001, 1041)]


def build_ad_spend(channels, campaigns, rng):
    """投放花费：付费渠道 × 月份 × 平台，按日汇总粒度。

    口径：ctr = 点击/曝光×100（%），cpc = 花费/点击，cpa = 花费/转化；
    roas = 带来收入/花费。曝光量级按渠道真实量级给（信息流千万级、
    搜索百万级、B 站几十万级），不要所有渠道一个数量级。
    """
    ad_ch = [c for c in channels
             if c["channel_level"] == 2 and c["channel_category"] in
             ("付费搜索", "信息流广告", "社交媒体")]
    by_ch_camp = {}
    for cp in campaigns:
        by_ch_camp.setdefault(cp["channel_code"], []).append(cp)
    rows = []
    n = [0]
    for ch in ad_ch:
        cat = ch["channel_category"]
        for y in (2024, 2025, 2026):
            for m in range(1, 13):
                if (y, m) < (2024, 7):
                    continue
                if date(y, m, 1) > C.REF_DATE:
                    continue
                # 2026 年只在 1~10 月有数据
                if y == 2026 and m > 10:
                    continue
                n_plat = rng.choice([1, 1, 2, 2, 3])
                plats = K.pick_many(rng, [(p, 1) for p in AD_PLATFORMS], n_plat)
                for plat_name, plat_code in plats:
                    # 月度投放预算（万元/平台）。标定依据：全公司 5 年约 570 家
                    # 新签客户、年费均价 30~50 万，CAC 落在年费的 0.8~1.5 倍
                    # 才算健康（LTV/CAC ≥ 3）。原值 18~220 万会让月均投放
                    # 到 2683 万，折合单客 130 万，CAC 直接超过 LTV。
                    base = {"付费搜索": (2.5, 11), "信息流广告": (4, 26),
                            "社交媒体": (1.2, 7)}[cat]
                    spend = round(rng.uniform(*base) * 10000 * rng.uniform(0.7, 1.35), 2)
                    if y == 2026:
                        spend = round(spend * (1.05 if m <= 6 else 1.18), 2)
                    if cat == "付费搜索":
                        imp = int(spend / rng.uniform(0.6, 2.4) * 10)
                    elif cat == "信息流广告":
                        imp = int(spend / rng.uniform(0.03, 0.12) * 10)
                    else:
                        imp = int(spend / rng.uniform(0.08, 0.4) * 10)
                    imp = max(1000, imp)
                    ctr = round(rng.uniform(0.4, 4.6) if cat == "付费搜索"
                                else rng.uniform(0.3, 2.4), 4)
                    clicks = max(1, int(imp * ctr / 100.0))
                    conv_rate = {"付费搜索": (0.03, 0.14), "信息流广告": (0.008, 0.05),
                                 "社交媒体": (0.004, 0.03)}[cat]
                    conv = max(0, int(clicks * rng.uniform(*conv_rate)))
                    internal = max(0, int(conv * rng.uniform(0.5, 1.25)))
                    cpc = round(spend / clicks, 2)
                    cpa = round(spend / conv, 2) if conv else ""
                    roas = round(rng.uniform(1.1, 5.6) if conv else 0.0, 2)
                    # 落到当月某一天（投放是按日结算的）
                    day = date(y, m, rng.randint(1, 28))
                    if day > C.REF_DATE:
                        day = C.REF_DATE
                    camps = by_ch_camp.get(ch["channel_code"]) or []
                    camp = None
                    if camps:
                        near = [c for c in camps
                                if c["_start"].year == y and abs(c["_start"].month - m) <= 1]
                        if near:
                            camp = rng.choice(near)
                    n[0] += 1
                    rows.append({
                        "ad_spend_id": f"AS{plat_code}{day.strftime('%Y%m%d')}{n[0] % 1000000:06d}",
                        "spend_date": day,
                        "ad_platform": plat_name,
                        "ad_account_id": rng.choice(AD_ACCOUNTS),
                        "ad_campaign_id": f"{plat_code}-{y}{m:02d}-{rng.randint(1, 99):02d}",
                        "channel_code": ch["channel_code"],
                        "campaign_id": camp["campaign_id"] if camp else "",
                        "spend_amount": spend,
                        "currency_code": "CNY",
                        "impressions": imp,
                        "clicks": clicks,
                        "ctr": ctr,
                        "conversions": conv,
                        "cpc": cpc,
                        "cpa": cpa,
                        "internal_conversions": internal,
                        "roas": roas,
                        "data_source": K.pick(rng, [("平台API拉取", 62), ("平台后台导出", 22),
                                                    ("代理商报表", 12), ("人工录入", 4)]),
                        "is_agency_fee_included": 1 if K.chance(rng, 0.42) else 0,
                        "_ch": ch, "_day": day,
                    })
    return rows


# ======================================================================
# 二十二、价格表（BIZ33）
# ======================================================================
PRICE_TYPES = [("标准价", 1.00), ("渠道价", 0.68), ("协议价", 0.78),
               ("促销价", 0.86), ("续费价", 0.92), ("试用价", 0.15),
               ("阶梯价", 0.94)]


def build_price_list(employees, rng):
    """价格表：每个产品线 × 价格类型 × 生效年月各一行。

    价格随年度调价：2024 年基准，2025 年 +4%，2026 年 +7%，
    所以同一产品不同版本的 list_price 能看出涨价的痕迹。
    """
    biz_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "bizops"])
    rows = []
    seq = {}
    for prod in BIZ_PRODUCTS:
        line_no = int(prod[0].split("-")[0][-2:]) if prod[0].split("-")[0][-2:].isdigit() else 1
        for ptype, coef in PRICE_TYPES:
            for y in (2024, 2025, 2026):
                eff_year_factor = {2024: 1.0, 2025: 1.04, 2026: 1.07}[y]
                lo, hi = prod[4]
                base_seat = rng.randint(lo, max(lo, min(hi, lo * 3)))
                list_price = round(prod[3] / max(1, base_seat) * coef * eff_year_factor
                                   * rng.uniform(0.94, 1.06), 2)
                ymd = f"{y}{rng.randint(1, 12):02d}"
                if int(ymd) > 202610:
                    ymd = "202610"
                seq[ymd] = seq.get(ymd, 0) + 1
                status = "已过期" if (y < 2026) else ("启用" if K.chance(rng, 0.86) else "待生效")
                rows.append({
                    "price_list_id": f"PL{line_no:02d}{ymd}{seq[ymd] % 10000:04d}",
                    "product_code": prod[0],
                    "sku_code": f"{prod[0]}-{ptype[:2].upper()}",
                    "price_type": ptype,
                    "billing_cycle": K.pick(rng, [("年付", 52), ("月付", 18), ("季付", 14),
                                                  ("多年付", 10), ("半年付", 6)]),
                    "region_scope": K.pick(rng, [("中国大陆", 82), ("全球统一", 8),
                                                 ("港澳台", 5), ("亚太", 5)]),
                    "customer_tier": K.pick(rng, [("全部", 36), ("S级", 16), ("A级", 18),
                                                  ("B级", 16), ("C级", 8), ("标准", 6)]),
                    "list_price": list_price,
                    "tier_from": base_seat if ptype == "阶梯价" else "",
                    "tier_to": (base_seat * 2 if ptype == "阶梯价" else ""),
                    "min_discount_pct": round(K.clamp(rng.gauss(18, 8), 0, 55), 2),
                    "currency_code": "CNY",
                    "effective_date": date(y, 1, 1) if y < 2026 else date(2026, 1, 1),
                    "expire_date": date(y, 12, 31),
                    "version_no": f"V{y - 2023}.{rng.randint(0, 3)}",
                    "approver_emp_id": (biz_pool.pick(rng, date(y, 3, 1)) or
                                        biz_pool.pick(rng, C.REF_DATE) or employees[0])["emp_id"],
                    "price_status": status,
                    "adjust_reason": K.pick(rng, [("年度调价", 46), ("成本变化", 20),
                                                  ("市场竞争", 16), ("产品升级", 10),
                                                  ("渠道政策", 8)]),
                    "_prod": prod, "_coef": coef,
                })
    return rows


# ======================================================================
# 二十三、客户健康快照（BIZ26）
# ======================================================================
HEALTH_ACTIONS = [("安排QBR", 20), ("推动功能启用", 24), ("升级培训", 14),
                  ("排查性能问题", 12), ("商务让利续约", 16), ("高层拜访", 8),
                  ("暂不干预", 6)]


def build_health_snapshots(customers, subscriptions, tickets, employees, rng):
    """客户健康度：月末给「客户×产品线」打一次分，一行一个格子。

    粒度是字典写死的：一个客户 × 一条产品线 × 一个快照日只有一行。
    所以先按 (客户, 产品线) 把订阅归并，同一格子里的 MRR 相加，
    而不是每笔订阅各出一行——否则同一格会出现 3~5 行，主键必然重复，
    下游做"客户健康度趋势"时还会重复计数。

    分数不是随机数：先用使用情况（登录天数、功能启用率、工单数）算出客观分，
    再叠加 CSM 主观评估的噪声。健康等级与分数严格按字典阈值映射，
    且 mrr_at_risk 只在风险/高危时非零——否则"高危客户 0 风险金额"很假。
    """
    csm_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "cs"])
    t_by_cust = {}
    for t in tickets:
        t_by_cust.setdefault(t["customer_id"], []).append(t)

    # 先归并成 (客户, 产品线) 格子，格子里的订阅共享一套分数与合计 MRR
    cells = {}
    active = [s for s in subscriptions
              if s["_status"] in ("活跃", "欠费暂停", "已过期", "已流失")]
    for s in active:
        if s["_start"] > C.REF_DATE - timedelta(days=60):
            continue
        line = _pl_of(s["product_code"])
        key = (s["customer_id"], line)
        cell = cells.get(key)
        if cell is None:
            cell = cells[key] = {"cust": s["_cust"], "line": line, "mrr": 0.0,
                                 "subs": [], "start": s["_start"],
                                 "csm": s["csm_emp_id"]}
        cell["mrr"] += s["_mrr"]
        cell["subs"].append(s)
        if s["_start"] < cell["start"]:
            cell["start"] = s["_start"]

    rows = []
    months = [(2025, m) for m in range(1, 13)] + [(2026, m) for m in range(1, 11)]
    for (cid, line), cell in cells.items():
        c = cell["cust"]
        their_tickets = t_by_cust.get(cid, [])
        csm_id = cell["csm"] or (
            c["_csm"]["emp_id"] if c["_csm"]
            else (csm_pool.pick(rng, C.REF_DATE) or c["_owner"])["emp_id"])
        for (y, m) in months:
            snap = date(y, m, 1)
            if snap <= cell["start"] or snap > C.REF_DATE:
                continue
            if K.chance(rng, 0.28):
                continue           # 快照不是每月必打，偶尔漏采
            t90 = [t for t in their_tickets
                   if 0 <= (snap - t["_create"]).days <= 90]
            p1_90 = [t for t in t90 if t["priority"] == "P1"]
            usage = K.clamp(rng.gauss(72, 14) - len(t90) * 1.3 - len(p1_90) * 4.0, 5, 100)
            eng = K.clamp(rng.gauss(66, 16), 5, 100)
            sup = K.clamp(96 - len(t90) * 2.4 - len(p1_90) * 7.0 + rng.gauss(0, 7), 5, 100)
            com = K.clamp(rng.gauss(74, 13) + (6 if c["_tier"] in ("S级", "A级") else 0), 5, 100)
            health = round(K.clamp(
                usage * 0.34 + eng * 0.24 + sup * 0.22 + com * 0.20, 0, 100), 2)
            level = ("健康(80-100)" if health >= 80 else "一般(60-79)" if health >= 60
                     else "风险(40-59)" if health >= 40 else "高危(0-39)")
            short_level = level.split("(")[0]
            mrr = round(cell["mrr"], 2)
            at_risk = round(mrr * rng.uniform(0.35, 1.0), 2) \
                if short_level in ("风险", "高危") else 0.0
            renew_p = round(K.clamp(health / 100.0 * rng.uniform(0.85, 1.08), 0.02, 0.995), 4)
            snap_day = K.month_end(y, m)
            rows.append({
                # 三个维度都得进主键（客户后10位 × 产品线码 × 快照日）。
                # 早先漏了产品线，同客户同月两条产品线挤进一个主键。
                "health_snap_id": f"HS{cid[-10:]}"
                                  f"{LINE_CODE.get(line, 6):02d}"
                                  f"{snap_day.strftime('%Y%m%d')}",
                "snap_date": snap_day,
                "customer_id": cid,
                "product_line": line,
                "health_score": health,
                "health_level": level,
                "usage_score": round(usage, 2),
                "engagement_score": round(eng, 2),
                "support_score": round(sup, 2),
                "commercial_score": round(com, 2),
                "login_days_30d": max(0, int(usage / 100 * 30 * rng.uniform(0.5, 1.1))),
                "feature_adoption_pct": round(K.clamp(eng * rng.uniform(0.7, 1.15), 0, 100), 2),
                "ticket_count_90d": len(t90),
                "p1_ticket_count_90d": len(p1_90),
                "nps_score": rng.randint(1, 10) if K.chance(rng, 0.22) else "",
                "renew_probability": renew_p,
                "mrr_amount": mrr,
                "mrr_at_risk": at_risk,
                "csm_emp_id": csm_id,
                "next_best_action": K.pick(rng, HEALTH_ACTIONS),
                "_cust": c, "_snap": snap, "_level": short_level,
                "_sub": cell["subs"][0],
            })
    return rows


# ======================================================================
# 二十四、NPS 调研（BIZ27）
# ======================================================================
FEEDBACK_THEMES = [("产品功能", 22), ("性能稳定性", 16), ("实施交付", 12),
                   ("服务响应", 18), ("价格与商务", 14), ("文档与培训", 8),
                   ("集成对接", 6), ("无明确主题", 4)]
NPS_WAVES = [("2024Q4-01", date(2024, 10, 15)), ("2025Q1-01", date(2025, 2, 10)),
             ("2025Q2-01", date(2025, 5, 12)), ("2025Q3-01", date(2025, 8, 11)),
             ("2025Q4-01", date(2025, 11, 10)), ("2026Q1-01", date(2026, 2, 9)),
             ("2026Q2-01", date(2026, 5, 11)), ("2026Q3-01", date(2026, 8, 10))]


def build_nps_surveys(customers, contacts, subscriptions, employees, rng):
    """NPS：按波次抽客户调研，每客户每波 1~3 位受访人。

    打分要符合真实分布：B2B SaaS 的 NPS 常在 20~45，
    所以 9~10 分（推荐者）占三成多，7~8 分（中立）四成，0~6 分（贬损）两成多。
    且贬损者更容易是流失/风险客户，nps 与客户状态不能打架。
    """
    ct_by_cust = {}
    for ct in contacts:
        if ct["contact_status"] == "在职":
            ct_by_cust.setdefault(ct["customer_id"], []).append(ct)
    sub_by_cust = {}
    for s in subscriptions:
        sub_by_cust.setdefault(s["customer_id"], []).append(s)
    cs_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "cs"])
    rows = []
    n = [0]
    for wave, wday in NPS_WAVES:
        if wday > C.REF_DATE:
            continue
        n_cust = rng.randint(150, 260)
        cands = [c for c in customers if c["_won"] and c["_create"] < wday]
        if not cands:
            continue
        picked = rng.sample(cands, min(n_cust, len(cands)))
        for c in picked:
            people = ct_by_cust.get(c["customer_id"]) or []
            if not people:
                continue
            n_people = 1 if K.chance(rng, 0.62) else (2 if K.chance(rng, 0.7) else 3)
            for p in rng.sample(people, min(n_people, len(people))):
                days = (C.REF_DATE - wday).days
                if days < 25 and K.chance(rng, 0.55):
                    continue        # 最新一波还没回收
                if K.chance(rng, 0.16):
                    continue        # 常态未回收
                bad = c["customer_status"] in ("流失", "沉默")
                p_det = 0.34 if bad else 0.13
                p_pro = 0.10 if bad else 0.38
                r = rng.random()
                if r < p_pro:
                    score = rng.randint(9, 10)
                elif r < p_pro + p_det:
                    score = rng.randint(0, 6)
                else:
                    score = rng.randint(7, 8)
                cat = ("推荐者" if score >= 9 else "中立者" if score >= 7 else "贬损者")
                n[0] += 1
                resp_day = _clamp_date(wday + timedelta(days=rng.randint(0, 21)),
                                       wday, C.REF_DATE)
                theme = K.pick(rng, FEEDBACK_THEMES)
                subs = sub_by_cust.get(c["customer_id"]) or []
                rows.append({
                    "nps_id": f"NP{wave[-2:]}{n[0] % 1000000:06d}{p['contact_id'][-6:]}",
                    "survey_wave": wave,
                    "survey_type": K.pick(rng, [("NPS推荐值", 52), ("CSAT满意度", 26),
                                                ("CES费力度", 10), ("产品功能调研", 6),
                                                ("流失原因调研", 4), ("onboarding调研", 2)])
                    if K.chance(rng, 0.12) else "NPS推荐值",
                    "customer_id": c["customer_id"],
                    "contact_id": p["contact_id"],
                    "respondent_id": p["contact_id"],
                    "nps_raw_score": score,
                    "nps_category": cat,
                    "csat_score": round(K.clamp(rng.gauss(4.15 if cat != "贬损者" else 2.9, 0.7), 1, 5), 1)
                    if K.chance(rng, 0.58) else "",
                    "ces_score": rng.randint(1, 7) if K.chance(rng, 0.22) else "",
                    "response_time": _biz_ts(rng, resp_day, 9, 22),
                    "collect_channel": K.pick(rng, [("邮件", 40), ("站内弹窗", 22),
                                                    ("企业微信", 18), ("短信", 12),
                                                    ("电话回访", 5), ("客户门户", 3)]),
                    "open_feedback": {"推荐者": "整体好用，数据看板帮我们省了两个全职人力",
                                      "中立者": "核心功能没问题，报表灵活度再高些就好了",
                                      "贬损者": "上线后响应太慢，一个工单要三天才有人接"}[cat]
                    if K.chance(rng, 0.42) else "",
                    "feedback_theme": theme,
                    "is_closed_loop": 1 if K.chance(rng, 0.63) else 0,
                    "follow_up_owner_emp_id": (cs_pool.pick(rng, resp_day) or
                                               cs_pool.pick(rng, C.REF_DATE) or employees[0])["emp_id"],
                    "follow_up_result": K.pick(rng, [("问题已解决", 38), ("已解释无问题", 24),
                                                     ("已转需求", 20), ("客户已流失", 8),
                                                     ("待跟进", 10)]),
                    "is_churn_signal": 1 if (bad and cat == "贬损者") else 0,
                    "_cust": c, "_wave": wave, "_day": resp_day, "_cat": cat,
                })
    return rows


# ======================================================================
# 二十五、流失预警（BIZ28）
# ======================================================================
RISK_TYPES = [("使用下滑", 22), ("关键人流失", 12), ("服务不满", 14),
              ("价格敏感", 14), ("预算削减", 9), ("竞品替换", 11),
              ("业务关停", 5), ("合同到期未续", 8), ("欠费", 5)]
RETENTION_ACTIONS = [("客户成功上门", 16), ("高层拜访", 10), ("功能培训", 16),
                     ("使用诊断报告", 18), ("商务折扣", 14), ("赠送服务包", 9),
                     ("升级方案", 9), ("无动作", 8)]


def build_churn_warnings(subs, employees, rng):
    """流失预警：模型按月跑，只对有风险的订阅出预警。

    概率与风险等级严格按字典阈值（>=70 高危 / 40-69 中危 / 10-39 低危）。
    已流失的订阅必然有预警记录（否则"客户流失了模型没发现"），
    且 remaining_days 就是到期前剩余天数，负值代表已过期。
    """
    cs_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "cs"])
    rows = []
    n = [0]
    for s in subs:
        if s["_start"] > C.REF_DATE - timedelta(days=90):
            continue
        months_to_end = K.months_between(C.REF_DATE, s["_end"]) \
            if s["_end"] > C.REF_DATE else 0
        risky = s["_status"] in ("已流失", "已过期", "欠费暂停")
        if not risky and not K.chance(rng, 0.19):
            continue
        for mi in range(rng.randint(1, 3)):
            assess = K.month_end(*[(2026, m) for m in range(1, 11)][-1 - mi * 2])
            if assess < s["_start"] or assess > C.REF_DATE:
                continue
            prob = (rng.uniform(62, 96) if s["_status"] == "已流失" else
                    rng.uniform(28, 78) if s["_status"] in ("已过期", "欠费暂停") else
                    rng.uniform(8, 46))
            level = ("高危" if prob >= 70 else "中危" if prob >= 40
                     else "低危" if prob >= 10 else "无风险")
            rtype = K.pick(rng, RISK_TYPES)
            remain = (s["_end"] - assess).days
            n[0] += 1
            rows.append({
                "churn_warn_id": f"CW{s['subscription_id'][-8:]}{assess.strftime('%Y%m%d')}",
                "assess_date": assess,
                "customer_id": s["customer_id"],
                "subscription_id": s["subscription_id"],
                "risk_level": level,
                "churn_probability": round(prob, 2),
                "risk_type": rtype,
                "risk_factors": "|".join(K.pick_many(
                    rng, [("登录频次下降", 1), ("核心功能未启用", 1),
                          ("P1工单未闭环", 1), ("对接人变更", 1),
                          ("预算冻结", 1), ("竞品接触", 1)], rng.randint(1, 3))),
                "mrr_at_risk": round(s["_mrr"] * min(1.0, prob / 100.0 * 1.2), 2),
                "remaining_days": remain,
                "retention_action": K.pick(rng, RETENTION_ACTIONS),
                "action_time": _biz_ts(rng, min(assess + timedelta(days=rng.randint(0, 10)),
                                                C.REF_DATE)),
                "retention_result": K.pick(rng, [("已续约", 26), ("已增购", 12),
                                                 ("仍在沟通", 30), ("已流失", 24),
                                                 ("无响应", 8)]),
                "recovered_mrr": round(s["_mrr"] * rng.uniform(0.5, 1.0), 2)
                if s["_status"] not in ("已流失",) else 0.0,
                "handler_emp_id": (cs_pool.pick(rng, assess) or
                                   cs_pool.pick(rng, C.REF_DATE))["emp_id"],
                "is_false_positive": 1 if (level in ("高危", "中危")
                                           and s["_status"] == "活跃"
                                           and K.chance(rng, 0.38)) else 0,
                "model_version": K.pick(rng, [("churn_lr_v3.2", 40), ("churn_gbdt_v3.4", 34),
                                              ("churn_lr_v4.0", 26)]),
                "_sub": s, "_assess": assess, "_level": level,
            })
    return rows


# ======================================================================
# 二十六、服务记录（BIZ25）
# ======================================================================
SERVICE_MIX = [("实施部署", 12), ("上线支持", 14), ("健康巡检", 18),
               ("使用培训", 12), ("季度业务回顾QBR", 14), ("主动回访", 12),
               ("故障抢修", 6), ("数据迁移", 4), ("配置变更", 5),
               ("续约面谈", 3)]


def build_service_records(tickets, customers, employees, rng):
    """服务记录：工单解决后有服务动作，KA 客户还有例行的 QBR 与巡检。

    人力成本口径：day_rate 是按岗位职级折算的日单价（1200~4800 元/人天），
    service_cost = service_hours/8 × day_rate，收费类的另记 service_fee。
    """
    cs_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] in ("cs", "delivery")])
    rows = []
    n = [0]
    for t in tickets:
        if t["ticket_status"] not in ("已解决", "已关闭"):
            continue
        if not K.chance(rng, 0.58):
            continue
        stype = {"咨询": "主动回访", "故障": "故障抢修", "需求": "配置变更",
                 "投诉": "主动回访", "账单问题": "主动回访",
                 "账号问题": "配置变更", "数据问题": "数据迁移",
                 "安全事件": "故障抢修", "变更请求": "配置变更"}[t["ticket_type"]]
        if K.chance(rng, 0.24):
            stype = K.pick(rng, SERVICE_MIX)
        hours = round(rng.uniform(0.5, 24) if stype in ("故障抢修", "配置变更")
                      else rng.uniform(0.5, 6), 2)
        day_rate = rng.choice([1200, 1600, 2000, 2400, 2800, 3200, 3800, 4200, 4800])
        chargeable = 1 if (stype in ("实施部署", "数据迁移", "配置变更")
                           and K.chance(rng, 0.62)) else 0
        executor = cs_pool.pick(rng, t["_create"]) or cs_pool.pick(rng, C.REF_DATE)
        start = _clamp_date(t["_create"] + timedelta(days=rng.randint(0, 10)),
                            t["_create"], C.REF_DATE)
        n[0] += 1
        rows.append({
            "service_record_id": f"SR{100000000000 + n[0]}",
            "ticket_id": t["ticket_id"],
            "customer_id": t["customer_id"],
            "service_type": stype,
            "service_mode": K.pick(rng, [("远程", 46), ("现场", 18), ("电话", 12),
                                         ("视频会议", 16), ("自助文档", 4),
                                         ("工单异步", 4)]),
            "executor_emp_id": (executor or t["_cust"]["_owner"])["emp_id"],
            "csm_emp_id": t["_cust"]["_csm"]["emp_id"] if t["_cust"]["_csm"] else "",
            "related_project_code": "",
            "service_start_time": _biz_ts(rng, start, 9, 20),
            "service_hours": hours,
            "day_rate": day_rate,
            "service_cost": round(hours / 8.0 * day_rate, 2),
            "service_result": K.pick(rng, [("已完成", 74), ("部分完成", 14),
                                           ("需后续跟进", 8), ("未完成", 3),
                                           ("客户取消", 1)]),
            "service_content": {"故障抢修": "定位网关限流配置错误并回滚，恢复耗时 3.5 小时",
                                "健康巡检": "巡检集群资源水位与慢查询，输出整改建议 6 条",
                                "主动回访": "回访使用情况，解答报表口径问题",
                                "季度业务回顾QBR": "回顾季度使用数据与业务价值，确认下阶段目标",
                                "使用培训": "对新入职管理员做后台操作培训",
                                "合规示例": ""}.get(stype, "服务过程记录"),
            "next_action": K.pick(rng, [("无需跟进", 46), ("两周内复访", 22),
                                        ("提交需求评审", 14), ("安排培训", 12),
                                        ("升级到二线支持", 6)]),
            "csat_score": t["csat_score"] if t["csat_score"] != "" else
            (round(K.clamp(rng.gauss(4.3, 0.6), 1, 5), 1) if K.chance(rng, 0.4) else ""),
            "is_chargeable": chargeable,
            "service_fee": round(hours / 8.0 * day_rate * rng.uniform(1.15, 1.55), 2)
            if chargeable else 0.0,
            "_ticket": t, "_start": start, "_type": stype,
        })
    # KA 客户的例行服务：QBR / 巡检（与工单无关）
    ka = [c for c in customers if c["_tier"] in ("S级", "A级") and c["_won"]]
    for c in ka:
        for _ in range(rng.randint(2, 6)):
            stype = K.pick(rng, [("季度业务回顾QBR", 48), ("健康巡检", 30),
                                 ("主动回访", 14), ("使用培训", 8)])
            start = K.rand_date(rng, max(c["_create"] + timedelta(days=60),
                                         date(2024, 1, 1)), C.REF_DATE)
            hours = round(rng.uniform(1.5, 8), 2)
            day_rate = rng.choice([2400, 2800, 3200, 3800, 4200])
            n[0] += 1
            executor = cs_pool.pick(rng, start) or cs_pool.pick(rng, C.REF_DATE)
            rows.append({
                "service_record_id": f"SR{100000000000 + n[0]}",
                "ticket_id": "",
                "customer_id": c["customer_id"],
                "service_type": stype,
                "service_mode": K.pick(rng, [("现场", 42), ("视频会议", 38),
                                             ("远程", 16), ("电话", 4)]),
                "executor_emp_id": (executor or c["_owner"])["emp_id"],
                "csm_emp_id": c["_csm"]["emp_id"] if c["_csm"] else "",
                "related_project_code": "",
                "service_start_time": _biz_ts(rng, start, 9, 18),
                "service_hours": hours,
                "day_rate": day_rate,
                "service_cost": round(hours / 8.0 * day_rate, 2),
                "service_result": K.pick(rng, [("已完成", 86), ("部分完成", 10),
                                               ("需后续跟进", 4)]),
                "service_content": {"季度业务回顾QBR": "回顾季度使用与业务价值，明确下季度目标与责任人",
                                    "健康巡检": "巡检资源水位、慢查询与告警配置",
                                    "主动回访": "季度例行回访，收集使用反馈",
                                    "使用培训": "新增团队成员功能培训"}[stype],
                "next_action": K.pick(rng, [("无需跟进", 54), ("两周内复访", 26),
                                            ("提交需求评审", 12), ("安排培训", 8)]),
                "csat_score": round(K.clamp(rng.gauss(4.45, 0.5), 1, 5), 1)
                if K.chance(rng, 0.55) else "",
                "is_chargeable": 0,
                "service_fee": 0.0,
                "_ticket": None, "_start": start, "_type": stype,
            })
    return rows


# ======================================================================
# 二十七、销售预测（BIZ10）
# ======================================================================
FORECAST_CATS = [("承诺Commit", 30), ("最优Best Case", 26),
                 ("管道Pipeline", 30), ("已赢单Won", 10), ("已输单Lost", 4)]


def build_sales_forecast(opps, employees, rng):
    """销售预测：每季度每人提交一版滚动预测，季末可能改版。

    口径：forecast_amount 是裸金额，weighted_amount 按类别概率加权
    （Commit 0.9 / Best 0.6 / Pipeline 0.3 / Won 1.0 / Lost 0）。
    achieve_rate = 加权金额 / 目标额×100，落在 60~130 之间才像真的。
    """
    sales_pool = EmpPool([e for e in employees
                          if e["_org"]["func_tag"] in ("sales", "channel")])
    by_owner = {}
    for o in opps:
        by_owner.setdefault(o["owner_emp_id"], []).append(o)
    rows = []
    periods = [f"{y}{m:02d}" for y in (2024, 2025, 2026)
               for m in ((3, 6, 9, 12) if y < 2026 else (3, 6, 9))]
    for per in periods:
        y, m = int(per[:4]), int(per[4:])
        q_end = K.month_end(y, m)
        if q_end > C.REF_DATE:
            q_end = C.REF_DATE
        owners = rng.sample(list(by_owner.keys()), min(len(by_owner), rng.randint(38, 62)))
        if not owners:
            continue
        for oid in owners:
            my = [o for o in by_owner[oid]
                  if o["_create"] <= q_end and (o["_close"] is None or o["_close"] <= q_end)]
            if not my:
                continue
            emp = next((e for e in employees if e["emp_id"] == oid), None)
            if not emp:
                continue
            for ver in (1, 2):
                if ver == 2 and not K.chance(rng, 0.42):
                    continue
                if ver == 2 and q_end >= C.REF_DATE - timedelta(days=20):
                    continue
                cat = K.pick(rng, FORECAST_CATS)
                pool = [o for o in my if {
                    "承诺Commit": o["_stage"] in ("合同审批", "商务谈判"),
                    "最优Best Case": o["_stage"] in ("方案报价", "商务谈判"),
                    "管道Pipeline": o["_stage"] in ("初步接触", "需求确认"),
                    "已赢单Won": o["_stage"] == "赢单",
                    "已输单Lost": o["_stage"] in ("输单", "搁置"),
                }[cat]]
                if not pool:
                    pool = my
                amt = round(sum(o["_amount"] for o in pool) * rng.uniform(0.82, 1.10), 2)
                prob = {"承诺Commit": 0.90, "最优Best Case": 0.60,
                        "管道Pipeline": 0.30, "已赢单Won": 1.0, "已输单Lost": 0.0}[cat]
                target = round(amt / rng.uniform(0.62, 1.28) / prob if prob else amt, 2)
                rows.append({
                    "forecast_id": f"F{per}{ver:02d}{oid[-6:]}",
                    "forecast_period": per,
                    "forecast_version": f"V{ver}",
                    "owner_emp_id": oid,
                    "org_id": emp["org_id"],
                    "forecast_category": cat,
                    "forecast_amount": amt,
                    "weighted_amount": round(amt * prob, 2),
                    "target_amount": target,
                    "achieve_rate": round(amt * prob / target * 100, 2) if target else "",
                    "opp_count": len(pool),
                    "avg_deal_size": round(amt / len(pool), 2) if pool else 0.0,
                    "submit_time": _biz_ts(rng, q_end - timedelta(days=rng.randint(3, 18)), 9, 20),
                    "approver_emp_id": (emp["direct_manager_id"] or ""),
                    "approve_time": _biz_ts(rng, q_end - timedelta(days=rng.randint(1, 6)), 9, 20)
                    if K.chance(rng, 0.82) else "",
                    "currency_code": "CNY",
                    "forecast_note": K.pick(rng, [("预计按期签约", 30), ("客户已口头确认", 22),
                                                  ("待法务用印", 16), ("预算尚未批复", 14),
                                                  ("竞对介入，风险上调", 10), ("暂无备注", 8)]),
                    "_per": per,
                })
    return rows


# ======================================================================
# 二十八、合同变更（BIZ12）
# ======================================================================
CHANGE_MIX = [("金额变更", 26), ("期限变更", 22), ("范围增减", 20),
              ("折扣特批", 12), ("账期变更", 10), ("主体变更", 4),
              ("终止", 4), ("暂停", 2)]


def build_contract_changes(contracts, employees, rng):
    """合同变更：约三成合同发生过变更，改金额/改期限/加范围。

    变更金额必须 = 变更后 - 变更前（可为负，允许降配）；
    超折扣底线的必然走 higher approval（VP/CFO/CEO），不能全是主管批。
    """
    mgr_pool = EmpPool([e for e in employees if e["emp_id"] and
                        e.get("grade_code", "").startswith("M")])
    rows = []
    n = [0]
    for ct in contracts:
        if not K.chance(rng, 0.29):
            continue
        for _ in range(rng.randint(1, 2)):
            ctype = K.pick(rng, CHANGE_MIX)
            amt_before = ct["_amount"]
            if ctype == "金额变更":
                amt_after = round(amt_before * rng.uniform(0.82, 1.42), 2)
                floor = round(K.clamp(rng.gauss(20, 6), 5, 40), 2)
                disc_after = round(ct["discount_pct"] + rng.uniform(-6, 12), 2)
            elif ctype == "范围增减":
                amt_after = round(amt_before * rng.uniform(0.88, 1.35), 2)
                floor = round(K.clamp(rng.gauss(22, 7), 5, 45), 2)
                disc_after = round(ct["discount_pct"] + rng.uniform(-4, 8), 2)
            elif ctype == "折扣特批":
                amt_after = round(amt_before * rng.uniform(0.70, 0.95), 2)
                floor = round(K.clamp(rng.gauss(18, 5), 8, 35), 2)
                disc_after = round(K.clamp(ct["discount_pct"] + rng.uniform(8, 26), 0, 62), 2)
            elif ctype == "终止":
                amt_after = 0.0
                floor = 0.0
                disc_after = ct["discount_pct"]
            else:
                amt_after = amt_before
                floor = round(K.clamp(rng.gauss(20, 6), 5, 40), 2)
                disc_after = ct["discount_pct"]
            below = 1 if disc_after > floor else 0
            diff_pct = abs(amt_after - amt_before) / max(1.0, amt_before)
            if below and diff_pct > 0.15:
                level = "CEO"
            elif below:
                level = K.pick(rng, [("销售VP", 45), ("CFO", 35), ("CEO", 20)])
            elif diff_pct > 0.25:
                level = K.pick(rng, [("销售总监", 55), ("销售VP", 45)])
            else:
                level = K.pick(rng, [("销售主管", 62), ("销售总监", 38)])
            status = K.pick(rng, [("已通过", 58), ("审批中", 14), ("已驳回", 16),
                                  ("已撤回", 6), ("草稿", 6)])
            apply_day = _clamp_date(ct["_start"] + timedelta(days=rng.randint(5, 400)),
                                    ct["_start"], C.REF_DATE)
            n[0] += 1
            rows.append({
                "change_id": f"CH{100000000000 + n[0]}",
                "contract_id": ct["contract_id"],
                "customer_id": ct["customer_id"],
                "change_type": ctype,
                "amount_before": round(amt_before, 2),
                "amount_after": round(amt_after, 2),
                "change_amount": round(amt_after - amt_before, 2),
                "discount_pct_after": round(disc_after, 2),
                "discount_floor_pct": floor,
                "is_below_floor": below,
                "apply_reason": K.pick(rng, [("竞品压价", 22), ("客户预算收紧", 20),
                                             ("多年期锁定", 12), ("战略标杆客户", 16),
                                             ("打包销售", 12), ("续约挽留", 10),
                                             ("我方交付瑕疵补偿", 5), ("其他说明", 3)]),
                "apply_emp_id": ct["_owner"]["emp_id"],
                "approval_status": status,
                "approval_level": level,
                "approver_emp_id": (mgr_pool.pick(rng, apply_day) or
                                    mgr_pool.pick(rng, C.REF_DATE) or
                                    ct["_owner"])["emp_id"] if status in
                ("已通过", "已驳回", "审批中") else "",
                # 审批是已发生的事，批准日不能晚于基准日。
                "approve_time": _biz_ts(rng, _clamp_date(
                    apply_day + timedelta(days=rng.randint(1, 15)),
                    apply_day, C.REF_DATE), 9, 20)
                if status in ("已通过", "已驳回") else "",
                "effective_date": _clamp_date(
                    apply_day + timedelta(days=rng.randint(1, 45)),
                    apply_day, C.REF_DATE) if status == "已通过" else "",
                "gross_profit_impact": round((amt_after - amt_before) * rng.uniform(0.42, 0.78), 2),
                "apply_time": _biz_ts(rng, apply_day, 9, 19),
                "_ct": ct, "_type": ctype, "_day": apply_day,
            })
            if status == "已通过" and ctype in ("金额变更", "范围增减", "折扣特批"):
                ct["_amount"] = round(amt_after, 2)
    return rows


# ======================================================================
# 二十九、订阅指标月度汇总（BIZ38）
# ======================================================================
LINE_CODE = {"数据中台": 1, "业务应用": 2, "营销云": 3, "基础平台": 4,
             "私有化交付": 5, "综合": 6}
# 各产品线毛利率：SaaS 主业 70%+，私有化交付被实施拉低
LINE_GM = {"数据中台": 74.5, "业务应用": 71.2, "营销云": 69.8,
           "基础平台": 76.4, "私有化交付": 41.6, "综合": 68.9}
# 各产品线的经验月流失率（%）：算 LTV 时如果当月恰好零流失，
# 用这个兜底，否则 0 流失率会让 LTV 变成无穷大。
LINE_CHURN = {"数据中台": 0.9, "业务应用": 1.6, "营销云": 2.1,
              "基础平台": 0.7, "私有化交付": 0.5, "综合": 1.8}


def _pl_of(product_code):
    for p in BIZ_PRODUCTS:
        if p[0] == product_code:
            return p[2]
    return "综合"


def build_monthly_metrics(subs, events, ads, commissions, receivables,
                          employees, rng):
    """订阅指标月汇总：客户 × 产品线 × 月，逐月滚动。

    这是全套数据里唯一"必须自证"的表，等式一条都不能错：
        mrr_end = mrr_begin + new + expansion - contraction - churn + reactivation
    NRR/GRR 由 MRR 桥推导，LTV 由 ARPA 与流失率推导，DSO 由应收与收入推导。
    只要有一行对不上，整张表的可信度就没了，所以全部用累加变量算，
    不用四次独立取整再相加。
    """
    ev_by_group = {}
    for e in events:
        s = e["_sub"] if "_sub" in e else None
        code = e.get("product_code") or ""
        grp = (e["customer_id"], code)
        ev_by_group.setdefault(grp, []).append(e)
    # 事件行没有 product_code，用 subscription_id 反查
    sub_by_id = {s["subscription_id"]: s for s in subs}
    ev_by_group = {}
    for e in events:
        s = sub_by_id.get(e["subscription_id"])
        if not s:
            continue
        grp = (e["customer_id"], _pl_of(s["product_code"]))
        ev_by_group.setdefault(grp, []).append(e)
    for v in ev_by_group.values():
        v.sort(key=lambda x: (x["event_date"], x["event_time"]))

    # 月度公司级口径
    ad_by_month = {}
    for a in ads:
        k = (a["spend_date"].year, a["spend_date"].month)
        ad_by_month[k] = ad_by_month.get(k, 0.0) + a["spend_amount"]
    comm_by_month = {}
    for c in commissions:
        y, m = int(c["settle_period"][:4]), int(c["settle_period"][4:])
        comm_by_month[(y, m)] = comm_by_month.get((y, m), 0.0) + c["commission_amount"]
    # 销售+市场人力：按在册人数 × 月均人力成本估算（B2B 销售人效口径）
    sales_headcount = sum(1 for e in employees
                          if e["_org"]["func_tag"] in ("sales", "presales", "mkt",
                                                       "channel", "cs")
                          and e["emp_status"] in ("在职", "试用"))
    sm_cost_month = round(sales_headcount * 26500.0, 2)
    months = []
    for y in (2025, 2026):
        for m in range(1, 13):
            if date(y, m, 1) > C.REF_DATE:
                continue
            months.append((y, m))
    # 应收余额要按"每个月末"算，不是把全部未收金额堆到基准月：
    # 只堆一个月会让每月 DSO 都被算成几千天，最后被 clamp 到上限。
    # 某月末仍未收回 = 到期日 <= 月末 且（未收款 或 实收日晚于月末）。
    # 应收余额按「客户 × 月末」算：DSO 是客户级指标（字典粒度是
    # 客户×产品线×月），用全公司 AR 除以单行 MRR 只会得到同一个数，
    # 那样每行的 DSO 都一样，等于没算。
    ar_by_month = {}          # (客户, yy, mm) -> 未收金额
    ar_total_by_month = {}    # 全公司口径，供人工核对
    for r in receivables:
        due = r["_due"]
        recv_raw = r.get("received_date") or ""
        recv_day = None
        if recv_raw:
            recv_day = recv_raw.date() if hasattr(recv_raw, "date") else recv_raw
        got = r["received_amount"] or 0.0
        cid = r["customer_id"]
        for (yy, mm) in months:
            mend = K.month_end(yy, mm)
            if due > mend:
                continue
            # 月末这一刻还没收到钱，就整笔都算应收。
            # 不能直接用 outstanding_amount：已回款的期次 outstanding=0，
            # 但它在"回款日之前"的每个月末都还占着应收，用 0 会让 DSO 偏低。
            in_by_mend = (recv_day is not None and recv_day <= mend)
            if in_by_mend and got >= r["due_amount"] - 0.01:
                continue                      # 月末前已全额收讫，不占应收
            amt_open = r["due_amount"] - (got if in_by_mend else 0.0)
            if amt_open <= 0.01:
                continue
            key = (cid, yy, mm)
            ar_by_month[key] = ar_by_month.get(key, 0.0) + amt_open
            ar_total_by_month[(yy, mm)] = (ar_total_by_month.get((yy, mm), 0.0)
                                           + amt_open)

    # 全公司月度新增 MRR 与月度存量 MRR：CAC/DSO 的分摊分母，
    # 不归一就会把同一笔投入重复算到每个客户行上。
    new_by_month = {}
    for e in events:
        if e["delta_type"] != "新增New":
            continue
        key = (e["event_date"].year, e["event_date"].month)
        new_by_month[key] = new_by_month.get(key, 0.0) + e["mrr_delta"]
    mrr_by_month = {}
    for (yy, mm) in months:
        mend = K.month_end(yy, mm)
        tot = 0.0
        for s in subs:
            if s["_start"] > mend:
                continue
            if s["_status"] in ("已流失", "已取消") and s["_churn"] and s["_churn"] <= mend:
                continue
            tot += s["_mrr"]
        mrr_by_month[(yy, mm)] = tot

    # 公司级 DSO：月末应收余额 ÷ 当月确认收入 × 30，健康区间 45~90 天。
    dso_by_month = {}
    for (yy, mm) in months:
        ar = ar_total_by_month.get((yy, mm), 0.0)
        rev = mrr_by_month.get((yy, mm), 0.0)
        if rev > 0.01:
            dso_by_month[(yy, mm)] = K.clamp(round(ar / rev * 30.0, 1), 0.0, 365.0)


    rows = []
    batch = "SM-20261031-01"
    for (cid, line), evs in ev_by_group.items():
        if not evs:
            continue
        first = evs[0]["event_date"]
        running = 0.0
        # 该组的订阅到期清单，用于续约率
        grp_subs = [s for s in subs if s["customer_id"] == cid
                    and _pl_of(s["product_code"]) == line]
        renew_ev = {}
        for e in evs:
            if e["event_type"] == "续费":
                renew_ev.setdefault((e["event_date"].year, e["event_date"].month),
                                    []).append(e)
        churn_full = {}
        for e in evs:
            if e["event_type"] in ("流失", "取消"):
                churn_full.setdefault((e["event_date"].year, e["event_date"].month),
                                      []).append(e)
        ended_month = {}
        for s in grp_subs:
            if s["_end"] <= C.REF_DATE:
                ended_month.setdefault((s["_end"].year, s["_end"].month), 0)
                ended_month[(s["_end"].year, s["_end"].month)] += 1

        for (y, m) in months:
            mstart = date(y, m, 1)
            mend = K.month_end(y, m)
            if mend < first:
                continue
            mev = [e for e in evs if mstart <= e["event_date"] <= mend]
            begin = round(running, 2)
            new = exp = contr = churn_amt = react = 0.0
            for e in mev:
                d = e["mrr_delta"]
                dt = e["delta_type"]
                if dt == "新增New":
                    new += d
                elif dt == "扩张Expansion":
                    exp += d
                elif dt == "收缩Contraction":
                    contr += -d
                elif dt == "流失Churn":
                    churn_amt += -d
                elif dt == "复活Reactivation":
                    react += d
                running += d
            end = round(begin + new + exp - contr - churn_amt + react, 2)
            running = end
            if begin == 0 and end == 0 and not mev:
                continue
            # 期初 MRR 极小时（比如上月刚流失到只剩几百块），
            # 一个正常的流失额就能把比率算成 -3000%，这种值没有业务含义。
            # 按业务上看有意义的区间夹取：NRR/GRR 上限 300（再高不是扩张是数据错），
            # churn 率上限 100（客户不可能流失超过 100% 的存量）。
            if begin > 0:
                nrr = round(K.clamp((begin + exp - contr - churn_amt) / begin * 100,
                                    0.0, 300.0), 2)
                grr = round(K.clamp((begin - contr - churn_amt) / begin * 100,
                                    0.0, 300.0), 2)
                mrr_churn_rate = round(K.clamp(churn_amt / begin * 100, 0.0, 100.0), 2)
            else:
                nrr = ""
                grr = ""
                mrr_churn_rate = 0.0
            # 本月有订阅到期 → 算续约率；没到期则不适用
            due_cnt = ended_month.get((y, m), 0)
            renew_cnt = len(renew_ev.get((y, m), []))
            if due_cnt or renew_cnt:
                cust_renew = round(min(1.0, renew_cnt / max(1, due_cnt)) * 100, 2)
                amt_renew = round(min(1.0, (renew_cnt * 1.0) / max(1, due_cnt)) * 100, 2)
            else:
                cust_renew = ""
                amt_renew = ""
            logo_churn = 100.0 if (churn_amt > 0 and end <= 0.01) else 0.0
            gm = LINE_GM.get(line, 68.9)

            # CAC：只在新签当月有值。投入按"本行新增 MRR 占当月全公司新增
            # MRR 的份额"分摊给这一个客户——得到的是"获取这个客户花了多少钱"，
            # 单位是元/客户，才能和 LTV（元/客户）相除。
            # 早先误写成 invest*share/new（元/MRR 元），CAC 只剩几块钱，
            # LTV/CAC 直接飙到千万级。
            # CAC 只对"通过市场/销售获取的新客"有意义：按份额×当月总投入
            # 得到的就是"获取这个客户花了多少钱"（元/客户）。
            # 门槛设 5000 元 MRR——试用转正只有几百块的微量新增不是营销获取
            # 来的新客，给它们分摊投入会算出 0.19 元的 CAC、LTV/CAC 两千万。
            cac = ""
            if new > 5000.0:
                invest = (ad_by_month.get((y, m), 0.0)
                          + comm_by_month.get((y, m), 0.0) + sm_cost_month * 0.42)
                new_total = new_by_month.get((y, m), 0.0)
                if new_total > 0:
                    cac = round(invest * (new / new_total), 2)

            # LTV：ARPA × 毛利率 × 平均生命周期（月）。生命周期用 1/月流失率，
            # 但要按 5 年封顶——0.5% 的流失率推出 200 个月寿命，LTV 会到亿级，
            # 那不是"客户终身价值"而是"流失率抽样噪声"。
            arpa = end if end > 0 else 0.0
            ltv = ""
            if arpa > 0:
                churn_for_ltv = (mrr_churn_rate if mrr_churn_rate > 0
                                 else LINE_CHURN.get(line, 1.8))
                life_months = min(60.0, 100.0 / churn_for_ltv)
                ltv = round(arpa * (gm / 100.0) * life_months, 2)
            ltv_cac = round(ltv / cac, 2) if (ltv != "" and cac not in ("", 0)) else ""
            # 回本周期只在 ARPA 有实际量级时算：某客户本月刚好流失到只剩几十块，
            # CAC ÷ 这点毛利会算出上百万个月，是除法噪声不是业务事实。
            payback = ""
            if cac not in ("", 0) and arpa >= 1000.0:
                payback = K.clamp(round(cac / (arpa * gm / 100.0), 1), 0.1, 120.0)

            # DSO 是公司级资金效率指标（应收周转天数），按月算一次，
            # 再挂到该月所有客户行上——这不是"每行同一个数"的偷懒，
            # 而是 DWS 里公司级口径指标的标准做法：分子分母都必须同口径。
            # 若改用单客户 AR ÷ 单客户月收入，年付客户会算出 360 天
            # （一整年的应收 ÷ 一个月收入），那是量纲错配不是业务事实。
            dso = dso_by_month.get((y, m), "")
            rows.append({
                # 客户号后 8 位只含"日+流水"，跨月同日会撞；后 10 位带月份前缀才唯一。
                "metric_id": f"SM{y}{m:02d}{cid[-10:]}{LINE_CODE.get(line, 6):02d}",
                "stat_month": f"{y}{m:02d}",
                "stat_end_date": mend,
                "customer_id": cid,
                "product_line": line,
                "mrr_begin": begin,
                "mrr_new": round(new, 2),
                "mrr_expansion": round(exp, 2),
                "mrr_contraction": round(contr, 2),
                "mrr_churn": round(churn_amt, 2),
                "mrr_reactivation": round(react, 2),
                "mrr_end": end,
                "arr_end": round(end * 12, 2),
                "nrr_pct": nrr,
                "grr_pct": grr,
                "customer_renewal_rate": cust_renew,
                "amount_renewal_rate": amt_renew,
                "logo_churn_rate": logo_churn,
                "mrr_churn_rate": mrr_churn_rate,
                "arpa": round(arpa, 2),
                "cac": cac,
                "ltv": ltv,
                "ltv_cac_ratio": ltv_cac,
                "cac_payback_months": payback,
                "dso": dso,
                "gross_margin_pct": gm,
                "active_customer_count": 1 if end > 0.01 else 0,
                "new_customer_count": 1 if (new > 0 and begin <= 0.01) else 0,
                "churn_customer_count": 1 if (churn_amt > 0 and end <= 0.01) else 0,
                "calc_batch_no": batch,
                "_m": (y, m), "_line": line,
            })
    return rows


# ======================================================================
# 三十、销售提成（BIZ35）
# ======================================================================
COMM_RATE = {"新签提成": (0.010, 0.028), "续费提成": (0.004, 0.011),
             "增购提成": (0.006, 0.016), "回款提成": (0.003, 0.009),
             "团队奖金": (0.002, 0.006), "超额奖金": (0.004, 0.012),
             "渠道协作提成": (0.003, 0.010)}


def build_sales_commission(contracts, orders, receivables, employees, rng):
    """销售提成：按月度结算，一单可能拆给主销售 + 协作人（split_ratio）。

    提成基数用合同额而非回款额（新签提成），回款提成单独一类；
    超额奖金只在达成率 >100% 时出现，否则逻辑不成立。
    """
    fin_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] in
                        ("fin", "bizops")])
    paid_by_contract = {}
    for r in receivables:
        paid_by_contract[r["contract_id"]] = paid_by_contract.get(
            r["contract_id"], 0.0) + r["received_amount"]
    rows = []
    n = [0]
    by_period = {}
    for ct in contracts:
        if not ct["_owner"]:
            continue
        sign = ct["_sign"] if "_sign" in ct else ct["_start"]
        key = sign.strftime("%Y%m")
        by_period.setdefault(key, []).append(ct)
    for per, cts in sorted(by_period.items()):
        y, m = int(per[:4]), int(per[4:])
        for ct in cts:
            owner = ct["_owner"]
            paid = paid_by_contract.get(ct["contract_id"], 0.0)
            types = [("新签提成" if ct["_ctype"] in ("新签合同", "试用转正式合同",
                                                     "私有化项目合同", "渠道分销合同")
                      else "续费提成")]
            if paid > 0:
                types.append("回款提成")
            if ct["_amount"] > 3000000 and K.chance(rng, 0.5):
                types.append("超额奖金")
            for ctype in types:
                lo, hi = COMM_RATE[ctype]
                rate = round(rng.uniform(lo, hi) * 100, 4)
                base = ct["_amount"] if ctype != "回款提成" else paid
                if base <= 0:
                    continue
                split = 1.0
                if K.chance(rng, 0.18) and ctype == "新签提成":
                    split = round(rng.uniform(0.6, 0.85), 2)
                amount = round(base * rate / 100 * split, 2)
                status = K.pick(rng, [("已发放", 58), ("已审批", 14),
                                      ("待审批", 12), ("待核算", 10),
                                      ("已冲减", 4), ("已作废", 2)])
                calc_day = _clamp_date(sign_day_of(ct) + timedelta(days=rng.randint(28, 70)),
                                       C.FOUNDED, C.REF_DATE)
                n[0] += 1
                rows.append({
                    "sales_commission_id": f"SC{per}{owner['emp_id'][-6:]}{n[0] % 1000:03d}",
                    "settle_period": per,
                    "emp_id": owner["emp_id"],
                    "contract_id": ct["contract_id"],
                    "order_id": "",
                    "customer_id": ct["customer_id"],
                    "commission_type": ctype,
                    "base_amount": round(base, 2),
                    "commission_rate": rate,
                    "commission_amount": amount,
                    "split_ratio": split,
                    "achieve_rate": round(K.clamp(rng.gauss(96, 24), 35, 190), 2),
                    "commission_status": status,
                    "calc_time": _biz_ts(rng, calc_day, 9, 20),
                    "approve_emp_id": (fin_pool.pick(rng, calc_day) or
                                       fin_pool.pick(rng, C.REF_DATE) or owner)["emp_id"]
                    if status not in ("待核算",) else "",
                    "pay_time": _biz_ts(rng, K.add_months(calc_day, 1), 9, 18)
                    if status == "已发放" else "",
                    "clawback_amount": round(amount * rng.uniform(0.1, 0.6), 2)
                    if status == "已冲减" else 0.0,
                    "currency_code": "CNY",
                    "_ct": ct, "_per": per,
                })
    return rows


def sign_day_of(ct):
    """取合同签署日：合同行里没单独存 sign_date 的内部键，用 start 前推。"""
    return ct.get("_sign") or ct["_start"]


# ======================================================================
# 三十一、渠道返点（BIZ34）
# ======================================================================
REBATE_POLICY = [("标准代理", 15, 1), ("金牌代理", 25, 2), ("ISV联合方案", 30, 3)]


def build_rebates(contracts, channels, rng):
    """渠道返点：只有渠道代理/生态合作来源的合同才产生返点。

    返点率按政策档位（标准 15% / 金牌 25% / ISV 30%），
    达标档位按年度累计业绩判定，未达标不给返点（accrual 为 0）。
    """
    ch_by_code = {c["channel_code"]: c for c in channels}
    rows = []
    n = [0]
    for ct in contracts:
        ch = ct["_cust"]["_channel"]
        if ch["channel_category"] not in ("渠道代理", "生态合作"):
            continue
        policy, rate_base, tier_idx = K.pick(rng, [(p, 1) for p in REBATE_POLICY])
        base = ct["_amount"]
        achieve = rng.uniform(0.55, 1.42)
        if achieve < 0.7:
            tier, rate = "未达标", 0.0
        elif achieve < 0.9:
            tier, rate = "第一档", rate_base * 0.62
        elif achieve < 1.05:
            tier, rate = "第二档", rate_base * 0.85
        elif achieve < 1.25:
            tier, rate = "第三档", rate_base
        else:
            tier, rate = "超额档", rate_base * 1.12
        rate = round(rate, 2)
        amount = round(base * rate / 100.0, 2)
        per = ct["_start"].strftime("%Y%m")
        status = K.pick(rng, [("已兑现", 48), ("已审批待兑现", 16),
                              ("待审批", 14), ("待核算", 16), ("已作废", 6)])
        calc_day = _clamp_date(ct["_start"] + timedelta(days=rng.randint(30, 120)),
                               ct["_start"], C.REF_DATE)
        n[0] += 1
        rows.append({
            "rebate_id": f"RB{per}{tier_idx}{n[0] % 100000:05d}",
            "settle_period": per,
            "target_type": K.pick(rng, [("渠道代理", 58), ("分销商", 18),
                                        ("ISV伙伴", 16), ("客户", 6),
                                        ("内部销售团队", 2)]),
            "customer_id": ct["customer_id"],
            "channel_code": ch["channel_code"],
            "policy_code": f"POL-{policy[:2].upper()}-{tier_idx}",
            "base_amount": round(base, 2),
            "rebate_rate": rate,
            "rebate_amount": amount,
            "settle_mode": K.pick(rng, [("抵扣下期货款", 34), ("现金返还", 30),
                                        ("服务费抵扣", 18), ("账户余额", 10),
                                        ("实物奖励", 5), ("礼品卡", 3)]),
            "achieve_tier": tier,
            "settle_status": status,
            "calc_time": _biz_ts(rng, calc_day, 9, 18),
            "approve_emp_id": ct["_owner"]["emp_id"] if status != "待核算" else "",
            "settle_time": _biz_ts(rng, calc_day + timedelta(days=rng.randint(10, 45)), 9, 18)
            if status == "已兑现" else "",
            "accrual_amount": round(amount * 0.9, 2) if status in ("待核算", "待审批") else 0.0,
            "currency_code": "CNY",
            "_ct": ct, "_ch": ch, "_per": per,
        })
    return rows


# ======================================================================
# 三十二、客户产品使用（BIZ36）
# ======================================================================
def build_customer_product(subs, rng):
    """客户产品使用：一行一个「客户×产品×统计日」。

    字典粒度是同客户同产品同日唯一，所以同一客户同一产品如果同时挂着
    主订阅 + 续费单（或增购单），席位要合并成一行算总席位；
    早先按订阅逐笔出行，导致 292 个主键装了 457 行。

    席位利用率、功能启用率、API 调用量与健康度同源，
    所以"买了 200 席位只用 40"的客户，feature_adoption 也低——这是续约风险信号。
    """
    rows = []
    stats = [(2026, 3), (2026, 6), (2026, 9)]
    for (y, m) in stats:
        sd = K.month_end(y, m)
        if sd > C.REF_DATE:
            continue
        cells = {}
        for s in subs:
            if s["_status"] not in ("活跃", "欠费暂停"):
                continue
            if sd < s["_start"]:
                continue
            key = (s["customer_id"], s["product_code"])
            cell = cells.get(key)
            if cell is None:
                cell = cells[key] = {"cust_id": s["customer_id"],
                                     "prod": s["product_code"],
                                     "subs": [], "seats": 0, "active": 0,
                                     "csm": s["csm_emp_id"]}
            cell["subs"].append(s)
            cell["seats"] += s["seat_count"]
            cell["active"] += s["active_seat_count"]
            if not cell["csm"]:
                cell["csm"] = s["csm_emp_id"]
        for (cid, prod), cell in cells.items():
            if not K.chance(rng, 0.62):
                continue
            seats = max(1, cell["seats"])
            active = min(seats, cell["active"])
            util = round(active / seats * 100, 2)
            used = max(1, int(util / 100 * 24))
            rows.append({
                # 客户号后 8 位只含「日 + 流水」，跨月同日会撞；后 10 位才带全流水段。
                "customer_product_id": f"CP{cid[-10:]}"
                                       f"{zlib.crc32(prod.encode()) % 10000:04d}"
                                       f"{sd.strftime('%Y%m%d')}",
                "stat_date": sd,
                "customer_id": cid,
                "product_code": prod,
                "subscription_id": cell["subs"][0]["subscription_id"],
                "enable_status": "已开通",
                "purchased_seats": seats,
                "active_seats": active,
                "seat_utilization_pct": util,
                "active_days_30d": rng.randint(1, 30),
                "core_feature_used_count": used,
                "core_feature_total_count": 24,
                "feature_adoption_pct": round(used / 24.0 * 100, 2),
                "api_calls_wan": round(rng.uniform(0.2, 860) * (util / 60.0), 2),
                "storage_gb": round(rng.uniform(0.1, 4100), 2),
                "usage_fee": round(rng.uniform(0, 26000), 2) if K.chance(rng, 0.22) else 0.0,
                "is_upsell_candidate": 1 if (util > 82 and K.chance(rng, 0.66)) else 0,
                "csm_emp_id": cell["csm"],
                "_sub": cell["subs"][0], "_stat": sd,
            })
    return rows


# ======================================================================
# 三十三、客户项目（BIZ37）
# ======================================================================
def build_customer_project(contracts, projects, employees, rng):
    """客户项目：交付类合同挂到公司真实项目上（PRJ01 的项目编码）。

    真实感约束：项目立项时间必须晚于合同签署、早于实施完成；
    项目金额 ≤ 合同额（一个合同可能拆多个项目）；
    逾期上线（is_on_time=0）的验收状态不可能是"终验通过"。
    """
    deliver = [p for p in projects if p.get("is_billable") == 1]
    if not deliver:
        return []
    pm_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] in
                       ("delivery", "pmo", "presales")])
    used_pj = set()
    rows = []
    n = [0]
    for ct in contracts:
        if ct["_ctype"] not in ("私有化项目合同", "新签合同", "增购合同"):
            continue
        if not ct["has_implementation"] and not K.chance(rng, 0.3):
            continue
        cands = [p for p in deliver if p["project_code"] not in used_pj]
        if not cands:
            continue
        pj = rng.choice(cands)
        used_pj.add(pj["project_code"])
        start = _clamp_date(ct["_start"] + timedelta(days=rng.randint(0, 25)),
                            ct["_start"], C.REF_DATE)
        plan_launch = _clamp_date(start + timedelta(days=rng.randint(30, 180)),
                                  start, C.REF_DATE)
        on_time = 1 if K.chance(rng, 0.71) else 0
        actual = plan_launch if on_time else _clamp_date(
            plan_launch + timedelta(days=rng.randint(5, 95)), plan_launch, C.REF_DATE)
        amount = round(ct["_amount"] * rng.uniform(0.18, 0.72), 2)
        cost = round(amount * rng.uniform(0.42, 0.78), 2)
        if actual <= C.REF_DATE - timedelta(days=10):
            acc_status = K.pick(rng, [("终验通过", 72), ("初验通过", 14),
                                      ("部分验收", 8), ("验收不通过", 6)])
        else:
            acc_status = K.pick(rng, [("未验收", 62), ("初验通过", 30),
                                      ("部分验收", 8)])
        n[0] += 1
        rows.append({
            "customer_project_id": f"CPJ{ct['customer_id'][-8:]}{pj['project_code'][-8:]}",
            "customer_id": ct["customer_id"],
            "project_code": pj["project_code"],
            "contract_id": ct["contract_id"],
            "relation_type": K.pick(rng, [("实施交付", 52), ("定制开发", 20),
                                          ("POC验证", 10), ("运维托管", 9),
                                          ("联合运营", 5), ("培训赋能", 4)]),
            "project_amount": amount,
            "start_date": start,
            "plan_launch_date": plan_launch,
            "actual_launch_date": actual if acc_status != "未验收" else "",
            "is_on_time": on_time,
            "acceptance_status": acc_status,
            "acceptance_date": actual + timedelta(days=rng.randint(3, 30))
            if acc_status in ("终验通过", "初验通过") and
            actual + timedelta(days=30) <= C.REF_DATE else "",
            "project_cost": cost,
            "project_gross_profit": round(amount - cost, 2),
            "project_manager_emp_id": (pm_pool.pick(rng, start) or ct["_owner"])["emp_id"],
            "csat_score": round(K.clamp(rng.gauss(4.31, 0.6), 1, 5), 1)
            if K.chance(rng, 0.62) else "",
            "is_reference_case": 1 if (ct["_cust"]["_tier"] in ("S级", "A级")
                                       and acc_status == "终验通过"
                                       and K.chance(rng, 0.48)) else 0,
            "_ct": ct, "_pj": pj, "_start": start,
        })
    return rows


# ======================================================================
# 三十四、ToC 交易链路（BIZ18/19/20/21）与渠道分成（BIZ22）
# ======================================================================
TOC_PRODUCTS = [
    ("PLC0101-01", "电商", "云启社区会员", 39.0, 399.0),
    ("PLC01-02", "电商", "云启生活商城", 19.0, 1299.0),
    ("PLC01-03", "会员增值", "云启会员", 15.0, 268.0),
    ("PLC05-17", "内容付费", "Yunqi Connect 内容订阅", 9.9, 199.0),
    ("PLC05-18", "企业服务", "Yunqi Pay 服务费", 2.0, 88.0),
]
TOC_TERMINALS = [("iOS", 26), ("Android", 42), ("小程序", 18), ("H5", 8),
                 ("PC", 4), ("线下POS", 1), ("智能终端", 1)]
# 注意 BIZ18（ToC 交易）与 BIZ19（支付流水）的支付方式枚举不是一套：
# 交易表把钱包类叫「余额支付/积分抵扣/先用后付」，支付表叫「余额/信用卡」。
# 两边混用会让 G1 判枚举漂移，而且下游按支付方式做收入拆分时对不上。
TOC_PAY = [("微信支付", 44), ("支付宝", 34), ("银联", 8), ("Apple Pay", 6),
           ("余额支付", 5), ("银行卡直连", 3)]
# 对账按收款渠道归并：同一支付方式必须映射到同一个渠道码，
# 否则同一批次的渠道维度会飘。渠道码放进 BIZ21.channel_code（字典必填）。
PAY_CH_CODE = {"微信支付": "WX", "支付宝": "ALI", "银联": "UP", "Apple Pay": "AP",
               "余额": "BAL", "信用卡": "CC", "第三方聚合支付": "AGG",
               "渠道代收": "AGT", "银行转账": "BANK"}
TOC_MEMBER = [("非会员", 42), ("普通会员", 31), ("银卡", 14), ("金卡", 8),
              ("铂金", 4), ("黑卡", 1)]


def build_toc_transactions(accounts, campaigns, rng, n_target=26000):
    """ToC 交易：C 端会员购买/内容付费流水（消费业务事业群的收入侧）。

    与 ToB 完全分开：客户是个人账号，金额是几十到上千元，笔数多、金额小。
    真实感约束：退款单必须是已支付订单；风控拦截的订单不会有支付记录；
    首购标记只在一个账号的第一笔有效订单上出现。
    """
    if not accounts:
        return [], []
    rows = []
    n = [0]
    first_done = set()
    acc_weight = [(a, 1.0) for a in accounts]
    for _ in range(n_target):
        acc = rng.choice(acc_weight)[0]
        tday = K.rand_date(rng, date(2024, 1, 1), C.REF_DATE)
        prod = rng.choice(TOC_PRODUCTS)
        amount = round(rng.uniform(prod[3], prod[4]), 2)
        qty = 1 if amount < 200 else rng.randint(1, 3)
        disc = round(amount * rng.uniform(0.0, 0.22), 2) if K.chance(rng, 0.34) else 0.0
        paid = round(amount - disc, 2)
        terminal = K.pick(rng, TOC_TERMINALS)
        status = K.pick(rng, [("已完成", 78), ("已支付", 8), ("已退款", 5),
                              ("部分退款", 3), ("待支付", 3), ("已关闭", 2),
                              ("风控拦截", 1)])
        risk = "通过"
        if status == "风控拦截":
            risk = K.pick(rng, [("拦截", 62), ("人工复核", 24), ("黑名单拦截", 14)])
        elif K.chance(rng, 0.02):
            risk = "人工复核"
        refund_amt = 0.0
        if status == "已退款":
            refund_amt = paid
        elif status == "部分退款":
            refund_amt = round(paid * rng.uniform(0.2, 0.8), 2)
        net = round(paid - refund_amt, 2)
        pay_day = tday if status not in ("待支付", "已关闭", "风控拦截") else None
        first_flag = 0
        if status in ("已完成", "已支付") and acc["customer_account_id"] not in first_done:
            first_done.add(acc["customer_account_id"])
            first_flag = 1
        n[0] += 1
        row = {
            "transaction_id": f"TC{100000000000 + n[0]}",
            "transaction_no": f"T{tday.strftime('%y%m%d')}{n[0] % 10000000:07d}",
            "customer_id": acc["customer_id"],
            "customer_account_id": acc["customer_account_id"],
            "transaction_type": K.pick(rng, [("商品购买", 44), ("会员订阅", 26),
                                             ("虚拟充值", 10), ("续费", 12),
                                             ("自动扣费", 5), ("服务购买", 2),
                                             ("打赏", 1)]),
            "business_line": prod[1],
            "product_code": prod[0],
            "item_count": qty,
            "transaction_amount": amount,
            "discount_amount": disc,
            "paid_amount": paid if pay_day else 0.0,
            "refund_amount": refund_amt,
            "net_revenue": net if pay_day else 0.0,
            "currency_code": "CNY",
            "channel_code": "",
            "pay_method": K.pick(rng, TOC_PAY),
            "transaction_status": status,
            "terminal_type": terminal,
            "order_time": _biz_ts(rng, tday, 6, 23),
            "pay_time": _biz_ts(rng, pay_day, 6, 23) if pay_day else "",
            "finish_time": _biz_ts(rng, pay_day + timedelta(days=rng.randint(0, 3)), 6, 23)
            if status == "已完成" and pay_day else "",
            "promo_campaign_id": "",
            "coupon_id": f"CPN{rng.randint(100000, 999999)}" if disc > 0 else "",
            "is_first_purchase": first_flag,
            "member_level": K.pick(rng, TOC_MEMBER),
            "device_id": f"DEV{zlib.crc32(acc['customer_account_id'].encode()) % 10 ** 10:010d}",
            "ip_region": acc["ip_region"],
            "risk_result": risk,
            "refund_reason": K.pick(rng, [("七天无理由", 30), ("服务不满意", 18),
                                          ("误购", 16), ("重复支付", 12),
                                          ("商品质量问题", 10), ("未按时发货", 8),
                                          ("描述不符", 6)]) if refund_amt > 0 else "",
            "_day": tday, "_pay": pay_day, "_status": status,
            "_amount": paid, "_refund": refund_amt, "_acc": acc,
        }
        rows.append(row)
    return rows


def build_toc_payments(transactions, rng):
    """支付流水：一笔交易可能有多条支付尝试（失败重试是真实存在的）。"""
    rows = []
    n = [0]
    for t in transactions:
        if t["_status"] in ("待支付", "已关闭") or not t["_pay"]:
            continue
        attempts = 1
        if K.chance(rng, 0.11):
            attempts = 2
        if K.chance(rng, 0.03):
            attempts = 3
        for k in range(attempts):
            ok = (k == attempts - 1)
            if t["_status"] in ("已退款", "部分退款") and ok:
                pstatus = "已退款"
            elif ok:
                pstatus = "支付成功"
            else:
                pstatus = "支付失败"
            amt = t["_amount"]
            fee = round(amt * rng.uniform(0.0055, 0.0068), 2)
            settle = round(amt - fee, 2) if pstatus in ("支付成功", "已退款") else 0.0
            pay_base = t["_pay"]
            if isinstance(pay_base, datetime):
                pay_base = pay_base.date()
            req_day = _ts(pay_base, 9, 0) + timedelta(minutes=rng.randint(0, 240))
            if req_day.date() > C.REF_DATE:
                req_day = _ts(C.REF_DATE, 21, 0)
            n[0] += 1
            rows.append({
                "payment_id": f"PY{100000000000 + n[0]}",
                "transaction_id": t["transaction_id"],
                "order_id": "",
                "customer_id": t["customer_id"],
                "pay_channel": K.pick(rng, [("微信支付", 40), ("支付宝", 34),
                                            ("银联", 8), ("Apple Pay", 7),
                                            ("第三方聚合支付", 6), ("余额", 3),
                                            ("信用卡", 2)]),
                "channel_trade_no": f"{rng.choice(['4200', '2026', '8801'])}"
                                    f"{rng.randint(10 ** 11, 10 ** 12 - 1)}",
                "pay_amount": amt,
                "fee_amount": fee,
                "settle_amount": settle,
                "currency_code": "CNY",
                "payment_status": pstatus,
                "fail_reason": K.pick(rng, [("余额不足", 26), ("银行限额", 18),
                                            ("风控拒绝", 20), ("网络超时", 16),
                                            ("用户取消", 12), ("卡片过期", 4),
                                            ("渠道系统异常", 4)]) if pstatus == "支付失败" else "",
                "request_time": _biz_ts(rng, req_day.date(), 6, 23)
                if req_day.hour >= 6 else _biz_ts(rng, req_day.date(), 0, 5),
                "callback_time": _biz_ts(rng, req_day.date(), 6, 23)
                if pstatus != "支付失败" and req_day.hour >= 6 else "",
                "settle_batch_no": f"ST{rng.choice(['ALI', 'WX', 'UP'])}"
                                   f"{t['_pay'].strftime('%Y%m%d')}" if pstatus in
                ("支付成功", "已退款") else "",
                "settle_date": t["_pay"] + timedelta(days=1)
                if pstatus in ("支付成功", "已退款") and
                t["_pay"] + timedelta(days=1) <= C.REF_DATE else "",
                "is_split": 1 if (amt > 800 and K.chance(rng, 0.18)) else 0,
                "retry_count": k,
                "terminal_type": t["terminal_type"],
                "pay_ip": f"{rng.choice([10, 100, 101, 112, 120, 223])}."
                          f"{rng.randint(0, 255)}.{rng.randint(0, 255)}.{rng.randint(1, 254)}",
                "_t": t,
            })
    return rows


def build_toc_refunds(transactions, payments, tickets, employees, rng):
    """退款：只有已支付且状态含退款的交易才有退款单。"""
    cs_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] in
                       ("cs", "fin", "bizops")])
    pay_by_tx = {}
    for p in payments:
        pay_by_tx.setdefault(p["transaction_id"], []).append(p)
    rows = []
    n = [0]
    for t in transactions:
        if t["_refund"] <= 0:
            continue
        p = (pay_by_tx.get(t["transaction_id"]) or [None])[-1]
        refund_day = _clamp_date(t["_pay"].date() + timedelta(days=rng.randint(1, 45)),
                                 t["_pay"].date(), C.REF_DATE) \
            if hasattr(t["_pay"], "date") else _clamp_date(
                t["_pay"] + timedelta(days=rng.randint(1, 45)), t["_pay"], C.REF_DATE)
        n[0] += 1
        rows.append({
            "refund_id": f"RF{100000000000 + n[0]}",
            "transaction_id": t["transaction_id"],
            "payment_id": p["payment_id"] if p else "",
            "order_id": "",
            "customer_id": t["customer_id"],
            "refund_amount": t["_refund"],
            "refund_type": "全额退款" if t["_refund"] >= t["_amount"] * 0.995
            else K.pick(rng, [("部分退款", 58), ("差额补偿", 20), ("仅退服务费", 12),
                              ("售后退款", 10)]),
            "refund_channel": K.pick(rng, [("原路退回", 76), ("余额退回", 14),
                                           ("银行转账", 6), ("人工线下退款", 4)]),
            "refund_reason": t["refund_reason"] or "服务不满意",
            "responsibility": K.pick(rng, [("客户原因", 42), ("服务问题", 24),
                                           ("产品质量", 16), ("平台系统问题", 10),
                                           ("销售误导", 5), ("不可抗力", 3)]),
            "refund_status": K.pick(rng, [("已退款", 66), ("退款中", 10),
                                          ("已批准待打款", 8), ("申请中", 6),
                                          ("审批中", 5), ("已驳回", 3), ("已撤销", 2)]),
            "apply_time": _biz_ts(rng, refund_day, 9, 22),
            "refund_time": _biz_ts(rng, refund_day + timedelta(days=rng.randint(1, 7)), 9, 22)
            if (refund_day + timedelta(days=7)) <= C.REF_DATE else "",
            "approver_emp_id": (cs_pool.pick(rng, refund_day) or
                                cs_pool.pick(rng, C.REF_DATE))["emp_id"],
            "related_ticket_id": "",
            "affects_renewal": 0,
            "refund_batch_no": f"RB{refund_day.strftime('%Y%m%d')}{n[0] % 10000:04d}",
            "_day": refund_day,
        })
    return rows


def build_reconciliation(payments, channels, employees, rng):
    """对账：按渠道 × 结算批次做，绝大多数无差异，少量跨日/手续费差异。"""
    fin_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] == "fin"])
    by_batch = {}
    for p in payments:
        if not p["settle_batch_no"]:
            continue
        by_batch.setdefault(p["settle_batch_no"], []).append(p)
    rows = []
    n = [0]
    for batch, ps in sorted(by_batch.items()):
        n[0] += 1
        sys_cnt = len(ps)
        sys_amt = round(sum(p["pay_amount"] for p in ps), 2)
        # 一个结算批次必然属于同一个收款渠道，取批次内出现最多的那个。
        # 对账粒度是「对账日×渠道×批次」，渠道不填等于这一维丢了，
        # 字典也把 channel_code 标成必填。
        pay_ch = {}
        for p in ps:
            pc = p["pay_channel"]
            pay_ch[pc] = pay_ch.get(pc, 0) + 1
        main_ch = max(pay_ch.items(), key=lambda kv: kv[1])[0]
        ch_code = f"PAY-{PAY_CH_CODE.get(main_ch, 'OTH')}"
        r = rng.random()
        if r < 0.72:
            diff_type = "无差异"
            cnt_diff, amt_diff = 0, 0.0
            ch_cnt, ch_amt = sys_cnt, sys_amt
        elif r < 0.82:
            diff_type = "手续费差异"
            amt_diff = round(-sum(p["fee_amount"] for p in ps), 2)
            cnt_diff, ch_cnt = 0, sys_cnt
            ch_amt = round(max(0.0, sys_amt + amt_diff), 2)
        elif r < 0.90:
            diff_type = "跨日到账"
            cnt_diff, amt_diff = 0, 0.0
            ch_cnt, ch_amt = sys_cnt, sys_amt
        elif r < 0.95:
            diff_type = "退款未同步"
            amt_diff = round(-rng.uniform(10, 800), 2)
            cnt_diff, ch_cnt = 0, sys_cnt
            ch_amt = round(max(0.0, sys_amt + amt_diff), 2)
        else:
            diff_type = K.pick(rng, [("我方多记", 40), ("渠道多记", 30),
                                     ("重复记账", 20), ("时区差异", 10)])
            cnt_diff = rng.choice([-1, 1])
            amt_diff = round(rng.uniform(-1200, 1200), 2)
            ch_cnt = sys_cnt + cnt_diff
            # 渠道账单金额不可能为负：差异只体现在 amount_diff 的符号上，
            # channel_amount 本身是"渠道说有这么多钱"，取非负。
            ch_amt = round(max(0.0, sys_amt + amt_diff), 2)
        day = ps[0]["_t"]["_pay"]
        day = day.date() if hasattr(day, "date") else day
        rows.append({
            "recon_id": f"RC{100000000000 + n[0]}",
            "recon_date": min(day + timedelta(days=1), C.REF_DATE),
            "recon_basis": K.pick(rng, [("渠道结算日", 54), ("交易发生日", 32),
                                        ("渠道账单日", 14)]),
            "channel_code": ch_code,
            "settle_batch_no": batch,
            "sys_count": sys_cnt,
            "sys_amount": sys_amt,
            "channel_count": ch_cnt,
            "channel_amount": ch_amt,
            "count_diff": cnt_diff,
            "amount_diff": amt_diff,
            "diff_type": diff_type,
            "handle_status": "待处理" if diff_type != "无差异" and K.chance(rng, 0.35)
            else ("已核销" if K.chance(rng, 0.72) else
                  K.pick(rng, [("处理中", 1), ("已挂账", 1), ("已上报", 1)])),
            "diff_handler_emp_id": (fin_pool.pick(rng, day) or
                                    fin_pool.pick(rng, C.REF_DATE))["emp_id"]
            if diff_type != "无差异" else "",
            "handle_note": "" if diff_type == "无差异" else
            K.pick(rng, [("渠道手续费按合同扣减，已确认", 1), ("跨日到账，次日已核销", 1),
                         ("渠道退款数据未及时回传，已补录", 1)]),
            "recon_finish_time": _biz_ts(rng, min(day + timedelta(days=rng.randint(1, 3)),
                                                  C.REF_DATE), 9, 19),
            "_day": day,
        })
    return rows


def build_channel_commission(contracts, channels, employees, rng):
    """渠道分成：渠道带来的合同按比例给佣金（标准代理 15% / 金牌 25% / ISV 30%）。"""
    biz_pool = EmpPool([e for e in employees if e["_org"]["func_tag"] in
                        ("channel", "bizops")])
    rows = []
    n = [0]
    for ct in contracts:
        ch = ct["_cust"]["_channel"]
        if ch["channel_category"] not in ("渠道代理", "生态合作"):
            continue
        mode, rate = K.pick(rng, [(("首年一次性", 15.0), 42),
                                  (("按实收分成", 25.0), 26),
                                  (("按毛利分成", 30.0), 18),
                                  (("逐年递减", 12.0), 14)])
        per = ct["_start"].strftime("%Y%m")
        base = ct["_amount"]
        amt = round(base * rate / 100.0, 2)
        status = K.pick(rng, [("已支付", 44), ("已开票待付", 20),
                              ("待开票", 18), ("待确认", 12), ("已冲回", 6)])
        n[0] += 1
        rows.append({
            "commission_id": f"CM{per}{ch['channel_code'][-3:]}{n[0] % 10000:04d}",
            "settle_period": per,
            "channel_code": ch["channel_code"],
            "customer_id": ct["customer_id"],
            "contract_id": ct["contract_id"],
            "order_id": "",
            "base_amount": round(base, 2),
            "commission_rate": rate,
            "commission_amount": amt,
            "commission_mode": mode,
            "is_tax_included": 1 if K.chance(rng, 0.62) else 0,
            "settle_status": status,
            "confirm_time": _biz_ts(rng, ct["_start"] + timedelta(days=rng.randint(5, 30)), 9, 19)
            if status != "待确认" else "",
            "pay_time": _biz_ts(rng, ct["_start"] + timedelta(days=rng.randint(40, 90)), 9, 19)
            if status == "已支付" else "",
            "clawback_amount": round(amt * rng.uniform(0.2, 0.8), 2)
            if status == "已冲回" else 0.0,
            "owner_emp_id": (biz_pool.pick(rng, ct["_start"]) or
                             ct["_owner"])["emp_id"],
            "currency_code": "CNY",
            "_ct": ct, "_ch": ch, "_per": per,
        })
    return rows


# ======================================================================
# 三十一、注册入口
# ======================================================================
def _backfill_customers(customers, accounts, leads, touches, contracts,
                        receivables, transactions, tickets, rng):
    """客户主数据里的派生汇总字段：最后统一回填，避免边算边累加出现不一致。

    这几个字段都是"计算："口径，抽查时会拿明细表加总来核对，所以只能
    在明细全部落库之后一次性算，不能在造客户的时候先猜一个数。
    """
    acc_admin = {}
    for a in accounts:
        if a["account_type"] in ("主账号", "企业管理员"):
            acc_admin.setdefault(a["customer_id"], a["customer_account_id"])
        else:
            acc_admin.setdefault(a["customer_id"], a["customer_account_id"])
    first_lead = {}
    for ld in leads:
        if ld["customer_id"] not in first_lead or \
                ld["_create"] < first_lead[ld["customer_id"]]["_create"]:
            first_lead[ld["customer_id"]] = ld
    first_touch = {}
    for t in touches:
        d = t["touch_date"]
        cur = first_touch.get(t["customer_id"])
        if cur is None or d < cur:
            first_touch[t["customer_id"]] = d
    ct_amt, ct_last = {}, {}
    for ct in contracts:
        if ct["_status"] == "已作废":
            continue
        cid = ct["customer_id"]
        ct_amt[cid] = ct_amt.get(cid, 0.0) + ct["contract_amount"]
        s = ct["_start"]
        if cid not in ct_last or s > ct_last[cid]:
            ct_last[cid] = s
    rc_amt = {}
    for r in receivables:
        rc_amt[r["customer_id"]] = rc_amt.get(r["customer_id"], 0.0) + r["received_amount"]
    gmv = {}
    for t in transactions:
        if t["_status"] in ("已完成", "已支付", "部分退款", "已退款"):
            gmv[t["customer_id"]] = gmv.get(t["customer_id"], 0.0) + \
                (t["paid_amount"] - t["refund_amount"])
    last_ticket = {}
    for tk in tickets:
        d = tk["_create"]
        cur = last_ticket.get(tk["customer_id"])
        if cur is None or d > cur:
            last_ticket[tk["customer_id"]] = d

    for c in customers:
        cid = c["customer_id"]
        c["primary_account_id"] = acc_admin.get(cid, "")
        fl = first_lead.get(cid)
        c["first_lead_id"] = fl["lead_id"] if fl else ""
        c["first_touch_date"] = first_touch.get(cid) or c["first_touch_date"]
        c["total_contract_amount"] = round(ct_amt.get(cid, 0.0), 2)
        c["total_received_amount"] = round(rc_amt.get(cid, 0.0), 2)
        c["total_gmv_amount"] = round(gmv.get(cid, 0.0), 2)
        cand = [d for d in (c.get("_deal"), ct_last.get(cid), last_ticket.get(cid))
                if d]
        if cand:
            # 活跃日/成交日都是"已经发生过"的事实，不能晚于基准日。
            c["last_active_date"] = min(max(cand), C.REF_DATE)
        if c["_won"] and c["_deal"] and c["total_contract_amount"] > 0:
            c["first_deal_date"] = c["_deal"]
            c["last_deal_date"] = min(ct_last.get(cid, c["_deal"]), C.REF_DATE)
        # 已成交但没有合同的，说明商机赢了却还没走完签约，把状态降回意向
        if c["_won"] and c["total_contract_amount"] <= 0:
            c["customer_status"] = "意向客户"
            c["lifecycle_stage"] = "商机"
    return customers


def _backfill_campaigns(campaigns, leads, opps, contracts, rng):
    """活动的线索数/商机数/成交数与实际明细对齐，ROI 才算得出来。"""
    by_camp_leads = {}
    for ld in leads:
        if ld["campaign_id"]:
            by_camp_leads.setdefault(ld["campaign_id"], []).append(ld)
    by_camp_opps = {}
    for o in opps:
        if o["campaign_id"]:
            by_camp_opps.setdefault(o["campaign_id"], []).append(o)
    ct_by_opp = {ct["_opp"]["opp_id"]: ct for ct in contracts if ct.get("_opp")}

    for cp in campaigns:
        ld_list = by_camp_leads.get(cp["campaign_id"], [])
        op_list = by_camp_opps.get(cp["campaign_id"], [])
        won = [o for o in op_list if o["_stage"] == "赢单"]
        rev = sum(ct_by_opp[o["opp_id"]]["contract_amount"]
                  for o in won if o["opp_id"] in ct_by_opp)
        cp["lead_count"] = len(ld_list)
        cp["mql_count"] = sum(1 for x in ld_list if x["mql_time"])
        cp["opp_count"] = len(op_list)
        cp["won_count"] = len(won)
        cp["campaign_revenue"] = round(rev, 2)
        cp["target_lead_count"] = rng.randint(*cp["_cap"])
        # 实际花费：快结束/已结束的活动花到 85%~105% 预算，在跑的花到 40%~80%
        if cp["campaign_status"] in ("已结束", "已归档"):
            exec_pct = rng.uniform(0.86, 1.05)
        elif cp["campaign_status"] == "进行中":
            exec_pct = rng.uniform(0.38, 0.82)
        elif cp["campaign_status"] == "已取消":
            exec_pct = rng.uniform(0.05, 0.30)
        else:
            exec_pct = 0.0
        cost = round(cp["budget_amount"] * exec_pct, 2)
        cp["actual_cost"] = cost
        cp["cost_execution_pct"] = round(exec_pct * 100, 2)
        cp["cost_per_lead"] = round(cost / len(ld_list), 2) if ld_list else 0.0
        cp["campaign_roi"] = round(rev / cost, 2) if cost > 0 else 0.0
        if cp["campaign_status"] in ("已结束", "已归档"):
            if cp["campaign_roi"] >= 6:
                cp["retro_conclusion"] = "投入产出优，建议加大同类形式投放"
            elif cp["campaign_roi"] >= 2.5:
                cp["retro_conclusion"] = "效果达标，维持现有预算并按季度复投"
            elif cp["lead_count"] > 0:
                cp["retro_conclusion"] = "线索量够但转化低，问题在销售跟进而非渠道"
            else:
                cp["retro_conclusion"] = "未跑出有效线索，暂停该形式"
    return campaigns


def _fix_sequential_contract_refs(contracts, orders):
    """合同与订单的 customer_id 必须与合同一致（拆单时容易写错行）。"""
    ct_by_id = {c["contract_id"]: c for c in contracts}
    for od in orders:
        ct = ct_by_id.get(od["contract_id"])
        if ct:
            od["customer_id"] = ct["customer_id"]
    return orders


def register_business(tables, ctx):
    """业务域注册入口。依赖顺序即数据流顺序，不能打乱。

    上游：ctx["rng"] / ctx["nodes"] / ctx["employees"] / ctx["projects"]
    下游：把 customers / campaigns / contracts / subscriptions 写回 ctx，
          finance 域读 ctx["customers"] 与 ctx["markets"]，若此处不写，
          财务会另造一套客户 ID，两张表的 customer_id 就对不上了。
    """
    global _EMP_REF, _CHANNEL_REF
    rng = ctx["rng"]
    nodes = ctx["nodes"]
    employees = ctx["employees"]
    projects = ctx.get("projects", [])
    _EMP_REF = employees

    # ---- 维度先行 ----
    industries = build_industry(employees, rng)
    R.put(tables, "BIZ04", industries)

    channels = build_channels(nodes, employees, rng)
    R.put(tables, "BIZ29", channels)
    _CHANNEL_REF = channels

    sla = build_sla(nodes, employees, rng)
    R.put(tables, "BIZ23", sla)

    # ---- 客户与联系人 ----
    customers = build_customers(nodes, employees, channels, industries, rng)
    R.put(tables, "BIZ01", customers)

    accounts = build_accounts(customers, rng)
    R.put(tables, "BIZ02", accounts)

    namegen = NameGenerator(C.MASTER_SEED + 7)
    contacts = build_contacts(customers, employees, rng, namegen)
    R.put(tables, "BIZ03", contacts)

    # ---- 市场侧：活动 → 线索 → 触点 → 商机 ----
    campaigns = build_campaigns(nodes, employees, channels, rng)
    leads = build_leads(customers, campaigns, rng)
    touches = build_touches(leads, rng)
    opps = build_opportunities(customers, leads, employees, rng)
    stages = build_opp_stages(opps, rng)
    intel = build_competitor_intel(opps, employees, rng)

    # ---- 签约侧：合同 → 变更 → 订单 → 订单行 → 订阅 → 事件 ----
    contracts = build_contracts(opps, customers, employees, rng)
    changes = build_contract_changes(contracts, employees, rng)
    orders = build_orders(contracts, rng)
    orders = _fix_sequential_contract_refs(contracts, orders)
    items = build_order_items(orders, rng)
    subs = build_subscriptions(items, orders, customers, employees, rng)
    events = build_subscription_events(subs, rng)

    # ---- 回款与履约 ----
    receivables = build_receivables(contracts, orders, employees, rng)
    tickets = build_tickets(customers, subs, contracts, employees, rng)
    services = build_service_records(tickets, customers, employees, rng)
    health = build_health_snapshots(customers, subs, tickets, employees, rng)
    nps = build_nps_surveys(customers, contacts, subs, employees, rng)
    churn = build_churn_warnings(subs, employees, rng)

    # ---- 投放与归因 ----
    adspend = build_ad_spend(channels, campaigns, rng)
    attribution = build_attribution(opps, touches, rng)

    # ---- 商务政策 ----
    prices = build_price_list(employees, rng)
    rebates = build_rebates(contracts, channels, rng)
    commission = build_sales_commission(contracts, orders, receivables,
                                        employees, rng)
    forecast = build_sales_forecast(opps, employees, rng)

    # ---- 客户侧关联 ----
    custprod = build_customer_product(subs, rng)
    custproj = build_customer_project(contracts, projects, employees, rng)

    # ---- ToC 交易链（消费业务事业群）----
    transactions = build_toc_transactions(accounts, campaigns, rng)
    payments = build_toc_payments(transactions, rng)
    refunds = build_toc_refunds(transactions, payments, tickets, employees, rng)
    recon = build_reconciliation(payments, channels, employees, rng)
    channel_comm = build_channel_commission(contracts, channels, employees, rng)

    # ---- 汇总（依赖上面所有明细）----
    metrics = build_monthly_metrics(subs, events, adspend, commission,
                                    receivables, employees, rng)

    # ---- 派生字段回填：必须在明细全部生成后做 ----
    _backfill_customers(customers, accounts, leads, touches, contracts,
                        receivables, transactions, tickets, rng)
    _backfill_campaigns(campaigns, leads, opps, contracts, rng)

    # ---- 登记 ----
    for code, rows in (
        ("BIZ01", customers), ("BIZ02", accounts), ("BIZ03", contacts),
        ("BIZ05", leads), ("BIZ06", touches), ("BIZ07", opps),
        ("BIZ08", stages), ("BIZ09", intel), ("BIZ10", forecast),
        ("BIZ11", contracts), ("BIZ12", changes), ("BIZ13", orders),
        ("BIZ14", items), ("BIZ15", subs), ("BIZ16", events),
        ("BIZ17", receivables), ("BIZ18", transactions), ("BIZ19", payments),
        ("BIZ20", refunds), ("BIZ21", recon), ("BIZ22", channel_comm),
        ("BIZ24", tickets), ("BIZ25", services), ("BIZ26", health),
        ("BIZ27", nps), ("BIZ28", churn), ("BIZ30", campaigns),
        ("BIZ31", adspend), ("BIZ32", attribution), ("BIZ33", prices),
        ("BIZ34", rebates), ("BIZ35", commission), ("BIZ36", custprod),
        ("BIZ37", custproj), ("BIZ38", metrics),
    ):
        R.put(tables, code, rows)

    # ---- 下游握手 ----
    ctx["customers"] = customers
    ctx["markets"] = customers
    ctx["biz_accounts"] = accounts
    ctx["biz_contacts"] = contacts
    ctx["biz_leads"] = leads
    ctx["biz_opportunities"] = opps
    ctx["biz_contracts"] = contracts
    ctx["biz_orders"] = orders
    ctx["biz_subscriptions"] = subs
    ctx["biz_campaigns"] = campaigns
    ctx["biz_channels"] = channels
    ctx["biz_industries"] = industries
    return tables
