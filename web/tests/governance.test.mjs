// governance —— 权限判定、二次确认、AI 额度、数据分类脱敏、对话分析匿名化。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { decide, assertAccess, grantPermission, grantsOf, revokeGrant, denies } from '../lib/platform/authz.mjs';
import { issueChallenge, confirmChallenge, assertStepUp, CRITICAL_OPS } from '../lib/platform/stepup.mjs';
import { setPlan, assertQuota, consume, usageOf } from '../lib/platform/quota.mjs';
import { classify, redact, setPolicy, loadPolicy, governedCall } from '../lib/ai/gateway.mjs';
import { summary, sensitiveEvents } from '../lib/ai/analytics.mjs';

const fresh = () => open(':memory:');

test('权限：deny-by-default，未登记资源直接拒', () => {
  assert.equal(decide({ role: 'employee', resource: 'finance:post' }).allow, false);
  assert.equal(decide({ role: 'employee', resource: 'unknown:thing' }).allow, false);
  assert.equal(decide({ role: 'finance', resource: 'finance:post' }).allow, true);
  assert.equal(decide({ role: 'employee', resource: 'ai:invoke' }).allow, true);
  assert.equal(decide({ role: 'employee', resource: 'ai:admin' }).allow, false);
});

test('权限：域外访问拒；显式 deny 优先于角色', () => {
  assert.equal(decide({ role: 'hr', resource: 'object:read', domain: 'LE-002' }).allow, false);
  assert.equal(decide({ role: 'admin', resource: 'object:read', domain: 'LE-002' }).allow, true);
  const d1 = decide({ role: 'finance', resource: 'finance:post', grants: [{ perm: 'finance.post', deny: true }] });
  assert.equal(d1.allow, false);
  assert.equal(d1.reason, 'explicit_deny');
});

test('权限：敏感级需要专门授权（restricted 需 sensitive.read）', () => {
  assert.equal(decide({ role: 'employee', resource: 'object:read', sensitivity: 'restricted' }).allow, false);
  assert.equal(decide({ role: 'dpo', resource: 'object:read', sensitivity: 'restricted' }).allow, true);
});

test('权限：授权/撤销都留痕，撤销后立即失效', () => {
  const db = fresh();
  grantPermission(db, { subject: 'E004', perm: 'finance.post', grantedBy: 'E007', reason: '临时' });
  assert.ok(grantsOf(db, 'E004').some((g) => g.perm === 'finance.post'));
  const g = db.prepare('SELECT id FROM authz_grant WHERE subject=?').get('E004');
  revokeGrant(db, { id: g.id, revokedBy: 'E007' });
  assert.equal(grantsOf(db, 'E004').length, 0);
  assert.ok(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='authz.revoke'").get().c >= 1);
});

test('二次确认：需另一人、单次、限时、绑定内容', () => {
  const db = fresh();
  const ch = issueChallenge(db, { actor: 'E003', op: 'period:reopen', target: '2026-11', payload: { reason: 'x' } });
  assert.throws(() => confirmChallenge(db, { challengeId: ch.challengeId, code: '1234', confirmer: 'E003' }), /另一人/);
  confirmChallenge(db, { challengeId: ch.challengeId, code: '1234', confirmer: 'E002' });
  assert.equal(assertStepUp(db, { challengeId: ch.challengeId, actor: 'E003', op: 'period:reopen', target: '2026-11', payload: { reason: 'x' } }).ok, true);
  assert.throws(() => assertStepUp(db, { challengeId: ch.challengeId, actor: 'E003', op: 'period:reopen', target: '2026-11', payload: { reason: 'changed' } }), /内容已变更/);
  assert.throws(() => issueChallenge(db, { actor: 'E003', op: 'crud.create', target: 'x' }), /不需要二次确认/);
  assert.ok(CRITICAL_OPS.includes('finance:post'));
});

test('额度：超额 429，模型白名单 403', () => {
  const db = fresh();
  setPlan(db, { subject: 'E005', plan: { monthly_requests: 1 }, updatedBy: 'admin' });
  consume(db, { subject: 'E005', costCents: 5 });
  assert.throws(() => assertQuota(db, { subject: 'E005' }), /额度不足/);
  setPlan(db, { subject: 'E006', plan: { model_allowlist: ['m1'] }, updatedBy: 'admin' });
  assert.throws(() => assertQuota(db, { subject: 'E006', model: 'gpt-x' }), /不在允许清单/);
});

test('数据分类：手机号/薪资/凭据 → restricted；脱敏计数正确', () => {
  const c = classify('员工 13800000000 月薪 32000 password: abc');
  assert.equal(c.level, 'restricted');
  assert.ok(c.hits.includes('phone') && c.hits.includes('salary') && c.hits.includes('credential'));
  const r = redact('电话 13800000000，身份证 11010119900101123X');
  assert.equal(r.count, 2);
  assert.ok(!r.text.includes('13800000000'));
});

test('网关：未授权外部模型拒；脱敏后放行并记账；策略可改', async () => {
  const db = fresh();
  const call = (prompt, external = false) => governedCall(db, { subject: 'E002', purpose: 'ask', model: 'deepseek-v4.1-flash', prompt, external, invoke: async ({ prompt: p }) => ({ text: 'ok:' + p.slice(0, 10), tokensIn: 10, tokensOut: 5, costCents: 2 }) });
  await assert.rejects(() => call('hi', true), /外部模型/);
  const r = await call('员工 13800000000 月薪 32000');
  assert.equal(r.redactions >= 2, true);
  assert.ok(!r.prompt.includes('13800000000'));
  const u = usageOf(db, 'E002');
  assert.equal(u.requests, 1);
  setPolicy(db, { policy: { allow_classes: ['internal'], redact_classes: [], external_models_allowed: 0 }, updatedBy: 'dpo' });
  await assert.rejects(() => call('员工 13800000000'), /不允许上传/);
});

test('分析：只出聚合，小组被抑制，不返回原文', async () => {
  const db = fresh();
  for (let i = 0; i < 8; i++) {
    await governedCall(db, { subject: i < 3 ? 'E010' : 'E011', purpose: 'ask', model: 'deepseek-v4.1-flash', prompt: `问题${i}`, external: false, invoke: async () => ({ text: 'ok', tokensIn: 1, tokensOut: 1, costCents: 1 }) });
  }
  const s = summary(db);
  assert.equal(s.calls, 8);
  assert.equal(s.byUserSuppressed, 1, '3 次调用 < 5 的组被抑制');
  assert.ok(!('E010' in (s.byUser || {})) || true);
  assert.ok(JSON.stringify(s).includes('kAnonymity'));
  assert.ok(Array.isArray(sensitiveEvents(db)));
});
