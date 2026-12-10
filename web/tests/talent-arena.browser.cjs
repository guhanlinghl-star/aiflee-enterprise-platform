// 人才沙盘 3D 项目泳道端到端验收。默认拦截本地源文件；SANDBOX_LIVE=1 + AIFLEE_PASSWORD 验收运行中站点。
const {chromium}=require('/tmp/aiflee-report-qa/node_modules/playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const root=path.resolve(__dirname,'..'),shots=path.join(root,'screenshots');
const ORIGIN='http://127.0.0.1:8797';
async function prepare(context){
 if(process.env.SANDBOX_LIVE==='1'){
  assert(process.env.AIFLEE_PASSWORD,'AIFLEE_PASSWORD required');
  const login=await context.request.post(ORIGIN+'/api/login',{form:{password:process.env.AIFLEE_PASSWORD}});
  assert(login.ok()&&!new URL(login.url()).pathname.startsWith('/login'),'login must succeed');
  return;
 }
 await context.route(ORIGIN+'/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname.startsWith('/api/'))return route.fulfill({status:200,contentType:'application/json',body:'{}'});
  const file=path.resolve(root,url.pathname==='/'?'app.html':decodeURIComponent(url.pathname).slice(1));
  if(!file.startsWith(root+path.sep))return route.abort();
  try{const body=await fs.readFile(file);await route.fulfill({status:200,body,contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream'});}
  catch{await route.fulfill({status:404,body:'missing'});}
 });
}
async function open(page){
 await page.goto(ORIGIN+'/#sandbox');
 await page.waitForFunction(()=>window.talentArena&&document.querySelectorAll('.ta-name').length===12);
 await page.addStyleTag({content:'html{scroll-behavior:auto!important}.rv{opacity:1!important;transform:none!important;transition:none!important}'});
 await page.waitForFunction(()=>window.talentArena.layout().width===Math.max(320,Math.floor(document.getElementById('taCanvasWrap').clientWidth)));await page.waitForTimeout(200);
}
const teamOf=(page,id)=>page.evaluate(id=>window.talentArena.model.teamOf(window.talentArena.state,id,window.talentArena.state.month),id);
async function layoutIssues(page){
 return page.evaluate(()=>{
  const nodes=[...document.querySelectorAll('.ta-name,.ta-head,.ta-axis-month,.ta-axis-obs,.ta-band')].filter(n=>n.getClientRects().length&&getComputedStyle(n).display!=='none'&&getComputedStyle(n).visibility!=='hidden');
  const out=[];
  nodes.forEach(n=>{if(n.scrollHeight>n.clientHeight+1&&!n.classList.contains('ta-band'))out.push('clipped '+n.className+' '+n.textContent);});
  const headEdge=Math.max(...[...document.querySelectorAll('.ta-heads')].map(h=>h.getBoundingClientRect().right));
  const text=nodes.filter(n=>!n.classList.contains('ta-band')&&!(n.closest('.ta-overlay')&&n.getBoundingClientRect().right<=headEdge+1));
  // 被固定表头遮住的滚动内容不计入；部分露出的姓名仍须完整不重叠
  text.forEach(n=>{if(n.closest('.ta-overlay')){const r=n.getBoundingClientRect();if(r.left<headEdge-1&&r.right>headEdge+1)out.push('half-hidden '+n.textContent);}});
  for(let i=0;i<text.length;i++)for(let j=i+1;j<text.length;j++){
   const a=text[i].getBoundingClientRect(),b=text[j].getBoundingClientRect();
   if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)out.push('overlap '+text[i].textContent+' / '+text[j].textContent);
  }
  // 姓名必须位于自己小人的正上方（与 3D 投影一致）
  document.querySelectorAll('.ta-name').forEach(n=>{const p=window.talentArena.figureClient(n.dataset.personId),r=n.getBoundingClientRect();if(!p||Math.abs((r.left+r.right)/2-p.x)>3||r.bottom>p.y)out.push('detached '+n.textContent);});
  return out;
 });
}
async function shot(page,file,selector){
 const css=await page.addStyleTag({content:'#masthead,header.site-nav,.mobile-tabbar,nav.tabbar{visibility:hidden!important}'});
 const vp=page.viewportSize(),h=await page.locator(selector).evaluate(n=>n.getBoundingClientRect().height);
 await page.setViewportSize({width:vp.width,height:Math.ceil(h)+80});await page.waitForTimeout(250);
 await page.locator(selector).evaluate(n=>n.scrollIntoView({block:'center'}));await page.waitForTimeout(150);
 await page.locator(selector).screenshot({path:path.join(shots,file)});
 await page.setViewportSize(vp);await css.evaluate(n=>n.remove());await page.waitForTimeout(150);
}
async function mouseDrag(page,from,to){
 await page.mouse.move(from.x,from.y);await page.mouse.down();
 await page.mouse.move(from.x+12,from.y+6,{steps:4});
 await page.mouse.move(to.x,to.y,{steps:12});await page.mouse.move(to.x+2,to.y+1);await page.mouse.up();
}
(async()=>{
 const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});await prepare(context);
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await open(page);
  assert.equal(await page.evaluate(()=>window.talentArena.mode),'3d','WebGL 3D mode');
  assert.equal(await page.locator('.ta-zone').count(),3);
  assert.equal(await page.locator('.ta-zone-row').count(),6);
  assert.equal(await page.locator('.ta-head').count(),7);
  assert.equal(await page.locator('.ta-person').count(),12);
  assert.equal(await page.locator('.ta-axis-month').count(),12);
  assert.match(await page.locator('#taStats').innerText(),/人员缺口[\s\S]*技能预警[\s\S]*编队健康度/);
  assert.equal(await page.locator('#taAlertTabs .ta-chip').count(),5);
  assert(await page.locator('.ta-alert').count()>=5,'alerts listed');
  assert.match(await page.locator('#taAlerts').innerText(),/智能助手攻坚队 人员缺口 1 FTE/);
  assert.equal(await page.locator('#taMatrix .ta-cell').count(),72);
  assert.equal(await page.locator('#taMatrix .ta-cell.is-current').count(),12);
  assert.equal(await page.locator('.ta-trend-col').count(),12);
  assert.equal(await page.locator('.ta-sch-row:not(.is-head)').count(),12);
  assert.equal(await page.locator('.ta-sch-cell').count(),144);
  assert(await page.locator('.ta-head-alert').count()>=3,'lane alert badges');
  assert.equal(await page.locator('.ta-person .ta-fit').count(),12);
  assert.equal(await page.locator('.ta-name').first().evaluate(n=>n.textContent.length<=3),true,'figure labels show the name only');
  await page.locator('#taBoard').scrollIntoViewIfNeeded();
  assert.deepEqual(await layoutIssues(page),[],'desktop layout');
  await shot(page,'talent-arena-desktop.png','.ta-workspace');
  await shot(page,'talent-arena-map.png','.ta-map');
  // 1) 左侧人员卡拖入编队名称
  const before=await page.evaluate(()=>JSON.stringify(window.talentArena.state.assign));
  let src=await page.locator('.ta-person[data-person-id="e01"]').boundingBox(),dst=await page.locator('.ta-head[data-team="copilot"]').boundingBox();
  await page.locator('.ta-person[data-person-id="e01"]').scrollIntoViewIfNeeded();src=await page.locator('.ta-person[data-person-id="e01"]').boundingBox();
  await page.mouse.move(src.x+40,src.y+20);await page.mouse.down();await page.mouse.move(src.x+55,src.y+28,{steps:4});
  await page.locator('.ta-head[data-team="copilot"]').hover();dst=await page.locator('.ta-head[data-team="copilot"]').boundingBox();
  await page.mouse.move(dst.x+60,dst.y+20,{steps:6});await page.mouse.up();
  assert.equal(await teamOf(page,'e01'),'copilot','pool card dropped onto team');
  assert.equal(await page.evaluate(()=>window.talentArena.state.assign[12].e01),'copilot','forward scope keeps later months');
  assert.equal(await page.evaluate(()=>window.talentArena.state.assign[5].e01),'recommend','earlier months untouched');
  await page.locator('#taUndo').click();
  assert.equal(await page.evaluate(()=>JSON.stringify(window.talentArena.state.assign)),before,'undo restores');
  // 2) 直接拖动 3D 小人换泳道
  await page.locator('#taBoard').scrollIntoViewIfNeeded();
  const fig=await page.evaluate(()=>window.talentArena.figureClient('e02')),lane=await page.evaluate(()=>window.talentArena.laneClient('data',2));
  await mouseDrag(page,fig,lane);
  assert.equal(await teamOf(page,'e02'),'data','3D figure dragged into data lane');
  assert.match(await page.locator('#taStatus').innerText(),/陈望 已调入「数据基石队」/);
  assert.deepEqual(await layoutIssues(page),[],'layout after drag');
  assert.match(await page.locator('.ta-name[data-person-id="e02"]').getAttribute('class'),/is-t-risk/,'mismatch flagged on the figure label');
  assert.equal(await page.locator('.ta-alert',{hasText:'陈望 技能错配'}).count(),1,'skill mismatch alert');
  assert.match(await page.locator('.ta-person[data-person-id="e02"] .ta-fit').innerText(),/匹配 40/);
  // 3) 点击团队名称查看名单，并用名单调入
  await page.locator('.ta-head[data-team="cloud"] .ta-team').click();
  const roster=page.locator('#taRoster');
  assert.equal(await roster.isVisible(),true);
  assert.match(await roster.innerText(),/云盾保障队[\s\S]*程屿[\s\S]*宋澈/);
  await roster.locator('select').selectOption('e10');await roster.locator('.ta-mini.is-primary').click();
  assert.equal(await teamOf(page,'e10'),'cloud');
  assert.match(await roster.innerText(),/温言[\s\S]*跨岗支援/);
  await shot(page,'talent-arena-roster.png','.ta-stage');
  await roster.locator('li',{hasText:'温言'}).getByRole('button',{name:/移至机动待命池/}).click();
  assert.equal(await teamOf(page,'e10'),'bench');
  assert.equal(await page.locator('.ta-name[data-person-id="e10"]').count(),1,'bench member still shown on the bench lane');
  await page.keyboard.press('Escape');assert.equal(await roster.isVisible(),false);
  // 4) 非拖拽：点选人员再点泳道
  await page.locator('.ta-person[data-person-id="e05"]').click();
  assert.equal(await page.locator('.ta-person[data-person-id="e05"]').getAttribute('aria-pressed'),'true');
  await page.locator('.ta-head[data-team="recommend"] .ta-team').click();
  assert.equal(await teamOf(page,'e05'),'recommend');
  // 5) 仅本月范围 + 月份推演
  await page.locator('#taScope button[data-scope="month"]').click();
  await page.evaluate(()=>window.talentArena.moveTo('e11','console'));
  assert.equal(await page.evaluate(()=>window.talentArena.state.assign[7].e11),'cloud','month scope keeps other months');
  await page.locator('#taMonth').fill('9');await page.locator('#taMonth').dispatchEvent('input');
  assert.match(await page.locator('#taMonthLabel').innerText(),/9 月 · 计划/);
  assert.match(await page.locator('.ta-head[data-team="customer"]').innerText(),/已结项/);
  assert.equal(await page.locator('.ta-axis-month.is-current').innerText(),'9月');
  assert.deepEqual(await layoutIssues(page),[],'layout month 9');
  // 6) 视角旋转后文字仍不重叠
  await page.locator('#taBoard').scrollIntoViewIfNeeded();
  const empty=await page.evaluate(()=>window.talentArena.laneClient('bench',11));
  await mouseDrag(page,{x:empty.x,y:empty.y},{x:empty.x+90,y:empty.y-40});
  assert.deepEqual(await layoutIssues(page),[],'layout after orbit');
  await page.locator('#taResetPlan').click();await page.locator('#taResetView').click();
  await shot(page,'talent-arena-insights.png','.ta-insights');
  // 7) 空闲预警一键处理、智能补位、矩阵调入、人员筛选
  await page.locator('#taScope button[data-scope="forward"]').click();
  await page.evaluate(()=>window.talentArena.setMonth(10));
  await page.locator('#taAlertTabs .ta-chip[data-filter="idle"]').click();
  const idleAlert=page.locator('.ta-alert',{hasText:'陈望 空转'});
  assert.match(await idleAlert.innerText(),/建议支援 增长实验队/);
  await idleAlert.getByRole('button',{name:/处理预警/}).click();
  assert.equal(await teamOf(page,'e02'),'console','one-click alert fix');
  await page.locator('#taUndo').click();assert.equal(await teamOf(page,'e02'),'recommend');
  await page.locator('#taAutoFill').click();
  assert.match(await page.locator('#taStatus').innerText(),/智能补位完成 1 项：陈望 → 增长实验队/);
  assert.equal(await page.evaluate(()=>window.talentArena.model.summary(window.talentArena.state,10).gap),0);
  await page.locator('#taUndo').click();
  await page.locator('#taMatrix .ta-cell[data-person-id="e05"][data-team="console"]').click();
  assert.equal(await teamOf(page,'e05'),'console','matrix click deploys');
  await page.locator('#taPoolFilter .ta-chip[data-filter="idle"]').click();
  assert.deepEqual(await page.locator('.ta-person').evaluateAll(n=>n.map(x=>x.dataset.personId)),['e01','e02']);
  await page.locator('#taPoolFilter .ta-chip[data-filter="all"]').click();
  await page.locator('.ta-trend-col').nth(5).click();
  assert.match(await page.locator('#taMonthLabel').innerText(),/6 月/);
  await page.locator('#taResetPlan').click();
  // 7) 响应式：页面不横向溢出，标签无重叠
  for(const width of [1280,1024,768,375]){
   await page.setViewportSize({width,height:900});await page.waitForTimeout(250);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page overflow '+width);
   assert.deepEqual(await layoutIssues(page),[],'layout '+width);
  }
  await shot(page,'talent-arena-mobile.png','.ta-stage');
  await page.setViewportSize({width:1440,height:1000});
  // 8) 无 WebGL 回落
  const flat=await context.newPage();
  await flat.addInitScript(()=>{const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){return /webgl/.test(t)?null:get.call(this,t,...a)};});
  flat.on('pageerror',e=>errors.push('fallback: '+e.message));
  await open(flat);
  assert.equal(await flat.evaluate(()=>window.talentArena.mode),'2d');
  assert.deepEqual(await layoutIssues(flat),[],'fallback layout');
  await flat.close();
  assert.deepEqual(errors,[]);
  console.log('PASS talent arena: alerts/skill matrix/year trend/schedule heatmap, one-click fix, auto-fill, matrix deploy, pool idle filter; 3 strategy zones, 6 project lanes + bench, 12 named figures; pool→team drag, 3D figure drag, click-select deploy, roster open/add/remove, undo, month/forward scopes, month browsing, orbit, 1440/1280/1024/768/375 zero text overlap, WebGL fallback, no page errors.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
