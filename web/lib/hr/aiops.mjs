// hr/aiops —— AI 读日报 → 提风险 → 出月报：一条可复跑、可审计、需人确认的闭环。
import crypto from 'node:crypto';
import { appendAudit } from '../platform/audit.mjs';
import { recordInvocation, confirmInvocation } from '../ontology/ai-evidence.mjs';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => new Date().toISOString();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS ai_daily_signal (
    id TEXT PRIMARY KEY, period TEXT NOT NULL, org_id TEXT, project_id TEXT,
    reports INTEGER NOT NULL, blocked INTEGER NOT NULL, overtime INTEGER NOT NULL,
    risk_score REAL NOT NULL, keywords TEXT, evidence_refs TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ai_risk_item (
    id TEXT PRIMARY KEY, period TEXT NOT NULL, org_id TEXT, project_id TEXT, title TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('low','medium','high')), evidence_refs TEXT,
    suggestion TEXT, status TEXT NOT NULL DEFAULT 'proposed', at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ai_monthly_draft (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL, period TEXT NOT NULL, markdown TEXT NOT NULL,
    evidence_sha TEXT NOT NULL, invocation_id TEXT, status TEXT NOT NULL CHECK (status IN ('draft','confirmed','rejected')),
    confirmed_by TEXT, confirmed_at TEXT, at TEXT NOT NULL)`,
];

const RISK_WORDS = [
  { re: /(延期|滞后|阻塞|卡住)/, w: 3, title: '进度延期' },
  { re: /(线上|故障|回滚|事故)/, w: 3, title: '线上稳定性' },
  { re: /(依赖|等待|等.*接口)/, w: 2, title: '外部依赖' },
  { re: /(加班|通宵|连轴)/, w: 2, title: '人力过载' },
  { re: /(需求变更|改需求|范围)/, w: 2, title: '范围蔓延' },
  { re: /(数据.*不.*对|口径)/, w: 2, title: '数据口径' },
];

/** 第一步：读日报，做信号聚合（不写库）。 */
export function readDailySignals(db, { period, orgId = null }) {
  const where = ['r.work_date LIKE ?'];
  const args = [`${period}%`];
  if (orgId) { where.push('e.org_id = ?'); args.push(orgId); }
  const rows = db.prepare(`SELECT r.id, r.employee_id, r.project_id, r.done, r.plan, r.hours, r.ai_generated, e.org_id
    FROM co_daily_report r JOIN employee e ON e.employee_id=r.employee_id WHERE ${where.join(' AND ')}`).all(...args);
  const byProject = new Map();
  for (const r of rows) {
    const key = r.project_id || '未归属';
    const cur = byProject.get(key) || { project: key, reports: 0, blocked: 0, overtime: 0, keywords: {}, sample: [] };
    cur.reports++;
    if (/阻塞|卡住|延期|等待/.test(`${r.done}${r.plan}`)) cur.blocked++;
    if (r.hours >= 10) cur.overtime++;
    for (const w of RISK_WORDS) {
      const m = `${r.done}${r.plan}`.match(w.re);
      if (m) cur.keywords[w.title] = (cur.keywords[w.title] || 0) + 1;
    }
    if (cur.sample.length < 3) cur.sample.push(r.id);
    byProject.set(key, cur);
  }
  const items = [...byProject.values()].map((x) => {
    const kw = Object.values(x.keywords).reduce((n, v) => n + v, 0);
    const score = +((x.blocked / Math.max(1, x.reports)) * 4 + (x.overtime / Math.max(1, x.reports)) * 2 + kw / Math.max(1, x.reports) * 3).toFixed(2);
    return { ...x, riskScore: score };
  }).sort((a, b) => b.riskScore - a.riskScore);
  return { period, orgId, reports: rows.length, byProject: items, aiGenerated: rows.filter((r) => r.ai_generated).length };
}

/** 第二步：把信号变成风险项（规则可解释、带证据引用）。 */
export function extractRisks(db, { period, orgId = null, minScore = 0.6, dataDb = null }) {
  for (const d of DDL) db.exec(d);
  // 业务数据可能在大库（company.db），产物写平台库
  const sig = readDailySignals(dataDb || db, { period, orgId });
  const risks = [];
  for (const p of sig.byProject) {
    if (p.riskScore < minScore) continue;
    const severity = p.riskScore >= 2.2 ? 'high' : p.riskScore >= 1.2 ? 'medium' : 'low';
    const top = Object.entries(p.keywords).sort((a, b) => b[1] - a[1])[0];
    const title = top ? `${p.project}：${top[0]}（${p.blocked}/${p.reports} 条日报提及）` : `${p.project}：高风险信号`;
    const id = 'RK-' + sha(`${period}:${p.project}`).slice(0, 10);
    db.prepare('INSERT OR REPLACE INTO ai_risk_item (id,period,org_id,project_id,title,severity,evidence_refs,suggestion,status,at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, period, orgId, p.project, title, severity, JSON.stringify(p.sample), severity === 'high' ? '建议本周内指派负责人复盘并给出追赶计划' : '纳入月报跟踪', 'proposed', now());
    risks.push({ id, title, severity, evidence: p.sample, score: p.riskScore });
  }
  const id = 'SG-' + sha(`${period}:${orgId || 'all'}`).slice(0, 10);
  db.prepare('INSERT OR REPLACE INTO ai_daily_signal (id,period,org_id,project_id,reports,blocked,overtime,risk_score,keywords,evidence_refs,at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, period, orgId, null, sig.reports, sig.byProject.reduce((n, x) => n + x.blocked, 0), sig.byProject.reduce((n, x) => n + x.overtime, 0),
      sig.byProject[0]?.riskScore || 0, JSON.stringify(sig.byProject.slice(0, 5)), JSON.stringify(sig.byProject.slice(0, 3).flatMap((x) => x.sample)), now());
  appendAudit(db, { actor: 'ai-reader', action: 'ai.risks.extract', objectType: 'Period', objectId: period, payload: { risks: risks.length, reports: sig.reports } });
  return { period, reports: sig.reports, risks, aiGeneratedReports: sig.aiGenerated };
}

/** 第三步：生成月报草稿（数字来自库，AI 只组织语言；不自动发布）。 */
export function draftMonthly(db, { orgId, period, actor = 'ai-writer', dataDb = null }) {
  for (const d of DDL) db.exec(d);
  const src = dataDb || db;
  const o = db.prepare('SELECT id,name FROM org_unit WHERE id=?').get(orgId) || { id: orgId, name: orgId };
  const fin = src.prepare("SELECT ROUND(SUM(amount_cents)/100,2) rev FROM voucher_line WHERE account_code LIKE '6%' AND direction='credit'").get().rev || 0;
  const delivered = src.prepare("SELECT COUNT(*) c FROM co_acceptance WHERE result='passed' AND accepted_at <= ?").get(`${period}-31`).c;
  const headcount = src.prepare('SELECT COUNT(*) c FROM employee WHERE org_id=?').get(orgId).c;
  const risks = db.prepare("SELECT title,severity FROM ai_risk_item WHERE period=? AND (org_id=? OR org_id IS NULL) ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END LIMIT 6").all(period, orgId);
  const reports = src.prepare(`SELECT COUNT(*) c FROM co_daily_report r JOIN employee e ON e.employee_id=r.employee_id WHERE r.work_date LIKE ? AND e.org_id=?`).get(`${period}%`, orgId).c;
  const md = [
    `# ${o.name} · ${period} 月报（草稿）`,
    '',
    `## 一、经营`,
    `- 公司口径收入（科目 6* 贷方，全公司）：¥${Number(fin).toLocaleString('zh-CN')}`,
    `- 本团队人力成本（${headcount} 人 × 3.2 万/月）：¥${(headcount * 32000).toLocaleString('zh-CN')}`,
    `- 累计通过验收里程碑（截至本月）：${delivered} 个`,
    `- 团队人数：${headcount}`,
    '',
    `## 二、交付与过程`,
    `- 日报：${reports} 份（其中 AI 生成 ${src.prepare("SELECT COUNT(*) c FROM co_daily_report r JOIN employee e ON e.employee_id=r.employee_id WHERE r.work_date LIKE ? AND e.org_id=? AND r.ai_generated=1").get(`${period}%`, orgId).c} 份）`,
    `- 项目经验覆盖率：${src.prepare('SELECT COUNT(DISTINCT project_id) c FROM project_experience').get().c} 个项目`,
    '',
    `## 三、风险`,
    risks.length ? risks.map((r) => `- [${r.severity}] ${r.title}`).join('\n') : '- 本月无高风险信号',
    '',
    `## 四、下月建议`,
    '- 高风险项：指派负责人 + 追赶计划（需人工确认）',
    '- 继续用 AI 读日报，阈值与关键词每月复核一次',
    '',
    `> 本稿由 AI 生成，数据来自库内台账；发布前必须人工确认。`,
  ].join('\n');
  const id = 'MR-' + sha(`${orgId}:${period}`).slice(0, 10);
  const ev = sha(md);
  db.prepare('INSERT OR REPLACE INTO ai_monthly_draft (id,org_id,period,markdown,evidence_sha,status,at) VALUES (?,?,?,?,?,?,?)')
    .run(id, orgId, period, md, ev, 'draft', now());
  appendAudit(db, { actor, action: 'ai.monthly.draft', objectType: 'MonthlyReport', objectId: id, payload: { orgId, period, sha: ev } });
  return { id, orgId, period, markdown: md, evidenceSha: ev, status: 'draft' };
}

