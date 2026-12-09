const $ = (s) => document.querySelector(s);
let T = '';
async function login(){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:'E002',password:'aiflee-E002'})});const d=await r.json();if(!r.ok)throw new Error(d.error);T=d.token;}
const get=async u=>{const r=await fetch(u,{headers:{'x-platform-token':T}});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
const post=async(u,b)=>{const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json','x-platform-token':T},body:JSON.stringify(b||{})});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
(async()=>{
  await login();
  const o = await get('/api/platform/org/ai-native');
  $('#layers').innerHTML = o.form.layers.map((l,i)=>`<div class="layer"><h3>${i+1}. ${l.name}</h3><p>${l.holds} · ${l.count} · 权力：${l.authority}</p></div>`).join('');
  $('#agents').innerHTML = o.definitions.map(a=>`<tr><td>${a.role_family}</td><td>${a.name}</td><td><span class="chip ${a.autonomy==='L4'?'warn':'ok'}">${a.autonomy}</span></td><td>${a.purpose}</td></tr>`).join('');
  const total = o.plan.reduce((n,r)=>n+r.headcount,0), rel = o.plan.reduce((n,r)=>n+r.fte_released,0);
  $('#planTop').innerHTML = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px">
    <div><b style="font-size:20px">${total.toLocaleString()}</b><div style="font-size:11px;color:#7b8494">覆盖人数</div></div>
    <div><b style="font-size:20px">${rel.toFixed(0)}</b><div style="font-size:11px;color:#7b8494">释放 FTE（模拟）</div></div>
    <div><b style="font-size:20px">${o.instances}</b><div style="font-size:11px;color:#7b8494">数字员工实例</div></div></div>`;
  $('#plan').innerHTML = o.plan.map(r=>`<tr><td>${r.role_family}</td><td>${r.headcount}</td><td>${(r.automation_pct*100).toFixed(0)}%</td><td>${Math.round(r.fte_released)}</td><td>${r.new_roles}</td></tr>`).join('');
  $('#planSum').textContent = '净变化为负（减少）而非零：释放的岗位与人新增的岗位不是同一批人，转型培训与内转必须先行。';
  $('#runRisks').onclick=async()=>{try{const r=await post('/api/platform/aiops/risks',{});$('#loop').textContent=JSON.stringify({period:r.period,reports:r.reports,aiGeneratedReports:r.aiGeneratedReports,risks:r.risks.slice(0,5)},null,1);}catch(e){$('#loop').textContent='失败：'+e.message;}};
  $('#runMonthly').onclick=async()=>{try{const r=await post('/api/platform/aiops/monthly',{period:$('#period').value,orgId:'OU-0001'});$('#loop').textContent=r.markdown.slice(0,900);}catch(e){$('#loop').textContent='失败：'+e.message;}};
})().catch(e=>{document.querySelector('.wrap2').innerHTML=`<p style="padding:20px">加载失败：${e.message}</p>`;});
