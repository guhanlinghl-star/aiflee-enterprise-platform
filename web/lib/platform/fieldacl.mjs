// platform/fieldacl —— 字段级访问控制：按数据分级（L1/L3-PII）与角色决定可见性。
// 规则来自 data-map（每个字段的 level），角色→可见级别来自本文件；不可见字段输出掩码，不删除字段。
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAP = resolve(HERE, '..', '..', 'data', 'data-map.json');

export const ROLE_MAX_LEVEL = {
  admin: 'L3-PII', finance: 'L3-PII', hr: 'L3-PII', hrbp: 'L3-PII',
  manager: 'L1', procurement: 'L1', legal: 'L1', employee: 'L1', guest: 'L1',
};
export const LEVEL_ORDER = { L1: 1, 'L3-PII': 3 };

const NAME_PII = /(salary|bank|id_no|identity|mobile|phone|account_no|card|address|birth|tax_no)/i;

let CACHE = null;
export function fieldLevels(mapPath = MAP) {
  if (CACHE && mapPath === MAP) return CACHE;
  const map = JSON.parse(readFileSync(mapPath, 'utf8'));
  const levels = new Map();
  for (const r of map.rows || []) {
    const scoped = r.entity + '.' + r.field;
    const lvl = r.level || (NAME_PII.test(r.field) ? 'L3-PII' : 'L1');
    levels.set(scoped, lvl);
    // 兜底：同名字段取最高级别（用于无实体上下文的场景）
    const prev = levels.get(r.field);
    if (!prev || LEVEL_ORDER[lvl] > LEVEL_ORDER[prev]) levels.set(r.field, lvl);
  }
  if (mapPath === MAP) CACHE = levels;
  return levels;
}

export function canSee(role, level) {
  const max = ROLE_MAX_LEVEL[role] || 'L1';
  return LEVEL_ORDER[level] <= LEVEL_ORDER[max];
}

/** 对一行做字段级掩码：不可见→'***'；同时给出被掩码的字段名（便于审计）。 */
export function maskFields(row, role, { levels = fieldLevels(), entity } = {}) {
  const out = {}; const masked = [];
  for (const [k, v] of Object.entries(row || {})) {
    const lvl = (entity && levels.get(entity + '.' + k)) || levels.get(k) || (NAME_PII.test(k) ? 'L3-PII' : 'L1');
    if (!canSee(role, lvl) && v !== null && v !== undefined && v !== '') { out[k] = '***'; masked.push(k); }
    else out[k] = v;
  }
  return { row: out, masked };
}

export function maskRows(rows, role, { levels = fieldLevels(), entity } = {}) {
  const masked = new Set();
  const out = (rows || []).map((r) => { const m = maskFields(r, role, { levels, entity }); m.masked.forEach((f) => masked.add(f)); return m.row; });
  return { rows: out, maskedFields: [...masked] };
}
