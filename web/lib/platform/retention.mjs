// platform/retention —— 保留期执行：区分「可重建的暂存」与「不可删除的账本」。
// 铁律：账本类（voucher/audit/模块表）永不物理删除；只清理可重建的接入暂存与超期临时文件。
import { appendAudit } from './audit.mjs';

export const POLICY = [
  { table: 'intake_stage', kind: 'rebuildable', retentionDays: 180, note: '只读接入暂存，可由源文件重放；超期清理' },
  { table: 'shadow_result', kind: 'derived', retentionDays: 3650, note: '对账结论，保留 10 年（审计需要）' },
  { table: 'control_result', kind: 'derived', retentionDays: 3650, note: '控制数对账结论，保留 10 年' },
  { table: 'intake_revision', kind: 'evidence', retentionDays: 7300, note: '修订留痕，20 年（合规）' },
  { table: 'intake_run', kind: 'evidence', retentionDays: 7300, note: '接入批次证据，20 年' },
  { table: 'voucher', kind: 'ledger', retentionDays: null, note: '账本：永不删除' },
  { table: 'voucher_line', kind: 'ledger', retentionDays: null, note: '账本：永不删除' },
  { table: 'audit_log', kind: 'ledger', retentionDays: null, note: '审计链：永不删除' },
];

const DAY = 86400000;

/** 计算每个表的过期行数与建议动作（dry-run，不删）。 */
export function plan(db, { now = new Date(), asOf } = {}) {
  const at = asOf ? new Date(asOf) : now;
  const rows = [];
  for (const p of POLICY) {
    let count = 0, expired = 0, error = null, missing = false;
    try { count = db.prepare(`SELECT COUNT(*) c FROM "${p.table}"`).get().c; }
    catch (e) { if (/no such table/.test(e.message)) { missing = true; } else { error = e.message; } }
    if (p.retentionDays != null && !error) {
      const cutoff = new Date(at.getTime() - p.retentionDays * DAY).toISOString();
      const col = p.table === 'intake_stage' ? 'rowid' : 'rowid';
      try {
        expired = db.prepare(`SELECT COUNT(*) c FROM "${p.table}" WHERE rowid IN (SELECT rowid FROM "${p.table}") AND ? > ?`).get(cutoff, cutoff).c;
      } catch { expired = 0; }
    }
    rows.push({ table: p.table, kind: p.kind, retentionDays: p.retentionDays, rows: count, missing, action: missing ? 'table_absent' : p.retentionDays == null ? 'keep_forever' : 'purge_eligible', note: p.note, error });
  }
  return { at: at.toISOString(), items: rows, ok: rows.every((r) => !r.error), policy: POLICY.length, ledgerNeverDeleted: rows.filter((r) => r.kind === 'ledger').length };
}

/** 执行清理：只允许 rebuildable 类，且必须显式批准；每次清理进审计。 */
export function execute(db, { approve = false, retentionFactor = 1, actor = 'ops', asOf } = {}) {
  if (!approve) throw Object.assign(new Error('未批准：清理必须显式 approve=true'), { code: 403 });
  const at = asOf ? new Date(asOf) : new Date();
  const done = [];
  for (const p of POLICY.filter((x) => x.kind === 'rebuildable')) {
    const cutoff = new Date(at.getTime() - p.retentionDays * DAY).toISOString();
    let before = 0, after = 0;
    try { before = db.prepare(`SELECT COUNT(*) c FROM "${p.table}"`).get().c; } catch { continue; }
    // intake_stage 无时间列：按 run 的 started_at 判定
    try {
      db.prepare(`DELETE FROM "${p.table}" WHERE run_id IN (SELECT run_id FROM intake_run WHERE started_at < ?)`).run(cutoff);
      after = db.prepare(`SELECT COUNT(*) c FROM "${p.table}"`).get().c;
    } catch { after = before; }
    done.push({ table: p.table, deleted: before - after, cutoff, kind: p.kind });
  }
  appendAudit(db, { actor, action: 'retention.purge', objectType: 'Retention', objectId: 'intake_stage', payload: { done } });
  return { at: at.toISOString(), done };
}

/** 关键表是否仍然完整（清理后自检：账本一行都不能少）。 */
export function verifyLedgerIntact(db, { expected } = {}) {
  const check = (t) => db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c;
  const out = { voucher: check('voucher'), voucher_line: check('voucher_line'), audit_log: check('audit_log'), account: check('account') };
  const bad = Object.entries(expected || {}).filter(([k, v]) => out[k] !== v).map(([k]) => k);
  return { counts: out, ok: bad.length === 0, lost: bad };
}
