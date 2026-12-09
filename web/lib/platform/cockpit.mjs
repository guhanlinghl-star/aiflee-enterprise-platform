// platform/cockpit —— 模块驾驶舱：每个模块一张体检卡（状态分布/今日新增/异常/最近记录/缺口）。
import { loadCatalog, tableOf } from './catalog.mjs';
import { loadMap } from './map.mjs';

const JSON_COLS = /(json|memo|note|reason|text)/i;

export function cockpit(db, { moduleId, status = null, limit = 50, catalog = loadCatalog(), map = loadMap() } = {}) {
  const m = moduleId ? catalog.find((x) => x.id === moduleId) : null;
  if (moduleId && !m) throw Object.assign(new Error('模块不存在：' + moduleId), { code: 404 });
  const out = { at: new Date().toISOString(), module: m ? { id: m.id, name: m.name, domain: m.domain, states: m.states } : null };
  if (!m) {
    // 全域总览
    const byDomain = {};
    for (const x of catalog) {
      const t = tableOf(x);
      let rows = 0, today = 0;
      try {
        rows = db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c;
        today = db.prepare(`SELECT COUNT(*) c FROM "${t}" WHERE substr(updated_at,1,10)=substr(?,1,10)`).get(out.at).c;
      } catch {}
      byDomain[x.domain] = byDomain[x.domain] || { modules: 0, rows: 0, today: 0 };
      byDomain[x.domain].modules++; byDomain[x.domain].rows += rows; byDomain[x.domain].today += today;
    }
    out.overview = byDomain;
    return out;
  }
  const t = tableOf(m);
  const total = db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c;
  const byStatus = {};
  for (const s of m.states) { try { byStatus[s] = db.prepare(`SELECT COUNT(*) c FROM "${t}" WHERE status=?`).get(s).c; } catch { byStatus[s] = 0; } }
  const today = db.prepare(`SELECT COUNT(*) c FROM "${t}" WHERE substr(updated_at,1,10)=substr(?,1,10)`).get(out.at).c;
  const week = db.prepare(`SELECT COUNT(*) c FROM "${t}" WHERE updated_at >= datetime('now','-7 day')`).get().c;
  // 异常：必填字段为空（校验前置）
  const required = m.fields.filter((f) => /^(name|title|code)$/.test(f));
  const anomalies = [];
  for (const f of required) {
    try { const n = db.prepare(`SELECT COUNT(*) c FROM "${t}" WHERE ("${f}" IS NULL OR "${f}"='')`).get().c; if (n) anomalies.push({ field: f, emptyRows: n }); } catch {}
  }
  const recent = status
    ? db.prepare(`SELECT * FROM "${t}" WHERE status=? ORDER BY updated_at DESC LIMIT ?`).all(status, limit)
    : db.prepare(`SELECT * FROM "${t}" ORDER BY updated_at DESC LIMIT 5`).all();
  const drill = status ? { status, rows: recent.length } : null;
  const dsName = map.rows.find((r) => r.entity === m.id)?.dataset || null;
  return {
    ...out,
    kpi: { total, today, week, byStatus, anomalies: anomalies.length },
    anomalies,
    recent,
    drill,
    contract: dsName,
    coverage: dsName ? 'contract+mapped' : 'no-contract',
    checks: {
      hasStates: m.states.length >= 2,
      hasData: total > 0,
      hasContract: !!dsName,
      noAnomaly: anomalies.length === 0,
    },
  };
}
