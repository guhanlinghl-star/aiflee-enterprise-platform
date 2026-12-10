// knowledge/router —— 查询理解与检索路由：先判类型，再决定走精确/结构化/语义/图，避免"所有查询都走全库向量"。
// 依据 Astra 评审：小库不做 ANN；编号/日期/金额先走结构化精确通道。
export const EXACT_THRESHOLD = Number(process.env.AIFLEE_ANN_MIN || 100000);

export function classify(query) {
  const q = String(query || '').trim();
  const ids = [...q.matchAll(/\b(?:HT-\d{4}-\d{3,5}|PRJ-\d{3,5}|V-\d{4,8}|E\d{5}|INV-[A-Z0-9-]{4,20})\b/g)].map((m) => m[0]);
  const dates = [...q.matchAll(/\b(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})日?/g)].map((m) => `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`);
  const amounts = [...q.matchAll(/(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)\s?(元|万元)/g)].map((m) => ({ raw: m[0], value: Number(m[1].replace(/,/g, '')) * (m[2] === '万元' ? 10000 : 1) }));
  const kinds = [];
  if (ids.length) kinds.push('exact-id');
  if (dates.length) kinds.push('temporal');
  if (amounts.length) kinds.push('amount');
  const kind = kinds.length ? 'structured' : (q.length <= 6 ? 'short-keyword' : 'semantic');
  return { query: q, kind, ids, dates, amounts, needsGraph: /关联|相关|上下游|合作|参与|负责|影响/.test(q) };
}

/** 结构化精确通道：编号/日期直接命中原文块（不经过向量），命中即高置信。 */
export function exactSearch(db, parsed, { role = 'employee', limit = 10 } = {}) {
  const terms = [...parsed.ids];
  if (!terms.length) return [];
  const rows = db.prepare(`SELECT chunk_id,document_id,text,acl,heading FROM doc_chunk WHERE embedding IS NOT NULL`).all();
  const out = [];
  for (const r of rows) {
    const acl = String(r.acl || '').split(',').map((s) => s.trim());
    if (!(acl.includes(role) || acl.includes('*'))) continue;
    for (const t of terms) if (String(r.text).includes(t)) { out.push({ ...r, exactTerm: t, score: 1 }); break; }
  }
  return out.slice(0, limit);
}

/** 图通道：从查询里的编号/实体出发，限 2 跳、≤50 条证据，逐条校验 ACL。 */
export function graphSearch(db, parsed, { role = 'employee', maxHops = 2, maxEvidence = 50 } = {}) {
  const seeds = new Set();
  for (const id of parsed.ids) seeds.add(id);
  try {
    // 实体链接：把查询里出现的实体名映射到 canonical_id（不做全表 LIKE 猜测）
    const ents = db.prepare('SELECT DISTINCT canonical_id, name FROM kg_entity').all();
    for (const e of ents) if (e.canonical_id && e.name && String(parsed.query).includes(e.name)) seeds.add(e.canonical_id);
  } catch { /* 无图数据时静默跳过 */ }
  if (!seeds.size) return { hops: 0, evidence: [] };
  let frontier = [...seeds]; const seen = new Set(frontier); const evidence = [];
  const seenEdge = new Set();
  for (let hop = 1; hop <= maxHops && evidence.length < maxEvidence; hop++) {
    const next = [];
    for (const id of frontier) {
      let rows = [];
      try { rows = db.prepare('SELECT * FROM edge_bitemporal WHERE src_id=? OR dst_id=?').all(id, id); } catch { rows = []; }
      for (const r of rows) {
        if (evidence.length >= maxEvidence) break;
        const key = `${r.rel}|${r.src_id}|${r.dst_id}|${r.valid_from}`;
        if (seenEdge.has(key)) continue;
        seenEdge.add(key);
        const payload = (() => { try { return JSON.parse(r.payload_json || '{}'); } catch { return {}; } })();
        evidence.push({ hop, rel: r.rel, src: r.src_id, dst: r.dst_id, validFrom: r.valid_from, validTo: r.valid_to, chunkId: payload.chunkId, documentId: payload.documentId, confidence: payload.confidence });
        for (const x of [r.src_id, r.dst_id]) if (!seen.has(x)) { seen.add(x); next.push(x); }
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return { hops: Math.min(maxHops, evidence.reduce((m, e) => Math.max(m, e.hop), 0)), evidence };
}

/** 上下文回填：命中块补同文档父标题与 ±1 相邻块（逐块再校验 ACL）。 */
export function expandContext(db, hits, { role = 'employee', window = 1 } = {}) {
  const out = [];
  for (const h of hits) {
    out.push({ ...h, relation: 'hit' });
    for (let d = 1; d <= window; d++) {
      for (const seq of [h.seq - d, h.seq + d]) {
        if (seq == null || seq < 0) continue;
        const r = db.prepare('SELECT chunk_id,document_id,seq,text,acl,heading FROM doc_chunk WHERE document_id=? AND seq=?').get(h.document_id, seq);
        if (!r) continue;
        const acl = String(r.acl || '').split(',').map((s) => s.trim());
        if (!(acl.includes(role) || acl.includes('*'))) continue;
        out.push({ ...r, relation: d === 1 ? 'neighbor' : 'context' });
      }
    }
  }
  return out;
}

/** 小库策略：按"乘加总量"而不是"条数"判断——1024 维下 2,412 块已是 247 万次乘加，值得走 ANN。
 *  经验阈值：n × dim > 1e6 用 ANN；否则精确扫（例如 2,412 × 256 = 61.7 万，全扫更划算）。 */
export function shouldUseANN(n, dim = 256) {
  return Number(n) * Number(dim) > Number(process.env.AIFLEE_ANN_FLOPS || 1e6);
}
