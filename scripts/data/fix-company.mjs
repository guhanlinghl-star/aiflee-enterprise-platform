// data/fix-company —— 按三代理审计结论修正：核销回写/上限、自环、账套法人、下沉表、缺口表、审计轨迹。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'));
db.exec('PRAGMA journal_mode=WAL'); db.exec('PRAGMA synchronous=OFF');
const now = '2026-12-06T12:00:00.000Z';

// 1) 组织树根节点不能自指
db.exec("UPDATE employee SET manager_id=NULL WHERE employee_id=manager_id");

// 2) 法人 / 账套
db.exec(`CREATE TABLE IF NOT EXISTS cost_center (id TEXT PRIMARY KEY, name TEXT, owner TEXT, budget REAL)`);
db.exec(`CREATE TABLE IF NOT EXISTS bank_account (id TEXT PRIMARY KEY, bank TEXT, account_no TEXT, legal_entity_id TEXT, currency TEXT)`);
db.exec(`CREATE TABLE IF NOT EXISTS approval_task (id TEXT PRIMARY KEY, object_type TEXT, object_id TEXT, approver TEXT, status TEXT, created_at TEXT)`);
db.exec("INSERT OR IGNORE INTO legal_entity (id,name,currency,created_at) VALUES ('LE-001','示例互联网集团','CNY','2026-01-01')");
db.exec("INSERT OR IGNORE INTO book (id,legal_entity_id,name,fiscal_year_start,created_at) VALUES ('BOOK-A','LE-001','默认账套','01-01','2026-01-01')");
db.exec("INSERT OR IGNORE INTO cost_center (id,name,owner,budget) SELECT 'CC-'||substr(id,4), name||'成本中心', NULL, 5000000 FROM org_unit WHERE id LIKE 'OU-%' LIMIT 120");
db.exec("INSERT OR IGNORE INTO bank_account (id,bank,account_no,legal_entity_id,currency) VALUES ('BA-001','招商银行','6225****1234','LE-001','CNY'),('BA-002','工商银行','6222****8899','LE-001','CNY')");

// 3) 核销：上限 + 回写 received/status
db.exec('BEGIN');
const ars = db.prepare('SELECT ar_item_id, amount FROM ar_item').all();
const allocs = db.prepare('SELECT allocation_id, ar_item_id, amount FROM allocation ORDER BY created_at, allocation_id').all();
const byAr = new Map();
for (const a of allocs) { const list = byAr.get(a.ar_item_id) || []; list.push(a); byAr.set(a.ar_item_id, list); }
const updAlloc = db.prepare('UPDATE allocation SET amount=? WHERE allocation_id=?');
const updAr = db.prepare('UPDATE ar_item SET received=?, status=? WHERE ar_item_id=?');
let capped = 0;
for (const ar of ars) {
  const list = byAr.get(ar.ar_item_id) || [];
  let left = ar.amount;
  let sum = 0;
  for (const a of list) {
    const take = Math.max(0, Math.min(a.amount, left));
    if (take !== a.amount) { updAlloc.run(take, a.allocation_id); capped++; }
    left = Math.round((left - take) * 100) / 100; sum = Math.round((sum + take) * 100) / 100;
  }
  const status = sum <= 0 ? 'open' : (sum < ar.amount - 0.005 ? 'partial' : 'settled');
  updAr.run(sum, status, ar.ar_item_id);
}
db.exec('COMMIT');

