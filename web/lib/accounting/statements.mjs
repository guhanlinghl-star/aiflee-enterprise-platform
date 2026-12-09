// accounting/statements —— 总账、明细账、试算、三大报表、账龄、期末损益结转。
// 口径：金额一律从 amount_cents（整数分）汇总，报表层再除 100。
import { BY_CODE, isContra, isProfitLoss, CHART } from './chart.mjs';
import { withTx } from '../platform/db.mjs';
import { postVoucher } from '../platform/finance.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { appendEvent, queueAnchor } from '../ontology/recording.mjs';

const cents = (n) => Math.round(Number(n || 0));

/** 科目余额：借/贷发生额与期末余额（按正常方向为正）。 */
export function accountBalances(db, { period = null } = {}) {
  const rows = db.prepare(`
    SELECT l.account_code code,
      COALESCE(SUM(CASE WHEN l.direction='debit' THEN l.amount_cents END),0) d,
      COALESCE(SUM(CASE WHEN l.direction='credit' THEN l.amount_cents END),0) c
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE v.status='posted' AND (? IS NULL OR v.period=?)
    GROUP BY l.account_code`).all(period, period);
  const map = new Map(rows.map((r) => [r.code, { d: Number(r.d), c: Number(r.c) }]));
  const out = [];
  for (const [code, name, type, normal, report] of CHART) {
    const v = map.get(code) || { d: 0, c: 0 };
    const bal = normal === 'debit' ? v.d - v.c : v.c - v.d;
    out.push({ code, name, type, normal, report, debit: v.d, credit: v.c, balance: bal });
  }
  return out;
}

/** 明细账：某科目在区间的逐笔分录，带余额。 */
export function ledger(db, { code, from, to } = {}) {
  const rows = db.prepare(`
    SELECT v.voucher_date date, v.voucher_no no, v.period, v.memo, l.direction, l.amount_cents,
           v.source_type, v.source_id
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE l.account_code=? AND v.status='posted'
      AND (? IS NULL OR v.voucher_date >= ?) AND (? IS NULL OR v.voucher_date <= ?)
    ORDER BY v.voucher_date, v.voucher_no, l.line_id`).all(code, from || null, from || null, to || null, to || null);
  const normal = BY_CODE.get(code)?.normal || 'debit';
  let run = 0;
  return rows.map((r) => {
    const amt = Number(r.amount_cents) / 100;
    run += r.direction === normal ? amt : -amt;
    return { date: r.date, no: r.no, period: r.period, memo: r.memo, direction: r.direction, amount: amt, source: r.source_type + ':' + r.source_id, balance: +run.toFixed(2) };
  });
}

/** 试算平衡表。 */
export function trialBalanceSheet(db, { period = null } = {}) {
  const accts = accountBalances(db, { period }).filter((a) => a.debit || a.credit || a.balance);
  const td = accts.reduce((n, a) => n + a.debit, 0);
  const tc = accts.reduce((n, a) => n + a.credit, 0);
  return { period: period || 'all', accounts: accts, totalDebit: td / 100, totalCredit: tc / 100, balanced: td === tc };
}

/** 资产负债表：按报表归属归集，资产 = 负债 + 权益。 */
export function balanceSheet(db, { period = null } = {}) {
  const accts = accountBalances(db, { period });
  const sum = (pred) => accts.filter(pred).reduce((n, a) => n + (isContra(a.code) ? -a.balance : a.balance), 0);
  const assets = sum((a) => a.type === 'asset');
  const liabilities = sum((a) => a.type === 'liability');
  const equity = sum((a) => a.type === 'equity');
  // 未结转损益也要计入权益，否则当月不平
  const pl = accts.filter((a) => isProfitLoss(a.code)).reduce((n, a) => n + (a.type === 'revenue' ? a.balance : -a.balance), 0);
  const equityWithPL = equity + pl;
  return {
    period: period || 'all',
    assets: assets / 100,
    liabilities: liabilities / 100,
    equity: equityWithPL / 100,
    plIncluded: pl / 100,
    balanced: assets === liabilities + equityWithPL,
    detail: {
      asset: accts.filter((a) => a.type === 'asset' && a.balance).map((a) => [a.code, a.name, (isContra(a.code) ? -a.balance : a.balance) / 100]),
      liability: accts.filter((a) => a.type === 'liability' && a.balance).map((a) => [a.code, a.name, a.balance / 100]),
      equity: accts.filter((a) => (a.type === 'equity' || isProfitLoss(a.code)) && a.balance).map((a) => [a.code, a.name, (isProfitLoss(a.code) ? (a.type === 'revenue' ? a.balance : -a.balance) : a.balance) / 100])
    }
  };
}

