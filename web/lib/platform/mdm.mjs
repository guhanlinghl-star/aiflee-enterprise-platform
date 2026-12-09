// platform/mdm —— 主数据：统一编码、重复拦截、合并（历史引用不断）。
import crypto from 'node:crypto';
import { withTx } from './db.mjs';
import { appendAudit } from './audit.mjs';

const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS mdm_entity (
    mdm_id TEXT PRIMARY KEY, type TEXT NOT NULL, canonical_code TEXT NOT NULL, name TEXT NOT NULL,
    aliases_json TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','merged','retired')),
    merged_into TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE (type, canonical_code))`,
  `CREATE TABLE IF NOT EXISTS mdm_merge (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, from_mdm TEXT NOT NULL, to_mdm TEXT NOT NULL,
    refs_moved INTEGER NOT NULL, at TEXT NOT NULL, by TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_mdm_name ON mdm_entity(type, name)`,
  `CREATE TABLE IF NOT EXISTS mdm_xref (
    id TEXT PRIMARY KEY, mdm_id TEXT NOT NULL, source_system TEXT NOT NULL, external_code TEXT NOT NULL,
    valid_from TEXT, valid_to TEXT, created_at TEXT NOT NULL, UNIQUE (source_system, external_code))`,
  `CREATE TABLE IF NOT EXISTS mdm_review (
    review_id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, code TEXT,
    candidate_mdm TEXT, reason TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','merged','rejected')),
    created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT)`,
];

/**
 * 建主数据。去重键：税号/统一社会信用代码（code）优先；同名只作"疑似重复"进复核队列。
 * 返回 { mdmId, pendingReview? } —— 不硬拒，避免误杀同名不同主体。
 */
export function createEntity(db, { type, code, name, taxNo = null, aliases = [], actor = 'system' }) {
  for (const d of DDL) db.exec(d);
  if (!type || !name) throw Object.assign(new Error('type/name 必填'), { code: 422 });
  const key = taxNo || code || null;
  return withTx(db, () => {
    if (key) {
      const dup = db.prepare("SELECT mdm_id FROM mdm_entity WHERE type=? AND canonical_code=? AND status='active'").get(type, key);
      if (dup) throw Object.assign(new Error(`税号/编码已存在（${type}/${key}）`), { code: 409, duplicateOf: dup.mdm_id });
    }
    const id = uid('MDM');
    db.prepare('INSERT INTO mdm_entity (mdm_id,type,canonical_code,name,aliases_json,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, type, key || id, name, JSON.stringify(aliases), 'active', now(), now());
    let pending = null;
    const sameName = db.prepare("SELECT mdm_id FROM mdm_entity WHERE type=? AND name=? AND status='active' AND mdm_id<>?").get(type, name, id);
    if (sameName) {
      pending = uid('MRV');
      db.prepare('INSERT INTO mdm_review (review_id,type,name,code,candidate_mdm,reason,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(pending, type, name, key, sameName.mdm_id, '同名不同编码，疑似重复', 'pending', now());
    }
    appendAudit(db, { actor, action: 'mdm.create', objectType: 'MdmEntity', objectId: id, payload: { type, name, key, pending } });
    return { mdmId: id, type, code: key || id, name, pendingReview: pending };
  });
}

/** 外部系统编码映射（ERP/银行/税局）。 */
export function mapExternal(db, { mdmId, sourceSystem, externalCode }) {
  for (const d of DDL) db.exec(d);
  const id = uid('XRF');
  db.prepare('INSERT OR REPLACE INTO mdm_xref (id,mdm_id,source_system,external_code,valid_from,created_at) VALUES (?,?,?,?,?,?)')
    .run(id, mdmId, sourceSystem, externalCode, now().slice(0, 10), now());
  return { id, mdmId, sourceSystem, externalCode };
}

/** 沿 merged_into 链解析到最终主数据（A→B→C 安全）。 */
export function resolveMdm(db, mdmId) {
  for (const d of DDL) db.exec(d);
  let cur = db.prepare('SELECT mdm_id,status,merged_into FROM mdm_entity WHERE mdm_id=?').get(mdmId);
  const chain = [];
  for (let i = 0; cur && i < 10; i++) {
    chain.push(cur.mdm_id);
    if (!cur.merged_into) break;
    cur = db.prepare('SELECT mdm_id,status,merged_into FROM mdm_entity WHERE mdm_id=?').get(cur.merged_into);
  }
  return { requested: mdmId, resolved: cur?.mdm_id || null, chain };
}

/** 合并：把 from 的引用全部指向 to，from 标 merged（不物理删除）。 */
export function mergeEntities(db, { type, fromId, toId, actor = 'system' }) {
  for (const d of DDL) db.exec(d);
  return withTx(db, () => {
    const from = db.prepare('SELECT * FROM mdm_entity WHERE mdm_id=?').get(fromId);
    const to = db.prepare('SELECT * FROM mdm_entity WHERE mdm_id=?').get(toId);
    if (!from || !to) throw Object.assign(new Error('主数据不存在'), { code: 404 });
    if (from.type !== type || to.type !== type) throw Object.assign(new Error('类型不一致'), { code: 422 });
    // 只打合并标记，不改写历史单据引用（凭证不可变原则）；读取时按 merged_into 链解析
    const moved = 0;
    db.prepare("UPDATE mdm_entity SET status='merged', merged_into=?, updated_at=? WHERE mdm_id=?").run(toId, now(), fromId);
    db.prepare("UPDATE mdm_review SET status='merged', decided_at=?, decided_by=? WHERE candidate_mdm=? AND status='pending'").run(now(), actor, fromId);
    const id = uid('MRG');
    db.prepare('INSERT INTO mdm_merge (id,type,from_mdm,to_mdm,refs_moved,at,by) VALUES (?,?,?,?,?,?,?)').run(id, type, fromId, toId, moved, now(), actor);
    appendAudit(db, { actor, action: 'mdm.merge', objectType: 'MdmEntity', objectId: fromId, payload: { to: toId, moved } });
    return { mergeId: id, from: fromId, to: toId, refsMoved: moved };
  });
}

/** 撤销合并：把 from 恢复为 active（历史引用本就没改，故安全）。 */
export function unmerge(db, { mergeId, actor = 'system' }) {
  for (const d of DDL) db.exec(d);
  return withTx(db, () => {
    const m = db.prepare('SELECT * FROM mdm_merge WHERE id=?').get(mergeId);
    if (!m) throw Object.assign(new Error('合并记录不存在'), { code: 404 });
    db.prepare("UPDATE mdm_entity SET status='active', merged_into=NULL, updated_at=? WHERE mdm_id=?").run(now(), m.from_mdm);
    appendAudit(db, { actor, action: 'mdm.unmerge', objectType: 'MdmEntity', objectId: m.from_mdm, payload: { mergeId } });
    return { mergeId, restored: m.from_mdm };
  });
}

export function reviewQueue(db) {
  for (const d of DDL) db.exec(d);
  return db.prepare("SELECT review_id,type,name,code,candidate_mdm,reason,created_at FROM mdm_review WHERE status='pending' ORDER BY created_at DESC LIMIT 50").all();
}

export function listEntity(db, { type } = {}) {
  for (const d of DDL) db.exec(d);
  return db.prepare("SELECT mdm_id,type,canonical_code,name,status,merged_into FROM mdm_entity WHERE (? IS NULL OR type=?) ORDER BY created_at DESC LIMIT 50").all(type ?? null, type ?? null);
}

export function stats(db) {
  for (const d of DDL) db.exec(d);
  const c = (w = '') => { try { return db.prepare(`SELECT COUNT(*) c FROM mdm_entity ${w}`).get().c; } catch { return 0; } };
  return { total: c(), active: c("WHERE status='active'"), merged: c("WHERE status='merged'"), types: db.prepare('SELECT type, COUNT(*) c FROM mdm_entity GROUP BY type').all() };
}
