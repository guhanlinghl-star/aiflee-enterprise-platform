#!/usr/bin/env node
/**
 * build-briefs.mjs — 为 50 份报告各生成一份「数字便签」（markdown），供写作者引用。
 * 只读 web/.build/insight-data.json，不改数据。
 * 输出：web/.build/briefs/<key>.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { PLAN } from './report-plan.mjs';

const ROOT = process.cwd();
const PACK = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/.build/insight-data.json'), 'utf8'));
const META = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/build/report-meta.json'), 'utf8'));
const OUT = path.join(ROOT, 'web/.build/briefs');
fs.mkdirSync(OUT, { recursive: true });

const f = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const p = (v, d = 1) => `${Number(v).toFixed(d)}%`;
const m = (v) => {
  const x = Number(v) || 0;
  if (Math.abs(x) >= 1e8) return `${(x / 1e8).toFixed(2)}亿`;
  if (Math.abs(x) >= 1e4) return `${(x / 1e4).toFixed(1)}万`;
  return f(x);
};
const T = (head, rows) => ['| ' + head.join(' | ') + ' |', '|' + head.map(() => '---').join('|') + '|', ...rows.map((r) => '| ' + r.join(' | ') + ' |')].join('\n');

const P0 = PACK;
const people = P0.people;
const depts = P0.depts;
const by = (arr, fn) => {
  const map = new Map();
  for (const x of arr) { const k = fn(x); map.set(k, (map.get(k) || 0) + 1); }
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
};
const med = (arr) => { const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; };

/* ---------- 通用块 ---------- */
function companyBlock() {
  const c = P0.company;
  return [
    '## 公司底盘',
    T(['指标', '数值'], [
      ['在职人数', f(c.active)], ['正式', f(c.formal)], ['试用期', f(c.probation)],
      ['女性占比', p(c.femalePct)], ['平均年龄', f(c.avgAge, 1)], ['平均司龄（年）', f(c.avgTenure, 1)],
      ['管理者人数', f(c.managers)], ['关键岗位', f(c.keyPositions)], ['组织单元', f(c.depts)], ['事业群', f(c.lines)],
    ]),
    '', '职级分布：' + c.byGrade.map((g) => `${g.grade} ${f(g.n)}（${p(g.pct)}）`).join('、'),
    '学历：' + c.byDegree.map((g) => `${g.k} ${f(g.n)}（${p(g.pct)}）`).join('、'),
    '年龄：' + c.byAge.map((g) => `${g.k} ${f(g.n)}（${p(g.pct)}）`).join('、'),
    '司龄：' + c.byTenure.map((g) => `${g.k} ${f(g.n)}（${p(g.pct)}）`).join('、'),
    '城市：' + c.byCity.map((g) => `${g.k} ${f(g.n)}（${p(g.pct)}）`).join('、'),
  ].join('\n');
}

function deptBlock(n = 15, metric = 'head') {
  const rows = [...depts].sort((a, b) => b[metric] - a[metric]).slice(0, n).map((d) => [
    d.name, f(d.head), f(d.avgPerf, 1), p(d.hiPerfPct), f(d.avgSalary), f(d.otHours), f(d.trainHours), f(d.hours), p(d.riskHighPct), f(d.projects), p(d.femalePct), f(d.avgTenure, 1),
  ]);
  return T(['部门', '人数', '绩效均分', '高绩效占比', '月薪均值', '加班h', '培训h', '项目工时h', '高风险占比', '项目数', '女性占比', '司龄年'], rows);
}

function gradeBlock() {
  return T(['职级', '人数', '带宽 min', '中点', 'max', '固定均值', '渗透率', '超带宽', 'Compa', '女性%', '司龄年', '管理者%'], P0.grades.map((g) => [
    `${g.grade} ${g.name}`, f(g.head), f(g.bandMin), f(g.bandMid), f(g.bandMax), f(g.avgFixed), p(g.penetration), f(g.overBand), f(g.compaRatio, 2), p(g.femalePct), f(g.avgTenure, 1), f(g.managerPct, 1),
  ]));
}

function seriesBlock(keys = ['headcount', 'turnoverPct', 'hours', 'codingHours', 'overtimeHours', 'apps', 'codeLines', 'resignations']) {
  const s = P0.series;
  const rows = s.months.map((mo, i) => [mo, ...keys.map((k) => f(s[k][i], Number.isInteger(s[k][i]) ? 0 : 1))]);
  return T(['月份', ...keys.map((k) => ({ headcount: '在职', turnoverPct: '流失%', hours: '工时', codingHours: '编码工时', overtimeHours: '加班h', apps: '投递', codeLines: '代码行', resignations: '离职', joins: '入职', releases: '发布', trainingHours: '培训h', mrr: 'MRR' }[k] || k))], rows);
}

