// accounting/evoucher —— 电子凭证：自动凭证规则 + 凭证封印（哈希+签署）+ 附件（电子记录）。
// 边界：规则只生成"建议分录"，落账仍走 postVoucher（借贷校验、熔断、审计）。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { postVoucher } from '../platform/finance.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
export const SEAL_ANCHOR = process.env.AIFLEE_SEAL_ANCHOR || resolve(HERE, '..', '..', 'data', 'audit', 'voucher-anchors.jsonl');

const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const DDL = [
  `CREATE TABLE IF NOT EXISTS voucher_seal (
    voucher_id TEXT PRIMARY KEY, voucher_no TEXT NOT NULL, sha256 TEXT NOT NULL,
    prev_seal TEXT, sealed_by TEXT NOT NULL, sealed_at TEXT NOT NULL, source_ref TEXT)`,
  `CREATE TABLE IF NOT EXISTS voucher_attachment (
    id TEXT PRIMARY KEY, voucher_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('source_doc','invoice','contract','other')),
    name TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER, added_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS autopost_rule (
    rule_id TEXT PRIMARY KEY, event TEXT NOT NULL, name TEXT NOT NULL,
    lines_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL)`,
];

/** 自动凭证规则：事件 → 借贷行（金额用 {{amount}} 占位；科目固定，可被规则覆盖）。 */
export const DEFAULT_RULES = [
  { ruleId: 'AP-GR', event: 'goods_receipt', name: '采购收货→存货/应付（拆进项税）',
    lines: [
      { account: '1405', direction: 'debit', amountExpr: 'net' },
      { account: '2221', direction: 'debit', amountExpr: 'tax' },
      { account: '2202', direction: 'credit', amountExpr: 'gross' },
    ] },
  { ruleId: 'AR-INV', event: 'sales_invoice', name: '销售开票→应收/收入/销项税',
    lines: [
      { account: '1122', direction: 'debit', amountExpr: 'gross' },
      { account: '6001', direction: 'credit', amountExpr: 'net' },
      { account: '2221', direction: 'credit', amountExpr: 'tax' },
    ] },
  { ruleId: 'EXP', event: 'expense', name: '费用报销→费用/银行',
    lines: [
      { account: '6601', direction: 'debit', amountExpr: 'gross' },
      { account: '1002', direction: 'credit', amountExpr: 'gross' },
    ] },
  { ruleId: 'DEP', event: 'depreciation', name: '折旧→费用/累计折旧',
    lines: [
      { account: '6601', direction: 'debit', amountExpr: 'gross' },
      { account: '1602', direction: 'credit', amountExpr: 'gross' },
    ] },
];

export function seedRules(db) {
  for (const d of DDL) db.exec(d);
  const ins = db.prepare('INSERT OR IGNORE INTO autopost_rule (rule_id,event,name,lines_json,enabled,updated_at) VALUES (?,?,?,?,?,?)');
  for (const r of DEFAULT_RULES) ins.run(r.ruleId, r.event, r.name, JSON.stringify(r.lines), 1, now());
  return db.prepare('SELECT COUNT(*) c FROM autopost_rule').get().c;
}

const amountsOf = (gross, taxRate = 0.13) => {
  const g = Number(gross);
  const net = +(g / (1 + taxRate)).toFixed(2);
  return { gross: +g.toFixed(2), net, tax: +(g - net).toFixed(2) };
};

/** 生成建议分录（不落账）。返回 {lines, balanced, rule}。 */
export function propose(db, { event, gross, taxRate = 0.13 }) {
  for (const d of DDL) db.exec(d);
  const rule = db.prepare('SELECT * FROM autopost_rule WHERE event=? AND enabled=1 LIMIT 1').get(event);
  if (!rule) throw Object.assign(new Error('没有匹配的自动凭证规则：' + event), { code: 404 });
  const a = amountsOf(gross, taxRate);
  const lines = JSON.parse(rule.lines_json).map((l) => ({ account: l.account, direction: l.direction, amount: a[l.amountExpr] ?? a.gross, memo: rule.name }));
  const debit = lines.filter((l) => l.direction === 'debit').reduce((n, l) => n + l.amount, 0);
  const credit = lines.filter((l) => l.direction === 'credit').reduce((n, l) => n + l.amount, 0);
  return { rule: rule.rule_id, event, lines, debit: +debit.toFixed(2), credit: +credit.toFixed(2), balanced: Math.abs(debit - credit) < 0.005, amounts: a };
}

/** 按规则自动过账（必须有审批人；规则不覆盖审批）。 */
export function autoPost(db, { event, gross, period, date, sourceType, sourceId, approver, taxRate = 0.13 }) {
  if (!approver) throw Object.assign(new Error('自动过账必须先有审批人'), { code: 403 });
  const p = propose(db, { event, gross, taxRate });
  if (!p.balanced) throw Object.assign(new Error('建议分录不平，拒绝过账'), { code: 422 });
  const v = postVoucher(db, { period, date, sourceType, sourceId, memo: `自动凭证：${event}`, lines: p.lines });
  const seal = sealVoucher(db, { voucherId: v.voucher_id, sealedBy: approver, sourceRef: `${sourceType}:${sourceId}` });
  return { ...v, rule: p.rule, seal };
}

