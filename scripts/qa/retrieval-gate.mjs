// qa/retrieval-gate —— 检索质量门禁：跑 120 题基准，nDCG 低于基线即阻断（防止"改着改着变差"）。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
execFileSync('node', ['scripts/eval/retrieval-bench.mjs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
const b = JSON.parse(readFileSync(resolve(ROOT, 'backups/retrieval-bench.json'), 'utf8'));
const best = b.results['late-idf'] || b.results['rrf-weighted'];
const MIN = Number(process.env.RETRIEVAL_MIN_NDCG || 0.42);
const MIN_LITERAL = Number(process.env.RETRIEVAL_MIN_LITERAL || 0.60);
const ok = best.avg.ndcg >= MIN && best.literal.ndcg >= MIN_LITERAL;
const out = { at: new Date().toISOString(), ok, best: { name: b.results['late-idf'] ? 'late-idf' : 'rrf-weighted', ...best }, thresholds: { avg: MIN, literal: MIN_LITERAL }, cases: b.cases };
writeFileSync(resolve(ROOT, 'backups/retrieval-gate.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
process.exit(ok ? 0 : 1);
