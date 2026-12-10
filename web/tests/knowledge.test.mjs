// 测试固定用本地词法向量，避免依赖本地嵌入服务
process.env.AIFLEE_EMBED = 'local';
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { chunkDocument } from '../lib/knowledge/chunker.mjs';
import { embed, cosine } from '../lib/knowledge/embed.mjs';
import { index, hybridSearch } from '../lib/knowledge/search.mjs';
import { evaluateHybrid } from '../lib/knowledge/eval.mjs';

const DOC = '# 差旅制度\n\n## 一、住宿标准\n员工按职级报销住宿，超标自理。\n\n## 二、交通标准\n高铁二等座，飞机经济舱。\n\n| 职级 | 上限 |\n|---|---|\n| P5 | 400 |\n| P6 | 600 |\n';

test('分块：按标题切，保留父路径，去重', () => {
  const c = chunkDocument({ text: DOC });
  assert.ok(c.length >= 3);
  assert.ok(c.every((x) => x.heading && x.content_hash));
  assert.ok(c.some((x) => x.path.includes('>')));
  assert.equal(new Set(c.map((x) => x.content_hash)).size, c.length);
});

test('嵌入：同义相近、异义远离，L2 归一', async () => {
  const a = await embed('报销须在 30 日内提交');
  const b = await embed('费用报销期限 30 天');
  const c = await embed('服务器采购合同用印');
  assert.equal(a.vector.length, 256);
  const n = Math.sqrt(a.vector.reduce((s, x) => s + x * x, 0));
  assert.ok(Math.abs(n - 1) < 0.01);
  assert.ok(cosine(a.vector, b.vector) > cosine(a.vector, c.vector));
});

test('检索：ACL 前置过滤，无权角色 0 命中', async () => {
  const db = open(':memory:');
  seed(db); bootstrapLedger(db); runEtl(db, { instances: [] }); runAllModules(db);
  const d = db.prepare('SELECT document_id FROM document LIMIT 1').get();
  await index({ db, documentId: d.document_id, text: DOC, acl: 'employee,manager' });
  const ok = await hybridSearch(db, { query: '住宿标准', role: 'employee' });
  assert.ok(ok.hits.length > 0);
  const denied = await hybridSearch(db, { query: '住宿标准', role: 'guest' });
  assert.equal(denied.hits.length, 0);
  assert.ok(denied.denied > 0);
  db.close();
});

test('检索：无关问题触发拒答（abstain）', async () => {
  const db = open(':memory:');
  seed(db); bootstrapLedger(db); runEtl(db, { instances: [] }); runAllModules(db);
  const d = db.prepare('SELECT document_id FROM document LIMIT 1').get();
  await index({ db, documentId: d.document_id, text: DOC, acl: 'hr' });
  const r = await hybridSearch(db, { query: '海外并购审批流程与军工保密资质', role: 'hr' });
  assert.equal(r.abstained, true);
  assert.equal(r.hits.length, 0);
  db.close();
});

test('索引：同一文档重复索引幂等（块数不增长）', async () => {
  const db = open(':memory:');
  seed(db); bootstrapLedger(db); runEtl(db, { instances: [] }); runAllModules(db);
  const d = db.prepare('SELECT document_id FROM document LIMIT 1').get();
  const a = await index({ db, documentId: d.document_id, text: DOC, acl: 'hr' });
  const b = await index({ db, documentId: d.document_id, text: DOC, acl: 'hr' });
  assert.equal(a.chunks, b.chunks);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM doc_chunk WHERE document_id=?').get(d.document_id).c, a.chunks);
  db.close();
});

test('评测：混合检索 Recall@5 ≥0.95 / MRR ≥0.85 / 拒答 ≥0.90', async () => {
  const db = open(':memory:');
  seed(db); bootstrapLedger(db); runEtl(db, { instances: [] }); runAllModules(db);
  const docs = db.prepare('SELECT document_id,title,acl FROM document').all();
  const T = {
    '制度文件01.pdf': '# 报销期限\n报销须在费用发生后 30 日内提交，报销时限 30 天。',
    '制度文件02.pdf': '# 差旅标准\n差旅标准按职级执行，住宿限额。',
    '制度文件03.pdf': '# 采购复核\n采购超过 5 万元需财务复核。',
    '制度文件04.pdf': '# 合同用印\n合同签署须法务用印。',
    '制度文件05.pdf': '# 报销范围\n报销适用全体员工因公支出。',
    '制度文件06.pdf': '# 差旅费用报销\n差旅费用凭票据报销。',
    '制度文件07.pdf': '# 采购审批权限\n采购审批按金额分级。',
    '制度文件08.pdf': '# 合同用印流程\n合同用印由法务受理归档。',
    '制度文件09.pdf': '# 薪酬保密\n工资与薪酬仅 HR 可见。',
    '制度文件10.pdf': '# 离职交接\n离职须完成资产归还。'
  };
  for (const d of docs) await index({ db, documentId: d.document_id, text: T[d.title] || d.title, acl: d.acl });
  const e = await evaluateHybrid(db, { role: 'hr' });
  assert.ok(e.recall >= 0.95, 'recall=' + e.recall);
  assert.ok(e.mrr >= 0.85, 'mrr=' + e.mrr);
  assert.ok(e.refusalAccuracy >= 0.90, 'refusal=' + e.refusalAccuracy);
  db.close();
});
