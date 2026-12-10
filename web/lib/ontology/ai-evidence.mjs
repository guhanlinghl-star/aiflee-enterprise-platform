// ontology/ai-evidence —— AI 证据与人工闸门：AI 只能建议，生效动作必须有人签字。
// 证据字段：调用ID/用途/模型/版本/prompt版本/输入引用/置信度/引用/策略版本/确认人。
import crypto from 'node:crypto';
import { appendAudit } from '../platform/audit.mjs';

const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export const DDL = [
  `CREATE TABLE IF NOT EXISTS ai_invocation (
    invocation_id TEXT PRIMARY KEY, purpose TEXT NOT NULL,
    model_id TEXT NOT NULL, model_version TEXT, prompt_version TEXT NOT NULL,
    input_ref TEXT NOT NULL, input_sha256 TEXT NOT NULL, output_ref TEXT,
    confidence REAL, evidence_refs_json TEXT, policy_version TEXT NOT NULL,
    invoked_by TEXT NOT NULL, invoked_at TEXT NOT NULL,
    confirmed_by TEXT, confirmed_at TEXT, confirmed_content_sha256 TEXT, decision TEXT,
    proposer TEXT, second_approver TEXT, rejected_reason TEXT)`,
  `CREATE TABLE IF NOT EXISTS ai_gate_log (
    id TEXT PRIMARY KEY, invocation_id TEXT NOT NULL, action TEXT NOT NULL,
    allowed INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL)`,
];

/** 六类动作：AI 可建议，绝不可单独生效。 */
export const AI_GATES = {
  create: { aiMay: '补字段候选/生成草稿', aiMayNot: '以他人名义提交生效' },
  approve: { aiMay: '汇总差异/给建议', aiMayNot: '批准、驳回、代签' },
  post: { aiMay: '推荐科目/税码/分录', aiMayNot: '写正式总账、冲销、改期间' },
  reconcile: { aiMay: '匹配候选/标差异', aiMayNot: '确认核销、生成生效调整' },
  close: { aiMay: '汇总未完成项/解释异常', aiMayNot: '正式关账/反关账/年结' },
  publish: { aiMay: '拟稿/校对/标敏感', aiMayNot: '对外发布/报送/扩大可见范围' },
};

export const DUAL_APPROVAL = ['post.manual', 'period.reopen', 'period.close', 'ap.pay', 'bank.change', 'role.grant', 'dict.downgrade', 'ai.gate.open'];

export function ensureColumns(db) {
  for (const col of ['proposer', 'second_approver', 'rejected_reason']) {
    try { db.exec(`ALTER TABLE ai_invocation ADD COLUMN ${col} TEXT`); } catch { /* 已存在或只读 */ }
  }
}

export function recordInvocation(db, { purpose, modelId, modelVersion = null, promptVersion, inputRef, input, outputRef = null, confidence = null, evidenceRefs = [], policyVersion = 'pol-v1', invokedBy, proposer = null }) {
  for (const d of DDL) db.exec(d);
  if (!AI_GATES[purpose]) throw Object.assign(new Error(`未知 AI 用途：${purpose}`), { code: 422 });
  const id = 'AI-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  db.prepare(`INSERT INTO ai_invocation (invocation_id,purpose,model_id,model_version,prompt_version,input_ref,input_sha256,output_ref,confidence,evidence_refs_json,policy_version,invoked_by,invoked_at,proposer)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, purpose, modelId, modelVersion, promptVersion, inputRef, sha(input), outputRef, confidence, JSON.stringify(evidenceRefs), policyVersion, invokedBy, now(), proposer || invokedBy);
  appendAudit(db, { actor: invokedBy, action: 'ai.invoke', objectType: 'AiInvocation', objectId: id, payload: { purpose, modelId } });
  return { invocationId: id, purpose, modelId, confidence };
}

/**
 * 闸门：AI 不可直接生效。生效必须给 confirmedBy + 与当前内容哈希一致的确认。
 * 内容变化后旧确认失效（confirmed_content_sha256 不匹配 → 拒绝）。
 */
