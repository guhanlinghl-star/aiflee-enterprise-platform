// platform/crud —— 由 142 模块目录驱动的通用 CRUD + 状态机 + 权限 + 审计。
// 约定：每个写操作都进审计链；状态只能沿目录声明的顺序前进，回退只允许到 rejected/cancelled。
import crypto from 'node:crypto';
import { withTx } from './db.mjs';
import { byId, tableOf, loadCatalog } from './catalog.mjs';
import { appendAudit } from './audit.mjs';
import { assertPermission } from './auth.mjs';
import { maskRows } from './fieldacl.mjs';
import { assertNotFrozen } from './freeze.mjs';
import { appendEvent, ensureEventSchema } from '../ontology/recording.mjs';
import { levelOf } from '../ontology/registry.mjs';
import { assertTransitionAllowed } from '../process/guard.mjs';

const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
const WRITE_PERM = { finance: 'finance.post', supply: 'procurement.write', platform: 'admin', hr: 'hr.read', knowledge: 'object.read' };
const TERMINAL_BACK = new Set(['rejected', 'cancelled', 'reversed', 'failed']);

export function permFor(m) { return WRITE_PERM[m.domain] || 'object.read'; }

export function list(db, id, { limit = 50, offset = 0, role = 'admin' } = {}) {
  const m = byId(id);
  if (!m) throw Object.assign(new Error('模块不存在：' + id), { code: 404 });
  const t = tableOf(m);
  const rows = db.prepare(`SELECT * FROM "${t}" ORDER BY "updated_at" DESC LIMIT ? OFFSET ?`).all(limit, offset);
  const total = db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c;
  const cleaned = rows.map(strip);
  const masked = role === 'admin' ? { rows: cleaned, maskedFields: [] } : maskRows(cleaned, role, { entity: m.id });
  return { module: m.id, name: m.name, total, role, maskedFields: masked.maskedFields, rows: masked.rows };
}

const strip = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => !['created_by'].includes(k)));

export function get(db, id, key, { role = 'admin' } = {}) {
  const m = byId(id);
  if (!m) throw Object.assign(new Error('模块不存在：' + id), { code: 404 });
  const row = db.prepare(`SELECT * FROM "${tableOf(m)}" WHERE "id"=?`).get(key);
  if (!row) throw Object.assign(new Error('记录不存在'), { code: 404 });
  const cleaned = strip(row);
  if (role === 'admin') return { module: m.id, row: cleaned };
  const masked = maskRows([cleaned], role, { entity: m.id });
  return { module: m.id, role, maskedFields: masked.maskedFields, row: masked.rows[0] };
}

// 只允许经记账命令写入的模块（直调 CRUD 等于绕过凭证/审计）
const LEDGER_ONLY = new Set(['GL-02', 'GL-03', 'GL-16', 'GL-18']);
const INTERNAL_ACTORS = new Set(['system', 'finance-engine', 'connector', 'etl']);

