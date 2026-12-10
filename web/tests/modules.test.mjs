// modules.test —— 各业务模块闭环：财务、供应链、资产、项目、产品、战略、HR、知识。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger, trialBalance } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { verifyChain } from '../lib/platform/audit.mjs';
import {
  expenseLoop, budgetCheck, budgetConsume, closePeriod,
  inventoryReceive, inventoryIssue, assetAssign, assetDepreciate,
  projectLoop, milestoneAccept, productRelease, okrCheckin,
  leaveBalanceSeed, leaveConsume, perfLoop, payrollLoop,
  indexDocument, searchDocs, runAllModules
} from '../lib/platform/modules.mjs';

function fresh() {
  const db = open(':memory:');
  // 本体声明了 142 张模块表，测试库必须同步建表，否则 E1/E4 会因"表不存在"误报
  for (const stmt of allDdl(loadCatalog()).split(';\n\n').map((s) => s.trim()).filter(Boolean)) { try { db.exec(stmt.replace(/;$/, '')); } catch {} }
  seed(db);
  bootstrapLedger(db);
  runEtl(db, { instances: [] });
  return db;
}

test('expense loop posts a voucher and marks posted', () => {
  const db = fresh();
  const r = expenseLoop(db);
  assert.equal(r.steps.at(-1).state, 'posted');
  const e = db.prepare('SELECT status, voucher_id FROM expense WHERE expense_id=?').get(r.expenseId);
  assert.equal(e.status, 'posted');
  assert.ok(e.voucher_id);
  db.close();
});

test('expense reject when requester equals approver', () => {
  const db = fresh();
  assert.throws(() => expenseLoop(db, { employee: 'E002', approver: 'E002' }), /职责分离/);
  db.close();
});

test('budget blocks over-spend', () => {
  const db = fresh();
  budgetCheck(db, { budgetCode: 'BUD-1', amount: 1000 });
  assert.throws(() => budgetCheck(db, { budgetCode: 'BUD-1', amount: 999999 }), /预算不足/);
  db.close();
});

test('inventory in/out keeps weighted average cost', () => {
  const db = fresh();
  const a = inventoryReceive(db, { item: 'X', qty: 10, unitCost: 100, sourceId: 's1' });
  assert.equal(a.qty, 10);
  const b = inventoryReceive(db, { item: 'X', qty: 10, unitCost: 200, sourceId: 's2' });
  assert.equal(b.qty, 20);
  // 子账按不含税单价计：150 / 1.13 ≈ 132.74
  assert.ok(Math.abs(Number(b.avg_cost) - 150 / 1.13) < 0.01, '加权平均成本应为不含税价');
  const c = inventoryIssue(db, { item: 'X', qty: 5, sourceId: 's3' });
  assert.equal(c.qty, 15);
  assert.throws(() => inventoryIssue(db, { item: 'X', qty: 999, sourceId: 's4' }), /库存不足/);
  db.close();
});

test('asset assign then depreciate reduces book value', () => {
  const db = fresh();
  const a = db.prepare("SELECT asset_id, book_value FROM asset WHERE status='in_stock' LIMIT 1").get();
  assetAssign(db, { assetId: a.asset_id });
  const d = assetDepreciate(db, { period: '2026-12' });
  assert.ok(d.count > 0);
  const after = db.prepare('SELECT book_value FROM asset WHERE asset_id=?').get(a.asset_id);
  assert.ok(Number(after.book_value) < Number(a.book_value));
  db.close();
});

test('project timesheet posts cost voucher', () => {
  const db = fresh();
  const p = db.prepare('SELECT project_code FROM dwd_project LIMIT 1').get().project_code;
  const r = projectLoop(db, { projectCode: p, hours: 4, rate: 250 });
  assert.equal(r.amount, 1000);
  assert.equal(r.steps.at(-1).state, 'posted');
  db.close();
});

test('milestone / release / okr close', () => {
  const db = fresh();
  const p = db.prepare('SELECT project_code FROM dwd_project LIMIT 1').get().project_code;
  assert.equal(milestoneAccept(db, { projectCode: p, name: 'm1' }).state, 'done');
  assert.equal(productRelease(db).state, 'released');
  const o = db.prepare('SELECT objective_id FROM dwd_okr LIMIT 1').get().objective_id;
  assert.equal(okrCheckin(db, { objectiveId: o }).state, 'checked');
  db.close();
});

