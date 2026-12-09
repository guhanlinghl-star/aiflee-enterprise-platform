// 轻量向量检索：字符 bigram 哈希到 256 维，余弦相似度
const DIM = 256;
const hash = (s) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h;
};

export function embed(text) {
  const v = new Float32Array(DIM);
  const s = String(text).toLowerCase().replace(/\s+/g, ' ');
  for (let i = 0; i < s.length; i++) {
    const bi = s.slice(i, i + 2);
    if (bi.length < 2) continue;
    const h = hash(bi);
    v[h % DIM] += (h & 0x100) ? 1 : -1;
  }
  let n = 0;
  for (let i = 0; i < DIM; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < DIM; i++) v[i] /= n;
  return v;
}

export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < DIM; i++) s += a[i] * b[i];
  return s;
}

export function buildIndex(docs) {
  return docs.map((d) => ({ ...d, vec: embed(d.title + ' ' + (d.text || '') + ' ' + (d.tags || []).join(' ')) }));
}

export function search(index, q, k = 6) {
  const qv = embed(q);
  return index
    .map((d) => ({ ...d, score: cosine(qv, d.vec) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
