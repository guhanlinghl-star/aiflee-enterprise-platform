// aiops —— 日报→风险→月报闭环 + 数字员工/替代方案。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { extractRisks, draftMonthly, confirmMonthly, readDailySignals } from '../lib/hr/aiops.mjs';
import { buildReplacementPlan, seedAgents, orgSnapshot, AUTONOMY, AGENT_CATALOG } from '../lib/hr/digital_worker.mjs';

const platform = new DatabaseSync(':memory:');
// 平台侧最小表：审计链与组织（闭环要写审计、月报要读组织名）
platform.exec(`CREATE TABLE audit_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT, at TEXT, actor TEXT, action TEXT, object_type TEXT, object_id TEXT, payload_json TEXT, prev_hash TEXT, hash TEXT)`);
platform.exec(`CREATE TABLE org_unit (id TEXT PRIMARY KEY, name TEXT)`);
platform.prepare('INSERT INTO org_unit VALUES (?,?)').run('OU-1', '研发一中心');
const company = new DatabaseSync(':memory:');
company.exec(`CREATE TABLE co_daily_report (id TEXT PRIMARY KEY, employee_id TEXT, work_date TEXT, project_id TEXT, done TEXT, plan TEXT, hours REAL, ai_generated INTEGER)`);
company.exec(`CREATE TABLE employee (employee_id TEXT PRIMARY KEY, org_id TEXT, hire_date TEXT)`);
company.exec(`CREATE TABLE org_unit (id TEXT PRIMARY KEY, name TEXT)`);
company.exec(`CREATE TABLE voucher_line (line_id TEXT PRIMARY KEY, account_code TEXT, direction TEXT, amount_cents INTEGER)`);
company.exec(`CREATE TABLE co_acceptance (id TEXT PRIMARY KEY, project_id TEXT, milestone TEXT, accepted_by TEXT, accepted_at TEXT, result TEXT)`);
company.exec(`CREATE TABLE project_experience (id TEXT PRIMARY KEY, employee_id TEXT, project_id TEXT, role TEXT, months REAL, outcome TEXT, tech_stack TEXT)`);
company.prepare('INSERT INTO org_unit VALUES (?,?)').run('OU-1', '研发一中心');
company.prepare('INSERT INTO employee VALUES (?,?,?)').run('E1', 'OU-1', '2024-01-01');
for (let i = 0; i < 8; i++) {
  company.prepare('INSERT INTO co_daily_report VALUES (?,?,?,?,?,?,?,?)').run(`DR${i}`, 'E1', '2026-11-05', 'PRJ-X', i < 5 ? '接口延期阻塞' : '正常', '继续', i < 3 ? 11 : 8, i % 2);
}
company.prepare('INSERT INTO voucher_line VALUES (?,?,?,?)').run('L1', '6001', 'credit', 100000);
company.prepare('INSERT INTO co_acceptance VALUES (?,?,?,?,?,?)').run('A1', 'PRJ-X', 'M1', 'E1', '2026-11-10', 'passed');
company.prepare('INSERT INTO project_experience VALUES (?,?,?,?,?,?,?)').run('P1', 'E1', 'PRJ-X', '工程师', 6, '成功', 'Go');

test('日报信号：统计条数、阻塞、加班与风险分', () => {
  const s = readDailySignals(company, { period: '2026-11' });
  assert.equal(s.reports, 8);
  assert.equal(s.aiGenerated, 4);
  assert.equal(s.byProject[0].blocked, 5);
  assert.ok(s.byProject[0].riskScore > 1);
});

test('提风险：高风险项带证据引用与建议，并写信号表', () => {
  const r = extractRisks(platform, { period: '2026-11', dataDb: company, minScore: 0.5 });
  assert.ok(r.risks.length >= 1);
  const high = r.risks[0];
  assert.ok(['high', 'medium', 'low'].includes(high.severity));
  assert.ok(high.evidence.length >= 1);
  assert.ok(platform.prepare('SELECT COUNT(*) c FROM ai_risk_item').get().c >= 1);
  assert.ok(platform.prepare('SELECT COUNT(*) c FROM ai_daily_signal').get().c >= 1);
});

test('月报草稿：含数据与风险，标记 draft；不改原文哈希不能确认', () => {
  const m = draftMonthly(platform, { orgId: 'OU-1', period: '2026-11', dataDb: company });
  assert.equal(m.status, 'draft');
  assert.ok(m.markdown.includes('月报（草稿）'));
  assert.ok(m.markdown.includes('风险'));
  assert.throws(() => confirmMonthly(platform, { draftId: m.id, confirmedBy: 'E2', content: '篡改内容' }), /内容已变更/);
  const c = confirmMonthly(platform, { draftId: m.id, confirmedBy: 'E2' });
  assert.equal(c.status, 'confirmed');
  assert.throws(() => confirmMonthly(platform, { draftId: m.id, confirmedBy: 'E2' }), /已处理/);
});

test('数字员工：28 类定义、自治级别合法、实例与替代方案可生成', () => {
  const r = seedAgents(platform, { orgs: ['OU-1', 'OU-2'] });
  assert.equal(r.definitions, AGENT_CATALOG.length);
  assert.ok(r.instances >= 4);
  const snap = orgSnapshot(platform);
  assert.ok(snap.definitions.every((d) => Object.keys(AUTONOMY).includes(d.autonomy)));
  assert.ok(snap.form.layers.length === 4);
});

test('替代方案：释放 FTE 与新角色可算，净变化为减少', () => {
  const p = buildReplacementPlan();
  assert.ok(p.scope > 10000);
  assert.ok(p.releasedFte > 0);
  assert.ok(p.newRoles > 0);
  assert.equal(p.netChange, Math.round(p.releasedFte - p.newRoles));
  assert.ok(Object.keys(p.byHorizon).length >= 2);
});
