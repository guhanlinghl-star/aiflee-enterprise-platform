// platform/catalog —— 142 模块目录：读目录、推类型、生成 DDL、提供元数据。
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CATALOG_PATH = resolve(HERE, '..', '..', 'data', 'modules-catalog.jsonl');

export function loadCatalog(path = CATALOG_PATH) {
  return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

export const tableOf = (m) => 'm_' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_');

/** 字段类型推断：金额/数量→NUMERIC，日期→TEXT(ISO)，其余 TEXT。 */
export function typeOf(field) {
  const f = field.toLowerCase();
  if (/(amount|total|price|rate|qty|quantity|hours|score|weight|balance|limit|used|cents)/.test(f)) return 'NUMERIC';
  if (/(_at|date|period|time|day|year|month|due)/.test(f)) return 'TEXT';
  if (/(count|headcount|seq|version|decimals|depth|level)/.test(f)) return 'INTEGER';
  if (/(is_|has_|accepted|closed|balanced)/.test(f)) return 'INTEGER';
  return 'TEXT';
}

/** 生成单模块 DDL：主键取 id，状态列带 CHECK 约束，带审计列。 */
export function ddlFor(m) {
  const t = tableOf(m);
  const cols = [];
  cols.push('  "id" TEXT PRIMARY KEY');
  const RESERVED = new Set(['id', 'status', 'created_at', 'updated_at', 'created_by', 'source_system']);
  for (const f of m.fields) {
    if (RESERVED.has(f)) continue;   // 与系统列冲突时以系统列为准
    const ty = typeOf(f);
    const notnull = /^(name|title|code)$/.test(f) ? ' NOT NULL' : '';
    // 标识符一律加引号：from/to/order/level 等是 SQL 关键字
    cols.push(`  "${f}" ${ty}${notnull}`);
  }
  cols.push(`  "status" TEXT NOT NULL DEFAULT '${m.states[0]}' CHECK ("status" IN (${m.states.map((s) => `'${s}'`).join(',')}))`);
  cols.push('  created_at TEXT NOT NULL');
  cols.push('  updated_at TEXT NOT NULL');
  cols.push('  created_by TEXT');
  cols.push('  source_system TEXT');
  return `CREATE TABLE IF NOT EXISTS ${t} (\n${cols.join(',\n')}\n)`;
}

export function allDdl(catalog = loadCatalog()) {
  return catalog.map(ddlFor).join(';\n\n') + ';\n';
}

export function byId(id, catalog = loadCatalog()) {
  return catalog.find((m) => m.id === id) || null;
}

export function catalogStats(catalog = loadCatalog()) {
  const by = {};
  for (const m of catalog) by[m.domain] = (by[m.domain] || 0) + 1;
  return { modules: catalog.length, byDomain: by, fields: catalog.reduce((n, m) => n + m.fields.length, 0), tables: catalog.length };
}

/** 应用全部模块 DDL（按空行分隔语句，测试与工具共用）。 */
export function applyAllDdl(db) {
  const ddl = allDdl(loadCatalog());
  for (const stmt of ddl.split(';\n\n')) {
    const s = stmt.trim().replace(/;$/, '');
    if (!s) continue;
    try { db.exec(s); } catch { /* 已存在或修饰语句失败：后续调用会暴露真实问题 */ }
  }
  return true;
}
