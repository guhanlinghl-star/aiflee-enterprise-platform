// knowledge/search —— 混合检索：向量（cosine）+ 关键词（2-gram），RRF 融合，ACL 前置过滤。
// 顺序铁律：先按 ACL 过滤候选，再做排序——无权文档不得进入 top-k 计算。
import { embed, cosine } from './embed.mjs';
import { chunkDocument } from './chunker.mjs';

const K = 60;

/** 建索引：结构感知分块 + 嵌入 + 落库（幂等：按 document_id 全量替换）。 */
export async function index({ db, documentId, text, acl, model }) {
  const chunks = chunkDocument({ text });
  const embeds = [];
  for (const c of chunks) embeds.push(await embed(c.text));
  db.prepare('DELETE FROM doc_chunk WHERE document_id=?').run(documentId);
  const ins = db.prepare('INSERT INTO doc_chunk (chunk_id,document_id,seq,text,acl,tokens,heading,path,embedding,model,content_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    ins.run('CH-' + c.content_hash, documentId, i, c.text, acl, c.tokens, c.heading, c.path, JSON.stringify(embeds[i].vector), embeds[i].model, c.content_hash);
  }
  return { documentId, chunks: chunks.length, model: embeds[0]?.model || null };
}

const gramsOf = (q) => {
  const s = String(q).toLowerCase();
  const g = new Set();
  for (let i = 0; i < s.length - 1; i++) { const x = s.slice(i, i + 2); if (!/\s/.test(x)) g.add(x); }
  return [...g];
};

/** 混合检索：返回 top-k，附带两路排名与融合分数。 */
export async function hybridSearch(db, { query, role = 'employee', limit = 5, k = K }) {
  const qv = (await embed(query)).vector;
  const grams = gramsOf(query);
  const rows = db.prepare('SELECT chunk_id,document_id,seq,text,acl,heading,path,embedding FROM doc_chunk').all();
  const allowed = [];
  let denied = 0;
  for (const r of rows) {
    const acl = String(r.acl || '').split(',').map((s) => s.trim());
    if (!(acl.includes(role) || acl.includes('*'))) { denied++; continue; }
    const vec = r.embedding ? JSON.parse(r.embedding) : null;
    const vScore = vec ? cosine(qv, vec) : 0;
    const t = String(r.text).toLowerCase();
    let kw = 0; for (const g of grams) if (t.includes(g)) kw++;
    const kwScore = grams.length ? kw / grams.length : 0;
    allowed.push({ ...r, vScore, kwScore });
  }
  const byVec = [...allowed].sort((a, b) => b.vScore - a.vScore).slice(0, 50);
  const byKw = [...allowed].sort((a, b) => b.kwScore - a.kwScore).slice(0, 50);
  const fuse = new Map();
  byVec.forEach((r, i) => fuse.set(r.chunk_id, (fuse.get(r.chunk_id) || 0) + 1 / (k + i + 1)));
  byKw.forEach((r, i) => fuse.set(r.chunk_id, (fuse.get(r.chunk_id) || 0) + 1 / (k + i + 1)));
  const fused = [...fuse.entries()].sort((a, b) => b[1] - a[1]);
  const byId = new Map(allowed.map((r) => [r.chunk_id, r]));
  // 拒答闸门：最佳候选既无关键词命中、向量相似度又低 → 宁可不答
  const top = fused[0] ? byId.get(fused[0][0]) : null;
  const abstain = !top || (top.kwScore < 0.2 && top.vScore < 0.35);
  if (abstain) return { query, role, denied, abstained: true, reason: 'no_relevant_evidence', hits: [] };
  const rank = fused.slice(0, limit);
  return {
    query, role, denied, abstained: false,
    hits: rank.map(([id, score]) => {
      const r = byId.get(id);
      return { chunk_id: id, document_id: r.document_id, heading: r.heading, path: r.path, score: +score.toFixed(5), vScore: +r.vScore.toFixed(4), kwScore: +r.kwScore.toFixed(4), snippet: r.text.slice(0, 60) };
    })
  };
}
