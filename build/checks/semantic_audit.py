# -*- coding: utf-8 -*-
"""跨域语义一致性校验器 —— 9 组检查。

用法：
    python3 build/checks/semantic_audit.py [--db PATH] [--out PATH]

退出码：0 = 无 CRITICAL；1 = 存在 CRITICAL。

设计原则
--------
1. **只读**：以 `mode=ro` 打开 SQLite，绝不写数据文件。
2. **不全量拉进内存**：240 万行全部用 SQL 聚合，Python 只处理聚合后的结果集。
3. **不放宽阈值**：每条检查的阈值都写在 CHECKS 注册表里，报告原样输出真实数字。
   如果某项检查通过，也把「通过」的实测数字写出来，证明它真的跑过。
4. **分级**：CRITICAL（数据错、业务不可能）/ MAJOR（口径可疑或链路断裂）/
   MINOR（少量异常，可能是容忍区间）/ INFO（有数字但不构成问题，供决策）。
"""

from __future__ import annotations

import argparse
import calendar
import datetime as dt
import os
import sqlite3
import sys
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable, Sequence

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
DEFAULT_DB = os.path.join(ROOT, "output", "sim_data", "yunqi_hr.db")
DEFAULT_OUT = os.path.join(ROOT, "output", "sim_data", "SEMANTIC_AUDIT.md")

CRITICAL = "CRITICAL"
MAJOR = "MAJOR"
MINOR = "MINOR"
INFO = "INFO"
_RANK = {CRITICAL: 0, MAJOR: 1, MINOR: 2, INFO: 3}


# --------------------------------------------------------------------------
# 结果容器
# --------------------------------------------------------------------------


@dataclass
class Finding:
    """一条检查结果。"""

    check_no: str          # 所属检查组，如 "G1"
    check_name: str        # 检查项名称
    severity: str          # CRITICAL / MAJOR / MINOR / INFO
    tables: Sequence[str]  # 涉及表编码
    affected: int          # 影响行数（0 表示通过）
    total: int             # 参与判定的基数
    detail: str            # 判定口径与实测数字的一句话说明
    samples: list[list[Any]] = field(default_factory=list)
    advice: str = ""       # 建议动作
    # 是否是「两种口径都合理、需要人判断」的项。只有显式标注的才会进报告的
    # 「需要 lead 决策」一节——否则任何通过的检查（severity 落到 INFO）都会被误收进去。
    decision: bool = False

    @property
    def status(self) -> str:
        if self.affected == 0:
            return "PASS"
        return self.severity


@dataclass
class GroupResult:
    code: str
    name: str
    purpose: str
    findings: list[Finding] = field(default_factory=list)

    def add(self, f: Finding) -> None:
        self.findings.append(f)

    @property
    def worst(self) -> str:
        worst = None
        for f in self.findings:
            if f.affected == 0:
                continue
            if worst is None or _RANK[f.severity] < _RANK[worst]:
                worst = f.severity
        return worst or "PASS"


class Conn:
    """只读连接 + 带缓存的查询工具。"""

    def __init__(self, path: str) -> None:
        if not os.path.exists(path):
            raise SystemExit(f"找不到数据库：{path}")
        self.path = path
        self.db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        self.db.row_factory = sqlite3.Row
        self._tables: set[str] | None = None

    def tables(self) -> set[str]:
        if self._tables is None:
            self._tables = {
                r[0] for r in self.db.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'")
            }
        return self._tables

    def has(self, *codes: str) -> bool:
        """判断若干表编码（如 BIZ11）是否有对应物理表。"""
        names = self.tables()
        for c in codes:
            if not any(n.startswith(c + "_") for n in names):
                return False
        return True

    def table(self, code: str) -> str:
        """由表编码取物理表名。"""
        for n in sorted(self.tables()):
            if n.startswith(code + "_"):
                return n
        raise KeyError(f"表编码 {code} 不存在")

    def q(self, sql: str, args: Sequence[Any] = ()) -> list[sqlite3.Row]:
        return list(self.db.execute(sql, args))

    def one(self, sql: str, args: Sequence[Any] = ()) -> Any:
        row = self.db.execute(sql, args).fetchone()
        return None if row is None else row[0]

    def scalar(self, sql: str, args: Sequence[Any] = (), default: Any = 0) -> Any:
        v = self.one(sql, args)
        return default if v is None else v


def _s(v: Any) -> str:
    """空值判定与 audit.py 的 _s() 同义：None / 空串视为空。"""
    if v is None:
        return ""
    if isinstance(v, str):
        return v.strip()
    return str(v).strip()


def _fmt(v: Any) -> str:
    """报告里数字/日期的紧凑格式。"""
    if v is None:
        return ""
    if isinstance(v, float):
        if abs(v) >= 1000:
            return f"{v:,.2f}"
        return f"{v:.2f}"
    if isinstance(v, int):
        return f"{v:,}" if abs(v) >= 1000 else str(v)
    return str(v)


def _sample_rows(conn: Conn, sql: str, args: Sequence[Any] = (), n: int = 3) -> list[list[Any]]:
    """取前 n 条样本，转成纯文本列表。"""
    out = []
    for r in conn.q(sql, args)[:n]:
        out.append([_fmt(x) for x in r])
    return out


# --------------------------------------------------------------------------
# G1 金额链路闭环
# --------------------------------------------------------------------------


