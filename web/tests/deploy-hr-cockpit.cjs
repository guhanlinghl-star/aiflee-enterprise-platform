'use strict';
// Deploy only this module and additive navigation changes; never replace unrelated source work.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source=path.resolve(__dirname,'..'),site='/Users/ghl/Library/Application Support/AIFLEE/site';
const version='20261110-hc1';
function section(html,id,optional=false){
 const pattern=new RegExp('<section\\b[^>]*\\bid="'+id+'"[^>]*>');const first=pattern.exec(html);
 if(!first){if(optional)return null;throw Error('Section missing: '+id);}
 const tags=/<\/?section\b[^>]*>/g;tags.lastIndex=first.index;let depth=0,m;
 while((m=tags.exec(html))){depth+=m[0].startsWith('</')?-1:1;if(depth===0)return{start:first.index,end:tags.lastIndex,text:html.slice(first.index,tags.lastIndex)};}
 throw Error('Unbalanced section: '+id);
}
const target=path.join(site,'app.html'),shell=path.join(site,'lib/app-shell.js');
const original=fs.readFileSync(target,'utf8'),oldShell=fs.readFileSync(shell,'utf8');
const srcHtml=fs.readFileSync(path.join(source,'app.html'),'utf8'),fresh=section(srcHtml,'cockpit');
for(const id of ['hcKpis','hcBuFilter','hcDetail','hcNine','hcRegions','hcBudget'])assert(fresh.text.includes('id="'+id+'"'),'Missing '+id);
let updated=original,previous=section(original,'cockpit',true);
if(previous)updated=original.slice(0,previous.start)+fresh.text+original.slice(previous.end);
else{const anchor=section(original,'sandbox');updated=original.slice(0,anchor.start)+fresh.text+'\n\n'+original.slice(anchor.start);}
if(!updated.includes('href="#cockpit" data-mod="cockpit"')){
 const nav='      <a href="#panorama" data-mod="panorama"><em>08</em>报告全景</a>';
 assert(updated.includes(nav),'Live navigation anchor missing');updated=updated.replace(nav,nav+'\n      <a href="#cockpit" data-mod="cockpit"><em>09</em>人力驾驶舱</a>');
}
const css='<link rel="stylesheet" href="/lib/hr-cockpit.css?v='+version+'">';
const js='<script src="/lib/hr-cockpit.js?v='+version+'"></script>';
updated=updated.includes('/lib/hr-cockpit.css')?updated.replace(/<link[^>]*href="\/lib\/hr-cockpit\.css[^>]*>/,css):updated.replace('</head>',css+'\n</head>');
updated=updated.includes('/lib/hr-cockpit.js')?updated.replace(/<script src="\/lib\/hr-cockpit\.js[^>]*><\/script>/,js):updated.replace('</body>',js+'\n</body>');
updated=updated.replace(/\/lib\/app-shell\.js\?[^"\s]+/g,'/lib/app-shell.js?v='+version);
let newShell=oldShell;
if(!newShell.includes("id:'cockpit'")){
 const a="    { id:'panorama', label:'报告全景', short:'全景', icon:'map' }";
 assert(newShell.includes(a),'Live shell module anchor missing');newShell=newShell.replace(a,a+",\n    { id:'cockpit', label:'人力资源驾驶舱', short:'驾驶舱', icon:'gauge' }");
}
if(!newShell.includes('    gauge:'))newShell=newShell.replace('  const ICONS = {','  const ICONS = {\n    gauge:\'<path d="M4 19a10 10 0 1 1 16 0H4Z"/><path d="m12 13 5-5M6 11l1.5 1M12 5v2M18 11l-1.5 1"/><circle cx="12" cy="13" r="1.6"/>\',');
// Verify exact preservation of every existing module block.
for(const id of ['ask','data-assets','tags','people','talent','sandbox','reports','panorama'])assert.equal(section(updated,id).text,section(original,id).text,'Unrelated module changed: '+id);
assert.equal((updated.match(/id="cockpit"/g)||[]).length,1,'Only one cockpit module');
new Function(newShell);new Function(fs.readFileSync(path.join(source,'lib/hr-cockpit.js'),'utf8'));
if(!process.argv.includes('--apply')){console.log('VALIDATED: new module, additive navigation and preserved 8 existing modules. Use --apply to publish.');process.exit(0);}
const backup=path.join(source,'backups','hr-cockpit-'+new Date().toISOString().replace(/[:.]/g,'-'));
fs.mkdirSync(backup,{recursive:true});
for(const f of ['app.html','lib/app-shell.js','lib/hr-cockpit.css','lib/hr-cockpit.js']){
 const dest=path.join(site,f),save=path.join(backup,f);if(fs.existsSync(dest)){fs.mkdirSync(path.dirname(save),{recursive:true});fs.copyFileSync(dest,save);}
}
assert.equal(fs.readFileSync(target,'utf8'),original,'Concurrent live page changes; retry');
assert.equal(fs.readFileSync(shell,'utf8'),oldShell,'Concurrent live shell changes; retry');
for(const f of ['lib/hr-cockpit.css','lib/hr-cockpit.js'])fs.copyFileSync(path.join(source,f),path.join(site,f));
fs.writeFileSync(shell,newShell);fs.writeFileSync(target,updated);
console.log('DEPLOYED: HR cockpit + additive shell navigation; all existing modules preserved.');console.log('BACKUP:',backup);
