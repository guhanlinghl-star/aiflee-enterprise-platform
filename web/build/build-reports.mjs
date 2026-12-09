#!/usr/bin/env node
/**
 * build-reports.mjs — 组装 50 份报告 JSON + 目录，并逐份统计正文字数。
 * 依赖：web/.build/insight-data.json、web/build/report-meta.json、report-plan.mjs、kernels/*.mjs
 * 输出：web/data/reports/<key>.json、web/data/report-catalog.json
 */
import fs from 'node:fs';
import {maskDeep} from './brand-mask.mjs';
import path from 'node:path';
import { PLAN } from './report-plan.mjs';
import { buildSections } from './report-sections.mjs';
import { SAMPLE_NOTE, REF_DATE } from './report-kit.mjs';

const ROOT = process.cwd();
const P = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/.build/insight-data.json'), 'utf8'));
const META = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/build/report-meta.json'), 'utf8'));
const OUT_DIR = path.join(ROOT, 'web/data/reports');
const KDIR = path.join(ROOT, 'web/build/kernels');
fs.mkdirSync(OUT_DIR, { recursive: true });

/* 读取所有 kernel 文件 */
const KERNELS = {};
if (fs.existsSync(KDIR)) {
  for (const f of fs.readdirSync(KDIR).filter((x) => x.endsWith('.mjs'))) {
    try {
      const mod = await import(path.join(KDIR, f) + `?v=${fs.statSync(path.join(KDIR, f)).mtimeMs}`);
      Object.assign(KERNELS, mod.KERNELS || {});
      console.log(`kernel file: ${f} (${Object.keys(mod.KERNELS || {}).length})`);
    } catch (e) {
      console.warn(`kernel file skipped: ${f} — ${e.message.split('\n')[0]}`);
    }
  }
}

const DIM_NAME = { org: '组织', cost: '成本', recruit: '招聘', perf: '绩效', pay: '薪酬', skill: '技能', talent: '人才', retention: '留存', collab: '协作', project: '项目', biz: '业务', product: '产品', strategy: '战略', risk: '风险', culture: '文化', diversity: '多元', location: '地域' };

function stubKernel(meta, plan) {
  const d = DIM_NAME[plan.dim] || '组织';
  return {
    thesis: `${meta.brief || ''}　（本份报告的判断层尚未接入，正文仍按指标包生成，结论以数据为准。）`,
    findings: [1, 2, 3, 4, 5].map((i) => ({ h: `待补写发现 ${i}`, p: `这一节用于承载${d}维度的第 ${i} 条判断，目前只有数据没有判断，属于未完成状态。` })),
    mechanism: `本报告暂缺机制解释。数据部分已完整生成，机制部分应在 kernels 中补齐：为什么会出现这样的分布、哪些结构性因素在起作用、如果改变其中一个变量结果会怎样。`,
    counter: ['反证一：数据由模拟生成，结构性偏差可能来自生成规则而非真实组织。', '反证二：口径选择会影响结论，换一种分母可能得到相反判断。', '反证三：样本期只有十个月，趋势可能只是波动。'],
    actions: [1, 2, 3, 4, 5].map((i) => ({ t: `待定动作 ${i}`, owner: 'HRBP + 业务负责人', measure: '补充验收标准', when: '2026Q4' })),
    boundaries: ['本报告数据为模拟数据，不可外推。', '未接入判断层，结论不完整。', '推算类指标只用于比较量级。'],
    questions: ['这份报告最关键的一个数字是哪个？', '如果只能改一个变量，改哪个？', '谁会对这个结论最不舒服？', '三个月后用什么指标验证？'],
  };
}

