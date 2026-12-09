// knowledge/eval —— 用标注集评混合检索：Recall@5 / MRR / 拒答准确率。
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hybridSearch } from './search.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EVAL = resolve(HERE, '..', '..', 'data', 'kb-eval.json');

export async function evaluateHybrid(db, { role = 'hr', limit = 5 } = {}) {
  const { cases } = JSON.parse(readFileSync(EVAL, 'utf8'));
  let hit = 0, answerable = 0, refusal = 0, refusalOk = 0, mrr = 0;
  const details = [];
  for (const c of cases) {
    const r = await hybridSearch(db, { query: c.q, role, limit });
    const titles = r.hits.map((h) => (h.heading || '').replace(/\.pdf$/, ''));
    const docs = db.prepare('SELECT document_id,title FROM document').all();
    const titleOf = (docId) => (docs.find((d) => d.document_id === docId)?.title || '').replace(/\.pdf$/, '');
    const names = r.hits.map((h) => titleOf(h.document_id));
    if (c.expect) {
      answerable++;
      const idx = names.indexOf(c.expect);
      const ok = idx >= 0;
      if (ok) { hit++; mrr += 1 / (idx + 1); }
      details.push({ q: c.q, ok, got: names.slice(0, 3) });
    } else {
      refusal++;
      // 拒答：最高分不得达到"看起来像答案"的阈值（这里用命中数 0 或分数 < 0.02）
      const ok = r.hits.length === 0 || (r.hits[0]?.score || 0) < 0.02;
      if (ok) refusalOk++;
      details.push({ q: c.q, ok, got: names.slice(0, 2), top: r.hits[0]?.score });
    }
  }
  return { cases: cases.length, answerable, refusal, hit, recall: +(hit / Math.max(1, answerable)).toFixed(4), mrr: +(mrr / Math.max(1, answerable)).toFixed(4), refusalOk, refusalAccuracy: +(refusalOk / Math.max(1, refusal)).toFixed(4), details };
}
