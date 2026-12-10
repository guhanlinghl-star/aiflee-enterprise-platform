// workflow.test —— 权限、职责分离、条件分支的回归。
process.env.AIFLEE_WORKFLOW_DIR = '/tmp/aiflee-workflow-test-' + process.pid;
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { start, decide } from '../lib/workflow/engine.mjs';

const form = { leave_type: 'annual', start_date: '2026-12-10', end_date: '2026-12-11', days: 2 };

test.after(async () => { await rm(process.env.AIFLEE_WORKFLOW_DIR, { recursive: true, force: true }); });

test('employee cannot approve', async () => {
  const a = await start({ workflowKey: 'hr.leave.approval', actor: 'E004', form });
  await assert.rejects(() => decide({ id: a.id, actor: 'E004', decision: 'approve' }), /权限不足/);
});

test('manager approves 2-day request to completion', async () => {
  const a = await start({ workflowKey: 'hr.leave.approval', actor: 'E004', form });
  const b = await decide({ id: a.id, actor: 'E002', decision: 'approve' });
  assert.equal(b.status, 'completed');
});

test('requester cannot approve own request', async () => {
  const a = await start({ workflowKey: 'hr.leave.approval', actor: 'E002', form });
  await assert.rejects(() => decide({ id: a.id, actor: 'E002', decision: 'approve' }), /发起人不能审批自己/);
});

test('5-day request goes to HRBP then completes', async () => {
  const a = await start({ workflowKey: 'hr.leave.approval', actor: 'E004', form: { ...form, days: 5 } });
  const b = await decide({ id: a.id, actor: 'E002', decision: 'approve' });
  assert.equal(b.assignee, 'E003');
  const c = await decide({ id: a.id, actor: 'E003', decision: 'approve' });
  assert.equal(c.status, 'completed');
});

const pform = { request_no: 'PR-TEST', supplier: 'A', item: '服务器', budget_code: 'IT', amount: 10000 };
test('procurement under 50k completes after manager', async () => {
  const a = await start({ workflowKey: 'procurement.request', actor: 'E004', form: pform });
  assert.equal(a.assignee, 'E002');
  const b = await decide({ id: a.id, actor: 'E002', decision: 'approve' });
  assert.equal(b.status, 'completed');
});

test('procurement over 50k requires finance', async () => {
  const a = await start({ workflowKey: 'procurement.request', actor: 'E004', form: { ...pform, amount: 80000 } });
  const b = await decide({ id: a.id, actor: 'E002', decision: 'approve' });
  assert.equal(b.assignee, 'E010');
  const c = await decide({ id: a.id, actor: 'E010', decision: 'approve' });
  assert.equal(c.status, 'completed');
});
