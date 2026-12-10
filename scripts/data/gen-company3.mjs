// data/gen-company3 —— 人才画像与组织洞察：技术标签、项目经验、心理测量、管理者、团队洞察、工时估算。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'));
db.exec('PRAGMA journal_mode=WAL'); db.exec('PRAGMA synchronous=OFF');
let seed = 9911;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pad = (n, w = 4) => String(n).padStart(w, '0');
const batch = (sql, rows, size = 4000) => { const st = db.prepare(sql); for (let i = 0; i < rows.length; i += size) { try { db.exec('BEGIN'); } catch {} for (const r of rows.slice(i, i + size)) { try { st.run(...r); } catch {} } try { db.exec('COMMIT'); } catch {} } };

for (const s of [
  `CREATE TABLE IF NOT EXISTS skill_tag (id TEXT PRIMARY KEY, name TEXT, category TEXT, kind TEXT, rarity REAL)`,
  `CREATE TABLE IF NOT EXISTS employee_skill (id TEXT PRIMARY KEY, employee_id TEXT, skill_id TEXT, level INTEGER, years REAL, evidence TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS employee_psych (employee_id TEXT PRIMARY KEY, mbti TEXT, blood TEXT, zodiac TEXT, disc TEXT, big5_o REAL, big5_c REAL, big5_e REAL, big5_a REAL, big5_n REAL, risk_appetite REAL, chronotype TEXT, measured_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS manager_profile (employee_id TEXT PRIMARY KEY, span INTEGER, team_size INTEGER, attrition REAL, engagement REAL, decision_speed REAL, delegation REAL)`,
  `CREATE TABLE IF NOT EXISTS team_insight (org_id TEXT PRIMARY KEY, size INTEGER, avg_tenure_years REAL, skill_diversity REAL, psych_mix TEXT, risk_index REAL, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS project_experience (id TEXT PRIMARY KEY, employee_id TEXT, project_id TEXT, role TEXT, months REAL, outcome TEXT, tech_stack TEXT)`,
  `CREATE TABLE IF NOT EXISTS work_estimate (id TEXT PRIMARY KEY, task_type TEXT, complexity TEXT, estimated_hours REAL, actual_hours REAL, deviation REAL, project_id TEXT, created_at TEXT)`,
]) db.exec(s);

const TAGS = [
  ['语言', 'Java'], ['语言', 'Go'], ['语言', 'Rust'], ['语言', 'Python'], ['语言', 'TypeScript'], ['语言', 'C++'], ['语言', 'Kotlin'],
  ['前端', 'React'], ['前端', 'Vue'], ['前端', 'Flutter'], ['前端', 'Three.js'], ['前端', 'WebGL'],
  ['后端', 'Spring Boot'], ['后端', 'gRPC'], ['后端', 'Kafka'], ['后端', 'Redis'], ['后端', 'MySQL'], ['后端', 'PostgreSQL'],
  ['数据', 'Spark'], ['数据', 'Flink'], ['数据', 'Airflow'], ['数据', 'DuckDB'], ['数据', 'Iceberg'], ['数据', 'ClickHouse'],
  ['AI', 'PyTorch'], ['AI', 'LLM 微调'], ['AI', 'RAG'], ['AI', 'Agent'], ['AI', '向量检索'], ['AI', '多模态'], ['AI', '推理优化'],
  ['云', 'Kubernetes'], ['云', 'Istio'], ['云', 'Terraform'], ['云', '可观测性'], ['云', '成本治理'],
  ['安全', '零信任'], ['安全', 'SDL'], ['安全', '渗透测试'], ['安全', '数据合规'],
  ['产品', '需求分析'], ['产品', '增长实验'], ['产品', 'AB/实验平台'], ['设计', '交互设计'], ['设计', '可视化'],
  ['运营', '用户运营'], ['运营', '内容运营'], ['运营', '投放优化'],
  ['管理', '团队管理'], ['管理', '项目管理'], ['管理', '跨部门协同'],
  ['财务', '合并报表'], ['财务', '税务筹划'], ['财务', '财务建模'],
  ['法务', '合同审查'], ['法务', '数据合规'], ['法务', '诉讼管理'],
];
const tagRows = TAGS.map(([cat, name], i) => [`SK-${pad(i, 3)}`, name, cat, rnd() > 0.7 ? '稀缺' : '通用', +(0.3 + rnd() * 0.7).toFixed(2)]);
batch('INSERT OR REPLACE INTO skill_tag (id,name,category,kind,rarity) VALUES (?,?,?,?,?)', tagRows);
const tagIds = tagRows.map((t) => t[0]);
const tagName = new Map(tagRows.map((t) => [t[0], t[1]]));

const emps = db.prepare('SELECT employee_id, org_id, hire_date FROM employee').all();
const projs = db.prepare('SELECT project_id FROM co_project_initiative').all().map((p) => p.project_id);
const ROLES = ['工程师', '高级工程师', '技术负责人', '产品经理', '设计师', '数据分析师', '项目经理', '测试'];
const MBTI = ['INTJ', 'INTP', 'ENTJ', 'ENTP', 'INFJ', 'INFP', 'ENFJ', 'ENFP', 'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ', 'ISTP', 'ISFP', 'ESTP', 'ESFP'];
const BLOOD = ['A', 'B', 'O', 'AB'];
const ZODIAC = ['白羊', '金牛', '双子', '巨蟹', '狮子', '处女', '天秤', '天蝎', '射手', '摩羯', '水瓶', '双鱼'];
const DISC = ['D', 'I', 'S', 'C'];

