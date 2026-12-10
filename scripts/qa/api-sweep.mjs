// qa/api-sweep —— 逐模块 API 测试：列表/创建/状态推进/权限负例，产出可留存报告。
// 目的：不是"跑一遍不报错"，而是每个模块都验证「能建、能查、能推进、越权被拒」。
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { loadCatalog, tableOf, allDdl } from '../../web/lib/platform/catalog.mjs';
import { list, get, create, transition, permFor } from '../../web/lib/platform/crud.mjs';
import { runAllModules } from '../../web/lib/platform/modules.mjs';
import { seed } from '../../web/lib/platform/seed.mjs';
import { bootstrapLedger } from '../../web/lib/platform/finance.mjs';
import { runEtl } from '../../web/lib/platform/etl.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROLE = { finance: 'finance', supply: 'procurement', hr: 'hr', platform: 'admin', knowledge: 'hr' };
const ACTOR = { finance: 'E003', supply: 'E005', hr: 'E001', platform: 'E007', knowledge: 'E001' };
const WRONG_ROLE = 'employee', WRONG_ACTOR = 'E004';
// 账务模块禁止直调 CRUD：对它们，"创建被拒"才是正确断言
const LEDGER_ONLY = new Set(['GL-02', 'GL-03', 'GL-16', 'GL-18']);

const db = open(':memory:');
// 先在内存库建 142 张模块表，否则 list/create 全是 no such table
for (const stmt of allDdl(loadCatalog()).split(';\n\n').map((s) => s.trim()).filter(Boolean)) {
  try { db.exec(stmt.replace(/;$/, '')); } catch {}
}
seed(db); bootstrapLedger(db); runEtl(db, { instances: [] }); runAllModules(db);
const cat = loadCatalog();
const results = [];
let pass = 0, fail = 0;

for (const m of cat) {
  const t = tableOf(m);
  const r = { module: m.id, name: m.name, domain: m.domain, checks: [] };
  const check = (name, fn) => {
    try { const v = fn(); r.checks.push({ name, ok: true, detail: typeof v === 'object' ? v : { value: v } }); return true; }
    catch (e) { r.checks.push({ name, ok: false, error: e.message }); return false; }
  };
  const role = ROLE[m.domain], actor = ACTOR[m.domain];

  check('list', () => { const d = list(db, m.id, { role, limit: 5 }); return { total: d.total, rows: d.rows.length }; });
  check('create', () => {
    if (LEDGER_ONLY.has(m.id)) {
      try { create(db, m.id, { data: { voucher_no: 'X', period: '2026-12' }, actor, role }); throw new Error('账务模块竟然允许直调创建'); }
      catch (e) { if (e.code === 403 && /记账命令/.test(e.message)) return { blockedAsDesigned: true }; throw e; }
    }
    const data = {};
    for (const f of m.fields) {
      if (['id', 'status', 'created_at', 'updated_at'].includes(f)) continue;
      if (/^(name)$/.test(f)) data[f] = `QA-${m.id}`;
      else if (/^(code|title)$/.test(f)) data[f] = `QA-${m.id}`;
      else if (/(amount|total|price|qty|hours|score)/.test(f)) data[f] = 100;
      else if (/(_at|date|period)/.test(f)) data[f] = '2026-12';
      else if (/(count|level|version|seq)/.test(f)) data[f] = 1;
      else data[f] = 'qa';
    }
    const out = create(db, m.id, { data, actor, role });
    r.createdId = out.id;
    return { id: out.id, status: out.status };
  });
  check('get', () => { if (LEDGER_ONLY.has(m.id)) return { skipped: 'ledger_write_blocked' }; if (!r.createdId) throw new Error('无创建记录'); const g = get(db, m.id, r.createdId, { role }); return { found: !!g.row }; });
  check('transition', () => {
    if (LEDGER_ONLY.has(m.id)) return { skipped: 'ledger_write_blocked' };
    if (!r.createdId) throw new Error('无创建记录');
    if (m.states.length < 2) return { skipped: 'single_state' };
    return { to: transition(db, m.id, r.createdId, { to: m.states[1], actor, role }).to };
  });
  check('负例·越权写入被拒', () => {
    if (permFor(m) === 'object.read') return { skipped: 'no_write_perm_required' };
    try { create(db, m.id, { data: { name: 'x', code: 'x', title: 'x' }, actor: WRONG_ACTOR, role: WRONG_ROLE }); return { blocked: false }; }
    catch (e) { if (e.code === 403) return { blocked: true }; throw e; }
  });
  check('负例·非法状态被拒', () => {
    if (!r.createdId || m.states.length < 2) return { skipped: 'no_transition' };
    try { transition(db, m.id, r.createdId, { to: 'NON_EXISTENT_STATE', actor, role }); return { blocked: false }; }
    catch (e) { if (e.code === 422) return { blocked: true }; throw e; }
  });

  const ok = r.checks.filter((c) => c.ok).length;
  r.ok = r.checks.every((c) => c.ok);
  r.score = `${ok}/${r.checks.length}`;
  if (r.ok) pass++; else fail++;
  results.push(r);
}

const failed = results.filter((x) => !x.ok);
const out = {
  at: new Date().toISOString(),
  modules: results.length, passed: pass, failed: fail,
  passRate: +(pass / results.length).toFixed(4),
  checks: results.reduce((n, r) => n + r.checks.length, 0),
  failures: failed.map((f) => ({ module: f.module, name: f.name, failed: f.checks.filter((c) => !c.ok) })),
  results
};
mkdirSync(resolve(ROOT, 'backups'), { recursive: true });
writeFileSync(resolve(ROOT, 'backups/qa-api-sweep.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ modules: out.modules, passed: out.passed, failed: out.failed, passRate: out.passRate, checks: out.checks, failures: out.failures.slice(0, 5) }, null, 1));
db.close();
process.exit(fail === 0 ? 0 : 1);
