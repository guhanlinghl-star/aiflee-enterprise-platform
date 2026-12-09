// dataset/registry —— 数据契约注册表：来源、主键、字段、质量、SLA、访问、血缘。
import { readFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'datasets');
const NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const TYPES = ['string', 'number', 'integer', 'boolean', 'date', 'datetime', 'object', 'array'];
const RULES = ['unique', 'not_null', 'range', 'enum', 'regex'];
const TIERS = ['hot', 'warm', 'cold'];
const FORMATS = ['iceberg', 'paimon', 'parquet', 'postgres'];
const ENGINES = ['postgres', 'starrocks', 'spark', 'flink', 'trino'];
const COMPLIANCE = ['legal.', 'finance.', 'audit.'];

export function validateDataset(c, file = '') {
  const errors = [];
  const e = (m) => errors.push((file ? file + ': ' : '') + m);
  if (!NAME.test(c.dataset || '')) e('dataset 必须是 domain.name');
  if (!c.objectType) e('objectType 必填');
  if (!c.ownerDomain) e('ownerDomain 必填');
  if (!c.systemOfRecord) e('systemOfRecord 必填');
  if (!/^\d+\.\d+\.\d+$/.test(c.schemaVersion || '')) e('schemaVersion 必须 semver');
  if (!c.source || !Array.isArray(c.source.tables) || !c.source.tables.length) e('source.tables 必填');
  if (!Array.isArray(c.primaryKey) || !c.primaryKey.length) e('primaryKey 必填');
  const fields = new Set((c.fields || []).map((f) => f.name));
  for (const f of c.fields || []) {
    if (!f.name) e('字段名为空');
    if (!TYPES.includes(f.type)) e('字段类型非法：' + f.name);
  }
  for (const k of c.primaryKey || []) if (!fields.has(k)) e('主键不在字段中：' + k);
  for (const q of c.quality || []) {
    if (!RULES.includes(q.rule)) e('质量规则非法：' + q.rule);
    for (const f of q.fields || []) if (!fields.has(f)) e('质量字段不存在：' + f);
  }
  if (!c.access || !Array.isArray(c.access.roles) || !c.access.roles.length) e('access.roles 必填');
  if (!c.sla || !Number.isFinite(c.sla.freshnessMinutes)) e('sla.freshnessMinutes 必填');
  // 存储分层：契约必须写清热/温/冷、保留期、分区、格式、引擎、合规锁
  const s = c.storage;
  if (!s) {
    e('storage 块必填');
  } else {
    if (!TIERS.includes(s.tier)) e('storage.tier 必须是 hot/warm/cold');
    if (!(s.retentionDays > 0)) e('storage.retentionDays 必须 > 0');
    if (!FORMATS.includes(s.format)) e('storage.format 非法：' + s.format);
    if (!Array.isArray(s.engine) || !s.engine.length) e('storage.engine 至少一个');
    else for (const x of s.engine) if (!ENGINES.includes(x)) e('storage.engine 未登记：' + x);
    if (s.tier === 'hot' && !(s.engine || []).some((x) => x === 'postgres' || x === 'starrocks')) e('hot 层必须有 postgres 或 starrocks');
    if ((s.tier === 'warm' || s.tier === 'cold')) {
      if (!Array.isArray(s.partitionBy) || !s.partitionBy.length) e(s.tier + ' 层必须声明 partitionBy');
      if (!['iceberg', 'paimon', 'parquet'].includes(s.format)) e(s.tier + ' 层格式必须是 iceberg/paimon/parquet');
    }
    const compliance = COMPLIANCE.some((p) => (c.dataset || '').startsWith(p));
    if (compliance && s.tier === 'cold' && s.objectLock !== true) e('合规数据集进冷层必须 objectLock=true');
    if (compliance && !(s.retentionDays >= 2555)) e('合规数据集 retentionDays 必须 >= 2555（7 年）');
    if ((s.format === 'iceberg' || s.format === 'paimon') && s.rebuildable === undefined) e('storage.rebuildable 必填');
    // 20 年保留：企业数据不得删除
    if (!(s.retentionYears >= 20)) e('storage.retentionYears 必须 >= 20（当前 ' + s.retentionYears + '）');
    if (!['never', 'approval'].includes(s.disposal)) e('storage.disposal 必须是 never 或 approval');
    if (s.legalHold !== true) e('storage.legalHold 必须为 true');
    if (s.tier === 'cold' || s.tier === 'frozen') {
      if (!['local-hdd', 'offline-hdd', 'tape', 'object-archive'].includes(s.archiveMedia)) e(s.tier + ' 层必须声明 archiveMedia');
      if (!s.restoreSla) e(s.tier + ' 层必须声明 restoreSla');
    }
  }
  return { ok: errors.length === 0, errors };
}

export async function loadDatasets() {
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    const def = JSON.parse(await readFile(join(DIR, f), 'utf8'));
    out.push({ file: f, definition: def, validation: validateDataset(def, f) });
  }
  return out;
}
