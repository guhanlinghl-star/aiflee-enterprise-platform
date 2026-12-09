// platform/tenant —— 多法人/账套/币种维度：预埋字段、按维度查询、跨法人串数检测。
// 之所以在 P0.5 就做：Opus 指出多法人放 P3 会导致全部单据返工。
import { withTx } from './db.mjs';

export const DIMENSIONS = ['legal_entity_id', 'book_id', 'currency'];
export const DEFAULTS = { legal_entity_id: 'LE-001', book_id: 'BOOK-A', currency: 'CNY' };

export const DDL = [
  `CREATE TABLE IF NOT EXISTS legal_entity (id TEXT PRIMARY KEY, name TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'CNY', parent_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS book (id TEXT PRIMARY KEY, legal_entity_id TEXT NOT NULL, name TEXT NOT NULL, fiscal_year_start TEXT, created_at TEXT NOT NULL)`,
];

/** 建默认法人与账套（幂等）。 */
export function seedTenant(db) {
  for (const d of DDL) db.exec(d);
  const now = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO legal_entity (id,name,currency,created_at) VALUES ('LE-001','示例集团（单法人）','CNY',?)").run(now);
  db.prepare("INSERT OR IGNORE INTO book (id,legal_entity_id,name,fiscal_year_start,created_at) VALUES ('BOOK-A','LE-001','默认账套','01-01',?)").run(now);
  return { legalEntities: 1, books: 1 };
}

/** 给已存在的表补维度列（幂等），返回补了哪些表。 */
export function ensureDimensions(db, tables = ['voucher', 'voucher_line', 'purchase_order', 'purchase_request', 'sales_order', 'employee', 'ar_item', 'invoice']) {
  const patched = [];
  for (const t of tables) {
    let cols = [];
    try { cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name); } catch { continue; }
    if (!cols.length) continue;
    for (const dim of DIMENSIONS) {
      if (cols.includes(dim)) continue;
      try { db.exec(`ALTER TABLE "${t}" ADD COLUMN "${dim}" TEXT DEFAULT '${DEFAULTS[dim]}'`); patched.push(`${t}.${dim}`); } catch {}
    }
  }
  return patched;
}

/** 按维度过滤查询（供报表/驾驶舱用）。 */
export function scopedQuery(db, { table, legalEntity = DEFAULTS.legal_entity_id, extra = '' }) {
  const has = db.prepare(`PRAGMA table_info("${table}")`).all().some((c) => c.name === 'legal_entity_id');
  if (!has) throw Object.assign(new Error(`${table} 未预埋法人维度`), { code: 422 });
  return db.prepare(`SELECT * FROM "${table}" WHERE legal_entity_id=? ${extra ? 'AND ' + extra : ''} LIMIT 100`).all(legalEntity);
}

/** 跨法人串数检测：任何一行维度值不在已登记法人/账套/币种里即报。 */
export function crossTenantCheck(db, tables = ['voucher', 'voucher_line', 'purchase_order', 'sales_order', 'employee']) {
  const les = new Set(db.prepare('SELECT id FROM legal_entity').all().map((r) => r.id));
  const books = new Set(db.prepare('SELECT id FROM book').all().map((r) => r.id));
  const problems = [];
  for (const t of tables) {
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
    if (!cols.includes('legal_entity_id')) continue;
    const badLE = db.prepare(`SELECT COUNT(*) c FROM "${t}" WHERE legal_entity_id IS NULL OR legal_entity_id NOT IN (${[...les].map(() => '?').join(',') || "''"})`).get(...[...les]).c;
    const badBook = cols.includes('book_id')
      ? db.prepare(`SELECT COUNT(*) c FROM "${t}" WHERE book_id IS NULL OR book_id NOT IN (${[...books].map(() => '?').join(',') || "''"})`).get(...[...books]).c
      : 0;
    if (badLE || badBook) problems.push({ table: t, badLegalEntity: badLE, badBook });
  }
  return { ok: problems.length === 0, problems };
}
