const $ = (s) => document.querySelector(s);
let T = '';
async function login(){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:'E002',password:'aiflee-E002'})});const d=await r.json();if(!r.ok)throw new Error(d.error);T=d.token;}
const get=async u=>{const r=await fetch(u,{headers:{'x-platform-token':T}});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
const post=async(u,b)=>{const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json','x-platform-token':T},body:JSON.stringify(b)});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
(async()=>{
  await login();
  const s = await get('/api/platform/talent?view=strategy');
  const prog = new Map((s.wbs||[]).map(w=>[w.project_id, w.total? w.done/w.total : 0]));
  const risk = new Map();
  for (const r of s.risks||[]) if (r.level==='high') risk.set(r.project_id, (risk.get(r.project_id)||0)+r.c);
  const sand = document.querySelector('#sand');
  const items = (s.projects||[]).slice(0,28);
  const maxB = Math.max(...items.map(p=>p.budget),1);
  items.forEach((p,i)=>{
    const x = 8 + (i%7)*13 + (Math.floor(i/7)%2)*3;
    const y = 18 + Math.floor(i/7)*22;
    const el = document.createElement('div');
    el.className='node'+((risk.get(p.project_id)||0)>=2?' hi':'');
    el.style.left = x+'%'; el.style.top = y+'%';
    const pr = (prog.get(p.project_id)||0)*100;
    el.innerHTML = `<div class="plate"><div class="t">${p.name}</div><div class="m">${p.direction} · ${(p.budget/1e4).toFixed(0)}万</div><div class="bar"><i style="width:${pr.toFixed(0)}%"></i></div></div>`;
    el.title = `${p.name}\n预算 ${(p.budget/1e4).toFixed(0)} 万\n进度 ${pr.toFixed(0)}%\nKPI ${p.kpi}`;
    sand.appendChild(el);
  });
  $('#hud').innerHTML = `战役 ${s.projects.length} · 总预算 ${(s.totalBudget/1e8).toFixed(1)} 亿<br>在研 ${(s.byStatus.active||0)} · 完成 ${(s.byStatus.done||0)} · 团队 ${s.teams.length}`;
  $('#list').innerHTML = (s.projects||[]).slice(0,20).map(p=>`<tr><td>${p.name}</td><td>${p.direction}</td><td>${(p.budget/1e4).toFixed(0)} 万</td><td>${((prog.get(p.project_id)||0)*100).toFixed(0)}%</td><td>${risk.get(p.project_id)?`<span class="tag red">${risk.get(p.project_id)}</span>`:'<span class="tag green">低</span>'}</td></tr>`).join('');
  const sk = await get('/api/platform/talent?view=skills&limit=12');
  $('#skills').innerHTML = sk.supply.map((x,i)=>`<label class="tag" style="cursor:pointer"><input type="checkbox" value="${x.id}" ${i<3?'checked':''} style="vertical-align:middle"> ${x.name}</label>`).join('');
  $('#asm').onclick=async()=>{try{const picked=[...document.querySelectorAll('#skills input:checked')].map(i=>i.value);const r=await post('/api/platform/talent/assemble',{skills:picked,size:Number($('#size').value)});$('#team').textContent=JSON.stringify({coverage:r.coverage,avgScore:r.avgScore,hourlyCost:r.hourlyCost,team:r.team.map(t=>({name:t.name,matched:t.matched,level:t.avg_level,cost:t.costPerHour}))},null,1);}catch(e){$('#team').textContent='失败：'+e.message;}};
  $('#est').onclick=async()=>{try{const r=await post('/api/platform/talent/estimate',{taskType:$('#tt').value,complexity:$('#cx').value});$('#estout').textContent=JSON.stringify(r,null,1);}catch(e){$('#estout').textContent='失败：'+e.message;}};
})().catch(e=>{document.querySelector('main').innerHTML=`<p style="padding:20px;color:#ff9a8f">加载失败：${e.message}</p>`;});
