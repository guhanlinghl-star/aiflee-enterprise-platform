import {readFile,stat} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=resolve(process.argv[2]||fileURLToPath(new URL('..',import.meta.url)));
const html=await readFile(resolve(root,'app.html'),'utf8');
const refs=[...new Set([...html.matchAll(/\b(?:src|href)="((?:\/?(?:lib|vendor|data)\/)[^"?#]+\.(?:js|css))(?:\?[^"#]*)?"/g)].map(m=>m[1]))];
for(const ref of refs){
 const file=resolve(root,ref.replace(/^\//,''));
 if(!file.startsWith(root+sep))throw new Error('Invalid release asset: '+ref);
 const info=await stat(file).catch(()=>null);
 if(!info?.isFile())throw new Error('Release is incomplete; missing asset: '+ref);
 if(ref.endsWith('.js')){
  const r=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
  if(r.status!==0)throw new Error('Release script syntax failed: '+ref+'\n'+r.stderr);
 }
}
console.log('Release asset check passed: '+refs.length+' local scripts/styles');
