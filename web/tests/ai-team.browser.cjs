'use strict';
/* AI 人才组队板块 · 浏览器验收
   运行：node web/tests/ai-team.browser.cjs
   真实数据 web/data/ai-team-data.js 存在时自动使用真实数据；
   AI_TEAM_FIXTURE=1 可强制使用 web/tests/fixtures/ai-team-fixture.js。
*/
const { chromium } = require('/Users/ghl/Projects/AI工作台/scripts/browser-agent/node_modules/playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const ORIGIN = 'http://127.0.0.1:8797';
const shots = path.join(root, 'screenshots');
const fixturePath = path.join(__dirname, 'fixtures', 'ai-team-fixture.js');
const realDataPath = path.join(root, 'data', 'ai-team-data.js');
const realReady = fs.existsSync(realDataPath);
const useFixture = process.env.AI_TEAM_FIXTURE === '1' || !realReady;
if (process.env.AI_TEAM_REQUIRE_REAL === '1' && !realReady) {
  throw new Error('AI_TEAM_REQUIRE_REAL=1 but web/data/ai-team-data.js is missing');
}

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon'
};
const missingLocal = [];

async function prepare(context) {
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith('/api/')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (useFixture && u.pathname === '/data/ai-team-data.js') {
      // 假数据由 addInitScript 注入；这里返回空脚本，避免真实数据覆盖。
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* fixture mode */' });
    }
    const file = path.resolve(root, u.pathname === '/' ? 'app.html' : decodeURIComponent(u.pathname).slice(1));
    if (!file.startsWith(root + path.sep)) return route.abort();
    try {
      const body = await fsp.readFile(file);
      const ext = path.extname(file).toLowerCase();
      return route.fulfill({ status: 200, body, contentType: MIME[ext] || 'application/octet-stream' });
    } catch {
      missingLocal.push(u.pathname);
      // 并行开发的 sandbox-ai.js 等文件可能暂缺；返回空脚本，避免 404 噪声掩盖真正的运行错误。
      const ext = path.extname(file).toLowerCase();
      return route.fulfill({ status: 200, body: '', contentType: MIME[ext] || 'application/octet-stream' });
    }
  });
}

async function shotViewport(page, file) {
  await page.screenshot({ path: path.join(shots, file) });
}

async function shotSection(page, selector, file) {
  const prev = page.viewportSize();
  const h = Math.ceil(await page.locator(selector).evaluate(e => e.getBoundingClientRect().height));
  const vh = Math.min(3000, Math.max(900, h + 120));
  await page.setViewportSize({ width: prev.width, height: vh });
  // 模块内部滚动：直接对齐 section 顶部，避免 scrollIntoView 受页面/平滑滚动影响。
  await page.locator('#ai-team').evaluate((mod, sel) => {
    const el = mod.querySelector(sel);
    if (!el) return;
    const delta = el.getBoundingClientRect().top - mod.getBoundingClientRect().top;
    mod.scrollTop = Math.max(0, mod.scrollTop + delta - 12);
  }, selector);
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(shots, file) });
  await page.setViewportSize(prev);
  await page.waitForTimeout(80);
}

