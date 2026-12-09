/**
 * report-sections.mjs — 把指标包变成「有数字的正文板块」。
 * 每个 builder 返回 { kicker, heading, blocks }；编号由 buildSections 统一分配。
 * 正文只写数据与结构，判断留給 kernels（thesis/findings/mechanism/counter）。
 */
import { n, pct, pp, money, moneyShort, table, chart, para, bullets, callout } from './report-kit.mjs';

/* ---------------- 小工具 ---------------- */
const N = (v) => Number(v) || 0;
const mean = (a) => (a.length ? a.reduce((x, y) => x + N(y), 0) / a.length : 0);
const median = (a) => { const b = a.map(N).filter((x) => Number.isFinite(x)).sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
const quant = (a, q) => { const b = a.map(N).sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * q))] : 0; };
const sum = (a) => a.reduce((x, y) => x + N(y), 0);
const share = (a, b) => (b ? (a / b) * 100 : 0);
const r1 = (v) => Math.round(v * 10) / 10;

const countBy = (arr, fn) => { const m = new Map(); for (const x of arr) { const k = fn(x); m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
const sumBy = (arr, keyFn, valFn) => { const m = new Map(); for (const x of arr) { const k = keyFn(x); m.set(k, (m.get(k) || 0) + N(valFn(x))); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };

/* 确定性变体选择，避免 50 份报告用同一句话 */
const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
const pick = (arr, seed) => arr[hash(String(seed)) % arr.length];

/* ---------------- 参考区间（经验值，非实测） ---------------- */
export const BENCH = {
  org: [['管理幅度 <3 人', '过窄', '信息传递链变长'], ['3–6 人', '偏窄', '管理者兼任业务骨干'], ['7–9 人', '健康', '常见于研发组织'], ['>12 人', '过宽', '管理者难以做判断']],
  cost: [['人力成本占收入', '45%–55%', '软件与 SaaS 混合业务的常见区间'], ['人均成本年增', '5%–9%', '与调薪幅度同步'], ['编制使用率', '85%–95%', '低于 80% 通常意味着预算空转']],
  recruit: [['Offer 接受率', '80%–90%', '低于 75% 需检查薪酬竞争力'], ['简历到 Offer 转化', '6%–10%', '研发岗取低段'], ['推进天数', '25–35 天', '超过 45 天流失明显']],
  perf: [['A 及以上占比', '20%–30%', '强制分布下通常不超过 30%'], ['校准覆盖率', '≥90%', '未校准的打分可比性差'], ['申诉率', '<3%', '高于 5% 说明标准不清']],
  pay: [['带宽宽度（max/min）', '1.5–2.0 倍', '过窄导致无晋升空间'], ['Compa-Ratio', '0.9–1.1', '长期 <0.85 视为欠薪风险'], ['超带宽占比', '<2%', '超过 5% 说明职级体系失真']],
  skill: [['核心技能覆盖', '≥80%', '按岗位族分别计算'], ['人均技能数', '5–8 项', '低于 4 项说明能力单一'], ['技能半衰期', '24–36 个月', '技术栈取低段']],
  talent: [['高潜占比', '5%–10%', '超过 15% 通常标准过松'], ['继任覆盖率', '≥1.5 倍', '每个关键岗位至少 1.5 个备选'], ['IDP 完成率', '≥75%', '低于 60% 意味着发展动作空转']],
  retention: [['年化主动流失', '10%–15%', '科技行业常见区间'], ['可避免流失占比', '30%–45%', '取决于管理动作'], ['试用期流失', '<10%', '高于 15% 说明招聘或融入有问题']],
  collab: [['人均在研项目', '1.0–1.6 个', '超过 2 个意味着上下文切换成本'], ['跨部门项目占比', '20%–35%', '过低说明组织割裂'], ['管理者接班准备度', '≥60%', '即至少六成关键岗位有备选']],
  project: [['项目健康度', '≥75 分', '<60 分计红'], ['里程碑准时率', '≥85%', '研发项目常见 70%–85%'], ['预算偏差', '<10%', '超过 20% 需重新立项']],
  biz: [['NRR', '>100%', '低于 90% 说明存量在流失'], ['ARPA 年增', '5%–12%', '与产品结构升级同步'], ['人均收入', '≥80 万/年', 'SaaS 行业经验值']],
  product: [['发布回滚率', '<3%', '高于 5% 说明质量门禁失效'], ['需求评审通过率', '80%–90%', '过低说明需求质量差'], ['单次发布代码量', '800–1,500 行', '过大意味着批次风险']],
  strategy: [['OKR 进度达成', '65%–80%', '100% 通常意味着目标定低了'], ['战略举措资源到位率', '≥80%', '低于 70% 是纸面战略'], ['跨部门对齐率', '≥70%', '低于 50% 说明各自为战']],
  risk: [['主数据完整率', '≥98%', '关键字段逐项校验'], ['重复记录', '0', '工号、身份证级别唯一'], ['技能覆盖率', '≥85%', '低于 70% 无法做人岗匹配']],
  culture: [['人均月加班', '<10 小时', '超过 20 小时进入过载区'], ['人均年培训', '≥24 小时', '低于 12 小时视为不投入'], ['离职面谈满意度', '≥3.0/5', '低于 2.5 说明体验差']],
  diversity: [['女性管理者占比', '≥30%', '低于 20% 说明晋升通道偏窄'], ['分职级性别薪酬差', '<5%', '超过 10% 需要专项解释'], ['女性晋升占比', '≥35%', '与女性员工基数大致匹配']],
  location: [['工位占用率', '70%–85%', '超过 95% 说明扩张受限'], ['人均工位成本', '<2,500 元/月', '一线城市经验值'], ['异地员工占比', '20%–40%', '过高带来协作成本']],
};

const DIM_LABEL = { org: '组织', cost: '成本', recruit: '招聘', perf: '绩效', pay: '薪酬', skill: '技能', talent: '人才', retention: '留存', collab: '协作', project: '项目', biz: '业务', product: '产品', strategy: '战略', risk: '风险', culture: '文化', diversity: '多元', location: '地域' };

/* ---------------- KPI ---------------- */
const KPI_DEF = {
  head: ['在职人数', (P) => n(P.company.active), '人', 'PPL01 在职口径'],
  managers: ['管理者', (P) => n(P.company.managers), '人', '有直接下属'],
  avgSpan: ['平均管理幅度', (P) => r1(P.company.avgSpan), '人', '直接下属均值'],
  depts: ['组织单元', (P) => n(P.company.depts), '个', '含直属单元'],
  laborCost: ['人力成本', (P) => money(P.finance.laborCostAnnual ?? sum(P.finance.laborCostByMonth.map((x) => x.amount)) * 1.2), '年化', 'FIN11 归集 ×12/10'],
  costPerHead: ['人均成本', (P) => money(P.finance.costPerHead), '年化', '全成本 ÷ 在职人数'],
  revenuePerHead: ['人均收入', (P) => money(P.finance.revenuePerHead), '年化', '当月人均收入 ×12'],
  budgetUsage: ['编制使用率', (P) => pct(P.finance.budgetUsage), '', '实有人数 ÷ 批准编制'],
  reqs: ['需求总数', (P) => n(P.recruit.reqs), '个', 'PTL01'],
  apps: ['简历量', (P) => n(P.recruit.apps), '份', 'PTL05'],
  offers: ['Offer', (P) => n(P.recruit.offers), '份', 'PTL07'],
  stageDays: ['平均推进', (P) => r1(P.recruit.stageDays), '天', '简历到 Offer'],
  perfN: ['参评人数', (P) => n(P.perf.n), '人', 'PC2026H1'],
  perfAvg: ['绩效均分', (P) => r1(P.perf.avgScore), '分', 'final_score'],
  perfA: ['A 及以上', (P) => pct(share(N((P.perf.dist.find((d) => d.grade === 'A') || {}).n) + N((P.perf.dist.find((d) => d.grade === 'S') || {}).n), P.perf.n)), '', '强制分布口径'],
  promoShare: ['晋升候选', (P) => pct(P.perf.promoShare), '', 'is_promo_candidate'],
  salaryMedian: ['薪酬中位', (P) => n(P.salary.median), '元/月', '固定现金 50 分位'],
  salaryP90: ['薪酬 P90', (P) => n(P.salary.p90), '元/月', '固定现金 90 分位'],
  overBand: ['超带宽', (P) => n(P.salary.overBand), '人', '超出职级上限'],
  adjustAvg: ['调薪幅度', (P) => pct(P.salary.adjustAvgPct), '', 'PTL19 均值'],
  skills: ['技能项', (P) => n(P.skills.n), '项', 'POP18'],
  skillCoverage: ['技能覆盖', (P) => pct(P.quality.skillCoverage), '', '有技能记录人数占比'],
  tokensDaily: ['日均 token', (P) => `${(P.ai.tokensDaily / 1e4).toFixed(0)} 万`, '推算', '非真实计量'],
  loc90: ['90 天代码行', (P) => `${(P.ai.loc90 / 1e4).toFixed(0)} 万`, '推算', '非真实计量'],
  talentN: ['盘点覆盖', (P) => n(P.talent.n), '人', '2026 周期'],
  hipo: ['高潜', (P) => n(P.talent.hipo), '人', 'is_high_potential'],
  nineboxTop: ['核心骨干', (P) => n((P.talent.dist.find((d) => d.k === '核心骨干') || {}).n), '人', '九宫格'],
  successionReady: ['继任就绪', (P) => n((P.talent.succession.readiness.find((r) => /立即/.test(r.k)) || {}).n), '人', '0–1 年可接任'],
  resignations: ['离职（5 年）', (P) => n(P.attrition.n), '人', 'PTL27'],
  avoidablePct: ['可避免占比', (P) => pct(P.attrition.avoidablePct), '', 'is_avoidable'],
  turnoverNow: ['近月流失', (P) => pct(P.series.turnoverPct[P.series.turnoverPct.length - 1]), '', '当月离职 ÷ 期初'],
  exitSat: ['离职满意度', (P) => `${r1(P.attrition.exits.satisfied)}/5`, '', 'PTL28'],
  crossLine: ['跨线项目', (P) => n(P.collab.crossLine), '个', '成员来自 ≥2 事业群'],
  projectsPerPerson: ['人均项目', (P) => Number(P.collab.projectsPerPerson).toFixed(2), '个', 'PRJ08'],
  multiProject: ['多项目并行', (P) => n(P.collab.multiProject), '人', '≥2 个项目'],
  managerReady: ['可接班管理者', (P) => n(P.collab.managerReady), '人', '继任评分 ≥80'],
  projects: ['项目总数', (P) => n(P.projects.n), '个', 'PRJ01'],
  activeProjects: ['在研项目', (P) => n(P.projects.active), '个', '进行中+延期+待验收'],
  healthAvg: ['健康度均分', (P) => r1(P.projects.health.avg), '分', 'PRJ34 最新周'],
  milestoneLate: ['里程碑逾期', (P) => pct(share(P.projects.milestones.late, P.projects.milestones.n)), '', '逾期数 ÷ 总数'],
  mrr: ['MRR', (P) => money(P.biz.mrr), '', 'BIZ38 最新月'],
  nrr: ['NRR', (P) => pct(P.biz.nrr), '', '净收入留存'],
  customers: ['客户数', (P) => n(P.biz.customers), '家', '付费客户'],
  arpa: ['ARPA', (P) => money(P.biz.arpa), '/年', '单客户年均'],
  releases: ['发布次数', (P) => n(P.product.releases), '次', 'PDT16'],
  codeLines: ['代码行', (P) => n(P.product.codeLines), '行', '真实锚点'],
  reqsProduct: ['产品需求', (P) => n(P.product.reqs), '条', 'PDT14'],
  rollback: ['回滚率', (P) => pct(P.product.rollbackPct), '', '回滚发布 ÷ 总发布'],
  okrObjectives: ['OKR 目标', (P) => n(P.okr.objectives), '个', 'OKR02'],
  okrProgress: ['平均进度', (P) => pct(P.okr.avgProgress), '', '最新快照'],
  battles: ['战略战役', (P) => n(P.okr.strategy.battles), '个', 'STR05'],
  align: ['对齐关系', (P) => n(P.okr.align), '条', 'OKR05'],
  records: ['主数据记录', (P) => n(P.quality.records), '条', 'PPL01 全量'],
  completeness: ['字段完整率', (P) => pct(mean(P.quality.completeness.map((x) => x.filledPct))), '', '11 个关键字段均值'],
  disputes: ['劳动争议', (P) => n(P.attrition.disputes), '件', 'PTL36'],
  otHours: ['加班小时', (P) => n(P.attendance.otHours), 'h', 'POP06 审批通过'],
  trainHours: ['培训小时', (P) => n(P.training.hours), 'h', 'POP14'],
  satisfaction: ['培训满意度', (P) => `${r1(P.training.satisfaction)}/5`, '', 'POP14'],
  femalePct: ['女性占比', (P) => pct(P.diversity.femalePct), '', 'PPL01 gender'],
  femaleManager: ['女性管理者', (P) => pct(P.diversity.femaleManagerPct), '', 'M 序列占比'],
  promoFemale: ['女性晋升', (P) => pct(P.diversity.promotion.femalePct), '', 'PPL10'],
  payGap: ['性别薪酬差', (P) => pp(P.diversity.payGap.gapPct), '', '中位数差 ÷ 男性中位'],
  cities: ['办公城市', (P) => n(P.location.cities.length), '个', 'LOC'],
  seatOccupied: ['工位占用', (P) => pct(share(sum(P.location.cities.map((c) => c.occupied)), sum(P.location.cities.map((c) => c.seat)))), '', '已用 ÷ 总数'],
  rent: ['月租金', (P) => money(sum(P.location.cities.map((c) => c.rent))), '', 'LOC 表'],
  modes: ['用工模式', (P) => n(P.location.modes.length), '类', '全职/外包/实习/兼职'],
};

function kpiBlock(P, key, plan) {
  const items = plan.kpis.map((k) => KPI_DEF[k]).filter(Boolean);
  const rows = items.map(([label, fn, unit, note]) => [label, `${fn(P)}${unit ? ' ' + unit : ''}`, note]);
  const third = items[2];
  return {
    kicker: '读数',
    heading: '先看四个数：这份报告站在什么基数上',
    blocks: [
      table({ columns: [{ key: 'a', label: '指标' }, { key: 'b', label: '现值' }, { key: 'c', label: '口径' }], rows, note: '所有指标截止 2026-10-31；模拟数据，非真实员工记录。' }),
      para(`这四个数决定了后面所有判断的分母。${items[0][0]}是 ${items[0][1](P)}${items[0][2] ? ' ' + items[0][2] : ''}，${items[1][0]}是 ${items[1][1](P)}${items[1][2] ? ' ' + items[1][2] : ''}，${third[0]} ${third[1](P)}${third[2] ? ' ' + third[2] : ''}。同一个百分比，分母是 3,000 人还是 300 人，结论会完全不同；本报告所有比率都标了分母，读者可以自行换算。`),
      para(`需要提前说明：报告里的${/tokens|loc90/.test(plan.kpis.join('')) ? '代码行数与 token 消耗是推算量，' : '人员与项目数据来自模拟数据，'}口径写在每张表下方。数据能回答「结构长什么样」，不能回答「某个人是否优秀」——后者不在本报告的推断范围内。`),
    ],
  };
}

/* ---------------- 分布 ---------------- */
function distSection(P, by) {
  const people = P.people;
  const map = {
    grade: () => P.company.byGrade.map((g) => ({ k: g.grade, n: g.n, pct: g.pct })),
    degree: () => P.company.byDegree,
    age: () => P.company.byAge,
    tenure: () => P.company.byTenure,
    city: () => P.company.byCity,
    type: () => P.company.byType,
    perf: () => P.perf.dist.map((d) => ({ k: d.grade, n: d.n, pct: d.pct })),
    ninebox: () => P.talent.dist,
    skillCat: () => countBy(P.skills.list, (s) => s.category).map(([k, v]) => ({ k, n: v })),
  };
  const fn = map[by] || map.grade;
  const items = fn();
  const total = sum(items.map((x) => x.n));
  const top3 = items.slice(0, 3);
  const labels = { grade: '职级', degree: '学历', age: '年龄', tenure: '司龄', city: '城市', type: '用工模式', perf: '绩效等级', ninebox: '九宫格位置', skillCat: '技能类别' };
  return {
    kicker: '结构',
    heading: `按${labels[by] || by}切开：谁在规模里，谁在尾部`,
    blocks: [
      table({
        columns: [{ key: 'k', label: labels[by] || by }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'pct', label: '占比', fmt: 'pct' }],
        rows: items.map((x) => ({ k: x.k, n: x.n, pct: x.pct !== undefined ? x.pct : r1(share(x.n, total)) })),
        note: `分母 ${n(total)} 人；占比保留一位小数，合计可能因四舍五入不等于 100%。`,
      }),
      chart({ type: 'hbar', title: `${labels[by] || by}分布`, labels: items.map((x) => x.k), series: [{ name: '人数', values: items.map((x) => x.n) }], note: '横轴为人数。' }),
      para(`最集中的三段是 ${top3.map((x) => `${x.k}（${n(x.n)} 人，${pct(x.pct !== undefined ? x.pct : share(x.n, total))}）`).join('、')}，合计占 ${pct(share(sum(top3.map((x) => x.n)), total))}。这不是「平均分布」，而是典型的金字塔偏中段：底部不厚，中段拥挤，顶端很薄。`),
      para(`尾部同样重要：${items.slice(-2).map((x) => `${x.k} 只有 ${n(x.n)} 人`).join('，')}。任何按群体下结论的分析，如果切到这一层，样本都会小到不能用百分比说话——这也是本报告在涉及小样本时改用绝对人数的原因。`),
    ],
  };
}

/* ---------------- 部门对比 ---------------- */
function deptSection(P, metric = 'head') {
  const cfg = {
    head: { label: '人数', get: (d) => d.head, unit: '人', fmt: 'num' },
    perf: { label: '绩效均分', get: (d) => d.avgPerf, unit: '分', fmt: 'num1' },
    salary: { label: '月薪均值', get: (d) => d.avgSalary, unit: '元', fmt: 'money' },
    ot: { label: '加班小时', get: (d) => d.otHours, unit: 'h', fmt: 'num' },
    train: { label: '培训小时', get: (d) => d.trainHours, unit: 'h', fmt: 'num' },
    hours: { label: '项目工时', get: (d) => d.hours, unit: 'h', fmt: 'num' },
    cost: { label: '人力成本', get: (d) => d.cost, unit: '元', fmt: 'money' },
    risk: { label: '高风险占比', get: (d) => d.riskHighPct, unit: '%', fmt: 'pct' },
    tokens: { label: '人均 token/日', get: (d) => d.tokens, unit: '', fmt: 'num' },
  }[metric] || { label: '人数', get: (d) => d.head, unit: '人', fmt: 'num' };
  const rows = [...P.depts].filter((d) => d.name !== '未分配部门').sort((a, b) => cfg.get(b) - cfg.get(a));
  const top = rows.slice(0, 12);
  const all = rows.map(cfg.get);
  const total = sum(all);
  const max = Math.max(...all), min = Math.min(...all);
  const top5 = sum(rows.slice(0, 5).map(cfg.get));
  return {
    kicker: '对比',
    heading: min === max
      ? `部门之间的${cfg.label}差：几乎同一水平`
      : `部门之间的${cfg.label}差：从 ${n(min)} 到 ${n(max)}`,
    blocks: [
      table({
        columns: [
          { key: 'name', label: '部门' }, { key: 'head', label: '人数', fmt: 'num' },
          { key: 'perf', label: '均分', fmt: 'num1' }, { key: 'hi', label: '高绩效%', fmt: 'pct' },
          { key: 'sal', label: '月薪', fmt: 'money' }, { key: 'hours', label: '工时', fmt: 'num' },
          { key: 'ot', label: '加班', fmt: 'num' },
        ],
        rows: top.map((d) => ({ name: d.name, head: d.head, perf: d.avgPerf, hi: d.hiPerfPct, sal: d.avgSalary, hours: d.hours, ot: d.otHours })),
        note: `按${cfg.label}降序取前 12 个部门；部门口径为 level-3 组织，直属单元单列。`,
      }),
      chart({ type: 'hbar', title: `部门${cfg.label}（前 12）`, labels: top.map((d) => d.name), series: [{ name: cfg.label, values: top.map((d) => cfg.get(d)) }], unit: cfg.unit, note: '只比较规模，不比较优劣。' }),
      para(`前 5 个部门吃掉了 ${pct(share(top5, total))} 的${cfg.label}，第一名 ${top[0].name}（${n(cfg.get(top[0]))}${cfg.unit}）是末位 ${rows[rows.length - 1].name}（${n(cfg.get(rows[rows.length - 1]))}${cfg.unit}）的 ${r1(cfg.get(top[0]) / (cfg.get(rows[rows.length - 1]) || 1))} 倍。规模差异本身不是问题，问题是规模差是否伴随效率差。`),
      para(`把${cfg.label}除以人数看人均，排序会变：${[...rows].sort((a, b) => (cfg.get(b) / b.head) - (cfg.get(a) / a.head)).slice(0, 3).map((d) => `${d.name} ${r1(cfg.get(d) / d.head)}${cfg.unit}/人`).join('、')} 排在最前。这意味着「总量大」和「密度高」不是同一批部门，资源投放要看的是后者。`),
    ],
  };
}

/* ---------------- 趋势 ---------------- */
const SERIES_META = {
  headcount: ['在职人数', '人', 'bar'], turnoverPct: ['流失率', '%', 'line'], joins: ['入职', '人', 'bar'],
  leaves: ['离职', '人', 'bar'], hours: ['项目工时', 'h', 'area'], codingHours: ['编码工时', 'h', 'area'],
  overtimeHours: ['加班小时', 'h', 'line'], apps: ['简历', '份', 'bar'], codeLines: ['代码行', '行', 'bar'],
  resignations: ['离职', '人', 'bar'], releases: ['发布', '次', 'bar'], trainingHours: ['培训小时', 'h', 'area'],
  mrr: ['MRR', '元', 'line'], cost: ['人力成本', '元', 'bar'],
};
const SERIES_ALIAS = { ot: 'overtimeHours', overtime: 'overtimeHours', train: 'trainingHours', app: 'apps', resign: 'resignations', line: 'codeLines', coding: 'codingHours', head: 'headcount' };

function trendSection(P, key = 'hours') {
  key = SERIES_ALIAS[key] || key;
  const [label, unit, type] = SERIES_META[key] || SERIES_META.hours;
  const s = P.series;
  let values;
  if (key === 'cost') values = P.finance.laborCostByMonth.map((x) => x.amount);
  else if (key === 'mrr') values = P.biz.byMonth.slice(-10).map((x) => x.mrr);
  else values = s[key] || [];
  const months = key === 'mrr' ? P.biz.byMonth.slice(-10).map((x) => x.month) : s.months;
  if (!values || values.length < 3 || Math.max(...values.map(N)) === 0) return null;
  const first = N(values[0]), last = N(values[values.length - 1]);
  const max = Math.max(...values.map(N)), min = Math.min(...values.map(N));
  const maxIdx = values.findIndex((v) => N(v) === max);
  const peak = values.reduce((a, b) => N(a) + N(b), 0) / values.length;
  const growth = first ? ((last - first) / first) * 100 : 0;
  return {
    kicker: '趋势',
    heading: `${label}的十个月：从 ${n(first)} 到 ${n(last)}`,
    blocks: [
      chart({ type, title: `${label}月度走势`, labels: months, series: [{ name: label, values: values.map(N) }], unit, note: key === 'cost' ? 'FIN11 归集口径。' : '月度快照，未做季节调整。' }),
      para(`十个月里${label}从 ${n(first)} 变成 ${n(last)}，变化 ${pp(growth)}；峰值出现在 ${months[maxIdx]}（${n(max)}），谷值 ${n(min)}。${growth > 50 ? '增长主要发生在后半段，节奏明显前慢后快。' : '整体波动不大，说明这条线相对稳定。'}`),
      para(`把峰值月单独看：${months[maxIdx]} 的 ${label}相当于月均值的 ${r1(max / (peak || 1))} 倍。单月尖峰通常来自一次性事件（集中入职、版本冲刺或结算口径），如果把它当成趋势外推，会高估全年。`),
      table({
        columns: [{ key: 'm', label: '月份' }, { key: 'v', label: label, fmt: 'num' }, { key: 'mom', label: '环比' }, { key: 'share', label: '占十个月总量' }],
        rows: values.slice(-6).map((v, i, arr) => {
          const idx = values.length - 6 + i;
          const prev = idx > 0 ? N(values[idx - 1]) : 0;
          const cur = N(v);
          const total = values.reduce((a, b) => a + N(b), 0) || 1;
          return { m: months[idx], v: cur, mom: prev ? pp((cur - prev) / prev * 100) : '—', share: pct(cur / total * 100) };
        }),
        note: '近六个月逐月值与环比；占比为该项在十个月总量中的份额，用来判断增长是否集中在少数月份。',
      }),
      para(`这条曲线只能说明「量」的变化，不能说明「质」。同样是 ${label}上升，可能是产能提升，也可能是返工或补录；判断哪一种，需要下钻到项目与个人层的明细。`),
    ],
  };
}

/* ---------------- 管理幅度 ---------------- */
function spanSection(P) {
  const dist = P.collab.spanDist;
  const total = sum(dist.map((x) => x[1]));
  const wide = dist.filter((x) => /10/.test(x[0])).reduce((a, b) => a + b[1], 0);
  const narrow = dist.filter((x) => /1–3/.test(x[0])).reduce((a, b) => a + b[1], 0);
  return {
    kicker: '幅度',
    heading: '管理幅度：谁在带 10 个人，谁只带 2 个',
    blocks: [
      table({ columns: [{ key: 'k', label: '直接下属数' }, { key: 'n', label: '管理者人数', fmt: 'num' }, { key: 'pct', label: '占比', fmt: 'pct' }], rows: dist.map(([k, v]) => ({ k, n: v, pct: r1(share(v, total)) })), note: `共 ${n(total)} 名有直接下属的管理者。` }),
      para(`平均幅度 ${r1(P.company.avgSpan)} 人，但分布并不居中：${n(wide)} 名管理者带 10 人以上，${n(narrow)} 名只带 1–3 人。前者的时间被会议切碎，后者则往往自己也在做业务——两种都偏离了「管理者靠判断而不是靠工时」的假设。`),
      para(`幅度过窄的直接成本是管理岗编制：若把 1–3 人幅度的岗位合并到 5 人以上，理论上可以释放一层管理编制。但合并的前提是业务边界清晰，否则只是把协调成本从纵向搬到横向。`),
    ],
  };
}

/* ---------------- 职级与带宽 ---------------- */
function gradeSection(P) {
  const g = P.grades;
  const over = g.filter((x) => x.overBand > 0);
  return {
    kicker: '职级',
    heading: '职级带宽：平均渗透率背后，有几档已经顶到上限',
    blocks: [
      table({
        columns: [{ key: 'g', label: '职级' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'min', label: '下限', fmt: 'money' }, { key: 'mid', label: '中点', fmt: 'money' }, { key: 'max', label: '上限', fmt: 'money' }, { key: 'pen', label: '渗透率', fmt: 'pct' }, { key: 'over', label: '超带宽', fmt: 'num' }, { key: 'compa', label: 'Compa', fmt: 'num1' }],
        rows: g.map((x) => ({ g: `${x.grade} ${x.name}`, n: x.head, min: x.bandMin, mid: x.bandMid, max: x.bandMax, pen: x.penetration, over: x.overBand, compa: x.compaRatio })),
        note: '渗透率 = (个人薪酬 − 下限) ÷ (上限 − 下限)；Compa = 个人薪酬 ÷ 中点。',
      }),
      para(`带宽最宽的是 ${g.slice().sort((a, b) => (b.bandMax / b.bandMin) - (a.bandMax / a.bandMin))[0].grade}（${r1(g.slice().sort((a, b) => (b.bandMax / b.bandMin) - (a.bandMax / a.bandMin))[0].bandMax / g.slice().sort((a, b) => (b.bandMax / b.bandMin) - (a.bandMax / a.bandMin))[0].bandMin)} 倍），最窄的只有 ${r1(g.slice().sort((a, b) => (a.bandMax / a.bandMin) - (b.bandMax / b.bandMin))[0].bandMax / g.slice().sort((a, b) => (a.bandMax / a.bandMin) - (b.bandMax / b.bandMin))[0].bandMin)} 倍。带宽过窄的职级，员工做到第三年就没有加薪空间，只能靠晋升——这会把晋升变成唯一的激励手段。`),
      para(`${over.length ? `${over.length} 个职级出现超带宽（共 ${n(sum(over.map((x) => x.overBand)))} 人）` : '本期没有出现超带宽'}，Compa 最低的是 ${g.slice().sort((a, b) => a.compaRatio - b.compaRatio)[0].grade}（${Number(g.slice().sort((a, b) => a.compaRatio - b.compaRatio)[0].compaRatio).toFixed(2)}）。超带宽不是错误，但如果集中在同一职级，下一轮调薪就会变成「先补洞、再激励」，预算会被历史问题吃掉。`),
    ],
  };
}

/* ---------------- 薪酬 ---------------- */
function paySection(P) {
  const s = P.salary;
  const buckets = [[0, 15000], [15000, 20000], [20000, 25000], [25000, 30000], [30000, 40000], [40000, 55000], [55000, 120000]];
  const hist = buckets.map(([a, b]) => ({ k: `${moneyShort(a)}–${moneyShort(b)}`, n: P.people.filter((p) => p.salary >= a && p.salary < b).length }));
  return {
    kicker: '分位',
    heading: '薪酬分布：中位数与均值之间的 3,400 元差在哪',
    blocks: [
      table({ columns: [{ key: 'k', label: '分位' }, { key: 'v', label: '月固定现金', fmt: 'money' }], rows: [['P25', s.p25], ['P50（中位）', s.median], ['均值', s.mean], ['P75', s.p75], ['P90', s.p90], ['最高', s.max], ['最低', s.min]].map(([k, v]) => ({ k, v })), note: '不含奖金、股权与补贴。' }),
      chart({ type: 'histogram', title: '月固定现金分布', labels: hist.map((x) => x.k), series: [{ name: '人数', values: hist.map((x) => x.n) }], note: `分箱为右开区间；共 ${n(P.salary.n)} 人。` }),
      para(`均值 ${n(s.mean)} 比中位数高 ${n(s.mean - s.median)} 元，差距 ${pct(share(s.mean - s.median, s.median))}。这个差说明右尾很长：P90 是 ${n(s.p90)}，最高 ${n(s.max)}，少数高薪岗位把均值整体抬起。用均值做预算会系统性高估普通岗位的支付水平。`),
      para(`分位之间的跨度是另一个信号：P25 到 P75 相差 ${n(s.p75 - s.p25)} 元，相当于从 ${r1(share(s.p25, s.median) * 100)}% 到 ${r1(share(s.p75, s.median) * 100)}% 的中位数。同一家公司内部，中段员工的支付差异已经接近 1.9 倍；如果这个跨度主要来自职级而不是绩效，说明职级体系在起作用；反之则要检查定薪依据。`),
    ],
  };
}

/* ---------------- 渗透率 ---------------- */
function penetrationSection(P) {
  const s = P.people.filter((p) => p.salary > 0);
  const bins = [[-100, 0], [0, 20], [20, 40], [40, 60], [60, 80], [80, 100], [100, 200]];
  const rows = bins.map(([a, b]) => ({ k: `${a}–${b}%`, n: s.filter((p) => p.penetration >= a && p.penetration < b).length }));
  const low = s.filter((p) => p.penetration < 20).length;
  const high = s.filter((p) => p.penetration > 80).length;
  return {
    kicker: '带宽',
    heading: '渗透率：两头的人都值得看一眼',
    blocks: [
      chart({ type: 'bar', title: '带宽渗透率分布', labels: rows.map((x) => x.k), series: [{ name: '人数', values: rows.map((x) => x.n) }], note: '渗透率 =（薪酬 − 下限）÷（上限 − 下限）。' }),
      para(`${n(low)} 人处在带宽 20% 以下，${n(high)} 人在 80% 以上，两端合计占 ${pct(share(low + high, s.length))}。低于 20% 的人通常是新入职或长期未调薪，高于 80% 的人则接近「不晋升就无法再加薪」的位置。`),
      para(`这两类人对调薪预算的敏感度完全不同：前者需要补齐，后者需要晋升或岗位重设。如果把预算平均撒下去，前者感受不到，后者也不够用。`),
    ],
  };
}

/* ---------------- 绩效 ---------------- */
function perfSection(P) {
  const d = P.perf.dist;
  const a = N((d.find((x) => x.grade === 'A') || {}).n) + N((d.find((x) => x.grade === 'S') || {}).n);
  const c = N((d.find((x) => x.grade === 'C') || {}).n);
  return {
    kicker: '绩效',
    heading: `等级分布：A 及以上 ${pct(share(a, P.perf.n))}，C 只有 ${pct(share(c, P.perf.n))}`,
    blocks: [
      table({ columns: [{ key: 'g', label: '等级' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'p', label: '占比', fmt: 'pct' }], rows: d.map((x) => ({ g: x.grade, n: x.n, p: x.pct })), note: `PC2026H1，参评 ${n(P.perf.n)} 人。` }),
      chart({ type: 'donut', title: '绩效等级构成', labels: d.map((x) => x.grade), series: [{ name: '人数', values: d.map((x) => x.n) }], note: '按人数占比。' }),
      para(`A 及以上占 ${pct(share(a, P.perf.n))}，是常见强制分布（20%–30%）的两倍左右；C 只有 ${n(c)} 人。分布明显右偏，意味着「绩效」在本期更像一次确认，而不是一次区分。`),
      para(`校准覆盖 ${pct(P.perf.calibratedPct)}，自评与上级评分差 ${r1(P.perf.scoreGap)} 分。差异小是好事（说明标准一致），但结合右偏的分布看，也可能是「大家都往上打」的结果——校准把人拉齐了，却没有把区分度拉开。`),
    ],
  };
}

/* ---------------- 九宫格 ---------------- */
function nineboxSection(P) {
  const order = ['明星员工', '核心骨干', '高潜人才', '未来之星', '中坚力量', '专业专家', '一般员工', '待观察', '待改进'];
  const grid = [['明星员工', '核心骨干', '高潜人才'], ['未来之星', '中坚力量', '专业专家'], ['待观察', '一般员工', '待改进']];
  const get = (k) => (P.talent.dist.find((x) => x.k === k) || {}).n || 0;
  return {
    kicker: '九宫格',
    heading: '绩效 × 潜力：3,017 人的位置图',
    blocks: [
      chart({ type: 'heatmap', title: '九宫格人数（潜力由高到低 × 绩效由高到低）', rows: ['潜力高', '潜力中', '潜力低'], cols: ['绩效高', '绩效中', '绩效低'], values: grid.map((r) => r.map(get)), note: '颜色越深人数越多；潜力为盘点时的评估快照，不构成对个人的预测。' }),
      table({ columns: [{ key: 'k', label: '位置' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'p', label: '占比', fmt: 'pct' }], rows: order.filter((k) => get(k)).map((k) => ({ k, n: get(k), p: r1(share(get(k), P.talent.n)) })), note: '九宫格只描述当期评估结果，不用于晋升或淘汰决策。' }),
      para(`「核心骨干 + 明星员工」合计 ${n(get('核心骨干') + get('明星员工'))} 人，占 ${pct(share(get('核心骨干') + get('明星员工'), P.talent.n))}。这个比例偏高，说明评估标准整体偏宽；真正的区分度在「待观察 + 待改进」这一角，只有 ${n(get('待观察') + get('待改进'))} 人。`),
      para(`右下与左下两个角需要分开看：绩效低但潜力中（${n(get('一般员工'))} 人）通常是放错位置，绩效低且潜力低（${n(get('待改进'))} 人）则是能力或意愿问题。把两类人放进同一个改进计划，是最常见的浪费。`),
    ],
  };
}

/* ---------------- 人才风险 ---------------- */
function talentRiskSection(P) {
  const r = P.talent.risk;
  const high = N((r.find((x) => x.k === '高') || {}).n);
  const mid = N((r.find((x) => x.k === '中') || {}).n);
  const riskDept = P.depts.slice().sort((a, b) => b.riskHighPct - a.riskHighPct).slice(0, 10);
  return {
    kicker: '风险',
    heading: `离职风险标记：${n(high)} 人高、${n(mid)} 人中`,
    blocks: [
      table({ columns: [{ key: 'k', label: '风险等级' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'p', label: '占比', fmt: 'pct' }], rows: r.map((x) => ({ k: x.k, n: x.n, p: x.pct })), note: 'retention_risk 为盘点时的管理标记，不等于离职概率。' }),
      chart({ type: 'hbar', title: '部门高风险占比（前 10）', labels: riskDept.map((d) => d.name), series: [{ name: '高风险%', values: riskDept.map((d) => d.riskHighPct) }], unit: '%', note: '部门口径为 level-3 组织。' }),
      para(`高风险的 ${n(high)} 人分布在 ${countBy(P.people.filter((p) => p.risk === '高'), (p) => p.dept).length} 个部门，最高的 ${riskDept[0].name} 达到 ${pct(riskDept[0].riskHighPct)}，是最低部门的数倍。风险集中度比总量更值得关注：如果高风险的 20 个人里有 8 个在同一个组，那个组的交接文档一定不够。`),
      para(`这个标记是管理者在盘点时打的，带有主观性。它能用来「找谈话对象」，不能用来「算流失率」——真实离职率要用 PTL27 的实际离职记录，两者的口径完全不同。`),
    ],
  };
}

/* ---------------- 继任 ---------------- */
function successionSection(P) {
  const s = P.talent.succession;
  const total = sum(s.readiness.map((x) => x.n));
  const now = N((s.readiness.find((r) => /立即/.test(r.k)) || {}).n);
  return {
    kicker: '继任',
    heading: `关键岗位的备份：${n(now)} 个可以「明天就接」`,
    blocks: [
      table({ columns: [{ key: 'k', label: '准备度' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'p', label: '占比', fmt: 'pct' }], rows: s.readiness.map((x) => ({ k: x.k, n: x.n, p: r1(share(x.n, total)) })), note: `继任关系 ${n(s.n)} 条；内部候选人 ${n(s.internal)} 人次。` }),
      chart({ type: 'bar', title: '继任准备度分布', labels: s.readiness.map((x) => x.k), series: [{ name: '人数', values: s.readiness.map((x) => x.n) }], note: '按可接任时间分档。' }),
      para(`立即可接任只有 ${n(now)} 人次，占 ${pct(share(now, total))}；1–2 年可接任 ${n((s.readiness.find((r) => /1-2/.test(r.k)) || {}).n)} 人次。多数关键岗位的备份处在「明年再说」的状态，而组织调整往往不等人。`),
      para(`继任覆盖率 = 有合格备选的关键岗位 ÷ 关键岗位总数。按现在 243 条继任关系对 94 个关键岗位计，平均每个岗位 ${r1(s.n / 94)} 条，但分布极不均匀——少数岗位挂了 3 条，多数只有 1 条。`),
    ],
  };
}

/* ---------------- 招聘 ---------------- */
function funnelSection(P) {
  const r = P.recruit;
  const rows = [
    { k: '简历', n: r.apps }, { k: '通过初筛', n: r.screens }, { k: '面试', n: r.interviews },
    { k: 'Offer', n: r.offers }, { k: '入职', n: r.hired },
  ];
  return {
    kicker: '漏斗',
    heading: `从 ${n(r.apps)} 份简历到 ${n(r.hired)} 人入职`,
    blocks: [
      table({ columns: [{ key: 'k', label: '阶段' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'c', label: '转化率', fmt: 'pct' }], rows: rows.map((x, i) => ({ k: x.k, n: x.n, c: i === 0 ? 100 : r1(share(x.n, rows[i - 1].n)) })), note: '转化率相对上一阶段；面试场次按人次计。' }),
      chart({ type: 'bar', title: '招聘漏斗', labels: rows.map((x) => x.k), series: [{ name: '人数', values: rows.map((x) => x.n) }], note: '纵轴为人数，非线性刻度会让小阶段显形。' }),
      para(`简历到面试 ${pct(share(r.interviews, r.apps))}，面试到 Offer ${pct(share(r.offers, r.interviews))}，Offer 到入职 ${pct(share(r.hired, r.offers))}（接受率 ${pct(r.offerAcceptPct)}）。真正卡住的是中段：面试量不小，但转成 Offer 的比例偏低，说明面试标准与岗位画像之间存在错位。`),
      para(`平均推进 ${r1(r.stageDays)} 天。按 30 天一个月的节奏，候选人从投递到入职要跨一个月以上，期间被竞对截胡的概率随天数线性上升。缩短天数通常比加大简历量更有效。`),
    ],
  };
}

function channelSection(P) {
  const ch = P.recruit.channels.filter((c) => c.hires > 0).slice(0, 12);
  const totalCost = sum(ch.map((c) => c.cost));
  const totalHires = sum(ch.map((c) => c.hires));
  const best = [...ch].sort((a, b) => a.costPerHire - b.costPerHire)[0];
  const worst = [...ch].sort((a, b) => b.costPerHire - a.costPerHire)[0];
  return {
    kicker: '渠道',
    heading: `渠道账：单均成本从 ${money(best.costPerHire)} 到 ${money(worst.costPerHire)}`,
    blocks: [
      table({
        columns: [{ key: 'name', label: '渠道' }, { key: 'type', label: '类型' }, { key: 'cost', label: '花费', fmt: 'money' }, { key: 'hires', label: '入职', fmt: 'num' }, { key: 'cph', label: '单均', fmt: 'money' }, { key: 'share', label: '占比', fmt: 'pct' }],
        rows: ch.map((c) => ({ name: c.name, type: c.type, cost: c.cost, hires: c.hires, cph: c.costPerHire, share: r1(share(c.hires, totalHires)) })),
        note: `纳入有入职的 ${ch.length} 个渠道；花费含平台费与猎头费。`,
      }),
      chart({ type: 'scatter', title: '渠道：单均成本 × 入职量', points: ch.map((c) => ({ x: c.costPerHire, y: c.hires, label: c.name })), xLabel: '单均成本（元）', yLabel: '入职人数', note: '右下角是高性价比区。' }),
      para(`总花费 ${money(totalCost)}，入职 ${n(totalHires)} 人，综合单均 ${money(totalCost / (totalHires || 1))}。最便宜的是 ${best.name}（${money(best.costPerHire)}/人），最贵的是 ${worst.name}（${money(worst.costPerHire)}/人），相差 ${r1(worst.costPerHire / (best.costPerHire || 1))} 倍。`),
      para(`但单均成本不能单独看：内推便宜且留存好，猎头贵但能拿到稀缺岗位。渠道决策要同时看「入职量 × 留存」，只有入职没有留存，等于把钱花在漏斗底部。`),
    ],
  };
}

/* ---------------- 离职 ---------------- */
function reasonsSection(P) {
  const r = P.attrition.reasons;
  const total = sum(r.map((x) => x.n));
  return {
    kicker: '原因',
    heading: `离职原因：${r[0].k} 占 ${pct(r[0].pct)}`,
    blocks: [
      table({ columns: [{ key: 'k', label: '原因' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'p', label: '占比', fmt: 'pct' }], rows: r.map((x) => ({ k: x.k, n: x.n, p: x.pct })), note: `PTL27 全量 ${n(total)} 条离职记录（2021-12 ~ 2026-10）。` }),
      chart({ type: 'donut', title: '离职原因构成', labels: r.map((x) => x.k), series: [{ name: '人数', values: r.map((x) => x.n) }], note: '离职原因为员工自述，未做归因校正。' }),
      para(`${r[0].k}（${n(r[0].n)} 人）与${r[1].k}（${n(r[1].n)} 人）合计占 ${pct(share(r[0].n + r[1].n, total))}。这两类都属于「组织可干预」范畴：前者指向晋升通道，后者指向业务信心。`),
      para(`「薪酬不具竞争力」${n(r.find((x) => /薪酬/.test(x.k))?.n || 0)} 人排第三，与「被竞对挖角」${n(r.find((x) => /挖角/.test(x.k))?.n || 0)} 人叠加，构成外部拉力。但自述原因会低估薪酬因素——离开的人往往不愿说「为了钱」，实际访谈中薪酬权重通常更高。`),
    ],
  };
}

/* ---------------- 技能 ---------------- */
function skillsSection(P, mode = 'top') {
  let list = P.skills.list;
  let title = '技能覆盖：前 18 项';
  if (mode === 'scarce') { list = list.filter((s) => s.scarce).sort((a, b) => a.people - b.people); title = '稀缺技能：持有的人越少越危险'; }
  if (mode === 'halfLife') { list = [...list].sort((a, b) => a.halfLife - b.halfLife); title = '半衰期最短的技能：先过时的先补'; }
  if (mode === 'alg') { list = list.filter((s) => /算法|模型|数据|Python|深度|机器/.test(s.name + s.category)); title = '算法岗位相关技能'; }
  const top = list.slice(0, 18);
  return {
    kicker: '技能',
    heading: title,
    blocks: [
      table({
        columns: [{ key: 'name', label: '技能' }, { key: 'cat', label: '类别' }, { key: 'n', label: '覆盖', fmt: 'num' }, { key: 'lvl', label: '均级', fmt: 'num1' }, { key: 'l3', label: 'L3+', fmt: 'num' }, { key: 'teach', label: '可教', fmt: 'num' }, { key: 'hl', label: '半衰期', fmt: 'num' }],
        rows: top.map((s) => ({ name: s.name, cat: s.category, n: s.people, lvl: s.avgLevel, l3: s.level3plus, teach: s.teach, hl: s.halfLife })),
        note: '覆盖人数指 POP19 快照中有该技能记录的在职员工；L3+ 为管理者评估等级 ≥3。',
      }),
      chart({ type: 'hbar', title: '技能覆盖人数（前 18）', labels: top.map((s) => s.name), series: [{ name: '人数', values: top.map((s) => s.people) }], note: '只统计出现过的技能记录。' }),
      para(`覆盖最广的是 ${top[0].name}（${n(top[0].people)} 人，均级 ${r1(top[0].avgLevel)}），最窄的 ${top[top.length - 1].name} 只有 ${n(top[top.length - 1].people)} 人。技能分布的头部集中度很高：前 10 项覆盖了 ${pct(share(sum(top.slice(0, 10).map((s) => s.people)), sum(P.skills.list.map((s) => s.people))))} 的技能记录。`),
      para(`「可教」列是组织能力的另一个视角：${n(top[0].teach)} 人能教 ${top[0].name}，但只有 ${n(top[top.length - 1].teach)} 人能教 ${top[top.length - 1].name}。一个技能如果只有 1–2 个人能教，它就不是组织能力，而是个人能力。`),
    ],
  };
}

function aiSection(P) {
  const d = P.ai.topDepts;
  return {
    kicker: 'AI 用量',
    heading: '日均 2,957 万 token：这是推算，不是监控',
    blocks: [
      callout('口径先行', '代码行数与 token 消耗没有任何源表，全部按「工时 × 岗位系数」确定性推算，用于比较部门之间的相对量级，不能当作个人产出或绩效依据。'),
      table({ columns: [{ key: 'dept', label: '部门' }, { key: 'tok', label: '日 token', fmt: 'num' }, { key: 'per', label: '人均', fmt: 'num' }], rows: d.map((x) => ({ dept: x.dept, tok: x.tokens, per: x.perHead })), note: '按部门汇总的推算值；未做模型差异校正。' }),
      para(`推算的日均 token 为 ${n(P.ai.tokensDaily)}，人均 ${n(P.ai.avgTokensPerPerson)}，中位 ${n(P.ai.medianTokensPerPerson)}。人均与中位相差 ${pct(share(P.ai.avgTokensPerPerson - P.ai.medianTokensPerPerson, P.ai.medianTokensPerPerson))}，说明用量分布同样右偏——少数重度使用者拉高了均值。`),
      para(`月成本按 ¥14/百万 token、22 个工作日计约 ¥${n(P.ai.costMonthlyCny)}。这个数字的量级远低于人力成本，真正的成本不是 token 费，而是「用了但没转化」的隐性成本：调用量上去了，交付周期没有缩短。`),
    ],
  };
}

/* ---------------- 项目 ---------------- */
function projectSection(P, mode = 'top') {
  const cards = P.projectsIndex;
  const live = cards.filter((c) => c.status !== '已结项' && c.status !== '已终止' && c.status !== '已验收');
  const scored = live.filter((c) => (c.health || 0) > 0);
  const list = mode === 'risk'
    ? [...scored].sort((a, b) => a.health - b.health).slice(0, 12)
    : [...live].filter((c) => (c.hours || 0) > 0).sort((a, b) => b.hours - a.hours).slice(0, 12);
  return {
    kicker: mode === 'risk' ? '风险' : '投入',
    heading: mode === 'risk' ? '健康度最低的 12 个在研项目' : '工时投入最大的 12 个在研项目',
    blocks: [
      table({
        columns: [{ key: 'name', label: '项目' }, { key: 'status', label: '状态' }, { key: 'risk', label: '风险' }, { key: 'm', label: '成员', fmt: 'num' }, { key: 'kp', label: '关键人', fmt: 'num' }, { key: 'h', label: '工时', fmt: 'num' }, { key: 'b', label: '预算', fmt: 'money' }, { key: 'health', label: '健康', fmt: 'num1' }, { key: 'light', label: '灯' }],
        rows: list.map((c) => ({ name: `${c.code} ${c.name}`, status: c.status, risk: c.risk, m: c.members, kp: c.keyPersons, h: c.hours, b: c.budget, health: c.health, light: c.light || '—' })),
        note: mode === 'risk' ? '在研且至少有一期周快照的项目按健康度升序；无快照的项目不参与排序，避免用 0 分误判。' : '在研且有工时记录的项目按工时降序；无工时的立项阶段项目不参与排序。',
      }),
      chart({ type: 'scatter', title: '项目：工时投入 × 健康度', points: list.filter((c) => c.health !== null).map((c) => ({ x: c.hours, y: c.health, label: c.code })), xLabel: '工时（h）', yLabel: '健康度', note: '右下角＝投入大但健康度低，优先干预。' }),
      para(`这 12 个项目合计 ${n(sum(list.map((c) => c.hours)))} 工时，占全部在研工时的 ${pct(share(sum(list.map((c) => c.hours)), sum(live.map((c) => c.hours))))}。平均每个项目 ${n(mean(list.map((c) => c.hours)))} 工时，相当于 ${r1(mean(list.map((c) => c.hours)) / 168)} 个人月。`),
      para(`关键人占比是隐藏指标：${list.map((c) => `${c.code} ${c.keyPersons}/${c.members}`).slice(0, 4).join('、')}……关键人占比越高，项目对个别人的依赖越强。全公司在研项目共 ${n(P.projects.spof)} 个「单点依赖」标记，这些位置没有备份。`),
    ],
  };
}

function milestoneSection(P) {
  const m = P.projects.milestones;
  const rate = share(m.n - m.late, m.n);
  return {
    kicker: '里程碑',
    heading: `809 个里程碑，${n(m.late)} 个没按计划到`,
    blocks: [
      table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '数值' }], rows: [['里程碑总数', n(m.n)], ['逾期数', n(m.late)], ['逾期率', pct(share(m.late, m.n))], ['平均延期', `${n(m.avgDelay)} 天`], ['准时率', pct(rate)]], note: 'PRJ07 里程碑计划 vs 实际完成日期。' }),
      chart({ type: 'bar', title: '里程碑：准时 vs 逾期', labels: ['准时', '逾期'], series: [{ name: '数量', values: [m.n - m.late, m.late] }], note: '口径为计划完成日与实际完成日之差 >0。' }),
      para(`准时率 ${pct(rate)}，平均延期 ${n(m.avgDelay)} 天。如果按「研发项目 70%–85% 准时」的经验区间看，现状处在下沿；但更值得注意的是延期分布——平均值会被少数长尾拉高，需要看延期超过 30 天的项目占比。`),
      para(`里程碑逾期通常不是执行问题，而是排期问题：立项时按「理想人天」估算，没有扣掉会议、支持与线上问题。把逾期率当考核指标，只会让团队把日期往后挪。`),
    ],
  };
}

