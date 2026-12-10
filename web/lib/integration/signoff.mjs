// integration/signoff —— 签署：signer 不只是字段，要用密钥对「控制数 + 容差 + 期间」签名，可离线验签。
import crypto from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';

const KEY = process.env.AIFLEE_SIGNOFF_KEY || 'aiflee-dev-signoff-key';

/* ============ 非对称签署（Ed25519）：私钥签，公钥验 ============ */
export const KEY_DIR = process.env.AIFLEE_SIGNOFF_DIR || resolve(homedir(), '.dsh', 'aiflee-signoff');

/** 载入或生成签署密钥对；私钥 0600 落盘，公钥可分发。 */
export function loadOrCreateIdentity(signer = 'default') {
  mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
  const privPath = resolve(KEY_DIR, `${signer}.ed25519.key`);
  const pubPath = resolve(KEY_DIR, `${signer}.ed25519.pub`);
  let privateKey, publicKey;
  if (existsSync(privPath) && existsSync(pubPath)) {
    privateKey = crypto.createPrivateKey(readFileSync(privPath));
    publicKey = crypto.createPublicKey(readFileSync(pubPath));
  } else {
    const kp = crypto.generateKeyPairSync('ed25519');
    privateKey = kp.privateKey; publicKey = kp.publicKey;
    writeFileSync(privPath, privateKey.export({ format: 'pem', type: 'pkcs8' }));
    chmodSync(privPath, 0o600);
    writeFileSync(pubPath, publicKey.export({ format: 'pem', type: 'spki' }));
  }
  const pubPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const fingerprint = crypto.createHash('sha256').update(pubPem).digest('hex').slice(0, 32);
  return { signer, privateKey, publicPem: pubPem, fingerprint, alg: 'Ed25519' };
}

const canonical = (b) => JSON.stringify({ controlId: b.controlId, values: b.values, tolerance: b.tolerance, period: b.period, signer: b.signer, signedAt: b.signedAt, keyFingerprint: b.keyFingerprint });

/** 非对称签署：谁能验不等于谁能签——私钥只在签署人手里。 */
export function signControlAsymmetric({ controlId, values, tolerance, period, signer, identity }) {
  const id = identity || loadOrCreateIdentity(signer);
  const body = { controlId, values, tolerance, period, signer: id.signer, signedAt: new Date().toISOString(), keyFingerprint: id.fingerprint };
  const signature = crypto.sign(null, Buffer.from(canonical(body)), id.privateKey).toString('hex');
  return { ...body, alg: 'Ed25519', signature, publicKey: id.publicPem };
}

/** 验签：只拿公钥即可，签名者无法抵赖（除非私钥泄露）。 */
/** 密钥登记表：签署人 → 指纹 → 状态。吊销不是删文件，是登记状态。 */
export function KEY_REGISTRY_PATH() { return resolve(KEY_DIR, 'registry.json'); }

export function loadRegistry() {
  const p = KEY_REGISTRY_PATH();
  if (!existsSync(p)) return { schema: 'wb.signer-registry.v1', keys: [] };
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return { schema: 'wb.signer-registry.v1', keys: [] }; }
}

export function registerKey(identity, { employeeId = null, scope = 'control-signoff' } = {}) {
  const reg = loadRegistry();
  const rec = { signer: identity.signer, employeeId, fingerprint: identity.fingerprint, scope, status: 'active', registeredAt: new Date().toISOString(), revokedAt: null, reason: null };
  reg.keys = [...reg.keys.filter((k) => k.fingerprint !== identity.fingerprint), rec];
  writeFileSync(KEY_REGISTRY_PATH(), JSON.stringify(reg, null, 1));
  chmodSync(KEY_REGISTRY_PATH(), 0o600);
  return rec;
}

/** 吊销：mark revoked；吊销后其历史签署验签失败、新提交 403。 */
export function revokeKey({ fingerprint, signer, reason = 'manual_revoke' }) {
  const reg = loadRegistry();
  let hit = 0;
  for (const k of reg.keys) {
    if ((fingerprint && k.fingerprint === fingerprint) || (!fingerprint && signer && k.signer === signer)) {
      k.status = 'revoked'; k.revokedAt = new Date().toISOString(); k.reason = reason; hit++;
    }
  }
  writeFileSync(KEY_REGISTRY_PATH(), JSON.stringify(reg, null, 1));
  return { revoked: hit, registry: reg.keys };
}

export function revokedFingerprints() {
  return new Set(loadRegistry().keys.filter((k) => k.status === 'revoked').map((k) => k.fingerprint));
}

