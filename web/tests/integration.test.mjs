import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../lib/platform/db.mjs';
import { loadManifest, ingest, shadowReconcile, runs, DDL, replayShadow, evidenceBundle, sealedEvidence } from '../lib/integration/connector.mjs';
import { MANIFESTS } from '../lib/integration/manifests.mjs';

function db() { const d = open(':memory:'); for (const s of DDL) d.exec(s); return d; }
function manifestOf(id) {
  const file = join(tmpdir(), 'm-' + id + '.json');
  writeFileSync(file, JSON.stringify(MANIFESTS.find((m) => m.id === id)));
  return loadManifest(file);
}

test('manifest：合法通过；read_only 声明可写字段被拒', () => {
  assert.equal(manifestOf('hr-employees').ok, true);
  const file = join(tmpdir(), 'bad.json');
  writeFileSync(file, JSON.stringify({ id: 'bad', mode: 'read_only', channel: 'file_json', objects: [{ name: 'x', external_key: 'k', writable_fields: ['v'] }] }));
  const r = loadManifest(file);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('不得声明可写字段')));
});

test('HR 只读接入：8 行全收，人数对账通过', () => {
  const d = db();
  const { manifest } = manifestOf('hr-employees');
  const r = ingest(d, { manifest, sourceFile: 'hr-employees.json', recon: { tolerance: 0 } });
  assert.equal(r.status, 'ok');
  assert.equal(r.rows_in, 8);
  assert.equal(r.rows_out, 8);
  const sh = shadowReconcile(d, { runId: r.runId, recon: { id: 'R-EMP-01', dimensions: ['在职人数'], tolerance: 0 } });
  assert.equal(sh.ok, true);
  assert.equal(sh.items[0].source, 8);
  assert.equal(sh.items[0].computed, 8);
  d.close();
});

test('ERP 只读接入：行数与金额双对账通过', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const r = ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: { tolerance: 0.01 } });
  assert.equal(r.status, 'ok');
  assert.equal(r.rows_in, 6);
  assert.equal(r.amount_src, 186000);
  assert.equal(r.amount_dst, 186000);
  const sh = shadowReconcile(d, { runId: r.runId, recon: { id: 'R-PO-01', dimensions: ['订单数', '订单金额合计'], tolerance: 0.01 } });
  assert.equal(sh.ok, true);
  assert.equal(sh.items.length, 2);
  d.close();
});

test('对账失败可检出：源声明与明细不一致 → mismatch', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const bad = join(tmpdir(), 'bad-src.json');
  writeFileSync(bad, JSON.stringify({ declared: { count: 6, amount_total: 999999 }, rows: [{ po_no: 'P1', supplier_id: 'S1', amount: 1 }] }));
  const r = ingest(d, { manifest, sourceFile: bad, recon: { tolerance: 0.01 } });
  assert.notEqual(r.status, 'ok');
  d.close();
});

test('缺字段的行被拒收并计入 rows_rejected', () => {
  const d = db();
  const { manifest } = manifestOf('hr-employees');
  const f = join(tmpdir(), 'hr-bad.json');
  writeFileSync(f, JSON.stringify({ declared: { count: 2 }, rows: [{ employee_id: 'E1', name: 'A', status: 'active' }, { employee_id: 'E2', status: 'active' }] }));
  const r = ingest(d, { manifest, sourceFile: f, recon: {} });
  assert.equal(r.rows_rejected, 1);
  assert.equal(r.status, 'partial_rejected');
  d.close();
});

// ---------------- G04 失败语义：一律 block ----------------
test('G04 缺源文件 → blocked:source_missing', () => {
  const d = db();
  const { manifest } = manifestOf('hr-employees');
  const r = ingest(d, { manifest, sourceFile: 'no-such-file.json', recon: {} });
  assert.equal(r.status, 'blocked');
  assert.equal(r.blocked, 'source_missing');
  d.close();
});

test('G04 缺声明 → blocked:declaration_missing', () => {
  const d = db();
  const { manifest } = manifestOf('hr-employees');
  const p = join(tmpdir(), 'no-decl.json');
  writeFileSync(p, JSON.stringify({ rows: [{ employee_id: 'E1', name: 'A', status: 'active' }] }));
  const r = ingest(d, { manifest, sourceFile: p, recon: {} });
  assert.equal(r.blocked, 'declaration_missing');
  d.close();
});

