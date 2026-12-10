// knowledge/store —— 检索侧落库：df 快照、SimHash 签名、反馈日志、查询缓存、实体别名、业务事件。
import crypto from 'node:crypto';
import { buildStats, tokenize } from './rank.mjs';
import { simhash } from './lsh.mjs';
import { canonicalId, normalizeName } from './ingest.mjs';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
const now = () => new Date().toISOString();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS corpus_df (term TEXT PRIMARY KEY, df INTEGER NOT NULL, n INTEGER NOT NULL, avg_len REAL NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS corpus_stat (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS chunk_sig (chunk_id TEXT PRIMARY KEY, sig TEXT NOT NULL, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS retrieval_feedback (id TEXT PRIMARY KEY, query TEXT, chunk_id TEXT, signal TEXT, actor TEXT, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS entity_alias (alias TEXT PRIMARY KEY, canonical_id TEXT NOT NULL, type TEXT, confidence REAL, source TEXT)`,
  `CREATE TABLE IF NOT EXISTS biz_event (id TEXT PRIMARY KEY, type TEXT, subject_type TEXT, subject_id TEXT, role TEXT, amount REAL, currency TEXT, biz_time TEXT, recorded_at TEXT, chunk_id TEXT, document_id TEXT, evidence_sha TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_biz_event_subject ON biz_event(subject_id)`,
];

/** 重建 df 快照（全量）。1e6 以上应改为增量：只更新变动 chunk 的 term。 */
export function rebuildDf(db) {
  for (const d of DDL) db.exec(d);
  const rows = db.prepare('SELECT chunk_id, text FROM doc_chunk').all();
  const stats = buildStats(rows);
  db.exec('BEGIN');
  db.prepare('DELETE FROM corpus_df').run();
  const ins = db.prepare('INSERT INTO corpus_df (term,df,n,avg_len,updated_at) VALUES (?,?,?,?,?)');
  for (const [t, df] of stats.df) ins.run(t, df, stats.n, stats.avgLen, now());
  db.prepare('INSERT OR REPLACE INTO corpus_stat (key,value) VALUES (?,?)').run('built_at', now());
  db.prepare('INSERT OR REPLACE INTO corpus_stat (key,value) VALUES (?,?)').run('n', String(stats.n));
  db.exec('COMMIT');
  return { terms: stats.df.size, n: stats.n, avgLen: +stats.avgLen.toFixed(2) };
}

/** 读取 df 快照为 rank 需要的 stats；不存在则返回 null（调用方回退全量计算）。 */
export function loadDf(db) {
  try {
    const rows = db.prepare('SELECT term,df FROM corpus_df').all();
    const n = Number(db.prepare("SELECT value FROM corpus_stat WHERE key='n'").get()?.value || 0);
    const avg = Number(db.prepare("SELECT value FROM corpus_stat WHERE key='avg_len'").get()?.value || 0) || (rows.length ? 1 : 0);
    if (!rows.length || !n) return null;
    return { df: new Map(rows.map((r) => [r.term, r.df])), n, avgLen: avg || rows.length };
  } catch { return null; }
}

/** 写 SimHash 签名（幂等）。 */
export function putSig(db, { chunkId, text }) {
  for (const d of DDL) db.exec(d);
  db.prepare('INSERT OR REPLACE INTO chunk_sig (chunk_id,sig,at) VALUES (?,?,?)').run(chunkId, simhash(text), now());
  return { chunkId, sig: simhash(text) };
}

/** 缺签名的块补签（增量），返回处理数。 */
export function backfillSigs(db, { limit = 5000 } = {}) {
  for (const d of DDL) db.exec(d);
  const rows = db.prepare(`SELECT c.chunk_id, c.text FROM doc_chunk c
    LEFT JOIN chunk_sig s ON s.chunk_id=c.chunk_id WHERE s.chunk_id IS NULL LIMIT ?`).all(limit);
  const ins = db.prepare('INSERT OR REPLACE INTO chunk_sig (chunk_id,sig,at) VALUES (?,?,?)');
  db.exec('BEGIN');
  for (const r of rows) ins.run(r.chunk_id, simhash(r.text), now());
  db.exec('COMMIT');
  return rows.length;
}

/** 反馈：显式信号（correct/wrong/click/seen）。 */
export function addFeedback(db, { query, chunkId, signal, actor = 'system' }) {
  for (const d of DDL) db.exec(d);
  const id = 'FB-' + sha(`${query}:${chunkId}:${Date.now()}`).slice(0, 12);
  db.prepare('INSERT INTO retrieval_feedback (id,query,chunk_id,signal,actor,at) VALUES (?,?,?,?,?,?)').run(id, query, chunkId, signal, actor, now());
  return { id };
}
export function feedbackStats(db) {
  try {
    const rows = db.prepare('SELECT signal, COUNT(*) n FROM retrieval_feedback GROUP BY signal').all();
    return { total: rows.reduce((a, b) => a + b.n, 0), by: rows };
  } catch { return { total: 0, by: [] }; }
}

/** 查询缓存：TTL + 语料版本键；只缓"只读、同角色"结果。 */
const CACHE = new Map();
export function cacheGet(key) {
  const v = CACHE.get(key);
  if (!v) return null;
  if (Date.now() > v.exp) { CACHE.delete(key); return null; }
  return v.value;
}
export function cacheSet(key, value, ttlMs = 30000) {
  CACHE.set(key, { value, exp: Date.now() + ttlMs });
  if (CACHE.size > 500) CACHE.delete(CACHE.keys().next().value);
  return value;
}
export function cacheKey(db, { query, role }) {
  const n = db.prepare('SELECT COUNT(*) c FROM doc_chunk').get().c;
  return `${n}|${role}|${String(query).trim().toLowerCase()}`;
}

/** 实体别名：把"京华有限公司/京华公司"等写法登记到 canonical。 */
export function recordAlias(db, { type, name, source = 'ingest' }) {
  for (const d of DDL) db.exec(d);
  const cid = canonicalId(type, name);
  const norm = normalizeName(type, name);
  db.prepare('INSERT OR REPLACE INTO entity_alias (alias,canonical_id,type,confidence,source) VALUES (?,?,?,?,?)').run(name, cid, type, 0.9, source);
  if (norm !== name) db.prepare('INSERT OR REPLACE INTO entity_alias (alias,canonical_id,type,confidence,source) VALUES (?,?,?,?,?)').run(norm, cid, type, 0.8, source);
  return { alias: name, canonical: cid };
}
export function resolveAlias(db, name) {
  try { return db.prepare('SELECT canonical_id,type FROM entity_alias WHERE alias=?').get(name) || null; } catch { return null; }
}

/** 业务事件抽取：签署/变更/付款三类（规则优先，核不到原文不写）。 */
export function extractEvents(text, { chunkId, documentId }) {
  const s = String(text || '');
  const ev = [];
  const contract = s.match(/\bHT-\d{4}-\d{3,5}\b/)?.[0];
  const amount = s.match(/(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)\s?(万元|元)/);
  const bizTime = s.match(/\b(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})日?/);
  const at = bizTime ? `${bizTime[1]}-${String(bizTime[2]).padStart(2, '0')}-${String(bizTime[3]).padStart(2, '0')}` : null;
  if (contract && /签署|签订|签约/.test(s)) ev.push({ type: 'contract.signed', subject_type: 'Contract', subject_id: contract, role: 'signer', amount: amount ? Number(amount[1].replace(/,/g, '')) * (amount[2] === '万元' ? 10000 : 1) : null, currency: 'CNY', biz_time: at });
  if (contract && /变更|补充协议|修订/.test(s)) ev.push({ type: 'contract.amended', subject_type: 'Contract', subject_id: contract, role: 'amender', amount: null, currency: 'CNY', biz_time: at });
  if (/付款|支付|回款/.test(s) && (contract || amount)) ev.push({ type: 'payment.made', subject_type: contract ? 'Contract' : 'Amount', subject_id: contract || String(amount?.[1]), role: 'payer', amount: amount ? Number(amount[1].replace(/,/g, '')) * (amount[2] === '万元' ? 10000 : 1) : null, currency: 'CNY', biz_time: at });
  return ev.map((e) => ({ ...e, chunk_id: chunkId, document_id: documentId, evidence_sha: sha(s) }));
}

export function putEvent(db, e) {
  for (const d of DDL) db.exec(d);
  const id = 'EV-' + sha(`${e.type}:${e.subject_id}:${e.biz_time}:${e.chunk_id}`).slice(0, 16);
  db.prepare('INSERT OR REPLACE INTO biz_event (id,type,subject_type,subject_id,role,amount,currency,biz_time,recorded_at,chunk_id,document_id,evidence_sha) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, e.type, e.subject_type, e.subject_id, e.role, e.amount, e.currency, e.biz_time, now(), e.chunk_id, e.document_id, e.evidence_sha);
  return id;
}
export function eventsFor(db, subjectId) {
  try { return db.prepare('SELECT * FROM biz_event WHERE subject_id=? ORDER BY biz_time').all(subjectId); } catch { return []; }
}
