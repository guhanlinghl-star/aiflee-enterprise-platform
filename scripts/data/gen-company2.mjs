// data/gen-company2 —— 补齐缺失系统：薪酬/订阅计费/预算/项目全流程/运营工单/日报月报/数字人/员工对话。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'));
db.exec('PRAGMA journal_mode=WAL'); db.exec('PRAGMA synchronous=OFF');
const t0 = Date.now();
let seed = 777;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const money = (a, b) => Math.round((a + rnd() * (b - a)) * 100) / 100;
const pad = (n, w = 4) => String(n).padStart(w, '0');
const YM = [];
for (const y of [2022, 2023, 2024, 2025, 2026]) for (let m = 1; m <= 12; m++) YM.push(`${y}-${pad(m, 2)}`);
const day = (ym) => `${ym}-${pad(ym === '2026-12' ? int(1, 6) : int(1, 28), 2)}`;
const plus = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const batch = (sql, rows, size = 4000) => { const st = db.prepare(sql); for (let i = 0; i < rows.length; i += size) { try { db.exec('BEGIN'); } catch {} for (const r of rows.slice(i, i + size)) { try { st.run(...r); } catch {} } try { db.exec('COMMIT'); } catch {} } };

for (const s of [
  `CREATE TABLE IF NOT EXISTS co_payroll_run (run_id TEXT PRIMARY KEY, period TEXT, headcount INTEGER, gross REAL, net REAL, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_payroll_item (id TEXT PRIMARY KEY, run_id TEXT, employee_id TEXT, base REAL, bonus REAL, social REAL, tax REAL, net REAL)`,
  `CREATE TABLE IF NOT EXISTS co_subscription (sub_id TEXT PRIMARY KEY, customer_id TEXT, plan TEXT, seats INTEGER, mrr REAL, started_at TEXT, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_billing (bill_id TEXT PRIMARY KEY, sub_id TEXT, period TEXT, amount REAL, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_budget (id TEXT PRIMARY KEY, dept_id TEXT, period TEXT, category TEXT, planned REAL, actual REAL)`,
  `CREATE TABLE IF NOT EXISTS co_project_initiative (project_id TEXT PRIMARY KEY, code TEXT, name TEXT, direction TEXT, owner TEXT, budget REAL, started_at TEXT, ended_at TEXT, status TEXT, kpi TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_wbs (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, name TEXT, owner TEXT, started_at TEXT, ended_at TEXT, progress REAL, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_risk (id TEXT PRIMARY KEY, project_id TEXT, kind TEXT, level TEXT, owner TEXT, status TEXT, opened_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_change (id TEXT PRIMARY KEY, project_id TEXT, kind TEXT, impact REAL, status TEXT, raised_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_acceptance (id TEXT PRIMARY KEY, project_id TEXT, milestone TEXT, accepted_by TEXT, accepted_at TEXT, result TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_ticket (id TEXT PRIMARY KEY, customer_id TEXT, subject TEXT, priority TEXT, status TEXT, opened_at TEXT, closed_at TEXT, assignee TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_incident (id TEXT PRIMARY KEY, service TEXT, severity TEXT, started_at TEXT, resolved_at TEXT, root_cause TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_deploy (id TEXT PRIMARY KEY, service TEXT, env TEXT, version TEXT, at TEXT, result TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_daily_report (id TEXT PRIMARY KEY, employee_id TEXT, work_date TEXT, project_id TEXT, done TEXT, plan TEXT, hours REAL, ai_generated INTEGER)`,
  `CREATE TABLE IF NOT EXISTS co_monthly_report (id TEXT PRIMARY KEY, org_id TEXT, period TEXT, revenue REAL, cost REAL, headcount INTEGER, highlights TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_dh_session (id TEXT PRIMARY KEY, employee_id TEXT, work_date TEXT, topic TEXT, turns INTEGER, outcome TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_dh_turn (id TEXT PRIMARY KEY, session_id TEXT, speaker TEXT, text TEXT, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_chat (id TEXT PRIMARY KEY, channel TEXT, from_emp TEXT, to_emp TEXT, text TEXT, at TEXT)`,
]) db.exec(s);

const emps = db.prepare('SELECT employee_id, hire_date, org_id FROM employee').all();
const empIds = emps.map((e) => e.employee_id);
const customers = db.prepare('SELECT customer_id FROM co_customer').all().map((x) => x.customer_id);
const projects = db.prepare('SELECT project_id FROM co_project').all().map((x) => x.project_id);
const orgs = db.prepare('SELECT id FROM org_unit WHERE id LIKE \'OU-%\' LIMIT 138').all().map((x) => x.id);