test('G04 部分拉取 → blocked:incomplete_fetch', () => {
  const d = db();
  const { manifest } = manifestOf('hr-employees');
  const p = join(tmpdir(), 'partial.json');
  writeFileSync(p, JSON.stringify({ declared: { count: 99 }, rows: [{ employee_id: 'E1', name: 'A', status: 'active' }] }));
  const r = ingest(d, { manifest, sourceFile: p, recon: {} });
  assert.equal(r.blocked, 'incomplete_fetch');
  assert.equal(r.detail.declared, 99);
  d.close();
});

test('G04 字段漂移 → blocked:field_drift', () => {
  const d = db();
  const { manifest } = manifestOf('hr-employees');
  const p = join(tmpdir(), 'drift.json');
  writeFileSync(p, JSON.stringify({ declared: { count: 1 }, rows: [{ emp_no: 'E1', full_name: 'A', state: 'active' }] }));
  const r = ingest(d, { manifest, sourceFile: p, recon: {} });
  assert.equal(r.blocked, 'field_drift');
  d.close();
});

test('G04 阻断进审计链（可追）', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const before = d.prepare('SELECT COUNT(*) c FROM intake_run').get().c;
  ingest(d, { manifest, sourceFile: 'missing.json', recon: {} });
  assert.equal(d.prepare('SELECT COUNT(*) c FROM intake_run').get().c, before + 1);
  const row = d.prepare("SELECT * FROM intake_run ORDER BY started_at DESC LIMIT 1").get();
  assert.equal(row.status, 'blocked');
  d.close();
});

// ---------------- Opus 审计要求：负对照 + 范围护栏 + 修订留痕 ----------------
function srcFile(name, doc) { const p = join(tmpdir(), name); writeFileSync(p, JSON.stringify(doc)); return p; }

test('负对照：漏一行 → count 对账必须报出差额 -1', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const p = srcFile('neg-drop.json', { declared: { count: 6, amount_total: 186000 }, rows: [
    { po_no: 'P1', supplier_id: 'S1', amount: 1000 }, { po_no: 'P2', supplier_id: 'S1', amount: 2000 },
    { po_no: 'P3', supplier_id: 'S1', amount: 3000 }, { po_no: 'P4', supplier_id: 'S1', amount: 4000 },
    { po_no: 'P5', supplier_id: 'S1', amount: 5000 }
  ] });
  const r = ingest(d, { manifest, sourceFile: p, recon: {} });
  assert.equal(r.blocked, 'incomplete_fetch');
  assert.equal(r.detail.fetched, 5);
  assert.equal(r.detail.declared, 6);
  d.close();
});

test('负对照：改一个金额 → amount 对账必须差出具体数', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const p = srcFile('neg-amt.json', { declared: { count: 2, amount_total: 3000 }, rows: [
    { po_no: 'P1', supplier_id: 'S1', amount: 1000 }, { po_no: 'P2', supplier_id: 'S1', amount: 1999 }
  ] });
  const r = ingest(d, { manifest, sourceFile: p, recon: { tolerance: 0.01 } });
  assert.equal(r.status, 'mismatch');
  assert.equal(r.amount_src, 3000);
  assert.equal(r.amount_dst, 2999);
  d.close();
});

test('负对照：重复一行 → count 不符必须拦', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const row = { po_no: 'P1', supplier_id: 'S1', amount: 1000 };
  const p = srcFile('neg-dup.json', { declared: { count: 1, amount_total: 1000 }, rows: [row, row] });
  const r = ingest(d, { manifest, sourceFile: p, recon: { tolerance: 0.01 } });
  assert.equal(r.status, 'mismatch');
  d.close();
});

test('范围护栏：币种/期间不符 → blocked:out_of_scope', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const p = srcFile('scope-bad.json', { meta: { currency: 'USD', period: '2026-10' }, declared: { count: 1, amount_total: 1 }, rows: [{ po_no: 'P1', supplier_id: 'S1', amount: 1 }] });
  const r = ingest(d, { manifest, sourceFile: p, recon: { scope: { currency: 'CNY', period: '2026-11' } } });
  assert.equal(r.blocked, 'out_of_scope');
  assert.equal(r.detail.mismatch.length, 2);
  d.close();
});