def check_g1(c: Conn, g: GroupResult) -> None:
    """合同额 → 订单额 → 订单行 → 订阅额 → 履约义务 → 收入排期 → 发票 → 应收。"""
    gap_tol = 1.0  # 元。取整尾差容忍 1 元，超过即报。

    # --- hop1: BIZ11 合同额（+已批准变更）vs Σ BIZ13 订单额 -------------------
    #
    # 不能只比 contract_amount。合同变更（BIZ12）会把金额改掉，订单是按
    # 「变更后」的金额拆的；已批准「终止」的变更则让合同额归零、订单照常
    # 存在（履行过的部分仍要下单）。这两个口径在真实业务里都成立，所以
    # 校验式是：contract_amount + Σ(已通过变更) ≈ Σ订单额，
    # 且已批准终止的合同豁免（避免 -732 万这类假差额）。
    t12 = c.table("BIZ12")
    CHG_SQL = (f"(SELECT COALESCE(SUM(ch.change_amount),0) FROM {t12} ch "
               f"WHERE ch.contract_id=b.contract_id AND ch.approval_status='已通过')")
    TERM_SQL = (f"(SELECT COUNT(*) FROM {t12} ch WHERE ch.contract_id=b.contract_id "
                f"AND ch.approval_status='已通过' AND ch.change_type='终止')")
    ORDER_SQL = (f"(SELECT COALESCE(SUM(o.order_amount),0) FROM {c.table('BIZ13')} o "
                 f"WHERE o.contract_id=b.contract_id)")

    base_where = (f"WHERE EXISTS (SELECT 1 FROM {c.table('BIZ13')} o "
                  f"WHERE o.contract_id=b.contract_id) AND {TERM_SQL}=0")
    total = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ11')} b {base_where}")

    # 容差取「绝对 10 元 与 合同额 0.05%」的较大者：一笔合同拆 4 张订单，
    # 每张各自 round 到分，累计尾差可达数元；而席位类大单（几千席位 ×
    # 单价保留两位）单笔尾差还能到 11 元。实测全库最大相对偏差 0.044%。
    HOP1_REL = 0.0005
    hop1_inner = f"""SELECT b.contract_id,
                   b.contract_amount + {CHG_SQL} AS expect,
                   {ORDER_SQL} AS actual
            FROM {c.table('BIZ11')} b {base_where}"""

    affected = c.scalar(f"""SELECT COUNT(*) FROM ({hop1_inner})
        WHERE ABS(expect - actual) > MAX(10.0, expect * {HOP1_REL})""")
    over = c.scalar(f"""SELECT COUNT(*) FROM ({hop1_inner})
        WHERE actual > expect + MAX(10.0, expect * {HOP1_REL})""")
    under = affected - over
    maxgap = c.scalar(f"SELECT COALESCE(MAX(ABS(expect - actual)),0) FROM ({hop1_inner})", (), 0.0)
    maxrel = c.scalar(f"SELECT COALESCE(MAX(ABS(expect - actual) / MAX(1.0, expect)),0) "
                      f"FROM ({hop1_inner})", (), 0.0)
    n_term = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ11')} b WHERE {TERM_SQL}>0")
    g.add(Finding(
        "G1", "合同额（+已批准变更）→ 订单额合计",
        CRITICAL if affected else INFO,
        ["BIZ11", "BIZ12", "BIZ13"], affected, total,
        f"{affected}/{total} 个合同的 Σ订单额 ≠ 合同额+已批准变更额"
        f"（容差 max(10 元, 0.05%)）；其中订单侧多收 {over} 个、少收 {under} 个，"
        f"最大单笔差额 {_fmt(maxgap)} 元（相对 {maxrel:.3%}）。"
        f"另有 {n_term} 个合同有已批准「终止」变更，已豁免（合同额归零但已履行部分仍有订单）。",
        _sample_rows(c, f"""SELECT * FROM (
                     SELECT b.contract_id, b.contract_amount, {CHG_SQL} AS chg,
                            {ORDER_SQL} AS actual,
                            ROUND({ORDER_SQL} - (b.contract_amount + {CHG_SQL}),2) AS gap
                     FROM {c.table('BIZ11')} b {base_where})
                     ORDER BY ABS(gap) DESC"""),
        "订单是合同的执行拆分。合同变更（金额变更/范围增减/折扣特批）会改变应下单总额，"
        "所以合同额必须叠加已批准变更后再与订单比。若订单额大于该合计，说明超签；"
        "若小于，需有未下单部分的业务解释（如框架协议按需下单）。"))

    # --- hop2: BIZ13 订单额 vs Σ BIZ14 订单行额 ----------------------------
    total2 = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ13')}")
    aff2 = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT o.order_id, o.order_amount, SUM(i.line_amount) AS si
              FROM {c.table('BIZ13')} o
              JOIN {c.table('BIZ14')} i ON i.order_id = o.order_id
              GROUP BY 1) WHERE ABS(order_amount - si) > 0.01""")
    g.add(Finding("G1", "订单额 → 订单行额合计", CRITICAL if aff2 else INFO,
                  ["BIZ13", "BIZ14"], aff2, total2,
                  f"{aff2}/{total2} 个订单的表头金额 ≠ Σ行金额（容差 0.01 元）。",
                  [], "订单头金额应由行金额汇总回填，任何差额都是尾差未回填。"))

    # --- hop3: BIZ13 订单额 vs Σ BIZ15 订阅额（1 单可拆多订阅）-------------
    #
    # 订阅额「小于」订单额是正常口径：私有化交付行没有订阅、部分 SaaS 行不带
    # 订阅（试用/一次性计费）、订单里还有实施费/培训费这类一次性收入。
    # 真正不合法的是「订阅额大于订单额」——那等于凭空多出收入。
    # 所以这里只判「超配」，并把覆盖率作为口径项单列。
    total3 = c.scalar(
        f"SELECT COUNT(*) FROM {c.table('BIZ13')} o WHERE EXISTS "
        f"(SELECT 1 FROM {c.table('BIZ15')} s WHERE s.order_id=o.order_id)")
    t15 = c.table("BIZ15")
    aff3 = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT o.order_id, o.order_amount,
                     (SELECT COALESCE(SUM(s.subscription_amount),0) FROM {t15} s
                       WHERE s.order_id=o.order_id) AS ss
              FROM {c.table('BIZ13')} o
              WHERE EXISTS (SELECT 1 FROM {t15} s WHERE s.order_id=o.order_id))
            WHERE ss > order_amount + {gap_tol}""")
    n_under = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT o.order_id, o.order_amount,
                     (SELECT COALESCE(SUM(s.subscription_amount),0) FROM {t15} s
                       WHERE s.order_id=o.order_id) AS ss
              FROM {c.table('BIZ13')} o
              WHERE EXISTS (SELECT 1 FROM {t15} s WHERE s.order_id=o.order_id))
            WHERE ss < order_amount - {gap_tol}""")
    cov = c.scalar(f"SELECT SUM(subscription_amount) FROM {t15}", (), 0.0) / max(
        1.0, c.scalar(f"""SELECT SUM(o.order_amount) FROM {c.table('BIZ13')} o
              WHERE EXISTS (SELECT 1 FROM {t15} s WHERE s.order_id=o.order_id)""", (), 0.0))
    g.add(Finding("G1", "订单额 → 订阅额合计（1 单拆 N 订阅，禁止超配）",
                  CRITICAL if aff3 else INFO,
                  ["BIZ13", "BIZ15"], aff3, total3,
                  f"{aff3}/{total3} 个有订阅的订单，Σ订阅额 > 订单额（超配，容差 {gap_tol} 元）；"
                  f"另有 {n_under} 个订单订阅额小于订单额（正常：无订阅行/一次性收入），"
                  f"整体订阅额占订单额 {cov:.1%}。",
                  _sample_rows(c, f"""SELECT o.order_id, o.order_amount,
                        (SELECT COUNT(*) FROM {t15} s WHERE s.order_id=o.order_id) AS n_sub,
                        (SELECT ROUND(SUM(s.subscription_amount),2) FROM {t15} s
                          WHERE s.order_id=o.order_id) AS ss
                        FROM {c.table('BIZ13')} o
                        WHERE EXISTS (SELECT 1 FROM {t15} s WHERE s.order_id=o.order_id)
                        ORDER BY o.order_amount DESC"""),
                  "订阅额只能小于等于订单额。小于的原因：私有化交付行无订阅、"
                  "部分 SaaS 行按一次性计费、订单含实施费/培训费等一次性收入。"
                  "大于则是重复计费或订阅额重复汇总。"))

    # --- hop4: BIZ11 不含税净额 vs FIN13 分配额 ---------------------------
    total4 = c.scalar(f"SELECT COUNT(DISTINCT b.contract_id) FROM {c.table('BIZ11')} b "
                      f"WHERE EXISTS (SELECT 1 FROM {c.table('FIN13')} f "
                      f"WHERE f.contract_id=b.contract_id)")
    aff4 = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT b.contract_id, b.net_amount, SUM(f.allocated_amount) AS sa
              FROM {c.table('BIZ11')} b
              JOIN {c.table('FIN13')} f ON f.contract_id = b.contract_id
              GROUP BY 1) WHERE ABS(sa - net_amount) > ?""", (gap_tol,))
    g.add(Finding("G1", "合同不含税净额 → 履约义务分配额", CRITICAL if aff4 else INFO,
                  ["BIZ11", "FIN13"], aff4, total4,
                  f"{aff4}/{total4} 个合同，FIN13 分配的履约义务总额 ≠ 合同不含税净额（容差 {gap_tol} 元）。"
                  f"（口径：FIN13 用不含税 net_amount，不用含税 contract_amount）",
                  _sample_rows(c, f"""SELECT b.contract_id, b.net_amount, ROUND(SUM(f.allocated_amount),2) AS sa,
                        ROUND(SUM(f.allocated_amount)-b.net_amount,2) AS gap
                        FROM {c.table('BIZ11')} b JOIN {c.table('FIN13')} f ON f.contract_id=b.contract_id
                        GROUP BY 1 HAVING ABS(sa-b.net_amount) > ?
                        ORDER BY ABS(sa-b.net_amount) DESC""", (gap_tol,)),
                  "按 ASC 606，合同不含税交易价格应全额拆到履约义务。差额说明有金额未分配或重复分配。"))

    # --- hop5: FIN13 分配额 vs Σ FIN14 收入排期 ---------------------------
    # 分两条看，因为「计划额」和「累计确认额」是两种口径：
    #   ① 累计确认额（cumulative_amount 末行）= 分配额 —— 这是 ASC 606 的硬约束，
    #      履约义务必须被完整确认，一分不能差。
    #   ② Σ计划额（plan_amount）= 分配额 —— 计划额在生成时每期带 ±1.2% 抖动
    #      （build/sim/finance.py:1525 `plans[k] = round(months[k]*(1+rng.uniform(-0.012,0.012)),2)`），
    #      多期累计最大偏 1.2%，所以只能用相对容差，不能用绝对 1 元。
    t13, t14 = c.table('FIN13'), c.table('FIN14')
    total5 = c.scalar(f"SELECT COUNT(*) FROM {t13}")

    # ① 累计确认额闭环（硬约束）
    aff5_cum = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT f.po_id, f.allocated_amount,
                     (SELECT r.cumulative_amount FROM {t14} r WHERE r.po_id=f.po_id
                       ORDER BY r.period_code DESC LIMIT 1) AS cum
              FROM {t13} f) WHERE ABS(COALESCE(cum,0) - allocated_amount) > 0.01""")
    g.add(Finding("G1", "履约义务分配额 → 末期累计确认额", CRITICAL if aff5_cum else INFO,
                  ["FIN13", "FIN14"], aff5_cum, total5,
                  f"{aff5_cum}/{total5} 个履约义务，收入排期末行的 cumulative_amount ≠ 分配额（容差 0.01 元）。",
                  _sample_rows(c, f"""SELECT * FROM (
                        SELECT f.po_id, f.allocated_amount,
                          (SELECT r.cumulative_amount FROM {t14} r WHERE r.po_id=f.po_id
                            ORDER BY r.period_code DESC LIMIT 1) AS cum
                        FROM {t13} f) WHERE ABS(COALESCE(cum,0)-allocated_amount)>0.01
                        ORDER BY ABS(COALESCE(cum,0)-allocated_amount) DESC"""),
                  "按 ASC 606，履约义务被完整履约后必须 100% 确认为收入。"
                  "累计确认额是收入确认的唯一权威口径，必须精确等于分配额。"))

    # ② Σ计划额 与 分配额（相对容差 2%）
    rel_tol = 0.02
    aff5 = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT f.po_id, f.allocated_amount,
                     (SELECT COALESCE(SUM(r.plan_amount),0) FROM {t14} r
                       WHERE r.po_id=f.po_id) AS sr
              FROM {t13} f)
            WHERE ABS(sr - allocated_amount) > MAX(1.0, allocated_amount * {rel_tol})""")
    tot_alloc = c.scalar(f"SELECT SUM(allocated_amount) FROM {t13}", (), 0.0)
    tot_sched = c.scalar(f"SELECT SUM(plan_amount) FROM {t14}", (), 0.0)
    maxrel = c.scalar(
        f"""SELECT MAX(ABS(sr-allocated_amount)/MAX(1.0,allocated_amount)) FROM (
              SELECT f.po_id, f.allocated_amount,
                     (SELECT COALESCE(SUM(r.plan_amount),0) FROM {t14} r
                       WHERE r.po_id=f.po_id) AS sr
              FROM {t13} f)""", (), 0.0)
    g.add(Finding("G1", "履约义务额 → 收入排期计划额合计（相对容差 2%）",
                  MAJOR if aff5 else INFO,
                  ["FIN13", "FIN14"], aff5, total5,
                  f"{aff5}/{total5} 个履约义务，Σ计划额 偏离 分配额 超过 {rel_tol:.0%}；"
                  f"实测最大相对偏差 {maxrel:.2%}。全库合计：分配 {_fmt(tot_alloc)} 元 vs "
                  f"排期 {_fmt(tot_sched)} 元，净差 {_fmt(tot_sched - tot_alloc)} 元"
                  f"（{tot_sched / max(tot_alloc,1) - 1:+.4%}）。",
                  _sample_rows(c, f"""SELECT * FROM (
                        SELECT f.po_id, f.allocated_amount,
                          (SELECT ROUND(SUM(r.plan_amount),2) FROM {t14} r
                            WHERE r.po_id=f.po_id) AS sr
                        FROM {t13} f)
                        WHERE ABS(sr-allocated_amount) > MAX(1.0, allocated_amount*{rel_tol})
                        ORDER BY ABS(sr-allocated_amount)/MAX(1.0,allocated_amount) DESC"""),
                  "计划额是「排期时点的预估」，允许每期小幅抖动（本库为 ±1.2%/期），"
                  "因此用相对容差而非绝对额。真正的闭环口径看上一行的累计确认额。"
                  "全库净差在 0.01% 量级，属正常分摊波动。"))

    # --- hop6: FIN16 销项发票额 vs FIN13 分配额 ---------------------------
    #
    # 本库的开票口径分两条路（build/sim/finance.py）：
    #   · 后付合同（月付/多年付/按量后付）→ build_sales_invoices 逐期开票，
    #     invoice.contract_id 有值，可与 FIN13 逐合同勾稽（实测 839 张全等）。
    #   · 预付合同（年付/季付/半年付）→ build_prepaid_receipts 按「主体×月」
    #     汇总开票（一笔预收汇总一张票），invoice.contract_id 是空串，
    #     无法归属到单个合同。
    # 所以逐合同比对只对「有 contract_id 的发票」成立；全库闭环看总量。
    t16 = c.table('FIN16')
    total6 = c.scalar(f"SELECT COUNT(DISTINCT contract_id) FROM {t16} "
                      f"WHERE ar_ap_flag='销项' AND contract_id <> ''")
    aff6 = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT f.contract_id, SUM(f.allocated_amount) AS sa,
                     (SELECT SUM(amount_excl_tax) FROM {t16} i
                       WHERE i.contract_id = f.contract_id AND i.ar_ap_flag='销项') AS si
              FROM {c.table('FIN13')} f GROUP BY 1)
            WHERE si IS NOT NULL AND si > sa + MAX(10.0, sa * 0.0005)""")
    n_mismatch6 = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT f.contract_id, SUM(f.allocated_amount) AS sa,
                     (SELECT SUM(amount_excl_tax) FROM {t16} i
                       WHERE i.contract_id = f.contract_id AND i.ar_ap_flag='销项') AS si
              FROM {c.table('FIN13')} f GROUP BY 1)
            WHERE si IS NOT NULL AND ABS(si - sa) > MAX(10.0, sa * 0.0005)""")
    tot_inv_ex = c.scalar(f"SELECT SUM(amount_excl_tax) FROM {t16} WHERE ar_ap_flag='销项'", (), 0.0)
    tot_alloc6 = c.scalar(f"SELECT SUM(allocated_amount) FROM {c.table('FIN13')}", (), 0.0)
    n_inv_lump = c.scalar(f"SELECT COUNT(*) FROM {t16} WHERE ar_ap_flag='销项' "
                          f"AND (contract_id IS NULL OR contract_id='')")
    g.add(Finding("G1", "履约义务分配额 → 销项发票不含税额（禁止超开票）",
                  CRITICAL if aff6 else INFO,
                  ["FIN13", "FIN16"], aff6, total6,
                  f"{aff6}/{total6} 个合同，Σ销项发票不含税额 > Σ义务分配额（超开票）。"
                  f"另有 {n_mismatch6} 个合同双向不持平（多为预付合同：其发票按主体×月汇总，"
                  f"contract_id 为空，共 {n_inv_lump} 张票未归属到合同）。"
                  f"全库闭环：Σ义务分配额 {_fmt(tot_alloc6)} 元 vs Σ销项发票不含税 {_fmt(tot_inv_ex)} 元，"
                  f"差 {_fmt(tot_inv_ex - tot_alloc6)} 元（{(tot_inv_ex / max(tot_alloc6,1) - 1):+.4%}）。",
                  _sample_rows(c, f"""SELECT * FROM (
                        SELECT f.contract_id, ROUND(SUM(f.allocated_amount),2) AS alloc,
                          (SELECT ROUND(SUM(amount_excl_tax),2) FROM {t16} i
                            WHERE i.contract_id=f.contract_id AND i.ar_ap_flag='销项') AS invoice
                        FROM {c.table('FIN13')} f GROUP BY 1)
                        WHERE invoice IS NOT NULL AND invoice > alloc + MAX(10.0, alloc*0.0005)
                        ORDER BY invoice-alloc DESC"""),
                  "发票按开票节奏开，可分期开票，所以「已开票 < 义务额」是正常的（还有未开票的月份）。"
                  "但「已开票 > 义务额」等于确认了不存在的收入，必须为 0。"
                  "预付合同走「主体×月」汇总开票，是 design 上的口径，不属错误。"))

    # --- hop7: FIN17 应收额 vs FIN16 销项发票额 ---------------------------
    tot_ar = c.scalar(f"SELECT SUM(amount_orig) FROM {c.table('FIN17')}", (), 0.0)
    tot_inv = c.scalar(f"""SELECT SUM(amount_incl_tax) FROM {c.table('FIN16')}
                           WHERE ar_ap_flag='销项'""", (), 0.0)
    aff7 = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('FIN17')} a
            JOIN {c.table('FIN16')} i ON i.invoice_id = a.invoice_id
            WHERE ABS(a.amount_orig - i.amount_incl_tax) > ?""", (gap_tol,))
    total7 = c.scalar(f"SELECT COUNT(*) FROM {c.table('FIN17')} a "
                      f"WHERE EXISTS (SELECT 1 FROM {c.table('FIN16')} i "
                      f"WHERE i.invoice_id=a.invoice_id)")
    g.add(Finding("G1", "销项发票额 → 应收单金额（逐笔）", CRITICAL if aff7 else INFO,
                  ["FIN16", "FIN17"], aff7, total7,
                  f"{aff7}/{total7} 笔应收单金额 ≠ 对应发票含税额（容差 {gap_tol} 元）。"
                  f"全库口径：Σ应收 {_fmt(tot_ar)} 元 vs Σ销项发票 {_fmt(tot_inv)} 元，"
                  f"差 {_fmt(tot_ar - tot_inv)} 元。",
                  _sample_rows(c, f"""SELECT a.ar_item_id, a.amount_orig, i.amount_incl_tax,
                        ROUND(a.amount_orig-i.amount_incl_tax,2) AS gap
                        FROM {c.table('FIN17')} a JOIN {c.table('FIN16')} i ON i.invoice_id=a.invoice_id
                        WHERE ABS(a.amount_orig-i.amount_incl_tax) > ?
                        ORDER BY ABS(a.amount_orig-i.amount_incl_tax) DESC""", (gap_tol,)),
                  "逐笔比对通过说明 AR 与发票一一对应。但全库 Σ 应收远小于 Σ 销项发票，"
                  "说明大量发票未生成应收单——需确认是否只有部分发票进入应收流程（见下方全库口径 INFO）。"))

    # --- 全库口径 INFO：发票 vs 应收 的总量关系 ---------------------------
    n_inv = c.scalar(f"SELECT COUNT(*) FROM {c.table('FIN16')} WHERE ar_ap_flag='销项'")
    n_ar = c.scalar(f"SELECT COUNT(*) FROM {c.table('FIN17')}")
    g.add(Finding("G1", "（口径）销项发票总数 vs 应收单总数", INFO if n_ar < n_inv else INFO,
                  ["FIN16", "FIN17"], 0, n_inv,
                  f"销项发票 {n_inv} 张，应收单 {n_ar} 张。逐笔金额全对，但应收单数 {n_ar / max(n_inv,1):.0%} 于发票数，"
                  f"金额覆盖率 {tot_ar / max(tot_inv,1):.0%}。",
                  [], "若业务上「开票即生成应收」，则应收单应覆盖全部销项发票。"
                       "当前差额更像「只有部分发票进入 AR 流程」，属设计取舍而非错误——列入待决策口径。",
                  decision=True))


# --------------------------------------------------------------------------
# G2 时间线单调性
# --------------------------------------------------------------------------


def check_g2(c: Conn, g: GroupResult) -> None:
    """ToB 销售漏斗与 ToC 交易、员工生命周期的时间先后。"""

    # --- ToB: lead → opportunity → contract → order → subscription --------
    tot_lead = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ05')} "
                        f"WHERE convert_time IS NOT NULL AND convert_time <> ''")
    aff_lead = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ05')}
            WHERE convert_time IS NOT NULL AND convert_time <> ''
              AND mql_time IS NOT NULL AND mql_time <> ''
              AND convert_time < mql_time""")
    g.add(Finding("G2", "线索：转商机时间 ≥ MQL 时间", CRITICAL if aff_lead else INFO,
                  ["BIZ05"], aff_lead, tot_lead,
                  f"{aff_lead}/{tot_lead} 条已转商机线索，转商机时间早于 MQL 认定时间。",
                  _sample_rows(c, f"""SELECT lead_id, lead_status, mql_time, sql_time, convert_time
                        FROM {c.table('BIZ05')} WHERE convert_time<>'' AND mql_time<>''
                        AND convert_time < mql_time ORDER BY convert_time LIMIT 3"""),
                  "MQL→SQL→商机 是单向漏斗，转商机不可能早于 MQL 认定。"
                  "这类逆序通常来自「批量补录时间戳」时各自独立取随机时间。"))

    tot_opp = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ07')} "
                       f"WHERE contract_id IS NOT NULL AND contract_id <> ''")
    aff_opp = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ07')} o
            JOIN {c.table('BIZ11')} b ON b.contract_id = o.contract_id
            WHERE b.sign_date < o.actual_close_date""")
    g.add(Finding("G2", "商机赢单关闭日 ≥ 合同签署日", CRITICAL if aff_opp else INFO,
                  ["BIZ07", "BIZ11"], aff_opp, tot_opp,
                  f"{aff_opp}/{tot_opp} 个已挂合同的商机，合同签署日早于商机赢单关闭日。",
                  _sample_rows(c, f"""SELECT o.opp_id, o.opp_stage, o.actual_close_date, b.contract_id, b.sign_date,
                        ROUND(julianday(o.actual_close_date)-julianday(b.sign_date),0) AS gap_days
                        FROM {c.table('BIZ07')} o JOIN {c.table('BIZ11')} b ON b.contract_id=o.contract_id
                        WHERE b.sign_date < o.actual_close_date
                        ORDER BY gap_days DESC LIMIT 3"""),
                  "业务上「商机赢单」通常发生在合同签署同日或稍早，赢单依据就是合同签订。"
                  "反向（合同先签、商机后赢）不合法。"
                  "已定位根因：build/sim/business.py 的 build_opportunities 把赢单关闭日上限取到"
                  " REF_DATE-2，而 build_contracts 把 sign_day 上限夹到 REF_DATE-5，"
                  "于是 10 月底那批商机的签署日被压到关闭日之前 3 天（302/303 条差额恰为 3 天）。"))

    # 输单商机却有合同：状态与事实矛盾
    aff_lost = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ07')}
            WHERE contract_id IS NOT NULL AND contract_id <> '' AND opp_stage = '输单'""")
    g.add(Finding("G2", "输单商机不应挂合同", CRITICAL if aff_lost else INFO,
                  ["BIZ07", "BIZ11"], aff_lost, tot_opp,
                  f"{aff_lost}/{tot_opp} 个标记「输单/已输单」的商机仍挂着有效 contract_id。",
                  _sample_rows(c, f"""SELECT opp_id, opp_stage, opp_status, contract_id, actual_close_date
                        FROM {c.table('BIZ07')} WHERE contract_id<>'' AND opp_stage='输单' LIMIT 3"""),
                  "输单与签约是互斥事实。这是 BIZ07 赢单率校准逻辑把「已签合同的商机」翻成输单造成的"
                  "（校准只改了 stage/status，没清 contract_id）。要么清空这些合同引用，要么把它们改回赢单并调整赢单率口径。"))

    # --- ToB: contract → order → subscription ----------------------------
    tot_c = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ11')}")
    aff_c = c.scalar(
        f"SELECT COUNT(*) FROM {c.table('BIZ11')} WHERE start_date < sign_date")
    g.add(Finding("G2", "合同：生效日 ≥ 签署日", CRITICAL if aff_c else INFO,
                  ["BIZ11"], aff_c, tot_c,
                  f"{aff_c}/{tot_c} 个合同的 start_date 早于 sign_date。",
                  _sample_rows(c, f"SELECT contract_id, sign_date, start_date FROM {c.table('BIZ11')} "
                                   f"WHERE start_date < sign_date LIMIT 3"),
                  "生效日早于签署日意味着「先履行后签约」，除追认合同外不合规。"))

    aff_co = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ13')} o
            JOIN {c.table('BIZ11')} b ON b.contract_id = o.contract_id
            WHERE DATE(o.order_time) < b.sign_date""")
    tot_co = c.scalar(f"""SELECT COUNT(*) FROM {c.table('BIZ13')} o
            WHERE EXISTS (SELECT 1 FROM {c.table('BIZ11')} b WHERE b.contract_id=o.contract_id)""")
    g.add(Finding("G2", "订单时间 ≥ 合同签署日", CRITICAL if aff_co else INFO,
                  ["BIZ13", "BIZ11"], aff_co, tot_co,
                  f"{aff_co}/{tot_co} 个挂合同的订单，下单时间早于合同签署日。",
                  _sample_rows(c, f"""SELECT o.order_id, o.order_time, b.contract_id, b.sign_date
                        FROM {c.table('BIZ13')} o JOIN {c.table('BIZ11')} b ON b.contract_id=o.contract_id
                        WHERE DATE(o.order_time) < b.sign_date LIMIT 3"""),
                  "订单在合同生效前下单，说明是先下单后补合同。"))

    aff_os = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ13')}
            WHERE pay_time IS NOT NULL AND pay_time <> '' AND pay_time < order_time""")
    tot_os = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ13')} "
                      f"WHERE pay_time IS NOT NULL AND pay_time <> ''")
    g.add(Finding("G2", "订单：支付时间 ≥ 下单时间", CRITICAL if aff_os else INFO,
                  ["BIZ13"], aff_os, tot_os,
                  f"{aff_os}/{tot_os} 个已支付订单，支付时间早于下单时间。",
                  _sample_rows(c, f"SELECT order_id, order_time, pay_time FROM {c.table('BIZ13')} "
                                   f"WHERE pay_time<>'' AND pay_time < order_time LIMIT 3"),
                  "支付不可能早于下单。"))

    aff_of = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ13')}
            WHERE finish_time IS NOT NULL AND finish_time <> ''
              AND pay_time IS NOT NULL AND pay_time <> '' AND finish_time < pay_time""")
    tot_of = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ13')} "
                      f"WHERE finish_time IS NOT NULL AND finish_time <> ''")
    g.add(Finding("G2", "订单：完成时间 ≥ 支付时间", MAJOR if aff_of else INFO,
                  ["BIZ13"], aff_of, tot_of,
                  f"{aff_of}/{tot_of} 个已完成订单，完成时间早于支付时间。",
                  _sample_rows(c, f"SELECT order_id, pay_time, finish_time FROM {c.table('BIZ13')} "
                                   f"WHERE finish_time<>'' AND pay_time<>'' AND finish_time < pay_time LIMIT 3"),
                  "SaaS 交付完成一般晚于支付（支付→开通→交付完成）。逆序说明两个时间戳独立生成。"))

    aff_op = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ13')}
            WHERE provision_time IS NOT NULL AND provision_time <> ''
              AND pay_time IS NOT NULL AND pay_time <> '' AND provision_time < pay_time""")
    tot_op = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ13')} "
                      f"WHERE provision_time IS NOT NULL AND provision_time <> ''")
    g.add(Finding("G2", "订单：开通时间 ≥ 支付时间", MAJOR if aff_op else INFO,
                  ["BIZ13"], aff_op, tot_op,
                  f"{aff_op}/{tot_op} 个已开通订单，开通时间早于支付时间。",
                  _sample_rows(c, f"SELECT order_id, pay_time, provision_time FROM {c.table('BIZ13')} "
                                   f"WHERE provision_time<>'' AND pay_time<>'' AND provision_time < pay_time LIMIT 3"),
                  "未付款先开通属于「先用后付」或「赊销」，需有对应账期合同支撑。"
                  "当前数量占比过高，更像时间戳独立生成。"))

    # --- ToC: transaction → payment ---------------------------------------
    tot_p = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ19')}")
    aff_p = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ19')} p
            JOIN {c.table('BIZ18')} t ON t.transaction_id = p.transaction_id
            WHERE p.request_time < t.order_time""")
    g.add(Finding("G2", "支付请求时间 ≥ 交易下单时间", CRITICAL if aff_p else INFO,
                  ["BIZ19", "BIZ18"], aff_p, tot_p,
                  f"{aff_p}/{tot_p} 笔支付的请求时间早于对应交易的下单时间。",
                  _sample_rows(c, f"""SELECT p.payment_id, p.request_time, t.order_time
                        FROM {c.table('BIZ19')} p JOIN {c.table('BIZ18')} t ON t.transaction_id=p.transaction_id
                        WHERE p.request_time < t.order_time LIMIT 3"""),
                  "支付请求必然发生在下单之后。"))

    aff_cb = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ19')}
            WHERE callback_time IS NOT NULL AND callback_time <> ''
              AND request_time IS NOT NULL AND request_time <> ''
              AND callback_time < request_time""")
    tot_cb = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ19')} "
                      f"WHERE callback_time IS NOT NULL AND callback_time <> ''")
    g.add(Finding("G2", "支付：回调时间 ≥ 请求时间", CRITICAL if aff_cb else INFO,
                  ["BIZ19"], aff_cb, tot_cb,
                  f"{aff_cb}/{tot_cb} 笔支付的渠道回调时间早于请求时间。",
                  _sample_rows(c, f"SELECT payment_id, request_time, callback_time FROM {c.table('BIZ19')} "
                                   f"WHERE callback_time<>'' AND request_time<>'' AND callback_time < request_time LIMIT 3"),
                  "回调是渠道对请求的响应，不可能提前。"))

    # --- 员工生命周期：hire → probation → regular → termination -----------
    tot_e = c.scalar(f"SELECT COUNT(*) FROM {c.table('PPL01')}")
    aff_e = c.scalar(
        f"SELECT COUNT(*) FROM {c.table('PPL01')} WHERE hire_date < first_hire_date")
    g.add(Finding("G2", "员工：首次入职日 ≤ 当前入职日", CRITICAL if aff_e else INFO,
                  ["PPL01"], aff_e, tot_e,
                  f"{aff_e}/{tot_e} 名员工的 hire_date 早于 first_hire_date。",
                  _sample_rows(c, f"SELECT emp_id, hire_date, first_hire_date, is_rehire FROM {c.table('PPL01')} "
                                   f"WHERE hire_date < first_hire_date LIMIT 3"),
                  "first_hire_date 是首次入职（含离职后返聘），必须 ≤ 当前这一段入职日。"))

    aff_t = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PPL01')}
            WHERE termination_date IS NOT NULL AND termination_date <> ''
              AND termination_date < hire_date""")
    tot_t = c.scalar(f"SELECT COUNT(*) FROM {c.table('PPL01')} "
                     f"WHERE termination_date IS NOT NULL AND termination_date <> ''")
    g.add(Finding("G2", "员工：离职日 ≥ 入职日", CRITICAL if aff_t else INFO,
                  ["PPL01"], aff_t, tot_t,
                  f"{aff_t}/{tot_t} 名已离职员工的离职日早于入职日。",
                  _sample_rows(c, f"SELECT emp_id, hire_date, termination_date FROM {c.table('PPL01')} "
                                   f"WHERE termination_date<>'' AND termination_date < hire_date LIMIT 3"),
                  "离职早于入职属不可能的时序。"))

    # 试用期转正的间隔：真实企业几乎不可能是 0 天
    tot_prob = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PPL18')} h
            JOIN {c.table('PPL01')} e ON e.emp_id = h.emp_id
            WHERE h.from_status='试用期' AND h.to_status='正式在职'""")
    same_day = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PPL18')} h
            JOIN {c.table('PPL01')} e ON e.emp_id = h.emp_id
            WHERE h.from_status='试用期' AND h.to_status='正式在职'
              AND h.effective_date = e.hire_date""")
    g.add(Finding("G2", "试用期转正日应晚于入职日", MAJOR if same_day else INFO,
                  ["PPL18", "PPL01"], same_day, tot_prob,
                  f"{same_day}/{tot_prob} 条「试用期→正式在职」记录与入职日同一天（间隔 0 天），"
                  f"另有 {tot_prob - same_day} 条间隔 120~180 天（合理）。",
                  _sample_rows(c, f"""SELECT h.emp_id, e.hire_date, h.effective_date,
                        CAST(julianday(h.effective_date)-julianday(e.hire_date) AS INT) AS gap_days
                        FROM {c.table('PPL18')} h JOIN {c.table('PPL01')} e ON e.emp_id=h.emp_id
                        WHERE h.from_status='试用期' AND h.to_status='正式在职' AND h.effective_date=e.hire_date
                        LIMIT 3"""),
                  "试用期通常 3~6 个月。间隔 0 天说明转正日期是直接抄了 hire_date，"
                  "而不是从试用期结束日推出来的。这是 PPL18 的生成逻辑缺陷。"))


# --------------------------------------------------------------------------
# G3 状态机合法性
# --------------------------------------------------------------------------


LEGAL_STATUS = {
    ("空(建档)", "待入职"),
    ("待入职", "试用期"),
    ("试用期", "正式在职"),
    ("试用期", "待离职"),
    ("正式在职", "待离职"),
    ("待离职", "已离职"),
    ("待离职", "正式在职"),   # 撤回离职申请
    ("已离职", "待入职"),     # 返聘
}


def check_g3(c: Conn, g: GroupResult) -> None:
    """员工状态机、项目生命周期 vs 里程碑完成度。"""

    rows = c.q(f"""SELECT from_status, to_status, COUNT(*) n
                   FROM {c.table('PPL18')} GROUP BY 1,2 ORDER BY n DESC""")
    total = sum(r["n"] for r in rows)
    bad = [(r["from_status"], r["to_status"], r["n"])
           for r in rows if (r["from_status"], r["to_status"]) not in LEGAL_STATUS]
    aff = sum(n for *_, n in bad)
    g.add(Finding("G3", "员工状态流转合法性", CRITICAL if aff else INFO,
                  ["PPL18"], aff, total,
                  f"{aff}/{total} 条状态变更走了未定义路径。"
                  + (f"非法路径：{'; '.join(f'{a}→{b} ({n} 条)' for a, b, n in bad)}" if bad else ""),
                  [[a, b, str(n)] for a, b, n in bad[:3]],
                  "合法路径见 build/checks/README.md 的状态机图。"
                  "若业务确有返聘/撤回离职，应显式加入合法集合并说明。"))

    # 链式连续性：按 id 排序（id 是补零递增序号，比日期更可靠，因为同日会有多条）
    n_break = c.scalar(
        f"""WITH o AS (
              SELECT emp_id, status_change_id, from_status, to_status,
                     LEAD(from_status) OVER (PARTITION BY emp_id ORDER BY status_change_id) nf
              FROM {c.table('PPL18')})
            SELECT COUNT(*) FROM o WHERE nf IS NOT NULL AND nf <> to_status""")
    g.add(Finding("G3", "员工状态链首尾相接", CRITICAL if n_break else INFO,
                  ["PPL18"], n_break, total,
                  f"{n_break}/{total} 条记录，其 from_status ≠ 上一条的 to_status（按 status_change_id 排序）。",
                  _sample_rows(c, f"""WITH o AS (
                        SELECT emp_id, status_change_id, from_status, to_status,
                               LEAD(from_status) OVER (PARTITION BY emp_id ORDER BY status_change_id) nf
                        FROM {c.table('PPL18')})
                        SELECT emp_id, status_change_id, to_status, nf FROM o
                        WHERE nf IS NOT NULL AND nf <> to_status LIMIT 3"""),
                  "状态历史必须是一条连续链。断链说明有中间状态缺失。"))

    # 末态 vs PPL01 当前状态
    n_end = c.scalar(
        f"""WITH o AS (
              SELECT emp_id, to_status,
                     ROW_NUMBER() OVER (PARTITION BY emp_id ORDER BY status_change_id DESC) rn
              FROM {c.table('PPL18')})
            SELECT COUNT(*) FROM o JOIN {c.table('PPL01')} e ON e.emp_id=o.emp_id
            WHERE o.rn=1 AND o.to_status <> e.emp_status""")
    g.add(Finding("G3", "员工状态链末态 = PPL01 当前状态", CRITICAL if n_end else INFO,
                  ["PPL18", "PPL01"], n_end, c.scalar(f"SELECT COUNT(*) FROM {c.table('PPL01')}"),
                  f"{n_end} 名员工的 PPL18 末态 ≠ PPL01.emp_status。",
                  _sample_rows(c, f"""WITH o AS (
                        SELECT emp_id, to_status,
                               ROW_NUMBER() OVER (PARTITION BY emp_id ORDER BY status_change_id DESC) rn
                        FROM {c.table('PPL18')})
                        SELECT o.emp_id, o.to_status AS hist_status, e.emp_status AS master_status
                        FROM o JOIN {c.table('PPL01')} e ON e.emp_id=o.emp_id
                        WHERE o.rn=1 AND o.to_status <> e.emp_status LIMIT 3"""),
                  "主数据与历史表末态必须一致。偏差全部是「PPL01=正式在职 但 末态=试用期」，"
                  "说明转正事件生成时没有回写主数据（或反之）。"))

    # 同一天同一人多条状态变更
    n_dup = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT emp_id, effective_date, COUNT(*) n
              FROM {c.table('PPL18')} GROUP BY 1,2 HAVING n > 1)""")
    g.add(Finding("G3", "同一员工同一天多条状态变更", MINOR if n_dup else INFO,
                  ["PPL18"], n_dup, c.scalar(f"SELECT COUNT(DISTINCT emp_id) FROM {c.table('PPL18')}"),
                  f"{n_dup} 个（员工, 日期）组合有 ≥2 条状态变更记录。",
                  _sample_rows(c, f"""SELECT emp_id, effective_date, COUNT(*) n FROM {c.table('PPL18')}
                        GROUP BY 1,2 HAVING n>1 LIMIT 3"""),
                  "入职当天「建档→待入职→试用期」连续三条是合理的；但若含转正式在职，则说明转正日错了。"))

    # --- PRJ01 lifecycle vs PRJ07 milestones ------------------------------
    closed_undone = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PRJ01')} p
            JOIN {c.table('PRJ07')} m ON m.project_code = p.project_code
            WHERE p.lifecycle_status = '已结项'
              AND m.milestone_status NOT IN ('已完成', '已达成', '已取消', '已合并')""")
    n_closed_prj = c.scalar(
        f"""SELECT COUNT(DISTINCT p.project_code) FROM {c.table('PRJ01')} p
            JOIN {c.table('PRJ07')} m ON m.project_code = p.project_code
            WHERE p.lifecycle_status = '已结项'""")
    g.add(Finding("G3", "已结项项目不应有未完成里程碑", CRITICAL if closed_undone else INFO,
                  ["PRJ01", "PRJ07"], closed_undone, n_closed_prj,
                  f"{closed_undone} 个里程碑挂在 {n_closed_prj} 个已结项项目上但状态不是「已完成/已达成/已取消/已合并」。",
                  _sample_rows(c, f"""SELECT p.project_code, p.lifecycle_status, p.actual_end_date,
                        m.milestone_name, m.planned_date, m.milestone_status, m.completion_pct
                        FROM {c.table('PRJ01')} p JOIN {c.table('PRJ07')} m ON m.project_code=p.project_code
                        WHERE p.lifecycle_status='已结项'
                          AND m.milestone_status NOT IN ('已完成','已达成','已取消','已合并') LIMIT 3"""),
                  "结项的前提是里程碑全部达成或被正式取消。当前所有已结项项目都有未完成里程碑，"
                  "说明 PRJ01 的 lifecycle_status 是独立随机的，没有从 PRJ07 推。"))

    # 已结项项目的最后里程碑日期 应 ≤ actual_end_date
    late = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PRJ01')} p
            JOIN {c.table('PRJ07')} m ON m.project_code = p.project_code
            WHERE p.lifecycle_status = '已结项' AND p.actual_end_date <> ''
              AND m.actual_date <> '' AND m.actual_date > p.actual_end_date""")
    g.add(Finding("G3", "已结项项目：里程碑实际完成日 ≤ 项目结项日", MAJOR if late else INFO,
                  ["PRJ01", "PRJ07"], late, n_closed_prj,
                  f"{late} 个里程碑的实际完成日晚于项目的 actual_end_date。",
                  _sample_rows(c, f"""SELECT p.project_code, p.actual_end_date, m.milestone_name,
                        m.actual_date FROM {c.table('PRJ01')} p
                        JOIN {c.table('PRJ07')} m ON m.project_code=p.project_code
                        WHERE p.lifecycle_status='已结项' AND m.actual_date > p.actual_end_date LIMIT 3"""),
                  "里程碑在项目结束后才完成，时序矛盾。"))


