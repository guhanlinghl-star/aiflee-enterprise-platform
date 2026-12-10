// ops/onboard-customer —— 客户数据接入一条命令：识别文件 → 归一 → 落暂存 → 对账 → 出接入报告。
// 支持 JSON（{declared, rows}）与 CSV（首行表头）；Excel 请先另存 CSV。
// 用途：客户样本到位后，10 个工作日内可复跑（Opus 条件 1 的机制）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { ingest, shadowReconcile, applyDdl, traceRow } from '../../web/lib/integration/connector.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [file, ...rest] = process.argv.slice(2);
if (!file) { console.error('用法: node scripts/ops/onboard-customer.mjs <file.json|csv> [--connector=erp-purchase-orders] [--control=erp-gl-control.json]'); process.exit(2); }
const opt = Object.fromEntries(rest.filter((x) => x.startsWith('--')).map((x) => x.replace(/^--/, '').split('=')));
const connector = opt.connector || 'erp-purchase-orders';
const controlFile = opt.control || 'erp-gl-control.json';

const p = resolve(process.cwd(), file);
const ext = extname(p).toLowerCase();
let doc;
if (ext === '.json') doc = JSON.parse(readFileSync(p, 'utf8'));
else if (ext === '.csv') {
  const lines = readFileSync(p, 'utf8').trim().split(/\r?\n/);
  const head = lines[0].split(',').map((s) => s.trim());
  const rows = lines.slice(1).filter(Boolean).map((l) => Object.fromEntries(l.split(',').map((v, i) => [head[i], v.trim()])));
  const amount = head.find((h) => /amount|金额/i.test(h));
  const total = amount ? rows.reduce((n, r) => n + Number(String(r[amount]).replace(/[¥￥,\s]/g, '') || 0), 0) : null;
  doc = { declared: { count: rows.length, amount_total: total }, rows };
} else { console.error('仅支持 .json / .csv（Excel 请先另存 CSV）'); process.exit(2); }

const db = open(resolve(ROOT, 'web/data/platform.db'));
applyDdl(db);
const manifest = { id: 'onboard-' + connector, mode: 'read_only', channel: 'file_json',
  objects: [{ name: doc.rows?.[0]?.po_no ? 'purchase_order' : 'record', external_key: doc.rows?.[0]?.po_no ? 'po_no' : (Object.keys(doc.rows?.[0] || {})[0] || 'id'), of_record: 'customer', writable_fields: [], amount_field: doc.rows?.[0]?.amount !== undefined ? 'amount' : undefined, required_fields: Object.keys(doc.rows?.[0] || {}).slice(0, 2) }] };

// 用一个临时 JSON 让 connector 走统一通道
const tmp = resolve(ROOT, 'backups/_onboard_input.json');
mkdirSync(resolve(ROOT, 'backups'), { recursive: true });
writeFileSync(tmp, JSON.stringify(doc));
const run = ingest(db, { manifest, sourceFile: tmp, recon: { tolerance: 0.01 } });
const recon = shadowReconcile(db, { runId: run.runId, recon: { id: 'R-ONBOARD', dimensions: ['订单数', '金额合计'], tolerance: 0.01 } });
const trace = run.status !== 'blocked' ? traceRow(db, { runId: run.runId }) : null;
const report = {
  at: new Date().toISOString(), file: basename(p), bytes: readFileSync(p).length,
  connector, controlFile,
  run: { runId: run.runId, status: run.status, blocked: run.blocked || null, rows_in: run.rows_in, rows_out: run.rows_out, rows_rejected: run.rows_rejected, amount_src: run.amount_src, amount_dst: run.amount_dst },
  reconciliation: recon, provenance: trace ? { source: trace.source, rows: trace.rows.length } : null,
  next: run.status === 'blocked' ? '按 blocked 原因修正导出后重试' : '对账通过后可进入影子比对；控制数需由客户独立签署',
};
writeFileSync(resolve(ROOT, 'backups/onboarding-report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
process.exit(recon.ok && run.status !== 'blocked' ? 0 : 1);
