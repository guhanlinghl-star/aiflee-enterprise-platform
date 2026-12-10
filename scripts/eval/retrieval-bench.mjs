// eval/retrieval-bench —— 同一评测集上逐方法对比（三类查询 × 九种方法），全部可复算。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { buildStats, bm25, idfVector, weightedRRF, idfLateScore, ndcgAt, mrrAt, tokenize } from '../../web/lib/knowledge/rank.mjs';
import { embedLocal, cosine, embed } from '../../web/lib/knowledge/embed.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// 默认用本地词法向量跑基准（CI 无需模型服务）；AIFLEE_BENCH_SEM=1 才测语义通道
const USE_SEM = process.env.AIFLEE_BENCH_SEM === '1';
if (!USE_SEM) process.env.AIFLEE_EMBED = 'local';
const db = new DatabaseSync(resolve(ROOT, 'web/data/platform.db'), { readOnly: true });
const raw = db.prepare('SELECT chunk_id, document_id, seq, text, embedding FROM doc_chunk WHERE embedding IS NOT NULL').all();
const stats = buildStats(raw);

// 预计算：token 频次 + IDF 向量 + 旧哈希向量，避免重复 tokenize
const rows = raw.map((r) => {
  const toks = tokenize(r.text);
  const tf = new Map(); for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
  return { chunk_id: r.chunk_id, text: r.text, len: toks.length, tf, tokset: new Set(toks), idfVec: idfVector(r.text, stats), semVec: JSON.parse(r.embedding), hashVec: embedLocal(r.text) };
});
const K1 = Number(process.env.BM25_K1 || 1.2);
const B = Number(process.env.BM25_B || 0.75);
const W = { bm25: Number(process.env.W_BM25 || 1.0), vecold: Number(process.env.W_VECOLD || 0.6), vecidf: Number(process.env.W_VECIDF || 0.4) };
const RERANK = process.env.RERANK || 'idf';
const bm25Pre = (q, r, k1 = K1, b = B) => {
  const qs = [...new Set(tokenize(q))];
  let s = 0;
  for (const t of qs) {
    const f = r.tf.get(t) || 0;
    if (!f) continue;
    const df = stats.df.get(t) || 0;
    const idf = Math.log(1 + (stats.n - df + 0.5) / (df + 0.5));
    s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * r.len / stats.avgLen));
  }
  return s;
};

let seed = 20261209;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const sample = [...rows].sort(() => rnd() - 0.5).slice(0, 60);
const rare = (r, n) => [...r.tokset].map((t) => ({ t, w: Math.log(1 + rows.length / (stats.df.get(t) || 1)) })).filter((x) => x.t.length >= 2).sort((a, b) => b.w - a.w).slice(0, n).map((x) => x.t);

const cases = [];
for (const r of sample) {
  const toks = rare(r, 4);
  cases.push({ type: 'literal', query: toks.join(' '), positive: r.chunk_id });
  cases.push({ type: 'verbose', query: `请说明 ${rare(r, 2).join(' ')} 的处理流程与责任人是谁`, positive: r.chunk_id });
  cases.push({ type: 'short', query: rare(r, 1)[0] || '', positive: r.chunk_id });
}
const SYN = { '报销': '费用', '审批': '审核', '付款': '支付', '采购': '采买', '合同': '协议', '供应商': '供货商', '考勤': '打卡', '薪酬': '工资', '项目': '工程', '发票': '票据' };
for (const r of sample) {
  const toks = rare(r, 3).map((t) => SYN[t] || t);
  cases.push({ type: 'paraphrase', query: toks.join(' '), positive: r.chunk_id });
}
const byType = (t) => cases.filter((c) => c.type === t);
const K = 10;

