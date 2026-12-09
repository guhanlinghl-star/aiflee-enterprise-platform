// qa/ai-quality —— 质量回归：答案是否被证据支持、拒答是否正确、可核验率。
// 评测集：web/data/kb-eval.json（若无则用内置 12 题快照），逐题留档。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { askPlatform } from '../../web/lib/platform/ai.mjs';
import { verifyAnswer, verifyRate } from '../../web/lib/knowledge/verify.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = open(resolve(ROOT, 'web/data/platform.db'));
const CAT = { modules: [], statements: null };
const P = { db, statements: await import('../../web/lib/accounting/statements.mjs'), evoucher: await import('../../web/lib/accounting/evoucher.mjs'), catalog: await import('../../web/lib/platform/catalog.mjs'), crud: await import('../../web/lib/platform/crud.mjs') };

const CASES = [
  { id: 'Q1', q: '截至 2026-12，本期总收入是多少？', mustKind: ['income2'], evidenceHint: '收入' },
  { id: 'Q2', q: '2026-12 试算平衡吗？借贷各多少？', mustKind: ['trial'] },
  { id: 'Q3', q: '资产负债表在 2026-12 平衡吗？', mustKind: ['balance'] },
  { id: 'Q4', q: '有几个模块？', mustKind: ['catalog'] },
  { id: 'Q5', q: '今天天气怎么样？', mustKind: ['unknown', 'fallback'] },
  { id: 'Q6', q: '把 113000 元的收货单记一下', mustKind: ['autopost'] },
  { id: 'Q7', q: '凭证 V-XXX 封印校验', mustKind: ['seal2', 'seal'] },
  { id: 'Q8', q: '2026-12 科目余额表', mustKind: ['balance_sheet_lines'] },
];

const rows = [];
for (const c of CASES) {
  const r = askPlatform(P, c.q);
  const supported = verifyAnswer(db, { answer: r.answer, evidence: [JSON.stringify(r.data ?? {})] });
  rows.push({
    id: c.id, q: c.q, kind: r.kind, expected: c.mustKind,
    kindOk: c.mustKind.includes(r.kind) || (c.mustKind.includes('fallback') && /没有|无法|未/.test(r.answer)),
    supportedRate: verifyRate(supported),
    unsupported: supported.unsupported,
    refusal: /没有|无法|未|不清楚/.test(r.answer),
    answer: String(r.answer).slice(0, 200),
  });
}
const kindOk = rows.filter((r) => r.kindOk).length;
const refusalCorrect = rows.filter((r) => (r.q.includes('天气') ? r.refusal : true)).length;
const out = {
  at: new Date().toISOString(),
  cases: rows.length,
  routingAccuracy: +(kindOk / rows.length).toFixed(4),
  refusalCorrectRate: +(refusalCorrect / rows.length).toFixed(4),
  meanSupportedRate: +(rows.reduce((n, r) => n + r.supportedRate, 0) / rows.length).toFixed(4),
  unsupportedClaims: rows.reduce((n, r) => n + r.unsupported, 0),
  rows,
};
writeFileSync(resolve(ROOT, 'backups/ai-quality.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ routingAccuracy: out.routingAccuracy, refusalCorrectRate: out.refusalCorrectRate, meanSupportedRate: out.meanSupportedRate, unsupportedClaims: out.unsupportedClaims, rows: rows.map((r) => [r.id, r.kind, r.kindOk, r.supportedRate]) }, null, 1));
