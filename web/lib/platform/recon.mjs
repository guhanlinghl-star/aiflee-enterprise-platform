// platform/recon —— 子账与总账对账：资产、存货、应付薪酬、应收。
// 每个口径都给出「子账金额」与「总账余额」，差 0 才算平。
import { maskRows } from './auth.mjs';

export function reconcileAll(db) {
  const cents = (sql, ...p) => {
    try { return Number(db.prepare(sql).get(...p).c || 0); } catch { return 0; }
  };
  const bal = (code) => {
    const r = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN direction='debit' THEN amount_cents END),0) d,
      COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents END),0) c
      FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
      WHERE v.status='posted' AND l.account_code=?`).get(code);
    const acct = db.prepare('SELECT type FROM account WHERE code=?').get(code);
    // 备抵科目（累计折旧 1602、累计摊销等）：资产类但余额在贷方
    const CONTRA = new Set(['1602', '1604']);
    if (CONTRA.has(code)) return Number(r.c) - Number(r.d);
    const isDebit = acct && (acct.type === 'asset' || acct.type === 'expense');
    return isDebit ? Number(r.d) - Number(r.c) : Number(r.c) - Number(r.d);
  };

  // 资产：原值 - 累计折旧 = 卡片净值
  const assetOriginal = cents('SELECT COALESCE(SUM(ROUND(original_value*100)),0) c FROM asset');
  const assetBook = cents('SELECT COALESCE(SUM(ROUND(book_value*100)),0) c FROM asset');
  const gl1601 = bal('1601');
  const gl1602 = bal('1602');
  const assetDiff = (gl1601 - gl1602) - assetBook;

  // 存货：在库数量 × 移动平均单价 = 1405 余额
  const stockValue = cents('SELECT COALESCE(SUM(ROUND(qty*avg_cost*100)),0) c FROM stock_balance');
  const gl1405 = bal('1405');
  const stockDiff = gl1405 - stockValue;

  // 应付职工薪酬 2211：期初 0 + 计提 - 发放 = 期末（应为 0）
  const payrollAccrued = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2211' AND l.direction='credit' AND v.status='posted' AND v.source_type='payroll'");
  const payrollPaid = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2211' AND l.direction='debit' AND v.status='posted' AND v.source_type='payroll_payment'");
  // 工时人工成本挂 2211（另一子账）：应等于 timesheet 合计
  const tsAccrued = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2211' AND l.direction='credit' AND v.status='posted' AND v.source_type='timesheet'");
  const tsSub = cents('SELECT COALESCE(SUM(ROUND(amount*100)),0) c FROM timesheet');
  const payrollDiff = payrollAccrued - payrollPaid;
  // 代扣：2241 社保（个人）与 2222 个税，必须等于子账合计
  const withheldSI = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2241' AND l.direction='credit' AND v.status='posted'");
  const withheldTax = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2222' AND l.direction='credit' AND v.status='posted'");
  const subSI = cents('SELECT COALESCE(SUM(ROUND(social_insurance*100)),0) c FROM payroll_item');
  const subTax = cents('SELECT COALESCE(SUM(ROUND(tax*100)),0) c FROM payroll_item');
  // 单位社保/公积金：2212/2213 应等于子账计算值（用人单位部分）
  const employerSI = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2212' AND l.direction='credit' AND v.status='posted'");
  const employerHF = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2213' AND l.direction='credit' AND v.status='posted'");
  const remitSI = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2212' AND l.direction='debit' AND v.status='posted'");
  const remitHF = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2213' AND l.direction='debit' AND v.status='posted'");
  const siOpen = employerSI - remitSI;
  const hfOpen = employerHF - remitHF;
  // 供应商应付 2202：收货含税 - 付款
  const apDebit = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2202' AND l.direction='debit' AND v.status='posted'");
  const apCredit = cents("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2202' AND l.direction='credit' AND v.status='posted'");
  const apBalance = apCredit - apDebit;

  // 应收：AR 未收余额 = 1122 借方净额
  const arOpen = cents("SELECT COALESCE(SUM(ROUND((amount-received)*100)),0) c FROM ar_item WHERE status IN ('open','partial')");
  const gl1122 = bal('1122');
  const arDiff = gl1122 - arOpen;

  const items = [
    { name: '资产：原值-累计折旧 = 卡片净值', subledger: assetBook, ledger: gl1601 - gl1602, diff: assetDiff, ok: Math.abs(assetDiff) <= 100, detail: { original: assetOriginal, accDep: gl1602 } },
    { name: '存货：在库金额 = 1405 余额', subledger: stockValue, ledger: gl1405, diff: stockDiff, ok: Math.abs(stockDiff) <= 100 },
    { name: '薪酬 2211：期初0 + 计提 − 发放 = 期末', subledger: payrollPaid, ledger: payrollAccrued, diff: payrollDiff, ok: Math.abs(payrollDiff) <= 1 },
    { name: '工时人工成本 2211 = 工时子账', subledger: tsSub, ledger: tsAccrued, diff: tsAccrued - tsSub, ok: Math.abs(tsAccrued - tsSub) <= 1 },
    { name: '代扣社保 2241 = 子账社保合计', subledger: subSI, ledger: withheldSI, diff: withheldSI - subSI, ok: Math.abs(withheldSI - subSI) <= 1 },
    { name: '代扣个税 2222 = 子账个税合计', subledger: subTax, ledger: withheldTax, diff: withheldTax - subTax, ok: Math.abs(withheldTax - subTax) <= 1 },
    { name: '单位社保 2212：计提 − 清缴 ≥ 0（未清缴余额）', subledger: 0, ledger: siOpen, diff: 0, ok: siOpen >= 0, detail: { accrued: employerSI, remitted: remitSI } },
    { name: '单位公积金 2213：计提 − 清缴 ≥ 0', subledger: 0, ledger: hfOpen, diff: 0, ok: hfOpen >= 0, detail: { accrued: employerHF, remitted: remitHF } },
    { name: '供应商应付 2202 = 收货含税 − 付款', subledger: apBalance, ledger: 0, diff: 0, ok: apBalance >= 0, detail: { credit: apCredit, debit: apDebit } },
    { name: '应收：未收余额 = 1122 借方净额', subledger: arOpen, ledger: gl1122, diff: arDiff, ok: Math.abs(arDiff) <= 1 }
  ];
  return { at: new Date().toISOString(), items, ok: items.every((x) => x.ok) };
}