test('修订留痕：同外部键金额变化 → intake_revision 记 old/new', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const p1 = srcFile('rev-a.json', { declared: { count: 1, amount_total: 1000 }, rows: [{ po_no: 'P9', supplier_id: 'S1', amount: 1000 }] });
  ingest(d, { manifest, sourceFile: p1, recon: {} });
  const p2 = srcFile('rev-b.json', { declared: { count: 1, amount_total: 1200 }, rows: [{ po_no: 'P9', supplier_id: 'S1', amount: 1200 }] });
  ingest(d, { manifest, sourceFile: p2, recon: {} });
  const rev = d.prepare('SELECT * FROM intake_revision WHERE ext_key=? AND field=?').all('P9', 'amount');
  assert.equal(rev.length, 1);
  assert.equal(rev[0].old_value, '1000');
  assert.equal(rev[0].new_value, '1200');
  d.close();
});

// ---------------- 独立控制数（跨通道）+ 只读证明 + 恢复重放 ----------------
import { loadControl, reconcileControl, DDL as CDDL } from '../lib/integration/control.mjs';
import { fingerprint, withReadOnlyGuard, violations } from '../lib/integration/guard.mjs';
import * as auditMod from '../lib/platform/audit.mjs';

test('独立控制数：明细通道与总账控制通道一致 → diff 0', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const run = ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: {} });
  const { doc, sha256 } = loadControl('erp-gl-control.json');
  const signed = signControlAsymmetric({ controlId: 'CTL-PO-01', values: doc.values, tolerance: doc.tolerance, period: '2026-11', signer: '张敏', identity: loadOrCreateIdentity('t-ctl') });
  const r = reconcileControl(d, { runId: run.runId, control: { ...signed, file: 'erp-gl-control.json', sha256 }, controlId: 'CTL-PO-01', dimensions: ['订单数', '金额合计'] });
  assert.equal(r.ok, true);
  assert.equal(r.items[0].detail, 6);
  assert.equal(r.items[0].control, 6);
  assert.equal(r.items[1].diff, 0);
  assert.ok(r.sha256);
  d.close();
});

test('独立控制数：控制数被改 → 跨通道对账必须报出差额', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const run = ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: {} });
  const { doc, sha256 } = loadControl('erp-gl-control.json');
  // 未签署的控制数必须被拒（防止控制数被随手改）
  assert.throws(() => reconcileControl(d, { runId: run.runId, control: { ...doc, file: 'erp-gl-control.json', sha256 }, controlId: 'CTL-UNSIGNED', dimensions: ['金额合计'] }), /未签署/);
  // 已签署但控制数值与签名不一致 → 坏签被拒
  const signed = signControlAsymmetric({ controlId: 'CTL-PO-BAD', values: doc.values, tolerance: doc.tolerance, period: '2026-11', signer: '张敏', identity: loadOrCreateIdentity('t-ctl') });
  const bad = { ...signed, values: { count: 6, amount_total: 190000 }, file: 'erp-gl-control.json', sha256 };
  assert.throws(() => reconcileControl(d, { runId: run.runId, control: bad, controlId: 'CTL-PO-BAD', dimensions: ['金额合计'] }), /签名无效/);
  // 签署正确的控制数才允许对账，且能被算出差额
  const okCtl = signControlAsymmetric({ controlId: 'CTL-PO-OK', values: { count: 6, amount_total: 190000 }, tolerance: doc.tolerance, period: '2026-11', signer: '张敏', identity: loadOrCreateIdentity('t-ctl') });
  const r = reconcileControl(d, { runId: run.runId, control: { ...okCtl, file: 'erp-gl-control.json', sha256 }, controlId: 'CTL-PO-OK', dimensions: ['金额合计'] });
  assert.equal(r.ok, false);
  assert.equal(r.items[0].diff, -4000);
  d.close();
});

