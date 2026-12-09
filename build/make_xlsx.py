# -*- coding: utf-8 -*-
"""生成人力资源字段信息字典 Excel"""
import os
import sys
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from data_tables import TABLES
from fields_core import FIELDS
from fields_history import FIELDS2
from fields_ops import FIELDS3
from rules_metrics import DQ_RULES, CALIBERS, KPI, AI_SCENARIOS, SENSITIVE_LEVELS

ALL = {}
ALL.update(FIELDS); ALL.update(FIELDS2); ALL.update(FIELDS3)

# ---------- 样式 ----------
NAVY = "1F3864"
BLUE = "2E5C8A"
LIGHT = "DCE6F1"
LIGHTER = "EFF3F9"
WHITE = "FFFFFF"
ORANGE = "C55A11"
FILL_SRC = "FFF2CC"

FONT_TITLE = Font(name="微软雅黑", size=16, bold=True, color=NAVY)
FONT_SUB = Font(name="微软雅黑", size=9, color="595959")
FONT_HEAD = Font(name="微软雅黑", size=10, bold=True, color=WHITE)
FONT_CELL = Font(name="微软雅黑", size=9, color="262626")
FONT_BOLD = Font(name="微软雅黑", size=9, bold=True, color=NAVY)
FONT_MONO = Font(name="Consolas", size=9, color="262626")

FILL_HEAD = PatternFill("solid", fgColor=BLUE)
FILL_HEAD_DARK = PatternFill("solid", fgColor=NAVY)
FILL_ALT = PatternFill("solid", fgColor=LIGHTER)
FILL_SRC = PatternFill("solid", fgColor=FILL_SRC)

THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

ALIGN_WRAP = Alignment(horizontal="left", vertical="top", wrap_text=True)
ALIGN_CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)

SENS_FILL = {
    "L0": PatternFill("solid", fgColor="E2EFDA"),
    "L1": PatternFill("solid", fgColor="DDEBF7"),
    "L2": PatternFill("solid", fgColor="FFF2CC"),
    "L3": PatternFill("solid", fgColor="FBE4E4"),
}


def style_header(ws, row, ncol, dark=False):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=row, column=c)
        cell.font = FONT_HEAD
        cell.fill = FILL_HEAD_DARK if dark else FILL_HEAD
        cell.alignment = ALIGN_CENTER
        cell.border = BORDER
    ws.row_dimensions[row].height = 30


def add_title(ws, title, subtitle, ncol):
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=ncol)
    c = ws.cell(row=1, column=1, value=title)
    c.font = FONT_TITLE
    c.alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[1].height = 30

    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=ncol)
    c = ws.cell(row=2, column=1, value=subtitle)
    c.font = FONT_SUB
    c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[2].height = 24


def write_table(ws, headers, rows, start_row, widths, center_cols=(), mono_cols=(), sens_col=None, src_col=None):
    for i, h in enumerate(headers, 1):
        ws.cell(row=start_row, column=i, value=h)
    style_header(ws, start_row, len(headers))
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    for r, row in enumerate(rows, start_row + 1):
        for c, val in enumerate(row, 1):
            cell = ws.cell(row=r, column=c, value=val)
            cell.font = FONT_MONO if c in mono_cols else FONT_CELL
            cell.alignment = ALIGN_CENTER if c in center_cols else ALIGN_WRAP
            cell.border = BORDER
            if (r - start_row) % 2 == 0:
                cell.fill = FILL_ALT
        if sens_col:
            lv = ws.cell(row=r, column=sens_col).value
            if lv in SENS_FILL:
                ws.cell(row=r, column=sens_col).fill = SENS_FILL[lv]
        if src_col:
            sv = ws.cell(row=r, column=src_col).value
            if sv == "补":
                ws.cell(row=r, column=src_col).fill = FILL_SRC
                ws.cell(row=r, column=src_col).font = Font(name="微软雅黑", size=9, bold=True, color=ORANGE)
    return start_row + len(rows) + 1


