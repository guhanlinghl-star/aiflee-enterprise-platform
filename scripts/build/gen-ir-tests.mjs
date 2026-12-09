// build/gen-ir-tests —— 由流程 IR 的不变量生成一个共享库的批量断言（不变量不只写在文档）。
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../../web/lib/platform/catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = resolve(ROOT, 'web/data/processes');
const dirs = [DIR, resolve(DIR, 'auto')].filter((d) => existsSync(d));
const catalog = loadCatalog();
const irs = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.ir.json')).map((f) => JSON.parse(readFileSync(resolve(d, f), 'utf8'))));
const checks = [];
for (const ir of irs) {
  for (const o of ir.objects || []) {
    const m = catalog.find((c) => c.id === (o.catalogId || o.id));
    if (!m || m.states.length < 2) continue;
    checks.push({ ir: ir.id, id: m.id, table: 'm_' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_'), states: m.states.map((s) => `'${s}'`).join(',') });
  }
}
const out = `// generated-invariants —— 由 ${irs.length} 份流程 IR 生成 ${checks.length} 条状态域断言。请勿手改。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { applyAllDdl } from '../lib/platform/catalog.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';

const CHECKS = ${JSON.stringify(checks)};

test('IR 生成：${checks.length} 条状态域不变量一次校验', () => {
  const d = open(':memory:');
  applyAllDdl(d);
  seed(d); bootstrapLedger(d); runEtl(d, { instances: [] }); runAllModules(d);
  const bad = [];
  for (const c of CHECKS) {
    try { const r = d.prepare(\`SELECT COUNT(*) c FROM "\${c.table}" WHERE status NOT IN (\${c.states})\`).get().c; if (r) bad.push(c.id + ': ' + r); }
    catch (e) { bad.push(c.id + ': ' + e.message); }
  }
  d.close();
  assert.deepEqual(bad, [], '越界状态：' + JSON.stringify(bad.slice(0, 5)));
});
`;
writeFileSync(resolve(ROOT, 'web/tests/generated-invariants.test.mjs'), out);
console.log(JSON.stringify({ irs: irs.length, generatedTests: checks.length }, null, 1));