const rankers = {
  'kw-old': (q) => {
    const grams = [...new Set(String(q).split(' ').filter(Boolean))];
    return rows.map((r) => ({ chunk_id: r.chunk_id, s: grams.reduce((n, g) => n + (r.tokset.has(g) ? 1 : 0), 0) / Math.max(1, grams.length) }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  },
  'bm25': (q) => rows.map((r) => ({ chunk_id: r.chunk_id, s: bm25Pre(q, r) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s),
  'vec-hash': (q) => { const qv = embedLocal(q); return rows.map((r) => ({ chunk_id: r.chunk_id, s: cosine(qv, r.hashVec) })).sort((a, b) => b.s - a.s); },
  ...(USE_SEM ? { 'vec-sem': async (q) => { const qv = await semVec(q); return rows.map((r) => ({ chunk_id: r.chunk_id, s: cosine(qv, r.semVec) })).sort((a, b) => b.s - a.s); } } : {}),
  'vec-idf': (q) => { const qv = idfVector(q, stats); return rows.map((r) => ({ chunk_id: r.chunk_id, s: cosine(qv, r.idfVec) })).sort((a, b) => b.s - a.s); },
};

const fused = (q, weights) => {
  const kw = rankers.bm25(q).slice(0, 50);
  const vec = rankers['vec-idf'](q).slice(0, 50);
  return weightedRRF({ bm25: kw, vec }, { k: 60, weights }).map((x) => ({ chunk_id: x.id, s: x.score }));
};
rankers['rrf-equal'] = (q) => fused(q, { bm25: 1, vec: 1 });
rankers['rrf-weighted'] = (q) => fused(q, { bm25: W.bm25, vec: W.vecold });
rankers['rrf-3ch'] = async (q) => {
  const kw = rankers.bm25(q).slice(0, 50);
  const vo = rankers['vec-hash'](q).slice(0, 50);
  const vi = rankers['vec-idf'](q).slice(0, 50);
  const vs = USE_SEM ? (await rankers['vec-sem'](q)).slice(0, 50) : [];
  return weightedRRF({ bm25: kw, vec: vs, vecidf: vi }, { k: 60, weights: { bm25: W.bm25, vec: 0.8, vecidf: W.vecidf } }).map((x) => ({ chunk_id: x.id, s: x.score }));
};
const byId = new Map(rows.map((r) => [r.chunk_id, r]));
rankers['late-old'] = async (q) => {
  const base = fused(q, { bm25: W.bm25, vec: 0.8 }).slice(0, 30);
  const qv = tokenize(q).slice(0, 40).map((t) => embedLocal(t, 32));
  return base.map((x) => {
    const dv = tokenize(byId.get(x.chunk_id)?.text || '').slice(0, 200).map((t) => embedLocal(t, 32));
    let sum = 0; if (qv.length && dv.length) { for (const a of qv) { let best = -1; for (const b of dv) { const s = cosine(a, b); if (s > best) best = s; } sum += best; } }
    return { chunk_id: x.chunk_id, s: qv.length && dv.length ? sum / qv.length : 0 };
  }).sort((a, b) => b.s - a.s);
};
rankers['late-idf'] = async (q) => {
  const base = (RERANK === '3ch' ? await rankers['rrf-3ch'](q) : fused(q, { bm25: W.bm25, vec: W.vecold })).slice(0, 30);
  return base.map((x) => ({ chunk_id: x.chunk_id, s: idfLateScore(q, byId.get(x.chunk_id)?.text || '', stats) })).sort((a, b) => b.s - a.s);
};

const SEMQ = new Map();
async function semVec(q) { if (!SEMQ.has(q)) { const r = await embed(q); SEMQ.set(q, r.vector); } return SEMQ.get(q); }
const results = {};
async function score(name, fn) {
  results[name] = {};
  for (const type of ['literal', 'verbose', 'short', 'paraphrase']) {
    let recall = 0, ndcg = 0, mrr = 0;
    const set = byType(type);
    for (const c of set) {
      const ranked = await fn(c.query);
      const ids = ranked.slice(0, K).map((x) => x.chunk_id);
      if (ids.includes(c.positive)) recall++;
      ndcg += ndcgAt(ids, [c.positive], K);
      mrr += mrrAt(ids, [c.positive], K);
    }
    results[name][type] = { recall: +(recall / set.length).toFixed(3), ndcg: +(ndcg / set.length).toFixed(3), mrr: +(mrr / set.length).toFixed(3) };
  }
  const all = Object.values(results[name]);
  results[name].avg = { ndcg: +(all.reduce((s, x) => s + x.ndcg, 0) / all.length).toFixed(3) };
}
for (const [name, fn] of Object.entries(rankers)) await score(name, fn);
const out = { at: new Date().toISOString(), cases: cases.length, corpus: rows.length, k: K, results };
writeFileSync(resolve(ROOT, 'backups/retrieval-bench.json'), JSON.stringify(out, null, 1));
for (const [n, v] of Object.entries(results)) {
  console.log(`${n.padEnd(13)} literal ${v.literal.ndcg.toFixed(3)} | verbose ${v.verbose.ndcg.toFixed(3)} | short ${v.short.ndcg.toFixed(3)} | avg ${v.avg.ndcg.toFixed(3)}`);
}
