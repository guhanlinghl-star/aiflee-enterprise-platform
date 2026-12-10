// grounding —— 反编造：数字/编号必须能在证据里找到，否则拒答或降级。
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractClaims, verifyAnswer, gateAnswer } from '../lib/knowledge/grounding.mjs';

const ev = [{ text: '本期风险 200 条，合同 HT-2026-0012 金额 80,000 元。' }];

test('抽取：数字与编号', () => {
  const c = extractClaims('共 200 条风险，合同 HT-2026-0012，金额 80,000 元。');
  assert.ok(c.numbers.includes('200'));
  assert.ok(c.ids.includes('HT-2026-0012'));
});

test('有据：证据里都出现 → grounded', () => {
  const v = verifyAnswer('本期 200 条风险，HT-2026-0012 金额 80,000 元。', ev);
  assert.equal(v.grounded, true);
});

test('编造：证据里没有 9,999 条 → 必须标记未落地', () => {
  const v = verifyAnswer('本期 9,999 条风险已全部关闭。', ev);
  assert.equal(v.grounded, false);
  assert.ok(v.unsupportedNumbers.includes('9,999'));
});

test('闸门：全篇编造 → 拒答；混合 → 只保留有据句', () => {
  const a = gateAnswer({ answer: '本期 9,999 条风险已关闭。', evidence: ev });
  assert.equal(a.action, 'abstain');
  const b = gateAnswer({ answer: '本期 200 条风险。另有 9,999 条已关闭。', evidence: ev });
  assert.equal(b.action, 'downgrade');
  assert.ok(b.answer.includes('200'));
  assert.ok(!b.answer.includes('9,999'));
});