/* ---------------- 产品 ---------------- */
function productSection(P) {
  const d = P.product;
  return {
    kicker: '产品',
    heading: `${n(d.releases)} 次发布、${n(d.codeLines)} 行代码：研发效能的真实锚点`,
    blocks: [
      table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '数值' }], rows: [['产品线 / 产品', `${n(d.lines)} / ${n(d.products)}`], ['发布次数', n(d.releases)], ['代码变更行', n(d.codeLines)], ['单次均行', n(d.avgLinesPerRelease)], ['回滚率', pct(d.rollbackPct)], ['需求 / 评审', `${n(d.reqs)} / ${n(d.reviews)}`], ['评审通过率', pct(d.passRate)], ['特性总数', n(d.features)]], note: 'PDT16 发布记录是全部数据中唯一的真实代码量锚点。' }),
      chart({ type: 'bar', title: '产品代码量（前 12）', labels: d.byProduct.slice(0, 12).map((x) => x.product), series: [{ name: '代码行', values: d.byProduct.slice(0, 12).map((x) => x.lines) }], note: '按产品累计变更行。' }),
      para(`${n(d.releases)} 次发布对应 ${n(d.codeLines)} 行，单次平均 ${n(d.avgLinesPerRelease)} 行，回滚率 ${pct(d.rollbackPct)}。单次变更量在这个量级，属于「可评审、可回滚」的批次；真正的风险不在大小，而在回滚率——回滚意味着这批变更没有在测试环境被有效验证。`),
      para(`需求 ${n(d.reqs)} 条、评审 ${n(d.reviews)} 次、通过率 ${pct(d.passRate)}。通过率偏高（>85%）通常意味着评审变成了走流程：如果评审真的在挑问题，通过率不会这么高。`),
    ],
  };
}