wb = Workbook()

# ================= Sheet1 封面 =================
ws = wb.active
ws.title = "00-封面与说明"
ws.sheet_view.showGridLines = False
add_title(ws, "人力资源数据字段信息字典  v1.0",
          "覆盖 17 张表 / 员工主数据 → 组织岗位 → 任职异动 → 实习履历 → 绩效晋升 → 360 → 薪酬 → 离职 → 招聘 → 人才盘点 全链路", 6)

ws.merge_cells("A4:F4")
c = ws["A4"]
c.value = "一、文档目的"
c.font = Font(name="微软雅黑", size=12, bold=True, color=NAVY)

blocks = [
    ("", "本文件把人力资源全链路的字段一次性定义清楚：字段中文名、英文名（建表用）、数据类型、是否必填、敏感级别、枚举值/取数规则、业务说明、以及该字段是『原始需求已有』还是『本次补充』。\n"
         "目标：① 可直接作为数据仓库/HR系统建表与字段评审的依据；② 作为 AI 应用（人岗匹配、流失预警、智能问数）的语义层底座；③ 作为数据权限与脱敏策略的清单。"),
]
r = 5
for _, txt in blocks:
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
    cc = ws.cell(row=r, column=1, value=txt)
    cc.font = FONT_CELL
    cc.alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[r].height = 58
    r += 2

secs = [
    ("二、结构说明（17 张表）", [
        ("T01 员工主数据表", "员工身份、人口学、学历、合同、状态。原需求 30+ 字段的主承载表"),
        ("T02 员工敏感信息表", "证件、银行卡、社保公积金、家庭健康。单独分表 + 加密 + 审计"),
        ("T03 组织架构表", "部门树、部门全路径、编制、HRG。SCD2 版本化，支持历史回溯"),
        ("T04 岗位信息表", "岗位描述、职位族、职级带宽、任职资格。AI 人岗匹配的锚点"),
        ("T05 任职与异动记录表", "一个人在一段时间内的部门/岗位/职级/汇报关系切片，所有『时点类』指标的事实表"),
        ("T06 实习记录表", "实习起止、导师、考核、是否转正。支撑实习转正率"),
        ("T07 教育经历表", "多段学历（第一学历/最高学历）、院校层次、专业、学信网核验"),
        ("T08 入职前工作经历表", "单位、职位、起止、相关度。社会工龄与背调依据"),
        ("T09 项目经历表", "项目角色、成果、技术栈。能力标签与晋升证据"),
        ("T10 绩效结果表", "半年度/年度绩效等级、得分、系数、校准与申诉"),
        ("T11 晋升记录表", "晋升年度、前后职级、跨度、破格、调薪幅度"),
        ("T12 360评价表", "多来源、多维度评分与标签，含无效问卷过滤"),
        ("T13 薪酬记录表", "薪资组、薪级薪档、固定浮动、总包、分位、CR"),
        ("T14 离职与返聘表", "离职类型、原因、补偿、竞业、返聘资格"),
        ("T15 招聘过程表", "渠道、漏斗、offer、TTF、招聘成本"),
        ("T16 人才盘点与员工评分表", "九宫格、员工评分、高潜、继任准备度、离职风险"),
        ("T17 公共审计字段", "所有表统一附加的 ETL/血缘/质量字段（表级规范，非业务字段）"),
    ]),
]
for title, items in secs:
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
    cc = ws.cell(row=r, column=1, value=title)
    cc.font = Font(name="微软雅黑", size=12, bold=True, color=NAVY)
    r += 1
    for name, desc in items:
        ws.cell(row=r, column=1, value=name).font = FONT_BOLD
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=6)
        ws.cell(row=r, column=2, value=desc).font = FONT_CELL
        ws.cell(row=r, column=2).alignment = Alignment(wrap_text=True, vertical="center")
        ws.row_dimensions[r].height = 20
        r += 1
    r += 1

ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
cc = ws.cell(row=r, column=1, value="三、字段来源标记")
cc.font = Font(name="微软雅黑", size=12, bold=True, color=NAVY)
r += 1
for label, txt in [("原需求", "您原始需求中已列出的字段，本次保留并补充了取数规则/敏感级别/枚举"),
                   ("补", "本次按人力资源全链路推导补充的字段（黄色标记），建议评审后决定是否纳入")]:
    ws.cell(row=r, column=1, value=label).font = Font(name="微软雅黑", size=10, bold=True,
                                                     color=ORANGE if label == "补" else NAVY)
    ws.cell(row=r, column=1).fill = FILL_SRC if label == "补" else PatternFill("solid", fgColor=LIGHT)
    ws.cell(row=r, column=1).alignment = ALIGN_CENTER
    ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=6)
    ws.cell(row=r, column=2, value=txt).font = FONT_CELL
    ws.cell(row=r, column=2).alignment = Alignment(wrap_text=True, vertical="center")
    ws.row_dimensions[r].height = 22
    r += 1

