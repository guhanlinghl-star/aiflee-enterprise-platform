// build/gen-contracts —— 从 142 模块目录生成数据契约（字段/类型/保留/敏感/质量），与现有 17 份并存。
// 目的：把"无契约 125 个"补齐到 142，让每个模块都有准入闸门。
import { writeFileSync, readdirSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../lib/platform/catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DS = resolve(ROOT, 'web/data/datasets');
mkdirSync(DS, { recursive: true });
const catalog = loadCatalog();
const mapFile = resolve(ROOT, 'web/data/module-dataset-map.json');
const moduleMap = existsSync(mapFile) ? (JSON.parse(readFileSync(mapFile, 'utf8')).map || {}) : {};
const mapped = new Set(Object.keys(moduleMap));
const existing = new Set(readdirSync(DS).filter((f) => f.endsWith('.json')));
const SYS = { finance: 'platform', supply: 'platform', hr: 'platform', platform: 'platform', knowledge: 'platform' };
const TYPE = (f) => {
  const s = f.toLowerCase();
  if (/(amount|total|price|rate|qty|quantity|hours|score|weight|balance|limit|used|cents)/.test(s)) return 'number';
  if (/(_at|date|period|time|day|year|month|due)/.test(s)) return 'date';
  if (/(count|headcount|seq|version|decimals|level|depth)/.test(s)) return 'integer';
  if (/(is_|has_|accepted|closed|balanced)/.test(s)) return 'boolean';
  return 'string';
};
const PII = /(salary|bank|id_no|identity|mobile|phone|account_no|card|address|birth|tax_no)/i;
let created = 0, skipped = 0, fields = 0;
for (const m of catalog) {
  if (mapped.has(m.id)) { skipped++; continue; }
  const name = m.domain + '.' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '.json';
  if (existing.has(name)) { skipped++; continue; }
  const isView = /(总账|明细账|余额|账龄|试算|报表|视图|分块|向量|评测|血缘|地图)/.test(m.name);
  const doc = {
    // 契约命名必须是 domain.name 且小写点分；用域 + 模块小写
    dataset: (m.domain.replace(/_/g, '') + '.' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')),
    objectType: m.id,
    ownerDomain: m.domain,
    systemOfRecord: SYS[m.domain] || 'platform',
    grain: isView ? 'derived row per report line' : 'one row per record',
    primaryKey: ['id'],
    schemaVersion: '1.0.0',
    access: { roles: m.domain === 'finance' ? ['finance', 'admin', 'auditor'] : m.domain === 'hr' ? ['hr', 'admin', 'auditor'] : ['admin', 'auditor'] },
    sla: { freshnessMinutes: 60, qualityRules: [] },
    source: { system: SYS[m.domain] || 'platform', tables: ['m_' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')], mode: 'api' },
    fields: [{ name: 'id', type: 'string', nullable: false, pii: 'none' }, ...m.fields.filter((f) => f !== 'id').map((f) => ({
      name: f,
      type: TYPE(f),
      nullable: !/^(name|title|code)$/.test(f),
      pii: PII.test(f) ? 'sensitive' : 'none',
    }))],
    quality: [],
    lineage: { upstream: [], downstream: [] },
    storage: {
      tier: isView ? 'warm' : 'hot',
      retentionDays: 7300, retentionYears: 20,
      partitionBy: ['id'], format: isView ? 'parquet' : 'iceberg',
      engine: isView ? ['trino'] : ['postgres'], objectLock: false, rebuildable: !!isView,
      disposal: 'never', legalHold: true, archiveMedia: isView ? 'object' : 'ssd', restoreSla: '4h',
    },
  };
  // hot 层要求 postgres/starrocks；warm 层要求 iceberg/paimon/parquet —— 已满足
  writeFileSync(resolve(DS, name), JSON.stringify(doc, null, 2));
  created++; fields += doc.fields.length;
}
console.log(JSON.stringify({ modules: catalog.length, created, skipped, fields }, null, 1));
