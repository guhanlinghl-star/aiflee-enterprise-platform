// semantic —— 分布语义：同域词语义相近、异域词相近度更低；OOV 返回 null。
import test from 'node:test';
import assert from 'node:assert/strict';
import { train, embedText, sim } from '../lib/knowledge/semantic.mjs';

const docs = [
  '费用报销 需要 提交 发票 并 审批',
  '报销 费用 由 财务 审批 后 付款',
  '采购 订单 需要 三单 匹配 收货',
  '供应商 合同 签署 后 付款',
  '考勤 打卡 异常 需要 说明',
  '报销 发票 与 付款 流程 见 财务 制度',
];
const model = train(docs, { minCount: 1, window: 4 });

test('训练：词表非空，词向量存在', () => {
  assert.ok(model.vocab.size > 8);
  assert.ok(model.wordVec.has('报销'));
});

test('语义：同域短语相近度高于跨域', () => {
  const a = embedText(model, '报销 发票 审批');
  const b = embedText(model, '费用 报销 付款');
  const c = embedText(model, '采购 订单 收货');
  assert.ok(a && b && c);
  assert.ok(sim(a, b) > sim(a, c), `same=${sim(a, b)} cross=${sim(a, c)}`);
});

test('OOV：全未登录词返回 null，不硬造向量', () => {
  assert.equal(embedText(model, '量子 纠缠 光谱仪'), null);
});