r += 1
ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
cc = ws.cell(row=r, column=1, value="四、敏感级别（数据分级）")
cc.font = Font(name="微软雅黑", size=12, bold=True, color=NAVY)
r += 1
for lv, name, scope, access in SENSITIVE_LEVELS:
    ws.cell(row=r, column=1, value=lv).font = Font(name="微软雅黑", size=10, bold=True)
    ws.cell(row=r, column=1).fill = SENS_FILL.get(lv, PatternFill())
    ws.cell(row=r, column=1).alignment = ALIGN_CENTER
    ws.cell(row=r, column=1).border = BORDER
    ws.cell(row=r, column=2, value=name).font = FONT_BOLD
    ws.cell(row=r, column=2).border = BORDER
    ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=4)
    ws.cell(row=r, column=3, value=scope).font = FONT_CELL
    ws.cell(row=r, column=3).alignment = Alignment(wrap_text=True, vertical="center")
    ws.merge_cells(start_row=r, start_column=5, end_row=r, end_column=6)
    ws.cell(row=r, column=5, value=access).font = FONT_CELL
    ws.cell(row=r, column=5).alignment = Alignment(wrap_text=True, vertical="center")
    ws.row_dimensions[r].height = 30
    r += 1

r += 1
ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
cc = ws.cell(row=r, column=1, value="五、使用建议")
cc.font = Font(name="微软雅黑", size=12, bold=True, color=NAVY)
r += 1
tips = [
    "1. 先评审『主数据』再评审『事实表』：T01/T03/T04 定下来，后面所有表的关联键才不会反复改。",
    "2. 三个字段是全链路的口径命门，必须全公司唯一口径：司龄（vs 社会工龄）、是否离职（vs 员工状态）、部门全路径（组织调整后要重算）。",
    "3. 时点类指标（某月在职人数、某月职级）必须走 T05 任职切片，不要用 T01 当前值回溯，否则历史数据永远对不上。",
    "4. 敏感字段（L3）建议物理分表 + 列级加密 + 全量访问审计；T02 单独授权，不与业务宽表混建。",
    "5. AI 场景优先从 T04 岗位描述 + T08/T09 经历 + T10 绩效评语 三类文本字段做结构化抽取，投入产出最高。",
]
for t in tips:
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
    cc = ws.cell(row=r, column=1, value=t)
    cc.font = FONT_CELL
    cc.alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[r].height = 30
    r += 1

for col, w in zip("ABCDEF", [22, 34, 30, 18, 26, 26]):
    ws.column_dimensions[col].width = w

# ================= Sheet2 字段总览 =================
ws = wb.create_sheet("01-字段总览")
ws.sheet_view.showGridLines = False
add_title(ws, "字段总览（按表统计）",
          "共 17 张表；统计字段数量、必填数量、敏感字段（L2/L3）数量，用于范围确认与工作量评估", 7)

