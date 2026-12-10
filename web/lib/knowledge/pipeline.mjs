// knowledge/pipeline —— 把"加工 → 索引 → 召回 → 融合 → 重排 → 证据"整条链显式化，并给逐阶段诊断。
import { embed, cosine, modelName, DIM } from './embed.mjs';
import { rerank } from './late.mjs';
import { buildStats, bm25, weightedRRF, idfLateScore } from './rank.mjs';
import { meta as annMeta, search as annSearch } from './ann.mjs';
import { classify, exactSearch, graphSearch, expandContext, shouldUseANN } from './router.mjs';
import { filterByTags, tagText, tagStats } from './tags.mjs';
import { loadDf, rebuildDf, cacheGet, cacheSet, cacheKey, feedbackStats } from './store.mjs';
import { loadOrTrain as loadSemantic, train as trainSemantic, embedText as semEmbed, sim as semSim } from './semantic.mjs';
import { verifyAnswer } from './grounding.mjs';

const gramsOf = (q) => { const t = String(q).toLowerCase().replace(/\s+/g, ''); const g = []; for (let i = 0; i < Math.max(1, t.length - 1); i++) g.push(t.slice(i, i + 2)); return [...new Set(g)]; };
const t0 = () => Number(process.hrtime.bigint()) / 1e6;
const ROOT_OF = () => process.env.AIFLEE_ROOT || process.cwd();
// 向量缓存：避免每次查询重复 JSON.parse 数千万字符（1024 维 × 2.4k ≈ 35MB）
let VEC_CACHE = { key: '', map: null };
function vectorMap(db) {
  const n = db.prepare('SELECT COUNT(*) c FROM doc_chunk WHERE embedding IS NOT NULL').get().c;
  const key = String(n);
  if (VEC_CACHE.map && VEC_CACHE.key === key) return VEC_CACHE.map;
  const map = new Map();
  for (const r of db.prepare('SELECT chunk_id, embedding FROM doc_chunk WHERE embedding IS NOT NULL').all()) {
    try { map.set(r.chunk_id, JSON.parse(r.embedding)); } catch { /* 坏向量跳过 */ }
  }
  VEC_CACHE = { key, map };
  return map;
}
let SEM_CACHE = { n: -1, model: null };

// 语料统计缓存：按 (行数, 最大 rowid) 失效；大库应改为预计算 df 表
let STATS_CACHE = { key: '', stats: null, at: 0 };
function corpusStats(db) {
  const n = db.prepare('SELECT COUNT(*) c FROM doc_chunk WHERE embedding IS NOT NULL').get().c;
  const key = String(n);
  if (STATS_CACHE.stats && STATS_CACHE.key === key && Date.now() - STATS_CACHE.at < 60000) return STATS_CACHE.stats;
  // 优先读 df 快照；快照行数与语料不一致则重建（小库成本可接受，大库应增量）
  let stats = loadDf(db);
  if (!stats || stats.n !== n) { try { rebuildDf(db); stats = loadDf(db); } catch { stats = null; } }
  if (!stats) {
    const rows = db.prepare('SELECT chunk_id, text FROM doc_chunk WHERE embedding IS NOT NULL LIMIT 50000').all();
    stats = buildStats(rows);
  }
  STATS_CACHE = { key, stats, at: Date.now() };
  return stats;
}

/** 数据侧统计：加工与索引到底有多少料。 */
export function stats(db, cdb = null) {
  const c = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
  const doc = c('SELECT COUNT(*) n FROM document');
  const chunk = c('SELECT COUNT(*) n FROM doc_chunk');
  const withVec = c('SELECT COUNT(*) n FROM doc_chunk WHERE embedding IS NOT NULL');
  const audit = c('SELECT COUNT(*) n FROM audit_log');
  const event = c('SELECT COUNT(*) n FROM event_log');
  const ents = c('SELECT COUNT(*) n FROM kg_entity');
  const edges = c('SELECT COUNT(*) n FROM edge_bitemporal');
  const runs = c('SELECT COUNT(*) n FROM kg_ingest_run');
  const out = {
    documents: doc?.n ?? 0, chunks: chunk?.n ?? 0, vectors: withVec?.n ?? 0,
    entities: ents?.n ?? 0, edges: edges?.n ?? 0, ingestRuns: runs?.n ?? 0,
    vectorCoverage: chunk?.n ? +((withVec?.n || 0) / chunk.n).toFixed(3) : 0,
    audit: audit?.n ?? 0, events: event?.n ?? 0,
    tags: (() => { try { return tagStats(db).total; } catch { return 0; } })(),
    feedback: (() => { try { return feedbackStats(db).total; } catch { return 0; } })(),
    events: (() => { try { return db.prepare('SELECT COUNT(*) c FROM biz_event').get().c; } catch { return 0; } })(),
    ann: (() => { const m = annMeta(db); return m ? { lists: Number(m.lists), n: Number(m.n), model: m.model, dim: Number(m.dim) } : null; })(),
    sample: (() => { try { return cdb.prepare('SELECT COUNT(*) n FROM co_doc').n; } catch { return 0; } })(),
  };
  return out;
}

