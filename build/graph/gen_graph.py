# -*- coding: utf-8 -*-
"""知识图谱导出：把 v1.0 字典的 259 张表 / 5,329 个字段 / 数百条外键关系
导出成能直接丢进图数据库或可视化工具的一套文件。

为什么要做这件事：字典本身是「给人看的」——xlsx 里 259 个 sheet，
想知道「客户表删了会影响谁」只能靠 Ctrl+F 逐个翻。把表与字段变成
节点、把引用关系变成边之后，几类以前要人工排查的问题就变成一句
图查询：

  · 改一张维表的主键，会波及哪些事实表？（1 跳即得）
  · 客户主数据在 3 跳内能连到哪些事实表？（按域可解释地铺开）
  · 全库哪些表是"承重墙"？—— 入度最高的表就是改造风险最高的表

产出（全部在 output/graph/）：
  nodes_table.csv   表节点
  nodes_field.csv   字段节点
  edges.csv         四类边：HAS_FIELD / PK_OF / FK_REF / SHARED_KEY
  graph.graphml     Gephi / yEd 可直接打开
  neo4j_import.cypher  UNWIND 批量导入（不是 5000 条单句）
  graph_stats.json  规模、度分布、连通分量、分域统计
  graph_view.html   单文件可视化（零外部依赖）
  README.md         三类边的语义 + 示例查询

用法：
    python3 build/graph/gen_graph.py            # 生成全部产物
    python3 build/graph/gen_graph.py --check    # 只做自检，不写文件
"""
import argparse
import collections
import csv
import json
import os
import re
import sqlite3
import sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
DOMAINS = os.path.join(ROOT, "build", "domains")
OUT = os.path.join(ROOT, "output", "graph")
DB = os.path.join(ROOT, "output", "sim_data", "yunqi_hr.db")

sys.path.insert(0, DOMAINS)

# 七个域模块。这里直接 import 而不是读 registry.META，是因为 META 只留了
# 字段英文名，而字段节点要带中文名、类型、必填、敏感级、规则、说明。
import people_core as _PC
import people_ops as _PO
import project_domain as _PJ
import business_domain as _BZ
import product_domain as _PD
import finance_domain as _FN
import strategy_domain as _ST

MODULES = (
    ("people_core", _PC), ("people_ops", _PO), ("project_domain", _PJ),
    ("business_domain", _BZ), ("product_domain", _PD),
    ("finance_domain", _FN), ("strategy_domain", _ST),
)

# ------------------------------------------------------------------
# 指标级公共键（shared key）
#
# 问题背景：字典的 fks 文本只写了 767 段显式外键，但全库有大量
# 「同一实体被几十张表引用」的关系根本没写进 fks —— 比如 emp_id 出现在
# 65 张表里，fks 只声明了其中一部分。缺了这些边，图上看起来像一堆孤岛。
#
# 所以补一层按「字段名」推断的边。但它必须是保守的，有两条铁律：
#
#   1. 每个键必须指向一张真实存在的锚点表，且**语义唯一**。
#      像 metric_id 这种，BIZ38/PDT10/OKR09 三张表各有自己的 metric_id，
#      是三个不同实体，硬连起来就是假边 —— 所以它不在这里。
#   2. 同名不同实体的表要显式排除。contract_id 是最典型的：
#      PPL06 劳动合同、BIZ11 销售合同，字段同名但是两回事，
#      把 PPL06/PPL07/PPL08 连到 BIZ11 上去完全是错的。
#
# 边的形状用「星形」而不是「全连接」：只把每张表连到锚点表。
# 全连接会让 65 张含 emp_id 的表两两相连（2,080 条边），既淹没真实
# 结构又让图上出现一团毛线球；星形表达的是「这些表都指向同一个实体」，
# 语义正确，边数还少一个数量级。
# ------------------------------------------------------------------
SHARED_KEYS = {
    # key: (锚点表编码, 需排除的表, 备注)
    "emp_id":             ("PPL01", (), ""),
    "org_id":             ("ORG02", (), ""),
    "legal_entity_code":  ("ORG01", (), ""),
    "position_id":        ("ORG07", (), ""),
    "grade_code":         ("ORG09", ("PTL17",), "PTL17 薪级薪档表另有同名主键，不并入"),
    "cost_center_code":   ("ORG06", (), ""),
    "work_location_code": ("ORG12", (),
                           "ORG12 自身列名为 location_code，同一实体"),
    "customer_id":        ("BIZ01", (), ""),
    "contract_id":        ("BIZ11", ("PPL06", "PPL07", "PPL08"),
                           "PPL06 劳动合同同名不同实体，PPL07/PPL08 挂在劳动合同上"),
    "order_id":           ("BIZ13", (), ""),
    "subscription_id":    ("BIZ15", (), ""),
    "opp_id":             ("BIZ07", (), ""),
    "product_id":         ("PDT02", (), ""),
    "product_code":       ("PDT02", (), "PDT02 的自然键"),
    "product_version_id": ("PDT05", (), ""),
    "module_id":          ("PDT03", (), ""),
    "project_code":       ("PRJ01", (), ""),
    "requirement_id":     ("PDT14", ("PRJ18",),
                           "PRJ18 项目需求单与 PDT14 需求单是两个实体，仅连锚点侧"),
    "release_id":         ("PDT16", ("PRJ21",), "同上，PRJ21 项目发布单独立"),
    "cr_id":              ("PRJ26", (), ""),
    "cost_item_code":     ("PRJ04", (), ""),
    "voucher_id":         ("FIN05", (), ""),
    "period_code":        ("FIN03", (), ""),
    "supplier_id":        ("FIN08", (), ""),
    "candidate_id":       ("PTL04", (), ""),
    "requisition_id":     ("PTL01", (), ""),
    "resignation_id":     ("PTL27", (), ""),
    "cycle_code":         ("PTL10", (), ""),
    "session_id":         ("POP13", (), ""),
    "objective_id":       ("OKR02", (), ""),
    "okr_cycle_id":       ("OKR01", (), ""),
    "team_id":            ("PPL14", (), ""),
    "tag_code":           ("PPL16", (), ""),
    "campaign_id":        ("BIZ30", (), ""),
    "channel_code":       ("BIZ29", ("PTL02",), "PTL02 招聘渠道是另一码表"),
    "industry_code":      ("BIZ04", (), ""),
    "job_subclass_code":  ("ORG08", (), ""),
    "event_id":           ("PDT06", (), ""),
}

# FK 目标的兜底映射：有些 fks 文本里只写了中文表名，靠这张表转编码。
# 全部取值都来自各域模块的 TABLES[*]['cn']，没有一项是手编的。
_CN2CODE = {}
_CODE2META = {}


def _load_meta():
    """把七个模块的 TABLES / FIELDS 摊平成 {code: {...}}。"""
    for mod_name, mod in MODULES:
        for t in mod.TABLES:
            code = t["code"]
            if code in _CODE2META:
                raise SystemExit(f"表编码重复：{code} 同时出现在多个域模块")
            _CODE2META[code] = {
                "code": code, "en": t["en"], "cn": t["cn"], "grain": t["grain"],
                "pk": t["pk"], "domain": t["domain"], "layer": t["layer"],
                "desc": t.get("desc", ""), "fks": t.get("fks", "") or "",
                "module": mod_name,
                "fields": mod.FIELDS[code],
            }
            if t["cn"] in _CN2CODE and _CN2CODE[t["cn"]] != code:
                raise SystemExit(f"中文表名重复：{t['cn']}")
            _CN2CODE[t["cn"]] = code


def _mask_sensitive(rule_text):
    """字段节点要落盘，先把规则文本里可能出现的真实证件号样式脱掉。

    字典作者写示例时用的是 E00001234 这种占位，但个别字段写了
    真实格式（如身份证 18 位），这些不该进图谱文件。
    """
    if not rule_text:
        return ""
    t = re.sub(r"\b\d{17}[\dXx]\b", "<18位证件号>", rule_text)
    t = re.sub(r"\b1[3-9]\d{9}\b", "<手机号>", t)
    # 规则/说明是单行 CSV 字段，换行会把行数弄乱
    return t.replace("\r", " ").replace("\n", " ")