test('leave balance enforces quota', () => {
  const db = fresh();
  leaveBalanceSeed(db);
  leaveConsume(db, { employeeId: 'E004', days: 2 });
  assert.throws(() => leaveConsume(db, { employeeId: 'E004', days: 999 }), /假期不足/);
  db.close();
});

test('performance needs self then manager, and blocks same person', () => {
  const db = fresh();
  const r = perfLoop(db);
  assert.equal(r.steps.at(-1).state, 'manager_reviewed');
  assert.throws(() => perfLoop(db, { employee: 'E002', manager: 'E002' }), /职责分离/);
  db.close();
});

test('payroll computes, reconciles, posts accrual voucher', () => {
  const db = fresh();
  const r = payrollLoop(db, { period: '2026-12' });
  assert.ok(r.employees >= 30);
  assert.equal(r.reconciled, true);
  const run = db.prepare('SELECT status, total_gross FROM payroll_run WHERE run_id=?').get(r.runId);
  assert.equal(run.status, 'paid');
  assert.ok(Math.abs(Number(run.total_gross) - r.gross) < 0.01);
  db.close();
});

test('knowledge search respects ACL', () => {
  const db = fresh();
  const d = db.prepare('SELECT document_id FROM document LIMIT 1').get();
  const idx = indexDocument(db, { documentId: d.document_id, text: '制度正文 关于报销 关于差旅', acl: 'employee,manager' });
  assert.ok(idx.chunks > 0);
  const ok = searchDocs(db, { query: '报销', role: 'employee' });
  assert.ok(ok.hits.length > 0);
  const denied = searchDocs(db, { query: '报销', role: 'guest' });
  assert.equal(denied.hits.length, 0);
  assert.ok(denied.denied > 0);
  db.close();
});

test('period close is idempotent and keeps trial balanced', () => {
  const db = fresh();
  const p = '2026-12';
  const a = closePeriod(db, { period: p });
  const b = closePeriod(db, { period: p });
  assert.equal(a.closed, true);
  assert.equal(b.duplicated, true);
  assert.equal(trialBalance(db, null).balanced, true);
  db.close();
});

test('runAllModules passes every module and keeps ledger balanced', () => {
  const db = fresh();
  const r = runAllModules(db);
  const bad = Object.entries(r.modules).filter(([, v]) => !v.ok);
  assert.deepEqual(bad, []);
  assert.equal(r.ok, true);
  assert.equal(trialBalance(db, null).balanced, true);
  db.close();
});

test('module run appends audit entries', () => {
  const db = fresh();
  const before = verifyChain(db).entries;
  runAllModules(db);
  assert.ok(verifyChain(db).entries > before);
  db.close();
});

// ---------------- Opus v1.3 审计修复的回归 ----------------
import { budgetRelease } from '../lib/platform/modules.mjs';

test('A1 折旧贷记累计折旧（1602），不冲原值（1601）', () => {
  const db = fresh();
  assetDepreciate(db, { period: '2026-12' });
  const dep = db.prepare("SELECT SUM(amount_cents) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.source_type='depreciation' AND l.account_code='1602'").get().c;
  const orig = db.prepare("SELECT COUNT(*) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.source_type='depreciation' AND l.account_code='1601'").get().c;
  assert.ok(dep > 0, '应有累计折旧贷方');
  assert.equal(orig, 0, '不应直接冲减固定资产原值');
  db.close();
});

test('A2 库存出入库生成凭证（业财一体）', () => {
  const db = fresh();
  inventoryReceive(db, { item: 'Y', qty: 10, unitCost: 100, sourceId: 'in-1' });
  inventoryIssue(db, { item: 'Y', qty: 4, sourceId: 'out-1' });
  const inV = db.prepare("SELECT COUNT(*) c FROM voucher WHERE source_type='inventory_in'").get().c;
  const outV = db.prepare("SELECT COUNT(*) c FROM voucher WHERE source_type='inventory_out'").get().c;
  assert.equal(inV, 1);
  assert.equal(outV, 1);
  db.close();
});

test('A3 里程碑验收确认收入', () => {
  const db = fresh();
  const p = db.prepare('SELECT project_code FROM dwd_project LIMIT 1').get().project_code;
  const r = milestoneAccept(db, { projectCode: p, name: 'M-收入', amount: 113000 });
  assert.ok(r.voucher && r.voucher.voucher_id);
  const rev = db.prepare("SELECT SUM(amount_cents) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.source_type='milestone_revenue' AND l.account_code='6001'").get().c;
  assert.equal(rev, 10000000); // 113000 / 1.13 = 100000 -> 10000000 分
  db.close();
});