headers = ["表编码", "表英文名", "表中文名", "数据粒度", "主键", "字段数", "其中必填", "L2/L3敏感字段", "涉及领域"]
rows = []
TMAP = {t["code"]: t for t in TABLES}
for t in TABLES:
    fs = ALL.get(t["code"], [])
    n = len(fs)
    req = sum(1 for f in fs if f[3] in ("Y", "C"))
    sens = sum(1 for f in fs if f[4] in ("L2", "L3"))
    rows.append([t["code"], t["en"], t["cn"], t["grain"], t["pk"], n, req, sens, t["domain"]])
end = write_table(ws, headers, rows, 4, [8, 24, 22, 34, 16, 8, 10, 14, 16], center_cols=(1, 5, 6, 7, 8))

# 合计行
tot = [("合计", "", f"{len(TABLES)} 张表", "", "", sum(r[5] for r in rows), sum(r[6] for r in rows), sum(r[7] for r in rows), "")]
for row in tot:
    for c, v in enumerate(row, 1):
        cell = ws.cell(row=end, column=c, value=v)
        cell.font = Font(name="微软雅黑", size=9, bold=True, color=WHITE)
        cell.fill = FILL_HEAD_DARK
        cell.alignment = ALIGN_CENTER
        cell.border = BORDER
ws.freeze_panes = "A5"

# ================= Sheet3 字段明细 =================
ws = wb.create_sheet("02-字段明细总表")
ws.sheet_view.showGridLines = False
add_title(ws, "字段明细总表（All-in-One）",
          "全部字段的扁平视图，支持筛选：按表 / 按敏感级别 / 按来源（原=原需求，补=本次补充）。这是建表和评审的主表。", 9)

headers = ["表编码", "表中文名", "字段中文名", "字段英文名", "数据类型", "必填", "敏感级别", "枚举值 / 取数规则", "业务说明", "来源"]
rows = []
for t in TABLES:
    for f in ALL.get(t["code"], []):
        rows.append([t["code"], t["cn"], f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7]])

end = write_table(ws, headers, rows, 4, [7, 18, 20, 22, 12, 6, 9, 52, 44, 6],
                  center_cols=(1, 5, 6, 7, 10), mono_cols=(4,), sens_col=7, src_col=10)
ws.freeze_panes = "C5"
ws.auto_filter.ref = f"A4:J{end-1}"

# ================= Sheet4-8 按域拆分 =================
DOMAIN_GROUPS = [
    ("03-员工主数据", ["T01", "T02"],
     "员工身份/人口学/学历/合同（T01）+ 证件/银行/社保/家庭健康（T02 独立加密）"),
    ("04-组织与任职", ["T03", "T04", "T05"],
     "组织树与编制（T03）+ 岗位与职级带宽（T04）+ 任职异动时间切片（T05）"),
    ("05-实习与履历", ["T06", "T07", "T08", "T09"],
     "实习与转正（T06）+ 教育经历（T07）+ 入职前工作经历（T08）+ 项目经历（T09）"),
    ("06-绩效评价晋升", ["T10", "T11", "T12", "T16"],
     "半年度绩效（T10）+ 晋升（T11）+ 360评价（T12）+ 人才盘点与员工评分（T16）"),
    ("07-薪酬招聘离职", ["T13", "T14", "T15", "T17"],
     "薪酬（T13）+ 离职返聘（T14）+ 招聘过程（T15）+ 公共审计字段（T17）"),
]

