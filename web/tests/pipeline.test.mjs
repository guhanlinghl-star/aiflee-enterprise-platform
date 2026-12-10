// 测试固定用本地词法向量，避免依赖本地嵌入服务
process.env.AIFLEE_EMBED = 'local';
// pipeline —— 加工/检索流水线：统计、轨迹、拒答、逐阶段计数一致。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { stats, trace } from '../lib/knowledge/pipeline.mjs';
import { embedLocal } from '../lib/knowledge/embed.mjs';

const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE document (document_id TEXT PRIMARY KEY, title TEXT)');
db.exec('CREATE TABLE doc_chunk (chunk_id TEXT PRIMARY KEY, document_id TEXT, seq INTEGER, text TEXT, acl TEXT, heading TEXT, path TEXT, embedding TEXT)');
db.exec('CREATE TABLE audit_log (seq INTEGER PRIMARY KEY, action TEXT)');
const ins = db.prepare('INSERT INTO doc_chunk VALUES (?,?,?,?,?,?,?,?)');
const docs = [
  ['c1', '费用报销流程：员工提交报销单，经理审批，财务付款', 'employee,*'],
  ['c2', '采购流程：请购、比价、下单、收货', 'employee,*'],
  ['c3', '薪酬核算规则：月度计薪与个税', 'finance'],
];
for (const [id, text, acl] of docs) ins.run(id, 'D' + id, 0, text, acl, 'H', '/', JSON.stringify(embedLocal(text)));

test('统计：文档/分块/向量覆盖正确', () => {
  const s = stats(db);
  assert.equal(s.chunks, 3);
  assert.equal(s.vectors, 3);
  assert.equal(s.vectorCoverage, 1);
});

test('轨迹：结构化字段齐全，逐阶段计数自洽', async () => {
  const t = await trace(db, { query: '报销 审批', role: 'employee' });
  assert.ok(t.totalMs >= 0);
  assert.equal(t.counts.chunks, 3);
  assert.equal(t.counts.allowed, 2, 'finance 专属块对 employee 不可见');
  assert.equal(t.counts.denied, 1);
  assert.ok(t.stages.kw.length >= 1);
  assert.ok(t.stages.fused.length >= 1);
  assert.ok(t.stages.reranked.length >= 1);
  assert.equal(t.abstained, false);
  assert.ok(t.evidence.length >= 1);
});

test('轨迹：无关查询应拒答而不是硬答', async () => {
  const t = await trace(db, { query: '量子纠缠 光谱仪 校准', role: 'employee' });
  assert.equal(t.abstained, true);
  assert.equal(t.evidence.length, 0);
  assert.ok(/拒答/.test(t.verdict));
});
