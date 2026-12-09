// data/gen-company —— 生成一家 1 万人互联网公司的全模块数据（确定性、可复跑）。
// 覆盖：组织/员工/项目/客户/供应商/采购/销售/凭证/应收/收款/税务/法务/审计/考勤/请假/工时/知识/142 模块表。
import { DatabaseSync } from 'node:sqlite';
import { rmSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../../web/lib/platform/catalog.mjs';
import { applyAllDdl } from '../../web/lib/platform/catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DB = resolve(ROOT, 'web/data/company.db');
const SRC = resolve(ROOT, 'web/data/platform.db');
rmSync(DB, { force: true });
mkdirSync(dirname(DB), { recursive: true });

const t0 = Date.now();
let seed = 20261207;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const money = (a, b) => Math.round((a + rnd() * (b - a)) * 100) / 100;
const pad = (n, w = 4) => String(n).padStart(w, '0');
const clampDay = (y, m, d) => (y === 2026 && m === 12 && d > 6 ? 6 : d);
const d2026 = () => `2026-${pad(int(1, 12), 2)}-${pad(clampDay(2026, 12, int(1, 28)), 2)}`;
const ts2026 = () => `${d2026()}T${pad(int(8, 20), 2)}:${pad(int(0, 59), 2)}:00.000Z`;

// 复用 platform 的 schema（含模块表）
const src = new DatabaseSync(SRC, { readOnly: true });
const schema = src.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND sql IS NOT NULL").all().map((r) => r.sql);
const idx = src.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").all().map((r) => r.sql);
src.close();
const db = new DatabaseSync(DB);
db.exec('PRAGMA journal_mode=WAL'); db.exec('PRAGMA synchronous=OFF'); db.exec('PRAGMA foreign_keys=OFF');
for (const s of schema) { try { db.exec(s); } catch {} }
for (const s of idx) { try { db.exec(s); } catch {} }
applyAllDdl(db);
// 公司专属表（平台 schema 没有的）
for (const s of [
  `CREATE TABLE IF NOT EXISTS co_customer (customer_id TEXT PRIMARY KEY, name TEXT, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_project (project_id TEXT PRIMARY KEY, name TEXT, customer_id TEXT, owner_id TEXT, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_ts (timesheet_id TEXT PRIMARY KEY, employee_id TEXT, project_id TEXT, work_date TEXT, hours REAL, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_contract (contract_id TEXT PRIMARY KEY, customer_id TEXT, title TEXT, amount REAL, signed_at TEXT, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_case (case_id TEXT PRIMARY KEY, title TEXT, kind TEXT, amount REAL, opened_at TEXT, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_tax (id TEXT PRIMARY KEY, period TEXT, kind TEXT, base REAL, tax REAL, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_attendance (id TEXT PRIMARY KEY, employee_id TEXT, work_date TEXT, kind TEXT, at TEXT, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_leave (id TEXT PRIMARY KEY, employee_id TEXT, leave_type TEXT, days REAL, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS co_doc (doc_id TEXT PRIMARY KEY, title TEXT, owner TEXT, acl TEXT, created_at TEXT)`,
]) db.exec(s);
const catalog = loadCatalog();
const tableOf = (id) => 'm_' + id.toLowerCase().replace(/[^a-z0-9]+/g, '_');

const N = { org: 138, emp: 11500, project: 200, customer: 3000, supplier: 1200, item: 800 };
const batch = (sql, rows, size = 2000) => { const st = db.prepare(sql); for (let i = 0; i < rows.length; i += size) { try { db.exec('BEGIN'); } catch {} for (const r of rows.slice(i, i + size)) st.run(...r); try { db.exec('COMMIT'); } catch {} } };

// ---------- 组织 ----------
const orgs = [];
for (let i = 1; i <= N.org; i++) orgs.push([`OU-${pad(i, 4)}`, `${pick(['研发', '产品', '运营', '销售', '市场', '财务', '人力', '法务', '审计', '客服', '数据', '基础设施'])}中心${Math.ceil(i / 12)}`, i > 12 ? `OU-${pad(Math.ceil(i / 12), 4)}` : null]);
batch('INSERT OR REPLACE INTO org_unit (id,name,parent_id) VALUES (?,?,?)', orgs);

// ---------- 员工（1 万）----------
const emps = [];
for (let i = 1; i <= N.emp; i++) {
  emps.push([`E${pad(10000 + i, 5)}`, `员工${pad(i, 5)}`, pick(orgs)[0], `E${pad(10000 + int(1, Math.max(1, i - 1)), 5)}`, pick(['active', 'active', 'active', 'probation']), `20${int(15, 25)}-${pad(int(1, 12), 2)}-01`, pick(['employee', 'employee', 'manager', 'engineer', 'sales']), null, 'LE-001', 'BOOK-A', 'CNY']);
}
batch('INSERT OR REPLACE INTO employee (employee_id,name,org_id,manager_id,status,hire_date,role,password_hash,legal_entity_id,book_id,currency) VALUES (?,?,?,?,?,?,?,?,?,?,?)', emps);
const empIds = emps.map((e) => e[0]);

// ---------- 客户 / 供应商 / 项目 / 物料 ----------
const customers = Array.from({ length: N.customer }, (_, i) => `C${pad(i, 5)}`);
const suppliers = Array.from({ length: N.supplier }, (_, i) => `SUP-${pad(i, 4)}`);
batch('INSERT OR REPLACE INTO co_customer (customer_id,name,status) VALUES (?,?,?)', customers.map((c, i) => [c, `客户${pad(i, 5)}有限公司`, 'active']));
batch('INSERT OR REPLACE INTO supplier (supplier_id,name,category,status,rating) VALUES (?,?,?,?,?)', suppliers.map((s, i) => [s, `供应商${pad(i, 4)}`, pick(['云服务', '外包', '硬件', '市场', '差旅']), 'active', int(1, 5)]));

// ---------- 科目（标准 52）----------
const accSrc = new DatabaseSync(SRC, { readOnly: true });
const accounts = accSrc.prepare('SELECT code,name,type FROM account').all();
accSrc.close();
batch('INSERT OR REPLACE INTO account (code,name,type) VALUES (?,?,?)', accounts.map((a) => [a.code, a.name, a.type]));
const ACC = accounts.map((a) => a.code);
const accOf = (t) => (ACC.find((c) => c.startsWith(t)) || ACC[0]);

// ---------- 项目 / 工时 ----------
const projects = Array.from({ length: N.project }, (_, i) => [`PRJ-${pad(i, 4)}`, `项目${pad(i, 4)}`, pick(customers), pick(empIds), pick(['active', 'active', 'closed'])]);
batch('INSERT INTO co_project (project_id,name,customer_id,owner_id,status) VALUES (?,?,?,?,?)', projects);
const sheets = [];
for (let i = 0; i < 400000; i++) sheets.push([`TS-${pad(i, 7)}`, pick(empIds), pick(projects)[0], `2026-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`, money(0.5, 10), pick(['submitted', 'approved'])]);
batch('INSERT INTO co_ts (timesheet_id,employee_id,project_id,work_date,hours,status) VALUES (?,?,?,?,?,?)', sheets);

// ---------- 采购 + 销售 + 凭证 ----------
const vouchers = [], lines = [], invoices = [], arItems = [], receipts = [], allocs = [], prs = [], pos = [], grs = [];
let vSeq = 0, lSeq = 0;
const post = (period, date, sourceType, sourceId, memo, entries, legalEntity = 'LE-001') => {
  vSeq++; const vid = `V-${pad(vSeq, 7)}`; const vno = `LE-001-BOOK-A-记-${period}-${pad(vSeq, 5)}`;
  let dr = 0, cr = 0;
  for (const [acc, dir, amt] of entries) { const c = Math.round(amt * 100); if (dir === 'debit') dr += c; else cr += c; lines.push([`L-${pad(++lSeq, 8)}`, vid, acc, dir, amt, c, memo, 1, c, legalEntity, 'BOOK-A']); }
  if (dr !== cr) { // 强制借贷平衡：差额补到 6601
    const diff = dr - cr; const amt = Math.abs(diff) / 100;
    if (diff > 0) lines.push([`L-${pad(++lSeq, 8)}`, vid, accOf('66'), 'credit', amt, Math.round(amt * 100), '平衡差额', 1, Math.round(amt * 100), legalEntity, 'BOOK-A']);
    else lines.push([`L-${pad(++lSeq, 8)}`, vid, accOf('66'), 'debit', amt, Math.round(amt * 100), '平衡差额', 1, Math.round(amt * 100), legalEntity, 'BOOK-A']);
  }
  vouchers.push([vid, vno, period, date, sourceType, sourceId, memo, 'posted', ts2026(), legalEntity, 'BOOK-A', 'CNY']);
};
const YEARS = [2022, 2023, 2024, 2025, 2026];
for (const Y of YEARS) for (let m = 1; m <= 12; m++) {
  const period = `${Y}-${pad(m, 2)}`;
  const maxD = (Y === 2026 && m === 12) ? 6 : 28;
  const scale = Y === 2026 ? 1 : 0.8; // 早年规模略小
  for (let i = 0; i < Math.round(800 * scale); i++) {
    const gross = money(1000, 500000); const net = Math.round((gross / 1.13) * 100) / 100; const tax = Math.round((gross - net) * 100) / 100;
    const inv = `INV-${Y}${pad(m, 2)}-${pad(i, 5)}`; const c = pick(customers);
    invoices.push([inv, inv, c, `${period}-${pad(int(1, maxD), 2)}`, gross, 'issued', 'sales', `SO-${pad(i, 6)}`, 'LE-001', 'BOOK-A', 'CNY']);
    arItems.push([`AR-${pad(arItems.length + 1, 7)}`, inv, c, gross, 0, `${period}-${pad(int(1, maxD), 2)}`, 'open', `${period}-01`, 'LE-001', 'BOOK-A', 'CNY']);
    post(period, `${period}-${pad(int(1, maxD), 2)}`, 'invoice', inv, '销售收入', [[accOf('1122'), 'debit', gross], [accOf('6001'), 'credit', net], [accOf('2221'), 'credit', tax]]);
  }
  for (let i = 0; i < Math.round(500 * scale); i++) {
    const amt = money(500, 300000); const sup = pick(suppliers); const pr = `PR-${Y}${pad(m, 2)}-${pad(i, 5)}`;
    prs.push([pr, pr, sup, `物料${pad(int(1, 800), 3)}`, amt, `BUD-${int(1, 10)}`, pick(empIds), 'ordered', `${period}-01`, 'LE-001', 'BOOK-A', 'CNY']);
    const po = `PO-${Y}${pad(m, 2)}-${pad(i, 5)}`;
    pos.push([po, pr, sup, amt, 'received', `${period}-${pad(int(1, maxD), 2)}`, `${period}-01`, 'LE-001', 'BOOK-A', 'CNY']);
    grs.push([`GR-${pad(grs.length + 1, 7)}`, po, `${period}-${pad(int(1, maxD), 2)}`, int(1, 20), amt, 1]);
    const net = Math.round((amt / 1.13) * 100) / 100; const tax = Math.round((amt - net) * 100) / 100;
    post(period, `${period}-${pad(int(1, maxD), 2)}`, 'goods_receipt', po, '采购入库', [[accOf('1405'), 'debit', net], [accOf('2221'), 'debit', tax], [accOf('2202'), 'credit', amt]]);
  }
  for (let i = 0; i < Math.round(700 * scale); i++) {
    const amt = money(100, 90000);
    receipts.push([`RCP-${pad(receipts.length + 1, 7)}`, pick(customers), amt, `${period}-${pad(int(1, maxD), 2)}`, pick(['bank', 'alipay', 'wechat'])]);
    const ar = pick(arItems); allocs.push([`ALC-${pad(allocs.length + 1, 7)}`, receipts[receipts.length - 1][0], ar[0], Math.min(amt, ar[3]), `${ar[6]}`]);
    post(period, `${period}-${pad(int(1, maxD), 2)}`, 'receipt', receipts[receipts.length - 1][0], '销售收款', [[accOf('1002'), 'debit', amt], [accOf('1122'), 'credit', amt]]);
  }
}
batch('INSERT INTO voucher (voucher_id,voucher_no,period,voucher_date,source_type,source_id,memo,status,created_at,legal_entity_id,book_id,currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', vouchers);
batch('INSERT INTO voucher_line (line_id,voucher_id,account_code,direction,amount,amount_cents,memo,fx_rate,amount_local_cents,legal_entity_id,book_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)', lines, 5000);
batch('INSERT INTO invoice (invoice_id,invoice_no,buyer_name,invoice_date,amount_incl_tax,invoice_status,source_type,source_id,legal_entity_id,book_id,currency) VALUES (?,?,?,?,?,?,?,?,?,?,?)', invoices, 5000);
batch('INSERT INTO ar_item (ar_item_id,invoice_id,customer,amount,received,due_date,status,created_at,legal_entity_id,book_id,currency) VALUES (?,?,?,?,?,?,?,?,?,?,?)', arItems, 5000);
batch('INSERT INTO receipt (receipt_id,customer,amount,received_at,method) VALUES (?,?,?,?,?)', receipts, 5000);
batch('INSERT INTO allocation (allocation_id,receipt_id,ar_item_id,amount,created_at) VALUES (?,?,?,?,?)', allocs, 5000);
batch('INSERT INTO purchase_request (request_id,request_no,supplier_id,item,amount,budget_code,requester_id,status,created_at,legal_entity_id,book_id,currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', prs, 5000);
batch('INSERT INTO purchase_order (po_id,request_id,supplier_id,amount,status,expected_date,created_at,legal_entity_id,book_id,currency) VALUES (?,?,?,?,?,?,?,?,?,?)', pos, 5000);
batch('INSERT INTO goods_receipt (receipt_id,po_id,received_at,qty,amount,accepted) VALUES (?,?,?,?,?,?)', grs, 5000);

// ---------- 税务 / 法务 / 审计 / 考勤 / 请假 / 知识 ----------
const tax = [];
for (const Y of YEARS) for (let m = 1; m <= 12; m++) {
  const period = `${Y}-${pad(m, 2)}`;
  for (const [kind, rate] of [['VAT', 0.13], ['SURTAX', 0.12], ['CIT', 0.25], ['PAYROLL', 0.08]]) {
    const base = money(500000, 20000000);
    tax.push([`TAX-${period}-${kind}`, period, kind, base, Math.round(base * rate * 100) / 100, pick(['filed', 'filed', 'paid'])]);
  }
}
batch('INSERT INTO co_tax (id,period,kind,base,tax,status) VALUES (?,?,?,?,?,?)', tax);

const contracts = [], cases = [];
for (let i = 0; i < 6000; i++) contracts.push([`CT-${pad(i, 5)}`, pick(customers), `${pick(['SaaS 服务', '定制开发', '运维', '广告投放', '数据服务'])}合同`, money(50000, 5000000), d2026(), pick(['signed', 'signed', 'draft'])]);
for (let i = 0; i < 480; i++) cases.push([`LC-${pad(i, 4)}`, `${pick(['劳动仲裁', '合同纠纷', '知识产权', '数据合规', '应收账款'])}案`, pick(['labor', 'contract', 'ip', 'data', 'debt']), money(10000, 3000000), d2026(), pick(['open', 'open', 'closed'])]);
batch('INSERT INTO co_contract (contract_id,customer_id,title,amount,signed_at,status) VALUES (?,?,?,?,?,?)', contracts);
batch('INSERT INTO co_case (case_id,title,kind,amount,opened_at,status) VALUES (?,?,?,?,?,?)', cases);

// 考勤：1 个月 × 1 万人 × 22 工作日 × 2 次 = 44 万
const att = [];
const WORKDAYS = Array.from({ length: 30 }, (_, i) => i + 1).filter((d) => { const w = new Date(`2026-12-${pad(d, 2)}T00:00:00Z`).getUTCDay(); return w >= 1 && w <= 5 && d <= 22; }).slice(0, 22);
for (const d of WORKDAYS) {
  const date = `2026-12-${pad(d, 2)}`;
  for (let i = 0; i < emps.length; i++) {
    att.push([`AT-${pad(d, 2)}-${pad(i, 5)}-IN`, empIds[i], date, 'in', `${date}T09:0${int(0, 9)}:00Z`, rnd() > 0.03 ? 'ok' : 'exception']);
    att.push([`AT-${pad(d, 2)}-${pad(i, 5)}-OUT`, empIds[i], date, 'out', `${date}T18:${pad(int(0, 59), 2)}:00Z`, rnd() > 0.03 ? 'ok' : 'exception']);
  }
}
batch('INSERT INTO co_attendance (id,employee_id,work_date,kind,at,status) VALUES (?,?,?,?,?,?)', att, 5000);

const leaves = [];
for (let i = 0; i < 60000; i++) leaves.push([`LV-${pad(i, 7)}`, pick(empIds), pick(['annual', 'sick', 'personal']), money(0.5, 10), pick(['approved', 'approved', 'submitted', 'rejected'])]);
batch('INSERT INTO co_leave (id,employee_id,leave_type,days,status) VALUES (?,?,?,?,?)', leaves);

const docs = [];
for (let i = 0; i < 20000; i++) docs.push([`DOC-${pad(i, 6)}`, `${pick(['SOP', '合同模板', '技术方案', '财务制度', '应急预案'])}-${pad(i, 5)}`, pick(empIds), pick(['internal', 'restricted', 'public']), ts2026()]);
batch('INSERT INTO co_doc (doc_id,title,owner,acl,created_at) VALUES (?,?,?,?,?)', docs);

// 审计事件（20k，直接写表，不走哈希链以控制耗时）
const audit = [];
for (let i = 0; i < 20000; i++) audit.push([`AD-${pad(i, 7)}`, pick(empIds), pick(['voucher.post', 'crud.update', 'login', 'export', 'role.grant', 'period.close']), pick(['Voucher', 'Invoice', 'Employee', 'Role', 'Period']), `${pick(['V', 'INV', 'E', 'R', 'P'])}-${pad(int(1, 99999), 5)}`, ts2026()]);
try { batch('INSERT INTO audit_log (id,actor,action,object_type,object_id,at) VALUES (?,?,?,?,?,?)', audit, 5000); } catch {}

// 142 模块表：每表 40 行（id 必须非空；字段给可读占位）
let moduleRows = 0;
for (const m of catalog) {
  const t2 = tableOf(m.id);
  const cols = db.prepare(`PRAGMA table_info("${t2}")`).all().map((c) => c.name);
  if (!cols.length) continue;
  const insertCols = cols;
  const quoted = insertCols.map((c) => `"${c}"`);
  const stmt = db.prepare(`INSERT OR IGNORE INTO "${t2}" (${quoted.join(',')}) VALUES (${quoted.map(() => '?').join(',')})`);
  try { db.exec('BEGIN'); } catch {}
  for (let i = 0; i < 40; i++) {
    const vals = insertCols.map((c) => {
      if (c === 'id') return `M-${m.id}-${pad(i + 1, 3)}`;
      if (c === 'status') return m.states[0];
      if (/_at$/.test(c) || c === 'created_at' || c === 'updated_at') return ts2026();
      if (c === 'created_by') return pick(empIds);
      if (c === 'source_system') return pick(['ERP', 'CRM', 'HRIS', '手工']);
      if (/amount|price|total|balance|cost|limit|budget|tax|cents/i.test(c)) return money(100, 100000);
      if (/qty|quantity|hours|days|score|weight|count|level/i.test(c)) return int(1, 100);
      if (/_at$|date|period|time/i.test(c)) return ts2026();
      if (/_id$|_no$|code/i.test(c)) return `${m.id}-${pad(i + 1, 4)}`;
      if (/name|title|item|memo|reason|note|text/i.test(c)) return `${m.name}-${i + 1}`;
      return `${m.id}-${i + 1}`;
    });
    try { stmt.run(...vals); moduleRows++; } catch {}
  }
  try { db.exec('COMMIT'); } catch {}
}

console.log(JSON.stringify({ phase: 'all', employees: emps.length, vouchers: vouchers.length, lines: lines.length, invoices: invoices.length, attendance: att.length, tax: tax.length, contracts: contracts.length, cases: cases.length, audit: audit.length, moduleRows, ms: Date.now() - t0 }));
db.close();