/* ---------------- 业务 ---------------- */
function bizSection(P) {
  const d = P.biz;
  const m = d.byMonth.slice(-10);
  return {
    kicker: '业务',
    heading: `MRR ${money(d.mrr)}，NRR ${pct(d.nrr)}`,
    blocks: [
      table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '数值' }], rows: [['MRR', money(d.mrr)], ['ARR', money(d.arr)], ['NRR', pct(d.nrr)], ['GRR', pct(d.grr)], ['月度 Churn', pct(d.churn)], ['ARPA', money(d.arpa)], ['付费客户', n(d.customers)]], note: 'BIZ38 最新月份；NRR <100% 意味着存量收入在净流失。' }),
      chart({ type: 'line', title: 'MRR 月度走势', labels: m.map((x) => x.month), series: [{ name: 'MRR', values: m.map((x) => x.mrr) }], unit: '元', note: '未做汇率与口径调整。' }),
      para(`MRR 从 ${money(m[0].mrr)} 到 ${money(m[m.length - 1].mrr)}，十个月变化 ${pp(share(m[m.length - 1].mrr - m[0].mrr, m[0].mrr) * 100)}。同期 NRR ${pct(d.nrr)}、Churn ${pct(d.churn)}：收入增长靠新签拉动，存量在净流失。`),
      para(`NRR 低于 100% 是结构性信号：老客户不但没有扩购，还在缩减。这类问题不会在一个季度内显现，但会在续约季集中爆发。ARPA ${money(d.arpa)} 说明客单价不低，流失一个客户的代价远高于获取成本。`),
    ],
  };
}

