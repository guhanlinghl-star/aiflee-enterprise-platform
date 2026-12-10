// platform/auth —— 会话、角色、字段脱敏、职责分离。
// 生产替换为 Keycloak/OIDC；这里保持"只在校验点判定、不在业务里散落判断"的边界。
import crypto from 'node:crypto';

const ROLES = {
  employee: ['workflow.start', 'object.read', 'ai.invoke'],
  manager: ['workflow.start', 'workflow.approve', 'object.read', 'object.read.team', 'ai.invoke'],
  hrbp: ['workflow.approve', 'object.read', 'hr.read'],
  hr: ['workflow.start', 'workflow.approve', 'object.read', 'hr.read', 'admin'],
  finance: ['workflow.approve', 'object.read', 'finance.read', 'finance.post', 'ai.invoke'],
  procurement: ['workflow.start', 'object.read', 'procurement.write'],
  legal: ['object.read', 'legal.read'],
  admin: ['admin', 'object.read', 'workflow.approve'],
};

/** 敏感字段：默认脱敏，只有持相应权限的角色可读原文。 */
const SENSITIVE = {
  salary: 'finance.read',
  bank_account: 'finance.read',
  id_no: 'hr.read',
  mobile: 'hr.read',
};

export function permissionsOf(role) { return ROLES[role] || []; }
export function can(role, perm) { return permissionsOf(role).includes(perm); }

export function assertPermission(role, perm) {
  if (!can(role, perm)) { const e = new Error(`权限不足：${role} 缺少 ${perm}`); e.code = 403; throw e; }
}

/** 法人级数据权限：角色能访问哪些法人（缺省单法人 LE-001）。 */
const ENTITY_SCOPE = { admin: ['*'], finance: ['LE-001', 'LE-002'], hr: ['LE-001'], manager: ['LE-001'], employee: ['LE-001'], procurement: ['LE-001'], legal: ['*'], hrbp: ['LE-001'] };
export function entitiesFor(role) { return ENTITY_SCOPE[role] || ['LE-001']; }
export function assertEntityAccess(role, legalEntityId) {
  const scope = entitiesFor(role);
  if (scope.includes('*') || scope.includes(legalEntityId)) return true;
  throw Object.assign(new Error(`无权访问该法人数据：${legalEntityId}（角色 ${role}）`), { code: 403 });
}
export function scopeFilter(role) { const s = entitiesFor(role); return s.includes('*') ? null : s; }

/** 字段脱敏：无权限的敏感字段替换为掩码，而不是删掉（保留字段存在性）。 */
export function maskRow(row, role) {
  const out = { ...row };
  for (const [field, perm] of Object.entries(SENSITIVE)) {
    if (field in out && !can(role, perm)) out[field] = '***';
  }
  return out;
}
export function maskRows(rows, role) { return (rows || []).map((r) => maskRow(r, role)); }

/** 职责分离：发起人、审批人、过账人必须分开。 */
export function assertSeparation({ actor, approver, poster, action }) {
  const who = [actor, approver, poster].filter(Boolean);
  if (new Set(who).size < who.length) {
    const e = new Error(`职责分离冲突：${action} 中同一人不能承担多个角色（${who.join(',')}）`);
    e.code = 403; throw e;
  }
}

/** 密码：scrypt 加盐哈希；校验用 timingSafeEqual。 */
export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const h = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `scrypt$${salt}$${h}`;
}
export function verifyPassword(password, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, salt, h] = stored.split('$');
  const got = crypto.scryptSync(String(password), salt, 32).toString('hex');
  try { return crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(h, 'hex')); } catch { return false; }
}

/** 会话：HMAC 签名 token（本地实现，OIDC 时替换签发方）。 */
const SECRET = process.env.AIFLEE_SESSION_SECRET || 'aiflee-dev-secret-change-me';
export function issueToken({ userId, role, ttlSec = 3600 }) {
  const exp = Date.now() + ttlSec * 1000;
  const body = Buffer.from(JSON.stringify({ userId, role, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}
export function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig !== expect) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}
