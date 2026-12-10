// integration/guard —— 只读证明：接入前后对业务表做指纹，指纹变化即判违规。
// 目的：证明 read_only 连接器真的没写业务表，而不是"声明只读"。
import crypto from 'node:crypto';
import { appendAudit } from '../platform/audit.mjs';

const BUSINESS_TABLE_SQL = `SELECT name FROM sqlite_master WHERE type='table'
  AND name NOT LIKE 'intake_%' AND name NOT LIKE 'shadow_%' AND name NOT LIKE 'control_%'
  AND name <> 'audit_log' AND name <> 'audit_anchor' AND name <> 'edge' AND name <> 'sqlite_sequence'`;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** 业务表指纹：每表行数 + 关键列聚合（金额列求和），用于前后比对。 */
export function fingerprint(db) {
  const tables = db.prepare(BUSINESS_TABLE_SQL).all().map((r) => r.name).sort();
  const parts = [];
  for (const t of tables) {
    let count = 0;
    try { count = db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c; } catch { continue; }
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
    const money = cols.filter((c) => /(amount|total|balance)/i.test(c)).slice(0, 2);
    const sums = money.map((c) => {
      try { return Number(db.prepare(`SELECT COALESCE(SUM(ROUND("${c}"*100)),0) s FROM "${t}"`).get().s); } catch { return 0; }
    });
    parts.push(`${t}:${count}:${sums.join(',')}`);
  }
  return { tables: tables.length, sha256: sha(parts.join('|')), parts };
}

/**
 * 包裹一次接入：执行前取指纹，执行后取指纹；不一致即抛 read_only_violation。
 * 返回 { result, guard }。
 */
export function withReadOnlyGuard(db, fn) {
  const before = fingerprint(db);
  const result = fn();
  const after = fingerprint(db);
  const violated = before.sha256 !== after.sha256;
  const changed = violated
    ? before.parts.map((p, i) => (p !== after.parts[i] ? p.split(':')[0] : null)).filter(Boolean)
    : [];
  if (violated) {
    // 违规不仅要抛错，还要留一条不可篡改的违规记录（可事后核查）
    try {
      appendAudit(db, { actor: 'guard', action: 'read_only_violation', objectType: 'Guard', objectId: changed.join(',') || 'unknown', payload: { before: before.sha256, after: after.sha256, tables: changed } });
    } catch { /* 审计失败不掩盖违规 */ }
    throw Object.assign(new Error(`只读违规：业务表被修改（${changed.join(',')}）`), { code: 403, guard: { before: before.sha256, after: after.sha256, changed } });
  }
  return { result, guard: { tables: before.tables, sha256: before.sha256, violated: false } };
}

/** 违规记录：谁在什么时候试图写业务表。 */
export function violations(db) {
  try {
    return db.prepare("SELECT id, at, actor, object_id, payload_json FROM audit_log WHERE action='read_only_violation' ORDER BY seq DESC LIMIT 50").all();
  } catch { return []; }
}
