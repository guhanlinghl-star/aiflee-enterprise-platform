// build/gen-data-map —— 生成字段级数据地图：模块字段 ↔ 契约字段 ↔ 来源系统 ↔ 敏感级 ↔ 保留期。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../lib/platform/catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DS = resolve(ROOT, 'web/data/datasets');

const PII_FIELD = /(salary|bank|id_no|identity|mobile|phone|account_no|card|contact|birth|address|tax_no|passport)/i;
const catalog = loadCatalog();
const datasets = readdirSync(DS).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(DS, f), 'utf8')));

// 契约索引：objectType → dataset
const byDataset = new Map(datasets.map((d) => [d.dataset, d]));
const moduleMap = JSON.parse(readFileSync(resolve(ROOT, 'web/data/module-dataset-map.json'), 'utf8')).map;
const rows = [];
const orphanDatasetFields = [];
const matchedDatasets = new Set();

for (const m of catalog) {
  const convention = m.domain + '.' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const ds = byDataset.get(moduleMap[m.id]) || byDataset.get(convention) || null;
  if (ds) matchedDatasets.add(ds.dataset);
  for (const f of m.fields) {
    const dsField = ds?.fields?.find((x) => x.name === f) || null;
    rows.push({
      entity: m.id, entityName: m.name, domain: m.domain, field: f,
      dataset: ds?.dataset || null,
      sourceSystem: ds?.source?.system || (ds?.storage ? 'platform' : null),
      ofRecord: ds?.source?.system || (ds ? 'platform' : 'platform'),
      // 契约的 pii 是枚举（none/name/phone/...），"none" 也是 truthy——必须按值判，不能按真值判
      level: (dsField && dsField.pii && dsField.pii !== 'none') ? 'L3-PII' : (PII_FIELD.test(f) ? 'L3-PII' : 'L1'),
      retentionYears: ds?.storage?.retentionYears ?? null,
      classification: dsField?.classification || null,
      mapped: !!ds
    });
  }
}
for (const d of datasets) {
  for (const f of d.fields || []) {
    if (!rows.some((r) => r.dataset === d.dataset && r.field === f.name)) {
      orphanDatasetFields.push({ dataset: d.dataset, field: f.name, pii: !!f.pii });
    }
  }
}

const byLevel = rows.reduce((a, r) => (a[r.level] = (a[r.level] || 0) + 1, a), {});
const byDomain = rows.reduce((a, r) => (a[r.domain] = (a[r.domain] || 0) + 1, a), {});
const out = {
  schema: 'wb.data-map.v1',
  version: '2026-12-05',
  generatedAt: new Date().toISOString(),
  summary: {
    modules: catalog.length, fields: rows.length, datasets: datasets.length,
    mappedFields: rows.filter((r) => r.mapped).length,
    unmappedFields: rows.filter((r) => !r.mapped).length,
    coverage: +(rows.filter((r) => r.mapped).length / rows.length).toFixed(4),
    piiFields: rows.filter((r) => r.level === 'L3-PII').length,
    byLevel, byDomain,
    datasetsCovered: matchedDatasets.size,
    orphanDatasetFields: orphanDatasetFields.length
  },
  rows, orphanDatasetFields
};
writeFileSync(resolve(ROOT, 'web/data/data-map.json'), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out.summary, null, 1));
