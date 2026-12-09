import sqlite3, json, statistics, datetime
from collections import defaultdict, Counter
DB='/Users/ghl/Desktop/AI人力资源产品/output/sim_data/yunqi_hr.db'
c=sqlite3.connect(DB); c.row_factory=sqlite3.Row
def pct(a,b): return round(a/b*100,1) if b else 0
def med(xs): return round(statistics.median(xs),1) if xs else 0
def q(xs,p):
    xs=sorted(xs)
    if not xs: return 0
    k=(len(xs)-1)*p; f=int(k); cf=min(f+1,len(xs)-1)
    return round(xs[f]+(xs[cf]-xs[f])*(k-f),1)

emps={r['emp_id']:dict(r) for r in c.execute("select * from PPL01_dim_employee where emp_status!='已离职'")}
HC=len(emps)
orgs={r['org_id']:dict(r) for r in c.execute("select org_id,org_name,parent_org_id,org_level from ORG02_dim_org_unit")}
def bu_of(oid):
    seen=0
    while oid in orgs and (orgs[oid]['org_level'] or 0)>2 and seen<12:
        oid=orgs[oid]['parent_org_id']; seen+=1
    return orgs[oid]['org_name'] if oid in orgs else '其他'
for e,r in emps.items(): r['bu']=bu_of(r['org_id'])

# perf / talent / salary
perf={r['emp_id']:r['final_grade'] for r in c.execute("select emp_id,final_grade from PTL12_fact_perf_review where cycle_code='PC2026H1'") if r['emp_id'] in emps}
tal={r['emp_id']:dict(r) for r in c.execute("select * from PTL32_fact_talent_review where review_cycle='2026H1'") if r['emp_id'] in emps}
sal={}
for r in c.execute("select * from PTL18_snap_salary_structure where record_status='生效'"):
    if r['emp_id'] in emps: sal[r['emp_id']]=dict(r)

# skills
skills={r['skill_code']:dict(r) for r in c.execute("select * from POP18_dim_skill")}
def lvl(r):
    lv=r['manager_level'] or r['certified_level'] or r['self_level']
    return 3 if lv=='Y' else int(lv[1])
snap=defaultdict(dict)
for r in c.execute("select * from POP19_snap_employee_skill"):
    if r['emp_id'] in emps:
        snap[r['emp_id']].setdefault(r['data_date'],{})[r['skill_code']]=lvl(r)
latest=snap and {e:v.get('2026-09-30',{}) for e,v in snap.items()}
latest={e:v for e,v in latest.items() if v}
prev={e:v.get('2026-06-30',{}) for e,v in snap.items()}
active=[e for e in latest if e in emps]
both=[e for e in emps if latest.get(e) and prev.get(e)]
AI5=['SK_DAT_0304','SK_DAT_0305','SK_DAT_0306','SK_DAT_0307','SK_DAT_0308']; AI_ALL=AI5+['SK_DAT_0309']
ai_any={e for e in active if any(s in latest[e] for s in AI5)}
ai_ready={e for e in active if any(latest[e].get(s,0)>=3 for s in AI5)}
ai_lead={e for e in active if sum(1 for s in AI5 if latest[e].get(s,0)>=4)>=2}
ai_blank=HC-len(ai_any)
assessed={r[0] for r in c.execute("select distinct emp_id from POP20_fact_skill_assessment")}
trained={r[0] for r in c.execute("select distinct emp_id from POP14_fact_training_enroll")}
def avg(e,d): return sum(d[e].values())/len(d[e])
delta={e:avg(e,latest)-avg(e,prev) for e in both}
GR={'A':[],'B':[],'C':[],'D':[]}
for e in both:
    x=delta[e]
    if x>=.5: GR['A'].append(e)
    elif x<=-.34: GR['C'].append(e)
    elif e in assessed or e in trained: GR['B'].append(e)
    else: GR['D'].append(e)
def cls(e):
    x=delta[e]
    return 'A' if x>=.5 else 'C' if x<=-.34 else 'B' if (e in assessed or e in trained) else 'D'

def band(m):
    m=m or 0
    if m<6: return '0–6 月'
    if m<12: return '6–12 月'
    if m<24: return '1–2 年'
    if m<36: return '2–3 年'
    return '3 年以上'
def lvl_group(g):
    g=g or ''
    return 'M' if g.startswith('M') else ('P6+' if g in ('P6','P7','P8','P9') else g or '其他')