def _row_counts():
    """取每张表的数据行数，用于给节点标「这张表有多少行」。

    两个来源，优先 CSV：
      · output/sim_data/csv/{code}_{en}.csv —— export.py 写入，一次一份
      · output/sim_data/yunqi_hr.db        —— 同一批数据的 SQLite 副本
    CSV 用「数换行符」的方式统计，259 个文件 / 240 万行只需几十毫秒，
    比逐行 csv.reader 快一个数量级；而且不依赖 sqlite 驱动是否可用。
    两个来源都没有（还没跑过 export）时返回空 dict，图谱照常生成，
    row_count 留空 —— 图谱是字典的视图，不该被模拟数据卡住。
    """
    csv_dir = os.path.join(ROOT, "output", "sim_data", "csv")
    out = {}
    if os.path.isdir(csv_dir):
        for fn in os.listdir(csv_dir):
            if not fn.endswith(".csv"):
                continue
            code = fn.split("_", 1)[0]
            p = os.path.join(csv_dir, fn)
            try:
                with open(p, "rb") as f:
                    n = f.read().count(b"\n")
            except OSError:
                continue
            out[code] = max(0, n - 1)          # 去掉表头那一行
    if out:
        return out
    if not os.path.exists(DB):
        return {}
    try:
        con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    except sqlite3.Error:
        return {}
    try:
        cur = con.cursor()
        cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
        for (name,) in cur.fetchall():
            code = name.split("_", 1)[0]
            try:
                out[code] = cur.execute(
                    f'SELECT COUNT(*) FROM "{name}"').fetchone()[0]
            except sqlite3.Error:
                continue
    finally:
        con.close()
    return out


_RE_CODE = re.compile(r"[(（]\s*([A-Z]{2,4}\d{2})\s*[)）]")


def _brief(text, limit=42):
    """把长规则压成一行注释用，避免 note 太长把 CSV 撑肿。"""
    t = re.sub(r"\s+", " ", (text or "").strip())
    return t if len(t) <= limit else t[:limit] + "…"


def _parse_fks(code, text):
    """把字典 TABLES[*]["fks"] 的自由文本解析成 [(src_field, dst_code, raw)]。

    文本长这样：
        emp_id→员工主数据表
        work_location_code→工作地与办公点表(ORG12)
        direct_manager_id/hrbp_emp_id→本表; 被任职时间切片表(PPL09)等引用
        before/after_org_id→组织单元表(ORG02)
        customer_id→客户主数据表（BIZ01）/供应商主数据表（FIN08）

    规则：
    1. 左侧可能是 a/b 或 before/after_x 这种「多列共用一个目标」，拆成多条边；
       before/after_x 要展开成 before_x 与 after_x 两个真实列名。
    2. 右侧可能列多个目标（斜杠分隔），每个目标单独成边；注意不切括号内的斜杠。
    3. 目标优先取括号里的表编码，其次才是中文名反查。
    4. 「被 X 引用」是反向表述，跳过 —— 入边由对方那一行给出。
    5. 「本表」按自引用处理；「外部系统」「非本字典对象」跳过。
    """
    out = []
    for seg in re.split(r"[;；]", text or ""):
        seg = seg.strip()
        if not seg or "→" not in seg:
            continue
        left, right = seg.split("→", 1)
        left = left.strip()
        right = right.strip()
        if left.startswith("被"):
            continue
        if "外部" in right or "非本字典" in right:
            continue
        fields = []
        for f in re.split(r"[/、]", left):
            f = f.strip()
            if not f:
                continue
            if "/" in left and "before" in left and not f.startswith(
                    ("before", "after")):
                fields.extend([f"before_{f}", f"after_{f}"])
            else:
                fields.append(f)
        targets = []
        for part in re.split(r"/(?![^（(]*[)）])", right):
            part = part.strip()
            if not part or "本表" in part:
                targets.append(code)
                continue
            mc = _RE_CODE.search(part)
            if mc and mc.group(1) in _CODE2META:
                targets.append(mc.group(1))
                continue
            naked = re.sub(r"[（(][^）)]*[)）]", "", part).strip()
            if naked in _CN2CODE:
                targets.append(_CN2CODE[naked])
        for tgt in targets:
            for f in fields:
                out.append((f, tgt, seg))
    return out


def _resolve_targets_from_rule(rule):
    """从字段自己的规则文本里解析出它引用的目标表编码。

    字典的「枚举/规则」列写得很具体，跨表引用几乎都点名了目标表：
        「关联项目需求单 PRJ18」                       → {PRJ18}
        「关联招聘渠道表」                             → {PTL02}
        「关联营销渠道表；渠道订单必填，用于渠道分成计算」 → {BIZ29}
        「关联 OKR 目标表；冗余便于按 O 聚合」           → {OKR02}
        「条件必填：work_item_type=需求；关联项目需求单 PRJ18」 → {PRJ18}

    但这列里还夹着大量**解释性文字**，不能整段扫。反例（真实存在）：
        BIZ11.owner_emp_id  = 「关联员工主数据表(PPL01)；客户侧签署人见客户联系人表」
    整段扫会连到 PPL01 和 BIZ03 两张表，可这个字段只该指向 PPL01 ——
    后半句说的是「签署人这件事在另一张表里」，不是在声明本列的引用。

    所以按 **分句 + 引导词** 来取：
      · 先按 ；; 切句；
      · 只认以「关联 / 引用 / 指向 / 对应 / 来自 / 外键 / 参照 / 取值参考」
        开头的句子 —— 这类句式才是「本列引用某表」；
      · 以「主键」开头的整条规则直接返回空（本列自己就是被引用的一端）；
      · 同一句里既有表编码又有中文名时，编码优先，中文名只作补充。

    中文名要**最长匹配并剔除被包含的短名**：字典里有「会议表」与
    「项目会议表」、「周期表」与「战略周期表」，不剔重会一次解析出多个目标。
    """
    if not rule:
        return set()
    if rule.lstrip().startswith("主键"):
        return set()
    out = set()
    for seg in re.split(r"[；;]", rule):
        seg = seg.strip()
        if not re.match(
                r"^(关联|引用|指向|对应|来自|外键|参照|取值参考|"
                r"条件必填：.*关联|主键关联)", seg):
            continue
        for c in re.findall(r"[A-Z]{2,4}\d{2}", seg):
            if c in _CODE2META:
                out.add(c)
        names = [n for n in _CN2CODE if n in seg]
        names.sort(key=len, reverse=True)
        keep = []
        for n in names:
            if not any(n != k and n in k for k in keep):
                keep.append(n)
        for n in keep:
            out.add(_CN2CODE[n])
    out.discard("")
    return out