const textOf = (r) => {
  const parts = [r.thesis || ''];
  for (const s of r.sections) {
    parts.push(s.kicker, s.heading);
    for (const b of s.blocks) {
      if (b.kind === 'p') parts.push(b.text);
      else if (b.kind === 'list') parts.push(...b.items);
      else if (b.kind === 'callout') parts.push(b.title, b.text);
      else if (b.kind === 'table') { parts.push(b.caption || '', b.note || ''); for (const row of b.rows) parts.push(...row.map((x) => String(x))); }
      else if (b.kind === 'chart') { parts.push(b.title || '', b.note || ''); }
    }
  }
  return parts.filter(Boolean).join('\n');
};

const catalog = [];
const stats = [];
for (const [key, plan] of Object.entries(PLAN)) {
  const meta = META.find((x) => x.key === key);
  if (!meta) { console.warn('missing meta', key); continue; }
  const kernel = KERNELS[key] || stubKernel(meta, plan);
  const sections = buildSections(P, meta, plan, kernel);
  if (!sections.length) { console.warn('no sections', key); continue; }
  const kpiBlock = sections.find((s) => s.kicker === '读数');
  const kpiTable = kpiBlock?.blocks.find((b) => b.kind === 'table');
  const kpis = (kpiTable?.rows || []).slice(0, 4).map((row) => ({ label: row[0], value: row[1], note: row[2] }));
  const firstChart = sections.flatMap((s) => s.blocks).find((b) => b.kind === 'chart');
  const report = {
    key, name: meta.name, dim: plan.dim, dimName: DIM_NAME[plan.dim] || '', obj: meta.obj || '', scope: meta.scope || '',
    brief: meta.brief || '', refDate: REF_DATE, sample: SAMPLE_NOTE,
    thesis: kernel.thesis,
    kpis,
    sections,
    preview: firstChart ? { type: firstChart.type, labels: firstChart.labels, values: firstChart.series?.[0]?.values, title: firstChart.title, unit: firstChart.unit } : null,
    sources: ['output/sim_data/csv（模拟数据）', 'web/build/insight-data.mjs', 'web/build/build-reports.mjs'],
  };
  const chars = textOf(report).replace(/\s+/g, '').length;
  report.chars = chars;
  report.minutes = Math.max(6, Math.round(chars / 420));
  report.sectionCount = sections.length;
  report.chartCount = sections.flatMap((s) => s.blocks).filter((b) => b.kind === 'chart').length;
  report.tableCount = sections.flatMap((s) => s.blocks).filter((b) => b.kind === 'table').length;
  fs.writeFileSync(path.join(OUT_DIR, `${key}.json`), JSON.stringify(maskDeep(report)));
  catalog.push({ key, name: meta.name, dim: plan.dim, dimName: DIM_NAME[plan.dim] || '', obj: meta.obj || '', scope: meta.scope || '', brief: meta.brief || '', thesis: kernel.thesis.slice(0, 120), kpis, preview: report.preview, chars, minutes: report.minutes, sectionCount: report.sectionCount, chartCount: report.chartCount, tableCount: report.tableCount, stub: !KERNELS[key] });
  stats.push([key, chars, sections.length, report.chartCount, report.tableCount, KERNELS[key] ? 'ok' : 'STUB']);
}

fs.writeFileSync(path.join(ROOT, 'web/data/report-catalog.json'), JSON.stringify(maskDeep({ refDate: REF_DATE, sample: SAMPLE_NOTE, count: catalog.length, reports: catalog }), null, 0));

stats.sort((a, b) => a[1] - b[1]);
console.log('\nkey            chars  sec  chart table  kernel');
for (const s of stats) console.log(`${s[0].padEnd(14)} ${String(s[1]).padStart(6)} ${String(s[2]).padStart(4)} ${String(s[3]).padStart(5)} ${String(s[4]).padStart(5)}  ${s[5]}`);
const under = stats.filter((s) => s[1] < 10000);
console.log(`\n总计 ${stats.length} 份；低于 1 万字：${under.length} 份${under.length ? '（' + under.map((x) => x[0]).join(', ') + '）' : ''}`);
console.log(`平均 ${Math.round(stats.reduce((a, b) => a + b[1], 0) / stats.length)} 字`);
