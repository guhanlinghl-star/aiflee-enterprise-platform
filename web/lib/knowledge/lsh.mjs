// knowledge/lsh —— SimHash + 分带 LSH：近似去重与"相似文档"召回，O(n) 建桶，不依赖模型。
// 64 位签名，海明距离 ≤3 视为近似重复；分 4 带 ×16 位建桶，候选再验海明距离。
import crypto from 'node:crypto';

const MASK = (1n << 64n) - 1n;
const hash64 = (s) => BigInt('0x' + crypto.createHash('sha1').update(s).digest('hex').slice(0, 16));

/** SimHash：按词元哈希的比特投票，权重用词频。 */
export function simhash(text, { bits = 64 } = {}) {
  const toks = String(text || '').toLowerCase().match(/[\u4e00-\u9fa5]{2}|[a-z0-9]{2,}/g) || [];
  if (!toks.length) return '0'.repeat(16);
  const v = new Array(bits).fill(0);
  const tf = new Map();
  for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
  for (const [t, w] of tf) {
    const h = hash64(t);
    for (let i = 0; i < bits; i++) {
      const bit = (h >> BigInt(i)) & 1n;
      v[i] += bit ? w : -w;
    }
  }
  let sig = 0n;
  for (let i = 0; i < bits; i++) if (v[i] > 0) sig |= (1n << BigInt(i));
  return sig.toString(16).padStart(16, '0');
}

export function hamming(a, b) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/** 分带 LSH：4 带 × 16 位。同带同值才可能是近邻，候选再算海明距离。 */
export function bandKeys(sig, bands = 4) {
  const n = BigInt('0x' + sig);
  const width = 64 / bands;
  const out = [];
  for (let b = 0; b < bands; b++) {
    const shift = BigInt(b * width);
    const part = (n >> shift) & ((1n << BigInt(width)) - 1n);
    out.push(`${b}:${part.toString(16)}`);
  }
  return out;
}

/** 建索引：simhash 落到 band 桶。 */
export function buildLsh(rows, { bands = 4 } = {}) {
  const buckets = new Map();
  const sigs = new Map();
  for (const r of rows) {
    const sig = r.sig || simhash(r.text);
    sigs.set(r.chunk_id, sig);
    for (const k of bandKeys(sig, bands)) {
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(r.chunk_id);
    }
  }
  return { buckets, sigs };
}

/** 查近邻：候选合并后按海明距离过滤。 */
export function nearDup(index, text, { maxDistance = 3, bands = 4, limit = 20 } = {}) {
  const sig = simhash(text);
  const cand = new Set();
  for (const k of bandKeys(sig, bands)) for (const id of index.buckets.get(k) || []) cand.add(id);
  const out = [];
  for (const id of cand) {
    const d = hamming(sig, index.sigs.get(id));
    if (d <= maxDistance) out.push({ chunk_id: id, distance: d });
  }
  return out.sort((a, b) => a.distance - b.distance).slice(0, limit);
}

/** 全库重复率画像：按 LSH 桶内两两比较（桶通常很小）。 */
export function duplicationReport(rows, { maxDistance = 3 } = {}) {
  const index = buildLsh(rows);
  let pairs = 0, dupGroups = 0;
  const seen = new Set();
  for (const [k, ids] of index.buckets) {
    if (ids.length < 2) continue;
    dupGroups++;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = ids[i] < ids[j] ? ids[i] + '|' + ids[j] : ids[j] + '|' + ids[i];
        if (seen.has(key)) continue;
        seen.add(key);
        if (hamming(index.sigs.get(ids[i]), index.sigs.get(ids[j])) <= maxDistance) pairs++;
      }
    }
  }
  return { rows: rows.length, dupGroups, pairs, rate: +(pairs / Math.max(1, rows.length)).toFixed(4) };
}
