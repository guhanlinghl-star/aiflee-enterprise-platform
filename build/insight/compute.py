import sqlite3, json, statistics, datetime
from collections import defaultdict, Counter
DB='/Users/ghl/Desktop/AI人力资源产品/output/sim_data/yunqi_hr.db'
c=sqlite3.connect(DB); c.row_factory=sqlite3.Row
def pct(a,b): return round(a/b*100,1) if b else 0
def median(xs): return round(statistics.median(xs),1) if xs else 0

emps={r['emp_id']:r for r in c.execute("select emp_id,org_id,position_id,grade_code,service_months,is_key_position,highest_degree,gender,hire_date,emp_status from PPL01_dim_employee where emp_status in ('正式在职','试用期')")}
HC=len(emps)
orgs={r['org_id']:r for r in c.execute("select org_id,org_name,parent_org_id,org_level from ORG02_dim_org_unit")}
def bu_of(oid):
    seen=0
    while oid in orgs and (orgs[oid]['org_level'] or 0)>2 and seen<12:
        oid=orgs[oid]['parent_org_id']; seen+=1
    return orgs[oid]['org_name'] if oid in orgs else '其他'

skills={r['skill_code']:dict(r) for r in c.execute("select * from POP18_dim_skill")}
def lvl(r):
    lv=r['manager_level'] or r['certified_level'] or r['self_level']
    return 3 if lv=='Y' else int(lv[1])
snap=defaultdict(dict)
for r in c.execute("select * from POP19_snap_employee_skill"):
    snap[r['emp_id']].setdefault(r['data_date'],{})[r['skill_code']]=lvl(r)
latest=defaultdict(dict)
for r in c.execute("select * from POP19_snap_employee_skill where data_date='2026-09-30'"):
    latest[r['emp_id']][r['skill_code']]=lvl(r)
active_with=[e for e in latest if e in emps]
SKN=sum(len(v) for e,v in latest.items() if e in emps)
ld=Counter(v for e in active_with for v in latest[e].values())

meta={'asOf':'2026-10-31','company':'云启科技','headcount':HC,
 'formal':sum(1 for r in emps.values() if r['emp_status']=='正式在职'),
 'probation':sum(1 for r in emps.values() if r['emp_status']=='试用期'),
 'managers':sum(1 for r in emps.values() if (r['grade_code'] or '').startswith('M')),
 'avgTenureMonths':round(sum(r['service_months'] or 0 for r in emps.values())/HC,1),
 'medianTenureMonths':median([r['service_months'] or 0 for r in emps.values()]),
 'degrees':dict(Counter(r['highest_degree'] for r in emps.values())),
 'gender':dict(Counter(r['gender'] for r in emps.values())),
 'keyPositions':len({r['position_id'] for r in emps.values() if r['is_key_position']==1}),
 'skillRecords':SKN,'skillCovered':len(active_with),'skillCoveragePct':pct(len(active_with),HC),
 'skillCount':len(skills),'categoryCount':len(set(s['skill_category'] for s in skills.values())),
 'coreShare':70.9,'attrition':14.6,'rdAttrition':21.3,'costPerHeadWan':22.7}
key_emp={e for e,r in emps.items() if r['is_key_position']==1}
meta['keyCovered']=len({emps[e]['position_id'] for e in active_with if e in key_emp})
meta['keyCoveragePct']=pct(meta['keyCovered'],meta['keyPositions'])

AI5=['SK_DAT_0304','SK_DAT_0305','SK_DAT_0306','SK_DAT_0307','SK_DAT_0308']
AI_ALL=AI5+['SK_DAT_0309']
ai_cohort={e for e,sk in latest.items() if e in emps and any(s in AI5 and v>=3 for s,v in sk.items())}
ai_any={e for e,sk in latest.items() if e in emps and any(s in AI5 for s in sk)}
ai_lead={e for e,sk in latest.items() if e in emps and sum(1 for s in AI5 if sk.get(s,0)>=4)>=2}
ai_blank=HC-len(ai_any)
meta.update({'aiCohort':len(ai_cohort),'aiCohortPct':pct(len(ai_cohort),HC),
 'aiAny':len(ai_any),'aiAnyPct':pct(len(ai_any),HC),'aiLead':len(ai_lead),'aiBlank':ai_blank})