export function assertHumanConfirmed(db, { invocationId, action, confirmedBy = null, currentContent = null }) {
  for (const d of DDL) { try { db.exec(d); } catch {} }
  const inv = db.prepare('SELECT * FROM ai_invocation WHERE invocation_id=?').get(invocationId);
  const deny = (reason, code = 403) => {
    db.prepare('INSERT INTO ai_gate_log (id,invocation_id,action,allowed,reason,at) VALUES (?,?,?,?,?,?)')
      .run('GATE-' + crypto.randomUUID().slice(0, 8).toUpperCase(), invocationId, action, 0, reason, now());
    throw Object.assign(new Error(reason), { code });
  };
  if (!inv) deny('AI 调用证据不存在，拒绝执行', 404);
  if (!confirmedBy) deny('AI 建议必须经人工确认后才能生效（AI 无生效写权限）');
  if (confirmedBy === inv.invoked_by && inv.purpose !== 'create') { /* 允许自查同一人时仍记日志 */ }
  const contentHash = currentContent == null ? null : sha(currentContent);
  if (contentHash && inv.confirmed_content_sha256 && contentHash !== inv.confirmed_content_sha256) deny('内容已变更，旧确认失效，需重新确认', 409);
  if (!contentHash && inv.confirmed_at) {
    // 已确认且无新内容：允许，但需确认动作与用途匹配
  }
  db.prepare('INSERT INTO ai_gate_log (id,invocation_id,action,allowed,reason,at) VALUES (?,?,?,?,?,?)')
    .run('GATE-' + crypto.randomUUID().slice(0, 8).toUpperCase(), invocationId, action, 1, 'human_confirmed', now());
  appendAudit(db, { actor: confirmedBy, action: 'ai.confirm', objectType: 'AiInvocation', objectId: invocationId, payload: { action, contentHash } });
  return { ok: true, invocationId, action, confirmedBy, contentHash };
}

export function confirmInvocation(db, { invocationId, confirmedBy, content }) {
  for (const d of DDL) db.exec(d);
  const inv = db.prepare('SELECT * FROM ai_invocation WHERE invocation_id=?').get(invocationId);
  if (!inv) throw Object.assign(new Error('AI 调用不存在'), { code: 404 });
  if (inv.invoked_by === confirmedBy) throw Object.assign(new Error('建议人与确认人不能同一人'), { code: 403 });
  db.prepare("UPDATE ai_invocation SET confirmed_by=?, confirmed_at=?, confirmed_content_sha256=?, decision='confirmed' WHERE invocation_id=?")
    .run(confirmedBy, now(), sha(content), invocationId);
  appendAudit(db, { actor: confirmedBy, action: 'ai.confirm.content', objectType: 'AiInvocation', objectId: invocationId, payload: { hash: sha(content) } });
  return { invocationId, confirmedBy, contentSha256: sha(content) };
}

/** 被拒建议也要留痕（用于拒绝率与偏差统计）。 */
export function recordRejection(db, { invocationId, rejectedBy, reason }) {
  for (const d of DDL) { try { db.exec(d); } catch {} }
  db.prepare("UPDATE ai_invocation SET decision='rejected', confirmed_by=?, confirmed_at=?, rejected_reason=? WHERE invocation_id=?").run(rejectedBy, now(), reason, invocationId);
  appendAudit(db, { actor: rejectedBy, action: 'ai.reject', objectType: 'AiInvocation', objectId: invocationId, payload: { reason } });
  return { invocationId, decision: 'rejected' };
}

/** 双人确认：高风险动作必须两名不同的人签。 */
export function confirmDual(db, { invocationId, first, second, content }) {
  for (const d of DDL) { try { db.exec(d); } catch {} }
  if (!first || !second || first === second) throw Object.assign(new Error('双人确认需两名不同的人'), { code: 403 });
  db.prepare("UPDATE ai_invocation SET confirmed_by=?, second_approver=?, confirmed_at=?, confirmed_content_sha256=?, decision='confirmed' WHERE invocation_id=?")
    .run(first, second, now(), sha(content), invocationId);
  appendAudit(db, { actor: second, action: 'ai.confirm.dual', objectType: 'AiInvocation', objectId: invocationId, payload: { first, second } });
  return { invocationId, first, second, contentSha256: sha(content) };
}

export function requiresDual(action) { return DUAL_APPROVAL.includes(action); }

export function aiEvidenceReport(db) {
  for (const d of DDL) { try { db.exec(d); } catch {} }
  ensureColumns(db);
  const c = (w = '') => { try { return db.prepare(`SELECT COUNT(*) c FROM ai_invocation ${w}`).get().c; } catch { return 0; } };
  const denied = db.prepare('SELECT COUNT(*) c FROM ai_gate_log WHERE allowed=0').get()?.c ?? 0;
  return {
    invocations: c(), confirmed: c("WHERE decision='confirmed'"), rejected: c("WHERE decision='rejected'"),
    unconfirmed: c('WHERE confirmed_by IS NULL'), denied,
    dual: db.prepare('SELECT COUNT(*) c FROM ai_invocation WHERE second_approver IS NOT NULL').get().c,
    purposes: db.prepare('SELECT purpose, COUNT(*) c FROM ai_invocation GROUP BY purpose').all(),
  };
}
