const $=(s)=>document.querySelector(s); let T='';
async function login(){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:'E002',password:'aiflee-E002'})});const d=await r.json();if(!r.ok)throw new Error(d.error);T=d.token;}
const get=async u=>{const r=await fetch(u,{headers:{'x-platform-token':T}});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
(async()=>{
  await login();
  const A=await fetch('/agents-data.json').then(r=>r.json());
  const S=(await get('/api/platform/pipeline')).stats;
  $('#kpis').innerHTML=[['文档',S.documents],['分块',S.chunks],['向量',S.vectors],['覆盖',(S.chunks?S.vectors/S.chunks*100:0).toFixed(0)+'%'],['Agent',A.agents.length],['模块',A.coverage.modules]]
    .map(([a,b])=>`<div><b>${typeof b==='number'?b.toLocaleString():b}</b><span>${a}</span></div>`).join('');
  const order=['接入','解析','清洗','分块','向量化','图谱化','索引','检索','排序'];
  const byStage=order.map(s=>({s,agents:A.agents.filter(a=>a.stage===s)}));
  const extra=A.agents.filter(a=>!order.includes(a.stage));
  $('#lane').innerHTML=byStage.map(({s,agents})=>`<div class="stage"><h3>${s}</h3>${agents.map(a=>`<div class="agent" title="${a.checkpoint}"><span class="lvl">${a.autonomy}</span><b>${a.id}</b><span>${a.name}</span></div>`).join('')||'<div style="font-size:9px;color:#4b5b74">—</div>'}</div>`).join('')+(extra.length?`<div class="stage"><h3>治理/运维</h3>${extra.map(a=>`<div class="agent"><span class="lvl">${a.autonomy}</span><b>${a.id}</b><span>${a.name}</span></div>`).join('')}</div>`:'');
  $('#rows').innerHTML=A.agents.map(a=>`<tr><td><b>${a.id}</b></td><td>${a.stage}</td><td>${a.modules.join(',')}</td><td>${a.reads.join(' / ')}</td><td>${a.writes.join(' / ')}</td><td>${a.autonomy}</td><td>${a.checkpoint}</td><td>${a.fail}</td></tr>`).join('');
  $('#vis').innerHTML=A.stageVisuals.map(v=>`<tr><td>${v.stage}</td><td>${v.show.join(' · ')}</td><td>${v.metric}</td></tr>`).join('');
})().catch(e=>{document.querySelector('.wrap').innerHTML='<div class="panel">加载失败：'+e.message+'</div>';});
