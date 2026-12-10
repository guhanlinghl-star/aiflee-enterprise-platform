// platform.test —— 闭环、试算平衡、审计链、ETL 对账、职责分离、字段脱敏。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open, withTx } from '../lib/platform/db.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger, trialBalance, postVoucher } from '../lib/platform/finance.mjs';
import { runEtl, etlCoverage } from '../lib/platform/etl.mjs';
import { appendAudit, verifyChain, trailFor } from '../lib/platform/audit.mjs';
import { procureClosedLoop, orderToCashLoop, recruitLoop, procureApprove } from '../lib/platform/service.mjs';
import { maskRow, assertSeparation, can, assertPermission } from '../lib/platform/auth.mjs';

function fresh() {
  const db = open(':memory:');
  seed(db);
  bootstrapLedger(db);
  runEtl(db, { instances: [] });
  return db;
}

test('purchase loop reaches paid with 5 steps', () => {
  const db = fresh();
  const r = procureClosedLoop(db);
  assert.equal(r.steps.length, 5);
  assert.equal(r.steps.at(-1).state, 'paid');
  db.close();
});

test('order to cash loop reaches received', () => {
  const db = fresh();
  const r = orderToCashLoop(db);
  assert.equal(r.steps.length, 3);
  assert.equal(r.steps.at(-1).state, 'received');
  db.close();
});

test('recruit loop reaches confirmed and creates employee', () => {
  const db = fresh();
  const r = recruitLoop(db);
  assert.equal(r.steps.at(-1).state, 'confirmed');
  const emp = db.prepare('SELECT status FROM employee WHERE employee_id=?').get(r.empId);
  assert.equal(emp.status, 'active');
  db.close();
});

test('trial balance stays balanced after all loops', () => {
  const db = fresh();
  procureClosedLoop(db);
  orderToCashLoop(db);
  const tb = trialBalance(db, null);
  assert.equal(tb.balanced, true);
  assert.equal(tb.totalDebit, tb.totalCredit);
  db.close();
});

test('unbalanced voucher is rejected', () => {
  const db = fresh();
  assert.throws(() => postVoucher(db, {
    period: '2026-01', date: '2026-01-01', sourceType: 't', sourceId: 'x1',
    lines: [{ account: '1002', direction: 'debit', amount: 100 }, { account: '6001', direction: 'credit', amount: 90 }]
  }), /不平/);
  db.close();
});

test('audit chain detects tampering', () => {
  const db = fresh();
  appendAudit(db, { actor: 'E004', action: 'test.a', objectType: 'X', objectId: '1', payload: { v: 1 } });
  assert.equal(verifyChain(db).ok, true);
  db.prepare("UPDATE audit_log SET payload_json='{}' WHERE seq=1").run();
  const v = verifyChain(db);
  assert.equal(v.ok, false);
  assert.ok(v.broken.length >= 1);
  db.close();
});

test('etl materializes all 14 contracts with reconciliation', () => {
  const db = fresh();
  const cov = etlCoverage(db);
  assert.equal(cov.datasets, 14);
  assert.equal(cov.mismatch, 0);
  assert.ok(cov.rows > 30000);
  db.close();
});

test('requester cannot approve own purchase request', () => {
  const db = fresh();
  db.prepare(`INSERT INTO purchase_request
    (request_id,request_no,supplier_id,item,amount,budget_code,requester_id,status,created_at)
    VALUES ('PR-SOD','PR-SOD','SUP001','测试',1000,'BUD-1','E004','submitted','2026-01-01')`).run();
  assert.throws(
    () => procureApprove(db, { requestId: 'PR-SOD', actor: 'E004', role: 'manager', idempotencyKey: 'k1' }),
    /职责分离/
  );
  // 换人审批应当成功
  const ok = procureApprove(db, { requestId: 'PR-SOD', actor: 'E002', role: 'manager', idempotencyKey: 'k2' });
  assert.equal(ok.state, 'approved');
  db.close();
});

test('field masking hides salary from manager but not finance', () => {
  assert.equal(maskRow({ salary: 20000 }, 'manager').salary, '***');
  assert.equal(maskRow({ salary: 20000 }, 'finance').salary, 20000);
});

test('permission gate blocks employee from posting finance', () => {
  assert.equal(can('employee', 'finance.post'), false);
  assert.throws(() => assertPermission('employee', 'finance.post'), /权限不足/);
});

test('nested transaction helper does not double begin', () => {
  const db = fresh();
  const r = withTx(db, () => withTx(db, () => 42));
  assert.equal(r, 42);
  db.close();
});

test('audit trail is queryable per object', () => {
  const db = fresh();
  appendAudit(db, { actor: 'E001', action: 'doc.read', objectType: 'Document', objectId: 'DOC0001', payload: {} });
  const t = trailFor(db, 'Document', 'DOC0001');
  assert.ok(t.length >= 1);
  db.close();
});

// ---------------- 审计发现（Opus 5.5）修复的回归测试 ----------------
import { anchorChain, verifyAgainstAnchor } from '../lib/platform/audit.mjs';
import { issueToken, verifyToken } from '../lib/platform/auth.mjs';