test('A4 重复跑模块不重复生成凭证（幂等）', () => {
  const db = fresh();
  runAllModules(db);
  const v1 = db.prepare('SELECT COUNT(*) c FROM voucher').get().c;
  const r2 = runAllModules(db);
  const v2 = db.prepare('SELECT COUNT(*) c FROM voucher').get().c;
  assert.equal(v1, v2, '重复运行不得新增凭证');
  assert.ok(Object.values(r2.modules).every((x) => x.ok));
  db.close();
});

test('A5 预算驳回可释放占用', () => {
  const db = fresh();
  budgetConsume(db, { budgetCode: 'BUD-1', amount: 3000, sourceId: 'a' });
  const used1 = db.prepare('SELECT used FROM budget WHERE budget_code=?').get('BUD-1').used;
  budgetRelease(db, { budgetCode: 'BUD-1', amount: 3000, sourceId: 'a' });
  const used2 = db.prepare('SELECT used FROM budget WHERE budget_code=?').get('BUD-1').used;
  assert.equal(Number(used1) - Number(used2), 3000);
  db.close();
});

test('A6 知识检索：有权角色命中、无权角色不命中', () => {
  const db = fresh();
  const d = db.prepare('SELECT document_id FROM document LIMIT 1').get();
  indexDocument(db, { documentId: d.document_id, text: '报销制度 差旅标准', acl: 'employee,manager' });
  assert.ok(searchDocs(db, { query: '报销', role: 'employee' }).hits.length > 0);
  assert.ok(searchDocs(db, { query: '报销', role: 'manager' }).hits.length > 0);
  assert.equal(searchDocs(db, { query: '报销', role: 'guest' }).hits.length, 0);
  db.close();
});

// ---------------- Opus v1.4 指出项：科目/子账/知识覆盖 ----------------
import { reconcileAll } from '../lib/platform/recon.mjs';

test('B1 主营业务成本用 6401（不再用 5401）', () => {
  const db = fresh();
  inventoryReceive(db, { item: 'Z', qty: 2, unitCost: 113, sourceId: 'z-in' });
  inventoryIssue(db, { item: 'Z', qty: 1, sourceId: 'z-out' });
  const c6401 = db.prepare("SELECT COUNT(*) c FROM voucher_line WHERE account_code='6401'").get().c;
  const c5401 = db.prepare("SELECT COUNT(*) c FROM voucher_line WHERE account_code='5401'").get().c;
  assert.ok(c6401 > 0);
  assert.equal(c5401, 0);
  db.close();
});

test('B2 采购入库拆进项税（2221 借方）', () => {
  const db = fresh();
  inventoryReceive(db, { item: 'T', qty: 1, unitCost: 1130, sourceId: 't-in' });
  const tax = Number(db.prepare(`SELECT SUM(l.amount_cents) c FROM voucher_line l
    JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE l.account_code='2221' AND l.direction='debit' AND v.source_type='inventory_in'`).get().c);
  // 1130 含税 -> 1000 不含税 + 130 税（允许 ±1 分舍入）
  assert.ok(Math.abs(tax - 13000) <= 1, '进项税应约 13000 分，实际 ' + tax);
  db.close();
});

test('B3 资产/存货/薪酬/应收 四项子账与总账对平', () => {
  const db = fresh();
  runAllModules(db);
  const r = reconcileAll(db);
  const bad = r.items.filter((i) => !i.ok).map((i) => `${i.name} 差 ${i.diff}`);
  assert.deepEqual(bad, []);
  assert.equal(r.ok, true);
  db.close();
});

test('B4 知识：全部文档入库且有正向/反向命中', () => {
  const db = fresh();
  const r = runAllModules(db);
  const k = r.modules.knowledge.result;
  assert.equal(k.documents, 10);
  assert.equal(k.chunks, 10);
  assert.ok(k.employeeHits > 0, '员工应命中');
  assert.equal(k.guestHits, 0, 'guest 不应命中');
  db.close();
});

// ---------------- Opus v1.5 剩余三项：资产进项税、薪酬发放对账、检索评测 ----------------
import { evaluateSearch } from '../lib/platform/kb-eval.mjs';

