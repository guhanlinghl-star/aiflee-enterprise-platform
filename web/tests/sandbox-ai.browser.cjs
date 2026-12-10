// 组织沙盘 · AI 编队升级（sa-upgrade）端到端验收。
// 默认拦截本地源文件、免登录；真实 data/ai-team-data.js 存在时直接验收真实数据，
// 否则用 addInitScript 注入最小 6 队 fixture（不落盘 web/data）。
const {chromium}=require('/Users/ghl/Projects/AI工作台/scripts/browser-agent/node_modules/playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const root=path.resolve(__dirname,'..'),shots=path.join(root,'screenshots');
const ORIGIN='http://127.0.0.1:8797';
const TEAM_IDS=['recommend','console','copilot','customer','data','cloud'];
const DATA_FILE=path.join(root,'data','ai-team-data.js');

// 最小 fixture：字段与 AI_TEAM_DATA_CONTRACT.md sandbox.teams 对齐（fixture 额外带席位单价，用于验收成本口径）。
const FIXTURE={
 schemaVersion:'fixture-1',
 meta:{asOf:'2026-10-31',title:'AI 人才组队',formulas:{sandboxUpgrade:'每席位折算 0.5 FTE'}},
 sandbox:{teams:[
  {id:'recommend',project:'星图推荐重构',team:'星图先锋队',strategy:'增长与体验',roles:['算法','后端','数据'],fictional:true,
   baseline:{demandFte:2.5,currentHeadcount:2,currentFte:2,gapFte:0.5,health:82,monthlyCostWan:22.6,cycleWeeks:12},aiSeatMonthlyCostWan:1.2},
  {id:'console',project:'增长实验工作台',team:'增长实验队',strategy:'增长与体验',roles:['前端','后端','测试'],fictional:true,
   baseline:{demandFte:2.5,currentHeadcount:2,currentFte:1.5,gapFte:1,health:76,monthlyCostWan:18.4,cycleWeeks:14},aiSeatMonthlyCostWan:0.9},
  {id:'copilot',project:'研发智能助手',team:'智能助手攻坚队',strategy:'智能化突破',roles:['算法','前端','后端'],fictional:true,
   baseline:{demandFte:3,currentHeadcount:2,currentFte:2,gapFte:1,health:79,monthlyCostWan:24.1,cycleWeeks:15},aiSeatMonthlyCostWan:1.5},
  {id:'customer',project:'智能客服 2.0',team:'客服突击队',strategy:'智能化突破',roles:['后端','算法','测试'],fictional:true,
   baseline:{demandFte:2.5,currentHeadcount:2,currentFte:2,gapFte:0.5,health:84,monthlyCostWan:16.2,cycleWeeks:11},aiSeatMonthlyCostWan:1.1},
  {id:'data',project:'数据中台升级',team:'数据基石队',strategy:'技术底座',roles:['数据','后端','测试'],fictional:true,
   baseline:{demandFte:2,currentHeadcount:2,currentFte:1.5,gapFte:0.5,health:81,monthlyCostWan:19.8,cycleWeeks:13},aiSeatMonthlyCostWan:1.0},
  {id:'cloud',project:'云原生可靠性',team:'云盾保障队',strategy:'技术底座',roles:['运维','后端','测试'],fictional:true,
   baseline:{demandFte:2.5,currentHeadcount:2,currentFte:2,gapFte:0.5,health:86,monthlyCostWan:21.3,cycleWeeks:12},aiSeatMonthlyCostWan:0.8}
 ]}
};

async function hasRealData(){try{await fs.access(DATA_FILE);return true;}catch{return false;}}
async function prepare(context,{fixture,stubSidecar}){
 if(fixture)await context.addInitScript(data=>{window.AI_TEAM=data;},FIXTURE);
 await context.route(ORIGIN+'/**',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(p==='/favicon.ico')return route.fulfill({status:204,body:''});
  if(p.startsWith('/api/'))return route.fulfill({status:200,contentType:'application/json',body:'{}'});
  if(stubSidecar&&(p==='/data/ai-team-data.js'||p==='/lib/ai-team.js'))return route.fulfill({status:200,contentType:'text/javascript',body:'/* sandbox-ai test sidecar stub */'});
  const file=path.resolve(root,p==='/'?'app.html':decodeURIComponent(p).slice(1));
  if(!file.startsWith(root+path.sep))return route.abort();
  try{
   const body=await fs.readFile(file);
   await route.fulfill({status:200,body,contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream'});
  }catch{await route.fulfill({status:404,body:'missing'});}
 });
}
async function open(page,{expectRows=6}={}){
 await page.goto(ORIGIN+'/#sandbox');
 await page.addStyleTag({content:'html{scroll-behavior:auto!important}.rv{opacity:1!important;transform:none!important;transition:none!important}#masthead,header.site-nav,.mobile-tabbar,nav.tabbar{visibility:hidden!important}'});
 await page.waitForFunction(n=>window.talentArena&&window.sandboxAI&&document.querySelectorAll('#sandbox .sa-upgrade').length===1&&document.querySelectorAll('#sandbox .sa-team').length===n,expectRows);
 await page.waitForTimeout(200);
}
const n=v=>Number(v);
const numText=async(locator)=>n(await locator.innerText());
async function panelOverflow(page){
 return page.evaluate(()=>{
  const panel=document.querySelector('#sandbox .sa-upgrade');
  const rows=[...panel.querySelectorAll('.sa-team')];
  return {
   page:document.documentElement.scrollWidth<=innerWidth+1,
   panel:panel.scrollWidth<=panel.clientWidth+1,
   rows:rows.every(r=>r.scrollWidth<=r.clientWidth+1),
   width:panel.getBoundingClientRect().width
  };
 });
}
async function snap(page,file){
 // 面板在手机上远高于 844px；先把 viewport 撑到面板高度再截，避免 captureBeyondViewport
 // 在嵌套滚动容器里出现白块/裁切（与 talent-arena.browser.cjs 的 shot() 同法）。
 const panel=page.locator('#sandbox .sa-upgrade');
 const width=page.viewportSize().width;
 const height=Math.ceil(await panel.evaluate(el=>el.getBoundingClientRect().height));
 await page.setViewportSize({width,height:height+80});await page.waitForTimeout(300);
 await panel.scrollIntoViewIfNeeded();await page.waitForTimeout(250);
 await panel.screenshot({path:path.join(shots,file),animations:'disabled'});
 await page.setViewportSize({width,height:900});await page.waitForTimeout(150);
}
(async()=>{
 const real=await hasRealData();
 const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await prepare(context,{fixture:!real,stubSidecar:!real});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push('pageerror: '+e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push('console: '+m.text());});
  await open(page);

  // 1) 位置：.ta-insights 之后、p.ta-note 之前；幂等挂载。
  const placement=await page.evaluate(()=>{
   const panel=document.querySelector('#sandbox .sa-upgrade');
   const shell=panel.closest('.ta-shell');
   const note=shell.querySelector(':scope > p.ta-note');
   return {mounted:panel.dataset.saMounted,prev:panel.previousElementSibling&&panel.previousElementSibling.className,next:panel.nextElementSibling&&panel.nextElementSibling.className,inShell:!!shell,noteAfter:!!(note&&(panel.compareDocumentPosition(note)&Node.DOCUMENT_POSITION_FOLLOWING))};
  });
  assert.equal(placement.mounted,'1');assert.equal(placement.inShell,true);assert.equal(placement.noteAfter,true);
  assert.match(placement.prev,/\bta-insights\b/);
  assert.match(placement.next,/\bta-note\b/);
  await page.evaluate(()=>{
   window.dispatchEvent(new CustomEvent('aiflee:module',{detail:{module:'sandbox'}}));
   window.dispatchEvent(new CustomEvent('aiflee:module',{detail:'sandbox'}));
   window.dispatchEvent(new CustomEvent('aiflee:module',{detail:{id:'sandbox'}}));
  });
  assert.equal(await page.locator('#sandbox .sa-upgrade').count(),1,'idempotent mount');

  // 2) 标题与 6 队齐全。
  assert.equal(await page.locator('#sandbox .sa-eyebrow').innerText(),'组织沙盘 · 编队推演 · AI 席位');
  assert.equal(await page.locator('#sandbox .sa-title').innerText(),'AI 编队升级');
  assert((await page.locator('#sandbox .sa-lede').innerText()).length>20);
  assert.deepEqual(await page.locator('#sandbox .sa-team').evaluateAll(ns=>ns.map(x=>x.dataset.team)),TEAM_IDS);
  for(const id of TEAM_IDS){
   const row=page.locator(`.sa-team[data-team="${id}"]`);
   assert((await row.locator('.sa-team-title').innerText()).length>0,id+' team name');
   assert((await row.locator('.sa-strategy').innerText()).length>0,id+' strategy');
   assert.equal(await row.locator('[data-sa-eff]').count(),1,id+' effective fte');
   assert.equal(await row.locator('[data-sa-health]').count(),1,id+' health');
   assert.equal(await row.locator('[data-sa-gap]').count(),1,id+' gap');
   assert.equal(await row.locator('[data-sa-cycle]').count(),1,id+' cycle');
  }
  const foot=await page.locator('#sandbox .sa-foot').innerText();
  assert.match(foot,/有效 FTE = 人力 FTE \+ 0\.5 × AI 席位/);
  assert.match(foot,/60%/);
  assert.match(foot,/假设值，需真实 AI 工时校准/);

  // 3) 初始：全部 0；改后值 == 改前值时不画「前 → 后」。
  assert.equal(await numText(page.locator('[data-sa-total-seats]')),0);
  assert.equal(await numText(page.locator('[data-sa-total-ai]')),0);
  assert.equal(await page.locator('[data-sa-action="apply"]').isEnabled(),true);
  assert.equal(await page.locator('.sa-team .sa-delta.is-static').count(),18,'default 0 seats: every delta is static');
  assert.equal(await page.locator('.sa-team .sa-delta:not(.is-static) .sa-arrow').count(),0,'no arrow when unchanged');
  assert.equal((await page.locator('.sa-kpi:has([data-sa-gap-covered]) .sa-kpi-label').innerText()),'已覆盖缺口编队');
  assert.match(await page.locator('.sa-team[data-team="recommend"] .sa-cycle .sa-label').getAttribute('title'),/基准 12 周为假设.*下限 60%/);
  await snap(page,'sandbox-ai-default.png');

  // 4) 单队 +1（键盘 Enter）：有效 FTE 增加、健康度不减、缺口不增、周期不增。
  const row=page.locator('.sa-team[data-team="recommend"]');
  const readRow=async()=>({
   seats:n(await row.locator('[data-sa-seats]').innerText()),
   eff:n(await row.locator('[data-sa-eff]').getAttribute('data-after')),
   health:n(await row.locator('[data-sa-health]').getAttribute('data-before')),
   healthAfter:n(await row.locator('[data-sa-health]').getAttribute('data-after')),
   gap:n(await row.locator('[data-sa-gap]').getAttribute('data-before')),
   gapAfter:n(await row.locator('[data-sa-gap]').getAttribute('data-after')),
   cycle:n(await row.locator('[data-sa-cycle]').getAttribute('data-before')),
   cycleAfter:n(await row.locator('[data-sa-cycle]').getAttribute('data-after')),
   ai:n(await row.locator('[data-sa-ai]').getAttribute('data-after'))
  });
  const before=await readRow();
  await row.locator('[data-sa-step="1"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('.sa-team[data-team="recommend"] [data-sa-seats]').textContent==='1');
  const after=await readRow();
  assert.equal(after.seats,1);
  assert.equal(after.ai,0.5);
  assert.equal(after.eff,before.eff+0.5,'effective FTE +0.5');
  assert(after.healthAfter>=before.health,'health not lower');
  assert(after.gapAfter<=before.gap&&after.gapAfter>=0,'gap not higher / not negative');
  assert(after.cycleAfter<=before.cycle&&after.cycleAfter>=Math.round(before.cycle*0.6*10)/10-0.1,'cycle scaled with 60% floor');
  assert.equal(await row.locator('.sa-delta.is-static').count(),0,'recommend row shows before → after once seats change');
  assert.equal(await row.locator('.sa-arrow:visible').count(),3,'all three arrows visible after change');
  assert.equal(await numText(page.locator('[data-sa-total-seats]')),1);
  assert.equal(await numText(page.locator('[data-sa-total-ai]')),0.5);
  const covered=await numText(page.locator('[data-sa-gap-covered]'));
  assert.equal(covered,before.gap>0.05?1:0,'gap coverage follows the configured seat');
  if(!real)assert.match(await page.locator('[data-sa-cost]').innerText(),/\+1\.2 万\/月/);

  // 5) 归零回到原始值。
  await row.locator('[data-sa-step="-1"]').click();
  await page.waitForFunction(()=>document.querySelector('.sa-team[data-team="recommend"] [data-sa-seats]').textContent==='0');
  const restored=await readRow();
  assert.equal(restored.eff,before.eff);assert.equal(restored.healthAfter,before.health);
  assert.equal(restored.gapAfter,before.gap);assert.equal(restored.cycleAfter,before.cycle);
  assert.equal(await numText(page.locator('[data-sa-total-seats]')),0);
  assert.equal(await numText(page.locator('[data-sa-total-ai]')),0);

  // 6) 推荐配置 / 重置驱动汇总。
  const expectedRecommended=await page.evaluate(()=>window.sandboxAI.state().reduce((s,x)=>s+x.recommended,0));
  await page.locator('[data-sa-action="recommend"]').click();
  assert.equal(await numText(page.locator('[data-sa-total-seats]')),expectedRecommended);
  assert.equal(await numText(page.locator('[data-sa-total-ai]')),Math.round(expectedRecommended*0.5*10)/10);
  await page.locator('[data-sa-action="reset"]').click();
  assert.equal(await numText(page.locator('[data-sa-total-seats]')),0);
  assert.equal(await numText(page.locator('[data-sa-total-ai]')),0);

  // 7) 应用到沙盘：点击时判断接口；真实回执校验；战略板块缺口真的收窄；撤销恢复。
  const zone=page.locator('.ta-zone').filter({has:page.locator('[data-team="recommend"]')}).locator('.ta-zone-meta');
  const zoneBefore=await zone.innerText();
  await row.locator('[data-sa-step="1"]').click();
  await page.locator('[data-sa-action="apply"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-sa-action="apply"]').textContent.indexOf('已应用')===0);
  assert.deepEqual(await page.evaluate(()=>window.talentArena.state.aiSeats),{recommend:1});
  const zoneAfter=await zone.innerText();
  const gapOf=t=>{const m=t.match(/缺口\s*([\d.]+)/);return m?Number(m[1]):0;};
  assert(zoneAfter!==zoneBefore,'zone meta changed');
  assert(zoneAfter.includes('已满足')||gapOf(zoneAfter)<gapOf(zoneBefore),'arena gap narrowed: '+zoneBefore+' -> '+zoneAfter);
  assert.match(await page.locator('#sandbox .sa-status').innerText(),/已应用 1 个 AI 席位/);
  assert.equal(await page.locator('[data-sa-action="undo"]').isVisible(),true);
  await page.locator('[data-sa-action="undo"]').click();
  await page.waitForFunction(()=>window.talentArena&&Object.keys(window.talentArena.state.aiSeats).length===0);
  assert.equal(await zone.innerText(),zoneBefore,'arena gap restored after undo');
  assert.equal(await page.locator('[data-sa-action="apply"]').innerText(),'应用到沙盘');

  // 8) 三档宽度：页面与面板均无横向溢出。
  for(const width of [1440,1024,390]){
   await page.setViewportSize({width,height:900});await page.waitForTimeout(300);
   const o=await panelOverflow(page);
   assert.equal(o.page,true,'page overflow '+width);
   assert.equal(o.panel,true,'panel overflow '+width);
   assert.equal(o.rows,true,'row overflow '+width);
  }

  // 9) 截图：默认 0 席已在第 3 步拍；这里拍推荐配置下的桌面与手机。
  await page.setViewportSize({width:1440,height:1000});await page.waitForTimeout(300);
  await page.locator('[data-sa-action="recommend"]').click();
  await snap(page,'sandbox-ai-desktop.png');
  await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);
  await snap(page,'sandbox-ai-mobile.png');
  await page.setViewportSize({width:1440,height:1000});await page.waitForTimeout(200);

  // 10) 无数据：仍挂载、显示空状态、不伪造按钮、不抛错。
  const emptyContext=await browser.newContext({viewport:{width:1440,height:1000}});
  await prepare(emptyContext,{fixture:false,stubSidecar:true});
  const emptyPage=await emptyContext.newPage(),emptyErrors=[];
  emptyPage.on('pageerror',e=>emptyErrors.push('pageerror: '+e.message));
  emptyPage.on('console',m=>{if(m.type()==='error')emptyErrors.push('console: '+m.text());});
  await emptyPage.goto(ORIGIN+'/#sandbox');
  await emptyPage.waitForFunction(()=>window.sandboxAI&&document.querySelector('#sandbox .sa-upgrade .sa-empty'));
  assert.equal(await emptyPage.evaluate(()=>window.AI_TEAM),undefined,'fixture/stub leaves AI_TEAM empty');
  assert.match(await emptyPage.locator('#sandbox .sa-upgrade .sa-empty').innerText(),/暂无编队数据/);
  assert.equal(await emptyPage.locator('#sandbox .sa-team').count(),0);
  assert.equal(await emptyPage.locator('#sandbox .sa-upgrade [data-sa-action="apply"]').count(),0);
  assert.deepEqual(emptyErrors,[]);
  await emptyContext.close();

  assert.deepEqual(errors,[]);
  console.log('PASS sandbox AI upgrade: panel between .ta-insights and .ta-note, 6 teams, keyboard stepper +1/-1, effective FTE +0.5 & health/gap/cycle recompute, summary + recommend/reset, applyAIUpgrade receipt + zone gap narrowed + undo restore, 1440/1024/390 zero horizontal overflow, empty-state without data, no page/console errors; screenshots sandbox-ai-default.png / sandbox-ai-desktop.png / sandbox-ai-mobile.png; mode='+(real?'real data':'fixture data')+'.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
