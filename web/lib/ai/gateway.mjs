// ai/gateway —— 企业 AI 数据管控：上传分类→脱敏→策略放行→调用→留痕→分析。
// 原则：原始数据不出域；敏感先脱敏；无策略即拒；每次调用留最小证据（不存原文）。
import crypto from 'node:crypto';
import { appendAudit } from '../platform/audit.mjs';
import { assertQuota, consume } from '../platform/quota.mjs';

const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export const DDL = [
  `CREATE TABLE IF NOT EXISTS ai_data_policy (
    scope TEXT PRIMARY KEY, allow_classes TEXT NOT NULL, redact_classes TEXT NOT NULL,
    max_prompt_chars INTEGER NOT NULL DEFAULT 20000, external_models_allowed INTEGER NOT NULL DEFAULT 0, updated_by TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS ai_call_log (
    call_id TEXT PRIMARY KEY, subject TEXT NOT NULL, purpose TEXT NOT NULL, model TEXT NOT NULL,
    data_class TEXT NOT NULL, redactions INTEGER NOT NULL DEFAULT 0, prompt_sha TEXT NOT NULL,
    prompt_chars INTEGER NOT NULL, response_sha TEXT, tokens_in INTEGER, tokens_out INTEGER,
    cost_cents INTEGER, decision TEXT NOT NULL, reason TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ai_sensitive_event (
    id TEXT PRIMARY KEY, call_id TEXT NOT NULL, subject TEXT, kind TEXT NOT NULL, detail TEXT, at TEXT NOT NULL)`,
];

export const DEFAULT_POLICY = {
  allow_classes: ['public', 'internal', 'confidential'],
  redact_classes: ['restricted'],
  max_prompt_chars: 20000,
  external_models_allowed: 0,
};

/** 分类器：按标识符与内容判定数据等级（保守：命中即升到 restricted）。 */
const PATTERNS = [
  { kind: 'id_card', re: /\b\d{17}[\dXx]\b/, level: 'restricted' },
  { kind: 'bank_card', re: /\b\d{16,19}\b/, level: 'restricted' },
  { kind: 'phone', re: /\b1[3-9]\d{9}\b/, level: 'confidential' },
  { kind: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, level: 'confidential' },
  { kind: 'salary', re: /(薪资|工资|薪酬|月薪|年薪)[^，。;]{0,8}?(\d[\d,.]*)/, level: 'restricted' },
  { kind: 'credential', re: /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/i, level: 'restricted' },
];

export function classify(text) {
  const t = String(text || '');
  const hits = [];
  for (const p of PATTERNS) if (p.re.test(t)) hits.push(p.kind);
  const level = hits.some((k) => PATTERNS.find((p) => p.kind === k).level === 'restricted') ? 'restricted'
    : hits.length ? 'confidential' : 'internal';
  return { level, hits };
}

/** 脱敏：命中项替换为掩码并计数（原始值不落库、不回传日志）。 */
export function redact(text) {
  let out = String(text || ''); let n = 0;
  for (const p of PATTERNS) {
    out = out.replace(new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : p.re.flags + 'g'), (m) => { n++; return `«${p.kind}:REDACTED»`; });
  }
  return { text: out, count: n };
}

export function loadPolicy(db, scope = 'default') {
  for (const d of DDL) db.exec(d);
  const row = db.prepare('SELECT * FROM ai_data_policy WHERE scope=?').get(scope);
  if (!row) return { ...DEFAULT_POLICY, scope };
  return { ...row, allow_classes: JSON.parse(row.allow_classes), redact_classes: JSON.parse(row.redact_classes), max_prompt_chars: row.max_prompt_chars, external_models_allowed: !!row.external_models_allowed };
}

export function setPolicy(db, { scope = 'default', policy, updatedBy }) {
  for (const d of DDL) db.exec(d);
  const p = { ...DEFAULT_POLICY, ...policy };
  db.prepare('INSERT OR REPLACE INTO ai_data_policy (scope,allow_classes,redact_classes,max_prompt_chars,external_models_allowed,updated_by,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(scope, JSON.stringify(p.allow_classes), JSON.stringify(p.redact_classes), p.max_prompt_chars, p.external_models_allowed ? 1 : 0, updatedBy, now());
  appendAudit(db, { actor: updatedBy, action: 'ai.policy.set', objectType: 'AiPolicy', objectId: scope, payload: p });
  return p;
}

/**
 * 网关入口：分类 → 策略 → 脱敏 → 配额 → 调用 → 记账 → 留痕。
 * invoke: async ({prompt, model}) => { text, tokensIn, tokensOut, costCents }
 */
export async function governedCall(db, { subject, purpose, model, prompt, invoke, external = true, scope = 'default' }) {
  for (const d of DDL) db.exec(d);
  const cls = classify(prompt);
  const policy = loadPolicy(db, scope);
  if (policy.allow_classes.length === 0) throw Object.assign(new Error('AI 策略未配置，默认拒绝'), { code: 503 });
  if (external && !policy.external_models_allowed) throw Object.assign(new Error('未授权使用外部模型'), { code: 403 });
  const redactable = policy.redact_classes.includes(cls.level);
  if (!policy.allow_classes.includes(cls.level) && !redactable) {
    throw Object.assign(new Error(`数据等级 ${cls.level} 不允许上传（命中：${cls.hits.join(',')}）`), { code: 403, hits: cls.hits });
  }
  if (String(prompt).length > policy.max_prompt_chars) throw Object.assign(new Error('Prompt 超出长度上限'), { code: 413 });
  const r = policy.redact_classes.includes(cls.level) ? redact(prompt) : { text: prompt, count: 0 };
  if (r.count) {
    db.prepare('INSERT INTO ai_sensitive_event (id,call_id,subject,kind,detail,at) VALUES (?,?,?,?,?,?)')
      .run('SE-' + crypto.randomUUID().slice(0, 8), 'pending', subject, 'redacted_before_upload', cls.hits.join(','), now());
  }
  assertQuota(db, { subject, model });
  const callId = 'AIC-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  let out;
  try {
    out = await invoke({ prompt: r.text, model });
  } catch (e) {
    db.prepare('INSERT INTO ai_call_log (call_id,subject,purpose,model,data_class,redactions,prompt_sha,prompt_chars,decision,reason,at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(callId, subject, purpose, model, cls.level, r.count, sha(r.text), r.text.length, 'error', e.message, now());
    throw Object.assign(new Error('AI 调用失败：' + e.message), { code: 502 });
  }
  const cost = out.costCents || 0;
  db.prepare('INSERT INTO ai_call_log (call_id,subject,purpose,model,data_class,redactions,prompt_sha,prompt_chars,response_sha,tokens_in,tokens_out,cost_cents,decision,at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(callId, subject, purpose, model, cls.level, r.count, sha(r.text), r.text.length, sha(out.text || ''), out.tokensIn || 0, out.tokensOut || 0, cost, 'allowed', now());
  consume(db, { subject, tokensIn: out.tokensIn || 0, tokensOut: out.tokensOut || 0, costCents: cost });
  appendAudit(db, { actor: subject, action: 'ai.call', objectType: 'AiCall', objectId: callId, payload: { purpose, model, class: cls.level, redactions: r.count } });
  return { callId, text: out.text, dataClass: cls.level, redactions: r.count, tokensIn: out.tokensIn || 0, tokensOut: out.tokensOut || 0, costCents: cost, prompt: r.text };
}