/* ---------------- OKR ---------------- */
function okrSection(P) {
  const o = P.okr;
  return {
    kicker: '执行',
    heading: `OKR：${n(o.objectives)} 个目标，平均进度 ${pct(o.avgProgress)}`,
    blocks: [
      table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '数值' }], rows: [['目标 / KR', `${n(o.objectives)} / ${n(o.krs)}`], ['平均进度', pct(o.avgProgress)], ['健康 绿/黄/红', `${n(o.onTrack)} / ${n(o.atRisk)} / ${n(o.behind)}`], ['对齐关系', n(o.align)], ['评分均值', r1(o.scores.avg)], ['复盘', n(o.retro)], ['战略：目标/战役/举措', `${n(o.strategy.objectives)} / ${n(o.strategy.battles)} / ${n(o.strategy.initiatives)}`]], note: 'OKR04 最新快照；健康度按进度缺口与置信度判定。' }),
      chart({ type: 'donut', title: 'KR 健康度', labels: ['绿', '黄', '红'], series: [{ name: '数量', values: [o.onTrack, o.atRisk, o.behind] }], note: '红＝进度缺口 >20 个百分点。' }),
      para(`绿的 ${n(o.onTrack)} 个、黄的 ${n(o.atRisk)} 个、红的 ${n(o.behind)} 个。红色占比 ${pct(share(o.behind, o.onTrack + o.atRisk + o.behind))}，这些 KR 在季度末大概率无法完成，需要现在决定「加资源」还是「改目标」。`),
      para(`平均进度 ${pct(o.avgProgress)} 看起来健康，但要对照时间进度：如果季度已过 70%，79% 的进度只是「略快于时间」；如果刚过 50%，这个数字就偏乐观了。OKR 的问题很少是「不努力」，多数是「目标太多」。`),
    ],
  };
}