def row_for(es):
    n=len(es)
    ds=[sal[e]['monthly_fixed_total'] for e in es if e in sal]
    return {'n':n,'perfSA':pct(sum(1 for e in es if perf.get(e) in ('S','A')),n),
            'hipo':sum(1 for e in es if tal.get(e,{}).get('is_high_potential')==1),
            'hipoPct':pct(sum(1 for e in es if tal.get(e,{}).get('is_high_potential')==1),n),
            'highRisk':pct(sum(1 for e in es if tal.get(e,{}).get('retention_risk')=='高'),n),
            'ai':pct(sum(1 for e in es if e in ai_ready),n),
            'skillCov':pct(sum(1 for e in es if e in latest),n),
            'medTenure':med([emps[e]['service_months'] for e in es]),
            'medSalary':med(ds)}

# overview by BU
bybu=defaultdict(list)
for e,r in emps.items(): bybu[r['bu']].append(e)
bu_rows=[]
for b,es in bybu.items():
    d=row_for(es); n=len(es)
    d.update({'name':b,'share':pct(n,HC),'p6':sum(1 for e in es if (emps[e]['grade_code'] or '') in ('P6','P7','P8','P9')),
              'mgr':sum(1 for e in es if (emps[e]['grade_code'] or '').startswith('M')),
              'key':sum(1 for e in es if emps[e]['is_key_position']==1)})
    bu_rows.append(d)
bu_rows.sort(key=lambda x:-x['n'])

# tenure
ten_rows=[]
for b in ['0–6 月','6–12 月','1–2 年','2–3 年','3 年以上']:
    es=[e for e,r in emps.items() if band(r['service_months'])==b]
    d=row_for(es); d['name']=b; d['share']=pct(len(es),HC); ten_rows.append(d)

# level
lev_rows=[]
for g in ['P3','P4','P5','P6','P7','P8','P9','M']:
    es=[e for e,r in emps.items() if (r['grade_code'] or '').startswith(g)]
    if not es: continue
    d=row_for(es); d['name']=g; d['share']=pct(len(es),HC)
    d['p6']=sum(1 for e in es if (emps[e]['grade_code'] or '') in ('P6','P7','P8','P9'))
    d['mgr']=sum(1 for e in es if (emps[e]['grade_code'] or '').startswith('M'))
    lev_rows.append(d)

# growth slices
def growth_slice(keyfn):
    out=defaultdict(lambda:{'n':0,'A':0,'B':0,'C':0,'D':0})
    for e in both:
        k=keyfn(e); d=out[k]; d['n']+=1; d[cls(e)]+=1
    rows=[]
    for k,d in out.items():
        rows.append({'name':k,'n':d['n'],'A':d['A'],'B':d['B'],'C':d['C'],'D':d['D'],
                     'Ap':pct(d['A'],d['n']),'Bp':pct(d['B'],d['n']),'Cp':pct(d['C'],d['n']),'Dp':pct(d['D'],d['n'])})
    rows.sort(key=lambda x:-x['n']); return rows
gbu=growth_slice(lambda e:emps[e]['bu'])
gten=growth_slice(lambda e:band(emps[e]['service_months']))
glev=growth_slice(lambda e:lvl_group(emps[e]['grade_code']))
gperf=growth_slice(lambda e:perf.get(e,'无'))
# skill changes
ups=Counter(); downs=Counter()
for e in both:
    a=prev[e]; b=latest[e]
    for s,v in b.items():
        if s in a:
            if v>a[s]: ups[s]+=1
            elif v<a[s]: downs[s]+=1
gains=[{'name':skills[s]['skill_name'],'n':n,'cat':skills[s]['skill_category']} for s,n in ups.most_common(12)]
drops=[{'name':skills[s]['skill_name'],'n':n,'cat':skills[s]['skill_category']} for s,n in downs.most_common(12)]
netai=[{'name':skills[s]['skill_name'],'net':ups[s]-downs[s],'up':ups[s],'down':downs[s]} for s in AI5]
netai.sort(key=lambda x:-x['net'])

# skill rows
skill_rows=[]
for code,d in skills.items():
    es=[e for e in active if code in latest[e]]
    if not es: continue
    lv=[latest[e][code] for e in es]
    skill_rows.append({'code':code,'name':d['skill_name'],'cat':d['skill_category'],'n':len(es),'cov':pct(len(es),HC),
                       'avg':round(sum(lv)/len(lv),2),'l4':pct(sum(1 for x in lv if x>=4),len(lv)),
                       'l3':pct(sum(1 for x in lv if x>=3),len(lv)),'half':d['half_life_months'],
                       'scarce':d['is_scarce'],'core':d['is_core_skill']})