def build_graph():
    """返回 (table_nodes, field_nodes, edges)。"""
    _load_meta()
    rows = _row_counts()

    table_nodes = []
    field_nodes = []
    edges = []
    # 每张表有哪些字段（用于 SHARED_KEY 判断"是否同一实体的引用"）
    fields_of = {}

    for code, meta in _CODE2META.items():
        fields_of[code] = [f[1] for f in meta["fields"]]
        table_nodes.append({
            "node_id": code, "label": meta["cn"], "en": meta["en"],
            "domain": meta["domain"], "layer": meta["layer"],
            "pk": meta["pk"], "field_count": len(meta["fields"]),
            "row_count": rows.get(code, ""),
            "module": meta["module"],
            "grain": meta["grain"],
        })
        for (cn, en, dtype, req, sens, rule, desc) in meta["fields"]:
            nid = f"{code}.{en}"
            field_nodes.append({
                "node_id": nid, "table_code": code, "cn_name": cn,
                "en_name": en, "dtype": dtype, "required": req,
                "sensitivity": sens, "rule": _mask_sensitive(rule),
                "desc": _mask_sensitive(desc), "domain": meta["domain"],
            })
            edges.append({
                "src_id": code, "dst_id": nid, "rel_type": "HAS_FIELD",
                "weight": 1, "field": en, "note": "",
            })
        # PK_OF：表 → 主键字段
        pk = meta["pk"]
        if pk not in fields_of[code]:
            raise SystemExit(f"{code} 的主键 {pk} 不在字段列表里")
        edges.append({
            "src_id": code, "dst_id": f"{code}.{pk}", "rel_type": "PK_OF",
            "weight": 1, "field": pk, "note": pk,
        })

    # ---- FK_REF：显式外键 ----
    fk_pairs = set()
    fk_unresolved = []
    for code, meta in _CODE2META.items():
        for fld, tgt, raw in _parse_fks(code, meta["fks"]):
            if tgt not in _CODE2META:
                fk_unresolved.append((code, fld, tgt, raw))
                continue
            key = (code, tgt)
            fk_pairs.add(key)
            edges.append({
                "src_id": code, "dst_id": tgt, "rel_type": "FK_REF",
                "weight": 1, "field": fld, "note": f"{fld} | {raw}",
            })

    # ---- SHARED_KEY ----
    # 分三层，精度从高到低，同一条 (表,字段) 只取最先命中的一层：
    #
    #   ① 字段自己的规则文本里点名了目标表 —— 最可信。
    #      「关联项目需求单 PRJ18」「关联招聘渠道表」这类写法在字典里
    #      非常普遍，直接读它比按字段名猜准得多，也天然解决了同名异实体：
    #      PRJ20.requirement_id 的规则写的是 PRJ18，PDT09.requirement_id
    #      的规则写的是「需求表」，两者指向不同实体，就不会被硬连到一起。
    #
    #   ② 全局唯一键（SHARED_KEYS）—— 字段名本身在全库只对应一个实体，
    #      如 emp_id/legal_entity_code/customer_id。
    #
    #   ③ *_emp_id / *_org_id 角色型后缀 —— 见下面 SUFFIX_KEY 一段。
    seen_edge = set()

    def _add_shared(code, fld, tgt, note):
        if tgt == code or tgt not in _CODE2META:
            return
        # 只跳过「同方向」已有外键的情况。
        # 反向的外键不算重复：ORG02.org_owner_emp_id→PPL01 与
        # PPL01.org_id→ORG02 是两个不同的语义，有向图上都要保留，
        # 早年按「任一对方向有 FK 就跳过」会把 PPL01→ORG02 这条主链吞掉。
        if (code, tgt) in fk_pairs:
            return
        k = (code, tgt, fld)
        if k in seen_edge:
            return
        seen_edge.add(k)
        edges.append({
            "src_id": code, "dst_id": tgt, "rel_type": "SHARED_KEY",
            "weight": 1, "field": fld, "note": note,
        })

    # ① 规则文本层。命中的 (表, 字段) 记为「已由规则解释」，
    #    后面 ②③ 两层不再重复解释同一列 —— 否则 channel_code 会既按规则
    #    连到 PTL02（招聘渠道），又按全局键连到 BIZ29（营销渠道），一列两义。
    rule_owned = set()
    for code, meta in _CODE2META.items():
        for (cn, en, dtype, req, sens, rule, desc) in meta["fields"]:
            # 布尔字段不可能持有外键。PTL27.is_key_position 的规则写的是
            # 「关联岗位表(ORG07)关键岗位标记」，语义是「照 ORG07 的标记取值」，
            # 不是外键引用 —— 这类必须排除，否则图上多出一条假关系。
            if dtype == "布尔":
                continue
            tgts = _resolve_targets_from_rule(rule)
            if tgts:
                rule_owned.add((code, en))
            for tgt in tgts:
                _add_shared(code, en, tgt,
                            f"{en} → {tgt}（字段规则声明引用："
                            f"{_brief(rule)}）")

    # ② 全局唯一键层
    for k, (anchor, excluded, _note) in SHARED_KEYS.items():
        if anchor not in _CODE2META:
            raise SystemExit(f"SHARED_KEYS[{k}] 的锚点表 {anchor} 不存在")
        for code, flds in fields_of.items():
            if k not in flds or code == anchor or code in excluded:
                continue
            if (code, k) in rule_owned:
                continue
            _add_shared(code, k, anchor,
                        f"{k} → {anchor}（共用全局实体键）")

    # ---- SUFFIX_KEY：以 *_emp_id / *_org_id 结尾的角色型引用 ----
    # 全库有 185 个这种字段（owner_emp_id 35 张表、approver_emp_id 13 张表…），
    # 语义是「这一行的某个角色由某位员工承担」，目标恒为 PPL01/ORG02，
    # 不存在同名异实体问题，所以按后缀规则补边是安全的。
    # fks 文本只覆盖了其中 113 个，剩下 72 个不补就会丢掉
    # 「项目由谁负责、审批人是谁」这类最常被问的关系。
    for suffix, anchor in (("_emp_id", "PPL01"), ("_org_id", "ORG02")):
        for code, flds in fields_of.items():
            if code == anchor:
                continue
            if (code, anchor) in fk_pairs or (anchor, code) in fk_pairs:
                continue
            for k in sorted(flds):
                if not k.endswith(suffix) or k in SHARED_KEYS:
                    continue
                if (code, k) in rule_owned:
                    continue
                edges.append({
                    "src_id": code, "dst_id": anchor,
                    "rel_type": "SHARED_KEY", "weight": 1, "field": k,
                    "note": f"{k} → {anchor}（角色型引用，按字段后缀识别）",
                })
    return table_nodes, field_nodes, edges, fk_unresolved


# ------------------------------- 统计 -------------------------------
def compute_stats(table_nodes, field_nodes, edges):
    """度数、连通分量、分域规模。表级子图与字段级子图分开算。

    连通性只看「表 → 表」的边（FK_REF + SHARED_KEY）：字段节点是
    叶子，算进去会让连通分量数恒为 1 或恒等于字段数，没有信息量。
    """
    deg = collections.Counter()
    out_deg = collections.Counter()
    in_deg = collections.Counter()
    table_to_table = []
    for e in edges:
        if e["rel_type"] in ("FK_REF", "SHARED_KEY"):
            table_to_table.append(e)
    for e in table_to_table:
        out_deg[e["src_id"]] += 1
        in_deg[e["dst_id"]] += 1
        deg[e["src_id"]] += 1
        deg[e["dst_id"]] += 1

    # 并查集求表级连通分量
    parent = {n["node_id"]: n["node_id"] for n in table_nodes}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    for e in table_to_table:
        union(e["src_id"], e["dst_id"])

    comp = collections.defaultdict(list)
    for n in table_nodes:
        comp[find(n["node_id"])].append(n["node_id"])
    comp_sizes = sorted((len(v) for v in comp.values()), reverse=True)
    isolated = [n["node_id"] for n in table_nodes if deg[n["node_id"]] == 0]

    by_domain = collections.defaultdict(lambda: {
        "tables": 0, "fields": 0, "fk_edges": 0, "shared_edges": 0,
        "internal_edges": 0, "cross_edges": 0})
    dom_of = {n["node_id"]: n["domain"] for n in table_nodes}
    for n in table_nodes:
        by_domain[n["domain"]]["tables"] += 1
        by_domain[n["domain"]]["fields"] += n["field_count"]
    for e in table_to_table:
        d1, d2 = dom_of[e["src_id"]], dom_of[e["dst_id"]]
        if e["rel_type"] == "FK_REF":
            by_domain[d1]["fk_edges"] += 1
        else:
            by_domain[d1]["shared_edges"] += 1
        if d1 == d2:
            by_domain[d1]["internal_edges"] += 1
        else:
            by_domain[d1]["cross_edges"] += 1
            by_domain[d2]["cross_edges"] += 1

    rel_count = collections.Counter(e["rel_type"] for e in edges)
    top = sorted(deg.items(), key=lambda kv: (-kv[1], kv[0]))[:20]
    top_in = sorted(in_deg.items(), key=lambda kv: (-kv[1], kv[0]))[:20]

    return {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "totals": {
            "table_nodes": len(table_nodes),
            "field_nodes": len(field_nodes),
            "nodes": len(table_nodes) + len(field_nodes),
            "edges": len(edges),
            "edge_types": dict(sorted(rel_count.items())),
        },
        "table_graph": {
            "nodes": len(table_nodes),
            "edges": len(table_to_table),
            "avg_degree": round(
                sum(deg.values()) / len(table_nodes), 3) if table_nodes else 0,
            "max_degree": max(deg.values()) if deg else 0,
            "isolated_tables": isolated,
            "isolated_count": len(isolated),
            "components": len(comp),
            "component_sizes": comp_sizes,
            "largest_component_pct": round(
                comp_sizes[0] / len(table_nodes) * 100, 2) if comp_sizes else 0,
        },
        "degree_distribution": dict(sorted(
            collections.Counter(deg.values()).items())),
        "top20_by_degree": [{"node_id": k, "degree": v} for k, v in top],
        "top20_by_indegree": [{"node_id": k, "indegree": v} for k, v in top_in],
        "by_domain": dict(sorted(by_domain.items(),
                                 key=lambda kv: -kv[1]["tables"])),
        "layers": dict(collections.Counter(n["layer"] for n in table_nodes)),
    }


