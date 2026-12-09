// platform/service —— 业务闭环用例：采购、销售、招聘、财务；每一步都写 action_run + 审计链。
import crypto from 'node:crypto';
import { postGoodsReceipt, postSalesInvoice, postReceiptAndAllocate, postSupplierPayment, trialBalance } from './finance.mjs';
import { appendAudit } from './audit.mjs';
import { assertPermission, assertSeparation, maskRows } from './auth.mjs';
import { withTx } from './db.mjs';

const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
const reqHash = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');

/** 统一动作记录：幂等 + 状态 + 审计。 */
function act(db, { action, objectType, objectId, actor, role, state, input, output, idempotencyKey }) {
  const dup = db.prepare('SELECT * FROM action_run WHERE actor=? AND action=? AND idempotency_key=?').get(actor, action, idempotencyKey);
  if (dup) return { ...dup, duplicated: true };
  const id = uid('ACT');
  db.prepare(`INSERT INTO action_run (id,action,object_type,object_id,actor,role,state,status,request_hash,input_json,output_json,idempotency_key,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, action, objectType, objectId, actor, role, state, 'succeeded', reqHash(input), JSON.stringify(input), JSON.stringify(output || null), idempotencyKey, now());
  const rec = appendAudit(db, { actor, action, objectType, objectId, payload: { state, input } });
  return { id, action, object_type: objectType, object_id: objectId, actor, role, state, status: 'succeeded', audit_hash: rec.hash, duplicated: false };
}

// ---------------- 采购闭环 ----------------
export function procureApprove(db, { requestId, actor, role, idempotencyKey }) {
  assertPermission(role, 'workflow.approve');
  const pr = db.prepare('SELECT * FROM purchase_request WHERE request_id=?').get(requestId);
  if (!pr) throw Object.assign(new Error('采购申请不存在'), { code: 404 });
  if (pr.status !== 'submitted') throw Object.assign(new Error(`状态不允许审批：${pr.status}`), { code: 409 });
  // 职责分离：发起人与审批人必须是不同的人
  assertSeparation({ actor: pr.requester_id, approver: actor, action: 'procure.approve' });
  return withTx(db, () => {
    db.prepare("UPDATE purchase_request SET status='approved' WHERE request_id=?").run(requestId);
    return act(db, { action: 'procure.approve', objectType: 'PurchaseRequest', objectId: requestId, actor, role, state: 'approved', input: { requestId }, idempotencyKey });
  });
}

export function procureCreatePO(db, { requestId, actor, role, idempotencyKey }) {
  assertPermission(role, 'procurement.write');
  const pr = db.prepare('SELECT * FROM purchase_request WHERE request_id=?').get(requestId);
  if (!pr) throw Object.assign(new Error('采购申请不存在'), { code: 404 });
  if (pr.status !== 'approved') throw Object.assign(new Error(`未批准的申请不能下单：${pr.status}`), { code: 409 });
  const poId = 'PO-' + requestId;
  return withTx(db, () => {
    db.prepare('INSERT OR IGNORE INTO purchase_order (po_id,request_id,supplier_id,amount,status,expected_date,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(poId, requestId, pr.supplier_id, pr.amount, 'open', now().slice(0, 10), now());
    db.prepare("UPDATE purchase_request SET status='ordered' WHERE request_id=?").run(requestId);
    const a = act(db, { action: 'procure.createPO', objectType: 'PurchaseOrder', objectId: poId, actor, role, state: 'open', input: { requestId }, idempotencyKey });
    return { ...a, po_id: poId };
  });
}

export function procureReceive(db, { poId, qty = 1, actor, role, idempotencyKey }) {
  assertPermission(role, 'procurement.write');
  const po = db.prepare('SELECT * FROM purchase_order WHERE po_id=?').get(poId);
  if (!po) throw Object.assign(new Error('采购订单不存在'), { code: 404 });
  if (po.status !== 'open') throw Object.assign(new Error(`订单状态不允许收货：${po.status}`), { code: 409 });
  const receiptId = 'GR-' + poId;
  const date = now().slice(0, 10);
  return withTx(db, () => {
    db.prepare('INSERT OR IGNORE INTO goods_receipt (receipt_id,po_id,received_at,qty,amount,accepted) VALUES (?,?,?,?,?,?)')
      .run(receiptId, poId, date, qty, po.amount, 1);
    db.prepare("UPDATE purchase_order SET status='received' WHERE po_id=?").run(poId);
    const v = postGoodsReceipt(db, { receipt_id: receiptId, received_at: date, amount: Number(po.amount) });
    const a = act(db, { action: 'procure.receive', objectType: 'GoodsReceipt', objectId: receiptId, actor, role, state: 'received', input: { poId, qty }, idempotencyKey });
    return { ...a, receipt_id: receiptId, voucher: v };
  });
}

export function procurePay(db, { poId, actor, role, idempotencyKey, ratio = 1 }) {
  assertPermission(role, 'finance.post');
  const po = db.prepare('SELECT * FROM purchase_order WHERE po_id=?').get(poId);
  if (!po) throw Object.assign(new Error('采购订单不存在'), { code: 404 });
  if (po.status !== 'received') throw Object.assign(new Error(`未收货不能付款：${po.status}`), { code: 409 });
  const amount = +(Number(po.amount) * ratio).toFixed(2);
  return withTx(db, () => {
    const v = postSupplierPayment(db, { po_id: poId, amount, date: now().slice(0, 10) });
    const a = act(db, { action: 'procure.pay', objectType: 'PurchaseOrder', objectId: poId, actor, role, state: 'paid', input: { poId, amount }, idempotencyKey });
    return { ...a, amount, voucher: v };
  });
}

/** 按角色取一个人（不写死员工 ID）；找不到就报错，不静默降级。 */
export function actorByRole(db, role, exclude = []) {
  const rows = db.prepare("SELECT employee_id FROM employee WHERE role=? AND status='active' ORDER BY employee_id").all(role);
  const pick = rows.map((r) => r.employee_id).find((id) => !exclude.includes(id));
  if (!pick) throw Object.assign(new Error(`找不到角色 ${role} 的在职人员`), { code: 422 });
  return pick;
}

/** 采购闭环：申请 → 审批 → 下单 → 收货 → 付款。返回每一步的凭证与审计哈希。 */
export function procureClosedLoop(db, { actor, approver, finance, amount = 60000 } = {}) {
  const requester = actor || actorByRole(db, 'procurement');
  const mgr = approver || actorByRole(db, 'manager', [requester]);
  const fin = finance || actorByRole(db, 'finance', [requester, mgr]);
  const requestId = 'PR-LOOP-' + crypto.randomUUID().slice(0, 6).toUpperCase();
  db.prepare(`INSERT INTO purchase_request (request_id,request_no,supplier_id,item,amount,budget_code,requester_id,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(requestId, 'PR-LOOP', 'SUP001', '闭环测试物料', amount, 'BUD-1', requester, 'submitted', now().slice(0, 10));
  const steps = [];
  steps.push(act(db, { action: 'procure.submit', objectType: 'PurchaseRequest', objectId: requestId, actor: requester, role: 'procurement', state: 'submitted', input: { amount }, idempotencyKey: 'submit:' + requestId }));
  steps.push(procureApprove(db, { requestId, actor: mgr, role: 'manager', idempotencyKey: 'approve:' + requestId }));
  const po = procureCreatePO(db, { requestId, actor: requester, role: 'procurement', idempotencyKey: 'po:' + requestId });
  steps.push(po);
  steps.push(procureReceive(db, { poId: po.po_id, actor: requester, role: 'procurement', idempotencyKey: 'receive:' + po.po_id }));
  steps.push(procurePay(db, { poId: po.po_id, actor: fin, role: 'finance', idempotencyKey: 'pay:' + po.po_id }));
  return { requestId, poId: po.po_id, steps };
}

// ---------------- 销售闭环 ----------------
export function salesInvoice(db, { orderId, actor, role, idempotencyKey }) {
  assertPermission(role, 'finance.post');
  const o = db.prepare('SELECT * FROM sales_order WHERE order_id=?').get(orderId);
  if (!o) throw Object.assign(new Error('订单不存在'), { code: 404 });
  if (o.status !== 'confirmed' && o.status !== 'shipped') throw Object.assign(new Error(`状态不允许开票：${o.status}`), { code: 409 });
  return withTx(db, () => {
    const inv = postSalesInvoice(db, o);
    db.prepare("UPDATE sales_order SET status='invoiced' WHERE order_id=?").run(orderId);
    const a = act(db, { action: 'sales.invoice', objectType: 'SalesOrder', objectId: orderId, actor, role, state: 'invoiced', input: { orderId }, idempotencyKey });
    return { ...a, invoice: inv };
  });
}

export function salesReceive(db, { customer, amount, actor, role, idempotencyKey, orderActor }) {
  assertPermission(role, 'finance.post');
  if (orderActor && orderActor === actor) {
    throw Object.assign(new Error('职责分离冲突：下单人不能自己确认回款'), { code: 403 });
  }
  return withTx(db, () => {
    const r = postReceiptAndAllocate(db, { customer, amount, date: now().slice(0, 10) });
    db.prepare("UPDATE sales_order SET status='paid' WHERE customer=? AND status='invoiced'").run(customer);
    const a = act(db, { action: 'sales.receive', objectType: 'Receipt', objectId: r.receipt_id, actor, role, state: 'received', input: { customer, amount }, idempotencyKey });
    return { ...a, receipt: r };
  });
}

/** 订单到回款闭环。 */
export function orderToCashLoop(db, { actor = 'E004', finance = 'E003' } = {}) {
  if (actor === finance) throw Object.assign(new Error('职责分离冲突：下单与回款不能同一人'), { code: 403 });
  const orderId = 'SO-LOOP-' + crypto.randomUUID().slice(0, 6).toUpperCase();
  const amount = 113000;
  db.prepare('INSERT INTO sales_order (order_id,order_no,customer,amount,status,order_time) VALUES (?,?,?,?,?,?)')
    .run(orderId, 'SO-LOOP', '客户09', amount, 'confirmed', now().slice(0, 10));
  const steps = [];
  steps.push(act(db, { action: 'sales.confirm', objectType: 'SalesOrder', objectId: orderId, actor, role: 'employee', state: 'confirmed', input: { amount }, idempotencyKey: 'confirm:' + orderId }));
  steps.push(salesInvoice(db, { orderId, actor: finance, role: 'finance', idempotencyKey: 'inv:' + orderId }));
  steps.push(salesReceive(db, { customer: '客户09', amount, actor: finance, role: 'finance', idempotencyKey: 'rcpt:' + orderId, orderActor: actor }));
  return { orderId, amount, steps };
}

// ---------------- 招聘闭环 ----------------
export function recruitLoop(db, { hr = 'E001', manager = 'E002' } = {}) {
  assertPermission('hr', 'hr.read');
  if (hr === manager) throw Object.assign(new Error('职责分离冲突：HR 与面试官不能同一人'), { code: 403 });
  const reqId = 'REQ-LOOP-' + crypto.randomUUID().slice(0, 6).toUpperCase();
  db.prepare('INSERT INTO requisition (req_id,title,org_id,headcount,status,opened_at) VALUES (?,?,?,?,?,?)')
    .run(reqId, '闭环招聘岗位', 'OU002', 1, 'open', now().slice(0, 10));
  const candId = 'CA-LOOP-' + crypto.randomUUID().slice(0, 6).toUpperCase();
  db.prepare('INSERT INTO candidate (candidate_id,req_id,name,stage,score,updated_at) VALUES (?,?,?,?,?,?)')
    .run(candId, reqId, '候选人闭环', 'applied', 82, now().slice(0, 10));
  const steps = [];
  const move = (stage, actor, role) => {
    db.prepare('UPDATE candidate SET stage=?, updated_at=? WHERE candidate_id=?').run(stage, now().slice(0, 10), candId);
    return act(db, { action: 'recruit.' + stage, objectType: 'Candidate', objectId: candId, actor, role, state: stage, input: { stage }, idempotencyKey: 'cand:' + candId + ':' + stage });
  };
  steps.push(move('screened', hr, 'hr'));
  steps.push(move('interview', manager, 'manager'));
  const offerId = 'OF-LOOP-' + crypto.randomUUID().slice(0, 6).toUpperCase();
  const empId = 'E' + String(900 + Number(crypto.randomInt(1, 90)));
  db.prepare('INSERT INTO offer (offer_id,candidate_id,employee_id,start_date,salary,status) VALUES (?,?,?,?,?,?)')
    .run(offerId, candId, empId, now().slice(0, 10), 23000, 'accepted');
  steps.push(act(db, { action: 'recruit.offer', objectType: 'Offer', objectId: offerId, actor: hr, role: 'hr', state: 'accepted', input: { salary: 23000 }, idempotencyKey: 'offer:' + offerId }));
  db.prepare('UPDATE candidate SET stage=? WHERE candidate_id=?').run('hired', candId);
  db.prepare('INSERT OR IGNORE INTO employee (employee_id,name,org_id,manager_id,status,hire_date,role) VALUES (?,?,?,?,?,?,?)')
    .run(empId, '候选人闭环', 'OU002', manager, 'probation', now().slice(0, 10), 'employee');
  const caseId = 'OB-LOOP-' + crypto.randomUUID().slice(0, 6).toUpperCase();
  db.prepare('INSERT INTO onboarding_case (case_id,employee_id,start_date,status,tasks_json,created_at) VALUES (?,?,?,?,?,?)')
    .run(caseId, empId, now().slice(0, 10), 'in_progress', JSON.stringify(['账号', '工位', '导师', '培训']), now());
  steps.push(act(db, { action: 'onboarding.start', objectType: 'OnboardingCase', objectId: caseId, actor: hr, role: 'hr', state: 'in_progress', input: { employeeId: empId }, idempotencyKey: 'onb:' + caseId }));
  db.prepare("UPDATE onboarding_case SET status='probation' WHERE case_id=?").run(caseId);
  steps.push(act(db, { action: 'onboarding.probation', objectType: 'OnboardingCase', objectId: caseId, actor: hr, role: 'hr', state: 'probation', input: {}, idempotencyKey: 'prob:' + caseId }));
  db.prepare("UPDATE onboarding_case SET status='confirmed' WHERE case_id=?").run(caseId);
  db.prepare("UPDATE employee SET status='active' WHERE employee_id=?").run(empId);
  steps.push(act(db, { action: 'onboarding.confirm', objectType: 'OnboardingCase', objectId: caseId, actor: hr, role: 'hr', state: 'confirmed', input: {}, idempotencyKey: 'conf:' + caseId }));
  return { reqId, candId, offerId, empId, caseId, steps };
}

export { trialBalance, maskRows };
