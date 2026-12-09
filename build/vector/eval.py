# -*- coding: utf-8 -*-
"""检索评测：40 条真实业务问句 + 人工标注正确表，报 top1/top3/top10 与 MRR。

用法
----
    python3 build/vector/eval.py            # 打印结果表 + 失败案例
    python3 build/vector/eval.py --md       # 输出 eval_report.md 的正文

标注原则（为什么有时标 2~3 张表）
--------------------------------
业务问句在真实场景里往往没有唯一答案，标太多会让指标虚高，标死一张又不公平。
这里的规则是：**只有当两/三张表分别代表「同一件事的不同口径」时才并列标注**，
并且在 note 里写清各自管什么。典型如：

  「工时怎么算人力成本」→ PRJ10（工时明细，成本的最细凭证）
                         + PRJ12（分摊结果，问「怎么摊」的答案在这里）

  「客户欠我们多少钱」  → FIN17（应收明细，财务口径）
                         + BIZ17（回款计划，业务口径）

不允许的标注方式：把一个语义簇（人力成本相关的 5 张表）整包塞进 labels ——
那等于自欺欺人。每条的 labels 最多 3 个，且必须是不同口径而非同义堆叠。
"""
import argparse
import io
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import search as S                                          # noqa: E402

# ----------------------------------------------------------------------
# 40 条评测问句。写法刻意贴近真实用户：带口语、带时间状语、带「多少/哪个/怎么」，
# 不用「查询××表」这种一看就是开发者口吻的句子。
# ----------------------------------------------------------------------
CASES = [
    # ── 项目域：工时与成本分摊（本域核心难点）─────────────────────
    dict(q="工时怎么算人力成本", labels=["PRJ12", "PRJ10"],
         note="PRJ12 是分摊结果（怎么摊），PRJ10 是最细凭证（工时本身）"),
    dict(q="一个人同时挂在好几个项目上，投入怎么拆", labels=["PRJ08", "PRJ09"],
         note="PRJ08 进出场区间事实，PRJ09 月度 FTE 快照"),
    dict(q="哪些工时是可以找客户收钱的", labels=["PRJ10", "PRJ36"],
         note="PRJ10 的 is_billable 标记，PRJ36 是结算结果"),
    dict(q="上个月可计费工时结算了多少钱", labels=["PRJ36"],
         note="可计费结算的成品表"),
    dict(q="这个项目的人力成本超预算了吗", labels=["PRJ12", "PRJ17"],
         note="PRJ12 实际分摊，PRJ17 是超支预警"),
    dict(q="人员利用率现在是多少", labels=["PRJ09", "PRJ08"],
         note="PRJ09 快照直接给了 utilization_rate"),

    # ── 项目域：进度与交付 ───────────────────────────────────────
    dict(q="这个项目延期了几天", labels=["PRJ07"],
         note="里程碑的 delay_days 是延期天数唯一出处"),
    dict(q="这个迭代计划做多少故事点，实际完成了多少", labels=["PRJ19"],
         note="committed_points / completed_points 在迭代表"),
    dict(q="发版失败回滚过几次", labels=["PRJ21", "PDT16"],
         note="PRJ21 项目发布单，PDT16 产品发布单"),
    dict(q="需求从提出到上线用了多久", labels=["PRJ18"],
         note="raise_date → actual_online_date 的周期"),
    dict(q="这个项目验收通过了吗", labels=["PRJ23"],
         note="验收结果表"),
    dict(q="结项评审还差哪几个条件没满足", labels=["PRJ31"],
         note="六个 cond_* 布尔条件是结项硬门槛"),
    dict(q="复盘提的改进措施落地了没有", labels=["PRJ32"],
         note="action_status 跟踪改进项"),
    dict(q="项目做完之后 ROI 怎么样", labels=["PRJ33"],
         note="后评价的 roi 字段"),
    dict(q="这个项目本周健康度是红灯吗", labels=["PRJ34"],
         note="周度健康度快照，health_light"),
    dict(q="项目基线被改过几次", labels=["PRJ35"],
         note="基线版本与 is_current"),
    dict(q="这次变更会拖多久工期", labels=["PRJ26"],
         note="schedule_impact_days"),
    dict(q="谁是这个项目真正的决策人", labels=["PRJ28"],
         note="干系人的 is_decision_maker / 权力利益象限"),
    dict(q="项目周报里提到需要什么支持", labels=["PRJ30"],
         note="support_needed 字段"),
    dict(q="这个项目有哪些风险还没关闭", labels=["PRJ24"],
         note="风险登记册 + risk_status"),
    dict(q="项目里卡住的问题升级到谁了", labels=["PRJ25"],
         note="escalation_path 升级路径"),

    # ── 项目域：预算与云/外包 ────────────────────────────────────
    dict(q="这个季度预算花超了多少", labels=["FIN26", "PRJ13"],
         note="FIN26 预算执行汇总，PRJ13 项目预算明细"),
    dict(q="云上哪些机器一直闲着在烧钱", labels=["PRJ15"],
         note="is_idle + optimization_suggestion"),
    dict(q="这个月要付给外包供应商多少钱", labels=["PRJ16", "FIN20"],
         note="PRJ16 外包结算单，FIN20 应付明细"),

    # ── 人员与组织 ───────────────────────────────────────────────
    dict(q="哪个部门加班最多", labels=["POP06", "POP05"],
         note="POP06 加班单（审批），POP05 考勤日汇总（实际时长）"),
    dict(q="这个人的直接上级是谁", labels=["PPL11"],
         note="汇报关系是区间事实，PPL11"),
    dict(q="上个月组织架构调整了哪些部门", labels=["ORG04", "ORG03"],
         note="ORG04 变更事件，ORG03 架构版本"),
    dict(q="编制还剩几个没招到", labels=["ORG05", "PTL01"],
         note="ORG05 编制预算，PTL01 招聘需求"),
    dict(q="去年的离职率是多少", labels=["PTL27"],
         note="离职申请是分子；分母要数 PPL09/PPL01"),
    dict(q="高潜人才的盘点结果在哪看", labels=["PTL32"],
         note="人才盘点九宫格"),
    dict(q="这个员工会哪些技术栈", labels=["POP19", "POP20"],
         note="技能快照 + 技能评估"),
    dict(q="年假还剩几天", labels=["POP09"],
         note="假期额度快照是唯一出处"),
    dict(q="培训一共花了多少钱", labels=["POP22"],
         note="培训成本明细"),
    dict(q="绩效 361 的分布是怎么分的", labels=["PTL12"],
         note="绩效结果是评级分布来源"),
    dict(q="员工现在月薪多少", labels=["PTL18"],
         note="薪资结构快照"),
    dict(q="这个月社保公积金交了多少", labels=["PTL24"],
         note="社保公积金缴纳明细"),

    # ── 客户与收入 ───────────────────────────────────────────────
    dict(q="这个客户续约了几次", labels=["BIZ16"],
         note="订阅事件表里续费是一类事件"),
    dict(q="客户欠我们的钱还没收回来", labels=["FIN17", "BIZ17"],
         note="FIN17 应收明细（财务），BIZ17 回款计划（业务）"),
    dict(q="这个月确认了多少收入", labels=["FIN14"],
         note="收入确认计划是权威口径"),
    dict(q="投放的 ROI 是多少", labels=["BIZ31", "BIZ32"],
         note="BIZ31 花费，BIZ32 归因收入"),

    # ── 产品与研发 ───────────────────────────────────────────────
    dict(q="缺陷逃逸率是多少", labels=["PDT25"],
         note="缺陷事实表含逃逸标记"),
    dict(q="线上故障平均多久恢复", labels=["PDT26"],
         note="故障事实的恢复时长"),
    dict(q="产品 DAU 最近涨了没有", labels=["PDT20"],
         note="产品增长日汇总，避免扫埋点明细"),
    dict(q="这个指标的口径是怎么定义的", labels=["PDT10"],
         note="指标口径定义表是唯一事实来源"),
]


