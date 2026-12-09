// platform/authz —— 权限与审计强化：deny-by-default、数据域、字段级敏感、权限变更留痕。
// 与 auth.mjs 并存：auth 管"会话与角色"，authz 管"资源 × 动作 × 域"的可判定结论。
import { appendAudit } from './audit.mjs';
import { permissionsOf, entitiesFor } from './auth.mjs';

const now = () => new Date().toISOString();

/** 资源 → 所需权限（缺省 deny）。 */
export const RESOURCE_PERM = {
  'object:read': 'object.read',
  'object:write': 'object.write',
  'finance:post': 'finance.post',
  'finance:read': 'finance.read',
  'hr:read': 'hr.read',
  'legal:read': 'legal.read',
  'procurement:write': 'procurement.write',
  'admin:policy': 'admin',
  'ai:invoke': 'ai.invoke',
  'ai:admin': 'ai.admin',
  'export:data': 'export.data',
};

/** 敏感等级 → 读取所需权限（L3 必须有专门授权，且每次读取留痕）。 */
export const SENSITIVITY_PERM = {
  public: null,
  internal: 'object.read',
  confidential: 'object.read',
  restricted: 'sensitive.read',
};

const GRANT_EXTRA = {
  auditor: ['object.read', 'audit.read', 'export.data'],
  dpo: ['object.read', 'sensitive.read', 'ai.admin'],
  ai_admin: ['object.read', 'ai.invoke', 'ai.admin', 'export.data'],
};

export function permissionsWithGrants(role, grants = []) {
  const base = new Set([...permissionsOf(role), ...(GRANT_EXTRA[role] || [])]);
  for (const g of grants) if (g?.perm) base.add(g.perm);
  return [...base];
}

/** 核心判定：资源 + 动作 + 域 + 敏感级 → allow/deny（deny 优先，结论带理由）。 */
export function decide({ role, perm = null, resource = null, domain = null, sensitivity = 'internal', grants = [] }) {
  const need = perm || RESOURCE_PERM[resource];
  if (!need) return { allow: false, reason: 'unregistered_resource', need: null };
  const perms = new Set(permissionsWithGrants(role, grants));
  if (!perms.has(need)) return { allow: false, reason: 'missing_permission', need };
  if (domain) {
    const scope = entitiesFor(role);
    if (!scope.includes('*') && !scope.includes(domain)) return { allow: false, reason: 'domain_out_of_scope', need, domain };
  }
  const sensNeed = SENSITIVITY_PERM[sensitivity];
  if (sensNeed && !perms.has(sensNeed)) return { allow: false, reason: 'sensitivity_not_granted', need: sensNeed, sensitivity };
  // 动态拒绝：明确被拒的授权优先于角色
  if (grants.some((g) => g?.deny && g.perm === need)) return { allow: false, reason: 'explicit_deny', need };
  return { allow: true, reason: 'granted', need, via: grants.length ? 'role+grant' : 'role' };
}

const DENY_LOG = [];

export function assertAccess(ctx) {
  const d = decide(ctx);
  if (!d.allow) {
    DENY_LOG.push({ at: now(), ...ctx, ...d });
    if (DENY_LOG.length > 500) DENY_LOG.shift();
    throw Object.assign(new Error(`访问被拒：${d.reason}（需要 ${d.need}）`), { code: d.reason === 'unregistered_resource' ? 400 : 403, policy: d });
  }
  return d;
}

export function denies() { return DENY_LOG.slice().reverse(); }

/** 授权变更：必须审计（谁在何时给了谁什么权限、理由）。 */
export function grantPermission(db, { subject, perm, grantedBy, reason = '', expiresAt = null, deny = false }) {
  db.exec(`CREATE TABLE IF NOT EXISTS authz_grant (id INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT NOT NULL, perm TEXT NOT NULL, deny INTEGER NOT NULL DEFAULT 0, granted_by TEXT NOT NULL, reason TEXT, granted_at TEXT NOT NULL, expires_at TEXT, revoked_at TEXT)`);
  db.prepare('INSERT INTO authz_grant (subject,perm,deny,granted_by,reason,granted_at,expires_at) VALUES (?,?,?,?,?,?,?)')
    .run(subject, perm, deny ? 1 : 0, grantedBy, reason, now(), expiresAt);
  appendAudit(db, { actor: grantedBy, action: deny ? 'authz.deny' : 'authz.grant', objectType: 'Principal', objectId: subject, payload: { perm, reason, expiresAt } });
  return { subject, perm, deny: !!deny, grantedBy };
}

export function grantsOf(db, subject, at = now()) {
  try {
    return db.prepare('SELECT perm,deny FROM authz_grant WHERE subject=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)').all(subject, at);
  } catch { return []; }
}

export function revokeGrant(db, { id, revokedBy }) {
  db.prepare('UPDATE authz_grant SET revoked_at=? WHERE id=?').run(now(), id);
  appendAudit(db, { actor: revokedBy, action: 'authz.revoke', objectType: 'Grant', objectId: String(id), payload: {} });
  return { id, revoked: true };
}

/** 敏感读取留痕：谁在何上下文读了哪条 L3 字段。 */
export function auditSensitiveRead(db, { actor, objectType, objectId, fields }) {
  appendAudit(db, { actor, action: 'sensitive.read', objectType, objectId: String(objectId), payload: { fields } });
}