/** 跑一次真实检索并返回逐阶段轨迹（前端可视化用）。 */
export async function trace(db, { query, role = 'employee', limit = 5, k = 60 }) {
  const timings = {};
  let t = t0();
  const ck = cacheKey(db, { query, role });
  const cached = cacheGet(ck);
  if (cached) return { ...cached, cached: true };
  const route = classify(query);
  const qv = (await embed(query)).vector;
  const grams = gramsOf(query);
  timings.understand = +(t0() - t).toFixed(1);

  t = t0();
  const ann = annMeta(db);
  let rows, engine = 'exact-scan', scannedLists = 0, annCandidates = 0;
  const chunkN = db.prepare('SELECT COUNT(*) c FROM doc_chunk').get().c;
  const useANN = shouldUseANN(chunkN, annMeta(db)?.dim || DIM);
  if (useANN && ann && ann.model === modelName()) {
    const r = annSearch(db, { queryVec: qv, k: 200, nprobe: 16, model: modelName() });
    if (r.ok) { rows = r.hits; engine = 'ann-ivf'; scannedLists = r.scannedLists; annCandidates = r.candidates; }
  }
  if (!rows) rows = db.prepare('SELECT chunk_id,document_id,seq,text,acl,heading,embedding FROM doc_chunk LIMIT 5000').all();
  timings.load = +(t0() - t).toFixed(1);

  t = t0();
  const VEC = vectorMap(db);
  const allowed = [], deniedList = [];
  for (const r of rows) {
    const acl = String(r.acl || '').split(',').map((s) => s.trim());
    if (!(acl.includes(role) || acl.includes('*'))) { deniedList.push(r.chunk_id); continue; }
    const vec = VEC.get(r.chunk_id) || null;
    allowed.push({ ...r, vec, vScore: vec ? cosine(qv, vec) : 0, snippet: String(r.text).slice(0, 70) });
  }
  timings.filter = +(t0() - t).toFixed(1);

  t = t0();
  // BM25 需要全局 df：候选集小的时候用全量语料统计（大库应改预计算 df 表）
  const stats = corpusStats(db);
  for (const a of allowed) a.kwScore = bm25(query, a.text, stats);
  const byKw = [...allowed].filter((x) => x.kwScore > 0).sort((a, b) => b.kwScore - a.kwScore).slice(0, 50);
  const byVec = [...allowed].sort((a, b) => b.vScore - a.vScore).slice(0, 50);
  // 分布语义通道（可选）：模型缺失时自动跳过，不假装有
  let semChannel = [], semModel = null;
  try {
    const nChunks = db.prepare('SELECT COUNT(*) c FROM doc_chunk').get().c;
    if (!SEM_CACHE.model || SEM_CACHE.n !== nChunks) {
      SEM_CACHE.model = await loadSemantic(db, { cachePath: `${ROOT_OF()}/backups/semantic-model.json` });
      if (!SEM_CACHE.model?.wordVec?.size) { const rows = db.prepare('SELECT text FROM doc_chunk LIMIT 20000').all().map((r) => r.text); SEM_CACHE.model = trainSemantic(rows); }
      SEM_CACHE.n = nChunks;
    }
    semModel = SEM_CACHE.model;
    if (semModel?.wordVec?.size) {
      const qv2 = semEmbed(semModel, query);
      if (qv2) {
        for (const a of allowed) a.semScore = semSim(qv2, semEmbed(semModel, a.text));
        semChannel = [...allowed].filter((x) => (x.semScore || 0) > 0.15).sort((a, b) => b.semScore - a.semScore).slice(0, 50);
      }
    }
  } catch { semModel = null; }
  const qGrams = [...new Set(grams)];
  for (const a of allowed) a.cov = qGrams.length ? qGrams.filter((g) => String(a.text).toLowerCase().includes(g)).length / qGrams.length : 0;
  const byCov = [...allowed].filter((x) => x.cov > 0).sort((a, b) => b.cov - a.cov).slice(0, 50);
  const channels = { cov: byCov.map((x) => ({ chunk_id: x.chunk_id, s: x.cov })), bm25: byKw.map((x) => ({ chunk_id: x.chunk_id, s: x.kwScore })), vec: byVec.map((x) => ({ chunk_id: x.chunk_id, s: x.vScore })) };
  const weights = { cov: 1.0, bm25: 0.9, vec: 0.8 };
  if (semChannel.length) { channels.sem = semChannel.map((x) => ({ chunk_id: x.chunk_id, s: x.semScore })); weights.sem = 0.6; }
  const fusedRank = weightedRRF(channels, { k: 60, weights });
  const byId = new Map(allowed.map((r) => [r.chunk_id, r]));
  const fused = fusedRank.map((x) => ({ ...byId.get(x.id), rrf: x.score }));
  timings.fuse = +(t0() - t).toFixed(1);
  timings.fuse = +(t0() - t).toFixed(1);

  t = t0();
  const topLate = fused.slice(0, Math.max(limit, 10)).map((x) => ({ ...x, lateScore: idfLateScore(query, x.text, stats) }));
  timings.rerank = +(t0() - t).toFixed(1);

  // 结构化精确通道：编号命中直接置顶（高置信，不参与向量排序）
  t = t0();
  const exactHits = exactSearch(db, route, { role, limit: limit });
  const context = expandContext(db, topLate.slice(0, 2).map((x) => ({ ...x, seq: x.seq })), { role, window: 1 });
  const graph = route.needsGraph ? graphSearch(db, route, { role }) : { hops: 0, evidence: [] };
  // 标记通道：查询词命中标签词典时，用位图先缩圈（便宜且可解释）
  const qTags = tagText(query).map((x) => x.tag);
  let tagHits = [];
  if (qTags.length) {
    try { const ids = filterByTags(db, qTags, { mode: 'or' }) || []; const set = new Set(ids); tagHits = allowed.filter((x) => set.has(x.chunk_id)).map((x) => ({ id: x.chunk_id, tags: qTags, snippet: x.snippet })); } catch { tagHits = []; }
  }
  timings.structured = +(t0() - t).toFixed(1);

  const top = topLate[0];
  // 拒答口径：既无词法命中、向量又弱 → 不答；BM25 无上界，不能拿 0.2 当阈值
  const abstain = !top || ((top.kwScore || 0) === 0 && top.vScore < 0.35);
  const gained = top ? fused.findIndex((x) => x.chunk_id === top.chunk_id) : -1;

  const result = {
    query, role, timings, totalMs: +Object.values(timings).reduce((a, b) => a + b, 0).toFixed(1),
    engine, scannedLists, annCandidates, route: { kind: route.kind, ids: route.ids, dates: route.dates, needsGraph: route.needsGraph },
    exact: exactHits.map((x) => ({ id: x.chunk_id, term: x.exactTerm, snippet: String(x.text).slice(0, 60) })),
    context: context.filter((x) => x.relation !== 'hit').map((x) => ({ id: x.chunk_id, relation: x.relation, snippet: String(x.text).slice(0, 50) })),
    graph,
    tags: { query: qTags, hits: tagHits.slice(0, limit) },
    semantic: { model: !!semModel?.wordVec?.size, vocab: semModel?.vocab?.size || 0, hits: semChannel.slice(0, limit).map((x) => ({ id: x.chunk_id, score: +x.semScore.toFixed(3) })) },
    counts: { chunks: rows.length, allowed: allowed.length, denied: deniedList.length, kwHits: byKw.filter((x) => x.kwScore > 0).length, vecHits: byVec.filter((x) => x.vScore > 0).length },
    stages: {
      kw: byKw.filter((x) => x.kwScore > 0).slice(0, limit).map((x) => ({ id: x.chunk_id, score: +x.kwScore.toFixed(3), snippet: x.snippet })),
      vec: byVec.filter((x) => x.vScore > 0).slice(0, limit).map((x) => ({ id: x.chunk_id, score: +x.vScore.toFixed(3), snippet: x.snippet })),
      fused: fused.slice(0, limit).map((x) => ({ id: x.chunk_id, rrf: x.rrf, kw: +x.kwScore.toFixed(3), vec: +x.vScore.toFixed(3), snippet: x.snippet })),
      reranked: topLate.slice(0, limit).map((x, i) => ({ id: x.chunk_id, rank: i + 1, late: x.lateScore, snippet: x.snippet })),
    },
    abstained: abstain,
    verdict: abstain ? '无相关证据 → 拒答（不编）' : (gained > 0 ? `late interaction 把答案从第 ${gained + 1} 位提到第 1 位` : 'RRF 融合后第 1 位已是答案，重排未改变'),
    evidence: abstain ? [] : topLate.slice(0, limit).map((x) => ({ chunk: x.chunk_id, doc: x.document_id, late: x.lateScore })),
    grounded: abstain ? false : verifyAnswer(topLate.slice(0, 3).map((x) => x.text || '').join(' '), topLate.slice(0, 3)).grounded,
  };
  cacheSet(ck, result, 30000);
  return result;
}
