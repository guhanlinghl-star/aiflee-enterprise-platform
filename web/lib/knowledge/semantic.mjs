// knowledge/semantic —— 分布语义：PPMI 共现向量（word2vec 的统计前身），零依赖、可离线训练。
// 能力边界：只覆盖语料里出现过的词；同义改写若含 OOV 词则无效。它不是神经网络 embedding，别当 BGE-M3 用。
import { tokenize } from './rank.mjs';

export function train(texts, { minCount = 3, window = 4 } = {}) {
  const docs = texts.map((t) => tokenize(t));
  const counts = new Map();
  for (const d of docs) for (const t of d) counts.set(t, (counts.get(t) || 0) + 1);
  const vocab = new Map();
  for (const [t, c] of counts) if (c >= minCount) vocab.set(t, vocab.size);
  if (!vocab.size) return { vocab: new Map(), rows: new Map(), docs: 0 };
  const co = new Map();
  for (const d of docs) {
    const ids = d.map((t) => vocab.get(t)).filter((x) => x !== undefined);
    for (let i = 0; i < ids.length; i++) {
      for (let w = 1; w <= window; w++) {
        const j = i + w; if (j >= ids.length) break;
        co.set(ids[i] + ':' + ids[j], (co.get(ids[i] + ':' + ids[j]) || 0) + 1);
        co.set(ids[j] + ':' + ids[i], (co.get(ids[j] + ':' + ids[i]) || 0) + 1);
      }
    }
  }
  const total = [...co.values()].reduce((a, b) => a + b, 0) || 1;
  const rowS = new Map(), colS = new Map();
  for (const [k, v] of co) { const [a, b] = k.split(':').map(Number); rowS.set(a, (rowS.get(a) || 0) + v); colS.set(b, (colS.get(b) || 0) + v); }
  const rows = new Map();
  for (const [k, v] of co) {
    const [a, b] = k.split(':').map(Number);
    const pmi = Math.log((v / total) / ((rowS.get(a) / total) * (colS.get(b) / total) + 1e-12));
    if (pmi <= 0) continue;
    if (!rows.has(a)) rows.set(a, new Map());
    rows.get(a).set(b, +pmi.toFixed(4));
  }
  // 反转：词 → 词向量（行号）
  const wordVec = new Map();
  for (const [t, id] of vocab) wordVec.set(t, rows.get(id) || new Map());
  return { vocab, rows, wordVec, docs: docs.length };
}

const norm = (m) => { let n = 0; for (const v of m.values()) n += v * v; n = Math.sqrt(n) || 1; const out = new Map(); for (const [k, v] of m) out.set(k, v / n); return out; };

/** 文本向量：词向量平均后再归一（OOV 词跳过）。 */
export function embedText(model, text) {
  const acc = new Map();
  let used = 0;
  for (const t of tokenize(text)) {
    const v = model.wordVec?.get(t);
    if (!v || !v.size) continue;
    used++;
    for (const [k, x] of v) acc.set(k, (acc.get(k) || 0) + x);
  }
  if (!used) return null;
  return norm(acc);
}

export function sim(a, b) {
  if (!a || !b) return 0;
  let d = 0, na = 0, nb = 0;
  for (const [k, v] of a) { na += v * v; const w = b.get(k); if (w) d += v * w; }
  for (const v of b.values()) nb += v * v;
  return d / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

/** 训练 + 缓存到文件（避免每次启动重训）。 */
export async function loadOrTrain(db, { cachePath, texts } = {}) {
  const fs = await import('node:fs');
  if (cachePath && fs.existsSync(cachePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const wordVec = new Map(Object.entries(raw.wordVec).map(([k, v]) => [k, new Map(Object.entries(v))]));
      const vocab = new Map(Object.entries(raw.vocab));
      return { vocab, wordVec, docs: raw.docs, cached: true };
    } catch { /* 损坏则重训 */ }
  }
  const rows = texts || db.prepare('SELECT text FROM doc_chunk LIMIT 20000').all().map((r) => r.text);
  const model = train(rows);
  if (cachePath) {
    const out = { docs: model.docs, vocab: Object.fromEntries(model.vocab), wordVec: Object.fromEntries([...model.wordVec].map(([k, v]) => [k, Object.fromEntries(v)])) };
    try { fs.writeFileSync(cachePath, JSON.stringify(out)); } catch { /* 只读环境忽略 */ }
  }
  return model;
}
