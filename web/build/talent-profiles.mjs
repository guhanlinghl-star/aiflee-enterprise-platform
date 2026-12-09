// 人才画像快照：把「人 + 指标 + 技能 + 项目」合成一份可点开的完整档案。
// 数据来源：PPL01/ORG02/ORG07/PRJ01/PRJ10/PTL12/PTL18/PTL32/POP06/POP14/POP09 + data/talent-data.json + data/insight-data.json
// 口径：代码量 / token / AI 调用见 build/insight-data.mjs（推算）；其余来自项目模拟快照。
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {maskDeep} from './brand-mask.mjs';

const ROOT = new URL('../', import.meta.url);
const CSV = new URL('../../output/sim_data/csv/', import.meta.url);
const REF = '2026-10-31';

function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows;
}
function table(file) {
  const rows = parseCSV(readFileSync(new URL(file, CSV), 'utf8').replace(/^\uFEFF/, ''));
  const head = rows.shift();
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const num = v => Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0;

const employees = table('PPL01_dim_employee.csv');
const orgs = table('ORG02_dim_org_unit.csv');
const positions = table('ORG07_dim_position.csv');
const projects = table('PRJ01_dim_project.csv');
const timesheets = table('PRJ10_fact_timesheet.csv');
const perf = table('PTL12_fact_perf_review.csv');
const salaries = table('PTL18_snap_salary_structure.csv');
const talents = table('PTL32_fact_talent_review.csv');
const overtime = table('POP06_fact_overtime.csv');
const train = table('POP14_fact_training_enroll.csv');
const leave = table('POP09_snap_leave_quota.csv');
const members = table('PRJ08_fact_project_member.csv');
const assessments = table('POP20_fact_skill_assessment.csv');

const talentData = JSON.parse(readFileSync(new URL('data/talent-data.json', ROOT), 'utf8'));
const insight = JSON.parse(readFileSync(new URL('data/insight-data.json', ROOT), 'utf8'));
const byId = new Map(insight.people.map(p => [p.emp_id, p]));
const tById = new Map(talentData.people.map(p => [p.id, p]));
const orgName = new Map(orgs.map(o => [o.org_id, o.org_name]));
const posName = new Map(positions.map(p => [p.position_id, p.position_name]));
const posSeries = new Map(positions.map(p => [p.position_id, p.job_series || '未分类']));
const seriesOf = id => posSeries.get(emp.get(id)?.position_id) || '未分类';
// 岗位族：由岗位名称归并（算法/开发/测试/运维/数据/产品/设计/项目/运营/销售/人力/财务/法务/行政/审核）
const FAMILY_RULES = [['算法','算法'],['架构','架构'],['前端','前端'],['后端','后端'],['测试','测试'],['运维','运维'],['数据','数据'],['安全','安全'],['产品','产品'],['设计','设计'],['项目','项目管理'],['运营','运营'],['销售','销售'],['客户经理','销售'],['HR','人力资源'],['人力','人力资源'],['招聘','人力资源'],['财务','财务'],['法务','法务'],['行政','行政'],['审核','内容审核'],['开发','研发'],['技术','研发'],['工程','研发'],['组长','管理'],['负责人','管理'],['总监','管理'],['经理','管理'],['主管','管理']];
const familyOfName = (n) => { for (const [k, v] of FAMILY_RULES) if (String(n || '').includes(k)) return v; return '其他'; };
const familyOf = id => familyOfName(posName.get(emp.get(id)?.position_id));

const emp = new Map();
employees.forEach(e => emp.set(e.emp_id, e));
const teamSize = new Map();
employees.forEach(e => { if (e.direct_manager_id) teamSize.set(e.direct_manager_id, (teamSize.get(e.direct_manager_id) || 0) + 1); });

// 项目：近 90 天投入 + 项目维度
const prjMeta = new Map(projects.map(p => [p.project_code, p]));
const prjTeam = new Map();
timesheets.forEach(t => { if (t.project_code) { if (!prjTeam.has(t.project_code)) prjTeam.set(t.project_code, new Set()); prjTeam.get(t.project_code).add(t.emp_id); } });
const since = new Date('2026-08-01');
const personProjects = new Map();
timesheets.forEach(t => {
  const d = new Date(t.work_date);
  if (!(d >= since)) return;
  const list = personProjects.get(t.emp_id) || [];
  const cur = list.find(x => x.code === t.project_code);
  if (cur) { cur.hours += num(t.hours); if (d > cur.last) cur.last = d; cur.tasks[t.task_type] = (cur.tasks[t.task_type] || 0) + num(t.hours); }
  else list.push({code: t.project_code, hours: num(t.hours), last: d, tasks: {[t.task_type]: num(t.hours)}});
  personProjects.set(t.emp_id, list);
});

const perfByEmp = new Map();
perf.forEach(r => {
  const list = perfByEmp.get(r.emp_id) || [];
  list.push({cycle: r.cycle_code, grade: r.final_grade, score: num(r.final_score), promo: r.is_promo_candidate === '1' || r.is_promo_candidate === '是'});
  perfByEmp.set(r.emp_id, list);
});
const talentByEmp = new Map();
talents.forEach(r => { const cur = talentByEmp.get(r.emp_id); if (!cur || r.review_cycle > cur.review_cycle) talentByEmp.set(r.emp_id, r); });
const salByEmp = new Map();
salaries.forEach(r => { const cur = salByEmp.get(r.emp_id); if (!cur || r.effective_start_date > cur.effective_start_date) salByEmp.set(r.emp_id, r); });
const otByEmp = new Map();
overtime.forEach(r => { otByEmp.set(r.emp_id, (otByEmp.get(r.emp_id) || 0) + (num(r.approved_hours) || num(r.actual_hours))); });
const trainByEmp = new Map();
train.forEach(r => { trainByEmp.set(r.emp_id, (trainByEmp.get(r.emp_id) || 0) + num(r.actual_hours)); });
const leaveByEmp = new Map();
leave.forEach(r => { leaveByEmp.set(r.emp_id, num(r.balance_days)); });

// 技能评估：近 12 个月测评次数 / 升级次数 / 均分（POP20）
const assessByEmp = new Map();
assessments.forEach(r => {
  const d = r.assess_date;
  if (!d || d < '2025-11-01') return;
  const cur = assessByEmp.get(r.emp_id) || {n: 0, up: 0, score: 0, last: ''};
  const before = Number(String(r.level_before || '').replace(/[^0-9]/g, '')) || 0;
  const after = Number(String(r.level_after || '').replace(/[^0-9]/g, '')) || 0;
  cur.n++; if (after > before) cur.up++;
  cur.score += num(r.assess_score);
  if (d > cur.last) cur.last = d;
  assessByEmp.set(r.emp_id, cur);
});

// 项目关键人（近 90 天仍在项）
const keyProjByEmp = new Map();
members.forEach(r => {
  if (!(r.is_key_person === '1' || r.is_key_person === '是')) return;
  const out = r.actual_leave_date && r.actual_leave_date < '2026-08-01';
  if (out) return;
  if (r.join_date && r.join_date > '2026-10-31') return;
  keyProjByEmp.set(r.emp_id, (keyProjByEmp.get(r.emp_id) || 0) + 1);
});

const age = birth => { if (!birth) return 0; let a = 2026 - Number(birth.slice(0, 4)); if (`${birth.slice(5, 10)}` > '10-31') a--; return a; };

const PERF_SCORE = {S: 95, A: 88, B: 76, C: 62};
const ACTIVE_STATUS = new Set(['进行中', '已立项', '待验收', '延期', '暂停']);
// 全公司分位（用于画像内的相对位置）
function pctile(arr, v) { let lo = 0; for (const x of arr) if (x < v) lo++; return Math.round(lo / arr.length * 100); }
const dist = {
  tokens: insight.people.map(p => p.tokens || 0), loc: insight.people.map(p => p.loc90 || 0),
  prs: insight.people.map(p => p.prs || 0), reviews: insight.people.map(p => p.reviews || 0),
  hours: insight.people.map(p => p.hours90 || 0), skills: talentData.people.map(p => p.skillCount || 0),
  team: employees.map(e => teamSize.get(e.emp_id) || 0),
};
const pct = (k, v) => pctile(dist[k], v);

// 同岗位族（line）分位：避免算法与职能直接比
const lineDist = new Map();
insight.people.forEach(p => {
  const key = familyOf(p.emp_id);
  if (!lineDist.has(key)) lineDist.set(key, {tokens: [], loc: [], prs: [], reviews: [], hours: []});
  const g = lineDist.get(key);
  g.tokens.push(p.tokens || 0); g.loc.push(p.loc90 || 0); g.prs.push(p.prs || 0);
  g.reviews.push(p.reviews || 0); g.hours.push(p.hours90 || 0);
});
const q = (arr, p) => { if (!arr.length) return 0; const b = arr.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * p))]; };
const FAMILY_GROUP = {研发:'技术族',算法:'技术族',数据:'技术族',测试:'技术族',运维:'技术族',安全:'技术族',前端:'技术族',后端:'技术族',架构:'技术族',产品:'业务族',运营:'业务族',销售:'业务族',项目管理:'业务族',内容审核:'业务族',人力资源:'职能族',财务:'职能族',法务:'职能族',行政:'职能族',管理:'管理族'};
const groupDist = new Map();
insight.people.forEach(p => {
  const gk = FAMILY_GROUP[familyOf(p.emp_id)] || '其他';
  if (!groupDist.has(gk)) groupDist.set(gk, {tokens: [], loc: [], prs: [], reviews: [], hours: []});
  const g = groupDist.get(gk);
  g.tokens.push(p.tokens || 0); g.loc.push(p.loc90 || 0); g.prs.push(p.prs || 0); g.reviews.push(p.reviews || 0); g.hours.push(p.hours90 || 0);
});
function peerOf(line, k, v, groupName) {
  let g = lineDist.get(line);
  if (!g || !g[k] || g[k].length < 20) g = groupName ? groupDist.get(groupName) : null;
  if (!g || !g[k] || g[k].length < 20) return null;
  const arr = g[k];
  let lo = 0; for (const x of arr) if (x < v) lo++;
  return {pct: Math.round(lo / arr.length * 100), p50: q(arr, 0.5), p90: q(arr, 0.9), n: arr.length};
}
function buildProfile(id) {
  const e = emp.get(id), m = byId.get(id), t = tById.get(id);
  if (!e || !m || !t) return null;
  const skills = (t.skills || []).map(s => ({
    code: s.code, name: s.name, cat: s.category || '未分类',
    level: s.certifiedLevel ?? s.managerLevel ?? s.selfLevel ?? 0,
    self: s.selfLevel, manager: s.managerLevel, certified: s.certifiedLevel,
    basis: s.basis || '', date: s.date || '', source: s.source || '',
    assessment: s.assessment ? {level: s.assessment.level, score: s.assessment.score, method: s.assessment.method, date: s.assessment.date, conclusion: s.assessment.conclusion} : null,
  }));
  const cats = {};
  skills.forEach(s => { (cats[s.cat] = cats[s.cat] || []).push(s.level); });
  const radar = Object.fromEntries(Object.entries(cats).map(([k, v]) => [k, Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10]));

  const list = (personProjects.get(id) || []).slice().sort((a, b) => b.hours - a.hours).slice(0, 5).map(p => {
    const meta = prjMeta.get(p.code) || {};
    const tasks = Object.entries(p.tasks).sort((a, b) => b[1] - a[1]);
    return {
      code: p.code, name: meta.project_name || p.code, status: meta.lifecycle_status || '进行中',
      priority: meta.priority || '', risk: meta.risk_level || '', hours: Math.round(p.hours),
      role: meta.pm_emp_id === id ? '项目负责人' : (tasks[0] ? tasks[0][0] : '项目成员'),
      team: prjTeam.get(p.code) ? prjTeam.get(p.code).size : 0,
      last: p.last.toISOString().slice(0, 10),
    };
  });
  const active = list.filter(p => ACTIVE_STATUS.has(p.status));
  const perfList = (perfByEmp.get(id) || []).sort((a, b) => a.cycle < b.cycle ? 1 : -1).slice(0, 4);
  const tl = talentByEmp.get(id) || {};
  const sal = salByEmp.get(id) || {};
  const grade = e.grade_code;
  const months = num(e.service_months) || 0;
  const team = teamSize.get(id) || 0;

  const tokens = m.tokens || 0, loc90 = m.loc90 || 0;
  const avgLevel = skills.length ? skills.reduce((a, s) => a + s.level, 0) / skills.length : 0;
  const pctT = pct('tokens', tokens), pctL = pct('loc', loc90), pctP = pct('prs', m.prs || 0);
  const pctReview = pct('reviews', m.reviews || 0), pctProj = pct('skills', skills.length);
  const pctTeam = pct('team', team), pctSkill = pct('skills', t.skillCount || skills.length);
  const pctHours = pct('hours', m.hours90 || 0);
  const dims = [
    {key: 'depth', name: '专业深度', v: Math.round(avgLevel / 5 * 5 * 10) / 10, raw: avgLevel.toFixed(1) + ' / 5 级'},
    {key: 'breadth', name: '技能广度', v: Math.round(pctSkill / 100 * 5 * 10) / 10, raw: (t.skillCount || 0) + ' 项技能'},
    {key: 'deliver', name: '交付产出', v: Math.round((pctL * 0.6 + pctP * 0.4) / 100 * 5 * 10) / 10, raw: `代码 P${pctL} · PR P${pctP}`},
    {key: 'ai', name: 'AI 应用', v: Math.round(pctT / 100 * 5 * 10) / 10, raw: `tokens P${pctT}`},
    {key: 'influence', name: '协作影响', v: Math.round((pctReview * 0.4 + pctTeam * 0.3 + pctHours * 0.3) / 100 * 5 * 10) / 10, raw: `评审 P${pctReview} · 带团队 ${team} 人`},
  ];
  const idx = Math.round(
    0.22 * pctT + 0.2 * pctL + 0.24 * (PERF_SCORE[m.perf] || 75) + 0.18 * pctSkill + 0.16 * pctHours
  );
  // 同岗位族分位
  const fam = familyOf(id), grp = FAMILY_GROUP[fam] || '其他';
  const peer = {
    line: fam, group: grp,
    tokens: peerOf(fam, 'tokens', tokens, grp), loc: peerOf(fam, 'loc', loc90, grp),
    prs: peerOf(fam, 'prs', m.prs || 0, grp), reviews: peerOf(fam, 'reviews', m.reviews || 0, grp),
  };
  // 交付质量代理：评审覆盖（参与评审次数 / 本人 PR 数，>1 表示评审多于提交）
  const reviewCoverage = (m.prs || 0) > 0 ? Math.round((m.reviews || 0) / (m.prs || 1) * 100) : null;
  // 投入碎片化：在研项目数 / 项目投入（FTE%）——人少项目多即为分散
  const fteShare = Math.max((m.fte || 0) / 100, 0.1);
  const fragIndex = Math.round((active.length || 0) / fteShare * 10) / 10;
  const fragLabel = !active.length ? '未挂项目' : (m.fte >= 80 && active.length <= 2) ? '投入集中' : (active.length >= 4 || (m.fte < 60 && active.length >= 2)) ? '投入分散' : '投入适中';
  // 成长性（POP20 近 12 个月）
  const as = assessByEmp.get(id);
  const growth = as ? {n: as.n, up: as.up, last: as.last, score: Math.round(as.score / as.n * 10) / 10} : {n: 0, up: 0, last: '', score: 0};
  // 协作：近 90 天项目内去重同事 + 跨部门数
  const peers = new Set();
  (personProjects.get(id) || []).forEach(p => { const set = prjTeam.get(p.code); if (set) set.forEach(x => { if (x !== id) peers.add(x); }); });
  const myDept = m.dept || t.department;
  let crossDept = 0;
  peers.forEach(x => { const pm = byId.get(x); if (pm && pm.dept && pm.dept !== myDept) crossDept++; });
  // 风险因子（可解释，不推断人格）
  const riskFactors = [];
  if (tl.risk === '高') riskFactors.push('盘点标记流失风险高');
  if (tl.risk === '中') riskFactors.push('盘点标记流失风险中');
  if (m.bandMax > m.bandMin) {
    const pay = sal.monthly_fixed_total ? num(sal.monthly_fixed_total) : (m.salary || 0);
    const pen = Math.max(0, Math.min(130, (pay - m.bandMin) / (m.bandMax - m.bandMin) * 100));
    if (pen > 95) riskFactors.push(`薪酬带宽渗透 ${pen.toFixed(0)}%，已近上限`);
    if (pen < 10) riskFactors.push(`薪酬带宽渗透 ${pen.toFixed(0)}%，仍在下限`);
  }
  if (months > 36 && !(perfList[0]?.promo)) riskFactors.push('司龄 3 年以上、近一期无晋升候选标记');
  if (!active.length) riskFactors.push('近 90 天未挂任何在研项目');
  if ((m.ot || 0) > 60) riskFactors.push(`近 90 天加班 ${Math.round(m.ot)} 小时`);
  return {
    id, empNo: t.employeeNo, name: e.emp_name, role: posName.get(e.position_id) || t.position || e.position_id,
    dept: t.department, deptPath: t.departmentPath, line: m.line || '', grade, status: t.status,
    hireDate: e.hire_date, months, age: age(e.birth_date), female: e.gender === 'F' || e.gender === '女',
    degree: e.highest_degree, city: e.resident_city || e.work_location_code,
    school: e.graduate_school || '', major: e.major || '', managerId: e.direct_manager_id || '',
    keyPos: e.is_key_position === '1' || e.is_key_position === '是', team,
    perf: m.perf, perfScore: m.perfScore, box: tl.nine_box_position || m.ninebox || '',
    talentTag: tl.talent_tag || '', hipo: tl.hipo_level || '', potential: m.potential,
    risk: tl.retention_risk || m.risk || '', riskWhy: tl.risk_factors || '',
    followUp: tl.follow_up_action || '', promo: m.penetration, isPromo: perfList[0]?.promo || false,
    salary: Math.round(sal.monthly_fixed_total ? num(sal.monthly_fixed_total) : (m.salary || 0)),
    salP: m.bandMax > m.bandMin ? Math.max(0, Math.round(((sal.monthly_fixed_total ? num(sal.monthly_fixed_total) : (m.salary || 0)) - m.bandMin) / (m.bandMax - m.bandMin) * 1000) / 10) : 0,
    bandMin: m.bandMin || 0, bandMax: m.bandMax || 0, bandMid: m.bandMin && m.bandMax ? Math.round((m.bandMin + m.bandMax) / 2) : 0,
    ot: Math.round(otByEmp.get(id) || m.ot || 0), train: Math.round(trainByEmp.get(id) || m.train || 0),
    leave: Math.round(leaveByEmp.get(id) || m.leave || 0),
    tokens, calls: m.calls, loc90, prs: m.prs, reviews: m.reviews,
    coding90: m.coding90, hours90: m.hours90, projectsN: m.projects, fte: m.fte, hours: m.hours,
    billable: m.billableRate, skillN: t.skillCount, certifiedN: t.certifiedSkillCount,
    skills, radar, dims, projects: list, active: active.length, activeHours: active.reduce((a, b) => a + b.hours, 0),
    perfHist: perfList, index: idx, pct: {tokens: pctT, loc: pctL, prs: pctP, reviews: pctReview, team: pctTeam, skills: pctSkill, hours: pctHours},
    peer, quality: {reviewCoverage}, frag: {index: fragIndex, label: fragLabel}, growth,
    collab: {people: peers.size, crossDept}, keyProjects: keyProjByEmp.get(id) || 0, riskFactors,
  };
}

