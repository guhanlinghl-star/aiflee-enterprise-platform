const $ = (s) => document.querySelector(s);
let T = '';
async function login(){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:'E002',password:'aiflee-E002'})});const d=await r.json();if(!r.ok)throw new Error(d.error);T=d.token;}
const get=async u=>{const r=await fetch(u,{headers:{'x-platform-token':T}});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
(async()=>{
  await login();
  const [over, psy, est] = await Promise.all([get('/api/platform/talent'), get('/api/platform/talent?view=psych'), get('/api/platform/talent?view=estimate')]);
  const scarcity = over.skills.reduce((n,x)=>n+ (x.holders||0), 0);
  $('#top').innerHTML = [
    ['技能标签', 57], ['员工画像', 11500], ['管理者', 1826],
  ].map(([a,b])=>`<div class="panel"><div class="big">${b.toLocaleString()}</div><div style="font-size:11px;color:#7b8494">${a}</div></div>`).join('');
  $('#skills').innerHTML = over.skills.map(x=>`<tr><td>${x.name}</td><td>${x.category}</td><td>${x.holders}</td><td>${x.avg_level ?? '-'}</td></tr>`).join('');
  $('#teams').innerHTML = (over.teams||[]).slice(0,8).map(t=>`<tr><td>${t.name||t.org_id}</td><td>${t.size}</td><td>${(t.skill_diversity*100).toFixed(0)}%</td><td>${t.risk_index}</td></tr>`).join('');
  $('#mgrs').innerHTML = (over.managers||[]).slice(0,8).map(m=>`<tr><td>${m.name||m.employee_id}</td><td>${m.span}</td><td>${m.team_size}</td><td>${(m.attrition*100).toFixed(1)}%</td></tr>`).join('');
  const max = Math.max(...(psy.mbti||[]).map(x=>x.c),1);
  $('#mbti').innerHTML = (psy.mbti||[]).slice(0,8).map(x=>`<div style="display:grid;grid-template-columns:52px 1fr 46px;gap:8px;align-items:center;font-size:12px;margin:5px 0"><span>${x.k}</span><div class="bar"><i style="width:${(x.c/max*100).toFixed(0)}%"></i></div><span>${x.c}</span></div>`).join('');
  const dist = (arr, label) => `<div style="font-size:11px;color:#6b7280;margin-top:8px">${label}</div><div class="tags">${(arr||[]).map(x=>`<span>${x.k} ${x.c}</span>`).join('')}</div>`;
  $('#misc').innerHTML = dist(psy.blood,'血型') + dist(psy.zodiac.slice(0,6),'星座（前 6）') + dist(psy.disc,'DISC');
  $('#est').innerHTML = (est.accuracy||[]).slice(0,8).map(x=>`<tr><td>${x.task_type}</td><td>${x.n}</td><td>${(x.mape*100).toFixed(1)}%</td></tr>`).join('');
})().catch(e=>{document.querySelector('main').innerHTML=`<p>加载失败：${e.message}</p>`;});