// ---------- 薪酬：60 个月 run；近 12 个月逐人明细 ----------
const runs = [], items = [];
for (const ym of YM) {
  const rid = `PAY-${ym}`;
  const n = emps.length;
  // 人均月薪 3.2 万（互联网中位数），年终奖在 12 月
  const gross = 32000 * n;
  const social = gross * 0.28, tax = gross * 0.12, net = gross - social - tax;
  runs.push([rid, ym, n, Math.round(gross * 100) / 100, Math.round(net * 100) / 100, 'closed']);
  if (ym >= '2025-13' || ym >= '2025-01') {
    for (const e of emps) {
      const base = money(18000, 55000), bonus = ym.endsWith('-12') ? money(10000, 90000) : 0;
      const g = base + bonus, s = Math.round(g * 0.28 * 100) / 100, t = Math.round(g * 0.12 * 100) / 100;
      items.push([`PI-${ym}-${e.employee_id}`, rid, e.employee_id, base, bonus, s, t, Math.round((g - s - t) * 100) / 100]);
    }
  }
}
batch('INSERT INTO co_payroll_run (run_id,period,headcount,gross,net,status) VALUES (?,?,?,?,?,?)', runs);
batch('INSERT INTO co_payroll_item (id,run_id,employee_id,base,bonus,social,tax,net) VALUES (?,?,?,?,?,?,?,?)', items, 5000);

// ---------- 订阅计费：3,000 订阅 × 24 个月账单 ----------
const subs = [], bills = [];
for (let i = 0; i < 3000; i++) {
  const sid = `SUB-${pad(i, 5)}`;
  const plan = pick(['standard', 'professional', 'enterprise']);
  const seats = int(5, 800);
  const mrr = Math.round(seats * (plan === 'enterprise' ? 120 : plan === 'professional' ? 60 : 25) * 100) / 100;
  subs.push([sid, pick(customers), plan, seats, mrr, day('2023-' + pad(int(1, 12), 2)), 'active']);
  for (const ym of YM.slice(-24)) bills.push([`BILL-${sid}-${ym}`, sid, ym, mrr, pick(['paid', 'paid', 'paid', 'open'])]);
}
batch('INSERT INTO co_subscription (sub_id,customer_id,plan,seats,mrr,started_at,status) VALUES (?,?,?,?,?,?,?)', subs);
batch('INSERT INTO co_billing (bill_id,sub_id,period,amount,status) VALUES (?,?,?,?,?)', bills, 5000);

// ---------- 预算：138 部门 × 60 月 × 6 科目 ----------
const budgets = [];
for (const g of orgs) for (const ym of YM) for (const cat of ['人力', '云资源', '市场', '差旅', '外包', '其他']) {
  const base = cat === '人力' ? 1_200_000 : cat === '云资源' ? 320_000 : cat === '市场' ? 500_000 : 120_000;
  const planned = Math.round(base * (0.8 + rnd() * 0.5));
  budgets.push([`BUD-${g}-${ym}-${cat}`, g, ym, cat, planned, Math.round(planned * (0.7 + rnd() * 0.6))]);
}
batch('INSERT INTO co_budget (id,dept_id,period,category,planned,actual) VALUES (?,?,?,?,?,?)', budgets, 5000);

