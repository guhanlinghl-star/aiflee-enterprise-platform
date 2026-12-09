// build/gen-schema —— 从 142 模块目录生成 DDL 并落到运行库（幂等）。
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog, allDdl, catalogStats } from '../lib/platform/catalog.mjs';
import { open } from '../lib/platform/db.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const catalog = loadCatalog();
const ddl = allDdl(catalog);
mkdirSync(resolve(ROOT, 'web/generated'), { recursive: true });
writeFileSync(resolve(ROOT, 'web/generated/modules.schema.sql'), '-- 由 modules-catalog.jsonl 生成，请勿手改\n' + ddl);

const db = open();
db.exec('PRAGMA journal_mode=WAL');
for (const stmt of ddl.split(';\n\n').map((s) => s.trim()).filter(Boolean)) {
  try { db.exec(stmt.replace(/;$/, '')); } catch (e) { console.log('SKIP', e.message.slice(0, 60)); }
}
const n = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name LIKE 'm\\_%' ESCAPE '\\'").get().c;
console.log(JSON.stringify({ ...catalogStats(catalog), createdTables: n }, null, 1));
db.close();
