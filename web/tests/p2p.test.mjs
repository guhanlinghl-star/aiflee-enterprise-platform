// p2p —— 采购到付款单域闭环：全链路 + 三单不匹配拦截 + 质检失败拦截 + 付款审批。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { allDdl, loadCatalog } from '../lib/platform/catalog.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger, trialBalance } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { seedRules } from '../lib/accounting/evoucher.mjs';
import { p2pEndToEnd, createRequisition, approveRequisition, createPo, receivePo, inspect, match3Way, createApInvoice, payApInvoice } from '../lib/supply/p2p.mjs';
import { importOpening, parallelReconcile, setWriteback, writebackStatus, periodTotals } from '../lib/integration/switchover.mjs';
import { assertEntityAccess, entitiesFor } from '../lib/platform/auth.mjs';

function fresh() {
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d); bootstrapLedger(d); runEtl(d, { instances: [] }); runAllModules(d); seedRules(d);
  return d;
}

test('P2P 端到端：申请→审批→订单→收货→质检→三单匹配→应付→付款 全通', () => {
  const d = fresh();
  const r = p2pEndToEnd(d, { amount: 113000 });
  assert.equal(r.ok, true, JSON.stringify(r.steps.map((s) => [s.step, s.status])));
  assert.equal(r.steps.length, 8);
  assert.equal(r.steps.find((s) => s.step === 'payment').status, 'paid');
  assert.equal(trialBalance(d, null).balanced, true);
  d.close();
});

test('P2P 负例：三单不匹配（发票金额超容差）被拦', () => {
  const d = fresh();
  const pr = createRequisition(d, { supplierId: 'SUP-002', item: 'X', amount: 113000 });
  approveRequisition(d, { requestId: pr.requestId });
  const po = createPo(d, { requestId: pr.requestId });
  receivePo(d, { poId: po.poId });
  const m = match3Way(d, { poId: po.poId, invoiceAmount: 120000 });
  assert.equal(m.status, 'exception');
  assert.equal(m.diff, 7000);
  assert.throws(() => createApInvoice(d, { poId: po.poId, invoiceNo: 'BAD', invoiceAmount: 120000 }), /三单不匹配/);
  d.close();
});

test('P2P 负例：质检不合格 → 三单匹配 exception', () => {
  const d = fresh();
  const pr = createRequisition(d, { supplierId: 'SUP-003', item: 'Y', amount: 113000 });
  approveRequisition(d, { requestId: pr.requestId });
  const po = createPo(d, { requestId: pr.requestId });
  const gr = receivePo(d, { poId: po.poId });
  inspect(d, { receiptId: gr.receiptId, result: 'failed', defects: 3 });
  const m = match3Way(d, { poId: po.poId, invoiceAmount: 113000 });
  assert.equal(m.status, 'exception');
  assert.equal(m.reason, 'qc_failed');
  d.close();
});

test('P2P 负例：发起人自审被拒；付款超应付被拒', () => {
  const d = fresh();
  const pr = createRequisition(d, { supplierId: 'SUP-004', item: 'Z', amount: 1000, requester: 'E002' });
  assert.throws(() => approveRequisition(d, { requestId: pr.requestId, approver: 'E002' }), /发起人不能审批/);
  approveRequisition(d, { requestId: pr.requestId, approver: 'E003' });
  const po = createPo(d, { requestId: pr.requestId });
  const gr = receivePo(d, { poId: po.poId });
  const ap = createApInvoice(d, { poId: po.poId, invoiceNo: 'INV-OK', invoiceAmount: 1000 });
  assert.throws(() => payApInvoice(d, { apInvoiceId: ap.apInvoiceId, amount: 2000 }), /超过应付/);
  d.close();
});

test('法人级权限：财务可看 LE-002，员工不能；管理员通配', () => {
  assert.equal(assertEntityAccess('finance', 'LE-002'), true);
  assert.throws(() => assertEntityAccess('employee', 'LE-002'), /无权访问/);
  assert.equal(entitiesFor('admin').includes('*'), true);
});

test('切换：期初不平拒绝；平的期初可导入并留证据', () => {
  const d = fresh();
  assert.throws(() => importOpening(d, { period: '2026-01', balances: { '1002': 1000, '4001': -900 } }), /期初不平|不平/);
  const ok = importOpening(d, { period: '2026-01', balances: { '1002': 1000, '4001': -1000 } });
  assert.equal(ok.status, 'passed');
  assert.ok(ok.voucher);
  d.close();
});

test('切换：并行对账必须给源科目（不能自证），逐科目差异列出', () => {
  const d = fresh();
  const period = '2026-12';
  assert.throws(() => parallelReconcile(d, { period, sourceLines: [] }), /不能用我方借贷相等自证/);
  // 用我方真实科目净额作为"源数据"→ 必然全 0
  const rows = d.prepare(`SELECT l.account_code code, COALESCE(SUM(CASE WHEN l.direction='debit' THEN l.amount_cents ELSE -l.amount_cents END),0) net
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.status='posted' AND v.period=? GROUP BY l.account_code`).all(period);
  const sourceLines = rows.map((r) => ({ account: r.code, net: Number(r.net) / 100 }));
  const bad = parallelReconcile(d, { period, sourceLines: sourceLines.map((s, i) => (i === 0 ? { ...s, net: s.net + 100 } : s)) });
  assert.equal(bad.status, 'failed');
  assert.equal(bad.diffCount, 1);
  assert.equal(bad.diffs[0].diff, -100);
  const ok = parallelReconcile(d, { period, sourceLines });
  assert.equal(ok.status, 'passed');
  assert.equal(ok.diffCount, 0);
  d.close();
});

test('切换：回写闸门需双人审批；失败对账会自动撤销已有放行', () => {
  const d = fresh();
  const period = '2026-12';
  const rows = d.prepare(`SELECT l.account_code code, COALESCE(SUM(CASE WHEN l.direction='debit' THEN l.amount_cents ELSE -l.amount_cents END),0) net
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.status='posted' AND v.period=? GROUP BY l.account_code`).all(period);
  const sourceLines = rows.map((r) => ({ account: r.code, net: Number(r.net) / 100 }));
  parallelReconcile(d, { period, sourceLines });
  assert.throws(() => setWriteback(d, { enabled: true, period, actor: 'E003' }), /双人审批/);
  assert.throws(() => setWriteback(d, { enabled: true, period, actor: 'E003', secondApprover: 'E003' }), /双人审批/);
  const on = setWriteback(d, { enabled: true, period, actor: 'E003', secondApprover: 'E002' });
  assert.equal(on.enabled, true);
  assert.equal(writebackStatus(d).enabled, true);
  // 新差异 → 自动撤销
  parallelReconcile(d, { period, sourceLines: sourceLines.map((s, i) => (i === 0 ? { ...s, net: s.net + 500 } : s)) });
  assert.equal(writebackStatus(d).enabled, false);
  d.close();
});