for sheet_name, codes, desc in DOMAIN_GROUPS:
    ws = wb.create_sheet(sheet_name)
    ws.sheet_view.showGridLines = False
    add_title(ws, sheet_name.split("-", 1)[1] + " 域字段明细", desc, 10)
    r = 4
    for code in codes:
        t = TMAP[code]
        fs = ALL[code]
        req = sum(1 for f in fs if f[3] in ("Y", "C"))
        sens = sum(1 for f in fs if f[4] in ("L2", "L3"))
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=10)
        c = ws.cell(row=r, column=1,
                    value=f"{code}  {t['cn']}  ·  {t['en']}    |    粒度：{t['grain']}    |    主键：{t['pk']}    |    字段 {len(fs)} 个（必填 {req}，敏感 {sens}）")
        c.font = Font(name="微软雅黑", size=11, bold=True, color=WHITE)
        c.fill = FILL_HEAD_DARK
        c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        ws.row_dimensions[r].height = 26
        r += 1

        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=10)
        c = ws.cell(row=r, column=1, value="表说明：" + t["desc"])
        c.font = Font(name="微软雅黑", size=9, italic=True, color="595959")
        c.alignment = Alignment(wrap_text=True, vertical="center")
        c.fill = PatternFill("solid", fgColor=LIGHT)
        ws.row_dimensions[r].height = 20
        r += 1

        sub_headers = ["字段中文名", "字段英文名", "数据类型", "必填", "敏感", "枚举值 / 取数规则", "业务说明", "来源"]
        start = r
        for i, h in enumerate(sub_headers, 1):
            ws.cell(row=start, column=i, value=h)
        for c_ in range(1, len(sub_headers) + 1):
            cell = ws.cell(row=start, column=c_)
            cell.font = FONT_HEAD
            cell.fill = FILL_HEAD
            cell.alignment = ALIGN_CENTER
            cell.border = BORDER
        ws.row_dimensions[start].height = 26

        for i, f in enumerate(fs, start + 1):
            vals = [f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7]]
            for c_, v in enumerate(vals, 1):
                cell = ws.cell(row=i, column=c_, value=v)
                cell.font = FONT_MONO if c_ == 2 else FONT_CELL
                cell.alignment = ALIGN_CENTER if c_ in (3, 4, 5, 8) else ALIGN_WRAP
                cell.border = BORDER
                if (i - start) % 2 == 0:
                    cell.fill = FILL_ALT
            ws.cell(row=i, column=5).fill = SENS_FILL.get(f[4], PatternFill())
            if f[7] == "补":
                sc = ws.cell(row=i, column=8)
                sc.fill = FILL_SRC
                sc.font = Font(name="微软雅黑", size=9, bold=True, color=ORANGE)
        r = start + len(fs) + 2

    for col, w in zip("ABCDEFGH", [20, 24, 12, 6, 7, 54, 44, 6]):
        ws.column_dimensions[col].width = w

# ================= 数据质量规则 =================
ws = wb.create_sheet("08-数据质量规则")
ws.sheet_view.showGridLines = False
add_title(ws, "数据质量校验规则（56 条）",
          "上线前必须跑通的规则。级别：致命=阻断入仓；高=当日报错；中=标记待核验。规则编码可用于数据质量看板追踪。", 6)
rows = [[r[0], r[1], r[2], r[3], r[4], r[5]] for r in DQ_RULES]
end = write_table(ws, ["规则编码", "规则名称", "适用表", "校验逻辑", "严重级别", "处理建议"], rows, 4,
                  [10, 24, 16, 62, 10, 28], center_cols=(1, 3, 5), mono_cols=())
ws.freeze_panes = "A5"
ws.auto_filter.ref = f"A4:F{end-1}"
for r_ in range(5, end):
    lv = ws.cell(row=r_, column=5).value
    ws.cell(row=r_, column=5).fill = {
        "致命": PatternFill("solid", fgColor="F8CBAD"),
        "高": PatternFill("solid", fgColor="FFE699"),
        "中": PatternFill("solid", fgColor="E2EFDA"),
    }.get(lv, PatternFill())
    ws.cell(row=r_, column=5).font = Font(name="微软雅黑", size=9, bold=True)

# ================= 口径定义 =================
ws = wb.create_sheet("09-指标口径定义")
ws.sheet_view.showGridLines = False
add_title(ws, "指标口径定义（Metrics Layer）",
          "口径不统一是 HR 数据最大的坑。以下 31 条口径是全链路报表、看板与 AI 问数的统一语义层，任何报表不得自行定义。", 4)
