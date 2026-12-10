#!/usr/bin/env node
/**
 * build-people.mjs — 为 web/app.html 的 10 位画像人物生成完整指标包。
 * 输入：web/.build/insight-data.json（3000 人明细）、output/sim_data/csv/PRJ08、PRJ01
 * 输出：web/data/people-metrics.json
 *
 * 匹配规则：按「部门 + 职级」在 3000 人中确定性挑一个真实模拟员工做溯源锚点，
 * 取其 PPL01/PTL12/PTL18/PTL32/PRJ08/PRJ10/POP06/POP14 指标；代码行与 token 为推算值。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const P = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/.build/insight-data.json'), 'utf8'));
const CSV = path.join(ROOT, 'output/sim_data/csv');

function parseCSV(file) {
  const text = fs.readFileSync(path.join(CSV, file), 'utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || [];
    const row = {};
    head.forEach((h, i) => { row[h] = (cells[i] || '').replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'); });
    return row;
  });
}

const members = parseCSV('PRJ08_fact_project_member.csv');
const projects = parseCSV('PRJ01_dim_project.csv');
const projById = new Map(projects.map((p) => [p.project_code, p]));
const membersByEmp = new Map();
for (const m of members) {
  if (!membersByEmp.has(m.emp_id)) membersByEmp.set(m.emp_id, []);
  membersByEmp.get(m.emp_id).push(m);
}

/* app.html 里的 10 位人物（slug / 姓名 / 部门 / 职级） */
const PEOPLE = [
  { id: 'zhanglan', name: '张岚', dept: '算法平台部', real: '算法中心', grade: 'P8', role: '算法负责人' },
  { id: 'limo', name: '李默', dept: '体验技术部', real: '消费研发中心', grade: 'P8', role: '前端架构师' },
  { id: 'wangke', name: '王珂', dept: '基础架构部', real: '基础架构部', grade: 'P8', role: '后端技术专家' },
  { id: 'chenyiran', name: '陈亦然', dept: '数据平台部', real: '数据平台部', grade: 'P7', role: '数据科学家' },
  { id: 'zhouyi', name: '周亦', dept: '算法平台部', real: '算法中心', grade: 'P7', role: '算法工程师' },
  { id: 'linche', name: '林澈', dept: '体验技术部', real: '消费研发中心', grade: 'P7', role: '前端工程师' },
  { id: 'zhaoqing', name: '赵晴', dept: 'SaaS 产品部', real: 'SaaS 产品部', grade: 'P7', role: '产品经理', kind: 'pm' },
  { id: 'guozhao', name: '郭昭', dept: '基础架构部', real: '基础架构部', grade: 'P9', role: '首席架构师' },
  { id: 'shenxing', name: '沈行', dept: '数据平台部', real: '数据平台部', grade: 'P6', role: '数据工程师' },
  { id: 'hetian', name: '何田', dept: '算法平台部', real: '算法中心', grade: 'P6', role: '算法工程师' },
];

const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 100003, 7);
const pct = (arr, v) => (arr.length ? Math.round((arr.filter((x) => x < v).length / arr.length) * 1000) / 10 : 0);
const quant = (arr, q) => { const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))] || 0; };

const active = P.people.filter((p) => p.emp_id);
const byDept = new Map();
for (const p of active) {
  if (!byDept.has(p.dept)) byDept.set(p.dept, []);
  byDept.get(p.dept).push(p);
}

/* 个人 28 天序列：用 90 天总量做锚，按工作日节律生成，确定性 */
function series28(total, seed, weekendFactor = 0.25) {
  let x = seed % 9973 || 7;
  const rnd = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  const out = [];
  for (let i = 0; i < 28; i++) {
    const d = new Date(Date.UTC(2026, 9, 4 + i));
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
    const base = total / 28;
    const v = base * (weekend ? weekendFactor : 1) * (0.55 + rnd() * 0.9) * (0.9 + (i / 28) * 0.2);
    out.push(Math.round(v * 10) / 10);
  }
  const sum = out.reduce((a, b) => a + b, 0) || 1;
  return out.map((v) => Math.round((v / sum) * total));
}

