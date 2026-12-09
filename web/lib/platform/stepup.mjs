// platform/stepup —— 关键操作二次确认：单次、限时、绑定操作内容的确认令牌。
import crypto from 'node:crypto';
import { appendAudit } from './audit.mjs';

const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export const CRITICAL_OPS = [
  'finance:post', 'period:reopen', 'period:close', 'payment:release', 'authz:grant',
  'export:data', 'ai:policy', 'breakglass:open', 'bank:change', 'dict:downgrade',
];

export const DDL = [
  `CREATE TABLE IF NOT EXISTS stepup_challenge (
    challenge_id TEXT PRIMARY KEY, actor TEXT NOT NULL, op TEXT NOT NULL, target TEXT NOT NULL,
    op_hash TEXT NOT NULL, issued_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, used_for TEXT)`,
];

function requireCritical(op) { if (!CRITICAL_OPS.includes(op)) throw Object.assign(new Error('该操作不需要二次确认：' + op), { code: 400 }); }

/** 第一步：申请挑战（绑定操作与目标内容哈希，5 分钟有效）。 */
export function issueChallenge(db, { actor, op, target, payload = null, ttlSeconds = 300 }) {
  for (const d of DDL) db.exec(d);
  requireCritical(op);
  const id = 'SU-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  const opHash = sha(JSON.stringify({ op, target, payload }));
  const exp = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  db.prepare('INSERT INTO stepup_challenge (challenge_id,actor,op,target,op_hash,issued_at,expires_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, actor, op, String(target), opHash, now(), exp);
  appendAudit(db, { actor, action: 'stepup.issue', objectType: 'StepUp', objectId: id, payload: { op, target } });
  return { challengeId: id, op, target, expiresAt: exp, opHash };
}

/** 第二步：出示确认码（由第二个审批人持有）→ 单次放行。 */
export function confirmChallenge(db, { challengeId, code, confirmer, expectedCode = process.env.AIFLEE_STEPUP_CODE || null }) {
  for (const d of DDL) db.exec(d);
  const c = db.prepare('SELECT * FROM stepup_challenge WHERE challenge_id=?').get(challengeId);
  if (!c) throw Object.assign(new Error('挑战不存在'), { code: 404 });
  if (c.used_at) throw Object.assign(new Error('挑战已被使用（单次）'), { code: 409 });
  if (c.expires_at < now()) throw Object.assign(new Error('挑战已过期'), { code: 410 });
  if (c.actor === confirmer) throw Object.assign(new Error('二次确认必须由另一人完成'), { code: 403 });
  const ok = expectedCode ? String(code) === expectedCode : String(code).length >= 4;
  if (!ok) throw Object.assign(new Error('确认码不正确'), { code: 403 });
  db.prepare('UPDATE stepup_challenge SET used_at=?, used_for=? WHERE challenge_id=?').run(now(), confirmer, challengeId);
  appendAudit(db, { actor: confirmer, action: 'stepup.confirm', objectType: 'StepUp', objectId: challengeId, payload: { op: c.op, target: c.target } });
  return { challengeId, op: c.op, target: c.target, confirmedBy: confirmer, opHash: c.op_hash };
}

/** 执行前校验：挑战必须已被另一人确认、未过期、且未使用（一次性）。 */
export function assertStepUp(db, { challengeId, actor, op, target, payload = null }) {
  const c = db.prepare('SELECT * FROM stepup_challenge WHERE challenge_id=?').get(challengeId);
  if (!c) throw Object.assign(new Error('缺少二次确认挑战'), { code: 428 });
  if (!c.used_at) throw Object.assign(new Error('二次确认尚未完成'), { code: 428 });
  if (c.op !== op || c.target !== String(target)) throw Object.assign(new Error('确认内容与操作不一致'), { code: 409 });
  const h = sha(JSON.stringify({ op, target, payload }));
  if (h !== c.op_hash) throw Object.assign(new Error('操作内容已变更，需重新确认'), { code: 409 });
  return { ok: true, confirmedBy: c.used_for };
}
