// absorb —— 吸收型能力：双时态边（Graphiti）/ 程序编译（DSPy）/ late interaction（ColBERT）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { assertFact, asOf, asKnownAt, conflicts } from '../lib/graph/bitemporal.mjs';
import { signature, variants, compile, pickWithFallback } from '../lib/ai/program.mjs';
import { tokenVectors, maxSim, rerank } from '../lib/knowledge/late.mjs';

test('双时态：事实时间轴与系统时间轴分开，过期不覆盖', () => {
  const db = open(':memory:');
  assertFact(db, { srcType: 'Employee', srcId: 'E1', rel: 'works_at', dstType: 'Company', dstId: 'A', validFrom: '2024-01-01', recordedAt: '2024-02-01' });
  assertFact(db, { srcType: 'Employee', srcId: 'E1', rel: 'works_at', dstType: 'Company', dstId: 'B', validFrom: '2025-06-01', recordedAt: '2026-03-01' });
  assert.deepEqual(asOf(db, { at: '2024-06-01', srcType: 'Employee', srcId: 'E1' }).map((x) => x.dst_id), ['A']);
  // 系统在 2025-12 只知道 A（B 的 recorded_at 是 2026-03，尚未被知晓）
  assert.deepEqual(asKnownAt(db, { at: '2025-12-01' }).map((x) => x.dst_id), ['A']);
  assert.deepEqual(asKnownAt(db, { at: '2026-06-01' }).map((x) => x.dst_id).sort(), ['A', 'B']);
  // 换公司 = 冲突（两条同时有效），必须人工裁决
  assert.equal(conflicts(db, { at: '2026-06-01' }).length, 1);
  db.close();
});

test('程序编译：多变体择优，低分回退旧变体', async () => {
  const sig = signature({ name: 'x', inputs: ['q'], outputs: ['k'] });
  const vs = variants(sig, ['A {{q}}', 'B {{q}}']);
  const cases = [{ id: 'c1', input: 'ping', expected: 'pong' }];
  const runner = async ({ variant }) => ({ output: variant.id.endsWith('v1') ? 'pong' : 'nope' });
  const r = await compile({ sig, variants: vs, cases, runner });
  assert.equal(r.best.variant, 'x.v1');
  assert.equal(r.best.score, 1);
  const pick = pickWithFallback({ compiled: { ...r, best: { ...r.best, score: 0.5 } }, previous: 'x.v1', minScore: 0.8 });
  assert.equal(pick.mode, 'fallback');
  assert.equal(pick.chosen, 'x.v1');
  assert.throws(() => signature({ name: 'y' }), /缺/);
});

test('late interaction：MaxSim 越大越相关，重排把相关文档顶上来', () => {
  const q = tokenVectors('报销 审批');
  const a = tokenVectors('费用报销审批流程');
  const b = tokenVectors('员工入职流程');
  assert.ok(maxSim(q, a) > maxSim(q, b));
  const r = rerank('报销 费用 审批 流程', [{ id: 'a', text: '费用报销审批流程' }, { id: 'b', text: '员工入职流程' }, { id: 'c', text: '薪酬核算' }], { topK: 2 });
  assert.equal(r.top[0].id, 'a');
  assert.ok(r.top.length <= 2);
});
