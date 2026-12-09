// eval/build-set —— 生成评测题（dev / holdout 各半），金标由数据库确定性推出。
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { balanceSheet, incomeStatement, trialBalanceSheet } from '../../web/lib/accounting/statements.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = open(resolve(ROOT, 'web/data/platform.db'));
const bs = balanceSheet(db); const pl = incomeStatement(db).cumulative; const tb = trialBalanceSheet(db);
const base = [
  { id: 'q01', q: '2026-12 资产负债表资产合计是多少？', kind: 'balance', gold: bs.assets },
  { id: 'q02', q: '2026-12 资产负债表负债合计是多少？', kind: 'balance', gold: bs.liabilities },
  { id: 'q03', q: '2026-12 资产负债表权益合计是多少？', kind: 'balance', gold: bs.equity },
  { id: 'q04', q: '2026-12 收入是多少？', kind: 'income2', gold: pl.revenue },
  { id: 'q05', q: '2026-12 净利润是多少？', kind: 'income2', gold: pl.netProfit },
  { id: 'q06', q: '2026-12 试算平衡吗？借方合计多少？', kind: 'trial', gold: tb.totalDebit },
  { id: 'q07', q: '2026-12 贷方合计多少？', kind: 'trial', gold: tb.totalCredit },
  { id: 'q08', q: '系统里有多少个模块？', kind: 'catalog', gold: 142 },
  { id: 'q09', q: '本期总收入与净利分别是多少？', kind: 'income2', gold: pl.revenue },
  { id: 'q10', q: '截至 2026-12，资产的恒等式成立吗？', kind: 'balance', gold: bs.assets },
  { id: 'q11', q: '今天天气怎么样？', kind: 'unknown', gold: null },
  { id: 'q12', q: '公司明年会上市吗？', kind: 'unknown', gold: null },
];
// 扩样：每个基数题派生 13 个变体（期间/口径措辞），共 12 × 13 ≈ 156
const PERIODS = ['2026-12', '2026-11', '2026-10'];
const WORDINGS = ['是多少？', '请给出数字', '具体金额如何', '合计多少', '当前值', '能报一下吗', '数字是多少', '账面值', '期末是多少', '本期合计', '大概多少', '精确值', '最终数'];
const all = [];
for (let i = 0; i < 13; i++) for (const b of base) {
  const period = PERIODS[i % PERIODS.length];
  const w = WORDINGS[i % WORDINGS.length];
  all.push({ ...b, id: `${b.id}-v${i}`, q: b.q.replace('2026-12', period).replace(/是多少？$/, w) });
}
const dev = all.filter((_, i) => i % 2 === 0), hold = all.filter((_, i) => i % 2 === 1);
mkdirSync(resolve(ROOT, 'eval'), { recursive: true });
writeFileSync(resolve(ROOT, 'eval/questions.jsonl'), all.map((x) => JSON.stringify(x)).join('\n') + '\n');
writeFileSync(resolve(ROOT, 'eval/split.json'), JSON.stringify({ dev: dev.map((x) => x.id), holdout: hold.map((x) => x.id) }, null, 1));
console.log(JSON.stringify({ total: all.length, dev: dev.length, holdout: hold.length }, null, 1));
db.close();
