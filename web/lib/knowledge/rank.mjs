// knowledge/rank —— 检索打分的"正经实现"：BM25、IDF 加权向量、加权 RRF、IDF 加权 late interaction。
// 与旧实现的差别都可被同一评测集量化（scripts/eval/retrieval-bench.mjs）。
import crypto from 'node:crypto';
import { cosine } from './embed.mjs';

export const DIM = 256;
const hash = (g) => crypto.createHash('sha1').update(g).digest();

/** 中文 2-gram + 英文词元；统一小写。 */
export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const out = [];
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    if (!/\s/.test(g)) out.push(g);
  }
  for (const w of s.split(/[^\p{L}\p{N}]+/u)) if (w && w.length > 1 && /^[\p{Script=Latin}]+$/u.test(w)) out.push(w);
  return out;
}

/** 语料统计：df、平均长度、N。BM25 与 IDF 向量共用。 */
export function buildStats(rows) {
  const df = new Map();
  let totalLen = 0;
  for (const r of rows) {
    const toks = tokenize(r.text);
    totalLen += toks.length;
    for (const t of new Set(toks)) df.set(t, (df.get(t) || 0) + 1);
  }
  const n = rows.length || 1;
  return { df, n, avgLen: totalLen / n };
}

const idf = (stats, term) => Math.log(1 + (stats.n - (stats.df.get(term) || 0) + 0.5) / ((stats.df.get(term) || 0) + 0.5));

/** BM25：TF 饱和 + IDF + 长度归一。 */
export function bm25(query, text, stats, { k1 = 1.2, b = 0.75 } = {}) {
  const qs = tokenize(query);
  const ts = tokenize(text);
  if (!qs.length || !ts.length) return 0;
  const tf = new Map();
  for (const t of ts) tf.set(t, (tf.get(t) || 0) + 1);
  const len = ts.length;
  let score = 0;
  for (const q of new Set(qs)) {
    const f = tf.get(q) || 0;
    if (!f) continue;
    score += idf(stats, q) * (f * (k1 + 1)) / (f + k1 * (1 - b + b * len / stats.avgLen));
  }
  return score;
}

/** IDF 加权哈希向量：稀有 n-gram 权重更高，减少高频虚词主导。 */
export function idfVector(text, stats, dim = DIM) {
  const v = new Float64Array(dim);
  const toks = tokenize(text);
  if (!toks.length) return Array.from(v);
  for (const t of toks) {
    const w = Math.max(0.05, idf(stats, t));
    const h = hash(t);
    v[h.readUInt32BE(0) % dim] += (h[4] % 2 === 0 ? 1 : -1) * w;
  }
  let n = 0; for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return Array.from(v, (x) => +(x / n).toFixed(6));
}

/** 加权 RRF：按各通道历史表现给权重，而不是等权。 */
export function weightedRRF(lists, { k = 60, weights = {} } = {}) {
  const acc = new Map();
  for (const [name, rows] of Object.entries(lists)) {
    const w = weights[name] ?? 1;
    rows.forEach((r, i) => {
      const key = r.chunk_id || r.id;
      acc.set(key, (acc.get(key) || 0) + w / (k + i + 1));
    });
  }
  return [...acc.entries()].sort((a, b) => b[1] - a[1]).map(([id, s]) => ({ id, score: +s.toFixed(6) }));
}

/** IDF 加权 late interaction：token 向量按 IDF 缩放后再 MaxSim。 */
export function idfTokens(text, stats, dim = 32) {
  const toks = [...new Set(tokenize(text))].slice(0, 200);
  return toks.map((t) => {
    const w = Math.max(0.05, idf(stats, t));
    const h = hash(t);
    const v = new Array(dim).fill(0);
    for (let i = 0; i < dim; i++) v[i] = ((h[i % 20] >> (i % 8)) & 1 ? 1 : -1) * w;
    const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
    return v.map((x) => x / n);
  });
}

export function idfLateScore(query, text, stats) {
  const q = idfTokens(query, stats), d = idfTokens(text, stats);
  if (!q.length || !d.length) return 0;
  let sum = 0;
  for (const a of q) { let best = -1; for (const b of d) { const s = cosine(a, b); if (s > best) best = s; } sum += best; }
  return +(sum / q.length).toFixed(4);
}

/** nDCG@k：用于评测集（单正例时等价于 1/log2(rank+1)）。 */
export function ndcgAt(rankedIds, positives, k = 10) {
  const pos = new Set(positives);
  let dcg = 0;
  for (let i = 0; i < Math.min(k, rankedIds.length); i++) if (pos.has(rankedIds[i])) dcg += 1 / Math.log2(i + 2);
  return +dcg.toFixed(4);
}
export function mrrAt(rankedIds, positives, k = 10) {
  const pos = new Set(positives);
  for (let i = 0; i < Math.min(k, rankedIds.length); i++) if (pos.has(rankedIds[i])) return +(1 / (i + 1)).toFixed(4);
  return 0;
}