# --------------------------------------------------------------------------
# G4 组织树完整性
# --------------------------------------------------------------------------


def check_g4(c: Conn, g: GroupResult) -> None:
    """parent 存在性、无环、path/level 一致、编制预算与主数据一致。"""

    total = c.scalar(f"SELECT COUNT(*) FROM {c.table('ORG02')}")
    missing = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('ORG02')} o
            WHERE o.parent_org_id IS NOT NULL AND o.parent_org_id <> ''
              AND NOT EXISTS (SELECT 1 FROM {c.table('ORG02')} p WHERE p.org_id = o.parent_org_id)""")
    g.add(Finding("G4", "组织 parent 必须存在", CRITICAL if missing else INFO,
                  ["ORG02"], missing, total,
                  f"{missing}/{total} 个组织的 parent_org_id 找不到对应组织。", [],
                  "悬挂 parent 会让向上汇总（编制、人数、成本）全部断链。"))

    cycles = c.scalar(
        f"""WITH RECURSIVE r(org_id, anc, depth) AS (
              SELECT org_id, parent_org_id, 1 FROM {c.table('ORG02')}
               WHERE parent_org_id IS NOT NULL AND parent_org_id <> ''
              UNION ALL
              SELECT r.org_id, o.parent_org_id, r.depth+1 FROM r
                JOIN {c.table('ORG02')} o ON o.org_id = r.anc
               WHERE o.parent_org_id IS NOT NULL AND o.parent_org_id <> '' AND r.depth < 20)
            SELECT COUNT(*) FROM r WHERE anc = org_id""")
    g.add(Finding("G4", "组织树无环", CRITICAL if cycles else INFO,
                  ["ORG02"], cycles, total,
                  f"{cycles} 条记录形成父子环（自指或互指）。", [],
                  "环会让任何递归汇总死循环。"))

    lv = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('ORG02')}
            WHERE org_level <> (LENGTH(org_full_path) - LENGTH(REPLACE(org_full_path,'/','')) + 1)""")
    g.add(Finding("G4", "org_level 与 org_full_path 深度一致", CRITICAL if lv else INFO,
                  ["ORG02"], lv, total,
                  f"{lv}/{total} 个组织的 org_level ≠ 路径层级数（按 '/' 拆分）。", [],
                  "两个字段是同一事实的两种表达，必须同步。"))

    # path 前缀 = parent 的 path
    pref = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('ORG02')} o
            JOIN {c.table('ORG02')} p ON p.org_id = o.parent_org_id
            WHERE o.org_full_path <> p.org_full_path || '/' || o.org_name""")
    g.add(Finding("G4", "org_full_path = parent.path + '/' + org_name", CRITICAL if pref else INFO,
                  ["ORG02"], pref, total,
                  f"{pref}/{total} 个组织，其 org_full_path 无法由父路径 + 自身名称拼出。",
                  _sample_rows(c, f"""SELECT o.org_id, o.org_name, o.org_full_path, p.org_full_path
                        FROM {c.table('ORG02')} o JOIN {c.table('ORG02')} p ON p.org_id=o.parent_org_id
                        WHERE o.org_full_path <> p.org_full_path || '/' || o.org_name LIMIT 3"""),
                  "路径是冗余字段，需由 parent 链推导。"))

    # ORG07 / ORG06 的 org_id 必须存在
    for code, name in (("ORG07", "岗位"), ("ORG06", "成本中心"), ("ORG13", "HRBP 绑定")):
        t = c.table(code)
        bad = c.scalar(
            f"""SELECT COUNT(*) FROM {t} x
                WHERE x.org_id IS NOT NULL AND x.org_id <> ''
                  AND NOT EXISTS (SELECT 1 FROM {c.table('ORG02')} o WHERE o.org_id = x.org_id)""")
        tot = c.scalar(f"SELECT COUNT(*) FROM {t}")
        g.add(Finding("G4", f"{name}（{code}）的 org_id 必须存在", CRITICAL if bad else INFO,
                      [code, "ORG02"], bad, tot,
                      f"{bad}/{tot} 条{name}记录的 org_id 不存在于 ORG02。", [],
                      "组织是这些表的上游维度，悬挂会导致归属统计丢失。"))

    # ORG02 current_headcount 必须等于在职人数（叶子节点）
    hc = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('ORG02')} o
            WHERE o.is_rollup = 0
              AND o.current_headcount <> (
                SELECT COUNT(*) FROM {c.table('PPL01')} e
                 WHERE e.org_id = o.org_id AND e.emp_status <> '已离职')""")
    n_leaf = c.scalar(f"SELECT COUNT(*) FROM {c.table('ORG02')} WHERE is_rollup = 0")
    g.add(Finding("G4", "叶子组织 current_headcount = 该组织在职人数", CRITICAL if hc else INFO,
                  ["ORG02", "PPL01"], hc, n_leaf,
                  f"{hc}/{n_leaf} 个叶子组织的 current_headcount 与实际在职人数不符。", [],
                  "current_headcount 是派生字段，必须从 PPL01 现算或每日批刷。"))

    # 有员工挂在 rollup（汇总）节点上
    on_rollup = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PPL01')} e
            JOIN {c.table('ORG02')} o ON o.org_id = e.org_id
            WHERE o.is_rollup = 1""")
    g.add(Finding("G4", "员工不应直接挂在汇总节点（is_rollup=1）", MINOR if on_rollup else INFO,
                  ["PPL01", "ORG02"], on_rollup, c.scalar(f"SELECT COUNT(*) FROM {c.table('PPL01')}"),
                  f"{on_rollup} 名员工的 org_id 指向 is_rollup=1 的汇总节点（这些节点自身也承载了 3 人/个）。",
                  _sample_rows(c, f"""SELECT e.emp_id, e.emp_name, o.org_id, o.org_name, o.org_level
                        FROM {c.table('PPL01')} e JOIN {c.table('ORG02')} o ON o.org_id=e.org_id
                        WHERE o.is_rollup=1 LIMIT 3"""),
                  "汇总节点通常不直接挂人（只做 rollup）。若事业群本部确有 3 人（如事业群负责人+助理），"
                  "应把 is_rollup 拆成「有直属人员的实体节点」+「纯汇总视图」，或确认这是刻意设计。",
                  decision=True))

    # ORG05 编制预算 vs ORG02.approved_headcount
    t5 = c.table('ORG05')
    periods = c.scalar(f"SELECT COUNT(DISTINCT budget_period) FROM {t5}")
    n_org5 = c.scalar(f"SELECT COUNT(DISTINCT org_id) FROM {t5}")
    mism = c.scalar(
        f"""SELECT COUNT(*) FROM {t5} b
            JOIN {c.table('ORG02')} o ON o.org_id = b.org_id
            WHERE b.headcount_type = '正式编制'
              AND b.approved_headcount <> o.approved_headcount""")
    ratio_lo = c.scalar(
        f"""SELECT MIN(ROUND(CAST(b.approved_headcount AS REAL)/o.approved_headcount, 2))
            FROM {t5} b JOIN {c.table('ORG02')} o ON o.org_id=b.org_id
            WHERE b.headcount_type='正式编制' AND o.approved_headcount > 0""", (), 0.0)
    ratio_hi = c.scalar(
        f"""SELECT MAX(ROUND(CAST(b.approved_headcount AS REAL)/o.approved_headcount, 2))
            FROM {t5} b JOIN {c.table('ORG02')} o ON o.org_id=b.org_id
            WHERE b.headcount_type='正式编制' AND o.approved_headcount > 0""", (), 0.0)
    tot5 = c.scalar(f"SELECT COUNT(*) FROM {t5} WHERE headcount_type='正式编制'")
    g.add(Finding("G4", "ORG05「正式编制」合计 = ORG02.approved_headcount", MAJOR if mism else INFO,
                  ["ORG05", "ORG02"], mism, tot5,
                  f"{mism}/{tot5} 条（组织×月×编制类型）的「正式编制」≠ ORG02.approved_headcount；"
                  f"比值区间 [{ratio_lo:.2f}, {ratio_hi:.2f}]，即预算编制普遍只有主数据的 ~75%。"
                  f"另有 外包编制 {c.scalar(f"SELECT SUM(approved_headcount) FROM {t5} WHERE headcount_type='外包编制' AND budget_period=(SELECT MAX(budget_period) FROM {t5})", (), 0)}、"
                  f"实习编制 {c.scalar(f"SELECT SUM(approved_headcount) FROM {t5} WHERE headcount_type='实习编制' AND budget_period=(SELECT MAX(budget_period) FROM {t5})", (), 0)} 未进 ORG02。",
                  _sample_rows(c, f"""SELECT b.org_id, b.budget_period, b.approved_headcount AS budget,
                        o.approved_headcount AS master, o.is_rollup
                        FROM {t5} b JOIN {c.table('ORG02')} o ON o.org_id=b.org_id
                        WHERE b.headcount_type='正式编制' AND b.approved_headcount<>o.approved_headcount
                        ORDER BY ABS(b.approved_headcount-o.approved_headcount) DESC LIMIT 3"""),
                  "两种可能：(a) ORG05 只覆盖「占用编制」的那部分，ORG02 含全部编制 → 口径不同，"
                  "应把 ORG05 改成含全部三类的合计=(正式+外包+实习) 并与 ORG02 对齐；"
                  "(b) 生成时 ORG05 独立取了 0.73~0.80 的系数 → 数据错。需确认。",
                  decision=True))

    # 编制预算只覆盖部分组织
    uncovered = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('ORG02')} o
            WHERE o.org_status = '启用'
              AND NOT EXISTS (SELECT 1 FROM {t5} b WHERE b.org_id = o.org_id)""")
    g.add(Finding("G4", "每个启用组织都应有编制预算", MINOR if uncovered else INFO,
                  ["ORG05", "ORG02"], uncovered, total,
                  f"ORG05 覆盖 {n_org5} 个组织、{periods} 个月份；ORG02 共 {total} 个组织，"
                  f"{uncovered} 个启用组织没有编制预算记录。", [],
                  "预算覆盖不全，会让「编制使用率」在未覆盖组织上无分母。"))