function leaderBlock() {
  const L = P0.leaderboards;
  const fmt = (name, label, unit) => [
    `### ${label} Top 10（${unit}）`,
    T(['员工', '部门', '职级', label], L[name].map((x) => [x.emp, x.dept, x.grade, f(x.v)])),
  ].join('\n');
  return [fmt('tokens', '日均 token（推算）', 'token/日'), fmt('loc', '近90天代码行（推算）', '行'), fmt('hours', '项目工时', 'h'), fmt('overtime', '加班', 'h'), fmt('training', '培训时长', 'h')].join('\n\n');
}

function projectTop(n = 12) {
  const cards = [...P0.projectsIndex].filter((x) => x.status !== '已结项').sort((a, b) => (b.hours || 0) - (a.hours || 0)).slice(0, n);
  return T(['项目', '状态', '风险', '成员', '关键人', '工时h', '预算', '健康', '灯', '里程碑准点', '红周'], cards.map((c) => [
    `${c.code} ${c.name}`, c.status, c.risk, f(c.members), f(c.keyPersons), f(c.hours), m(c.budget), c.health === null ? '—' : f(c.health, 1), c.light || '—', c.milestoneHit === undefined ? '—' : p(c.milestoneHit), f(c.redWeeks),
  ]));
}

function skillTop(n = 18) {
  return T(['技能', '类别', '人数', '均级', 'L3+', '可教', '半衰期月', '稀缺'], P0.skills.list.slice(0, n).map((s) => [
    s.name, s.category, f(s.people), f(s.avgLevel, 1), f(s.level3plus), f(s.teach), f(s.halfLife), s.scarce ? '是' : '',
  ]));
}

