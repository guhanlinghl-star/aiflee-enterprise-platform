# -*- coding: utf-8 -*-
"""全量数据审计：把"造出来的数据"当真实数仓验一遍。

设计原则
--------
1. **只读不写数据**。输入是 export 装配好的 `tables`（表编码 → {rows, en, cn, pk…}），
   不重新生成、不修补，只报告问题。
2. **分两层严重级**，判定标准是「会不会让下游取数算错」：
   - `errors`   —— **会直接导致取数错误**：外键断链、主键重复/为空、同样条件换个写法
                   得出不同答案、金额为负、日期穿越（未来才发生的事被记成已完成）、
                   派生字段全 0、SCD2 哨兵缺失（"当前"判定失效）、区间方向反转（
                   start > end 会让区间 join 命中为空）、枚举取值不在字典内（BI 报表
                   按字典枚举过滤时直接返回 0 行）。
   - `warnings` —— **能跑通但不像真的**：分布不合理、体量失真、字段语义错位
                   （把单价写进 rate 字段）、派生字段过期、业务常识冲突
                   （CEO 没上级、FTE 超 100%）。
3. **每条检查一行结论**，格式固定 `✅/❌ 编号 检查项：数字`，❌ 时附前 10 个示例值，
   便于把报告直接贴给业务方定位。
4. 报告末尾给出 **按影响面排序的问题清单**（受影响行数 × 涉及表数），
   而不是简单按检查编号罗列——先修哪个一目了然。

对外只有一个函数：
    ```python
    import audit
    res = audit.run_audit(tables, ctx)
    # {"errors": [...], "warnings": [...], "stats": {...}}
    ```

检查清单
--------
A 主键       A1 非空 / A2 唯一 / A3 命名形态（前缀+定宽）
B 外键       B1 引用完整性（12 个核心键）
C 时间       C1 不早于公司成立 / C2 不晚于基准日 / C3 start ≤ end
D 数值       D1 金额非负 / D2 百分比区间 / D3 比率区间 / D4 单日工时 / D5 年龄
E 唯一性     E1 员工四要素 / E2 组织名 / E3 项目名 / E4 合同号
F 分布       F1~F7 关键维度分布（仅描述，不判错）
G 契约       G1 枚举穷尽性（对齐 v1.0 字典）/ G2 必填非空
H 一致性     H1 SCD2 开放区间哨兵 / H2 派生字段活性 / H3 编制占用 / H4 FTE 不超配
             / H5 审批时间不穿越 / H6 里程碑延期天数 / H7 管理幅度
I 安全       I1 密文不可逆（同库不可还原明文）
"""
import collections
import os
import re
import sys
from datetime import date, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, "build", "domains"))

import registry  # noqa: E402  （只在拿到 META 的 pk/字段顺序时才需要）

# ---------------------------------------------------------------- 基准常量
REF_DATE = date(2026, 10, 31)      # 数据快照基准日，与 config.REF_DATE 一致
FOUNDED = date(2021, 6, 18)        # 公司成立日，日期下界
OPEN_END = date(2099, 12, 31)      # SCD2 / 有效期"至今"哨兵值
SAMPLE_N = 10                      # ❌ 时打印的示例条数

# ---------------------------------------------------------------- 外键映射
# 只登记"跨域公共维度"。域内自关联（如 PPL01.direct_manager_id → PPL01）另行处理。
FK_MAP = {
    "emp_id": "PPL01",
    "org_id": "ORG02",
    "position_id": "ORG07",
    "legal_entity_code": "ORG01",
    "cost_center_code": "ORG06",
    "project_code": "PRJ01",
    "customer_id": "BIZ01",
    # contract_id 是重载键：业务域指销售合同(BIZ11)、人事域指劳动合同(PPL06)，
    # 全局映射会把 PPL06/07/08 的劳动合同全判成 BIZ11 的孤儿。按表覆盖见下。
    "contract_id": "BIZ11",
    "order_id": "BIZ13",
    "product_id": "PDT02",
    "period_code": "FIN03",
    "objective_id": "OKR02",
}

# 同一字段名在不同表里指向不同目标表（重载键）时，按 (表, 字段) 覆盖 FK_MAP。
FK_OVERRIDE = {
    # 人事域的 contract_id 是劳动合同，PPL06 自己是主表，PPL07/PPL08 指向它
    ("PPL06", "contract_id"): "PPL06",
    ("PPL07", "contract_id"): "PPL06",
    ("PPL08", "contract_id"): "PPL06",
}

# 个别字段有字典明说的「哨兵值」：它们不是真的外键，而是"合并层/集团层"
# 这类虚拟主体的占位。字典原文：FIN03 period_code 规则「集团合并期用
# GRP-202603」、legal_entity_code「集团期间填 GRP」——GRP 必然不在 ORG01
# 的四个法人主体里，按孤儿判就是审计器读漏了字典。
FK_SENTINEL = {
    "legal_entity_code": {"GRP"},
}

# 主键命名形态（显式登记，比从数据里"学"更可靠）。正则用 fullmatch。
PK_PATTERNS = {
    "emp_id": r"E\d{8}",
    "org_id": r"ORG\d{4}",
    "org_version_id": r"OGV\d{5}",
    "change_event_id": r"OCE\d{5}",
    "position_id": r"POS\d{5}",
    "cost_center_code": r"CC-\d{4}",
    "hrg_binding_id": r"HRG\d{5}",
    "employment_id": r"EMP\d{6}",
    "reporting_id": r"RPT\d{6}",
    "edu_id": r"EDU\d{6}",
    "work_id": r"WH\d{6}",
    "milestone_id": r"MS\d{6}",
    "member_period_id": r"PM\d{6}",
    "timesheet_id": r"TS\d{8}",
    "project_code": r"PRJ\d{5}",
}

# ---------------------------------------------------------------- 日期豁免
# 这些字段天生可以早于公司成立日（人生经历、证件有效期），不做下界检查。
EARLY_EXEMPT_FIELDS = {
    "birth_date", "graduation_date", "enroll_date", "id_issue_date",
    "id_expire_date", "first_hire_date", "first_work_date", "visa_expire_date",
    # 证件/材料的签发日期是「证件本身的落款日」，学位证、离职证明、
    # 体检报告都可能在入职前多年签发，天然早于公司成立日。
    "issue_date", "issued_date", "award_date", "cert_issue_date",
}
# 这些表的日期字段整体豁免下界（入职前的教育/工作经历）。
EARLY_EXEMPT_TABLES = {"PPL19", "PPL20"}

# 允许晚于基准日的字段：计划类、预测类、到期类。事实发生时间不允许穿越到未来。
FUTURE_OK_PREFIXES = ("planned_", "plan_", "forecast_", "expect_", "promise_", "target_")
FUTURE_OK_FIELDS = {
    "committed_date", "promise_date", "promised_date", "baseline_date",
    "due_date", "maturity_date", "expire_date", "expiry_date", "term_end_date",
    "service_end_date", "warranty_end_date", "guarantee_end_date", "lease_expire_date",
    "coop_end_date", "planned_leave_date", "id_expire_date", "visa_expire_date",
    "skill_expire_date", "enroll_end_date", "effective_end_date", "period_end_date",
    "week_end_date", "score_end_date", "draft_end_date", "baseline_end_date",
    "guarantee_end_date", "stat_end_date", "lifecycle_start_date",
    # 有效期类的 `end_date`：合同/订阅/方案/薪档的到期日本来就在未来。
    # （项目实际完成日、离职日这类「已发生」的终点不在本列，它们是
    #  actual_end_date / termination_date，仍按事实日期校验。）
    "end_date",
}

# 表级豁免：同一字段名在不同表里语义相反。合同的 end_date 是"到期日"，
# 长约履行中必然落在未来，属计划类而非事实类；但合同的 start_date 穿越
# 未来就是"还没签就生效"，必须照报。所以豁免要精确到 (表, 字段)。
FUTURE_OK_TABLE_FIELDS = {
    ("BIZ11", "end_date"),      # 合同到期日：长约还在履行
    ("BIZ15", "end_date"),      # 订阅到期日：同上
}

# 金额类字段：名字里带这些词就按"金额"检查非负。
AMOUNT_HINTS = ("amount", "amt", "price", "cost", "salary", "revenue", "budget",
                "paid", "pay_amount", "fee", "tax", "balance", "value", "gmv")

# start/end 配对（按名称前缀匹配）。用于 C3 区间方向检查。
PAIR_PREFIXES = ("start", "begin", "open", "join", "valid_from", "effective_start")
END_WORDS = ("end", "expire", "expiry", "finish", "close", "leave", "valid_to",
             "termination", "complete")


# ================================================================ 工具函数
def _rows(tables, code):
    m = tables.get(code)
    return (m or {}).get("rows") or []


def _meta(code):
    return registry.META.get(code) or {}


def _pk_name(code):
    return _meta(code).get("pk") or ""


def _fields(code):
    return _meta(code).get("fields") or []


def _s(v):
    """统一转成去空格的字符串；None/空 → ""。"""
    if v is None:
        return ""
    if isinstance(v, str):
        return v.strip()
    return str(v)


def _to_date(v):
    """宽松解析成 date；失败返回 None。支持 date/datetime/ISO 字符串。"""
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = _s(v)
    if len(s) < 8:
        return None
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        return None


def _to_float(v):
    s = _s(v)
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _is_amount_field(name):
    low = name.lower()
    if low.endswith("_pct") or low.endswith("_rate") or low.endswith("_ratio"):
        return False
    if "count" in low or "qty" in low or "days" in low or "months" in low:
        return False
    if low in ("amount_unit", "budget_basis", "budget_currency", "budget_method",
               "budget_source", "cost_method", "cost_nature", "cost_type",
               "cost_model", "cost_driver", "cost_bearer", "cost_status",
               "cost_period", "cost_source", "revenue_type", "pay_type",
               "pay_method", "pay_channel", "pay_status", "payment_type",
               "payment_method", "payment_status", "price_type", "price_status"):
        return False  # 这些是枚举/编码字段，只是名字里带词根
    return any(h in low for h in AMOUNT_HINTS)


def _dict_dtype(code, fld):
    """取字典里该字段的数据类型；取不到返回空串。"""
    mod = _MODULE_OF.get(code)
    if mod is None:
        return ""
    for f in mod.FIELDS.get(code, []):
        if f[1] == fld:
            return f[2] or ""
    return ""


def _dict_rule(code, fld):
    """取字典里该字段的业务说明（第 6 元素），拿不到返回空串。

    数值校验必须看字典口径：同一个 `_rate` 后缀在字典里可能是
    「百分比（×100）」也可能是「人天单价（元）」——只看字段名会误判。
    """
    mod = _MODULE_OF.get(code)
    if mod is None:
        return ""
    for f in mod.FIELDS.get(code, []):
        if f[1] == fld:
            return f[5] or ""
    return ""


# 业务上允许为负的金额字段：差额、调整、冲销、汇兑损益、退税
_SIGNED_AMOUNT_HINTS = ("diff", "variance", "adjust", "rounding", "net_change",
                        "gain_loss", "fx_", "rebate", "refund")

# 整列可以出现负值的金额字段（不是差额字段，但业务上负值合法）：
# 财务报表的「应交税费」在进项大于销项时为负、亏损期「净利润」为负、
# 「货币资金」不会为负但报表口径允许红字调整。这类字段报负值属误判。
_SIGNED_AMOUNT_FIELDS = {"current_amount", "prior_amount", "ytd_amount"}


def _is_pct_field(name):
    low = name.lower()
    return low.endswith("_pct") or low.endswith("pct") or low.endswith("_percent")


def _is_rate_field(name):
    low = name.lower()
    if _is_pct_field(name):
        return False
    return low.endswith("_rate") or low.endswith("rate")


def _is_pct_by_rule(name, rule):
    """字典里 *_rate 实际是百分数口径（记 6 表示 6%，不是 0.06）。

    三种判据：
    ① 明说「×100 / 百分数 / 百分点」
    ② 写明区间上界 > 1（如「0-100，电子设备一般 0-5%」）
    ③ 枚举值是大于 1 的数（如「枚举:0/1/3/5/6/9/13」是税率百分数）
    """
    if not rule:
        return False
    if ("×100" in rule or "百分数" in rule or "百分点" in rule):
        return True
    if re.search(r"0\s*[-–~]\s*100", rule[:20]) or "占合同额" in rule:
        return True
    vals = _parse_enum(rule)
    if vals:
        nums = [_to_float(v) for v in vals]
        nums = [x for x in nums if x is not None]
        if nums and max(nums) > 1:
            return True
    return False


