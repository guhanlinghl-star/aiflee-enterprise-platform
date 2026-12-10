// graph/edge —— 实例图：从业务数据抽边、落边表、跑四类图查询。
// 铁律：边只允许本体 24 条关系；图是索引，不是账本。
import { withTx } from '../platform/db.mjs';
import { loadOntology } from '../platform/ontology.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { BY_CODE } from '../accounting/chart.mjs';

const now = () => new Date().toISOString();

export function allowedRelations(onto = loadOntology()) {
  return new Set(onto.relations.map((r) => r.rel || r.name));
}

/** 写一条边（幂等：同键同 valid_from 不重复）。 */
export function link(db, { srcType, srcId, rel, dstType, dstId, validFrom = now(), by = 'system' }, onto) {
  const allowed = allowedRelations(onto);
  if (!allowed.has(rel)) throw Object.assign(new Error(`关系不在本体中：${rel}`), { code: 422 });
  db.prepare('INSERT OR IGNORE INTO edge (src_type,src_id,rel,dst_type,dst_id,valid_from,created_by) VALUES (?,?,?,?,?,?,?)')
    .run(srcType, srcId, rel, dstType, dstId, validFrom, by);
}

/** 从现有数据全量重建实例图（幂等，可重复跑）。 */
export function syncGraph(db) {
  const onto = loadOntology();
  let n = 0;
  withTx(db, () => {
    db.prepare('DELETE FROM edge').run();
    const add = (s, si, rel, d, di, vf) => { link(db, { srcType: s, srcId: si, rel, dstType: d, dstId: di, validFrom: vf }, onto); n++; };
    const rows = (sql) => { try { return db.prepare(sql).all(); } catch { return []; } };

    for (const e of rows('SELECT employee_id, org_id, manager_id, hire_date FROM employee')) {
      add('Employee', e.employee_id, 'belongs_to', 'OrgUnit', e.org_id, e.hire_date || now());
      if (e.manager_id) add('Employee', e.employee_id, 'reports_to', 'Employee', e.manager_id, e.hire_date || now());
    }
    for (const p of rows('SELECT request_id, requester_id, supplier_id, created_at FROM purchase_request')) {
      add('PurchaseRequest', p.request_id, 'requested_by', 'Employee', p.requester_id, p.created_at || now());
      add('PurchaseRequest', p.request_id, 'from_supplier', 'Supplier', p.supplier_id, p.created_at || now());
    }
    for (const p of rows('SELECT po_id, request_id, created_at FROM purchase_order')) {
      add('PurchaseOrder', p.po_id, 'fulfills', 'PurchaseRequest', p.request_id, p.created_at || now());
    }
    for (const g of rows('SELECT receipt_id, po_id, received_at FROM goods_receipt')) {
      add('GoodsReceipt', g.receipt_id, 'receives', 'PurchaseOrder', g.po_id, g.received_at || now());
    }
    for (const i of rows('SELECT invoice_id, ar_item_id, invoice_date FROM invoice WHERE ar_item_id IS NOT NULL UNION SELECT invoice_id, ar_item_id, invoice_date FROM ar_item')) {
      // 发票 ↔ 应收
    }
    for (const a of rows('SELECT ar_item_id, invoice_id, customer, created_at FROM ar_item')) {
      add('ARItem', a.ar_item_id, 'billed_as', 'Invoice', a.invoice_id, a.created_at || now());
      add('ARItem', a.ar_item_id, 'owed_by', 'Customer', a.customer, a.created_at || now());
    }
    for (const al of rows('SELECT allocation_id, receipt_id, ar_item_id, created_at FROM allocation')) {
      add('Allocation', al.allocation_id, 'applied_receipt', 'Receipt', al.receipt_id, al.created_at || now());
      add('Allocation', al.allocation_id, 'settles', 'ARItem', al.ar_item_id, al.created_at || now());
    }
    for (const x of rows('SELECT expense_id, employee_id, created_at FROM expense')) {
      add('Expense', x.expense_id, 'claimed_by', 'Employee', x.employee_id, x.created_at || now());
    }
    for (const t of rows('SELECT id, project_code, work_date FROM timesheet')) {
      add('Timesheet', t.id, 'charges', 'Project', t.project_code, t.work_date || now());
    }
    for (const m of rows('SELECT id, project_code FROM milestone')) {
      add('Milestone', m.id, 'of_project', 'Project', m.project_code, now());
    }
    for (const a of rows("SELECT asset_id, location FROM asset WHERE status='assigned'")) {
      add('Asset', a.asset_id, 'assigned_to', 'Employee', a.location, now());
    }
    for (const p of rows('SELECT id, employee_id, work_date FROM timesheet')) {
      add('Timesheet', p.id, 'claimed_by', 'Employee', p.employee_id, p.work_date || now());
    }
    for (const c of rows('SELECT chunk_id, document_id FROM doc_chunk')) {
      add('DocChunk', c.chunk_id, 'from_doc', 'Document', c.document_id, now());
    }
    for (const l of rows('SELECT line_id, voucher_id, account_code FROM voucher_line')) {
      add('VoucherLine', l.line_id, 'belongs_to', 'Voucher', l.voucher_id, now());
      add('VoucherLine', l.line_id, 'accounted_to', 'Account', l.account_code, now());
    }
    appendAudit(db, { actor: 'system', action: 'graph.sync', objectType: 'Graph', objectId: 'edge', payload: { edges: n } });
  });
  return { edges: n };
}