// ---------- 项目全流程：60 个前沿项目 + WBS/里程碑/风险/变更/验收 ----------
const DIRECTIONS = [
  ['大模型训练平台', 'AI', '千卡集群调度、训练吞吐提升 30%'],
  ['推理网关与成本优化', 'AI', 'P99 延迟 < 200ms，成本降 40%'],
  ['RAG 知识中台', 'AI', '召回@5 ≥ 0.9，拒答正确率 ≥ 0.95'],
  ['智能推荐 4.0', '推荐', 'CTR +8%，GMV +3%'],
  ['实时特征平台', '数据', '特征延迟 < 1s，覆盖 200+ 特征'],
  ['湖仓一体', '数据', '存储成本降 35%，查询提速 3x'],
  ['多云成本治理', '云原生', '单位算力成本降 25%'],
  ['服务网格与可观测', '云原生', 'MTTR 从 40min 降到 15min'],
  ['出海电商站点', '出海', '首年 GMV 5 亿，转化率 ≥ 2.5%'],
  ['短剧内容分发', '内容', 'DAU 300 万，完播率 ≥ 35%'],
  ['数字人客服', '数字人', '自助解决率 ≥ 60%，满意度 ≥ 4.5'],
  ['直播电商中台', '内容', '开播效率 +50%，退货率 -2pp'],
  ['支付与清结算', '金融', '对账差错率 < 0.01%'],
  ['风控反欺诈', '安全', '欺诈损失率 < 0.3%'],
  ['零信任办公', '安全', '横向移动告警覆盖 100%'],
  ['研发效能平台', '工程', '需求交付周期 -30%'],
  ['多租户 SaaS 改造', '云原生', '单集群 500 租户，隔离达标'],
  ['国际化合规（GDPR/个保）', '合规', '跨境评估通过，DSR 响应 < 30 天'],
];
const initials = [], wbs = [], risks = [], changes = [], accepts = [];
for (let i = 0; i < 60; i++) {
  const [name, dir, kpi] = DIRECTIONS[i % DIRECTIONS.length];
  const pid = `PRJ-${pad(i, 4)}`;
  const sy = int(2, 4), ey = int(Math.max(sy, 4), 6);
  const start = `202${sy}-${pad(int(1, 12), 2)}-01`;
  const end = `202${ey}-${pad(int(1, 12), 2)}-28`;
  initials.push([pid, `INIT-${pad(i, 3)}`, `${name}${i >= DIRECTIONS.length ? '（二期）' : ''}`, dir, pick(empIds), money(2000000, 60000000), start, end, pick(['active', 'active', 'done']), kpi]);
  for (let t = 0; t < 20; t++) {
    wbs.push([`WBS-${pad(i, 3)}-${pad(t, 3)}`, pid, t < 4 ? null : `WBS-${pad(i, 3)}-${pad(int(0, 3), 3)}`, pick(['需求分析', '架构设计', '开发实现', '联调测试', '灰度发布', '数据看板', '安全评审']), pick(empIds), start, end, money(0, 100), pick(['done', 'in_progress', 'todo'])]);
  }
  for (let r = 0; r < 4; r++) risks.push([`RSK-${pad(i, 3)}-${r}`, pid, pick(['技术', '资源', '合规', '依赖']), pick(['high', 'medium', 'low']), pick(empIds), pick(['open', 'mitigated', 'closed']), day(start.slice(0, 7))]);
  for (let c = 0; c < 3; c++) changes.push([`CHG-${pad(i, 3)}-${c}`, pid, pick(['范围', '进度', '预算']), money(100000, 3000000), pick(['approved', 'rejected', 'pending']), plus(start, 60 + c * 20)]);
  for (let m = 0; m < 5; m++) accepts.push([`ACC-${pad(i, 3)}-${m}`, pid, `M${m + 1}`, pick(empIds), plus(start, 30 + m * 15), pick(['passed', 'passed', 'conditional'])]);
}
batch('INSERT OR REPLACE INTO co_project_initiative (project_id,code,name,direction,owner,budget,started_at,ended_at,status,kpi) VALUES (?,?,?,?,?,?,?,?,?,?)', initials);
batch('INSERT INTO co_wbs (id,project_id,parent_id,name,owner,started_at,ended_at,progress,status) VALUES (?,?,?,?,?,?,?,?,?)', wbs, 5000);
batch('INSERT INTO co_risk (id,project_id,kind,level,owner,status,opened_at) VALUES (?,?,?,?,?,?,?)', risks);
batch('INSERT INTO co_change (id,project_id,kind,impact,status,raised_at) VALUES (?,?,?,?,?,?)', changes);
batch('INSERT INTO co_acceptance (id,project_id,milestone,accepted_by,accepted_at,result) VALUES (?,?,?,?,?,?)', accepts);

// ---------- 运营：工单 / 故障 / 发布 ----------
const tickets = [], incidents = [], deploys = [];
const SERVICES = ['gateway', 'order', 'payment', 'recommend', 'search', 'chat', 'live', 'billing', 'auth', 'risk'];
for (let i = 0; i < 40000; i++) {
  const open = day(YM[int(0, YM.length - 1)]);
  const closed = rnd() > 0.08 ? plus(open, int(1, 5)) : null;
  tickets.push([`TK-${pad(i, 6)}`, pick(customers), pick(['无法登录', '支付失败', '页面卡顿', '数据不准', '功能咨询']), pick(['P0', 'P1', 'P2', 'P3']), closed ? 'closed' : 'open', open, closed, pick(empIds)]);
}
for (let i = 0; i < 600; i++) {
  const st = `${day(YM[int(0, YM.length - 1)])}T${pad(int(0, 23), 2)}:00:00Z`;
  const endt = new Date(Date.parse(st) + 3600 * 1000).toISOString().replace('.000Z', 'Z');
  incidents.push([`INC-${pad(i, 5)}`, pick(SERVICES), pick(['P0', 'P1', 'P2']), st, endt, pick(['发布引入', '容量不足', '依赖超时', '配置错误', '慢查询'])]);
}
for (let i = 0; i < 4000; i++) deploys.push([`DEP-${pad(i, 5)}`, pick(SERVICES), pick(['prod', 'prod', 'staging']), `v1.${int(0, 9)}.${int(0, 20)}`, `${day(YM[int(0, YM.length - 1)])}T${pad(int(0, 23), 2)}:30:00Z`, pick(['success', 'success', 'success', 'rolled_back'])]);
batch('INSERT INTO co_ticket (id,customer_id,subject,priority,status,opened_at,closed_at,assignee) VALUES (?,?,?,?,?,?,?,?)', tickets, 5000);
batch('INSERT INTO co_incident (id,service,severity,started_at,resolved_at,root_cause) VALUES (?,?,?,?,?,?)', incidents);
batch('INSERT INTO co_deploy (id,service,env,version,at,result) VALUES (?,?,?,?,?,?)', deploys);