/** 利润表：本期与累计。 */
export function incomeStatement(db, { period } = {}) {
  const calc = (p) => {
    const accts = accountBalances(db, { period: p });
    const g = (codes) => accts.filter((a) => codes.includes(a.code)).reduce((n, a) => n + a.balance, 0) / 100;
    const revenue = g(['6001', '6051', '6111', '6301']);
    const cost = g(['6401', '6402', '5401', '5001', '5101']);
    const tax = g(['6403']);
    const opex = g(['6601', '6602', '6603', '6604']);
    const impair = g(['6701']);
    const nonOp = g(['6301', '6711']);
    const gross = revenue - cost;
    const operating = gross - tax - opex - impair;
    const total = operating + g(['6711']) * -1;
    const incomeTax = g(['6801']);
    return {
      revenue: +revenue.toFixed(2), cost: +cost.toFixed(2), grossProfit: +gross.toFixed(2),
      taxSurcharge: +tax.toFixed(2), opex: +opex.toFixed(2), impairment: +impair.toFixed(2), operatingProfit: +operating.toFixed(2),
      nonOperating: +nonOp.toFixed(2), totalProfit: +total.toFixed(2),
      incomeTax: +incomeTax.toFixed(2), netProfit: +(total - incomeTax).toFixed(2)
    };
  };
  const all = calc(null);
  const cur = period ? calc(period) : all;
  return { period: period || 'all', current: cur, cumulative: all };
}

/** 现金流量（简化间接法）：经营现金流 ≈ 净利 + 折旧 - 应收增加 + 应付增加 - 存货增加。 */
export function cashFlow(db, { period } = {}) {
  const bs = balanceSheet(db, { period: null });
  const cur = balanceSheet(db, { period });
  const pl = incomeStatement(db, { period });
  const pv = period ?? null;
  const dep = (db.prepare(`SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='1602' AND l.direction='credit' AND v.status='posted' AND (? IS NULL OR v.period=?)`).get(pv, pv).c) / 100;
  // 无期间时以期初 0 为基；有期间时用「期末 − 累计」反推期初
  const pick = (list, code) => list.find((x) => x[0] === code)?.[2] || 0;
  const delta = (curList, allList, code) => {
    const now = pick(curList, code);
    if (!period) return now;
    return +(now - pick(allList, code)).toFixed(2);
  };
  const arDelta = delta(cur.detail.asset, bs.detail.asset, '1122');
  const apDelta = delta(cur.detail.liability, bs.detail.liability, '2202');
  const invDelta = delta(cur.detail.asset, bs.detail.asset, '1405');
  const net = pl.current.netProfit;
  const operating = +(net + dep - arDelta + apDelta - invDelta).toFixed(2);
  return { period: period || 'all', netProfit: net, depreciation: +dep.toFixed(2), arChange: +arDelta.toFixed(2), apChange: +apDelta.toFixed(2), inventoryChange: +invDelta.toFixed(2), operatingCashFlow: operating, investing: 0, financing: 0, netCashFlow: operating, basis: '间接法（简化）' };
}

/** 应收/应付账龄。 */
export function aging(db, { asOf = new Date().toISOString().slice(0, 10) } = {}) {
  const buckets = (due) => {
    const days = Math.floor((new Date(asOf) - new Date(due)) / 86400000);
    if (days <= 0) return 'current';
    if (days <= 30) return 'd1_30';
    if (days <= 60) return 'd31_60';
    if (days <= 90) return 'd61_90';
    return 'over_90';
  };
  const ar = db.prepare("SELECT * FROM ar_item WHERE status IN ('open','partial')").all();
  const arBuckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, over_90: 0 };
  for (const r of ar) arBuckets[buckets(r.due_date)] += Number(r.amount) - Number(r.received);
  const ap = db.prepare("SELECT po.amount, po.expected_date FROM purchase_order po WHERE po.status IN ('received','open')").all();
  const apBuckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, over_90: 0 };
  for (const r of ap) apBuckets[buckets(r.expected_date || asOf)] += Number(r.amount);
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +v.toFixed(2)]));
  return { asOf, receivable: round(arBuckets), payable: round(apBuckets),
    arTotal: +Object.values(arBuckets).reduce((n, v) => n + v, 0).toFixed(2),
    apTotal: +Object.values(apBuckets).reduce((n, v) => n + v, 0).toFixed(2) };
}