# growth
both=[e for e,v in snap.items() if len(v)==2 and e in emps]
def avg(e,d): return sum(snap[e][d].values())/len(snap[e][d])
delta={e:avg(e,'2026-09-30')-avg(e,'2026-06-30') for e in both}
assessed={r[0] for r in c.execute("select distinct emp_id from POP20_fact_skill_assessment")}
trained={r[0] for r in c.execute("select distinct emp_id from POP14_fact_training_enroll")}
perf={r['emp_id']:r['final_grade'] for r in c.execute("select emp_id,final_grade from PTL12_fact_perf_review where cycle_code='PC2026H1'")}
GR={'A':[],'B':[],'C':[],'D':[]}
for e in both:
    x=delta[e]
    if x>=0.5: GR['A'].append(e)
    elif x<=-0.34: GR['C'].append(e)
    elif e in assessed or e in trained: GR['B'].append(e)
    else: GR['D'].append(e)
unclass=[e for e in emps if e not in both]
def cls_stats(key):
    es=GR[key]; n=len(es)
    return {'n':n,'sharePct':pct(n,len(both)),
      'avgDelta':round(statistics.mean(delta[e] for e in es),2),
      'medianDelta':round(statistics.median(delta[e] for e in es),2),
      'perfSA':pct(sum(1 for e in es if perf.get(e) in ('S','A')),n),
      'perfSA_n':sum(1 for e in es if perf.get(e) in ('S','A')),
      'perfC':pct(sum(1 for e in es if perf.get(e)=='C'),n),
      'perfC_n':sum(1 for e in es if perf.get(e)=='C'),
      'aiPct':pct(sum(1 for e in es if e in ai_cohort),n),
      'ai_n':sum(1 for e in es if e in ai_cohort),
      'assessPct':pct(sum(1 for e in es if e in assessed),n),
      'trainPct':pct(sum(1 for e in es if e in trained),n),
      'teachPct':pct(sum(1 for e in es if any(v>=4 for v in latest.get(e,{}).values())),n),
      'medTenure':median([emps[e]['service_months'] or 0 for e in es]),
      'avgSkills':round(statistics.mean(len(latest.get(e,{})) for e in es),1)}
growth={'sample':len(both),'samplePct':pct(len(both),HC),'unclass':len(unclass),
 'unclassNew':sum(1 for e in unclass if e in latest and '2026-06-30' not in snap[e]),
 'unclassNoSkill':sum(1 for e in unclass if e not in latest),
 'classes':{k:cls_stats(k) for k in 'ABCD'}}
growth['jump']=sum(1 for e in GR['A'] if delta[e]>=1.0)
growth['mild']=len(GR['A'])-growth['jump']
ups=Counter(); downs=Counter()
for e in both:
    a=snap[e]['2026-06-30']; b=snap[e]['2026-09-30']
    for s,v in b.items():
        if s in a:
            if v>a[s]: ups[s]+=1
            elif v<a[s]: downs[s]+=1