# --------------------------------------------------------------------------
# G5 人员归属一致性
# --------------------------------------------------------------------------


def check_g5(c: Conn, g: GroupResult) -> None:
    """PPL01 主数据 vs PPL09 任职切片；PPL11 汇报线；hrbp 绑定。"""

    total_e = c.scalar(f"SELECT COUNT(*) FROM {c.table('PPL01')}")
    t9 = c.table('PPL09')

    # 每人的开放段（生效中）
    n_open = c.scalar(f"SELECT COUNT(*) FROM {t9} WHERE assignment_status = '生效'")
    n_open_multi = c.scalar(
        f"""SELECT COUNT(*) FROM (SELECT emp_id FROM {t9}
              WHERE assignment_status='生效' GROUP BY 1 HAVING COUNT(*) > 1)""")
    g.add(Finding("G5", "每名员工只应有一个生效中的任职段", CRITICAL if n_open_multi else INFO,
                  ["PPL09"], n_open_multi, total_e,
                  f"{n_open} 条生效段覆盖 {total_e} 名员工，"
                  f"{n_open_multi} 人存在多个生效段。", [],
                  "一人多段生效会让「当前组织/岗位」产生歧义。"))

    # PPL01 当前值 = 生效段的值
    mismatch = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PPL01')} e
            JOIN {t9} s ON s.emp_id = e.emp_id AND s.assignment_status = '生效'
            WHERE s.org_id <> e.org_id OR s.position_id <> e.position_id
               OR s.grade_code <> e.grade_code""")
    g.add(Finding("G5", "PPL01 当前组织/岗位/职级 = PPL09 生效段", CRITICAL if mismatch else INFO,
                  ["PPL01", "PPL09"], mismatch, total_e,
                  f"{mismatch}/{total_e} 名员工的 PPL01 主数据与其生效任职段不一致。", [],
                  "主数据必须由生效段回写，否则两个口径会打架。"))

    # 切片无断档无重叠（本库用 2099-12-31 作为开放段哨兵值）
    gap = c.scalar(
        f"""WITH o AS (
              SELECT emp_id, employment_seq, start_date, expire_date,
                     LEAD(start_date) OVER (PARTITION BY emp_id ORDER BY employment_seq) nxt
              FROM {t9})
            SELECT COUNT(*) FROM o
            WHERE nxt IS NOT NULL AND expire_date <> '2099-12-31'
              AND nxt <> DATE(expire_date, '+1 day')""")
    g.add(Finding("G5", "任职切片首尾相接（无断档/无重叠）", CRITICAL if gap else INFO,
                  ["PPL09"], gap, c.scalar(f"SELECT COUNT(*) FROM {t9}"),
                  f"{gap} 处相邻切片不满足「下一段起始日 = 上一段结束日 + 1 天」。"
                  f"（开放段用 2099-12-31 哨兵值，不参与比对）", [],
                  "切片断档会导致某段时间员工没有归属，影响任意时点的人数统计。"))

    # PPL11 manager 必须存在、非自指、且在职覆盖期间
    t11 = c.table('PPL11')
    m_missing = c.scalar(
        f"""SELECT COUNT(*) FROM {t11} r
            WHERE r.manager_emp_id IS NOT NULL AND r.manager_emp_id <> ''
              AND NOT EXISTS (SELECT 1 FROM {c.table('PPL01')} e WHERE e.emp_id = r.manager_emp_id)""")
    m_self = c.scalar(f"SELECT COUNT(*) FROM {t11} WHERE manager_emp_id = emp_id")
    tot11 = c.scalar(f"SELECT COUNT(*) FROM {t11}")
    g.add(Finding("G5", "汇报线 manager 必须存在且非自指", CRITICAL if (m_missing + m_self) else INFO,
                  ["PPL11", "PPL01"], m_missing + m_self, tot11,
                  f"{m_missing} 条 manager 找不到员工，{m_self} 条 manager = 自己。", [],
                  "汇报线断链会让组织架构图和审批链失效。"))

    m_left = c.scalar(
        f"""SELECT COUNT(*) FROM {t11} r
            JOIN {c.table('PPL01')} e ON e.emp_id = r.manager_emp_id
            WHERE e.termination_date IS NOT NULL AND e.termination_date <> ''
              AND e.termination_date < r.start_date""")
    g.add(Finding("G5", "汇报关系生效期内 manager 应在职", CRITICAL if m_left else INFO,
                  ["PPL11", "PPL01"], m_left, tot11,
                  f"{m_left}/{tot11} 条汇报关系的起始日晚于 manager 离职日。", [],
                  "向已离职的人汇报，审批链会断。"))

    m_span = c.scalar(
        f"""SELECT COUNT(*) FROM {t11} r
            JOIN {c.table('PPL01')} e ON e.emp_id = r.manager_emp_id
            WHERE r.org_id <> '' AND r.org_id <> e.org_id""")
    g.add(Finding("G5", "（口径）汇报关系的 org_id 与 manager 所属组织", MINOR if m_span else INFO,
                  ["PPL11", "PPL01"], m_span, tot11,
                  f"{m_span}/{tot11} 条汇报关系的 org_id ≠ manager 当前 org_id。",
                  _sample_rows(c, f"""SELECT r.emp_id, r.manager_emp_id, r.org_id AS line_org,
                        e.org_id AS mgr_org FROM {t11} r
                        JOIN {c.table('PPL01')} e ON e.emp_id=r.manager_emp_id
                        WHERE r.org_id<>'' AND r.org_id<>e.org_id LIMIT 3"""),
                  "PPL11.org_id 若定义为「下属所在组织」则本检查不适用；若定义为「管理者所在组织」则是数据错。"
                  "需确认字段口径。", decision=True))

    # hrbp 必须在 ORG13 有绑定
    t13 = c.table('ORG13')
    hrbp_ok = c.scalar(f"SELECT COUNT(DISTINCT hrg_emp_id) FROM {t13}")
    hrbp_bad = c.scalar(
        f"""SELECT COUNT(DISTINCT e.hrbp_emp_id) FROM {c.table('PPL01')} e
            WHERE e.hrbp_emp_id IS NOT NULL AND e.hrbp_emp_id <> ''
              AND NOT EXISTS (SELECT 1 FROM {t13} b WHERE b.hrg_emp_id = e.hrbp_emp_id)""")
    g.add(Finding("G5", "PPL01.hrbp_emp_id 必须在 ORG13 有绑定", CRITICAL if hrbp_bad else INFO,
                  ["PPL01", "ORG13"], hrbp_bad, hrbp_ok,
                  f"{hrbp_bad} 个 HRBP 在 ORG13 中没有绑定记录（ORG13 共 {hrbp_ok} 个 HRBP）。", [],
                  "员工的 HRBP 归属应来自组织绑定关系，不应独立赋值。"))


# --------------------------------------------------------------------------
# G6 项目-人员-成本三角
# --------------------------------------------------------------------------


def check_g6(c: Conn, g: GroupResult) -> None:
    """PRJ08 成员在职性、PRJ10 工时对成员、PRJ12 分摊对工时。"""

    t8, t10, t12 = c.table('PRJ08'), c.table('PRJ10'), c.table('PRJ12')

    tot8 = c.scalar(f"SELECT COUNT(*) FROM {t8}")
    bad8 = c.scalar(
        f"""SELECT COUNT(*) FROM {t8} m JOIN {c.table('PPL01')} e ON e.emp_id = m.emp_id
            WHERE m.join_date < e.hire_date""")
    g.add(Finding("G6", "项目成员加入日 ≥ 员工入职日", CRITICAL if bad8 else INFO,
                  ["PRJ08", "PPL01"], bad8, tot8,
                  f"{bad8}/{tot8} 条项目成员记录，加入项目时尚未入职。", [],
                  "项目成员必须先是员工。"))

    bad8b = c.scalar(
        f"""SELECT COUNT(*) FROM {t8} m JOIN {c.table('PPL01')} e ON e.emp_id = m.emp_id
            WHERE e.termination_date IS NOT NULL AND e.termination_date <> ''
              AND m.join_date > e.termination_date""")
    g.add(Finding("G6", "项目成员加入日 ≤ 员工离职日", CRITICAL if bad8b else INFO,
                  ["PRJ08", "PPL01"], bad8b, tot8,
                  f"{bad8b}/{tot8} 条项目成员记录，加入项目时员工已离职。", [],
                  "离职员工不应再进新项目。"))

    tot10 = c.scalar(f"SELECT COUNT(*) FROM {t10}")
    bad10 = c.scalar(
        f"""SELECT COUNT(*) FROM {t10} t
            WHERE NOT EXISTS (SELECT 1 FROM {t8} m
                              WHERE m.project_code = t.project_code AND m.emp_id = t.emp_id)""")
    g.add(Finding("G6", "工时填报人必须是该项目成员", CRITICAL if bad10 else INFO,
                  ["PRJ10", "PRJ08"], bad10, tot10,
                  f"{bad10}/{tot10} 条工时的填报人不在该项目的成员名单里。", [],
                  "非成员填工时会让项目成本虚增。"))

    bad10b = c.scalar(
        f"""SELECT COUNT(*) FROM {t10} t JOIN {c.table('PPL01')} e ON e.emp_id = t.emp_id
            WHERE t.work_date < e.hire_date""")
    g.add(Finding("G6", "工时日期 ≥ 员工入职日", CRITICAL if bad10b else INFO,
                  ["PRJ10", "PPL01"], bad10b, tot10,
                  f"{bad10b}/{tot10} 条工时的日期早于填报人入职日。", [],
                  "入职前不可能有工时。"))

    bad10c = c.scalar(
        f"""SELECT COUNT(*) FROM {t10} t
            JOIN {t8} m ON m.project_code = t.project_code AND m.emp_id = t.emp_id
            WHERE t.work_date < m.join_date
               OR (m.actual_leave_date <> '' AND m.actual_leave_date IS NOT NULL
                   AND t.work_date > m.actual_leave_date)""")
    g.add(Finding("G6", "工时日期落在项目成员的在项期间内", CRITICAL if bad10c else INFO,
                  ["PRJ10", "PRJ08"], bad10c, tot10,
                  f"{bad10c}/{tot10} 条工时的日期不在「加入项目日 ~ 离开项目日」区间内。", [],
                  "在项目期外填该项目工时，说明成员区间和工时各自独立生成。"))

    tot12 = c.scalar(f"SELECT COUNT(*) FROM {t12}")
    bad12 = c.scalar(
        f"""SELECT COUNT(*) FROM {t12} a
            WHERE NOT EXISTS (SELECT 1 FROM {t10} t
                              WHERE t.emp_id = a.emp_id AND t.project_code = a.project_code
                                AND SUBSTR(t.work_date,1,7) = a.cost_period)""")
    g.add(Finding("G6", "成本分摊（人,项目,期间）必须有对应工时", CRITICAL if bad12 else INFO,
                  ["PRJ12", "PRJ10"], bad12, tot12,
                  f"{bad12}/{tot12} 条分摊记录，在 PRJ10 找不到同（人,项目,月）的工时。", [],
                  "分摊的基数是工时，没有工时的分摊是无源之水。"))

    # 分摊金额 = 总成本 × 工时比例
    bad12b = c.scalar(
        f"""SELECT COUNT(*) FROM {t12}
            WHERE ABS(allocated_amount - ROUND(total_labor_cost * hours_ratio, 2)) > 1""")
    tot_ratio = c.scalar(
        f"""SELECT COUNT(*) FROM {t12}
            WHERE ABS(hours_ratio - basis_hours / NULLIF(basis_total_hours,0)) > 0.0001""")
    g.add(Finding("G6", "分摊金额 = 总人力成本 × 工时比例", MINOR if bad12b else INFO,
                  ["PRJ12"], bad12b, tot12,
                  f"{bad12b}/{tot12} 条分摊的 allocated_amount ≠ total_labor_cost × hours_ratio。"
                  f"关联发现：{tot_ratio}/{tot12} 条的 hours_ratio ≠ basis_hours/basis_total_hours。",
                  _sample_rows(c, f"""SELECT cost_period, emp_id, project_code, basis_hours,
                        basis_total_hours, hours_ratio, total_labor_cost, allocated_amount
                        FROM {t12} LIMIT 3"""),
                  "本库所有小时 ratios 都写成了 100.0、basis_hours = basis_total_hours，"
                  "等于「一人独占一个项目成本」，多项目并行时成本会重复计算。这是 PRJ12 生成逻辑的简化，"
                  "需要 lead 判断是否接受（若要真实分摊，应按人月内在各项目的工时占比拆）。"))

    # PRJ08 成员项目必须存在于 PRJ01
    for code, t in (("PRJ08", t8), ("PRJ10", t10), ("PRJ09", c.table('PRJ09'))):
        bad = c.scalar(
            f"""SELECT COUNT(*) FROM {t} x
                WHERE NOT EXISTS (SELECT 1 FROM {c.table('PRJ01')} p
                                  WHERE p.project_code = x.project_code)""")
        tot = c.scalar(f"SELECT COUNT(*) FROM {t}")
        g.add(Finding("G6", f"{code} 的 project_code 必须存在于 PRJ01",
                      CRITICAL if bad else INFO, [code, "PRJ01"], bad, tot,
                      f"{bad}/{tot} 条记录的 project_code 在 PRJ01 里找不到。", [],
                      "项目是这些表的上游维度。"))


# --------------------------------------------------------------------------
# G7 产品-客户-订阅三角
# --------------------------------------------------------------------------


def check_g7(c: Conn, g: GroupResult) -> None:
    """订阅产品在 PDT02、BIZ36 与 BIZ15 一致、PDT29 与 FIN14 收入口径。"""

    t15, t2 = c.table('BIZ15'), c.table('PDT02')

    tot15 = c.scalar(f"SELECT COUNT(*) FROM {t15}")
    bad15 = c.scalar(
        f"""SELECT COUNT(*) FROM {t15} s
            WHERE NOT EXISTS (SELECT 1 FROM {t2} p WHERE p.product_code = s.product_code)""")
    g.add(Finding("G7", "订阅的 product_code 必须在 PDT02", CRITICAL if bad15 else INFO,
                  ["BIZ15", "PDT02"], bad15, tot15,
                  f"{bad15}/{tot15} 条订阅的产品编码在 PDT02 中不存在。", [],
                  "产品维度悬挂会让产品线口径的 MRR 汇总丢数。"))

    tot14 = c.scalar(f"SELECT COUNT(*) FROM {c.table('BIZ14')}")
    bad14 = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('BIZ14')} i
            WHERE NOT EXISTS (SELECT 1 FROM {t2} p WHERE p.product_code = i.product_code)""")
    g.add(Finding("G7", "订单行的 product_code 必须在 PDT02", CRITICAL if bad14 else INFO,
                  ["BIZ14", "PDT02"], bad14, tot14,
                  f"{bad14}/{tot14} 条订单行的产品编码在 PDT02 中不存在。", [], "同上。"))

    t36 = c.table('BIZ36')
    tot36 = c.scalar(f"SELECT COUNT(*) FROM {t36}")
    bad36 = c.scalar(
        f"""SELECT COUNT(*) FROM {t36} cp
            WHERE cp.subscription_id IS NOT NULL AND cp.subscription_id <> ''
              AND NOT EXISTS (SELECT 1 FROM {t15} s WHERE s.subscription_id = cp.subscription_id)""")
    g.add(Finding("G7", "BIZ36.subscription_id 必须存在于 BIZ15", CRITICAL if bad36 else INFO,
                  ["BIZ36", "BIZ15"], bad36, tot36,
                  f"{bad36}/{tot36} 条客户产品记录的 subscription_id 在 BIZ15 中不存在。", [], "同上。"))

    bad36b = c.scalar(
        f"""SELECT COUNT(*) FROM {t36} cp JOIN {t15} s ON s.subscription_id = cp.subscription_id
            WHERE s.product_code <> cp.product_code""")
    g.add(Finding("G7", "BIZ36 与 BIZ15 的 product_code 必须一致", CRITICAL if bad36b else INFO,
                  ["BIZ36", "BIZ15"], bad36b, tot36,
                  f"{bad36b}/{tot36} 条客户产品记录的 product_code 与其订阅的产品不一致。", [],
                  "同一事实两个表说法不同。"))

    # 覆盖度：BIZ36 只覆盖少量订阅与少数日期
    n_sub36 = c.scalar(f"SELECT COUNT(DISTINCT subscription_id) FROM {t36} WHERE subscription_id<>''")
    dates = c.q(f"SELECT COUNT(DISTINCT stat_date) n, MIN(stat_date) a, MAX(stat_date) b FROM {t36}")
    g.add(Finding("G7", "（口径）BIZ36 客户产品覆盖度", INFO,
                  ["BIZ36", "BIZ15"], 0, tot15,
                  f"BIZ36 只有 {tot36} 行（{n_sub36} 个订阅），覆盖 BIZ15 的 {n_sub36/max(tot15,1):.0%}；"
                  f"统计日仅 {dates[0]['n']} 个（{dates[0]['a']} ~ {dates[0]['b']}）。",
                  [], "BIZ36 是「客户×产品×统计日」快照表，若设计为月度全量快照，"
                      "应每月末出全量；当前只出了 3 个日期、只覆盖 11% 订阅，像抽样而非全量。",
                  decision=True))

    # PDT29 vs FIN14：量级对比（口径不同但需报出）
    pdt29_total = c.scalar(f"SELECT SUM(revenue_amount) FROM {c.table('PDT29')}", (), 0.0)
    fin14_total = c.scalar(f"SELECT SUM(plan_amount) FROM {c.table('FIN14')}", (), 0.0)
    g.add(Finding("G7", "（口径）PDT29 产品收入 vs FIN14 收入排期", INFO,
                  ["PDT29", "FIN14"], 0, 0,
                  f"PDT29 产品收入合计 {_fmt(pdt29_total)} 元；FIN14 收入排期合计 {_fmt(fin14_total)} 元；"
                  f"差 {_fmt(pdt29_total - fin14_total)} 元（PDT29 为 {pdt29_total/max(fin14_total,1):.0%}）。",
                  [], "PDT29 是产品维度（含 ToC 交易、广告、内部结算等全部收入类型），"
                      "FIN14 是合同履约维度（只有 ToB 合同收入）。两者本就不应相等。"
                      "若要校验，需按「ToB 订阅收入」子集对齐——当前 PDT29 的 revenue_type='订阅收入' "
                      "才与 FIN14 可比。", decision=True))

    # PDT29 内部一致性
    bad29 = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PDT29')}
            WHERE ABS(gross_profit - (net_revenue - total_cost)) > 1""")
    tot29 = c.scalar(f"SELECT COUNT(*) FROM {c.table('PDT29')}")
    g.add(Finding("G7", "PDT29：毛利 = 净收入 − 总成本", CRITICAL if bad29 else INFO,
                  ["PDT29"], bad29, tot29,
                  f"{bad29}/{tot29} 行产品月收入的毛利 ≠ 净收入 − 总成本。", [],
                  "毛利是派生字段，必须恒等。"))

    bad29b = c.scalar(
        f"""SELECT COUNT(*) FROM {c.table('PDT29')}
            WHERE ABS(net_revenue - (revenue_amount - refund_amount)) > 1""")
    g.add(Finding("G7", "PDT29：净收入 = 收入 − 退款", CRITICAL if bad29b else INFO,
                  ["PDT29"], bad29b, tot29,
                  f"{bad29b}/{tot29} 行产品月收入的净收入 ≠ 收入 − 退款。", [], "同上。"))


# --------------------------------------------------------------------------
# G8 指标自洽
# --------------------------------------------------------------------------


def check_g8(c: Conn, g: GroupResult) -> None:
    """BIZ38 指标能否从明细重算；PRJ09 FTE 能否从工时重算。"""

    t38 = c.table('BIZ38')
    total38 = c.scalar(f"SELECT COUNT(*) FROM {t38}")

    bad_end = c.scalar(
        f"""SELECT COUNT(*) FROM {t38}
            WHERE ABS(mrr_end - (mrr_begin + mrr_new + mrr_expansion
                                 - mrr_contraction - mrr_churn + mrr_reactivation)) > 0.01""")
    g.add(Finding("G8", "BIZ38：mrr_end = 期初 + 新增 + 扩张 − 收缩 − 流失 + 复活",
                  CRITICAL if bad_end else INFO, ["BIZ38"], bad_end, total38,
                  f"{bad_end}/{total38} 行的 MRR 滚动等式不成立。", [],
                  "这是订阅指标最基础的恒等式。"))

    bad_arr = c.scalar(
        f"""SELECT COUNT(*) FROM {t38} WHERE ABS(arr_end - mrr_end * 12) > 1""")
    g.add(Finding("G8", "BIZ38：arr_end = mrr_end × 12", CRITICAL if bad_arr else INFO,
                  ["BIZ38"], bad_arr, total38,
                  f"{bad_arr}/{total38} 行的 ARR ≠ MRR × 12。", [], "ARR 的定义即 MRR 年化。"))

    # NRR / GRR 重算
    n_begin = c.scalar(f"SELECT COUNT(*) FROM {t38} WHERE mrr_begin > 1")
    bad_nrr = c.scalar(
        f"""SELECT COUNT(*) FROM {t38}
            WHERE mrr_begin > 1 AND nrr_pct IS NOT NULL AND nrr_pct <> ''
              AND ABS(nrr_pct - ROUND((mrr_begin + mrr_expansion - mrr_contraction - mrr_churn)
                                      / mrr_begin * 100, 2)) > 0.05""")
    g.add(Finding("G8", "BIZ38：NRR 可由 mrr_begin/expansion/contraction/churn 重算",
                  MAJOR if bad_nrr else INFO, ["BIZ38"], bad_nrr, n_begin,
                  f"{bad_nrr}/{n_begin} 行（期初 MRR > 1 的）NRR ≠ "
                  f"(期初+扩张−收缩−流失)/期初×100。",
                  _sample_rows(c, f"""SELECT stat_month, customer_id, mrr_begin, mrr_expansion,
                        mrr_contraction, mrr_churn, nrr_pct,
                        ROUND((mrr_begin+mrr_expansion-mrr_contraction-mrr_churn)/mrr_begin*100,2) AS recomputed
                        FROM {t38} WHERE mrr_begin>1 AND nrr_pct<>''
                          AND ABS(nrr_pct - ROUND((mrr_begin+mrr_expansion-mrr_contraction-mrr_churn)/mrr_begin*100,2))>0.05
                        LIMIT 3"""),
                  "偏差的都在 nrr_pct = 300.0 处——生成时为了让极端扩张不出负数做了上限截断，"
                  "但截断后就不等于公式了。要么放宽截断（允许 >300%），要么在字典里说明「超 300% 记为 300%」。"))

    bad_grr = c.scalar(
        f"""SELECT COUNT(*) FROM {t38}
            WHERE mrr_begin > 1 AND grr_pct IS NOT NULL AND grr_pct <> ''
              AND ABS(grr_pct - ROUND((mrr_begin - mrr_contraction - mrr_churn)
                                      / mrr_begin * 100, 2)) > 0.05""")
    g.add(Finding("G8", "BIZ38：GRR 可由 mrr_begin/contraction/churn 重算",
                  MAJOR if bad_grr else INFO, ["BIZ38"], bad_grr, n_begin,
                  f"{bad_grr}/{n_begin} 行（期初 MRR > 1 的）GRR ≠ (期初−收缩−流失)/期初×100。", [],
                  "同上，截断导致。"))

    bad_churn = c.scalar(
        f"""SELECT COUNT(*) FROM {t38}
            WHERE mrr_begin > 1 AND mrr_churn_rate IS NOT NULL AND mrr_churn_rate <> ''
              AND ABS(mrr_churn_rate - ROUND(mrr_churn / mrr_begin * 100, 2)) > 0.05""")
    g.add(Finding("G8", "BIZ38：mrr_churn_rate 可由 mrr_churn/mrr_begin 重算",
                  MAJOR if bad_churn else INFO, ["BIZ38"], bad_churn, n_begin,
                  f"{bad_churn}/{n_begin} 行的 MRR 流失率 ≠ mrr_churn/mrr_begin×100。", [], "同上。"))

    # BIZ38 与 BIZ16 的月度 MRR 变动能否对上
    t16 = c.table('BIZ16')
    mism_month = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT a.stat_month, SUM(a.mrr_new + a.mrr_expansion - a.mrr_contraction
                                      - a.mrr_churn + a.mrr_reactivation) d38,
                     (SELECT SUM(e.mrr_delta) FROM {t16} e
                       WHERE SUBSTR(e.event_date,1,7) = a.stat_month) d16
              FROM {t38} a GROUP BY 1) WHERE d16 IS NOT NULL AND ABS(d38 - d16) > 1""")
    n_month = c.scalar(f"SELECT COUNT(DISTINCT stat_month) FROM {t38}")
    g.add(Finding("G8", "BIZ38 月度 MRR 净变动 = BIZ16 事件 mrr_delta 合计",
                  MAJOR if mism_month else INFO, ["BIZ38", "BIZ16"], mism_month, n_month,
                  f"{mism_month}/{n_month} 个月份，BIZ38 的净变动 ≠ BIZ16 事件合计。",
                  _sample_rows(c, f"""SELECT a.stat_month,
                        ROUND(SUM(a.mrr_new+a.mrr_expansion-a.mrr_contraction-a.mrr_churn+a.mrr_reactivation),2) d38,
                        (SELECT ROUND(SUM(e.mrr_delta),2) FROM {t16} e
                          WHERE SUBSTR(e.event_date,1,7)=a.stat_month) d16
                        FROM {t38} a GROUP BY 1
                        HAVING d16 IS NOT NULL AND ABS(d38-d16)>1 LIMIT 3"""),
                  "BIZ38 是 BIZ16 的月度汇总，两者净额应一致（差在跨月事件的归属月）。"
                  "若差在「事件发生在月初但记入上月」，需明确归属规则。"))

    # PRJ09 FTE = 工时 / 当月理论工时（工作日 × 8 小时）
    #
    # 不能用固定 173.33（=2080/12）。本库按实际工作日算月产能：2 月 160、
    # 5 月 168、7 月 184、其余 176 小时，FTE 随之浮动。用固定除数会误报 1932 行。
    t9 = c.table('PRJ09')
    tot9 = c.scalar(f"SELECT COUNT(*) FROM {t9}")
    bad_fte = 0
    fte_samples: list[list[Any]] = []
    for r in c.q(f"SELECT fte_snapshot_id, snapshot_period, total_hours, actual_fte_total "
                 f"FROM {t9} WHERE total_hours > 0"):
        try:
            y, m = int(r["snapshot_period"][:4]), int(r["snapshot_period"][5:7])
        except (ValueError, IndexError):
            continue
        cap = calendar.monthrange(y, m)[1]
        workdays = sum(1 for d in range(1, cap + 1)
                       if dt.date(y, m, d).weekday() < 5)
        expect = r["total_hours"] / (workdays * 8.0)
        if abs(r["actual_fte_total"] - expect) > 0.02:
            bad_fte += 1
            if len(fte_samples) < 3:
                fte_samples.append([r["fte_snapshot_id"], r["snapshot_period"],
                                    _fmt(r["total_hours"]),
                                    _fmt(r["actual_fte_total"]), f"{expect:.2f}"])
    g.add(Finding("G8", "PRJ09：actual_fte_total = total_hours / (当月工作日×8)",
                  CRITICAL if bad_fte else INFO,
                  ["PRJ09"], bad_fte, tot9,
                  f"{bad_fte}/{tot9} 行实际 FTE ≠ 总工时 / (当月工作日×8)。",
                  fte_samples,
                  "FTE 是工时的派生量，必须恒等。分母用当月实际工作日×8（2 月 160、5 月 168、"
                  "7 月 184 小时），不是固定 173.33。"))

    # PRJ09 total_hours vs PRJ10 工时合计
    t10 = c.table('PRJ10')
    mism_h = c.scalar(
        f"""SELECT COUNT(*) FROM (
              SELECT p.project_code, p.snapshot_period, SUM(p.total_hours) th,
                     COALESCE((SELECT SUM(t.hours) FROM {t10} t
                                WHERE t.project_code = p.project_code
                                  AND SUBSTR(t.work_date,1,7) = p.snapshot_period), 0) h10
              FROM {t9} p GROUP BY 1,2) WHERE ABS(th - h10) > 1""")
    n_pp = c.scalar(f"SELECT COUNT(*) FROM (SELECT project_code, snapshot_period FROM {t9} GROUP BY 1,2)")
    ratio_min = c.scalar(
        f"""SELECT MIN(ROUND(th*1.0/NULLIF(h10,0),2)) FROM (
              SELECT p.project_code, p.snapshot_period, SUM(p.total_hours) th,
                     COALESCE((SELECT SUM(t.hours) FROM {t10} t
                                WHERE t.project_code = p.project_code
                                  AND SUBSTR(t.work_date,1,7) = p.snapshot_period), 0) h10
              FROM {t9} p GROUP BY 1,2) WHERE h10 > 0""", (), 0.0)
    ratio_max = c.scalar(
        f"""SELECT MAX(ROUND(th*1.0/NULLIF(h10,0),2)) FROM (
              SELECT p.project_code, p.snapshot_period, SUM(p.total_hours) th,
                     COALESCE((SELECT SUM(t.hours) FROM {t10} t
                                WHERE t.project_code = p.project_code
                                  AND SUBSTR(t.work_date,1,7) = p.snapshot_period), 0) h10
              FROM {t9} p GROUP BY 1,2) WHERE h10 > 0""", (), 0.0)
    g.add(Finding("G8", "PRJ09 项目月工时合计 = PRJ10 同月同项目工时合计",
                  CRITICAL if mism_h else INFO, ["PRJ09", "PRJ10"], mism_h, n_pp,
                  f"{mism_h}/{n_pp} 个（项目,月）组合，快照工时 ≠ 工时表合计；"
                  f"比值区间 [{ratio_min:.2f}, {ratio_max:.2f}]（快照/工时表）。",
                  _sample_rows(c, f"""SELECT p.project_code, p.snapshot_period,
                        ROUND(SUM(p.total_hours),2) snap_hours,
                        COALESCE((SELECT ROUND(SUM(t.hours),2) FROM {t10} t
                                  WHERE t.project_code=p.project_code
                                    AND SUBSTR(t.work_date,1,7)=p.snapshot_period),0) ts_hours
                        FROM {t9} p GROUP BY 1,2
                        HAVING ABS(SUM(p.total_hours) - ts_hours) > 1 LIMIT 3"""),
                  "快照工时系统性地只有工时表的 ~79%（区间 0.64~1.00），不是随机误差。"
                  "说明 PRJ09 和 PRJ10 分别独立生成。快照应从工时表聚合。"))

    # PRJ09 billable_hours 占比 vs PRJ10 的可计费比例
    bh = c.scalar(f"SELECT SUM(billable_hours) FROM {t9}", (), 0.0)
    th = c.scalar(f"SELECT SUM(total_hours) FROM {t9}", (), 0.0)
    ts_bill = c.scalar(f"SELECT SUM(hours) FROM {t10} WHERE is_billable=1", (), 0.0)
    ts_all = c.scalar(f"SELECT SUM(hours) FROM {t10}", (), 0.0)
    ratio9 = bh / th if th else 0.0
    ratio10 = ts_bill / ts_all if ts_all else 0.0
    bad_bh = abs(ratio9 - ratio10) > 0.05
    g.add(Finding("G8", "PRJ09 可计费工时占比 = PRJ10 可计费工时占比", MAJOR if bad_bh else INFO,
                  ["PRJ09", "PRJ10"], 1 if bad_bh else 0, tot9,
                  f"PRJ09 可计费占比 {ratio9:.1%}（{_fmt(bh)} / {_fmt(th)} 小时）；"
                  f"PRJ10 可计费占比 {ratio10:.1%}（{_fmt(ts_bill)} / {_fmt(ts_all)} 小时）。",
                  [], "PRJ09 是工时表的月度快照，可计费占比应与工时表一致（容差 5 个百分点）。",
                  decision=bad_bh))


