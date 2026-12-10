// knowledge/verify —— 逐主张证据校验（可核验率）：确定性检查先行，不确定交人工。
// 输出 supported / contradicted / insufficient / needs_human，并留原因码。
import { verifyChain } from '../platform/audit.mjs';

const cents = (s) => Number(String(s).replace(/[¥￥,\s]/g, ''));

/** 抽取答案中的数值与引用标记，供逐主张核对。 */
export function extractClaims(answer) {
  const text = String(answer || '');
  // 符号是主张的一部分：-¥500 与 ¥500 不是同一个数
  const numbers = [...text.matchAll(/(-?)\s?¥\s?([\d,]+(?:\.\d+)?)/g)].map((m) => ({ kind: 'money', value: (m[1] === '-' ? -1 : 1) * cents(m[2]), raw: m[0] }));
  const dates = [...text.matchAll(/(\d{4}-\d{2}(?:-\d{2})?)/g)].map((m) => ({ kind: 'date', value: m[1], raw: m[0] }));
  const refs = [...text.matchAll(/\[(E\d+|V-[A-Z0-9]+|GL-\d{2})\]/g)].map((m) => ({ kind: 'ref', value: m[1], raw: m[0] }));
  return [...numbers, ...dates, ...refs];
}

/** 确定性校验：金额必须能在证据里找到；日期必须在期间内；引用必须存在。 */
export function verifyAnswer(db, { answer, evidence = [], period = null }) {
  const claims = extractClaims(answer);
  const evidenceText = evidence.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join(' ');
  const evidenceNumbers = [...evidenceText.matchAll(/(-?)[\s]?[\d,]+(?:\.\d+)?/g)].map((m) => (m[1] === '-' ? -1 : 1) * cents(m[0]));
  const out = [];
  for (const c of claims) {
    if (c.kind === 'money') {
      const hit = evidenceNumbers.some((n) => Math.abs(n - c.value) < 0.005) || evidenceText.includes(c.raw);
      out.push({ claim: c, status: hit ? 'supported' : 'insufficient', reason: hit ? null : 'amount_not_in_evidence' });
    } else if (c.kind === 'date') {
      const ok = !period || c.value.startsWith(period);
      out.push({ claim: c, status: ok ? 'supported' : 'contradicted', reason: ok ? null : 'date_out_of_period' });
    } else {
      const hit = evidenceText.includes(c.value);
      out.push({ claim: c, status: hit ? 'supported' : 'insufficient', reason: hit ? null : 'ref_not_in_evidence' });
    }
  }
  const bad = out.filter((x) => x.status !== 'supported');
  return {
    ok: bad.length === 0,
    claims: out.length,
    supported: out.length - bad.length,
    unsupported: bad.length,
    needs_human: bad.filter((x) => x.status === 'insufficient').length,
    contradicted: bad.filter((x) => x.status === 'contradicted').length,
    details: out,
  };
}

/** 有界修订：只对 unsupported 项补一次检索，失败则降级为"范围限定/澄清/拒答"。 */
export function boundedRepair(db, { answer, evidence, retrieval }) {
  let v = verifyAnswer(db, { answer, evidence });
  if (v.ok) return { answer, verify: v, repaired: false };
  let extra = [];
  try { extra = retrieval ? retrieval() : []; } catch {}
  v = verifyAnswer(db, { answer, evidence: [...evidence, ...extra] });
  if (v.ok) return { answer, verify: v, repaired: true };
  return {
    answer: '当前证据不足以完整回答，已限定范围：以上结论仅覆盖可核验部分，未核验项需人工确认。',
    verify: v, repaired: true, downgraded: true,
  };
}

export function verifyRate(report) {
  return report.claims ? +(report.supported / report.claims).toFixed(4) : 1;
}
