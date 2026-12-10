import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { buildLog, discover, conformance } from '../lib/process/discover.mjs';
import { appendAudit } from '../lib/platform/audit.mjs';

test('发现：从审计链得到节点/边/变体，计数自洽', () => {
  const db = open(':memory:');
  for (const [i, action] of ['create', 'submit', 'approve', 'post'].entries()) {
    appendAudit(db, { actor: 'E1', action, objectType: 'X', objectId: 'CASE-1', payload: { i } });
  }
  const log = buildLog(db);
  assert.equal(log.length, 1);
  assert.equal(log[0].events.length, 4);
  const d = discover(log);
  assert.equal(d.summary.cases, 1);
  assert.equal(d.summary.events, 4);
  assert.equal(d.summary.activities, 4);
  assert.equal(d.edges.length, 3);
  assert.deepEqual(d.edges.map((e) => e.count), [1, 1, 1]);
  db.close();
});

test('发现：多案例合并计数，变体可排序', () => {
  const db = open(':memory:');
  for (const c of ['A', 'B']) for (const a of ['s1', 's2']) appendAudit(db, { actor: 'E', action: a, objectType: 'Y', objectId: c, payload: {} });
  appendAudit(db, { actor: 'E', action: 's1', objectType: 'Y', objectId: 'C', payload: {} });
  const d = discover(buildLog(db));
  assert.equal(d.summary.cases, 3);
  assert.equal(d.summary.events, 5);
  assert.equal(d.topVariants[0].count, 2);
  db.close();
});

test('合规性：符合期望序列 fitness=1；偏差可检出', () => {
  const db = open(':memory:');
  for (const a of ['expense.submit', 'expense.approve', 'expense.post']) appendAudit(db, { actor: 'E', action: a, objectType: 'EXP', objectId: 'OK', payload: {} });
  for (const a of ['expense.submit', 'expense.post']) appendAudit(db, { actor: 'E', action: a, objectType: 'EXP', objectId: 'BAD', payload: {} });
  const log = buildLog(db);
  const conf = conformance(log, ['expense.submit', 'expense.approve', 'expense.post']);
  assert.equal(conf.cases, 2);
  assert.equal(conf.conforming, 1);
  assert.equal(conf.deviating, 1);
  assert.equal(conf.fitness, 0.5);
  assert.equal(conf.deviations[0].caseId, 'EXP:BAD');
  db.close();
});