rows = [[i, c[0], c[1], c[2]] for i, c in enumerate(CALIBERS, 1)]
end = write_table(ws, ["序号", "口径名称", "定义 / 计算公式", "注意事项"], rows, 4,
                  [6, 26, 66, 50], center_cols=(1,))
ws.freeze_panes = "A5"

# ================= KPI =================
ws = wb.create_sheet("10-关键指标看板")
ws.sheet_view.showGridLines = False
add_title(ws, "关键指标与预警阈值（18 项）",
          "建议先落这 18 个指标作为 HR 数据看板 MVP，再向 AI 问数扩展。", 5)
rows = [[k[0], k[1], k[2], k[3], k[4]] for k in KPI]
end = write_table(ws, ["指标名称", "计算公式", "分析维度", "监控频率", "预警阈值"], rows, 4,
                  [22, 40, 30, 10, 24], center_cols=(4,))
ws.freeze_panes = "A5"

# ================= AI 场景 =================
ws = wb.create_sheet("11-AI应用场景映射")
ws.sheet_view.showGridLines = False
add_title(ws, "AI 应用场景 × 字段映射",
          "每个 AI 场景需要哪些字段支撑。用来反推：如果要做某个 AI 功能，表结构还缺什么。", 4)
rows = [[a[0], a[1], a[2], a[3]] for a in AI_SCENARIOS]
end = write_table(ws, ["AI 应用场景", "所需字段", "产品形态", "业务价值"], rows, 4,
                  [22, 58, 32, 40])
ws.freeze_panes = "A5"

# ================= 缺失补充说明 =================
ws = wb.create_sheet("12-补充说明与缺口")
ws.sheet_view.showGridLines = False
add_title(ws, "原需求字段的补充说明与仍需确认的缺口", "对照您给的原始字段清单，逐条说明补充了什么、还缺什么需要您拍板。", 4)