// 候选池：在 13 条业务线内按「产出 + 能力 + 绩效」取样，保证每个技能方向都有人
const candidates = [];
talentData.people.forEach(p => {
  const m = byId.get(p.id); if (!m) return;
  const e = emp.get(p.id); if (!e) return;
  const score = (PERF_SCORE[m.perf] || 75) * 0.45 + Math.min(100, (m.loc90 || 0) / 4154 * 100) * 0.3 + Math.min(100, (m.tokens || 0) / 18300 * 100) * 0.15 + Math.min(20, p.skillCount) * 0.5 + Math.min(10, m.projects || 0) * 0.4 + (m.keyPos ? 3 : 0) + Math.min(8, teamSize.get(p.id) || 0) * 0.4;
  candidates.push({id: p.id, line: m.line || '', dept: p.department, grade: p.grade, score, loc: m.loc90 || 0, tok: m.tokens || 0, perf: m.perf, skills: p.skills.map(s => s.code)});
});
candidates.sort((a, b) => b.score - a.score);
const pool = [];
const perLine = new Map(), perDept = new Map();
for (const c of candidates) {
  if (pool.length >= 240) break;
  const l = perLine.get(c.line) || 0, d = perDept.get(c.dept) || 0;
  if (l >= 30 || d >= 4) continue;
  pool.push(c.id); perLine.set(c.line, l + 1); perDept.set(c.dept, d + 1);
}
// 补齐技能覆盖：每个技能至少 2 人
const covered = new Set(); pool.forEach(id => (tById.get(id).skills || []).forEach(s => covered.add(s.code)));
for (const s of talentData.skills) {
  if (covered.has(s.code)) continue;
  const cand = talentData.people.filter(p => p.skills.some(x => x.code === s.code)).slice(0, 2).map(p => p.id);
  cand.forEach(id => { if (!pool.includes(id) && pool.length < 300) { pool.push(id); (tById.get(id).skills || []).forEach(x => covered.add(x.code)); } });
}

