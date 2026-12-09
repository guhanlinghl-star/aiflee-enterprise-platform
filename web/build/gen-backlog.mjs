// build/gen-backlog —— 合并 Astra 209 模块 + 现有 142 目录，生成可执行 backlog（含阶段/风险级/断言）。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../lib/platform/catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PLAN = process.env.AIFLEE_PLAN || '/Users/ghl/Projects/AI工作台/90-临时工作区/enterprise-platform/research/model-evals/astra-longrange-plan.md';
const OUT = resolve(ROOT, 'web/data/backlog.jsonl');

// 从 Astra 原文解析表格行（ID | 标记 | 名称：职责 | 单据 | 断言）
const parsePlan = (text) => {
  const rows = []; const seen = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    // 兼容两种格式：Markdown 表格 `| ID | 标记 | ... |` 与代码块 `ID | 状态 | ...`
    const cells = line.split('|').map((s) => s.trim()).filter((s, i, arr) => !(i === 0 && s === '') && !(i === arr.length - 1 && s === ''));
    if (cells.length < 5) continue;
    const id = cells[0];
    if (!/^[A-Z]\d{2}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const rest = cells[2] || '';
    if (!/：/.test(rest)) continue;
    const [name, duty] = rest.split('：');
    const status = /新增/.test(cells[1]) ? 'new' : /外部件/.test(cells[1]) ? 'external' : 'existing';
    rows.push({ id, status, name: (name || '').trim(), duty: (duty || '').trim(), doc: cells[3] || '', acceptance: cells[4] || '' });
  }
  return rows;
};

// 风险分级：过账/税/合并/不变量/权限 = L3；状态机/接口 = L2；其余 = L1
const riskOf = (m) => {
  const t = (m.name + m.duty + m.acceptance);
  if (/(过账|凭证|税额|税务|合并|抵销|不变量|权限|职责分离|关账|结转|余额)/.test(t)) return 'L3';
  if (/(状态|流转|接口|集成|同步|对账|审批)/.test(t)) return 'L2';
  return 'L1';
};
// 阶段：平台层与多法人预埋 → P0.5；财务/供应链/人力核心 → P1；客户/项目/法务/协同 → P2；合并/多法人 → P3
const phaseOf = (m) => {
  if (/^(I|O)/.test(m.id)) return 'P0.5';
  if (/^(F|S|H)/.test(m.id)) return 'P1';
  if (/^(C|P|L)/.test(m.id)) return 'P2';
  return 'P3';
};

const planText = existsSync(PLAN) ? readFileSync(PLAN, 'utf8') : '';
const astra = parsePlan(planText);
const catalog = loadCatalog();
const implemented = new Set(catalog.map((m) => m.id));
const rows = [];
for (const a of astra) {
  rows.push({ ...a, phase: phaseOf(a), risk: riskOf(a), implemented: implemented.has(a.id), source: 'astra-6.2' });
}
// 现有 142 中未被 Astra 覆盖的（按名称近似匹配，未命中则单列）
const astraNames = new Set(astra.map((a) => a.name));
for (const m of catalog) {
  if (astraNames.has(m.name)) continue;
  rows.push({ id: m.id, status: 'existing', name: m.name, duty: '已建（目录中的模块）', doc: '', acceptance: '见 module-completeness 报告', phase: 'P1', risk: riskOf(m), implemented: true, source: 'catalog' });
}
const byPhase = {}; const byRisk = {};
for (const r of rows) { byPhase[r.phase] = (byPhase[r.phase] || 0) + 1; byRisk[r.risk] = (byRisk[r.risk] || 0) + 1; }
writeFileSync(OUT, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
console.log(JSON.stringify({ total: rows.length, astra: astra.length, catalogOnly: rows.length - astra.length, byPhase, byRisk, implemented: rows.filter((r) => r.implemented).length }, null, 1));