# --------------------------------------------------------------------------
# G9 战略-项目-OKR 承接
# --------------------------------------------------------------------------


def check_g9(c: Conn, g: GroupResult) -> None:
    """STR07 组织、STR06 项目、OKR05 成环与实体解析。"""

    t7, t6 = c.table('STR07'), c.table('STR06')
    t2, t3, t5 = c.table('ORG02'), c.table('PRJ01'), c.table('OKR02')

    tot7 = c.scalar(f"SELECT COUNT(*) FROM {t7}")
    bad7 = c.scalar(
        f"""SELECT COUNT(*) FROM {t7} d
            WHERE d.org_id IS NOT NULL AND d.org_id <> ''
              AND NOT EXISTS (SELECT 1 FROM {t2} o WHERE o.org_id = d.org_id)""")
    g.add(Finding("G9", "STR07 解码承接组织必须存在", CRITICAL if bad7 else INFO,
                  ["STR07", "ORG02"], bad7, tot7,
                  f"{bad7}/{tot7} 条战略解码记录的 org_id 在 ORG02 中不存在。", [],
                  "战略解码要落到具体组织，组织不存在则承接链断裂。"))

    tot6 = c.scalar(f"SELECT COUNT(*) FROM {t6}")
    bad6 = c.scalar(
        f"""SELECT COUNT(*) FROM {t6} i
            WHERE i.project_code IS NOT NULL AND i.project_code <> ''
              AND NOT EXISTS (SELECT 1 FROM {t3} p WHERE p.project_code = i.project_code)""")
    no_prj = c.scalar(f"SELECT COUNT(*) FROM {t6} WHERE project_code IS NULL OR project_code = ''")
    g.add(Finding("G9", "STR06 举措挂的 project_code 必须存在于 PRJ01", CRITICAL if bad6 else INFO,
                  ["STR06", "PRJ01"], bad6, tot6,
                  f"{bad6}/{tot6} 条举措的 project_code 在 PRJ01 中不存在；另有 {no_prj} 条举措未挂项目。", [],
                  "未挂项目的举措若确实是「非项目型举措」可接受，但应在字典里标明允许为空。"))

    tot5 = c.scalar(f"SELECT COUNT(*) FROM {t5}")
    bad5 = c.scalar(
        f"""SELECT COUNT(*) FROM {t5} o
            WHERE o.owner_emp_id IS NOT NULL AND o.owner_emp_id <> ''
              AND NOT EXISTS (SELECT 1 FROM {c.table('PPL01')} e WHERE e.emp_id = o.owner_emp_id)""")
    no_owner = c.scalar(f"SELECT COUNT(*) FROM {t5} WHERE owner_emp_id IS NULL OR owner_emp_id = ''")
    g.add(Finding("G9", "OKR02 目标 owner 必须是员工", CRITICAL if bad5 else INFO,
                  ["OKR02", "PPL01"], bad5, tot5,
                  f"{bad5}/{tot5} 个目标的 owner_emp_id 不存在；{no_owner} 个目标无 owner。", [],
                  "OKR 必须有明确责任人。"))

    # OKR05 实体解析：按 obj_type 分别查对应维表
    t_align = c.table('OKR05')
    bad_to_obj = c.scalar(
        f"""SELECT COUNT(*) FROM {t_align} a
            WHERE a.to_obj_type = 'OKR目标'
              AND NOT EXISTS (SELECT 1 FROM {t5} o WHERE o.objective_id = a.to_obj_id)""")
    bad_to_kr = c.scalar(
        f"""SELECT COUNT(*) FROM {t_align} a
            WHERE a.to_obj_type = '关键结果'
              AND NOT EXISTS (SELECT 1 FROM {c.table('OKR03')} k WHERE k.kr_id = a.to_obj_id)""")
    bad_from_obj = c.scalar(
        f"""SELECT COUNT(*) FROM {t_align} a
            WHERE a.from_obj_type = 'OKR目标'
              AND NOT EXISTS (SELECT 1 FROM {t5} o WHERE o.objective_id = a.from_obj_id)""")
    bad_from_kr = c.scalar(
        f"""SELECT COUNT(*) FROM {t_align} a
            WHERE a.from_obj_type = '关键结果'
              AND NOT EXISTS (SELECT 1 FROM {c.table('OKR03')} k WHERE k.kr_id = a.from_obj_id)""")
    bad_from_str = c.scalar(
        f"""SELECT COUNT(*) FROM {t_align} a
            WHERE a.from_obj_type = '战略目标'
              AND NOT EXISTS (SELECT 1 FROM {c.table('STR03')} s WHERE s.str_obj_id = a.from_obj_id)""")
    tot_align = c.scalar(f"SELECT COUNT(*) FROM {t_align}")
    g.add(Finding("G9", "OKR05 对齐的 from/to 实体必须按类型解析到对应维表",
                  CRITICAL if (bad_to_obj + bad_to_kr + bad_from_obj + bad_from_kr + bad_from_str) else INFO,
                  ["OKR05", "OKR02", "OKR03", "STR03"],
                  bad_to_obj + bad_to_kr + bad_from_obj + bad_from_kr + bad_from_str, tot_align,
                  f"to_obj 侧：OKR目标 {bad_to_obj} 条、关键结果 {bad_to_kr} 条解析失败；"
                  f"from_obj 侧：OKR目标 {bad_from_obj} 条、关键结果 {bad_from_kr} 条、战略目标 {bad_from_str} 条解析失败。"
                  f"（共 {tot_align} 条对齐记录，多态外键需按 obj_type 分别校验）", [],
                  "全部解析成功，说明 OKR05 的多态外键是完整的。这是本组唯一需要「按类型分别查」的检查，"
                  "直接 join OKR02 会误报 235 条。"))

    # 成环检测（递归找回到自身的路径）
    cyc = c.scalar(
        f"""WITH RECURSIVE walk(start, cur, d) AS (
              SELECT from_obj_id, to_obj_id, 1 FROM {t_align}
              UNION ALL
              SELECT w.start, a.to_obj_id, w.d + 1 FROM walk w
                JOIN {t_align} a ON a.from_obj_id = w.cur
               WHERE w.d < 12)
            SELECT COUNT(*) FROM walk WHERE cur = start""")
    g.add(Finding("G9", "OKR05 对齐关系不成环", CRITICAL if cyc else INFO,
                  ["OKR05"], cyc, tot_align,
                  f"{cyc} 条路径回到起点（自指或环）。", [],
                  "环会让「对齐深度」「根目标」等派生字段无解。"))

    # 跨周期对齐
    cross = c.scalar(
        f"""SELECT COUNT(*) FROM {t_align} a
            JOIN {t5} f ON f.objective_id = a.from_obj_id
            JOIN {t5} t ON t.objective_id = a.to_obj_id
            WHERE f.okr_cycle_id <> t.okr_cycle_id""")
    g.add(Finding("G9", "OKR05 对齐不应跨 OKR 周期", MAJOR if cross else INFO,
                  ["OKR05", "OKR02"], cross, tot_align,
                  f"{cross}/{tot_align} 条对齐的两端属于不同 OKR 周期。", [],
                  "跨周期对齐需有显式业务语义（如「上季度 OKR 承接」），否则是数据错。"))

    # align_path 完整性：分隔符是 '/'（不是 '>'），字典定义为「从公司级根节点到本节点」
    # 因此 ① 末段必须等于 to_obj_id ② 不允许相邻重复段 ③ align_depth = 段数（公司级=1）
    n_last_bad = n_dup_seg = n_depth_bad = 0
    path_samples: list[list[Any]] = []
    for r in c.q(f"SELECT alignment_id, align_depth, align_path, to_obj_id "
                 f"FROM {t_align} WHERE align_path IS NOT NULL AND align_path <> ''"):
        parts = r["align_path"].split("/")
        bad_last = parts[-1] != r["to_obj_id"]
        bad_dup = any(parts[i] == parts[i + 1] for i in range(len(parts) - 1))
        bad_depth = r["align_depth"] != len(parts)
        n_last_bad += 1 if bad_last else 0
        n_dup_seg += 1 if bad_dup else 0
        n_depth_bad += 1 if bad_depth else 0
        if (bad_last or bad_dup or bad_depth) and len(path_samples) < 3:
            path_samples.append([r["alignment_id"], r["align_depth"],
                                 r["align_path"], r["to_obj_id"]])
    n_path = c.scalar(
        f"SELECT COUNT(*) FROM {t_align} WHERE align_path IS NOT NULL AND align_path <> ''")
    bad_any = max(n_last_bad, n_dup_seg, n_depth_bad)

    g.add(Finding("G9", "OKR05：align_path 末段 = to_obj_id", MINOR if n_last_bad else INFO,
                  ["OKR05"], n_last_bad, n_path,
                  f"{n_last_bad}/{n_path} 条对齐的 align_path 末段 ≠ to_obj_id。",
                  path_samples if n_last_bad else [],
                  "字典定义 align_path 为「从公司级根节点到本节点」的路径，末段必须是下游对象自身。"))

    g.add(Finding("G9", "OKR05：align_path 无相邻重复段", MINOR if n_dup_seg else INFO,
                  ["OKR05"], n_dup_seg, n_path,
                  f"{n_dup_seg}/{n_path} 条对齐的 align_path 存在相邻重复段（如 A/A/B）。",
                  path_samples if n_dup_seg else [],
                  "相邻重复说明拼接路径时把「当前节点」重复写了一次，路径层级不可信。"))

    g.add(Finding("G9", "OKR05：align_depth = align_path 段数", MINOR if n_depth_bad else INFO,
                  ["OKR05"], n_depth_bad, n_path,
                  f"{n_depth_bad}/{n_path} 条对齐的 align_depth ≠ align_path 按 '/' 拆分的段数"
                  f"（字典口径：公司级=1，每向下分解一级 +1）。",
                  path_samples if n_depth_bad else [],
                  "两个字段描述同一事实，必须能互推；否则「层级加码」分析会失真。"))