# quadrants: thresholds median coverage/median l4
tcov=med([x['cov'] for x in skill_rows]); tl4=med([x['l4'] for x in skill_rows])
for x in skill_rows:
    x['quad']=('高频高深' if x['cov']>=tcov and x['l4']>=tl4 else
               '高频浅层' if x['cov']>=tcov else
               '低频高深' if x['l4']>=tl4 else '低频浅层')
quad_counts=Counter(x['quad'] for x in skill_rows)

# combos: tech+data+ai pairs
pool=[x for x in skill_rows if x['cat'] in ('编程语言','后端技术','数据与算法','云与运维','测试与质量','安全')]
pair_counts=Counter()
for e in active:
    codes=[s for s in latest[e] if s in {x['code'] for x in pool}]
    codes=sorted(codes)
    for i in range(len(codes)):
        for j in range(i+1,len(codes)):
            pair_counts[(codes[i],codes[j])]+=1
combos=[]
for (a,b),n in pair_counts.most_common(20):
    if n<8: break
    p=pct(n,sum(1 for e in active if a in latest[e]))
    pa=sum(1 for e in active if a in latest[e]); pb=sum(1 for e in active if b in latest[e])
    lift=round((n/len(active))/((pa/len(active))*(pb/len(active))),2) if pa and pb else 0
    combos.append({'a':skills[a]['skill_name'],'b':skills[b]['skill_name'],'n':n,'p':p,'lift':lift})
    if len(combos)>=10: break

# BU skill matrix
mat=[]
for b,es in sorted(bybu.items(),key=lambda kv:-len(kv[1])):
    if len(es)<20: continue
    n=len(es)
    def covcat(cats): return pct(sum(1 for e in es if e in latest and any(skills[s]['skill_category'] in cats for s in latest[e])),n)
    mat.append({'name':b,'n':n,'biz':covcat({'业务领域'}),'soft':covcat({'软技能'}),'data':covcat({'数据与算法'}),
                'prog':covcat({'编程语言','后端技术','前端技术'}),'cloud':covcat({'云与运维'}),'ai':pct(sum(1 for e in es if e in ai_ready),n),
                'avgSkills':round(sum(len(latest.get(e,{})) for e in es)/n,1)})
# key roles
kes=[e for e,r in emps.items() if r['is_key_position']==1]
key={'n':len(kes),'withSkill':sum(1 for e in kes if e in latest),'cov':pct(sum(1 for e in kes if e in latest),len(kes)),
     'ai':pct(sum(1 for e in kes if e in ai_ready),len(kes)),'l3':pct(sum(1 for e in kes if latest.get(e) and max(latest[e].values())>=3),len(kes)),
     'top':[{'name':skills[s]['skill_name'],'n':n} for s,n in Counter(s for e in kes for s in latest.get(e,{})).most_common(8)]}

# AI by grade/tenure
def ai_slice(keyfn):
    out=defaultdict(lambda:{'n':0,'ready':0,'lead':0,'blank':0})
    for e,r in emps.items():
        k=keyfn(e); d=out[k]; d['n']+=1
        if e in ai_ready: d['ready']+=1
        if e in ai_lead: d['lead']+=1
        if e not in ai_any: d['blank']+=1
    return [{'name':k,**v,'pct':pct(v['ready'],v['n']),'blankPct':pct(v['blank'],v['n'])} for k,v in out.items()]
ai_ten=ai_slice(lambda e:band(emps[e]['service_months']))
ai_lev=ai_slice(lambda e:lvl_group(emps[e]['grade_code']))
# leaders profile
lead_rows=[]
for b,es in bybu.items():
    n=sum(1 for e in es if e in ai_lead)
    if n: lead_rows.append({'name':b,'n':n})
