// platform/etl —— 契约 → 真实数据：源表抽取、DWD 物化、行数与金额对账。
// 源：只读 yunqi_hr.db（历史系统 259 表）+ platform.db（新系统自产单据）。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { appendAudit } from './audit.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const HR_DB = resolve(HERE, '..', '..', '..', 'output', 'sim_data', 'yunqi_hr.db');

const DDL = [
  `CREATE TABLE IF NOT EXISTS dwd_requirement (requirement_id TEXT PRIMARY KEY, title TEXT, priority TEXT, status TEXT, created_at TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_okr (objective_id TEXT PRIMARY KEY, objective TEXT, kr_count INTEGER, progress REAL, status TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_purchase_request (request_id TEXT PRIMARY KEY, request_no TEXT, supplier_id TEXT, item TEXT, amount REAL, budget_code TEXT, requester_id TEXT, status TEXT, created_at TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_purchase_order (po_id TEXT PRIMARY KEY, request_id TEXT, supplier_id TEXT, amount REAL, status TEXT, expected_date TEXT, created_at TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_contract (contract_id TEXT PRIMARY KEY, contract_no TEXT, party TEXT, amount REAL, status TEXT, effective_date TEXT, signed_at TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_asset (asset_id TEXT PRIMARY KEY, name TEXT, category TEXT, status TEXT, location TEXT, original_value REAL, book_value REAL, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_document (document_id TEXT PRIMARY KEY, title TEXT, mime TEXT, owner TEXT, acl TEXT, version INTEGER, uri TEXT, sha256 TEXT, src_run TEXT)`,
  `CREATE TABLE IF NOT EXISTS dwd_workflow_instance (instance_id TEXT PRIMARY KEY, workflow_key TEXT, status TEXT, current_node TEXT, assignee TEXT, actor TEXT, days REAL, src_run TEXT)`,
];

