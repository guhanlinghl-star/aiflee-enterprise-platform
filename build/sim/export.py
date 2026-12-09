# -*- coding: utf-8 -*-
"""装配与导出：按依赖顺序调用各域生成器，落 CSV + SQLite + 字段级说明。

依赖顺序（不要随意调整）：
    config → org → employees → people → history
           → project / attendance / talent / business / product / finance / strategy
每一层只用上层已生成的数据。
"""
import csv
import os
import random
import sqlite3
import sys
from collections import Counter, OrderedDict
from datetime import date, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, "build", "domains"))

import config as C
import common as K
from names import NameGenerator
import org as O
import employees as E
import people as PE
import history as H

# 输出目录可通过环境变量 SIM_OUT 覆盖：多人并行跑 export.py 时各写各的目录，
# 否则两个进程会同时覆盖 output/sim_data/yunqi_hr.db，先拿到的是谁的数据说不清。
SIM_OUT = os.environ.get("SIM_OUT") or os.path.join(ROOT, "output", "sim_data")
OUT_CSV = os.path.join(SIM_OUT, "csv")
OUT_DB = os.path.join(SIM_OUT, "yunqi_hr.db")
OUT_MANIFEST = os.path.join(SIM_OUT, "TABLE_MANIFEST.tsv")


# ---------------- 域模块注册表 ----------------
# code -> (builder 名, 所属域模块)。装配时按 DEPLOY_ORDER 顺序执行。
DEPLOY_ORDER = [
    "people_core", "project", "attendance", "talent",
    "business", "product", "finance", "strategy",
]


def _load_domain(name):
    """按名加载域模块；不存在（或队友还在写、文件半成品）则返回 None。

    并行开发期间模块文件随时可能是半截的——语法错误不该让整批数据导不出来。
    """
    try:
        return __import__(name)
    except (ImportError, SyntaxError) as ex:
        print(f"  · {name} 暂不可用：{type(ex).__name__}")
        return None


def _clean(row):
    """剔除内部键（_ 开头），日期转字符串。"""
    out = OrderedDict()
    for k, v in row.items():
        if k.startswith("_"):
            continue
        if isinstance(v, (date, datetime)):
            out[k] = v.isoformat()
        elif v is None:
            out[k] = ""
        else:
            out[k] = v
    return out


def write_csv(tables):
    os.makedirs(OUT_CSV, exist_ok=True)
    manifest = []
    for code, meta in tables.items():
        rows = meta["rows"]
        if not rows:
            continue
        path = os.path.join(OUT_CSV, f"{code}_{meta['en']}.csv")
        cols = list(_clean(rows[0]).keys())
        with open(path, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=cols)
            w.writeheader()
            for r in rows:
                w.writerow(_clean(r))
        manifest.append((code, meta["en"], meta["cn"], len(rows), len(cols), path))
    return manifest


def write_sqlite(tables):
    os.makedirs(os.path.dirname(OUT_DB), exist_ok=True)
    if os.path.exists(OUT_DB):
        os.remove(OUT_DB)
    con = sqlite3.connect(OUT_DB)
    cur = con.cursor()
    # 百万行级别：关掉 WAL/同步可把写入提速数倍，也避免沙箱里
    # journal 文件创建失败导致的 "disk I/O error"
    cur.execute("PRAGMA journal_mode=OFF")
    cur.execute("PRAGMA synchronous=OFF")
    cur.execute("PRAGMA temp_store=MEMORY")
    for code, meta in tables.items():
        rows = meta["rows"]
        if not rows:
            continue
        cols = list(_clean(rows[0]).keys())
        tbl = f"{code}_{meta['en']}"
        cols_sql = ", ".join(f'"{c}"' for c in cols)
        cur.execute(f'CREATE TABLE "{tbl}" ({cols_sql})')
        ph = ", ".join("?" * len(cols))
        cur.executemany(
            f'INSERT INTO "{tbl}" VALUES ({ph})',
            [tuple(_clean(r).get(c, "") for c in cols) for r in rows],
        )
        con.commit()          # 逐表提交，避免单次事务过大
    cur.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    names = [r[0] for r in cur.fetchall()]
    con.close()
    return names


