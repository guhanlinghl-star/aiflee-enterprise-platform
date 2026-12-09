# -*- coding: utf-8 -*-
"""公共工具：加权抽样、日期运算、主键生成、字典表读取。

所有域模块都从这里取工具函数，避免每个模块自己写一套随机逻辑
（那样同一个"加权抽取"在三处实现会有三种边界行为）。
"""
import random
from datetime import date, timedelta

import config as C


# ---------------- 随机 ----------------
def pick(rng, pairs):
    """按权重抽样：pairs = [(value, weight), ...]"""
    total = sum(w for _, w in pairs)
    r = rng.random() * total
    acc = 0.0
    for k, w in pairs:
        acc += w
        if r <= acc:
            return k
    return pairs[-1][0]


def pick_many(rng, pairs, n):
    """不重复抽 n 个（按权重）。"""
    pool = list(pairs)
    out = []
    for _ in range(min(n, len(pool))):
        k = pick(rng, pool)
        out.append(k)
        pool = [(v, w) for v, w in pool if v != k]
    return out


def chance(rng, p):
    return rng.random() < p


def rand_date(rng, lo, hi):
    if hi <= lo:
        return lo
    return lo + timedelta(days=rng.randint(0, (hi - lo).days))


def add_months(d, n):
    y = d.year + (d.month - 1 + n) // 12
    m = (d.month - 1 + n) % 12 + 1
    day = min(d.day, [31, 29 if y % 4 == 0 and (y % 100 != 0 or y % 400 == 0) else 28,
                      31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1])
    return date(y, m, day)


def month_end(y, m):
    nxt = add_months(date(y, m, 1), 1)
    return nxt - timedelta(days=1)


def months_between(d1, d2):
    return (d2.year - d1.year) * 12 + (d2.month - d1.month) - (1 if d2.day < d1.day else 0)


def period_of(d):
    """会计期间：2026-03 → 2026-03"""
    return f"{d.year}-{d.month:02d}"


def quarter_of(d):
    return f"{d.year}Q{(d.month - 1) // 3 + 1}"


# ---------------- 主键 ----------------
class Seq:
    """统一主键生成器：前缀 + 定宽序号，如 TKS00012345。"""

    def __init__(self, prefix, width=8):
        self.prefix = prefix
        self.width = width
        self.n = 0

    def next(self):
        self.n += 1
        return f"{self.prefix}{self.n:0{self.width}d}"

    def peek(self):
        return f"{self.prefix}{self.n + 1:0{self.width}d}"


# ---------------- 数值 ----------------
def money(rng, lo, hi, round_to=2):
    return round(rng.uniform(lo, hi), round_to)


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def gauss_int(rng, mu, sigma, lo, hi):
    return int(clamp(rng.gauss(mu, sigma), lo, hi))


# ---------------- 业务日历 ----------------
def workdays(lo, hi):
    """[lo, hi] 内的工作日列表。"""
    out = []
    d = lo
    while d <= hi:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


def is_workday(d):
    return d.weekday() < 5


# 中国大陆法定节假日（2021-2026，只列调休放假日，不含周末）
HOLIDAYS = {
    # 2026
    date(2026, 1, 1), date(2026, 1, 2), date(2026, 1, 3),
    date(2026, 2, 16), date(2026, 2, 17), date(2026, 2, 18), date(2026, 2, 19),
    date(2026, 2, 20), date(2026, 2, 23), date(2026, 2, 24),
    date(2026, 4, 6), date(2026, 5, 1), date(2026, 5, 4), date(2026, 5, 5),
    date(2026, 6, 19),
    date(2026, 9, 25),
    date(2026, 10, 1), date(2026, 10, 2), date(2026, 10, 5), date(2026, 10, 6),
    date(2026, 10, 7),
}


def is_holiday(d):
    return d in HOLIDAYS


def is_biz_day(d):
    return d.weekday() < 5 and d not in HOLIDAYS
