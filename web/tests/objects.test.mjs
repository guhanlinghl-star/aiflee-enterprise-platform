// objects.test —— 对象注册表：定义有效、重复字段/非法类型必须失败。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadObjects, validateObject } from '../lib/object/registry.mjs';

test('all registered objects are valid', async () => {
  const list = await loadObjects();
  assert.ok(list.length >= 3);
  for (const x of list) assert.equal(x.validation.ok, true, x.file + ' ' + JSON.stringify(x.validation.errors));
});

test('duplicate field is rejected', () => {
  const r = validateObject({
    objectType: 'X', name: 'X', ownerDomain: 'x', systemOfRecord: 'x', schemaVersion: '1.0.0',
    lifecycle: ['a'], fields: [{ name: 'id', type: 'string' }, { name: 'id', type: 'string' }],
    relations: [], access: { read: [], write: [] }
  });
  assert.equal(r.ok, false);
});

test('bad field type is rejected', () => {
  const r = validateObject({
    objectType: 'X', name: 'X', ownerDomain: 'x', systemOfRecord: 'x', schemaVersion: '1.0.0',
    lifecycle: ['a'], fields: [{ name: 'id', type: 'money' }],
    relations: [], access: { read: [], write: [] }
  });
  assert.equal(r.ok, false);
});
