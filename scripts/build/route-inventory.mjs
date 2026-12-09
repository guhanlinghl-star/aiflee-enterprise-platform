// build/route-inventory —— 独立枚举运行时写端点（不依赖模块×4 推导），与登记表对账。
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coverageReport } from '../../web/lib/ontology/registry.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = readFileSync(resolve(ROOT, 'web/serve.mjs'), 'utf8');
// 抓取所有 pathname 判断与它们允许的方法
const eps = [];
const re = /pathname (?:===|\.startsWith\()\s*'([^']+)'([\s\S]{0,220}?)\)\s*\{/g;
let m;
while ((m = re.exec(src))) {
  const path = m[1];
  const block = m[2];
  const methods = [...block.matchAll(/req\.method === '(GET|POST|PUT|PATCH|DELETE)'/g)].map((x) => x[1]);
  for (const method of new Set(methods)) eps.push({ path, method });
}
// 模块 CRUD 走通配：POST /api/platform/m/:id（含 transition/update/delete 由 action 参数区分）
const writes = eps.filter((e) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(e.method));
const reg = coverageReport();
const out = {
  at: new Date().toISOString(),
  routesFound: eps.length,
  writeRoutes: writes.length,
  routes: eps.sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method)),
  registry: { endpoints: reg.endpoints, unregistered: reg.unregistered, irCoverage: reg.irCoverage },
  gap: '模块写操作统一走 POST /api/platform/m/:id（action 区分），非 N×4 独立路由',
};
writeFileSync(resolve(ROOT, 'backups/route-inventory.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ routesFound: out.routesFound, writeRoutes: out.writeRoutes, sample: writes.slice(0, 8) }, null, 1));