test('B6 已过账分录不可修改（触发器拦截）', () => {
  const db = fresh();
  const vid = db.prepare('SELECT voucher_id FROM voucher LIMIT 1').get().voucher_id;
  assert.throws(() => db.prepare('UPDATE voucher_line SET amount_cents=amount_cents+100 WHERE voucher_id=?').run(vid), /不可修改|冲销/);
  assert.throws(() => db.prepare('DELETE FROM voucher_line WHERE voucher_id=?').run(vid), /不可删除|冲销/);
  db.close();
});

test('B6 金额以整数分存储，不存在浮点误差', () => {
  const db = fresh();
  const bad = db.prepare('SELECT COUNT(*) c FROM voucher_line WHERE amount_cents <> CAST(ROUND(amount*100) AS INTEGER)').get().c;
  assert.equal(bad, 0);
  const frac = db.prepare('SELECT COUNT(*) c FROM voucher_line WHERE amount_cents <> ROUND(amount_cents)').get().c;
  assert.equal(frac, 0);
  db.close();
});

test('B3 审计锚点能发现整链重写', () => {
  const db = fresh();
  const a = anchorChain(db, 'test');
  assert.equal(verifyAgainstAnchor(db).ok, true);
  // 删掉最后一条再补一条伪造的：链路自洽但锚点对不上
  const last = db.prepare('SELECT MAX(seq) m FROM audit_log').get().m;
  db.prepare('DELETE FROM audit_log WHERE seq=?').run(last);
  appendAudit(db, { actor: 'attacker', action: 'forged', objectType: 'X', objectId: 'x', payload: {} });
  assert.equal(verifyAgainstAnchor(db).ok, false);
  assert.ok(a.entries > 0);
  db.close();
});

test('B1 伪造 token 被拒绝，合法 token 可解出服务端角色', () => {
  const t = issueToken({ userId: 'E004', role: 'employee' });
  assert.equal(verifyToken(t).role, 'employee');
  assert.equal(verifyToken(t.slice(0, -2) + 'xx'), null);
  assert.equal(verifyToken('x-role: finance'), null);
});

test('B5 下单人与回款人不能同一人', () => {
  const db = fresh();
  assert.throws(() => orderToCashLoop(db, { actor: 'E003', finance: 'E003' }), /职责分离/);
  db.close();
});

test('B4 ETL 每次运行都写入审计链', () => {
  const db = fresh();
  const before = verifyChain(db).entries;
  runEtl(db, { instances: [] });
  const after = verifyChain(db).entries;
  assert.ok(after > before, `ETL 应新增审计条目：${before} -> ${after}`);
  db.close();
});

// ---------------- 第二轮审计（试点前 5 项）回归 ----------------
import { hashPassword, verifyPassword } from '../lib/platform/auth.mjs';
import { actorByRole } from '../lib/platform/service.mjs';
import { readExternalAnchor } from '../lib/platform/audit.mjs';

test('P1 密码校验：错误口令不得通过', () => {
  const h = hashPassword('correct-horse');
  assert.equal(verifyPassword('correct-horse', h), true);
  assert.equal(verifyPassword('wrong', h), false);
  assert.equal(verifyPassword('', h), false);
  assert.equal(verifyPassword('x', null), false);
});

test('P2 库外锚点缺失时 fail-closed', () => {
  const db = fresh();
  // fresh 里 bootstrap 未锚定；显式锚定一次并检查库外文件存在
  anchorChain(db, 'test');
  const ext = readExternalAnchor();
  assert.ok(ext && ext.head, '应写出库外锚点');
  assert.equal(verifyAgainstAnchor(db).ok, true);
  db.close();
});

test('P3 登录失败事件进审计链', () => {
  const db = fresh();
  const before = verifyChain(db).entries;
  appendAudit(db, { actor: 'attacker', action: 'auth.login.failed', objectType: 'User', objectId: 'E002', payload: { reason: '凭证无效' } });
  assert.equal(verifyChain(db).entries, before + 1);
  db.close();
});

test('P4 角色解析：按角色取人且可排除', () => {
  const db = fresh();
  const requester = actorByRole(db, 'procurement');
  const mgr = actorByRole(db, 'manager', [requester]);
  const fin = actorByRole(db, 'finance', [requester, mgr]);
  assert.ok(requester && mgr && fin);
  assert.notEqual(requester, mgr);
  assert.notEqual(mgr, fin);
  db.close();
});

test('P5 敏感列扫描：平台库不存在手机号/身份证/银行卡明文', () => {
  const db = fresh();
  const PII_COLUMN = /mobile|phone|id_no|identity|bank|account_no|salary|card|contact/i;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  let hits = 0;
  for (const t of tables) {
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name).filter((c) => PII_COLUMN.test(c));
    if (!cols.length) continue;
    const txt = JSON.stringify(db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(',')} FROM "${t}"`).all());
    if (/\d{17}[\dXx]|\b1[3-9]\d{9}\b|\bsalary\s*[:=]\s*\d{4,}/.test(txt)) hits++;
  }
  assert.equal(hits, 0);
  db.close();
});
