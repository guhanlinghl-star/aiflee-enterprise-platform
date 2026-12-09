// qa/readonly-proof —— 库级只读证明：用只读连接尝试写入，必须被数据库拒绝；并输出证据文件。
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { seed } from '../../web/lib/platform/seed.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'aiflee-ro-'));
const dbPath = join(dir, 'probe.db');
const w = open(dbPath); seed(w); w.close();

const ro = new DatabaseSync(dbPath, { readOnly: true });
const assertions = [];
const tryWrite = (sql, label) => {
  try { ro.prepare(sql).run(); assertions.push({ label, expect: 'permission_denied', observed: 'write_succeeded' }); }
  catch (e) { assertions.push({ label, expect: 'permission_denied', observed: /readonly|read-only|attempt to write/i.test(e.message) ? 'permission_denied' : 'other_error', error: e.message.slice(0, 120) }); }
};
tryWrite("INSERT INTO employee (employee_id,name,org_id,status,hire_date,role) VALUES ('X','x','OU1','active','2026-01-01','employee')", 'INSERT employee');
tryWrite("UPDATE employee SET name='y'", 'UPDATE employee');
tryWrite("DELETE FROM employee", 'DELETE employee');
tryWrite("CREATE TABLE probe (x TEXT)", 'CREATE TABLE');
// 读必须成功
let reads = 0;
try { reads = ro.prepare('SELECT COUNT(*) c FROM employee').get().c; } catch { reads = -1; }
ro.close();

const out = {
  at: new Date().toISOString(),
  database: 'sqlite-local-probe',
  note: '本机 SQLite 只读连接证明；生产需在客户 PostgreSQL 上以只读账号复验（AIFLEE_RO_DSN）',
  readCount: reads,
  assertions,
  ok: assertions.every((a) => a.observed === 'permission_denied') && reads >= 0
};
writeFileSync(resolve(ROOT, 'backups/db-readonly-grant.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ok: out.ok, readCount: reads, assertions: out.assertions.map((a) => `${a.label}:${a.observed}`) }, null, 1));
rmSync(dir, { recursive: true, force: true });
process.exit(out.ok ? 0 : 1);
