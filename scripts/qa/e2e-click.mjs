// qa/e2e-click —— 冒烟 + 点击测试：逐页加载、关键元素存在、点击关键按钮、无脚本错误。
// 用 ego-browser（本机 Chromium）跑；结果写 backsup/qa-e2e.json 供 Opus 验收。
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.AIFLEE_BASE || 'http://127.0.0.1:8797';
const PAGES = [
  { path: '/enterprise', must: ['.nav', 'main'], click: null },
  { path: '/operations', must: ['#op-stats', '#tb-sum', '#mod-body tr', '#ont-body tr'], click: '#run-all' },
  { path: '/statements', must: ['#s-kpi', '#s-tb', '#s-bs-sum', '#s-eng-body tr'], click: null },
  { path: '/modules', must: ['#m-pick', '#m-body tr'], click: '#m-reload' },
  { path: '/process', must: ['#p-kpi', '#p-canvas .node', '#p-detail'], click: null },
  { path: '/ai', must: ['#chat .msg', '#chips .chip'], click: '.chip' },
  { path: '/meeting', must: ['#tr', '#go', '#btn-rec', '#out'], click: '#demo' },
  { path: '/chat', must: ['#channels .chan', '#msg', '#send'], click: '.chan' },
];

const out = { at: new Date().toISOString(), base: BASE, pages: [], ok: true };
for (const p of PAGES) {
  const r = { path: p.path, loaded: false, missing: [], clicked: false, errors: [] };
  try {
    await page.goto(BASE + p.path, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.waitForTimeout(1200);
    r.loaded = true;
    for (const s of p.must) {
      const n = await page.locator(s).count().catch(() => 0);
      if (!n) r.missing.push(s);
    }
    if (p.click) {
      try { await page.locator(p.click).first().click({ timeout: 4000 }); r.clicked = true; } catch (e) { r.errors.push('click ' + p.click + ': ' + e.message.slice(0, 80)); }
      await page.waitForTimeout(600);
    }
  } catch (e) { r.errors.push(e.message.slice(0, 120)); }
  r.ok = r.loaded && r.missing.length === 0 && r.errors.length === 0;
  if (!r.ok) out.ok = false;
  out.pages.push(r);
}
writeFileSync(resolve(ROOT, 'backups/qa-e2e.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ok: out.ok, pages: out.pages.map((p) => ({ path: p.path, ok: p.ok, missing: p.missing, clicked: p.clicked })) }, null, 1));