# 追加若干条覆盖战略域与财务域，凑满 40 条以上（保留全部，指标按全部算）
CASES += [
    dict(q="公司今年 OKR 完成到什么程度了", labels=["OKR04", "OKR03"],
         note="OKR04 进度快照，OKR03 关键结果"),
    dict(q="上次经营分析会定了哪些事，谁在跟进", labels=["STR11", "STR10"],
         note="STR10 决议，STR11 待办跟踪"),
    dict(q="这个凭证号对应的借贷分录", labels=["FIN06"],
         note="凭证行表才是分录"),
    dict(q="竞争对手最近有什么动作", labels=["STR15", "STR14"],
         note="竞争情报预警 + 格局快照"),
    dict(q="应收账龄超过 90 天的有多少", labels=["FIN18"],
         note="账龄必须用快照表"),
    dict(q="我们给供应商付了多少钱", labels=["FIN20", "FIN24"],
         note="FIN20 应付明细，FIN24 付款单"),
    dict(q="今年的毛利率是多少", labels=["FIN35"],
         note="财务报表数据表"),
    dict(q="这笔钱记账记到哪个会计科目", labels=["FIN01"],
         note="会计科目表"),
    dict(q="研发投入占收入的比例", labels=["FIN11", "FIN35"],
         note="FIN11 人力成本归集，FIN35 收入"),
    dict(q="项目毛利是多少", labels=["PRJ36", "PRJ14"],
         note="PRJ36 结算金额，PRJ14 成本实际"),
    dict(q="哪些客户有流失风险", labels=["BIZ28"],
         note="流失预警表"),
    dict(q="这个客户的健康分是多少", labels=["BIZ26"],
         note="客户健康分快照"),
    dict(q="销售商机漏斗的转化率", labels=["BIZ07", "BIZ08"],
         note="BIZ07 商机，BIZ08 阶段流转"),
    dict(q="工单响应超时了吗", labels=["BIZ24", "BIZ23"],
         note="BIZ24 工单，BIZ23 SLA 策略定义时限"),
    dict(q="这个员工的合同什么时候到期", labels=["PPL06"],
         note="劳动合同表"),
    dict(q="项目成员是什么时候进场什么时候走的", labels=["PRJ08"],
         note="进出场区间"),
]


