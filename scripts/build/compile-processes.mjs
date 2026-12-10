// build/compile-processes —— 把 IR 编译成产物并与现有系统对账（缺对象/未登记动作/未落实动作）。
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, diffAgainst, validateIR } from '../../web/lib/process/ir.mjs';
import { coverageReport, REALIZED } from '../../web/lib/ontology/registry.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = resolve(ROOT, 'web/data/processes');
const OUT = resolve(DIR, 'compiled.json');
const files = [
  ...readdirSync(DIR).filter((f) => f.endsWith('.ir.json')).map((f) => ({ dir: DIR, f })),
  ...(existsSync(resolve(DIR, 'auto')) ? readdirSync(resolve(DIR, 'auto')).filter((f) => f.endsWith('.ir.json')).map((f) => ({ dir: resolve(DIR, 'auto'), f })) : []),
];
const reg = coverageReport();
const results = [];
for (const { dir, f } of files) {
  const ir = JSON.parse(readFileSync(resolve(dir, f), 'utf8'));
  const v = validateIR(ir);
  const compiled = v.ok ? compile(ir) : null;
  const diff = compiled ? diffAgainst(compiled, { registryRows: reg.rows, realized: REALIZED }) : null;
  results.push({
    file: basename(f), irId: ir.id, valid: v.ok, problems: v.problems, summary: compiled?.summary || null, diff,
    registryAdditions: compiled?.registryAdditions || [], generated: !!ir.generated, modules: ir.objects.map((o) => o.id),
    // 供运行期生成任务卡用：对象/动作/状态机
    objects: compiled?.objects || [], actions: compiled?.actions || [], stateMachines: compiled?.stateMachines || [], invariants: compiled?.invariants || [],
  });
}
mkdirSync(DIR, { recursive: true });
writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), processes: results }, null, 1));
// 产出一份可审阅的登记增量清单
writeFileSync(resolve(DIR, 'registry-additions.json'), JSON.stringify(results.flatMap((r) => r.registryAdditions || []), null, 1));
const auto = results.filter((r) => r.generated).length;
const manual = results.length - auto;
const covered = new Set(results.flatMap((r) => r.modules || []));
console.log(JSON.stringify({ processes: results.length, manual, auto, valid: results.filter((r) => r.valid).length, modulesCovered: covered.size, unregistered: results.reduce((n, r) => n + (r.diff?.actionsUnregistered?.length || 0), 0) }, null, 1));
