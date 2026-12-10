// 全站模块冒烟：10 个模块逐个切换，检查可见性、控制台错误与横向溢出。
// 用真实 app.html + 真实 lib（不 mock 数据），只拦截网络到仓库目录，因此不需要登录。
const { chromium } = require('/tmp/aiflee-report-qa/node_modules/playwright-core');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'http://127.0.0.1:8797';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.csv': 'text/csv; charset=utf-8',
};

const MODULES = [
  ['ask', '提问工作台'],
  ['data-assets', '数据资产'],
  ['tags', '技术标签'],
  ['people', '人才画像'],
  ['talent', '人才搜推'],
  ['ai-team', 'AI 人才组队'],
  ['sandbox', '组织沙盘'],
  ['reports', '报告中心'],
  ['panorama', '报告全景'],
  ['cockpit', '人力驾驶舱'],
];

const failures = [];
const fail = (msg) => failures.push(msg);
const ok = (msg) => console.log('  ✓ ' + msg);

async function serve(page) {
  await page.route(BASE + '/**', async (route) => {
    const url = new URL(route.request().url());
    let file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (file.endsWith(path.sep)) file += 'index.html';
    try {
      const body = fs.readFileSync(file);
      return route.fulfill({
        status: 200,
        body,
        contentType: MIME[path.extname(file)] || 'application/octet-stream',
      });
    } catch {
      return route.fulfill({ status: 404, body: 'not found' });
    }
  });
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) {
      errors.push('console: ' + m.text());
    }
  });
  await serve(page);
  await page.goto(BASE + '/app.html', { waitUntil: 'load' });
  await page.waitForTimeout(600);

  // 导航项数量与顺序
  const nav = await page.$$eval('#navLinks a[data-mod]', (as) =>
    as.map((a) => [a.dataset.mod, a.textContent.replace(/^\d+/, '').trim()])
  );
  if (nav.length !== MODULES.length) fail(`导航应有 ${MODULES.length} 项，实际 ${nav.length}`);
  MODULES.forEach(([id, label], i) => {
    if (nav[i] && nav[i][0] !== id) fail(`导航第 ${i + 1} 项应为 ${id}，实际 ${nav[i][0]}`);
    // 导航用短名（如「AI 组队」），模块标题是长名，去空格与 AI 前缀后允许双向包含
    const norm = (t) => t.replace(/\s/g, '').replace(/^AI/, '');
    if (nav[i] && !(norm(label).includes(norm(nav[i][1])) || norm(nav[i][1]).includes(norm(label)))) {
      fail(`导航第 ${i + 1} 项文案异常：${nav[i][1]} vs ${label}`);
    }
  });
  ok(`导航 ${nav.length} 项：${nav.map((x) => x[0]).join(' / ')}`);

  for (const [id, label] of MODULES) {
    const before = errors.length;
    await page.click(`#navLinks a[data-mod="${id}"]`);
    await page.waitForTimeout(id === 'sandbox' ? 900 : id === 'ai-team' ? 500 : 350);
    const state = await page.evaluate((mid) => {
      const sec = document.querySelector(`section[data-module="${mid}"]`);
      if (!sec) return { missing: true };
      const on = sec.classList.contains('on');
      const hidden = sec.getAttribute('aria-hidden');
      const inert = sec.hasAttribute('inert');
      const rect = sec.getBoundingClientRect();
      const rootAttr = document.documentElement.dataset.module;
      return { on, hidden, inert, h: Math.round(rect.height), rootAttr };
    }, id);
    if (state.missing) { fail(`模块 ${id} 不存在`); continue; }
    if (!state.on) fail(`模块 ${id} 点击后没有 .on`);
    if (state.hidden === 'true') fail(`模块 ${id} aria-hidden=true`);
    if (state.inert) fail(`模块 ${id} 仍是 inert`);
    if (state.rootAttr !== id) fail(`documentElement.dataset.module=${state.rootAttr}，应为 ${id}`);
    if (state.h < 200) fail(`模块 ${id} 高度只有 ${state.h}px，疑似空白`);
    if (errors.length > before) fail(`模块 ${id} 有控制台错误：${errors.slice(before).join(' | ')}`);
    else ok(`模块 ${id} 可见（高 ${state.h}px）`);
  }

  // AI 组队板块内容冒烟（数据就绪时）
  await page.click('#navLinks a[data-mod="ai-team"]');
  await page.waitForTimeout(600);
  const aiTeam = await page.evaluate(() => {
    const root = document.getElementById('aiTeamRoot');
    const txt = root ? root.textContent.replace(/\s+/g, ' ') : '';
    return {
      nodes: root ? root.querySelectorAll('*').length : 0,
      projects: root ? root.querySelectorAll('[data-project-id]').length : 0,
      forms: root ? root.querySelectorAll('[data-form-id]').length : 0,
      gaps: root ? root.querySelectorAll('[data-gap-id]').length : 0,
      empty: /空状态|需要启用|暂无数据/.test(txt),
      len: txt.length,
    };
  });
  console.log('    ai-team:', JSON.stringify(aiTeam));
  if (aiTeam.nodes < 100) fail('AI 组队板块疑似未渲染（节点 ' + aiTeam.nodes + '）');

  // 沙盘 AI 编队升级节
  await page.click('#navLinks a[data-mod="sandbox"]');
  await page.waitForTimeout(1000);
  const sa = await page.evaluate(() => {
    const panel = document.querySelector('#sandbox .sa-upgrade');
    return {
      found: !!panel,
      rows: panel ? panel.querySelectorAll('li[data-team]').length : 0,
      text: panel ? panel.textContent.replace(/\s+/g, ' ').slice(0, 120) : '',
    };
  });
  console.log('    sandbox-ai:', JSON.stringify(sa));
  if (!sa.found) fail('沙盘缺少 .sa-upgrade（AI 编队升级）');

  // 横向溢出：三个宽度逐模块检查
  for (const w of [1440, 1024, 390]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(300);
    for (const [id] of MODULES) {
      const hash = id;
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForTimeout(260);
      const over = await page.evaluate(() => {
        const d = document.scrollingElement;
        return d.scrollWidth - d.clientWidth;
      });
      if (over > 2) fail(`${w}px 下模块 ${id} 横向溢出 ${over}px`);
    }
    ok(`${w}px 无横向溢出`);
  }

  if (errors.length) fail('控制台错误：' + errors.slice(0, 4).join(' | '));
  await browser.close();

  if (failures.length) {
    console.error('\nFAIL modules:');
    failures.forEach((f) => console.error('  ✗ ' + f));
    process.exit(1);
  }
  console.log('\nPASS modules: 10 模块切换、AI 组队渲染、沙盘 AI 编队升级、1440/1024/390 零横向溢出、无控制台错误。');
})().catch((e) => {
  console.error('FAIL modules: ' + e.stack);
  process.exit(1);
});