def _is_price_by_rule(name, rule):
    """字典明确写「单价/元/费」的 *_rate 实际是金额口径（人天单价、费率折算）。"""
    if not rule:
        return False
    # 讲师课酬（元/小时）、人天单价这类字段名带 _rate，但字典口径是金额。
    # 判据取字典原文的措辞，而不是靠字段名后缀猜。
    return ("单价" in rule or "元/" in rule or "每小时" in rule
            or "每日" in rule or "按合同或成本加成率计算" in rule
            or "定额" in rule or "按等级" in rule
            or "按天结算" in rule or "按次结算" in rule)


def _is_diff_by_rule(rule):
    """字典写明是「A−B」型差值（如偏差率=执行率−时间进度率）的，不是 0-1 比率。

    这类字段的合法区间是 [-1, 1]（或 -100~100），把负值判成越界是审计器的错。
    """
    if not rule:
        return False
    # 只认字典明说"正为超前/负为滞后/两者之差"这类语义；
    # 不能因为公式里出现减号就当成差值字段（(A-B)/C 仍是比率）。
    return ("正为" in rule or "负为" in rule
            or "之差" in rule or "差值" in rule or "差额率" in rule)


def _pct_soft(rule):
    """字典写明是「计算:…×100」的派生百分数：允许 >100（超额）与负值（下降/节约）。

    这类字段的合同不是 [0,100]，而是「数量级合理」——超过 300% 基本是口径
    算错（分母取错、重复累加），这才是要报的。
    """
    return bool(rule) and ("×100" in rule or "百分数" in rule)


# ================================================================ 枚举解析
def _norm_enum(v):
    """枚举值归一化：去空白、去全/半角括号注释、去尾随说明。

    字典里同一个取值可能写成「准实验（前后对比）」而数据里写「准实验」，
    也可能反过来。归一化后两侧才能比较。
    """
    s = _s(v)
    s = re.sub(r"[（(][^）)]*[）)]", "", s)
    # 字典里常把"字面空值"写成「无」「不适用」这类带直角引号的形式，
    # 引号本身不是取值的一部分，不剥掉会判成漂移。
    s = s.strip("「」『』“”\"'")
    s = s.strip(" ，,。;；")
    return s


# 字典自身的笔误：字段类型是金额/比率，业务说明里却写了"枚举:"。
# 这类字段不可能是枚举，审计跳过枚举校验，改为数值范围校验。
# 字典侧口径不完备、但数据取值必然如此的字段（不是数据错误）：
# - PDT29 的四个成本字段被误写成"枚举:第三方服务/…"，金额不可能枚举
# - POP19.certified_level：字典只写 L1-L5，但布尔型技能（POP18.level_scale
#   =「布尔型（会/不会）」）客观上只有 Y/N 两种取值，同表的 self_level /
#   manager_level 都已明确允许 Y/N，此处属字典漏写
_ENUM_FALSE_POSITIVE = {
    ("POP19", "certified_level"),
    # FIN28.tax_rate 字典只列了流转税与所得税率（0/1/3/5/6/9/13/15/25），
    # 漏了附加税种：城市维护建设税 7%/5%/1%（按地区）、地方教育附加 2%。
    # 数据里的 7.0 与 2.0 是这两个税种的合法税率，不是漂移。
    ("FIN28", "tax_rate"),
    ("PDT29", "other_cost"),
    ("PDT29", "cloud_cost"),
    ("PDT29", "labor_cost"),
    ("PDT29", "channel_cost"),
}

# 有些 *_rate 字段的字典口径本身就允许超过 1，不是 [0,1] 的占比。
# PDT27.budget_burn_rate 原文写「>1 表示加速燃尽」——燃尽率按定义就是
# 消耗/应消耗，1.0 是名义速率，2.0 是两倍速燃尽，按 [0,1] 卡会把真实
# 的加速燃尽压掉，SRE 的多窗口告警看板就没有输入了。
_RATE_GT1_OK = {
    ("PDT27", "budget_burn_rate"),
}


def _parse_enum(rule):
    """从字典的"业务说明"里解析出枚举值清单；不是枚举字段返回 None。

    兼容写法：`枚举:甲/乙/丙；…`、`枚举：甲、乙；…`。
    以下都不算枚举清单，直接返回 None（避免造出假漂移）：
    - 数值区间写法 `枚举:1-12`
    - 复合单位写法 `枚举:元/人/月/元/人/季/…`（切开后有重复词）
    分号后的补充段只在形如「…为 A/B」且右侧是短清单时并入（如「布尔型技能为 Y/N」）；
    「P0 为最高，须当日响应」这类是说明文字，不能当成取值。
    """
    if not rule:
        return None
    if "枚举" not in rule[:24]:
        return None
    m = re.search(r"枚举\s*[:：]\s*([^。\n]+)", rule)
    if not m:
        return None
    body = m.group(1)
    segs = [x.strip() for x in re.split(r"[；;]", body) if x.strip()]
    if not segs:
        return None
    head = segs[0]
    if re.fullmatch(r"\d+\s*[-–~至]\s*\d+", head):
        return None                       # 数值区间，不是枚举
    # 先剥掉括号内的补充说明再切分：字典里 `用量(CPU小时、GB月、GB流量)`
    # 的顿号在括号内，是枚举值的注脚而不是分隔符，直接切会造出三个假枚举。
    head_nb = re.sub(r"[（(][^）)]*[）)]", "", head).strip() or head
    parts = [x.strip() for x in re.split(r"[/／、]", head_nb) if x.strip()]
    if len(parts) != len(set(parts)):
        return None                       # 复合单位，切开后有重复词
    # 「A/B测试」这类取值本身含斜杠：单个 ASCII 字母 + 紧跟的多字符片段应合并回去，
    # 否则会被切成「A」和「B测试」两个假枚举。纯字母对（Y/N、S/A）不合并。
    merged, i = [], 0
    while i < len(parts):
        cur = parts[i]
        if (len(cur) == 1 and cur.isascii() and cur.isalpha()
                and i + 1 < len(parts) and len(parts[i + 1]) > 1
                and re.match(r"[A-Za-z0-9]", parts[i + 1])
                and re.search(r"[^\x00-\x7f]", parts[i + 1])):
            merged.append(cur + "/" + parts[i + 1])
            i += 2
            continue
        merged.append(cur)
        i += 1
    out, seen = [], set()
    for p in merged:
        raw = p
        p = _norm_enum(p)
        if not p or p in seen:
            continue
        if len(raw) > 40 or "=" in p or "<" in p or ">" in p:
            return None                   # 明显是表达式，不是枚举清单
        out.append(p)
        seen.add(p)
    # 补充段：仅收「…为 <短清单>」，且叙述性开头一律跳过
    _PROSE_START = ("以", "若", "如", "注", "需", "应", "但", "且", "或", "请",
                    "按", "其", "视", "具", "用", "可", "不", "未", "调整", "其余")
    for seg in segs[1:]:
        if seg.startswith(_PROSE_START):
            continue
        mm = re.search(r"为\s*(.+)$", seg)
        if not mm:
            continue
        tail = mm.group(1).strip()
        if not tail or len(tail) > 8 or re.search(r"[，,。：:]", tail):
            continue
        for p in re.split(r"[/／、]", tail):
            p = _norm_enum(p.strip())
            if p and p not in seen and len(p) <= 20:
                out.append(p)
                seen.add(p)
    # 「电子设备36/服务器60/办公家具60」这类枚举把类别与月数写在一起，
    # 数据侧只记数字，尾随数字必须一并收为合法值，否则整列误报漂移。
    for p in list(out):
        mm = re.match(r"^\D+(\d+(?:\.\d+)?)$", p)
        if mm and mm.group(1) not in seen:
            out.append(mm.group(1))
            seen.add(mm.group(1))
    # 枚举清单之外补充的哨兵取值，例如「不灰度填 1.0000」——1.0000 同样合法
    for extra in re.findall(r"填\s*([\d.]+)", rule):
        if extra not in seen:
            out.append(extra)
            seen.add(extra)
    return out if len(out) >= 2 else None


def _enum_registry():
    """把 7 个域字典里所有枚举字段整理成 {(表编码, 字段): (允许值集合, 是否数值型)}。"""
    out = {}
    for code, meta in registry.META.items():
        mod = _MODULE_OF.get(code)
        if mod is None:
            continue
        for f in mod.FIELDS.get(code, []):
            name, rule, dtype = f[1], f[5], (f[2] or "")
            if name.endswith("_json") or "JSON" in dtype:
                continue
            if (code, name) in _ENUM_FALSE_POSITIVE:
                continue
            vals = _parse_enum(rule)
            if vals:
                numeric = dtype.startswith(("整数", "小数", "布尔"))
                out[(code, name)] = ({_norm_enum(v) for v in vals}, numeric)
    return out


# 表编码 → 所属域模块（延迟导入，避免 import 顺序问题）
_MODULE_OF = {}


def _build_module_index():
    if _MODULE_OF:
        return
    try:
        import people_core, people_ops, project_domain, business_domain
        import product_domain, finance_domain, strategy_domain
    except ImportError as exc:                              # pragma: no cover
        print(f"  · 字典模块导入失败（枚举检查降级）：{exc}")
        return
    for mod in (people_core, people_ops, project_domain, business_domain,
                product_domain, finance_domain, strategy_domain):
        for t in getattr(mod, "TABLES", []):
            _MODULE_OF[t["code"]] = mod


