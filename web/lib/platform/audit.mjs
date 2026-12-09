// platform/audit —— 不可篡改审计：哈希链追加，任何篡改可被 verifyChain 发现。
import crypto from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ANCHOR_FILE = process.env.AIFLEE_ANCHOR_FILE || resolve(HERE, '..', '..', 'data', 'audit', 'anchors.jsonl');
const GENESIS = '0'.repeat(64);
const ANCHOR_SECRET = process.env.AIFLEE_ANCHOR_SECRET || process.env.AIFLEE_SESSION_SECRET || 'aiflee-dev-anchor-change-me';
const now = () => new Date().toISOString();

function hashOf(prev, rec) {
  return crypto.createHash('sha256')
    .update(prev + '|' + rec.id + '|' + rec.at + '|' + rec.actor + '|' + rec.action + '|' + rec.object_type + '|' + rec.object_id + '|' + rec.payload_json)
    .digest('hex');
}

/** 追加一条审计记录，串到前一条的哈希上。 */
export function appendAudit(db, { actor, action, objectType, objectId, payload }) {
  const prev = db.prepare('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1').get()?.hash || GENESIS;
  const rec = {
    id: 'AUD-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
    at: now(), actor, action,
    object_type: objectType, object_id: objectId,
    payload_json: JSON.stringify(payload ?? {})
  };
  const hash = hashOf(prev, rec);
  db.prepare('INSERT INTO audit_log (id,at,actor,action,object_type,object_id,payload_json,prev_hash,hash) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(rec.id, rec.at, rec.actor, rec.action, rec.object_type, rec.object_id, rec.payload_json, prev, hash);
  return { ...rec, prev_hash: prev, hash };
}

/** 校验整条链：prev_hash 必须等于上一条 hash，重算 hash 必须一致。 */
export function verifyChain(db) {
  const rows = db.prepare('SELECT * FROM audit_log ORDER BY seq').all();
  let prev = GENESIS;
  const broken = [];
  for (const r of rows) {
    if (r.prev_hash !== prev) broken.push({ seq: r.seq, id: r.id, reason: 'prev_hash 断裂' });
    const expect = hashOf(prev, r);
    if (expect !== r.hash) broken.push({ seq: r.seq, id: r.id, reason: '记录被篡改' });
    prev = r.hash;
  }
  return { entries: rows.length, ok: broken.length === 0, broken, head: prev };
}

/**
 * 锚定链头：把当前 head 签名后写入 audit_anchor。
 * 库里可改写整条链，但改不了已锚定的旧签名所对应的旧 head——
 * 攻击者要让链路自洽，必须同时伪造所有历史锚点，锚点越多成本越高。
 */
export function anchorChain(db, note = 'periodic') {
  const v = verifyChain(db);
  const at = now();
  const sig = crypto.createHmac('sha256', ANCHOR_SECRET).update(v.head + '|' + v.entries).digest('hex');
  db.prepare('INSERT INTO audit_anchor (at,head_hash,signature,entries,note) VALUES (?,?,?,?,?)')
    .run(at, v.head, sig, v.entries, note);
  // 库外追加写：库权限再大，也改不了这个文件（除非同时拿到主机与文件）
  try {
    mkdirSync(dirname(ANCHOR_FILE), { recursive: true });
    writeFileSync(ANCHOR_FILE, JSON.stringify({ at, head: v.head, entries: v.entries, sig, note }) + '\n', { flag: 'a' });
  } catch (e) { /* 文件写失败不阻断业务，但校验时会 fail-closed */ }
  return { ...v, signature: sig, anchored: true, anchor_file: ANCHOR_FILE };
}

/** 读取库外锚点（最后一行）。 */
export function readExternalAnchor(path = ANCHOR_FILE) {
  if (!existsSync(path)) return null;
  const lines = readFileSync(path, 'utf8').trim().split('\n').filter(Boolean);
  if (!lines.length) return null;
  try { return JSON.parse(lines.at(-1)); } catch { return null; }
}

/** 校验单条锚点自身：签名必须由持有密钥者生成（防改锚点行）。 */
export function verifyAnchorRow(anchor) {
  if (!anchor) return { ok: false, reason: 'anchor_missing' };
  const expect = crypto.createHmac('sha256', ANCHOR_SECRET).update(anchor.head_hash + '|' + anchor.entries).digest('hex');
  return { ok: expect === anchor.signature, reason: expect === anchor.signature ? null : 'anchor_signature_mismatch', entries: anchor.entries };
}

/**
 * 校验"某一条外部锚点"是否对应链上真实前缀。
 * 用途：锚定之后链还会增长，所以不能直接拿当前 head 比，要重算到锚点条数。
 */
export function verifyAnchorPrefix(db, anchor) {
  if (!anchor || !anchor.head) return { ok: false, reason: 'anchor_missing' };
  const expectSig = crypto.createHmac('sha256', ANCHOR_SECRET).update(anchor.head + '|' + anchor.entries).digest('hex');
  if (expectSig !== anchor.sig) return { ok: false, reason: 'signature_mismatch' };
  const rows = db.prepare('SELECT * FROM audit_log ORDER BY seq LIMIT ?').all(anchor.entries);
  if (rows.length < anchor.entries) return { ok: false, reason: 'chain_shorter_than_anchor', have: rows.length, need: anchor.entries };
  let prev = GENESIS;
  for (const r of rows) prev = hashOf(prev, r);
  return { ok: prev === anchor.head, reason: prev === anchor.head ? null : 'prefix_head_mismatch', entries: anchor.entries };
}

/** 校验：当前链路必须能对上最近一次锚点。 */
export function verifyAgainstAnchor(db) {
  const external = readExternalAnchor();
  const anchor = db.prepare('SELECT * FROM audit_anchor ORDER BY id DESC LIMIT 1').get();
  // fail-closed：库内锚点与库外锚点都缺失，或两者不一致，都判失败
  if (!anchor || !external) return { ok: false, reason: 'anchor_missing', db_anchor: !!anchor, external_anchor: !!external };
  if (anchor.head_hash !== external.head || anchor.entries !== external.entries) {
    return { ok: false, reason: 'anchor_mismatch' };
  }
  const v = verifyChain(db);
  const expect = crypto.createHmac('sha256', ANCHOR_SECRET).update(anchor.head_hash + '|' + anchor.entries).digest('hex');
  const sigOk = expect === anchor.signature;
  // 找到锚点处应有的条目，重算到该条目的 head
  const rows = db.prepare('SELECT * FROM audit_log ORDER BY seq LIMIT ?').all(anchor.entries);
  let prev = GENESIS;
  for (const r of rows) prev = hashOf(prev, r);
  const headAtAnchor = prev;
  const headOk = headAtAnchor === anchor.head_hash;
  return { ok: sigOk && headOk, anchored_at: anchor.at, anchor_entries: anchor.entries, signature_ok: sigOk, head_ok: headOk, current_entries: v.entries };
}

/** 按对象查审计轨迹。 */
export function trailFor(db, objectType, objectId) {
  return db.prepare('SELECT id,at,actor,action,object_type,object_id,payload_json,hash FROM audit_log WHERE object_type=? AND object_id=? ORDER BY seq').all(objectType, objectId);
}
