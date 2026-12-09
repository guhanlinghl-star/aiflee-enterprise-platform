// knowledge/pipeline —— 把"加工 → 索引 → 召回 → 融合 → 重排 → 证据"整条链显式化，并给逐阶段诊断。
import { embed, cosine } from './embed.mjs';
import { rerank } from './late.mjs';

const gramsOf = (q) => { const t = String(q).toLowerCase().replace(/\s+/g, ''); const g = []; for (let i = 0; i < Math.max(1, t.length - 1); i++) g.push(t.slice(i, i + 2)); return [...new Set(g)]; };
const t0 = () => Number(process.hrtime.bigint()) / 1e6;

/** 数据侧统计：加工与索引到底有多少料。 */
export function stats(db, cdb = null) {
  const c = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
  const doc = c('SELECT COUNT(*) n FROM document');
  const chunk = c('SELECT COUNT(*) n FROM doc_chunk');
  const withVec = c('SELECT COUNT(*) n FROM doc_chunk WHERE embedding IS NOT NULL');
  const audit = c('SELECT COUNT(*) n FROM audit_log');
  const event = c('SELECT COUNT(*) n FROM event_log');
  const out = {
    documents: doc?.n ?? 0, chunks: chunk?.n ?? 0, vectors: withVec?.n ?? 0,
    vectorCoverage: chunk?.n ? +((withVec?.n || 0) / chunk.n).toFixed(3) : 0,
    audit: audit?.n ?? 0, events: event?.n ?? 0,
    sample: (() => { try { return cdb.prepare('SELECT COUNT(*) n FROM co_doc').n; } catch { return 0; } })(),
  };
  return out;
}

/** 跑一次真实检索并返回逐阶段轨迹（前端可视化用）。 */
export async function trace(db, { query, role = 'employee', limit = 5, k = 60 }) {
  const timings = {};
  let t = t0();
  const qv = (await embed(query)).vector;
  const grams = gramsOf(query);
  timings.understand = +(t0() - t).toFixed(1);

  t = t0();
  const rows = db.prepare('SELECT chunk_id,document_id,seq,text,acl,heading,embedding FROM doc_chunk LIMIT 5000').all();
  timings.load = +(t0() - t).toFixed(1);

  t = t0();
  const allowed = [], deniedList = [];
  for (const r of rows) {
    const acl = String(r.acl || '').split(',').map((s) => s.trim());
    if (!(acl.includes(role) || acl.includes('*'))) { deniedList.push(r.chunk_id); continue; }
    const vec = r.embedding ? JSON.parse(r.embedding) : null;
    const vScore = vec ? cosine(qv, vec) : 0;
    const txt = String(r.text).toLowerCase();
    let hit = 0; for (const g of grams) if (txt.includes(g)) hit++;
    allowed.push({ ...r, vScore, kwScore: grams.length ? hit / grams.length : 0, snippet: String(r.text).slice(0, 70) });
  }
  timings.filter = +(t0() - t).toFixed(1);

  t = t0();
  const byKw = [...allowed].sort((a, b) => b.kwScore - a.kwScore).slice(0, 50);
  const byVec = [...allowed].sort((a, b) => b.vScore - a.vScore).slice(0, 50);
  const fuse = new Map();
  byKw.forEach((r, i) => fuse.set(r.chunk_id, (fuse.get(r.chunk_id) || 0) + 1 / (k + i + 1)));
  byVec.forEach((r, i) => fuse.set(r.chunk_id, (fuse.get(r.chunk_id) || 0) + 1 / (k + i + 1)));
  const byId = new Map(allowed.map((r) => [r.chunk_id, r]));
  const fused = [...fuse.entries()].sort((a, b) => b[1] - a[1]).map(([id, s]) => ({ ...byId.get(id), rrf: +s.toFixed(5) }));
  timings.fuse = +(t0() - t).toFixed(1);

  t = t0();
  const late = rerank(query, fused, { topK: Math.max(limit, 10) });
  const topLate = late.top;
  timings.rerank = +(t0() - t).toFixed(1);

  const top = topLate[0];
  const abstain = !top || (top.kwScore < 0.2 && top.vScore < 0.35);
  const gained = top ? fused.findIndex((x) => x.chunk_id === top.chunk_id) : -1;

  return {
    query, role, timings, totalMs: +Object.values(timings).reduce((a, b) => a + b, 0).toFixed(1),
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
  };
}
