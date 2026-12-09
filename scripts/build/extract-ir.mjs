// build/extract-ir —— 从 142 模块目录反向抽取流程 IR（AS-IS 草稿）。
// 每个模块：对象 + 状态机 + 动作(create/transition) + 不变量(状态域) ；gate 默认 human。
import { writeFileSync, mkdirSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../../web/lib/platform/catalog.mjs';
import { coverageReport } from '../../web/lib/ontology/registry.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = resolve(ROOT, 'web/data/processes/auto');
if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const cat = loadCatalog();
const reg = coverageReport();
const levelOf = (obj, act) => reg.rows.find((r) => r.object === obj && r.action === act)?.level || 'state_snapshot';
const IR = (m) => ({
  id: `AUTO_${m.id.replace(/[^A-Za-z0-9]+/g, '_')}`,
  name: m.name,
  generated: true,
  kind: m.states.length > 1 ? 'process' : 'view',
  actors: [m.domain],
  objects: [(() => {
    // 声明全部前向转移（i→j, j>i）与终态回退（与 crud 现有规则一致），使守卫可覆盖
    const st = m.states;
    const transitions = [];
    for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) transitions.push({ from: st[i], to: st[j] });
    return { id: m.id, name: m.name, layer: 'business', states: st, fields: m.fields.slice(0, 8), transitions };
  })()],
  activities: [
    { id: 'create', object: m.id, verb: 'create', actor: m.domain, title: `新建${m.name}`, consumes: m.fields.slice(0, 3), produces: ['id'], recording: levelOf(m.id, 'create'), gate: 'human', surface: 'web', aiMay: '补字段候选与缺项提示', aiMayNot: '代签/直接生效' },
    ...(m.states.length > 1 ? [{ id: 'transition', object: m.id, verb: 'transition', actor: m.domain, title: `${m.name}状态推进`, consumes: ['status'], produces: ['status'], recording: levelOf(m.id, 'transition'), gate: 'human', surface: 'mobile', singleStep: true, aiMay: '解释可推进原因', aiMayNot: '代替人推进' }] : []),
  ],
  invariants: [{ statement: `${m.name} 状态必须在目录声明内：${m.states.join('/')}`, check: `status IN (${m.states.map((s) => `'${s}'`).join(',')})` }],
});
let n = 0;
for (const m of cat) {
  writeFileSync(resolve(OUT, `${m.id.replace(/[^A-Za-z0-9]+/g, '_')}.ir.json`), JSON.stringify(IR(m), null, 1));
  n++;
}
console.log(JSON.stringify({ modules: cat.length, irFiles: n, dir: 'web/data/processes/auto' }, null, 1));