const WANT = ['屈洁倩','石婷怡','宋英涵','张忠森','曾文燕','许春倩','赵博','黄林强','王林伟','吴俊锋','朱香瑶','张忠锋'];
const byName = new Map(talentData.people.map(p => [emp.get(p.id)?.emp_name, p.id]));
const featured = [];
WANT.forEach(n => { const id = byName.get(n); if (id && profilesPreview(id) && !featured.includes(id)) featured.push(id); });
for (const id of pool) { if (featured.length >= 12) break; if (!featured.includes(id)) featured.push(id); }
function profilesPreview(id) { return !!byId.get(id) && !!tById.get(id) && !!emp.get(id); }
const profiles = {};
pool.forEach(id => { const p = buildProfile(id); if (p) profiles[id] = p; });

// 公司基准 & 技能覆盖
const all = Object.values(profiles);
const bandByGrade = {};
(insight.grades || []).forEach(g => { bandByGrade[g.grade] = {name: g.name, min: g.bandMin, mid: g.bandMid, max: g.bandMax, head: g.head}; });

const median = a => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)] || 0; };
const out = {
  schemaVersion: 1, refDate: REF,
  benchmark: {
    tokensAvg: insight.ai.avgTokensPerPerson, tokensP50: insight.ai.medianTokensPerPerson,
    tokensMax: Math.max(...dist.tokens), locAvg: insight.ai.locPerPerson90,
    locP50: median(dist.loc), locMax: Math.max(...dist.loc),
    callsAvg: insight.ai.callsDaily / 3000, callsP50: median(insight.people.map(p => p.calls || 0)), callsMax: Math.max(...insight.people.map(p => p.calls || 0)),
    prsP50: median(dist.prs), prsAvg: Math.round(dist.prs.reduce((a, b) => a + b, 0) / dist.prs.length), prsMax: Math.max(...dist.prs),
    reviewsP50: median(dist.reviews), reviewsAvg: Math.round(dist.reviews.reduce((a, b) => a + b, 0) / dist.reviews.length), salaryP50: insight.salary.median, salaryP90: insight.salary.p90,
    otP50: median(dist.tokens.map((_, i) => insight.people[i].ot || 0)), total: 3000, skills: talentData.skills.length,
    depts: new Set(talentData.people.map(p => p.department)).size,
  },
  bandByGrade, summary: {pool: pool.length, featured, skills: talentData.skills.length,
    lines: [...new Set(all.map(p => p.line))].length, depts: [...new Set(all.map(p => p.dept))].length},
  featured, people: profiles,
};
writeFileSync(new URL('data/talent-profiles.json', ROOT), JSON.stringify(maskDeep(out)));

// 逐人档案分片：报告里的员工号深链可直达任意一人，不必挤进主包
const SHARD = new URL('data/profile/', ROOT);
mkdirSync(SHARD, { recursive: true });
let shards = 0;
for (const p0 of talentData.people) {
  if (!byId.get(p0.id) || !tById.get(p0.id) || !emp.get(p0.id)) continue;
  const prof = profiles[p0.id] || buildProfile(p0.id);
  if (!prof) continue;
  writeFileSync(new URL(`${p0.id}.json`, SHARD), JSON.stringify(maskDeep(prof)));
  shards += 1;
}
console.log(`profile shards: ${shards}`);
console.log(`talent-profiles: ${pool.length} profiles, ${talentData.skills.length} skills, ${new Set(all.map(p => p.dept)).size} depts`);
console.log('featured:', featured.map(id => `${profiles[id]?.name}/${profiles[id]?.role}/${profiles[id]?.grade}/${profiles[id]?.line}`).join('\n  '));
