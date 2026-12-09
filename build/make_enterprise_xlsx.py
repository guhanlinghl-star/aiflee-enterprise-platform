# -*- coding: utf-8 -*-
"""
装配：把 build/domains/*.py 各域模块装配成《互联网企业全域数据字典》Excel。
运行：python3 build/make_enterprise_xlsx.py
"""
import os
import sys
import importlib.util
import glob
import unicodedata

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

OUT = os.path.join(ROOT, "output", "互联网企业全域数据字典_v1.0.xlsx")
SHEETNAME = os.path.join(ROOT, "output", "sheetname_mapping.json")

# ---------------- 域定义（顺序即 sheet 顺序） ----------------
DOMAINS = [
    ("PPL", "人员主数据与任职", "people_core", True),
    ("ORG", "组织与岗位", "people_core", True),
    ("POP", "人力运营（考勤/假勤/培训/技能）", "people_ops", True),
    ("PTL", "人才发展（招聘/绩效/薪酬/离职）", "people_ops", True),
    ("PRJ", "项目域", "project_domain", True),
    ("BIZ", "业务域", "business_domain", True),
    ("PDT", "产品域", "product_domain", True),
    ("FIN", "财务域", "finance_domain", True),
    ("STR", "战略域", "strategy_domain", True),
    ("OKR", "OKR 域", "strategy_domain", True),
]

# 每个 sheet 聚合哪些域前缀
SHEETS = [
    ("04-人员与组织", ["PPL", "ORG"]),
    ("05-人力运营与人才", ["POP", "PTL"]),
    ("06-项目域", ["PRJ"]),
    ("07-业务域", ["BIZ"]),
    ("08-产品域", ["PDT"]),
    ("09-财务域", ["FIN"]),
    ("10-战略与OKR", ["STR", "OKR"]),
]

# ---------------- 公共审计字段（自动追加） ----------------
COMMON_FIELDS = [
    ("数据来源系统", "source_system", "字符(32)", "Y", "L0", "写入该记录的源系统标识，如 HRIS/CRM/ERP/JIRA/自建", "数据血缘与故障定位"),
    ("创建时间", "create_time", "时间戳", "Y", "L0", "源系统记录创建时间，精确到秒", "数据时效与增量抽取"),
    ("更新时间", "update_time", "时间戳", "Y", "L0", "源系统最后一次更新时间；CDC 增量水位", "增量同步与幂等"),
    ("是否删除", "is_deleted", "布尔", "Y", "L0", "逻辑删除标记；所有查询默认过滤=0", "软删除一致性"),
]

# ---------------- 样式 ----------------
NAVY = "16324F"
BLUE = "24557F"
STEEL = "3A6E9F"
LIGHT = "DCE6F1"
LIGHTER = "F4F7FB"
WHITE = "FFFFFF"
ORANGE = "C55A11"
GOLD = "FFF2CC"

FONT_TITLE = Font(name="微软雅黑", size=18, bold=True, color=NAVY)
FONT_SUB = Font(name="微软雅黑", size=9, color="595959")
FONT_HEAD = Font(name="微软雅黑", size=9, bold=True, color=WHITE)
FONT_CELL = Font(name="微软雅黑", size=8.5, color="262626")
FONT_BOLD = Font(name="微软雅黑", size=9, bold=True, color=NAVY)
FONT_MONO = Font(name="Consolas", size=8.5, color="262626")
FONT_SECTION = Font(name="微软雅黑", size=10, bold=True, color=WHITE)

FILL_HEAD = PatternFill("solid", fgColor=STEEL)
FILL_HEAD_DARK = PatternFill("solid", fgColor=NAVY)
FILL_ALT = PatternFill("solid", fgColor=LIGHTER)
FILL_SECTION = PatternFill("solid", fgColor=BLUE)
FILL_TABLE_INFO = PatternFill("solid", fgColor=LIGHT)

THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

ALIGN_WRAP = Alignment(horizontal="left", vertical="center", wrap_text=True)
ALIGN_CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)

SENS_FILL = {
    "L0": PatternFill("solid", fgColor="E2EFDA"),
    "L1": PatternFill("solid", fgColor="DDEBF7"),
    "L2": PatternFill("solid", fgColor="FFF2CC"),
    "L3": PatternFill("solid", fgColor="FBE4E4"),
}
REQ_FILL = {
    "Y": PatternFill("solid", fgColor="E2EFDA"),
    "N": PatternFill("solid", fgColor="FFFFFF"),
    "C": PatternFill("solid", fgColor="FFF2CC"),
}

DOMAIN_FILL = {
    "PPL": "DDEBF7", "ORG": "D9E1F2", "POP": "E2EFDA", "PTL": "EBF1DE",
    "PRJ": "FFF2CC", "BIZ": "FCE4D6", "PDT": "E4DFEC", "FIN": "F8CBAD",
    "STR": "D6DCE4", "OKR": "E2D9EC",
}


def load_module(fname):
    path = os.path.join(HERE, "domains", fname + ".py")
    if not os.path.exists(path):
        return None
    spec = importlib.util.spec_from_file_location("d_" + fname, path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def style_header(ws, row, ncol, dark=False):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=row, column=c)
        cell.font = FONT_HEAD
        cell.fill = FILL_HEAD_DARK if dark else FILL_HEAD
        cell.alignment = ALIGN_CENTER
        cell.border = BORDER
    ws.row_dimensions[row].height = 28


def add_title(ws, title, subtitle, ncol):
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=ncol)
    c = ws.cell(row=1, column=1, value=title)
    c.font = FONT_TITLE
    c.alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[1].height = 34

    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=ncol)
    c = ws.cell(row=2, column=1, value=subtitle)
    c.font = FONT_SUB
    c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[2].height = 22
    ws.row_dimensions[3].height = 8


def _text_units(s):
    """按显示宽度估算字符数：CJK/全角算 2，其余算 1。"""
    n = 0
    for ch in str(s):
        n += 2 if unicodedata.east_asian_width(ch) in ("W", "F", "A") else 1
    return n


