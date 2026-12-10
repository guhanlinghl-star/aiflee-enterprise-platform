'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const M=require('../lib/hr-cockpit.js');
const sum=arr=>arr.reduce((a,b)=>a+b,0);
const near=(a,b,msg)=>assert(Math.abs(a-b)<1e-8,msg+': '+a+' vs '+b);
const all=M.scope('all'),bus=all.list;
test('Five business units form a coherent 3,000-person independent demo snapshot',()=>{
 assert.equal(bus.length,5);assert.equal(all.people,3000);assert.equal(all.beginPeople,2493);assert.equal(sum(all.netSeries),507);
 assert.equal(sum(bus.map(b=>M.scope(b.id).people)),all.people);
 for(const b of bus){const s=M.scope(b.id);assert.equal(s.monthly.length,12);assert.equal(s.beginPeople+sum(s.netSeries),s.people);
  for(const [i,m] of s.monthly.entries()){assert.equal(m.hires-m.exits,m.net);assert.equal(m.opening+m.net,m.closing);if(i)assert.equal(m.opening,s.monthly[i-1].closing);near(m.attr,m.exits/m.exposure*100,'monthly attrition rate');}
 }
});
test('Company flows and revenue are sums, ratios use their own true denominator',()=>{
 for(let i=0;i<12;i++){
  for(const key of ['exits','exposure','hires','net','opening','closing'])near(all.monthly[i][key],sum(bus.map(b=>M.scope(b.id).monthly[i][key])),key+' month '+i);
 }
 near(all.revenueAnnual,sum(bus.map(b=>M.scope(b.id).revenueAnnual)),'Annual revenue');
 near(all.revenueYtd,sum(bus.map(b=>M.scope(b.id).revenueYtd)),'YTD revenue');
 near(all.costYtd,sum(bus.map(b=>M.scope(b.id).costYtd)),'YTD cost');
 near(all.rev,all.revenueAnnual*10000/all.people,'Annualized revenue per period-end employee');
 near(all.cost,all.costYtd/all.revenueYtd*100,'Revenue-weighted cost rate');
 const corp=M.scope('corp');assert.equal(corp.revenueAnnual,0);assert.equal(corp.rev,0);assert.equal(corp.cost,null);assert(corp.costYtd>0,'Internal service cost is not silently dropped');
});
test('Monthly series and annualized attrition reconcile exactly',()=>{
 for(const id of ['all',...bus.map(b=>b.id)]){const s=M.scope(id),exits=sum(s.monthly.map(m=>m.exits)),exposure=sum(s.monthly.map(m=>m.exposure));
  near(s.attr,exits/exposure*12*100,'12-month annualized rate '+id);
  for(let i=0;i<12;i++){near(s.netSeries[i],s.monthly[i].net,'Net series');near(s.attrSeries[i],s.monthly[i].attr,'Attrition series');near(s.daySeries[i],s.monthly[i].days,'Cycle time series');}
 }
 assert.equal(sum(all.monthly.map(m=>m.hires)),876);
});
test('Talent, region, nine-box, funnel and quarterly costs conserve counts',()=>{
 for(const id of ['all',...bus.map(b=>b.id)]){const s=M.scope(id);
  assert.equal(sum(s.levelCounts),s.people,'Levels '+id);near(sum(s.levels),100,'Level distribution');
  assert.equal(sum(s.nine.map(v=>v.v)),s.people,'Nine-box '+id);assert.equal(sum(s.regions.map(v=>v.v)),s.people,'Regions '+id);
  assert.equal(s.funnel.length,6);s.funnel.forEach((v,i)=>{assert(Number.isInteger(v.v)&&v.v>=0);if(i)assert(v.v<=s.funnel[i-1].v,'Funnel monotonic');});
  s.succession.forEach(v=>{assert(v.ready<=v.total&&v.ready>=0);near(v.v,v.ready/v.total*100,'Succession rate');});
  s.tenure.forEach(v=>near(v.v,v.exits/v.exposure*12*100,'Tenure attrition'));
  for(let i=0;i<4;i++)near(sum(s.costSeries.map(v=>v.v[i])),sum(s.list.map(b=>b.profile.quarters[i])),'Quarterly cost '+i+' '+id);
  const quarter=s.costSeries[0].v.map((_,q)=>sum(s.costSeries.map(c=>c.v[q])));
  near(sum(quarter),s.costForecast,'Forecast annual cost');near(sum(quarter.slice(0,3))+quarter[3]/3,s.costYtd,'YTD cost excludes 2 future months');assert(s.budget>s.budgetYtd,'Annual budget and YTD budget are distinct');
 }
 for(let q=0;q<4;q++)for(let c=0;c<all.costSeries.length;c++)near(all.costSeries[c].v[q],sum(bus.map(b=>M.scope(b.id).costSeries[c].v[q])),'Additive quarterly cost');
 assert.notEqual(M.scope('ecom').funnel[0].v/M.scope('cloud').funnel[0].v,1150/560,'Funnels are explicit scenarios, not headcount scaling');
});
test('Hiring weighted latest cycle, valid survey denominators and scale are safe',()=>{
 const latest=all.monthly[11];near(all.days,sum(bus.map(b=>{const s=M.scope(b.id);return s.monthly[11].days*s.monthly[11].hires;}))/latest.hires,'Cycle weighted by hires');
 const valid=sum(bus.map(b=>b.profile.survey[0])),promoters=sum(bus.map(b=>b.profile.survey[1])),detractors=sum(bus.map(b=>b.profile.survey[2]));near(all.enps,(promoters-detractors)/valid*100,'Survey eNPS denominator');
 const f=M.linearScale([0,10],[300,20]);assert.equal(f(0),300);assert.equal(f(10),20);assert.equal(f(5),160);
 for(const n of [1,17,2999]){const out=M.allocate(n,[1,2,3]);assert.equal(sum(out),n);assert(out.every(Number.isInteger));}
});
