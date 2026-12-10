// router —— 查询理解与检索路由：结构化/语义/图通道分流，小库不做 ANN。
import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, shouldUseANN, expandContext } from '../lib/knowledge/router.mjs';
import { DatabaseSync } from 'node:sqlite';

test('分类：编号/日期走结构化，关系型问题开图通道', () => {
  assert.equal(classify('HT-2026-0012').kind, 'structured');
  assert.deepEqual(classify('HT-2026-0012').ids, ['HT-2026-0012']);
  assert.equal(classify('2026-11-05 的费用').kind, 'structured');
  assert.equal(classify('报销 审批 流程').kind, 'semantic');
  assert.equal(classify('张三负责哪些项目').needsGraph, true);
  assert.equal(classify('报销流程').needsGraph, false);
});

test('小库策略：按乘加总量判断——256 维小库精确扫，1024 维或大库用 ANN', () => {
  assert.equal(shouldUseANN(2410, 256), false, '2,410×256≈61.7 万，全扫更划算');
  assert.equal(shouldUseANN(2410, 1024), true, '2,410×1024≈247 万，用 ANN');
  assert.equal(shouldUseANN(100000, 8), false);
  assert.equal(shouldUseANN(100000, 256), true);
});

test('上下文回填：补相邻块，且越权块被剔除', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE doc_chunk (chunk_id TEXT PRIMARY KEY, document_id TEXT, seq INTEGER, text TEXT, acl TEXT, heading TEXT)');
  const ins = db.prepare('INSERT INTO doc_chunk VALUES (?,?,?,?,?,?)');
  ins.run('C1', 'D1', 0, '第一节', 'employee,*', 'H');
  ins.run('C2', 'D1', 1, '第二节 命中', 'employee,*', 'H');
  ins.run('C3', 'D1', 2, '第三节 机密', 'finance', 'H');
  const out = expandContext(db, [{ chunk_id: 'C2', document_id: 'D1', seq: 1, text: '命中', acl: 'employee,*' }], { role: 'employee' });
  assert.ok(out.some((x) => x.chunk_id === 'C2'));
  assert.ok(out.some((x) => x.chunk_id === 'C1'));
  assert.ok(!out.some((x) => x.chunk_id === 'C3'), 'finance 块不应回填给 employee');
});