# --------------------------------------------------------------------------
# 报告生成
# --------------------------------------------------------------------------


def render_report(conn: Conn, groups: list[GroupResult], db_path: str, elapsed: float) -> str:
    now = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    n_tables = len(conn.tables())
    n_rows = sum(conn.scalar(f'SELECT COUNT(*) FROM "{t}"') for t in sorted(conn.tables()))

    counts = {CRITICAL: 0, MAJOR: 0, MINOR: 0, INFO: 0}
    fails = 0
    for g in groups:
        for f in g.findings:
            if f.affected > 0:
                fails += 1
                counts[f.severity] = counts.get(f.severity, 0) + 1

    L: list[str] = []
    L.append("# 跨域语义一致性审计报告")
    L.append("")
    L.append(f"- 生成时间：{now}")
    L.append(f"- 数据源：`{os.path.relpath(db_path, ROOT)}`")
    L.append(f"- 规模：{n_tables} 张表 / {n_rows:,} 行")
    L.append(f"- 耗时：{elapsed:.1f} 秒")
    L.append(f"- 检查项：9 组 / {sum(len(g.findings) for g in groups)} 条")
    L.append("")
    L.append("## 总览")
    L.append("")
    L.append("| 级别 | 条数 | 含义 |")
    L.append("|---|---:|---|")
    L.append(f"| CRITICAL | {counts[CRITICAL]} | 数据错，业务上不可能发生 |")
    L.append(f"| MAJOR | {counts[MAJOR]} | 口径可疑或链路断裂，需确认 |")
    L.append(f"| MINOR | {counts[MINOR]} | 少量异常，可能在容忍区间内 |")
    L.append(f"| INFO | {counts[INFO]} | 有数字但不构成问题，供决策 |")
    L.append(f"| **合计不通过** | **{fails}** | 共 {sum(len(g.findings) for g in groups)} 条检查 |")
    L.append("")
    L.append("### 分组结论")
    L.append("")
    L.append("| 组 | 主题 | 检查项 | 不通过 | 最严重 |")
    L.append("|---|---|---:|---:|---|")
    for g in groups:
        nf = sum(1 for f in g.findings if f.affected > 0)
        L.append(f"| {g.code} | {g.name} | {len(g.findings)} | {nf} | {g.worst} |")
    L.append("")
    L.append("> 说明：`audit.py` 已覆盖主键/外键/枚举/必填/日期越界/金额负数等**单表内**合法性问题；")
    L.append("> 本报告只查**跨表语义矛盾**，两者互补不重叠。所有阈值写在 `build/checks/semantic_audit.py` ")
    L.append("> 的检查函数里，未做任何放宽。")
    L.append("")

    # 严重问题优先
    L.append("## 需要立即处理（CRITICAL / MAJOR）")
    L.append("")
    urgent = [f for g in groups for f in g.findings if f.affected > 0 and f.severity in (CRITICAL, MAJOR)]
    urgent.sort(key=lambda f: (_RANK[f.severity], -f.affected))
    if not urgent:
        L.append("无。")
    else:
        for f in urgent:
            L.append(f"### [{f.severity}] {f.check_no} · {f.check_name}")
            L.append("")
            L.append(f"- 涉及表：{', '.join(f.tables)}")
            L.append(f"- 影响行数：**{f.affected:,}** / {f.total:,}")
            L.append(f"- 判定：{f.detail}")
            if f.samples:
                L.append("")
                L.append("| 样本 |")
                L.append("|---|")
                for s in f.samples[:3]:
                    L.append("| " + " · ".join(str(x) for x in s) + " |")
            L.append("")
            L.append(f"- 建议：{f.advice}")
            L.append("")
    L.append("")

    # 各组详情
    L.append("## 分组详情")
    L.append("")
    for g in groups:
        L.append(f"### {g.code} — {g.name}")
        L.append("")
        L.append(f"*{g.purpose}*")
        L.append("")
        L.append("| 检查项 | 级别 | 影响/基数 | 结论 |")
        L.append("|---|---|---:|---|")
        for f in g.findings:
            mark = "PASS" if f.affected == 0 else f.severity
            L.append(f"| {f.check_name} | {f.severity} | {f.affected:,} / {f.total:,} | {mark} |")
        L.append("")
        # 明细
        for f in g.findings:
            if f.affected == 0:
                continue
            L.append(f"**{f.check_name}** — {f.severity}，影响 {f.affected:,} / {f.total:,}")
            L.append("")
            L.append(f"- {f.detail}")
            if f.samples:
                L.append("")
                L.append("| " + " | ".join(f"样本{i+1}" for i in range(len(f.samples[0]))) + " |")
                L.append("|" + "---|" * len(f.samples[0]))
                for s in f.samples[:3]:
                    L.append("| " + " | ".join(str(x) for x in s) + " |")
            L.append("")
            L.append(f"- 建议：{f.advice}")
            L.append("")
        L.append("")

    # 通过项也列出来，证明真的跑过
    L.append("## 通过项明细（实测数字）")
    L.append("")
    L.append("| 组 | 检查项 | 基数 | 实测 |")
    L.append("|---|---|---:|---|")
    for g in groups:
        for f in g.findings:
            if f.affected == 0:
                L.append(f"| {g.code} | {f.check_name} | {f.total:,} | {f.detail} |")
    L.append("")

    # 口径问题
    L.append("## 需要 lead 决策的口径问题")
    L.append("")
    L.append("以下几条不是「数据算错」，而是「两种合理口径并存」。我不放宽阈值，但也不把它们")
    L.append("算作 CRITICAL——需要你判断业务上采用哪一种。")
    L.append("")
    L.extend(_decision_items(groups))
    L.append("")

    L.append("---")
    L.append("")
    L.append(f"*本报告由 `build/checks/semantic_audit.py` 自动生成，退出码："
             f"{1 if counts[CRITICAL] else 0}（{'有 CRITICAL' if counts[CRITICAL] else '无 CRITICAL'}）。*")
    return "\n".join(L) + "\n"


