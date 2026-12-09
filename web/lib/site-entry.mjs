// Canonical app entry: content-address local assets and conceal the uninitialised shell.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve, sep} from 'node:path';

export async function prepareAppHTML(source, root) {
  let html = Buffer.isBuffer(source) ? source.toString('utf8') : String(source);
  const matches = [...html.matchAll(/\b(src|href)="((?:\/?(?:lib|vendor|data)\/)[^"?#]+\.(?:js|css))(?:\?[^"#]*)?"/g)];
  const versions = await Promise.all(matches.map(async m => {
    const file = resolve(root, m[2].replace(/^\//, ''));
    if (!file.startsWith(resolve(root) + sep)) return null;
    try { return createHash('sha256').update(await readFile(file)).digest('hex').slice(0,16); }
    catch { return null; }
  }));
  matches.forEach((m,i) => {
    if (versions[i]) html = html.replace(m[0], `${m[1]}="${m[2]}?v=${versions[i]}"`);
  });
  const revision = createHash('sha256').update(html).digest('hex').slice(0,16);
  const boot = `<meta name="aiflee-release" content="${revision}">
<style id="aiflee-entry-guard">
html[data-entry-state="loading"] body > *,html[data-entry-state="failed"] body > *{visibility:hidden!important}
html[data-entry-state] body::before{position:fixed;inset:0;display:grid;place-content:center;z-index:2147483647;background:#f4f7fb;color:#34455c;font:15px/1.8 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;text-align:center;white-space:pre-wrap}
html[data-entry-state="loading"] body::before{content:"正在加载 AI 人力资源工作台…"}
html[data-entry-state="failed"] body::before{content:"工作台资源未完整加载。\\A请检查网络后刷新；不会切换到旧版界面。"}
</style>
<script id="aiflee-entry-bootstrap">
(()=>{
 const root=document.documentElement;root.dataset.entryState='loading';
 const ready=()=>{if(root.dataset.module&&document.querySelector('.module.on')){delete root.dataset.entryState;observer.disconnect();clearTimeout(timer);return true;}return false;};
 const observer=new MutationObserver(ready);observer.observe(root,{attributes:true,attributeFilter:['data-module']});
 const timer=setTimeout(()=>{if(!ready())root.dataset.entryState='failed';},20000);
 document.addEventListener('DOMContentLoaded',ready,{once:true});
})();
</script>`;
  html = html.replace('</head>', `${boot}\n</head>`);
  return {body: Buffer.from(html), revision};
}
export function canonicalAppLocation(pathname, search = '') {
  return pathname === '/index.html' || pathname === '/app.html' ? '/' + search : null;
}