test('只读证明：接入不改业务表 → 指纹一致；写业务表 → 抛 read_only_violation', () => {
  const d = db();
  const { manifest } = manifestOf('hr-employees');
  const { guard } = withReadOnlyGuard(d, () => ingest(d, { manifest, sourceFile: 'hr-employees.json', recon: {} }));
  assert.equal(guard.violated, false);
  assert.throws(() => withReadOnlyGuard(d, () => { d.prepare("UPDATE employee SET name='x' WHERE 1=0").run(); d.prepare('INSERT INTO account (code,name,type) VALUES (?,?,?)').run('9999', '违规', 'asset'); }), /只读违规/);
  d.close();
});

test('恢复重放：shadow_result 以稳定 ID 写入，重放结果逐项相同', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const run = ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: {} });
  const recon = { id: 'R-PO-01', dimensions: ['订单数', '订单金额合计'], tolerance: 0.01 };
  const a = shadowReconcile(d, { runId: run.runId, recon });
  const rowsA = d.prepare('SELECT id,dimension,source_value,computed_value,diff,passed FROM shadow_result WHERE run_id=? ORDER BY dimension').all(run.runId);
  shadowReconcile(d, { runId: run.runId, recon });
  const rowsB = d.prepare('SELECT id,dimension,source_value,computed_value,diff,passed FROM shadow_result WHERE run_id=? ORDER BY dimension').all(run.runId);
  assert.deepEqual(rowsA, rowsB);
  assert.equal(rowsA.length, 2);
  d.close();
});

test('恢复：仅凭暂存重放，不重新拉源，结果与首次一致', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const run = ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: {} });
  const recon = { id: 'R-PO-01', dimensions: ['订单数', '订单金额合计'], tolerance: 0.01 };
  const first = shadowReconcile(d, { runId: run.runId, recon });
  const re = replayShadow(d, { runId: run.runId, recon });
  assert.equal(re.recovered, true);
  assert.equal(re.source_refetched, false);
  assert.equal(re.staged_rows, run.rows_in);
  assert.deepEqual(re.items.map((x) => x.diff), first.items.map((x) => x.diff));
  assert.equal(re.ok, true);
  d.close();
});

test('证据包：一次接入的 run/shadow/control/revision 可打包并给哈希', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const run = ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: {} });
  shadowReconcile(d, { runId: run.runId, recon: { id: 'R-PO-01', dimensions: ['订单数'], tolerance: 0 } });
  const b = evidenceBundle(d, { runId: run.runId });
  assert.ok(b.sha256);
  assert.ok(b.items >= 1);
  assert.equal(b.bundle.run.run_id, run.runId);
  d.close();
});

// ---------------- 单位/格式漂移 · 快照截止 · PII 落库脱敏 · 签署验签 ----------------
import { parseAmount, checkUnitConsistency } from '../lib/integration/normalize.mjs';
import { signControl, verifyControl, checkSnapshot, maskForStaging } from '../lib/integration/signoff.mjs';

test('单位：千分位/括号负数/万元 都能归一', () => {
  assert.equal(parseAmount('1,000.00').value, 1000);
  assert.equal(parseAmount('(500)').value, -500);
  assert.equal(parseAmount('12', '万元').value, 120000);
  assert.equal(parseAmount('abc').ok, false);
});

test('单位：混用单位 → blocked:mixed_units（不再静默通过）', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const p = srcFile('mixed-unit.json', { declared: { count: 2, amount_total: 2000 }, meta: { unit: '元' }, rows: [
    { po_no: 'P1', supplier_id: 'S1', amount: 1000, amount_unit: '元' },
    { po_no: 'P2', supplier_id: 'S1', amount: 1, amount_unit: '万元' }
  ] });
  const r = ingest(d, { manifest, sourceFile: p, recon: {} });
  assert.equal(r.blocked, 'mixed_units');
  assert.deepEqual(r.detail.units.sort(), ['万元', '元']);
  d.close();
});

test('金额不可解析 → blocked:amount_unparseable', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const p = srcFile('bad-amt.json', { declared: { count: 1, amount_total: 1 }, rows: [{ po_no: 'P1', supplier_id: 'S1', amount: '一百元' }] });
  const r = ingest(d, { manifest, sourceFile: p, recon: {} });
  assert.equal(r.blocked, 'amount_unparseable');
  d.close();
});

