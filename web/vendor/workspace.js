/* AIFLEE data workspace: authenticated source-backed catalog and graph. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = n => Number(n || 0).toLocaleString('zh-CN');
let data, active = '', tab = 'catalog', graphType = 'all', selected = '';
const tones = {company:'#60a5fa',dept:'#22d3ee',position:'#fbbf24',project:'#a78bfa',person:'#34d399',skill:'#fb7185',metric:'#38bdf8',table:'#c4b5fd'};
const typeName = {company:'企业',dept:'组织',position:'岗位',project:'项目',person:'人才',skill:'技能',metric:'指标',table:'数据表'};
const sourceText = a => typeof a.source === 'string' ? a.source : [a.source?.table,a.source?.section,a.source?.path].filter(Boolean).join(' · ');
const domainName={people:'人才与技能',org:'组织与编制',job:'岗位与招聘',project:'项目与配置',finance:'财务与人效',analytics:'分析指标'};
const coverageName={'sample':'演示样本','aggregated':'汇总口径','simulated-detail':'项目模拟明细'};
const statusName={available:'可用',warning:'需核对',empty:'暂无记录'};
const fields = a => (a.fields || []).map(f=>typeof f==='string'?{name:f}:f);
function assetDetail(a) {
 if (!a) return;
 active=a.id;
 $('assetDetail').innerHTML=`<div class="dw-detail-head"><span class="dw-code">${esc(a.id)}</span><h3>${esc(a.name)}</h3><p>${esc(a.description)}</p></div><div class="dw-pairs"><div><small>粒度 / 主键</small><b>${esc(a.grain)} / ${esc(a.primaryKey)}</b></div><div><small>记录数 / 状态</small><b>${num(a.rows)} / ${esc(statusName[a.status]||a.status)}</b></div><div><small>覆盖范围</small><b>${esc(coverageName[a.coverage] || a.coverage || '模拟数据')}</b></div><div><small>源文件 / 数据表</small><b>${esc(sourceText(a))}</b></div></div><h4>字段字典 <span> ${fields(a).length} 个展示字段</span></h4><div class="dw-field-list">${fields(a).map(f=>`<div><code>${esc(f.name || f.key)}</code><span>${esc(f.label || f.description || f.type || '来源字段')}</span></div>`).join('')}</div><h4>质量实测</h4><p class="dw-muted">字段非空率 ${esc(a.quality?.completeness ?? "未测")}%；主键重复 ${esc(a.quality?.duplicateKeys ?? "未测")} 行。非空不等于数据准确；历史离职日期等字段可合法为空。</p><h4>使用与治理</h4><p class="dw-muted">模拟数据用于产品演示；真实接入前需完成授权、主键对齐、版本追踪与访问审计。缺失字段不得用默认零代替。</p><div class="dw-detail-actions"><button type="button" data-lineage="${esc(a.id)}">查看数据血缘 ↗</button><a href="#reports">关联报告 ↗</a></div>`;
 $('assetDetail').querySelector('[data-lineage]').onclick=()=>{tab='lineage';render();};
 document.querySelectorAll('.dw-asset').forEach(b=>b.classList.toggle('on',b.dataset.id===active));
}
function catalog() {
 const q=$('assetSearch').value.trim().toLowerCase();
 const assets=data.assets.filter(a=>[a.name,a.id,a.domain,sourceText(a),...fields(a).map(f=>f.name)].join(' ').toLowerCase().includes(q));
 $('catalogList').innerHTML=assets.map(a=>`<button type="button" class="dw-asset ${a.id===active?'on':''}" data-id="${esc(a.id)}"><span class="dw-asset-icon">▤</span><span><b>${esc(a.name)}</b><small>${esc(domainName[a.domain]||a.domain)} · ${esc(a.grain)}</small></span><span class="dw-asset-count">${num(a.rows)}<small>条记录</small></span></button>`).join('') || '<p class="dw-empty">没有匹配的数据资产，试试“员工”或“技能”。</p>';
 $('catalogList').querySelectorAll('button').forEach(b=>b.onclick=()=>{
   assetDetail(data.assets.find(a=>a.id===b.dataset.id));
   // 移动端：详情在列表下方很远，选中后把它带进视口，避免「点了没反应」
   const det=$('assetDetail');
   if (det && det.getBoundingClientRect().top > innerHeight * 0.75) det.scrollIntoView({block:'start', behavior:'smooth'});
 });
 assetDetail(data.assets.find(a=>a.id===active) || assets[0]);
}
function lineage() {
 const a=data.assets.find(a=>a.id===active)||data.assets[0];
 const groups=[['01 / SOURCE','源数据',a? a.name:'项目模拟表','主键 · 快照时间 · 原始字段'],['02 / MODEL','实体建模','企业 / 人 / 岗 / 项目','去重 · 关联 · 口径校验'],['03 / METRIC','分析指标','覆盖 / 缺口 / 结构','分母 · 期间 · 可比范围'],['04 / DECISION','决策输出','报告 / 对话 / 人才沙盘','证据 · 建议 · 人工确认']];
 $('lineageView').innerHTML=`<div class="dw-flow">${groups.map(([k,t,n,d],i)=>`<div class="dw-flow-node"><small>${k}</small><span class="dw-flow-symbol">${['▤','◇','▥','↗'][i]}</span><h3>${t}</h3><b>${esc(n)}</b><p>${d}</p></div>`).join('')}</div><div class="dw-map-grid">${(data.domains||[]).map(d=>`<article><i style="background:${tones[d.type]||'#2563eb'}"></i><h4>${esc(d.name||d.label||d.id)}</h4><p>${esc(d.description||'以主键关联实体，按源表版本追溯')}</p><small>${esc(d.tables?.join?.(' · ') || d.assets?.join?.(' · ') || '')}</small></article>`).join('')}</div><div class="dw-lineage-table"><h4>已声明的关联路径</h4>${(data.lineage||[]).map(l=>`<p><code>${esc(l.source||l.from||l.asset)}</code><span> → ${esc(l.target||l.to||l.metric||l.report)} </span><small>${esc(l.label||l.description||l.join||'基于字段映射')}</small></p>`).join('')||'<p>实体关系来源于图谱中的主键与关系定义；报告口径需逐份核验。</p>'}</div>`;
}
function graph() {
 const q=$('graphSearch').value.trim().toLowerCase();
 const matches=data.nodes.filter(n=>(graphType==='all'||n.type===graphType)&&[n.label,n.id].join(' ').toLowerCase().includes(q));
 let seed=data.nodes.find(n=>n.id===selected && matches.some(m=>m.id===n.id)) || matches[0];
 if (!seed) { $('knowledgeSvg').innerHTML='';$('graphDetail').innerHTML='<p>没有匹配实体。</p>';$('graphList').innerHTML='';return; }
 selected=seed.id;
 const incident=data.edges.filter(e=>e.source===seed.id||e.target===seed.id);
 const neighbours=incident.map(e=>data.nodes.find(n=>n.id===(e.source===seed.id?e.target:e.source))).filter(Boolean);
 const unique=[...new Map(neighbours.map(n=>[n.id,n])).values()];
 const shown=unique.slice(0,16), nodes=[seed,...shown], pos=new Map([[seed.id,[390,220]]]);
 shown.forEach((n,i)=>{const angle=2*Math.PI*i/shown.length-Math.PI/2;pos.set(n.id,[390+Math.cos(angle)*268,220+Math.sin(angle)*158]);});
 const edges=incident.filter(e=>pos.has(e.source)&&pos.has(e.target));
 $('knowledgeSvg').innerHTML=`<defs><pattern id="gDots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#253650"/></pattern></defs><rect width="780" height="440" fill="url(#gDots)"/>${edges.map(e=>{const p=pos.get(e.source),r=pos.get(e.target);return `<line x1="${p[0]}" y1="${p[1]}" x2="${r[0]}" y2="${r[1]}" stroke="#334a6b" stroke-width="1.4"/><text x="${(p[0]+r[0])/2}" y="${(p[1]+r[1])/2-5}" fill="#8b9fb9" text-anchor="middle" font-size="10">${esc(e.label)}</text>`;}).join('')}${nodes.map((n,i)=>{const p=pos.get(n.id),color=tones[n.type]||'#60a5fa';return `<g class="dw-gnode" role="button" tabindex="0" aria-label="${esc(n.label)}" data-node="${esc(n.id)}" transform="translate(${p[0]},${p[1]})"><circle r="${i?23:42}" fill="${color}" opacity=".08"/><rect x="${i?-55:-72}" y="-21" width="${i?110:144}" height="42" rx="11" fill="#14243b" stroke="${color}" stroke-width="${i?1:2}"/><text y="-1" fill="#ecf4ff" text-anchor="middle" font-size="${i?11:13}">${esc(String(n.label).slice(0,12))}</text><text y="13" fill="${color}" text-anchor="middle" font-size="9">${esc(typeName[n.type]||n.type)}</text></g>`;}).join('')}`;
 const choose = id=>{selected=id;graphType='all';$('graphType').value='all';$('graphSearch').value='';graph();};
 $('knowledgeSvg').querySelectorAll('[data-node]').forEach(g=>{g.onclick=()=>choose(g.dataset.node);g.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(g.dataset.node);}};});
 $('graphDetail').innerHTML=`<small class="dw-code">${esc(typeName[seed.type]||seed.type)} / ${esc(seed.id)}</small><h3>${esc(seed.label)}</h3><p class="dw-muted">当前展示一度邻域：${unique.length} 个相邻实体，${incident.length} 条关联。${unique.length>16?'画布展示前16个，完整关联可在下方列表浏览。':''}</p><div class="dw-neighbours">${unique.map(n=>`<button type="button" data-node="${esc(n.id)}"><i style="background:${tones[n.type]||'#60a5fa'}"></i>${esc(n.label)}<small>${esc(typeName[n.type]||n.type)}</small></button>`).join('')}</div><p class="dw-muted">图谱关系是源数据的结构连接，不代表因果、人才评分或人员风险结论。</p>`;
 $('graphDetail').querySelectorAll('[data-node]').forEach(b=>b.onclick=()=>choose(b.dataset.node));
 $('graphList').innerHTML=matches.slice(0,36).map(n=>`<button type="button" class="${n.id===selected?'on':''}" data-node="${esc(n.id)}">${esc(n.label)}</button>`).join('');
 $('graphList').querySelectorAll('button').forEach(b=>b.onclick=()=>{selected=b.dataset.node;graph();});
}
function render() {
 document.querySelectorAll('[data-dwtab]').forEach(b=>{b.classList.toggle('on',b.dataset.dwtab===tab);b.setAttribute('aria-selected',b.dataset.dwtab===tab?'true':'false');});
 ['catalog','lineage','knowledge'].forEach(t=>$(t+'Panel').hidden=t!==tab);
 if(tab==='catalog')catalog();else if(tab==='lineage')lineage();else graph();
}
async function init() {
 try {
 const res=await fetch('/api/assets');if(!res.ok)throw new Error('数据资产接口返回 '+res.status);data=await res.json();
 $('assetStats').innerHTML=[[num(data.headcount),'项目在职人口'],[num(data.assets.length),'已登记数据资产'],[num(data.nodes.length),'图谱实体'],[num(data.edges.length),'实体关联']].map(([v,l])=>`<div><strong>${v}</strong><span>${l}</span></div>`).join('');
 $('assetWarnings').innerHTML=(data.warnings||[]).map(w=>`<p>ⓘ ${esc(typeof w==='string'?w:w.message||JSON.stringify(w))}</p>`).join('');
 $('assetStatus').textContent=`模拟数据 · ${data.company||'某互联网科技'} · ${data.asOf||'2026-10-31'}`;
 const types=[...new Set(data.nodes.map(n=>n.type))];$('graphType').innerHTML='<option value="all">所有实体类型</option>'+types.map(t=>`<option value="${esc(t)}">${esc(typeName[t]||t)}</option>`).join('');
 document.querySelectorAll('[data-dwtab]').forEach(b=>b.onclick=()=>{tab=b.dataset.dwtab;render();});
 $('assetSearch').oninput=catalog;$('graphSearch').oninput=()=>{selected='';graph();};$('graphType').onchange=()=>{graphType=$('graphType').value;selected='';graph();};
 data.assets.sort((a,b)=>Number(b.id.startsWith('sim:'))-Number(a.id.startsWith('sim:')));active=data.assets[0]?.id;render();projectPeople();projectSkills();
 }catch(e){$('assetStatus').textContent='数据暂不可用';$('assetWarnings').textContent=e.message;}
}


let personSkill='', PROFILES=null, profilesLoading=null;
function loadProfiles(){
 if (PROFILES) return Promise.resolve(PROFILES);
 if (profilesLoading) return profilesLoading;
 profilesLoading=fetch('/data/talent-profiles.json').then(r=>{if(!r.ok)throw new Error('人才画像接口返回 '+r.status);return r.json();}).then(d=>{PROFILES=d;return d;}).finally(()=>{profilesLoading=null;});
 return profilesLoading;
}
async function projectPeople(){
 const title=document.querySelector('#people h2'), lede=document.querySelector('#people .lede');
 title.textContent='不是简历，是能力与产出的地形图。';
 lede.textContent='点开任意一个人，能力雷达、AI 用量、代码交付、在研项目、绩效薪酬与风险信号都在同一份档案里——每个数字都带口径，每条判断都能回溯到证据。';
 const grid=$('peopleGrid'), filterEl=$('filter');
 if (!grid) return;
 let data;
 try { data=await loadProfiles(); } catch(e){ grid.innerHTML='<p class="dw-empty">人才画像数据暂不可用：'+esc(e.message)+'</p>'; return; }
 const rows=Object.values(data.people).filter(Boolean).filter(p=>!personSkill||p.skills.some(s=>s.code===personSkill)).sort((a,b)=>((b.projects||[]).length-(a.projects||[]).length)||((b.team||0)-(a.team||0)));
 const shown=rows.slice(0,12);
 filterEl.innerHTML='<button class="chip on" type="button" id="resetProjectPeople">全部代表样本</button><a class="chip" href="talent-report.html#people">打开 3,000 人完整盘点 ↗</a><span class="fhint">'+Math.min(12,rows.length)+' 位代表 · '+data.summary.pool+' 人样本'+(personSkill?' · 已按技能筛选':'')+'</span>';
 $('resetProjectPeople').onclick=()=>{personSkill='';projectPeople();};
 if ($('peopleSnapshot') && window.AIFLEE_TALENT) window.AIFLEE_TALENT.renderSnapshot($('peopleSnapshot'), data);
 window.AIFLEE_TALENT.renderCards(grid, shown, id=>{ const p=data.people[id]; if(p) window.AIFLEE_TALENT.open(p,data); });
 const want=new URLSearchParams(location.search).get('person');
 if (want) {
   if (data.people[want]) { window.AIFLEE_TALENT.open(data.people[want], data); }
   else {
     fetch('/data/profile/'+encodeURIComponent(want)+'.json').then(r=>r.ok?r.json():null).then(prof=>{
       if (!prof) return;
       window.AIFLEE_TALENT.open(prof, Object.assign({}, data, {people:Object.assign({}, data.people, {[want]:prof})}));
     }).catch(()=>{});
   }
 }
 if (personSkill) grid.scrollIntoView({block:'start',behavior:'smooth'});
}
function projectSkills(){
 const all=data.employeeSummary.latestSkills||[], groups=[...new Set(all.map(s=>s.category||'未分类'))];
 document.querySelector('#tags h2').textContent='技能目录与覆盖，来自项目快照。';
 document.querySelector('#tags .lede').textContent='按项目技能字典分类；覆盖人数按在职员工与技能去重。一个人可拥有多项技能，人数不可简单相加；评级字段存在不代表已验证能力。';
 $('tabmeta').innerHTML='<b>'+all.length+' 项技能</b><span>'+groups.length+' 个项目分类</span><span>'+num(data.employeeSummary.latestEmployeesWithSkills)+' / 3,000 人有快照</span><span>技能日期 '+esc(data.employeeSummary.latestSkillDate)+'</span>';
 $('dirGrid').innerHTML=groups.map((g,i)=>'<article class="tcol"><h3><i style="background:'+['#2563eb','#089eac','#7c3aed','#d97706','#be185d'][i%5]+'"></i>'+esc(g)+'</h3><div class="sum">项目技能定义 · '+all.filter(s=>s.category===g).length+' 项</div>'+all.filter(s=>s.category===g).map(s=>'<button class="trow" type="button" data-skill="'+esc(s.code)+'"><span class="tn"><b>'+esc(s.name)+'</b><span>'+num(s.people)+'人</span></span><span class="tb"><i style="width:'+(s.people/3000*100)+'%;background:#2563eb"></i></span></button>').join('')+'</article>').join('');
 $('dirGrid').querySelectorAll('[data-skill]').forEach(b=>b.onclick=()=>{personSkill=b.dataset.skill;projectPeople();$('peopleGrid').scrollIntoView({block:'start',behavior:'smooth'});});
 $('heroKpis').innerHTML=[[num(data.headcount),'项目在职人口'],[all.length,'项目技能定义'],[data.assets.length,'已登记数据资产'],[146,'报告结构样板']].map(([n,t])=>'<li><b>'+n+'</b><span>'+t+'</span></li>').join('');
 const top=all.slice().sort((a,b)=>b.people-a.people).slice(0,5);
 $('heroMap').innerHTML=top.map(s=>'<div class="hrow"><span class="hn">'+esc(s.name)+'</span><span class="tb dw-hero-bar"><i style="width:'+s.people/3000*100+'%"></i></span><span class="hc">'+s.people+'</span></div>').join('');
 document.querySelector('.viz-head b').textContent='项目技能覆盖 · 前5项';$('vizMeta').textContent='分母3,000人 · '+data.employeeSummary.latestSkillDate;
 document.querySelector('.verdict p').innerHTML='项目在职 <b>3,000人</b>；当前技能快照覆盖 <b>'+num(data.employeeSummary.latestEmployeesWithSkills)+'人</b>。缺快照 <b>'+num(3000-data.employeeSummary.latestEmployeesWithSkills)+'人</b>，只能说明资料缺失，不能判定能力不足。';
 document.querySelector('.vfoot').textContent='来源 PPL01 员工主表 + POP19 技能快照 · 去重口径';
 $('heroPipe').innerHTML='<span><i>资产</i>'+data.assets.length+' 项</span><em>→</em><span><i>组织图谱</i>147 节点</span><em>→</em><span><i>报告</i>口径与证据</span>';
}

// Report thumbnails are chart-form previews, not invented numerical results.
function reportPreviews(){
 document.querySelectorAll('.rep').forEach((card,i)=>{
 if(card.querySelector('.dw-preview'))return;
 const name=card.querySelector('h4')?.textContent||'';
 const spec=typeof SPEC!=='undefined'?SPEC[name]:null;
 const kind=spec?.chart || ['条形','热力','折线','雷达'][i%4];
 const preview=document.createElement('div');preview.className='dw-preview';
 preview.innerHTML=(typeof miniChart==='function'?miniChart(kind):'')+`<small>${esc(kind)} · 图型示意，非实测</small>`;
 card.prepend(preview);
 });
}
const grid=$('reportGrid');if(grid){reportPreviews();new MutationObserver(reportPreviews).observe(grid,{childList:true});}
const library=$('panoGrid');
if(library){
 const toolbar=document.createElement('div');toolbar.className='dw-graph-toolbar';
 toolbar.innerHTML='<label class="sr-only" for="librarySearch">搜索报告样板</label><input id="librarySearch" class="dw-input" placeholder="查找146份样板：编制、成本、技能…"><label class="sr-only" for="libraryCategory">报告分类</label><select id="libraryCategory"><option value="all">全部14类</option>'+Array.from(library.querySelectorAll('.pcat h3')).map((h,i)=>'<option value="'+i+'">'+esc(h.textContent)+'</option>').join('')+'</select><span id="libraryCount" class="dw-muted" style="margin:9px 0">146 份结构样板</span>';
 library.before(toolbar);
 const update=()=>{let count=0;const q=$('librarySearch').value.trim().toLowerCase(),category=$('libraryCategory').value;library.querySelectorAll('.pcat').forEach((c,i)=>{let found=0;c.querySelectorAll('li[data-c]').forEach(li=>{li.hidden=!(category==='all'||String(i)===category)||!li.textContent.toLowerCase().includes(q);if(!li.hidden)found++;});c.hidden=found===0;count+=found;});$('libraryCount').textContent=count+' / 146 份结构样板';};
 $('librarySearch').oninput=update;$('libraryCategory').onchange=update;
 library.querySelectorAll('li[data-c]').forEach(li=>{li.tabIndex=0;li.setAttribute('role','button');li.setAttribute('aria-label','查看 '+li.querySelector('.nm').textContent+' 样板');li.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();li.click();}};});
}
init();
})();