/** 第四步：人确认后才落正式月报（并回写 co_monthly_report）。 */
export function confirmMonthly(db, { draftId, confirmedBy, content }) {
  for (const d of DDL) db.exec(d);
  const d = db.prepare('SELECT * FROM ai_monthly_draft WHERE id=?').get(draftId);
  if (!d) throw Object.assign(new Error('草稿不存在'), { code: 404 });
  if (d.status !== 'draft') throw Object.assign(new Error('草稿已处理'), { code: 409 });
  if (sha(content ?? d.markdown) !== d.evidence_sha) throw Object.assign(new Error('内容已变更，旧确认失效'), { code: 409 });
  db.prepare("UPDATE ai_monthly_draft SET status='confirmed', confirmed_by=?, confirmed_at=? WHERE id=?").run(confirmedBy, now(), draftId);
  db.exec('CREATE TABLE IF NOT EXISTS co_monthly_report (id TEXT PRIMARY KEY, org_id TEXT, period TEXT, revenue REAL, cost REAL, headcount INTEGER, highlights TEXT)');
  db.prepare('INSERT OR REPLACE INTO co_monthly_report (id,org_id,period,revenue,cost,headcount,highlights) VALUES (?,?,?,?,?,?,?)')
    .run(`AIMR-${draftId}`, d.org_id, d.period, 0, 0, 0, `AI 生成并经 ${confirmedBy} 确认`);
  appendAudit(db, { actor: confirmedBy, action: 'ai.monthly.confirm', objectType: 'MonthlyReport', objectId: draftId, payload: {} });
  return { draftId, status: 'confirmed', confirmedBy };
}
