// qa/ci-gate —— 无状态 CI 门禁：只跑"不依赖 backups 与样例库"的检查（单测 + 检索基准 + 规范化）。
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const run = (cmd, args) => { try { execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, stdio: 'pipe' }); return true; } catch { return false; } };
const checks = [];
checks.push({ id: 'C1', name: '单元测试', ok: run('sh', ['-c', 'node --test web/tests/*.test.mjs']) });
checks.push({ id: 'C2', name: '检索质量基准', ok: run('node', ['scripts/qa/retrieval-gate.mjs']) });
checks.push({ id: 'C3', name: '语法检查（入口与检索模块）', ok: run('sh', ['-c', 'node --check web/serve.mjs && node --check web/routes/insight.mjs && node --check web/lib/knowledge/pipeline.mjs']) });
const out = { at: new Date().toISOString(), pass: checks.every((c) => c.ok), checks };
console.log(JSON.stringify(out, null, 1));
process.exit(out.pass ? 0 : 1);