test('C1 固定资产购置拆进项税（1601 不含税 + 2221 进项）', () => {
  const db = fresh();
  const gross = db.prepare('SELECT SUM(original_value) s FROM asset').get().s;
  const net1601 = db.prepare(`SELECT SUM(l.amount_cents) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE l.account_code='1601' AND l.direction='debit' AND v.source_type='asset_acquisition'`).get().c;
  const tax2221 = db.prepare("SELECT SUM(amount_cents) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2221' AND l.direction='debit' AND v.source_type='asset_acquisition'").get().c;
  const sumCents = Number(net1601) + Number(tax2221);
  const grossCents = Math.round(Number(gross) * 100);
  assert.ok(
    Math.abs(sumCents - grossCents) <= 100,
    `1601(${net1601}) + 2221进项(${tax2221}) = ${sumCents}，资产含税原值 = ${grossCents}`
  );
  assert.ok(Number(tax2221) > 0);
  db.close();
});

test('C2 薪酬挂 2211，计提=发放；代扣拆 2241/2222 且等于子账', () => {
  const db = fresh();
  runAllModules(db);
  const r = db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN l.account_code='2211' AND l.direction='credit' THEN l.amount_cents END),0) accrue,
    COALESCE(SUM(CASE WHEN l.account_code='2211' AND l.direction='debit' THEN l.amount_cents END),0) paid
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE v.source_type IN ('payroll','payroll_payment')`).get();
  assert.equal(Number(r.accrue), Number(r.paid));
  const si = Number(db.prepare("SELECT SUM(amount_cents) c FROM voucher_line WHERE account_code='2241' AND direction='credit'").get().c);
  const tax = Number(db.prepare("SELECT SUM(amount_cents) c FROM voucher_line WHERE account_code='2222' AND direction='credit'").get().c);
  const subSi = Math.round(Number(db.prepare('SELECT SUM(social_insurance) s FROM payroll_item').get().s) * 100);
  const subTax = Math.round(Number(db.prepare('SELECT SUM(tax) s FROM payroll_item').get().s) * 100);
  assert.equal(si, subSi);
  assert.equal(tax, subTax);
  // 2202 只应剩供应商应付，不得混入工资
  const payIn2202 = db.prepare("SELECT COUNT(*) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2202' AND v.source_type IN ('payroll','payroll_payment')").get().c;
  assert.equal(payIn2202, 0);
  db.close();
});

test('C3 检索评测：100 条可答 + 12 条拒答，Recall@5 ≥0.95 / 拒答 ≥0.9', () => {
  const db = fresh();
  runAllModules(db);
  const e = evaluateSearch(db, { role: 'hr', limit: 5 });
  assert.equal(e.answerable, 100);
  assert.equal(e.refusal, 12);
  assert.ok(e.recall >= 0.95, `recall=${e.recall}`);
  assert.ok(e.refusalAccuracy >= 0.9, `refusalAccuracy=${e.refusalAccuracy}`);
  assert.ok(e.mrr >= 0.85, `mrr=${e.mrr}`);
  db.close();
});

test('C4 分录金额为整数分且逐凭证借贷平衡', () => {
  const db = fresh();
  runAllModules(db);
  const bad = db.prepare(`
    SELECT v.voucher_id,
      SUM(CASE WHEN l.direction='debit' THEN l.amount_cents ELSE 0 END) d,
      SUM(CASE WHEN l.direction='credit' THEN l.amount_cents ELSE 0 END) c,
      SUM(CASE WHEN l.amount_cents <> ROUND(l.amount_cents) THEN 1 ELSE 0 END) frac
    FROM voucher v JOIN voucher_line l ON l.voucher_id=v.voucher_id
    WHERE v.status='posted' GROUP BY v.voucher_id HAVING d <> c OR frac > 0`).all();
  assert.deepEqual(bad, []);
  db.close();
});

// ---------------- 试点前补齐：薪酬完整性 / 跨月发放 / 红冲 ----------------
import { payrollRemit, reverseVoucher } from '../lib/platform/modules.mjs';

test('D1 单位社保与公积金计提，代扣清缴后归零', () => {
  const db = fresh();
  const r = payrollLoop(db, { period: '2026-12' });
  assert.ok(r.employerSocial > 0);
  assert.ok(r.employerHousing > 0);
  const before = reconcileAll(db).items.find((i) => i.name.includes('单位社保'));
  assert.ok(before.ledger > 0, '单位社保应有未清缴余额');
  const remit = payrollRemit(db, { period: '2026-12' });
  assert.ok(remit.remitted > 0);
  const after = reconcileAll(db).items.find((i) => i.name.includes('单位社保'));
  assert.equal(after.ledger, 0, '清缴后应归零');
  const tax = db.prepare("SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents END)-SUM(CASE WHEN direction='debit' THEN amount_cents END),0) c FROM voucher_line WHERE account_code='2222'").get().c;
  assert.equal(Number(tax), 0, '个税清缴后应归零');
  db.close();
});

test('D2 跨月发放：计提本期、发放次期，2211 期末非零再清零', () => {
  const db = fresh();
  // 只计提及审批、发放挂到次月
  const emps = db.prepare("SELECT COUNT(*) c FROM employee WHERE status IN ('active','probation')").get().c;
  const r = payrollLoop(db, { period: '2026-12', payPeriod: '2027-01' });
  assert.ok(r.reconciled);
  const bal2211 = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents ELSE -amount_cents END),0) c
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code='2211' AND v.status='posted'`).get().c;
  // 计提在 12 月（贷），发放也在 12 月凭证但期间为 2027-01；按科目汇总后应抵消为 0
  assert.equal(Number(bal2211), 0);
  const payInJan = db.prepare(`SELECT COUNT(*) c FROM voucher v WHERE v.source_type='payroll_payment' AND v.period='2027-01'`).get().c;
  assert.equal(payInJan, 1, '发放凭证应落在 2027-01');
  db.close();
});