# ================================================================ 审计主体
class Auditor:
    def __init__(self, tables, ctx):
        self.tables = tables
        self.ctx = ctx or {}
        self.errors = []
        self.warnings = []
        self.stats = {}
        self.lines = []          # 报告正文（Markdown）
        self._pk_cache = {}
        self._impact = {}        # {结论行: 显式声明的受影响行数}

    # ---------------- 记录 ----------------
    def err(self, item, msg, samples=None, impact=None):
        line = f"{item} {msg}"
        self.errors.append(line)
        if impact is not None:
            self._impact[line] = impact
        self._emit("❌", item, msg, samples)

    def warn(self, item, msg, samples=None, impact=None):
        line = f"{item} {msg}"
        self.warnings.append(line)
        if impact is not None:
            self._impact[line] = impact
        self._emit("⚠️", item, msg, samples)

    def ok(self, item, msg):
        self._emit("✅", item, msg, None)

    @staticmethod
    def _kv(d, limit=6):
        """把 {名称: 数值} 压成 `a=3、b=5` 的短串，用于一行内带数字。"""
        items = list(d.items())[:limit]
        return "、".join(f"`{k}`={v}" for k, v in items)

    def _emit(self, mark, item, msg, samples):
        self.lines.append(f"- {mark} **{item}** {msg}")
        if samples:
            shown = "、".join(f"`{x}`" for x in list(samples)[:SAMPLE_N])
            self.lines.append(f"  - 示例：{shown}")

    def head(self, text):
        self.lines.append("")
        self.lines.append(f"## {text}")
        self.lines.append("")

    # ---------------- 主键集合 ----------------
    def pk_index(self, code):
        """目标表主键值集合（带缓存）。"""
        if code in self._pk_cache:
            return self._pk_cache[code]
        pk = _pk_name(code)
        vals = set()
        if pk:
            for r in _rows(self.tables, code):
                v = _s(r.get(pk))
                if v:
                    vals.add(v)
        self._pk_cache[code] = vals
        return vals

    # ================================================ Z 表覆盖率
    def check_coverage(self):
        """字典有 259 张表，只审已生成的那些等于漏审——必须先看缺了哪些。

        之前所有检查都只遍历 self.tables（已生成的表），68 张表一行没生成
        却一条错误都不报，这是审计器自身最大的盲区。
        """
        self.head("Z. 表覆盖率")
        all_codes = set(registry.META.keys())
        have = {c for c in self.tables if _rows(self.tables, c)}
        missing = sorted(all_codes - have)

        by_dom = collections.Counter()
        for c in missing:
            by_dom[registry.META[c].get("domain") or c[:3]] += 1
        total = len(all_codes)
        rate = (len(have) / total * 100) if total else 0.0

        if missing:
            self.err("Z1 表覆盖",
                     f"字典 {total} 张表，已生成 {len(have)} 张，覆盖率 {rate:.1f}%，"
                     f"缺 {len(missing)} 张（{self._kv(by_dom)}）",
                     [f"{c} {registry.META[c].get('cn', '')}" for c in missing[:12]],
                     impact=len(missing))
        else:
            self.ok("Z1 表覆盖", f"字典 {total} 张表全部已生成（100%）")

        # 生成了但根本没记录的表（空 rows）单独点出来，它和"没生成"是两回事：
        # 前者说明注册了却写不出数据，后者说明模块压根没写。
        empty = sorted(c for c in self.tables if not _rows(self.tables, c))
        if empty:
            self.err("Z2 空表", f"{len(empty)} 张表已注册但零行：{self._kv(collections.Counter(empty), 8)}",
                     [f"{c} {registry.META.get(c, {}).get('cn', '')}" for c in empty[:12]],
                     impact=len(empty))
        else:
            self.ok("Z2 空表", "无已注册但零行的表")

    # ================================================ A 主键
    def check_pk(self):
        self.head("A. 主键完整性")
        total_tab = 0
        pk_shape_warn = []
        for code in self.tables:
            rows = _rows(self.tables, code)
            if not rows:
                continue
            total_tab += 1
            pk = _pk_name(code)
            if not pk:
                self.err(f"A0 {code}", "registry 未登记主键", None)
                continue
            vals = [_s(r.get(pk)) for r in rows]
            empties = [i for i, v in enumerate(vals) if not v]
            if empties:
                self.err(f"A1 {code}.{pk}", f"主键为空 {len(empties)}/{len(rows)} 行",
                         [f"行#{i+2}" for i in empties])
            cnt = collections.Counter(v for v in vals if v)
            dups = {k: n for k, n in cnt.items() if n > 1}
            if dups:
                self.err(f"A2 {code}.{pk}",
                         f"主键重复 {len(dups)} 个值 / 影响 "
                         f"{sum(n - 1 for n in dups.values())} 行",
                         list(dups))
            # A3 形态
            pat = PK_PATTERNS.get(pk)
            good = [v for v in vals if v]
            if pat:
                bad = [v for v in good if not re.fullmatch(pat, v)]
                if bad:
                    self.err(f"A3 {code}.{pk}",
                             f"不符合命名规范 `{pat}`：{len(bad)}/{len(good)} 行",
                             bad)
            elif good:
                # 未登记的主键：退化为"形态一致性"检查（前缀字母一致 + 数字定宽一致）。
                # 业务码（事件名、科目编码、复合键）本来就形态多样，不逐个报，
                # 先收集后归并成一条，避免几十条 A3 淹掉报告。
                shapes = {(re.sub(r"\d", "#", v)) for v in good}
                if len(shapes) > 1:
                    pk_shape_warn.append((code, pk, len(shapes),
                                          sorted(shapes)[:3]))
        if pk_shape_warn:
            pk_shape_warn.sort(key=lambda x: -x[2])
            self.lines.append(
                f"- ℹ️ **A3b 业务码形态** {len(pk_shape_warn)} 个未登记主键是业务编码"
                f"（事件名/科目编码/复合键），形态本就多样，不判错："
                + "、".join(f"{c}.{p}({n} 种)" for c, p, n, _ in pk_shape_warn[:8])
                + ("…" if len(pk_shape_warn) > 8 else ""))
        self.ok("A4 覆盖", f"{total_tab} 张非空表全部完成主键检查")

    # ================================================ B 外键
    def check_fk(self):
        self.head("B. 外键引用完整性")
        checked = 0
        for fk, target in FK_MAP.items():
            if target not in self.tables or not _rows(self.tables, target):
                self.warn(f"B0 {fk}→{target}",
                          "目标表未生成，跳过引用检查（待该域接入后自动生效）")
                continue
            for code in self.tables:
                rows = _rows(self.tables, code)
                if not rows:
                    continue
                fields = set(rows[0].keys())
                if fk not in fields:
                    continue
                # 重载键：同一字段名在不同表里指向不同主表。
                tgt = FK_OVERRIDE.get((code, fk), target)
                if tgt == code:
                    continue          # 本表主键，不是外键
                pool = self.pk_index(tgt)
                if not pool:
                    continue
                hit = [r for r in rows if _s(r.get(fk))]
                if not hit:
                    continue
                checked += 1
                sentinel = FK_SENTINEL.get(fk, ())
                bad = [r for r in hit
                       if _s(r.get(fk)) not in pool
                       and _s(r.get(fk)) not in sentinel]
                if bad:
                    self.err(f"B1 {code}.{fk}→{tgt}",
                             f"孤儿记录 {len(bad)}/{len(hit)} 行"
                             f"（{len(bad)/len(hit)*100:.2f}%）",
                             sorted({_s(r.get(fk)) for r in bad}))
                else:
                    self.lines.append(
                        f"- ✅ **B1 {code}.{fk}→{tgt}** {len(hit)}/{len(hit)} 全部命中")
        # 自关联：上级/经理必须存在于员工主数据
        emp_pool = self.pk_index("PPL01")
        if emp_pool:
            for code, fld in (("PPL01", "direct_manager_id"),
                              ("PPL11", "manager_emp_id"),
                              ("ORG02", "org_owner_emp_id"),
                              ("ORG02", "hrbp_emp_id"),
                              ("ORG13", "hrg_emp_id"),
                              ("PRJ01", "pm_emp_id"),
                              ("PRJ01", "sponsor_emp_id")):
                rows = _rows(self.tables, code)
                if not rows or fld not in rows[0]:
                    continue
                hit = [r for r in rows if _s(r.get(fld))]
                bad = [r for r in hit if _s(r.get(fld)) not in emp_pool]
                if bad:
                    self.err(f"B2 {code}.{fld}→PPL01",
                             f"指向不存在员工 {len(bad)}/{len(hit)} 行",
                             sorted({_s(r.get(fld)) for r in bad}))
            # 上级=本人
            rows = _rows(self.tables, "PPL11")
            selfloop = [r for r in rows
                        if _s(r.get("manager_emp_id")) == _s(r.get("emp_id"))]
            if selfloop:
                self.err("B3 PPL11", f"自己汇报给自己 {len(selfloop)} 行",
                         [f"{_s(r.get('emp_id'))}@{_s(r.get('start_date'))}"
                          for r in selfloop])
            else:
                self.ok("B3 PPL11", "无自环汇报关系")
        self.ok("B4 覆盖", f"{checked} 个外键字段完成引用检查")

    # ================================================ C 时间
    def check_time(self):
        self.head("C. 时间合理性")
        early = collections.Counter()
        early_sample = collections.defaultdict(list)
        late = collections.Counter()
        late_sample = collections.defaultdict(list)
        bad_pair = collections.Counter()
        pair_sample = collections.defaultdict(list)

        for code in self.tables:
            rows = _rows(self.tables, code)
            if not rows:
                continue
            fields = list(rows[0].keys())
            dfields = [f for f in fields
                       if f.endswith("_date") or f in ("date", "biz_date",
                                                       "stat_date", "snapshot_date")]
            for f in dfields:
                if code in EARLY_EXEMPT_TABLES or f in EARLY_EXEMPT_FIELDS:
                    early_ok = True
                else:
                    early_ok = False
                future_ok = (f.startswith(FUTURE_OK_PREFIXES)
                             or f in FUTURE_OK_FIELDS
                             or (code, f) in FUTURE_OK_TABLE_FIELDS)
                for r in rows:
                    d = _to_date(r.get(f))
                    if d is None:
                        continue
                    key = f"{code}.{f}"
                    if not early_ok and d < FOUNDED:
                        early[key] += 1
                        if len(early_sample[key]) < SAMPLE_N:
                            early_sample[key].append(f"{_s(r.get('emp_id') or r.get('project_code') or '')}@{d}")
                    if not future_ok and d > REF_DATE:
                        late[key] += 1
                        if len(late_sample[key]) < SAMPLE_N:
                            late_sample[key].append(f"{_s(r.get('emp_id') or r.get('project_code') or '')}@{d}")
            # C3 区间方向
            for s_f in dfields:
                low = s_f[:-5] if s_f.endswith("_date") else None
                if not low:
                    continue
                if not any(low.startswith(p) or low == p for p in PAIR_PREFIXES):
                    continue
                stem = low
                for suffix in ("start", "begin", "open", "join", "valid_from", "effective_start"):
                    if stem.startswith(suffix):
                        stem = stem[len(suffix):].lstrip("_")
                        break
                cand = [f"{stem}_end_date", f"{stem}_expire_date", f"{stem}_expiry_date",
                        f"{stem}_finish_date", f"{stem}_close_date", f"{stem}_leave_date"]
                if not stem:
                    cand = [f for f in dfields if f.endswith("_date")
                            and f not in (s_f,) and f.split("_")[-2] in END_WORDS]
                e_f = next((c for c in cand if c in fields and c != s_f), None)
                if not e_f:
                    continue
                for r in rows:
                    a, b = _to_date(r.get(s_f)), _to_date(r.get(e_f))
                    if a is None or b is None or b.year >= 2099:
                        continue
                    if a > b:
                        key = f"{code}.{s_f} > {e_f}"
                        bad_pair[key] += 1
                        if len(pair_sample[key]) < SAMPLE_N:
                            pair_sample[key].append(f"{a}→{b}")

        if early:
            for k, n in early.most_common():
                self.err(f"C1 {k}", f"早于公司成立日 {FOUNDED}：{n} 行",
                         early_sample[k])
        else:
            self.ok("C1 下界", f"无日期早于 {FOUNDED}（教育/工作经历/证件有效期已豁免）")

        if late:
            for k, n in late.most_common(12):
                self.err(f"C2 {k}", f"晚于基准日 {REF_DATE}：{n} 行", late_sample[k])
        else:
            self.ok("C2 上界", f"无事实日期晚于 {REF_DATE}")

        if bad_pair:
            for k, n in bad_pair.most_common():
                self.err(f"C3 {k}", f"开始日 > 结束日：{n} 行", pair_sample[k])
        else:
            self.ok("C3 区间", "start_date ≤ end_date 全部成立")

    # ================================================ D 数值
    def check_number(self):
        self.head("D. 数值合理性")
        _build_module_index()
        neg = collections.Counter()
        neg_sample = collections.defaultdict(list)
        pct_bad = collections.Counter()
        pct_sample = collections.defaultdict(list)
        rate_bad = collections.Counter()
        rate_sample = collections.defaultdict(list)
        price_like = {}          # {code.fld: 判定依据}，用于把误报降级成提示

        for code in self.tables:
            rows = _rows(self.tables, code)
            if not rows:
                continue
            for f in rows[0].keys():
                rule = _dict_rule(code, f)
                low = f.lower()
                # 字典写「×100/百分数」的 *_rate 走 0-100 口径
                is_pct = _is_pct_field(f) or (
                    _is_rate_field(f) and _is_pct_by_rule(f, rule))
                is_rate = (_is_rate_field(f) and not is_pct
                           and not _is_diff_by_rule(rule))
                is_amt = _is_amount_field(f)
                if is_amt:
                    # 字典正文自己写了「负数表示减少／可为负／允许为负」的，按差额字段处理
                    allow_neg = (any(h in low for h in _SIGNED_AMOUNT_HINTS)
                                 or low in _SIGNED_AMOUNT_FIELDS
                                 or bool(re.search(r"负数表示|可为负|允许为负|为负数",
                                                   rule)))
                    for r in rows:
                        v = _to_float(r.get(f))
                        if v is not None and v < 0:
                            neg[f"{code}.{f}"] += 1
                            if len(neg_sample[f"{code}.{f}"]) < SAMPLE_N:
                                neg_sample[f"{code}.{f}"].append(v)
                    if allow_neg:
                        price_like[f"{code}.{f}"] = "字典口径为差额/调整，允许为负"
                elif is_pct:
                    # 字典口径为「计算:…×100」的派生百分数不设 [0,100] 硬界：
                    # 超额完成 >100、成本节约 <0 都合法，只拦数量级崩掉的值。
                    soft = _pct_soft(rule)
                    lo, hi = (-500, 500) if soft else (0, 100)
                    for r in rows:
                        v = _to_float(r.get(f))
                        if v is not None and not (lo <= v <= hi):
                            pct_bad[f"{code}.{f}"] += 1
                            if len(pct_sample[f"{code}.{f}"]) < SAMPLE_N:
                                pct_sample[f"{code}.{f}"].append(v)
                    if soft:
                        price_like[f"{code}.{f}"] = "字典口径为派生百分数，允许超额/负值"
                elif _is_rate_field(f) and _is_diff_by_rule(rule):
                    # 差值类（偏差率/进度差）合法区间是 [-1,1]，
                    # 给 1.5 的余量容纳极端但合理的超支/滞后。
                    for r in rows:
                        v = _to_float(r.get(f))
                        if v is not None and not (-1.5 <= v <= 1.5):
                            rate_bad[f"{code}.{f}"] += 1
                            if len(rate_sample[f"{code}.{f}"]) < SAMPLE_N:
                                rate_sample[f"{code}.{f}"].append(v)
                    price_like[f"{code}.{f}"] = "字典口径为差值（A−B），允许 ±1.5"
                elif is_rate:
                    if (code, f) in _RATE_GT1_OK:
                        price_like[f"{code}.{f}"] = "字典口径允许 >1（加速消耗）"
                        continue
                    if _is_price_by_rule(f, rule):
                        price_like[f"{code}.{f}"] = "字典口径为单价/费率金额，不是 0-1 比率"
                        continue
                    # 字典口径为「计算:…-…，正为超前」的偏差率可为负，只拦数量级
                    signed = bool(re.search(r"正为|负为|差额|偏差|可为负|允许为负", rule))
                    lo, hi = (-1, 1) if signed else (0, 1)
                    for r in rows:
                        v = _to_float(r.get(f))
                        if v is not None and not (lo <= v <= hi):
                            rate_bad[f"{code}.{f}"] += 1
                            if len(rate_sample[f"{code}.{f}"]) < SAMPLE_N:
                                rate_sample[f"{code}.{f}"].append(v)

        signed_ok = {k: v for k, v in neg.items()
                     if k.split(".", 1)[1].lower() and (
                         any(h in k.split(".", 1)[1].lower()
                             for h in _SIGNED_AMOUNT_HINTS)
                         or k.split(".", 1)[1].lower() in _SIGNED_AMOUNT_FIELDS)
                     or re.search(r"负数表示|可为负|允许为负|为负数",
                                  _dict_rule(*k.split(".", 1)))}
        neg = collections.Counter({k: v for k, v in neg.items() if k not in signed_ok})
        if signed_ok:
            self.lines.append(
                f"- ℹ️ **D1 有符号金额** {len(signed_ok)} 个字段存在负值，但字典口径为"
                f"差额/调整（{self._kv(signed_ok, 4)}），属正常")
        if neg:
            for k, n in neg.most_common(15):
                self.err(f"D1 {k}", f"金额为负：{n} 行", neg_sample[k])
        else:
            self.ok("D1 金额", "金额类字段无负值（差额类已按字典口径豁免）")
        if pct_bad:
            for k, n in pct_bad.most_common(15):
                rng = "[-500,500]" if k in price_like else "[0,100]"
                self.err(f"D2 {k}", f"百分比越界 {rng}：{n} 行", pct_sample[k])
        else:
            self.ok("D2 百分比", "百分比字段全部落在 [0,100]")
        if rate_bad:
            for k, n in rate_bad.most_common(15):
                self.err(f"D3 {k}", f"比率越界 [0,1]：{n} 行（字典口径为比率）",
                         rate_sample[k])
        else:
            self.ok("D3 比率", "_rate 字段全部落在 [0,1]")
        if price_like:
            self.lines.append(
                f"- ℹ️ **D3b 非比率字段** {len(price_like)} 个 *_rate 字段按字典口径是"
                f"单价/金额，已跳过 0-1 校验：{self._kv(price_like, 6)}")

        # D4 单日工时
        found = False
        for code in self.tables:
            rows = _rows(self.tables, code)
            if not rows or "hours" not in rows[0]:
                continue
            found = True
            over = [r for r in rows if (_to_float(r.get("hours")) or 0) > 24]
            if over:
                self.err(f"D4 {code}.hours", f"单条工时 > 24：{len(over)} 行",
                         [r.get("hours") for r in over])
            # 同一人同一天合计
            day = collections.defaultdict(float)
            for r in rows:
                d = _to_date(r.get("work_date") or r.get("attendance_date")
                             or r.get("date"))
                e = _s(r.get("emp_id"))
                h = _to_float(r.get("hours"))
                if d and e and h:
                    day[(e, d)] += h
            over_day = [(k, round(v, 2)) for k, v in day.items() if v > 24]
            if over_day:
                self.err(f"D4 {code} 人日合计", f"单人单日工时 > 24h：{len(over_day)} 组",
                         [f"{e}@{d}={h}" for (e, d), h in over_day[:SAMPLE_N]])
            else:
                self.ok(f"D4 {code}", f"单人单日工时 ≤ 24h（{len(day)} 个员工日）")
        if not found:
            self.warn("D4 工时", "未找到含 hours 的表（考勤/工时域未接入？）")

        # D5 年龄
        rows = _rows(self.tables, "PPL01")
        if rows and "birth_date" in rows[0]:
            ages = []
            for r in rows:
                d = _to_date(r.get("birth_date"))
                if d:
                    ages.append((REF_DATE - d).days / 365.25)
            outside = [a for a in ages if not (18 <= a <= 70)]
            if outside:
                self.err("D5 PPL01 年龄", f"年龄越界 [18,70]：{len(outside)} 人",
                         [round(a, 1) for a in outside])
            else:
                self.ok("D5 年龄", f"{len(ages)} 人年龄 {min(ages):.1f}~{max(ages):.1f} 岁")

    # ================================================ E 唯一性
    def check_unique(self):
        self.head("E. 唯一性")
        specs = [
            ("PPL01", "emp_name", "员工姓名"),
            ("PPL01", "id_no_hash", "身份证哈希"),
            ("PPL01", "mobile_no", "手机号"),
            ("PPL01", "work_email", "工作邮箱"),
            ("PPL01", "emp_no", "工号"),
            ("ORG02", "org_name", "组织名称"),
            ("ORG02", "org_code", "组织编码"),
            ("PRJ01", "project_name", "项目名称"),
        ]
        for code, fld, label in specs:
            rows = _rows(self.tables, code)
            if not rows or fld not in rows[0]:
                continue
            vals = [v for v in (_s(r.get(fld)) for r in rows) if v]
            cnt = collections.Counter(vals)
            dups = {k: n for k, n in cnt.items() if n > 1}
            item = f"E1 {code}.{fld} {label}"
            if dups:
                self.err(item, f"重复 {len(dups)} 个值 / 影响 {sum(n-1 for n in dups.values())} 行"
                               f"（唯一 {len(cnt)}/{len(vals)}）", list(dups))
            else:
                self.ok(item, f"{len(vals)}/{len(vals)} 全唯一")
        # 合同号：多域分散，逐个表看
        for code in self.tables:
            rows = _rows(self.tables, code)
            if not rows:
                continue
            for fld in rows[0].keys():
                if fld in ("contract_no", "contract_code") and "contract" in code.lower():
                    vals = [v for v in (_s(r.get(fld)) for r in rows) if v]
                    cnt = collections.Counter(vals)
                    dups = {k: n for k, n in cnt.items() if n > 1}
                    if dups:
                        self.err(f"E2 {code}.{fld}", f"合同号重复 {len(dups)} 个", list(dups))
                    else:
                        self.ok(f"E2 {code}.{fld}", f"{len(vals)}/{len(vals)} 全唯一")

    # ================================================ F 分布
    def check_distribution(self):
        self.head("F. 关键分布")
        self.stats["table_rows"] = {c: len(_rows(self.tables, c)) for c in self.tables}
        self.stats["total_rows"] = sum(self.stats["table_rows"].values())

        def dist(code, fld, label, top=12):
            rows = _rows(self.tables, code)
            if not rows:
                self.lines.append(f"- ⏳ **{label}** {code} 未生成")
                self.stats.setdefault("dist", {})[label] = {}
                return
            vals = collections.Counter(_s(r.get(fld)) or "(空)" for r in rows)
            total = sum(vals.values())
            self.stats.setdefault("dist", {})[label] = dict(vals)
            self.lines.append(f"- 📊 **{label}**（{code}.{fld}，{total} 行）")
            for k, n in vals.most_common(top):
                self.lines.append(f"  - {k}：{n}（{n/total*100:.1f}%）")

        dist("PPL01", "grade_code", "职级分布")
        dist("PPL01", "employee_category", "用工类别")
        dist("PPL01", "emp_status", "员工状态")
        dist("ORG02", "org_function", "职能分布")
        dist("PRJ01", "lifecycle_status", "项目状态")
        dist("PRJ01", "priority", "项目优先级")
        dist("PRJ07", "milestone_status", "里程碑状态")
        dist("PRJ10", "approval_status", "工时审批状态")
        dist("BIZ01", "customer_size", "客户规模")
        dist("PTL12", "final_grade", "绩效档位")

        # 司龄分布（从 PPL01.service_months 直接分档）
        rows = _rows(self.tables, "PPL01")
        if rows and "service_months" in rows[0]:
            buckets = collections.Counter()
            for r in rows:
                m = _to_float(r.get("service_months"))
                if m is None:
                    continue
                if m < 3:
                    buckets["<3个月"] += 1
                elif m < 6:
                    buckets["3-6个月"] += 1
                elif m < 12:
                    buckets["6-12个月"] += 1
                elif m < 24:
                    buckets["1-2年"] += 1
                elif m < 36:
                    buckets["2-3年"] += 1
                elif m < 60:
                    buckets["3-5年"] += 1
                else:
                    buckets["5年+"] += 1
            self.stats.setdefault("dist", {})["司龄分布"] = dict(buckets)
            total = sum(buckets.values())
            self.lines.append(f"- 📊 **司龄分布**（PPL01.service_months，{total} 人）")
            for k in ("<3个月", "3-6个月", "6-12个月", "1-2年", "2-3年", "3-5年", "5年+"):
                n = buckets.get(k, 0)
                self.lines.append(f"  - {k}：{n}（{n/total*100:.1f}%）")

    # ================================================ G 字典契约
    def check_contract(self):
        self.head("G. 与 v1.0 字典的一致性")
        _build_module_index()
        enums = _enum_registry()
        drift = 0
        near_total = 0
        near_detail = {}
        detail = {}          # {表编码: [(字段, 坏行数, 总行数, 取值种数, 样例)]}
        for (code, fld), (allowed, numeric) in sorted(enums.items()):
            rows = _rows(self.tables, code)
            if not rows or fld not in rows[0]:
                continue
            vals = collections.Counter(_s(r.get(fld)) for r in rows)
            vals.pop("", None)
            if not vals:
                continue

            def _hit(v):
                """返回 "exact" / "near" / None。

                exact：归一化后完全一致
                near ：数据侧只是把字典值加了括号注释或少写了修饰词
                       （字典「红色严重」vs 数据「红色(严重)」），属措辞差异，
                       不算违反枚举契约，但要让作者知道口径没对齐。
                """
                nv = _norm_enum(v)
                if numeric:
                    f = _to_float(nv)          # 0.8 与 0.80 视为同值
                    if f is None:
                        return None
                    for a in allowed:
                        fa = _to_float(a)
                        if fa is not None and abs(f - fa) < 1e-9:
                            return "exact"
                    # 量纲差 100 倍（数据记 0.03、字典记 3）属同一档位但单位不一致，
                    # 报 near：口径能对齐，但按字典值直接过滤会漏行。
                    for a in allowed:
                        fa = _to_float(a)
                        if fa is None or fa == 0:
                            continue
                        if abs(f - fa * 100) < 1e-9 or abs(f * 100 - fa) < 1e-9:
                            return "near"
                    return None
                if nv in allowed:
                    return "exact"
                if len(nv) >= 2:
                    hits = [a for a in allowed
                            if len(a) > len(nv) and (a.startswith(nv) or a.endswith(nv))]
                    if len(hits) == 1:
                        return "near"
                return None

            bad, near = {}, {}
            for k, n in vals.items():
                h = _hit(k)
                if h == "exact":
                    continue
                (bad if h is None else near)[k] = n
            if near:
                near_total += sum(near.values())
                near_detail.setdefault(code, []).append(
                    (fld, sum(near.values()), sum(vals.values()),
                     [f"{k}(×{n})" for k, n in
                      sorted(near.items(), key=lambda x: -x[1])[:3]]))
            if bad:
                drift += 1
                # 按表归并：同一张表十几个字段各自漂移，逐字段报会把报告淹掉。
                # 表级一行给出影响面，字段明细进附录。
                detail.setdefault(code, []).append(
                    (fld, sum(bad.values()), sum(vals.values()), len(bad),
                     [f"{k}(×{n})" for k, n in
                      sorted(bad.items(), key=lambda x: -x[1])[:3]]))
        if drift == 0:
            self.ok("G1 枚举", f"{len(enums)} 个枚举字段全部符合字典")
        else:
            for code, items in sorted(detail.items(), key=lambda kv: -len(kv[1])):
                items.sort(key=lambda x: -x[1])
                worst = items[0]
                self.err(f"G1 {code} 枚举漂移",
                         f"{len(items)} 个字段取值不在字典枚举内，最重的是 "
                         f"{worst[0]}（{worst[1]}/{worst[2]} 行，{worst[3]} 种取值）",
                         [f"{i[0]}:{'/'.join(i[4])}" for i in items[:SAMPLE_N]])
            self.lines.append(
                f"- 小结：{len(enums)} 个枚举字段中 {drift} 个存在取值漂移"
                f"（涉及 {len(detail)} 张表，违反 v1.0 字典的业务说明契约）")
        if near_detail:
            for code, items in sorted(near_detail.items(),
                                      key=lambda kv: -sum(i[1] for i in kv[1])):
                items.sort(key=lambda x: -x[1])
                self.warn(f"G1b {code} 枚举措辞",
                          f"{len(items)} 个字段的取值是字典枚举的加注/简写变体"
                          f"（口径相同但字面不同，按字典过滤会漏行）",
                          [f"{i[0]}={'/'.join(i[3])}" for i in items[:6]])

        # G2 必填非空（字典必填=Y 的字段）
        missing = collections.Counter()
        missing_sample = collections.defaultdict(list)
        cond_missing = collections.Counter()
        cond_sample = collections.defaultdict(list)
        for code, meta in registry.META.items():
            rows = _rows(self.tables, code)
            if not rows:
                continue
            mod = _MODULE_OF.get(code)
            if mod is None:
                continue
            flds_def = mod.FIELDS.get(code, [])
            req = {f[1] for f in flds_def if f[3] == "Y"}
            cond = {f[1] for f in flds_def if f[3] == "C"}
            for fld in req & set(rows[0].keys()):
                for i, r in enumerate(rows):
                    # 组织树根节点没有上级是客观事实，不是数据缺失
                    if (code, fld) == ("PPL11", "manager_emp_id") \
                            and _s(r.get("reporting_depth")) in ("1", "1.0"):
                        continue
                    # 组织变更若不涉及跨主体，发起人可为空（字典标 Y 是简化）
                    if (code, fld) == ("ORG04", "initiator_emp_id") \
                            and not _s(r.get("is_entity_changed")) in ("1", "1.0"):
                        continue
                    if not _s(r.get(fld)):
                        key = f"{code}.{fld}"
                        missing[key] += 1
                        if len(missing_sample[key]) < SAMPLE_N:
                            missing_sample[key].append(f"行#{i+2}")
            # 条件必填 C：不判错，只提示"有多少行留空、需由业务确认条件是否成立"
            for fld in cond & set(rows[0].keys()):
                n = sum(1 for r in rows if not _s(r.get(fld)))
                if 0 < n < len(rows):
                    key = f"{code}.{fld}"
                    cond_missing[key] = n
                    if len(cond_sample[key]) < SAMPLE_N:
                        cond_sample[key].append(f"{n}/{len(rows)} 行留空")
        if missing:
            for k, n in missing.most_common(20):
                self.err(f"G2 {k}", f"字典必填(Y)但为空：{n} 行", missing_sample[k])
        else:
            self.ok("G2 必填", "字典标记为必填(Y)的字段无空值")
        if cond_missing:
            self.lines.append(
                f"- ℹ️ **G2b 条件必填** {len(cond_missing)} 个 必填=C 的字段存在留空，"
                f"需逐条确认触发条件是否成立（其中部分为空属正常，如"
                f"`termination_type` 仅离职员工必填）")
            for k, n in list(cond_missing.items())[:8]:
                self.lines.append(f"  - `{k}`：{n} 行留空")

    # ================================================ H 口径一致性
    def check_consistency(self):
        self.head("H. 派生字段与口径一致性")

        # H1 SCD2 开放区间哨兵：字典要求"当前有效段 expire_date=2099-12-31"
        scd = [("PPL09", "assignment_status", ("生效", "在任"), "expire_date"),
               ("PPL11", "relation_status", ("生效", "有效"), "expire_date"),
               ("ORG03", "is_current", ("1", 1, "1.0"), "expire_date"),
               ("ORG13", "binding_status", ("生效", "有效"), "expire_date")]
        for code, flag, actives, exp in scd:
            rows = _rows(self.tables, code)
            if not rows:
                continue
            cur = [r for r in rows if _s(r.get(flag)) in {_s(a) for a in actives}]
            if not cur:
                continue
            empty = [r for r in cur if not _s(r.get(exp))]
            notsent = [r for r in cur if _s(r.get(exp))
                       and _to_date(r.get(exp)) != OPEN_END]
            if notsent or empty:
                self.err(f"H1 {code}.{exp}",
                         f"当前有效行未使用哨兵 {OPEN_END}：空值 {len(empty)} 行、"
                         f"非哨兵 {len(notsent)} 行 / 共 {len(cur)} 行",
                         sorted({_s(r.get(exp)) or "(空)" for r in cur})[:SAMPLE_N])
            else:
                self.ok(f"H1 {code}.{exp}", f"{len(cur)} 条当前有效行均为 2099-12-31")

        # H2 派生字段活性：这些字段应当由事实表回算，全 0 = 没算
        derive = [
            ("ORG02", "current_headcount", "PPL09 当前在任主职去重人数"),
            ("ORG07", "incumbent_count", "PPL09 基准日在岗人数"),
            ("ORG03", "approved_headcount", "ORG05/ORG02 编制"),
            ("PRJ08", "actual_fte", "PRJ10 工时回算"),
            ("PRJ10", "labor_cost_amount", "hours×小时成本×分摊比例"),
            ("PPL01", "social_service_months", "PPL20 各段工作月数 + 司龄"),
        ]
        for code, fld, why in derive:
            rows = _rows(self.tables, code)
            if not rows or fld not in rows[0]:
                continue
            nums = [_to_float(r.get(fld)) for r in rows]
            nums = [n for n in nums if n is not None]
            if not nums:
                continue
            if all(n == 0 for n in nums):
                self.err(f"H2 {code}.{fld}",
                         f"派生字段全为 0（应为：{why}）——下游按此字段取数会全部落空",
                         None, impact=len(rows))
            else:
                self.lines.append(
                    f"- ✅ **H2 {code}.{fld}** 非零 {sum(1 for n in nums if n)}/{len(nums)} 行"
                    f"（{why}）")

        # H2b 组织人数合计 vs 员工数（只统计叶子组织，避免 rollup 重复计入）
        org_rows = _rows(self.tables, "ORG02")
        emp_rows = _rows(self.tables, "PPL01")
        if org_rows and emp_rows:
            def _is_leaf(r):
                v = _s(r.get("is_rollup")).lower()
                return v in ("0", "false", "")
            leaves = [r for r in org_rows if _is_leaf(r)]
            cur_hc = sum(_to_float(r.get("current_headcount")) or 0 for r in leaves)
            appr = sum(_to_float(r.get("approved_headcount")) or 0 for r in leaves)
            if appr and not (0.6 <= len(emp_rows) / appr <= 1.6):
                self.warn("H2b ORG02 编制合计",
                          f"叶子组织（is_rollup=0，{len(leaves)} 个）approved_headcount "
                          f"合计 {appr:.0f}，在册员工 {len(emp_rows)} 人（编制利用率 "
                          f"{len(emp_rows)/appr*100:.0f}%，合理区间 60%~160%）")
            elif appr:
                self.ok("H2b ORG02 编制合计",
                        f"叶子编制 {appr:.0f} vs 在册 {len(emp_rows)}（利用率 "
                        f"{len(emp_rows)/appr*100:.0f}%）")
            if cur_hc:
                self.lines.append(
                    f"  - 叶子组织 current_headcount 合计 {cur_hc:.0f} / 在册 {len(emp_rows)}")

        # H3 编制占用标记：字典要求兼任/借调/实习 is_headcount_occupied=0
        rows = _rows(self.tables, "PPL09")
        if rows and "assignment_type" in rows[0]:
            bad = [r for r in rows
                   if _s(r.get("assignment_type")) in ("兼任", "兼职", "借调", "实习", "代理")
                   and _s(r.get("is_headcount_occupied")) in ("1", "1.0", "True")]
            if bad:
                self.warn("H3 PPL09.is_headcount_occupied",
                          f"兼任/借调/实习仍标记占用编制：{len(bad)} 行"
                          f"（会使编制满足率分母虚高）",
                          [f"{_s(r.get('emp_id'))}/{_s(r.get('assignment_type'))}" for r in bad])

        # H4 FTE 不超配：同一人同期在册项目 FTE 之和应 ≤ 1（或 100，看量纲）
        rows = _rows(self.tables, "PRJ08")
        if rows and "planned_fte" in rows[0]:
            # 量纲自适应：字典允许 0~1 小数或 0~100 百分数两种写法，
            # 先看全表最大值落在哪个区间，再决定上限（否则 100 会误判成超配 100 倍）。
            vals = [v for v in (_to_float(r.get("planned_fte")) for r in rows)
                    if v is not None]
            cap = 100.0 if vals and max(vals) > 1.5 else 1.0
            acc = collections.defaultdict(float)
            for r in rows:
                if _s(r.get("member_status")) in ("已出场", "已离组", "已取消"):
                    continue
                acc[_s(r.get("emp_id"))] += _to_float(r.get("planned_fte")) or 0
            over = {k: round(v, 2) for k, v in acc.items() if v > cap * 1.001}
            if over:
                self.warn("H4 PRJ08 在册 FTE 超配",
                          f"{len(over)} 人当前在册项目 FTE 合计 > {cap:g}"
                          f"（最高 {max(over.values()):.2f}）——字典要求 ΣFTE ≤ "
                          f"{cap:g}",
                          [f"{k}={v}" for k, v in sorted(over.items(),
                                                         key=lambda x: -x[1])[:SAMPLE_N]])
            else:
                self.ok("H4 FTE", f"在册项目 FTE 合计 ≤ {cap:g}")

        # H5 审批时间不得穿越到未来
        for code in self.tables:
            rows = _rows(self.tables, code)
            if not rows:
                continue
            for fld in ("approve_time", "entry_time", "approval_time", "sign_time"):
                if fld not in rows[0]:
                    continue
                bad = [r for r in rows
                       if (_to_date(r.get(fld)) or REF_DATE) > REF_DATE]
                status_fld = "approval_status"
                pending = [r for r in bad
                           if _s(r.get(status_fld)) in ("待审批", "草稿", "未提交")]
                if bad:
                    self.err(f"H5 {code}.{fld}",
                             f"审批/提交时间晚于基准日 {REF_DATE}：{len(bad)} 行"
                             f"（其中 {len(pending)} 行状态仍为待审批/草稿，逻辑冲突）",
                             [f"{_s(r.get(fld))}/{_s(r.get(status_fld))}" for r in bad])
                else:
                    self.ok(f"H5 {code}.{fld}", "无未来审批时间")

        # H6 里程碑 delay_days 回算
        rows = _rows(self.tables, "PRJ07")
        if rows and "delay_days" in rows[0]:
            bad = 0
            sample = []
            for r in rows:
                p = _to_date(r.get("planned_date"))
                a = _to_date(r.get("actual_date")) or _to_date(r.get("forecast_date"))
                if not p or not a:
                    continue
                should = max(0, (a - p).days)
                got = _to_float(r.get("delay_days"))
                if got is None:
                    continue
                if abs(got - should) > 0:
                    bad += 1
                    if len(sample) < SAMPLE_N:
                        sample.append(f"{_s(r.get('milestone_id'))} 存{got:.0f}/算{should}")
            if bad:
                self.warn("H6 PRJ07.delay_days",
                          f"与 coalesce(actual,forecast,today)-planned 回算不一致：{bad} 行",
                          sample)
            else:
                self.ok("H6 PRJ07.delay_days", "延期天数回算一致")

        # H7 管理幅度：span_of_control 记录的是「本行 emp_id 作为上级的直接汇报人数」，
        # 所以校验要拿 manager 自己的那一行去比，而不是下属行（下属行存的是其上级幅度，
        # 每行存的是自己上级的幅度，按下属行聚合必然对不上）。
        rows = _rows(self.tables, "PPL11")
        if rows and "span_of_control" in rows[0]:
            cur = [r for r in rows if _s(r.get("relation_status")) in ("有效", "生效")]
            live = collections.Counter(
                _s(r.get("manager_emp_id")) for r in cur
                if _s(r.get("manager_emp_id")))
            # 只看「本人是上级」的行：下级行的 span 指的是其上级的幅度，不参与比对
            mgr_rows = [r for r in cur if _s(r.get("emp_id")) in live]
            bad = [r for r in mgr_rows
                   if _to_float(r.get("span_of_control")) != live[_s(r.get("emp_id"))]]
            if bad:
                self.warn("H7 PPL11.span_of_control",
                          f"管理者本人行的幅度与当前有效直接汇报人数不一致："
                          f"{len(bad)}/{len(mgr_rows)} 名管理者",
                          [f"{_s(r.get('emp_id'))}:存{_s(r.get('span_of_control'))}"
                           f"/算{live[_s(r.get('emp_id'))]}" for r in bad[:SAMPLE_N]])
            else:
                self.ok("H7 PPL11.span_of_control",
                        f"{len(mgr_rows)} 名管理者的幅度与直接汇报人数回算一致")

        # H8 与 D2 同源（allocation_pct 越界），只在 D2 报一次，这里不再重复。

        # H9 员工主数据与任职切片"当前口径"必须一致（两侧对不上 = 有两套真相）
        emp = _rows(self.tables, "PPL01")
        emp_map = {_s(r.get("emp_id")): r for r in emp}
        slices = _rows(self.tables, "PPL09")
        if emp_map and slices:
            # 认两种字典英文：assignment_status=生效/在任 都当"当前有效"
            cur = [r for r in slices
                   if _norm_enum(r.get("assignment_status")) in ("生效", "在任")]
            if cur:
                mis_org = [r for r in cur
                           if _s(r.get("org_id")) != _s(emp_map.get(_s(r.get("emp_id")), {}).get("org_id"))]
                mis_pos = [r for r in cur
                           if _s(r.get("position_id")) != _s(emp_map.get(_s(r.get("emp_id")), {}).get("position_id"))]
                mis_grade = [r for r in cur
                             if _s(r.get("grade_code")) != _s(emp_map.get(_s(r.get("emp_id")), {}).get("grade_code"))]
                for label, bad, fld in (("org_id", mis_org, "org_id"),
                                        ("position_id", mis_pos, "position_id"),
                                        ("grade_code", mis_grade, "grade_code")):
                    if bad:
                        self.err(f"H9 PPL01.{fld} ≠ PPL09 当前段",
                                 f"{len(bad)}/{len(cur)} 人对不上（同一人两套真相，"
                                 f"按主数据取和组织口径取会不一致）",
                                 [f"{_s(r.get('emp_id'))}:"
                                  f"{_s(r.get(fld))}≠{_s(emp_map.get(_s(r.get('emp_id')), {}).get(fld))}"
                                  for r in bad[:SAMPLE_N]])
                    else:
                        self.ok(f"H9 PPL01.{fld}", f"{len(cur)} 条当前任职与主数据一致")

        # H10 SCD2 相邻段连续性：闭区间下 下一段 start = 上一段 expire + 1
        if slices:
            from datetime import timedelta
            by_emp = collections.defaultdict(list)
            for r in slices:
                by_emp[_s(r.get("emp_id"))].append(r)
            gap = 0
            gap_ex = []
            ovl = 0
            ovl_ex = []
            for e, vs in by_emp.items():
                vs = sorted(vs, key=lambda x: _s(x.get("start_date")))
                for a, b in zip(vs, vs[1:]):
                    ea = _to_date(a.get("expire_date"))
                    sb = _to_date(b.get("start_date"))
                    if not ea or not sb or ea.year >= 2099:
                        continue
                    if sb == ea:                       # 首尾相接但闭区间重叠 1 天
                        ovl += 1
                        if len(ovl_ex) < SAMPLE_N:
                            ovl_ex.append(f"{e}:{_s(a.get('expire_date'))}≡{_s(b.get('start_date'))}")
                    elif sb > ea + timedelta(days=1):
                        gap += 1
                        if len(gap_ex) < SAMPLE_N:
                            gap_ex.append(f"{e}:{_s(a.get('expire_date'))}→{_s(b.get('start_date'))}")
                    elif sb < ea:
                        ovl += 1
                        if len(ovl_ex) < SAMPLE_N:
                            ovl_ex.append(f"{e}:{_s(a.get('expire_date'))}>{_s(b.get('start_date'))}")
            if gap:
                self.err("H10 PPL09 切片断档",
                         f"{gap} 处相邻任职段之间有空档（人员「消失」了几天，"
                         f"按区间 join 取不到人）", gap_ex)
            if ovl:
                self.err("H10 PPL09 切片重叠",
                         f"{ovl} 处相邻任职段区间重叠（闭区间同一天被算两段，"
                         f"按日期取数会双计）", ovl_ex)
            if not gap and not ovl:
                self.ok("H10 PPL09 切片", f"{len(by_emp)} 人的任职段首尾相接、无断档无重叠")

        # H11 入职/离职日期链：first_hire ≤ hire ≤ termination
        if emp_map:
            bad1 = [r for r in emp if _s(r.get("first_hire_date")) and _s(r.get("hire_date"))
                    and _s(r.get("first_hire_date")) > _s(r.get("hire_date"))]
            bad2 = [r for r in emp if _s(r.get("hire_date")) and _s(r.get("termination_date"))
                    and _s(r.get("hire_date")) > _s(r.get("termination_date"))]
            bad3 = [r for r in emp if _s(r.get("emp_status")) in ("已离职", "待离职")
                    and not _s(r.get("termination_date"))]
            bad4 = [r for r in emp if _s(r.get("emp_status")) not in ("已离职", "待离职")
                    and _s(r.get("termination_date"))]
            if bad1:
                self.err("H11 PPL01 first_hire_date > hire_date",
                         f"{len(bad1)} 人（集团首入日晚于本合同入职日，"
                         f"司龄口径会被算成负数或 0）",
                         [f"{_s(r.get('emp_id'))}:{_s(r.get('hire_date'))}<{_s(r.get('first_hire_date'))}"
                          for r in bad1[:SAMPLE_N]])
            else:
                self.ok("H11 PPL01 首入日", "first_hire_date ≤ hire_date 全部成立")
            if bad2:
                self.err("H11 PPL01 hire_date > termination_date",
                         f"{len(bad2)} 人（入职晚于最后工作日）", None)
            if bad3:
                self.err("H11 PPL01 离职缺日期",
                         f"{len(bad3)} 人 emp_status=已离职但 termination_date 为空", None)
            if bad4:
                self.err("H11 PPL01 在职有离职日",
                         f"{len(bad4)} 人未离职却有 termination_date", None)
            if not (bad2 or bad3 or bad4):
                self.ok("H11 PPL01 离职链", "离职状态与 termination_date 一一对应")

        # H12 司龄 = (基准日 - first_hire)/30.44（离职冻结在最后工作日）
        if emp:
            mis = 0
            ex = []
            for r in emp:
                got = _to_float(r.get("service_months"))
                fh = _to_date(r.get("first_hire_date"))
                if got is None or not fh:
                    continue
                base = _to_date(r.get("termination_date")) if (
                    _s(r.get("emp_status")) == "已离职"
                    and _s(r.get("termination_date"))) else REF_DATE
                should = int((base - fh).days / 30.44)
                if abs(got - should) > 1:
                    mis += 1
                    if len(ex) < SAMPLE_N:
                        ex.append(f"{_s(r.get('emp_id'))}:存{got:.0f}/算{should}")
            if mis:
                self.err("H12 PPL01.service_months",
                         f"与 (基准日-first_hire_date)/30.44 回算不符：{mis}/{len(emp)} 人"
                         f"（司龄是司龄工资、年假、期权归属的输入，错 1 个月即错一批数）", ex)
            else:
                self.ok("H12 PPL01.service_months", "司龄回算一致")

        # H13 组织树：父子完整、level 递增、路径可拼、无环
        orgs = _rows(self.tables, "ORG02")
        if orgs:
            oid = {_s(r.get("org_id")): r for r in orgs}
            bad_parent = [r for r in orgs
                          if _s(r.get("parent_org_id")) and _s(r.get("parent_org_id")) not in oid]
            roots = [r for r in orgs if not _s(r.get("parent_org_id"))]
            if bad_parent:
                self.err("H13 ORG02 父节点断链",
                         f"{len(bad_parent)} 个组织的 parent_org_id 不存在",
                         [f"{_s(r.get('org_id'))}→{_s(r.get('parent_org_id'))}" for r in bad_parent])
            else:
                self.ok("H13 ORG02 父节点", f"{len(orgs)} 个组织父节点全部存在（根 {len(roots)} 个）")
            if len(roots) > 1:
                extra = [r for r in roots if _s(r.get("org_type")) != "集团"]
                self.warn("H13 ORG02 多根",
                          f"{len(roots)} 个根节点（正常应为 1 个集团）", 
                          [f"{_s(r.get('org_id'))}/{_s(r.get('org_type'))}" for r in extra[:SAMPLE_N]])
            # 环检测 + level 递增
            def depth_ok(r):
                p = oid.get(_s(r.get("parent_org_id")))
                if not p:
                    return True
                try:
                    return int(_s(r.get("org_level"))) == int(_s(p.get("org_level"))) + 1
                except (TypeError, ValueError):
                    return True
            bad_level = [r for r in orgs if not depth_ok(r)]
            if bad_level:
                self.err("H13 ORG02 org_level",
                         f"{len(bad_level)} 个组织层级号 ≠ 父层级+1（层级用于算管理跨度）",
                         [f"{_s(r.get('org_id'))}:{_s(r.get('level_no'))}" for r in bad_level])
            cyc = 0
            for r in orgs:
                seen = set()
                cur = r
                while cur and _s(cur.get("parent_org_id")):
                    pid = _s(cur.get("parent_org_id"))
                    if pid in seen:
                        cyc += 1
                        break
                    seen.add(pid)
                    cur = oid.get(pid)
            if cyc:
                self.err("H13 ORG02 成环", f"{cyc} 个组织的父链成环（递归查询会死循环）")
            else:
                self.ok("H13 ORG02 成环", "父链无环")
            # 路径拼接
            def path_of(r):
                parts, cur, guard = [], r, 0
                while cur is not None and guard < 20:
                    parts.append(_s(cur.get("org_name")))
                    cur = oid.get(_s(cur.get("parent_org_id")))
                    guard += 1
                return "/".join(reversed(parts))
            bad_path = [r for r in orgs
                        if _s(r.get("org_full_path")) and _s(r.get("org_full_path")) != path_of(r)]
            if bad_path:
                self.warn("H13 ORG02 org_full_path",
                          f"{len(bad_path)} 个组织的全路径与父链拼接结果不一致"
                          f"（路径用于 LIKE 前缀取子树，错了会漏数）",
                          [f"{_s(r.get('org_id'))}" for r in bad_path[:SAMPLE_N]])
            else:
                self.ok("H13 ORG02 org_full_path", f"{len(orgs)} 个组织路径拼接一致")

        # H14 跨表勾稽：敏感表与主数据一对一
        emp = _rows(self.tables, "PPL01")
        priv = _rows(self.tables, "PPL02")
        if emp and priv:
            e_ids = {_s(r.get("emp_id")) for r in emp}
            p_ids = {_s(r.get("emp_id")) for r in priv}
            only_p = p_ids - e_ids
            only_e = e_ids - p_ids
            if only_p:
                self.err("H14 PPL02 幽灵行",
                         f"{len(only_p)} 个 emp_id 在 PPL02 有敏感信息但 PPL01 无此人"
                         f"（离职清理不彻底会留 PII 垃圾数据）", sorted(only_p))
            if only_e:
                self.warn("H14 PPL02 缺行",
                          f"{len(only_e)} 个员工没有敏感信息行（社保、个税、发薪会取不到数）",
                          sorted(only_e))
            if not only_p and not only_e:
                self.ok("H14 PPL01↔PPL02", f"{len(e_ids)} 人一对一")

        # H15 跨表勾稽：在每个在册员工的成本中心必须属于其所在法人主体
        emp_rows = _rows(self.tables, "PPL01")
        org_rows = _rows(self.tables, "ORG02")
        if emp_rows and org_rows:
            org_le = {_s(r.get("org_id")): _s(r.get("legal_entity_code")) for r in org_rows}
            bad = [r for r in emp_rows
                   if _s(r.get("legal_entity_code"))
                   and org_le.get(_s(r.get("org_id")))
                   and _s(r.get("legal_entity_code")) != org_le[_s(r.get("org_id"))]]
            if bad:
                self.warn("H15 PPL01 主体归属",
                          f"{len(bad)} 人的 legal_entity_code 与其组织归属主体不一致"
                          f"（跨主体用工涉及个税与劳动合同，错主体=错申报）",
                          [f"{_s(r.get('emp_id'))}:组织{org_le[_s(r.get('org_id'))]}"
                           f"/个人{_s(r.get('legal_entity_code'))}" for r in bad[:SAMPLE_N]])
            else:
                self.ok("H15 PPL01 主体归属", "员工法人主体与组织归属一致")


    # ================================================ I 安全
    # ================================================ J 跨表勾稽
    def _sum(self, code, field, where=None):
        """某表某字段求和；where 是 (字段, 允许值集合) 的过滤条件。"""
        tot = 0.0
        for r in _rows(self.tables, code):
            if where and _s(r.get(where[0])) not in where[1]:
                continue
            v = _to_float(r.get(field))
            if v is not None:
                tot += v
        return tot

    def check_cross_tie(self):
        """跨表勾稽：能不能用这批数据算出对的数。

        只查单表自身的格式（A/G 节）而不查表与表之间是否对得上，是审计最
        容易漏掉的一层——每张表内部都合法，可「工时成本合计」和「分摊结果
        合计」差 30%，做成本分析的人当天就会发现数据是假的。
        """
        self.head("J. 跨表勾稽")

        # J1 在册人数：员工主数据 vs 组织表编制合计
        act = [r for r in _rows(self.tables, "PPL01")
               if _s(r.get("emp_status")) in ("正式在职", "试用期")]
        if act:
            planned = self._sum("ORG02", "current_headcount")
            diff = abs(planned - len(act))
            msg = (f"在职 {len(act)} 人 vs ORG02.current_headcount 合计 "
                   f"{planned:,.0f}（差 {diff:,.0f}）")
            if diff <= max(5, len(act) * 0.01):
                self.ok("J1 在册人数", msg)
            else:
                self.err("J1 在册人数", msg, impact=int(diff))

        # J2 项目工时：FTE 快照 vs 工时明细（应完全相等）
        fte_h = self._sum("PRJ09", "total_hours")
        ts_h = self._sum("PRJ10", "hours",
                         ("approval_status", ("已审批", "已锁定")))
        if fte_h or ts_h:
            diff = abs(fte_h - ts_h)
            msg = (f"PRJ09.total_hours {fte_h:,.2f}h vs PRJ10 已审批工时 "
                   f"{ts_h:,.2f}h（差 {diff:,.2f}h）")
            if diff <= max(1.0, ts_h * 0.001):
                self.ok("J2 项目工时", msg)
            else:
                self.err("J2 项目工时", msg, impact=int(diff))

        # J3 人力成本分摊：PRJ12 分摊额 vs PRJ10 工时成本（按月对）
        bym_ts, bym_al = {}, {}
        for r in _rows(self.tables, "PRJ10"):
            if _s(r.get("approval_status")) not in ("已审批", "已锁定"):
                continue
            m = _s(r.get("work_date"))[:7]
            bym_ts[m] = bym_ts.get(m, 0.0) + (_to_float(r.get("labor_cost_amount")) or 0.0)
        for r in _rows(self.tables, "PRJ12"):
            m = _s(r.get("cost_period"))[:7]
            bym_al[m] = bym_al.get(m, 0.0) + (_to_float(r.get("allocated_amount")) or 0.0)
        if bym_ts or bym_al:
            bad, worst, n = [], 0.0, 0
            for m in sorted(set(bym_ts) | set(bym_al)):
                a, b = bym_ts.get(m, 0.0), bym_al.get(m, 0.0)
                n += 1
                d = abs(a - b)
                if d > 1.0:
                    bad.append(f"{m} 差 {d:,.2f}")
                    worst = max(worst, d)
            if bad:
                self.err("J3 人力成本分摊",
                         f"{len(bad)}/{n} 个月的 PRJ12 分摊额与 PRJ10 工时成本不一致"
                         f"（最大差 {worst:,.2f} 元）", bad[:6], impact=len(bad))
            else:
                self.ok("J3 人力成本分摊",
                        f"{n} 个月 Σ分摊 = Σ工时成本（最大偏差 {worst:,.2f} 元）")

        # J4 借贷平衡：总账凭证头借贷合计相等
        dr = self._sum("FIN05", "debit_total_base")
        cr = self._sum("FIN05", "credit_total_base")
        if dr or cr:
            diff = abs(dr - cr)
            msg = f"凭证借方合计 {dr:,.2f} vs 贷方合计 {cr:,.2f}（差 {diff:,.2f}）"
            if diff <= max(1.0, dr * 0.0001):
                self.ok("J4 借贷平衡", msg)
            else:
                self.err("J4 借贷平衡", msg, impact=1)

        # J5 凭证头金额 vs 凭证行明细
        head = {( _s(r.get("voucher_id")), (_to_float(r.get("debit_total_base")) or 0.0))
                for r in _rows(self.tables, "FIN05")}
        # FIN06 没有 debit_amount_base 字段，是 amount_base + dc_flag（借/贷）两列。
        # 只累加借方行，才和凭证头的 debit_total_base 可比。
        line_sum = {}
        for r in _rows(self.tables, "FIN06"):
            if _s(r.get("dc_flag")) != "借":
                continue
            v = _s(r.get("voucher_id"))
            line_sum[v] = line_sum.get(v, 0.0) + (_to_float(r.get("amount_base")) or 0.0)
        if head and line_sum:
            bad = []
            for vid, amt in head:
                if vid and vid in line_sum and abs(line_sum[vid] - amt) > 1.0:
                    bad.append(f"{vid} 头 {amt:,.2f} / 行 {line_sum[vid]:,.2f}")
            cov = len([1 for vid, _ in head if vid in line_sum])
            if bad:
                self.err("J5 凭证头行一致",
                         f"{len(bad)}/{cov} 张凭证的头部金额与分录行合计不一致",
                         bad[:6], impact=len(bad))
            else:
                self.ok("J5 凭证头行一致",
                        f"{cov} 张凭证的头金额与分录行合计完全一致")

        # J6 离职流程：PTL27 覆盖的离职人数 vs 主数据离职人数
        resigned = len([r for r in _rows(self.tables, "PPL01")
                        if _s(r.get("emp_status")) == "已离职"])
        p27 = len({_s(r.get("emp_id")) for r in _rows(self.tables, "PTL27")})
        if resigned:
            miss = resigned - p27
            msg = f"主数据离职 {resigned} 人 vs PTL27 离职申请覆盖 {p27} 人"
            if p27 == 0:
                pass
            elif miss <= 0:
                self.ok("J6 离职流程覆盖", msg + "（全覆盖）")
            else:
                self.warn("J6 离职流程覆盖", msg + f"（缺 {miss} 人）", impact=miss)

        # J7 出勤：POP05 的 should_attend 是「人日」标记（恒为 1），
        # actual_work_hours 是「小时」，两者不同量纲不能直接相除。
        # 出勤率要按「有工时的天数 / 应出勤天数」算；另外单看人均月工时不现实。
        rows05 = _rows(self.tables, "POP05")
        if rows05:
            present = sum(1 for r in rows05
                          if (_to_float(r.get("actual_work_hours")) or 0.0) > 0)
            rate = present / len(rows05) * 100
            msg = (f"{len(rows05):,} 个应出勤人日中 {present:,} 天有实际工时"
                   f"（出勤率 {rate:.1f}%）")
            if 85 <= rate <= 99:
                self.ok("J7 出勤率", msg)
            else:
                self.warn("J7 出勤率", msg + "｜正常区间 85%~99%（请假/出差/旷工的天数没有正班工时）")

            # 人均月工时落在 120~200 小时才是正常互联网公司（含加班）
            mm = {}
            for r in rows05:
                k = (_s(r.get("emp_id")), _s(r.get("attendance_date"))[:7])
                mm[k] = mm.get(k, 0.0) + (_to_float(r.get("actual_work_hours")) or 0.0)
            if mm:
                avg = sum(mm.values()) / len(mm)
                msg2 = f"{len(mm):,} 个(员工,月)平均 {avg:.1f} 小时/月"
                if 120 <= avg <= 210:
                    self.ok("J7b 人均月工时", msg2)
                else:
                    self.warn("J7b 人均月工时", msg2 + "｜正常 120~210 小时/月")

        # J8 绩效覆盖：每个考核周期应覆盖「当期在职」的人，不是只覆盖当前在册。
        # 按周期逐个算，才能看出是全面缺还是越早的周期缺得越多。
        cyc_of = {}   # cycle_code -> (起, 止)
        for r in _rows(self.tables, "PTL10"):
            code = _s(r.get("cycle_code"))
            a, b = _s(r.get("period_start")), _s(r.get("period_end"))
            if code and a and b:
                cyc_of[code] = (a, b)
        got = {}
        for r in _rows(self.tables, "PTL12"):
            code = _s(r.get("cycle_code"))
            got.setdefault(code, set()).add(_s(r.get("emp_id")))
        if got and cyc_of:
            bad, detail = [], []
            for code in sorted(got):
                a, b = cyc_of.get(code, ("", ""))
                if not a:
                    continue
                # 当期在职 = 入职不晚于期末，且（未离职 或 离职不早于期初）
                should = 0
                for e in _rows(self.tables, "PPL01"):
                    h = _s(e.get("hire_date"))
                    t = _s(e.get("termination_date"))
                    if h and h <= b and (not t or t >= a):
                        should += 1
                ratio = len(got[code]) / should * 100 if should else 0.0
                detail.append(f"{code} {len(got[code])}/{should}（{ratio:.0f}%）")
                if ratio < 90:
                    bad.append(f"{code} 仅 {ratio:.0f}%")
            if bad:
                self.warn("J8 绩效覆盖",
                          f"{len(bad)}/{len(detail)} 个考核周期未覆盖当期在职人员："
                          + "、".join(detail), impact=len(bad))
            else:
                self.ok("J8 绩效覆盖", "各考核周期均覆盖当期在职：" + "、".join(detail))

        # J9 工时 vs 考勤：填工时的人必须是考勤人群的子集
        # 两个域各自抽样、互不知道对方抽了谁，就会出现"有人填了 100 小时项目
        # 工时，却查不到任何考勤记录"，按「工时÷出勤」算人效或加班率时直接断链。
        ts_emp = {_s(r.get("emp_id")) for r in _rows(self.tables, "PRJ10")}
        att_emp = {_s(r.get("emp_id")) for r in _rows(self.tables, "POP05")}
        if ts_emp and att_emp:
            orphan = sorted(ts_emp - att_emp)
            msg = (f"PRJ10 有 {len(ts_emp):,} 个填报人，POP05 覆盖 {len(att_emp):,} 人，"
                   f"其中 {len(orphan):,} 人无任何考勤记录")
            if orphan:
                self.err("J9 工时与考勤覆盖", msg, orphan[:8], impact=len(orphan))
            else:
                self.ok("J9 工时与考勤覆盖", msg + "（全覆盖）")

    def check_security(self):
        self.head("I. 隐私字段形态")
        rows = _rows(self.tables, "PPL01")
        if not rows:
            self.warn("I1 PPL01", "未生成，跳过")
            return
        import base64
        cipher_fld = "id_no_cipher"
        if cipher_fld not in rows[0]:
            return
        reversible = 0
        sample = []
        for r in rows:
            c = _s(r.get(cipher_fld))
            if ":" not in c:
                continue
            body = c.split(":", 1)[1]
            try:
                plain = base64.b64decode(body + "=" * (-len(body) % 4)).decode()
            except Exception:
                continue
            if re.fullmatch(r"\d{17}[\dXx]", plain):
                reversible += 1
                if len(sample) < SAMPLE_N:
                    sample.append(plain[:6] + "****" + plain[-4:])
        if reversible:
            self.err("I1 PPL01.id_no_cipher",
                     f"密文可被 base64 直接还原为明文身份证号：{reversible}/{len(rows)} 行"
                     f"（字典要求 AES-256-GCM，同库不可解密展示）", sample)
        else:
            self.ok("I1 PPL01.id_no_cipher", "密文不可逆还原")

        # 明文表与密文表同时存在时，检查是否落在同一张表（合规红线）
        row2 = _rows(self.tables, "PPL02")
        if row2 and "id_no_plain" in row2[0]:
            self.lines.append(
                "- ℹ️ **I2 明文分布** PPL02 持有证件明文（符合字典「明文仅存敏感表」设计），"
                "但 PPL01 与 PPL02 使用同一个 emp_id 主键、同一份导出文件，"
                "实际交付时需拆包或按 L3 权限脱敏")

    # ================================================ 汇总
    @staticmethod
    def _num_in(msg):
        """从一条结论里抠出受影响行数。

        三种写法要按优先级解析，否则会取到错的那个数字：
        ① 「257/16996 行」——分子才是受影响行数（G1 枚举漂移用这种）
        ② 「...：1085 行（其中 0 行状态仍为待审批）」——括号里是补充说明，
           不能因为它在最后就当成影响面，先剥括号再取
        ③ 一般写法直接取最大值（一条结论里出现多个计数时，大的才是影响面）
        """
        m = re.search(r"(\d[\d,]*)\s*/\s*(\d[\d,]*)\s*(?:行|条|人次)", msg)
        if m:
            try:
                return int(m.group(1).replace(",", ""))
            except ValueError:
                pass
        s = re.sub(r"（[^）]*）|\([^)]*\)", "", msg)
        nums = re.findall(r"(\d[\d,]*)\s*(?:行|人|处|组)", s)
        if not nums:
            return 0
        try:
            return max(int(x.replace(",", "")) for x in nums)
        except ValueError:
            return 0

    def _ranked(self, items):
        return sorted(items, key=lambda x: -self._num_in(x))

    def _priority(self):
        """把已发现的问题归并成修复优先级表。

        不是简单罗列检查项，而是按「同一个根因」聚合——例如
        4 张表的 SCD2 哨兵缺失其实是同一处代码没写，合成一条。
        """
        rules = [
            # (匹配子串, 优先级, 归并后的问题名, 建议动作)
            ("PPL09 切片重叠", "P0", "任职切片区间重叠（闭区间同日双计）",
             "PPL09/PPL11 相邻段改为 expire+1 起，或全表统一为闭开区间"),
            ("start_date > expire_date", "P0", "SCD2 区间方向反转",
             "生成逻辑里 start/expire 赋值反了，同源修复 PPL09/PPL11/PPL20/ORG03"),
            ("allocation_pct", "P0", "工时分摊比例 > 100%",
             "PRJ10 生成时未按当日多项目归一，应 Σ=100"),
            ("id_no_cipher", "P0", "身份证密文可直接 base64 还原",
             "改为真 AES-GCM 或写随机密文占位，禁止 SM4:base64(plain)"),
            ("expire_date", "P0", "SCD2 当前段缺 2099-12-31 哨兵",
             "PPL09/PPL11/ORG03/ORG13 当前有效行统一填 2099-12-31"),
            ("current_headcount", "P0", "组织当前人数全为 0",
             "由 PPL09 基准日在任主职去重回填 ORG02"),
            ("incumbent_count", "P0", "岗位在岗人数全为 0",
             "由 PPL09 基准日在岗回填 ORG07"),
            ("first_hire_date > hire_date", "P0", "集团首入日晚于本合同入职日",
             "PPL01 生成时 first_hire 应 ≤ hire，返聘场景另行标记"),
            ("service_months", "P0", "司龄与首入日回算不符",
             "统一按 (基准日 - first_hire)/30.44 重算"),
            ("审批/提交时间晚于基准日", "P0", "工时/需求审批时间穿越到未来",
             "PRJ10 entry/approve_time 的上界截到 REF_DATE"),
            ("主键重复", "P0", "主键不唯一（同一行出现多次）",
             "生成器把明细压成汇总行时仍用明细粒度主键，改为 表键+维度组合 或改用自增序号"),
            ("孤儿记录", "P0", "外键悬空（引用的主键在目标表不存在）",
             "统一两侧编码规则：合同号一边 HT+6 位、一边 HT+10 位，代码生成时共用同一函数"),
            ("金额为负", "P1", "金额字段出现负值",
             "仅差额/调整/冲销类允许负；其余在生成时取绝对值"),
            ("百分比越界", "P1", "百分比/比率数量级崩坏",
             "分母接近 0 时不出值（NULL）而非硬算，避免 1,500 万 % 这类结果"),
            ("取值不在字典枚举内", "P1", "字段取值漂移出字典枚举",
             "按 v1.0 字典枚举改写生成器，或反向更新字典并留变更记录"),
            ("project_name 项目名称 重复", "P1", "项目重名",
             "重名项目追加业务线/年份后缀"),
            ("字典必填(Y)但为空", "P1", "必填字段留空",
             "补值；CEO/根组织等无上级场景改走条件必填"),
            ("PPL02 幽灵行", "P1", "敏感表有幽灵行/缺行",
             "以 PPL01 为基准做左右连接对齐"),
            ("切片断档", "P1", "任职段之间有空档",
             "补齐过渡段或放宽到按自然月切片"),
            ("晚于基准日", "P1", "事实日期晚于基准日", "生成时统一截断到 REF_DATE"),
            ("span_of_control", "P2", "管理幅度字段未回算",
             "按 manager 分组统计当前直接汇报人数后回填"),
            ("delay_days", "P2", "里程碑延期天数未回算",
             "按 coalesce(actual,forecast,today)-planned 重算，负数归 0"),
            ("FTE 超配", "P2", "项目 FTE 合计超 100%",
             "同一人同期项目 planned_fte 归一化到 Σ≤100"),
            ("编制合计", "P2", "编制逐级累加导致虚高",
             "编制只记在叶子组织，汇总时向上 rollup 而非存储冗余"),
            ("is_headcount_occupied", "P2", "兼任仍占用编制",
             "兼任/借调/实习置 0"),
            ("条件必填", "P2", "条件必填字段留空", "确认触发条件后补值"),
        ]
        impact_of = self._impact
        agg = collections.OrderedDict()
        for msg in self.errors + self.warnings:
            for pat, lvl, name, act in rules:
                if pat in msg:
                    cur = agg.get(name)
                    n = impact_of.get(msg) or self._num_in(msg)
                    if cur is None or n > cur[2]:
                        agg[name] = [lvl, name, n, act]
                    break
        out = list(agg.values())
        out.sort(key=lambda x: (x[0], -x[2]))
        return [tuple(x) for x in out]

    def run(self):
        self.lines.append("# 云启科技模拟数据审计报告")
        self.lines.append("")
        self.lines.append(
            f"- 审计对象：`tables` 中已生成的 {len([c for c in self.tables if _rows(self.tables, c)])} 张表 / "
            f"{sum(len(_rows(self.tables, c)) for c in self.tables):,} 行")
        self.lines.append(f"- 基准日 REF_DATE：{REF_DATE}；公司成立日 FOUNDED：{FOUNDED}")
        self.lines.append(f"- 结论标记：✅ 通过　❌ 错误（数据不可用）　⚠️ 警告（可用但不符合契约/常识）")

        self.check_coverage()
        self.check_pk()
        self.check_fk()
        self.check_time()
        self.check_number()
        self.check_unique()
        self.check_distribution()
        self.check_contract()
        self.check_consistency()
        self.check_cross_tie()
        self.check_security()

        self.lines.append("")
        self.lines.append("## 总结")
        self.lines.append("")
        self.lines.append(f"- 错误 **{len(self.errors)}** 项，警告 **{len(self.warnings)}** 项")
        self.lines.append(f"- 已审计 {len([c for c in self.tables if _rows(self.tables, c)])} "
                          f"张表 / {sum(len(_rows(self.tables, c)) for c in self.tables):,} 行")
        if self.errors:
            self.lines.append("")
            self.lines.append("### 错误清单（按影响行数降序）")
            for e in self._ranked(self.errors):
                self.lines.append(f"1. {e}")
        if self.warnings:
            self.lines.append("")
            self.lines.append("### 警告清单")
            for w in self.warnings:
                self.lines.append(f"1. {w}")

        # 修复优先级：把问题按「受影响行数 × 涉及字段数」排序，先修影响面最大的
        prio = self._priority()
        if prio:
            self.lines.append("")
            self.lines.append("## 修复优先级（按影响面排序）")
            self.lines.append("")
            self.lines.append("判定依据：受影响行数越多、牵涉字段越关键，越先修。"
                              "P0 = 会算错数，P1 = 会漏数据，P2 = 不影响取数但不像真的。")
            self.lines.append("")
            self.lines.append("| 优先级 | 问题 | 影响行数 | 建议动作 |")
            self.lines.append("|---|---|---|---|")
            for lvl, name, n, act in prio:
                self.lines.append(f"| {lvl} | {name} | {n:,} | {act} |")

        # 附录：行数清单（写 README 时直接抄）
        self.lines.append("")
        self.lines.append("## 附录：表行数清单")
        self.lines.append("")
        self.lines.append("| 表编码 | 英文名 | 中文名 | 粒度 | 行数 |")
        self.lines.append("|---|---|---|---|---|")
        for code in sorted(self.tables):
            meta = self.tables[code]
            n = len(_rows(self.tables, code))
            if not n:
                continue
            self.lines.append(
                f"| {code} | {meta.get('en','')} | {meta.get('cn','')} | "
                f"{meta.get('grain','')} | {n:,} |")

        return {"errors": self.errors, "warnings": self.warnings,
                "stats": self.stats, "report": "\n".join(self.lines)}


