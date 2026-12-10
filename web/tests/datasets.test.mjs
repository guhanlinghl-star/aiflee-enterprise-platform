// datasets.test —— 数据契约：注册表全部有效；坏主键/坏类型必须失败。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDatasets, validateDataset } from '../lib/dataset/registry.mjs';

test('all registered datasets are valid', async () => {
  const list = await loadDatasets();
  assert.ok(list.length >= 5);
  for (const x of list) assert.equal(x.validation.ok, true, x.file + ' ' + JSON.stringify(x.validation.errors));
});

test('primary key not in fields is rejected', () => {
  const r = validateDataset({
    dataset: 'x.y', objectType: 'X', ownerDomain: 'x', systemOfRecord: 'x', schemaVersion: '1.0.0',
    source: { tables: ['t'] }, primaryKey: ['id'], fields: [{ name: 'other', type: 'string' }],
    quality: [], access: { roles: ['hr'] }, sla: { freshnessMinutes: 60 }
  });
  assert.equal(r.ok, false);
});

test('bad field type is rejected', () => {
  const r = validateDataset({
    dataset: 'x.y', objectType: 'X', ownerDomain: 'x', systemOfRecord: 'x', schemaVersion: '1.0.0',
    source: { tables: ['t'] }, primaryKey: ['id'], fields: [{ name: 'id', type: 'money' }],
    quality: [], access: { roles: ['hr'] }, sla: { freshnessMinutes: 60 }
  });
  assert.equal(r.ok, false);
});