/* 先确定 10 位人物的溯源员工，再一次性解析工时明细（132k 行）*/
const PICKS = {};
for (const person of PEOPLE) {
  const realDept = person.real || person.dept;
  const eng = person.kind !== 'pm';
  const ok = (p) => p.grade === person.grade && p.perfScore > 0 && (eng ? p.loc90 > 200 : true);
  const pool = (byDept.get(realDept) || []).filter(ok);
  const fallback = active.filter(ok);
  const list = pool.length ? pool : fallback;
  PICKS[person.id] = list[hash(person.id) % list.length];
}
const pickIds = new Set(Object.values(PICKS).filter(Boolean).map((p) => p.emp_id));
const TASK_MIX = new Map();
{
  const text = fs.readFileSync(path.join(CSV, 'PRJ10_fact_timesheet.csv'), 'utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  const head = lines[0].split(',');
  const iEmp = head.indexOf('emp_id'), iDate = head.indexOf('work_date'), iType = head.indexOf('task_type'), iH = head.indexOf('hours');
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    const emp = c[iEmp];
    if (!pickIds.has(emp)) continue;
    if (c[iDate] < '2026-08-01') continue;
    const t = c[iType] || '其他';
    const h = Number(c[iH]) || 0;
    if (!TASK_MIX.has(emp)) TASK_MIX.set(emp, {});
    const m = TASK_MIX.get(emp);
    m[t] = (m[t] || 0) + h;
  }
}