/** 凭证封印：哈希（含前序封印）+ 签署人；不可篡改链。 */
export function sealVoucher(db, { voucherId, sealedBy, sourceRef = '' }) {
  for (const d of DDL) db.exec(d);
  const v = db.prepare('SELECT * FROM voucher WHERE voucher_id=?').get(voucherId);
  if (!v) throw Object.assign(new Error('凭证不存在'), { code: 404 });
  const lines = db.prepare('SELECT account_code,direction,amount_cents FROM voucher_line WHERE voucher_id=? ORDER BY line_id').all(voucherId);
  const prev = db.prepare('SELECT sha256 FROM voucher_seal ORDER BY sealed_at DESC LIMIT 1').get()?.sha256 || 'GENESIS';
  const body = JSON.stringify({ voucher_no: v.voucher_no, period: v.period, lines, source: `${v.source_type}:${v.source_id}` });
  const hash = sha(prev + '|' + body);
  db.prepare('INSERT OR REPLACE INTO voucher_seal (voucher_id,voucher_no,sha256,prev_seal,sealed_by,sealed_at,source_ref) VALUES (?,?,?,?,?,?,?)')
    .run(voucherId, v.voucher_no, hash, prev, sealedBy, now(), sourceRef);
  appendAudit(db, { actor: sealedBy, action: 'voucher.seal', objectType: 'Voucher', objectId: voucherId, payload: { hash, prev } });
  return { voucherId, voucherNo: v.voucher_no, sha256: hash, prev, sealedBy };
}

export function verifySeal(db, voucherId) {
  for (const d of DDL) db.exec(d);
  const s = db.prepare('SELECT * FROM voucher_seal WHERE voucher_id=?').get(voucherId);
  if (!s) return { ok: false, reason: 'not_sealed' };
  const v = db.prepare('SELECT * FROM voucher WHERE voucher_id=?').get(voucherId);
  const lines = db.prepare('SELECT account_code,direction,amount_cents FROM voucher_line WHERE voucher_id=? ORDER BY line_id').all(voucherId);
  const body = JSON.stringify({ voucher_no: v.voucher_no, period: v.period, lines, source: `${v.source_type}:${v.source_id}` });
  const expect = sha(s.prev_seal + '|' + body);
  return { ok: expect === s.sha256, expect, actual: s.sha256, sealedBy: s.sealed_by, sealedAt: s.sealed_at };
}

/** 附件（电子记录）：凭证挂源文件哈希。 */
export function attach(db, { voucherId, kind = 'source_doc', name, bytes, sha256 }) {
  for (const d of DDL) db.exec(d);
  const id = 'ATT-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  db.prepare('INSERT INTO voucher_attachment (id,voucher_id,kind,name,sha256,bytes,added_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, voucherId, kind, name, sha256, bytes ?? null, now());
  appendAudit(db, { actor: 'system', action: 'voucher.attach', objectType: 'Voucher', objectId: voucherId, payload: { id, kind, name } });
  return { id, voucherId, kind, name, sha256 };
}

/** 封印链外置锚定：把当前头哈希追加到库外文件（库被改写也改不了它）。 */
export function anchorSeals(db, { by = 'ops' } = {}) {
  for (const d of DDL) db.exec(d);
  const head = db.prepare('SELECT sha256 FROM voucher_seal ORDER BY sealed_at DESC LIMIT 1').get()?.sha256 || 'GENESIS';
  const count = db.prepare('SELECT COUNT(*) c FROM voucher_seal').get().c;
  const rec = { at: now(), head, count, by };
  try { mkdirSync(dirname(SEAL_ANCHOR), { recursive: true }); writeFileSync(SEAL_ANCHOR, JSON.stringify(rec) + '\n', { flag: 'a' }); } catch {}
  appendAudit(db, { actor: by, action: 'voucher.anchor', objectType: 'VoucherSeal', objectId: 'head', payload: rec });
  return rec;
}

/** 校验：库内头哈希必须等于库外最后一条锚点；缺失即 fail-closed。 */
export function verifySealAnchor(db) {
  for (const d of DDL) db.exec(d);
  if (!existsSync(SEAL_ANCHOR)) return { ok: false, reason: 'anchor_missing' };
  const lines = readFileSync(SEAL_ANCHOR, 'utf8').trim().split('\n').filter(Boolean);
  if (!lines.length) return { ok: false, reason: 'anchor_empty' };
  const ext = JSON.parse(lines[lines.length - 1]);
  const head = db.prepare('SELECT sha256 FROM voucher_seal ORDER BY sealed_at DESC LIMIT 1').get()?.sha256 || 'GENESIS';
  return { ok: ext.head === head, head, external: ext.head, at: ext.at, count: ext.count };
}

export function listSeals(db, { limit = 10 } = {}) {
  for (const d of DDL) db.exec(d);
  return db.prepare('SELECT voucher_no,sha256,sealed_by,sealed_at FROM voucher_seal ORDER BY sealed_at DESC LIMIT ?').all(limit);
}
