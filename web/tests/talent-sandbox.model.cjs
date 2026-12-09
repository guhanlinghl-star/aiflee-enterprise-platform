const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('../lib/talent-sandbox.js');
const near=(a,b)=>assert(Math.abs(a-b)<0.021,`${a} != ${b}`);
test('sample scope and baseline are deterministic',()=>{
 assert.equal(M.people.length,12);assert.equal(M.projects.length,6);assert.equal(M.strategies.length,3);
 assert.deepEqual(M.calculate(M.createState()),M.calculate(M.createState()));
 for(let month=1;month<=12;month++){
  const r=M.calculate(M.createState(),month);
  assert(r.utilization<=100);assert(r.gap>=0);assert(r.totalFte<=r.capacity);
  near(r.gap,r.projects.reduce((s,p)=>s+p.gap,0));
  r.projects.filter(p=>!p.active).forEach(p=>assert.equal(p.fte,0));
 }
});
test('monthly assignment is isolated and over-allocation normalized',()=>{
 const s=M.createState();const before=M.calculate(s,5);
 M.setAssignment(s,4,'e01',1,'copilot',100);
 const r=M.calculate(s,4);assert.equal(r.conflicts.length,1);assert.equal(r.conflicts[0].allocation,200);
 const contributions=r.projects.flatMap(p=>p.members).filter(m=>m.person.id==='e01');
 near(contributions.reduce((sum,m)=>sum+m.fte,0),1);
 assert.deepEqual(M.calculate(s,5),before);
 M.setAssignment(s,4,'e01',0,'recommend',50);M.setAssignment(s,4,'e01',1,'copilot',50);
 assert.equal(M.calculate(s,4).conflicts.length,0);
});
test('unavailable employee, inactive project and mismatch do not invent capacity',()=>{
 const s=M.createState();
 const jan=M.calculate(s,1);assert.equal(jan.availablePeople,11);
 assert.equal(jan.projects.find(p=>p.project.id==='copilot').fte,0);
 M.setAssignment(s,10,'e06',0,'console',100);
 assert.equal(M.calculate(s,10).roster.find(r=>r.person.id==='e06').available,false);
 assert.equal(M.calculate(s,10).projects.flatMap(r=>r.members).find(r=>r.person.id==='e06').fte,0);
 M.setAssignment(s,4,'e01',0,'cloud',100);
 near(M.calculate(s,4).projects.find(p=>p.project.id==='cloud').members.find(p=>p.person.id==='e01').fte,.65);
});
test('hires obey arrival schedule and cost and AI reduces demand only',()=>{
 const s=M.createState(),base=M.calculate(s,4);s.hires=6;
 assert.equal(M.calculate(s,3).arrivedHires,0);assert.equal(M.calculate(s,4).arrivedHires,2);
 assert.equal(M.calculate(s,8).arrivedHires,6);
 near(M.calculate(s,4).incrementalCost,7);
 near(M.calculate(s,4).annualIncrementalCost,M.hireMonths.reduce((sum,m)=>sum+(13-m)*3.5,0));
 s.hires=0;s.aiLift=1.5;const ai=M.calculate(s,4);
 near(ai.totalDemand,base.totalDemand/1.5);assert.equal(ai.totalFte,base.totalFte);assert(ai.gap<=base.gap);
});
test('scenario presets change actual assignments and summaries are additive',()=>{
 const s=M.createState(),before=JSON.stringify(s.assignments);
 M.applyPreset(s,'focus');assert.notEqual(JSON.stringify(s.assignments),before);
 for(const p of M.presets){M.applyPreset(s,p.id);const y=M.yearSummary(s);assert.equal(y.months.length,12);near(y.cost,y.months.reduce((sum,m)=>sum+m.cost,0));}
 M.applyPreset(s,'now');assert.equal(JSON.stringify(s.assignments),before);
});
test('fixed observation boundary and actual progress cannot be changed by simulation',()=>{
 assert.equal(M.AS_OF_MONTH,6);assert.equal(M.createState().month,6);
 const before=M.planningSnapshot();assert.equal(before.projects.length,6);assert.equal(before.strategies.length,3);
 assert.deepEqual(before.projects.map(p=>p.actualProgress).sort((a,b)=>a-b),[25,28,42,50,55,65]);
 before.projects.forEach(p=>{assert(p.completedThrough<=7);p.milestones.filter(m=>m.month>6).forEach(m=>assert.equal(m.completed,false));});
 const s=M.createState();s.month=12;s.aiLift=1.5;s.hires=6;M.applyPreset(s,'focus');M.setAssignment(s,12,'e01',0,'cloud',100);M.calculate(s);
 assert.deepEqual(M.planningSnapshot(),before);
});
test('filtering never changes global resource economics',()=>{
 const s=M.createState(),r=M.calculate(s);s.strategy='growth';s.selected='console';s.view='plan';assert.deepEqual(M.calculate(s),r);
});