def evaluate(searcher, cases, topk_tables=10, verbose=False):
    """跑评测，返回 (明细列表, 汇总指标)。"""
    details = []
    for c in cases:
        res = searcher.search(c["q"], top_tables=topk_tables, top_fields=1)
        codes = [t["code"] for t in res["tables"]]
        labels = c["labels"]
        rank = None
        for i, code in enumerate(codes):
            if code in labels:
                rank = i + 1
                break
        details.append({
            "q": c["q"],
            "labels": labels,
            "note": c["note"],
            "rank": rank,
            "top10": codes,
            "top1_table": codes[0] if codes else "",
            "top1_ok": bool(codes) and codes[0] in labels,
            "t3_ok": rank is not None and rank <= 3,
            "t10_ok": rank is not None,
            "rr": (1.0 / rank) if rank else 0.0,
        })
        if verbose:
            mark = "✓" if rank == 1 else ("~" if rank else "✗")
            r = rank if rank else "-"
            print(f'  {mark} [{r:>2}] {c["q"]}  → {codes[0] if codes else "?"}')

    n = len(details)
    m = {
        "n": n,
        "top1": sum(1 for d in details if d["top1_ok"]) / n,
        "top3": sum(1 for d in details if d["t3_ok"]) / n,
        "top10": sum(1 for d in details if d["t10_ok"]) / n,
        "mrr": sum(d["rr"] for d in details) / n,
    }
    return details, m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--md", action="store_true", help="输出 markdown 正文")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    s = S.Searcher()
    details, m = evaluate(s, CASES, verbose=args.verbose)

    if args.verbose:
        print()
    print(f'问句数 {m["n"]}')
    print(f'Top-1  {m["top1"]:.3f}')
    print(f'Top-3  {m["top3"]:.3f}')
    print(f'Top-10 {m["top10"]:.3f}')
    print(f'MRR    {m["mrr"]:.3f}')

    fails = [d for d in details if not d["t3_ok"]]
    if fails:
        print(f'\n未进 top3 的 {len(fails)} 条：')
        for d in fails:
            print(f'  · {d["q"]}')
            print(f'    标注 {d["labels"]} → 实际 {d["top10"][:3]}')

    if args.md:
        print("\n" + render_md(details, m))


def render_md(details, m):
    """生成 eval_report.md 的评测明细表。"""
    L = []
    L.append("| # | 业务问句 | 标注表 | 首个命中排名 | Top-1 结果 | 结果 |")
    L.append("|---:|---|---|---:|---|---|")
    for i, d in enumerate(details, 1):
        rank = d["rank"] if d["rank"] else "—"
        mark = "✅" if d["rank"] == 1 else ("🟡" if d["t3_ok"] else "❌")
        L.append(f'| {i} | {d["q"]} | {", ".join(d["labels"])} | {rank} '
                 f'| {d["top1_table"]} | {mark} |')
    return "\n".join(L)


if __name__ == "__main__":
    main()
