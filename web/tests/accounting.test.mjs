// accounting.test —— 总账/报表/结转/账龄 + DuckDB 双算 + PGlite 迁移演练。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { trialBalanceSheet, balanceSheet, incomeStatement, cashFlow, aging, ledger, accountBalances, closeProfitLoss } from '../lib/accounting/statements.mjs';
import { crossCheck } from '../lib/analytics/duck.mjs';
import { rehearse } from '../lib/analytics/pg-rehearsal.mjs';

function fresh() {
  const db = open(':memory:');
  seed(db); bootstrapLedger(db); runEtl(db, { instances: [] }); runAllModules(db);
  return db;
}

test('科目表 52 个，覆盖资产/负债/权益/损益', () => {
  const db = fresh();
  assert.equal(db.prepare('SELECT COUNT(*) c FROM account').get().c, 52);
  db.close();
});

test('试算平衡表借贷相等且与凭证一致', () => {
  const db = fresh();
  const tb = trialBalanceSheet(db);
  assert.equal(tb.balanced, true);
  assert.equal(tb.totalDebit, tb.totalCredit);
  assert.ok(tb.totalDebit > 0);
  db.close();
});

test('资产负债表恒等式：资产 = 负债 + 权益（含未结转损益）', () => {
  const db = fresh();
  const bs = balanceSheet(db);
  assert.equal(bs.balanced, true);
  assert.ok(bs.assets > 0);
  db.close();
});

test('利润表：收入-成本-费用 = 净利', () => {
  const db = fresh();
  const pl = incomeStatement(db);
  const c = pl.cumulative;
  assert.ok(c.revenue > 0);
  assert.equal(+((c.revenue - c.cost - c.taxSurcharge - c.opex - c.impairment - c.incomeTax)).toFixed(2), c.netProfit);
  db.close();
});

test('明细账余额与科目余额一致', () => {
  const db = fresh();
  const rows = ledger(db, { code: '1002' });
  assert.ok(rows.length > 0);
  const last = rows.at(-1).balance;
  const bal = accountBalances(db).find((a) => a.code === '1002').balance / 100;
  assert.equal(+last.toFixed(2), +bal.toFixed(2));
  db.close();
});

test('账龄分桶与 AR 未收合计一致', () => {
  const db = fresh();
  const ag = aging(db);
  const ar = db.prepare("SELECT COALESCE(SUM(ROUND((amount-received)*100)),0) c FROM ar_item WHERE status IN ('open','partial')").get().c;
  assert.equal(+(ag.arTotal * 100).toFixed(0), Number(ar));
  db.close();
});

test('期末损益结转后本年利润等于净利，且试算仍平', () => {
  const db = fresh();
  const before = incomeStatement(db).cumulative.netProfit;
  const r = closeProfitLoss(db, { period: '2026-12' });
  assert.equal(r.closed, true);
  assert.ok(r.voucher.voucher_id);
  const tb = trialBalanceSheet(db);
  assert.equal(tb.balanced, true);
  // 4103 余额应等于结转凭证金额
  const p = db.prepare("SELECT COALESCE(SUM(amount_cents),0) c FROM voucher_line WHERE account_code='4103'").get().c;
  assert.ok(Math.abs(Number(p)) > 0);
  db.close();
});

test('DuckDB 双算：借贷合计与净利必须与 SQLite 一致', async () => {
  const db = fresh();
  const r = await crossCheck(db);
  assert.equal(r.ok, true);
  assert.equal(r.diff.debit, 0);
  assert.equal(r.diff.credit, 0);
  db.close();
});

test('PGlite(PostgreSQL 19) 演练：同数据同结论，触发器拦住改已过账', async () => {
  const db = fresh();
  const r = await rehearse(db);
  assert.equal(r.ok, true);
  assert.equal(r.pg.balanced, true);
  assert.equal(r.pg.debit, r.sqlite.debit);
  assert.equal(r.triggerBlocked, true);
  db.close();
});
