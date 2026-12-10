import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { createChannel, listChannels, postMessage, listMessages, stats, DDL } from '../lib/collab/chat.mjs';
import { askPlatform } from '../lib/platform/ai.mjs';

function db() { const d = open(':memory:'); for (const s of DDL) d.exec(s); return d; }
const P = { db: null };

test('聊天：建频道幂等，创建者自动成为 owner', () => {
  const d = db();
  const a = createChannel(d, { name: '采购协同', createdBy: 'E005', members: ['E002'] });
  const b = createChannel(d, { name: '采购协同', createdBy: 'E005' });
  assert.equal(a.channelId, b.channelId);
  assert.equal(b.duplicated, true);
  const rows = d.prepare('SELECT employee_id,role FROM chat_member WHERE channel_id=?').all(a.channelId);
  assert.ok(rows.some((r) => r.employee_id === 'E005' && r.role === 'owner'));
  d.close();
});

test('聊天：非成员不能读也不能写（403）', () => {
  const d = db();
  const c = createChannel(d, { name: '财务组', createdBy: 'E003', members: ['E001'] });
  assert.throws(() => listMessages(d, { channelId: c.channelId, employeeId: 'E004' }), /不是该频道成员/);
  assert.throws(() => postMessage(d, { channelId: c.channelId, authorId: 'E004', body: 'hi' }), /不是该频道成员/);
  d.close();
});

test('聊天：@AI 触发取数回复，标注 is_ai 与免责声明', () => {
  const d = db();
  const c = createChannel(d, { name: '取数', createdBy: 'E005' });
  const fakePlatform = { db: d, statements: { trialBalanceSheet: () => ({ totalDebit: 100, totalCredit: 100, balanced: true }) }, catalog: { loadCatalog: () => [], catalogStats: () => ({ modules: 0, fields: 0, byDomain: {} }) }, crud: { stats: () => ({ modules: 0, rows: 0 }) } };
  const out = postMessage(d, { channelId: c.channelId, authorId: 'E005', body: '@AI 试算平不平', aiRouter: { askPlatform }, platform: fakePlatform });
  assert.equal(out.mentions[0], 'AI');
  assert.ok(out.reply && out.reply.kind);
  const msgs = listMessages(d, { channelId: c.channelId, employeeId: 'E005' });
  const ai = msgs.find((m) => m.is_ai === 1);
  assert.ok(ai && ai.body.includes('AI 生成，需人工确认'));
  d.close();
});

test('聊天：空消息/超长消息被拒', () => {
  const d = db();
  const c = createChannel(d, { name: 'x', createdBy: 'E005' });
  assert.throws(() => postMessage(d, { channelId: c.channelId, authorId: 'E005', body: '   ' }), /消息为空/);
  assert.throws(() => postMessage(d, { channelId: c.channelId, authorId: 'E005', body: 'x'.repeat(4001) }), /4000/);
  d.close();
});

test('聊天：统计含 AI 消息数', () => {
  const d = db();
  const c = createChannel(d, { name: 'y', createdBy: 'E005' });
  postMessage(d, { channelId: c.channelId, authorId: 'E005', body: 'hello' });
  const s = stats(d);
  assert.equal(s.channels, 1);
  assert.equal(s.messages, 1);
  assert.equal(s.aiMessages, 0);
  d.close();
});