test('快照截止：导出过晚（跨期补录）→ blocked:stale_snapshot', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const p = srcFile('stale.json', { declared: { count: 1, amount_total: 100 }, meta: { exportedAt: '2026-12-20T10:00:00+08:00', periodEnd: '2026-11-30' }, rows: [{ po_no: 'P1', supplier_id: 'S1', amount: 100 }] });
  const r = ingest(d, { manifest, sourceFile: p, recon: {} });
  assert.equal(r.blocked, 'stale_snapshot');
  d.close();
});

test('PII 落库脱敏：staging 只有掩码与哈希，无原值', () => {
  const d = db();
  const { manifest } = manifestOf('hr-employees');
  const p = srcFile('pii.json', { declared: { count: 1 }, rows: [{ employee_id: 'E9', name: '张三', status: 'active', mobile: '13800000000', salary: 20000 }] });
  const r = ingest(d, { manifest, sourceFile: p, recon: {} });
  const row = JSON.parse(d.prepare('SELECT payload_json FROM intake_stage WHERE ext_key=?').get('E9').payload_json);
  assert.equal(row.mobile, '***');
  assert.equal(row.salary, '***');
  assert.ok(row.mobile_hash && row.mobile_hash.length === 24, '应为带密钥 HMAC 的 24 位');
  assert.ok(!JSON.stringify(row).includes('13800000000'));
  assert.ok(r.masked_fields >= 2);
  d.close();
});

test('签署：控制数签名可验签，改动即失效', () => {
  const signed = signControl({ controlId: 'CTL-1', values: { count: 6, amount_total: 186000 }, tolerance: 0.01, period: '2026-11', signer: '张敏' });
  assert.equal(verifyControl(signed).ok, true);
  assert.equal(verifyControl({ ...signed, values: { count: 6, amount_total: 1 } }).ok, false);
  assert.equal(verifyControl({ ...signed, tolerance: 99 }).ok, false);
  assert.equal(verifyControl({}).reason, 'missing_signature');
});

test('快照检查函数：正常/过晚/过早三态', () => {
  assert.equal(checkSnapshot({ exportedAt: '2026-11-30T21:00:00+08:00', periodEnd: '2026-11-30' }).ok, true);
  assert.equal(checkSnapshot({ exportedAt: '2026-12-20T21:00:00+08:00', periodEnd: '2026-11-30' }).reason, 'stale_snapshot');
  assert.equal(checkSnapshot({ exportedAt: '2026-11-10T21:00:00+08:00', periodEnd: '2026-11-30' }).reason, 'snapshot_before_period_end');
});

test('量级：2000 行整月单据，接入+影子+控制数全部通过且行数落齐', () => {
  const d = db();
  const N = 2000; const rows = []; let total = 0;
  for (let i = 0; i < N; i++) { const a = 100 + (i % 9900); total += a; rows.push({ po_no: 'SP' + i, supplier_id: 'S' + (i % 20), amount: a }); }
  const p = srcFile('scale2k.json', { declared: { count: N, amount_total: total }, rows });
  const { manifest } = manifestOf('erp-purchase-orders');
  const r = ingest(d, { manifest, sourceFile: p, recon: { tolerance: 0.01 } });
  assert.equal(r.status, 'ok');
  assert.equal(r.rows_out, N);
  assert.equal(r.amount_dst, total);
  assert.equal(d.prepare('SELECT COUNT(*) c FROM intake_stage WHERE run_id=?').get(r.runId).c, N);
  const sh = shadowReconcile(d, { runId: r.runId, recon: { id: 'R-2K', dimensions: ['订单数', '订单金额合计'], tolerance: 0.01 } });
  assert.equal(sh.ok, true);
  d.close();
});

// ---------------- 恢复演练：备份 → 销毁 → 恢复 → 校验 ----------------
import { verifyAnchorRow } from '../lib/platform/audit.mjs';

test('恢复演练脚本可跑通，RTO 与 9 项校验全部通过', () => {
  const out = execFileSync('node', ['scripts/ops/dr-drill.mjs'], { encoding: 'utf8', env: { ...process.env, AIFLEE_BACKUP_PASSPHRASE: 'dev-pass', AIFLEE_KEEP_DRILL: '0', AIFLEE_ANCHOR_FILE: join(tmpdir(), 'no-anchor-file.jsonl') } });
  const j = JSON.parse(out.slice(out.indexOf('{')));
  const bad = j.checks.filter((c) => !c.ok).map((c) => c.name + ':' + c.error);
  assert.deepEqual(bad, []);
  assert.equal(j.ok, true);
  assert.ok(j.rtoMs >= 0 && j.rtoMs < 60000, 'RTO 应在秒级：' + j.rtoMs);
  assert.ok(j.backupBytes > 100000, '备份应有实际内容');
});

