// ops/ai-native-audit —— AI 原生度审计：每个动作是否声明了 AI 能做什么/不能做什么、闸门类型。
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const compiled = JSON.parse(readFileSync(resolve(ROOT, 'web/data/processes/compiled.json'), 'utf8'));
const rows = [];
for (const p of compiled.processes) {
  for (const a of p.actions || []) {
    rows.push({
      process: p.irId, generated: !!p.generated, action: a.action,
      gate: a.gate || null, aiMay: a.aiMay || null, aiMayNot: a.aiMayNot || null,
    });
  }
}
const total = rows.length;
const gateDeclared = rows.filter((r) => r.gate).length;
const manual = rows.filter((r) => !r.generated);
const manualAi = manual.filter((r) => r.aiMay || r.aiMayNot).length;
const autoNoAi = rows.filter((r) => r.generated && !r.aiMay).length;
const out = {
  at: new Date().toISOString(),
  actions: total,
  gateDeclared, gateCoverage: +(gateDeclared / (total || 1)).toFixed(4),
  manualActions: manual.length, manualAiDeclared: manualAi,
  manualAiCoverage: +(manualAi / (manual.length || 1)).toFixed(4),
  autoWithoutAiNote: autoNoAi,
  // AI 原生判据：生效动作必须有 gate；人工流程必须写清 aiMay/aiMayNot
  verdict: gateDeclared === total && manualAi === manual.length ? 'ai-native' : 'partial',
  gaps: [
    ...(gateDeclared < total ? [`${total - gateDeclared} 个动作未声明 gate`] : []),
    ...(manualAi < manual.length ? [`${manual.length - manualAi} 个人工流程动作未写 aiMay/aiMayNot`] : []),
    ...(autoNoAi ? [`${autoNoAi} 个自动抽取动作未写 AI 介入说明（默认为不介入）`] : []),
  ],
  sample: rows.slice(0, 5),
};
writeFileSync(resolve(ROOT, 'backups/ai-native-audit.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
