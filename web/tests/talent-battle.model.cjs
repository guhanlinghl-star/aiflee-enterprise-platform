const test=require('node:test');
const assert=require('node:assert/strict');
const B=require('../lib/talent-battle-model.js');
const M=require('../lib/talent-sandbox.js');
const near=(a,b)=>assert(Math.abs(a-b)<.021,`${a} != ${b}`);
test('18 concrete tasks expose requirements, difficulty and fixed observation',()=>{
 assert.equal(B.tasks.length,18);assert.equal(B.AS_OF_MONTH,6);
 M.projects.forEach(p=>assert.equal(B.tasks.filter(t=>t.project===p.id).length,3));
 B.tasks.forEach(t=>{assert(t.name);assert(t.difficulty>=1&&t.difficulty<=5);assert(t.requiredSkills.length);assert(t.requiredRoles.length);assert(t.progress>=0&&t.progress<=100);assert.match(t.assumption,/模拟/);});
});
test('matching is explainable and grade gaps are not silently filled',()=>{
 const task=B.tasks.find(t=>t.id==='recommend-rank');
 const person={id:'test',role:'算法',level:'P7',skills:[],skillLevels:{排序:2,检索:3},availableFrom:1,availableTo:12};
 const r=B.evaluate(person,task,6);near(r.skillCoverage,.75);near(r.score,87.5);assert.equal(r.roleMatch,1);assert.equal(r.missingSkills[0].gap,2);assert(r.details.length>4);
 person.role='前端';near(B.evaluate(person,task,6).score,52.5);
 person.availableTo=5;assert.equal(B.evaluate(person,task,6).score,0);
 person.availableTo=12;person.skillLevels={};assert.equal(B.evaluate(person,task,6).skillCoverage,0);
});
test('all scenarios and months conserve member FTE including hires',()=>{
 for(const preset of M.presets)for(let month=1;month<=12;month++){
  const s=M.createState();M.applyPreset(s,preset.id);s.hires=6;s.month=month;const r=M.calculate(s);const rows=B.getAssignments(B.createState(),month,M.people,r);
  assert(rows.reduce((sum,t)=>sum+t.fte,0)<=r.totalFte+.001);
  r.projects.forEach(p=>assert(rows.filter(t=>t.task.project===p.project.id).reduce((sum,t)=>sum+t.fte,0)<=p.fte+.001));
  rows.filter(t=>!t.active).forEach(t=>{assert.equal(t.fte,0);assert.equal(t.assignedPeople,0);assert.equal(t.requiredPeople,0);assert(t.plannedPeople>0);});
 }
 const rows=B.getAssignments(B.createState(),6,M.people,M.calculate(M.createState(),6));assert.equal(rows.reduce((sum,t)=>sum+t.assignedPeople,0),12);near(rows.reduce((sum,t)=>sum+t.fte,0),12);
});
test('dual-project task pins never duplicate personnel capacity',()=>{
 const s=M.createState(),b=B.createState();M.setAssignment(s,6,'e01',0,'recommend',50);M.setAssignment(s,6,'e01',1,'copilot',50);B.setTask(b,6,'e01','recommend-rank');
 const rows=B.getAssignments(b,6,M.people,M.calculate(s,6));const members=rows.flatMap(t=>t.members).filter(m=>m.person.id==='e01');assert.equal(members.length,2);near(members.reduce((sum,m)=>sum+m.fte,0),1);assert.equal(members.filter(m=>m.explicit).length,1);
 B.setTask(b,6,'e01','recommend-release');const next=B.getAssignments(b,6,M.people,M.calculate(s,6));assert.equal(next.find(t=>t.task.id==='recommend-release').assignedPeople,0);assert.equal(next.find(t=>t.task.id==='recommend-release').fte,0);
 assert.equal(b.taskAssignments[5],undefined);
});
test('flags reject blank titles, preserve target and can be removed',()=>{
 const b=B.createState();assert.equal(B.addFlag(b,'recommend-rank',' ',9),null);const flag=B.addFlag(b,'recommend-rank','排序质量验收',9);assert.equal(flag.month,9);assert.equal(flag.taskId,'recommend-rank');assert.equal(b.flags.length,1);B.removeFlag(b,flag.id);assert.equal(b.flags.length,0);
});
test('task progress remains an explicit simulation snapshot',()=>{
 const before=B.tasks.map(t=>t.progress),b=B.createState();B.setTask(b,12,'e01','cloud-drill');B.addFlag(b,'cloud-drill','上线',12);B.getAssignments(b,12,M.people,M.calculate(M.createState(),12));assert.deepEqual(B.tasks.map(t=>t.progress),before);
});
