const $=(s)=>document.querySelector(s);
(async()=>{
  const d = await fetch('/roadmap-data.json').then(r=>r.ok?r.json():Promise.reject(new Error('no data'))).catch(async()=>{
    const r=await fetch('/api/platform/architecture',{headers:{} }); if(!r.ok) throw new Error('需要 API'); return r.json();
  });
  const M=d.modules;
  $('#kpi').innerHTML=[['模块',M.length],['可跑',d.by.built||0],['骨架',d.by.partial||0],['未开始',d.by.missing||0],['总进度',d.overall+'%']].map(([a,b])=>`<div><b>${b}</b><span>${a}</span></div>`).join('');
  const phaseTitle={P1:'① 数据底座',P2:'② 知识加工',P3:'③ 亿级检索',P4:'④ 持续演进',P5:'⑤ 规模化'};
  $('#phases').innerHTML=Object.entries(d.phases).map(([id,ph])=>`<div class="col"><h3>${phaseTitle[ph.id]||ph.id}</h3><div class="q">${ph.modules.length} 模块 · 平均 ${ph.progress}%</div>${ph.modules.map(mid=>{const m=M.find(x=>x.id===mid);const cls=m.status==='built'?'':m.status==='missing'?'miss':'part';return `<div class="mod ${cls}"><b>${m.id} ${m.cn}</b><span>${m.status==='built'?'可跑':m.status==='missing'?'未开始':'骨架'}</span><div class="bar"><i style="width:${m.progress}%"></i></div></div>`}).join('')}</div>`).join('');
  // DAG
  const svg=$('#dag'), W=1400,H=420, pos={};
  const phaseX={P1:120,P2:400,P3:680,P4:960,P5:1240};
  d.phases.forEach((ph,pi)=>{ph.modules.forEach((id,i)=>{pos[id]={x:phaseX[ph.id]||120+(pi*280),y:60+i*Math.min(66,(H-100)/Math.max(1,ph.modules.length))}})});
  let lines='',nodes='';
  for(const m of M) for(const dn of (m.downstream||[])){ if(!pos[m.id]||!pos[dn])continue; const a=pos[m.id],b=pos[dn]; const mx=(a.x+b.x)/2; lines+=`<path class="edge" data-from="${m.id}" data-to="${dn}" d="M${a.x+34},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x-4},${b.y}"/>`; }
  for(const m of M){const p=pos[m.id];if(!p)continue;const c=m.status==='built'?'#0f7a45':m.status==='missing'?'#b4233c':'#e2a03f';nodes+=`<g class="node" data-id="${m.id}"><circle cx="${p.x}" cy="${p.y}" r="11" fill="${c}"/><text x="${p.x+15}" y="${p.y+4}">${m.id} ${m.cn}</text></g>`;}
  svg.innerHTML=lines+nodes;
  svg.querySelectorAll('.node').forEach(n=>{n.addEventListener('mouseenter',()=>{const id=n.dataset.id;svg.querySelectorAll('.edge').forEach(e=>e.classList.toggle('hl',e.dataset.to===id||e.dataset.from===id));});n.addEventListener('mouseleave',()=>svg.querySelectorAll('.edge').forEach(e=>e.classList.remove('hl')));});
  const TL=[['W1–2','142 模块与 179 对象对账；固化 7 门禁与 290 测试基线'],['W3–6','三条试点链端到端（凭证过账 / 采购付款 / 客服有据回复）'],['W7–10','19 骨骼模块按风险分批补闭环'],['W11–12','灰度与回滚演练；交付证据与运行手册'],['之后','11 湖仓 + 21 ModelOps 补齐，才谈 1e9'],['持续','Loop 每轮挑一条债：拆路由 / 抽 ui.js / 补负例']];
  $('#timeline').innerHTML=TL.map(([t,s])=>`<div class="tl"><b>${t}</b><p>${s}</p></div>`).join('');
  const bp2 = await fetch('/architecture-data.json').then(r=>r.ok?r.json():null).catch(()=>null);
  const routes = (bp2&&bp2.retrievalRoutes)||[];
  $('#routes').innerHTML = routes.length?routes.map(r=>`<div class="risk" style="grid-template-columns:1fr 90px 1.4fr"><span><b>${r.id} ${r.name}</b><br><span style="color:#8fa7c6">${r.mechanism}</span></span><span class="w">${r.cost}</span><span>验收：${r.accept}<br><span style="color:#8fa7c6">失败：${r.fail}</span></span></div>`).join(''):'<div class="q">未加载</div>';
  const roi = (bp2&&bp2.roi)||[];
  $('#roi').innerHTML = roi.length?roi.map(r=>`<div class="risk" style="grid-template-columns:70px 1fr 1fr"><span class="w">${r.week}</span><span>${r.item}</span><span style="color:#8fa7c6">风险：${r.risk}</span></div>`).join(''):'<div class="q">未加载</div>';
  $('#strengths').innerHTML=d.analysis.strengths.map(x=>`<li>${x}</li>`).join('');
  $('#gaps').innerHTML=d.analysis.gaps.map(x=>`<li>${x}</li>`).join('');
  $('#risks').innerHTML=d.analysis.risks.map(r=>`<div class="risk"><span>${r.risk}</span><span class="w ${r.weight==='高'?'high':''}">${r.weight}</span><span>${r.fix}</span></div>`).join('');
})().catch(e=>{document.querySelector('.wrap').innerHTML='<div class="panel">加载失败：'+e.message+'</div>';});