# ------------------------------- 输出 -------------------------------
def _w(path, header, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=header, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow(r)


def write_csvs(dirpath, table_nodes, field_nodes, edges):
    _w(os.path.join(dirpath, "nodes_table.csv"),
       ["node_id", "label", "en", "domain", "layer", "pk", "field_count",
        "row_count", "module", "grain"], table_nodes)
    _w(os.path.join(dirpath, "nodes_field.csv"),
       ["node_id", "table_code", "cn_name", "en_name", "dtype", "required",
        "sensitivity", "rule", "desc", "domain"], field_nodes)
    _w(os.path.join(dirpath, "edges.csv"),
       ["src_id", "dst_id", "rel_type", "weight", "note", "field"], edges)


def _xml_escape(s):
    return (str(s).replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace('"', "&quot;"))


def write_graphml(dirpath, table_nodes, field_nodes, edges):
    """标准 GraphML。Gephi 认 <key> 声明的属性列，所以先把属性键声明出来。

    node id 用 字典编码 与 编码.字段名，注意 FigureML 的 id 只要求唯一，
    允许带点，Gephi 也接受。
    """
    path = os.path.join(dirpath, "graph.graphml")
    with open(path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n')
        f.write('<graphml xmlns="http://graphml.graphdrawing.org/xmlns"\n')
        f.write('         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n')
        f.write('         xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns '
                'http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">\n')
        # Gephi / yEd 靠这层 <key> 声明识别属性列；数值型的给 default 才好排序
        keys = [
            ("d_label", "label", "string", "node", None),
            ("d_kind", "kind", "string", "node", None),
            ("d_domain", "domain", "string", "node", None),
            ("d_layer", "layer", "string", "node", None),
            ("d_pk", "pk", "string", "node", None),
            ("d_dtype", "dtype", "string", "node", None),
            ("d_sens", "sensitivity", "string", "node", None),
            ("d_req", "required", "string", "node", None),
            ("d_rows", "row_count", "long", "node", 0),
            ("d_fc", "field_count", "long", "node", 0),
            ("d_tcode", "table_code", "string", "node", None),
            ("d_rel", "rel_type", "string", "edge", None),
            ("d_field", "field", "string", "edge", None),
            ("d_note", "note", "string", "edge", None),
            ("d_w", "weight", "double", "edge", 1.0),
        ]
        for kid, name, typ, for_, default in keys:
            dv = "" if default is None else f' default="{default}"'
            f.write(f'  <key id="{kid}" for="{for_}" attr.name="{name}" '
                    f'attr.type="{typ}"{dv}/>\n')
        f.write('  <graph id="yunqi-dictionary" edgedefault="directed">\n')
        for n in table_nodes:
            f.write(f'    <node id="{_xml_escape(n["node_id"])}">\n')
            for kid, val in (("d_label", n["label"]), ("d_kind", "table"),
                             ("d_domain", n["domain"]), ("d_layer", n["layer"]),
                             ("d_pk", n["pk"]), ("d_fc", n["field_count"]),
                             ("d_rows", n["row_count"] or 0)):
                f.write(f'      <data key="{kid}">{_xml_escape(val)}</data>\n')
            f.write('    </node>\n')
        for n in field_nodes:
            f.write(f'    <node id="{_xml_escape(n["node_id"])}">\n')
            for kid, val in (("d_label", n["cn_name"]), ("d_kind", "field"),
                             ("d_domain", n["domain"]), ("d_dtype", n["dtype"]),
                             ("d_sens", n["sensitivity"]),
                             ("d_req", n["required"]),
                             ("d_tcode", n["table_code"])):
                f.write(f'      <data key="{kid}">{_xml_escape(val)}</data>\n')
            f.write('    </node>\n')
        for i, e in enumerate(edges, 1):
            f.write(
                f'    <edge id="e{i}" source="{_xml_escape(e["src_id"])}" '
                f'target="{_xml_escape(e["dst_id"])}">\n')
            f.write(f'      <data key="d_rel">{_xml_escape(e["rel_type"])}</data>\n')
            f.write(f'      <data key="d_w">{e["weight"]}</data>\n')
            if e.get("field"):
                f.write(f'      <data key="d_field">'
                        f'{_xml_escape(e["field"])}</data>\n')
            if e["note"]:
                f.write(f'      <data key="d_note">'
                        f'{_xml_escape(e["note"])}</data>\n')
            f.write('    </edge>\n')
        f.write('  </graph>\n</graphml>\n')


def _cy_str(v):
    return '"' + str(v).replace("\\", "\\\\").replace('"', '\\"').replace(
        "\n", " ").replace("\r", " ") + '"'


def write_cypher(dirpath, table_nodes, field_nodes, edges, batch=500):
    """Neo4j 导入脚本。

    用 UNWIND $rows 一次带 500 行，6371 个字段节点只需 13 条语句，
    而逐条 CREATE 会产生 5000+ 行脚本、在 Browser 里贴到卡死。
    """
    path = os.path.join(dirpath, "neo4j_import.cypher")
    with open(path, "w", encoding="utf-8") as f:
        f.write("// 云启科技 全域数据字典知识图谱 —— Neo4j 批量导入\n")
        f.write("// 用法：Neo4j Browser 或 cypher-shell -f 本文件\n")
        f.write("// 全部边都是 MERGE，重跑不会产生重复。\n\n")
        f.write("CREATE CONSTRAINT tbl_code IF NOT EXISTS\n")
        f.write("  FOR (t:Table) REQUIRE t.code IS UNIQUE;\n")
        f.write("CREATE CONSTRAINT fld_id IF NOT EXISTS\n")
        f.write("  FOR (f:Field) REQUIRE f.id IS UNIQUE;\n\n")
        f.write(f"// 1. 表节点 {len(table_nodes)} 个\n")
        for i in range(0, len(table_nodes), batch):
            chunk = table_nodes[i:i + batch]
            f.write("UNWIND [\n")
            rows = []
            for n in chunk:
                rows.append(
                    "  {code:%s, label:%s, en:%s, domain:%s, layer:%s, "
                    "pk:%s, field_count:%d, row_count:%d}" % (
                        _cy_str(n["node_id"]), _cy_str(n["label"]),
                        _cy_str(n["en"]), _cy_str(n["domain"]),
                        _cy_str(n["layer"]), _cy_str(n["pk"]),
                        n["field_count"], n["row_count"] or 0))
            f.write(",\n".join(rows))
            f.write("\n] AS rows\n")
            f.write("UNWIND rows AS r\n")
            f.write("MERGE (t:Table {code: r.code})\n")
            f.write("SET t.label = r.label, t.en = r.en, "
                    "t.domain = r.domain, t.layer = r.layer,\n")
            f.write("    t.pk = r.pk, t.field_count = r.field_count, "
                    "t.row_count = r.row_count;\n\n")
        f.write(f"// 2. 字段节点 {len(field_nodes)} 个\n")
        for i in range(0, len(field_nodes), batch):
            chunk = field_nodes[i:i + batch]
            f.write("UNWIND [\n")
            rows = []
            for n in chunk:
                rows.append(
                    "  {id:%s, table:%s, cn:%s, en:%s, dtype:%s, req:%s, "
                    "sens:%s}" % (
                        _cy_str(n["node_id"]), _cy_str(n["table_code"]),
                        _cy_str(n["cn_name"]), _cy_str(n["en_name"]),
                        _cy_str(n["dtype"]), _cy_str(n["required"]),
                        _cy_str(n["sensitivity"])))
            f.write(",\n".join(rows))
            f.write("\n] AS rows\n")
            f.write("UNWIND rows AS r\n")
            f.write("MERGE (f:Field {id: r.id})\n")
            f.write("SET f.table_code = r.table, f.cn_name = r.cn, "
                    "f.en_name = r.en,\n")
            f.write("    f.dtype = r.dtype, f.required = r.req, "
                    "f.sensitivity = r.sens;\n\n")
        # 边按类型分开建：HAS_FIELD 带 MATCH 两个已存在节点，不能用 MERGE 猜
        rel_map = {"HAS_FIELD": "HAS_FIELD", "PK_OF": "PK_OF",
                   "FK_REF": "FK_REF", "SHARED_KEY": "SHARED_KEY"}
        for rel in ("HAS_FIELD", "PK_OF", "FK_REF", "SHARED_KEY"):
            sub = [e for e in edges if e["rel_type"] == rel]
            if not sub:
                continue
            f.write(f"// 3.{rel} 边 {len(sub)} 条\n")
            for i in range(0, len(sub), batch):
                chunk = sub[i:i + batch]
                f.write("UNWIND [\n")
                rows = []
                for e in chunk:
                    rows.append(
                        "  {src:%s, dst:%s, field:%s, note:%s}" % (
                            _cy_str(e["src_id"]), _cy_str(e["dst_id"]),
                            _cy_str(e.get("field", "")), _cy_str(e["note"])))
                f.write(",\n".join(rows))
                f.write("\n] AS rows\n")
                f.write("UNWIND rows AS r\n")
                if rel in ("HAS_FIELD", "PK_OF"):
                    f.write("MATCH (a:Table {code: r.src})\n")
                    f.write("MATCH (b:Field {id: r.dst})\n")
                    f.write(f"MERGE (a)-[x:{rel_map[rel]} {{field: r.field}}]->(b);\n\n")
                else:
                    f.write("MATCH (a:Table {code: r.src})\n")
                    f.write("MATCH (b:Table {code: r.dst})\n")
                    # MERGE 与 SET 必须同一条语句：中间加分号的话
                    # x 在新语句里未绑定，SET 会报 "Variable `x` not defined"
                    f.write(f"MERGE (a)-[x:{rel_map[rel]} {{field: r.field}}]->(b)\n")
                    f.write("SET x.note = r.note;\n\n")


def write_stats(dirpath, stats):
    path = os.path.join(dirpath, "graph_stats.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)


# ---------------------------- HTML 可视化 ----------------------------
_DOMAIN_COLORS = [
    ("人员主数据与任职", "#4f8ef7"),
    ("组织与岗位", "#22b8a6"),
    ("人力运营域", "#8b5cf6"),
    ("人才发展域", "#ec4899"),
    ("项目域", "#f59e0b"),
    ("业务域", "#10b981"),
    ("产品域", "#06b6d4"),
    ("财务域", "#ef4444"),
    ("战略域", "#a855f7"),
    ("OKR域", "#eab308"),
]


def write_html(dirpath, table_nodes, field_nodes, edges, stats):
    """单文件可视化：零 CDN、零外部字体，canvas 力导向 + 侧栏字段表。

    为什么不用 vis.js/d3：这个文件要能被随手发出去、离线打开、
    内网环境打开。外链 CDN 在断网或内网时就是白屏，所以图布局
    和交互全部自己写。
    """
    dom_idx = {d: i for i, (d, _) in enumerate(_DOMAIN_COLORS)}
    # 表级图的数据：只保留 FK_REF / SHARED_KEY
    t2t = [e for e in edges if e["rel_type"] in ("FK_REF", "SHARED_KEY")]
    nodes_js = []
    for n in table_nodes:
        nodes_js.append({
            "id": n["node_id"], "label": n["label"], "en": n["en"],
            "d": dom_idx.get(n["domain"], 0), "domain": n["domain"],
            "layer": n["layer"], "pk": n["pk"], "gr": n["grain"],
            "fc": n["field_count"], "rows": n["row_count"],
        })
    edges_js = [{"s": e["src_id"], "t": e["dst_id"], "r": e["rel_type"]}
                for e in t2t]
    fields_js = {}
    for f in field_nodes:
        fields_js.setdefault(f["table_code"], []).append(
            [f["cn_name"], f["en_name"], f["dtype"], f["required"],
             f["sensitivity"]])
    payload = {
        "nodes": nodes_js, "edges": edges_js, "fields": fields_js,
        "colors": [c for _, c in _DOMAIN_COLORS],
        "domains": [d for d, _ in _DOMAIN_COLORS],
    }
    data_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    t = stats["totals"]
    tg = stats["table_graph"]
    summary = (f"{t['table_nodes']} 张表 · {t['field_nodes']:,} 个字段 · "
               f"{tg['edges']:,} 条表间关联 · 最大连通分量 "
               f"{tg['largest_component_pct']}%")

    html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>云启科技 全域数据字典 · 知识图谱</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",
"Hiragino Sans GB","Microsoft YaHei",sans-serif;background:#0f1420;color:#e6edf7;
overflow:hidden;display:flex;flex-direction:column}
header{padding:14px 20px;border-bottom:1px solid #1e2a3d;display:flex;
align-items:center;gap:16px;flex-wrap:wrap;background:#121828;z-index:5}
h1{font-size:15px;font-weight:600;letter-spacing:.3px}
.sub{font-size:12px;color:#7c8aa5}
.search{margin-left:auto;display:flex;gap:8px;align-items:center}
input[type=text]{background:#0b1018;border:1px solid #243349;color:#e6edf7;
padding:7px 12px;border-radius:7px;font-size:13px;width:240px;outline:none}
input[type=text]:focus{border-color:#4f8ef7}
button{background:#1a2436;border:1px solid #243349;color:#b9c6da;
padding:7px 12px;border-radius:7px;font-size:12px;cursor:pointer}
button:hover{border-color:#4f8ef7;color:#e6edf7}
button.on{background:#4f8ef7;border-color:#4f8ef7;color:#fff}
main{flex:1;display:flex;min-height:0}
#stage{flex:1;position:relative;min-width:0}
canvas{display:block;width:100%;height:100%;cursor:grab}
#stage.grabbing canvas{cursor:grabbing}
#legend{position:absolute;left:14px;bottom:14px;background:rgba(12,17,26,.88);
border:1px solid #1e2a3d;border-radius:9px;padding:10px 12px;font-size:11.5px;
line-height:1.85;backdrop-filter:blur(6px);max-width:230px}
#legend b{display:block;margin-bottom:3px;color:#8fa3bf;font-weight:600;
font-size:11px;letter-spacing:.5px}
.lg{display:flex;align-items:center;gap:7px;cursor:pointer;user-select:none;
opacity:1;transition:opacity .15s}
.lg.off{opacity:.32}
.dot{width:9px;height:9px;border-radius:50%;flex:0 0 auto}
#hint{position:absolute;right:14px;bottom:14px;font-size:11px;color:#5d6d86;
text-align:right;line-height:1.7}
aside{width:352px;border-left:1px solid #1e2a3d;background:#121828;display:flex;
flex-direction:column;flex:0 0 auto}
#detail{padding:16px 18px;overflow-y:auto;flex:1}
#detail .empty{color:#5d6d86;font-size:12.5px;line-height:2}
#detail h2{font-size:15px;margin-bottom:2px;color:#fff;font-weight:600}
#detail .code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
font-size:12px;color:#4f8ef7;margin-bottom:10px}
.kv{display:flex;gap:10px;font-size:12px;margin-bottom:5px;line-height:1.5}
.kv .k{color:#7c8aa5;flex:0 0 62px}
.kv .v{color:#cfdaeb;word-break:break-all}
.grain{font-size:11.5px;color:#8fa3bf;line-height:1.65;background:#0b1018;
border-left:2px solid #243349;padding:8px 10px;border-radius:0 6px 6px 0;
margin:10px 0 14px}
.fld-h{font-size:11px;color:#7c8aa5;letter-spacing:.6px;margin:14px 0 7px;
border-top:1px solid #1e2a3d;padding-top:11px;display:flex;
justify-content:space-between}
table{width:100%;border-collapse:collapse;font-size:11.5px}
th{text-align:left;color:#6b7a92;font-weight:500;padding:4px 3px;
border-bottom:1px solid #1e2a3d;font-size:10.5px}
td{padding:4px 3px;border-bottom:1px solid #171f2d;vertical-align:top}
td.en{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#8fa3bf;
font-size:10.5px}
.sens{display:inline-block;padding:0 4px;border-radius:3px;font-size:9.5px;
font-weight:600}
.s-L0{background:#1b2a3d;color:#5d7fa8}.s-L1{background:#1d3348;color:#5aa9e6}
.s-L2{background:#3d2a1b;color:#e0a458}.s-L3{background:#3d1b22;color:#e06c78}
.req{color:#e0a458;font-weight:700}
#results{max-height:46%;overflow-y:auto;border-top:1px solid #1e2a3d;
display:none}
#results.on{display:block}
#results .rh{padding:9px 18px;font-size:11px;color:#7c8aa5;background:#0f1420;
position:sticky;top:0}
.ritem{padding:8px 18px;font-size:12.5px;cursor:pointer;
border-bottom:1px solid #171f2d;display:flex;gap:8px;align-items:baseline}
.ritem:hover{background:#16202f}
.ritem .rid{font-family:ui-monospace,Menlo,monospace;font-size:11px;
color:#4f8ef7;flex:0 0 auto}
.ritem .rnm{color:#cfdaeb;overflow:hidden;text-overflow:ellipsis;
white-space:nowrap}
::-webkit-scrollbar{width:8px;height:8px}
::-webkit-scrollbar-thumb{background:#243349;border-radius:4px}
::-webkit-scrollbar-track{background:transparent}
</style>
</head>
<body>
<header>
  <h1>云启科技 · 全域数据字典知识图谱</h1>
  <span class="sub" id="summary">__SUMMARY__</span>
  <div class="search">
    <input type="text" id="q" placeholder="搜表编码 / 中文名 / 英文名，如 BIZ01">
    <button id="btn-reset">重置视图</button>
  </div>
</header>
<main>
  <div id="stage">
    <canvas id="cv"></canvas>
    <div id="legend"></div>
    <div id="hint">滚轮缩放 · 拖拽平移 · 点击节点看字段<br>
      边：实线 = 显式外键　虚线 = 共用实体键</div>
  </div>
  <aside>
    <div id="detail"><div class="empty">从左侧点选一张表，<br>这里会列出它的全部字段、类型与敏感级。</div></div>
    <div id="results"></div>
  </aside>
</main>
<script>
const G = __DATA__;
const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
const stage = document.getElementById('stage');
const detail = document.getElementById('detail');
const resultsEl = document.getElementById('results');
const qEl = document.getElementById('q');

const N = G.nodes, E = G.edges;
const byId = {}; N.forEach(n => byId[n.id] = n);
const adj = {}; N.forEach(n => adj[n.id] = []);
E.forEach(e => { if (adj[e.s] && adj[e.t]) { adj[e.s].push(e.t); adj[e.t].push(e.s); } });

// ---- 力导向布局：自己写，避免外链库；参数针对"260 节点"量级调过 ----
const cnt = N.length;
N.forEach((n, i) => {
  const a = i / cnt * Math.PI * 2;
  const ring = 120 + (i % 7) * 46;
  n.x = Math.cos(a) * ring + (Math.random() - .5) * 30;
  n.y = Math.sin(a) * ring + (Math.random() - .5) * 30;
  n.vx = 0; n.vy = 0; n.deg = adj[n.id].length;
  n.r = 3.2 + Math.sqrt(n.deg) * 1.5;
});
const idx = {}; N.forEach((n, i) => idx[n.id] = i);
const LE = E.map(e => ({ a: idx[e.s], b: idx[e.t], r: e.r })).filter(x => x.a !== undefined && x.b !== undefined);

// 理想边长：按节点数与画布面积估，别写死
const IDEAL = Math.sqrt((1280 * 820) / cnt) * 1.05;

function step(alpha) {
  // 斥力：F = IDEAL^2 / d，只算 520px 内的邻居
  // （O(n^2)，260 节点 ≈ 3.4 万次/帧，现代浏览器无压力，也就不用四叉树了）
  for (let i = 0; i < cnt; i++) {
    const a = N[i];
    for (let j = i + 1; j < cnt; j++) {
      const b = N[j];
      let dx = b.x - a.x, dy = b.y - a.y;
      let d2 = dx * dx + dy * dy;
      if (d2 < 0.01) {
        // 完全重合时给一个随机方向，否则除零
        dx = Math.random() - .5; dy = Math.random() - .5; d2 = 0.01;
      }
      if (d2 > 270400) continue;
      const d = Math.sqrt(d2);
      const f = IDEAL * IDEAL / d * 0.014;
      const ux = dx / d, uy = dy / d;
      a.vx -= ux * f; a.vy -= uy * f;
      b.vx += ux * f; b.vy += uy * f;
    }
  }
  // 弹簧：外键更紧，共用键更松。
  // 关键：k 要按两端度数开方归一 —— 否则 PPL01 这种 217 度的中心节点
  // 会被 217 条边同时拉、单帧力超阈值，积分直接发散（实测 3 帧飞到 18 万像素）。
  for (const e of LE) {
    const a = N[e.a], b = N[e.b];
    let dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || .01;
    const rest = e.r === 'FK_REF' ? IDEAL * 0.62 : IDEAL * 1.05;
    const k0 = e.r === 'FK_REF' ? 0.10 : 0.045;
    const k = k0 / Math.sqrt(Math.max(1, Math.min(a.deg, b.deg)));
    const f = (d - rest) * k;
    const ux = dx / d, uy = dy / d;
    a.vx += ux * f; a.vy += uy * f;
    b.vx -= ux * f; b.vy -= uy * f;
  }
  // 向心力 + 阻尼 + 位移硬限幅
  for (const n of N) {
    n.vx += -n.x * 0.0022; n.vy += -n.y * 0.0022;
    n.vx *= 0.72; n.vy *= 0.72;
    // 单帧位移封顶，保证任何参数下都不会发散
    let dx = n.vx * alpha, dy = n.vy * alpha;
    const m = Math.hypot(dx, dy), CAP = 9;
    if (m > CAP) { dx = dx / m * CAP; dy = dy / m * CAP; }
    n.x += dx; n.y += dy;
  }
}

// ---- 视图变换 ----
let tx = 0, ty = 0, scale = 1, dragging = false, moved = false;
let lx = 0, ly = 0, selected = null, hovered = null;
const hidden = new Set();

function resize() {
  const dpr = window.devicePixelRatio || 1;
  cv.width = stage.clientWidth * dpr;
  cv.height = stage.clientHeight * dpr;
  cv.style.width = stage.clientWidth + 'px';
  cv.style.height = stage.clientHeight + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
new ResizeObserver(resize).observe(stage);

function toScreen(x, y) {
  return [x * scale + stage.clientWidth / 2 + tx,
          y * scale + stage.clientHeight / 2 + ty];
}
function toWorld(sx, sy) {
  return [(sx - stage.clientWidth / 2 - tx) / scale,
          (sy - stage.clientHeight / 2 - ty) / scale];
}

function draw() {
  const W = stage.clientWidth, H = stage.clientHeight;
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  // 边
  for (const e of LE) {
    const a = N[e.a], b = N[e.b];
    if (hidden.has(a.domain) || hidden.has(b.domain)) continue;
    const [x1, y1] = toScreen(a.x, a.y), [x2, y2] = toScreen(b.x, b.y);
    const hi = selected && (a.id === selected || b.id === selected);
    ctx.beginPath();
    if (e.r === 'SHARED_KEY') {
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = hi ? 'rgba(120,170,255,.62)' : 'rgba(70,98,140,.28)';
      ctx.lineWidth = 1;
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = hi ? 'rgba(120,170,255,.85)' : 'rgba(78,112,162,.42)';
      ctx.lineWidth = hi ? 1.7 : 1;
    }
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  ctx.setLineDash([]);
  // 节点
  for (const n of N) {
    if (hidden.has(n.domain)) continue;
    const [x, y] = toScreen(n.x, n.y);
    if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue;
    const col = G.colors[n.d] || '#888';
    const isSel = n.id === selected, isHov = n.id === hovered;
    if (isSel || isHov) {
      ctx.beginPath(); ctx.arc(x, y, n.r + 5, 0, 7);
      ctx.fillStyle = col + '33'; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(x, y, n.r, 0, 7);
    ctx.fillStyle = col; ctx.fill();
    if (isSel) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.stroke(); }
    // 标签：只有放大后或选中/悬停才画，否则 260 个标签糊成一团
    if (scale > 1.15 || isSel || isHov || n.deg >= 12) {
      ctx.font = (isSel ? '600 11.5px ' : '10.5px ') +
        '-apple-system,"PingFang SC",sans-serif';
      ctx.fillStyle = isSel ? '#fff' : (isHov ? '#cfdaeb' : 'rgba(180,196,218,.78)');
      ctx.textAlign = 'center';
      ctx.fillText(n.id, x, y - n.r - 5);
    }
  }
  ctx.restore();
}

let animating = true, tick = 0;
const TOTAL = 460;
function loop() {
  if (animating && tick < TOTAL) {
    // 退火：位移系数 1 → 0.06，前段散开、后段收敛，避免一直在抖
    step(1 - 0.94 * (tick / TOTAL));
    tick++;
    if (tick === TOTAL) animating = false;
  }
  draw();
  requestAnimationFrame(loop);
}

// ---- 交互 ----
cv.addEventListener('wheel', ev => {
  ev.preventDefault();
  const [wx, wy] = toWorld(ev.offsetX, ev.offsetY);
  const k = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
  scale = Math.max(.18, Math.min(6, scale * k));
  const [nx, ny] = toScreen(wx, wy);
  tx += ev.offsetX - nx; ty += ev.offsetY - ny;
}, { passive: false });

cv.addEventListener('mousedown', ev => {
  dragging = true; moved = false; lx = ev.offsetX; ly = ev.offsetY;
  stage.classList.add('grabbing');
});
window.addEventListener('mousemove', ev => {
  if (dragging) {
    const dx = ev.movementX, dy = ev.movementY;
    if (Math.abs(dx) + Math.abs(dy) > 1) moved = true;
    tx += dx; ty += dy;
    return;
  }
  const r = cv.getBoundingClientRect();
  if (ev.clientX < r.left || ev.clientX > r.right ||
      ev.clientY < r.top || ev.clientY > r.bottom) { hovered = null; return; }
  hovered = pick(ev.clientX - r.left, ev.clientY - r.top);
});
window.addEventListener('mouseup', () => {
  dragging = false; stage.classList.remove('grabbing');
});
cv.addEventListener('click', ev => {
  if (moved) return;
  const hit = pick(ev.offsetX, ev.offsetY);
  if (hit) selectNode(hit);
});

function pick(sx, sy) {
  let best = null, bd = 1e9;
  for (const n of N) {
    if (hidden.has(n.domain)) continue;
    const [x, y] = toScreen(n.x, n.y);
    const d = (x - sx) ** 2 + (y - sy) ** 2;
    const rr = (n.r + 6) ** 2;
    if (d < rr && d < bd) { bd = d; best = n.id; }
  }
  return best;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function selectNode(id) {
  selected = id;
  const n = byId[id];
  const flds = G.fields[id] || [];
  const fkOut = E.filter(e => e.s === id), fkIn = E.filter(e => e.t === id);
  const outs = fkOut.map(e => byId[e.t] ? `<span style="color:#4f8ef7">${e.t}</span> ${esc(byId[e.t].label)}` : e.t);
  const ins = fkIn.map(e => byId[e.s] ? `<span style="color:#4f8ef7">${e.s}</span> ${esc(byId[e.s].label)}` : e.s);
  detail.innerHTML = `
    <h2>${esc(n.label)}</h2>
    <div class="code">${esc(n.id)} · ${esc(n.en)}</div>
    <div class="kv"><span class="k">所属域</span><span class="v">${esc(n.domain)}</span></div>
    <div class="kv"><span class="k">表类型</span><span class="v">${esc(n.layer)}</span></div>
    <div class="kv"><span class="k">主键</span><span class="v" style="font-family:monospace">${esc(n.pk)}</span></div>
    <div class="kv"><span class="k">字段数</span><span class="v">${n.fc}</span></div>
    <div class="kv"><span class="k">数据行数</span><span class="v">${n.rows ? Number(n.rows).toLocaleString() : '（未生成）'}</span></div>
    <div class="grain">${esc(n.gr || "")}</div>
    ${outs.length ? `<div class="fld-h"><span>引用出去（${outs.length}）</span></div>` + outs.map(x => `<div style="font-size:11.5px;line-height:1.8">· ${x}</div>`).join('') : ''}
    ${ins.length ? `<div class="fld-h"><span>被引用（${ins.length}）</span></div>` + ins.map(x => `<div style="font-size:11.5px;line-height:1.8">· ${x}</div>`).join('') : ''}
    <div class="fld-h"><span>字段清单</span><span>${flds.length}</span></div>
    <table><thead><tr><th style="width:34%">中文名</th><th>英文名</th><th style="width:44px">敏感</th></tr></thead>
    <tbody>${flds.map(f => `<tr>
      <td>${esc(f[0])}${f[3] === 'Y' ? ' <span class="req">*</span>' : ''}</td>
      <td class="en">${esc(f[1])}</td>
      <td><span class="sens s-${esc(f[4])}">${esc(f[4])}</span></td>
    </tr>`).join('')}</tbody></table>`;
}

// ---- 搜索 ----
qEl.addEventListener('input', () => {
  const q = qEl.value.trim().toLowerCase();
  if (!q) { resultsEl.classList.remove('on'); resultsEl.innerHTML = ''; return; }
  const hits = N.filter(n => n.id.toLowerCase().includes(q) ||
    n.label.toLowerCase().includes(q) || n.en.toLowerCase().includes(q)).slice(0, 60);
  resultsEl.innerHTML = `<div class="rh">匹配 ${hits.length} 张表</div>` +
    hits.map(n => `<div class="ritem" data-id="${n.id}">
      <span class="rid">${n.id}</span>
      <span class="rnm">${esc(n.label)}</span>
      <span style="color:#5d6d86;font-size:11px;margin-left:auto">${n.fc}</span>
    </div>`).join('');
  resultsEl.classList.add('on');
  resultsEl.querySelectorAll('.ritem').forEach(el => {
    el.onclick = () => {
      const id = el.dataset.id;
      const n = byId[id];
      selected = id;
      // 把该节点拖到视野中心，缩放拉近
      tx = -n.x * 1.8; ty = -n.y * 1.8; scale = 1.8;
      selectNode(id);
    };
  });
});
qEl.addEventListener('keydown', ev => {
  if (ev.key === 'Enter') {
    const first = resultsEl.querySelector('.ritem');
    if (first) first.click();
  }
});

// ---- 图例（点击可隐藏/显示某域） ----
const legend = document.getElementById('legend');
legend.innerHTML = '<b>按域筛选</b>' + G.domains.map((d, i) =>
  `<div class="lg" data-d="${i}"><span class="dot" style="background:${G.colors[i]}"></span>${d}</div>`
).join('');
legend.querySelectorAll('.lg').forEach(el => {
  el.onclick = () => {
    const i = +el.dataset.d, dn = G.domains[i];
    if (hidden.has(dn)) { hidden.delete(dn); el.classList.remove('off'); }
    else { hidden.add(dn); el.classList.add('off'); }
  };
});

document.getElementById('btn-reset').onclick = () => {
  tx = 0; ty = 0; scale = 1; selected = null; hovered = null;
  hidden.clear();
  legend.querySelectorAll('.lg').forEach(el => el.classList.remove('off'));
  resultsEl.classList.remove('on'); qEl.value = '';
  detail.innerHTML = '<div class="empty">从左侧点选一张表，<br>这里会列出它的全部字段、类型与敏感级。</div>';
  // 重新抖一下，让布局从当前状态再松一次
  N.forEach(n => {
    const a = Math.random() * Math.PI * 2, r = 120 + Math.random() * 340;
    n.x = Math.cos(a) * r; n.y = Math.sin(a) * r; n.vx = 0; n.vy = 0;
  });
  tick = 0; animating = true;
};

resize();
loop();
// 自适应首屏：找出布局包围盒，等比缩放到画布内
setTimeout(() => {
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  N.forEach(n => {
    minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
  });
  const w = maxX - minX || 1, h = maxY - minY || 1;
  const s = Math.min(stage.clientWidth / (w + 180), stage.clientHeight / (h + 180));
  scale = Math.max(.22, Math.min(2.2, s));
  tx = -(minX + maxX) / 2 * scale; ty = -(minY + maxY) / 2 * scale;
}, 2600);
</script>
</body>
</html>
"""
    html = html.replace("__SUMMARY__", summary).replace("__DATA__", data_json)
    path = os.path.join(dirpath, "graph_view.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(html)


# ------------------------------ 自检 ------------------------------
def self_check(table_nodes, field_nodes, edges, stats, fk_unresolved):
    """--check 模式的断言集合。返回 (errors, warnings)。"""
    errs, warns = [], []
    tset = {n["node_id"] for n in table_nodes}
    fset = {n["node_id"] for n in field_nodes}

    # 1) 每张表至少一条 HAS_FIELD（无孤立表节点）
    has = collections.Counter(e["src_id"] for e in edges
                              if e["rel_type"] == "HAS_FIELD")
    orphan = [t for t in tset if has[t] == 0]
    if orphan:
        errs.append(f"孤立表节点（无 HAS_FIELD）：{len(orphan)} 张 {orphan[:5]}")

    # 2) 每条边的两端都必须存在
    for e in edges:
        if e["rel_type"] in ("HAS_FIELD", "PK_OF"):
            if e["src_id"] not in tset:
                errs.append(f"边源表不存在：{e['src_id']}")
                break
            if e["dst_id"] not in fset:
                errs.append(f"边目标字段不存在：{e['dst_id']}")
                break
        else:
            if e["src_id"] not in tset or e["dst_id"] not in tset:
                errs.append(f"表间边端点不存在：{e['src_id']}→{e['dst_id']}")
                break

    # 3) FK_REF 目标表必须存在
    bad_fk = [e for e in edges if e["rel_type"] == "FK_REF"
              and e["dst_id"] not in tset]
    if bad_fk:
        errs.append(f"FK_REF 目标表不存在：{len(bad_fk)} 条")

    # 4) 统计与实际一致
    n_fk = sum(1 for e in edges if e["rel_type"] == "FK_REF")
    n_sk = sum(1 for e in edges if e["rel_type"] == "SHARED_KEY")
    n_hf = sum(1 for e in edges if e["rel_type"] == "HAS_FIELD")
    n_pk = sum(1 for e in edges if e["rel_type"] == "PK_OF")
    if stats["totals"]["table_nodes"] != len(table_nodes):
        errs.append("stats 表节点数与实际不符")
    if stats["totals"]["field_nodes"] != len(field_nodes):
        errs.append("stats 字段节点数与实际不符")
    if stats["totals"]["edges"] != len(edges):
        errs.append("stats 边数与实际不符")
    expect = {"HAS_FIELD": n_hf, "PK_OF": n_pk, "FK_REF": n_fk,
              "SHARED_KEY": n_sk}
    for k, v in expect.items():
        if stats["totals"]["edge_types"].get(k, 0) != v:
            errs.append(f"stats 边类型 {k} 计数不符")
    if stats["table_graph"]["edges"] != n_fk + n_sk:
        errs.append("stats 表级边数不符")

    # 5) 主键必须唯一且 PK_OF 恰好每表一条
    pk_of = collections.Counter(e["src_id"] for e in edges
                                if e["rel_type"] == "PK_OF")
    for t in tset:
        if pk_of[t] != 1:
            errs.append(f"{t} 的 PK_OF 边数 = {pk_of[t]}（应为 1）")
            break

    # 6) 字段节点 id 唯一性
    if len(fset) != len(field_nodes):
        errs.append("字段节点 id 有重复")

    # 7) 未解析的 FK 目标只记警告（字典里明确写了"外部系统"）
    if fk_unresolved:
        warns.append(f"fks 文本中有 {len(fk_unresolved)} 段无法解析到表编码："
                     + "；".join(sorted({u[2] for u in fk_unresolved})[:4]))

    # 8) 连通性：最大分量应覆盖多数表
    if stats["table_graph"]["largest_component_pct"] < 80:
        warns.append("最大连通分量仅覆盖 "
                     f"{stats['table_graph']['largest_component_pct']}% 的表，"
                     "检查是否漏解析外键")
    return errs, warns


def main():
    ap = argparse.ArgumentParser(description="导出数据字典知识图谱")
    ap.add_argument("--check", action="store_true", help="只自检，不写文件")
    ap.add_argument("--out", default=OUT, help="输出目录（默认 output/graph）")
    args = ap.parse_args()

    table_nodes, field_nodes, edges, fk_unresolved = build_graph()
    stats = compute_stats(table_nodes, field_nodes, edges)
    errs, warns = self_check(table_nodes, field_nodes, edges, stats,
                             fk_unresolved)

    t = stats["totals"]
    tg = stats["table_graph"]
    print("=" * 70)
    print(f"表节点 {t['table_nodes']}　字段节点 {t['field_nodes']:,}　"
          f"节点合计 {t['nodes']:,}　边 {t['edges']:,}")
    print("边类型：" + "　".join(f"{k} {v:,}" for k, v in
                                 t["edge_types"].items()))
    print(f"表级图：{tg['edges']:,} 条边，平均度 {tg['avg_degree']}，"
          f"最大度 {tg['max_degree']}")
    print(f"连通分量 {tg['components']} 个，最大分量覆盖 "
          f"{tg['largest_component_pct']}%，孤立表 {tg['isolated_count']} 张")
    if fk_unresolved:
        print(f"未解析 fks 片段：{len(fk_unresolved)}")
    for w in warns:
        print(f"⚠️  {w}")
    for e in errs:
        print(f"❌  {e}")

    if args.check:
        print("=" * 70)
        print("自检" + ("通过" if not errs else f"失败（{len(errs)} 项）"))
        return 1 if errs else 0

    os.makedirs(args.out, exist_ok=True)
    write_csvs(args.out, table_nodes, field_nodes, edges)
    write_graphml(args.out, table_nodes, field_nodes, edges)
    write_cypher(args.out, table_nodes, field_nodes, edges)
    write_stats(args.out, stats)
    write_html(args.out, table_nodes, field_nodes, edges, stats)
    print("=" * 70)
    print(f"已写出 → {args.out}")
    for fn in ("nodes_table.csv", "nodes_field.csv", "edges.csv",
               "graph.graphml", "neo4j_import.cypher", "graph_stats.json",
               "graph_view.html"):
        p = os.path.join(args.out, fn)
        if os.path.exists(p):
            print(f"  {fn:24} {os.path.getsize(p):>9,} B")
    print("自检" + ("通过" if not errs else f"失败（{len(errs)} 项）"))
    return 1 if errs else 0


if __name__ == "__main__":
    sys.exit(main())
