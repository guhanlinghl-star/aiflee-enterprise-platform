// platform/map —— 数据地图查询：字段级、可过滤、可给外部系统做接入清单。
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const MAP_PATH = resolve(HERE, '..', '..', 'data', 'data-map.json');

export function loadMap(path = MAP_PATH) { return JSON.parse(readFileSync(path, 'utf8')); }

export function query(map, { module, domain, level, dataset, onlyMapped } = {}) {
  let rows = map.rows;
  if (module) rows = rows.filter((r) => r.entity === module);
  if (domain) rows = rows.filter((r) => r.domain === domain);
  if (level) rows = rows.filter((r) => r.level === level);
  if (dataset) rows = rows.filter((r) => r.dataset === dataset);
  if (onlyMapped) rows = rows.filter((r) => r.mapped);
  return { total: rows.length, rows };
}

/** 试点路径覆盖率：只算试点范围内模块，与全平台覆盖率分开披露。 */
export function pilotCoverage(map, moduleIds) {
  const rows = map.rows.filter((r) => moduleIds.includes(r.entity));
  const mapped = rows.filter((r) => r.mapped).length;
  return { modules: moduleIds.length, fields: rows.length, mapped, coverage: rows.length ? +(mapped / rows.length).toFixed(4) : 0, modulesWithoutContract: [...new Set(rows.filter((r) => !r.mapped).map((r) => r.entity))] };
}

/** 接入清单：按来源系统聚合出"要接哪些字段、哪些是 PII"。 */
export function intakeChecklist(map) {
  const out = {};
  for (const r of map.rows) {
    if (!r.dataset) continue;
    const key = r.sourceSystem || 'unknown';
    out[key] = out[key] || { system: key, datasets: new Set(), fields: 0, pii: 0 };
    out[key].datasets.add(r.dataset);
    out[key].fields++;
    if (r.level === 'L3-PII') out[key].pii++;
  }
  return Object.values(out).map((x) => ({ ...x, datasets: [...x.datasets] }));
}
