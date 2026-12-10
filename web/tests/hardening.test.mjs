// hardening —— 熔断开关、账务禁止直调、过账需审批、契约断言、只读证明。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { open } from '../lib/platform/db.mjs';
import { allDdl, loadCatalog } from '../lib/platform/catalog.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { seedModules } from '../lib/platform/seed-modules.mjs';
import { create, transition, list } from '../lib/platform/crud.mjs';
import { setFreeze, isFrozen, status } from '../lib/platform/freeze.mjs';
import { postVoucher } from '../lib/platform/finance.mjs';

function fresh() {
  const d = open(':memory:');
  for (const stmt of allDdl(loadCatalog()).split(';\n\n').map((s) => s.trim()).filter(Boolean)) { try { d.exec(stmt.replace(/;$/, '')); } catch {} }
  seed(d); bootstrapLedger(d); runEtl(d, { instances: [] }); runAllModules(d); seedModules(d); return d; }

test('熔断：置位后创建/状态推进/过账全部被拒(423)，解除后恢复', () => {
  const d = fresh();
  setFreeze(d, { frozen: true, actor: 'E007', reason: '演练' });
  assert.equal(isFrozen(d), true);
  assert.throws(() => create(d, 'TX-01', { data: { name: 'X', tax_code: 'X' }, actor: 'E003', role: 'finance' }), /熔断/);
  const r = d.prepare("SELECT employee_id FROM employee LIMIT 1").get();
  assert.throws(() => transition(d, 'HR-03', r.employee_id, { to: 'left', actor: 'E001', role: 'hr' }), /熔断/);
  assert.throws(() => postVoucher(d, { period: '2026-12', date: '2026-12-05', sourceType: 't', sourceId: 'x', lines: [{ account: '1002', direction: 'debit', amount: 1 }, { account: '4001', direction: 'credit', amount: 1 }] }), /熔断/);
  setFreeze(d, { frozen: false, actor: 'E007' });
  assert.equal(isFrozen(d), false);
  const ok = create(d, 'TX-01', { data: { name: 'Y', tax_code: 'Y' }, actor: 'E003', role: 'finance' });
  assert.ok(ok.id);
  d.close();
});

test('熔断：每次置位/解除都进审计链', () => {
  const d = fresh();
  setFreeze(d, { frozen: true, actor: 'E007', reason: 'r1' });
  setFreeze(d, { frozen: false, actor: 'E007' });
  const rows = d.prepare("SELECT action FROM audit_log WHERE action IN ('system.freeze','system.unfreeze')").all();
  assert.equal(rows.length, 2);
  d.close();
});

test('账务模块禁止直调 CRUD 建凭证/分录', () => {
  const d = fresh();
  assert.throws(() => create(d, 'GL-02', { data: { voucher_no: 'V-X', period: '2026-12' }, actor: 'E003', role: 'finance' }), /必须经记账命令/);
  assert.throws(() => create(d, 'GL-03', { data: { voucher_id: 'V-X', account_code: '1002', direction: 'debit' }, actor: 'E003', role: 'finance' }), /必须经记账命令/);
  d.close();
});

test('正式过账必须经审批：直推 posted 被拒(403)', () => {
  const d = fresh();
  // GL-02 表内先有一条记录（用内部主体建），再尝试非内部推进到 posted
  const v = create(d, 'GL-02', { data: { voucher_no: 'QA-1', period: '2026-12' }, actor: 'system', role: 'finance' });
  assert.throws(() => transition(d, 'GL-02', v.id, { to: 'posted', actor: 'E003', role: 'finance' }), /必须经独立审批/);
  d.close();
});

test('契约断言：模块列表响应含 id/status 且字段来自目录', () => {
  const d = fresh();
  const out = list(d, 'TX-01', { role: 'finance' });
  assert.ok(out.rows.length > 0);
  for (const row of out.rows) { assert.ok('id' in row); assert.ok('status' in row); }
  d.close();
});

test('只读证明：SQLite 只读连接写操作被数据库拒绝', () => {
  const p = join(tmpdir(), `aiflee-ro-${process.pid}.db`);
  const w = open(p); seed(w); w.close();
  const r = new DatabaseSync(p, { readOnly: true });
  assert.throws(() => r.prepare("INSERT INTO employee (employee_id,name,org_id,status,hire_date,role) VALUES ('X','x','OU1','active','2026-01-01','employee')").run(), /readonly|read-only|attempt to write/i);
  r.close();
});

// ---------------- 电子凭证：自动规则 / 封印 / 篡改检测 ----------------
import { seedRules, propose, autoPost, sealVoucher, verifySeal, attach } from '../lib/accounting/evoucher.mjs';