lead_rows.sort(key=lambda x:-x['n'])
lead_lev=Counter(lvl_group(emps[e]['grade_code']) for e in ai_lead)
# training conversion
train=[]
for r in c.execute("""select co.course_name, count(*) n, sum(en.complete_status='已结业') done,
 avg(en.exam_score) score, sum(en.cost_allocated) cost, sum(en.is_certified) cert
 from POP14_fact_training_enroll en join POP13_fact_course_session se on en.session_id=se.session_id
 join POP12_dim_course co on se.course_code=co.course_code group by 1 order by n desc"""):
    nm=r['course_name']
    if any(k in nm for k in ['大模型','RAG','数据仓库','数据驱动']):
        ids=[x[0] for x in c.execute("""select distinct en.emp_id from POP14_fact_training_enroll en
            join POP13_fact_course_session se on en.session_id=se.session_id
            join POP12_dim_course co on se.course_code=co.course_code where co.course_name=?""",(nm,))]
        ids=[e for e in ids if e in emps]
        ready=sum(1 for e in ids if e in ai_ready)
        train.append({'name':nm,'n':r['n'],'done':r['done'],'donePct':pct(r['done'],r['n']),
                      'score':round(r['score'] or 0,1),'cost':round(r['cost'] or 0),'cert':r['cert'] or 0,
                      'attend':len(ids),'ready':ready,'readyPct':pct(ready,len(ids))})
# projects from metrics
projects=json.load(open('/Users/ghl/Desktop/AI人力资源产品/web/data/metrics.json'))['projects']

# migration paths with source pool
spec=[('SK_ENG_0003','SK_ENG_0002'),('SK_SOFT_1004','SK_BIZ_0901'),('SK_DAT_0304','SK_DAT_0305'),
 ('SK_DAT_0308','SK_DAT_0306'),('SK_DAT_0307','SK_DAT_0306'),('SK_BAC_0101','SK_DAT_0301'),
 ('SK_QAS_0501','SK_DAT_0309'),('SK_BIZ_0901','SK_PRD_0701')]
paths=[]
for a,b in spec:
    if a not in skills or b not in skills: continue
    sa=[e for e in active if a in latest[e]]; sb=[e for e in active if b in latest[e]]
    bothn=[e for e in active if a in latest[e] and b in latest[e]]
    if not sa or not sb: continue
    p=bothn and pct(len(bothn),len(sa)) or 0
    lift=round((len(bothn)/len(active))/((len(sa)/len(active))*(len(sb)/len(active))),2)
    same=skills[a]['skill_category']==skills[b]['skill_category']
    tier='相邻' if ((same and p>=8 and lift>=1.4) or p>=18) else ('中等' if (p>=3 or lift>=1.2) else '远域')
    months=5 if tier=='相邻' else 9 if tier=='中等' else 14
    cost=round(0.8+0.15*months,1)
    paths.append({'from':skills[a]['skill_name'],'to':skills[b]['skill_name'],'fromN':len(sa),'toN':len(sb),
                  'both':len(bothn),'p':round(p,1),'lift':lift,'tier':tier,'months':months,'cost':cost,
                  'sourceL3':sum(1 for e in sa if latest[e][a]>=3),'bothL3':sum(1 for e in bothn if latest[e][a]>=3),
                  'weight':min(100,round(p*5))})
paths.sort(key=lambda x:({'相邻':0,'中等':1,'远域':2}[x['tier']],-x['p']))
# rotations and succession
rot=tuple(c.execute("select count(*),sum(is_converted) from PTL35_fact_job_rotation").fetchone())
succ=tuple(c.execute("select count(*),sum(is_internal),sum(is_successor_took_over) from PTL33_fact_succession").fetchone())

# job positions
algo_pos=[dict(r) for r in c.execute("select * from ORG07_dim_position where position_name='高级算法工程师'")]
algo_ids={r['position_id'] for r in algo_pos}
algo_emps=[e for e,r in emps.items() if r['position_id'] in algo_ids]
pos_rows=[]
for r in algo_pos:
    es=[e for e in algo_emps if emps[e]['position_id']==r['position_id']]
    pos_rows.append({'id':r['position_id'],'name':r['position_name'],'org':bu_of(r['org_id']),'incumbent':len(es),
                     'current':r['incumbent_count'],'approved':r['approved_headcount'],'grade':f"{r['job_grade_min']}–{r['job_grade_max']}"})
