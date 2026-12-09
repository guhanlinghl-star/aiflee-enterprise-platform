import {readFileSync,writeFileSync} from 'node:fs';
const file=new URL('../vendor/workspace.js',import.meta.url);let s=readFileSync(file,'utf8');
s=s.replace("const fields = a =>", "const domainName={people:'人才与技能',org:'组织与编制',job:'岗位与招聘',project:'项目与配置',finance:'财务与人效',analytics:'分析指标'};\nconst coverageName={'sample':'演示样本','aggregated':'汇总口径','simulated-detail':'项目模拟明细'};\nconst statusName={available:'可用',warning:'需核对',empty:'暂无记录'};\nconst fields = a =>");
s=s.replace('${esc(a.status)}','${esc(statusName[a.status]||a.status)}').replace("${esc(a.coverage || '模拟数据')}","${esc(coverageName[a.coverage] || a.coverage || '模拟数据')}").replace('${esc(a.domain)}','${esc(domainName[a.domain]||a.domain)}');
s=s.replace('<h4>使用与治理</h4>', '<h4>质量实测</h4><p class="dw-muted">字段非空率 ${esc(a.quality?.completeness ?? "未测")}%；主键重复 ${esc(a.quality?.duplicateKeys ?? "未测")} 行。非空不等于数据准确；历史离职日期等字段可合法为空。</p><h4>使用与治理</h4>');
s=s.replace('active=data.assets[0]?.id;render();',"data.assets.sort((a,b)=>Number(b.id.startsWith('sim:'))-Number(a.id.startsWith('sim:')));active=data.assets[0]?.id;render();projectPeople();projectSkills();");
const insert=`
let personSkill='';
function projectPeople(){
 const rows=(data.employees||[]).filter(p=>!personSkill||p.skills.some(s=>s.code===personSkill));
 const title=document.querySelector('#people h2'), lede=document.querySelector('#people .lede');
 title.textContent='每一份能力，都能回到一条记录。';
 lede.textContent='从项目3,000名在职模拟员工中展示前60条白名单记录，卡片显示前12人。完整人口、部门筛选与所有技能依据见人才报告；技能缺失不表示没有能力。';
 $('filter').innerHTML='<button class="chip on" type="button" id="resetProjectPeople">全部展示样本</button><a class="chip" href="talent-report.html#people">查看3,000人完整矩阵 ↗</a><span class="fhint">'+rows.length+' / 60 展示样本 · '+(personSkill?'已按技能筛选':'最新技能快照')+'</span>';
 $('resetProjectPeople').onclick=()=>{personSkill='';projectPeople();};
 $('peopleGrid').innerHTML=rows.slice(0,12).map((p,i)=>'<button class="pcard" type="button" data-emp="'+esc(p.id)+'"><div class="ph"><span class="av" style="background:'+['#2563eb','#089eac','#7c3aed'][i%3]+'">'+esc(p.name?.slice(-1)||'云')+'</span><div><div class="nm">'+esc(p.name)+'</div><div class="rl">'+esc(p.role)+' · '+esc(p.grade)+'</div></div></div><p class="quote">'+esc(p.department)+' / '+esc(p.empNo)+'<br>项目模拟 · '+esc(p.status)+'</p><div class="dirsline">'+p.skills.slice(0,4).map(s=>'<span>'+esc(s.name)+' · '+esc(s.level||'未提供等级')+'</span>').join('')+'</div><div class="more">'+(p.skills.length?'查看 '+p.skills.length+' 项技能与评级来源 →':'暂无当前技能快照 · 查看口径 →')+'</div></button>').join('')||'<p class="dw-empty">前60条展示样本无此技能记录，不代表全公司无覆盖。请打开完整人才报告。</p>';
 $('peopleGrid').querySelectorAll('[data-emp]').forEach(b=>b.onclick=()=>{
 const p=data.employees.find(x=>x.id===b.dataset.emp);
 const body=document.getElementById('sheetBody'),sheet=document.getElementById('sheet');
 body.innerHTML='<div class="rp-head"><span class="rp-obj">项目模拟人员</span><div><h3>'+esc(p.name)+'</h3><div class="sub">'+esc(p.empNo)+' · '+esc(p.department)+' · '+esc(p.role)+'</div></div></div><div class="dw-contract"><h5>人员与技能来源</h5><p>人口来自 PPL01：正式在职与试用期；技能来自 POP19 的 '+esc(data.employeeSummary.latestSkillDate)+' 快照。只展示模拟白名单字段；不计算离职概率、人格或淘汰结论。</p></div><div class="dw-field-list" style="max-height:none">'+p.skills.map(s=>'<div><span>'+esc(s.name)+'</span><span>'+esc(s.level||'未提供等级')+' · '+esc(s.basis)+' · '+esc(s.dataDate)+'</span></div>').join('')+'</div><p class="dw-muted">评级依据按认证、主管、自评字段优先展示，不能混称“已认证”。缺记录不填零。</p><a class="btn primary" href="talent-report.html#people">完整人员矩阵与证据 ↗</a>';
 sheet.querySelector('.panel').classList.add('wide');sheet.classList.add('on');sheet.setAttribute('aria-hidden','false');document.body.style.overflow='hidden';
 });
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
`;
s=s.replace('// Report thumbnails are chart-form previews',insert+'\n// Report thumbnails are chart-form previews');
writeFileSync(file,s);
