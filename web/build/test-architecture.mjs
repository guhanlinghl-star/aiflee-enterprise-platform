import {chromium} from '/tmp/aiflee-report-qa/node_modules/playwright-core/index.mjs';
import {fileURLToPath} from 'node:url';
const base=process.env.TEST_BASE||'http://127.0.0.1:8797';
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,...(base.startsWith('https:')?{proxy:{server:process.env.HTTPS_PROXY||'http://127.0.0.1:7897'}}:{}),args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
const ctx=await browser.newContext({viewport:{width:1440,height:1100}}),page=await ctx.newPage(),errors=[];
page.setDefaultTimeout(60000);page.on('pageerror',e=>errors.push(e.message));
const shot=async(name,sel)=>{await page.evaluate(s=>{const mod=document.querySelector('.module.on')||document.getElementById('data-assets');const el=s?document.querySelector(s):null;mod.scrollTop=el?Math.max(0,el.getBoundingClientRect().top-mod.getBoundingClientRect().top+mod.scrollTop-70):0;},sel||null);await page.waitForTimeout(220);await page.screenshot({path:fileURLToPath(new URL('../screenshots/'+name+'.png',import.meta.url))});};
try{
 await page.goto(base+'/login',{waitUntil:'domcontentloaded'});await page.locator('input[type=password]').fill('1234');await Promise.all([page.waitForURL(base+'/',{waitUntil:'domcontentloaded'}),page.locator('button[type=submit]').click()]);
 await page.locator('[data-archmode=organization]').waitFor({state:'attached'});
 if(await page.locator('[data-mod="data-assets"]').count())await page.locator('[data-mod="data-assets"]').first().click();
 await page.locator('[data-dwtab=knowledge]').click();
 if(await page.locator('.arch-tree button').count()!==147)throw new Error('organization tree incomplete');
 const root=await page.locator('.arch-metrics').innerText();if(!root.includes('3,000'))throw new Error('population aggregate missing');await shot('organization-architecture');
 const before=await page.locator('.arch-detail h3').innerText();await page.locator('.arch-canvas [data-org]').last().click();const after=await page.locator('.arch-detail h3').innerText();if(before===after)throw new Error('organization drilldown failed');
 await page.locator('[data-archmode=workforce]').click();await page.locator('.arch-treemap').waitFor();await shot('workforce-architecture','.arch-detail');
 await page.locator('[data-archmode=events]').click();await page.locator('.arch-event').first().waitFor();if(await page.locator('.arch-event').count()!==600)throw new Error('event sample missing');
 await page.locator('#archEventType').selectOption('job-change');if(await page.locator('.arch-event').count()!==120)throw new Error('event filter not 120');
 await shot('person-organization-events','#archBody');
 await page.locator('.arch-event').nth(1).click();if(!(await page.locator('.arch-detail').innerText()).includes('源表'))throw new Error('event evidence missing');await shot('event-evidence','.arch-detail');
 await page.locator('[data-dwtab=lineage]').click();if(await page.locator('.board').count()!==6)throw new Error('data boards missing');await page.locator('[data-board=org]').click();
 if(await page.locator('.board-join').count()===0)throw new Error('join fields missing');
 await page.locator('#boardDetail details').first().locator('summary').click();if(await page.locator('#boardDetail details[open] .arch-table tbody tr').count()===0)throw new Error('source field table missing');await shot('data-domain-boards','#boardDetail');
 await page.locator('[data-dwtab=catalog]').click();await page.locator('[data-lineage]').click();if(await page.locator('.board').count()!==6)throw new Error('asset detail lineage did not open rich map');
 await page.setViewportSize({width:390,height:844});await shot('data-domain-boards-mobile','#boardDetail');const mobile=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));if(mobile.scroll>391)throw new Error('mobile overflow '+JSON.stringify(mobile));
 await page.locator('[data-dwtab=knowledge]').click();await page.locator('[data-archmode=organization]').click();await shot('organization-architecture-mobile');
 await page.locator('[data-archmode=events]').click();await shot('person-organization-events-mobile','#archBody');
 console.log(JSON.stringify({base,organizations:147,population:3000,events:600,boards:6,drilldown:[before,after],mobile,errors}));if(errors.length)throw new Error(errors.join(';'));
}finally{await browser.close();}
