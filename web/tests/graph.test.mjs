import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { syncGraph, graphStats, impactOfAccount, traceVoucher, privilegeReach, relatedParties, link, allowedRelations } from '../lib/graph/edge.mjs';

import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let n = 0;
function fresh() {
  const path = join(tmpdir(), `aiflee-graph-${process.pid}-${++n}.db`);
  rmSync(path, { force: true });
  const db = open(path);
  seed(db); bootstrapLedger(db); runEtl(db, { instances: [] }); runAllModules(db); syncGraph(db);
  return db;
}

test('图：边只允许本体关系，非法关系被拒', () => {
  const db=fresh();
  assert.throws(()=>link(db,{srcType:'Employee',srcId:'E1',rel:'hacks',dstType:'OrgUnit',dstId:'OU1'}), /不在本体/);
  assert.ok(allowedRelations().has('belongs_to'));
  db.close();
});

test('图：642+ 条边，关系覆盖单据链与人-组织', () => {
  const db=fresh(); const s=graphStats(db);
  assert.ok(s.edges>600);
  assert.ok(s.byRel.find(r=>r.rel==='belongs_to'));
  db.close();
});

test('图：凭证可反向追到收货-订单-申请', () => {
  const db=fresh();
  const v=db.prepare("SELECT voucher_id FROM voucher WHERE source_type='goods_receipt' LIMIT 1").get();
  assert.ok(v, '应有收货凭证');
  const t=traceVoucher(db,v.voucher_id);
  assert.equal(t.found,true);
  assert.ok(t.chain.length>=2, '至少追到上一层单据');
  assert.equal(t.chain[0].type,'goods_receipt');
  db.close();
});

test('图：科目影响分析给出报表归属与期间', () => {
  const db=fresh();
  const i=impactOfAccount(db,'1002');
  assert.equal(i.found,true);
  assert.equal(typeof i.vouchers,'number');
  db.close();
});

test('图：可达性查询返回路径', () => {
  const db=fresh();
  const ts=db.prepare('SELECT id, project_code FROM timesheet LIMIT 1').get();
  assert.ok(ts, '应有工时单');
  const r=privilegeReach(db,{actorType:'Timesheet',actorId:ts.id,targetType:'Project',targetId:ts.project_code});
  assert.equal(r.reachable,true);
  assert.ok(r.paths.length>0);
  db.close();
});

test('图：关联交易扫描跑通', () => {
  const db=fresh();
  const r=relatedParties(db);
  assert.ok(r.checked>0);
  assert.ok(Array.isArray(r.suspicious));
  db.close();
});

// ---------------- 图与账本一致性 + 字段级 ACL ----------------
import { checkGraphIntegrity } from '../lib/graph/integrity.mjs';
import { maskFields, maskRows, fieldLevels, canSee } from '../lib/platform/fieldacl.mjs';

test('图与账本：分录/员工/订单都不能漏边；悬空边为 0', () => {
  const db = fresh();
  const r = checkGraphIntegrity(db);
  const bad = r.items.filter((i) => !i.ok).map((i) => `${i.name}(edges ${i.edges}/facts ${i.facts})`);
  assert.deepEqual(bad, []);
  assert.equal(r.ok, true);
  db.close();
});

test('图与账本：注入一条悬空边，检查必须报红', () => {
  const db = fresh();
  // 已过账分录不可删（触发器拦），所以用"凭空造边"来制造悬空
  link(db, { srcType: 'VoucherLine', srcId: 'NOT-EXIST', rel: 'accounted_to', dstType: 'Account', dstId: '1002' });
  const r = checkGraphIntegrity(db);
  assert.equal(r.ok, false);
  assert.ok(r.items.find((i) => i.name.includes('悬空边') && !i.ok));
  db.close();
});

test('字段级 ACL：L3-PII 只对 HR/财务/管理员可见', () => {
  const levels = fieldLevels();
  assert.equal(canSee('manager', 'L3-PII'), false);
  assert.equal(canSee('hr', 'L3-PII'), true);
  const row = { employee_id: 'E1', name: '张三', salary: 20000, status: 'active' };
  const mgr = maskFields(row, 'manager', { levels, entity: 'HR-03' });
  assert.deepEqual(mgr.masked.sort(), ['name', 'salary']);
  const hr = maskFields(row, 'hr', { levels, entity: 'HR-03' });
  assert.deepEqual(hr.masked, []);
  assert.equal(hr.row.salary, 20000);
});

test('字段级 ACL：列表整体掩码，掩码字段名可汇总', () => {
  const levels = fieldLevels();
  const out = maskRows([{ name: 'A', salary: 1 }, { name: 'B', salary: 2 }], 'manager', { levels, entity: 'HR-03' });
  assert.ok(out.maskedFields.includes('salary'));
  assert.ok(out.rows.every((r) => r.salary === '***'));
});
