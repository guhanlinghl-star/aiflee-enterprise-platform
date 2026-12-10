// tags/lsh —— 标记法（受控词表+位图过滤）与 SimHash LSH 近似去重。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initTags, tagText, applyTags, filterByTags, tagStats, intersect, union } from '../lib/knowledge/tags.mjs';
import { simhash, hamming, buildLsh, nearDup, duplicationReport } from '../lib/knowledge/lsh.mjs';

const db = () => { const d = new DatabaseSync(':memory:'); return d; };

test('打标：关键词命中产生多级标签与权重', () => {
  initTags(db());
  const tags = tagText('员工报销费用，提交发票并走付款流程');
  const names = tags.map((t) => t.tag);
  assert.ok(names.includes('finance.reimburse'));
  assert.ok(names.includes('finance.ap'));
  assert.ok(tags.every((t) => t.weight > 0 && t.weight <= 1));
});

test('位图过滤：AND/OR 语义正确，父标签包含子标签', () => {
  const d = db(); initTags(d);
  d.exec("CREATE TABLE doc_chunk (chunk_id TEXT PRIMARY KEY, text TEXT)");
  d.prepare('INSERT INTO doc_chunk VALUES (?,?)').run('C1', '报销 发票');
  d.prepare('INSERT INTO doc_chunk VALUES (?,?)').run('C2', '采购 订单 收货');
  d.prepare('INSERT INTO doc_chunk VALUES (?,?)').run('C3', '报销 采购');
  applyTags(d, { chunkId: 'C1', text: '报销 发票' });
  applyTags(d, { chunkId: 'C2', text: '采购 订单 收货' });
  applyTags(d, { chunkId: 'C3', text: '报销 采购' });
  assert.deepEqual(filterByTags(d, ['finance.reimburse'], { mode: 'and' }).sort(), ['C1', 'C3']);
  assert.deepEqual(filterByTags(d, ['finance'], { mode: 'and' }).length, 2, '父标签 finance 应含子标签');
  assert.deepEqual(intersect(['C1', 'C3'], ['C2', 'C3']), ['C3']);
  assert.deepEqual(union(['C1'], ['C2']), ['C1', 'C2']);
  assert.ok(tagStats(d).total >= 3);
});

test('SimHash：同文距离 0，短文本改写距离不为 0', () => {
  assert.equal(hamming(simhash('报销审批流程'), simhash('报销审批流程')), 0);
  assert.ok(hamming(simhash('报销审批'), simhash('报销审批流程')) > 3);
});

test('LSH：近重复能被召回，全库重复率可算', () => {
  const rows = [
    { chunk_id: 'A', text: '费用报销的流程是先提交发票再审批最后付款，责任人为主管与财务。' },
    { chunk_id: 'B', text: '费用报销的流程是先提交发票再审批最后付款，责任人为主管与财务。' },
    { chunk_id: 'C', text: '采购订单需要三单匹配，收货后核对发票与合同金额。' },
  ];
  const idx = buildLsh(rows);
  const near = nearDup(idx, rows[1].text, { limit: 5 });
  assert.ok(near.some((x) => x.chunk_id === 'B' && x.distance === 0));
  const rep = duplicationReport(rows);
  assert.ok(rep.pairs >= 1);
});
