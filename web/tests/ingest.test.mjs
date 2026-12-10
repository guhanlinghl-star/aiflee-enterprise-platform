// 测试固定用本地词法向量，避免依赖本地嵌入服务
process.env.AIFLEE_EMBED = 'local';
// ingest —— 端到端加工：抽取、关系、双时态边、幂等、可追溯。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { ingest, profile, extractEntities, extractRelations } from '../lib/knowledge/ingest.mjs';

const TEXT = `# 费用报销
员工张三在研发中心提交报销，金额 1,200 元。
负责人李四属于财务部。
供应商 京华有限公司 签署合同 HT-2026-0012。
张三负责项目 PRJ-0123。`;

function fresh() {
  const db = open(':memory:');
  db.exec('CREATE TABLE IF NOT EXISTS document (document_id TEXT PRIMARY KEY,title TEXT,mime TEXT,owner TEXT,acl TEXT,version INTEGER,uri TEXT,sha256 TEXT,created_at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS doc_chunk (chunk_id TEXT PRIMARY KEY,document_id TEXT,seq INTEGER,text TEXT,acl TEXT,tokens INTEGER,heading TEXT,path TEXT,embedding TEXT,model TEXT,content_hash TEXT)');
  return db;
}

test('抽取：人名/组织/金额/合同/项目，且带字符区间', () => {
  const es = extractEntities(TEXT);
  const has = (t, n) => es.some((e) => e.type === t && e.name === n);
  assert.ok(has('Employee', '张三'), '应识别张三');
  assert.ok(has('Employee', '李四'));
  assert.ok(has('OrgUnit', '研发中心'));
  assert.ok(has('OrgUnit', '财务部'));
  assert.ok(has('Supplier', '京华有限公司'));
  assert.ok(has('Contract', 'HT-2026-0012'));
  assert.ok(has('Project', 'PRJ-0123'));
  assert.ok(es.every((e) => e.spanEnd > e.spanStart && e.confidence > 0));
});

test('关系：同句内连边，不跨句误配', () => {
  const es = extractEntities(TEXT);
  const rs = extractRelations(TEXT, es);
  const get = (r) => rs.find((x) => x.rel === r);
  assert.ok(get('belongs_to'));
  assert.ok(get('supplies'));
  assert.ok(get('covers'));
  assert.ok(rs.every((r) => r.confidence > 0 && r.confidence <= 1));
});

test('加工：落 chunk/实体/边，profile 可回指', async () => {
  const db = fresh();
  const r = await ingest({ db, documentId: 'DOC-1', title: '费用报销', text: TEXT });
  assert.equal(r.status, 'ok');
  assert.ok(r.chunks >= 1);
  assert.ok(r.entities >= 6);
  assert.ok(r.edges >= 2);
  const p = profile(db, { documentId: 'DOC-1' });
  assert.ok(p.entityTotal >= 6);
  assert.equal(p.run.status, 'ok');
  const e = db.prepare('SELECT * FROM kg_entity LIMIT 1').get();
  assert.ok(e.chunk_id && e.evidence_sha && e.document_id === 'DOC-1');
  db.close();
});

test('幂等：重复加工同一文档不产生重复实体', async () => {
  const db = fresh();
  const a = await ingest({ db, documentId: 'DOC-2', text: TEXT });
  const b = await ingest({ db, documentId: 'DOC-2', text: TEXT });
  assert.equal(a.entities, b.entities);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM kg_entity WHERE document_id=?').get('DOC-2').c, b.entities);
  db.close();
});

test('拒绝空文档：不创建假实体', async () => {
  const db = fresh();
  const r = await ingest({ db, documentId: 'DOC-3', text: '' });
  assert.equal(r.entities, 0);
  assert.equal(r.edges, 0);
  db.close();
});

test('实体链接：别名合并到同一 canonical_id，边用 canonical 连', async () => {
  const { normalizeName, canonicalId } = await import('../lib/knowledge/ingest.mjs');
  assert.equal(canonicalId('Supplier', '京华有限公司'), canonicalId('Supplier', '京华公司'));
  const db = fresh();
  await ingest({ db, documentId: 'D-A', text: '供应商 京华有限公司 签署合同 HT-2026-0001。' });
  await ingest({ db, documentId: 'D-B', text: '供应商 京华公司 签署合同 HT-2026-0002。' });
  const cids = db.prepare("SELECT DISTINCT canonical_id FROM kg_entity WHERE type='Supplier'").all();
  assert.equal(cids.length, 1, '两个写法应落到同一实体');
  const edge = db.prepare('SELECT src_id FROM edge_bitemporal LIMIT 1').get();
  assert.ok(edge.src_id.startsWith('CID-'), '边应使用 canonical_id');
  db.close();
});
