import assert from 'node:assert/strict';
import {chromium} from '/tmp/aiflee-report-qa/node_modules/playwright-core/index.mjs';
import {canonicalAppLocation} from '../lib/site-entry.mjs';
const base=process.env.TEST_BASE||'http://127.0.0.1:8797';
assert.equal(canonicalAppLocation('/index.html','?x=1'),'/?x=1');
assert.equal(canonicalAppLocation('/workbench'),null);
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,...(base.startsWith('https:')?{proxy:{server:'http://127.0.0.1:7897'}}:{}),args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
const context=await browser.newContext();const page=await context.newPage();const errors=[];
page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(60000);
try {
 await page.goto(base+'/login');await page.locator('input[type=password]').fill('1234');
 await Promise.all([page.waitForURL(base+'/',{waitUntil:'domcontentloaded'}),page.locator('button[type=submit]').click()]);
 await page.waitForFunction(()=>!document.documentElement.dataset.entryState&&document.querySelector('.module.on'));
 const releases=[];
 for(const path of ['/','/index.html','/app.html','/index.html?entry=test']) {
   for(let i=0;i<2;i++) {
    const r=await page.goto(base+path,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!document.documentElement.dataset.entryState&&document.querySelector('.module.on'));
    assert.equal(new URL(page.url()).pathname,'/');
    assert.match(await page.title(),/提问工作台/);
    assert.equal(await page.locator('.module.on').getAttribute('id'),'ask');
    const revision=r.headers()['x-aiflee-release'];assert.match(revision,/^[0-9a-f]{16}$/);releases.push(revision);
    assert.equal(r.headers()['cache-control'],'no-store');
   }
 }
 assert.equal(new Set(releases).size,1);
 for(const mod of ['ask','data-assets','people','reports','cockpit']) {
   await page.goto(base+'/?refresh='+mod+'#'+mod,{waitUntil:'domcontentloaded'});
   await page.waitForFunction(m=>document.documentElement.dataset.module===m&&!document.documentElement.dataset.entryState,mod);
   assert.equal(await page.locator('.module.on').getAttribute('id'),mod);
 }
 // Hold shell initialisation: old/uninitialised layout must stay concealed.
 let unblock;const gate=new Promise(resolve=>unblock=resolve);
 await page.route('**/lib/app-shell.js?*',async route=>{await gate;await route.continue();});
 // Change the query so this is a document navigation, not a same-document hash change.
 const navigation=page.goto(base+'/?boot=delayed#reports',{waitUntil:'domcontentloaded'});
 try {
   await page.waitForFunction(()=>document.documentElement.dataset.entryState==='loading'&&!!document.getElementById('deck'));
   assert.equal(await page.locator('#deck').evaluate(e=>getComputedStyle(e).visibility),'hidden');
 } finally {unblock();}
 await navigation;
 await page.waitForFunction(()=>!document.documentElement.dataset.entryState&&document.documentElement.dataset.module==='reports');
 await page.unroute('**/lib/app-shell.js?*');
 // Explicit legacy workbench remains accessible, but never a homepage fallback.
 const legacy=await context.request.get(base+'/workbench');assert.equal(legacy.status(),200);assert.match(await legacy.text(),/AI 工作台 · Harness/);
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({base,refreshes:releases.length,release:releases[0],aliases:'canonical root',hashModules:5,delayedShell:'concealed until ready',legacy:'explicit /workbench only',errors}));
} finally {await browser.close();}
