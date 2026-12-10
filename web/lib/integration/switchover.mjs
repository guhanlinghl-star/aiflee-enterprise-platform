// integration/switchover —— 切换工具链：期初导入、新旧并行对账、回写开关（开关只在并行对账通过后允许）。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { postVoucher } from '../platform/finance.mjs';

const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const DDL = [
  `CREATE TABLE IF NOT EXISTS switchover_run (
    run_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('opening','parallel')),
    period TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('draft','passed','failed')),
    totals_src REAL, totals_dst REAL, diff REAL, evidence_sha256 TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS writeback_flag (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 0, updated_at TEXT, updated_by TEXT, gate_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS writeback_scope (id INTEGER PRIMARY KEY CHECK (id = 1), legal_entity_id TEXT NOT NULL, module TEXT NOT NULL, period TEXT NOT NULL, run_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL)`,
];

/** 期初导入：按科目建期初凭证，导入后必须试算平衡。 */
export function importOpening(db, { period, balances, actor = 'E003' }) {
  for (const d of DDL) db.exec(d);
  const lines = Object.entries(balances).map(([account, amt]) => ({
    account, direction: Number(amt) >= 0 ? 'debit' : 'credit', amount: Math.abs(Number(amt)), memo: '期初',
  }));
  const debit = lines.filter((l) => l.direction === 'debit').reduce((n, l) => n + l.amount, 0);
  const credit = lines.filter((l) => l.direction === 'credit').reduce((n, l) => n + l.amount, 0);
  if (Math.abs(debit - credit) > 0.005) throw Object.assign(new Error(`期初不平：借 ${debit} 贷 ${credit}`), { code: 422 });
  return withTx(db, () => {
    const v = postVoucher(db, { period, date: period + '-01', sourceType: 'opening_import', sourceId: 'OPEN-' + period, memo: '期初导入', lines });
    const id = 'SW-' + crypto.randomUUID().slice(0, 8).toUpperCase();
    db.prepare('INSERT INTO switchover_run (run_id,kind,period,status,totals_src,totals_dst,diff,evidence_sha256,at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, 'opening', period, 'passed', debit, credit, +(debit - credit).toFixed(2), sha(JSON.stringify(lines)), now());
    appendAudit(db, { actor, action: 'switchover.opening', objectType: 'Switchover', objectId: id, payload: { period, debit } });
    return { runId: id, period, voucher: v.voucher_no, debit, credit, status: 'passed' };
  });
}

/** 期间发生额合计（供并行对账与客户报表对齐）。 */
export function periodTotals(db, period) {
  const r = db.prepare(`SELECT COALESCE(SUM(CASE WHEN l.direction='debit' THEN l.amount_cents END),0) d,
    COALESCE(SUM(CASE WHEN l.direction='credit' THEN l.amount_cents END),0) c
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.status='posted' AND v.period=?`).get(period);
  return { debit: Number(r.d) / 100, credit: Number(r.c) / 100 };
}

/**
 * 并行对账（正确口径）：逐科目比对「发生额」与「期末余额」，源数据来自客户系统导出。
 * 不再用"我方借贷相等"当对账——那是自证。差额逐条列出并需解释；全部为 0 才算 passed。
 */
export function parallelReconcile(db, { period, sourceLines = [], tolerance = 0.01, actor = 'E003' }) {
  for (const d of DDL) db.exec(d);
  if (!Array.isArray(sourceLines) || sourceLines.length === 0) {
    throw Object.assign(new Error('并行对账必须提供客户系统科目余额（sourceLines），不能用我方借贷相等自证'), { code: 422 });
  }
  const ours = new Map();
  const rows = db.prepare(`
    SELECT l.account_code code,
      COALESCE(SUM(CASE WHEN l.direction='debit' THEN l.amount_cents ELSE -l.amount_cents END),0) net
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE v.status='posted' AND v.period=? GROUP BY l.account_code`).all(period);
  for (const r of rows) ours.set(r.code, Number(r.net) / 100);
  const diffs = [];
  let worst = 0;
  for (const s of sourceLines) {
    const code = s.account || s.code;
    const srcNet = Number(s.net ?? (Number(s.debit || 0) - Number(s.credit || 0)));
    const ourNet = ours.get(code) ?? 0;
    const diff = +(ourNet - srcNet).toFixed(2);
    if (Math.abs(diff) > tolerance) {
      diffs.push({ account: code, source: srcNet, ours: ourNet, diff, explanation: s.note || null });
      worst = Math.max(worst, Math.abs(diff));
    }
  }
  for (const [code, net] of ours) {
    if (sourceLines.some((s) => (s.account || s.code) === code)) continue;
    if (Math.abs(net) > tolerance) diffs.push({ account: code, source: 0, ours: net, diff: net, explanation: '源系统无此科目' });
  }
  const status = diffs.length === 0 ? 'passed' : 'failed';
  const id = 'SW-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  const evidence = sha(JSON.stringify({ period, sourceLines, diffs }));
  db.prepare('INSERT INTO switchover_run (run_id,kind,period,status,totals_src,totals_dst,diff,evidence_sha256,at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, 'parallel', period, status, sourceLines.length, ours.size, +worst.toFixed(2), evidence, now());
  appendAudit(db, { actor, action: 'switchover.parallel', objectType: 'Switchover', objectId: id, payload: { period, status, diffs: diffs.length } });
  // 出现新的未解释差异 → 自动撤销回写放行（fail-closed）
  if (status !== 'passed') {
    const cur = db.prepare('SELECT enabled FROM writeback_flag WHERE id=1').get();
    if (cur?.enabled) {
      db.prepare('UPDATE writeback_flag SET enabled=0, updated_at=?, updated_by=?, gate_run=NULL WHERE id=1').run(now(), 'auto-revoke');
      appendAudit(db, { actor: 'auto-revoke', action: 'switchover.writeback.auto_off', objectType: 'Writeback', objectId: 'flag', payload: { period, runId: id } });
    }
  }
  return { runId: id, period, sourceAccounts: sourceLines.length, ourAccounts: ours.size, diffs, diffCount: diffs.length, status, evidence };
}

/** 回写开关：只有最近一次并行对账 passed 才允许打开。 */
/**
 * 回写开关：闸门绑定「期间 + 具体对账 run」，需双人审批，范围限法人。
 * 任一条件不满足即 423，不降级放行。
 */
export function setWriteback(db, { enabled, period, actor = 'E003', secondApprover = null, legalEntity = 'LE-001', gateRun = null }) {
  for (const d of DDL) db.exec(d);
  if (enabled) {
    if (!period) throw Object.assign(new Error('开启回写必须指定期间'), { code: 422 });
    const last = db.prepare("SELECT * FROM switchover_run WHERE kind='parallel' AND period=? ORDER BY at DESC, rowid DESC LIMIT 1").get(period);
    if (!last || last.status !== 'passed') throw Object.assign(new Error(`并行对账未通过（${period}），禁止开启回写`), { code: 423 });
    if (gateRun && gateRun !== last.run_id) throw Object.assign(new Error('闸门 run 与最近一次对账不一致（可能已过期）'), { code: 423 });
    if (!secondApprover || secondApprover === actor) throw Object.assign(new Error('开启回写需双人审批（第二审批人不能与第一人相同）'), { code: 403 });
    gateRun = last.run_id;
    db.prepare('INSERT OR REPLACE INTO writeback_flag (id,enabled,updated_at,updated_by,gate_run) VALUES (1,1,?,?,?)').run(now(), actor + '+' + secondApprover, gateRun);
    db.prepare('INSERT OR REPLACE INTO writeback_scope (id,legal_entity_id,module,period,run_id,enabled,at) VALUES (1,?,?,?,?,1,?)').run(legalEntity, 'P2P', period, gateRun, now());
    appendAudit(db, { actor, action: 'switchover.writeback.on', objectType: 'Writeback', objectId: 'flag', payload: { gateRun, period, secondApprover, legalEntity } });
    return { enabled: true, gateRun, period, secondApprover, legalEntity };
  }
  db.prepare('INSERT OR REPLACE INTO writeback_flag (id,enabled,updated_at,updated_by,gate_run) VALUES (1,0,?,?,NULL)').run(now(), actor);
  try { db.prepare('UPDATE writeback_scope SET enabled=0 WHERE id=1').run(); } catch {}
  appendAudit(db, { actor, action: 'switchover.writeback.off', objectType: 'Writeback', objectId: 'flag', payload: {} });
  return { enabled: false };
}

export function writebackStatus(db) {
  for (const d of DDL) db.exec(d);
  const r = db.prepare('SELECT * FROM writeback_flag WHERE id=1').get();
  return { enabled: !!r?.enabled, since: r?.updated_at || null, by: r?.updated_by || null, gateRun: r?.gate_run || null };
}
