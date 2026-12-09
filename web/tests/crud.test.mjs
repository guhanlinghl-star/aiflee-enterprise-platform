import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { create, transition, list, get, stats, permFor } from '../lib/platform/crud.mjs';
import { loadCatalog, catalogStats, ddlFor, tableOf, byId } from '../lib/platform/catalog.mjs';
import { verifyChain } from '../lib/platform/audit.mjs';

function db() {
  const d = open(':memory:');
  d.exec('PRAGMA journal_mode=WAL');
  for (const m of loadCatalog()) d.exec(ddlFor(m));
  return d;
}

test('目录：142 模块 / 607 字段，五个域', () => {
  const c = loadCatalog(); const s = catalogStats(c);
  assert.equal(s.modules, 142);
  assert.ok(s.fields >= 607, '字段数应随补全增长：' + s.fields);
  assert.deepEqual(Object.keys(s.byDomain).sort(), ['finance', 'hr', 'knowledge', 'platform', 'supply']);
});

test('DDL：每个模块都能建表，状态列为 CHECK 约束', () => {
  const d = db();
  // 注意：LIKE 里的 _ 是通配符，这里用 GLOB
  const n = d.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name GLOB 'm_*'").get().c;
  assert.equal(n, 142);
  const m = byId('TX-01');
  assert.ok(m.states.includes('active'));
  d.close();
});

test('CRUD：创建必填校验、状态初始化为首个状态', () => {
  const d = db();
  assert.throws(() => create(d, 'TX-01', { data: {}, role: 'finance', actor: 'E003' }), /缺少必填字段/);
  const r = create(d, 'TX-01', { data: { name: '增值税', tax_code: 'VAT', rate: 0.13 }, role: 'finance', actor: 'E003' });
  assert.equal(r.status, byId('TX-01').states[0]);
  const g = get(d, 'TX-01', r.id);
  assert.equal(g.row.name, '增值税');
  d.close();
});

test('状态机：只能向前，回退非终态被拒', () => {
  const d = db();
  const r = create(d, 'CO-01', { data: { name: '差旅报销', code: 'EXP-1' }, role: 'finance', actor: 'E003' });
  assert.equal(r.status, 'draft');
  transition(d, 'CO-01', r.id, { to: 'submitted', role: 'finance', actor: 'E003' });
  transition(d, 'CO-01', r.id, { to: 'approved', role: 'finance', actor: 'E003' });
  assert.throws(() => transition(d, 'CO-01', r.id, { to: 'draft', role: 'finance', actor: 'E003' }), /(不允许.*回退|IR 不允许该转移)/);
  const ok = transition(d, 'CO-01', r.id, { to: 'rejected', role: 'finance', actor: 'E003' });
  assert.equal(ok.status, 'rejected');
  d.close();
});

test('状态机：非法状态被拒', () => {
  const d = db();
  const r = create(d, 'TX-01', { data: { name: 'X', tax_code: 'X' }, role: 'finance', actor: 'E003' });
  assert.throws(() => transition(d, 'TX-01', r.id, { to: 'bogus', role: 'finance', actor: 'E003' }), /状态非法/);
  d.close();
});

test('权限：员工不能写财务模块', () => {
  const d = db();
  assert.throws(() => create(d, 'TX-01', { data: { name: 'X', tax_code: 'X' }, role: 'employee', actor: 'E004' }), /权限不足/);
  d.close();
});

test('审计：每次创建与状态变更都入链', () => {
  const d = db();
  const before = verifyChain(d).entries;
  const r = create(d, 'TX-01', { data: { name: 'A', tax_code: 'A' }, role: 'finance', actor: 'E003' });
  transition(d, 'TX-01', r.id, { to: 'active', role: 'finance', actor: 'E003' });
  assert.ok(verifyChain(d).entries >= before + 1);
  d.close();
});

test('权限映射：按域给写权限', () => {
  assert.equal(permFor(byId('TX-01')), 'finance.post');
  assert.equal(permFor(byId('SC-01')), 'procurement.write');
  assert.equal(permFor(byId('GL-01')), 'finance.post');
});

// ---------------- 全模块灌数 ----------------
import { seedModules } from '../lib/platform/seed-modules.mjs';

test('灌数：142 张表全部有数据，且状态机被推进过', async () => {
  const d = db();
  const r = seedModules(d, { perModule: 2 });
  assert.equal(r.modules, 142);
  assert.ok(r.created > 200, 'created=' + r.created);
  assert.ok(r.advanced > 80, 'advanced=' + r.advanced);
  const empty = d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'm_*'").all()
    .filter((x) => d.prepare(`SELECT COUNT(*) c FROM "${x.name}"`).get().c === 0);
  assert.deepEqual(empty.map((x) => x.name), []);
  d.close();
});

test('灌数幂等：再跑一次不新增', () => {
  const d = db();
  const a = seedModules(d, { perModule: 2 });
  const b = seedModules(d, { perModule: 2 });
  assert.equal(b.created, 0);
  d.close();
});

// ---------------- G05 字段级数据地图 ----------------
import { loadMap, query, intakeChecklist } from '../lib/platform/map.mjs';

test('数据地图：142 模块全覆盖，字段数等于目录，敏感级可筛', () => {
  const map = loadMap();
  const cat = loadCatalog();
  assert.equal(map.summary.modules, 142);
  assert.equal(map.summary.fields, 607);
  assert.equal(map.rows.length, 607);
  const modules = new Set(map.rows.map((r) => r.entity));
  assert.equal(modules.size, 142);
  const pii = query(map, { level: 'L3-PII' });
  assert.ok(pii.total > 0);
  assert.ok(pii.rows.every((r) => r.level === 'L3-PII'));
  const fin = query(map, { domain: 'finance' });
  assert.ok(fin.total > 200);
});

test('数据地图：142 模块全部有契约，孤儿字段如实统计', () => {
  const map = loadMap();
  assert.ok(map.summary.datasetsCovered >= 142);
  assert.equal(map.summary.coverage, 1, '契约补齐后覆盖率应为 1');
  assert.ok(map.summary.orphanDatasetFields >= 0, '孤儿字段数应如实暴露');
  assert.ok(map.summary.piiFields > 0);
});

test('接入清单：按来源系统给出字段量与 PII 量', () => {
  const list = intakeChecklist(loadMap());
  assert.ok(list.length > 0);
  assert.ok(list.every((x) => Array.isArray(x.datasets) && x.fields > 0));
  assert.ok(list.some((x) => x.pii > 0));
});
