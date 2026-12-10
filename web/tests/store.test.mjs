// store —— df 快照 / 签名 / 反馈 / 别名 / 事件 / 查询缓存。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as S from '../lib/knowledge/store.mjs';

const db = () => {
  const d = new DatabaseSync(':memory:');
  d.exec('CREATE TABLE doc_chunk (chunk_id TEXT PRIMARY KEY, document_id TEXT, text TEXT, acl TEXT, embedding TEXT)');
  d.prepare('INSERT INTO doc_chunk VALUES (?,?,?,?,?)').run('C1', 'D1', '费用报销 发票 审批 付款', 'employee,*', '[1]');
  d.prepare('INSERT INTO doc_chunk VALUES (?,?,?,?,?)').run('C2', 'D1', '采购 订单 收货 三单匹配', 'employee,*', '[1]');
  return d;
};

test('df 快照：重建后可读，N 与词表一致', () => {
  const d = db();
  const r = S.rebuildDf(d);
  assert.ok(r.terms > 3);
  const st = S.loadDf(d);
  assert.equal(st.n, 2);
  assert.ok(st.df.get('报销') >= 1);
});

test('签名：写入幂等、可补签', () => {
  const d = db();
  S.putSig(d, { chunkId: 'C1', text: '费用报销' });
  S.putSig(d, { chunkId: 'C1', text: '费用报销' });
  assert.equal(d.prepare('SELECT COUNT(*) c FROM chunk_sig').get().c, 1);
  assert.equal(S.backfillSigs(d, { limit: 10 }), 1, 'C2 应被补签');
});

test('反馈：写入并可按信号统计', () => {
  const d = db();
  S.addFeedback(d, { query: '报销', chunkId: 'C1', signal: 'correct' });
  S.addFeedback(d, { query: '报销', chunkId: 'C2', signal: 'wrong' });
  const st = S.feedbackStats(d);
  assert.equal(st.total, 2);
  assert.ok(st.by.find((x) => x.signal === 'correct').n === 1);
});

test('别名：不同写法解析到同一 canonical', () => {
  const d = db();
  const a = S.recordAlias(d, { type: 'Supplier', name: '京华有限公司' });
  const b = S.recordAlias(d, { type: 'Supplier', name: '京华公司' });
  assert.equal(a.canonical, b.canonical);
  assert.equal(S.resolveAlias(d, '京华公司').canonical_id, a.canonical);
});

test('事件：签署/付款带金额与业务时间，可回指 chunk', () => {
  const d = db();
  const evs = S.extractEvents('供应商 京华有限公司 于 2026-11-05 签署合同 HT-2026-0012，金额 80,000 元，已完成付款。', { chunkId: 'C1', documentId: 'D1' });
  assert.ok(evs.some((e) => e.type === 'contract.signed' && e.amount === 80000 && e.biz_time === '2026-11-05'));
  assert.ok(evs.some((e) => e.type === 'payment.made'));
  for (const e of evs) S.putEvent(d, e);
  assert.ok(S.eventsFor(d, 'HT-2026-0012').length >= 1);
});

test('查询缓存：TTL 生效且键含角色与语料规模', () => {
  const d = db();
  const k = S.cacheKey(d, { query: '报销', role: 'employee' });
  assert.ok(k.includes('2|employee|报销'));
  S.cacheSet(k, { ok: 1 }, 10);
  assert.deepEqual(S.cacheGet(k), { ok: 1 });
});
