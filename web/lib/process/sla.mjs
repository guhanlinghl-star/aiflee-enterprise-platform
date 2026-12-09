// process/sla —— 流程时效与升级：按状态停留时长计算是否逾期，逾期项优先进入待办。
import { loadCatalog } from '../platform/catalog.mjs';

const DEFAULT_SLA_DAYS = { draft: 2, submitted: 1, pending: 1, manager_approved: 1, approved: 3, queued: 1, open: 3 };

export function slaDays(state, rules = DEFAULT_SLA_DAYS) {
  return rules[state] ?? null;
}

/** 扫描某模块中逾期记录（只在非终态统计）。 */
export function overdue(db, { moduleId, states = null, rules = DEFAULT_SLA_DAYS, now = Date.now() }) {
  const m = loadCatalog().find((x) => x.id === moduleId);
  if (!m) return [];
  const list = states || m.states;
  const table = `m_${m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  const out = [];
  for (const s of list) {
    const days = slaDays(s, rules);
    if (days == null) continue;
    let rows = [];
    try { rows = db.prepare(`SELECT * FROM "${table}" WHERE status=?`).all(s); } catch { continue; }
    for (const r of rows) {
      const at = r.updated_at || r.created_at;
      if (!at) continue;
      const age = (now - Date.parse(at)) / 86400000;
      if (age > days) out.push({ module: m.id, key: r.id || r.employee_id, state: s, ageDays: +age.toFixed(1), slaDays: days, overdueBy: +(age - days).toFixed(1) });
    }
  }
  return out.sort((a, b) => b.overdueBy - a.overdueBy);
}

/** 全平台逾期汇总（按模块）。 */
export function overdueSummary(db) {
  const cat = loadCatalog();
  const rows = [];
  for (const m of cat) {
    if (m.states.length < 2) continue;
    const o = overdue(db, { moduleId: m.id });
    if (o.length) rows.push({ module: m.id, name: m.name, count: o.length, worstDays: o[0].overdueBy });
  }
  return rows.sort((a, b) => b.worstDays - a.worstDays);
}
