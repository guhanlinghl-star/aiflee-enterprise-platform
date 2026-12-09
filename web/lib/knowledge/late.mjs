// knowledge/late —— 吸收 ColBERT/PLAID 的 late interaction：保留 token 级向量，检索时做细粒度对齐。
// 作用：术语密集/多条件长查询；通常只用于候选集重排，不做全库索引。
const norm = (v) => { const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1; return v.map((x) => x / n); };
const cos = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

/** 极简 token 向量：字符 2-gram 哈希到 d 维（演示 late interaction 的机制，非生产编码器）。 */
export function tokenVectors(text, d = 32) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const grams = [];
  for (let i = 0; i < Math.max(1, t.length - 1); i++) grams.push(t.slice(i, i + 2));
  return [...new Set(grams)].slice(0, 256).map((g) => {
    const v = new Array(d).fill(0);
    let h = 0;
    for (let i = 0; i < g.length; i++) h = (h * 31 + g.charCodeAt(i)) >>> 0;
    for (let i = 0; i < d; i++) v[i] = ((h >> (i % 24)) & 1) ? 1 : -1;
    return norm(v);
  });
}

/** MaxSim：查询每个 token 取候选里最相似的那个 token，再平均——ColBERT 的核心算子。 */
export function maxSim(queryTokens, docTokens) {
  if (!queryTokens.length || !docTokens.length) return 0;
  let sum = 0;
  for (const q of queryTokens) {
    let best = -1;
    for (const d of docTokens) { const s = cos(q, d); if (s > best) best = s; }
    sum += best;
  }
  return +(sum / queryTokens.length).toFixed(4);
}

/** 候选重排：对少量候选做 late interaction，返回排序与逐条分数。 */
export function rerank(query, candidates, { topK = 10 } = {}) {
  const q = tokenVectors(query);
  const scored = candidates.map((c) => ({ ...c, lateScore: maxSim(q, tokenVectors(c.text || c.body || '')) }));
  scored.sort((a, b) => b.lateScore - a.lateScore);
  return { query, top: scored.slice(0, topK), scored: scored.length };
}
