// integration/control —— 独立控制数：与控制数文件（另一条通道）对账，不与明细同源。
// 规则：明细来自 rows；控制数来自独立导出（科目余额/报表汇总），两者的差异才是真证据。
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { verifyControlAsymmetric } from './signoff.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..', '..', 'data', 'sources');
const now = () => new Date().toISOString();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS control_result (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, control_id TEXT NOT NULL, object TEXT NOT NULL,
    dimension TEXT NOT NULL, detail_value REAL NOT NULL, control_value REAL NOT NULL,
    diff REAL NOT NULL, tolerance REAL NOT NULL, passed INTEGER NOT NULL,
    control_source TEXT NOT NULL, control_sha256 TEXT NOT NULL,
    signer TEXT, key_fingerprint TEXT, signature_ok INTEGER, at TEXT NOT NULL)`,
];

export function loadControl(controlFile) {
  const p = controlFile.startsWith('/') ? controlFile : resolve(SRC, controlFile);
  const raw = readFileSync(p, 'utf8');
  const doc = JSON.parse(raw);
  return { doc, sha256: crypto.createHash('sha256').update(raw).digest('hex') };
}

/**
 * 跨通道对账：detail 来自 intake_stage（明细），control 来自独立控制文件。
 * 两侧不是同一份数据，diff=0 才有意义。
 */
export function reconcileControl(db, { runId, control, controlId, dimensions, requireSignature = true }) {
  for (const d of DDL) db.exec(d);
  try { const have = new Set(db.prepare('PRAGMA table_info("control_result")').all().map((c) => c.name)); for (const c of ['signer', 'key_fingerprint', 'signature_ok']) if (!have.has(c)) db.exec(`ALTER TABLE control_result ADD COLUMN ${c} TEXT`); } catch { /* 忽略 */ }
  // 必须已签署：未签或坏签的控制数不得参与对账（否则控制数可被随意改）
  let sig = { ok: !requireSignature, reason: requireSignature ? null : 'not_required', signer: null, fingerprint: null };
  if (requireSignature) {
    if (!control.signature) throw Object.assign(new Error('控制数未签署：拒绝参与对账'), { code: 403, reason: 'control_unsigned' });
    sig = verifyControlAsymmetric(control);
    if (!sig.ok) throw Object.assign(new Error('控制数签名无效：' + sig.reason), { code: 403, reason: 'control_signature_invalid', detail: sig });
  }
  const run = db.prepare('SELECT * FROM intake_run WHERE run_id=?').get(runId);
  if (!run) throw Object.assign(new Error('接入批次不存在'), { code: 404 });
  const records = db.prepare('SELECT payload_json FROM intake_stage WHERE run_id=? AND accepted=1').all(runId).map((r) => JSON.parse(r.payload_json));

  const detail = {
    count: records.length,
    amount_total: +records.reduce((n, r) => n + Number(r.amount ?? r.po_amount ?? 0), 0).toFixed(2)
  };
  const out = [];
  withTx(db, () => {
    for (const dim of dimensions) {
      const key = dim === '订单数' || dim === '在职人数' ? 'count' : 'amount_total';
      const dv = Number(detail[key]);
      const cv = Number(control.values[key]);
      const diff = +(dv - cv).toFixed(2);
      const tol = Number(control.tolerance ?? 0.01);
      const passed = Math.abs(diff) <= tol;
      const id = 'CTL-' + crypto.createHash('sha1').update(`${runId}|${controlId}|${key}`).digest('hex').slice(0, 12).toUpperCase();
      db.prepare('INSERT OR REPLACE INTO control_result (id,run_id,control_id,object,dimension,detail_value,control_value,diff,tolerance,passed,control_source,control_sha256,signer,key_fingerprint,signature_ok,at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, runId, controlId, run.object, key, dv, cv, diff, tol, passed ? 1 : 0, control.file || 'inline-control', control.sha256 || '', sig.signer ?? null, sig.fingerprint ?? null, sig.ok ? 1 : 0, now());
      out.push({ dimension: key, detail: dv, control: cv, diff, passed });
    }
    appendAudit(db, { actor: 'connector', action: 'control.reconcile', objectType: 'ControlResult', objectId: runId, payload: { controlId, items: out.length, passed: out.every((x) => x.passed) } });
  });
  return { runId, controlId, source: control.file || 'inline-control', sha256: control.sha256 || '', signer: sig.signer, keyFingerprint: sig.fingerprint, signatureOk: sig.ok, items: out, ok: out.every((x) => x.passed) && sig.ok };
}

export function results(db, { runId } = {}) {
  return db.prepare('SELECT * FROM control_result WHERE (? IS NULL OR run_id=?) ORDER BY at DESC LIMIT 50').all(runId ?? null, runId ?? null);
}
