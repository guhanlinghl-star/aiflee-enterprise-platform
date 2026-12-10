// ops/dr-report —— 把恢复演练结论写成可交付的 RPO/RTO 报告（JSON + Markdown）。
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = execFileSync('node', [resolve(ROOT, 'scripts/ops/dr-drill.mjs')], { encoding: 'utf8', env: { ...process.env, AIFLEE_BACKUP_PASSPHRASE: process.env.AIFLEE_BACKUP_PASSPHRASE || 'dev-pass' } });
const j = JSON.parse(out.slice(out.indexOf('{')));
mkdirSync(resolve(ROOT, 'backups'), { recursive: true });
writeFileSync(resolve(ROOT, 'backups/dr-report.json'), JSON.stringify(j, null, 1));
const md = `# 恢复演练报告\n\n- 时间：${j.at}\n- 结论：**${j.ok ? '通过' : '不通过'}**\n- 库大小：${(j.sourceBytes / 1048576).toFixed(2)} MB → 加密备份 ${(j.backupBytes / 1048576).toFixed(2)} MB\n- 备份耗时：${j.backupMs} ms · 恢复耗时：${j.restoreMs} ms · **RTO ≈ ${j.rtoMs} ms**\n- RPO 假设：${j.rpoAssumption}\n\n## 校验项\n\n| 项 | 结果 |\n|---|---|\n${j.checks.map((c) => `| ${c.name} | ${c.ok ? '通过' : '失败：' + c.error} |`).join('\n')}\n\n> 本报告由 \`scripts/ops/dr-report.mjs\` 生成；演练全程在临时目录，不触碰生产库。\n`;
writeFileSync(resolve(ROOT, 'backups/dr-report.md'), md);
console.log(JSON.stringify({ ok: j.ok, rtoMs: j.rtoMs, checks: j.checks.length, report: 'backups/dr-report.md' }));
process.exit(j.ok ? 0 : 1);