const rowsOf = (db, sql, ...p) => { try { return db.prepare(sql).all(...p); } catch { return []; } };

/** 影响分析：改一个科目，哪些报表行与凭证受影响。 */
export function impactOfAccount(db, code) {
  const acct = db.prepare('SELECT code,name,type FROM account WHERE code=?').get(code);
  if (!acct) return { code, found: false, vouchers: [], statements: [] };

  const vouchers = rowsOf(db, "SELECT DISTINCT v.voucher_id, v.voucher_no, v.period FROM voucher v JOIN voucher_line l ON l.voucher_id=v.voucher_id WHERE l.account_code=? AND v.status='posted' ORDER BY v.period", code);
  const line = BY_CODE.get(code)?.report || '';
  return { code, found: true, name: acct.name, type: acct.type, reportLine: line, vouchers: vouchers.length, periods: [...new Set(vouchers.map((v) => v.period))], statements: [line.startsWith('bs') ? '资产负债表' : line.startsWith('pl') ? '利润表' : '—'] };
}

/** 溯源：从一个凭证反向追到业务单据与源系统。 */
export function traceVoucher(db, voucherId) {
  const v = db.prepare('SELECT * FROM voucher WHERE voucher_id=?').get(voucherId);
  if (!v) return { voucherId, found: false };
  const chain = [];
  let cur = { type: v.source_type, id: v.source_id };
  const seen = new Set();
  for (let i = 0; i < 6 && cur.id; i++) {
    const key = cur.type + ':' + cur.id;
    if (seen.has(key)) break;
    seen.add(key);
    chain.push(cur);
    // 沿单据链向上
    if (cur.type === 'goods_receipt') cur = { type: 'purchase_order', id: rowsOf(db, 'SELECT po_id FROM goods_receipt WHERE receipt_id=?', cur.id)[0]?.po_id };
    else if (cur.type === 'purchase_order') cur = { type: 'purchase_request', id: rowsOf(db, 'SELECT request_id FROM purchase_order WHERE po_id=?', cur.id)[0]?.request_id };
    else if (cur.type === 'sales_order' || cur.type === 'sales_invoice') cur = null;
    else if (cur.type === 'timesheet') cur = { type: 'project', id: rowsOf(db, 'SELECT project_code FROM timesheet WHERE id=?', cur.id)[0]?.project_code };
    else cur = null;
    if (!cur || !cur.id) break;
  }
  return { voucherId, found: true, voucherNo: v.voucher_no, period: v.period, period_status: (() => { try { const r = db.prepare('SELECT closed FROM period_close WHERE period=?').get(v.period); return r && r.closed ? 'closed' : 'open'; } catch { return 'open'; } })(), chain, lines: rowsOf(db, 'SELECT account_code,direction,amount_cents FROM voucher_line WHERE voucher_id=?', voucherId).length };
}

/** 越权路径：某角色能否经关系到达目标对象（边表可达性）。 */
export function privilegeReach(db, { actorType, actorId, targetType, targetId, maxDepth = 4 }) {
  const sql = `
    WITH RECURSIVE walk(src_type, src_id, depth, path) AS (
      SELECT ?, ?, 0, ? || ':' || ?
      UNION ALL
      SELECT e.dst_type, e.dst_id, w.depth+1, w.path || '>' || e.dst_type || ':' || e.dst_id
      FROM edge e JOIN walk w ON e.src_type = w.src_type AND e.src_id = w.src_id
      WHERE w.depth < ?
    )
    SELECT path, depth FROM walk WHERE src_type=? AND src_id=? ORDER BY depth LIMIT 5`;
  const hits = rowsOf(db, sql, actorType, actorId, actorType, actorId, maxDepth, targetType, targetId);
  return { actor: actorType + ':' + actorId, target: targetType + ':' + targetId, reachable: hits.length > 0, paths: hits };
}

/** 关联交易：客户与供应商共享名称/法人的可疑对（合成数据下按名称相似）。 */
export function relatedParties(db) {
  const suppliers = rowsOf(db, 'SELECT supplier_id, name FROM supplier');
  const customers = rowsOf(db, "SELECT DISTINCT customer AS name FROM sales_order");
  const pairs = [];
  for (const c of customers) {
    const norm = String(c.name).replace(/[0-9０-９]/g, '');
    for (const s of suppliers) {
      const sn = String(s.name).replace(/[0-9０-９]/g, '');
      if (norm && sn && (norm === sn || norm.includes(sn) || sn.includes(norm))) pairs.push({ customer: c.name, supplier: s.name });
    }
  }
  return { checked: customers.length * suppliers.length, suspicious: pairs };
}

/** 图统计。 */
export function graphStats(db) {
  const total = db.prepare('SELECT COUNT(*) c FROM edge').get().c;
  const byRel = db.prepare('SELECT rel, COUNT(*) c FROM edge GROUP BY rel ORDER BY c DESC').all();
  const byType = db.prepare('SELECT src_type, COUNT(*) c FROM edge GROUP BY src_type ORDER BY c DESC').all();
  return { edges: total, relations: byRel.length, byRel, byType };
}
