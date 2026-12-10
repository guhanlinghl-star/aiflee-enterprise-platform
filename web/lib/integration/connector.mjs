// integration/connector —— 只读接入：manifest 校验 → 拉取 → 落暂存 → 对账 → 出差异报告。
// 铁律：mode=read_only 的连接器不得写业务表，只能写 intake_* 暂存与对账结果。
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { checkUnitConsistency, normalizeRows } from './normalize.mjs';
import { checkSnapshot, maskForStaging } from './signoff.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..', '..', 'data', 'sources');
const now = () => new Date().toISOString();
export const RULE_VERSION = 'intake.rules.v1';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const DDL = [
  `CREATE TABLE IF NOT EXISTS intake_run (
    run_id TEXT PRIMARY KEY, connector TEXT NOT NULL, object TEXT NOT NULL, mode TEXT NOT NULL,
    rows_in INTEGER NOT NULL, rows_out INTEGER NOT NULL, rows_rejected INTEGER NOT NULL DEFAULT 0,
    amount_src REAL, amount_dst REAL, status TEXT NOT NULL, evidence_sha256 TEXT,
    started_at TEXT NOT NULL, finished_at TEXT, diff_json TEXT)`,
  `CREATE TABLE IF NOT EXISTS intake_stage (
    run_id TEXT NOT NULL, object TEXT NOT NULL, ext_key TEXT NOT NULL,
    payload_json TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 1, reject_reason TEXT,
    source_file TEXT, source_sha256 TEXT, row_index INTEGER, rule_version TEXT,
    PRIMARY KEY (run_id, object, ext_key))`,
  `CREATE TABLE IF NOT EXISTS intake_revision (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, object TEXT NOT NULL, ext_key TEXT NOT NULL,
    field TEXT NOT NULL, old_value TEXT, new_value TEXT, old_sha TEXT, new_sha TEXT, at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_stage_key ON intake_stage(object, ext_key)`,
  `CREATE TABLE IF NOT EXISTS shadow_result (
    id TEXT PRIMARY KEY, run_id TEXT, recon_id TEXT NOT NULL, object TEXT NOT NULL,
    dimension TEXT NOT NULL, source_value REAL NOT NULL, computed_value REAL NOT NULL,
    diff REAL NOT NULL, tolerance REAL NOT NULL, passed INTEGER NOT NULL, at TEXT NOT NULL)`,
];

/** 轻量迁移：给已存在的表补齐新列（SQLite 只能 ADD COLUMN，逐列判断）。 */
export function ensureColumns(db, table, cols) {
  const have = new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name));
  for (const c of cols) if (!have.has(c)) {
    const type = /INDEX/.test(c) ? 'INTEGER' : 'TEXT';
    try { db.exec(`ALTER TABLE "${table}" ADD COLUMN "${c}" ${type}`); } catch { /* 已存在或不可改 */ }
  }
}

/** 应用全部接入侧 DDL（含补列）。 */
export function applyDdl(db) {
  for (const d of DDL) db.exec(d);
  ensureColumns(db, 'intake_stage', ['source_file', 'source_sha256', 'row_index', 'rule_version']);
  ensureColumns(db, 'control_result', ['signer', 'key_fingerprint', 'signature_ok']);
}

/** 加载并校验连接器 manifest。 */
export function loadManifest(file) {
  const m = JSON.parse(readFileSync(file, 'utf8'));
  const errors = [];
  for (const k of ['id', 'mode', 'channel', 'objects']) if (!(k in m)) errors.push('缺少字段：' + k);
  if (!['read_only', 'write_back', 'take_over'].includes(m.mode)) errors.push('mode 非法：' + m.mode);
  for (const o of m.objects || []) {
    if (!o.name || !o.external_key) errors.push(`object 缺 name/external_key：${JSON.stringify(o)}`);
    if (m.mode === 'read_only' && (o.writable_fields || []).length) errors.push(`read_only 连接器不得声明可写字段：${o.name}`);
  }
  return { manifest: m, errors, ok: errors.length === 0 };
}

