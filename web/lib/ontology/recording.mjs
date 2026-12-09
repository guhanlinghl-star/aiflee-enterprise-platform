// ontology/recording —— 数据记录分级：按动作判 E（证据价值）/I（不可逆）/C（合规），三轴定三级。
// 一档：事件溯源（append-only + 哈希链）；二档：状态机 + 快照；三档：可派生/可重建。
import crypto from 'node:crypto';
import { appendAudit } from '../platform/audit.mjs';
import { appendFileSync } from 'node:fs';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => new Date().toISOString();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS event_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
    stream_type TEXT NOT NULL, stream_id TEXT NOT NULL, action TEXT NOT NULL,
    actor TEXT NOT NULL, payload_json TEXT NOT NULL, idempotency_key TEXT NOT NULL,
    occurred_at TEXT NOT NULL, prev_hash TEXT NOT NULL, event_hash TEXT NOT NULL,
    schema_version TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'global', payload_sha TEXT)`,
  `DROP INDEX IF EXISTS idx_event_idem`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_event_idem_scope ON event_log(scope, stream_type, idempotency_key)`,
  `CREATE TABLE IF NOT EXISTS event_anchor (
    id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, head_hash TEXT NOT NULL,
    events INTEGER NOT NULL, at TEXT NOT NULL, reason TEXT NOT NULL, external_ref TEXT)`,
];

/**
 * 分级规则（可由责任人登记覆盖，缺省用本表）：
 * E=2 产生权利义务/会计结果；I=2 已产生对外或资金效力只能冲销；C=2 法规要求逐笔留证。
 */
export const ACTION_RULES = [
  { action: 'voucher.post', E: 2, I: 2, C: 2, note: '过账：会计结果 + 不可逆（只能冲销）' },
  { action: 'voucher.reverse', E: 2, I: 2, C: 2, note: '红冲：纠错也须留证' },
  { action: 'period.close', E: 2, I: 2, C: 2, note: '关账：期间锁定' },
  { action: 'period.reopen', E: 2, I: 2, C: 2, note: '反关账：越权风险最高' },
  { action: 'period.year_close', E: 2, I: 2, C: 2 },
  { action: 'po.issue', E: 2, I: 2, C: 1, note: 'PO 对外签发：产生对外义务' },
  { action: 'goods.receive', E: 2, I: 2, C: 2 },
  { action: 'ap.pay', E: 2, I: 2, C: 2, note: '付款放行' },
  { action: 'leave.decide', E: 2, I: 1, C: 1 },
  { action: 'attendance.punch', E: 1, I: 1, C: 2, note: '考勤：合规要求逐笔' },
  { action: 'role.grant', E: 2, I: 2, C: 2, note: '授权：权限变更不可逆' },
  { action: 'role.revoke', E: 2, I: 2, C: 2 },
  { action: 'meeting.publish', E: 2, I: 2, C: 1, note: '正式纪要发布' },
  { action: 'ai.action', E: 1, I: 0, C: 1 },
  { action: 'crud.create', E: 0, I: 0, C: 0 },
  { action: 'crud.transition', E: 0, I: 1, C: 0 },
  { action: 'expense.submit', E: 1, I: 0, C: 0 },
  { action: 'expense.post', E: 2, I: 2, C: 2 },
];

export function classify(action, rules = ACTION_RULES) {
  const r = rules.find((x) => x.action === action);
  if (!r) return { action, level: 'unclassified', reason: '未登记动作：禁止发布（不得默认三档）' };
  const { E = 0, I = 0, C = 0 } = r;
  if (C === 2 || I === 2 || (E === 2 && I >= 1)) return { action, E, I, C, level: 'event_sourced', note: r.note || null };
  if (E >= 1 || I >= 1 || C >= 1) return { action, E, I, C, level: 'state_snapshot', note: r.note || null };
  return { action, E, I, C, level: 'derivable', note: r.note || null };
}