items = [
    ("员工工号", "原需求", "补：编码规则（公司代码+6位流水）、全集团唯一、离职不回收"),
    ("员工姓名", "原需求", "补：英文姓名、展示脱敏规则"),
    ("正式入职日期", "原需求", "补：区分『首次入职日期』（含实习）与『合同起始日』；实习转正取转正生效日"),
    ("当前职级", "原需求", "补：职级序列 P/M/T/O、入职职级对比、职级带宽上下限（T04）"),
    ("岗位名称", "原需求", "补：标准岗位名 vs 对外头衔（title）分离；岗位ID 与岗位表关联"),
    ("岗位描述", "原需求", "补：拆为 岗位职责要点 + 能力要求 + 证书要求；版本化管理（jd_version）"),
    ("是否离职", "原需求", "【关键】原字段是布尔，但不足以支撑分析。补：员工状态机（待入职/试用期/正式/待离职/已离职/停薪留职）+ 首次/最近离职日期"),
    ("部门名称", "原需求", "补：部门ID、上级部门、组织层级、部门类型；名称会变，ID 才稳定"),
    ("部门全路径", "原需求", "补：同时给『名称路径』和『ID路径』；组织调整后必须重算，否则历史报表会错"),
    ("实习入职日期", "原需求", "补：与 T06 实习记录表对齐；区分『首次实习』与『最近一次实习』"),
    ("是否有实习转正经历", "原需求", "补：转正日期、转化岗位、转化职级、未转化原因"),
    ("入职前工作经历", "原需求", "【关键】原为单字段，实际是 1:N。补：独立表 T08，含单位性质/行业/职位/起止/相关度/背调核实"),
    ("性别 / 生日 / 年龄", "原需求", "补：年龄由生日计算（不手工维护）、年龄区间、星座、生肖、民族、国籍；证件号一致性校验"),
    ("学历", "原需求", "【关键】原为单值，实际需区分：学历层次 vs 学位 vs 第一学历 vs 最高学历。补：独立表 T07 + 学信网核验"),
    ("毕业院校 / 专业", "原需求", "补：院校层次（985/211/QS）、专业大类、是否双一流学科、GPA/荣誉"),
    ("司龄", "原需求", "【关键】必须明确『企业司龄』还是『社会工龄』。补：两个字段分开存；离职员工司龄冻结至首次离职日"),
    ("转正日期", "原需求", "补：试用期月数、试用期考核结果、转正类型（正常/提前/延期）"),
    ("工作地", "原需求", "补：工作城市、办公模式；与社保缴纳城市的区分"),
    ("是否是关键岗位", "原需求", "补：关键岗位类型（核心技术/管理/销售/涉密/合规）、岗位表属性 vs 人员属性"),
    ("是否是海外", "原需求", "补：海外国家/地区、海外主体、派驻 vs 本地雇佣"),
    ("公司全称", "原需求", "补：法人主体编码（多法人场景必备）、成本中心"),
    ("招聘来源", "原需求", "补：二级渠道、内推人工号、招聘负责人、offer日期 → 完整招聘链路在 T15"),
    ("员工类型", "原需求", "补：枚举规范化（正式/实习/外包/劳务派遣/兼职/返聘/顾问）+ 员工状态机"),
    ("薪资组", "原需求", "补：薪资组编码规则、数据权限隔离维度、社保方案映射"),
    ("成本中心", "原需求", "补：成本中心名称、与部门/岗位的默认映射关系"),
    ("hrg", "原需求", "补：HRG 工号+姓名（部门级与员工级都要有）、服务工单路由"),
    ("监理（工作经历、项目经历、实习经历）", "原需求", "【关键】原文『监理』应为『简历/履历』。补：拆为 T06/T08/T09 三张 1:N 表"),
    ("晋升年度晋升", "原需求", "【关键】表述不清。补：晋升年度 + 晋升批次 + 晋升类型 + 前后职级 + 跨度 + 是否破格 + 调薪幅度"),
    ("半年度绩效", "原需求", "补：绩效等级枚举（S/A/B+/B/C/D）、得分、系数、校准前后对比、部门分布档位、申诉"),
    ("360评价", "原需求", "补：评价人类型（上级/平级/下属/自评/客户）、6 个维度分、优势标签、无效问卷过滤、匿名规则"),
    ("员工评分", "原需求", "补：评分构成与权重（绩效40/360 20/能力25/经历15）、九宫格位置、高潜标记"),
]
r = 4
for i, h in enumerate(["您给的原始字段 / 主题", "来源", "本次补充了什么"], 1):
    cell = ws.cell(row=r, column=i, value=h)
    cell.font = FONT_HEAD
    cell.fill = FILL_HEAD
    cell.alignment = ALIGN_CENTER
    cell.border = BORDER
ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=4)
ws.row_dimensions[r].height = 26
r += 1
for name, st, note in items:
    ws.cell(row=r, column=1, value=name).font = FONT_BOLD
    ws.cell(row=r, column=1).alignment = ALIGN_WRAP
    ws.cell(row=r, column=1).border = BORDER
    c2 = ws.cell(row=r, column=2, value=st)
    c2.font = Font(name="微软雅黑", size=9, bold=True, color=WHITE)
    c2.fill = PatternFill("solid", fgColor=ORANGE if "⚠" in note else BLUE)
    c2.alignment = Alignment(horizontal="center", vertical="center")
    c2.border = BORDER
    ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=4)
    c3 = ws.cell(row=r, column=3, value=note)
    c3.font = FONT_CELL
    c3.alignment = ALIGN_WRAP
    c3.border = BORDER
    if (r - 5) % 2 == 0:
        c3.fill = FILL_ALT
    ws.row_dimensions[r].height = 26
    r += 1

r += 1
ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=4)
c = ws.cell(row=r, column=1, value="仍需您确认的 8 个问题（直接影响表结构，建议评审时逐条拍板）")
c.font = Font(name="微软雅黑", size=12, bold=True, color=NAVY)
r += 1

