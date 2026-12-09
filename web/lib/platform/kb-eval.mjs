// platform/kb-eval —— 检索评测：标注问答集的 Recall@5，纳入回归。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { searchDocs } from './modules.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EVAL = resolve(HERE, '..', '..', 'data', 'kb-eval.json');

export function evaluateSearch(db, { role = 'hr', limit = 5 } = {}) {
  const { cases } = JSON.parse(readFileSync(EVAL, 'utf8'));
  let hit = 0, answerable = 0, refusalOk = 0, refusal = 0, mrr = 0;
  const details = [];
  for (const c of cases) {
    const r = searchDocs(db, { query: c.q, role, limit });
    const titles = r.hits.map((h) => h.title.replace(/\.pdf$/, ''));
    if (c.expect) {
      answerable++;
      const idx = titles.indexOf(c.expect);
      const ok = idx >= 0;
      if (ok) { hit++; mrr += 1 / (idx + 1); }
      details.push({ q: c.q, expect: c.expect, got: titles, ok });
    } else {
      refusal++;
      // 无答案问题：不得给出任何命中（拒答）
      const ok = r.hits.length === 0;
      if (ok) refusalOk++;
      details.push({ q: c.q, expect: null, got: titles, ok });
    }
  }
  return {
    cases: cases.length, answerable, refusal,
    hit, recall: +(hit / Math.max(1, answerable)).toFixed(4),
    refusalOk, refusalAccuracy: +(refusalOk / Math.max(1, refusal)).toFixed(4),
    mrr: +(mrr / Math.max(1, answerable)).toFixed(4),
    details
  };
}
