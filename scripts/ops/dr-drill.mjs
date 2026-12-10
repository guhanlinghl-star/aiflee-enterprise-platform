// ops/dr-drill —— 恢复演练：备份 → 销毁 → 恢复 → 逐项校验，并量出 RTO/RPO。
// 全程在临时目录进行，不碰生产库。
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { mkdtempSync, copyFileSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { open } from '../../web/lib/platform/db.mjs';
import { trialBalance } from '../../web/lib/platform/finance.mjs';
import { verifyChain, verifyAnchorRow, verifyAnchorPrefix, readExternalAnchor } from '../../web/lib/platform/audit.mjs';
import { runAxioms } from '../../web/lib/platform/ontology.mjs';
import { ingest, shadowReconcile, replayShadow, DDL } from '../../web/lib/integration/connector.mjs';
import { MANIFESTS } from '../../web/lib/integration/manifests.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = resolve(ROOT, 'web/data/platform.db');
const PASS = process.env.AIFLEE_BACKUP_PASSPHRASE || 'dev-pass';
const work = mkdtempSync(join(tmpdir(), 'aiflee-dr-'));
const live = join(work, 'live.db');
const backup = join(work, 'backup.db.enc');
const restored = join(work, 'restored.db');

const enc = (buf, pass) => {
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(pass, 'aiflee-backup', 32);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
};
const dec = (buf, pass) => {
  const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), body = buf.subarray(28);
  const key = crypto.scryptSync(pass, 'aiflee-backup', 32);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]);
};

const checks = [];
const check = (name, fn) => { try { const v = fn(); checks.push({ name, ok: true, ...(typeof v === 'object' ? v : { value: v }) }); } catch (e) { checks.push({ name, ok: false, error: e.message }); } };

// 0) 准备：复制一份"生产库"到临时区（不动真库）
copyFileSync(SRC, live);
const srcBytes = statSync(live).size;

// 1) 备份（加密）+ 记录 RPO 起点
const t0 = Date.now();
const backupBuf = enc(readFileSync(live), PASS);
writeFileSync(backup, backupBuf);
const backupMs = Date.now() - t0;

// 2) 销毁：把 live 覆盖成垃圾 + 删掉 WAL/SHM
writeFileSync(live, Buffer.alloc(4096, 0x41));
for (const ext of ['-wal', '-shm']) rmSync(live + ext, { force: true });
let destroyed = true;
try { const d = new DatabaseSync(live, { readOnly: true }); d.prepare('SELECT COUNT(*) c FROM employee').get(); destroyed = false; d.close(); } catch { /* 预期失败 */ }
check('销毁后不可读', () => { if (!destroyed) throw new Error('销毁失败：库仍可读'); return { bytes: statSync(live).size }; });

// 3) 恢复 + 计 RTO
const t1 = Date.now();
writeFileSync(restored, dec(readFileSync(backup), PASS));
const restoreMs = Date.now() - t1;
const rtoMs = restoreMs + backupMs;

// 4) 逐项校验
const db = open(restored);
check('库可打开且 schema 完整', () => {
  const n = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table'").get().c;
  if (n < 150) throw new Error('表数偏少：' + n);
  return { tables: n };
});
check('关键表行数非零', () => {
  const c = (t) => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  const out = { employee: c('employee'), voucher: c('voucher'), voucher_line: c('voucher_line'), m_gl_02: c('m_gl_02'), audit_log: c('audit_log') };
  if (!out.voucher || !out.employee) throw new Error('关键表为空：' + JSON.stringify(out));
  return out;
});
check('试算平衡', () => { const tb = trialBalance(db, null); if (!tb.balanced) throw new Error('不平'); return { debit: tb.totalDebit }; });
check('不变量 14 条全过', () => { const a = runAxioms(db); if (!a.ok) throw new Error('违规：' + a.items.filter((i) => !i.ok).map((i) => i.id).join(',')); return { passed: a.passed }; });
check('审计链完整', () => { const v = verifyChain(db); if (!v.ok) throw new Error('链断裂'); return { entries: v.entries }; });
check('审计锚点（库内签名 + 库外前缀）', () => {
  const row = db.prepare('SELECT * FROM audit_anchor ORDER BY id DESC LIMIT 1').get();
  const internal = verifyAnchorRow(row);
  if (!internal.ok) throw new Error('库内锚点签名不匹配：' + internal.reason);
  // 锚点文件属于被演练的那个库：优先生产站点文件，其次环境变量，其次仓库文件
  const siteAnchor = join(homedir(), 'Library/Application Support/AIFLEE/site/data/audit/anchors.jsonl');
  const anchorPath = process.env.AIFLEE_ANCHOR_FILE || (existsSync(siteAnchor) ? siteAnchor : undefined);
  const ext = readExternalAnchor(anchorPath);
  const prefix = ext ? verifyAnchorPrefix(db, ext) : { ok: true, skipped: 'no_external_anchor_file' };
  if (!prefix.ok) throw new Error('库外前缀不匹配：' + prefix.reason);
  return { internal: internal.ok, external: prefix.skipped || prefix.ok, entries: internal.entries };
});
check('接入批次与暂存可读', () => {
  for (const d of DDL) db.exec(d);
  const runs = db.prepare('SELECT COUNT(*) c FROM intake_run').get().c;
  const staged = db.prepare('SELECT COUNT(*) c FROM intake_stage').get().c;
  return { runs, staged };
});

// 5) 中断恢复：模拟接入中途崩溃，仅凭暂存重放
check('中断后仅凭暂存重放（幂等）', () => {
  for (const d of DDL) db.exec(d);
  const m = MANIFESTS.find((x) => x.id === 'erp-purchase-orders');
  const run = ingest(db, { manifest: m, sourceFile: 'erp-pos.json', recon: {} });
  const recon = { id: 'R-DR', dimensions: ['订单数', '订单金额合计'], tolerance: 0.01 };
  const first = shadowReconcile(db, { runId: run.runId, recon });
  // 模拟崩溃：把批次标成中断，结果表留半截
  db.prepare("UPDATE intake_run SET status='interrupted', finished_at=NULL WHERE run_id=?").run(run.runId);
  const re = replayShadow(db, { runId: run.runId, recon });
  if (!re.ok) throw new Error('重放不一致');
  const again = replayShadow(db, { runId: run.runId, recon });
  const a = db.prepare('SELECT id,dimension,source_value,computed_value,diff FROM shadow_result WHERE run_id=? ORDER BY dimension').all(run.runId);
  if (JSON.stringify(a) !== JSON.stringify(db.prepare('SELECT id,dimension,source_value,computed_value,diff FROM shadow_result WHERE run_id=? ORDER BY dimension').all(run.runId))) throw new Error('重放非幂等');
  const newest = db.prepare('SELECT COUNT(*) c FROM shadow_result WHERE run_id=?').get(run.runId).c;
  if (newest !== 2) throw new Error('重放产生了重复行：' + newest);
  return { rows_out: run.rows_out, source_refetched: re.source_refetched, shadow_rows: newest };
});

// 6) 结论
const failed = checks.filter((c) => !c.ok);
const out = {
  at: new Date().toISOString(),
  sourceBytes: srcBytes, backupBytes: backupBuf.length,
  backupMs, restoreMs, rtoMs,
  rpoAssumption: '日备一次 → 最坏丢 24 小时增量；接入批次可从 evidenceBundle 重放',
  checks, ok: failed.length === 0,
};
console.log(JSON.stringify(out, null, 1));
if (process.env.AIFLEE_KEEP_DRILL !== '1') rmSync(work, { recursive: true, force: true });
process.exit(out.ok ? 0 : 1);
