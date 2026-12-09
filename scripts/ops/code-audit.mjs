// ops/code-audit —— 代码体检：规模、重复模式、风险点、死文件、依赖方向。
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const walk = (d, out = []) => { for (const f of readdirSync(d)) { const p = join(d, f); const s = statSync(p); if (s.isDirectory()) { if (!['node_modules', '.git', 'vendor', 'data'].includes(f)) walk(p, out); } else if (/\.(mjs|js)$/.test(f)) out.push(p); } return out; };
const files = walk(resolve(ROOT, 'web')).concat(walk(resolve(ROOT, 'scripts')));
const rows = [];
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const lines = src.split('\n').length;
  const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  rows.push({
    file: relative(ROOT, f), lines,
    exports: (src.match(/export (function|const|class|async function)/g) || []).length,
    todo: (src.match(/TODO|FIXME|XXX|HACK/g) || []).length,
    tryCatch: (src.match(/catch \(/g) || []).length,
    writeHead: (src.match(/writeHead\(/g) || []).length,
    badStatus: (src.match(/writeHead\([a-z]\.code \|\|/g) || []).length,
    any: (src.match(/\bany\b/g) || []).length,
    longLines: src.split('\n').filter((l) => l.length > 160).length,
    imports: imports.length,
  });
}
const total = rows.reduce((n, r) => n + r.lines, 0);
const biggest = [...rows].sort((a, b) => b.lines - a.lines).slice(0, 12);
const dirty = rows.filter((r) => r.todo || r.longLines > 3 || r.badStatus).sort((a, b) => (b.todo + b.longLines + b.badStatus) - (a.todo + a.longLines + a.badStatus)).slice(0, 12);
const indexer = readFileSync(resolve(ROOT, 'web/serve.mjs'), 'utf8');
const routes = (indexer.match(/pathname === '/g) || []).length;
const out = {
  at: new Date().toISOString(),
  files: rows.length, lines: total,
  routesInServe: routes,
  totals: {
    todo: rows.reduce((n, r) => n + r.todo, 0),
    writeHead: rows.reduce((n, r) => n + r.writeHead, 0),
    badStatus: rows.reduce((n, r) => n + r.badStatus, 0),
    longLines: rows.reduce((n, r) => n + r.longLines, 0),
  },
  biggest, dirtiest: dirty,
};
writeFileSync(resolve(ROOT, 'backups/code-audit.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ files: out.files, lines: out.lines, routes, totals: out.totals, biggest: biggest.slice(0, 5).map((b) => [b.file, b.lines]) }, null, 1));