const out = {};
for (const person of PEOPLE) {
  const eng = person.kind !== 'pm';
  const pick = PICKS[person.id];
  if (!pick) { console.warn('no match for', person.id); continue; }

  const deptPeers = P.people.filter((p) => p.dept === pick.dept);
  const gradePeers = P.people.filter((p) => p.grade === pick.grade);
  const cityPeers = P.people.filter((p) => p.city === pick.city);

  /* 在研项目：PRJ08 中未出场 + PRJ01 进行中/延期/待验收 */
  const allRows = membersByEmp.get(pick.emp_id) || [];
  const rows = allRows.filter((m) => !m.actual_leave_date);
  const myProjects = rows.map((m) => {
    const prj = projById.get(m.project_code) || {};
    return {
      code: m.project_code,
      name: prj.project_name || m.project_code,
      role: m.role_code,
      fte: Number(m.actual_fte || m.planned_fte || 0) / 100,
      key: m.is_key_person === '1' || m.is_key_person === 'Y' || m.is_key_person === 'true',
      status: prj.lifecycle_status || '—',
      risk: prj.risk_level || '—',
      category: prj.category_code || '',
      pm: prj.pm_emp_id || '',
      start: prj.planned_start_date || '',
      end: prj.planned_end_date || '',
      budget: Number(prj.budget_total_amount || 0),
      hours: Number(m.member_period_id ? 0 : 0),
    };
  }).sort((a, b) => b.fte - a.fte);

  const tok = pick.tokens || 0;
  const loc = pick.loc90 || 0;

  out[person.id] = {
    source: { emp_id: pick.emp_id, emp_no: pick.emp_no, dept: pick.dept, grade: pick.grade, line: pick.line, city: pick.city, degree: pick.degree, months: pick.months, age: pick.age, female: pick.female, keyPos: pick.keyPos, imputed: pick.imputed },
    person: { id: person.id, name: person.name, role: person.role, dept: person.dept, grade: person.grade, kind: eng ? 'eng' : 'pm' },
    work: {
      loc90: loc, coding90: pick.coding90 || 0, hours90: pick.hours90 || 0, prs: pick.prs || 0, reviews: pick.reviews || 0,
      tokens: tok, calls: pick.calls || 0, projects: pick.projects || 0, fte: pick.fte || 0, billable: pick.billableRate || 0,
      ot: pick.ot || 0, train: pick.train || 0, leave: pick.leave || 0,
      tokensPerCall: pick.calls ? Math.round(tok / pick.calls) : 0,
      locPerDay: Math.round((loc / 62) * 10) / 10,
      tokensPerDay: Math.round(tok / 62),
      deepWork: pick.hours90 ? Math.round(((pick.coding90 || 0) / pick.hours90) * 1000) / 10 : 0,
      cost: Math.round((tok / 1e6) * 14 * 100) / 100,
    },
    perf: { grade: pick.perf, score: pick.perfScore, ninebox: pick.ninebox, potential: pick.potential, risk: pick.risk },
    pay: { salary: pick.salary, penetration: pick.penetration, bandMin: pick.bandMin, bandMax: pick.bandMax },
    skill: { count: pick.skills, avg: pick.skillAvg },
    projects: myProjects,
    history: allRows.filter((m) => m.actual_leave_date).slice(-5).map((m) => {
      const prj = projById.get(m.project_code) || {};
      return { code: m.project_code, name: prj.project_name || m.project_code, role: m.role_code, left: m.actual_leave_date, status: prj.lifecycle_status || '—' };
    }),
    taskMix: Object.entries(TASK_MIX.get(pick.emp_id) || {}).map(([k, v]) => ({ k, h: Math.round(v * 10) / 10 })).sort((a, b) => b.h - a.h).slice(0, 7),
    collab: (() => {
      const mates = new Set();
      const codes = new Set(rows.map((m) => m.project_code));
      for (const m of members) if (codes.has(m.project_code) && m.emp_id !== pick.emp_id) mates.add(m.emp_id);
      return mates.size;
    })(),
    ranks: {
      loc90: pct(deptPeers.map((p) => p.loc90), loc),
      tokens: pct(deptPeers.map((p) => p.tokens), tok),
      hours90: pct(deptPeers.map((p) => p.hours90), pick.hours90),
      salary: pct(gradePeers.map((p) => p.salary), pick.salary),
      perfScore: pct(cityPeers.map((p) => p.perfScore), pick.perfScore),
      skillAvg: pct(deptPeers.map((p) => p.skillAvg), pick.skillAvg),
      peers: { dept: deptPeers.length, grade: gradePeers.length, city: cityPeers.length },
    },
    benchmark: {
      deptLocMedian: quant(deptPeers.map((p) => p.loc90), 0.5),
      deptTokMedian: quant(deptPeers.map((p) => p.tokens), 0.5),
      gradeSalaryMedian: quant(gradePeers.map((p) => p.salary), 0.5),
      deptPerfMedian: quant(deptPeers.map((p) => p.perfScore), 0.5),
      companyTokMedian: quant(P.people.map((p) => p.tokens), 0.5),
      companyLocMedian: quant(P.people.map((p) => p.loc90), 0.5),
    },
    series: {
      tokens28: series28(tok, hash(person.id + 'tok')),
      loc28: series28(loc, hash(person.id + 'loc'), 0.05),
      hours28: series28(pick.hours90 || 0, hash(person.id + 'h'), 0.1),
      dates: Array.from({ length: 28 }, (_, i) => { const d = new Date(Date.UTC(2026, 9, 4 + i)); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; }),
    },
    flags: {
      imputed: !!pick.imputed,
      overload: (pick.ot || 0) > 20,
      highRisk: pick.risk === '高',
      belowBand: pick.salary < pick.bandMin,
      soloProject: myProjects.filter((p) => p.key).length >= 2,
    },
  };
}

fs.mkdirSync(path.join(ROOT, 'web/data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'web/data/people-metrics.json'), JSON.stringify(out));
console.log('people-metrics:', Object.keys(out).length, '人');
for (const k of Object.keys(out)) {
  const o = out[k];
  console.log(`${o.person.name.padEnd(4)} ${o.source.emp_id} ${o.source.dept.padEnd(10)} loc90=${String(o.work.loc90).padStart(6)} tok=${String(o.work.tokens).padStart(7)} 项目=${o.projects.length} 绩效=${o.perf.grade}/${o.perf.score} 薪酬=${o.pay.salary}`);
}