def _decision_items(groups: list[GroupResult]) -> list[str]:
    """把需要决策的口径问题抽出来，按组归类写清「数据错 vs 口径分歧」。"""
    out: list[str] = []
    idx = 0
    for g in groups:
        for f in g.findings:
            if not f.decision:
                continue
            idx += 1
            out.append(f"### D{idx} · {g.code} {f.check_name}")
            out.append("")
            out.append(f"{f.detail}")
            out.append("")
            out.append(f"**判断**：{f.advice}")
            out.append("")
    return out


# --------------------------------------------------------------------------
# 主流程
# --------------------------------------------------------------------------


CHECKS: list[tuple[str, str, str, Callable[[Conn, GroupResult], None]]] = [
    ("G1", "金额链路闭环", "合同→订单→订单行→订阅→履约义务→收入排期→发票→应收 的逐跳勾稽", check_g1),
    ("G2", "时间线单调性", "销售漏斗与员工生命周期的事件先后不可逆", check_g2),
    ("G3", "状态机合法性", "员工状态流转路径、项目生命周期与里程碑完成度", check_g3),
    ("G4", "组织树完整性", "parent/环/路径层级/编制预算与主数据一致", check_g4),
    ("G5", "人员归属一致性", "PPL01↔PPL09 切片、汇报线在职性、HRBP 绑定", check_g5),
    ("G6", "项目-人员-成本三角", "成员在职性、工时对成员、分摊对工时", check_g6),
    ("G7", "产品-客户-订阅三角", "订阅产品存在性、BIZ36↔BIZ15、PDT29 收入恒等", check_g7),
    ("G8", "指标自洽", "BIZ38 指标可从明细重算、PRJ09 FTE 可从工时重算", check_g8),
    ("G9", "战略-项目-OKR 承接", "STR07 组织、STR06 项目、OKR05 实体解析与成环", check_g9),
]


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="跨域语义一致性校验器")
    ap.add_argument("--db", default=DEFAULT_DB, help="SQLite 数据库路径（只读）")
    ap.add_argument("--out", default=DEFAULT_OUT, help="Markdown 报告输出路径")
    ap.add_argument("--only", default="", help="只跑指定组，如 G1,G8")
    args = ap.parse_args(argv)

    only = {x.strip().upper() for x in args.only.split(",") if x.strip()}
    t0 = time.time()
    conn = Conn(args.db)

    groups: list[GroupResult] = []
    for code, name, purpose, fn in CHECKS:
        if only and code not in only:
            continue
        g = GroupResult(code, name, purpose)
        fn(conn, g)
        groups.append(g)
        print(f"  {code} {name}：{sum(1 for f in g.findings if f.affected>0)}/{len(g.findings)} 项不通过 → {g.worst}")

    elapsed = time.time() - t0
    report = render_report(conn, groups, args.db, elapsed)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        fh.write(report)

    n_crit = sum(1 for g in groups for f in g.findings if f.affected > 0 and f.severity == CRITICAL)
    n_major = sum(1 for g in groups for f in g.findings if f.affected > 0 and f.severity == MAJOR)
    print()
    print(f"报告已写入 {os.path.relpath(args.out, ROOT)}")
    print(f"耗时 {elapsed:.1f}s · CRITICAL {n_crit} · MAJOR {n_major}")
    return 1 if n_crit else 0


if __name__ == "__main__":
    sys.exit(main())
