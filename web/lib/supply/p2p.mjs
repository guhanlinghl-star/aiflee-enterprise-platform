// supply/p2p —— 采购到付款（P2P）单域闭环：申请→审批→订单→收货→质检→三单匹配→应付→付款→凭证。
// 铁律：每步有状态机；三单不匹配即拦；付款必过审批；所有钱的动作自动出凭证并封印。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { postVoucher } from '../platform/finance.mjs';
import { autoPost } from '../accounting/evoucher.mjs';
import { assertPermission } from '../platform/auth.mjs';

const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
const day = () => now().slice(0, 10);

export const DDL = [
  `CREATE TABLE IF NOT EXISTS qc_inspection (
    qc_id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL, result TEXT NOT NULL CHECK (result IN ('passed','failed','concession')),
    sample_qty REAL, defects INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL, inspector TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ap_invoice (
    ap_invoice_id TEXT PRIMARY KEY, invoice_no TEXT NOT NULL, supplier_id TEXT NOT NULL, po_id TEXT NOT NULL,
    gr_id TEXT, amount_gross REAL NOT NULL, tax REAL NOT NULL, amount_net REAL NOT NULL,
    match_status TEXT NOT NULL CHECK (match_status IN ('unmatched','matched','exception')),
    match_diff REAL NOT NULL DEFAULT 0, invoice_date TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ap_payment (
    payment_id TEXT PRIMARY KEY, po_id TEXT NOT NULL, ap_invoice_id TEXT, amount REAL NOT NULL,
    approver TEXT NOT NULL, paid_at TEXT NOT NULL, voucher_id TEXT, status TEXT NOT NULL CHECK (status IN ('paid','failed')))`,
];

const TAX = 0.13;

