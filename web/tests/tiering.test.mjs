// tiering.test —— 存储分层规则：热层要 OLTP/OLAP、温冷要分区、合规冷存要 Object Lock。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDatasets, validateDataset } from '../lib/dataset/registry.mjs';

const base = (tier, format, engine, extra = {}) => ({
  dataset: 'hr.employee', objectType: 'Employee', ownerDomain: 'hr', systemOfRecord: 'hr',
  schemaVersion: '1.0.0', source: { tables: ['t'] }, primaryKey: ['id'],
  fields: [{ name: 'id', type: 'string' }], quality: [], access: { roles: ['hr'] },
  sla: { freshnessMinutes: 60 },
  storage: {
    tier, format, engine, retentionDays: 3650, retentionYears: 20,
    partitionBy: ['month'], rebuildable: true, disposal: 'never', legalHold: true,
    archiveMedia: 'local-hdd', restoreSla: '小时级', objectLock: false, ...extra
  }
});

test('all datasets declare a valid tier', async () => {
  const list = await loadDatasets();
  for (const x of list) assert.equal(x.validation.ok, true, x.file + ' ' + JSON.stringify(x.validation.errors));
  const tiers = new Set(list.map((x) => x.definition.storage.tier));
  assert.ok(tiers.has('hot') && tiers.has('warm') && tiers.has('cold'));
});

test('hot without OLTP/OLAP engine fails', () => {
  const r = validateDataset(base('hot', 'postgres', ['spark']));
  assert.equal(r.ok, false);
});

test('warm without partition fails', () => {
  const r = validateDataset(base('warm', 'iceberg', ['starrocks'], { partitionBy: [] }));
  assert.equal(r.ok, false);
});

test('compliance cold requires object lock', () => {
  const c = base('cold', 'iceberg', ['spark'], { retentionDays: 3650 });
  c.dataset = 'legal.contract';
  assert.equal(validateDataset(c).ok, false);
  c.storage.objectLock = true;
  assert.equal(validateDataset(c).ok, true);
});

test('missing storage block fails', () => {
  const c = base('hot', 'postgres', ['postgres']);
  delete c.storage;
  assert.equal(validateDataset(c).ok, false);
});
