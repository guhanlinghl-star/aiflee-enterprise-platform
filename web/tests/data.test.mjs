// data.test —— 全模块数据契约 + 合成数据测试：主键、必填、范围、枚举。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDatasets } from '../lib/dataset/registry.mjs';
import { generateRows } from '../lib/dataset/synthetic.mjs';

const list = await loadDatasets();

test('all module datasets are valid', () => {
  assert.ok(list.length >= 14, 'expected >= 14 datasets, got ' + list.length);
  for (const x of list) assert.equal(x.validation.ok, true, x.file + ' ' + JSON.stringify(x.validation.errors));
});

test('synthetic data satisfies every contract', () => {
  let total = 0;
  for (const { definition: c } of list) {
    const rows = generateRows(c, 10);
    total += rows.length;
    const pk = c.primaryKey[0];
    const ids = new Set(rows.map((r) => r[pk]));
    assert.equal(ids.size, rows.length, c.dataset + ' 主键不唯一');
    for (const r of rows) {
      for (const f of c.fields) {
        if (f.nullable === false) assert.ok(r[f.name] !== undefined && r[f.name] !== null && r[f.name] !== '', c.dataset + ' 必填空：' + f.name);
      }
      for (const q of c.quality) {
        if (q.rule === 'range' && q.min !== undefined) assert.ok(Number(r[q.fields[0]]) >= q.min, c.dataset + ' 范围失败');
        if (q.rule === 'enum') assert.ok(q.values.includes(r[q.fields[0]]), c.dataset + ' 枚举失败：' + r[q.fields[0]]);
      }
    }
  }
  assert.equal(total, list.length * 10);
});

test('contract count covers all business domains', () => {
  const domains = new Set(list.map((x) => x.definition.dataset.split('.')[0]));
  for (const d of ['hr', 'finance', 'sales', 'supply', 'product', 'strategy', 'project', 'procurement', 'workflow', 'legal', 'asset', 'knowledge']) {
    assert.ok(domains.has(d), 'missing domain ' + d);
  }
});
