// retention-plan —— 调用 Rust 内核生成 20 年归档与成本计划，落 web/data/retention-plan.json。
import { execFileSync } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RELEASE = '/Users/ghl/Projects/AI工作台/target/release/wb-chassis';
const DEBUG = '/Users/ghl/Projects/AI工作台/target/debug/wb-chassis';
const BIN = process.env.WB_CHASSIS || (existsSync(RELEASE) ? RELEASE : DEBUG);
const DS = fileURLToPath(new URL('../data/datasets/', import.meta.url));
const OUT = fileURLToPath(new URL('../data/retention-plan.json', import.meta.url));
const volumeTb = Number(process.argv[2] || process.env.CHASSIS_VOLUME_TB || 100);

const raw = execFileSync(BIN, ['archive-plan', DS, '--volume-tb', String(volumeTb)], { encoding: 'utf8' });
const plan = JSON.parse(raw);
plan.generatedAt = new Date().toISOString();
plan.source = { bin: BIN, volumeTb };
writeFileSync(OUT, JSON.stringify(plan, null, 2));
console.log(`retention-plan: ${plan.datasets.length} datasets, ${volumeTb}TB, ¥${plan.scenario.totalMonthlyCny}/月, 节省 ${(plan.scenario.savingRatio * 100).toFixed(1)}%`);