function texts(locator) {
  return locator.evaluateAll(nodes => nodes.map(n => (n.innerText || '').trim()));
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader']
  });
  try {
    await fsp.mkdir(shots, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await prepare(context);
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    if (useFixture) await page.addInitScript({ path: fixturePath });

    // 1. 从首页导航进入 #ai-team，验证 hash、可见性与重复进入不重建。
    await page.goto(ORIGIN + '/');
    await page.waitForFunction(() => document.querySelectorAll('.module[data-module]').length > 0);
    await page.locator('.nav-links a[data-mod="ai-team"]').click();
    await page.waitForFunction(() => {
      const sec = document.getElementById('ai-team');
      return location.hash === '#ai-team' && sec && sec.getAttribute('aria-hidden') === 'false';
    });
    await page.waitForFunction(() => document.querySelectorAll('#aitKpis .ait-kpi').length === 5);
    await page.addStyleTag({ content: '.module.on>.wrap{animation:none!important}.rv{opacity:1!important;transform:none!important}' });
    assert.equal(await page.locator('#ai-team').getAttribute('aria-hidden'), 'false', 'ai-team visible');
    assert.equal(new URL(page.url()).hash, '#ai-team');
    assert.match(await page.title(), /AI 人才组队/);

    const kpiValues = await texts(page.locator('#aitKpis .ait-kpi-val'));
    assert.equal(kpiValues.length, 5, '5 KPIs');
    kpiValues.forEach((v, i) => assert.match(v, /\d/, 'KPI ' + (i + 1) + ' has a number: ' + v));
    assert.deepEqual(await texts(page.locator('#aitKpis .ait-kpi-label')),
      ['在管项目', '建议 FDE 编队', '可迁移供给', '稀缺形态', '中位首价值周期'], 'KPI labels');
    assert.match(await page.locator('#aitKpis .ait-kpi').nth(3).innerText(), /稀缺形态[\s\S]*3[\s\S]*类/, 'scarce forms KPI');

    const poolCount = await page.locator('#aitProjectList .ait-project').count();
    assert(poolCount >= 12, 'project pool >= 12, got ' + poolCount);
    assert.equal(await page.locator('#aitFormsGrid .ait-form-card').count(), 9, '9 form cards');
    assert.equal(await page.locator('#aitGapList .ait-gap-card').count(), 12, '12 data gaps');

    // 2. 手风琴：默认展开前 2 个，全部展开/收起。
    const wsTotal = await page.locator('#aitDecomp .ait-ws').count();
    assert(wsTotal >= 2, 'at least 2 workstreams, got ' + wsTotal);
    const defaultOpen = Math.min(2, wsTotal);
    assert.equal(await page.locator('#aitDecomp .ait-ws-head[aria-expanded="true"]').count(), defaultOpen, 'first 2 expanded by default');
    // 全部展开是一个切换键：默认已全开时先收起，再全开；否则先全开，再收起。
    const allOpenAtStart = defaultOpen === wsTotal;
    await page.locator('#aitDecomp [data-act="toggle-all"]').click();
    assert.equal(await page.locator('#aitDecomp .ait-ws-head[aria-expanded="true"]').count(), allOpenAtStart ? 0 : wsTotal, 'toggle all (1)');
    await page.locator('#aitDecomp [data-act="toggle-all"]').click();
    assert.equal(await page.locator('#aitDecomp .ait-ws-head[aria-expanded="true"]').count(), allOpenAtStart ? wsTotal : 0, 'toggle all (2)');
    await page.locator('#aitDecomp [data-act="toggle-all"]').click();
    if (!allOpenAtStart) assert.equal(await page.locator('#aitDecomp .ait-ws-head[aria-expanded="true"]').count(), wsTotal, 'expand all');

    // 3. 候选人切换：可用 FTE 或月成本必须变化，aria-pressed 跟随。
    const firstSlot = page.locator('#aitSlots .ait-slot').first();
    const candCount = await firstSlot.locator('.ait-cand').count();
    assert(candCount >= 2, 'first slot has >=2 candidates, got ' + candCount);
    const fteBefore = (await page.locator('#aitSummary [data-sum="fte"]').innerText()).trim();
    const costBefore = (await page.locator('#aitSummary [data-sum="cost"]').innerText()).trim();
    await firstSlot.locator('.ait-cand').nth(1).click();
    const fteAfter = (await page.locator('#aitSummary [data-sum="fte"]').innerText()).trim();
    const costAfter = (await page.locator('#aitSummary [data-sum="cost"]').innerText()).trim();
    assert(fteBefore !== fteAfter || costBefore !== costAfter,
      'candidate switch changes FTE or cost: ' + fteBefore + ' -> ' + fteAfter + ' / ' + costBefore + ' -> ' + costAfter);
    assert.equal(await firstSlot.locator('.ait-cand').nth(1).getAttribute('aria-pressed'), 'true');
    assert.equal(await firstSlot.locator('.ait-cand').nth(0).getAttribute('aria-pressed'), 'false');

    // 4. 切项目：判断卡标题、拆解条目、候选人姓名都要变。
    const titleBefore = (await page.locator('#aitJudgeTitle').innerText()).trim();
    const decompBefore = (await texts(page.locator('#aitDecomp .ait-ws-name, #aitDecomp .ait-task-name'))).join('|');
    const candsBefore = (await texts(page.locator('#aitSlots .ait-cand-name'))).join('|');
    await page.locator('#aitProjectList .ait-project').nth(1).click();
    await page.waitForFunction(prev => {
      const el = document.getElementById('aitJudgeTitle');
      return el && el.textContent.trim() !== prev;
    }, titleBefore);
    const titleAfter = (await page.locator('#aitJudgeTitle').innerText()).trim();
    const decompAfter = (await texts(page.locator('#aitDecomp .ait-ws-name, #aitDecomp .ait-task-name'))).join('|');
    const candsAfter = (await texts(page.locator('#aitSlots .ait-cand-name'))).join('|');
    assert.notEqual(titleAfter, titleBefore, 'judge title changes');
    assert.notEqual(decompAfter, decompBefore, 'decomposition tasks change');
    assert.notEqual(candsAfter, candsBefore, 'candidate names change');
    assert.equal(await page.locator('#aiTeamRoot .ait-page').count(), 1, 'only one page instance after re-render');

    // 5. 形态详情模态：打开、内容、Esc 关闭。
    await page.locator('#aitFormsGrid .ait-form-card').first().click();
    assert.equal(await page.locator('#aitFormDialog').evaluate(e => e.open), true, 'form dialog opens');
    assert((await page.locator('#aitFormDialogBody').innerText()).length > 100, 'form detail content');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#aitFormDialog').evaluate(e => e.open), false, 'Esc closes dialog');

    // 6. 缺口过滤。
    const p0 = await page.locator('#aitGapList .ait-gap-card[data-pri="P0"]').count();
    assert(p0 > 0, 'has P0 gaps');
    await page.locator('#aitGapFilter [data-gap-filter="P0"]').click();
    assert.equal(await page.locator('#aitGapList .ait-gap-card').count(), p0, 'P0 filter');
    await page.locator('#aitGapFilter [data-gap-filter="all"]').click();
    assert.equal(await page.locator('#aitGapList .ait-gap-card').count(), 12, 'gap filter reset');

    // 7. 方案切换：表格/汇总同步。
    await page.locator('#aitProjectList .ait-project').first().click();
    await page.waitForTimeout(80);
    const activeName = (await page.locator('#aitSummary .ait-summary-head span').innerText()).trim();
    const otherTab = page.locator('#aitPlan .ait-plan-tab').nth(1);
    const otherName = (await otherTab.innerText()).trim();
    await otherTab.click();
    const summaryAfterPlan = (await page.locator('#aitSummary .ait-summary-head span').innerText()).trim();
    assert.notEqual(summaryAfterPlan, activeName, 'team form switch updates summary');
    assert(otherName.length > 0);
    const planText = await page.locator('#aitPlanSection').innerText();
    assert.match(planText, /模板人数/, 'plan uses template-size wording');
    assert.match(planText, /模板 FTE/, 'plan uses template-FTE wording');
    assert.match(planText, /两者口径不同，实际编制取较大值并走预算审批/, 'plan explains the size mismatch');
    assert.equal(await page.locator('#aitPlan .ait-info').count() >= 1, true, 'plan size badge exists');
    await page.locator('#aitPlan .ait-plan-tab').first().click();

    // 8. 导航离开再回来，不重复渲染。
    await page.locator('.nav-links a[data-mod="ask"]').click();
    await page.locator('.nav-links a[data-mod="ai-team"]').click();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#aiTeamRoot .ait-page').count(), 1, 'repeat entry renders once');
    assert.equal(await page.locator('#aitProjectList .ait-project').count(), poolCount, 'state preserved on repeat entry');

    // 9. 截图（1440 宽，滚动到对应节；masthead/tabbar 在分节图中隐藏）。
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#ai-team').evaluate(e => { e.scrollTop = 0; });
    await page.waitForTimeout(120);
    await shotViewport(page, 'ai-team-desktop.png');
    await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}#masthead,nav.tabbar{visibility:hidden!important}' });
    await page.locator('#aitCanvasSection').scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    const summaryBox = await page.evaluate(() => {
      const s = document.querySelector('#aitSummary').getBoundingClientRect();
      const slots = document.querySelector('#aitSlots').getBoundingClientRect();
      return { left: s.left, right: s.right, slotsRight: slots.right, width: innerWidth,
        position: getComputedStyle(document.querySelector('#aitSummary')).position };
    });
    assert.equal(summaryBox.position, 'sticky', 'summary is sticky at 1440');
    assert(summaryBox.left >= summaryBox.slotsRight, 'sticky summary does not overlap slots');
    assert(summaryBox.right <= summaryBox.width, 'sticky summary stays inside viewport');
    await shotSection(page, '#aitWorkbench', 'ai-team-workspace.png');
    await shotSection(page, '#aitCanvasSection', 'ai-team-squad.png');
    await shotSection(page, '#aitPlanSection', 'ai-team-compare.png');
    await shotSection(page, '#aitForms', 'ai-team-forms.png');
    await shotSection(page, '#aitGaps', 'ai-team-gaps.png');

    // 10. 响应式：无横向滚动。
    for (const w of [1440, 1280, 768, 375]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(100);
      const overflow = await page.evaluate(() => {
        const doc = document.scrollingElement;
        const mod = document.getElementById('ai-team');
        return {
          doc: doc ? doc.scrollWidth - doc.clientWidth : 0,
          mod: mod ? mod.scrollWidth - mod.clientWidth : 0,
          body: document.body.scrollWidth - document.body.clientWidth
        };
      });
      assert(overflow.doc <= 1, 'document no horizontal overflow @' + w + ': +' + overflow.doc);
      assert(overflow.mod <= 1, 'module no horizontal overflow @' + w + ': +' + overflow.mod);
      assert(overflow.body <= 1, 'body no horizontal overflow @' + w + ': +' + overflow.body);
      if (w === 375) {
        await page.locator('#ai-team').evaluate(e => { e.scrollTop = 0; });
        await page.waitForTimeout(120);
        await shotViewport(page, 'ai-team-mobile.png');
      }
    }

    assert.deepEqual(pageErrors, [], 'no pageerror');
    assert.deepEqual(consoleErrors, [], 'no console error');
    const mode = useFixture ? 'FIXTURE' : 'REAL DATA';
    if (missingLocal.length) {
      console.log('WARN missing local assets served empty:', [...new Set(missingLocal)].join(', '));
    }
    console.log('PASS [' + mode + ']: nav #ai-team; 5 KPIs; ' + poolCount + ' projects; 9 forms; 12 gaps; ' +
      'accordion default/expand/collapse; candidate + project switching; modal; plan switch; plan caveat; ' +
      '375/768/1280/1440 no horizontal overflow; zero page/console errors.');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