/** 每个数据集：源查询 + 目标表 + 行数/金额对账口径。 */
const JOBS = [
  {
    dataset: 'hr.employee', target: 'dwd_employee',
    sql: 'SELECT emp_id, emp_name, org_id, direct_manager_id, emp_status, hire_date FROM PPL01_dim_employee',
    cols: ['employee_id', 'name', 'org_id', 'manager_id', 'status', 'hire_date'], src: 'hr',
    reconcile: { type: 'count' }
  },
  {
    dataset: 'hr.leave_request', target: 'dwd_leave_request',
    sql: `SELECT leave_request_id, emp_id, leave_type_code, substr(start_time,1,10), substr(end_time,1,10), leave_days, leave_reason, approve_status FROM POP08_fact_leave_request`,
    cols: ['leave_id', 'employee_id', 'leave_type', 'start_date', 'end_date', 'days', 'reason', 'status'], src: 'hr',
    reconcile: { type: 'sum', col: 'days' }
  },
  {
    dataset: 'finance.invoice', target: 'dwd_invoice',
    sql: 'SELECT invoice_id, invoice_no, buyer_name, invoice_date, amount_incl_tax, invoice_status FROM FIN16_fact_invoice',
    cols: ['invoice_id', 'invoice_no', 'buyer_name', 'invoice_date', 'amount_incl_tax', 'invoice_status'], src: 'hr',
    reconcile: { type: 'sum', col: 'amount_incl_tax' }
  },
  {
    dataset: 'sales.order', target: 'dwd_sales_order',
    sql: 'SELECT order_id, order_no, customer_id, order_amount, order_status, order_time FROM BIZ13_fact_order',
    cols: ['order_id', 'order_no', 'customer', 'amount', 'status', 'order_time'], src: 'hr',
    reconcile: { type: 'sum', col: 'amount' }
  },
  {
    dataset: 'supply.supplier', target: 'dwd_supplier',
    sql: 'SELECT supplier_id, supplier_name, supplier_category, access_status FROM FIN08_dim_supplier',
    cols: ['supplier_id', 'name', 'category', 'status'], src: 'hr',
    reconcile: { type: 'count' }
  },
  {
    dataset: 'project.project', target: 'dwd_project',
    sql: 'SELECT project_code, project_name, lifecycle_status, budget_total_amount, planned_start_date, planned_end_date FROM PRJ01_dim_project',
    cols: ['project_code', 'project_name', 'lifecycle_status', 'budget_total_amount', 'planned_start_date', 'planned_end_date'], src: 'hr',
    reconcile: { type: 'sum', col: 'budget_total_amount' }
  },
  {
    dataset: 'product.requirement', target: 'dwd_requirement',
    sql: "SELECT requirement_id, requirement_title, priority, requirement_status FROM PDT14_fact_product_requirement",
    cols: ['requirement_id', 'title', 'priority', 'status', 'created_at'], src: 'hr',
    reconcile: { type: 'count' }
  },
  {
    dataset: 'strategy.okr', target: 'dwd_okr',
    sql: 'SELECT objective_id, objective_title, kr_count, overall_progress, status FROM OKR02_dim_okr_objective',
    cols: ['objective_id', 'objective', 'kr_count', 'progress', 'status'], src: 'hr',
    reconcile: { type: 'count' }
  },
  {
    dataset: 'procurement.purchase_request', target: 'dwd_purchase_request',
    sql: 'SELECT request_id, request_no, supplier_id, item, amount, budget_code, requester_id, status, created_at FROM purchase_request',
    cols: ['request_id', 'request_no', 'supplier_id', 'item', 'amount', 'budget_code', 'requester_id', 'status', 'created_at'], src: 'platform',
    reconcile: { type: 'sum', col: 'amount' }
  },
  {
    dataset: 'supply.purchase_order', target: 'dwd_purchase_order',
    sql: 'SELECT po_id, request_id, supplier_id, amount, status, expected_date, created_at FROM purchase_order',
    cols: ['po_id', 'request_id', 'supplier_id', 'amount', 'status', 'expected_date', 'created_at'], src: 'platform',
    reconcile: { type: 'sum', col: 'amount' }
  },
  {
    dataset: 'legal.contract', target: 'dwd_contract',
    sql: 'SELECT contract_id, contract_no, party, amount, status, effective_date, signed_at FROM contract',
    cols: ['contract_id', 'contract_no', 'party', 'amount', 'status', 'effective_date', 'signed_at'], src: 'platform',
    reconcile: { type: 'sum', col: 'amount' }
  },
  {
    dataset: 'asset.asset', target: 'dwd_asset',
    sql: 'SELECT asset_id, name, category, status, location, original_value, book_value FROM asset',
    cols: ['asset_id', 'name', 'category', 'status', 'location', 'original_value', 'book_value'], src: 'platform',
    reconcile: { type: 'sum', col: 'original_value' }
  },
  {
    dataset: 'knowledge.document', target: 'dwd_document',
    sql: 'SELECT document_id, title, mime, owner, acl, version, uri, sha256 FROM document',
    cols: ['document_id', 'title', 'mime', 'owner', 'acl', 'version', 'uri', 'sha256'], src: 'platform',
    reconcile: { type: 'count' }
  },
  {
    dataset: 'workflow.instance', target: 'dwd_workflow_instance',
    sql: null, // 由调用方传入内存实例
    cols: ['instance_id', 'workflow_key', 'status', 'current_node', 'assignee', 'actor', 'days'], src: 'instances',
    reconcile: { type: 'count' }
  },
];

function runId(dataset, at) {
  return 'ETL-' + crypto.createHash('sha1').update(dataset + at).digest('hex').slice(0, 10).toUpperCase();
}

