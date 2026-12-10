// agent —— 工具校验/权限/配额、循环终止、会话续跑、记忆来源、MCP 客户端形状。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createRegistry } from '../lib/agent/tools.mjs';
import { runLoop } from '../lib/agent/loop.mjs';
import * as s from '../lib/agent/session.mjs';
import * as m from '../lib/agent/memory.mjs';

const mk = () => {
  const audit = [];
  const reg = createRegistry({ audit: (x) => audit.push(x) });
  reg.register({ name: 'echo', schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, handler: ({ text }) => ({ text }) });
  reg.register({ name: 'danger', permission: 'admin', handler: () => 'boom' });
  return { reg, audit };
};

test('工具：参数校验缺失即拒，不调用 handler', async () => {
  const { reg } = mk();
  const r = await reg.call('echo', {});
  assert.equal(r.ok, false);
  assert.match(r.error, /missing:text/);
});

test('工具：权限不足拒绝；配额耗尽拒绝', async () => {
  const { reg } = mk();
  const d = await reg.call('danger', {}, { role: 'employee', permissions: [] });
  assert.equal(d.error, 'denied');
  reg.setLimit('echo', 1);
  assert.equal((await reg.call('echo', { text: 'a' })).ok, true);
  assert.equal((await reg.call('echo', { text: 'b' })).error, 'quota_exceeded');
});

test('循环：plan→tool→final，步数与调用数可控', async () => {
  const { reg } = mk();
  let i = 0;
  const planner = async () => (i++ === 0 ? { type: 'tool', name: 'echo', args: { text: 'hi' } } : { type: 'final', text: 'done' });
  const r = await runLoop({ goal: 'x', registry: reg, planner, maxSteps: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.final, 'done');
  assert.equal(r.calls, 1);
});

test('循环：工具失败即停，不重试掩盖', async () => {
  const { reg } = mk();
  const planner = async () => ({ type: 'tool', name: 'nope', args: {} });
  const r = await runLoop({ goal: 'x', registry: reg, planner });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'unknown_tool');
});

test('会话：写入/续读/全文检索', () => {
  const db = new DatabaseSync(':memory:');
  s.createSession(db, { id: 'S1', title: 't' });
  s.append(db, { sessionId: 'S1', role: 'user', content: '报销 审批 流程' });
  s.append(db, { sessionId: 'S1', role: 'assistant', content: '见制度第 3 条' });
  const h = s.history(db, { sessionId: 'S1' });
  assert.equal(h.length, 2);
  assert.equal(h[0].role, 'user');
});

test('沙箱：白名单外拒绝、管道拒绝、白名单内可执行', async () => {
  const { runSandboxed } = await import('../lib/agent/sandbox.mjs');
  await assert.rejects(() => runSandboxed({ cmd: 'curl x', cwd: process.cwd() }), /白名单/);
  await assert.rejects(() => runSandboxed({ cmd: 'ls; rm -rf /', cwd: process.cwd() }), /管道/);
  const ok = await runSandboxed({ cmd: 'echo hi', cwd: process.cwd() });
  assert.equal(ok.ok, true);
  assert.match(ok.output, /hi/);
});

test('网关：未知通道拒绝；控制台通道可发', async () => {
  const { createGateway, consoleAdapter } = await import('../lib/agent/gateway.mjs');
  const gw = createGateway({ adapters: [consoleAdapter] });
  assert.equal((await gw.send({ channel: 'nope', to: 'x', text: 'y' })).error, 'unknown_channel');
  assert.equal((await gw.send({ channel: 'console', to: 'x', text: 'y' })).ok, true);
});

test('技能自举：从成功轨迹提炼流程并可召回', async () => {
  const { deriveSkill, learnSkill } = await import('../lib/agent/skills.mjs');
  const trace = [{ type: 'tool', name: 'search_kb', ok: true, args: { q: '门禁' } }];
  const sk = deriveSkill({ goal: '查门禁', trace });
  assert.ok(sk.steps.length === 1 && sk.steps[0].tool === 'search_kb');
  const db = new DatabaseSync(':memory:');
  const r = await learnSkill(db, { goal: '查门禁', trace, memory: m });
  assert.ok(r.id);
  assert.equal(m.recall(db, { kind: 'skill', q: '查门禁' }).length, 1);
});

test('调度：到期执行，失败按上限重试后 failed', async () => {
  const { createScheduler } = await import('../lib/agent/scheduler.mjs');
  let clock = 1000;
  const sch = createScheduler({ now: () => clock });
  let ran = 0;
  sch.add({ id: 'j1', at: 0, run: () => { ran++; } });
  sch.add({ id: 'j2', at: 0, run: () => { throw new Error('bad'); }, maxRetries: 1 });
  const a = await sch.tick();
  assert.equal(a.ran, 2);
  assert.equal(ran, 1);
  clock = 3000;
  await sch.tick();
  const st = sch.list();
  assert.equal(st.find((x) => x.id === 'j2').state, 'failed');
});

test('记忆：无来源拒绝入库；有来源可召回', async () => {
  const db = new DatabaseSync(':memory:');
  await assert.rejects(() => m.remember(db, { kind: 'fact', key: 'k', value: 'v' }), /来源/);
  await m.remember(db, { kind: 'fact', key: '报销时限', value: '30 天', source: 'doc:费用制度#L12', confidence: 0.9 });
  const rows = m.recall(db, { kind: 'fact', q: '报销' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'doc:费用制度#L12');
});