# ================================================================ 对外入口
def run_audit(tables, ctx=None):
    """全量审计。返回 {"errors": [...], "warnings": [...], "stats": {...}}。"""
    au = Auditor(tables, ctx or {})
    res = au.run()
    text = res["report"]

    # 控制台
    print()
    print("=" * 78)
    print(text)
    print("=" * 78)
    print(f"审计完成：{len(res['errors'])} 个错误 / {len(res['warnings'])} 个警告")
    if res["errors"]:
        print("前 10 个错误：")
        for e in res["errors"][:10]:
            print(f"  ❌ {e}")

    # 落盘
    out_dir = os.environ.get("SIM_OUT") or os.path.join(ROOT, "output", "sim_data")
    try:
        os.makedirs(out_dir, exist_ok=True)
        with open(os.path.join(out_dir, "AUDIT_REPORT.md"), "w",
                  encoding="utf-8") as f:
            f.write(text + "\n")
        print(f"报告 → {os.path.join(out_dir, 'AUDIT_REPORT.md')}")
    except OSError as exc:                                   # pragma: no cover
        print(f"  · 报告写入失败：{exc}")
    return res


if __name__ == "__main__":                                   # pragma: no cover
    # 单独运行：先跑一遍 export 的装配逻辑太多余，这里直接从 CSV 读回来
    import csv
    import glob

    class _DictRow(dict):
        pass

    fake = {}
    for path in glob.glob(os.path.join(ROOT, "output", "sim_data", "csv", "*.csv")):
        code = os.path.basename(path).split("_")[0]
        meta = registry.META.get(code, {})
        with open(path, encoding="utf-8-sig") as f:
            rows = [dict(r) for r in csv.DictReader(f)]
        fake[code] = {"rows": rows, "en": meta.get("en", ""),
                      "cn": meta.get("cn", ""), "pk": meta.get("pk", ""),
                      "grain": meta.get("grain", ""), "domain": meta.get("domain", ""),
                      "layer": meta.get("layer", "")}
    run_audit(fake, {})
