// platform/freeze —— 一键停写熔断开关。生效立即（同进程内无缓存），并进审计。
import { appendAudit } from './audit.mjs';

const now = () => new Date().toISOString();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS system_flag (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT)`,
];

export function isFrozen(db) {
  try { const r = db.prepare("SELECT value FROM system_flag WHERE key='write_frozen'").get(); return r && r.value === '1'; } catch { return false; }
}

export function assertNotFrozen(db, action = 'write') {
  if (isFrozen(db)) {
    throw Object.assign(new Error(`系统已熔断停写（${action}），请联系值班人解除`), { code: 423, frozen: true });
  }
}

export function setFreeze(db, { frozen, actor = 'ops', reason = '' }) {
  for (const d of DDL) db.exec(d);
  const v = frozen ? '1' : '0';
  db.prepare('INSERT OR REPLACE INTO system_flag (key,value,updated_at,updated_by) VALUES (?,?,?,?)').run('write_frozen', v, now(), actor);
  appendAudit(db, { actor, action: frozen ? 'system.freeze' : 'system.unfreeze', objectType: 'SystemFlag', objectId: 'write_frozen', payload: { frozen: !!frozen, reason } });
  return { frozen: !!frozen, actor, reason, at: now() };
}

export function status(db) {
  try { const r = db.prepare("SELECT value,updated_at,updated_by FROM system_flag WHERE key='write_frozen'").get(); return { frozen: !!r && r.value === '1', since: r?.updated_at || null, by: r?.updated_by || null }; }
  catch { return { frozen: false, since: null, by: null }; }
}
