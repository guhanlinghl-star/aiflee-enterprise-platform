// platform/seed-modules —— 给 142 张模块表灌合成数据（确定性、幂等）。
// 目的：让每个模块"可查、可推进状态、可审计"，而不是空表。
import { loadCatalog, tableOf, byId } from './catalog.mjs';
import { create, transition } from './crud.mjs';

const ROLE = { finance: 'finance', supply: 'procurement', hr: 'hr', platform: 'admin', knowledge: 'hr' };
const ACTOR = { finance: 'E003', supply: 'E005', hr: 'E001', platform: 'E007', knowledge: 'E001' };
// 账务模块只允许经记账命名的内部主体创建（与 crud 的 LEDGER_ONLY 一致）
const LEDGER_ONLY = new Set(['GL-02', 'GL-03', 'GL-16', 'GL-18']);
const NAMES = ['示例一', '示例二', '示例三'];
const CODES = ['A01', 'A02', 'A03'];

function valueFor(field, i, m) {
  const f = field.toLowerCase();
  if (/^(name|title)$/.test(f)) return `${m.name}${NAMES[i]}`;
  if (/^(code)$/.test(f)) return `${m.id.replace(/[^A-Za-z0-9]/g, '')}-${CODES[i]}`;
  if (/(amount|total|price|rate|qty|quantity|hours|score|weight|balance|limit|used|cents)/.test(f)) return 1000 + i * 500;
  if (/(_at|date|period)/.test(f)) return i === 0 ? '2026-12' : `2026-0${i}-15`;
  if (/(count|headcount|seq|version|decimals|level|depth)/.test(f)) return i + 1;
  if (/(is_|has_|accepted|closed|balanced)/.test(f)) return i === 0 ? 1 : 0;
  if (/(status)/.test(f)) return m.states[0];
  if (/(employee|actor|owner|approver|applicant|requester|_by|assignee|reviewer)/.test(f)) return ACTOR[m.domain] || 'E001';
  if (/(org|cc_code)/.test(f)) return 'OU001';
  if (/(currency)/.test(f)) return 'CNY';
  if (/(supplier)/.test(f)) return 'SUP001';
  if (/(customer)/.test(f)) return '客户01';
  if (/(item)/.test(f)) return '物料-01';
  if (/(account|gl_code)/.test(f)) return '1002';
  if (/(voucher)/.test(f)) return 'V-DEMO';
  if (/(asset)/.test(f)) return 'AS0001';
  if (/(file|url|uri|path)/.test(f)) return 'oss://demo/' + m.id + '.pdf';
  if (/(sha256|hash)/.test(f)) return 'a'.repeat(16) + i;
  if (/(json|_list|_s)$/.test(f)) return '[]';
  if (/(memo|note|reason|desc|spec|text|comment)/.test(f)) return `${m.name}示例说明${i + 1}`;
  return `${m.id}-${field}-${i + 1}`;
}

/** 灌入：每个模块 3 条，并把第一条推进到下一个状态（演示状态机真的会动）。 */
export function seedModules(db, { perModule = 3, catalog = loadCatalog() } = {}) {
  let created = 0, advanced = 0, skipped = 0;
  for (const m of catalog) {
    const t = tableOf(m);
    let existing = 0;
    try { existing = db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c; } catch { skipped++; continue; }
    if (existing > 0) { skipped++; continue; }
    for (let i = 0; i < perModule; i++) {
      const data = {};
      for (const f of m.fields) if (!['id', 'status', 'created_at', 'updated_at'].includes(f)) data[f] = valueFor(f, i, m);
      try {
        const who = LEDGER_ONLY.has(m.id) ? 'system' : (ACTOR[m.domain] || 'E001');
        create(db, m.id, { data, actor: who, role: ROLE[m.domain] || 'admin' });
        created++;
      } catch (e) { /* 单模块失败不阻断全局 */ }
    }
    if (m.states.length > 1) {
      try {
        const row = db.prepare(`SELECT "id" FROM "${t}" LIMIT 1`).get();
        if (row) {
          // 账务模块的状态推进只允许"非 posted 目标"，posted 必须经审批
          const target = m.states[1];
          const safe = LEDGER_ONLY.has(m.id) && target === 'posted' ? m.states[0] : target;
          transition(db, m.id, row.id, { to: safe, actor: LEDGER_ONLY.has(m.id) ? 'system' : (ACTOR[m.domain] || 'E001'), role: ROLE[m.domain] || 'admin' });
          if (safe !== m.states[0]) advanced++;
        }
      } catch { /* 忽略 */ }
    }
  }
  return { modules: catalog.length, created, advanced, skipped };
}