test('锚点校验：单行签名可验，篡改即失效', () => {
  const row = { head_hash: 'a'.repeat(64), entries: 10, signature: 'deadbeef' };
  assert.equal(verifyAnchorRow(row).ok, false);
  assert.equal(verifyAnchorRow(null).reason, 'anchor_missing');
});

// ---------------- Ed25519 非对称签署 ----------------
import { loadOrCreateIdentity, signControlAsymmetric, verifyControlAsymmetric, signerCard } from '../lib/integration/signoff.mjs';

test('非对称签署：私钥签、公钥验；改控制数/容差即失效', () => {
  const id = loadOrCreateIdentity('t-signer');
  const signed = signControlAsymmetric({ controlId: 'CTL-ED-1', values: { count: 6, amount_total: 186000 }, tolerance: 0.01, period: '2026-11', signer: '张敏', identity: id });
  assert.equal(signed.alg, 'Ed25519');
  assert.equal(verifyControlAsymmetric(signed).ok, true);
  assert.equal(verifyControlAsymmetric({ ...signed, values: { count: 6, amount_total: 1 } }).ok, false);
  assert.equal(verifyControlAsymmetric({ ...signed, tolerance: 99 }).ok, false);
});

test('非对称签署：换一把公钥验签必须失败（不能冒充）', () => {
  const id = loadOrCreateIdentity('t-signer');
  const other = loadOrCreateIdentity('t-attacker');
  const signed = signControlAsymmetric({ controlId: 'CTL-ED-2', values: { count: 1, amount_total: 1 }, tolerance: 0, period: '2026-11', signer: '张敏', identity: id });
  const v = verifyControlAsymmetric(signed, { publicKey: other.publicPem });
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'key_fingerprint_mismatch');
});

test('非对称签署：公钥卡可分发，含指纹；HMAC 签不能冒充非对称', () => {
  const id = loadOrCreateIdentity('t-signer');
  const card = signerCard(id);
  assert.equal(card.alg, 'Ed25519');
  assert.ok(card.keyFingerprint.length === 32);
  assert.ok(card.publicKey.includes('BEGIN PUBLIC KEY'));
  const hmac = signControl({ controlId: 'X', values: { count: 1 }, tolerance: 0, period: '2026-11', signer: 'a' });
  assert.equal(verifyControlAsymmetric(hmac).reason, 'alg_not_asymmetric');
});

test('证据包：附签署人卡 + 逐条验签结论 + 封包哈希', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const run = ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: {} });
  for (const s of CDDL) d.exec(s);
  const { doc, sha256 } = loadControl('erp-gl-control.json');
  const signedCtl = signControlAsymmetric({ controlId: 'CTL-SEAL', values: doc.values, tolerance: doc.tolerance, period: '2026-11', signer: '张敏', identity: loadOrCreateIdentity('t-sealer') });
  reconcileControl(d, { runId: run.runId, control: { ...signedCtl, sha256 }, controlId: 'CTL-SEAL', dimensions: ['订单数'] });
  const id = loadOrCreateIdentity('t-sealer');
  const sealed = sealedEvidence(d, { runId: run.runId, signoff: { card: signerCard(id), publicKey: id.publicPem, verifyControlAsymmetric } });
  assert.ok(sealed.sealedSha256);
  assert.equal(sealed.signerCard.alg, 'Ed25519');
  d.close();
});

test('只读违规：抛错 + 落 read_only_violation 审计记录', () => {
  const d = db();
  const { verifyChain } = auditMod;
  const before = verifyChain(d).entries;
  assert.throws(() => withReadOnlyGuard(d, () => {
    d.prepare('INSERT INTO account (code,name,type) VALUES (?,?,?)').run('8888', '违规科目', 'asset');
  }), /只读违规/);
  const rows = d.prepare("SELECT * FROM audit_log WHERE action='read_only_violation'").all();
  assert.equal(rows.length, 1);
  assert.ok(verifyChain(d).entries > before);
  const payload = JSON.parse(rows[0].payload_json);
  assert.ok(Array.isArray(payload.tables) && payload.tables.length > 0);
  d.close();
});