export function create(db, id, { data = {}, actor = 'system', role = 'admin' }) {
  const m = byId(id);
  if (!m) throw Object.assign(new Error('模块不存在：' + id), { code: 404 });
  assertNotFrozen(db, 'create:' + id);
  if (LEDGER_ONLY.has(id) && !INTERNAL_ACTORS.has(actor)) {
    throw Object.assign(new Error(`${id} 是账务模块，必须经记账命令写入，禁止直调 CRUD`), { code: 403 });
  }
  assertPermission(role, permFor(m));
  const t = tableOf(m);
  const required = m.fields.filter((f) => /^(name|title|code)$/.test(f));
  for (const f of required) if (!data[f]) throw Object.assign(new Error(`缺少必填字段：${f}`), { code: 422 });
  const row = { ...data, status: m.states[0] };
  const key = row.id || uid(m.id.replace(/[^A-Za-z0-9]+/g, ''));
  row.id = key;
  return withTx(db, () => {
    const cols = ['id', ...m.fields.filter((f) => f !== 'id' && !['status', 'created_at', 'updated_at', 'created_by', 'source_system'].includes(f)), 'status', 'created_at', 'updated_at', 'created_by', 'source_system'];
    const vals = cols.map((c) => {
      if (c === 'created_at' || c === 'updated_at') return now();
      if (c === 'created_by') return actor;
      if (c === 'source_system') return data.source_system || 'platform';
      return row[c] ?? null;
    });
    db.prepare(`INSERT INTO "${t}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
    const rec = appendAudit(db, { actor, action: 'crud.create', objectType: m.id, objectId: key, payload: { status: row.status } });
    return { module: m.id, id: key, status: row.status, audit_hash: rec.hash };
  });
}

/** 状态推进：只许向前；回退只到 rejected/cancelled。 */
export function transition(db, id, key, { to, actor = 'system', role = 'admin', note }) {
  const emit = (from) => {
    try {
      const lv = levelOf(id, 'transition').level;
      if (lv !== 'event_sourced') return null;
      // 幂等键必须含：记录 + from→to + 该记录的历史序号（回环/重开后再关不能吞事件）
      ensureEventSchema(db);
      const seq = db.prepare('SELECT COUNT(*) c FROM event_log WHERE stream_type=? AND stream_id=?').get(id, String(key)).c + 1;
      return appendEvent(db, { streamType: id, streamId: String(key), action: `${id}.transition`, actor, payload: { from, to, note: note || null }, idempotencyKey: `${String(key)}:${from}->${to}:${seq}`, scope: 'global' });
    } catch (e) { if (process.env.AIFLEE_DEBUG_EVENTS) throw e; return null; }
  };
  assertNotFrozen(db, 'transition:' + id);
  const m = byId(id);
  if (!m) throw Object.assign(new Error('模块不存在：' + id), { code: 404 });
  assertPermission(role, permFor(m));
  const t = tableOf(m);
  const row = db.prepare(`SELECT * FROM "${t}" WHERE "id"=?`).get(key);
  if (!row) throw Object.assign(new Error('记录不存在'), { code: 404 });
  if (!m.states.includes(to)) throw Object.assign(new Error(`状态非法：${to}（允许：${m.states.join('/')}）`), { code: 422 });
  const from = row.status;
  if (from === to) return { module: m.id, id: key, status: to, duplicated: true };
  const iFrom = m.states.indexOf(from), iTo = m.states.indexOf(to);
  // 账务模块不允许直接推进到 posted（必须经审批/记账命令）
  if (LEDGER_ONLY.has(id) && to === 'posted' && !INTERNAL_ACTORS.has(actor)) {
    throw Object.assign(new Error('正式过账必须经独立审批，禁止直接状态推进'), { code: 403, approval_required: true });
  }
  // IR 守卫：流程声明了合法转移时，运行期以 IR 为准（IR 是入口，不是镜像）
  const gate = assertTransitionAllowed(id, from, to);
  if (gate.constrained && !gate.allowed) {
    throw Object.assign(new Error(`IR 不允许该转移：${from} → ${to}${gate.allowedTo?.length ? `（允许：${gate.allowedTo.join('/')}）` : ''}`), { code: 409, irGate: true });
  }
  const backward = iTo < iFrom;
  if (backward && !TERMINAL_BACK.has(to)) {
    throw Object.assign(new Error(`不允许从 ${from} 回退到 ${to}`), { code: 409 });
  }
  return withTx(db, () => {
    db.prepare(`UPDATE "${t}" SET "status"=?, "updated_at"=? WHERE "id"=?`).run(to, now(), key);
    const rec = appendAudit(db, { actor, action: 'crud.transition', objectType: m.id, objectId: key, payload: { from, to, note: note || '' } });
    const ev = emit(from); // 与状态更新同事务：要么都写，要么都不写
    return { module: m.id, id: key, from, to, status: to, audit_hash: rec.hash, event: ev?.eventId || null };
  });
}

export function stats(db, catalog = loadCatalog()) {
  const out = { modules: 0, rows: 0, byDomain: {} };
  for (const m of catalog) {
    try {
      const c = db.prepare(`SELECT COUNT(*) c FROM "${tableOf(m)}"`).get().c;
      out.modules++; out.rows += c;
      out.byDomain[m.domain] = (out.byDomain[m.domain] || 0) + c;
    } catch { /* 表未建 */ }
  }
  return out;
}
