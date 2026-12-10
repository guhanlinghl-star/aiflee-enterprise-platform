// eval/run-pair —— A（legacy 路由）/ B（现行）同题对比，逐题判对错，算 McNemar 与 bootstrap CI。
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { askPlatform } from '../../web/lib/platform/ai.mjs';
import { verifyAnswer, verifyRate } from '../../web/lib/knowledge/verify.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const qs = readFileSync(resolve(ROOT, 'eval/questions.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const db = open(resolve(ROOT, 'web/data/platform.db'));
const P = { db, statements: await import('../../web/lib/accounting/statements.mjs'), evoucher: await import('../../web/lib/accounting/evoucher.mjs'), catalog: await import('../../web/lib/platform/catalog.mjs'), crud: await import('../../web/lib/platform/crud.mjs') };
// 只取金额（¥ 后的数字），避免把期间/年份误当答案
const num = (s) => {
  const txt = String(s);
  const m = txt.match(/¥\s?(-?[\d,]+(?:\.\d+)?)/);
  if (m) return Number(m[1].replace(/,/g, ''));
  const m2 = txt.match(/(-?[\d,]+(?:\.\d+)?)/);
  return m2 ? Number(m2[1].replace(/,/g, '')) : null;
};
const run = (legacy) => {
  process.env.AIFLEE_LEGACY_ROUTER = legacy ? '1' : '0';
  return qs.map((x) => {
    const r = askPlatform(P, x.q);
    const v = verifyAnswer(db, { answer: r.answer, evidence: [JSON.stringify(r.data ?? {})] });
    let correct;
    if (x.gold === null) correct = /没有|无法|未/.test(r.answer);
    else { const n = num(x.answerText ?? r.answer); correct = n !== null && Math.abs(n - Number(x.gold)) < 0.51; }
    return { id: x.id, kind: r.kind, correct: !!correct, supported: verifyRate(v) };
  });
};
const A = run(true), B = run(false);
const A2 = run(true); // A/A 噪声：同配置跑第二遍，测翻转率
const pairs = A.map((a, i) => ({ id: a.id, A: a.correct, B: B[i].correct }));
const b01 = pairs.filter((p) => !p.A && p.B).length; // A 错 B 对
const b10 = pairs.filter((p) => p.A && !p.B).length;
const n = pairs.length;
// exact McNemar（双侧二项）
const binom = (k, m) => { let s = 0; for (let i = 0; i <= k; i++) s += comb(m, i); return s / 2 ** m; };
const comb = (a, b) => { let r = 1; for (let i = 1; i <= b; i++) r = r * (a - i + 1) / i; return r; };
const p = b01 + b10 === 0 ? 1 : 2 * binom(Math.min(b01, b10), b01 + b10);
// bootstrap 95% CI on difference
let diffs = [];
for (let b = 0; b < 10000; b++) {
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { const j = Math.floor(Math.random() * n); sa += pairs[j].A ? 1 : 0; sb += pairs[j].B ? 1 : 0; }
  diffs.push((sb - sa) / n);
}
diffs.sort((x, y) => x - y);
const ci = [diffs[Math.floor(0.025 * diffs.length)], diffs[Math.floor(0.975 * diffs.length)]];
const acc = (xs) => +(xs.filter((x) => x.correct).length / xs.length).toFixed(4);
// A/A 噪声：同配置两次结果不一致的题数
const noiseFlips = A.filter((a, i) => a.correct !== A2[i].correct).length;
const split = JSON.parse(readFileSync(resolve(ROOT, 'eval/split.json'), 'utf8'));
const inSplit = (ids) => pairs.filter((p) => ids.includes(p.id));
const accOf = (ps, arm) => +(ps.filter((p) => p[arm]).length / (ps.length || 1)).toFixed(4);
// 按题族聚合（变体共享同一底层问题）：否则 13 个变体 = 伪重复，p 会被高估
const fam = (id) => id.replace(/-v\d+$/, '').replace(/-\d+$/, '');
const famMap = new Map();
for (const p of pairs) {
  const k = fam(p.id);
  const cur = famMap.get(k) || { family: k, A: 0, B: 0, n: 0 };
  cur.A += p.A ? 1 : 0; cur.B += p.B ? 1 : 0; cur.n++;
  famMap.set(k, cur);
}
const families = [...famMap.values()].map((f) => ({ family: f.family, A: f.A / f.n >= 0.5, B: f.B / f.n >= 0.5 }));
const f01 = families.filter((f) => !f.A && f.B).length;
const f10 = families.filter((f) => f.A && !f.B).length;
const pFam = f01 + f10 === 0 ? 1 : Math.min(1, 2 * binom(Math.min(f01, f10), f01 + f10));

const out = {
  at: new Date().toISOString(), n,
  effectiveFamilies: families.length,
  familyStats: { aWrongBRight: f01, aRightBWrong: f10, mcnemarP: +pFam.toFixed(4), diff: +((f01 - f10) / (families.length || 1)).toFixed(4) },
  pseudoReplicationWarning: n > families.length ? `题面 ${n} 条由 ${families.length} 个题族派生，逐题 p 值不可直接当独立证据` : null,
  noise: { flips: noiseFlips, rate: +(noiseFlips / n).toFixed(4) },
  bySplit: {
    dev: { n: inSplit(split.dev).length, A: accOf(inSplit(split.dev), 'A'), B: accOf(inSplit(split.dev), 'B') },
    holdout: { n: inSplit(split.holdout).length, A: accOf(inSplit(split.holdout), 'A'), B: accOf(inSplit(split.holdout), 'B') },
  },
  A: { accuracy: acc(A), kindOk: +(A.filter((x, i) => x.kind === qs[i].kind).length / n).toFixed(4) },
  B: { accuracy: acc(B), kindOk: +(B.filter((x, i) => x.kind === qs[i].kind).length / n).toFixed(4) },
  discordant: { aWrongBRight: b01, aRightBWrong: b10 },
  mcnemarP: +Math.min(1, p).toFixed(4),
  diffPoint: +((b01 - b10) / n).toFixed(4),
  diffCI95: [+ci[0].toFixed(4), +ci[1].toFixed(4)],
  pairs,
  regressions: pairs.filter((p) => p.A && !p.B).map((p) => p.id),
  improvements: pairs.filter((p) => !p.A && p.B).map((p) => p.id),
};
writeFileSync(resolve(ROOT, 'eval/pair-result.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ A: out.A, B: out.B, discordant: out.discordant, p: out.mcnemarP, diff: out.diffPoint, ci: out.diffCI95 }, null, 1));
db.close();