def main():
    rng = random.Random(C.MASTER_SEED)
    t0 = datetime.now()

    # ---- 1. 组织 ----
    nodes = O.build_org_nodes()
    nodes = O.assign_org_attrs(nodes, rng)
    org_versions = O.build_org_versions(nodes, rng)
    positions = O.build_positions(nodes, rng)

    # ---- 2. 员工 ----
    emps, leaders, builder = E.build_employees(
        nodes, positions, rng, NameGenerator(C.MASTER_SEED))
    emps = PE.assign_managers(nodes, leaders, emps)
    hrg_bindings = PE.assign_hrbp(nodes, emps, rng)

    # ---- 2b. 离职人员 ----
    # 五年公司不可能只有在职的人。离职人员进花名册、进任职历史，
    # 但不占编制、不进项目组、不算在职人数。
    leavers = E.build_leavers(builder, nodes, rng, target=C.LEAVER_TARGET)
    for lv in leavers:
        owner = leaders.get(lv["org_id"])
        if owner and owner["emp_id"] != lv["emp_id"]:
            lv["direct_manager_id"] = owner["emp_id"]
    # 离职者也要有 HRBP：他们的组织在 ORG13 里已有绑定，沿着
    # 组织树上溯即可；不补的话 PPL01 会有 1500 行 hrbp_emp_id 为空，
    # 而字典把该字段标为必填 Y。
    node_by_oid = {n["org_id"]: n for n in nodes}
    for lv in leavers:
        if not lv.get("hrbp_emp_id"):
            lv["hrbp_emp_id"] = node_by_oid.get(
                lv["org_id"], {}).get("hrbp_emp_id", "")
    all_emps = emps + leavers

    # ---- 3. 人员周边 ----
    private = PE.build_private(all_emps, rng)
    slices = PE.build_employment(all_emps, nodes, rng)
    # 离职者的区间已在 build_employment 内以离职日闭合，无需二次修正
    reporting = PE.build_reporting_lines(all_emps, slices, rng)
    cost_centers = O.build_cost_centers(nodes, emps, rng)
    org_changes = O.build_org_changes(nodes, rng)
    education = H.build_education(all_emps, rng)
    work_hist = H.build_work_history(all_emps, rng)
    internship = H.build_internship(all_emps, rng)

    # ---- 3a. 项目（要排在 3b 之前：虚拟团队要挂到项目上）----
    import project as PJ
    projects = PJ.build_projects(emps, nodes, rng)
    milestones = PJ.build_milestones(projects, emps, rng)
    members = PJ.build_project_members(projects, emps, rng)
    timesheets = PJ.build_timesheets(projects, members, emps, rng)

    # ---- 3b. 组织与人员的补充表 ----
    # 这 22 张表是字典里 ORG01/05/08-12/14 与 PPL03-08/10/12-18，
    # 之前整批缺失，导致 45 张表的 legal_entity_code 外键无从校验。
    legal_entities = O.build_legal_entities(nodes, all_emps, rng)
    job_grades = O.build_job_grades()
    work_locations = O.build_work_locations(nodes, all_emps)
    job_subclasses = O.build_job_subclasses(positions)
    jd_versions = O.build_jd_versions(positions, nodes, all_emps, rng)
    position_quals = O.build_position_qualifications(jd_versions, positions, rng)
    headcount_budgets = O.build_headcount_budgets(nodes, slices, all_emps, rng)
    org_snapshots = O.build_org_headcount_snapshots(nodes, slices, all_emps, rng)

    emergency_contacts = PE.build_emergency_contacts(all_emps, rng)
    employee_addresses = PE.build_addresses(all_emps, rng)
    employee_documents = PE.build_documents(all_emps, private, rng)
    labor_contracts = PE.build_labor_contracts(all_emps, slices, rng)
    contract_agreements = PE.build_agreements(all_emps, labor_contracts, rng)
    probations = PE.build_probation(all_emps, labor_contracts, slices, rng)
    job_changes = PE.build_job_changes(all_emps, slices, nodes, rng)
    secondments = PE.build_secondments(all_emps, slices, nodes, rng)
    concurrent_posts = PE.build_concurrent_posts(all_emps, nodes, rng)
    virtual_teams, virtual_team_members = PE.build_virtual_teams(
        all_emps, nodes, projects, rng)
    tags = PE.build_tags(all_emps, rng)
    employee_tags = PE.build_employee_tags(all_emps, tags, rng)
    status_history = PE.build_status_history(all_emps, slices, rng)

    tables = OrderedDict()
    import registry
    registry.register_core(tables, dict(
        nodes=nodes, positions=positions, employees=all_emps, leaders=leaders,
        org_versions=org_versions, hrg_bindings=hrg_bindings,
        private=private, slices=slices, reporting=reporting,
        education=education, work_history=work_hist, internship=internship,
        cost_centers=cost_centers, org_changes=org_changes,
        legal_entities=legal_entities, job_grades=job_grades,
        work_locations=work_locations, job_subclasses=job_subclasses,
        jd_versions=jd_versions, position_quals=position_quals,
        headcount_budgets=headcount_budgets, org_snapshots=org_snapshots,
        emergency_contacts=emergency_contacts,
        employee_addresses=employee_addresses,
        employee_documents=employee_documents,
        labor_contracts=labor_contracts,
        contract_agreements=contract_agreements, probations=probations,
        job_changes=job_changes, secondments=secondments,
        concurrent_posts=concurrent_posts, virtual_teams=virtual_teams,
        virtual_team_members=virtual_team_members, tags=tags,
        employee_tags=employee_tags, status_history=status_history,
    ))

    # 项目表在 core 之后登记：PRJ08 的 functional_manager_emp_id 等字段
    # 要引 PPL01，先有主表才查得出孤儿。
    registry.register_project(tables, dict(
        projects=projects, milestones=milestones, members=members,
        timesheets=timesheets,
    ))


    # ---- 5~10. 其余域（增量接入）----
    # ctx 是各域共享的"上游数据总线"：后面的域可以读前面的产出，
    # 也可以把自己的主表写回 ctx 供更后面的域引用（如 product 需要 customer）。
    ctx = dict(
        rng=rng, nodes=nodes, positions=positions, employees=emps,
        leaders=leaders, projects=projects, timesheets=timesheets,
        members=members, milestones=milestones, slices=slices,
        org_versions=org_versions, hrg_bindings=hrg_bindings,
        cost_centers=cost_centers, education=education,
        work_history=work_hist, private=private, reporting=reporting,
        tables=tables,
    )
    # project 必须排最前：product/finance/strategy 都要读 ctx["projects"]
    for name, fn in (("project", "register_project"),
                     ("attendance", "register_attendance"),
                     ("talent", "register_talent"),
                     ("business", "register_business"),
                     ("product", "register_product"),
                     ("finance", "register_finance"),
                     ("strategy", "register_strategy")):
        mod = _load_domain(name)
        if mod is None or not hasattr(mod, fn):
            print(f"  · skip {name}（模块未实现）")
            continue
        try:
            getattr(mod, fn)(tables, ctx)
        except Exception as ex:
            # 增量开发：某域出错不该阻断其他域与最终导出
            import traceback
            print(f"  ! {name} 失败：{type(ex).__name__}: {ex}")
            traceback.print_exc(limit=3)
            continue
        cnt = sum(len(m["rows"]) for m in tables.values())
        print(f"  · {name} ok（累计 {len(tables)} 表 / {cnt:,} 行）")

    print(f"\n生成完成 {len(tables)} 表，{sum(len(m['rows']) for m in tables.values()):,} 行，"
          f"耗时 {(datetime.now() - t0).seconds}s")

    # ---- 导出 ----
    man = write_csv(tables)
    names = write_sqlite(tables)
    with open(OUT_MANIFEST,
              "w", encoding="utf-8") as f:
        f.write("表编码\t英文名\t中文名\t行数\t字段数\tCSV\n")
        for r in man:
            f.write("\t".join(str(x) for x in r) + "\n")
    print(f"CSV {len(man)} 个 → {OUT_CSV}")
    print(f"SQLite {len(names)} 表 → {OUT_DB}")

    # ---- 审计 ----
    audit_mod = _load_domain("audit")
    if audit_mod is not None and hasattr(audit_mod, "run_audit"):
        res = audit_mod.run_audit(tables, ctx)
        errs = res.get("errors", [])
        print(f"审计：{len(errs)} 个错误 / "
              f"{len(res.get('warnings', []))} 个警告")
        for e in errs[:20]:
            print(f"  ❌ {e}")
    else:
        print("  · skip audit（模块未实现）")


if __name__ == "__main__":
    main()
