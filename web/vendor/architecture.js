/* Source-backed organization / people / event architecture and domain data boards. */
(() => {
'use strict';
const $=id=>document.getElementById(id), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=v=>Number(v||0).toLocaleString('zh-CN');
const pc=(a,b)=>b?Math.round(a/b*1000)/10:0;
const fmt=v=>typeof v==='number'?n(v):String(v);
const signed=v=>{const x=Number(v||0);return (x>0?'+':x<0?'−':'±')+n(Math.abs(x));};
let G,A,mode='organization',orgId='',eventId='',boardId='people';
const eventNames={'job-change':'岗位异动','status-change':'状态变更','project-join':'项目入场','project-leave':'项目离场','skill-assessment':'技能评估'};
const eventColors={'job-change':'#fbbf24','status-change':'#34d399','project-join':'#22d3ee','project-leave':'#f472b6','skill-assessment':'#a78bfa'};
const boardDefs={
 people:{title:'人员与能力',symbol:'◎',tone:'#2563eb',description:'员工身份、在职状态、技能快照与认证来源。以员工主键连接组织、岗位、项目与事件。',keys:['emp_id','emp_no','org_id','position_id','skill_code','data_date'],mart:'mart_employee_skill_snapshot',grain:'emp_id × skill_code × data_date',outputs:['员工覆盖人数','认证字段覆盖','等级分布','未记录人数'],
  martCols:[['emp_id','string','PPL01 主键'],['org_id','string','→ ORG02.org_id'],['position_id','string','→ ORG07.position_id'],['skill_code','string','→ POP18.skill_code'],['level','int','认证 > 主管 > 自评，来源列保留'],['basis','enum','certified / manager / self'],['data_date','date','快照日，不与事件日混用'],['snapshot_version','string','源文件哈希前 12 位']],
  method:'按在职状态筛选；同员工同技能同快照去重，认证/主管/自评来源分别保留。'},
 org:{title:'组织与编制',symbol:'▦',tone:'#0891b2',description:'公司—事业群—部门—团队组织树、任职汇报、编制预算与人员结构，区分直接人数和含下级人数。',keys:['org_id','parent_org_id','emp_id','manager_emp_id','effective_date'],mart:'mart_org_workforce_month',grain:'org_id × snapshot_date × population_scope',outputs:['直接人数','下属合计人数','职级结构','在岗与预算差'],
  martCols:[['org_id','string','ORG02 主键'],['parent_org_id','string','自引用 → org_id'],['org_level','int','1–5，来自源表不推算'],['current_headcount','int','在岗人数（直接）'],['approved_headcount','int','批准编制，空值不补零'],['aggregate_count','int','沿 parent 链汇总，禁止跨层相加'],['manager_emp_id','string','→ PPL11.manager_emp_id'],['snapshot_date','date','月末快照']],
  method:'父子树递归汇总在职人员；组织树人数不跨层相加，预算字段需确认汇总/直接口径。'},
 job:{title:'岗位与任职',symbol:'◇',tone:'#7c3aed',description:'岗位职责、组织归属、任职等级与招聘供给。岗位是工作要求，不将技能分数等同任职结论。',keys:['position_id','org_id','emp_id','grade_code','jd_version'],mart:'mart_position_coverage',grain:'position_id × snapshot_date',outputs:['在岗人数','岗位等级结构','技能资料覆盖','招聘供给口径'],
  martCols:[['position_id','string','ORG07 主键'],['position_name','string','岗位名称'],['org_id','string','→ ORG02.org_id'],['people','int','在岗人数（源表白名单）'],['grade_code','string','岗位基准职级'],['jd_version','string','职责版本号'],['skill_required','array','岗位要求技能，与人员掌握分开'],['snapshot_date','date','快照日']],
  method:'按position_id连接人员与岗位；职责版本独立保存，空岗位与低技能覆盖分别呈现。'},
 project:{title:'项目与人员事件',symbol:'⌘',tone:'#ea580c',description:'项目主数据、人员入离场记录、角色与投入。连接人—组织—项目，保留发生日期，不把计划离场当事实。',keys:['project_code','emp_id','member_period_id','join_date','actual_leave_date'],mart:'mart_project_member_event',grain:'member_period_id × event_type × event_date',outputs:['实际入场事件','实际离场事件','成员所属组织','投入周期'],
  martCols:[['member_period_id','string','PRJ08 主键'],['project_code','string','→ PRJ01.project_code'],['emp_id','string','→ PPL01.emp_id'],['event_type','enum','join / leave'],['event_date','date','仅实际发生日，计划日另列'],['org_id','string','发生时组织，取自 PPL09 切片'],['role','string','项目角色，空值不推断'],['source_record_id','string','回溯到源记录']],
  method:'PRJ08成员记录通过emp_id/project_code关联主表；仅已记录实际日期生成事件。'},
 finance:{title:'成本与经营',symbol:'▥',tone:'#16a34a',description:'当前网站部门成本收入模拟汇总与人均指标。全量财务明细未接入本板块，不跨编码自动拼接。',keys:['dept','period','costYi','revenuePerHeadWan'],mart:'mart_labor_cost_period',grain:'organization_code × accounting_period',outputs:['人力成本','归属收入','人均成本','人均营收'],
  martCols:[['org_code','string','需与 ORG02 建立映射表'],['period','string','会计期间 YYYY-MM'],['labor_cost','decimal','元，统一口径'],['revenue','decimal','归属收入，避免重复计入'],['headcount_avg','decimal','期间平均人数作分母'],['cost_per_head','decimal','推导列，不落库'],['source_task','string','成本核算批次']],
  method:'成本与收入使用同一期间和人口分母；项目分摊、预算版本与核算科目待进一步接入。'},
 analytics:{title:'分析指标与报告',symbol:'↗',tone:'#db2777',description:'脚本指标、报告模板、对话证据与决策输出。登记计算来源、分母、窗口、版本和使用边界。',keys:['metric_key','source_table','snapshot_date','report_key'],mart:'mart_metric_evidence',grain:'metric_key × scope_id × period × definition_version',outputs:['指标值与分母','来源版本','证据字段','报告引用'],
  martCols:[['metric_key','string','metrics.json 键'],['scope_id','string','组织 / 岗位 / 项目范围'],['period','string','统计期间'],['value','decimal','脚本计算值'],['denominator','decimal','必须与值同时保存'],['definition_version','string','口径版本，变更需留痕'],['source_tables','array','实际取数表，不是主题关联'],['report_key','string','→ 报告生成器 key']],
  method:'已有metrics.json由脚本生成；拟建指标证据表需要逐项录入定义与源字段，不能用主题关联冒充取数血缘。'}
};
const nodes=()=>G.organization.nodes;
const org=()=>nodes().find(o=>o.id===orgId)||nodes().find(o=>!o.parentId)||nodes()[0];
const orgStat=()=>G.workforce.byOrganization.find(o=>o.id===org().id)||{};
const descendants=o=>nodes().filter(x=>x.pathIds?.includes(o.id));
const peopleUnder=o=>G.workforce.people.filter(p=>nodes().find(x=>x.id===p.organizationId)?.pathIds?.includes(o.id));
const children=o=>nodes().filter(x=>x.parentId===o.id);
const tab=(id)=>{document.querySelectorAll('[data-dwtab]').forEach(b=>{b.classList.toggle('on',b.dataset.dwtab===id);b.setAttribute('aria-selected',String(b.dataset.dwtab===id));});['catalog','lineage','knowledge'].forEach(t=>$(t+'Panel').hidden=t!==id);};
function setupGraph(){
 $('knowledgePanel').innerHTML='<div class="arch-modes"><button class="on" data-archmode="organization">▦ 部门组织架构</button><button data-archmode="workforce">◎ 人员组成架构</button><button data-archmode="events">⌘ 人员—组织—事件</button><small>项目模拟人口 / 实际源表关联 / 不做因果推断</small></div><div class="arch-tools"><label class="sr-only" for="archSearch">搜索组织或事件</label><input id="archSearch" placeholder="搜索部门、工号、项目或事件…"><label class="sr-only" for="archEventType">事件类型</label><select id="archEventType" hidden><option value="all">全部事件类型</option>'+Object.entries(eventNames).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select><span id="archScope"></span></div><div id="archBody"></div><div class="arch-note" id="archNote"></div>';
 $('knowledgePanel').querySelectorAll('[data-archmode]').forEach(b=>b.onclick=()=>{mode=b.dataset.archmode;$('archSearch').value='';drawGraph();});
 $('archSearch').oninput=drawGraph;$('archEventType').onchange=drawGraph;
 orgId=org().id;drawGraph();
}
function tree(){
 const q=$('archSearch').value.toLowerCase();
 return '<aside class="arch-tree"><div class="arch-tree-head"><span>组织树</span><small>'+nodes().length+' 单元</small></div>'+nodes().filter(o=>[o.name,o.id,o.path].join(' ').toLowerCase().includes(q)).map(o=>'<button data-org="'+esc(o.id)+'" class="'+(o.id===orgId?'on':'')+'" style="padding-left:'+Math.min(10+(o.pathIds.length-1)*11,56)+'px"><span>'+esc(o.name)+'</span><small>'+n(o.aggregateCount)+'</small></button>').join('')+'</aside>';
}
function bars(obj,total,limit=0){const e=Object.entries(obj||{}).sort((a,b)=>b[1]-a[1]);return (limit?e.slice(0,limit):e).map(([k,v])=>'<div class="arch-bar"><span>'+esc(k)+'</span><span class="track"><i style="width:'+(total?v/total*100:0)+'%"></i></span><b>'+n(v)+'</b><em>'+pc(v,total)+'%</em></div>').join('');}
function crumbs(){const o=org();return '<div class="arch-breadcrumb">'+o.pathIds.map(id=>{const a=nodes().find(x=>x.id===id);return '<button data-org="'+esc(id)+'">'+esc(a?.name||id)+'</button>';}).join('<i>/</i>')+'<span>第 '+o.level+' 层 · '+esc(o.organizationType||'')+'</span></div>';}
function orgSVG(){
 const center=org(),parent=nodes().find(o=>o.id===center.parentId),kids=children(center),shown=kids.slice(0,10),pos=[];
 if(parent)pos.push({o:parent,x:460,y:56,c:'#8caee1',r:'上级'});
 pos.push({o:center,x:460,y:178,c:'#22d3ee',r:'当前'});
 shown.forEach((o,i)=>pos.push({o,x:88+Math.floor(i%6)*152,y:330+Math.floor(i/6)*92,c:o.aggregateCount?'#759bff':'#4a6485',r:'下级'}));
 const lines=pos.filter(p=>p.o.id!==center.id).map(p=>'<path d="M460 '+(p.o.id===parent?.id?146:212)+' L'+p.x+' '+(p.y-28)+'" stroke="#355079" fill="none"/>').join('');
 return '<svg viewBox="0 0 920 520" role="group" aria-label="选中组织、上级与直接下级架构"><defs><pattern id="archGrid" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#263957"/></pattern><linearGradient id="archCur" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#123049"/><stop offset="1" stop-color="#0e2338"/></linearGradient></defs><rect width="920" height="520" fill="url(#archGrid)"/>'+lines+pos.map(p=>{const w=p.r==='当前'?196:150;return '<g class="arch-node" tabindex="0" role="button" data-org="'+esc(p.o.id)+'" transform="translate('+p.x+','+p.y+')"><rect x="'+(-w/2)+'" y="-32" width="'+w+'" height="70" rx="11" fill="'+(p.r==='当前'?'url(#archCur)':'#172b46')+'" stroke="'+p.c+'" stroke-width="'+(p.r==='当前'?2:1)+'"/><text text-anchor="middle" fill="'+p.c+'" y="-15" font-size="9" letter-spacing="1">'+p.r+'</text><text text-anchor="middle" fill="#e9f3ff" y="4" font-size="12">'+esc(p.o.name.slice(0,11))+'</text><text text-anchor="middle" fill="'+p.c+'" y="22" font-size="10">直属 '+n(p.o.directCount)+' · 含下级 '+n(p.o.aggregateCount)+'</text></g>';}).join('')+'<text x="24" y="500" fill="#6d8db7" font-size="10">上下级来自 parent_org_id；展示当前组织直接下级前10个，完整组织可在左侧浏览。</text></svg>';
}
function populationTable(rows){
 return '<div class="arch-table-wrap"><table class="arch-table"><thead><tr><th>模拟工号</th><th>所在组织 / 岗位</th><th>职级 / 状态</th><th>技能资料</th><th>查看</th></tr></thead><tbody>'+rows.slice(0,20).map(p=>'<tr><td><code>'+esc(p.employeeNo||p.id)+'</code></td><td>'+esc(nodes().find(o=>o.id===p.organizationId)?.name)+'<small>'+esc(p.position)+'</small></td><td>'+esc(p.grade)+'<small>'+esc(p.status)+'</small></td><td>'+p.skillCount+' 项记录<small>'+p.certifiedSkillCount+' 项有认证字段</small></td><td><a href="talent-report.html#people">完整矩阵 ↗</a></td></tr>').join('')+'</tbody></table></div>';
}
function levelPyramid(rows){
 const by={};rows.forEach(o=>{by[o.level]=(by[o.level]||0)+1});
 const max=Math.max(1,...Object.values(by));
 return '<div class="arch-pyramid">'+[1,2,3,4,5].map(l=>'<div class="arch-pyr-row"><span>L'+l+'</span><i style="width:'+(by[l]||0)/max*100+'%"></i><b>'+(by[l]||0)+' 单元</b></div>').join('')+'</div>';
}
function orgTable(rows){
 const max=Math.max(1,...rows.map(c=>c.aggregateCount));
 return '<div class="arch-table-wrap"><table class="arch-table"><thead><tr><th>组织单元</th><th>层级 / 职能</th><th>直接</th><th>含下级</th><th>含下级在岗 / 批准编制</th><th>子组织</th></tr></thead><tbody>'+rows.map(c=>'<tr><td><button class="arch-link" data-org="'+esc(c.id)+'">'+esc(c.name)+'</button><small>'+esc(c.path)+'</small></td><td>L'+c.level+' · '+esc(c.function||'—')+'</td><td>'+n(c.directCount)+'</td><td><div class="arch-mini-bar"><i style="width:'+c.aggregateCount/max*100+'%"></i><b>'+n(c.aggregateCount)+'</b></div></td><td>'+n(c.aggregateCount)+' / '+n(c.sourceApprovedCount)+'<small>余量 '+signed(c.sourceApprovedCount-c.aggregateCount)+'</small></td><td>'+children(c).length+'</td></tr>').join('')+'</tbody></table></div>';
}
function organization(){
 const o=org(),st=orgStat(),kids=children(o),rows=peopleUnder(o),desc=descendants(o);
 const mgrs=rows.filter(p=>String(p.grade||'').startsWith('M')).length;
 const span=mgrs?(o.aggregateCount/mgrs).toFixed(1):'—';
 const funcs={};desc.forEach(x=>{funcs[x.function||'未标注']=(funcs[x.function||'未标注']||0)+1});
 const onPost=o.sourceIsRollup?o.aggregateCount:o.directCount;
 const budgetGap=(o.sourceApprovedCount||0)-onPost;
 $('archBody').innerHTML='<div class="arch-layout">'+tree()+'<main class="arch-main">'+crumbs()+'<div class="arch-canvas">'+orgSVG()+'</div><div class="arch-detail"><h3>'+esc(o.name)+'</h3><p>'+esc(o.function?('组织职能：'+o.function+'。'):'')+esc(o.organizationType||'')+' · 第 '+o.level+' 层 · 上级 '+(o.parentId?(nodes().find(x=>x.id===o.parentId)?.name||'—'):'无（根节点）')+'。人数只纳入 3,000 在职模拟人口，编制字段保留源表原值。</p><div class="arch-metrics">'+[[o.directCount,'直接在职'],[o.aggregateCount,'含下级在职'],[kids.length,'直接下级组织'],[desc.length,'含下级单元'],[span,'人均管理幅度'],[budgetGap,'编制余量（批准-在岗）'],[st.withSkills||0,'有技能快照'],[pc(o.aggregateCount,G.workforce.total)+'%','占公司人口']].map(([v,k])=>'<div><b>'+fmt(v)+'</b><small>'+k+'</small></div>').join('')+'</div><div class="arch-summary-grid"><div class="arch-chart"><h4>含下级职级结构</h4>'+bars(st.aggregateGrades,o.aggregateCount)+'</div><div class="arch-chart"><h4>含下级在职状态</h4>'+bars(st.aggregateStatuses,o.aggregateCount)+'<h4 style="margin-top:20px">下级单元职能分布</h4>'+bars(funcs,desc.length)+'</div></div><div class="arch-chart" style="margin-top:16px"><h4>层级纵深 · 全部 5 层单元数</h4>'+levelPyramid(nodes())+'<p>层级来自 ORG02.org_level，不由人数反推；组织瘦身讨论需同时看层级、管理幅度与决策链长度。</p></div><h4 class="arch-h4">直接下级组织 · '+kids.length+' 个</h4>'+orgTable(kids)+'<h4 class="arch-h4">下属人员明细 · 前20条 / '+n(rows.length)+' 人</h4>'+populationTable(rows)+'</div></main></div>';
}
function workforce(){
 const o=org(),st=orgStat(),rows=peopleUnder(o),kids=children(o).filter(x=>x.aggregateCount>0);
 const g=G.workforce;
 const covered=rows.filter(p=>p.skillCount>0).length,cert=rows.filter(p=>p.certifiedSkillCount>0).length;
 const cats={};rows.forEach(p=>p.skillCodes.forEach(c=>{const s=g.skills.find(x=>x.code===c);if(s)cats[s.category]=(cats[s.category]||0)+1}));
 const pos={};rows.forEach(p=>{pos[p.position]=(pos[p.position]||0)+1});
 const max=Math.max(1,...kids.map(k=>k.aggregateCount));
 $('archBody').innerHTML='<div class="arch-layout">'+tree()+'<main class="arch-main">'+crumbs()+'<div class="arch-detail"><h3>人员组成 / '+esc(o.name)+'</h3><p>以 3,000 在职人口为基准；人员只属于一个直接组织，组织人数沿 parent 链向父节点汇总。技能记录来自 POP19 快照（2026-09-30），与人口日期分别标注。</p><div class="arch-metrics">'+[[o.aggregateCount,'含下级在职人口'],[covered,'有当期技能快照'],[cert,'有认证等级字段'],[rows.length-covered,'缺当期技能记录'],[rows.length,'本层可列明细'],[pc(covered,rows.length)+'%','技能快照覆盖率']].map(([v,k])=>'<div><b>'+fmt(v)+'</b><small>'+k+'</small></div>').join('')+'</div><div class="arch-chart"><h4>直接下级人口分布 · 面积权重 = '+n(o.aggregateCount)+' 人</h4><div class="arch-treemap">'+kids.slice(0,9).map(c=>'<button data-org="'+esc(c.id)+'" style="flex:'+Math.max(c.aggregateCount,1)+' 1 0"><span>'+esc(c.name)+'</span><strong>'+n(c.aggregateCount)+'</strong><span>'+pc(c.aggregateCount,o.aggregateCount)+'%</span></button>').join('')+'</div><p>上级直接人员 '+n(o.directCount)+' 人另计；点击板块下钻。无子组织时查看下方明细。</p></div><div class="arch-summary-grid"><div class="arch-chart"><h4>职级组成（不是能力评价）</h4>'+bars(st.aggregateGrades,o.aggregateCount)+'</div><div class="arch-chart"><h4>用工状态组成</h4>'+bars(st.aggregateStatuses,o.aggregateCount)+'<h4 style="margin-top:20px">岗位覆盖 · 前8项</h4>'+bars(pos,rows.length,8)+'</div></div><div class="arch-chart" style="margin-top:16px"><h4>技能域覆盖 · 按人员命中人次</h4>'+bars(cats,rows.length,10)+'<p>人次可重复：一人多技能记为多条；覆盖不等于认证通过，认证字段与仅快照人群分开统计。</p></div><h4 class="arch-h4">人员明细 · 前20条 / '+n(rows.length)+' 人</h4>'+populationTable(rows)+'</div></main></div>';
}
function eventSVG(e){
 const ents=[{label:e.label||eventNames[e.type],kind:'发生事件',color:eventColors[e.type]||'#fbbf24'},
  {label:e.person?.employeeNo||'人员未匹配',kind:'涉及人员',color:'#34d399'},
  {label:e.before?.organization?.name||e.organization?.name||'未记录',kind:e.before?.organization?'原组织':'发生时组织',color:'#22d3ee'},
  {label:e.after?.organization?.name||e.project?.name||e.skill?.name||e.position?.name||'未提供',kind:e.after?.organization?'目标组织':e.project?'关联项目':e.skill?'评估技能':'发生时岗位',color:'#a78bfa'}];
 const pos=[[440,148],[112,148],[286,318],[594,318]];
 return '<svg viewBox="0 0 880 430" role="img" aria-label="事件与人员组织项目的源记录关联">'+pos.slice(1).map(p=>'<line x1="440" y1="148" x2="'+p[0]+'" y2="'+(p[1]-38)+'" stroke="#476185"/>').join('')+ents.map((x,i)=>'<g transform="translate('+pos[i][0]+','+pos[i][1]+')"><rect x="-108" y="-38" width="216" height="84" rx="12" fill="#172b46" stroke="'+x.color+'"/><text text-anchor="middle" y="-12" fill="'+x.color+'" font-size="10">'+x.kind+'</text><text text-anchor="middle" y="12" fill="#e8f4ff" font-size="12">'+esc(String(x.label).slice(0,17))+'</text></g>').join('')+'<text x="440" y="58" fill="#8aa6c9" font-size="12" text-anchor="middle">'+esc(e.date)+' / '+esc(eventNames[e.type])+'</text><text x="24" y="405" fill="#7793b8" font-size="10">关系来自事件记录与主键连接；时间相邻不表示因果，未匹配信息明确保留。</text></svg>';
}
function eventStats(shown){
 const byType={},byDate={};G.events.forEach(e=>byType[e.type]=(byType[e.type]||0)+1);
 shown.forEach(e=>{const m=String(e.date).slice(0,7);byDate[m]=(byDate[m]||0)+1;});
 const trans={};G.events.filter(e=>e.type==='status-change').forEach(e=>{const k=(e.before?.status||'未记录')+' → '+(e.after?.status||'未记录');trans[k]=(trans[k]||0)+1});
 const reasons={};G.events.filter(e=>e.type==='job-change').forEach(e=>{const k=e.recordedReason||e.subtype||'未填写原因';reasons[k]=(reasons[k]||0)+1});
 const orgs={};G.events.filter(e=>e.project).forEach(e=>{const k=e.organization?.name||'未匹配组织';orgs[k]=(orgs[k]||0)+1});
 const levels={};G.events.filter(e=>e.type==='skill-assessment').forEach(e=>{const k=e.after?.level??'未评级';levels[k]=(levels[k]||0)+1});
 return '<div class="arch-chart" style="padding:0 0 16px"><h4>事件类型分布 · 已展示 '+G.events.length+' 条（每类最新 120）</h4><div class="arch-legend">'+Object.entries(byType).map(([k,v])=>'<span><i style="background:'+eventColors[k]+'"></i>'+eventNames[k]+' '+v+'</span>').join('')+'</div><div class="arch-stack">'+Object.entries(byType).map(([k,v])=>'<i style="width:'+v/G.events.length*100+'%;background:'+eventColors[k]+'" title="'+eventNames[k]+' '+v+'"></i>').join('')+'</div></div><div class="arch-chart-grid"><div class="arch-chart"><h4>用工状态流转 · status-change</h4>'+bars(trans,120)+'</div><div class="arch-chart"><h4>异动原因 · job-change</h4>'+bars(reasons,120,8)+'</div><div class="arch-chart"><h4>项目事件所属组织 · 前 8</h4>'+bars(orgs,Object.values(orgs).reduce((a,b)=>a+b,0),8)+'</div><div class="arch-chart"><h4>技能评估结果分布 · 等级来自源记录</h4>'+bars(levels,120)+'<p class="arch-foot">仅统计已返回的 120 条评估事件，不外推为全员能力变化。</p></div></div><div class="arch-chart" style="margin-bottom:16px"><h4>事件发生月份分布 · 当前筛选</h4>'+bars(byDate,Math.max(1,...Object.values(byDate)))+'</div>';
}
function events(){
 const q=$('archSearch').value.toLowerCase(),type=$('archEventType').value;
 const shown=G.events.filter(e=>(type==='all'||e.type===type)&&[e.label,e.person?.employeeNo,e.organization?.name,e.project?.name,e.date,e.recordedReason].join(' ').toLowerCase().includes(q));
 const e=shown.find(x=>x.id===eventId)||shown[0];eventId=e?.id||'';
 if(!e){$('archBody').innerHTML='<div class="arch-detail"><p class="dw-empty">当前筛选没有事件。事件库每类展示最新 120 条，不表示所有历史记录均已加载。</p></div>';return;}
 const allFields=Object.entries(e.source?.fields||{});
 $('archBody').innerHTML='<div class="arch-layout"><aside class="arch-event-list"><div class="arch-tree-head"><span>事件流</span><small>'+shown.length+' 条</small></div>'+shown.map(x=>'<button class="arch-event '+(x.id===e.id?'on':'')+'" data-event="'+esc(x.id)+'"><i style="background:'+(eventColors[x.type]||'#64748b')+'"></i><div><small>'+esc(x.date)+' · '+esc(eventNames[x.type])+'</small><b>'+esc(x.label)+'</b><span>'+esc(x.person?.employeeNo||x.person?.id)+' / '+esc(x.organization?.name||'发生时组织未匹配')+'</span></div></button>').join('')+'</aside><main class="arch-main">'+eventStats(shown)+'<div class="arch-canvas">'+eventSVG(e)+'</div><div class="arch-detail"><h3>'+esc(e.label)+'</h3><p>'+esc(e.evidenceBoundary||'结构关联不代表因果。')+'</p><div class="arch-event-facts"><div><small>发生日期 / 事件编号</small><b>'+esc(e.date)+' / '+esc(e.id)+'</b></div><div><small>涉及人员 / 当前状态</small><b>'+esc(e.person?.employeeNo||e.person?.id)+' / '+esc(e.person?.currentStatus)+'</b></div><div><small>源表 / 时间字段</small><b>'+esc(e.source?.table)+' / '+esc(e.source?.dateField)+'</b></div><div><small>原状态 / 等级</small><b>'+esc(e.before?.grade||e.before?.status||e.before?.level||'原表未提供')+'</b></div><div><small>目标状态 / 等级</small><b>'+esc(e.after?.grade||e.after?.status||e.after?.level||'原表未提供')+'</b></div><div><small>原因 / 审批记录</small><b>'+esc(e.recordedReason||e.approvalStatus||'原表未提供')+'</b></div></div><h4 class="arch-h4">事件原始字段 · '+esc(e.source?.recordId)+'</h4><div class="arch-table-wrap"><table class="arch-table"><thead><tr><th>源字段</th><th>记录值</th><th>出处</th></tr></thead><tbody>'+allFields.map(([k,v])=>'<tr><td><code>'+esc(k)+'</code></td><td>'+esc(v||'未填写')+'</td><td>'+esc(e.source?.table)+'</td></tr>').join('')+'</tbody></table></div><div class="dw-contract"><h5>历史语境与事件链</h5><p>'+esc(e.person?.contextRule)+'；'+esc(e.timeline?.scope||'仅在已展示的事件中寻找同一人员前后记录')+'</p><p>发生时组织：'+esc(e.organization?.path||'未匹配，不能使用当前组织冒充历史组织')+'</p><p>当前组织：'+esc(e.person?.currentOrganization?.path||'未匹配')+'（仅作当前身份参照）</p>'+[e.timeline?.previousId,e.timeline?.nextId].filter(Boolean).map(id=>'<button class="btn ghost" style="font-size:11px;padding:7px 11px;margin:4px" data-event="'+esc(id)+'">同人相邻事件 '+esc(id)+'</button>').join('')+'<p class="arch-foot">'+esc(e.timeline?.relation||'')+'</p></div></div></main></div>';
}
function drawGraph(){
 document.querySelectorAll('[data-archmode]').forEach(b=>b.classList.toggle('on',b.dataset.archmode===mode));$('archEventType').hidden=mode!=='events';
 $('archScope').textContent=mode==='events'?'展示事件 '+G.events.length+' 条（每类最新 120）':'全组织 '+nodes().length+' 单元 · 在职 '+n(G.workforce.total)+' 人';
 if(mode==='organization')organization();else if(mode==='workforce')workforce();else events();
 $('archBody').querySelectorAll('[data-org]').forEach(b=>{const choose=()=>{orgId=b.dataset.org;$('archSearch').value='';drawGraph();};b.onclick=choose;b.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose();}};});
 $('archBody').querySelectorAll('[data-event]').forEach(b=>b.onclick=()=>{eventId=b.dataset.event;$('archSearch').value='';$('archEventType').value='all';drawGraph();});
 $('archNote').textContent='人口快照 '+(G.meta?.asOf||'2026-10-31')+'；技能 '+(G.workforce.skillAsOf||'2026-09-30')+'。组织人数只纳入 3,000 在职人员；事件包含当前在职及历史离职人员，每类仅最新 120 条。'+(G.meta?.eventQuality?.missingHistoricalContext||0)+' 条事件缺历史任职语境，保留空值，不套用当前组织。时间相邻不表示因果。';
}
function boardMap(){
 $('lineageView').innerHTML='<div class="board-map"><div class="board-heading"><h3>企业数据板块 / 字段级关联地图</h3><span>6 个数据域 · '+A.assets.length+' 项已登记资产 · 加工表设计与已实现输出分开</span></div><div class="board-grid">'+Object.entries(boardDefs).map(([id,d])=>{const assets=A.assets.filter(a=>a.domain===id);return '<button class="board '+(id===boardId?'on':'')+'" data-board="'+id+'" style="--tone:'+d.tone+'"><div class="board-top"><span class="board-symbol">'+d.symbol+'</span><h4>'+d.title+'</h4></div><p>'+d.description+'</p><small>'+assets.length+' 项源资产 · '+d.outputs.slice(0,2).join(' / ')+'</small><div class="board-fields">'+d.keys.slice(0,4).map(k=>'<code>'+k+'</code>').join('')+'</div></button>';}).join('')+'</div></div><div class="board-detail" id="boardDetail"></div>';
 $('lineageView').querySelectorAll('[data-board]').forEach(b=>b.onclick=()=>{boardId=b.dataset.board;boardMap();});boardDetail();
}
function boardDetail(){
 const d=boardDefs[boardId],assets=A.assets.filter(a=>a.domain===boardId),ids=new Set(assets.map(a=>a.id));
 const joins=A.lineage.filter(l=>l.sourceField&&l.targetField&&(ids.has(l.source)||ids.has(l.target)));
 const sourceName=id=>A.assets.find(a=>a.id===id)?.name||id;
 const sourceTable=id=>A.assets.find(a=>a.id===id)?.source?.table||id;
 const sourceDesc=a=>[a.source?.path,a.source?.section].filter(Boolean).join(' # ');
 const status=a=>a.coverage==='simulated-detail'?'项目模拟明细':a.coverage==='sample'?'网站样本（不可外推）':'网站模拟汇总';
 const rows=assets.reduce((s,a)=>s+a.rows,0);
 const warn=assets.reduce((s,a)=>s+(a.quality?.warnings?.length||0),0);
 $('boardDetail').innerHTML='<div class="board-detail-head"><div><span class="board-kicker" style="color:'+d.tone+'">'+d.symbol+' '+d.title+'</span><h3>具体内容、关联字段与加工设计</h3><p class="intro">'+d.description+'</p></div><div class="board-kpis"><div><b>'+assets.length+'</b><small>源资产</small></div><div><b>'+n(rows)+'</b><small>登记记录</small></div><div><b>'+joins.length+'</b><small>已核验关联</small></div><div><b>'+warn+'</b><small>质量告警</small></div></div></div><div class="board-processing"><div><b>源数据登记</b><small>来源 / 主键 / 时点</small></div><em>→</em><div><b>明细关联与加工</b><small>去重 / join 键 / 版本</small></div><em>→</em><div><b>指标与证据输出</b><small>分母 / 范围 / 边界</small></div></div><h4 class="board-section-title"><i>01</i>当前已登记源表与内容</h4><div class="arch-table-wrap"><table class="arch-table"><thead><tr><th>源表 / 内容</th><th>数据粒度 / 主键</th><th>记录数 / 来源口径</th><th>来源文件</th></tr></thead><tbody>'+assets.map(a=>'<tr><td><b>'+esc(a.name)+'</b><small>'+esc(a.source?.table||a.id)+'</small></td><td>'+esc(a.grain)+'<small>PK: '+esc(Array.isArray(a.primaryKey)?a.primaryKey.join(' + '):a.primaryKey||'未提供')+'</small></td><td>'+n(a.rows)+'<small>'+status(a)+'</small></td><td><code>'+esc(sourceDesc(a))+'</code></td></tr>').join('')+'</tbody></table></div><h4 class="board-section-title"><i>02</i>板块之间的关联关系字段</h4>'+(joins.map(l=>'<div class="board-join"><div><b>'+esc(sourceName(l.source))+'</b><code>'+esc(sourceTable(l.source))+'.'+esc(l.sourceField)+'</code><small>原表字段 / '+esc(l.kind||'foreign-key')+'</small></div><div class="arrow">→</div><div><b>'+esc(sourceName(l.target))+'</b><code>'+esc(sourceTable(l.target))+'.'+esc(l.targetField)+'</code><small>'+(l.orphanRows!==undefined?'未匹配 '+l.orphanRows+' 行':'声明关联，尚未逐行核验')+'</small></div></div>').join('')||'<p class="dw-muted">本板块暂无已核验跨表外键；不可把中文部门名当作稳定连接键。网站 dept 与项目 org_id 编码尚未映射。</p>')+'<h4 class="board-section-title"><i>03</i>源字段与质量检查</h4>'+assets.map(a=>'<details><summary>'+esc(a.name)+' · '+a.fields.length+' 个字段 · 主键重复 '+(a.quality.duplicateKeys??'未测')+' 行</summary><div class="arch-table-wrap" style="margin-top:13px"><table class="arch-table"><thead><tr><th>源字段</th><th>类型</th><th>非空记录</th><th>非空率</th><th>加工规则</th></tr></thead><tbody>'+a.fields.map(f=>'<tr><td><code>'+esc(f.name)+'</code></td><td>'+esc(f.type)+'</td><td>'+n(f.nonNull)+' / '+n(a.rows)+'</td><td>'+esc(f.completeness??'未测')+'%</td><td>'+((Array.isArray(a.primaryKey)?a.primaryKey.includes(f.name):a.primaryKey===f.name)?'保留主键；空值或重复需核查':'原值保留；日期/枚举按字典校验')+'</td></tr>').join('')+'</tbody></table></div></details>').join('')+'<h4 class="board-section-title"><i>04</i>加工表格设计 / 不是已落库数据</h4><div class="mart-grid"><article class="mart-card"><span class="mart-badge">拟建加工表</span><h4>主题明细与分析宽表</h4><code>'+d.mart+'</code><p><b>一行的含义：</b>'+d.grain+'</p><p><b>加工：</b>'+d.method+'</p><p><b>输出：</b>'+d.outputs.join(' / ')+'</p><div class="mart-cols"><div class="mart-cols-head"><span>目标字段</span><span>类型</span><span>来源 / 规则</span></div>'+d.martCols.map(([c,t,r])=>'<div><code>'+esc(c)+'</code><span>'+esc(t)+'</span><small>'+esc(r)+'</small></div>').join('')+'</div><p><b>审计字段：</b>source_table、source_record_id、source_date、transform_version、quality_flag。</p></article><article class="mart-card"><span class="mart-badge">已实现：发布时只读 JSON 快照</span><h4>当前产品数据接口</h4><code>'+(boardId==='analytics'?'metrics.json':'assets.json / talent-data.json / organization-graph.json')+'</code><p>从项目文件或明确的模拟汇总脚本生成；页面不是实时数据库查询。</p><p>关联列必须经过主键检查，缺失保留 null；新主题加工表上线前验证分母、去重规则、历史有效期与反证。</p><p><b>消费者：</b>数据地图、组织架构、人才报告、事件证据；旧报告主题链接不自动成为直接取数血缘。</p></article></div><div class="dw-contract"><h5>加工表验收清单</h5><p>①主键唯一 ②跨表 join 不产生重复膨胀 ③发生日期与快照日期分开 ④有效期可回溯 ⑤空值不补零 ⑥来源版本可复算 ⑦最小字段授权。</p><p>网站模拟部门编码与项目 org_id 尚未统一；跨体系加工需正式映射表，禁止仅按名称直接连接。</p></div>';
}
async function init(){
 try{
  const [a,g]=await Promise.all([fetch('/api/assets'),fetch('/api/organization-graph')]);if(!a.ok||!g.ok)throw new Error('架构数据快照暂不可用');A=await a.json();G=await g.json();
  setupGraph();boardMap();
  document.addEventListener('click',e=>{const link=e.target.closest('[data-lineage]');if(!link)return;e.preventDefault();e.stopImmediatePropagation();boardId=A.assets.find(a=>a.id===link.dataset.lineage)?.domain||'people';tab('lineage');boardMap();},true);
  document.querySelectorAll('[data-dwtab]').forEach(b=>b.addEventListener('click',e=>{if(b.dataset.dwtab==='catalog')return;e.preventDefault();e.stopImmediatePropagation();tab(b.dataset.dwtab);if(b.dataset.dwtab==='lineage')boardMap();else drawGraph();},true));
  $('assetStats').innerHTML=[[3000,'项目在职人口'],[A.assets.length,'已登记数据资产'],[nodes().length,'全量组织单元'],[G.events.length,'已展示源记录事件']].map(([v,k])=>'<div><strong>'+n(v)+'</strong><span>'+k+'</span></div>').join('');
 }catch(e){$('assetWarnings').insertAdjacentHTML('afterbegin','<p>'+esc(e.message)+'</p>');}
}
init();
})();
