// ann —— IVF 索引：召回可实测、幂等重建、模型版本不一致拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build, search, exact, meta } from '../lib/knowledge/ann.mjs';
import { embedLocal, cosine } from '../lib/knowledge/embed.mjs';

function corpus(n = 300) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE doc_chunk (chunk_id TEXT PRIMARY KEY, document_id TEXT, text TEXT, acl TEXT, heading TEXT, embedding TEXT, model TEXT)');
  const ins = db.prepare('INSERT INTO doc_chunk VALUES (?,?,?,?,?,?,?)');
  const vocab = ['报销', '审批', '采购', '订单', '薪酬', '核算', '项目', '延期', '供应商', '合同', '发票', '校验', '预算', '考勤', '招聘'];
  for (let i = 0; i < n; i++) {
    const text = Array.from({ length: 6 }, () => vocab[(i * 7 + Math.floor(Math.random() * 100)) % vocab.length]).join(' ');
    ins.run('C' + i, 'D' + (i % 20), text, 'employee,*', 'H', JSON.stringify(embedLocal(text)), 'local-hash-256');
  }
  return db;
}

test('IVF：建索引幂等，meta 记录模型与规模', () => {
  const db = corpus();
  const a = build(db, { lists: 32 });
  const b = build(db, { lists: 32 });
  assert.equal(a.built, b.built);
  assert.equal(a.lists, 32);
  const m = meta(db);
  assert.equal(m.model, 'local-hash-256');
  assert.equal(Number(m.n), 300);
});

test('IVF：召回率可对精确搜索实测，且扫描量远小于全量', () => {
  const db = corpus();
  build(db, { lists: 32 });
  const q = embedLocal('报销 审批 流程');
  const a = search(db, { queryVec: q, k: 10, nprobe: 8 });
  const t = exact(db, { queryVec: q, k: 10 });
  assert.equal(a.ok, true);
  assert.ok(a.candidates < 300 * 0.6, '应只扫部分候选');
  const tIds = new Set(t.map((x) => x.chunk_id));
  const recall = a.hits.filter((x) => tIds.has(x.chunk_id)).length / 10;
  assert.ok(recall >= 0.5, `recall=${recall}`);
});

test('IVF：模型版本不一致必须拒绝，不能混用向量空间', () => {
  const db = corpus();
  build(db, { lists: 16 });
  const r = search(db, { queryVec: embedLocal('x'), k: 5, nprobe: 4, model: 'bge-m3-1024' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'model_mismatch');
});

test('IVF：不同模型的库拒绝建索引', () => {
  const db = corpus(20);
  db.prepare('UPDATE doc_chunk SET model=? WHERE chunk_id=?').run('other-model', 'C1');
  assert.throws(() => build(db, { lists: 4 }), /版本混用/);
});