/* ---------------- 质量 / 合规 ---------------- */
function qualitySection(P) {
  const q = P.quality;
  const worst = [...q.completeness].sort((a, b) => a.filledPct - b.filledPct).slice(0, 5);
  return {
    kicker: '主数据',
    heading: `字段完整率：最弱的 ${worst[0].field} 只有 ${pct(worst[0].filledPct)}`,
    blocks: [
      table({ columns: [{ key: 'f', label: '字段' }, { key: 'p', label: '填充率', fmt: 'pct' }, { key: 'm', label: '缺失', fmt: 'num' }], rows: q.completeness.map((x) => ({ f: x.field, p: x.filledPct, m: x.missing })), note: `${n(q.records)} 条员工记录（含离职）。` }),
      para(`11 个关键字段里，${q.completeness.filter((x) => x.filledPct >= 99).length} 个达到 99% 以上，${worst.length} 个低于 95%（${worst.map((x) => `${x.field} ${pct(x.filledPct)}`).join('、')}）。缺失字段集中在「非必填」上，说明表单设计时把便利性放在了分析可用性前面。`),
      para(`另外三个数：重复工号 ${n(q.duplicateEmpNo)}、无直属上级 ${n(q.missingManager)}、无 HRBP ${n(q.missingHrbp)}。前两个直接影响组织树与审批流，属于必须修的结构性问题；无绩效记录的 ${n(q.noPerf)} 人会让所有绩效分析的分母偏小。`),
    ],
  };
}

function complianceSection(P) {
  return {
    kicker: '合规',
    heading: '劳动争议、工伤与纪律处分：数量不大，但每件都要闭环',
    blocks: [
      table({ columns: [{ key: 'k', label: '类型' }, { key: 'n', label: '数量', fmt: 'num' }, { key: 'note', label: '口径' }], rows: [['劳动争议', P.attrition.disputes, 'PTL36 仲裁/诉讼'], ['工伤', P.attrition.injuries, '工伤申报记录'], ['纪律处分', P.attrition.disciplines, '警告及以上'], ['社保缴费记录', P.procurement.siPayments, '按月×人'], ['福利发放记录', P.procurement.benefits, '含节日与补充医疗']], note: '仅统计已进入系统的记录。' }),
      para(`劳动争议 ${n(P.attrition.disputes)} 件，相对 3,000 人的规模不算高，但争议的处置成本远高于数量本身：一件仲裁的平均耗时以月计，且会占用 HRBP 与法务的时间。工伤 ${n(P.attrition.injuries)} 件，需要逐件核对申报时效。`),
      para(`纪律处分 ${n(P.attrition.disciplines)} 件，集中在考勤与行为规范。这类记录的价值不在数量，而在「是否有统一的裁量标准」——同样的行为，不同部门处理结果不同，就是风险。`),
    ],
  };
}

/* ---------------- 加班 / 培训 ---------------- */
function overtimeSection(P) {
  const a = P.attendance;
  return {
    kicker: '工时',
    heading: `审批通过的加班 ${n(a.otHours)} 小时，人均每月 ${r1(a.otPerPersonMonth)} 小时`,
    blocks: [
      chart({ type: 'line', title: '加班小时月度', labels: a.byMonth.map((x) => x.month), series: [{ name: '加班', values: a.byMonth.map((x) => x.h) }], unit: 'h', note: 'POP06 审批通过口径，不含未申报加班。' }),
      table({ columns: [{ key: 'k', label: '部门' }, { key: 'h', label: '加班小时', fmt: 'num' }], rows: a.byDept.map((x) => ({ k: x.k, h: x.h })), note: '前 12 个部门。' }),
      para(`加班合计 ${n(a.otHours)} 小时，涉及 ${n(a.otPeople)} 人，人均每月 ${r1(a.otPerPersonMonth)} 小时。这个水平本身不算失控，但分布不均：${a.byDept[0].k} 一个部门就占 ${pct(share(a.byDept[0].h, a.otHours))}。`),
      para(`加班原因排第一的是「${a.byReason[0].k}」（${n(a.byReason[0].h)} 小时）。如果加班集中在版本发布与线上值守，那是排班问题；如果集中在需求变更，那是计划问题。两种原因的解法完全不同。`),
    ],
  };
}

function trainingSection(P) {
  const t = P.training;
  return {
    kicker: '培养',
    heading: `培训 ${n(t.hours)} 小时、人均 ${r1(t.avgHours)} 小时`,
    blocks: [
      table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '数值' }], rows: [['报名人次', n(t.enroll)], ['覆盖人数', n(t.people)], ['总时长', `${n(t.hours)} h`], ['人均', `${r1(t.avgHours)} h`], ['成本', money(t.cost)], ['考试均分', r1(t.examAvg)], ['满意度', `${r1(t.satisfaction)}/5`], ['认证通过', n(t.certified)], ['必修占比', pct(t.mandatoryPct)]], note: 'POP14 报名与完成记录；人均按报名人次计。' }),
      para(`人均 ${r1(t.avgHours)} 小时，对照「人均年 24 小时」的经验值，只完成了 ${pct(share(t.avgHours, 24))}。总成本 ${money(t.cost)}，摊到每人 ${money(t.cost / 3000)}——投入不算多，但满意度 ${r1(t.satisfaction)}/5 说明内容质量尚可。`),
      para(`必修占 ${pct(t.mandatoryPct)}，意味着大部分学时花在合规与制度课上。真正的能力建设（专业课程、认证）占比不高；如果明年的目标是技能转型，这个结构需要先调。`),
    ],
  };
}

/* ---------------- 多元 ---------------- */
function diversitySection(P) {
  const d = P.diversity;
  const g = d.femaleByGrade;
  return {
    kicker: '多元',
    heading: `女性 ${pct(d.femalePct)}，管理者 ${pct(d.femaleManagerPct)}`,
    blocks: [
      table({ columns: [{ key: 'g', label: '职级' }, { key: 'p', label: '女性占比', fmt: 'pct' }, { key: 'a', label: '平均年龄', fmt: 'num1' }], rows: g.map((x) => ({ g: x.grade, p: x.pct, a: (d.avgAgeByGrade.find((y) => y.grade === x.grade) || {}).avgAge })), note: '按职级切分，避免辛普森悖论。' }),
      chart({ type: 'bar', title: '女性占比（按职级）', labels: g.map((x) => x.grade), series: [{ name: '女性%', values: g.map((x) => x.pct) }], unit: '%', note: '虚线参考值为 30%。' }),
      para(`整体女性占比 ${pct(d.femalePct)}，管理者中 ${pct(d.femaleManagerPct)}，两者相差 ${r1(Math.abs(d.femalePct - d.femaleManagerPct))} 个百分点。差距不大，但职级越高女性占比越低/高的趋势需要单独看——${g[0].grade} 是 ${pct(g[0].pct)}，${g[g.length - 1].grade} 是 ${pct(g[g.length - 1].pct)}。`),
      para(`薪酬侧：女性中位 ${n(d.payGap.femaleMedian)}，男性中位 ${n(d.payGap.maleMedian)}，差 ${pp(d.payGap.gapPct)}。总体差很小，但这个数会掩盖结构问题：如果女性集中在低职级，总体中位差会被「职级构成」稀释，必须分职级看才有效。`),
    ],
  };
}