/** 执行 ETL；返回每个数据集的抽取/落表/对账结果。 */
export function runEtl(platformDb, { instances = [], period = 'all' } = {}) {
  for (const d of DDL) platformDb.exec(d);
  const hr = new DatabaseSync(HR_DB, { readOnly: true });
  const results = [];
  const at = new Date().toISOString();

  for (const job of JOBS) {
    const rid = runId(job.dataset, at);
    let rows = [];
    try {
      if (job.src === 'hr') rows = hr.prepare(job.sql).all();
      else if (job.src === 'platform') rows = platformDb.prepare(job.sql).all();
      else rows = instances.map((i) => [i.id, i.workflowKey, i.status, i.current, i.assignee, i.actor, i.variables?.days ?? null]);
    } catch (e) {
      results.push({ dataset: job.dataset, status: 'failed', error: e.message, rows_in: 0, rows_out: 0 });
      continue;
    }

    const colCount = job.cols.length;
    const tuples = rows.map((r) => {
      if (Array.isArray(r)) return r.slice(0, colCount);
      const vals = Object.values(r);
      const out = colCount === vals.length ? vals.slice() : vals.slice(0, colCount);
      while (out.length < colCount) out.push(null);
      return out;
    });

    platformDb.exec('BEGIN');
    let out = 0;
    try {
      platformDb.prepare(`DELETE FROM ${job.target} WHERE src_run IS NOT NULL`).run();
      const ph = job.cols.map(() => '?').join(',');
      const ins = platformDb.prepare(`INSERT OR REPLACE INTO ${job.target} (${job.cols.join(',')},src_run) VALUES (${ph},?)`);
      for (const t of tuples) { ins.run(...t, rid); out++; }
      platformDb.exec('COMMIT');
    } catch (e) {
      platformDb.exec('ROLLBACK');
      results.push({ dataset: job.dataset, status: 'failed', error: e.message, rows_in: tuples.length, rows_out: out });
      continue;
    }

    // 对账：行数 + 指定列的合计
    let recon = { rows_in: tuples.length, rows_out: out, ok: out === tuples.length };
    if (job.reconcile.type === 'sum') {
      const idx = job.cols.indexOf(job.reconcile.col);
      const srcSum = +tuples.reduce((n, t) => n + Number(t[idx] || 0), 0).toFixed(2);
      const dstSum = +Number(platformDb.prepare(`SELECT COALESCE(SUM(${job.reconcile.col}),0) s FROM ${job.target}`).get().s).toFixed(2);
      recon = { ...recon, src_sum: srcSum, dst_sum: dstSum, diff: +(srcSum - dstSum).toFixed(2), ok: out === tuples.length && Math.abs(srcSum - dstSum) < 0.05 };
    }
    results.push({ dataset: job.dataset, target: job.target, status: recon.ok ? 'ok' : 'mismatch', rows_in: tuples.length, rows_out: out, recon, run_id: rid, at });
    platformDb.prepare('INSERT OR REPLACE INTO etl_run (run_id,dataset,rows_in,rows_out,started_at,finished_at,status,note) VALUES (?,?,?,?,?,?,?,?)')
      .run(rid, job.dataset, tuples.length, out, at, new Date().toISOString(), recon.ok ? 'ok' : 'mismatch', JSON.stringify(recon));
    appendAudit(platformDb, { actor: 'etl', action: 'etl.run', objectType: 'Dataset', objectId: job.dataset, payload: { run_id: rid, rows_in: tuples.length, rows_out: out, ok: recon.ok } });
  }
  hr.close();
  return { at, period, results, ok: results.every((r) => r.status === 'ok') };
}

/** ETL 覆盖统计：多少契约已真正落表。 */
export function etlCoverage(platformDb) {
  const rows = platformDb.prepare('SELECT dataset, status, rows_in, rows_out FROM etl_run ORDER BY dataset').all();
  return {
    datasets: rows.length,
    ok: rows.filter((r) => r.status === 'ok').length,
    mismatch: rows.filter((r) => r.status !== 'ok').length,
    rows: rows.reduce((n, r) => n + r.rows_out, 0),
    items: rows
  };
}