questions = [
    "Q1 司龄口径：用『企业司龄（入职起算）』还是『社会工龄（累计含前司）』？两者影响年假、年功、股权归属，必须唯一。",
    "Q2 组织历史：是否需要按『历史时点』看组织与部门全路径？（需要则 T03/T05 必须做 SCD2 版本化，工作量 +30%）",
    "Q3 多法人：是否存在多个公司主体（公司全称不止一个）？是否存在跨法人调动/转签？",
    "Q4 外包与劳务派遣：是否纳入人力分析口径？纳入则所有人数/成本指标要区分『自有/外包』双口径。",
    "Q5 薪酬数据是否入仓：涉及强合规。若入，需明确访问人名单与审计要求；若不入，只保留薪资组/分位。",
    "Q6 绩效等级体系：S/A/B+/B/C/D 六档是否与实际一致？是否有强制分布？",
    "Q7 360 是否需要匿名？匿名与『评价人可追溯』在做数据模型时必须二选一，不能事后加。",
    "Q8 数据主线系统：以哪个系统为 Source of Truth（HRIS / 北森 / 自研 / Excel）？影响增量同步与主键设计。",
]
for q in questions:
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=4)
    c = ws.cell(row=r, column=1, value=q)
    c.font = FONT_CELL
    c.alignment = Alignment(wrap_text=True, vertical="center")
    c.fill = PatternFill("solid", fgColor="FFF7E6")
    c.border = BORDER
    ws.row_dimensions[r].height = 26
    r += 1

for col, w in zip("ABCD", [30, 11, 70, 30]):
    ws.column_dimensions[col].width = w

# ================= 字段覆盖率统计 =================
ws = wb.create_sheet("13-字段来源统计")
ws.sheet_view.showGridLines = False
add_title(ws, "字段来源与覆盖率统计", "量化『原需求字段』与『本次补充字段』的比例，便于评估评审工作量。", 5)
rows = []
for t in TABLES:
    fs = ALL.get(t["code"], [])
    orig = sum(1 for f in fs if f[7] == "原")
    add = len(fs) - orig
    rows.append([t["code"], t["cn"], len(fs), orig, add, f"{add/len(fs)*100:.0f}%"])
end = write_table(ws, ["表编码", "表中文名", "字段总数", "原需求字段", "本次补充", "补充占比"], rows, 4,
                  [8, 26, 12, 14, 12, 12], center_cols=(1, 3, 4, 5, 6))

# 图表
from openpyxl.chart import BarChart, Reference
ch = BarChart()
ch.type = "col"
ch.style = 10
ch.title = "各表字段构成（原需求 vs 本次补充）"
ch.y_axis.title = "字段数"
data = Reference(ws, min_col=4, max_col=5, min_row=4, max_row=end - 1)
cats = Reference(ws, min_col=1, min_row=5, max_row=end - 1)
ch.add_data(data, titles_from_data=True)
ch.set_categories(cats)
ch.height = 9
ch.width = 17
ws.add_chart(ch, "H4")

r = end + 2
ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
c = ws.cell(row=r, column=1, value="读法：原需求字段共 %d 个，本次补充 %d 个，合计 %d 个。补充比例高不是『加需求』，而是原始清单以『展示字段』为主，缺少支撑分析的『标识、时间切片、状态、口径与审计』字段。" % (
    sum(x[3] for x in rows), sum(x[4] for x in rows), sum(x[2] for x in rows)))
c.font = FONT_CELL
c.alignment = Alignment(wrap_text=True, vertical="center")
ws.row_dimensions[r].height = 40

os.makedirs("/Users/ghl/Desktop/AI人力资源产品/output", exist_ok=True)
out = "/Users/ghl/Desktop/AI人力资源产品/output/人力资源字段信息字典_v1.0.xlsx"
wb.save(out)
print("OK ->", out)

# 统计
total = sum(len(v) for v in ALL.values())
orig = sum(1 for v in ALL.values() for f in v if f[7] == "原")
print(f"tables={len(TABLES)} fields={total} orig={orig} added={total-orig}")
for t in TABLES:
    fs = ALL.get(t["code"], [])
    print(f"  {t['code']} {t['cn']}: {len(fs)}")
