// accounting/tax —— 税务引擎骨架：税种/税率/期间申报，销项-进项=应纳，税会差异可列。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';

const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS tax_code (
    code TEXT PRIMARY KEY, name TEXT NOT NULL, rate REAL NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('vat_output','vat_input','surtax','income','payroll')),
    effective_from TEXT, effective_to TEXT)`,
  `CREATE TABLE IF NOT EXISTS tax_filing (
    filing_id TEXT PRIMARY KEY, period TEXT NOT NULL, code TEXT NOT NULL,
    base_amount REAL NOT NULL, tax_amount REAL NOT NULL, status TEXT NOT NULL CHECK (status IN ('draft','filed','paid')),
    filed_at TEXT, evidence_sha256 TEXT, source TEXT, detail_json TEXT,
    tax_entity_id TEXT NOT NULL DEFAULT 'LE-001')`,
];

export function seedTaxCodes(db) {
  for (const d of DDL) db.exec(d);
  const rows = [['VAT13', '增值税-13%', 0.13, 'vat_output'], ['VAT13-IN', '增值税进项-13%', 0.13, 'vat_input'], ['SURTAX', '附加税', 0.12, 'surtax'], ['CIT25', '企业所得税-25%', 0.25, 'income']];
  const ins = db.prepare('INSERT OR IGNORE INTO tax_code (code,name,rate,kind,effective_from) VALUES (?,?,?,?,?)');
  for (const r of rows) ins.run(r[0], r[1], r[2], r[3], '2026-01-01');
  return { codes: db.prepare('SELECT COUNT(*) c FROM tax_code').get().c };
}

const cents = (v) => Math.round(Number(v || 0) * 100);

/** 计算某期间增值税：销项 - 进项 = 应纳（负数即留抵）。 */
export function computeVat(db, { period }) {
  for (const d of DDL) db.exec(d);
  const out = db.prepare(`SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE v.status='posted' AND v.period=? AND l.account_code='2221' AND l.direction='credit'`).get(period).c;
  const inp = db.prepare(`SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE v.status='posted' AND v.period=? AND l.account_code='2221' AND l.direction='debit'`).get(period).c;
  const payable = Number(out) - Number(inp);
  return {
    period, outputTax: Number(out) / 100, inputTax: Number(inp) / 100,
    payable: payable / 100, creditCarryForward: payable < 0 ? -payable / 100 : 0,
    // 取数来源必须交代，否则数字不可审计：科目 2221 的贷方=销项、借方=进项（凭证口径）
    source: 'voucher:account 2221', basis: 'posted vouchers only',
  };
}

/** 生成申报草稿（不提交税局）；filing 存草稿，提交需人工。 */
export function draftFiling(db, { period, actor = 'E003' }) {
  const vat = computeVat(db, { period });
  return withTx(db, () => {
    const id = uid('TAX');
    const amount = vat.payable > 0 ? vat.payable : 0;
    db.prepare('INSERT INTO tax_filing (filing_id,period,code,base_amount,tax_amount,status,filed_at,evidence_sha256,source,detail_json) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, period, 'VAT13', vat.outputTax - vat.inputTax, amount, 'draft', null, null, vat.source, JSON.stringify(vat));
    appendAudit(db, { actor, action: 'tax.draft', objectType: 'TaxFiling', objectId: id, payload: { period, amount } });
    return { filingId: id, period, ...vat, status: 'draft' };
  });
}

export function listFilings(db) {
  for (const d of DDL) db.exec(d);
  return db.prepare('SELECT filing_id,period,code,base_amount,tax_amount,status,filed_at FROM tax_filing ORDER BY period DESC LIMIT 24').all();
}