// ---------------- 逐行溯源 + 保留期执行 ----------------
import { traceRow, explainShadow } from '../lib/integration/connector.mjs';
import { plan, execute, verifyLedgerIntact } from '../lib/platform/retention.mjs';

test('溯源：从批次追到源文件/行号/规则版本，并可解释某个对账数字', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  const run = ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: {} });
  shadowReconcile(d, { runId: run.runId, recon: { id: 'R-PO-01', dimensions: ['订单数'], tolerance: 0 } });
  const t = traceRow(d, { runId: run.runId, extKey: 'PO0001' });
  assert.equal(t.rows.length, 1);
  assert.equal(t.rows[0].row_index, 0);
  assert.ok(t.source.ruleVersion);
  assert.ok(t.rows[0].source_file);
  assert.ok(t.rows[0].source_sha256);
  const e = explainShadow(d, { runId: run.runId, dimension: 'count' });
  assert.equal(e.computed, 6);
  assert.ok(e.contributingRows >= 1);
  d.close();
});

test('保留期：账本永不删除，可重建的暂存才可清理', () => {
  const d = db();
  const p = plan(d);
  assert.equal(p.ok, true);
  assert.ok(p.items.every((i) => i.kind !== 'ledger' || i.action === 'keep_forever'));
  assert.equal(p.ledgerNeverDeleted, 3);
  assert.throws(() => execute(d, { approve: false }), /未批准/);
});

test('保留期：执行清理后账本行数不变，且进审计', () => {
  const d = db();
  const { manifest } = manifestOf('erp-purchase-orders');
  ingest(d, { manifest, sourceFile: 'erp-pos.json', recon: {} });
  const before = verifyLedgerIntact(d);
  const asOf = new Date(Date.now() + 3650 * 86400000).toISOString();
  const out = execute(d, { approve: true, asOf });
  const after = verifyLedgerIntact(d);
  assert.deepEqual(before.counts.voucher, after.counts.voucher);
  assert.deepEqual(before.counts.voucher_line, after.counts.voucher_line);
  // 清理动作本身要留痕，所以审计链只增不减
  assert.equal(after.counts.audit_log, before.counts.audit_log + 1);
  assert.ok(after.ok);
  assert.ok(Array.isArray(out.done));
  const rows = d.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='retention.purge'").get().c;
  assert.equal(rows, 1);
  d.close();
});

// ---------------- 密钥吊销 + 试点准出自检 ----------------
import { registerKey, revokeKey, loadRegistry, revokedFingerprints } from '../lib/integration/signoff.mjs';
import { execFileSync } from 'node:child_process';

test('吊销：吊销后历史签署验签失败，理由为 key_revoked', () => {
  const id = loadOrCreateIdentity('t-revoke');
  registerKey(id, { employeeId: 'E-REV' });
  const signed = signControlAsymmetric({ controlId: 'C-REV', values: { count: 1 }, tolerance: 0, period: '2026-11', signer: 't-revoke', identity: id });
  assert.equal(verifyControlAsymmetric(signed).ok, true);
  const r = revokeKey({ signer: 't-revoke', reason: 'test' });
  assert.ok(r.revoked >= 1);
  const v = verifyControlAsymmetric(signed);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'key_revoked');
  assert.ok(revokedFingerprints().has(id.fingerprint));
});

test('指数自检：未接真实数据/无 grant 时必须 not_ready，且列出阻塞项', () => {
  // 未就绪时脚本 exit 2，execFileSync 会抛错；结果在 error.stdout 里
  let out = '';
  try { out = execFileSync('node', ['scripts/ops/pilot-gate.mjs'], { encoding: 'utf8' }); }
  catch (e) { out = String(e.stdout || ''); }
  assert.ok(out.includes('{'), '自检脚本应有 JSON 输出');
  const j = JSON.parse(out.slice(out.indexOf('{')));
  assert.equal(j.verdict, 'not_ready');
  assert.ok(j.blockedBy.some((b) => b.startsWith('C1')));
  assert.ok(j.blockedBy.some((b) => b.startsWith('C2')));
  assert.ok(j.items.find((i) => i.id === 'C4' && i.ok), '试点路径契约应为 100%');
  assert.ok(j.items.find((i) => i.id === 'C5' && i.ok), '近期恢复演练应通过');
});