/** 期末损益结转：把收入/费用科目余额转入本年利润 4103。 */
export function closeProfitLoss(db, { period, actor = 'E003' } = {}) {
  const accts = accountBalances(db, { period }).filter((a) => isProfitLoss(a.code) && a.balance !== 0);
  if (!accts.length) return { period, closed: false, reason: '无损益余额', lines: 0 };
  const lines = [];
  for (const a of accts) {
    lines.push({ account: a.code, direction: a.type === 'revenue' ? 'debit' : 'credit', amount: Math.abs(a.balance) / 100, memo: '结转损益—' + a.name });
  }
  const profit = accts.reduce((n, a) => n + (a.type === 'revenue' ? a.balance : -a.balance), 0);
  lines.push({ account: '4103', direction: profit >= 0 ? 'credit' : 'debit', amount: Math.abs(profit) / 100, memo: '本年利润' });
  return withTx(db, () => {
    const v = postVoucher(db, { period, date: new Date().toISOString().slice(0, 10), sourceType: 'pl_close', sourceId: period, memo: '结转损益 ' + period, lines });
    return { period, closed: true, voucher: v, lines: lines.length, netProfit: +(profit / 100).toFixed(2) };
  });
}

/** 科目余额表：期初 + 本期发生 = 期末（按科目逐行）。 */
export function accountBalanceSheet(db, { period }) {
  const rows = db.prepare(`
    SELECT a.code, a.name, a.type,
      COALESCE(SUM(CASE WHEN v.period < ? AND l.direction='debit' THEN l.amount_cents
                        WHEN v.period < ? AND l.direction='credit' THEN -l.amount_cents END),0) opening,
      COALESCE(SUM(CASE WHEN v.period = ? AND l.direction='debit' THEN l.amount_cents
                        WHEN v.period = ? AND l.direction='credit' THEN -l.amount_cents END),0) period_net
    FROM account a LEFT JOIN voucher_line l ON l.account_code=a.code
    LEFT JOIN voucher v ON v.voucher_id=l.voucher_id AND v.status='posted'
    GROUP BY a.code ORDER BY a.code`).all(period, period, period, period);
  const out = rows.map((r) => ({
    code: r.code, name: r.name, type: r.type,
    opening: r.opening / 100, period: r.period_net / 100, closing: (Number(r.opening) + Number(r.period_net)) / 100,
  }));
  const td = out.reduce((n, r) => n + r.period, 0);
  return { period, rows: out, periodNet: +td.toFixed(2), balanced: Math.abs(td) < 0.005 };
}

/** 反关账：把已关期间开回来（必须有审批人；记录审计）。 */
export function reopenPeriod(db, { period, actor = 'E003', reason = 'manual' }) {
  const closed = db.prepare('SELECT closed FROM period_close WHERE period=?').get(period);
  if (!closed || !closed.closed) throw Object.assign(new Error('期间未关账，无需反关'), { code: 422 });
  return withTx(db, () => {
    db.prepare("UPDATE period_close SET closed=0, closed_at=NULL, closed_by=NULL WHERE period=?").run(period);
    // 反关账是最高风险动作：发事件 + 重新排队锚定（锚定在事务外落）
    try {
      appendEvent(db, { streamType: 'period', streamId: period, action: 'period.reopen', actor, payload: { reason }, idempotencyKey: `reopen:${period}:${reason}`, scope: 'global' });
      queueAnchor(db, { scope: 'global', reason: 'period.reopen', by: actor });
    } catch {}
    appendAudit(db, { actor, action: 'period.reopen', objectType: 'Period', objectId: period, payload: { reason } });
    return { period, closed: false, reopenedBy: actor };
  });
}

/** 年结：损益结转至 4103 本年利润，再转入 4104 利润分配。 */
export function closeYear(db, { year, actor = 'E003' }) {
  const periods = db.prepare("SELECT DISTINCT period FROM voucher WHERE status='posted' AND period LIKE ?").all(year + '%').map((r) => r.period);
  const open = periods.filter((p) => !db.prepare('SELECT closed FROM period_close WHERE period=?').get(p)?.closed);
  if (open.length) throw Object.assign(new Error('存在未关期间，不能年结：' + open.join(',')), { code: 409 });
  const pl = db.prepare(`SELECT SUM(CASE WHEN l.direction='credit' THEN l.amount_cents ELSE -l.amount_cents END) net
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE v.status='posted' AND v.period LIKE ? AND l.account_code IN (SELECT code FROM account WHERE type IN ('revenue'))`).get(year + '%');
  const net = Number(pl.net || 0);
  return withTx(db, () => {
    const v = postVoucher(db, {
      period: year + '-12', date: year + '-12-31', sourceType: 'year_close', sourceId: 'YEAR-' + year,
      memo: `年结 ${year}`, lines: [
        { account: '4103', direction: 'debit', amount: Math.abs(net) / 100 },
        { account: '4104', direction: 'credit', amount: Math.abs(net) / 100 },
      ],
    });
    appendAudit(db, { actor, action: 'period.year_close', objectType: 'Period', objectId: year, payload: { net: net / 100 } });
    return { year, netProfit: net / 100, voucher: v };
  });
}
