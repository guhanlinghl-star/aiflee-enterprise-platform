const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'/tmp/aiflee-report-qa/node_modules/playwright-core');
const root=path.resolve(__dirname,'..');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_EXECUTABLE||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try{
 const context=await browser.newContext({viewport:{width:1440,height:1050},acceptDownloads:true});
 const {enhanceReportHTML}=await import(require('node:url').pathToFileURL(path.join(root,'lib/report-page-injection.mjs')).href);
 await context.route('http://aiflee.test/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'QA offline: source APIs not exercised'})});
  const target=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/app.html':url.pathname));
  if(!target.startsWith(root+path.sep)||!fs.existsSync(target))return route.fulfill({status:404,body:'Not found'});
  const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json'};
  return route.fulfill({status:200,contentType:types[path.extname(target)]||'application/octet-stream',body:enhanceReportHTML(target,fs.readFileSync(target))});
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://aiflee.test/app.html#reports');
 await page.waitForFunction(()=>window.AifleeReports&&document.querySelector('#openDetailedReportLibrary').onclick);
 const originalInert=await page.evaluate(()=>document.querySelector('section').inert);
 await page.click('#openDetailedReportLibrary');
 assert.equal(await page.locator('.ar-section').count(),12);
 assert.match(await page.locator('.ar-position').innerText(),/1 \/ 196/);
 const coverage=await page.evaluate(()=>{
  const seen=[];
  for(const r of REPORTS){AifleeReports.mount(r,reportDetailContext(r));seen.push({title:r.name,sections:document.querySelectorAll('.ar-section').length,length:document.querySelector('.ar-main').textContent.length,category:reportDetailContext(r).category});}
  for(const c of PANO)for(const item of c.items){AifleeReports.openSpec(item,c.name,{spec:SPEC[item.n]||{}});const content=document.querySelector('.ar-main').textContent;const override=AIFLEE_REPORT_PROFILES.overrides[item.n];if(override?.suppressed&&SPEC[item.n]?.def&&content.includes(SPEC[item.n].def))throw new Error('Suppressed original definition leaked: '+item.n);seen.push({title:item.n,sections:document.querySelectorAll('.ar-section').length,length:content.length,category:c.name});}
  AifleeReports.mount(REPORTS[0],reportDetailContext(REPORTS[0]));return seen;
 });
 assert.equal(coverage.length,196);assert(coverage.every(e=>e.sections===12&&e.length>3000));
 assert.equal(new Set(coverage.map(e=>e.category)).size,14);
 assert.doesNotMatch(await page.locator('#reportGrid').innerText(),/谁会在半年内走|谁该提拔/);
 await page.evaluate(()=>{const r=REPORTS.find(r=>r.name.startsWith('关键岗位单点风险'));AifleeReports.mount(r,reportDetailContext(r));});
 assert.doesNotMatch(await page.locator('.ar-main').innerText(),/0\.92/);
 await page.evaluate(()=>AifleeReports.mount(REPORTS[0],reportDetailContext(REPORTS[0])));
 await page.click('[data-ar="next"]');assert.match(await page.locator('.ar-position').innerText(),/2 \/ 196/);
 await page.click('[data-ar="prev"]');assert.match(await page.locator('.ar-position').innerText(),/1 \/ 196/);
 await page.locator('.ar-picker summary').click();await page.fill('#ar-search','薪酬');
 assert((await page.locator('.ar-results button').count())>0);
 await page.locator('.ar-results button').first().click();assert.match(await page.locator('.ar-print-meta').innerText(),/薪酬/);
 await page.locator('.ar-toolbar [data-ar="evidence"]').click();assert(await page.locator('.ar-drawer-wrap').isVisible());
 await page.keyboard.press('Escape');assert(!(await page.locator('.ar-drawer-wrap').isVisible()));
 assert.equal(await page.evaluate(()=>document.body.style.overflow),'hidden');
 await page.locator('.ar-checks input').first().check();assert.match(await page.locator('.ar-review-state').innerText(),/1 \/ 5/);
 await page.click('[data-ar="next"]');assert.equal(await page.locator('.ar-checks input:checked').count(),0);
 const [download]=await Promise.all([page.waitForEvent('download'),page.locator('.ar-toolbar [data-ar="markdown"]').click()]);
 const md=fs.readFileSync(await download.path(),'utf8');assert.match(md,/未实测/);assert.match(md,/## 风险与边界/);
 await page.evaluate(()=>{window.print=()=>window.__printRequested=true});await page.locator('.ar-toolbar [data-ar="print"]').click();assert(await page.evaluate(()=>window.__printRequested));
 await page.emulateMedia({media:'print'});assert(await page.locator('.ar-print-meta').isVisible());
 await page.pdf({path:path.join(root,'screenshots/report-workspace-print.pdf'),format:'A4',printBackground:true});
 await page.emulateMedia({media:'screen'});
 await page.keyboard.press('Escape');assert.equal(await page.locator('#aiflee-report-workspace').count(),0);
 assert.equal(await page.evaluate(()=>document.body.style.overflow),'');
 assert.equal(await page.evaluate(()=>document.querySelector('section').inert),originalInert);
 for(const size of [{width:375,height:900},{width:768,height:1024},{width:844,height:390},{width:1440,height:1050}]){
  await page.setViewportSize(size);await page.evaluate(()=>AifleeReports.openSpec(PANO[0].items[0],PANO[0].name,{spec:SPEC[PANO[0].items[0].n]}));
  const bounds=await page.evaluate(()=>({doc:document.documentElement.scrollWidth,width:innerWidth,panel:document.querySelector('.ar-panel').scrollWidth,nav:document.querySelector('.ar-toolbar').getBoundingClientRect().height,scroll:document.querySelector('.ar-scroll').clientHeight}));
  assert(bounds.doc<=size.width+1,JSON.stringify({size,bounds}));assert(bounds.panel<=size.width+1,JSON.stringify({size,bounds}));assert(bounds.scroll>150,JSON.stringify({size,bounds}));
  await page.keyboard.press('Escape');
 }
 await page.emulateMedia({reducedMotion:'reduce'});await page.evaluate(()=>AifleeReports.openSpec(PANO[0].items[0],PANO[0].name,{spec:SPEC[PANO[0].items[0].n]}));
 assert.equal(await page.locator('.ar-main').evaluate(el=>getComputedStyle(el).animationName),'none');
 await page.keyboard.press('Escape');await page.emulateMedia({reducedMotion:'no-preference'});
 assert.deepEqual(errors,[]);
 const preview=await context.newPage();await preview.setViewportSize({width:1440,height:1050});await preview.goto('http://aiflee.test/app.html');await preview.waitForFunction(()=>window.AifleeReports);
 await preview.evaluate(()=>AifleeReports.openSpec(PANO[0].items[0],PANO[0].name,{spec:SPEC[PANO[0].items[0].n]}));
 await preview.screenshot({path:path.join(root,'screenshots/report-workspace-desktop.png')});
 await preview.setViewportSize({width:375,height:900});await preview.screenshot({path:path.join(root,'screenshots/report-workspace-mobile.png')});
 await preview.setViewportSize({width:844,height:390});await preview.screenshot({path:path.join(root,'screenshots/report-workspace-landscape.png')});
 await preview.close();
 const catalog=await page.evaluate(()=>REPORTS.map(r=>{const c=reportDetailContext(r);return {id:'report:'+r.key,title:r.name,category:c.category,kind:'report',report:r,item:c.item,spec:c.spec,objName:c.objName};}).concat(PANO.flatMap(c=>c.items.map((item,i)=>({id:'spec:'+c.key+':'+i,title:item.n,category:c.name,kind:'spec',item,spec:SPEC[item.n]||{}})))));
 const offlinePath=require('./build-report-preview.cjs')(catalog,root);
 const offline=await context.newPage();offline.on('pageerror',e=>errors.push(e.message));await offline.goto(require('node:url').pathToFileURL(offlinePath).href);
 assert.equal(await offline.locator('.preview-card').count(),196);await offline.click('#preview-open');assert.equal(await offline.locator('.ar-section').count(),12);
 for(const [name,size] of [['desktop',{width:1440,height:1050}],['mobile',{width:375,height:900}],['landscape',{width:844,height:390}]]){await offline.setViewportSize(size);await offline.screenshot({path:path.join(root,'screenshots/report-workspace-'+name+'.png'),animations:'disabled'});}
 await offline.keyboard.press('Escape');await offline.fill('#preview-search','招聘');assert((await offline.locator('.preview-card').count())>0);await offline.close();
 for(const file of ['insight-report.html','talent-report.html']){
  const standalone=await context.newPage();standalone.on('pageerror',e=>errors.push(e.message));await standalone.goto('http://aiflee.test/'+file);await standalone.waitForSelector('.arp-chapters a');
  assert.equal(await standalone.locator('.arp-pages a[aria-current="page"]').count(),1);
  for(const size of [{width:375,height:900},{width:844,height:390},{width:1440,height:1050}]){await standalone.setViewportSize(size);assert(await standalone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),file+' overflow '+size.width);}
  await standalone.locator('.arp-chapters a').nth(1).click();assert.equal(await standalone.locator('.arp-chapters a[aria-current="location"]').count(),1);
  await standalone.screenshot({path:path.join(root,'screenshots/'+file.replace('.html','')+'-navigation.png')});await standalone.close();
 }
 assert.deepEqual(errors,[]);await context.close();
 console.log('PASS: offline preview 196 entries; both independent report pages navigation and 375/844/1440 layouts (talent source API intentionally unavailable).');
 console.log('PASS: 196 exact entries / 14 categories / 12 detailed sections each; safety overrides; selector, prev-next, drawer, local checks, Markdown, print, 4 viewport sizes, reduced-motion, no JS errors.');
 console.log('MIN_CONTENT_CHARACTERS:',Math.min(...coverage.map(e=>e.length)));console.log('NOT TESTED: source APIs, real model, production auth, deployment or business effect.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