// 4) 采购闭环：库存流水 + 应付发票 + 付款
db.exec('BEGIN');
const grs = db.prepare('SELECT receipt_id, po_id, received_at, qty, amount FROM goods_receipt LIMIT 9600').all();
const insTxn = db.prepare("INSERT OR IGNORE INTO inventory_txn (txn_id,item,warehouse,direction,qty,unit_cost,source_type,source_id,at) VALUES (?,?,?,?,?,?,?,?,?)");
const insAp = db.prepare("INSERT OR IGNORE INTO ap_invoice (ap_invoice_id,invoice_no,supplier_id,po_id,gr_id,amount_gross,tax,amount_net,match_status,match_diff,invoice_date,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
const insPay = db.prepare("INSERT OR IGNORE INTO ap_payment (payment_id,po_id,ap_invoice_id,amount,approver,paid_at,voucher_id,status) VALUES (?,?,?,?,?,?,?,?)");
let i = 0;
for (const g of grs) {
  i++;
  const po = db.prepare('SELECT supplier_id,amount FROM purchase_order WHERE po_id=?').get(g.po_id) || { supplier_id: 'SUP-0001', amount: g.amount };
  insTxn.run(`IV-${String(i).padStart(7, '0')}`, `物料${(i % 500) + 1}`, 'WH-01', 'in', g.qty, Math.round((g.amount / Math.max(1, g.qty)) * 100) / 100, 'goods_receipt', g.receipt_id, g.received_at);
  const net = Math.round((g.amount / 1.13) * 100) / 100;
  insAp.run(`APINV-${String(i).padStart(7, '0')}`, `IN-${po.supplier_id}-${i}`, po.supplier_id, g.po_id, g.receipt_id, g.amount, Math.round((g.amount - net) * 100) / 100, net, 'matched', 0, g.received_at, now);
  if (i % 3 !== 0) insPay.run(`PAY-${String(i).padStart(7, '0')}`, g.po_id, `APINV-${String(i).padStart(7, '0')}`, g.amount, 'E10002', g.received_at, null, 'paid');
}
db.exec('COMMIT');

// 5) 请假明细 + 余额
db.exec('BEGIN');
const leaves = db.prepare('SELECT id, employee_id, leave_type, days, status FROM co_leave').all();
const insLr = db.prepare('INSERT OR IGNORE INTO leave_request (leave_id,employee_id,leave_type,start_date,end_date,days,reason,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)');
let j = 0;
for (const l of leaves) {
  j++;
  const start = `2026-${String((j % 12) + 1).padStart(2, '0')}-${String((j % 28) + 1).padStart(2, '0')}`;
  insLr.run(l.id, l.employee_id, l.leave_type, start, start, l.days, '事由', l.status, start);
}
db.exec(`INSERT OR REPLACE INTO leave_balance (employee_id,leave_type,year,entitled,used)
  SELECT e.employee_id,'annual',2026,15,COALESCE((SELECT SUM(days) FROM co_leave l WHERE l.employee_id=e.employee_id AND l.status='approved'),0) FROM employee e`);
db.exec('COMMIT');

// 6) ETL 批次 + 审计
db.exec('BEGIN');
const insRun = db.prepare("INSERT OR IGNORE INTO etl_run (run_id,dataset,rows_in,rows_out,started_at,finished_at,status,note) VALUES (?,?,?,?,?,?,?,?)");
for (const [ds, sql] of [['employee', 'employee'], ['voucher', 'voucher'], ['invoice', 'invoice'], ['ar_item', 'ar_item'], ['co_attendance', 'co_attendance'], ['co_leave', 'co_leave'], ['purchase_order', 'purchase_order']]) {
  const n = db.prepare(`SELECT COUNT(*) c FROM ${sql}`).get().c;
  insRun.run(`RUN-${ds}`, ds, n, n, now, now, 'success', '合成数据装载');
}
db.exec('COMMIT');

// 7) DWD 明细层 = 源表镜像
for (const [dwd, src, cols] of [
  ['dwd_employee', 'employee', 'employee_id,name,org_id,manager_id,status,hire_date'],
  ['dwd_purchase_order', 'purchase_order', 'po_id,request_id,supplier_id,amount,status,expected_date'],
  ['dwd_purchase_request', 'purchase_request', 'request_id,request_no,supplier_id,amount,status'],
  ['dwd_invoice', 'invoice', 'invoice_id,invoice_no,buyer_name,amount_incl_tax,invoice_status'],
  ['dwd_leave_request', 'leave_request', 'leave_id,employee_id,leave_type,days,status'],
  ['dwd_supplier', 'supplier', 'supplier_id,name,category,status'],
]) {
  try {
    const c = cols.split(',');
    db.exec(`INSERT OR IGNORE INTO ${dwd} (${cols}${dwd === 'dwd_employee' ? ',src_run' : ''}) SELECT ${cols}${dwd === 'dwd_employee' ? ",'RUN-employee'" : ''} FROM ${src}`);
  } catch {}
}

const stat = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { return -1; } };
const arOpen = db.prepare("SELECT status, COUNT(*) c FROM ar_item GROUP BY status").all();
const over = db.prepare(`SELECT COUNT(*) c FROM (SELECT a.ar_item_id, SUM(a.amount) s, i.amount amt FROM allocation a JOIN ar_item i ON i.ar_item_id=a.ar_item_id GROUP BY a.ar_item_id HAVING s > amt + 0.005)`).get().c;
console.log(JSON.stringify({
  cappedAllocations: capped, arStatus: arOpen, overAllocated: over,
  tables: { inventory_txn: stat('inventory_txn'), ap_invoice: stat('ap_invoice'), ap_payment: stat('ap_payment'), leave_request: stat('leave_request'), leave_balance: stat('leave_balance'), etl_run: stat('etl_run'), dwd_employee: stat('dwd_employee'), cost_center: stat('cost_center'), bank_account: stat('bank_account'), audit_log: stat('audit_log') },
}, null, 1));
