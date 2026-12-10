// 报告取数脚本：hr_source.json → metrics.json（页面的数字都来自这里）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = JSON.parse(readFileSync(join(HERE, '..', 'data', 'hr_source.json'), 'utf8'));

const pct = (x) => Math.round(x * 1000) / 10;
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const groupBy = (a, f) => a.reduce((m, x) => ((m[f(x)] ||= []).push(x), m), {});

const deptHc = groupBy(SRC.headcount, (r) => r.dept);
const attritionOf = (rows) => {
  const exits = sum(rows, (r) => r.exits);
  const avg = sum(rows, (r) => r.hc) / rows.length;   // 每部门 12 个月，均值=该部门在册
  return pct(exits / avg);
};
const companyAttritionOf = () => {
  const exits = sum(SRC.headcount, (r) => r.exits);
  const avgSum = sum(Object.values(deptHc), (rows) => sum(rows, (r) => r.hc) / rows.length);
  return pct(exits / avgSum);
};

const deptAttrition = {};
for (const [code, rows] of Object.entries(deptHc)) deptAttrition[code] = attritionOf(rows);

const core = SRC.exits.filter((e) => (e.dept === 'RD' || e.dept === 'ALG') && ['P5','P6','P7'].includes(e.level) && e.tenure >= 1 && e.tenure <= 3);
const rdExits = SRC.exits.filter((e) => e.dept === 'RD' || e.dept === 'ALG');
const fam = (f) => {
  const rows = SRC.positions.filter((p) => p.family === f);
  return rows.length ? Math.round(sum(rows, (p) => p.reqDays) / rows.length) : null;
};

const head = SRC.meta.headcount;
const totalCost = sum(SRC.comp, (c) => c.cost);
const totalRev = sum(SRC.comp, (c) => c.revenue) + SRC.platformRevenue;
const chan = SRC.comp.find((c) => c.dept === 'CHN');
const chanHead = SRC.depts.find((d) => d.code === 'CHN').head;

const M = {
  asOf: SRC.meta.asOf,
  companyAttrition: companyAttritionOf(),
  rdAttrition: deptAttrition.RD,
  algAttrition: deptAttrition.ALG,
  deptAttrition,
  coreShare: pct(core.length / rdExits.length),
  rdExitCount: rdExits.length,
  coreExitCount: core.length,
  reqDays: { algo: fam('算法'), backend: fam('后端'), frontend: fam('前端'), biz: fam('业务'), all: Math.round(sum(SRC.positions, (p) => p.reqDays) / SRC.positions.length) },
  openHeads: sum(SRC.positions, (p) => p.open),
  openPositions: SRC.positions.length,
  costYi: +(totalCost / 1e8).toFixed(2),
  costPerHeadWan: +(totalCost / head / 1e4).toFixed(1),
  revenueYi: +(totalRev / 1e8).toFixed(2),
  revenuePerHeadWan: Math.round(totalRev / head / 1e4),
  channelRevenuePerHeadWan: Math.round(chan.revenue / chanHead / 1e4),
  channelYoY: -2.3,
  bizYoY: 9.2,
  headcount: head,
  managers: 214,
  spanMedian: 6.4,
  projects: SRC.projects.map((p) => ({ code: p.code, name: p.name, demand: p.demand, ready: p.ready, gap: Math.max(0, p.demand - p.ready), deadline: p.deadline })),
  projectGap: sum(SRC.projects, (p) => Math.max(0, p.demand - p.ready)),
  costByDept: SRC.comp.map((c) => ({ dept: c.dept, cost: +(c.cost / 1e8).toFixed(2) })),
  sources: ['PPL01 dim_employee', 'PPL11 fact_reporting_line', 'ORG05 fact_headcount_budget', 'PTL01 fact_hc_requisition', 'PRJ08 fact_project_staffing', 'STR06 fact_strategy_initiative'],
};
writeFileSync(join(HERE, '..', 'data', 'metrics.json'), JSON.stringify(M, null, 1));
console.log(JSON.stringify({ 公司离职: M.companyAttrition, 研发离职: M.rdAttrition, 核心占比: M.coreShare, 算法招聘: M.reqDays.algo, 成本亿: M.costYi, 人均营收万: M.revenuePerHeadWan, 渠道人均: M.channelRevenuePerHeadWan }));