// ---------------- 会议纪要 → 行动项 ----------------
import { createMeeting, confirmActions, getMeeting, extract } from '../lib/collab/meeting.mjs';

test('会议抽取：决议 / 行动项 / 待确认 三分类，带行号与置信度', () => {
  const r = extract('决定下月起采购超 5 万走财务复核。\n李强负责整理清单，本周五提交。\n外包方案下次讨论再议。');
  assert.equal(r.decisions.length, 1);
  assert.equal(r.actions.length, 1);
  assert.equal(r.pending.length, 1);
  assert.ok(r.actions[0].owner && r.actions[0].due);
  assert.ok(r.actions[0].confidence >= 0.5);
});

test('会议落库：转写哈希留痕，未确认行动项不派活', () => {
  const d = db();
  const r = createMeeting(d, { title: 'T', transcript: '决定 X。\n李强负责 Y，本周五提交。' });
  assert.ok(r.sha256 && r.sha256.length === 64);
  const g = getMeeting(d, r.meetingId);
  assert.equal(g.actions[0].status, 'proposed');
  // 任务表可能尚未建，用 try 判空
  let tasks = 0; try { tasks = d.prepare('SELECT COUNT(*) c FROM m_sc_22').get().c; } catch {}
  assert.equal(tasks, 0);
  d.close();
});

test('会议确认：勾选的行动项生成任务并置 confirmed，其余 dismissed', () => {
  const d = db();
  const r = createMeeting(d, { title: 'T2', transcript: '决定 A。\n李强负责 B，本周五提交。\n王芳跟进 C。' });
  const g = getMeeting(d, r.meetingId);
  assert.ok(g.actions.length >= 2);
  const out = confirmActions(d, { meetingId: r.meetingId, actionIds: [g.actions[0].action_id] });
  assert.equal(out.confirmed, 1);
  assert.ok(out.dismissed >= 1);
  assert.equal(d.prepare('SELECT COUNT(*) c FROM m_sc_22').get().c, 1);
  const after = getMeeting(d, r.meetingId);
  assert.equal(after.meeting.status, 'published');
  d.close();
});

// ---------------- 会议音频：上传即落盘，能力不足时明说 ----------------
import { saveAudio, getAudio, purgeExpiredAudio, canTranscribeLocally, DDL as ADDL } from '../lib/collab/audio.mjs';

test('音频：上传落盘 + sha256 + 保留期；无 ASR 时状态为 unsupported 并给出原因', async () => {
  const d = db();
  const cap = canTranscribeLocally();
  assert.equal(cap.available, false);
  assert.ok(typeof cap.reason === 'string' && cap.reason.length > 0);
  assert.ok(Array.isArray(cap.hints) && cap.hints.length >= 2);
  const r = await saveAudio(d, { buffer: Buffer.alloc(2048, 7), name: 'm.wav' });
  assert.equal(r.bytes, 2048);
  assert.equal(r.sha256.length, 64);
  assert.equal(r.status, 'unsupported');
  assert.ok(r.note);
  const g = getAudio(d, r.audioId);
  assert.equal(g.exists, true);
  assert.equal(g.retention_days, 30);
  d.close();
});

test('音频：超过保留期可清理，删除文件但保留会议记录', async () => {
  const d = db();
  const r = await saveAudio(d, { buffer: Buffer.alloc(1024, 1), name: 'x.wav', retentionDays: 7 });
  const out = purgeExpiredAudio(d, { asOf: new Date(Date.now() + 10 * 86400000) });
  assert.equal(out.deleted, 1);
  assert.throws(() => getAudio(d, r.audioId), /音频不存在/);
  d.close();
});

test('音频：空音频被拒；超 200MB 被拒', async () => {
  const d = db();
  await assert.rejects(() => saveAudio(d, { buffer: Buffer.alloc(0) }), /音频为空/);
  await assert.rejects(() => saveAudio(d, { buffer: Buffer.alloc(201 * 1024 * 1024) }), /200MB/);
  d.close();
});
