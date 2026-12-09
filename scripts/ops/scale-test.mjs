// ops/scale-test —— 真实量级压测：生成整月单据量，跑只读接入 + 影子对账 + 跨通道控制数，记录耗时。
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../../web/lib/platform/db.mjs';
import { ingest, shadowReconcile, DDL } from '../../web/lib/integration/connector.mjs';
import { reconcileControl, DDL as CDDL } from '../../web/lib/integration/control.mjs';

const N = Number(process.argv[2] || 10000);
const dir = mkdtempSync(join(tmpdir(), 'aiflee-scale-'));
const rows = [];
let total = 0;
for (let i = 0; i < N; i++) {
  const amount = 100 + ((i * 37) % 9900);
  total += amount;
  rows.push({ po_no: 'PO' + String(i + 1).padStart(6, '0'), supplier_id: 'SUP' + (i % 50), amount, amount_unit: '元' });
}
const file = join(dir, 'scale-po.json');
writeFileSync(file, JSON.stringify({ meta: { periodEnd: '2026-11-30', exportedAt: '2026-11-30T21:00:00+08:00', unit: '元' }, declared: { count: N, amount_total: total }, rows }));

const manifest = { id: 'scale-po', mode: 'read_only', channel: 'file_json',
  objects: [{ name: 'purchase_order', external_key: 'po_no', of_record: 'ERP', writable_fields: [], amount_field: 'amount', required_fields: ['po_no', 'supplier_id', 'amount'] }] };

const db = open(':memory:');
for (const d of DDL) db.exec(d); for (const d of CDDL) db.exec(d);

const t0 = Date.now();
const run = ingest(db, { manifest, sourceFile: file, recon: { tolerance: 0.01 } });
const t1 = Date.now();
const shadow = shadowReconcile(db, { runId: run.runId, recon: { id: 'R-SCALE', dimensions: ['订单数', '订单金额合计'], tolerance: 0.01 } });
const t2 = Date.now();
const control = reconcileControl(db, { runId: run.runId, control: { file: 'scale-control', values: { count: N, amount_total: total }, tolerance: 0.01, sha256: 'x' }, controlId: 'CTL-SCALE', dimensions: ['订单数', '金额合计'] });
const t3 = Date.now();

const out = {
  rows: N,
  ingest_ms: t1 - t0, ingest_rows_per_sec: Math.round(N / ((t1 - t0) / 1000)),
  shadow_ms: t2 - t1, control_ms: t3 - t2,
  status: run.status, rows_out: run.rows_out, rows_rejected: run.rows_rejected,
  amount: { declared: total, computed: run.amount_dst },
  shadow_ok: shadow.ok, control_ok: control.ok,
  db_bytes: (() => { try { return db.prepare('PRAGMA page_count').get().page_count * db.prepare('PRAGMA page_size').get().page_size; } catch { return null; } })(),
  staged_rows: db.prepare('SELECT COUNT(*) c FROM intake_stage WHERE run_id=?').get(run.runId).c,
  ok: run.status === 'ok' && shadow.ok && control.ok && run.amount_dst === total && db.prepare('SELECT COUNT(*) c FROM intake_stage WHERE run_id=?').get(run.runId).c === N
};
console.log(JSON.stringify(out, null, 1));
db.close();
process.exit(out.ok ? 0 : 1);
