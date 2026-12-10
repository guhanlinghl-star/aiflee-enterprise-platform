// qa/release-gate —— 发布门禁：对抗套件、负例矩阵、A/B 不退化、测试与健康，任一不过即阻断。
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => (existsSync(resolve(ROOT, p)) ? JSON.parse(readFileSync(resolve(ROOT, p), 'utf8')) : null);
const gates = [];

const adv = read('backups/qa-verifier-adversarial.json');
gates.push({ id: 'G1', name: '校验器对抗 12/12', ok: !!adv && adv.failed === 0 && adv.total >= 12, got: adv ? `${adv.passed}/${adv.total}` : 'missing', blocking: true });

const neg = read('backups/qa-negative-matrix.json');
gates.push({ id: 'G2', name: '写端点负例全过', ok: !!neg && neg.failed.length === 0 && neg.total >= 10, got: neg ? `${neg.passed}/${neg.total}` : 'missing', blocking: true });

const pair = read('eval/pair-result.json');
// 零回退：A 对 B 错的题必须为 0（逐题可归因），这是可执行的不退化门禁
gates.push({
  id: 'G3', name: '零回退（A 对 B 错 = 0）',
  ok: !!pair && (pair.regressions || []).length === 0,
  got: pair ? `${(pair.regressions || []).length} 题回退 ${JSON.stringify(pair.regressions || [])}` : 'missing',
  blocking: true,
});
// 统计效力：只报不卡（n=24 时 CI 太宽，不能当"等价"证据）
gates.push({
  id: 'G3b', name: '统计效力（题族口径；逐题口径仅参照）',
  ok: true,
  got: pair ? `fam n=${pair.effectiveFamilies} diff=${pair.familyStats?.diff} p=${pair.familyStats?.mcnemarP} | 逐题 diff=${pair.diffPoint} p=${pair.mcnemarP}（伪重复）` : 'missing',
  blocking: false,
});

let testsOk = false, testsGot = 'not run';
try {
  const files = execFileSync('sh', ['-c', 'ls web/tests/*.test.mjs'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
  const out = execFileSync('node', ['--test', ...files], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  const m = out.match(/ℹ pass (\d+)/) || out.match(/# pass (\d+)/);
  testsOk = !!m && Number(m[1]) >= 200;
  testsGot = m ? `${m[1]} pass` : 'no summary';
} catch (e) { testsGot = 'fail'; }
gates.push({ id: 'G4', name: '单测全过（≥200，不删测）', ok: testsOk, got: testsGot, blocking: true });

let healthOk = false, healthGot = 'not run';
try {
  const out = execFileSync('node', ['scripts/ops/health.mjs'], { cwd: ROOT, encoding: 'utf8' });
  const j = JSON.parse(out.slice(out.indexOf('{')));
  healthOk = !!j.ok;
  healthGot = `${Object.keys(j.checks).length} checks ok=${j.ok}`;
} catch { healthGot = 'fail'; }
gates.push({ id: 'G5', name: '健康 10 项全绿', ok: healthOk, got: healthGot, blocking: true });

const blocking = gates.filter((g) => g.blocking && !g.ok);
// G6 AI 原生度：生效动作必须有 gate，人工流程必须写 aiMay/aiMayNot
let ai = null;
try { ai = JSON.parse(readFileSync(resolve(ROOT, 'backups/ai-native-audit.json'), 'utf8')); } catch {}
gates.push({ id: 'G6', name: 'AI 原生度（gate 全覆盖、人工流程写清 AI 边界）', ok: !!ai && ai.verdict === 'ai-native', got: ai ? `${ai.gateCoverage}/${ai.manualAiCoverage} ${ai.verdict}` : 'missing', blocking: true });

// G7 端口许可：AGPL 不得进入源码树
let lic = null;
try {
  const ports = await import('../../web/lib/integration/ports.mjs');
  lic = ports.licenseGuard({ files: ['web/lib/marketing/adapters.mjs', 'web/lib/integration/ports.mjs'] });
} catch {}
gates.push({ id: 'G7', name: 'AGPL 隔离（无源码内嵌）', ok: !!lic && lic.ok, got: lic ? `${lic.violations.length} 违规` : 'missing', blocking: true });

// G8 检索质量：120 题基准（literal/verbose/short）× nDCG@10 阈值
let ret = null;
try {
  execFileSync('node', ['scripts/qa/retrieval-gate.mjs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  ret = JSON.parse(readFileSync(resolve(ROOT, 'backups/retrieval-gate.json'), 'utf8'));
} catch (e) {
  try { ret = JSON.parse(readFileSync(resolve(ROOT, 'backups/retrieval-gate.json'), 'utf8')); } catch {}
}
gates.push({ id: 'G8', name: '检索质量（120+ 题 nDCG@10 不退化）', ok: !!ret && ret.ok, got: ret ? `avg=${ret.best.avg.ndcg} literal=${ret.best.literal.ndcg}` : 'missing', blocking: true });

const blocking2 = gates.filter((g) => g.blocking && !g.ok);
const out = { at: new Date().toISOString(), pass: blocking2.length === 0, gates, blocking: blocking2.map((g) => g.id) };
writeFileSync(resolve(ROOT, 'backups/release-gate.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
process.exit(out.pass ? 0 : 1);