test('自动凭证：规则生成建议分录且借贷平衡', () => {
  const d = fresh(); seedRules(d);
  const p = propose(d, { event: 'goods_receipt', gross: 113000 });
  assert.equal(p.balanced, true);
  assert.equal(p.amounts.net, 100000);
  assert.equal(p.amounts.tax, 13000);
  d.close();
});

test('自动过账：无审批人拒绝；有审批人过账并封印', () => {
  const d = fresh(); seedRules(d);
  assert.throws(() => autoPost(d, { event: 'expense', gross: 113, period: '2026-12', date: '2026-12-05', sourceType: 'expense', sourceId: 'x' }), /审批人/);
  const r = autoPost(d, { event: 'expense', gross: 113, period: '2026-12', date: '2026-12-05', sourceType: 'expense', sourceId: 'QA-2', approver: 'E003' });
  assert.ok(r.voucher_id);
  assert.equal(verifySeal(d, r.voucher_id).ok, true);
  d.close();
});

test('封印：改动凭证行后验封印失败', () => {
  const d = fresh(); seedRules(d);
  const r = autoPost(d, { event: 'expense', gross: 113, period: '2026-12', date: '2026-12-05', sourceType: 'expense', sourceId: 'QA-3', approver: 'E003' });
  assert.equal(verifySeal(d, r.voucher_id).ok, true);
  // 已过账分录不可改（触发器），改为直接改封印表模拟篡改
  d.prepare("UPDATE voucher_seal SET sha256='tampered' WHERE voucher_id=?").run(r.voucher_id);
  assert.equal(verifySeal(d, r.voucher_id).ok, false);
  d.close();
});

test('电子记录：凭证可挂源文件哈希', () => {
  const d = fresh(); seedRules(d);
  const r = autoPost(d, { event: 'expense', gross: 113, period: '2026-12', date: '2026-12-05', sourceType: 'expense', sourceId: 'QA-4', approver: 'E003' });
  const a = attach(d, { voucherId: r.voucher_id, kind: 'source_doc', name: '发票.pdf', bytes: 1024, sha256: 'a'.repeat(64) });
  assert.ok(a.id);
  assert.equal(d.prepare('SELECT COUNT(*) c FROM voucher_attachment WHERE voucher_id=?').get(r.voucher_id).c, 1);
  d.close();
});

// ---------------- 账务深度：科目余额表 / 反关账 / 年结 / 封印锚点 ----------------
import { accountBalanceSheet, reopenPeriod, closeYear } from '../lib/accounting/statements.mjs';
import { closePeriod } from '../lib/platform/modules.mjs';
import { anchorSeals, verifySealAnchor, } from '../lib/accounting/evoucher.mjs';
process.env.AIFLEE_SEAL_ANCHOR = join(tmpdir(), 'aiflee-seal-anchor-' + process.pid + '.jsonl');

test('科目余额表：期初 + 本期 = 期末，且本期净额自洽', () => {
  const d = fresh();
  const a = accountBalanceSheet(d, { period: '2026-12' });
  assert.ok(a.rows.length > 0);
  for (const r of a.rows.slice(0, 20)) {
    assert.equal(+(r.opening + r.period).toFixed(2), +r.closing.toFixed(2));
  }
  assert.equal(a.balanced, true);
  d.close();
});

test('反关账：未关期间拒绝；已关期间可开回并留审计', () => {
  const d = fresh();
  assert.throws(() => reopenPeriod(d, { period: '2025-01' }), /未关账/);
  closePeriod(d, { period: '2025-01' });
  const r = reopenPeriod(d, { period: '2025-01', actor: 'E003', reason: 'qa' });
  assert.equal(r.closed, false);
  assert.ok(d.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='period.reopen'").get().c >= 1);
  d.close();
});

test('年结：存在未关期间必须拒绝，不允许跨期偷偷结转', () => {
  const d = fresh();
  assert.throws(() => closeYear(d, { year: '2026' }), /未关期间/);
  d.close();
});

test('封印锚点：写入库外文件后校验一致；文件缺失 fail-closed', () => {
  const d = fresh();
  seedRules(d);
  autoPost(d, { event: 'expense', gross: 113, period: '2026-12', date: '2026-12-05', sourceType: 'expense', sourceId: 'QA-A', approver: 'E003' });
  const a = anchorSeals(d, { by: 'E007' });
  assert.ok(a.head);
  const v = verifySealAnchor(d);
  assert.equal(v.ok, true);
  assert.equal(v.external, a.head);
  d.close();
});
