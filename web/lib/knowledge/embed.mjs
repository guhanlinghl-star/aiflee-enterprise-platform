// knowledge/embed —— 嵌入提供方注册表：本地词法（默认）+ OpenAI 兼容远端（BGE-M3/Jina/Qwen）。
// 铁律：向量空间不可混用。每条向量都带 model + dim；换模型必须整库重算，不做静默拼接。
import crypto from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 显式配置优先于隐式魔法：web/data/embed-config.json 或环境变量
const HERE = dirname(fileURLToPath(import.meta.url));
const CONF_PATH = () => process.env.AIFLEE_EMBED_CONFIG || resolve(HERE, '..', '..', 'data', 'embed-config.json');
let CONF_CACHE = null;
function conf() {
  if (CONF_CACHE) return CONF_CACHE;
  let c = {};
  try { const p = CONF_PATH(); if (existsSync(p)) c = JSON.parse(readFileSync(p, 'utf8')); } catch { c = {}; }
  CONF_CACHE = {
    provider: process.env.AIFLEE_EMBED || c.provider || 'local',
    url: process.env.AIFLEE_EMBED_URL || c.url || '',
    model: process.env.AIFLEE_EMBED_MODEL || (c.provider === 'remote' ? (c.model || 'bge-m3') : 'local-hash-256'),
    dim: Number(process.env.AIFLEE_EMBED_DIM || c.dim || 256),
  };
  return CONF_CACHE;
}
export const dim = () => conf().dim;
export const modelName = () => conf().model;
export const DIM = 256; // 本地哈希的固定维度（兼容旧调用）

/** 中文 2-gram + 英文词，哈希到固定维度，L2 归一化（词法，不是语义）。 */
export function embedLocal(text, dim = DIM) {
  const v = new Float64Array(dim);
  const s = String(text || '').toLowerCase();
  const grams = [];
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    if (!/\s/.test(g)) grams.push(g);
  }
  for (const w of s.split(/[^\p{L}\p{N}]+/u)) if (w && w.length > 1 && /^[\p{Script=Latin}]+$/u.test(w)) grams.push(w);
  if (!grams.length) return Array.from(v);
  for (const g of grams) {
    const h = crypto.createHash('sha1').update(g).digest();
    const idx = h.readUInt32BE(0) % dim;
    const sign = h[4] % 2 === 0 ? 1 : -1;
    v[idx] += sign * (1 + Math.log(1 + g.length));
  }
  let n = 0; for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return Array.from(v, (x) => +(x / n).toFixed(6));
}

/** 远端 OpenAI 兼容 /v1/embeddings（BGE-M3、Jina、Qwen、OpenAI 均可）。失败不降级，直接抛。 */
async function embedRemote(text, { url, model, key, dim }) {
  const endpoint = (url || conf().url || '').replace(/\/$/, '');
  if (!endpoint) throw Object.assign(new Error('未配置嵌入地址（AIFLEE_EMBED_URL 或 web/data/embed-config.json）'), { code: 501 });
  const r = await fetch(`${endpoint}/embeddings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key || process.env.AIFLEE_EMBED_KEY ? { authorization: 'Bearer ' + (key || process.env.AIFLEE_EMBED_KEY) } : {}) },
    body: JSON.stringify({ model: model || process.env.AIFLEE_EMBED_MODEL_REMOTE || 'bge-m3', input: String(text || '') }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw Object.assign(new Error('嵌入上游失败：' + r.status + ' ' + (await r.text()).slice(0, 200)), { code: 502 });
  const d = await r.json();
  const vec = d?.data?.[0]?.embedding;
  if (!Array.isArray(vec) || !vec.length) throw Object.assign(new Error('嵌入响应缺 embedding'), { code: 502 });
  return { vector: vec.map((x) => +x.toFixed(6)), model: d.model || model, dim: vec.length };
}

/** 统一入口：local（默认）| remote。 */
const ECACHE = new Map();
export async function embed(text, opts = {}) {
  const c = conf();
  const provider = opts.provider || c.provider;
  const ck = `${provider}|${c.model}|${String(text).slice(0, 200)}`;
  if (ECACHE.has(ck)) return ECACHE.get(ck);
  if (provider === 'local') return { model: 'local-hash-256', dim: DIM, vector: embedLocal(text, opts.dim || DIM), provider: 'local' };
  if (provider === 'remote') { const r = { ...(await embedRemote(text, { url: opts.url, model: opts.model, key: opts.key, dim: opts.dim })), provider: 'remote' }; if (ECACHE.size > 2000) ECACHE.clear(); ECACHE.set(ck, r); return r; }
  throw Object.assign(new Error(`未知嵌入提供方：${provider}`), { code: 501 });
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? d / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/** 可用性探针：给运维/健康检查用，不假装可用。 */
export async function probe({ url = process.env.AIFLEE_EMBED_URL, model } = {}) {
  const c = conf();
  if (c.provider !== 'remote') return { ok: true, provider: 'local', model: 'local-hash-256', dim: DIM, note: '词法哈希向量，非语义模型' };
  if (!url) return { ok: false, provider: 'remote', reason: '未配置 AIFLEE_EMBED_URL' };
  try {
    const r = await embedRemote('probe', { url, model, dim: 8 });
    return { ok: true, provider: 'remote', model: r.model, dim: r.dim };
  } catch (e) { return { ok: false, provider: 'remote', reason: String(e.message || e) }; }
}

/** 换模型后整库重算：先读旧版本清单，再逐块重算，最后写新版本。拒绝混用。 */
export async function reembed(db, { batch = 200, onProgress } = {}) {
  const rows = db.prepare('SELECT chunk_id, text, model FROM doc_chunk').all();
  const upd = db.prepare('UPDATE doc_chunk SET embedding=?, model=? WHERE chunk_id=?');
  let changed = 0, skipped = 0;
  for (const r of rows) {
    const e = await embed(r.text);
    if (r.model === e.model) { skipped++; continue; }
    upd.run(JSON.stringify(e.vector), e.model, r.chunk_id);
    changed++;
    if (onProgress && changed % batch === 0) onProgress({ changed, total: rows.length });
  }
  return { total: rows.length, changed, skipped };
}
