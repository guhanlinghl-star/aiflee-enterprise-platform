# -*- coding: utf-8 -*-
"""域字典校验器：python3 build/validate_domain.py <file.py> [...]"""
import sys
import os
import importlib.util

VALID_TYPES = ("字符(", "整数", "小数(", "日期", "时间戳", "布尔", "文本(JSON)")
VALID_REQ = ("Y", "N", "C")
VALID_SENS = ("L0", "L1", "L2", "L3")

# 装配脚本自动追加的公共审计字段（域模块不要手写）
COMMON = ["source_system", "create_time", "update_time", "is_deleted"]


def load(path):
    spec = importlib.util.spec_from_file_location("mod_" + os.path.basename(path)[:-3], path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def check(path):
    errs, warns = [], []
    m = load(path)
    tables = getattr(m, "TABLES", None)
    fields = getattr(m, "FIELDS", None)
    if tables is None or fields is None:
        return ["缺少 TABLES 或 FIELDS"], []

    codes = set()
    for t in tables:
        for k in ("code", "en", "cn", "grain", "pk", "domain", "layer", "desc"):
            if k not in t:
                errs.append(f"[{t.get('code','?')}] TABLE 缺少键 {k}")
        if t.get("code") in codes:
            errs.append(f"[{t.get('code')}] 表编码重复")
        codes.add(t.get("code"))
        if t.get("code") not in fields:
            errs.append(f"[{t.get('code')}] FIELDS 中缺少该表字段定义")

    for t in tables:
        code = t["code"]
        fs = fields.get(code, [])
        if not fs:
            continue
        if len(fs) < 12:
            warns.append(f"[{code}] 字段过少 {len(fs)} 个")
        if len(fs) > 60:
            warns.append(f"[{code}] 字段过多 {len(fs)} 个")
        names = []
        for i, f in enumerate(fs):
            if len(f) != 7:
                errs.append(f"[{code}] 第{i+1}行字段元组长度为 {len(f)}，应为 7：{f[0] if f else '?'}")
                continue
            cn, en, dt, req, sens, rule, note = f
            if en in names:
                errs.append(f"[{code}] 英文字段名重复：{en}")
            names.append(en)
            if en in COMMON:
                errs.append(f"[{code}] 不要手写公共审计字段 {en}，由装配脚本追加")
            if not any(dt.startswith(p) for p in VALID_TYPES):
                errs.append(f"[{code}.{en}] 非法数据类型：{dt}")
            if req not in VALID_REQ:
                errs.append(f"[{code}.{en}] 非法必填值：{req}")
            if sens not in VALID_SENS:
                errs.append(f"[{code}.{en}] 非法敏感级：{sens}")
            if not rule or len(rule) < 2:
                errs.append(f"[{code}.{en}] 枚举/规则为空")
            if not note:
                errs.append(f"[{code}.{en}] 业务说明为空")
            if rule.endswith("等"):
                warns.append(f"[{code}.{en}] 枚举以『等』结尾，应穷举：{rule[:30]}")

        if t["pk"] not in names:
            errs.append(f"[{code}] 主键 {t['pk']} 不在字段列表中")

        if t["layer"] in ("事实", "快照") and not any(
            dt[2].startswith("日期") or dt[2].startswith("时间戳") for dt in fs
        ):
            errs.append(f"[{code}] 事实/快照表缺少业务时间字段")

    return errs, warns


def main():
    total_err = total_warn = 0
    for p in sys.argv[1:]:
        if os.path.basename(p).startswith("_"):
            print(f"\n[{os.path.basename(p)}] 跳过（模板文件）")
            continue
        errs, warns = check(p)
        name = os.path.basename(p)
        if errs:
            total_err += len(errs)
            print(f"\n[{name}] ERROR {len(errs)}")
            for e in errs:
                print("   -", e)
        else:
            print(f"\n[{name}] OK  ({len(errs)} err / {len(warns)} warn)")
        for w in warns:
            total_warn += 1
            print("   warn:", w)
    print(f"\n===== 合计 ERROR {total_err} / WARN {total_warn} =====")
    return 1 if total_err else 0


if __name__ == "__main__":
    sys.exit(main())