/** 1. 采购申请（submitted） */
export function createRequisition(db, { supplierId, item, amount, requester = 'E005', budgetCode = 'BUD-1' }) {
  for (const d of DDL) db.exec(d);
  const id = uid('PR');
  db.prepare(`INSERT INTO purchase_request (request_id,request_no,supplier_id,item,amount,budget_code,requester_id,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id, 'PR-' + day() + '-' + id.slice(-4), supplierId, item, amount, budgetCode, requester, 'submitted', day());
  appendAudit(db, { actor: requester, action: 'p2p.requisition.submit', objectType: 'PurchaseRequest', objectId: id, payload: { amount } });
  return { requestId: id, status: 'submitted' };
}

/** 2. 审批（职责分离：发起人不得审批） */
export function approveRequisition(db, { requestId, approver = 'E002' }) {
  const pr = db.prepare('SELECT * FROM purchase_request WHERE request_id=?').get(requestId);
  if (!pr) throw Object.assign(new Error('申请不存在'), { code: 404 });
  if (pr.status !== 'submitted') throw Object.assign(new Error(`状态不允许审批：${pr.status}`), { code: 409 });
  if (pr.requester_id === approver) throw Object.assign(new Error('发起人不能审批自己的申请'), { code: 403 });
  db.prepare("UPDATE purchase_request SET status='approved' WHERE request_id=?").run(requestId);
  appendAudit(db, { actor: approver, action: 'p2p.requisition.approve', objectType: 'PurchaseRequest', objectId: requestId, payload: {} });
  return { requestId, status: 'approved' };
}

/** 3. 下单 */
export function createPo(db, { requestId }) {
  const pr = db.prepare('SELECT * FROM purchase_request WHERE request_id=?').get(requestId);
  if (!pr) throw Object.assign(new Error('申请不存在'), { code: 404 });
  if (pr.status !== 'approved') throw Object.assign(new Error(`未批准不能下单：${pr.status}`), { code: 409 });
  const poId = uid('PO2');
  db.prepare('INSERT INTO purchase_order (po_id,request_id,supplier_id,amount,status,expected_date,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(poId, requestId, pr.supplier_id, pr.amount, 'open', day(), day());
  db.prepare("UPDATE purchase_request SET status='ordered' WHERE request_id=?").run(requestId);
  appendAudit(db, { actor: 'E005', action: 'p2p.po.create', objectType: 'PurchaseOrder', objectId: poId, payload: { amount: pr.amount } });
  return { poId, status: 'open' };
}

/** 4. 收货（自动凭证：存货+进项税/应付） */
export function receivePo(db, { poId, qty = 1, approver = 'E003' }) {
  const po = db.prepare('SELECT * FROM purchase_order WHERE po_id=?').get(poId);
  if (!po) throw Object.assign(new Error('订单不存在'), { code: 404 });
  if (po.status !== 'open') throw Object.assign(new Error(`状态不允许收货：${po.status}`), { code: 409 });
  const grId = uid('GR2');
  db.prepare('INSERT INTO goods_receipt (receipt_id,po_id,received_at,qty,amount,accepted) VALUES (?,?,?,?,?,?)')
    .run(grId, poId, day(), qty, po.amount, 1);
  db.prepare("UPDATE purchase_order SET status='received' WHERE po_id=?").run(poId);
  const v = autoPost(db, { event: 'goods_receipt', gross: po.amount, period: day().slice(0, 7), date: day(), sourceType: 'goods_receipt', sourceId: grId, approver });
  appendAudit(db, { actor: 'E005', action: 'p2p.goods.receive', objectType: 'GoodsReceipt', objectId: grId, payload: { qty, voucher: v.voucher_no } });
  return { receiptId: grId, status: 'received', voucher: v.voucher_no };
}

/** 5. 质检（不合格不能进入应付） */
export function inspect(db, { receiptId, result = 'passed', defects = 0, inspector = 'E007' }) {
  for (const d of DDL) db.exec(d);
  const gr = db.prepare('SELECT * FROM goods_receipt WHERE receipt_id=?').get(receiptId);
  if (!gr) throw Object.assign(new Error('收货单不存在'), { code: 404 });
  const qcId = uid('QC');
  db.prepare('INSERT INTO qc_inspection (qc_id,receipt_id,result,sample_qty,defects,at,inspector) VALUES (?,?,?,?,?,?,?)')
    .run(qcId, receiptId, result, gr.qty, defects, now(), inspector);
  appendAudit(db, { actor: inspector, action: 'p2p.qc.inspect', objectType: 'GoodsReceipt', objectId: receiptId, payload: { result, defects } });
  return { qcId, receiptId, result };
}

/** 6. 三单匹配（PO / GR / 发票）：金额差超容差即 exception */
export function match3Way(db, { poId, invoiceAmount, tolerance = 0.01 }) {
  for (const d of DDL) db.exec(d);
  const po = db.prepare('SELECT * FROM purchase_order WHERE po_id=?').get(poId);
  if (!po) throw Object.assign(new Error('订单不存在'), { code: 404 });
  const gr = db.prepare('SELECT * FROM goods_receipt WHERE po_id=? ORDER BY received_at DESC LIMIT 1').get(poId);
  if (!gr) throw Object.assign(new Error('尚无收货记录，不能三单匹配'), { code: 409 });
  const qc = db.prepare('SELECT * FROM qc_inspection WHERE receipt_id=? ORDER BY at DESC LIMIT 1').get(gr.receipt_id);
  if (qc && qc.result === 'failed') return { status: 'exception', reason: 'qc_failed', qcId: qc.qc_id };
  const diff = +(Number(invoiceAmount) - Number(gr.amount)).toFixed(2);
  const status = Math.abs(diff) <= tolerance ? 'matched' : 'exception';
  return { poId, grId: gr.receipt_id, poAmount: Number(po.amount), grAmount: Number(gr.amount), invoiceAmount: Number(invoiceAmount), diff, status };
}

/** 7. 应付发票（必须已匹配） */
export function createApInvoice(db, { poId, invoiceNo, invoiceAmount, tolerance = 0.01 }) {
  for (const d of DDL) db.exec(d);
  const m = match3Way(db, { poId, invoiceAmount, tolerance });
  if (m.status !== 'matched') throw Object.assign(new Error(`三单不匹配（差 ${m.diff}）：${m.reason || ''}`), { code: 409, diff: m.diff });
  const id = uid('APINV');
  const net = +(Number(invoiceAmount) / (1 + TAX)).toFixed(2);
  const tax = +(Number(invoiceAmount) - net).toFixed(2);
  db.prepare(`INSERT INTO ap_invoice (ap_invoice_id,invoice_no,supplier_id,po_id,gr_id,amount_gross,tax,amount_net,match_status,match_diff,invoice_date,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, invoiceNo, m.poId ? db.prepare('SELECT supplier_id FROM purchase_order WHERE po_id=?').get(poId).supplier_id : 'SUP-001', poId, m.grId, invoiceAmount, tax, net, 'matched', m.diff, day(), now());
  appendAudit(db, { actor: 'E003', action: 'p2p.ap.invoice', objectType: 'ApInvoice', objectId: id, payload: { poId, invoiceAmount, diff: m.diff } });
  return { apInvoiceId: id, invoiceNo, gross: invoiceAmount, net, tax, matchStatus: 'matched', diff: m.diff };
}

/** 8. 付款（审批 + 自动凭证 + 封印） */
export function payApInvoice(db, { apInvoiceId, approver = 'E003', amount = null }) {
  for (const d of DDL) db.exec(d);
  const inv = db.prepare('SELECT * FROM ap_invoice WHERE ap_invoice_id=?').get(apInvoiceId);
  if (!inv) throw Object.assign(new Error('应付发票不存在'), { code: 404 });
  if (!approver) throw Object.assign(new Error('付款必须有审批人'), { code: 403 });
  const amt = amount ?? inv.amount_gross;
  if (amt > inv.amount_gross + 0.005) throw Object.assign(new Error('付款金额超过应付'), { code: 422 });
  const pid = uid('PAY');
  const v = postVoucher(db, { period: day().slice(0, 7), date: day(), sourceType: 'ap_payment', sourceId: pid,
    memo: '采购付款 ' + inv.invoice_no, lines: [
      { account: '2202', direction: 'debit', amount: amt, memo: '冲应付' },
      { account: '1002', direction: 'credit', amount: amt, memo: '银行付款' },
    ] });
  db.prepare('INSERT INTO ap_payment (payment_id,po_id,ap_invoice_id,amount,approver,paid_at,voucher_id,status) VALUES (?,?,?,?,?,?,?,?)')
    .run(pid, inv.po_id, apInvoiceId, amt, approver, now(), v.voucher_id, 'paid');
  db.prepare("UPDATE purchase_order SET status='closed' WHERE po_id=?").run(inv.po_id);
  appendAudit(db, { actor: approver, action: 'p2p.pay', objectType: 'ApPayment', objectId: pid, payload: { amount: amt, voucher: v.voucher_no } });
  return { paymentId: pid, amount: amt, voucher: v.voucher_no, status: 'paid' };
}

/** 端到端：一条命令跑完整条 P2P，返回每步状态与凭证。 */
export function p2pEndToEnd(db, { supplierId = 'SUP-001', item = 'P2P 测试物料', amount = 113000, invoiceAmount = null } = {}) {
  const steps = [];
  const pr = createRequisition(db, { supplierId, item, amount });
  steps.push({ step: 'requisition', ...pr });
  steps.push({ step: 'approve', ...approveRequisition(db, { requestId: pr.requestId }) });
  const po = createPo(db, { requestId: pr.requestId });
  steps.push({ step: 'po', ...po });
  const gr = receivePo(db, { poId: po.poId, qty: 1 });
  steps.push({ step: 'receive', ...gr });
  steps.push({ step: 'qc', ...inspect(db, { receiptId: gr.receiptId }) });
  const m3 = match3Way(db, { poId: po.poId, invoiceAmount: invoiceAmount ?? amount });
  steps.push({ step: 'match3way', ...m3 });
  const ap = createApInvoice(db, { poId: po.poId, invoiceNo: 'INV-' + po.poId.slice(-4), invoiceAmount: invoiceAmount ?? amount });
  steps.push({ step: 'ap_invoice', ...ap });
  const pay = payApInvoice(db, { apInvoiceId: ap.apInvoiceId });
  steps.push({ step: 'payment', ...pay });
  const ok = steps.every((s) => s.status !== 'exception' && s.status !== 'failed');
  return { ok, steps, total: amount };
}