growth['topUp']=[{'name':skills[s]['skill_name'],'n':n} for s,n in ups.most_common(8)]
growth['topDown']=[{'name':skills[s]['skill_name'],'n':n} for s,n in downs.most_common(8)]
growth['netAI']=[{'name':skills[s]['skill_name'],'net':ups[s]-downs[s],'up':ups[s],'down':downs[s]} for s in AI5]
growth['netAI'].sort(key=lambda x:-x['net'])
growth['companyPerfSA']=pct(sum(1 for e,g in perf.items() if e in emps and g in ('S','A')),sum(1 for e in perf if e in emps))
q=defaultdict(lambda:{'up':0,'new':0,'same':0})
for r in c.execute("select assess_date,level_before,level_after from POP20_fact_skill_assessment"):
    d=r['assess_date']; qn='2026 Q%d'%((int(d[5:7])-1)//3+1)
    lb=r['level_before']; la=r['level_after']
    if lb=='无': q[qn]['new']+=1
    elif int(la[1])>int(lb[1]): q[qn]['up']+=1
    else: q[qn]['same']+=1
growth['trend']=[{'q':k,**v,'total':v['up']+v['new']+v['same'],'rate':pct(v['up']+v['new'],v['up']+v['new']+v['same'])} for k,v in sorted(q.items())]
def case(e):
    return {'id':'E-'+e[-4:],'delta':round(delta[e],2),'grade':perf.get(e,'—'),
      'tenure':emps[e]['service_months'],
      'skills':[skills[s]['skill_name'] for s,v in sorted(latest.get(e,{}).items(),key=lambda x:-x[1])],
      'levels':[v for s,v in sorted(latest.get(e,{}).items(),key=lambda x:-x[1])],
      'bu':bu_of(emps[e]['org_id'])}
candA=[e for e in GR['A'] if perf.get(e)=='A' and 'SK_DAT_0306' in latest.get(e,{})]
growth['caseA']=case(max(candA,key=lambda e:delta[e])) if candA else case(max(GR['A'],key=lambda e:delta[e]))
candC=[e for e in GR['C'] if (emps[e]['service_months'] or 0)>24]
growth['caseC']=case(min(candC,key=lambda e:delta[e])) if candC else case(min(GR['C'],key=lambda e:delta[e]))

# skills
cat_stats=defaultdict(lambda:{'nSkills':0,'emps':0})
skill_stats=[]
for code,d in skills.items():
    es=[e for e in active_with if code in latest[e]]
    lv=[latest[e][code] for e in es]
    cat_stats[d['skill_category']]['nSkills']+=1
    cat_stats[d['skill_category']]['emps']+=len(es)
    if es:
        skill_stats.append({'code':code,'name':d['skill_name'],'cat':d['skill_category'],
          'n':len(es),'cov':pct(len(es),HC),'avg':round(sum(lv)/len(lv),2),
          'l4':pct(sum(1 for x in lv if x>=4),len(lv)),'l4n':sum(1 for x in lv if x>=4),
          'half':d['half_life_months'],'scarce':d['is_scarce'],'core':d['is_core_skill']})
for k,v in cat_stats.items():
    v['coverage']=pct(v['emps'],HC)
cats=[{'name':k,**v} for k,v in sorted(cat_stats.items(),key=lambda x:-x[1]['emps'])]
skill_stats.sort(key=lambda x:-x['n'])
TECH={'编程语言','后端技术','前端技术','测试与质量','云与运维','数据与算法','安全','产品设计'}
tech=sorted([x for x in skill_stats if x['cat'] in TECH],key=lambda x:-x['n'])
skills_payload={'total':len(skills),'cats':cats,'top':skill_stats[:12],'techTop':tech[:12],'bottom':skill_stats[-8:],
 'span':round(skill_stats[0]['n']/max(1,skill_stats[-1]['n']),1),
 'techSpan':round(tech[0]['n']/max(1,tech[-1]['n']),1),
 'medianHold':median([len(latest[e]) for e in active_with]),
 'levelDistAll':{f'L{k}':ld.get(k,0) for k in range(1,6)},
 'levelDistPct':{f'L{k}':pct(ld.get(k,0),sum(ld.values())) for k in range(1,6)}}
# funnel any level
def holders(pred): return len({e for e in active_with if any(pred(skills[s]) for s in latest[e])})
eng=holders(lambda d: d['skill_category'] in ('编程语言','后端技术','前端技术','测试与质量','云与运维'))
data=holders(lambda d: d['skill_name'] in ('数据仓库分层建模','Spark 开发','Flink 实时计算'))
algo=holders(lambda d: d['skill_name'] in ('机器学习工程','推荐系统','A/B 实验设计'))
app=holders(lambda d: d['skill_name'] in ('RAG 检索增强','向量检索'))
model=holders(lambda d: d['skill_name']=='大模型微调')
baseN=len(active_with)
stages=[('有技能档案','PPL19 快照',baseN),('工程底座','编程语言 · 后端 · 前端 · 测试 · 云',eng),
 ('数据底座','数仓 · Spark · Flink',data),('算法提炼','机器学习 · 推荐 · A/B',algo),
 ('应用落地','RAG · 向量检索',app),('模型适配','大模型微调（深水区）',model)]
skills_payload['funnel']=[{'name':n,'desc':d,'n':v,'pct':pct(v,baseN),'pass':pct(v,baseN)} for n,d,v in stages]
skills_payload['funnelDrop']=pct(model,baseN)
skills_payload['funnelNote']='各层为持有该层任一技能（L1-L5）的去重人数；层级间非严格包含，中位仅 3 项技能，漏斗同时受档案完整度影响。'
skills_payload['frontendGap']=True

# AI
ai_skills=[]
for code in AI_ALL:
    d=skills[code]; es=[e for e in active_with if code in latest[e]]; lv=[latest[e][code] for e in es]
    ai_skills.append({'code':code,'name':d['skill_name'],'n':len(es),'cov':pct(len(es),HC),
      'avg':round(sum(lv)/len(lv),2),'l4':pct(sum(1 for x in lv if x>=4),len(lv)),
      'l5':sum(1 for x in lv if x==5),'teach':sum(1 for x in lv if x>=4),
      'qualified':sum(1 for x in lv if x>=3),'master':sum(1 for x in lv if x>=4),
      'half':d['half_life_months'],'scarce':d['is_scarce'],'core':d['is_core_skill']})
bu_rows={}
for e,r in emps.items():
    b=bu_of(r['org_id']); bu_rows.setdefault(b,{'n':0,'ai':0,'lead':0})
    bu_rows[b]['n']+=1
    if e in ai_cohort: bu_rows[b]['ai']+=1
    if e in ai_lead: bu_rows[b]['lead']+=1
bus=[{'name':k,'n':v['n'],'share':pct(v['n'],HC),'ai':v['ai'],'aiPct':pct(v['ai'],v['n']),'lead':v['lead']} for k,v in bu_rows.items() if v['n']>=20]
bus.sort(key=lambda x:-x['n'])
ai_levels=Counter()
for e in active_with:
    for s in AI5:
        if s in latest[e]: ai_levels[latest[e][s]]+=1
train=[]
for r in c.execute("""select co.course_name, count(*) n, sum(en.complete_status='已结业') done,
 avg(en.exam_score) score, sum(en.cost_allocated) cost, sum(en.is_certified) cert
 from POP14_fact_training_enroll en join POP13_fact_course_session se on en.session_id=se.session_id
 join POP12_dim_course co on se.course_code=co.course_code group by 1 order by n desc"""):
    if any(k in r['course_name'] for k in ['大模型','RAG','数据仓库','数据驱动']):
        train.append({'name':r['course_name'],'n':r['n'],'done':r['done'],'donePct':pct(r['done'],r['n']),
          'score':round(r['score'] or 0,1),'cost':round(r['cost'] or 0),'cert':r['cert'] or 0})
ai_payload={'cohort':len(ai_cohort),'cohortPct':pct(len(ai_cohort),HC),
 'any':len(ai_any),'anyPct':pct(len(ai_any),HC),'lead':len(ai_lead),
 'apply':len(ai_cohort)-len(ai_lead),'touch':len(ai_any)-len(ai_cohort),
 'blank':ai_blank,'skills':ai_skills,'bus':bus,
 'levels':{f'L{k}':ai_levels.get(k,0) for k in range(1,6)},
 'train':train}

# migration
base={s:sum(1 for e in active_with if s in latest[e]) for s in skills}
spec=[('SK_ENG_0003','SK_ENG_0002'),('SK_SOFT_1004','SK_BIZ_0901'),('SK_DAT_0304','SK_DAT_0305'),
 ('SK_DAT_0308','SK_DAT_0306'),('SK_DAT_0307','SK_DAT_0306'),('SK_BAC_0101','SK_DAT_0301'),
 ('SK_QAS_0501','SK_DAT_0309'),('SK_BIZ_0901','SK_PRD_0701')]
pairs=[]
for a,b in spec:
    na=base[a]; nb=base[b]; bothn=sum(1 for e in active_with if a in latest[e] and b in latest[e])
    if not na or not nb: continue
    p=bothn/na*100; lift=(bothn/len(active_with))/((na/len(active_with))*(nb/len(active_with)))
    same=skills[a]['skill_category']==skills[b]['skill_category']
    if (same and p>=8 and lift>=1.4) or p>=18: tier='相邻'
    elif p>=3 or lift>=1.2: tier='中等'
    else: tier='远域'
    if tier=='相邻': months=min(5,max(3,round(3+(15-p)/6)))
    elif tier=='中等': months=round(6+(6-p)*1.5)
    else: months=round(12+(3-p)*2)
    pairs.append({'from':skills[a]['skill_name'],'to':skills[b]['skill_name'],'fromCode':a,'toCode':b,
      'n':bothn,'p':round(p,1),'lift':round(lift,2),'same':same,'tier':tier,
      'months':months,'cost':round(0.8+0.15*months,1),'weight':min(100,round(p*5)),
      'fromN':na,'toN':nb})
pairs.sort(key=lambda x:(['相邻','中等','远域'].index(x['tier']),-x['p']))
heat_codes=['SK_DAT_0308','SK_DAT_0306','SK_DAT_0307','SK_DAT_0305','SK_DAT_0304','SK_BAC_0101','SK_DAT_0301','SK_PRD_0701']
heat=[]
for a in heat_codes:
    for b in heat_codes:
        if a==b: continue
        bn=sum(1 for e in active_with if a in latest[e] and b in latest[e])
        heat.append({'a':skills[a]['skill_name'],'b':skills[b]['skill_name'],'p':round(pct(bn,base[a]),1)})
migration={'pairs':pairs,'heat':heat,
 'levels':{f'L{k}':{'n':ld.get(k,0),'pct':pct(ld.get(k,0),sum(ld.values()))} for k in range(1,6)}}
for s in AI_ALL:
    d=skills[s]; es=[e for e in active_with if s in latest[e]]
    migration.setdefault('pass',{})[d['skill_name']]={'qualified':sum(1 for e in es if latest[e][s]>=3),
      'master':sum(1 for e in es if latest[e][s]>=4),'n':len(es)}

# job
algo_pos=[r for r in c.execute("select * from ORG07_dim_position where position_name='高级算法工程师'")]
algo_ids={r['position_id'] for r in algo_pos}
algo_emps=[e for e,r in emps.items() if r['position_id'] in algo_ids]
algo_perf=[perf.get(e) for e in algo_emps]
jd=c.execute("select * from ORG10_fact_jd_version where position_id='POS00095' order by version_no desc limit 1").fetchone()
qual=[dict(r) for r in c.execute("select * from ORG11_fact_position_qualification where position_id='POS00095'")]
p6sal=[]
for r in c.execute("select emp_id,monthly_fixed_total,effective_start_date,grade_code from PTL18_snap_salary_structure order by emp_id,effective_start_date"):
    if (r['grade_code'] or '').startswith('P6') and r['emp_id'] in emps: p6sal.append(r['monthly_fixed_total'])
fill=[]
for r in c.execute("select * from PTL01_fact_hc_requisition where position_name='高级算法工程师'"):
    if r['actual_onboard_date'] and r['request_date']:
        try:
            d1=datetime.date.fromisoformat(r['request_date']); d2=datetime.date.fromisoformat(r['actual_onboard_date'])
            fill.append((d2-d1).days)
        except: pass
job={'title':'高级算法工程师','grade':'P6','positions':len(algo_pos),
 'incumbents':sum(r['incumbent_count'] or 0 for r in algo_pos),
 'org':'增长数据组','family':'算法数据','confidence':'高',
 'masterPct':pct(sum(1 for e in algo_emps if emps[e]['highest_degree'] in ('硕士','博士')),len(algo_emps)),
 'medTenure':median([emps[e]['service_months'] or 0 for e in algo_emps]),
 'perfSA':pct(sum(1 for g in algo_perf if g in ('S','A')),len(algo_emps)),
 'aiPct':pct(sum(1 for e in algo_emps if e in ai_cohort),len(algo_emps)),
 'salaryMedian':median(p6sal),'salaryP25':round(statistics.quantiles(p6sal,n=4)[0]) if len(p6sal)>4 else 0,
 'salaryP75':round(statistics.quantiles(p6sal,n=4)[2]) if len(p6sal)>4 else 0,
 'fillMedian':median(fill),'fillN':len(fill),
 'reqs2026':10,'hc2026':18,'hired2026':18,'gapProject':26,'demand':64,'ready':38,
 'jd':{'purpose':jd['job_purpose'],'duties':json.loads(jd['key_responsibilities']),
   'edu':jd['qual_education'],'exp':jd['qual_experience_years'],
   'skills':jd['qual_skills'].split('|'),'standard':jd['performance_standard'],
   'reporting':jd['reporting_desc'],'version':jd['jd_version_id']},
 'qual':[{k:q[k] for k in ('requirement_type','requirement_content','is_must_have','judge_method','judge_threshold','weight_pct')} for q in qual]}

perfdist=dict(Counter(r['final_grade'] for r in c.execute("select emp_id,final_grade from PTL12_fact_perf_review where cycle_code='PC2026H1'") if r['emp_id'] in emps))
talent=dict(Counter(r['nine_box_position'] for r in c.execute("select emp_id,nine_box_position from PTL32_fact_talent_review where review_cycle='2026H1'") if r['emp_id'] in emps))
ret=dict(Counter(r['retention_risk'] for r in c.execute("select emp_id,retention_risk from PTL32_fact_talent_review where review_cycle='2026H1'") if r['emp_id'] in emps))
org_payload={'perf':perfdist,'talent':talent,'retention':ret,
 'perfSA':pct(perfdist.get('S',0)+perfdist.get('A',0),sum(perfdist.values())),
 'highRisk':ret.get('高',0),'keyTalent':sum(v for k,v in talent.items() if k in ('核心骨干','明星员工','专业专家'))}

out={'meta':meta,'growth':growth,'skills':skills_payload,'ai':ai_payload,'migration':migration,'job':job,'org':org_payload}
json.dump(out,open('/Users/ghl/Desktop/AI人力资源产品/web/data/insight.json','w'),ensure_ascii=False,indent=1)
open('/Users/ghl/Desktop/AI人力资源产品/web/data/insight.js','w').write('window.INSIGHT_DATA='+json.dumps(out,ensure_ascii=False)+';')
print('funnel',[(x['name'],x['n'],x['pct']) for x in skills_payload['funnel']])
print('pairs',[(p['from'],p['to'],p['p'],p['lift'],p['tier'],p['months'],p['cost'],p['weight']) for p in pairs])
print('ai',{k:ai_payload[k] for k in ('cohort','cohortPct','lead','apply','touch','blank')})
print('caseA',growth['caseA']); print('caseC',growth['caseC'])
print('netAI',growth['netAI'])
print('techTop',[(x['name'],x['n'],x['cov']) for x in skills_payload['techTop']])
print('cats',[(x['name'],x['emps']) for x in cats])
print('job',{k:job[k] for k in ('incumbents','masterPct','perfSA','aiPct','salaryMedian','salaryP25','salaryP75','fillMedian')})
