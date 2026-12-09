// platform/finance —— 复式记账最小闭环：凭证、应收、收款、核销、试算平衡。
// 所有凭证必须借贷相等；同一业务单据重复过账会被幂等键拦住。
import crypto from 'node:crypto';
import { withTx } from './db.mjs';
import { appendAudit } from './audit.mjs';
import { assertNotFrozen } from './freeze.mjs';
import { appendEvent } from '../ontology/recording.mjs';
const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
const TAX = 0.13;

function nextNo(db, prefix, period, { legalEntity = 'LE-001', book = 'BOOK-A' } = {}) {
  // 编号按 (法人, 账套, 期间) 分段：多法人上线不会撞号
  const r = db.prepare('SELECT COUNT(*) c FROM voucher WHERE period = ? AND legal_entity_id = ? AND book_id = ?').get(period, legalEntity, book).c;
  return `${legalEntity}-${book}-${prefix}-${period}-${String(r + 1).padStart(4, '0')}`;
}

/** 过账：借贷必须相等，否则抛错；返回 voucher_id。 */
const toCents = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error('金额非法：' + v);
  const c = Math.round(n * 100);
  if (Math.abs(c - n * 100) > 1e-6 * Math.max(1, Math.abs(n * 100))) throw new Error('金额超过分精度：' + v);
  return c;
};

