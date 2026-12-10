// platform/quota —— AI 用量额度：按 主体 × 部门 × 周期 计量（请求数/Token/成本），超额拒绝。
import { appendAudit } from './audit.mjs';

const now = () => new Date().toISOString();
const periodOf = (d = new Date()) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

export const DDL = [
  `CREATE TABLE IF NOT EXISTS ai_quota (
    subject TEXT NOT NULL, period TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0,
    tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
    cost_cents INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (subject, period))`,
  `CREATE TABLE IF NOT EXISTS ai_quota_plan (
    subject TEXT PRIMARY KEY, monthly_requests INTEGER, monthly_tokens INTEGER, monthly_cost_cents INTEGER,
    model_allowlist TEXT, updated_by TEXT, updated_at TEXT)`,
];

export const DEFAULT_PLAN = { monthly_requests: 500, monthly_tokens: 2_000_000, monthly_cost_cents: 20_000, model_allowlist: '["deepseek-v4.1-flash","fable-5.2"]' };

export function setPlan(db, { subject, plan, updatedBy }) {
  for (const d of DDL) db.exec(d);
  const p = { ...DEFAULT_PLAN, ...plan };
  db.prepare('INSERT OR REPLACE INTO ai_quota_plan (subject,monthly_requests,monthly_tokens,monthly_cost_cents,model_allowlist,updated_by,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(subject, p.monthly_requests, p.monthly_tokens, p.monthly_cost_cents, typeof p.model_allowlist === 'string' ? p.model_allowlist : JSON.stringify(p.model_allowlist), updatedBy, now());
  appendAudit(db, { actor: updatedBy, action: 'quota.plan', objectType: 'QuotaPlan', objectId: subject, payload: p });
  return { subject, plan: p };
}

export function planOf(db, subject) {
  for (const d of DDL) db.exec(d);
  const row = db.prepare('SELECT * FROM ai_quota_plan WHERE subject=?').get(subject);
  return row ? { ...row, model_allowlist: JSON.parse(row.model_allowlist || '[]') } : { ...DEFAULT_PLAN, subject, model_allowlist: JSON.parse(DEFAULT_PLAN.model_allowlist) };
}

export function usageOf(db, subject, period = periodOf()) {
  for (const d of DDL) db.exec(d);
  return db.prepare('SELECT * FROM ai_quota WHERE subject=? AND period=?').get(subject, period) || { subject, period, requests: 0, tokens_in: 0, tokens_out: 0, cost_cents: 0 };
}

/** 事前校验：任一维度超额即拒（429），并给出剩余量。 */
export function assertQuota(db, { subject, tokensIn = 0, tokensOut = 0, costCents = 0, model = null }) {
  const plan = planOf(db, subject);
  if (model && plan.model_allowlist.length && !plan.model_allowlist.includes(model)) {
    throw Object.assign(new Error(`模型不在允许清单：${model}`), { code: 403 });
  }
  const u = usageOf(db, subject);
  const nextReq = u.requests + 1;
  const nextTok = u.tokens_in + u.tokens_out + tokensIn + tokensOut;
  const nextCost = u.cost_cents + costCents;
  const over = [];
  if (plan.monthly_requests && nextReq > plan.monthly_requests) over.push(`requests ${nextReq}/${plan.monthly_requests}`);
  if (plan.monthly_tokens && nextTok > plan.monthly_tokens) over.push(`tokens ${nextTok}/${plan.monthly_tokens}`);
  if (plan.monthly_cost_cents && nextCost > plan.monthly_cost_cents) over.push(`cost ${nextCost}/${plan.monthly_cost_cents}`);
  if (over.length) throw Object.assign(new Error('AI 额度不足：' + over.join('；')), { code: 429, remaining: { requests: plan.monthly_requests - u.requests, tokens: plan.monthly_tokens - (u.tokens_in + u.tokens_out), cost: plan.monthly_cost_cents - u.cost_cents } });
  return { plan, usage: u, remaining: { requests: plan.monthly_requests - nextReq, tokens: plan.monthly_tokens - nextTok, cost: plan.monthly_cost_cents - nextCost } };
}

/** 事后记账（幂等按请求 ID 去重由调用方保证）。 */
export function consume(db, { subject, tokensIn = 0, tokensOut = 0, costCents = 0, actor = 'gateway' }) {
  for (const d of DDL) db.exec(d);
  const period = periodOf();
  const cur = db.prepare('SELECT * FROM ai_quota WHERE subject=? AND period=?').get(subject, period);
  if (cur) {
    db.prepare('UPDATE ai_quota SET requests=requests+1, tokens_in=tokens_in+?, tokens_out=tokens_out+?, cost_cents=cost_cents+?, updated_at=? WHERE subject=? AND period=?')
      .run(tokensIn, tokensOut, costCents, now(), subject, period);
  } else {
    db.prepare('INSERT INTO ai_quota (subject,period,requests,tokens_in,tokens_out,cost_cents,updated_at) VALUES (?,?,1,?,?,?,?)')
      .run(subject, period, tokensIn, tokensOut, costCents, now());
  }
  if (costCents > 0) appendAudit(db, { actor, action: 'quota.consume', objectType: 'Quota', objectId: subject, payload: { tokensIn, tokensOut, costCents } });
  return usageOf(db, subject, period);
}

export function topUsage(db, limit = 20) {
  for (const d of DDL) db.exec(d);
  return db.prepare('SELECT subject,period,requests,tokens_in,tokens_out,cost_cents FROM ai_quota ORDER BY cost_cents DESC LIMIT ?').all(limit);
}
