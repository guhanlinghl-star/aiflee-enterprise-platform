// talent —— 技能供给、团队画像、心理聚合、AI 组队、工时估算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { openCompanyDb, skillSupply, teamProfiles, psychDistribution, assembleTeam, estimateHours, estimateAccuracy, strategyMap } from '../lib/hr/talent.mjs';
const cdb = openCompanyDb('web/data/company.db');

test('技能供给：能找出持有者最少的稀缺技能', () => {
  const s = skillSupply(cdb, { limit: 5 });
  assert.equal(s.length, 5);
  assert.ok(s[0].holders <= s[4].holders, '按持有者升序');
  assert.ok(s.every((x) => x.name && x.category));
});

test('团队画像：规模/多样性/风险都在合法区间', () => {
  const ts = teamProfiles(cdb);
  assert.ok(ts.length > 0);
  for (const t of ts.slice(0, 10)) {
    assert.ok(t.size > 0);
    assert.ok(t.skill_diversity >= 0 && t.skill_diversity <= 1);
    assert.ok(t.risk_index >= 0 && t.risk_index <= 1);
  }
});

test('心理分布：16 型/4 血型/12 星座/4 DISC 合法', () => {
  const p = psychDistribution(cdb);
  assert.equal(p.mbti.length, 16);
  assert.equal(p.blood.length, 4);
  assert.equal(p.zodiac.length, 12);
  assert.equal(p.disc.length, 4);
  const total = p.mbti.reduce((n, x) => n + x.c, 0);
  assert.equal(total, 11500);
});

test('AI 组队：返回不超过人数、按分数降序、成本受上限约束', () => {
  const skills = skillSupply(cdb, { limit: 3 }).map((x) => x.id);
  const r = assembleTeam(cdb, { skills, size: 4, maxCostPerHour: 500 });
  assert.ok(r.team.length <= 4);
  assert.ok(r.team.every((t) => t.costPerHour <= 500));
  for (let i = 1; i < r.team.length; i++) assert.ok(r.team[i - 1].score >= r.team[i].score);
  assert.ok(r.avgScore > 0);
});

test('AI 组队：没有技能参数时拒绝', () => {
  assert.throws(() => assembleTeam(cdb, { skills: [] }), /至少给一个技能/);
});

test('工时估算：给出 p10/中位/p90，样本与偏差都可查', () => {
  const e = estimateHours(cdb, { taskType: '接口开发', complexity: 'M' });
  assert.ok(e.samples > 10);
  assert.ok(e.p10 <= e.median && e.median <= e.p90);
  assert.ok(e.historicalDeviation > 0);
  assert.throws(() => estimateHours(cdb, { taskType: '不存在', complexity: 'X' }), /没有该组合/);
});

test('工时准确度与战略沙盘：结构完整', () => {
  const acc = estimateAccuracy(cdb);
  assert.ok(acc.length >= 5);
  assert.ok(acc.every((x) => x.mape >= 0));
  const s = strategyMap(cdb);
  assert.equal(s.projects.length, 60);
  assert.ok(s.totalBudget > 0);
  assert.ok(s.teams.length > 0);
});
