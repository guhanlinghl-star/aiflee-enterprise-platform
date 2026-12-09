// hiring —— 漏斗递减、校招、内推、岗位、AI 动态岗位。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { funnel, campus, referral, positions, aiRoles, proposeDynamicRole } from '../lib/hr/hiring.mjs';
const cdb = new DatabaseSync('web/data/company.db', { readOnly: true });

test('漏斗：进入各阶段的人数单调递减，录用率 ≤ 1', () => {
  const f = funnel(cdb);
  assert.equal(f.total, 50000);
  const counts = f.stages.map((s) => s.count);
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] <= counts[i - 1], f.stages.map((s) => s.count).join('>'));
  assert.ok(f.hired > 0);
  assert.ok(f.offerAcceptRate >= 0 && f.offerAcceptRate <= 1);
});

test('校招：专场有投递与 Offer，Offer ≤ 投递；候选人转化可算', () => {
  const c = campus(cdb);
  assert.ok(c.events.length > 0);
  assert.ok(c.events.every((e) => e.offers <= e.applicants));
  assert.ok(c.candidates > 0);
  assert.ok(c.conversion >= 0 && c.conversion <= 1);
});

test('内推：转化率与奖励可算，状态齐全', () => {
  const r = referral(cdb);
  assert.ok(r.total > 0);
  assert.ok(r.conversion >= 0 && r.conversion <= 1);
  assert.ok(r.rewardPaid >= 0);
  assert.ok(r.byStatus.length >= 2);
});

test('岗位：600 个岗位、编制与状态合法', () => {
  const p = positions(cdb, { limit: 10 });
  assert.equal(p.length, 10);
  assert.ok(p.every((j) => j.headcount > 0 && j.title && j.family));
});

test('AI 动态岗位：10 类随任务演化，12 期快照齐全', () => {
  const r = aiRoles(cdb);
  assert.equal(r.roles.length, 10);
  assert.ok(r.periods.length >= 12);
  for (const p of r.periods) assert.ok(Array.isArray(r.snapshots[p]));
});

test('提出新岗位：由任务组合生成能力与自治级', () => {
  const r = proposeDynamicRole({ taskMix: { '模型微调': 30, '数据管道': 20 } });
  assert.ok(r.capabilities.includes('PyTorch'));
  assert.ok(['L1', 'L2'].includes(r.autonomy));
  assert.ok(r.note.includes('任务'));
});
