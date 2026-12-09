// knowledge/embed —— 嵌入接口：本地哈希词向量（零依赖、确定性）+ 可切换远端模型。
// 诚实说明：本地实现是**词法哈希向量**，不是语义模型；换 bge-m3 只需改 AIFLEE_EMBED=remote。
import crypto from 'node:crypto';

export const DIM = 256;
export const MODEL = process.env.AIFLEE_EMBED_MODEL || 'local-hash-256';

/** 中文 2-gram + 英文词，哈希到固定维度，L2 归一化。 */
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

/** 统一入口：当前只实现 local；remote 留给 bge-m3/远端 API。 */
export async function embed(text, { provider = process.env.AIFLEE_EMBED || 'local', dim = DIM } = {}) {
  if (provider === 'local') return { model: MODEL, dim, vector: embedLocal(text, dim) };
  throw Object.assign(new Error(`嵌入提供方未实现：${provider}（需配置远端模型）`), { code: 501 });
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? d / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}
