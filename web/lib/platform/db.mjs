// platform/db —— 新系统运行库（SQLite）：对象实例、财务、采购、销售、招聘、审计。
// 与只读源库 yunqi_hr.db 分离；这里是"新系统自己生产的数据"。
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DB_PATH = process.env.AIFLEE_PLATFORM_DB || resolve(HERE, '..', '..', 'data', 'platform.db');

const SCHEMA = [
  // ---------- 组织/人员（对象实例） ----------
  `CREATE TABLE IF NOT EXISTS org_unit (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS employee (
    employee_id TEXT PRIMARY KEY, name TEXT NOT NULL, org_id TEXT NOT NULL,
    manager_id TEXT, status TEXT NOT NULL CHECK(status IN ('active','probation','left')),
    hire_date TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'employee',
    password_hash TEXT)`,
  // ---------- 对象：请假 ----------
  `CREATE TABLE IF NOT EXISTS leave_request (
    leave_id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, leave_type TEXT NOT NULL,
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, days REAL NOT NULL,
    reason TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL)`,
  // ---------- 对象：采购 ----------
  `CREATE TABLE IF NOT EXISTS purchase_request (
    request_id TEXT PRIMARY KEY, request_no TEXT NOT NULL, supplier_id TEXT NOT NULL,
    item TEXT NOT NULL, amount REAL NOT NULL, budget_code TEXT NOT NULL,
    requester_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','submitted','approved','rejected','ordered','closed')),
    created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS purchase_order (
    po_id TEXT PRIMARY KEY, request_id TEXT NOT NULL, supplier_id TEXT NOT NULL,
    amount REAL NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','received','closed','cancelled')),
    expected_date TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS goods_receipt (
    receipt_id TEXT PRIMARY KEY, po_id TEXT NOT NULL, received_at TEXT NOT NULL,
    qty REAL NOT NULL, amount REAL NOT NULL, accepted INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS supplier (
    supplier_id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
    status TEXT NOT NULL, rating REAL DEFAULT 0)`,
  // ---------- 对象：销售 ----------
  `CREATE TABLE IF NOT EXISTS sales_order (
    order_id TEXT PRIMARY KEY, order_no TEXT NOT NULL, customer TEXT NOT NULL,
    amount REAL NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','confirmed','shipped','invoiced','paid','cancelled')),
    order_time TEXT NOT NULL)`,
  // ---------- 财务 ----------
  `CREATE TABLE IF NOT EXISTS account (
    code TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('asset','liability','equity','revenue','expense')) )`,
  `CREATE TABLE IF NOT EXISTS voucher (
    voucher_id TEXT PRIMARY KEY, voucher_no TEXT NOT NULL, period TEXT NOT NULL,
    voucher_date TEXT NOT NULL, source_type TEXT NOT NULL, source_id TEXT NOT NULL,
    memo TEXT, status TEXT NOT NULL CHECK(status IN ('draft','posted','reversed')), created_at TEXT NOT NULL,
    legal_entity_id TEXT NOT NULL DEFAULT 'LE-001', book_id TEXT NOT NULL DEFAULT 'BOOK-A', currency TEXT NOT NULL DEFAULT 'CNY')`,
  `CREATE TABLE IF NOT EXISTS voucher_line (
    line_id TEXT PRIMARY KEY, voucher_id TEXT NOT NULL, account_code TEXT NOT NULL,
    direction TEXT NOT NULL CHECK(direction IN ('debit','credit')),
    amount REAL NOT NULL, amount_cents INTEGER NOT NULL, memo TEXT,
    fx_rate REAL NOT NULL DEFAULT 1, amount_local_cents INTEGER NOT NULL DEFAULT 0,
    legal_entity_id TEXT NOT NULL DEFAULT 'LE-001', book_id TEXT NOT NULL DEFAULT 'BOOK-A')`,
  // 已过账凭证不可 UPDATE/DELETE；更正只能走冲销（红字）凭证
  `CREATE TRIGGER IF NOT EXISTS trg_voucher_line_no_update
     BEFORE UPDATE ON voucher_line
     WHEN (SELECT status FROM voucher WHERE voucher_id = OLD.voucher_id) = 'posted'
     BEGIN SELECT RAISE(ABORT, '已过账凭证分录不可修改，请红字冲销'); END`,
  `CREATE TRIGGER IF NOT EXISTS trg_voucher_line_no_delete
     BEFORE DELETE ON voucher_line
     WHEN (SELECT status FROM voucher WHERE voucher_id = OLD.voucher_id) = 'posted'
     BEGIN SELECT RAISE(ABORT, '已过账凭证分录不可删除，请红字冲销'); END`,
  `CREATE TRIGGER IF NOT EXISTS trg_voucher_no_update
     BEFORE UPDATE ON voucher
     WHEN OLD.status = 'posted' AND NEW.status <> 'reversed'
     BEGIN SELECT RAISE(ABORT, '已过账凭证不可修改'); END`,
  `CREATE TRIGGER IF NOT EXISTS trg_voucher_no_delete
     BEFORE DELETE ON voucher WHEN OLD.status = 'posted'
     BEGIN SELECT RAISE(ABORT, '已过账凭证不可删除'); END`,
  `CREATE TABLE IF NOT EXISTS ar_item (
    ar_item_id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, customer TEXT NOT NULL,
    amount REAL NOT NULL, received REAL NOT NULL DEFAULT 0, due_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('open','partial','settled')), created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS receipt (
    receipt_id TEXT PRIMARY KEY, customer TEXT NOT NULL, amount REAL NOT NULL,
    received_at TEXT NOT NULL, method TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS allocation (
    allocation_id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL, ar_item_id TEXT NOT NULL,
    amount REAL NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS invoice (
    invoice_id TEXT PRIMARY KEY, invoice_no TEXT NOT NULL, buyer_name TEXT NOT NULL,
    invoice_date TEXT NOT NULL, amount_incl_tax REAL NOT NULL, invoice_status TEXT NOT NULL,
    source_type TEXT, source_id TEXT)`,
  // ---------- 合同 / 资产 / 文档 ----------
  `CREATE TABLE IF NOT EXISTS contract (
    contract_id TEXT PRIMARY KEY, contract_no TEXT NOT NULL, party TEXT NOT NULL,
    amount REAL, status TEXT NOT NULL CHECK(status IN ('draft','approved','signed','active','closed')),
    effective_date TEXT, signed_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS asset (
    asset_id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('in_stock','assigned','retired')), location TEXT,
    original_value REAL DEFAULT 0,      -- 含税购置价（展示用）
    original_net REAL DEFAULT 0,        -- 会计原值（不含税）
    acquired_at TEXT, book_value REAL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS document (
    document_id TEXT PRIMARY KEY, title TEXT NOT NULL, mime TEXT NOT NULL, owner TEXT NOT NULL,
    acl TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, uri TEXT, sha256 TEXT,
    created_at TEXT NOT NULL)`,
  // ---------- 招聘 ----------
  `CREATE TABLE IF NOT EXISTS requisition (
    req_id TEXT PRIMARY KEY, title TEXT NOT NULL, org_id TEXT NOT NULL, headcount INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('open','filled','closed')), opened_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS candidate (
    candidate_id TEXT PRIMARY KEY, req_id TEXT NOT NULL, name TEXT NOT NULL,
    stage TEXT NOT NULL CHECK(stage IN ('applied','screened','interview','offer','hired','rejected')),
    score REAL DEFAULT 0, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS offer (
    offer_id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL, employee_id TEXT,
    start_date TEXT NOT NULL, salary REAL NOT NULL, status TEXT NOT NULL CHECK(status IN ('issued','accepted','declined')))`,
  `CREATE TABLE IF NOT EXISTS onboarding_case (
    case_id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, start_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('in_progress','probation','confirmed','cancelled')),
    tasks_json TEXT NOT NULL, created_at TEXT NOT NULL)`,

  // ---------- 财务扩展 ----------
  `CREATE TABLE IF NOT EXISTS expense (
    expense_id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, category TEXT NOT NULL,
    amount REAL NOT NULL, expense_date TEXT NOT NULL, status TEXT NOT NULL
      CHECK(status IN ('draft','submitted','approved','rejected','posted')),
    voucher_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS budget (
    budget_code TEXT PRIMARY KEY, year INTEGER NOT NULL, subject TEXT NOT NULL,
    amount REAL NOT NULL, used REAL NOT NULL DEFAULT 0, owner_org TEXT)`,
  `CREATE TABLE IF NOT EXISTS period_close (
    period TEXT PRIMARY KEY, closed INTEGER NOT NULL DEFAULT 0,
    closed_at TEXT, closed_by TEXT, trial_debit_cents INTEGER, trial_credit_cents INTEGER)`,
  // ---------- 供应链扩展 ----------
  `CREATE TABLE IF NOT EXISTS inventory_txn (
    txn_id TEXT PRIMARY KEY, item TEXT NOT NULL, warehouse TEXT NOT NULL,
    direction TEXT NOT NULL CHECK(direction IN ('in','out')), qty REAL NOT NULL,
    unit_cost REAL NOT NULL, source_type TEXT, source_id TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS stock_balance (
    item TEXT NOT NULL, warehouse TEXT NOT NULL, qty REAL NOT NULL, avg_cost REAL NOT NULL,
    updated_at TEXT NOT NULL, PRIMARY KEY(item, warehouse))`,
  // ---------- 资产折旧 ----------
  `CREATE TABLE IF NOT EXISTS asset_depreciation (
    id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, period TEXT NOT NULL,
    amount REAL NOT NULL, book_value_after REAL NOT NULL, voucher_id TEXT, at TEXT NOT NULL)` ,
  `CREATE TABLE IF NOT EXISTS asset_assignment (
    id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, employee_id TEXT NOT NULL,
    assigned_at TEXT NOT NULL, returned_at TEXT, status TEXT NOT NULL CHECK(status IN ('assigned','returned')))`,
  // ---------- 项目 ----------
  `CREATE TABLE IF NOT EXISTS timesheet (
    id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, project_code TEXT NOT NULL,
    work_date TEXT NOT NULL, hours REAL NOT NULL, rate REAL NOT NULL, amount REAL NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('draft','submitted','approved','rejected')), approver_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS milestone (
    id TEXT PRIMARY KEY, project_code TEXT NOT NULL, name TEXT NOT NULL, due_date TEXT,
    status TEXT NOT NULL CHECK(status IN ('planned','done','late')), accepted_at TEXT, accepted_by TEXT)`,
  // ---------- 产品 / 战略 ----------
  `CREATE TABLE IF NOT EXISTS release (
    release_id TEXT PRIMARY KEY, name TEXT NOT NULL, version TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('planned','released')), released_at TEXT, notes TEXT)`,
  `CREATE TABLE IF NOT EXISTS okr_checkin (
    id TEXT PRIMARY KEY, objective_id TEXT NOT NULL, period TEXT NOT NULL,
    progress REAL NOT NULL, confidence TEXT, note TEXT, at TEXT NOT NULL)`,
  // ---------- HR 绩效 / 薪酬 / 假勤余额 ----------
  `CREATE TABLE IF NOT EXISTS perf_goal (
    goal_id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, cycle TEXT NOT NULL,
    title TEXT NOT NULL, weight REAL NOT NULL, target TEXT, status TEXT NOT NULL
      CHECK(status IN ('draft','submitted','self_reviewed','manager_reviewed','calibrated')))`,
  `CREATE TABLE IF NOT EXISTS perf_review (
    id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, stage TEXT NOT NULL
      CHECK(stage IN ('self','manager','calibration')), score REAL, comment TEXT, reviewer TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS leave_balance (
    employee_id TEXT NOT NULL, leave_type TEXT NOT NULL, year INTEGER NOT NULL,
    entitled REAL NOT NULL, used REAL NOT NULL DEFAULT 0, PRIMARY KEY(employee_id, leave_type, year))`,
  `CREATE TABLE IF NOT EXISTS payroll_run (
    run_id TEXT PRIMARY KEY, period TEXT NOT NULL, status TEXT NOT NULL
      CHECK(status IN ('draft','calculated','approved','paid')), total_gross REAL NOT NULL DEFAULT 0,
    total_net REAL NOT NULL DEFAULT 0, calculated_at TEXT, approved_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS payroll_item (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, employee_id TEXT NOT NULL,
    gross REAL NOT NULL, social_insurance REAL NOT NULL, tax REAL NOT NULL, net REAL NOT NULL)`,
  // ---------- 知识 ----------
  `CREATE TABLE IF NOT EXISTS doc_chunk (
    chunk_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, seq INTEGER NOT NULL,
    text TEXT NOT NULL, acl TEXT NOT NULL, tokens INTEGER NOT NULL,
    heading TEXT, path TEXT, embedding TEXT, model TEXT, content_hash TEXT)`,
  // ---------- 行动与审计 ----------
  `CREATE TABLE IF NOT EXISTS action_run (
    id TEXT PRIMARY KEY, action TEXT NOT NULL, object_type TEXT NOT NULL, object_id TEXT NOT NULL,
    actor TEXT NOT NULL, role TEXT NOT NULL, state TEXT NOT NULL, status TEXT NOT NULL,
    request_hash TEXT, input_json TEXT, output_json TEXT, idempotency_key TEXT NOT NULL,
    created_at TEXT NOT NULL, UNIQUE(actor, action, idempotency_key))`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
    actor TEXT NOT NULL, action TEXT NOT NULL, object_type TEXT NOT NULL, object_id TEXT NOT NULL,
    payload_json TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL)`,
  // ---------- 图谱：边表（双时态），只允许本体 24 条关系 ----------
  `CREATE TABLE IF NOT EXISTS edge (
    src_type TEXT NOT NULL, src_id TEXT NOT NULL, rel TEXT NOT NULL,
    dst_type TEXT NOT NULL, dst_id TEXT NOT NULL,
    valid_from TEXT NOT NULL, valid_to TEXT,
    created_by TEXT, PRIMARY KEY (src_type, src_id, rel, dst_type, dst_id, valid_from))`,
  `CREATE INDEX IF NOT EXISTS idx_edge_src ON edge(src_type, src_id, rel)`,
  `CREATE INDEX IF NOT EXISTS idx_edge_dst ON edge(dst_type, dst_id, rel)`,
  // ---------- ETL 派生层 ----------
  `CREATE TABLE IF NOT EXISTS login_attempt (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT NOT NULL,
    ok INTEGER NOT NULL, reason TEXT, ip TEXT)`,
  `CREATE TABLE IF NOT EXISTS audit_anchor (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, head_hash TEXT NOT NULL,
    signature TEXT NOT NULL, entries INTEGER NOT NULL, note TEXT)`,
  `CREATE TABLE IF NOT EXISTS etl_run (
    run_id TEXT PRIMARY KEY, dataset TEXT NOT NULL, rows_in INTEGER NOT NULL, rows_out INTEGER NOT NULL,
    started_at TEXT NOT NULL, finished_at TEXT NOT NULL, status TEXT NOT NULL, note TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_employee (
    employee_id TEXT PRIMARY KEY, name TEXT, org_id TEXT, manager_id TEXT, status TEXT, hire_date TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_leave_request (
    leave_id TEXT PRIMARY KEY, employee_id TEXT, leave_type TEXT, start_date TEXT, end_date TEXT,
    days REAL, reason TEXT, status TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_invoice (
    invoice_id TEXT PRIMARY KEY, invoice_no TEXT, buyer_name TEXT, invoice_date TEXT,
    amount_incl_tax REAL, invoice_status TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_sales_order (
    order_id TEXT PRIMARY KEY, order_no TEXT, customer TEXT, amount REAL, status TEXT, order_time TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_supplier (
    supplier_id TEXT PRIMARY KEY, name TEXT, category TEXT, status TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_project (
    project_code TEXT PRIMARY KEY, project_name TEXT, lifecycle_status TEXT, budget_total_amount REAL,
    planned_start_date TEXT, planned_end_date TEXT, src_run TEXT)`,
];

const IN_TX = new WeakSet();

/** 可嵌套事务：内层复用外层，避免 "cannot start a transaction within a transaction"。 */
export function withTx(db, fn) {
  if (IN_TX.has(db)) return fn();
  db.exec('BEGIN');
  IN_TX.add(db);
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  } finally {
    IN_TX.delete(db);
  }
}

export function open(path = DB_PATH) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('PRAGMA foreign_keys=ON');
  for (const sql of SCHEMA) db.exec(sql);
  return db;
}