/* ---------- 各维度专属块 ---------- */
const BLOCKS = {
  org: () => ['## 组织', deptBlock(15, 'head'), '', '## 职级', gradeBlock(), '', '## 管理幅度分布', T(['区间', '人数'], P0.collab.spanDist.map(([k, v]) => [k, f(v)])), '', '## 月度', seriesBlock(['headcount', 'joins', 'resignations', 'turnoverPct'])].join('\n'),
  cost: () => ['## 财务', T(['指标', '数值'], [
    ['人力成本（10 个月）', m(P0.finance.laborCostByMonth.reduce((a, b) => a + b.amount, 0))],
    ['人均成本（年化口径）', m(P0.finance.costPerHead)], ['人均收入（年化口径）', m(P0.finance.revenuePerHead)],
    ['编制使用率', p(P0.finance.budgetUsage)], ['编制填充率', p(P0.finance.fillRate)],
    ['薪酬均值/中位', `${f(P0.salary.mean)} / ${f(P0.salary.median)}`],
    ['奖金总额', m(P0.salary.bonusTotal)], ['股权', `${f(P0.salary.equityN)} 笔 / ${f(P0.salary.equityUnits)} 份`],
  ]), '', '月度人力成本：' + P0.finance.laborCostByMonth.map((x) => `${x.month} ${m(x.amount)}`).join('、'),
  '', '## 部门成本 Top 12', T(['部门', '成本', '人数'], P0.finance.laborByDept.slice(0, 12).map((x) => [x.k, m(x.amount), f(depts.find((d) => d.name === x.k)?.head || 0)])),
  '', '## 离职成本侧', T(['指标', '数值'], [['离职人数（5 年）', f(P0.attrition.n)], ['可避免占比', p(P0.attrition.avoidablePct)], ['经济补偿', `${f(P0.attrition.severance.n)} 人 / ${m(P0.attrition.severance.total)}`], ['仲裁争议', f(P0.attrition.disputes)]])].join('\n'),
  recruit: () => {
    const r = P0.recruit;
    return ['## 招聘', T(['指标', '数值'], [['需求（HC）', f(r.reqs)], ['编制', f(r.hc)], ['入职', f(r.hired)], ['简历', f(r.apps)], ['面试', f(r.interviews)], ['Offer', f(r.offers)], ['Offer 接受率', p(r.offerAcceptPct)], ['平均推进天数', f(r.stageDays, 1)], ['内推', `${f(r.referral.n)} / 入职 ${f(r.referral.hired)}`], ['猎头简历占比', p(r.headhunterShare)]]),
      '', '## 渠道', T(['渠道', '类型', '花费', '入职', '单均成本', '职位数'], r.channels.slice(0, 14).map((c) => [c.name, c.type, m(c.cost), f(c.hires), m(c.costPerHire), f(c.postings)])),
      '', '## 月度', seriesBlock(['apps'])].join('\n');
  },
  perf: () => ['## 绩效（PC2026H1）', T(['等级', '人数', '占比'], P0.perf.dist.map((d) => [d.grade, f(d.n), p(d.pct)])),
    '', T(['指标', '数值'], [['参评', f(P0.perf.n)], ['均分', f(P0.perf.avgScore, 1)], ['校准覆盖', p(P0.perf.calibratedPct)], ['晋升候选占比', p(P0.perf.promoShare)], ['自评/上级差', f(P0.perf.scoreGap, 1)], ['360 均分', f(P0.perf.three60.avg, 1)], ['PIP', `${f(P0.perf.pip.n)} 例 / 延长 ${f(P0.perf.pip.extended)}`], ['申诉', `${f(P0.perf.appeals.n)} 件 / 受理 ${f(P0.perf.appeals.accepted)}`]]),
    '', '## 部门绩效', T(['部门', '人数', '均分'], P0.perf.byDept.map((d) => [d.dept, f(d.n), f(d.avg, 1)])),
    '', '## 绩效×薪酬（分位）', perfPayBlock()].join('\n'),
  pay: () => ['## 薪酬', T(['指标', '数值'], [['均值', f(P0.salary.mean)], ['中位', f(P0.salary.median)], ['P25', f(P0.salary.p25)], ['P75', f(P0.salary.p75)], ['P90', f(P0.salary.p90)], ['最高', f(P0.salary.max)], ['最低', f(P0.salary.min)], ['固定占比均值', p(P0.salary.fixedVariable)], ['超带宽人数', f(P0.salary.overBand)], ['年现金目标均值', m(P0.salary.annualCash)], ['调薪笔数/幅度', `${f(P0.salary.adjustN)} / ${p(P0.salary.adjustAvgPct)}`], ['奖金笔数/总额', `${f(P0.salary.bonusN)} / ${m(P0.salary.bonusTotal)}`]]),
    '', '## 职级带宽', gradeBlock()].join('\n'),
  skill: () => ['## 技能', T(['指标', '数值'], [['技能项', f(P0.skills.n)], ['覆盖人数', f(P0.skills.covered)], ['人均技能数', f(P0.skills.avgPerPerson, 1)], ['技能评估', `${f(P0.skills.assessment.n)} 次 / 提升 ${p(P0.skills.assessment.improvedPct)} / 均 +${f(P0.skills.assessment.avgDelta, 2)} 级`], ['培训报名', f(P0.training.enroll)], ['培训时长', f(P0.training.hours)], ['考试均分', f(P0.training.examAvg, 1)], ['满意度', f(P0.training.satisfaction, 2)]]),
    '', '## 技能表（按覆盖人数）', skillTop(20), '', '## AI 用量（推算）', T(['指标', '数值'], [['日均 token', f(P0.ai.tokensDaily)], ['月 token', f(P0.ai.tokensMonthly)], ['人均日 token', f(P0.ai.avgTokensPerPerson)], ['中位', f(P0.ai.medianTokensPerPerson)], ['日调用', f(P0.ai.callsDaily)], ['90 天代码行', f(P0.ai.loc90)], ['人均 90 天', f(P0.ai.locPerPerson90)], ['月成本', `¥${f(P0.ai.costMonthlyCny)}`]]), '', '部门 token：' + P0.ai.topDepts.map((d) => `${d.dept} ${f(d.tokens)}（人均 ${f(d.perHead)}）`).join('、')].join('\n'),
  talent: () => ['## 人才盘点（2026）', T(['九宫格', '人数', '占比'], P0.talent.dist.map((d) => [d.k, f(d.n), p(d.pct)])),
    '', T(['指标', '数值'], [['参评', f(P0.talent.n)], ['高潜', f(P0.talent.hipo)], ['人才池', f(P0.talent.inPool)], ['IDP 完成度', p(P0.talent.idp.avgCompletion)], ['轮岗', `${f(P0.talent.rotation.n)} 人次 / 转正 ${f(P0.talent.rotation.converted)}`]]),
    '', '## 继任', T(['准备度', '人数'], P0.talent.succession.readiness.map((x) => [x.k, f(x.n)])),
    '', '## 离职风险', T(['风险', '人数', '占比'], P0.talent.risk.map((x) => [x.k, f(x.n), p(x.pct)])),
    '', '## 部门人才密度', T(['部门', '人数', '绩效均分', '高绩效%', '高风险%'], [...depts].sort((a, b) => b.hiPerfPct - a.hiPerfPct).slice(0, 12).map((d) => [d.name, f(d.head), f(d.avgPerf, 1), p(d.hiPerfPct), p(d.riskHighPct)]))].join('\n'),
  retention: () => ['## 流失（2021-12 ~ 2026-10）', T(['指标', '数值'], [['离职总数', f(P0.attrition.n)], ['可避免占比', p(P0.attrition.avoidablePct)], ['离职面谈', `${f(P0.attrition.exits.n)} 份 / 满意度 ${f(P0.attrition.exits.satisfied, 2)}/5`], ['返聘', f(P0.attrition.rehire)], ['经济补偿', m(P0.attrition.severance.total)]]),
    '', '## 原因', T(['原因', '人数', '占比'], P0.attrition.reasons.map((x) => [x.k, f(x.n), p(x.pct)])),
    '', '## 部门', T(['部门', '离职人数'], P0.attrition.byDept.map((x) => [x.k, f(x.n)])),
    '', '## 月度', seriesBlock(['resignations', 'turnoverPct'])].join('\n'),
  collab: () => ['## 协作', T(['指标', '数值'], [['跨事业群项目', f(P0.collab.crossLine)], ['人均项目数', f(P0.collab.projectsPerPerson, 2)], ['多项目人数', f(P0.collab.multiProject)], ['轮岗', f(P0.collab.rotation)], ['可晋升管理者', f(P0.collab.managerReady)]]),
    '', '## 管理幅度', T(['区间', '人数'], P0.collab.spanDist.map(([k, v]) => [k, f(v)])), '', '## 事业群', T(['事业群', '人数', '绩效均分', '高绩效%', '月薪', '加班h', '项目数'], P0.lines.map((l) => [l.name, f(l.head), f(l.avgPerf, 1), p(l.hiPerfPct), f(l.avgSalary), f(l.otHours), f(l.projects)]))].join('\n'),
  project: () => {
    const j = P0.projects;
    return ['## 项目', T(['指标', '数值'], [['项目总数', f(j.n)], ['在研', f(j.active)], ['成员人次', f(j.members)], ['工时', f(j.hours)], ['FTE 合计', f(j.fte, 1)], ['预算合计', m(j.budget)], ['健康度', `${f(j.health.n)} 个 / 均 ${f(j.health.avg, 1)}（绿 ${j.health.green} 黄 ${j.health.yellow} 红 ${j.health.red}）`], ['里程碑', `${f(j.milestones.n)} 个 / 逾期 ${f(j.milestones.late)} / 平均延 ${f(j.milestones.avgDelay)} 天`], ['需求', `${f(j.reqs.n)} 条 / ${f(j.reqs.sp, 1)} 故事点`], ['单点依赖', f(j.spof)], ['风险/问题', `${f(j.risks.n)} / ${f(j.issues.n)}`], ['结项 ROI', `${f(j.postEval.n)} 个 / 均 ${f(j.postEval.avgRoi, 1)}`]]),
      '', '## 在研项目 Top', projectTop(12), '', '## 状态分布', T(['状态', '数量'], j.byStatus.map((x) => [x.k, f(x.n)])), '', '## 风险分布', T(['风险', '数量'], j.byRisk.map((x) => [x.k, f(x.n)]))].join('\n');
  },
  biz: () => ['## 业务', T(['指标', '数值'], [['MRR', m(P0.biz.mrr)], ['ARR', m(P0.biz.arr)], ['NRR', p(P0.biz.nrr)], ['GRR', p(P0.biz.grr)], ['Churn', p(P0.biz.churn)], ['ARPA', m(P0.biz.arpa)], ['客户数', f(P0.biz.customers)]]),
    '', '## 月度 MRR', T(['月份', 'MRR', 'NRR', 'Churn'], P0.biz.byMonth.map((x) => [x.month, m(x.mrr), p(x.nrr), p(x.churn)])),
    '', '## 事业群', T(['事业群', '人数', '绩效均分', '月薪', '项目数', '项目工时h'], P0.lines.map((l) => [l.name, f(l.head), f(l.avgPerf, 1), f(l.avgSalary), f(l.projects), f(l.hours)]))].join('\n'),
  product: () => ['## 产品与研发效能', T(['指标', '数值'], [['产品线', f(P0.product.lines)], ['产品', f(P0.product.products)], ['发布次数', f(P0.product.releases)], ['代码行（真实锚点）', f(P0.product.codeLines)], ['单次均行', f(P0.product.avgLinesPerRelease)], ['回滚率', p(P0.product.rollbackPct)], ['需求', f(P0.product.reqs)], ['评审', f(P0.product.reviews)], ['评审通过率', p(P0.product.passRate)], ['特性', f(P0.product.features)]]),
    '', '## 产品代码量', T(['产品', '发布', '代码行'], P0.product.byProduct.slice(0, 12).map((x) => [x.product, f(x.n), f(x.lines)])),
    '', '## 发布月度', T(['月份', '发布', '代码行'], P0.product.byMonth.slice(-12).map((x) => [x.month, f(x.n), f(x.lines)]))].join('\n'),
  strategy: () => ['## 战略与 OKR', T(['指标', '数值'], [['OKR 目标', f(P0.okr.objectives)], ['KR', f(P0.okr.krs)], ['平均进度', p(P0.okr.avgProgress)], ['健康 绿/黄/红', `${f(P0.okr.onTrack)} / ${f(P0.okr.atRisk)} / ${f(P0.okr.behind)}`], ['对齐关系', f(P0.okr.align)], ['复盘', f(P0.okr.retro)], ['战略目标/战役/举措/资源', `${f(P0.okr.strategy.objectives)} / ${f(P0.okr.strategy.battles)} / ${f(P0.okr.strategy.initiatives)} / ${f(P0.okr.strategy.resources)}`]]),
    '', '## 事业群承载', T(['事业群', '人数', '项目数', '项目工时h'], P0.lines.map((l) => [l.name, f(l.head), f(l.projects), f(l.hours)]))].join('\n'),
  risk: () => ['## 数据质量', T(['字段', '填充率', '缺失'], P0.quality.completeness.map((x) => [x.field, p(x.filledPct), f(x.missing)])),
    '', T(['指标', '数值'], [['记录数', f(P0.quality.records)], ['重复工号', f(P0.quality.duplicateEmpNo)], ['无直属上级', f(P0.quality.missingManager)], ['无 HRBP', f(P0.quality.missingHrbp)], ['无绩效', f(P0.quality.noPerf)], ['技能覆盖', p(P0.quality.skillCoverage)]]),
    '', '## 合规事件', T(['类型', '数量'], [['仲裁争议', f(P0.attrition.disputes)], ['工伤', f(P0.attrition.injuries)], ['纪律处分', f(P0.attrition.disciplines)], ['社保缴费记录', f(P0.procurement.siPayments)], ['福利记录', f(P0.procurement.benefits)]])].join('\n'),
  culture: () => ['## 工时与文化', T(['指标', '数值'], [['加班小时', f(P0.attendance.otHours)], ['加班记录', f(P0.attendance.otRecords)], ['涉及人数', f(P0.attendance.otPeople)], ['人均月加班', f(P0.attendance.otPerPersonMonth, 1)], ['年假余额', f(P0.attendance.leave.balance)]].concat([['培训人次', f(P0.training.enroll)], ['培训人数', f(P0.training.people)], ['培训小时', f(P0.training.hours)], ['人均', f(P0.training.avgHours, 1)], ['成本', m(P0.training.cost)], ['必修占比', p(P0.training.mandatoryPct)], ['360 均分', f(P0.perf.three60.avg, 1)], ['离职面谈满意度', f(P0.attrition.exits.satisfied, 2)]])),
    '', '## 加班月度', T(['月份', '小时'], P0.attendance.byMonth.map((x) => [x.month, f(x.h)])),
    '', '## 加班部门', T(['部门', '小时'], P0.attendance.byDept.map((x) => [x.k, f(x.h)])),
    '', '## 加班原因', T(['原因', '小时'], P0.attendance.byReason.map((x) => [x.k, f(x.h)]))].join('\n'),
  diversity: () => ['## 多元', T(['指标', '数值'], [['女性占比', p(P0.diversity.femalePct)], ['女性管理者', p(P0.diversity.femaleManagerPct)], ['晋升中女性', `${f(P0.diversity.promotion.n)} 人次 / ${p(P0.diversity.promotion.femalePct)}`], ['薪酬中位 女/男', `${f(P0.diversity.payGap.femaleMedian)} / ${f(P0.diversity.payGap.maleMedian)}`], ['差距', p(P0.diversity.payGap.gapPct)]]),
    '', '## 职级女性占比', T(['职级', '女性%', '平均年龄'], P0.diversity.femaleByGrade.map((x) => [x.grade, p(x.pct), f(P0.diversity.avgAgeByGrade.find((y) => y.grade === x.grade)?.avgAge || 0, 1)])),
    '', '## 年龄', T(['区间', '人数'], P0.diversity.ageDist.map((x) => [x.k, f(x.n)])),
    ...(payGapGrade() ? ['', '## 分职级性别薪酬差（中位）', payGapGrade()] : [])].join('\n'),
  location: () => ['## 城市', T(['城市', '人数', '占比', '月薪均值', '司龄', '工位', '已用', '月租金'], P0.location.cities.map((c) => [c.city, f(c.head), p(c.pct), f(c.avgSalary), f(c.avgTenure, 1), f(c.seat), f(c.occupied), m(c.rent)])),
    '', '## 用工模式', T(['模式', '人数', '占比'], P0.location.modes.map((x) => [x.k, f(x.n), p(x.pct)]))].join('\n'),
};