/** 文件通道适配器：读 JSON 导出（含 declared 合计，用于对账）。 */
export function fetchFile({ file }) {
  const p = file.startsWith('/') ? file : resolve(SRC, file);
  const raw = readFileSync(p, 'utf8');
  const doc = JSON.parse(raw);
  return { raw, rows: doc.rows || [], declared: doc.declared || {}, meta: doc.meta || {}, evidence: sha(raw) };
}

/** 只读接入一次：拉取 + 落暂存 + 行数/金额对账。失败一律 block，不猜、不补。 */
export function ingest(db, { manifest, sourceFile, recon }) {
  applyDdl(db);
  const obj = manifest.objects[0];
  const fetcher = { file_json: fetchFile }[manifest.channel];
  const blocked = (reason, detail) => {
    const runId = 'INT-' + crypto.randomUUID().slice(0, 8).toUpperCase();
    withTx(db, () => {
      db.prepare('INSERT INTO intake_run (run_id,connector,object,mode,rows_in,rows_out,rows_rejected,amount_src,amount_dst,status,evidence_sha256,started_at,finished_at,diff_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(runId, manifest.id, obj.name, manifest.mode, 0, 0, 0, null, null, 'blocked', null, now(), now(), JSON.stringify({ blocked: reason, detail }));
      appendAudit(db, { actor: 'connector', action: 'intake.blocked', objectType: obj.name, objectId: runId, payload: { reason, detail } });
    });
    return { runId, connector: manifest.id, object: obj.name, status: 'blocked', blocked: reason, detail, rows_in: 0, rows_out: 0 };
  };
  if (!fetcher) return blocked('channel_unsupported', { channel: manifest.channel });
  let got;
  try { got = fetcher({ file: sourceFile }); }
  catch (e) { return blocked('source_missing', { file: sourceFile, error: e.message }); }

  // 范围外检测（法人/账套/币种/期间）：与试点范围不符一律 block
  const scope = recon?.scope;
  if (scope && got.meta) {
    const mismatch = [];
    for (const k of ['legalEntity', 'books', 'currency', 'period']) {
      if (scope[k] !== undefined && got.meta[k] !== undefined && String(scope[k]) !== String(got.meta[k])) mismatch.push({ field: k, expected: scope[k], got: got.meta[k] });
    }
    if (mismatch.length) return blocked('out_of_scope', { mismatch });
  }

  // 快照截止：导出过晚（跨期补录）或过早已失时效 → block
  if (got.meta.periodEnd && got.meta.exportedAt) {
    const snap = checkSnapshot({ exportedAt: got.meta.exportedAt, periodEnd: got.meta.periodEnd, graceDays: recon?.graceDays ?? 3 });
    if (!snap.ok) return blocked(snap.reason, snap);
  }

  // 单位与格式：混用单位或金额不可解析 → block；否则归一
  if (obj.amount_field) {
    const u = checkUnitConsistency(got.rows, { unitField: obj.unit_field || 'amount_unit', defaultUnit: got.meta.unit || '元' });
    if (!u.ok) return blocked(u.reason, u);
    const norm = normalizeRows(got.rows, { amountField: obj.amount_field, unit: u.unit });
    if (!norm.ok) return blocked('amount_unparseable', { errors: norm.errors.slice(0, 5) });
    got.rows = norm.rows;
    got.unit = u.unit;
  }

  // 声明缺失 → 无法对账 → block（不允许"没有口径就当对平"）
  if (got.declared.count === undefined && got.declared.amount_total === undefined) {
    return blocked('declaration_missing', { hint: '源导出必须带 declared.count 或 declared.amount_total' });
  }
  // 部分拉取 → block
  if (got.declared.count !== undefined && got.rows.length < Number(got.declared.count)) {
    return blocked('incomplete_fetch', { declared: got.declared.count, fetched: got.rows.length });
  }
  // 字段漂移 → block（必填字段在所有行都缺失，视为结构变更）
  for (const f of obj.required_fields || []) {
    if (got.rows.length && got.rows.every((r) => r[f] === undefined)) {
      return blocked('field_drift', { field: f, hint: '必填字段在全部行缺失，疑似源系统字段改名' });
    }
  }
  const runId = 'INT-' + crypto.randomUUID().slice(0, 8).toUpperCase();

  const val = got.rows.map((r) => {
    const out = { accepted: 1, reason: null };
    for (const f of obj.required_fields || []) if (r[f] === undefined || r[f] === null || r[f] === '') { out.accepted = 0; out.reason = 'missing:' + f; }
    return out;
  });
  const rejected = val.filter((v) => !v.accepted).length;
  let maskedCount = 0;
  const rowsOut = got.rows.length - rejected;
  const amountSrc = got.declared.amount_total ?? null;
  const amountDst = obj.amount_field ? got.rows.reduce((n, r) => n + Number(r[obj.amount_field] || 0), 0) : null;
  const countOk = rowsOut === (got.declared.count ?? rowsOut);
  const amountOk = amountSrc === null || Math.abs(Number(amountSrc) - Number(amountDst)) <= Number(recon?.tolerance ?? 0.01);
  const status = rejected ? 'partial_rejected' : countOk && amountOk ? 'ok' : 'mismatch';

  withTx(db, () => {
    db.prepare('INSERT INTO intake_run (run_id,connector,object,mode,rows_in,rows_out,rows_rejected,amount_src,amount_dst,status,evidence_sha256,started_at,finished_at,diff_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(runId, manifest.id, obj.name, manifest.mode, got.rows.length, rowsOut, rejected,
        amountSrc === null ? null : Number(amountSrc), amountDst === null ? null : +Number(amountDst).toFixed(2),
        status, got.evidence, now(), now(),
        JSON.stringify({ count_ok: countOk, amount_ok: amountOk, declared: got.declared, rejected_sample: val.map((v, i) => v.reason ? { i, reason: v.reason } : null).filter(Boolean).slice(0, 5) }));
    // 修订留痕：同外部键内容变化时，记录字段级 old/new，不静默覆盖
    // 一次性装载历史（避免逐行全表扫：10 万行会退化成 O(n²)）
    const prevMap = new Map();
    for (const r of db.prepare('SELECT ext_key, payload_json FROM intake_stage WHERE object=? ORDER BY run_id DESC').all(obj.name)) {
      if (!prevMap.has(r.ext_key)) prevMap.set(r.ext_key, r.payload_json);
    }
    const ins = db.prepare('INSERT OR REPLACE INTO intake_stage (run_id,object,ext_key,payload_json,accepted,reject_reason,source_file,source_sha256,row_index,rule_version) VALUES (?,?,?,?,?,?,?,?,?,?)');
    const rev = db.prepare('INSERT INTO intake_revision (id,run_id,object,ext_key,field,old_value,new_value,old_sha,new_sha,at) VALUES (?,?,?,?,?,?,?,?,?,?)');
    got.rows.forEach((r, i) => {
      const key = String(r[obj.external_key]);
      const beforeJson = prevMap.get(key);
      const nowJson = JSON.stringify(r);
      if (beforeJson && beforeJson !== nowJson) {
        const a = JSON.parse(beforeJson), b = r;
        for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (JSON.stringify(a[f]) !== JSON.stringify(b[f])) {
            rev.run('REV-' + crypto.randomUUID().slice(0, 8).toUpperCase(), runId, obj.name, key, f, String(a[f] ?? ''), String(b[f] ?? ''), sha(String(a[f] ?? '')), sha(String(b[f] ?? '')), now());
          }
        }
      }
      // staging 脱敏：PII 原值不落库，只留掩码 + 哈希
      const { row: masked, masked: fields } = maskForStaging(r);
      ins.run(runId, obj.name, key, JSON.stringify(masked), val[i].accepted, val[i].reason, sourceFile, got.evidence, i, RULE_VERSION);
      if (fields.length) maskedCount += fields.length;
    });
    appendAudit(db, { actor: 'connector', action: 'intake.run', objectType: obj.name, objectId: runId, payload: { status, rows_in: got.rows.length, rows_out: rowsOut } });
  });
  return { runId, connector: manifest.id, object: obj.name, status, rows_in: got.rows.length, rows_out: rowsOut, rows_rejected: rejected, masked_fields: maskedCount, unit: got.unit || null, amount_src: amountSrc, amount_dst: amountDst, evidence: got.evidence };
}

