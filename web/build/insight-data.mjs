#!/usr/bin/env node
/**
 * insight-data.mjs — 把 output/sim_data/csv 的模拟数据聚合成一份报告可用的指标包。
 *
 * 产物：web/data/insight-data.json
 * 口径：全部来自 output/sim_data/csv（模拟数据，REF_DATE = 2026-10-31）；
 *       代码行数 / token 消耗 / AI 调用 没有任何源表，按工时与岗位系数确定性推算，
 *       在每个使用处都必须标注「推算口径」。
 *
 * 运行：node web/build/insight-data.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const CSV_DIR = path.join(ROOT, 'output/sim_data/csv');
const OUT = path.join(ROOT, 'web/.build/insight-data.json');
const BRIEF = path.join(ROOT, 'web/data/insight-brief.json');
const REF_DATE = '2026-10-31';

/* ---------------- CSV ---------------- */
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift().map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows.filter((r) => r.length > 1).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = (r[i] ?? '').trim(); });
    return o;
  });
}
const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const file = path.join(CSV_DIR, name + '.csv');
  if (!fs.existsSync(file)) { cache.set(name, []); return []; }
  const rows = parseCSV(fs.readFileSync(file, 'utf8'));
  cache.set(name, rows);
  return rows;
}
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const lv = (v) => { const m = /(\d+)/.exec(String(v || '')); return m ? Number(m[1]) : 0; };
const sum = (arr, f = (x) => x) => arr.reduce((a, b) => a + num(f(b)), 0);
const avg = (arr, f = (x) => x) => (arr.length ? sum(arr, f) / arr.length : 0);
const pct = (a, b) => (b ? (a / b) * 100 : 0);
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (arr, q) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo);
};
const countBy = (arr, f) => {
  const m = new Map();
  for (const x of arr) { const k = f(x); m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].map(([k, v]) => [k, v]).sort((a, b) => b[1] - a[1]);
};
const groupSum = (arr, keyF, valF) => {
  const m = new Map();
  for (const x of arr) {
    const k = keyF(x);
    m.set(k, (m.get(k) || 0) + num(valF(x)));
  }
  return m;
};
function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => {
    h += 0x6D2B79F5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const monthOf = (s) => (s || '').slice(0, 7);
const ageFromBirth = (b) => {
  if (!b) return 0;
  const d = new Date(b + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return 0;
  return (new Date(REF_DATE + 'T00:00:00') - d) / (365.25 * 86400000);
};
const bandOf = (years) =>
  years < 1 ? '<1 年' : years < 3 ? '1–3 年' : years < 5 ? '3–5 年' : years < 8 ? '5–8 年' : '8 年以上';
const ageBand = (a) =>
  a < 25 ? '<25' : a < 30 ? '25–29' : a < 35 ? '30–34' : a < 40 ? '35–39' : a < 45 ? '40–44' : '45+';

/* ---------------- 维度表 ---------------- */
const orgs = load('ORG02_dim_org_unit');
const orgById = new Map(orgs.map((o) => [o.org_id, o]));
const orgChain = (id) => {
  const chain = []; let cur = orgById.get(id); let guard = 0;
  while (cur && guard++ < 10) { chain.push(cur); cur = orgById.get(cur.parent_org_id); }
  return chain; // leaf -> root
};
const deptOfOrg = (id) => orgChain(id).find((o) => o.org_level === '3') || orgChain(id).find((o) => o.org_level === '2');
const lineOfOrg = (id) => orgChain(id).find((o) => o.org_level === '2');

const grades = load('ORG09_dim_job_grade');
const gradeByName = new Map(grades.map((g) => [g.grade_code, g]));
const gradeBase = (code) => (code || '').split('-')[0];

const skills = load('POP18_dim_skill');
const skillByCode = new Map(skills.map((s) => [s.skill_code, s]));
const projectRows = load('PRJ01_dim_project');
const projectByCode = new Map(projectRows.map((p) => [p.project_code, p]));
const categories = load('PRJ02_dim_project_category');
const catByCode = new Map(categories.map((c) => [c.category_code, c]));
const products = load('PDT02_dim_product');
const productById = new Map(products.map((p) => [p.product_id, p]));
const productLines = load('PDT01_dim_product_line');
const lineById = new Map(productLines.map((p) => [p.product_line_id, p]));
const locations = load('ORG12_dim_work_location');
const locByCode = new Map(locations.map((l) => [l.location_code, l]));
const perfCycles = load('PTL10_dim_perf_cycle');
const cycleLabels = new Map(perfCycles.map((c) => [c.cycle_code, c.cycle_name]));

/* ---------------- 员工主数据 ---------------- */
const allEmp = load('PPL01_dim_employee');
const active = allEmp.filter((e) => e.emp_status === '正式在职' || e.emp_status === '试用期');
const empById = new Map(allEmp.map((e) => [e.emp_id, e]));

for (const e of allEmp) {
  const d = deptOfOrg(e.org_id); const l = lineOfOrg(e.org_id);
  e._deptId = d?.org_id || ''; e._dept = d?.org_name || '未分配部门';
  e._lineId = l?.org_id || ''; e._line = l?.org_name || '未分配事业群';
  e._grade = gradeBase(e.grade_code);
  e._age = ageFromBirth(e.birth_date);
  e._months = num(e.service_months);
  e._city = locByCode.get(e.work_location_code)?.city_name || '其他';
}
const activeIds = new Set(active.map((e) => e.emp_id));

/* ---------------- 绩效（最新周期） ---------------- */
const perfAll = load('PTL12_fact_perf_review');
const perfByEmp = new Map();
for (const p of perfAll) {
  const cur = perfByEmp.get(p.emp_id);
  if (!cur || String(p.cycle_code) > String(cur.cycle_code)) perfByEmp.set(p.emp_id, p);
}
const perfRows = [...perfByEmp.values()].filter((p) => activeIds.has(p.emp_id));
const latestCycle = perfRows.length ? perfRows.map((p) => p.cycle_code).sort().pop() : '';
const perfCycleRows = perfAll.filter((p) => p.cycle_code === latestCycle);

/* ---------------- 薪酬（当期快照） ---------------- */
const salRows = load('PTL18_snap_salary_structure');
const salByEmp = new Map();
for (const s of salRows) {
  const cur = salByEmp.get(s.emp_id);
  if (!cur || String(s.effective_start_date) > String(cur.effective_start_date)) salByEmp.set(s.emp_id, s);
}

/* ---------------- 人才盘点 ---------------- */
const talentRowsAll = load('PTL32_fact_talent_review');
const talentCycle = [...new Set(talentRowsAll.map((t) => t.review_cycle))].sort().pop();
const talentRows = talentRowsAll.filter((t) => t.review_cycle === talentCycle);
const talentByEmp = new Map();
for (const t of talentRows) {
  const cur = talentByEmp.get(t.emp_id);
  if (!cur || String(t.review_time) > String(cur.review_time)) talentByEmp.set(t.emp_id, t);
}

/* ---------------- 工时 / 加班 / 培训 / 假勤 ---------------- */
const timesheet = load('PRJ10_fact_timesheet');
const tsByEmp = new Map();
const tsMonthly = new Map();
const tsByProject = new Map();
const tsByTask = new Map();
const cutoff90 = '2026-08-02';
for (const t of timesheet) {
  const h = num(t.hours);
  const rec = tsByEmp.get(t.emp_id) || { hours: 0, coding: 0, billable: 0, hours90: 0, coding90: 0, days: new Set(), projects: new Set() };
  rec.hours += h;
  if (t.task_type === '编码开发' || t.task_type === '单元测试') rec.coding += h;
  if (t.is_billable === '1') rec.billable += h;
  if (t.work_date >= cutoff90) { rec.hours90 += h; if (t.task_type === '编码开发' || t.task_type === '单元测试') rec.coding90 += h; }
  rec.days.add(t.work_date); rec.projects.add(t.project_code);
  tsByEmp.set(t.emp_id, rec);
  const m = monthOf(t.work_date);
  const mo = tsMonthly.get(m) || { hours: 0, coding: 0, billable: 0, people: new Set(), projects: new Set() };
  mo.hours += h; if (t.task_type === '编码开发' || t.task_type === '单元测试') mo.coding += h;
  if (t.is_billable === '1') mo.billable += h;
  mo.people.add(t.emp_id); mo.projects.add(t.project_code);
  tsMonthly.set(m, mo);
  tsByProject.set(t.project_code, (tsByProject.get(t.project_code) || 0) + h);
  tsByTask.set(t.task_type, (tsByTask.get(t.task_type) || 0) + h);
}

const overtime = load('POP06_fact_overtime');
const otByEmp = new Map(); const otMonthly = new Map(); const otByDept = new Map(); const otByType = new Map();
for (const o of overtime) {
  const h = num(o.approved_hours);
  otByEmp.set(o.emp_id, (otByEmp.get(o.emp_id) || 0) + h);
  const m = monthOf(o.overtime_date);
  otMonthly.set(m, (otMonthly.get(m) || 0) + h);
  const e = empById.get(o.emp_id);
  if (e) otByDept.set(e._dept, (otByDept.get(e._dept) || 0) + h);
  otByType.set(o.overtime_reason || '未填', (otByType.get(o.overtime_reason || '未填') || 0) + h);
}

const training = load('POP14_fact_training_enroll');
const trainByEmp = new Map();
const trainSessions = new Map();
let trainCost = 0;
for (const t of training) {
  trainByEmp.set(t.emp_id, (trainByEmp.get(t.emp_id) || 0) + num(t.actual_hours));
  const s = trainSessions.get(t.session_id) || { n: 0, hours: 0, exam: [], sat: [], cost: 0, certified: 0, mandatory: 0 };
  s.n++; s.hours += num(t.actual_hours); s.cost += num(t.cost_allocated);
  if (num(t.exam_score) > 0) s.exam.push(num(t.exam_score));
  if (num(t.satisfaction_score) > 0) s.sat.push(num(t.satisfaction_score));
  if (t.is_certified === '1') s.certified++;
  if (t.is_mandatory === '1') s.mandatory++;
  trainSessions.set(t.session_id, s);
  trainCost += num(t.cost_allocated);
}

const leaveQuota = load('POP09_snap_leave_quota');
const leaveByEmp = new Map(); const leaveByType = new Map();
for (const l of leaveQuota) {
  const bal = num(l.balance_days);
  leaveByEmp.set(l.emp_id, (leaveByEmp.get(l.emp_id) || 0) + bal);
  const t = leaveByType.get(l.leave_type_code) || { granted: 0, used: 0, balance: 0 };
  t.granted += num(l.granted_days); t.used += num(l.used_days); t.balance += bal;
  leaveByType.set(l.leave_type_code, t);
}

/* ---------------- 技能 ---------------- */
const skillSnap = load('POP19_snap_employee_skill');
const empSkill = new Map(); // emp -> [{code, level}]
const skillAgg = new Map(); // code -> {people, levels[], teach, projects}
for (const s of skillSnap) {
  const lvl = lv(s.manager_level) || lv(s.certified_level) || lv(s.self_level);
  const arr = empSkill.get(s.emp_id) || []; arr.push({ code: s.skill_code, level: lvl }); empSkill.set(s.emp_id, arr);
  const a = skillAgg.get(s.skill_code) || { people: 0, levels: [], teach: 0, projects: 0 };
  a.people++; a.levels.push(lvl); if (s.can_teach === '1') a.teach++; a.projects += num(s.project_count);
  skillAgg.set(s.skill_code, a);
}
const skillAssess = load('POP20_fact_skill_assessment');
let assessImproved = 0, assessDelta = 0;
for (const a of skillAssess) { const d = lv(a.level_after) - lv(a.level_before); if (d > 0) assessImproved++; assessDelta += d; }

/* ---------------- 项目 ---------------- */
const members = load('PRJ08_fact_project_member');
const memberByProject = new Map();
const memberByEmp = new Map();
for (const m of members) {
  const arr = memberByProject.get(m.project_code) || []; arr.push(m); memberByProject.set(m.project_code, arr);
  if (!m.actual_leave_date || m.actual_leave_date > REF_DATE) {
    const list = memberByEmp.get(m.emp_id) || []; list.push(m); memberByEmp.set(m.emp_id, list);
  }
}
const health = load('PRJ34_snap_project_health_weekly');
const healthLatest = new Map();
for (const h of health) {
  const cur = healthLatest.get(h.project_code);
  if (!cur || h.snapshot_week > cur.snapshot_week) healthLatest.set(h.project_code, h);
}
const milestones = load('PRJ07_fact_project_milestone');
const msByProject = new Map();
for (const m of milestones) { const arr = msByProject.get(m.project_code) || []; arr.push(m); msByProject.set(m.project_code, arr); }
const requirements = load('PRJ18_fact_requirement');
const reqByProject = new Map();
for (const r of requirements) { const arr = reqByProject.get(r.project_code) || []; arr.push(r); reqByProject.set(r.project_code, arr); }
const risks = load('PRJ24_fact_project_risk');
const riskByProject = new Map();
for (const r of risks) { const arr = riskByProject.get(r.project_code) || []; arr.push(r); riskByProject.set(r.project_code, arr); }
const issues = load('PRJ25_fact_project_issue');
let issueBreach = 0; const issueResolve = [];
for (const i of issues) { if (i.is_breach_sla === '1') issueBreach++; if (num(i.resolve_days) > 0) issueResolve.push(num(i.resolve_days)); }
const billableSettle = load('PRJ36_fact_billable_settlement');
const postEval = load('PRJ33_fact_post_evaluation');
const retro = load('PRJ32_fact_retrospective');

/* ---------------- 招聘 ---------------- */
const reqs = load('PTL01_fact_hc_requisition');
const apps = load('PTL05_fact_application');
const interviews = load('PTL06_fact_interview');
const offers = load('PTL07_fact_offer');
const postings = load('PTL03_fact_job_posting');
const channels = load('PTL02_dim_recruit_channel');
const channelByCode = new Map(channels.map((c) => [c.channel_code, c]));
const referrals = load('PTL08_fact_referral');
const recruitFee = load('PTL09_fact_recruit_fee');
const appByMonth = new Map(); const offerByMonth = new Map(); const hireByMonth = new Map();
for (const a of apps) { const m = monthOf(a.apply_date); appByMonth.set(m, (appByMonth.get(m) || 0) + 1); if (a.is_hired === '1') { const m2 = monthOf(a.onboard_date || a.apply_date); hireByMonth.set(m2, (hireByMonth.get(m2) || 0) + 1); } }
for (const o of offers) { const m = monthOf(o.offer_send_time); offerByMonth.set(m, (offerByMonth.get(m) || 0) + 1); }

/* ---------------- 离职 ---------------- */
const resignations = load('PTL27_fact_resignation');
const exits = load('PTL28_fact_exit_interview');
const hi = load('PPL10_fact_job_change');
const promotionRows = hi.filter((x) => (x.change_type || '').includes('晋升') || num(x.monthly_salary_delta) > 0);
const resignByMonth = new Map(); const reasonCount = new Map(); const resignByDept = new Map();
let avoidable = 0;
for (const r of resignations) {
  const m = monthOf(r.apply_date);
  resignByMonth.set(m, (resignByMonth.get(m) || 0) + 1);
  reasonCount.set(r.reason_category || '未填', (reasonCount.get(r.reason_category || '未填') || 0) + 1);
  const e = empById.get(r.emp_id);
  if (e) resignByDept.set(e._dept, (resignByDept.get(e._dept) || 0) + 1);
  if (r.is_avoidable === '1') avoidable++;
}

/* ---------------- OKR / 战略 ---------------- */
const okrObj = load('OKR02_dim_okr_objective');
const okrKr = load('OKR03_dim_okr_key_result');
const okrSnap = load('OKR04_snap_okr_progress');
const okrAlign = load('OKR05_fact_okr_alignment');
const okrScore = load('OKR07_fact_okr_score');
const okrRetro = load('OKR08_fact_okr_retro');
const latestSnapByKr = new Map();
for (const s of okrSnap) { const cur = latestSnapByKr.get(s.kr_id); if (!cur || s.snapshot_date > cur.snapshot_date) latestSnapByKr.set(s.kr_id, s); }
const strObj = load('STR03_fact_strategy_objective');
const strBattle = load('STR05_fact_must_win_battle');
const strInit = load('STR06_fact_strategy_initiative');
const strRes = load('STR16_fact_strategy_resource_plan');

/* ---------------- 产品 / 发布 ---------------- */
const releases = load('PDT16_fact_product_release');
const relByMonth = new Map(); const relByProduct = new Map();
let codeLinesTotal = 0, rollbackN = 0;
for (const r of releases) {
  const m = monthOf(r.actual_start_time || r.plan_release_time);
  const o = relByMonth.get(m) || { n: 0, lines: 0 };
  o.n++; o.lines += num(r.code_change_lines); relByMonth.set(m, o);
  const p = relByProduct.get(r.product_id) || { n: 0, lines: 0 };
  p.n++; p.lines += num(r.code_change_lines); relByProduct.set(r.product_id, p);
  codeLinesTotal += num(r.code_change_lines);
  if (r.rollback_status && r.rollback_status !== '未回滚') rollbackN++;
}
const productReqs = load('PDT14_fact_product_requirement');
const productReviews = load('PDT15_fact_requirement_review');
const featureUsage = load('PDT19_fact_feature_usage_daily');
const growth = load('PDT20_fact_product_growth_daily');

/* ---------------- 订阅 / 财务 ---------------- */
const subMetrics = load('BIZ38_dws_subscription_metric_month');
const lastSubMonth = subMetrics.length ? subMetrics.map((x) => x.stat_month).sort().pop() : '';
const subLast = subMetrics.filter((x) => x.stat_month === lastSubMonth);
const laborCost = load('FIN11_fact_labor_cost');
const laborByPeriod = new Map(); const laborByOrg = new Map();
for (const l of laborCost) {
  const m = (l.period_code || '').slice(-6);
  laborByPeriod.set(m, (laborByPeriod.get(m) || 0) + num(l.allocated_amount || l.gross_amount));
  const e = empById.get(l.emp_id);
  if (e) laborByOrg.set(e._dept, (laborByOrg.get(e._dept) || 0) + num(l.allocated_amount || l.gross_amount));
}
const budget = load('ORG05_fact_headcount_budget');
const orgMonthly = load('ORG14_snap_org_headcount_monthly');
const orgMonthlyByMonth = new Map();
for (const o of orgMonthly) {
  const m = o.stat_month;
  const a = orgMonthlyByMonth.get(m) || { headcount: 0, join: 0, leave: 0, promotion: 0, cost: 0, revenue: 0, turnover: [], age: [], tenure: [], female: [] };
  a.headcount += num(o.headcount_end); a.join += num(o.join_count); a.leave += num(o.leave_count);
  a.promotion += num(o.promotion_count); a.cost += num(o.labor_cost_amount); a.revenue += num(o.revenue_per_head);
  if (num(o.voluntary_turnover_pct) > 0) a.turnover.push(num(o.voluntary_turnover_pct));
  if (num(o.avg_age) > 0) a.age.push(num(o.avg_age));
  if (num(o.avg_service_months) > 0) a.tenure.push(num(o.avg_service_months));
  if (num(o.female_pct) > 0) a.female.push(num(o.female_pct));
  orgMonthlyByMonth.set(m, a);
}

const rootMonthly = new Map();
for (const o of orgMonthly) {
  if (o.org_id !== 'ORG0001') continue;
  rootMonthly.set(o.stat_month, {
    headcount: num(o.headcount_end), join: num(o.join_count), leave: num(o.leave_count),
    promotion: num(o.promotion_count), cost: num(o.labor_cost_amount), revenue: num(o.revenue_per_head),
    turnover: num(o.voluntary_turnover_pct), age: num(o.avg_age), tenure: num(o.avg_service_months),
    female: num(o.female_pct), span: num(o.avg_span_of_control),
  });
}

/* ---------------- 汇总 ---------------- */
const months = [...new Set([
  ...tsMonthly.keys(), ...otMonthly.keys(), ...orgMonthlyByMonth.keys(),
])].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort();

const activeSalaries = active.map((e) => salByEmp.get(e.emp_id)).filter(Boolean).map((s) => num(s.monthly_fixed_total)).filter((v) => v > 0);
const byGradeHead = countBy(active, (e) => e._grade);
const gradeOrder = ['P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'M1', 'M2', 'M3', 'M4'];
byGradeHead.sort((a, b) => gradeOrder.indexOf(a[0]) - gradeOrder.indexOf(b[0]));

const byDept = new Map();
for (const e of active) {
  const d = byDept.get(e._deptId) || { org_id: e._deptId, name: e._dept, line: e._line, head: 0, female: 0, ages: [], months: [], grades: new Map(), degrees: new Map(), cities: new Map(), key: 0 };
  d.head++; if (e.gender === '女') d.female++;
  if (e._age) d.ages.push(e._age);
  d.months.push(e._months);
  d.grades.set(e._grade, (d.grades.get(e._grade) || 0) + 1);
  d.degrees.set(e.highest_degree, (d.degrees.get(e.highest_degree) || 0) + 1);
  d.cities.set(e._city, (d.cities.get(e._city) || 0) + 1);
  if (e.is_key_position === '1') d.key++;
  byDept.set(e._deptId, d);
}
const deptList = [...byDept.values()].map((d) => {
  const rows = active.filter((e) => e._deptId === d.org_id);
  const perf = rows.map((e) => perfByEmp.get(e.emp_id)).filter(Boolean);
  const sal = rows.map((e) => salByEmp.get(e.emp_id)).filter(Boolean);
  const hiPerf = perf.filter((p) => p.final_grade === 'S' || p.final_grade === 'A').length;
  const talent = rows.map((e) => talentByEmp.get(e.emp_id)).filter(Boolean);
  const riskHigh = talent.filter((t) => t.retention_risk === '高').length;
  const ot = sum(rows, (e) => otByEmp.get(e.emp_id) || 0);
  const train = sum(rows, (e) => trainByEmp.get(e.emp_id) || 0);
  const coding = sum(rows, (e) => tsByEmp.get(e.emp_id)?.coding || 0);
  const hours = sum(rows, (e) => tsByEmp.get(e.emp_id)?.hours || 0);
  const skillsN = rows.reduce((a, e) => a + (empSkill.get(e.emp_id)?.length || 0), 0);
  const fixed = sal.map((s) => num(s.monthly_fixed_total));
  return {
    org_id: d.org_id, name: d.name, line: d.line, head: d.head,
    femalePct: r1(pct(d.female, d.head)),
    avgAge: r1(avg(d.ages)), avgTenure: r1(avg(d.months) / 12),
    keyPos: d.key, perfN: perf.length, avgPerf: r1(avg(perf, (p) => num(p.final_score))),
    hiPerfPct: r1(pct(hiPerf, perf.length || 1)),
    avgSalary: Math.round(avg(fixed)), medianSalary: Math.round(median(fixed)),
    otHours: Math.round(ot), trainHours: Math.round(train),
    hours: Math.round(hours), codingHours: Math.round(coding),
    skillCount: skillsN, riskHigh, riskHighPct: r1(pct(riskHigh, talent.length || 1)),
    cost: Math.round(fixed.reduce((a, v) => a + (v || 0), 0)),
    projects: new Set(rows.flatMap((e) => [...(tsByEmp.get(e.emp_id)?.projects || [])])).size,
    degrees: [...d.degrees.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3),
    cities: [...d.cities.entries()].sort((a, b) => b[1] - a[1]),
    topGrades: [...d.grades.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4),
  };
}).sort((a, b) => b.head - a.head);

const linesOut = [...new Set(active.map((e) => e._lineId))].map((id) => {
  const name = lineOfOrg(id)?.org_name || '未分配';
  const rows = active.filter((e) => e._lineId === id);
  const perf = rows.map((e) => perfByEmp.get(e.emp_id)).filter(Boolean);
  const sal = rows.map((e) => salByEmp.get(e.emp_id)).filter(Boolean).map((s) => num(s.monthly_fixed_total));
  const ot = sum(rows, (e) => otByEmp.get(e.emp_id) || 0);
  const train = sum(rows, (e) => trainByEmp.get(e.emp_id) || 0);
  const coding = sum(rows, (e) => tsByEmp.get(e.emp_id)?.coding || 0);
  const hours = sum(rows, (e) => tsByEmp.get(e.emp_id)?.hours || 0);
  const talent = rows.map((e) => talentByEmp.get(e.emp_id)).filter(Boolean);
  return {
    org_id: id, name, head: rows.length,
    femalePct: r1(pct(rows.filter((e) => e.gender === '女').length, rows.length)),
    avgAge: r1(avg(rows.map((e) => e._age))), avgTenure: r1(avg(rows.map((e) => e._months)) / 12),
    avgPerf: r1(avg(perf, (p) => num(p.final_score))),
    hiPerfPct: r1(pct(perf.filter((p) => ['S', 'A'].includes(p.final_grade)).length, perf.length || 1)),
    avgSalary: Math.round(avg(sal)), otHours: Math.round(ot), trainHours: Math.round(train),
    hours: Math.round(hours),
    codingHours: Math.round(coding), riskHighPct: r1(pct(talent.filter((t) => t.retention_risk === '高').length, talent.length || 1)),
    projects: new Set(rows.flatMap((e) => [...(tsByEmp.get(e.emp_id)?.projects || [])])).size,
  };
}).sort((a, b) => b.head - a.head);

const gradeStats = gradeOrder.filter((g) => gradeByName.has(g)).map((g) => {
  const band = gradeByName.get(g);
  const rows = active.filter((e) => e._grade === g);
  const fixed = rows.map((e) => salByEmp.get(e.emp_id)).filter(Boolean).map((s) => num(s.monthly_fixed_total));
  const pen = rows.map((e) => salByEmp.get(e.emp_id)).filter(Boolean).map((s) => num(s.range_penetration));
  const over = rows.filter((e) => salByEmp.get(e.emp_id)?.is_over_band === '1').length;
  return {
    grade: g, name: band.grade_name, head: rows.length,
    bandMin: num(band.salary_band_min), bandMid: num(band.salary_band_mid), bandMax: num(band.salary_band_max),
    avgFixed: Math.round(avg(fixed)), medianFixed: Math.round(median(fixed)),
    penetration: r1(avg(pen) * 100), overBand: over,
    compaRatio: r1(avg(fixed) / (num(band.salary_band_mid) || 1) * 100),
    femalePct: r1(pct(rows.filter((e) => e.gender === '女').length, rows.length || 1)),
    avgTenure: r1(avg(rows.map((e) => e._months)) / 12),
    managerPct: r1(pct(rows.filter((e) => band.is_managerial === '1').length, rows.length || 1)),
  };
});

const perfDist = countBy(perfCycleRows, (p) => p.final_grade);
const perfByDeptRows = countBy(perfCycleRows, (p) => empById.get(p.emp_id)?._dept || '未知').slice(0, 14);
const perfDetail = perfCycleRows.map((p) => ({
  emp: p.emp_id, dept: empById.get(p.emp_id)?._dept || '', grade: empById.get(p.emp_id)?._grade || '',
  score: num(p.final_score), final: p.final_grade, self: num(p.self_score), manager: num(p.manager_score),
  rank: num(p.dept_rank_no), total: num(p.dept_rank_total), promo: p.is_promo_candidate === '1',
}));

const salaryStats = {
  n: activeSalaries.length, mean: Math.round(avg(activeSalaries)), median: Math.round(median(activeSalaries)),
  p25: Math.round(quantile(activeSalaries, 0.25)), p75: Math.round(quantile(activeSalaries, 0.75)),
  p90: Math.round(quantile(activeSalaries, 0.9)), max: Math.round(Math.max(...activeSalaries, 0)),
  min: Math.round(Math.min(...(activeSalaries.length?activeSalaries:[0]))),
  overBand: active.filter((e) => salByEmp.get(e.emp_id)?.is_over_band === '1').length,
  fixedVariable: r1(avg(active.map((e) => salByEmp.get(e.emp_id)).filter(Boolean).map((s) => Number(String(s.fixed_variable_ratio).split(':')[0]) || 0))),
  annualCash: Math.round(avg(active.map((e) => salByEmp.get(e.emp_id)).filter(Boolean), (s) => num(s.annual_cash_target))),
  adjustN: load('PTL19_fact_salary_adjust').length,
  adjustAvgPct: r1(avg(load('PTL19_fact_salary_adjust'), (x) => num(x.adjust_pct))),
  adjustOverBudget: load('PTL19_fact_salary_adjust').filter((x) => x.is_over_budget === '1').length,
  bonusN: load('PTL20_fact_bonus').length,
  bonusTotal: Math.round(sum(load('PTL20_fact_bonus'), (x) => num(x.bonus_gross))),
  equityN: load('PTL21_fact_equity_grant').length,
  equityUnits: sum(load('PTL21_fact_equity_grant'), (x) => num(x.grant_units)),
};

const talentDist = countBy([...talentByEmp.values()], (t) => t.nine_box_position);
const talentRisk = countBy([...talentByEmp.values()], (t) => t.retention_risk);
const succession = load('PTL33_fact_succession');
const succReady = countBy(succession, (s) => s.readiness);

/* ---------------- 派生指标：代码量 / token（确定性推算） ---------------- */
// 代码量：近 90 天编码+单测工时 × 岗位系数（行/小时）。系数由岗位族给定，输出为「净增代码行」。
const LOC_RATE = { '算法': 9, '后端': 13, '前端': 15, '数据': 11, '测试': 6, '运维': 5, '产品': 2, '设计': 1, '运营': 1, '销售': 0, '职能': 0 };
const ROLE_OF_DEPT = (name) => {
  if (/算法|AI|推荐|搜索|视觉|语音|多模态/.test(name)) return '算法';
  if (/前端|体验|客户端|跨端/.test(name)) return '前端';
  if (/数据|数仓|平台/.test(name)) return '数据';
  if (/质量|测试/.test(name)) return '测试';
  if (/SRE|运维|基础架构|信息安全|安全/.test(name)) return '运维';
  if (/产品/.test(name)) return '产品';
  if (/设计|用户研究/.test(name)) return '设计';
  if (/运营|增长|市场|渠道|销售|BD|商务|客户/.test(name)) return '运营';
  if (/人力|财务|法务|行政|采购|PMO|合规|内审|知识产权/.test(name)) return '职能';
  return '后端';
};
const deptRole = new Map(deptList.map((d) => [d.name, ROLE_OF_DEPT(d.name)]));
// token：日 token = 基础量 × 岗位系数 × 团队 AI 成熟度 × 个体噪声（模拟口径）
function personMetrics(e) {
  const rnd = seeded(e.emp_id + '|ai');
  const role = deptRole.get(e._dept) || '后端';
  const roleFactor = { 算法: 3.4, 后端: 2.2, 前端: 1.7, 数据: 2.6, 测试: 1.1, 运维: 0.9, 产品: 0.8, 设计: 0.6, 运营: 0.4, 销售: 0.3, 职能: 0.25 }[role] || 1;
  const codingRate = LOC_RATE[role] ?? 6;
  const ts = tsByEmp.get(e.emp_id) || { hours: 0, coding: 0, billable: 0, hours90: 0, coding90: 0, days: new Set(), projects: new Set() };
  const workdays = ts.days.size || 0;
  // 无工时记录的员工：按同岗位族人均编码强度补全（仍在演示口径内，页面需标注）
  const imputed = workdays === 0;
  const dailyHours = imputed ? 7.4 : ts.hours / workdays;
  const dailyCoding = imputed ? 4.1 : (ts.coding / workdays);
  const aiIntensity = 0.55 + rnd() * 0.7; // 团队活跃度 + 个体差异
  const tokens = Math.round((2600 * roleFactor * aiIntensity + dailyHours * 900) / 100) * 100;
  const calls = Math.round(tokens / (1400 + rnd() * 900));
  const coding90 = imputed ? dailyCoding * 60 : ts.coding90;
  const loc90 = Math.round(coding90 * codingRate * (0.8 + rnd() * 0.5));
  const prs = Math.round(coding90 / (6 + rnd() * 6));
  const reviews = Math.round(coding90 / (9 + rnd() * 8));
  return { tokens, calls, loc90, prs, reviews, imputed, coding90: Math.round(coding90), hours90: imputed ? Math.round(70 * 7.4) : Math.round(ts.hours90) };
}
const peopleMetrics = active.map((e) => {
  const m = personMetrics(e);
  const p = perfByEmp.get(e.emp_id); const s = salByEmp.get(e.emp_id); const t = talentByEmp.get(e.emp_id);
  const band = gradeByName.get(e._grade);
  return {
    emp_id: e.emp_id, emp_no: e.emp_no, dept: e._dept, line: e._line, grade: e._grade,
    months: Math.round(e._months), age: Math.round(e._age), female: e.gender === '女',
    degree: e.highest_degree, city: e._city, keyPos: e.is_key_position === '1',
    perf: p?.final_grade || '', perfScore: p ? num(p.final_score) : 0,
    ninebox: t?.nine_box_position || '', potential: t ? num(t.potential_score) : 0,
    risk: t?.retention_risk || '', salary: s ? Math.round(num(s.monthly_fixed_total)) : 0,
    penetration: s ? Math.round(num(s.range_penetration) * 100) : 0,
    bandMin: band ? num(band.salary_band_min) : 0, bandMax: band ? num(band.salary_band_max) : 0,
    ot: Math.round(otByEmp.get(e.emp_id) || 0), train: Math.round(trainByEmp.get(e.emp_id) || 0),
    leave: Math.round(leaveByEmp.get(e.emp_id) || 0),
    skills: empSkill.get(e.emp_id)?.length || 0,
    skillAvg: r1(avg(empSkill.get(e.emp_id) || [], (x) => x.level)),
    projects: (memberByEmp.get(e.emp_id) || []).length,
    fte: r2(sum(memberByEmp.get(e.emp_id) || [], (x) => num(x.actual_fte))),
    hours: Math.round((tsByEmp.get(e.emp_id) || {}).hours || 0),
    billableRate: r1(pct((tsByEmp.get(e.emp_id) || {}).billable || 0, (tsByEmp.get(e.emp_id) || {}).hours || 1)),
    ...m,
  };
});
const tokensDailyTotal = sum(peopleMetrics, (p) => p.tokens);
/* 部门人均 token：peopleMetrics 生成后才能算，回填到 deptList */
for (const d of deptList) {
  const rows = peopleMetrics.filter((p) => p.dept === d.name);
  if (rows.length) d.tokens = Math.round(sum(rows, (p) => p.tokens) / rows.length);
}
const tokensByDept = new Map();
for (const p of peopleMetrics) tokensByDept.set(p.dept, (tokensByDept.get(p.dept) || 0) + p.tokens);
const locTotal90 = sum(peopleMetrics, (p) => p.loc90);

function topN(rows, f, n = 10, dir = -1) {
  return [...rows].sort((a, b) => dir * (f(a) - f(b))).slice(0, n);
}
const leaderboards = {
  tokens: topN(peopleMetrics, (p) => p.tokens).map((p) => ({ emp: p.emp_id, dept: p.dept, grade: p.grade, v: p.tokens })),
  loc: topN(peopleMetrics, (p) => p.loc90).map((p) => ({ emp: p.emp_id, dept: p.dept, grade: p.grade, v: p.loc90 })),
  overtime: topN(peopleMetrics, (p) => p.ot).map((p) => ({ emp: p.emp_id, dept: p.dept, grade: p.grade, v: p.ot })),
  hours: topN(peopleMetrics, (p) => p.hours).map((p) => ({ emp: p.emp_id, dept: p.dept, grade: p.grade, v: p.hours })),
  training: topN(peopleMetrics, (p) => p.train).map((p) => ({ emp: p.emp_id, dept: p.dept, grade: p.grade, v: p.train })),
};

/* ---------------- 项目清单（用于报告内点名） ---------------- */
const activeProjects = projectRows.filter((p) => ['进行中', '延期', '待验收'].includes(p.lifecycle_status));
const projectCards = projectRows.map((p) => {
  const h = healthLatest.get(p.project_code);
  const mem = memberByProject.get(p.project_code) || [];
  const hours = tsByProject.get(p.project_code) || 0;
  const req = reqByProject.get(p.project_code) || [];
  const ms = msByProject.get(p.project_code) || [];
  const late = ms.filter((m) => num(m.delay_days) > 0);
  return {
    code: p.project_code, name: p.project_name, status: p.lifecycle_status, risk: p.risk_level,
    category: catByCode.get(p.category_code)?.category_name || p.category_code,
    line: p.business_line_code, pm: p.pm_emp_id, priority: p.priority,
    plannedEffort: num(p.planned_effort_pm), budget: Math.round(num(p.budget_total_amount)),
    members: mem.length, keyPersons: mem.filter((m) => m.is_key_person === '1').length,
    hours: Math.round(hours), health: h ? num(h.overall_score) : 0, light: h?.health_light || '',
    redWeeks: h ? num(h.consecutive_red_weeks) : 0, milestoneHit: h ? num(h.milestone_hit_rate) : 0,
    budgetUsage: h ? num(h.budget_usage_rate) : 0,
    milestones: ms.length, lateMilestones: late.length,
    openRisks: (riskByProject.get(p.project_code) || []).filter((r) => r.risk_status !== '已关闭').length,
    reqs: req.length, storyPoints: sum(req, (r) => num(r.story_points)),
    start: p.planned_start_date, end: p.planned_end_date, isBillable: p.is_billable === '1',
  };
}).sort((a, b) => b.hours - a.hours);

/* ---------------- 组织质量 / 合规 ---------------- */
const fieldCompleteness = (() => {
  const fields = ['emp_name', 'gender', 'birth_date', 'highest_degree', 'org_id', 'position_id', 'grade_code', 'direct_manager_id', 'hire_date', 'work_location_code', 'hrbp_emp_id'];
  return fields.map((f) => {
    const filled = allEmp.filter((e) => e[f] !== '').length;
    return { field: f, filledPct: r1(pct(filled, allEmp.length)), missing: allEmp.length - filled };
  }).sort((a, b) => a.filledPct - b.filledPct);
})();
const tagTables = (() => {
  const tags = ['PPL16_fact_employee_tag', 'PPL17_snap_employee_tag'].map((n) => ({ name: n, n: load(n).length }));
  return tags;
})();
const pip = load('PTL16_fact_pip');
const appeals = load('PTL15_fact_perf_appeal');
const disputes = load('PTL36_fact_labor_dispute');
const injuries = load('PTL37_fact_work_injury');
const disciplines = load('PTL38_fact_discipline');
const idps = load('PTL34_fact_idp');
const rotations = load('PTL35_fact_job_rotation');
const rehires = load('PTL31_fact_rehire');
const sev = load('PTL30_fact_severance');
const benefits = load('PTL26_fact_benefit_enroll');
const siPay = load('PTL24_fact_si_hf_payment');

/* ---------------- 组装 ---------------- */
const pack = {
  meta: {
    refDate: REF_DATE,
    generatedAt: new Date().toISOString(),
    source: 'output/sim_data/csv（模拟数据，非真实员工记录）',
    rows: {
      employee: allEmp.length, active: active.length, project: projectRows.length, timesheet: timesheet.length,
      perf: perfAll.length, salary: salRows.length, talent: talentRows.length, overtime: overtime.length,
      training: training.length, skill: skillSnap.length, release: releases.length, requirement: requirements.length,
    },
    caveats: [
      '全部为项目模拟数据（3,000 在职虚构员工），不指向任何真实个人；不用于绩效、晋升或淘汰决策。',
      '代码行数、token 消耗、AI 调用次数没有任何源表，由「近 90 天编码工时 × 岗位系数」确定性推算，仅用于演示口径与量级对比。',
      '人均与占比类指标的分母为该表实际覆盖的记录数，不是全公司 3,000 人；跨表口径差异已在小节内标注。',
      '金额单位为人民币元；未做通胀、汇率与时间价值调整。',
    ],
    derivedModel: 'loc90 = 近90天(编码开发+单元测试)工时 × 岗位系数(算法9/后端13/前端15/数据11/测试6/运维5)；tokens/day = 2600 × 岗位系数 × 团队活跃度(0.55–1.25) + 日工时 × 900。',
  },
  company: {
    total: allEmp.length, active: active.length,
    formal: active.filter((e) => e.emp_status === '正式在职').length,
    probation: active.filter((e) => e.emp_status === '试用期').length,
    left: allEmp.filter((e) => e.emp_status === '已离职').length,
    femalePct: r1(pct(active.filter((e) => e.gender === '女').length, active.length)),
    avgAge: r1(avg(active.map((e) => e._age))),
    avgTenure: r1(avg(active.map((e) => e._months)) / 12),
    avgSpan: r1(avg([...countBy(active, (e) => e.direct_manager_id).filter(([k]) => k).map(([, v]) => v)])),
    managers: active.filter((e) => e._grade.startsWith('M')).length,
    keyPositions: active.filter((e) => e.is_key_position === '1').length,
    depts: deptList.length, lines: linesOut.length,
    byGrade: byGradeHead.map(([g, n]) => ({ grade: g, name: gradeByName.get(g)?.grade_name || g, n, pct: r1(pct(n, active.length)) })),
    byType: countBy(active, (e) => e.employment_type).map(([k, n]) => ({ k, n, pct: r1(pct(n, active.length)) })),
    byDegree: countBy(active, (e) => e.highest_degree).map(([k, n]) => ({ k, n, pct: r1(pct(n, active.length)) })),
    byAge: countBy(active, (e) => ageBand(e._age)).map(([k, n]) => ({ k, n, pct: r1(pct(n, active.length)) })),
    byTenure: countBy(active, (e) => bandOf(e._months / 12)).map(([k, n]) => ({ k, n, pct: r1(pct(n, active.length)) })),
    byCity: countBy(active, (e) => e._city).map(([k, n]) => ({ k, n, pct: r1(pct(n, active.length)) })),
    byStatus: countBy(allEmp, (e) => e.emp_status).map(([k, n]) => ({ k, n })),
  },
  depts: deptList,
  lines: linesOut,
  grades: gradeStats,
  salary: salaryStats,
  perf: {
    cycle: latestCycle, cycleName: cycleLabels.get(latestCycle) || latestCycle,
    n: perfCycleRows.length,
    dist: perfDist.map(([k, n]) => ({ grade: k, n, pct: r1(pct(n, perfCycleRows.length)) })),
    byDept: perfByDeptRows.map(([k, n]) => ({ dept: k, n })),
    avgScore: r1(avg(perfCycleRows, (p) => num(p.final_score))),
    calibratedPct: r1(pct(perfCycleRows.filter((p) => p.is_calibrated === '1').length, perfCycleRows.length)),
    promoShare: r1(pct(perfCycleRows.filter((p) => p.is_promo_candidate === '1').length, perfCycleRows.length)),
    byCycle: countBy(perfAll, (p) => p.cycle_code).map(([k, n]) => ({ cycle: k, name: cycleLabels.get(k) || k, n })),
    scoreGap: r1(avg(perfCycleRows, (p) => num(p.self_score) - num(p.manager_score))),
    detail: perfDetail,
    three60: { n: load('PTL13_fact_feedback_360').length, avg: r1(avg(load('PTL13_fact_feedback_360'), (x) => num(x.total_score))) },
    pip: { n: pip.length, closed: pip.filter((p) => p.final_result).length, extended: pip.filter((p) => p.is_extended === '1').length },
    appeals: { n: appeals.length, accepted: appeals.filter((a) => a.accept_status === '已受理' || a.accept_status === '受理').length },
    calibration: { n: load('PTL14_fact_perf_calibration').length },
  },
  talent: {
    n: talentByEmp.size,
    dist: talentDist.map(([k, n]) => ({ k, n, pct: r1(pct(n, talentByEmp.size)) })),
    risk: talentRisk.map(([k, n]) => ({ k, n, pct: r1(pct(n, talentByEmp.size)) })),
    hipo: [...talentByEmp.values()].filter((t) => t.is_high_potential === '1').length,
    inPool: [...talentByEmp.values()].filter((t) => t.is_in_talent_pool === '1').length,
    succession: { n: succession.length, readiness: succReady.map(([k, n]) => ({ k, n })), internal: succession.filter((s) => s.is_internal === '1').length },
    idp: { n: idps.length, avgCompletion: r1(avg(idps, (x) => num(x.completion_rate))) },
    rotation: { n: rotations.length, converted: rotations.filter((x) => x.is_converted === '1').length },
  },
  attrition: {
    n: resignations.length,
    byMonth: [...resignByMonth.entries()].sort().map(([k, n]) => ({ month: k, n })),
    reasons: [...reasonCount.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ k, n, pct: r1(pct(n, resignations.length)) })),
    avoidablePct: r1(pct(avoidable, resignations.length)),
    byDept: [...resignByDept.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => ({ k, n })),
    exits: { n: exits.length, satisfied: r1(avg(exits, (x) => num(x.overall_satisfaction))) },
    rehire: rehires.length, severance: { n: sev.length, total: Math.round(sum(sev, (x) => num(x.severance_amount))) },
    disputes: disputes.length, injuries: injuries.length, disciplines: disciplines.length,
  },
  recruit: {
    reqs: reqs.length,
    openReqs: reqs.filter((r) => num(r.hired_count) < num(r.hc_count)).length,
    hc: sum(reqs, (r) => num(r.hc_count)), hired: sum(reqs, (r) => num(r.hired_count)),
    inProcess: sum(reqs, (r) => num(r.in_process_count)),
    apps: apps.length, interviews: interviews.length, offers: offers.length,
    screens: apps.filter((a) => a.pass_resume_screen === '1').length,
    hiredApps: apps.filter((a) => a.is_hired === '1').length,
    offerAcceptPct: r1(pct(offers.filter((o) => o.reply_result === '已接受' || o.offer_status === '已入职').length, offers.length)),
    stageDays: r1(avg(apps, (a) => num(a.stage_days))),
    channels: channels.map((c) => {
      const posting = postings.filter((p) => p.channel_code === c.channel_code);
      const fee = sum(recruitFee.filter((f) => f.channel_code === c.channel_code), (f) => num(f.fee_amount));
      const hires = sum(posting, (p) => num(p.hire_count));
      return { code: c.channel_code, name: c.channel_name, type: c.channel_type, cost: Math.round(fee), hires, costPerHire: Math.round(fee / (hires || 1)), postings: posting.length };
    }).sort((a, b) => b.hires - a.hires),
    referral: { n: referrals.length, hired: referrals.filter((r) => r.referral_result === '入职' || r.is_pass_probation === '1').length },
    headhunterShare: r1(pct(apps.filter((a) => a.is_headhunter === '1').length, apps.length)),
    byMonth: [...new Set([...appByMonth.keys(), ...offerByMonth.keys()])].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().map((m) => ({ month: m, apps: appByMonth.get(m) || 0, offers: offerByMonth.get(m) || 0, hires: hireByMonth.get(m) || 0 })),
  },
  skills: {
    n: skills.length,
    covered: active.filter((e) => (empSkill.get(e.emp_id) || []).length > 0).length,
    avgPerPerson: r1(avg(active.map((e) => (empSkill.get(e.emp_id) || []).length))),
    list: [...skillAgg.entries()].map(([code, a]) => ({
      code, name: skillByCode.get(code)?.skill_name || code,
      category: skillByCode.get(code)?.skill_category || '',
      core: skillByCode.get(code)?.is_core_skill === '1', scarce: skillByCode.get(code)?.is_scarce === '1',
      halfLife: num(skillByCode.get(code)?.half_life_months),
      people: a.people, avgLevel: r1(avg(a.levels)), teach: a.teach, projects: a.projects,
      level3plus: a.levels.filter((l) => l >= 3).length,
    })).sort((a, b) => b.people - a.people),
    assessment: { n: skillAssess.length, improvedPct: r1(pct(assessImproved, skillAssess.length)), avgDelta: r2(assessDelta / (skillAssess.length || 1)) },
  },
  projects: {
    n: projectRows.length,
    active: activeProjects.length,
    byStatus: countBy(projectRows, (p) => p.lifecycle_status).map(([k, n]) => ({ k, n })),
    byRisk: countBy(projectRows, (p) => p.risk_level).map(([k, n]) => ({ k, n })),
    byCat: countBy(projectRows, (p) => catByCode.get(p.category_code)?.category_name || p.category_code).map(([k, n]) => ({ k, n })),
    health: (() => {
      const h = [...healthLatest.values()];
      return {
        n: h.length, avg: r1(avg(h, (x) => num(x.overall_score))),
        green: h.filter((x) => x.health_light === '绿').length,
        yellow: h.filter((x) => x.health_light === '黄').length,
        red: h.filter((x) => x.health_light === '红').length,
        redWeeks: sum(h, (x) => num(x.consecutive_red_weeks)),
      };
    })(),
    hours: Math.round(sum([...tsByProject.values()])),
    fte: r1(sum(load('PRJ09_snap_project_fte_monthly'), (x) => num(x.actual_fte_total))),
    budget: Math.round(sum(projectRows, (p) => num(p.budget_total_amount))),
    members: members.length,
    spof: activeProjects.flatMap((p) => (memberByProject.get(p.project_code) || []).filter((m) => m.is_key_person === '1')).length,
    milestones: { n: milestones.length, late: milestones.filter((m) => num(m.delay_days) > 0).length, avgDelay: r1(avg(milestones.filter((m) => num(m.delay_days) > 0), (m) => num(m.delay_days))) },
    reqs: { n: requirements.length, sp: sum(requirements, (r) => num(r.story_points)), actualHours: Math.round(sum(requirements, (r) => num(r.actual_hours))) },
    risks: { n: risks.length, high: risks.filter((r) => r.risk_level === '高' || r.risk_level === '极高').length, open: risks.filter((r) => r.risk_status !== '已关闭').length },
    issues: { n: issues.length, breach: issueBreach, avgDays: r1(avg(issueResolve)) },
    postEval: { n: postEval.length, avgRoi: r2(avg(postEval, (x) => num(x.roi))), benefitRate: r1(avg(postEval, (x) => num(x.benefit_achievement_rate))) },
    retrospective: retro.length,
    billable: { n: billableSettle.length, amount: Math.round(sum(billableSettle, (x) => num(x.settle_amount))) },
    cards: projectCards,
  },
  collab: {
    crossLine: (() => {
      const byProject = new Map();
      for (const m of members) {
        const e = empById.get(m.emp_id); if (!e) continue;
        const set = byProject.get(m.project_code) || new Set(); set.add(e._lineId); byProject.set(m.project_code, set);
      }
      return [...byProject.values()].filter((s) => s.size >= 2).length;
    })(),
    projectsPerPerson: r1(avg([...memberByEmp.values()], (l) => l.length)),
    multiProject: [...memberByEmp.values()].filter((l) => l.length >= 2).length,
    rotation: rotations.length,
    spanDist: countBy(active.map((e) => e.direct_manager_id).filter(Boolean), (id) => {
      const n = active.filter((x) => x.direct_manager_id === id).length;
      return n <= 3 ? '1–3 人' : n <= 6 ? '4–6 人' : n <= 9 ? '7–9 人' : '10 人以上';
    }),
    managerReady: succession.filter((s) => s.readiness === 'Ready' || s.readiness === 'Ready-Now' || num(s.readiness_score) >= 80).length,
  },
  okr: {
    objectives: okrObj.length, krs: okrKr.length,
    avgProgress: r1(avg([...latestSnapByKr.values()], (s) => num(s.progress_pct))),
    onTrack: [...latestSnapByKr.values()].filter((s) => s.health_status === '绿').length,
    atRisk: [...latestSnapByKr.values()].filter((s) => s.health_status === '黄').length,
    behind: [...latestSnapByKr.values()].filter((s) => s.health_status === '红').length,
    align: okrAlign.length,
    scores: { n: okrScore.length, avg: r1(avg(okrScore, (x) => num(x.final_score))) },
    retro: okrRetro.length,
    strategy: { objectives: strObj.length, battles: strBattle.length, initiatives: strInit.length, resources: strRes.length },
  },
  training: {
    enroll: training.length, people: new Set(training.map((t) => t.emp_id)).size,
    hours: Math.round(sum(training, (t) => num(t.actual_hours))),
    avgHours: r1(avg(training, (t) => num(t.actual_hours))),
    cost: Math.round(trainCost),
    examAvg: r1(avg(training.filter((t) => num(t.exam_score) > 0), (t) => num(t.exam_score))),
    satisfaction: r2(avg(training.filter((t) => num(t.satisfaction_score) > 0), (t) => num(t.satisfaction_score))),
    certified: training.filter((t) => t.is_certified === '1').length,
    mandatoryPct: r1(pct(training.filter((t) => t.is_mandatory === '1').length, training.length)),
    sessions: [...trainSessions.values()].map((s) => ({ n: s.n, hours: Math.round(s.hours), exam: r1(avg(s.exam)), sat: r2(avg(s.sat)) })),
  },
  attendance: {
    otHours: Math.round(sum(overtime, (o) => num(o.approved_hours))),
    otRecords: overtime.length,
    otPeople: new Set(overtime.map((o) => o.emp_id)).size,
    otPerPersonMonth: r1(sum(overtime, (o) => num(o.approved_hours)) / (new Set(overtime.map((o) => o.emp_id)).size || 1) / 10),
    byMonth: [...otMonthly.entries()].sort().map(([k, n]) => ({ month: k, h: Math.round(n) })),
    byDept: [...otByDept.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => ({ k, h: Math.round(n) })),
    byReason: [...otByType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => ({ k, h: Math.round(n) })),
    leave: { types: [...leaveByType.entries()].map(([k, v]) => ({ k, granted: Math.round(v.granted), used: Math.round(v.used), balance: Math.round(v.balance) })), balance: Math.round(sum(leaveQuota, (l) => num(l.balance_days))) },
    attendance: { n: load('POP05_dws_attendance_daily').length },
  },
  diversity: {
    femalePct: r1(pct(active.filter((e) => e.gender === '女').length, active.length)),
    femaleByGrade: gradeStats.map((g) => ({ grade: g.grade, pct: g.femalePct })),
    femaleManagerPct: r1(pct(active.filter((e) => e.gender === '女' && e._grade.startsWith('M')).length, active.filter((e) => e._grade.startsWith('M')).length || 1)),
    avgAgeByGrade: gradeStats.map((g) => ({ grade: g.grade, avgAge: r1(avg(active.filter((e) => e._grade === g.grade).map((e) => e._age))) })),
    promotion: { n: promotionRows.length, femalePct: r1(pct(promotionRows.filter((x) => empById.get(x.emp_id)?.gender === '女').length, promotionRows.length)) },
    payGap: (() => {
      const sal = (g) => active.filter((e) => e.gender === g).map((e) => salByEmp.get(e.emp_id)).filter(Boolean).map((x) => num(x.monthly_fixed_total)).filter((x) => x > 0).sort((a, b) => a - b);
      const med = (arr) => (arr.length ? arr[Math.floor(arr.length / 2)] : 0);
      const fm = med(sal('女')), mm = med(sal('男'));
      return { femaleMedian: Math.round(fm), maleMedian: Math.round(mm), gapPct: r1(pct(mm - fm, mm || 1)) };
    })(),
    ageDist: countBy(active, (e) => ageBand(e._age)).map(([k, n]) => ({ k, n })),
  },
  location: {
    cities: [...new Set(active.map((e) => e._city))].map((city) => {
      const rows = active.filter((e) => e._city === city);
      const loc = locations.find((l) => l.city_name === city);
      const fixed = rows.map((e) => salByEmp.get(e.emp_id)).filter(Boolean).map((s) => num(s.monthly_fixed_total));
      return {
        city, head: rows.length, pct: r1(pct(rows.length, active.length)),
        avgSalary: Math.round(avg(fixed)), avgTenure: r1(avg(rows.map((e) => e._months)) / 12),
        seat: loc ? num(loc.seat_capacity) : 0, occupied: loc ? num(loc.seat_occupied) : 0,
        rent: loc ? num(loc.monthly_rent_amount) : 0,
        turnoverPct: r1(pct(rows.filter((e) => e.emp_status === '已离职').length, rows.length || 1)),
      };
    }).sort((a, b) => b.head - a.head),
    modes: countBy(active, (e) => e.employment_type).map(([k, n]) => ({ k, n, pct: r1(pct(n, active.length)) })),
  },
  quality: {
    records: allEmp.length,
    completeness: fieldCompleteness,
    duplicateEmpNo: allEmp.length - new Set(allEmp.map((e) => e.emp_no)).size,
    missingManager: active.filter((e) => !e.direct_manager_id).length,
    missingHrbp: active.filter((e) => !e.hrbp_emp_id).length,
    noPerf: active.filter((e) => !perfByEmp.has(e.emp_id)).length,
    noSalary: active.filter((e) => !salByEmp.has(e.emp_id)).length,
    tagRows: tagTables,
    skillCoverage: r1(pct(active.filter((e) => (empSkill.get(e.emp_id) || []).length > 0).length, active.length)),
  },
  product: {
    lines: productLines.length, products: products.length,
    releases: releases.length, codeLines: codeLinesTotal,
    avgLinesPerRelease: Math.round(codeLinesTotal / (releases.length || 1)),
    rollbackPct: r1(pct(rollbackN, releases.length)),
    byMonth: [...relByMonth.entries()].sort().map(([k, v]) => ({ month: k, n: v.n, lines: v.lines })),
    byProduct: [...relByProduct.entries()].map(([id, v]) => ({ product: productById.get(id)?.product_name || id, n: v.n, lines: v.lines })).sort((a, b) => b.lines - a.lines),
    reqs: productReqs.length, reviews: productReviews.length,
    avgReviewRounds: r1(avg(productReviews, (r) => num(r.review_round))),
    passRate: r1(pct(productReviews.filter((r) => r.review_conclusion === '通过').length, productReviews.length)),
    features: featureUsage.length,
  },
  biz: {
    month: lastSubMonth,
    mrr: Math.round(sum(subLast, (x) => num(x.mrr_end))),
    arr: Math.round(sum(subLast, (x) => num(x.arr_end))),
    nrr: r1(avg(subLast, (x) => num(x.nrr_pct))),
    grr: r1(avg(subLast, (x) => num(x.grr_pct))),
    churn: r1(avg(subLast, (x) => num(x.mrr_churn_rate))),
    arpa: Math.round(avg(subLast, (x) => num(x.arpa))),
    customers: new Set(subLast.map((x) => x.customer_id)).size,
    byMonth: [...new Set(subMetrics.map((x) => x.stat_month))].sort().slice(-12).map((m) => {
      const rows = subMetrics.filter((x) => x.stat_month === m);
      return { month: m, mrr: Math.round(sum(rows, (x) => num(x.mrr_end))), nrr: r1(avg(rows, (x) => num(x.nrr_pct))), churn: r1(avg(rows, (x) => num(x.mrr_churn_rate))) };
    }),
  },
  finance: (() => {
    // 口径统一：FIN11 归集金额是「10 个月全成本（工资+奖金+社保福利）」，对外一律年化后再讲人均；
    // ORG14 的 revenue_per_head 本身已是「当月人均收入」，不要再除一次人数（此前因此得到 7 元/年）。
    const costMonths = [...laborByPeriod.entries()].sort();
    const costWindow = costMonths.slice(-10);
    const cost10m = sum(costWindow, ([, v]) => v);
    const costAnnual = Math.round(cost10m * 12 / Math.max(1, costWindow.length));
    const revMonths = [...orgMonthlyByMonth.keys()].sort().slice(-10);
    const revMonthlyPerHead = avg(revMonths, (m) => orgMonthlyByMonth.get(m)?.revenue || 0);
    return {
      laborCostByMonth: costWindow.map(([k, v]) => ({ month: k, amount: Math.round(v) })),
      laborByDept: [...laborByOrg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => ({ k, amount: Math.round(v) })),
      laborCost10m: Math.round(cost10m),
      laborCostAnnual: costAnnual,
      costPerHead10m: Math.round(cost10m / (active.length || 1)),
      costPerHead: Math.round(costAnnual / (active.length || 1)),
      revenuePerHeadMonthly: Math.round(revMonthlyPerHead),
      revenuePerHead: Math.round(revMonthlyPerHead * 12),
      budgetRows: budget.length,
      budgetUsage: r1(avg(budget, (b) => num(b.budget_usage_pct))),
      fillRate: r1(avg(budget, (b) => num(b.fill_rate_pct))),
    };
  })(),
  series: (() => {
    const hc = months.map((m) => rootMonthly.get(m)?.headcount || 0);
    const jo = months.map((m) => hireByMonth.get(m) || 0);
    const lv2 = months.map((m) => resignByMonth.get(m) || 0);
    return {
    months, headcount: hc,
    joins: jo,
    leaves: lv2,
    turnoverPct: months.map((m, i) => r1(pct(lv2[i], hc[i] || 1))),
    hours: months.map((m) => Math.round(tsMonthly.get(m)?.hours || 0)),
    codingHours: months.map((m) => Math.round(tsMonthly.get(m)?.coding || 0)),
    overtimeHours: months.map((m) => Math.round(otMonthly.get(m) || 0)),
    apps: months.map((m) => appByMonth.get(m) || 0),
    hires: months.map((m) => hireByMonth.get(m) || 0),
    releases: months.map((m) => relByMonth.get(m)?.n || 0),
    codeLines: months.map((m) => relByMonth.get(m)?.lines || 0),
    trainingHours: months.map((m) => Math.round(sum(training.filter((t) => monthOf(t.enroll_time) === m), (t) => num(t.actual_hours)))),
    resignations: lv2,
    };
  })(),
  ai: {
    tokensDaily: tokensDailyTotal,
    tokensMonthly: tokensDailyTotal * 22,
    costMonthlyCny: Math.round((tokensDailyTotal * 22 / 1e6) * 14),
    avgTokensPerPerson: Math.round(tokensDailyTotal / (active.length || 1)),
    medianTokensPerPerson: Math.round(median(peopleMetrics.map((p) => p.tokens))),
    callsDaily: sum(peopleMetrics, (p) => p.calls),
    loc90: locTotal90,
    locPerPerson90: Math.round(locTotal90 / (active.length || 1)),
    topDepts: [...tokensByDept.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => ({ dept: k, tokens: v, perHead: Math.round(v / (deptList.find((d) => d.name === k)?.head || 1)) })),
    model: '推算口径：工时×岗位系数，不是真实计量；用于比较相对量级。',
  },
  leaderboards,
  people: peopleMetrics,
  projectsIndex: projectCards,
  procurement: { siPayments: siPay.length, benefits: benefits.length },
  dictionaries: {
    grades: grades.map((g) => ({ code: g.grade_code, name: g.grade_name, min: num(g.salary_band_min), mid: num(g.salary_band_mid), max: num(g.salary_band_max) })),
    depts: deptList.map((d) => ({ id: d.org_id, name: d.name, line: d.line })),
    skills: skills.map((s) => ({ code: s.skill_code, name: s.skill_name, cat: s.skill_category, core: s.is_core_skill === '1', scarce: s.is_scarce === '1', halfLife: num(s.half_life_months) })),
    projects: projectRows.map((p) => ({ code: p.project_code, name: p.project_name, status: p.lifecycle_status, line: p.business_line_code })),
    products: products.map((p) => ({ id: p.product_id, name: p.product_name, line: p.product_line_id })),
  },
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
import {maskDeep} from './brand-mask.mjs';
fs.writeFileSync(OUT, JSON.stringify(maskDeep(pack), null, 1));
// 服务端问答（web/lib/ask.mjs）从 data/ 读同一份包，同步写一份，避免口径漂移
fs.writeFileSync(path.join(ROOT, 'web/data/insight-data.json'), JSON.stringify(maskDeep(pack)));

// 前端只需要聚合与字典，不需要 3,000 人明细与 3,000 条绩效明细
const brief = { ...pack };
brief.perf = { ...pack.perf, detail: undefined };
brief.people = undefined;
brief.peopleSample = pack.people.filter((p) => p.perf && p.salary && p.projects).slice(0, 0);
brief.projects = { ...pack.projects, cards: pack.projects.cards.slice(0, 24) };
brief.projectsIndex = pack.projects.cards.slice(0, 24);
delete brief.dictionaries.lite;
fs.writeFileSync(BRIEF, JSON.stringify(maskDeep(brief)));
const kb = Math.round(fs.statSync(OUT).size / 1024);
console.log(`insight-data → ${OUT} (${kb} KB)`);
console.log(`insight-brief → ${BRIEF} (${Math.round(fs.statSync(BRIEF).size / 1024)} KB)`);
console.log(JSON.stringify({
  active: pack.company.active, depts: pack.depts.length, lines: pack.lines.length,
  perfCycle: pack.perf.cycle, perfN: pack.perf.n, salaryMedian: pack.salary.median,
  projects: pack.projects.n, activeProjects: pack.projects.active, hours: pack.projects.hours,
  tokensDaily: pack.ai.tokensDaily, avgTokens: pack.ai.avgTokensPerPerson, loc90: pack.ai.loc90,
  resignations: pack.attrition.n, reqs: pack.recruit.reqs, skills: pack.skills.n,
  codeLines: pack.product.codeLines, mrr: pack.biz.mrr,
}, null, 1));