/* 绩效 × 薪酬 */
function perfPayBlock() {
  const buckets = new Map();
  for (const p of people) {
    const g = p.perf; if (!g) continue;
    const b = buckets.get(g) || { n: 0, sal: [] };
    b.n++; if (p.salary > 0) b.sal.push(p.salary);
    buckets.set(g, b);
  }
  return T(['绩效', '人数', '月薪中位', '薪酬P90'], ['S', 'A', 'B', 'C'].filter((k) => buckets.get(k)).map((k) => { const b = buckets.get(k); const a = b.sal.sort((x, y) => x - y); return [k, f(b.n), f(med(a)), f(a[Math.floor(a.length * 0.9)] || 0)]; }));
}

/* 分职级性别差 */
function payGapGrade() {
  const rows = [];
  for (const g of P0.grades) {
    const fm = people.filter((x) => x.grade === g.grade && x.female && x.salary > 0).map((x) => x.salary);
    const ml = people.filter((x) => x.grade === g.grade && !x.female && x.salary > 0).map((x) => x.salary);
    if (fm.length >= 5 && ml.length >= 5) rows.push([g.grade, f(fm.length), f(med(fm)), f(ml.length), f(med(ml)), p((med(fm) - med(ml)) / (med(ml) || 1) * 100)]);
  }
  return rows.length ? T(['职级', '女性n', '女性中位', '男性n', '男性中位', '差%'], rows) : '';
}