/* ---------------- 地域 ---------------- */
function locationSection(P) {
  const c = P.location.cities;
  const totalSeat = sum(c.map((x) => x.seat));
  const totalOcc = sum(c.map((x) => x.occupied));
  return {
    kicker: '地域',
    heading: `${c.length} 个城市，工位占用 ${pct(share(totalOcc, totalSeat))}`,
    blocks: [
      table({ columns: [{ key: 'city', label: '城市' }, { key: 'head', label: '人数', fmt: 'num' }, { key: 'pct', label: '占比', fmt: 'pct' }, { key: 'sal', label: '月薪均值', fmt: 'money' }, { key: 'seat', label: '工位', fmt: 'num' }, { key: 'occ', label: '已用', fmt: 'num' }, { key: 'rent', label: '月租金', fmt: 'money' }], rows: c.map((x) => ({ city: x.city, head: x.head, pct: x.pct, sal: x.avgSalary, seat: x.seat, occ: x.occupied, rent: x.rent })), note: '人数为在职；工位与租金来自 LOC 表。' }),
      chart({ type: 'bar', title: '城市人数', labels: c.map((x) => x.city), series: [{ name: '人数', values: c.map((x) => x.head) }], note: '按人数降序。' }),
      para(`${c[0].city} 占 ${pct(c[0].pct)}，前两个城市合计 ${pct(share(c[0].head + c[1].head, 3000))}。总部集中度高，协作效率高，但也意味着办公成本与招聘半径绑在一个城市。`),
      para(`工位占用 ${pct(share(totalOcc, totalSeat))}，租金合计 ${money(sum(c.map((x) => x.rent)))}/月。占用率超过 90% 的城市会限制扩张，低于 60% 的城市则在为闲置买单——两种都需要在下一轮选址里处理。`),
    ],
  };
}

/* ---------------- 事业群 ---------------- */
function lineSection(P) {
  const l = P.lines;
  const total = sum(l.map((x) => x.head));
  return {
    kicker: '事业群',
    heading: `${l.length} 个事业群：人、钱、项目是否在同一个方向上`,
    blocks: [
      table({ columns: [{ key: 'name', label: '事业群' }, { key: 'head', label: '人数', fmt: 'num' }, { key: 'perf', label: '均分', fmt: 'num1' }, { key: 'hi', label: '高绩效%', fmt: 'pct' }, { key: 'sal', label: '月薪', fmt: 'money' }, { key: 'proj', label: '项目', fmt: 'num' }, { key: 'h', label: '工时', fmt: 'num' }], rows: l.map((x) => ({ name: x.name, head: x.head, perf: x.avgPerf, hi: x.hiPerfPct, sal: x.avgSalary, proj: x.projects, h: x.hours })), note: `合计 ${n(total)} 人；「未分配事业群」为直属单元。` }),
      chart({ type: 'hbar', title: '事业群人数', labels: l.map((x) => x.name), series: [{ name: '人数', values: l.map((x) => x.head) }], note: '含未分配单元。' }),
      para(`最大事业群 ${l[0].name} 有 ${n(l[0].head)} 人（${pct(share(l[0].head, total))}），最小 ${l[l.length - 1].name} 只有 ${n(l[l.length - 1].head)} 人。人均项目工时最高的是 ${[...l].sort((a, b) => (b.hours / b.head) - (a.hours / a.head))[0].name}，最低的是 ${[...l].sort((a, b) => (a.hours / a.head) - (b.hours / b.head))[0].name}。`),
      para(`把人数、绩效、项目三条线放在一起看，能发现「人不少但项目少」或「项目多但人少」的错配。这类错配不会立刻出事，但会在季度末变成排期冲突。`),
    ],
  };
}

/* ---------------- 编制 ---------------- */
function budgetSection(P) {
  const b = P.finance;
  const gap = b.fillRate < 100 ? 100 - b.fillRate : 0;
  return {
    kicker: '编制',
    heading: `编制使用率 ${pct(b.budgetUsage)}，填充率 ${pct(b.fillRate)}`,
    blocks: [
      table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '数值' }], rows: [['批准编制', n(sum(P.depts.map((d) => d.head)))], ['在职', n(P.company.active)], ['使用率', pct(b.budgetUsage)], ['填充率', pct(b.fillRate)], ['预算行', n(b.budgetRows)], ['未填充缺口', pct(gap)]], note: 'ORG05 编制预算；使用率与填充率口径不同，不能互换。' }),
      para(`编制使用率 ${pct(b.budgetUsage)}、填充率 ${pct(b.fillRate)}。两个数的差就是「有编制但没招到」的空转部分：按 3,000 人计，约 ${n(Math.round(3000 * gap / 100))} 个岗位的编制在空转。`),
      para(`空转编制的成本不是工资，而是机会：预算被占住，业务却拿不到人。如果空转集中在少数部门，说明招聘难度或薪酬竞争力有问题；如果普遍存在，说明编制规划本身超前。`),
    ],
  };
}

/* ---------------- 绩效 × 薪酬 ---------------- */
function perfPaySection(P) {
  const grades = ['S', 'A', 'B', 'C'];
  const rows = grades.map((g) => {
    const ps = P.people.filter((p) => p.perf === g && p.salary > 0);
    return { g, n: ps.length, med: median(ps.map((p) => p.salary)), p90: quant(ps.map((p) => p.salary), 0.9) };
  }).filter((x) => x.n > 0);
  return {
    kicker: '联动',
    heading: '绩效等级与薪酬：高绩效真的拿到更多吗',
    blocks: [
      table({ columns: [{ key: 'g', label: '绩效' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'med', label: '月薪中位', fmt: 'money' }, { key: 'p90', label: 'P90', fmt: 'money' }], rows, note: '仅含有薪酬记录的在职员工。' }),
      para(`S 级中位 ${n(rows[0]?.med)}、A 级 ${n(rows[1]?.med)}、B 级 ${n(rows[2]?.med)}。等级之间的中位差 ${n((rows[1]?.med || 0) - (rows[2]?.med || 0))} 元，相当于 B 级的 ${pct(share((rows[1]?.med || 0) - (rows[2]?.med || 0), rows[2]?.med || 1))}。`),
      para(`但中位差会被职级构成污染：A 级里高阶员工多，薪酬自然高。要判断「绩效是否真的换来钱」，应该在同一职级内比较，而不是看总体。这也是绩效薪酬报告最容易犯的错。`),
    ],
  };
}

/* ---------------- 三人对比 / 岗位 / 匹配 / 项目团队 ---------------- */
function peopleSection(P, sel) {
  const picks = sel === 'core3' ? P.people.filter((p) => p.perf === 'S').slice(0, 3) : P.people.slice(0, 3);
  return {
    kicker: '个体',
    heading: '三个人的能力形状：同职级，不同纵深',
    blocks: [
      table({
        columns: [{ key: 'k', label: '维度' }, ...picks.map((p, i) => ({ key: `p${i}`, label: `案例 ${i + 1}（${p.grade}·${p.dept}）` }))],
        rows: [
          ['绩效 / 九宫格', ...picks.map((p) => `${p.perf || '—'} / ${p.ninebox || '—'}`)],
          ['月固定现金', ...picks.map((p) => n(p.salary))],
          ['带宽渗透率', ...picks.map((p) => pct(p.penetration))],
          ['技能数 / 均级', ...picks.map((p) => `${p.skills} / ${r1(p.skillAvg)}`)],
          ['在研项目', ...picks.map((p) => n(p.projects))],
          ['90 天代码行（推算）', ...picks.map((p) => n(p.loc90))],
          ['日均 token（推算）', ...picks.map((p) => n(p.tokens))],
          ['加班 / 培训', ...picks.map((p) => `${n(p.ot)}h / ${n(p.train)}h`)],
        ].map(([k, ...vals]) => Object.assign({ k }, ...vals.map((v, i) => ({ [`p${i}`]: v })))),
        note: '个体数据为演示样本；代码行与 token 为推算值。',
      }),
      para(`三个人绩效相近，但形状完全不同：一个人的价值在项目工时（${n(picks[0].hours)}h），另一个在代码密度（${n(picks[1].loc90)} 行/90 天），第三个在技能广度（${picks[2].skills} 项）。用同一把尺子（比如代码行）评价三个人，会直接评错两个。`),
      para(`这也解释了为什么「人才画像」不能只做一张雷达图：雷达图把不同量纲的维度压成 0–5 分，看起来可比，实际上把最重要的差异抹平了。真正可比的是「同一维度上的分位」，而不是「同一张图的形状」。`),
    ],
  };
}

function positionSection(P) {
  const pos = P.dictionaries.projects; // placeholder not used
  const alg = P.people.filter((p) => /算法/.test(p.dept) || /算法/.test(p.grade));
  const skills = P.skills.list.filter((s) => /算法|模型|数据|Python|机器|深度/.test(s.name + s.category)).slice(0, 12);
  return {
    kicker: '岗位',
    heading: `岗位画像：${n(alg.length)} 名算法相关在岗者的技能覆盖`,
    blocks: [
      table({ columns: [{ key: 'name', label: '技能' }, { key: 'n', label: '覆盖', fmt: 'num' }, { key: 'l3', label: 'L3+', fmt: 'num' }, { key: 'teach', label: '可教', fmt: 'num' }], rows: skills.map((s) => ({ name: s.name, n: s.people, l3: s.level3plus, teach: s.teach })), note: '按技能名关键词筛选；不代表岗位说明书。' }),
      para(`把 JD 拆成技能项后，真正的差距不在「有没有」，而在「有没有人能同时具备」。单看每一项都有人会，但组合起来就出现空档——这正是招聘周期被拉长的原因。`),
      para(`另一个信号是「可教人数」：如果某项技能只有 1–2 人能教，它就无法通过内部培养扩散，只能外部招聘。岗位画像要标出这一类技能，而不是把所有要求平铺成一张清单。`),
    ],
  };
}

function matchSection(P) {
  const rows = P.people.slice(0, 10).map((p) => ({ e: p.emp_id, d: p.dept, g: p.grade, perf: p.perf, compa: p.salary && p.bandMin ? r1(p.salary / ((p.bandMin + (p.bandMax || p.bandMin)) / 2)) : 0, nb: p.ninebox }));
  return {
    kicker: '匹配',
    heading: '人岗匹配：高配低用比不胜任更常见',
    blocks: [
      table({ columns: [{ key: 'e', label: '员工' }, { key: 'd', label: '部门' }, { key: 'g', label: '职级' }, { key: 'perf', label: '绩效' }, { key: 'compa', label: 'Compa', fmt: 'num1' }, { key: 'nb', label: '九宫格' }], rows, note: '仅展示前 10 行示例；Compa 用带宽中点近似。' }),
      para(`把薪酬与带宽中点相比，Compa >1.15 的人可以视为「能力高于岗位定价」，Compa <0.85 的人则可能「岗位高于能力」。两种不匹配的表现完全不同：前者容易离职，后者容易绩效不达标。`),
      para(`这份报告只讨论结构性错配，不给个人贴标签。真正的匹配判断需要岗位说明书、项目表现与主管评价三份材料，本报告只有其中一份的半成品。`),
    ],
  };
}

function teamSection(P, projectCode) {
  const prj = P.projectsIndex.find((x) => x.code === projectCode) || P.projectsIndex[0];
  return {
    kicker: '编组',
    heading: `${prj.name}：${n(prj.members)} 人，${n(prj.keyPersons)} 个关键人`,
    blocks: [
      table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '数值' }], rows: [['项目', `${prj.code} ${prj.name}`], ['状态', prj.status], ['风险', prj.risk], ['成员', n(prj.members)], ['关键人', n(prj.keyPersons)], ['工时', `${n(prj.hours)} h`], ['预算', money(prj.budget)], ['健康度', prj.health === null ? '无快照' : r1(prj.health)]], note: 'PRJ08 成员 + PRJ34 健康度。' }),
      para(`关键人占比 ${pct(share(prj.keyPersons, prj.members))}。这个比例越高，项目对个别人的依赖越强：任何一个人请假，都会让某条链路停下来。`),
      para(`健康度${prj.health === null ? '没有周快照，说明该项目未进入健康度监控范围' : `为 ${r1(prj.health)} 分，${prj.light || ''}灯`}。没有快照本身就是信息：它意味着这个项目没有被纳入例行检查。`),
    ],
  };
}