/** 追加事件（幂等 + 哈希链）。同 idempotencyKey 重复不新增。 */
/** 老库迁移：补 scope / payload_sha 列与索引（幂等）。 */
export function ensureEventSchema(db) {
  // 先确保表存在（老库补列才有意义）
  for (const d of DDL) { try { db.exec(d); } catch { /* 只读或已存在 */ } }
  try {
    const cols = db.prepare('PRAGMA table_info(event_log)').all().map((c) => c.name);
    if (cols.length && !cols.includes('scope')) db.exec("ALTER TABLE event_log ADD COLUMN scope TEXT NOT NULL DEFAULT 'global'");
    if (cols.length && !cols.includes('payload_sha')) db.exec('ALTER TABLE event_log ADD COLUMN payload_sha TEXT');
    db.exec('DROP INDEX IF EXISTS idx_event_idem');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_event_idem_scope ON event_log(scope, stream_type, idempotency_key)');
  } catch { /* 只读或不支持 */ }
}

export function appendEvent(db, { streamType, streamId, action, actor, payload = {}, idempotencyKey, occurredAt = now(), schemaVersion = 'v1', scope = 'global' }) {
  for (const d of DDL) db.exec(d);
  ensureEventSchema(db);
  if (!idempotencyKey) throw Object.assign(new Error('事件必须由客户端提供幂等键'), { code: 422 });
  const payloadSha = sha(JSON.stringify(payload));
  const effKey = `${action}:${idempotencyKey}`;
  const dup = db.prepare('SELECT event_id,payload_json FROM event_log WHERE scope=? AND stream_type=? AND idempotency_key=?').get(scope, streamType, effKey);
  if (dup) {
    // 同键不同载荷 = 冲突，不能静默去重
    if (sha(dup.payload_json) !== payloadSha) throw Object.assign(new Error('幂等键重复但载荷不同（409）'), { code: 409 });
    return { eventId: dup.event_id, duplicated: true };
  }
  // 分链：按 scope（法人/账簿）各自成链，避免单链并发瓶颈
  const prev = db.prepare('SELECT event_hash FROM event_log WHERE scope=? ORDER BY seq DESC LIMIT 1').get(scope)?.event_hash || 'GENESIS';
  const eventId = 'EVT-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  const body = { eventId, streamType, streamId, action, actor, payloadSha, occurredAt, schemaVersion, scope };
  const hash = sha(prev + '|' + JSON.stringify(body));
  db.prepare(`INSERT INTO event_log (event_id,stream_type,stream_id,action,actor,payload_json,idempotency_key,occurred_at,prev_hash,event_hash,schema_version,scope,payload_sha)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(eventId, streamType, streamId, action, actor, JSON.stringify(payload), effKey, occurredAt, prev, hash, schemaVersion, scope, payloadSha);
  appendAudit(db, { actor, action: 'event.append', objectType: `Stream:${streamType}`, objectId: streamId, payload: { eventId, action, hash } });
  return { eventId, eventHash: hash, prevHash: prev, duplicated: false, level: classify(action).level };
}

/** 待锚定队列：事务内只排队，事务外落锚（外部调用不具备事务性）。 */
export function queueAnchor(db, { scope = 'global', reason = 'manual', by = 'ops' } = {}) {
  for (const d of DDL) { try { db.exec(d); } catch {} }
  try { db.exec(`CREATE TABLE IF NOT EXISTS anchor_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, head_hash TEXT NOT NULL, reason TEXT NOT NULL, queued_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0)`); } catch {}
  const head = db.prepare('SELECT event_hash FROM event_log WHERE scope=? ORDER BY seq DESC LIMIT 1').get(scope)?.event_hash || 'GENESIS';
  db.prepare('INSERT INTO anchor_queue (scope,head_hash,reason,queued_at,status) VALUES (?,?,?,?,?)').run(scope, head, reason, now(), 'pending');
  return { scope, head, reason, queued: true };
}

/** 落锚：幂等（同一 scope+head 不重复），写库锚 + 可选库外文件。 */
export function flushAnchors(db, { file = null, by = 'anchor-worker' } = {}) {
  for (const d of DDL) { try { db.exec(d); } catch {} }
  let rows = [];
  try { rows = db.prepare("SELECT * FROM anchor_queue WHERE status='pending' ORDER BY id LIMIT 20").all(); } catch { return { flushed: 0, pending: 0 }; }
  let flushed = 0;
  for (const r of rows) {
    const dup = db.prepare('SELECT 1 x FROM event_anchor WHERE scope=? AND head_hash=?').get(r.scope, r.head_hash);
    if (!dup) {
      db.prepare('INSERT INTO event_anchor (scope,head_hash,events,at,reason,external_ref) VALUES (?,?,?,?,?,?)')
        .run(r.scope, r.head_hash, db.prepare('SELECT COUNT(*) c FROM event_log WHERE scope=?').get(r.scope).c, now(), r.reason, file ? `file:${file}` : 'db');
      if (file) { try { appendFileSync(file, JSON.stringify({ scope: r.scope, head: r.head_hash, at: now(), reason: r.reason }) + '\n'); } catch {} }
    }
    db.prepare("UPDATE anchor_queue SET status='done', attempts=attempts+1 WHERE id=?").run(r.id);
    flushed++;
  }
  return { flushed, pending: db.prepare("SELECT COUNT(*) c FROM anchor_queue WHERE status='pending'").get().c };
}

/** 外部锚定：把链头写入库外文件（关账/反关账/日切必锚）。 */
export function anchorChain(db, { scope = 'global', reason = 'manual', by = 'ops', file = null } = {}) {
  for (const d of DDL) { try { db.exec(d); } catch {} }
  ensureEventSchema(db);
  const head = db.prepare('SELECT event_hash FROM event_log WHERE scope=? ORDER BY seq DESC LIMIT 1').get(scope)?.event_hash || 'GENESIS';
  const events = db.prepare('SELECT COUNT(*) c FROM event_log WHERE scope=?').get(scope).c;
  const at = now();
  db.prepare('INSERT INTO event_anchor (scope,head_hash,events,at,reason,external_ref) VALUES (?,?,?,?,?,?)').run(scope, head, events, at, reason, file || `local:${scope}`);
  if (file) { try { appendFileSync(file, JSON.stringify({ scope, head, events, at, reason }) + '\n'); } catch {} }
  appendAudit(db, { actor: by, action: 'event.anchor', objectType: 'EventChain', objectId: scope, payload: { head, events, reason } });
  return { scope, head, events, at, reason };
}

/** 验链：prev/hash 必须连续可重算。 */
export function verifyEventChain(db) {
  for (const d of DDL) { try { db.exec(d); } catch { /* 只读连接：表已存在 */ } }
  ensureEventSchema(db);
  const rows = db.prepare('SELECT * FROM event_log ORDER BY seq').all();
  const byScope = new Map();
  for (const r of rows) { const k = r.scope || 'global'; if (!byScope.has(k)) byScope.set(k, []); byScope.get(k).push(r); }
  let broken = 0;
  const heads = [];
  for (const [scope, list] of byScope) {
    let prev = 'GENESIS';
    for (const r of list) {
      const body = { eventId: r.event_id, streamType: r.stream_type, streamId: r.stream_id, action: r.action, actor: r.actor, payloadSha: r.payload_sha, occurredAt: r.occurred_at, schemaVersion: r.schema_version, scope };
      const payloadIntact = r.payload_sha ? sha(r.payload_json) === r.payload_sha : true;
      if (!payloadIntact || r.prev_hash !== prev || sha(prev + '|' + JSON.stringify(body)) !== r.event_hash) broken++;
      prev = r.event_hash;
    }
    heads.push({ scope, head: prev, events: list.length });
  }
  return { events: rows.length, broken, ok: broken === 0, scopes: heads.length, heads };
}

/** 投影重放：从事件流重建某聚合的最近状态（用于校验"派生可重建"）。 */
export function replayStream(db, { streamType, streamId }) {
  for (const d of DDL) { try { db.exec(d); } catch {} }
  const rows = db.prepare('SELECT action,payload_json,occurred_at FROM event_log WHERE stream_type=? AND stream_id=? ORDER BY seq').all(streamType, streamId);
  return { streamType, streamId, events: rows.length, last: rows.at(-1) || null, actions: rows.map((r) => r.action) };
}
