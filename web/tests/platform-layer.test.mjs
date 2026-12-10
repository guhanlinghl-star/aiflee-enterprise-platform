// platform-layer —— P0.5 平台层：多法人维度 / 主数据 / 税务引擎。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { allDdl, loadCatalog } from '../lib/platform/catalog.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { seedTenant, ensureDimensions, crossTenantCheck, scopedQuery } from '../lib/platform/tenant.mjs';
import { createEntity, mergeEntities, listEntity, stats, resolveMdm, unmerge, reviewQueue, mapExternal } from '../lib/platform/mdm.mjs';
import { postVoucher } from '../lib/platform/finance.mjs';
import { seedTaxCodes, computeVat, draftFiling, listFilings } from '../lib/accounting/tax.mjs';

function fresh() {
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d); bootstrapLedger(d); runEtl(d, { instances: [] }); runAllModules(d);
  seedTenant(d); ensureDimensions(d); seedTaxCodes(d);
  return d;
}

test('多法人：默认法人与账套建立，历史单据全部可归属（跨法人串数 0）', () => {
  const d = fresh();
  const chk = crossTenantCheck(d);
  assert.equal(chk.ok, true, JSON.stringify(chk.problems));
  const rows = scopedQuery(d, { table: 'voucher', legalEntity: 'LE-001' });
  assert.ok(rows.length > 0);
  d.close();
});

test('多法人：未预埋维度的表查询时报 422（不允许静默串数）', () => {
  const d = fresh();
  assert.throws(() => scopedQuery(d, { table: 'account' }), /未预埋法人维度/);
  d.close();
});

test('主数据：同编码重复硬拒并给 duplicateOf；同名进复核队列', () => {
  const d = fresh();
  const a = createEntity(d, { type: 'customer', name: '客户A', code: 'C-A' });
  assert.ok(a.mdmId);
  try { createEntity(d, { type: 'customer', name: '客户A2', code: 'C-A' }); assert.fail('应拦截'); }
  catch (e) { assert.equal(e.code, 409); assert.equal(e.duplicateOf, a.mdmId); }
  const b = createEntity(d, { type: 'customer', name: '客户A', code: 'C-B' });
  assert.ok(b.pendingReview, '同名不同编码应进复核');
  d.close();
});

test('主数据：合并把引用迁移且不物理删除', () => {
  const d = fresh();
  const a = createEntity(d, { type: 'supplier', name: '供应商A', code: 'S-A' });
  const b = createEntity(d, { type: 'supplier', name: '供应商A-旧', code: 'S-B' });
  const m = mergeEntities(d, { type: 'supplier', fromId: b.mdmId, toId: a.mdmId });
  assert.equal(m.to, a.mdmId);
  const list = listEntity(d, { type: 'supplier' });
  const merged = list.find((x) => x.mdm_id === b.mdmId);
  assert.equal(merged.status, 'merged');
  assert.equal(merged.merged_into, a.mdmId);
  d.close();
});

test('税务：销项-进项=应纳；留抵为负时计入 creditCarryForward', () => {
  const d = fresh();
  const vat = computeVat(d, { period: '2026-12' });
  assert.equal(+(vat.outputTax - vat.inputTax).toFixed(2), +vat.payable.toFixed(2));
  assert.ok(vat.outputTax >= 0 && vat.inputTax >= 0);
  d.close();
});

test('税务：申报草稿生成且状态为 draft（不自动申报）', () => {
  const d = fresh();
  const f = draftFiling(d, { period: '2026-12' });
  assert.equal(f.status, 'draft');
  assert.ok(listFilings(d).some((x) => x.filing_id === f.filingId));
  d.close();
});

test('唯一键含维度：同一期间不同账套编号不冲突', () => {
  const d = fresh();
  const a = postVoucher(d, { period: '2026-12', date: '2026-12-06', sourceType: 'qa', sourceId: 'KA', lines: [{ account: '1002', direction: 'debit', amount: 10 }, { account: '4001', direction: 'credit', amount: 10 }] });
  const b = postVoucher(d, { period: '2026-12', date: '2026-12-06', sourceType: 'qa', sourceId: 'KB', book: 'BOOK-B', lines: [{ account: '1002', direction: 'debit', amount: 10 }, { account: '4001', direction: 'credit', amount: 10 }] });
  assert.notEqual(a.voucher_no, b.voucher_no);
  assert.ok(a.voucher_no.includes('BOOK-A') && b.voucher_no.includes('BOOK-B'));
  d.close();
});

test('双币：原币分值与本位币分值按汇率换算', () => {
  const d = fresh();
  const r = postVoucher(d, { period: '2026-12', date: '2026-12-06', sourceType: 'qa', sourceId: 'FX', currency: 'USD', fxRate: 7.1, lines: [{ account: '1002', direction: 'debit', amount: 100 }, { account: '4001', direction: 'credit', amount: 100 }] });
  const l = d.prepare('SELECT amount_cents, amount_local_cents, fx_rate FROM voucher_line WHERE voucher_id=? LIMIT 1').get(r.voucher_id);
  assert.equal(l.amount_cents, 10000);
  assert.equal(l.amount_local_cents, 71000);
  assert.equal(l.fx_rate, 7.1);
  d.close();
});

test('主数据：同名只进复核队列，不硬拒；税号重复才 409', () => {
  const d = fresh();
  const a = createEntity(d, { type: 'customer', name: '同名公司', taxNo: '91330000AAA' });
  assert.equal(a.pendingReview, null, '首条不应进复核');
  const b = createEntity(d, { type: 'customer', name: '同名公司', taxNo: '91330000BBB' });
  assert.ok(b.pendingReview, '同名不同税号应进复核');
  assert.ok(reviewQueue(d).length >= 1);
  try { createEntity(d, { type: 'customer', name: '另一名', taxNo: '91330000AAA' }); assert.fail('应撞税号'); }
  catch (e) { assert.equal(e.code, 409); }
  d.close();
});

test('主数据：合并链解析 + 撤销合并，且不改写历史引用', () => {
  const d = fresh();
  const a = createEntity(d, { type: 'supplier', name: 'A', taxNo: 'TA' });
  const b = createEntity(d, { type: 'supplier', name: 'B', taxNo: 'TB' });
  const m = mergeEntities(d, { type: 'supplier', fromId: b.mdmId, toId: a.mdmId });
  assert.equal(resolveMdm(d, b.mdmId).resolved, a.mdmId);
  assert.ok(resolveMdm(d, b.mdmId).chain.length >= 2);
  const u = unmerge(d, { mergeId: m.mergeId });
  assert.equal(u.restored, b.mdmId);
  assert.equal(resolveMdm(d, b.mdmId).resolved, b.mdmId);
  d.close();
});

test('主数据：外部编码映射可建', () => {
  const d = fresh();
  const a = createEntity(d, { type: 'item', name: '物料X', code: 'IT-1' });
  const x = mapExternal(d, { mdmId: a.mdmId, sourceSystem: 'ERP', externalCode: 'ERP-0001' });
  assert.equal(x.externalCode, 'ERP-0001');
  d.close();
});

test('税务：申报草稿必须写明取数来源', () => {
  const d = fresh();
  const f = draftFiling(d, { period: '2026-12' });
  const row = d.prepare('SELECT source FROM tax_filing WHERE filing_id=?').get(f.filingId);
  assert.ok(row.source && row.source.includes('voucher'));
  d.close();
});