def fit_row_height(ws, row, widths, ncols, font_pt=8.5, min_h=15, max_h=160):
    """openpyxl 不会自动撑高行，wrap_text 的文字会被裁切，这里按内容算行高。"""
    lines = 1
    for c in range(1, ncols + 1):
        v = ws.cell(row=row, column=c).value
        if v is None or v == "":
            continue
        w = widths[c - 1] if c - 1 < len(widths) else 12
        # 列宽单位≈1 个 ASCII 字符，扣除左右内边距约 1.2
        cap = max(int(w * 1.05), 4)
        need = 0
        for seg in str(v).split("\n"):
            need += max(1, -(-_text_units(seg) // cap))
        lines = max(lines, need)
    ws.row_dimensions[row].height = max(min_h, min(max_h, lines * (font_pt + 4.6) + 2))


def write_grid(ws, headers, rows, start_row, widths, center_cols=(), mono_cols=(),
               sens_col=None, req_col=None, alt=True, set_widths=True):
    for i, h in enumerate(headers, 1):
        ws.cell(row=start_row, column=i, value=h)
    style_header(ws, start_row, len(headers))
    if set_widths:
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w

    for r, row in enumerate(rows, start_row + 1):
        for c, val in enumerate(row, 1):
            cell = ws.cell(row=r, column=c, value=val)
            cell.font = FONT_MONO if c in mono_cols else FONT_CELL
            cell.alignment = ALIGN_CENTER if c in center_cols else ALIGN_WRAP
            cell.border = BORDER
            if alt and (r - start_row) % 2 == 0:
                cell.fill = FILL_ALT
        if sens_col:
            lv = ws.cell(row=r, column=sens_col).value
            if lv in SENS_FILL:
                ws.cell(row=r, column=sens_col).fill = SENS_FILL[lv]
        if req_col:
            rv = ws.cell(row=r, column=req_col).value
            if rv in REQ_FILL:
                ws.cell(row=r, column=req_col).fill = REQ_FILL[rv]
        fit_row_height(ws, r, widths, len(headers))
    return start_row + len(rows) + 1


# ================= 装配各域 =================
mods = {}
for _, _, fname, _ in DOMAINS:
    if fname not in mods:
        m = load_module(fname)
        mods[fname] = m
        if m is None:
            print(f"!! 缺少域模块：{fname}.py")

# 一个模块可能承载多个前缀（people_core=PPL+ORG、people_ops=POP+PTL、strategy=STR+OKR），
# 附属数据的「数据域」列要按它真正引用的表判定，否则 PPL 的指标会被记成 ORG。
_CODE2PREFIX = {}
_EN2PREFIX = {}
for _p, _, _f, _ in DOMAINS:
    _m = mods.get(_f)
    if _m is None:
        continue
    for _t in getattr(_m, "TABLES", []):
        if str(_t.get("code", "")).startswith(_p):
            _CODE2PREFIX[_t["code"]] = _p
            _EN2PREFIX[_t["en"]] = _p


def _attr_domain(item, fallback):
    """先看元组里的表编码字段，再看文本里出现的表编码/英文表名，最后退回模块首个前缀。"""
    for tok in item:
        if isinstance(tok, str) and len(tok) == 5 and tok[:3] in _CODE2PREFIX:
            return _CODE2PREFIX[tok[:3]]
    text = " ".join(str(t) for t in item)
    for code, pfx in _CODE2PREFIX.items():
        if code in text:
            return pfx
    for code, pfx in _EN2PREFIX.items():
        if code in text:
            return pfx
    return fallback


TABLES = []          # 全部表
FIELDS = {}          # code -> [(cn,en,dt,req,sens,rule,note)] 已追加公共字段
METRICS = []
DQ = []
GLOSSARY = []
_seen_mods = set()   # 一个模块可能挂多个前缀（people_core=PPL+ORG），附属数据只能收一次

for prefix, dname, fname, _ in DOMAINS:
    m = mods.get(fname)
    if m is None:
        continue
    for t in getattr(m, "TABLES", []):
        if not str(t.get("code", "")).startswith(prefix):
            continue
        t = dict(t)
        t.setdefault("fks", "")
        TABLES.append(t)
    for k, v in getattr(m, "FIELDS", {}).items():
        if k.startswith(prefix):
            FIELDS[k] = list(v)
    if fname in _seen_mods:
        continue
    _seen_mods.add(fname)
    for it in getattr(m, "METRICS", []) or []:
        METRICS.append((_attr_domain(it, prefix),) + tuple(it))
    for it in getattr(m, "DQ", []) or []:
        DQ.append((_attr_domain(it, prefix),) + tuple(it))
    for it in getattr(m, "GLOSSARY", []) or []:
        GLOSSARY.append((_attr_domain(it, prefix),) + tuple(it))

# 追加公共审计字段
for code in FIELDS:
    FIELDS[code] = FIELDS[code] + COMMON_FIELDS

_PREFIX_ORDER = {p: i for i, (p, _, _, _) in enumerate(DOMAINS)}
TABLES.sort(key=lambda t: (_PREFIX_ORDER.get(t["code"][:3], 99), t["code"]))
DOMAIN_OF = {t["code"]: t["domain"] for t in TABLES}

N_FIELDS = sum(len(v) for v in FIELDS.values())

# ================= 建工作簿 =================
wb = Workbook()

# ---------- 00 封面 ----------
ws = wb.active
ws.title = "00-封面与说明"
ws.sheet_view.showGridLines = False
for col, w in zip("ABCDE", [4, 27, 52, 40, 22]):
    ws.column_dimensions[col].width = w

ws.merge_cells("B2:E2")
c = ws["B2"]
c.value = "互联网企业全域数据字典"
c.font = Font(name="微软雅黑", size=30, bold=True, color=NAVY)
c.alignment = Alignment(horizontal="left", vertical="center")
ws.row_dimensions[2].height = 48

ws.merge_cells("B3:E3")
c = ws["B3"]
c.value = "人员与组织 · 项目 · 业务 · 产品 · 财务 · 战略与 OKR  ——  十域一体\nPPL 人员 / ORG 组织 / POP 人力运营 / PTL 人才发展 / PRJ 项目 / BIZ 业务 / PDT 产品 / FIN 财务 / STR 战略 / OKR"
c.font = Font(name="微软雅黑", size=10.5, color=STEEL)
c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
ws.row_dimensions[3].height = 40

ws.merge_cells("B4:E4")
c = ws["B4"]
c.value = f"版本 v1.0    |    共 {len(TABLES)} 张表 / {N_FIELDS} 个字段    |    模拟对象：5000-20000 人规模的互联网公司（多业务线、多法人、有海外主体）"
c.font = Font(name="微软雅黑", size=9, color="808080")
ws.row_dimensions[4].height = 24

r = 6
ws.cell(row=r, column=2, value="一、这份字典解决什么问题").font = Font(name="微软雅黑", size=13, bold=True, color=NAVY)
ws.row_dimensions[r].height = 28

problems = [
    ("口径打架", "同一个「人效」，财务按营业收入/人数算，HR 按毛利/人数算，战略按 OKR 达成率算，会上吵三小时。", "09/12 两个 sheet 把所有指标的口径公式、分子分母、基准日写死，全公司只能引用这一份。"),
    ("数据孤岛", "HR 系统里不知道这个人在做什么项目，项目系统里不知道这个人花了多少钱，财务系统里只知道成本中心。", "用「员工工号 / 组织单元 / 项目编号 / 产品编号 / 客户编号」五个主键把十个域串起来，见 11 sheet 关联键矩阵。"),
    ("分析无时点", "想知道「去年6月研发部有多少 P6」，发现员工表只有当前职级一个值。", "所有域都设了时间切片或快照表（任职切片、组织 SCD2、OKR 周快照、项目周报快照）。"),
    ("指标不可解释", "看板上一个数掉了 20%，没人能说清是分子变了还是分母变了。", "每个指标都标注了来源表、字段、计算逻辑，可下钻到明细行。"),
    ("AI 用不了", "想做个「谁可能离职」的模型，发现特征字段一半缺失、一半口径不明。", "字段字典里标了敏感级和可用性，AI 场景需要哪些字段直接在字典里查。"),
]
for name, pain, fix in problems:
    r += 1
    ws.cell(row=r, column=2, value=name).font = FONT_BOLD
    ws.cell(row=r, column=2).alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
    ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=3)
    c = ws.cell(row=r, column=3, value=pain)
    c.font = FONT_CELL
    c.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
    ws.merge_cells(start_row=r, start_column=4, end_row=r, end_column=5)
    c = ws.cell(row=r, column=4, value=fix)
    c.font = Font(name="微软雅黑", size=8.5, color=ORANGE)
    c.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
    _h = max(
        -(-_text_units(pain) // int(52 * 1.02)) * 13.5,
        -(-_text_units(fix) // int(62 * 1.02)) * 13.5,
    ) + 6
    ws.row_dimensions[r].height = max(28, min(70, _h))

r += 2
ws.cell(row=r, column=2, value="二、十个数据域").font = Font(name="微软雅黑", size=13, bold=True, color=NAVY)
ws.row_dimensions[r].height = 28

r += 1
hdrs = ["", "数据域", "核心问题", "关键表", "下游主要用途"]
for i, h in enumerate(hdrs, 1):
    if i == 1:
        continue
    cell = ws.cell(row=r, column=i, value=h)
    cell.font = FONT_HEAD
    cell.fill = FILL_HEAD_DARK
    cell.alignment = ALIGN_CENTER
    cell.border = BORDER
ws.row_dimensions[r].height = 26

DOMAIN_DESC = {
    "PPL": ("这是一个什么样的人", "dim_employee / fact_employment", "所有人员分析的分母"),
    "ORG": ("这个人挂在哪个格子里", "dim_org_unit / dim_position", "组织效能、编制管理"),
    "POP": ("这个人出勤了几天、学了什么", "dws_attendance_daily / fact_training_enroll", "人力成本、产能测算"),
    "PTL": ("这个人值多少钱、未来在哪", "fact_perf_review / snap_salary_structure", "激励、保留、继任"),
    "PRJ": ("这个人在做什么事、花了多少工", "dim_project / fact_timesheet", "项目成本、交付效率"),
    "BIZ": ("这些事换回了多少钱", "fact_opportunity / fact_order", "收入、客户、增长"),
    "PDT": ("做出来的东西有没有人用", "dim_feature / fact_event_log", "产品决策、增长实验"),
    "FIN": ("最后账上剩多少", "fact_gl_voucher / fact_budget", "成本归集、经营分析"),
    "STR": ("公司要去哪", "fact_strategy_initiative", "资源排序、战略解码"),
    "OKR": ("每个季度承诺了什么、做到了没", "dim_okr_objective / snap_okr_progress", "目标管理、复盘"),
}
for prefix, dname, _, _ in DOMAINS:
    r += 1
    q, tables, use = DOMAIN_DESC.get(prefix, ("", "", ""))
    ws.cell(row=r, column=2, value=f"{prefix} {dname}").font = FONT_BOLD
    ws.cell(row=r, column=2).border = BORDER
    ws.cell(row=r, column=2).fill = PatternFill("solid", fgColor=DOMAIN_FILL.get(prefix, "FFFFFF"))
    c = ws.cell(row=r, column=3, value=q)
    c.font = FONT_CELL
    c.border = BORDER
    c.alignment = ALIGN_WRAP
    c = ws.cell(row=r, column=4, value=tables)
    c.font = FONT_MONO
    c.border = BORDER
    c.alignment = ALIGN_WRAP
    c = ws.cell(row=r, column=5, value=use)
    c.font = FONT_CELL
    c.border = BORDER
    c.alignment = ALIGN_WRAP
    ws.row_dimensions[r].height = 24

r += 2
ws.cell(row=r, column=2, value="三、怎么读这份字典").font = Font(name="微软雅黑", size=13, bold=True, color=NAVY)
ws.row_dimensions[r].height = 28

reads = [
    ("01-全域总览", "先看这个。一眼看清每个域多少张表、多少字段、多少敏感字段，评估工作量。"),
    ("02-表清单", "查表：表编码、英文名、粒度、主键、关联键。粒度这一列最重要——它决定了这张表能和谁 join。"),
    ("03-字段明细总表", "查字段：全库字段一张表，按表编码排序，Ctrl+F 直接搜字段名。"),
    ("04~10 分域明细", "按域看：每张表一个区块，表头写明粒度/主键/关联键，下面是字段。这是主战场。"),
    ("11-关联键矩阵", "查关系：哪个字段能 join 哪个字段，跨域怎么打通。做数仓建模必看。"),
    ("12-指标口径", "查口径：每个指标的公式、分子、分母、基准日、注意事项。开会前先查这个。"),
    ("13-数据质量规则", "查规则：可执行的校验 SQL 描述，分致命/高/中三级。数据治理用。"),
    ("14-术语表", "查名词：MQL/SQL、MRR、FTE、九宫格……避免同一个词两种意思。"),
    ("15-建设路线", "查顺序：先建什么后建什么，以及需要您拍板的开放问题。"),
]
for name, desc in reads:
    r += 1
    ws.cell(row=r, column=2, value=name).font = FONT_BOLD
    ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=5)
    c = ws.cell(row=r, column=3, value=desc)
    c.font = FONT_CELL
    c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[r].height = 24

r += 2
ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=5)
c = ws.cell(row=r, column=2,
            value="说明：本字典为「模拟互联网企业」的完整建模范本，表结构与枚举取值依据真实互联网公司常见实践设计，可直接作为建模评审底稿；"
                  "落地时需按贵司实际系统（HRIS / CRM / JIRA / ERP / 自建埋点）做字段映射与裁剪。")
c.font = Font(name="微软雅黑", size=8.5, color="808080")
c.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
ws.row_dimensions[r].height = 34

# ---------- 01 全域总览 ----------
ws = wb.create_sheet("01-全域总览")
add_title(ws, "全域总览（按数据域统计）",
          "共 10 个数据域 / %d 张表 / %d 个字段。敏感字段按 L2（敏感）+L3（高敏）统计，是数据安全与权限设计的输入。" % (len(TABLES), N_FIELDS), 9)

rows = []
tot_t = tot_f = tot_y = tot_l2 = tot_l3 = 0
for prefix, dname, _, _ in DOMAINS:
    ts = [t for t in TABLES if t["code"].startswith(prefix)]
    if not ts:
        continue
    f = sum(len(FIELDS.get(t["code"], [])) for t in ts)
    y = sum(1 for t in ts for x in FIELDS.get(t["code"], []) if x[3] == "Y")
    l2 = sum(1 for t in ts for x in FIELDS.get(t["code"], []) if x[4] == "L2")
    l3 = sum(1 for t in ts for x in FIELDS.get(t["code"], []) if x[4] == "L3")
    # 「包含表」列给出分层分布，比重复域数有用
    _ly = {}
    for t in ts:
        _ly[t.get("layer", "")] = _ly.get(t.get("layer", ""), 0) + 1
    _lytxt = " / ".join(f"{k} {v}" for k, v in
                        sorted(_ly.items(), key=lambda kv: -kv[1]) if k)
    rows.append([prefix, dname, len(ts), f, y, l2, l3,
                 f"{y/f*100:.0f}%" if f else "-",
                 f"{ts[0]['code']}–{ts[-1]['code']}：{_lytxt}"])
    tot_t += len(ts); tot_f += f; tot_y += y; tot_l2 += l2; tot_l3 += l3
rows.append(["合计", "10 个数据域", tot_t, tot_f, tot_y, tot_l2, tot_l3,
             f"{tot_y/tot_f*100:.0f}%" if tot_f else "-", "—"])

end = write_grid(ws, ["域编码", "数据域", "表数量", "字段总数", "必填字段", "L2 敏感", "L3 高敏", "必填占比", "表编码范围与分层分布"],
                 rows, 4, [11, 30, 10, 11, 11, 11, 11, 11, 44],
                 center_cols=(1, 3, 4, 5, 6, 7, 8))
for c in range(1, 10):
    cell = ws.cell(row=end - 1, column=c)
    cell.font = FONT_BOLD
    cell.fill = FILL_TABLE_INFO

# 分层统计
r = end + 2
ws.cell(row=r, column=1, value="按数据分层").font = Font(name="微软雅黑", size=11, bold=True, color=NAVY)
r += 1
layer_rows = []
for layer in ("主数据", "维表", "事实", "快照", "汇总"):
    ts = [t for t in TABLES if t.get("layer") == layer]
    if not ts:
        continue
    f = sum(len(FIELDS.get(t["code"], [])) for t in ts)
    codes = [t["code"] for t in ts]
    # 按表编码边界截断，不留半个表名；完整清单在 02-表清单总表可筛
    shown, used = [], 0
    for c0 in codes:
        if used + len(c0) + 2 > 150:
            shown.append("…等 %d 张" % len(codes))
            break
        shown.append(c0); used += len(c0) + 2
    layer_rows.append([layer, len(ts), f, ", ".join(shown)])
lend = write_grid(ws, ["分层", "表数", "字段数", "表编码（完整清单见 02-表清单总表）"], layer_rows, r,
                  [11, 30, 10, 11], center_cols=(1, 2, 3), set_widths=False)
MERGED_W = [11, 30, 10, 11 + 11 + 11 + 11 + 44]   # D:I 合并后的有效宽度
for rr in range(r, lend):
    ws.merge_cells(start_row=rr, start_column=4, end_row=rr, end_column=9)
    fit_row_height(ws, rr, MERGED_W, 4)

# ---------- 02 表清单 ----------
ws = wb.create_sheet("02-表清单总表")
add_title(ws, "全部表清单（%d 张）" % len(TABLES),
          "粒度（grain）是这张表的灵魂——它定义了「一行代表什么」。join 之前先确认两张表的粒度关系是 1:1、1:N 还是 N:N，否则会重复计数。", 10)

rows = []
for i, t in enumerate(TABLES, 1):
    fs = FIELDS.get(t["code"], [])
    rows.append([
        i, t["code"], t["en"], t["cn"], t.get("domain", ""), t.get("layer", ""),
        t.get("grain", ""), t.get("pk", ""), len(fs),
        t.get("fks", "") or "—",
    ])
write_grid(ws, ["#", "表编码", "英文表名", "中文表名", "数据域", "分层", "数据粒度（一行代表什么）", "主键", "字段数", "关联键（外键 → 目标表）"],
           rows, 4, [5, 9, 30, 24, 16, 8, 38, 24, 8, 52],
           center_cols=(1, 2, 6, 9), mono_cols=(3, 8))

# ---------- 03 字段明细总表 ----------
ws = wb.create_sheet("03-字段明细总表")
add_title(ws, "字段明细总表（%d 个字段）" % N_FIELDS,
          "全库字段一张表，按表编码排序。用它来搜字段、查重名、核对命名规范（英文名统一 snake_case）。", 10)

rows = []
for t in TABLES:
    for f in FIELDS.get(t["code"], []):
        rows.append([t["code"], t["en"], f[0], f[1], f[2], f[3], f[4], f[5], f[6]])
write_grid(ws, ["表编码", "英文表名", "字段中文名", "字段英文名", "数据类型", "必填", "敏感级", "枚举 / 取数规则", "业务说明"],
           rows, 4, [9, 26, 20, 26, 12, 6, 7, 62, 42],
           center_cols=(1, 5, 6, 7), mono_cols=(2, 4), sens_col=7, req_col=6)
ws.freeze_panes = "E5"
ws.auto_filter.ref = f"A4:I{4+len(rows)}"

# ---------- 04~10 分域明细 ----------
FIELD_HEADERS = ["#", "字段中文名", "字段英文名", "数据类型", "必填", "敏感级", "枚举 / 取数规则（可直接落地为校验或 SQL）", "业务说明"]
FIELD_WIDTHS = [5, 22, 26, 12, 6, 7, 70, 40]

for sheet_name, prefixes in SHEETS:
    ws = wb.create_sheet(sheet_name)
    ts = [t for t in TABLES if any(t["code"].startswith(p) for p in prefixes)]
    nf = sum(len(FIELDS.get(t["code"], [])) for t in ts)
    head = " + ".join(p for p in prefixes)
    add_title(ws, f"{' / '.join(dict((p, d) for p, d, _, _ in DOMAINS)[p] for p in prefixes)} 域字段明细",
              f"表编码前缀 {head} ｜ 共 {len(ts)} 张表 / {nf} 个字段", 8)

    r = 5
    for t in ts:
        # 表信息条
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=8)
        c = ws.cell(row=r, column=1,
                    value=f"  {t['code']}  {t['cn']}   ·   {t['en']}   ｜   粒度：{t.get('grain','')}   ｜   主键：{t.get('pk','')}   ｜   字段 {len(FIELDS.get(t['code'],[]))} 个（{t.get('layer','')}）")
        c.font = FONT_SECTION
        c.fill = FILL_SECTION
        c.alignment = Alignment(horizontal="left", vertical="center")
        ws.row_dimensions[r].height = 26
        r += 1

        # 表说明 + 关联
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=8)
        desc = t.get("desc", "")
        fks = t.get("fks", "")
        txt = f"  表说明：{desc}" + (f"\n  关联键：{fks}" if fks else "")
        c = ws.cell(row=r, column=1, value=txt)
        c.font = Font(name="微软雅黑", size=8.5, color="404040")
        c.fill = FILL_TABLE_INFO
        c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        # 合并 8 列后的有效宽度
        merged_w = sum(FIELD_WIDTHS)
        lines = 0
        for seg in txt.split("\n"):
            lines += max(1, -(-_text_units(seg) // max(int(merged_w * 1.0), 8)))
        ws.row_dimensions[r].height = max(24, min(64, lines * 13.5 + 6))
        r += 1

        rows = []
        for i, f in enumerate(FIELDS.get(t["code"], []), 1):
            rows.append([i, f[0], f[1], f[2], f[3], f[4], f[5], f[6]])
        r = write_grid(ws, FIELD_HEADERS, rows, r, FIELD_WIDTHS,
                       center_cols=(1, 4, 5, 6), mono_cols=(3,), sens_col=6, req_col=5)
        ws.row_dimensions[r - 1].height = 8
        r += 1

    ws.freeze_panes = "C6"

# ---------- 11 关联键矩阵 ----------
ws = wb.create_sheet("11-关联键矩阵")
add_title(ws, "跨域关联键矩阵（十域如何串成一张网）",
          "这张表回答问题：「想知道研发投入产出了多少收入，要怎么 join？」——沿着主键链路走，不要靠名字硬连。", 7)

# 统一命名铁律：全库 12 个跨域键只有一个英文名，别名一律不得出现在字段元组里。
J = [
    ("员工工号", "emp_id", "PPL01 dim_employee", "ORG 任职 / POP 考勤 / PTL 绩效薪酬 / PRJ 项目成员与工时 / BIZ 销售归属 / FIN 人力成本 / OKR 责任人（共 65 张表）",
     "1:N", "全域人员分析的主键，几乎所有事实表都带；PPL02 敏感表与 PPL01 同主键 1:1，join 前先做权限判断"),
    ("组织单元", "org_id", "ORG02 dim_org_unit", "PPL 员工与任职 / POP 考勤 / PTL 招聘绩效薪酬 / PRJ 项目归口 / BIZ 销售团队 / FIN 费用归集 / STR 与 OKR 承接（共 48 张表）",
     "1:N", "组织维度穿透的唯一入口。历史文档里出现的 dept_id / dept_code 一律视为 org_id 的别名，本库已全部归并；组织是 SCD2，历史报表必须按 effective_date 关联"),
    ("岗位编码", "position_id", "ORG07 dim_position", "PPL 员工任职 / PTL 招聘需求 / ORG 职级带宽（共 9 张表）",
     "1:N", "岗位（职位）≠ 人。岗位是编制上的坑，人是坑里的萝卜，别混"),
    ("法人主体编码", "legal_entity_code", "ORG01 dim_legal_entity", "PPL 劳动合同 / PTL 薪酬发放 / BIZ 销售合同 / FIN 总账与税务（共 45 张表）",
     "1:N", "多主体场景下所有金额都必须带主体，否则无法合并报表；注意用的是 code 不是 id"),
    ("项目编码", "project_code", "PRJ01 dim_project", "PRJ 工时与预算 / FIN 成本归集 / BIZ 交付与客户项目 / PDT 研发投入 / STR 举措承接（共 48 张表）",
     "1:N", "项目是「战略→执行→成本」的中间层；主键是 project_code，全库无 project_id"),
    ("产品编码", "product_id", "PDT02 dim_product", "PDT 需求 / 版本 / 埋点 / BIZ 订单 / FIN 收入（共 36 张表）",
     "1:N", "产品是「投入→收入」的归集单元，也是毛利分析的最小维度"),
    ("客户编码", "customer_id", "BIZ01 dim_customer", "BIZ 商机 / 合同 / 工单 / 订阅 / FIN 应收 / PRJ 交付项目（共 40 张表）",
     "1:N", "ToB 场景的核心维度；ToC 场景由 user_id 承担同一角色"),
    ("合同编号", "contract_id", "BIZ11 fact_contract", "BIZ 变更 / 订单 / 订阅 / 回款计划 / FIN 履约义务（共 18 张表）",
     "1:N", "履约义务与收入排期的起点；合同 1:N 订单，别拿合同金额直接当收入"),
    ("订单编号", "order_id", "BIZ13 fact_order", "BIZ 订单行 / 订阅 / 回款 / 交易流水 / FIN 收入确认（共 9 张表）",
     "1:N", "收入确认的最小单元；金额一律下钻到 order_item_id 再汇总，否则优惠分摊会错"),
    ("会计期间", "period_code", "FIN03 dim_accounting_period", "FIN 总账 / 预算 / 报表 / 应收应付 / 全公司经营分析（共 19 张表）",
     "1:N", "统一口径的时间维度，格式 yyyy-MM；所有财务口径指标必须带期间，禁止用创建时间代替"),
    ("OKR 目标ID", "objective_id", "OKR02 dim_okr_objective", "OKR 关键结果 / 进度快照 / 对齐关系 / STR 战略举措 / PTL 绩效目标（共 3 张表直连）",
     "1:N", "战略解码链路：战略目标→举措→O→KR→项目→绩效，任一级断链战略就落不了地"),
    ("成本中心编码", "cost_center_code", "ORG06 dim_cost_center", "PPL 员工 / PRJ 项目 / FIN 费用与分摊 / BIZ 渠道（共 21 张表）",
     "1:N", "人力成本归集到部门再分摊到项目的桥；成本中心主数据只在 ORG06，其他域只引用"),
]
write_grid(ws, ["关联键", "字段英文名", "主表（权威源）", "被引用的表 / 域", "粒度关系", "为什么要这么连"],
           J, 4, [16, 18, 26, 66, 10, 52], center_cols=(5,), mono_cols=(2,))

# 别名对照（写在这里是因为真实项目里 90% 的 join bug 都来自同义不同名）
r = 4 + len(J) + 2
ws.cell(row=r, column=1, value="同义键对照表（这些名字在本字典里已归并，历史系统对接时按此映射）").font = Font(name="微软雅黑", size=11, bold=True, color=NAVY)
r += 1
ALIAS = [
    ("部门", "dept_id / dept_code / owner_dept / lead_dept_id / exec_dept_id / apply_dept_id / target_dept_id", "org_id → ORG02 dim_org_unit.org_id", "「部门」只是组织树上的一个层级（org_type=部门），底层同一个编码体系，拆成两个键必然对不上"),
    ("项目", "project_id / related_project_id / project_no", "project_code → PRJ01 dim_project.project_code", "PRJ01 主键即 project_code；project_id 是常见误写，本库已清零"),
    ("法人主体", "legal_entity_id / entity_id / company_id", "legal_entity_code → ORG01 dim_legal_entity.legal_entity_code", "工商编码天然唯一且稳定，比自增 id 更适合跨系统"),
    ("成本中心", "cost_center_id / cc_code / cc_id", "cost_center_code → ORG06 dim_cost_center.cost_center_code", "须与 ERP 成本中心编码一致，禁止本地造号"),
    ("员工", "emp_no / employee_id / staff_id / user_id", "emp_id → PPL01 dim_employee.emp_id", "emp_no 是工号（可复用/可变），emp_id 是终身不变的人员代理键，分析一律用 emp_id"),
    ("产品", "sku_id / product_code / goods_id", "product_id → PDT02 dim_product.product_id", "SKU 是售卖单元，product 是研发与成本单元，两者不是一回事"),
]
write_grid(ws, ["概念", "常见别名（历史系统 / 各域口径）", "本字典唯一写法", "为什么必须统一"],
           ALIAS, r, [14, 62, 46, 72])

# 主键链路图（文字版）——表名一律用真实英文表名，避免「照着路径找不到表」
r = 4 + len(J) + 3 + 2 + len(ALIAS) + 3
ws.cell(row=r, column=1, value="典型分析链路的 join 路径（表名均为本字典真实表名，可直接拿来写 SQL）").font = Font(name="微软雅黑", size=11, bold=True, color=NAVY)
r += 1
CHAINS = [
    ("人力投产比", "PPL01 dim_employee → PRJ10 fact_timesheet (emp_id) → PRJ01 dim_project (project_code) → FIN11 fact_labor_cost (project_code) → BIZ13 fact_order (product_id/customer_id) → 人效 = 收入 / FTE 合计", "工时是唯一的桥。没有工时就只能拿人数均摊，精度差一个数量级；注意只取 approval_status∈(已审批,免审批) 的工时"),
    ("项目成本核算", "PRJ10 fact_timesheet (emp_id, work_date) → PPL09 fact_employment (emp_id, 时点职级) → PTL18 snap_salary_structure (emp_id, 月度薪酬) → 工时 × 小时成本率 → FIN11 fact_labor_cost → PRJ12 fact_labor_cost_allocation", "小时成本率 = 月薪 × (1 + 社保公积金系数) / 月标准工时；系数要固化成配置表，每年调一次并留版本"),
    ("战略执行追踪", "STR06 fact_strategy_initiative → OKR02 dim_okr_objective (initiative_id) → OKR03 dim_okr_key_result (objective_id) → PRJ01 dim_project (project_code) → PRJ07 fact_project_milestone (进度) → PTL12 fact_perf_review (考核)", "四级链路，任何一级断链战略就落不了地。实际项目里最常见的断点是「举措没编 objective_id」"),
    ("组织效能", "ORG03 fact_org_unit_version (SCD2, org_id + effective_date) → PPL09 fact_employment (org_id, 基准日) → BIZ13 fact_order (收入) → 人均营收 / 人均毛利", "组织必须按生效日关联，否则重组后历史人均指标全错；离职人员要按最后工作日归属，不能按当前状态过滤"),
    ("客户全生命周期", "BIZ01 dim_customer → BIZ07 fact_opportunity → BIZ11 fact_contract → BIZ13 fact_order → BIZ15 fact_subscription → FIN17 fact_ar_item → BIZ24 fact_ticket", "从线索到回款到服务一条链，才能算清 CAC 与 LTV；LTV 必须用毛利口径不是收入口径，否则虚高 3-5 倍"),
    ("产品增长", "PDT04 dim_feature → PDT18 fact_event_log (event_id) → PDT22 fact_ab_experiment (experiment_id) → PDT19 fact_feature_usage_daily → BIZ13 fact_order (product_id)", "功能使用率→留存→付费的标准三段式；埋点必须先登记到 PDT06 dim_tracking_event，未登记的埋点视为脏数据"),
]
write_grid(ws, ["分析主题", "join 路径", "关键提醒"], CHAINS, r, [16, 104, 56])

# ---------- 12 指标口径 ----------
ws = wb.create_sheet("12-指标口径")
add_title(ws, "指标口径定义（Metrics Layer）",
          "口径不统一是数据团队最大的坑。以下口径一旦定稿，全公司所有报表、看板、AI 问答必须引用同一份，不允许各自重算。", 5)

if METRICS:
    rows = []
    for i, m in enumerate(METRICS, 1):
        m = list(m)
        while len(m) < 4:
            m.append("")
        rows.append([i, m[1], m[2], m[3], m[0]])
    write_grid(ws, ["#", "指标名称", "计算公式", "口径说明 / 注意事项", "数据域"],
               rows, 4, [5, 24, 72, 58, 10], center_cols=(1, 5))
else:
    ws.cell(row=4, column=1, value="（各域未提供 METRICS）").font = FONT_CELL

# ---------- 13 数据质量规则 ----------
ws = wb.create_sheet("13-数据质量规则")
add_title(ws, "数据质量校验规则",
          f"共 {len(DQ)} 条，每条都可直接翻译成 SQL 或调度任务。致命级必须在入仓前拦截，高级在 T+1 告警，中级进入治理看板。", 7)

if DQ:
    DQ_DEFAULT_FIX = {
        "致命": "阻断入仓，回退上游系统修正后重跑当日批次；同一规则 7 日内重复命中须开数据问题单追溯根因",
        "高": "允许入仓但标记 is_dirty=1，T+1 通知表 owner；3 个工作日未修复则升级至数据治理例会",
        "中": "进入周度治理看板，按影响面与修复成本排期；不阻断下游，但缺数情况须在报表脚注披露",
    }
    rows = []
    for i, d in enumerate(DQ, 1):
        d = list(d)
        while len(d) < 7:
            d.append("")
        sev = d[5]
        fix = d[6] or DQ_DEFAULT_FIX.get(sev, "")
        rows.append([i, d[1], d[2], d[3], d[4], sev, fix])
    end = write_grid(ws, ["#", "规则编码", "规则名称", "适用表", "校验逻辑", "严重级别", "命中后怎么处理"],
                     rows, 4, [5, 14, 28, 12, 70, 10, 46], center_cols=(1, 2, 6))
    for rr in range(5, end):
        sev = ws.cell(row=rr, column=6).value
        if sev == "致命":
            ws.cell(row=rr, column=6).fill = PatternFill("solid", fgColor="FBE4E4")
            ws.cell(row=rr, column=6).font = Font(name="微软雅黑", size=8.5, bold=True, color="C00000")
        elif sev == "高":
            ws.cell(row=rr, column=6).fill = PatternFill("solid", fgColor="FFF2CC")
        else:
            ws.cell(row=rr, column=6).fill = PatternFill("solid", fgColor="E2EFDA")
    ws.freeze_panes = "C5"
    # 图例
    lr = end + 1
    ws.cell(row=lr, column=1, value="严重级别说明").font = Font(name="微软雅黑", size=10, bold=True, color=NAVY)
    LEGEND = [
        ("致命", "入仓前硬拦截。命中说明数据会产生错误结论或合规风险，不允许进入明细层。"),
        ("高", "T+1 告警并通知表 owner。允许入仓但需在治理看板挂账，超过 3 天未处理升级。"),
        ("中", "进入周度治理看板，按影响面排期修复；不阻断下游。"),
    ]
    for k, (lv, desc) in enumerate(LEGEND):
        ws.cell(row=lr + 1 + k, column=1, value=lv).font = FONT_CELL
        ws.cell(row=lr + 1 + k, column=1).fill = (
            PatternFill("solid", fgColor="FBE4E4") if lv == "致命"
            else PatternFill("solid", fgColor="FFF2CC") if lv == "高"
            else PatternFill("solid", fgColor="E2EFDA"))
        ws.merge_cells(start_row=lr + 1 + k, start_column=2, end_row=lr + 1 + k, end_column=5)
        c = ws.cell(row=lr + 1 + k, column=2, value=desc)
        c.font = FONT_CELL
        c.alignment = ALIGN_WRAP
else:
    ws.cell(row=4, column=1, value="（各域未提供 DQ）").font = FONT_CELL

# ---------- 14 术语表 ----------
ws = wb.create_sheet("14-术语表")
add_title(ws, "术语表（Glossary）",
          "同一个词在不同部门有不同意思，是协作成本的主要来源。以下定义在本字典内强制生效。", 3)

BASE_GLOSSARY = [
    ("主数据", "在全公司范围内被多个系统共享、相对稳定、变更需审批的基础数据，如员工、部门、客户、产品、科目。"),
    ("维表 / 事实表", "维表描述「谁、什么、哪里」，事实表记录「发生了什么、多少」。维度决定切分方式，事实决定度量。"),
    ("粒度（grain）", "一张表的一行代表什么。粒度不清的表不能用于聚合，否则一定重复计数。"),
    ("SCD2", "Slowly Changing Dimension Type 2：用生效日/失效日保留历史版本，能回答「去年的组织长什么样」。"),
    ("快照表", "按固定周期（日/周/月）对状态做一次全量或增量记录，用于画趋势曲线，弥补维表只有当前值的问题。"),
    ("敏感级 L0/L1/L2/L3", "L0 公开；L1 内部受限（员工可见本人）；L2 敏感（需授权，如薪资、成本）；L3 高敏（需审批+脱敏，如证件号、银行账号）。"),
    ("FTE", "Full-Time Equivalent，全职当量。一个全职员工=1，实习生常按 0.5 折算。人力成本与人效分析的标准分母。"),
    ("HC", "Headcount，编制/在编人数。与 FTE 的区别：HC 数人头，FTE 数工作量。"),
    ("MQL / SQL", "Marketing/Sales Qualified Lead，市场认可线索 / 销售认可线索。MQL→SQL 转化率是市场部核心考核指标。"),
    ("CAC / LTV", "Customer Acquisition Cost 获客成本 / Life Time Value 客户终身价值。LTV/CAC > 3 才算健康。"),
    ("MRR / ARR", "Monthly/Annual Recurring Revenue，月度/年度经常性收入。SaaS 场景的核心指标，只算订阅不含一次性收入。"),
    ("NDR", "Net Dollar Retention，净收入留存率。老客户本年付费/上年付费，含扩容减流失，衡量客户成功能力。"),
    ("OKR", "Objectives and Key Results，目标与关键结果。O 定方向（定性），KR 定标准（定量，必须可测）。"),
    ("RICE", "Reach 影响人数 × Impact 影响程度 × Confidence 信心 ÷ Effort 投入，需求优先级排序模型。"),
    ("九宫格", "人才盘点工具：横轴潜力、纵轴绩效，分九格。右上「高绩效高潜」是重点保留对象。"),
    ("IDP", "Individual Development Plan，个人发展计划。"),
    ("SLA / SLO", "Service Level Agreement 对外承诺 / Objective 对内目标。SLA 通常严于或等于 SLO。"),
    ("MTTR / MTBF", "平均修复时间 / 平均故障间隔。稳定性治理的两个核心指标。"),
    ("TAM / SAM / SOM", "总体可服务市场 / 可服务可获得市场 / 实际可获得市场。战略测算市场规模的三层漏斗。"),
    ("手工调账", "业务系统与财务系统不一致时的人工调整分录。调账量是数据质量的逆向指标——调得越多说明数据越脏。"),
]
all_gl = [(g[0], g[1], "通用") for g in BASE_GLOSSARY]
_seen_terms = {g[0] for g in BASE_GLOSSARY}
for g in GLOSSARY:            # 各域术语追加，同名以通用定义优先
    term, definition = g[1], g[2]
    if term in _seen_terms:
        continue
    _seen_terms.add(term)
    all_gl.append((term, definition, f"{g[0]} 域"))
rows = [[i, t[0], t[1], t[2]] for i, t in enumerate(all_gl, 1)]
write_grid(ws, ["#", "术语", "定义", "来源"], rows, 4, [5, 22, 104, 12], center_cols=(1, 4))

# ---------- 15 建设路线 ----------
ws = wb.create_sheet("15-建设路线与待确认")
add_title(ws, "建设路线与需要您拍板的开放问题",
          "字典再完整，落地也要分先后。下面给了四期路线，以及 12 个会直接改表结构的问题——这些问题不定，建模一定返工。", 4)

r = 4
ws.cell(row=r, column=1, value="一、四期建设路线").font = Font(name="微软雅黑", size=12, bold=True, color=NAVY)
r += 1
ROADMAP = [
    ("第一期（1-2 月）\n地基", "PPL + ORG + FIN 科目维度", "员工、组织、法人主体、会计科目与核算维度先立住，其余域都挂在这四根柱子上。", "能出「人从哪来、挂在哪个格子、成本记在哪个科目」"),
    ("第二期（2-4 月）\n经营闭环", "PRJ + BIZ + FIN 事实表", "项目工时 + 订单收入 + 成本归集打通，做出第一版人效与项目毛利。", "能回答「这个项目赚不赚钱」「这个团队人效多少」"),
    ("第三期（4-6 月）\n战略与人才", "STR + OKR + PTL", "战略解码到 OKR 到项目，绩效与激励挂上；人才盘点开始跑。", "能回答「战略落地了吗」「钱发给对的人了吗」"),
    ("第四期（6-9 月）\n产品与增长", "PDT 埋点 + 实验", "埋点体系与 AB 平台接入，产品决策从经验转向数据。", "能回答「这个功能值不值得做」"),
]
rows = [[i, a, b, c, d] for i, (a, b, c, d) in enumerate(ROADMAP, 1)]
end = write_grid(ws, ["期次", "目标", "范围", "做什么、为什么", "建成后能回答什么问题"],
                 rows, r, [16, 30, 34, 66, 44], center_cols=(1,))

r = end + 2
ws.cell(row=r, column=1, value="二、需要您拍板的开放问题（每一项都会改变表结构）").font = Font(name="微软雅黑", size=12, bold=True, color=NAVY)
r += 1
QUESTIONS = [
    ("Q1", "人效分母用哪个", "FTE / HC / 在编 / 发薪人数", "四个数在月末能差 5-8%，全员会上对不上。建议：对外用 FTE，对内管理用 HC。"),
    ("Q2", "工时要不要强制填报", "不填 / 只填项目 / 填到任务级", "不填则项目成本只能按人数摊（误差巨大）；填到任务级则管理成本高。建议先填到项目级。"),
    ("Q3", "组织历史保留多久", "只留当前 / SCD2 全历史", "做同比就必须有历史。建议 SCD2，且组织变更走审批流，不允许直接改库。"),
    ("Q4", "多法人主体如何合并", "各主体独立建账 / 集团统一科目", "影响会计科目表设计。建议：集团统一科目 + 主体作为核算维度。"),
    ("Q5", "薪资数据是否入仓", "不入仓 / 入仓加密 / 只入区间", "影响薪酬分析深度。建议入仓但独立 schema + 行级权限 + 审计日志。"),
    ("Q6", "订阅收入如何递延", "开票即确认 / 按履约进度确认", "影响收入表结构。建议按履约义务（POB）拆分，这是 IPO 审计硬要求。"),
    ("Q7", "股权激励费用是否分摊到部门", "不分摊 / 按人头分摊 / 按授予归属分摊", "影响部门损益真实性。建议按授予对象归属部门分摊。"),
    ("Q8", "云成本如何归集到项目/产品", "不归集 / 按标签 / 按实际用量", "影响项目毛利准确度。建议资源打标签，按标签归集，无标签进公共池。"),
    ("Q9", "客户主数据由谁做主", "CRM / 财务 / 数据中台", "三个系统三套客户编码是常态。建议指定 CRM 为权威源，其余做映射。"),
    ("Q10", "埋点由谁负责", "产品 / 数据 / 前端各自埋", "无统一 schema 则无法跨产品分析。建议建事件字典 + 埋点评审。"),
    ("Q11", "绩效结果与薪酬是否强绑", "强绑（按等级定奖金系数）/ 弱绑", "影响绩效表字段设计（是否需要系数、校准记录）。建议强绑但保留校准留痕。"),
    ("Q12", "AI 用数的边界", "全量可用 / 脱敏后可用 / 仅聚合可用", "L3 字段原则上不进模型训练。建议：训练用脱敏数据，预测结果不含原始敏感值。"),
]
rows = [[q[0], q[1], q[2], q[3]] for q in QUESTIONS]
end = write_grid(ws, ["#", "问题", "可选项", "影响与建议"],
                 rows, r, [6, 32, 40, 96], center_cols=(1,))

r = end + 2
ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=4)
c = ws.cell(row=r, column=1,
            value="以上 12 个问题建议在建模评审会上逐条拍板并记录决议。每一条不定，都会在开发阶段以「返工」的形式付出代价。")
c.font = Font(name="微软雅黑", size=9, bold=True, color=ORANGE)
c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
ws.row_dimensions[r].height = 26

# ---------- 收尾 ----------
for s in wb.worksheets:
    s.sheet_properties.tabColor = NAVY if s.title.startswith("0") else STEEL

os.makedirs(os.path.dirname(OUT), exist_ok=True)
wb.save(OUT)
print(f"OK -> {OUT}")
print(f"tables={len(TABLES)} fields={N_FIELDS} metrics={len(METRICS)} dq={len(DQ)}")
for prefix, dname, _, _ in DOMAINS:
    ts = [t for t in TABLES if t["code"].startswith(prefix)]
    f = sum(len(FIELDS.get(t["code"], [])) for t in ts)
    print(f"  {prefix} {dname}: {len(ts)} 表 / {f} 字段")