export function postVoucher(db, { period, date, sourceType, sourceId, memo, lines, legalEntity = 'LE-001', book = 'BOOK-A', currency = 'CNY', fxRate = 1 }) {
  assertNotFrozen(db, 'voucher.post');
  const l = lines.filter((x) => Number(x.amount) > 0);
  const debitC = l.filter((x) => x.direction === 'debit').reduce((n, x) => n + toCents(x.amount), 0);
  const creditC = l.filter((x) => x.direction === 'credit').reduce((n, x) => n + toCents(x.amount), 0);
  if (debitC !== creditC) throw new Error(`凭证不平：借 ${(debitC / 100).toFixed(2)} 贷 ${(creditC / 100).toFixed(2)}`);
  if (!l.length) throw new Error('凭证无分录');

  const dup = db.prepare("SELECT voucher_id, voucher_no FROM voucher WHERE source_type=? AND source_id=? AND status='posted'").get(sourceType, sourceId);
  if (dup) return { voucher_id: dup.voucher_id, voucher_no: dup.voucher_no, duplicated: true };

  const vid = uid('V');
  const vno = nextNo(db, '记', period, { legalEntity, book });
  withTx(db, () => {
    db.prepare('INSERT INTO voucher (voucher_id,voucher_no,period,voucher_date,source_type,source_id,memo,status,created_at,legal_entity_id,book_id,currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(vid, vno, period, date, sourceType, sourceId, memo || '', 'posted', now(), legalEntity, book, currency);
    // 双币：amount_cents 为原币分值，amount_local_cents 为本位币（默认 1:1）
    const li = db.prepare('INSERT INTO voucher_line (line_id,voucher_id,account_code,direction,amount,amount_cents,memo,fx_rate,amount_local_cents) VALUES (?,?,?,?,?,?,?,?,?)');
    // 图与账本同事务：每写一条分录就补两条边，保证"记账即有图"
    const edge = db.prepare('INSERT OR IGNORE INTO edge (src_type,src_id,rel,dst_type,dst_id,valid_from,created_by) VALUES (?,?,?,?,?,?,?)');
    for (const x of l) {
      const lineId = uid('L');
      const c = toCents(x.amount);
      li.run(lineId, vid, x.account, x.direction, Number(x.amount), c, x.memo || '', fxRate, Math.round(c * fxRate));
      edge.run('VoucherLine', lineId, 'belongs_to', 'Voucher', vid, now(), 'finance');
      edge.run('VoucherLine', lineId, 'accounted_to', 'Account', x.account, now(), 'finance');
    }
  });
  // 事件溯源：过账即事件（幂等键 = 来源类型:来源ID，同笔重放不新增）
  try {
    appendEvent(db, {
      streamType: 'voucher', streamId: vid, action: 'voucher.post', actor: sourceType,
      payload: { voucher_no: vno, period, debit_cents: debitC, credit_cents: creditC, source_type: sourceType, source_id: sourceId },
      idempotencyKey: `${sourceType}:${sourceId}`, scope: legalEntity,
    });
  } catch (e) { /* 事件表未初始化时不阻断记账，但健康检查会报 */ }
  appendAudit(db, {
    actor: sourceType, action: 'voucher.post', objectType: 'Voucher', objectId: vid,
    payload: { voucher_no: vno, period, debit_cents: debitC, credit_cents: creditC, source_type: sourceType, source_id: sourceId }
  });
  return { voucher_id: vid, voucher_no: vno, duplicated: false };
}

/** 试算平衡：每个科目借/贷合计，并检查总借=总贷。 */
export function trialBalance(db, period) {
  const rows = db.prepare(`
    SELECT a.code, a.name, a.type,
      COALESCE(SUM(CASE WHEN l.direction='debit'  THEN l.amount_cents END),0) AS debit_cents,
      COALESCE(SUM(CASE WHEN l.direction='credit' THEN l.amount_cents END),0) AS credit_cents
    FROM account a LEFT JOIN voucher_line l ON l.account_code=a.code
    LEFT JOIN voucher v ON v.voucher_id=l.voucher_id AND v.status='posted' AND (? IS NULL OR v.period=?)
    GROUP BY a.code ORDER BY a.code`).all(period ?? null, period ?? null);
  const norm = rows.map((r) => {
    const d = Number(r.debit_cents), c = Number(r.credit_cents);
    const bal = r.type === 'asset' || r.type === 'expense' ? d - c : c - d;
    return { code: r.code, name: r.name, type: r.type, debit_cents: d, credit_cents: c, debit: d / 100, credit: c / 100, balance: bal / 100 };
  });
  const totalDebitC = norm.reduce((n, r) => n + r.debit_cents, 0);
  const totalCreditC = norm.reduce((n, r) => n + r.credit_cents, 0);
  return {
    period: period ?? 'all', accounts: norm,
    totalDebit: totalDebitC / 100, totalCredit: totalCreditC / 100,
    totalDebitCents: totalDebitC, totalCreditCents: totalCreditC,
    balanced: totalDebitC === totalCreditC
  };
}

/** 采购收货 → 借 库存商品(不含税) + 借 进项税 / 贷 应付账款(含税)；并同步存货子账。 */
export function postGoodsReceipt(db, receipt, { item, warehouse = 'WH1' } = {}) {
  const gross = Number(receipt.amount);
  const net = +(gross / 1.13).toFixed(2);
  const tax = +(gross - net).toFixed(2);
  const v = postVoucher(db, {
    period: receipt.received_at.slice(0, 7), date: receipt.received_at,
    sourceType: 'goods_receipt', sourceId: receipt.receipt_id,
    memo: `采购收货 ${receipt.receipt_id}（含税 ${gross}）`,
    lines: [
      { account: '1405', direction: 'debit', amount: net, memo: '入库（不含税）' },
      { account: '2221', direction: 'debit', amount: tax, memo: '进项税额' },
      { account: '2202', direction: 'credit', amount: gross, memo: '应付（含税）' }
    ]
  });
  // 存货子账：与总账 1405 保持同源
  if (item) {
    const qty = Number(receipt.qty) || 1;
    const unitCost = +(net / qty).toFixed(6);
    const cur = db.prepare('SELECT qty,avg_cost FROM stock_balance WHERE item=? AND warehouse=?').get(item, warehouse);
    const nq = (cur ? Number(cur.qty) : 0) + qty;
    const na = cur && cur.qty > 0 ? (Number(cur.qty) * Number(cur.avg_cost) + net) / nq : unitCost;
    db.prepare('INSERT OR REPLACE INTO stock_balance (item,warehouse,qty,avg_cost,updated_at) VALUES (?,?,?,?,?)')
      .run(item, warehouse, nq, +na.toFixed(6), new Date().toISOString());
    db.prepare('INSERT INTO inventory_txn (txn_id,item,warehouse,direction,qty,unit_cost,source_type,source_id,at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run('TXN-' + receipt.receipt_id, item, warehouse, 'in', qty, unitCost, 'goods_receipt', receipt.receipt_id, new Date().toISOString());
  }
  return v;
}

/** 供应商付款 → 借 应付 / 贷 银行 */
export function postSupplierPayment(db, { po_id, amount, date }) {
  return postVoucher(db, {
    period: date.slice(0, 7), date, sourceType: 'supplier_payment', sourceId: po_id,
    memo: `付款 ${po_id}`,
    lines: [
      { account: '2202', direction: 'debit', amount, memo: '冲应付' },
      { account: '1002', direction: 'credit', amount, memo: '银行付款' }
    ]
  });
}

/** 销售开票 → 借 应收 / 贷 收入 + 销项税；同时生成发票与应收项 */
export function postSalesInvoice(db, order) {
  const gross = Number(order.amount);
  const net = +(gross / (1 + TAX)).toFixed(2);
  const tax = +(gross - net).toFixed(2);
  const invId = 'INV-' + order.order_id;
  const arId = 'AR-' + order.order_id;
  const date = order.order_time;
  const r = postVoucher(db, {
    period: date.slice(0, 7), date, sourceType: 'sales_invoice', sourceId: order.order_id,
    memo: `开票 ${order.order_no}`,
    lines: [
      { account: '1122', direction: 'debit', amount: gross, memo: '应收' },
      { account: '6001', direction: 'credit', amount: net, memo: '收入' },
      { account: '2221', direction: 'credit', amount: tax, memo: '销项税' }
    ]
  });
  db.prepare('INSERT OR IGNORE INTO invoice (invoice_id,invoice_no,buyer_name,invoice_date,amount_incl_tax,invoice_status,source_type,source_id) VALUES (?,?,?,?,?,?,?,?)')
    .run(invId, 'INV-2026-' + order.order_id.slice(-4), order.customer, date, gross, 'issued', 'sales_order', order.order_id);
  db.prepare('INSERT OR IGNORE INTO ar_item (ar_item_id,invoice_id,customer,amount,received,due_date,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(arId, invId, order.customer, gross, 0, date, 'open', now());
  return { ...r, invoice_id: invId, ar_item_id: arId, net, tax };
}

/** 收款并核销 → 借 银行 / 贷 应收 */
export function postReceiptAndAllocate(db, { customer, amount, date }) {
  const rid = uid('RCPT');
  const r = postVoucher(db, {
    period: date.slice(0, 7), date, sourceType: 'receipt', sourceId: rid,
    memo: `收款 ${customer}`,
    lines: [
      { account: '1002', direction: 'debit', amount, memo: '银行收款' },
      { account: '1122', direction: 'credit', amount, memo: '冲应收' }
    ]
  });
  db.prepare('INSERT INTO receipt (receipt_id,customer,amount,received_at,method) VALUES (?,?,?,?,?)')
    .run(rid, customer, amount, date, 'bank');
  // 按时间顺序核销该客户的未结应收
  let left = Number(amount);
  const items = db.prepare("SELECT * FROM ar_item WHERE customer=? AND status IN ('open','partial') ORDER BY due_date").all(customer);
  const allocations = [];
  for (const it of items) {
    if (left <= 0.005) break;
    const open = Number(it.amount) - Number(it.received);
    const use = Math.min(open, left);
    if (use <= 0.005) continue;
    db.prepare('INSERT INTO allocation (allocation_id,receipt_id,ar_item_id,amount,created_at) VALUES (?,?,?,?,?)')
      .run(uid('AL'), rid, it.ar_item_id, +use.toFixed(2), now());
    const newReceived = +(Number(it.received) + use).toFixed(2);
    const status = newReceived >= Number(it.amount) - 0.005 ? 'settled' : 'partial';
    db.prepare('UPDATE ar_item SET received=?, status=? WHERE ar_item_id=?').run(newReceived, status, it.ar_item_id);
    allocations.push({ ar_item_id: it.ar_item_id, amount: +use.toFixed(2) });
    left = +(left - use).toFixed(2);
  }
  return { ...r, receipt_id: rid, allocations, unallocated: +left.toFixed(2) };
}

/** 期初建账：借 银行存款 / 贷 实收资本（一次，幂等）。避免银行余额为负。 */
export function postOpeningBalance(db, amount = 5000000) {
  return postVoucher(db, {
    period: '2026-01', date: '2026-01-01', sourceType: 'opening_balance', sourceId: 'OPENING-2026',
    memo: '期初建账：实收资本',
    lines: [
      { account: '1002', direction: 'debit', amount, memo: '银行存款' },
      { account: '4001', direction: 'credit', amount, memo: '实收资本' }
    ]
  });
}

/** 资产购置入账：借 固定资产 / 贷 应付账款（一次，幂等）。 */
export function postAssetAcquisition(db) {
  const assets = db.prepare("SELECT * FROM asset").all();
  let posted = 0;
  for (const a of assets) {
    const amount = Number(a.original_value);
    if (!amount) continue;
    const r = postVoucher(db, {
      period: String(a.acquired_at || '2026-01-01').slice(0, 7),
      date: a.acquired_at || '2026-01-01',
      sourceType: 'asset_acquisition', sourceId: a.asset_id,
      memo: `购置 ${a.asset_id}`,
      // 一般纳税人：固定资产进项税可抵扣，拆出 2221
      lines: (() => {
        const net = +(amount / 1.13).toFixed(2);
        const tax = +(amount - net).toFixed(2);
        return [
          { account: '1601', direction: 'debit', amount: net, memo: '固定资产原值（不含税）' },
          { account: '2221', direction: 'debit', amount: tax, memo: '进项税额' },
          { account: '2202', direction: 'credit', amount, memo: '应付设备款（含税）' }
        ];
      })()
    });
    if (!r.duplicated) posted++;
  }
  return { assets: assets.length, posted };
}

/** 一键把合成业务过账成完整账套。 */
export function bootstrapLedger(db) {
  const out = { receipts: [], invoices: [], payments: [], errors: [] };
  const goods = db.prepare(`SELECT g.*, COALESCE(pr.item, '物料-' || g.po_id) AS item
    FROM goods_receipt g LEFT JOIN purchase_order po ON po.po_id=g.po_id
    LEFT JOIN purchase_request pr ON pr.request_id=po.request_id WHERE g.accepted=1`).all();
  for (const g of goods) {
    try { postGoodsReceipt(db, g, { item: g.item }); } catch (e) { out.errors.push(['goods', g.receipt_id, e.message]); }
  }
  const orders = db.prepare("SELECT * FROM sales_order WHERE status IN ('invoiced','paid')").all();
  for (const o of orders) {
    try { out.invoices.push(postSalesInvoice(db, o)); } catch (e) { out.errors.push(['invoice', o.order_id, e.message]); }
  }
  // 收款：已付订单全额收、已开票订单收 60%
  for (const o of db.prepare("SELECT * FROM sales_order WHERE status IN ('invoiced','paid')").all()) {
    const amount = o.status === 'paid' ? Number(o.amount) : +(Number(o.amount) * 0.6).toFixed(2);
    try { out.receipts.push(postReceiptAndAllocate(db, { customer: o.customer, amount, date: o.order_time })); }
    catch (e) { out.errors.push(['receipt', o.order_id, e.message]); }
  }
  // 期初建账（先有资本，才有可支付的钱）
  postOpeningBalance(db);
  // 资产购置入账（否则 1601/1602 对不上卡片净值）
  postAssetAcquisition(db);
  // 供应商付款：已收货的订单付 70%
  for (const p of db.prepare("SELECT * FROM purchase_order WHERE status='received'").all()) {
    try { out.payments.push(postSupplierPayment(db, { po_id: p.po_id, amount: +(Number(p.amount) * 0.7).toFixed(2), date: p.created_at })); }
    catch (e) { out.errors.push(['payment', p.po_id, e.message]); }
  }
  return out;
}