export function verifyControlAsymmetric(signed, { publicKey, expectedFingerprint } = {}) {
  if (!signed || !signed.signature) return { ok: false, reason: 'missing_signature' };
  if (signed.alg !== 'Ed25519') return { ok: false, reason: 'alg_not_asymmetric' };
  const pem = publicKey || signed.publicKey;
  if (!pem) return { ok: false, reason: 'missing_public_key' };
  const fp = crypto.createHash('sha256').update(pem).digest('hex').slice(0, 32);
  // 吊销名单优先：吊销后历史签署也不再被接受（与"密钥丢失"一致）
  if (revokedFingerprints().has(fp)) return { ok: false, reason: 'key_revoked', fingerprint: fp };
  if (expectedFingerprint && fp !== expectedFingerprint) return { ok: false, reason: 'key_fingerprint_mismatch', fingerprint: fp };
  if (signed.keyFingerprint && signed.keyFingerprint !== fp) return { ok: false, reason: 'key_fingerprint_mismatch', fingerprint: fp };
  let ok = false;
  try { ok = crypto.verify(null, Buffer.from(canonical(signed)), crypto.createPublicKey(pem), Buffer.from(signed.signature, 'hex')); }
  catch (e) { return { ok: false, reason: 'verify_error', error: e.message }; }
  return { ok, reason: ok ? null : 'signature_mismatch', signer: signed.signer, signedAt: signed.signedAt, fingerprint: fp };
}

/** 签署凭据（可分发）：把公钥与签署人绑定，供客户侧离线验签。 */
export function signerCard(identity) {
  return { schema: 'wb.signer-card.v1', signer: identity.signer, alg: 'Ed25519', publicKey: identity.publicPem, keyFingerprint: identity.fingerprint, createdAt: new Date().toISOString() };
}

export function signControl({ controlId, values, tolerance, period, signer }) {
  const body = JSON.stringify({ controlId, values, tolerance, period, signer });
  const sig = crypto.createHmac('sha256', KEY).update(body).digest('hex');
  return { controlId, values, tolerance, period, signer, signedAt: new Date().toISOString(), alg: 'HS256', signature: sig };
}

export function verifyControl(signed) {
  if (!signed || !signed.signature) return { ok: false, reason: 'missing_signature' };
  const body = JSON.stringify({ controlId: signed.controlId, values: signed.values, tolerance: signed.tolerance, period: signed.period, signer: signed.signer });
  const expect = crypto.createHmac('sha256', KEY).update(body).digest('hex');
  const ok = expect === signed.signature;
  return { ok, reason: ok ? null : 'signature_mismatch', signer: signed.signer, signedAt: signed.signedAt };
}

/** 快照截止：导出时间晚于期间结束 + 宽限天数 → 视为过期（跨期补录会污染结论）。 */
export function checkSnapshot({ exportedAt, periodEnd, graceDays = 3, now = new Date() }) {
  const exp = new Date(exportedAt);
  if (Number.isNaN(exp.getTime())) return { ok: false, reason: 'bad_timestamp' };
  const end = new Date(periodEnd + 'T23:59:59Z');
  const graceMs = graceDays * 86400000;
  if (exp.getTime() > end.getTime() + graceMs) return { ok: false, reason: 'stale_snapshot', exportedAt, periodEnd, graceDays };
  // 早于期末导出 = 快照不完整：必须 ≥ 期末日（允许当天导出）
  if (exp.getTime() < new Date(periodEnd + 'T00:00:00Z').getTime()) return { ok: false, reason: 'snapshot_before_period_end', exportedAt, periodEnd };
  return { ok: true, exportedAt, periodEnd };
}

/** staging 脱敏：PII 字段落库前替换为掩码 + 保留哈希，原值不落。 */
const PII = /(mobile|phone|id_no|identity|bank|account_no|card|salary|address|birth)/i;
export function maskForStaging(row) {
  const out = {}; const masked = [];
  for (const [k, v] of Object.entries(row)) {
    if (PII.test(k) && v !== null && v !== undefined && v !== '') {
      // 带密钥的 HMAC：无密钥无法枚举还原（纯 sha256 对手机号空间可暴力）
      const h = crypto.createHmac('sha256', KEY).update(String(v)).digest('hex').slice(0, 24);
      out[k] = '***';
      out[k + '_hash'] = h;
      masked.push(k);
    } else out[k] = v;
  }
  return { row: out, masked };
}
