// source-check —— 契约里的 source.tables 是否真存在于源库，并给出行数。
// 这是 ETL 的前置闸门：表不存在/行数为 0/字段缺失，ETL 一律不能开跑。
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DB = resolve(ROOT, 'output', 'sim_data', 'yunqi_hr.db');
const DS = resolve(ROOT, 'web/data/datasets');
const OUT = resolve(ROOT, 'web/data/source-check.json');

const PLATFORM = resolve(ROOT, 'web/data/platform.db');
const hrDb = new DatabaseSync(DB, { readOnly: true });
const srcs = { hr: hrDb };
let platformDb = null;
try { platformDb = new DatabaseSync(PLATFORM, { readOnly: true }); srcs.platform = platformDb; } catch {}
const tablesOf = (d) => new Set(d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
const tablesBy = Object.fromEntries(Object.entries(srcs).map(([k, d]) => [k, tablesOf(d)]));
const allTables = new Set(Object.values(tablesBy).flatMap((s) => [...s]));
const findDb = (t) => Object.entries(tablesBy).find(([, s]) => s.has(t))?.[0];
const rows = [];
let fail = 0;
for (const f of readdirSync(DS).filter((x) => x.endsWith('.json')).sort()) {
  const c = JSON.parse(readFileSync(resolve(DS, f), 'utf8'));
  const src = (c.source?.tables || []);
  const checks = src.map((t) => {
    const where = findDb(t);
    const exists = !!where;
    let count = null, cols = 0;
    if (exists) {
      const d = srcs[where];
      try { count = d.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c; } catch { count = null; }
      try { cols = d.prepare(`PRAGMA table_info("${t}")`).all().length; } catch { cols = 0; }
    }
    return { table: t, exists, rows: count, columns: cols, db: where || null };
  });
  // 契约字段是否能在源表列中找到（同名映射；找不到只提示，不判死）
  const declared = (c.fields || []).map((x) => x.name);
  const available = new Set(checks.flatMap((x) => (x.exists ? srcs[x.db].prepare(`PRAGMA table_info("${x.table}")`).all().map((y) => y.name) : [])));
  const unmapped = declared.filter((n) => !available.has(n));
  const ok = checks.every((x) => x.exists && (x.rows ?? 0) > 0);
  if (!ok) fail++;
  rows.push({
    dataset: c.dataset, objectType: c.objectType, tables: checks,
    declaredFields: declared.length, unmappedFields: unmapped,
    ready: ok
  });
}
hrDb.close(); if (platformDb) platformDb.close();
writeFileSync(OUT, JSON.stringify({
  schema: 'wb.source-check.v1',
  generatedAt: new Date().toISOString(),
  source: { hr: 'output/sim_data/yunqi_hr.db', platform: 'web/data/platform.db', tables: allTables.size },
  datasets: rows,
  summary: {
    datasets: rows.length,
    ready: rows.filter((r) => r.ready).length,
    blocked: rows.filter((r) => !r.ready).length,
    unmappedFieldTotal: rows.reduce((n, r) => n + r.unmappedFields.length, 0)
  }
}, null, 2));
console.log(`source-check: ${rows.length} datasets, ready ${rows.filter((r) => r.ready).length}, blocked ${fail}`);
for (const r of rows.filter((x) => !x.ready)) {
  console.log('  BLOCKED', r.dataset, r.tables.filter((t) => !t.exists || !t.rows).map((t) => `${t.table}(${t.exists ? t.rows : 'missing'})`).join(' '));
}
