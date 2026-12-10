const $ = (s)=>document.querySelector(s); let T='';
async function login(){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:'E002',password:'aiflee-E002'})});const d=await r.json();if(!r.ok)throw new Error(d.error);T=d.token;}
const get=async u=>{const r=await fetch(u,{headers:{'x-platform-token':T}});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
(async()=>{
  await login();
  const [f,c,ref,roles,pos]=await Promise.all(['?view=overview','?view=campus','?view=referral','?view=ai-roles','?view=positions'].map(v=>get('/api/platform/hiring'+v)));
  const fu=f.funnel;
  $('#top').innerHTML=[['候选人',fu.total.toLocaleString()],['已录用',fu.hired.toLocaleString()],['Offer 接受率',(fu.offerAcceptRate*100).toFixed(1)+'%']].map(([a,b])=>`<div class="panel"><div class="big">${b}</div><div style="font-size:11px;color:#7b8494">${a}</div></div>`).join('');
  const max=Math.max(...fu.stages.map(s=>s.count),1);
  $('#funnel').innerHTML=fu.stages.map(s=>`<tr><td>${s.stage}</td><td>${s.count.toLocaleString()}</td><td><div class="bar" style="width:90px"><i style="width:${(s.count/max*100).toFixed(0)}%"></i></div></td></tr>`).join('');
  $('#accept').textContent=`Offer 接受率 ${(fu.offerAcceptRate*100).toFixed(1)}%`;
  $('#campus').innerHTML=c.events.map(e=>`<tr><td>${e.school}</td><td>${e.city}</td><td>${e.applicants}</td><td>${e.offers}</td></tr>`).join('');
  $('#campusSum').textContent=`校招候选人 ${c.candidates.toLocaleString()} · 录用 ${c.hired} · 转化率 ${(c.conversion*100).toFixed(1)}%`;
  $('#refKpi').innerHTML=`<div class="big">${(ref.conversion*100).toFixed(1)}%</div><div style="font-size:11px;color:#7b8494">内推转化率（${ref.hired}/${ref.total}）</div><div style="font-size:12px;margin-top:8px">已发奖励 ¥${ref.rewardPaid.toLocaleString()}</div>`;
  $('#refBar').innerHTML=ref.byStatus.map(s=>`<div style="font-size:12px;margin:4px 0"><span class="chip">${s.status}</span>${s.c}</div>`).join('');
  const r=roles.aiRoles||roles;
  const periods=Object.keys(r.snapshots||{}).sort();
  $('#roles').innerHTML=periods.slice(-4).map(p=>`<div style="font-size:12px;margin:6px 0"><b>${p}</b> ` + r.snapshots[p].map(x=>`<span class="chip">${x.role} AI ${x.ai} / 人 ${x.human}</span>`).join('') + '</div>').join('');
  const ps=pos.positions||pos;
  $('#positions').innerHTML=(ps.positions||ps).map(j=>`<tr><td>${j.title}</td><td>${j.family}</td><td>${j.level}</td><td>${j.headcount}</td><td>${j.status}</td><td>${j.org||''}</td></tr>`).join('');
})().catch(e=>{document.querySelector('main').innerHTML=`<p>加载失败：${e.message}</p>`;});
