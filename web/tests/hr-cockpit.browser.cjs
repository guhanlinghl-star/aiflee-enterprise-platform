'use strict';
const {chromium}=require('/tmp/aiflee-report-qa/node_modules/playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const root=path.resolve(__dirname,'..'),ORIGIN='http://127.0.0.1:8797',shots=path.join(root,'screenshots');
const chartIds=['hcScatter','hcFlow','hcRadar','hcLevels','hcFunnel','hcHeat','hcSuccession','hcCost','hcTenure','hcNine','hcRegions','hcBudget'];
async function prepare(context){
 if(process.env.COCKPIT_LIVE==='1'){
  assert(process.env.AIFLEE_PASSWORD,'AIFLEE_PASSWORD is required');
  const r=await context.request.post(ORIGIN+'/api/login',{form:{password:process.env.AIFLEE_PASSWORD}});
  assert(r.ok()&&!r.url().includes('/login'),'Successful login required');return;
 }
 await context.route(ORIGIN+'/**',async route=>{
  const u=new URL(route.request().url());
  if(u.pathname.startsWith('/api/'))return route.fulfill({status:200,contentType:'application/json',body:'{}'});
  const f=path.resolve(root,u.pathname==='/'?'app.html':decodeURIComponent(u.pathname).slice(1));
  if(!f.startsWith(root+path.sep))return route.abort();
  try{await route.fulfill({status:200,body:await fs.readFile(f),contentType:f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream'});}catch{await route.fulfill({status:404,body:'not found'});}
 });
}
async function screenshot(page,file,selector){
 const n=page.locator(selector),old=page.viewportSize(),height=await n.evaluate(e=>e.getBoundingClientRect().height);
 const css=await page.addStyleTag({content:'#masthead,nav.tabbar{visibility:hidden!important}'});
 await page.setViewportSize({width:old.width,height:Math.ceil(height)+180});
 await n.evaluate(e=>e.scrollIntoView({block:'center'}));await page.waitForTimeout(100);
 await n.screenshot({path:path.join(shots,file)});
 await page.setViewportSize(old);await css.evaluate(e=>e.remove());
}
async function assertCharts(page){
 for(const id of chartIds){assert(await page.locator('#'+id+' svg').count()>0,'rendered '+id);}
 const issues=await page.locator('#cockpit svg').evaluateAll(svgs=>{
  const out=[];
  svgs.forEach(svg=>{
   if(!svg.classList.contains('hc-chart'))return;
   const vb=svg.viewBox.baseVal;
   svg.querySelectorAll('text,circle,rect,polyline,path').forEach(e=>{
    const attrs=[...e.attributes].map(a=>a.value).join(' ');if(/NaN|Infinity|undefined/.test(attrs))out.push('non-finite '+svg.parentElement.id+' '+attrs);
    if(e.tagName==='text'){
     const r=e.getBBox();if(r.x<vb.x-2||r.y<vb.y-2||r.x+r.width>vb.x+vb.width+2||r.y+r.height>vb.y+vb.height+2)out.push('out-of-bounds text '+svg.parentElement.id+' '+e.textContent);
    }
   });
  });return out;
 });
 assert.deepEqual(issues,[],'SVG chart text stays in viewBox and finite');
}
(async()=>{
 const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--enable-unsafe-swiftshader']});
 try{
  await fs.mkdir(shots,{recursive:true});
  const context=await browser.newContext({viewport:{width:1600,height:1000}});await prepare(context);
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(ORIGIN+'/#cockpit');
  await page.waitForFunction(()=>window.hrCockpit&&document.querySelectorAll('#hcKpis .hc-kpi').length===8);
  await page.addStyleTag({content:'.module.on>.wrap{animation:none!important}.rv{opacity:1!important;transform:none!important}'});
  assert.equal(await page.locator('#cockpit').getAttribute('aria-hidden'),'false');
  assert.match(await page.title(),/人力资源驾驶舱/);
  assert.equal(await page.locator('#hcBuFilter button').count(),6);
  if(process.env.COCKPIT_PREVIEW==='1'){
   await screenshot(page,'hr-cockpit-preview.png','#hcShell');
   console.log('PREVIEW captured; errors:',errors);return;
  }
  await assertCharts(page);
  assert.deepEqual(await page.locator('.hc-chart-host').evaluateAll(nodes=>nodes.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.id)),[],'desktop charts expose full axes, numbers and nine-box without scrolling');
  await screenshot(page,'hr-cockpit-desktop.png','#hcShell');
  const initial=await page.locator('#hcKpis').innerText();assert.match(initial,/3,000/);
  for(const bu of ['ecom','content','cloud','global','corp']){
   await page.locator('#hcBuFilter button[data-bu="'+bu+'"]').click();
   assert.equal(await page.evaluate(()=>hrCockpit.state.bu),bu);
   assert.notEqual(await page.locator('#hcKpis').innerText(),initial);
   await assertCharts(page);
  }
  await page.locator('#hcBuFilter button[data-bu="all"]').click();
  assert.equal(await page.locator('#hcKpis').innerText(),initial,'reset returns company totals');
  await page.locator('.hc-kpi').first().click();
  assert.equal(await page.locator('#hcDetail').evaluate(e=>e.open),true);
  assert((await page.locator('#hcDetailBody').innerText()).length>100);
  await screenshot(page,'hr-cockpit-detail.png','#hcDetail');
  await page.keyboard.press('Escape');assert.equal(await page.locator('#hcDetail').evaluate(e=>e.open),false);
  await page.locator('.hc-alert-act').first().click();
  assert.equal(await page.locator('#hcDetail').evaluate(e=>e.open),true,'alert opens in-module evidence');
  assert.equal(new URL(page.url()).hash,'#cockpit');
  await page.locator('#hcDetailClose').click();
  // Bubble selection, then return through the explicit business filter.
  const bubble=page.locator('#hcScatter [data-bu="cloud"]');
  if(await bubble.count()){await bubble.first().click();assert.equal(await page.evaluate(()=>hrCockpit.state.bu),'cloud');await page.locator('#hcBuFilter button[data-bu="all"]').click();}
  for(const w of [1440,1280,1024,768,375]){
   await page.setViewportSize({width:w,height:1000});
   await page.waitForTimeout(80);
   assert(await page.evaluate(()=>document.querySelector('#cockpit').scrollWidth<=innerWidth+1),'no module overflow '+w);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no page overflow '+w);
   if(w===375){await page.locator('#cockpit').evaluate(e=>e.scrollTop=0);await screenshot(page,'hr-cockpit-mobile.png','.hc-shell');}
  }
  // Module navigation survives back-and-forth, including mobile tab bar.
  await page.locator('nav.tabbar a[data-mod="ask"]').click();assert.equal(new URL(page.url()).hash,'#ask');
  await page.locator('nav.tabbar a[data-mod="cockpit"]').click();assert.equal(await page.locator('#cockpit').getAttribute('aria-hidden'),'false');
  assert.deepEqual(errors,[],'no uncaught browser errors');
  console.log('PASS: 8 KPIs; 12 populated charts; 5 business scopes + company totals; metric and alert dialogs; finite and bounded SVGs; desktop/tablet/mobile; navigation; zero page errors.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