# subprofiles
def hasai(e,codes): return any(latest.get(e,{}).get(s,0)>=3 for s in codes)
sub=[
 ('推荐 / 搜索',sum(1 for e in algo_emps if hasai(e,['SK_DAT_0308']) or latest.get(e,{}).get('SK_DAT_0309',0)>=3)),
 ('LLM 应用',sum(1 for e in algo_emps if hasai(e,['SK_DAT_0305','SK_DAT_0306','SK_DAT_0307']))),
 ('评测 / 实验',sum(1 for e in algo_emps if latest.get(e,{}).get('SK_DAT_0309',0)>=3 and (hasai(e,['SK_DAT_0306','SK_DAT_0305'])))),
]
# algo profile
algo_profile={'n':len(algo_emps),'grades':dict(Counter(emps[e]['grade_code'] for e in algo_emps)),
              'tenure':[{'name':b,'n':sum(1 for e in algo_emps if band(emps[e]['service_months'])==b)} for b in ['0–6 月','6–12 月','1–2 年','2–3 年','3 年以上']],
              'degrees':dict(Counter(emps[e]['highest_degree'] for e in algo_emps)),
              'ai':sum(1 for e in algo_emps if e in ai_ready),'perfSA':pct(sum(1 for e in algo_emps if perf.get(e) in ('S','A')),len(algo_emps)),
              'salary':[sal[e]['monthly_fixed_total'] for e in algo_emps if e in sal]}
# hiring funnel for algo requisitions
reqs=[r for r in c.execute("select * from PTL01_fact_hc_requisition where position_name='高级算法工程师'")]
reqids={r['requisition_id'] for r in reqs}
apps=[r for r in c.execute("select * from PTL05_fact_application") if r['requisition_id'] in reqids]
appids={r['application_id'] for r in apps}
ints=[r for r in c.execute("select * from PTL06_fact_interview") if r['application_id'] in appids]
offs=[r for r in c.execute("select * from PTL07_fact_offer") if r['application_id'] in appids]
hires=sum(1 for r in apps if r['is_hired']==1)
funnel={'reqs':len(reqs),'hc':sum(r['hc_count'] or 0 for r in reqs),'apps':len(apps),'ints':len(ints),'offs':len(offs),
        'hires':hires,'offerAccept':pct(sum(1 for r in offs if r['reply_result']=='接受'),len(offs)) if offs else 0,
        'screen':pct(sum(1 for r in apps if r['pass_resume_screen']==1),len(apps)) if apps else 0}
# succession
succ_rows=[{'name':r['position_name'],'readiness':r['readiness'],'internal':r['is_internal']} for r in c.execute("select * from PTL33_fact_succession limit 12")]

out={
 'meta':{'asOf':'2026-10-31','headcount':HC,'skillPeople':len(active),'skillRecords':sum(len(v) for v in latest.values())},
 'overview':{'bu':bu_rows,'tenure':ten_rows,'level':lev_rows,'thresholds':{'cov':tcov,'l4':tl4}},
 'growth':{'sample':len(both),'classes':{k:len(v) for k,v in GR.items()},'byBU':gbu,'byTenure':gten,'byLevel':glev,'byPerf':gperf,
           'gains':gains,'drops':drops,'netAI':netai},
 'skills':{'rows':skill_rows,'quads':dict(quad_counts),'combos':combos,'buMatrix':mat,'key':key},
 'ai':{'ready':len(ai_ready),'any':len(ai_any),'lead':len(ai_lead),'blank':ai_blank,'byTenure':ai_ten,'byLevel':ai_lev,
       'leadersByBU':lead_rows,'leadersByLevel':dict(lead_lev),'training':train,'projects':projects},
 'migration':{'paths':paths,'rotations':{'n':rot[0],'converted':rot[1]},'succession':{'n':succ[0],'internal':succ[1],'took':succ[2]},'successionRows':succ_rows},
 'job':{'positions':pos_rows,'profile':algo_profile,'sub':sub,'funnel':funnel},
}
json.dump(out,open('build/insight/enrich.json','w'),ensure_ascii=False,indent=1)
print('BU rows')
for r in bu_rows: print(r)
print('tenure',ten_rows)
print('levels',lev_rows)
print('growthBU',gbu)
print('growthTen',gten)
print('growthLevel',glev)
print('gains',gains[:8]);print('drops',drops[:8]);print('netAI',netai)
print('quad',quad_counts,'thresholds',tcov,tl4)
print('combos',combos)
print('mat',mat)
print('key',key)
print('aiTen',ai_ten);print('aiLev',ai_lev);print('leadBU',lead_rows);print('leadLev',lead_lev)
print('train',train)
print('paths',paths)
print('rot/succ',rot,succ)
print('pos',pos_rows);print('profile',algo_profile);print('sub',sub);print('funnel',funnel)