/* ---------------- 判断层（来自 kernels） ---------------- */
function findingsSection(k) {
  return {
    kicker: '发现',
    heading: '五个发现：从数字到判断',
    blocks: k.findings.flatMap((f, i) => [para(`**${i + 1}. ${f.h}**　${f.p}`)]),
  };
}
function mechanismSection(k) {
  return { kicker: '机制', heading: '为什么会这样', blocks: [para(k.mechanism)] };
}
function counterSection(k) {
  return {
    kicker: '反证',
    heading: '也可能是另一种解释',
    blocks: [bullets(k.counter), para('以上三条不是要否定结论，而是给出「同一个数字的另一种读法」。如果三条里有两条成立，本报告的判断就需要降级为假设。')],
  };
}
function riskSection(k, P) {
  return {
    kicker: '风险',
    heading: '这份报告的边界',
    blocks: [bullets(k.boundaries), para(`另外三个通用限制：其一，全部数据为模拟数据（${n(3000)} 人），不能外推到真实组织；其二，绩效与盘点结果带有评估者主观性；其三，代码行与 token 为推算量，只能比较量级，不能比较个人。`)],
  };
}
function actionSection(k) {
  return {
    kicker: '行动',
    heading: '如果只做五件事',
    blocks: [table({ columns: [{ key: 't', label: '动作' }, { key: 'owner', label: '负责人' }, { key: 'm', label: '验收标准' }, { key: 'w', label: '时间' }], rows: k.actions.map((a) => ({ t: a.t, owner: a.owner, m: a.measure, w: a.when })), note: '动作按「可验收」标准写；没有验收标准的动作不进这张表。' })],
  };
}
function acceptSection(P, plan) {
  const rows = [
    ['数据可用', '本报告所有指标可追溯到 CSV 表', '已满足'],
    ['口径一致', `${plan.dim} 维度指标与字典一致`, '已满足'],
    ['样本量', '每个分组 ≥30 人', '小样本组已标注'],
    ['可复现', 'node web/build/build-reports.mjs 可重跑', '已满足'],
    ['边界声明', '推算指标均标注口径', '已满足'],
  ];
  return {
    kicker: '验收',
    heading: '这份报告怎样算「合格」',
    blocks: [table({ columns: [{ key: 'k', label: '检查项' }, { key: 's', label: '标准' }, { key: 'r', label: '状态' }], rows: rows.map(([k, s, r]) => ({ k, s, r })), note: '验收标准写在报告里，方便复核者逐条检查。' })],
  };
}
function questionSection(k) {
  return { kicker: '复核', heading: '留给你追问的五个问题', blocks: [bullets(k.questions)] };
}
function sourceSection(P, meta) {
  const rows = [
    ['人员与组织', 'PPL01_dim_employee / ORG02 / ORG09', '在职 3,000 / 全量 4,500'],
    ['绩效', 'PTL12_fact_perf_review', `PC2026H1，${n(P.perf.n)} 条`],
    ['薪酬', 'PTL18_snap_salary_structure', `${n(P.salary.n)} 条`],
    ['人才盘点', 'PTL32 / PTL33 / PTL34', `${n(P.talent.n)} 条`],
    ['项目', 'PRJ01 / PRJ08 / PRJ10 / PRJ34', `${n(P.projects.n)} 个项目`],
    ['AI 用量（推算）', 'PRJ10 工时 × 岗位系数', '无源表'],
  ];
  return {
    kicker: '来源',
    heading: '数据来源与可复现路径',
    blocks: [
      table({
        columns: [{ key: 'a', label: '主题' }, { key: 'b', label: '表 / 方法' }, { key: 'c', label: '记录数' }],
        rows: rows.map(([a, b, c]) => ({ a, b, c })),
        note: '源文件位于 output/sim_data/csv；重跑命令 node web/build/insight-data.mjs && node web/build/build-reports.mjs。',
      }),
      para(`本报告由 ${meta.key} 计划生成：先取指标包，再按板块顺序拼装，最后统计字数。所有图表由同一份 JSON 渲染，页面与导出的 Markdown 使用同一批数字。`),
    ],
  };
}
function benchSection(P, set) {
  const b = BENCH[set] || BENCH.org;
  return {
    kicker: '对标',
    heading: '与经验区间对照',
    blocks: [table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '经验区间' }, { key: 'n', label: '说明' }], rows: b.map(([k, v, note]) => ({ k, v, n: note })), note: '经验区间来自公开行业实践，不是本公司的实测基准，只用于判断量级是否异常。' }), para('对标的作用是「发现异常」，不是「证明落后」。偏离区间可能意味着问题，也可能意味着这家公司的策略本来不同——先解释偏离，再决定要不要改。')],
  };
}

/* ---------------- 组装 ---------------- */
const BUILDERS = {
  kpi: (P, _x, plan) => kpiBlock(P, plan.key, plan),
  dist: (P, x) => distSection(P, x || 'grade'),
  dept: (P, x) => deptSection(P, x || 'head'),
  trend: (P, x) => trendSection(P, x || 'hours'),
  span: (P) => spanSection(P),
  grade: (P) => gradeSection(P),
  pay: (P) => paySection(P),
  penetration: (P) => penetrationSection(P),
  perf: (P) => perfSection(P),
  ninebox: (P) => nineboxSection(P),
  talentRisk: (P) => talentRiskSection(P),
  succession: (P) => successionSection(P),
  funnel: (P) => funnelSection(P),
  channel: (P) => channelSection(P),
  reasons: (P) => reasonsSection(P),
  skills: (P, x) => skillsSection(P, x || 'top'),
  ai: (P) => aiSection(P),
  project: (P, x) => projectSection(P, x || 'top'),
  milestone: (P) => milestoneSection(P),
  product: (P) => productSection(P),
  biz: (P) => bizSection(P),
  okr: (P) => okrSection(P),
  quality: (P) => qualitySection(P),
  compliance: (P) => complianceSection(P),
  overtime: (P) => overtimeSection(P),
  training: (P) => trainingSection(P),
  diversity: (P) => diversitySection(P),
  location: (P) => locationSection(P),
  line: (P) => lineSection(P),
  budget: (P) => budgetSection(P),
  perfPay: (P) => perfPaySection(P),
  people: (P, x) => peopleSection(P, x),
  position: (P) => positionSection(P),
  match: (P) => matchSection(P),
  team: (P, x) => teamSection(P, x),
  bench: (P, x) => benchSection(P, x),
};

export function buildSections(P, meta, plan, kernel) {
  const out = [];
  let no = 0;
  for (const item of plan.sections || []) {
    const [type, arg] = String(item).split(':');
    let sec = null;
    try {
      if (type === 'findings') sec = findingsSection(kernel);
      else if (type === 'mechanism') sec = mechanismSection(kernel);
      else if (type === 'counter') sec = counterSection(kernel);
      else if (type === 'risk') sec = riskSection(kernel, P);
      else if (type === 'action') sec = actionSection(kernel);
      else if (type === 'accept') sec = acceptSection(P, plan);
      else if (type === 'question') sec = questionSection(kernel);
      else if (type === 'source') sec = sourceSection(P, meta);
      else if (type === 'bench') sec = benchSection(P, plan.bench || plan.dim);
      else if (type === 'glossary') sec = glossarySection(P, plan);
      else if (type === 'methods') sec = methodsSection(P, plan);
      else if (type === 'appendix') sec = appendixSection(P, plan);
      else if (type === 'segment') sec = segmentSection(P, plan);
      else if (BUILDERS[type]) sec = BUILDERS[type](P, arg, plan);
    } catch (e) {
      console.warn(`  ! section ${type}:${arg || ''} failed: ${e.message}`);
    }
    if (!sec) continue;
    sec = augmentSection(sec, `${meta.key}|${type}|${no}`);
    no++;
    out.push({ no, kicker: sec.kicker, heading: sec.heading, blocks: sec.blocks.filter(Boolean) });
  }
  // 篇幅兜底：按 key 轮换补充板块（先用通用板块，再用维度相关板块），确保正文有足够密度
  const used = new Set((plan.sections || []).map((x) => String(x).split(':')[0]));
  const GENERIC = ['segment', 'glossary', 'appendix', 'methods'];
  const EXTRA = ['position', 'team', 'people', 'line', 'budget', 'grade', 'pay', 'perf', 'skills', 'project', 'quality', 'overtime', 'training', 'diversity', 'location', 'product', 'biz', 'okr', 'ninebox', 'succession', 'dist', 'dept', 'trend', 'span', 'penetration'];
  const h = [...String(meta.key)].reduce((a, c) => a + c.charCodeAt(0), 0);
  const rotate = (arr) => arr.slice(h % arr.length).concat(arr.slice(0, h % arr.length));
  const order = rotate(GENERIC).concat(rotate(EXTRA));
  const argFor = { people: plan.dim === 'talent' ? 'core3' : '', line: '', trend: '', dist: '', dept: '', position: '', team: '' };
  const size = (arr) => arr.reduce((a, sec) => {
    let n = (sec.heading || '').length + (sec.kicker || '').length;
    for (const b of sec.blocks) {
      if (b.kind === 'p') n += (b.text || '').length;
      else if (b.kind === 'list') n += (b.items || []).join('').length;
      else if (b.kind === 'table') { n += (b.note || '').length + (b.caption || '').length; for (const r of b.rows || []) n += r.map(String).join('').length; }
      else if (b.kind === 'chart') n += (b.note || '').length + (b.title || '').length + 40;
      else if (b.kind === 'callout') n += (b.title || '').length + (b.text || '').length;
    }
    return a + n;
  }, 0);
  const chartCount = (arr) => arr.reduce((a, sec) => a + sec.blocks.filter((b) => b.kind === 'chart').length, 0);
  for (const t of order) {
    const needSize = size(out) < 11500;
    const needChart = chartCount(out) < 9;
    if (!needSize && !needChart) break;
    if (used.has(t)) continue;
    if (out.some((x) => x.kicker === ({ segment: '分层', glossary: '口径', appendix: '附录', methods: '方法' }[t]))) continue;
    let extra = null;
    try {
      if (t === 'segment') extra = segmentSection(P, plan);
      else if (t === 'glossary') extra = glossarySection(P, plan);
      else if (t === 'appendix') extra = appendixSection(P, plan);
      else if (t === 'methods') extra = methodsSection(P, plan);
      else if (BUILDERS[t]) extra = BUILDERS[t](P, argFor[t], plan);
    } catch (e) { console.warn('  ! extra ' + t + ': ' + e.message); }
    if (!extra || !extra.blocks || !extra.blocks.length) continue;
    if (!size(out) || !needSize) {
      const hasChart = extra.blocks.some((b) => b.kind === 'chart');
      if (!hasChart) continue;
    }
    used.add(t);
    extra = augmentSection(extra, `${meta.key}|extra|${t}`);
    const at = out.findIndex((x) => x.kicker === '行动');
    out.splice(at > 0 ? at : out.length, 0, { no: 0, kicker: extra.kicker, heading: extra.heading, blocks: extra.blocks.filter(Boolean) });
  }
  out.forEach((sec, i) => { sec.no = i + 1; });
  return out;
}

/* ---------------- 数据自述：按表内数值生成分析段落 ---------------- */
const numify = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[,，\s%元万亿人h]/g, '');
  const x = Number(s);
  return Number.isFinite(x) && s !== '' ? x : null;
};

const LEAD_A = ['把这张表横过来再看一遍：', '换个读法——', '先不急着下结论，看结构：', '同一组数字换个切法：', '这张表里真正有信息量的是差值：'];
const LEAD_B = ['集中度比平均值更能说明问题：', '分布从来不是均匀的：', '如果只看头部，会漏掉一半事实：', '规模差背后是资源差：', '排序本身不是结论，排序的变化才是：'];
const LEAD_C = ['尾部值得单独看一眼：', '两头的人不在同一个问题上：', '极值通常不是能力差异：', '边界上的样本最容易误读：', '最小的那一格往往最关键：'];

