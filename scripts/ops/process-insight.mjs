// ops/process-insight —— 流程体检：卡点（状态堆积）、停留时长、无出口状态、可合并状态。
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { loadCatalog } from '../../web/lib/platform/catalog.mjs';
import { transitionsByModule } from '../../web/lib/process/guard.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = open(resolve(ROOT, 'web/data/platform.db'));
const catalog = loadCatalog();
const declared = transitionsByModule();
const now = Date.now();
const rows = [];
const TERMINAL = new Set(['archived', 'closed', 'cancelled', 'canceled', 'deleted', 'retired', 'obsolete', 'merged', 'rejected', 'left', 'paid', 'settled', 'done', 'completed', 'filled', 'published']);

for (const m of catalog) {
  const table = `m_${m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  const counts = {};
  let oldest = null, total = 0;
  try {
    total = db.prepare(`SELECT COUNT(*) c FROM "${table}"`).get().c;
    for (const s of m.states) {
      const c = db.prepare(`SELECT COUNT(*) c FROM "${table}" WHERE status=?`).get(s).c;
      counts[s] = c;
      if (c) {
        const o = db.prepare(`SELECT MIN(updated_at) at FROM "${table}" WHERE status=?`).get(s).at;
        if (o && (!oldest || o < oldest.at)) oldest = { at: o, state: s };
      }
    }
  } catch { continue; }
  const tr = declared.get(m.id) || [];
  const reachable = new Set(tr.flatMap((t) => [t.from, t.to]));
  const deadEnds = m.states.filter((s) => !TERMINAL.has(s) && (tr.length ? !reachable.has(s) : false));
  const stuck = Object.entries(counts).filter(([s, c]) => c > 0 && !TERMINAL.has(s)).sort((a, b) => b[1] - a[1]);
  const ageDays = oldest ? +((now - Date.parse(oldest.at)) / 86400000).toFixed(1) : null;
  rows.push({
    module: m.id, name: m.name, domain: m.domain, total, states: m.states.length,
    counts, transitionsDeclared: tr.length, deadEnds,
    topStuck: stuck.slice(0, 3).map(([s, c]) => `${s}:${c}`),
    oldestState: oldest?.state || null, oldestDays: ageDays,
    bottleneckScore: +(Math.max(0, ...stuck.map(([, c]) => c)) * (ageDays || 0) / 30).toFixed(2),
  });
}
const byBottleneck = [...rows].sort((a, b) => b.bottleneckScore - a.bottleneckScore).slice(0, 15);
const noTransition = rows.filter((r) => r.transitionsDeclared === 0 && r.states > 1).map((r) => r.module);
const deadEndModules = rows.filter((r) => r.deadEnds.length).map((r) => ({ module: r.module, deadEnds: r.deadEnds }));
const out = {
  at: new Date().toISOString(),
  modules: rows.length,
  modulesWithData: rows.filter((r) => r.total > 0).length,
  noTransitionDeclared: noTransition.length,
  deadEndModules: deadEndModules.length,
  topBottleneck: byBottleneck,
  suggestions: [
    '卡点集中在第一个状态的模块：把"提交"与"初审"合并，或加超时自动升级',
    '无 IR 转移声明的模块（' + noTransition.length + ' 个）：先补线性转移，再谈守卫',
    '死胡同状态（非终态却无出口）：要么标终态，要么补出口，否则记录会永久卡住',
  ],
  noTransitionSample: noTransition.slice(0, 12),
  deadEndSample: deadEndModules.slice(0, 8),
  rows,
};
writeFileSync(resolve(ROOT, 'backups/process-insight.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ modules: out.modules, withData: out.modulesWithData, noTransition: out.noTransitionDeclared, deadEnd: out.deadEndModules, top: byBottleneck.slice(0, 6).map((r) => [r.module, r.bottleneckScore, r.topStuck]) }, null, 1));
db.close();