/** 影子核算：用只读数据算一遍，与源声明值比较，差异落 shadow_result。 */
export function shadowReconcile(db, { runId, recon }) {
  applyDdl(db);
  const run = db.prepare('SELECT * FROM intake_run WHERE run_id=?').get(runId);
  if (!run) throw Object.assign(new Error('接入批次不存在'), { code: 404 });
  const rows = db.prepare('SELECT payload_json,accepted FROM intake_stage WHERE run_id=? AND accepted=1').all(runId);
  const records = rows.map((r) => JSON.parse(r.payload_json));
  const dims = [];
  if (recon.dimensions.includes('在职人数') || recon.dimensions.includes('订单数')) {
    dims.push({ dimension: 'count', source: Number(run.rows_in), computed: records.length });
  }
  if (recon.dimensions.some((d) => d.includes('金额'))) {
    const src = Number(run.amount_src ?? 0);
    const cmp = records.reduce((n, r) => n + Number(r.amount ?? r.po_amount ?? 0), 0);
    dims.push({ dimension: 'amount_total', source: src, computed: +cmp.toFixed(2) });
  }
  const out = [];
  withTx(db, () => {
    for (const d of dims) {
      const diff = +(d.computed - d.source).toFixed(2);
      const passed = Math.abs(diff) <= Number(recon.tolerance || 0);
      // 稳定 ID：重放同一 (run, recon, dimension) 得到同一行，便于恢复后逐位比对
      const id = 'SHD-' + crypto.createHash('sha1').update(`${runId}|${recon.id}|${d.dimension}`).digest('hex').slice(0, 12).toUpperCase();
      db.prepare('INSERT OR REPLACE INTO shadow_result (id,run_id,recon_id,object,dimension,source_value,computed_value,diff,tolerance,passed,at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, runId, recon.id, run.object, d.dimension, d.source, d.computed, diff, Number(recon.tolerance || 0), passed ? 1 : 0, now());
      out.push({ recon: recon.id, dimension: d.dimension, source: d.source, computed: d.computed, diff, passed });
    }
    appendAudit(db, { actor: 'connector', action: 'shadow.reconcile', objectType: 'ShadowResult', objectId: runId, payload: { recon: recon.id, items: out.length, passed: out.every((x) => x.passed) } });
  });
  return { runId, recon: recon.id, items: out, ok: out.every((x) => x.passed) };
}

/** 恢复重放：进程中途崩溃后，仅凭 intake_stage 重建对账；不重新拉源。 */
export function replayShadow(db, { runId, recon }) {
  const run = db.prepare('SELECT * FROM intake_run WHERE run_id=?').get(runId);
  if (!run) throw Object.assign(new Error('接入批次不存在'), { code: 404 });
  const staged = db.prepare('SELECT COUNT(*) c FROM intake_stage WHERE run_id=?').get(runId).c;
  const out = shadowReconcile(db, { runId, recon });
  return { ...out, recovered: true, staged_rows: staged, run_status: run.status, source_refetched: false };
}

/** 证据包：一次接入的全部证据（可离线校验，用于恢复与审计）。 */
export function evidenceBundle(db, { runId }) {
  const run = db.prepare('SELECT * FROM intake_run WHERE run_id=?').get(runId);
  const q = (sql) => { try { return db.prepare(sql).all(runId); } catch { return []; } };
  const shadow = q('SELECT * FROM shadow_result WHERE run_id=?');
  const control = q('SELECT * FROM control_result WHERE run_id=?');
  const rev = q('SELECT id,field,old_value,new_value,old_sha,new_sha FROM intake_revision WHERE run_id=?');
  const payload = JSON.stringify({ run, shadow, control, revisions: rev });
  return { runId, bundle: { run, shadow, control, revisions: rev }, sha256: sha(payload), items: shadow.length + control.length + rev.length };
}

/** 带签署的证据包：附签署人公钥卡 + 逐条验签结论，可离线复验。 */
export function sealedEvidence(db, { runId, signoff }) {
  const base = evidenceBundle(db, { runId });
  const verdicts = (base.bundle.control || []).map((c) => {
    if (!signoff) return { id: c.id, ok: false, reason: 'no_signer' };
    try {
      return { id: c.id, ...signoff.verifyControlAsymmetric({ controlId: c.control_id, values: { count: c.detail_value, amount_total: c.detail_value }, tolerance: c.tolerance, period: String(base.bundle.run.started_at).slice(0, 7), signer: c.signer || 'unknown', signedAt: c.at, alg: 'Ed25519', signature: String(c.signature || ''), publicKey: signoff.publicKey }) };
    } catch (e) { return { id: c.id, ok: false, reason: 'verify_error', error: e.message }; }
  });
  const sealed = { ...base, signerCard: signoff ? signoff.card : null, verdicts };
  return { ...sealed, sealedSha256: sha(JSON.stringify(sealed)) };
}

/** 逐行溯源：从批次/外部键，逐级追到源文件、行号、规则版本。 */
export function traceRow(db, { runId, extKey }) {
  applyDdl(db);
  const run = db.prepare('SELECT * FROM intake_run WHERE run_id=?').get(runId);
  if (!run) throw Object.assign(new Error('批次不存在'), { code: 404 });
  const rows = extKey
    ? db.prepare('SELECT ext_key,row_index,source_file,source_sha256,rule_version,accepted,reject_reason FROM intake_stage WHERE run_id=? AND ext_key=?').all(runId, extKey)
    : db.prepare('SELECT ext_key,row_index,source_file,source_sha256,rule_version,accepted,reject_reason FROM intake_stage WHERE run_id=? ORDER BY row_index LIMIT 10').all(runId);
  const shadow = db.prepare('SELECT dimension,source_value,computed_value,diff,passed FROM shadow_result WHERE run_id=?').all(runId);
  const control = (() => { try { return db.prepare('SELECT dimension,detail_value,control_value,diff,passed,signer,key_fingerprint FROM control_result WHERE run_id=?').all(runId); } catch { return []; } })();
  const revs = (() => { try { return db.prepare('SELECT ext_key,field,old_value,new_value,at FROM intake_revision WHERE run_id=?').all(runId); } catch { return []; } })();
  return {
    runId, connector: run.connector, object: run.object, status: run.status,
    source: { file: run.evidence_sha256 ? rows[0]?.source_file : null, sha256: run.evidence_sha256, ruleVersion: rows[0]?.rule_version || RULE_VERSION },
    rows, shadow, control, revisions: revs,
    chain: `run(${run.status}) → rows(${rows.length}) → shadow(${shadow.length}) → control(${control.length})`
  };
}

/** 反向溯源：给一个 shadow 数字，找出它由哪些行支撑。 */
export function explainShadow(db, { runId, dimension }) {
  applyDdl(db);
  const s = db.prepare('SELECT * FROM shadow_result WHERE run_id=? AND dimension=?').get(runId, dimension);
  if (!s) throw Object.assign(new Error('对账项不存在'), { code: 404 });
  const rows = db.prepare('SELECT ext_key,row_index,source_sha256 FROM intake_stage WHERE run_id=? AND accepted=1 ORDER BY row_index LIMIT 20').all(runId);
  return { dimension: s.dimension, computed: s.computed_value, source: s.source_value, diff: s.diff, passed: !!s.passed,
    contributingRows: rows.length, sample: rows.slice(0, 5), basis: '明细行聚合（已脱敏）' };
}

export function runs(db, { limit = 20 } = {}) {
  return db.prepare('SELECT * FROM intake_run ORDER BY started_at DESC LIMIT ?').all(limit);
}