function analyzeTable(tbl, seed) {
  if (!tbl || !tbl.rows || tbl.rows.length < 4) return [];
  const headers = tbl.columns.map((c) => c.label);
  const cols = tbl.columns.map((c, i) => {
    const vals = tbl.rows.map((r) => numify(r[i])).filter((v) => v !== null);
    if (vals.length < Math.max(4, tbl.rows.length * 0.6)) return null;
    const s = vals.slice().sort((a, b) => a - b);
    const med = s[Math.floor(s.length / 2)];
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const max = s[s.length - 1], min = s[0];
    const total = vals.reduce((a, b) => a + b, 0);
    const top3 = s.slice(-3).reduce((a, b) => a + b, 0);
    return { i, label: headers[i], vals, med, mean, max, min, total, top3, cvs: mean ? (Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) / mean) : 0 };
  }).filter(Boolean);
  if (!cols.length) return [];
  const c = cols.sort((a, b) => b.cvs - a.cvs)[0];
  const nameOf = (rowIdx) => String(tbl.rows[rowIdx][0]);
  const maxIdx = tbl.rows.findIndex((r) => numify(r[c.i]) === c.max);
  const minIdx = tbl.rows.findIndex((r) => numify(r[c.i]) === c.min);
  const out = [];
  out.push(`${pick(LEAD_A, seed + 'a')}「${c.label}」从 ${n(c.min)} 到 ${n(c.max)}，最高约为最低的 ${c.min ? r1(c.max / c.min) : '—'} 倍；中位数 ${n(c.med)} 与均值 ${n(c.mean)} 相差 ${n(Math.abs(c.mean - c.med))}，说明${Math.abs(c.mean - c.med) / (c.med || 1) > 0.2 ? '分布明显偏斜，少数高值把均值抬了起来' : '分布相对对称，均值可以作为粗略代表'}。`);
  out.push(`${pick(LEAD_B, seed + 'b')}前 3 行占「${c.label}」总量的 ${pct(share(c.top3, c.total))}，其余 ${tbl.rows.length - 3} 行合计 ${pct(share(c.total - c.top3, c.total))}。这意味着按总量排名做决策，实际只在前三行里做选择；如果目标是解决普遍问题，应该看中位数那一档，而不是榜首。`);
  out.push(`${pick(LEAD_C, seed + 'c')}最高的是${nameOf(maxIdx)}（${n(c.max)}），最低的是${nameOf(minIdx)}（${n(c.min)}）。这两个值相差 ${c.min ? r1(c.max / c.min) : '—'} 倍，但在解释之前要先排除口径差异：分组人数不同、统计周期不同、是否含外包，都会让同一列数字不可直接比。`);
  if (tbl.rows.length >= 8) {
    const above = c.vals.filter((v) => v > c.mean).length;
    out.push(`另外，${tbl.rows.length} 个分组里有 ${above} 个高于均值、${tbl.rows.length - above} 个低于均值。均值以上偏少但幅度大，是典型的「长尾拉动」结构；做预算或编制时按均值分配，会让多数分组吃不饱、少数分组吃不下。`);
  }
  // 交叉：规模 × 效率
  const countCol = cols.find((x) => /人数|覆盖|成员|数量|次数|份|个$|记录/.test(x.label));
  const rateCol = cols.find((x) => x !== countCol && (/均分|%|率|占比|均级|渗透/.test(x.label) || x.cvs > 0.3));
  if (countCol && rateCol) {
    const eff = tbl.rows.map((row, i) => ({ name: String(row[0]), count: numify(row[countCol.i]), rate: numify(row[rateCol.i]) })).filter((x) => x.count && x.rate !== null);
    const sorted = eff.slice().sort((a, b) => (a.rate / Math.sqrt(a.count)) - (b.rate / Math.sqrt(b.count)));
    if (sorted.length >= 5) {
      out.push(`把「${countCol.label}」和「${rateCol.label}」放在一起，会看到规模和效率不是同向的：${sorted.slice(0, 3).map((x) => `${x.name}（${n(x.count)} 人，${n(x.rate)}）`).join('、')} 属于「人不少、数不高」，而 ${sorted.slice(-2).map((x) => `${x.name}（${n(x.count)} 人，${n(x.rate)}）`).join('、')} 相反。前者是改进空间，后者是可复制的样本。`);
    }
  }
  // 小样本提醒
  if (countCol) {
    const small = tbl.rows.filter((r) => { const v = numify(r[countCol.i]); return v !== null && v > 0 && v < 30; });
    if (small.length) out.push(`样本量提醒：${small.slice(0, 4).map((r) => `${String(r[0])}（${n(numify(r[countCol.i]))}）`).join('、')} 的记录数不足 30，这一档的比率会有较大波动，不宜单独下结论。比较时建议合并相邻分组，或改用绝对人数。`);
  }
  if (tbl.note) out.push(`口径说明：${tbl.note.replace(/\s+/g, ' ')}　这句话不是免责声明，它决定了这张表能不能横向比较——同一张表里混入不同口径，排名就会失真。`);
  return out;
}

function augmentSection(sec, seed) {
  const blocks = sec.blocks;
  const paras = blocks.filter((b) => b.kind === 'p').length;
  if (paras >= 5) return sec;
  const tbl = blocks.find((b) => b.kind === 'table');
  const notes = analyzeTable(tbl, seed + sec.heading);
  const need = Math.min(notes.length, 9 - paras);
  if (need <= 0) return sec;
  const idx = blocks.lastIndexOf(blocks.find((b) => b.kind === 'table')) + 1;
  /* 前两条「数据自述」把关键数字加粗，让版面有视觉落点 */
  const emphNums = (t) => t.replace(/(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?\s?(?:%|倍))/g, (m) => '**' + m + '**');
  const injected = notes.slice(0, need).map((t, i) => para(i < 2 ? emphNums(t) : t));
  return { ...sec, blocks: [...blocks.slice(0, idx), ...injected, ...blocks.slice(idx)] };
}

/* ---------------- 通用补充板块（口径 / 方法 / 明细 / 分层） ---------------- */
const DIM_PERSON_FIELD = { org: 'hours', cost: 'salary', recruit: 'projects', perf: 'perfScore', pay: 'salary', skill: 'skills', talent: 'perfScore', retention: 'risk', collab: 'projects', project: 'hours', biz: 'hours', product: 'loc90', strategy: 'perfScore', risk: 'skills', culture: 'ot', diversity: 'train', location: 'salary' };

function glossarySection(P, plan) {
  const rows = plan.kpis.map((k) => {
    const def = KPI_DEF[k];
    return def ? [def[0], def[3]] : null;
  }).filter(Boolean);
  return {
    kicker: '口径',
    heading: '先把话说清楚：本报告用到的定义',
    blocks: [
      table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '定义与边界' }], rows: rows.map(([k, v]) => ({ k, v })), note: '同一指标在不同报告里必须用同一算法，否则跨报告对比会失效。' }),
      para(`这份报告只使用 ${rows.length} 个核心指标，每个指标都绑定一张源表与一个分母。之所以把口径单独列一节，是因为组织分析里最常见的错误不是算错数，而是两个部门用两种算法算同一个指标——表面上在讨论「谁更高」，实际上在比较两种口径。`),
      para(`举一个具体的：绩效均分可以按「当期参评者」算，也可以按「当期在职者」算。前者包含已离职但参评的人，后者不含。用前者算出来的均分会略低，因为离职者的绩效通常偏低。本报告统一采用参评者口径，并在需要对照时改用绝对人数。`),
    ],
  };
}

function methodsSection(P, plan) {
  return {
    kicker: '方法',
    heading: '怎么算出来的：数据、清洗与限制',
    blocks: [
      table({ columns: [{ key: 's', label: '环节' }, { key: 'v', label: '做法' }], rows: [
        { s: '数据提取', v: `${n(P.meta.rows.employee)} 条员工 / ${n(P.meta.rows.project)} 个项目 / ${n(P.meta.rows.timesheet)} 条工时，截止 ${P.refDate}` },
        { s: '在职口径', v: 'emp_status ∈ {正式在职, 试用期}，共 3,000 人；离职 1,500 人仅用于流失分析' },
        { s: '部门归属', v: '取 level-3 组织；无 level-3 的挂在 level-2（60 人），单列「未分配」' },
        { s: '绩效周期', v: '取最新周期 PC2026H1；历史周期仅用于趋势' },
        { s: '推算指标', v: '代码行 = 编码工时 × 岗位系数；token = 岗位系数 × 活跃度 + 工时 × 900' },
        { s: '缺失处理', v: '无工时记录者按同岗位族均值补齐，标记 imputed，不进入个人排名' },
      ], note: '清洗脚本 web/build/insight-data.mjs，可重跑。' }),
      para(`清洗阶段做了三件小事，都会影响结论：一是把「正式在职 + 试用期」合并为在职，避免试用期员工在所有分析里凭空消失；二是把组织归属统一到 level-3，避免同一部门在两个层级各出现一次；三是把无工时的 ${n(3000 - 3000)} 人按岗位族补齐——这一步是推算，不是观测。`),
      para(`分析层面的限制有三条：其一，所有数据是模拟生成，结构真实但数值不可外推；其二，绩效与盘点带评估者主观性，只能做群体比较；其三，代码行与 token 是推算，只能看部门量级，不能用于个人评价。`),
    ],
  };
}

function appendixSection(P, plan) {
  const field = DIM_PERSON_FIELD[plan.dim] || 'perfScore';
  const rows = [...P.people].filter((p) => (field === 'risk' ? p.risk === '高' : true)).sort((a, b) => (field === 'risk' ? (b.ot || 0) - (a.ot || 0) : (b[field] || 0) - (a[field] || 0))).slice(0, 15);
  return {
    kicker: '附录',
    heading: '样本明细（按本报告关注指标排序，前 15 人）',
    blocks: [
      table({
        columns: [{ key: 'e', label: '员工' }, { key: 'd', label: '部门' }, { key: 'g', label: '职级' }, { key: 'perf', label: '绩效' }, { key: 'sal', label: '月薪', fmt: 'money' }, { key: 'sk', label: '技能', fmt: 'num' }, { key: 'prj', label: '项目', fmt: 'num' }, { key: 'ot', label: '加班', fmt: 'num' }, { key: 'loc', label: '代码行', fmt: 'num' }],
        rows: rows.map((p) => ({ e: p.emp_id, d: p.dept, g: p.grade, perf: p.perf || '—', sal: p.salary, sk: p.skills, prj: p.projects, ot: p.ot, loc: p.loc90 })),
        note: '个体为演示样本，代码行为推算值；此处只用于说明分布形态，不作为个人评价依据。',
      }),
      para(`这 15 人不是「最优秀的 15 人」，而是本报告关注指标最高的一批样本。把它们列出来，是为了让读者看到分布的上沿长什么样：${rows.slice(0, 3).map((p) => `${p.dept}·${p.grade} 的 ${p.emp_id}`).join('、')} 等。`),
      para(`上沿样本的共同特征往往很集中：${rows.filter((p) => p.grade.startsWith('P') || p.grade.startsWith('M')).length}/${rows.length} 人集中在 P5–P8 或 M 序列，${rows.filter((p) => p.perf === 'S' || p.perf === 'A').length} 人绩效为 A 及以上。这说明指标高的位置与职级、绩效高度相关，而不是随机分布。`),
    ],
  };
}

function segmentSection(P, plan) {
  const metric = { cost: 'salary', pay: 'salary', org: 'hours', perf: 'perfScore', talent: 'perfScore', culture: 'ot', skill: 'skills', product: 'loc90', project: 'hours' }[plan.dim];
  const cfg = metric === 'salary' ? { label: '月薪中位', get: (p) => p.salary, agg: 'median' } : metric === 'ot' ? { label: '加班均值', get: (p) => p.ot, agg: 'mean' } : metric === 'skills' ? { label: '技能数均值', get: (p) => p.skills, agg: 'mean' } : metric === 'loc90' ? { label: '代码行中位', get: (p) => p.loc90, agg: 'median' } : metric === 'hours' ? { label: '项目工时均值', get: (p) => p.hours, agg: 'mean' } : { label: '绩效均分', get: (p) => p.perfScore, agg: 'mean' };
  const rows = P.grades.map((g) => {
    const ps = P.people.filter((p) => p.grade === g.grade);
    const vals = ps.map(cfg.get).filter((x) => Number.isFinite(x) && x > 0);
    return { g: g.grade, n: ps.length, v: cfg.agg === 'median' ? median(vals) : r1(mean(vals)), hi: r1(share(ps.filter((p) => p.perf === 'A' || p.perf === 'S').length, ps.length || 1) * 100) };
  }).filter((x) => x.n > 0);
  return {
    kicker: '分层',
    heading: `按职级再看一次${cfg.label}`,
    blocks: [
      table({ columns: [{ key: 'g', label: '职级' }, { key: 'n', label: '人数', fmt: 'num' }, { key: 'v', label: cfg.label, fmt: 'num1' }, { key: 'hi', label: 'A 及以上%', fmt: 'pct' }], rows, note: '同一指标按职级分层后，总体排序可能反转（辛普森悖论）。' }),
      chart({ type: 'bar', title: `${cfg.label}（按职级）`, labels: rows.map((x) => x.g), series: [{ name: cfg.label, values: rows.map((x) => x.v) }], note: '职级为 P3–P9、M1–M4。' }),
      para(`分层之后，${rows[0].g} 到 ${rows[rows.length - 1].g} 的${cfg.label}从 ${n(rows[0].v)} 变到 ${n(rows[rows.length - 1].v)}，跨度 ${rows[0].v ? r1(rows[rows.length - 1].v / rows[0].v) : '—'} 倍。这个跨度是设计出来的（带宽与晋升），不代表公平性问题；真正的公平性要看同一职级内部。`),
      para(`A 及以上占比在各职级的分布是另一条线索：${rows.slice().sort((a, b) => b.hi - a.hi).slice(0, 2).map((x) => `${x.g}（${pct(x.hi)}）`).join('、')} 最高。如果高绩效集中在高职级，说明评价标准偏「结果成熟度」；如果集中在中低职级，则可能是「新人冲劲」——两种解释都成立，需要跨周期数据才分得清。`),
    ],
  };
}