/* ---------- 组装 ---------- */
let count = 0;
for (const [key, plan] of Object.entries(PLAN)) {
  const meta = META.find((x) => x.key === key);
  if (!meta) { console.warn('meta missing', key); continue; }
  const parts = [];
  parts.push(`# ${meta.name}`);
  parts.push(`**报告 key**：${key}　**维度**：${plan.dim}　**范围**：${meta.scope || '—'}`);
  parts.push(`**一句话结论（原稿）**：${meta.brief || '—'}`);
  parts.push(`**不能丢的判断**：${meta.itake || '—'}`);
  parts.push('');
  parts.push(companyBlock());
  parts.push('');
  const b = BLOCKS[plan.dim];
  if (b) parts.push(b());
  else parts.push('（无该维度专属块）');
  parts.push('');
  parts.push('## 全公司极端值（可作案例，但不要点名羞辱）');
  parts.push(leaderBlock());
  parts.push('');
  parts.push('## 写作约束');
  parts.push('- 只能引用本文件出现的数字；需要新数字就省略，不要自己编。');
  parts.push('- 代码行数、token、AI 调用一律写「推算口径」，并说明不是真实计量。');
  parts.push('- 不推断人格、潜力、淘汰风险；九宫格只作为现状快照描述。');
  parts.push('- 每份报告 5 条 findings、3 条 counter、5 条 actions、3 条 boundaries、4–5 个 questions。');
  fs.writeFileSync(path.join(OUT, `${key}.md`), parts.join('\n'));
  count++;
}
console.log(`briefs → ${OUT} (${count})`);