// ---------- 日报 / 月报 ----------
const dailies = [], monthlies = [];
const DAYS = [];
for (const ym of YM.slice(-24)) for (let d = 1; d <= 20; d++) DAYS.push(`${ym}-${pad(d, 2)}`);
for (let i = 0; i < DAYS.length; i += 1) {
  const date = DAYS[i];
  for (let k = 0; k < 550; k++) {
    const e = pick(emps);
    const wd = date < e.hire_date ? e.hire_date : date;
    dailies.push([`DR-${pad(i, 4)}-${pad(k, 4)}`, e.employee_id, wd, pick(projects), pick(['完成接口联调', '修复线上缺陷', '数据核对', '方案评审', '灰度发布']), pick(['继续迭代', '回归测试', '等待依赖']), money(4, 10), rnd() > 0.3 ? 1 : 0]);
  }
}
for (const ym of YM) for (const g of orgs) {
  monthlies.push([`MR-${g}-${ym}`, g, ym, money(1000000, 30000000), money(800000, 25000000), int(50, 400), pick(['收入超预算 8%', '人力成本上升', '云成本优化达标', '项目延期 2 周'])]);
}
batch('INSERT INTO co_daily_report (id,employee_id,work_date,project_id,done,plan,hours,ai_generated) VALUES (?,?,?,?,?,?,?,?)', dailies, 5000);
batch('INSERT INTO co_monthly_report (id,org_id,period,revenue,cost,headcount,highlights) VALUES (?,?,?,?,?,?,?)', monthlies, 5000);

// ---------- 数字人对话 + 员工对话 ----------
const sessions = [], turns = [], chats = [];
for (let i = 0; i < 20000; i++) {
  const e = pick(emps);
  const sid = `DH-${pad(i, 6)}`;
  const date = day(YM[int(6, YM.length - 1)]);
  sessions.push([sid, e.employee_id, date, pick(['项目进度对齐', '本周风险', '需求澄清', '绩效自评', '排期确认']), int(3, 8), pick(['aligned', 'blocked', 'need_human'])]);
  for (let t = 0; t < 4; t++) {
    turns.push([`DHT-${pad(i, 6)}-${t}`, sid, t % 2 === 0 ? 'digital_human' : 'employee', t % 2 === 0 ? `你在 ${pick(projects)} 的 WBS 有 ${int(1, 5)} 项滞后，建议先处理依赖项。` : `收到，我 ${pick(['今天', '本周', '明天'])}更新进度。`, `${date}T09:${pad(t * 5, 2)}:00Z`]);
  }
}
for (let i = 0; i < 120000; i++) {
  chats.push([`CH-${pad(i, 7)}`, pick(['#proj-a', '#fin', '#hr', '#ops', '#random']), pick(empIds), pick(empIds), pick(['这个需求今天评审', '数据对不上，我查下', '发布窗口定在周四', '报表口径确认下', '客户要延期', '好的，我跟进']), `${day(YM[int(6, YM.length - 1)])}T1${int(0, 9)}:${pad(int(0, 59), 2)}:00Z`]);
}
batch('INSERT INTO co_dh_session (id,employee_id,work_date,topic,turns,outcome) VALUES (?,?,?,?,?,?)', sessions, 5000);
batch('INSERT INTO co_dh_turn (id,session_id,speaker,text,at) VALUES (?,?,?,?,?)', turns, 5000);
batch('INSERT INTO co_chat (id,channel,from_emp,to_emp,text,at) VALUES (?,?,?,?,?,?)', chats, 5000);

const c = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { return -1; } };
console.log(JSON.stringify({
  payroll_run: c('co_payroll_run'), payroll_item: c('co_payroll_item'),
  subscription: c('co_subscription'), billing: c('co_billing'), budget: c('co_budget'),
  projects: c('co_project_initiative'), wbs: c('co_wbs'), risks: c('co_risk'), changes: c('co_change'), acceptances: c('co_acceptance'),
  tickets: c('co_ticket'), incidents: c('co_incident'), deploys: c('co_deploy'),
  daily: c('co_daily_report'), monthly: c('co_monthly_report'), dh_session: c('co_dh_session'), dh_turn: c('co_dh_turn'), chat: c('co_chat'),
  ms: Date.now() - t0,
}, null, 1));