const skills = [], psych = [], mgr = [], exp = [], est = [];
for (const e of emps) {
  const n = int(3, 8);
  const chosen = new Set();
  while (chosen.size < n) chosen.add(pick(tagIds));
  for (const s of chosen) skills.push([`ES-${e.employee_id}-${s}`, e.employee_id, s, int(1, 5), +(rnd() * 8).toFixed(1), pick(['项目实践', '认证', '开源贡献', '内部培训']), e.hire_date]);
  psych.push([e.employee_id, pick(MBTI), pick(BLOOD), pick(ZODIAC), pick(DISC), +(rnd()).toFixed(2), +(rnd()).toFixed(2), +(rnd()).toFixed(2), +(rnd()).toFixed(2), +(rnd()).toFixed(2), +(rnd()).toFixed(2), pick(['晨型', '夜型', '中性']), '2026-06-01']);
  if (rnd() > 0.85) mgr.push([e.employee_id, int(3, 15), int(3, 120), +(rnd() * 0.25).toFixed(3), +(0.5 + rnd() * 0.5).toFixed(2), +(0.4 + rnd() * 0.6).toFixed(2), +(0.4 + rnd() * 0.6).toFixed(2)]);
  for (let i = 0; i < int(1, 4); i++) exp.push([`PE-${e.employee_id}-${pad(i, 2)}`, e.employee_id, pick(projs), pick(ROLES), +(rnd() * 24).toFixed(1), pick(['成功', '成功', '延期', '失败']), pick([...chosen].slice(0, 3).map((s) => tagName.get(s)).join('/'))]);
}
for (let i = 0; i < 20000; i++) {
  const estimated = +(int(4, 200) * (0.8 + rnd() * 0.4)).toFixed(1);
  const actual = +(estimated * (0.7 + rnd() * 0.6)).toFixed(1);
  est.push([`EST-${pad(i, 6)}`, pick(['接口开发', '前端页面', '数据管道', '模型微调', '测试用例', '故障修复', '方案设计']), pick(['S', 'M', 'L', 'XL']), estimated, actual, +((actual - estimated) / estimated).toFixed(3), pick(projs), `${pick(['2025', '2026'])}-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`]);
}
batch('INSERT OR REPLACE INTO employee_skill (id,employee_id,skill_id,level,years,evidence,updated_at) VALUES (?,?,?,?,?,?,?)', skills, 5000);
batch('INSERT OR REPLACE INTO employee_psych (employee_id,mbti,blood,zodiac,disc,big5_o,big5_c,big5_e,big5_a,big5_n,risk_appetite,chronotype,measured_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', psych, 5000);
batch('INSERT OR REPLACE INTO manager_profile (employee_id,span,team_size,attrition,engagement,decision_speed,delegation) VALUES (?,?,?,?,?,?,?)', mgr, 5000);
batch('INSERT OR REPLACE INTO project_experience (id,employee_id,project_id,role,months,outcome,tech_stack) VALUES (?,?,?,?,?,?,?)', exp, 5000);
batch('INSERT OR REPLACE INTO work_estimate (id,task_type,complexity,estimated_hours,actual_hours,deviation,project_id,created_at) VALUES (?,?,?,?,?,?,?,?)', est, 5000);

// 团队洞察（按组织聚合）
const teams = db.prepare('SELECT id FROM org_unit WHERE id LIKE \'OU-%\'').all().map((o) => o.id);
const rows = [];
for (const g of teams) {
  const size = db.prepare('SELECT COUNT(*) c FROM employee WHERE org_id=?').get(g).c;
  if (!size) continue;
  const skills = db.prepare('SELECT COUNT(DISTINCT s.skill_id) c FROM employee_skill s JOIN employee e ON e.employee_id=s.employee_id WHERE e.org_id=?').get(g).c;
  const diversity = size ? Math.min(1, skills / Math.max(1, size)) : 0;
  const mix = db.prepare('SELECT mbti, COUNT(*) c FROM employee_psych p JOIN employee e ON e.employee_id=p.employee_id WHERE e.org_id=? GROUP BY mbti ORDER BY c DESC LIMIT 3').all(g).map((x) => x.mbti).join('/');
  rows.push([g, size, +(rnd() * 6).toFixed(1), +diversity.toFixed(3), mix, +(rnd()).toFixed(2), '2026-12-01']);
}
batch('INSERT OR REPLACE INTO team_insight (org_id,size,avg_tenure_years,skill_diversity,psych_mix,risk_index,updated_at) VALUES (?,?,?,?,?,?,?)', rows);
const c = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { return -1; } };
console.log(JSON.stringify({ skills: c('employee_skill'), psych: c('employee_psych'), managers: c('manager_profile'), experience: c('project_experience'), estimates: c('work_estimate'), teams: c('team_insight'), tags: c('skill_tag') }, null, 1));