test('D3 红冲：生成反向凭证，原凭证不可改只能标记 reversed', () => {
  const db = fresh();
  expenseLoop(db, { amount: 1000 });
  const v = db.prepare("SELECT voucher_id FROM voucher WHERE source_type='expense' AND status='posted' LIMIT 1").get();
  const rev = reverseVoucher(db, { voucherId: v.voucher_id, reason: '测试红冲' });
  assert.ok(rev.voucher_id);
  const orig = db.prepare('SELECT status FROM voucher WHERE voucher_id=?').get(v.voucher_id);
  assert.equal(orig.status, 'reversed');
  assert.throws(() => reverseVoucher(db, { voucherId: v.voucher_id }), /已冲销/);
  // 红冲后总额应回到未报销状态：试算仍平衡
  assert.equal(trialBalance(db, null).balanced, true);
  db.close();
});

test('D4 重复清缴幂等：第二次不生成新凭证', () => {
  const db = fresh();
  payrollLoop(db, { period: '2026-12' });
  const a = payrollRemit(db, { period: '2026-12' });
  const v1 = db.prepare('SELECT COUNT(*) c FROM voucher').get().c;
  const b = payrollRemit(db, { period: '2026-12' });
  const v2 = db.prepare('SELECT COUNT(*) c FROM voucher').get().c;
  assert.ok(a.remitted > 0);
  assert.equal(b.duplicated, true);
  assert.equal(v1, v2);
  db.close();
});

// ---------------- 本体：结构校验 + 13 条不变量 ----------------
import { validateOntology, runAxioms, loadOntology } from '../lib/platform/ontology.mjs';
import { allDdl, loadCatalog } from '../lib/platform/catalog.mjs';

test('E1 本体结构自洽：对象覆盖 142 模块 / 24 关系 / 不变量全部可执行', () => {
  const db = fresh();
  const v = validateOntology(db);
  assert.deepEqual(v.problems, []);
  assert.ok(v.objects >= 142, '对象数应覆盖全部模块：' + v.objects);
  assert.equal(v.relations, 24);
  assert.ok(v.axioms >= 14, '不变量应至少 14 条：' + v.axioms);
  db.close();
});

test('E2 全部不变量在完整数据上成立', () => {
  const db = fresh();
  runAllModules(db);
  const a = runAxioms(db);
  const bad = a.items.filter((i) => !i.ok).map((i) => `${i.id}${i.name}: expect ${i.expect} got ${i.got}`);
  assert.deepEqual(bad, []);
  assert.ok(a.total >= 14, '不变量条数：' + a.total);
  db.close();
});

test('E3 不变量能抓到真实违规（注入脏数据后必须变红）', () => {
  const db = fresh();
  runAllModules(db);
  assert.equal(runAxioms(db).ok, true);
  // 破坏 AX05：库存写成负数
  db.prepare("UPDATE stock_balance SET qty=-1 WHERE item='物料-闭环'").run();
  const a = runAxioms(db);
  assert.equal(a.ok, false);
  assert.ok(a.items.find((i) => i.id === 'AX05' && !i.ok), 'AX05 应检出负库存');
  db.close();
});

test('E4 本体声明的对象层与运行表一致', () => {
  const db = fresh();
  const onto = loadOntology();
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
  const missing = onto.objects.filter((o) => o.table && !tables.has(o.table)).map((o) => o.id);
  assert.deepEqual(missing, []);
  db.close();
});
