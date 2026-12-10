// knowledge/grounding —— 反编造闸门：答案里的每个数字/编号/日期必须在证据里出现过，否则不算"有据"。
// 模型可以编，但系统不能把编的当事实：未落地的数字一律标 unsupported，并降级为"证据不足"。
const NUM = /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g;
const ID = /\b(?:HT-\d{4}-\d{3,5}|PRJ-\d{3,5}|V-\d{4,8}|E\d{5}|DOC-[A-Za-z0-9]{4,})\b/g;

export function extractClaims(text) {
  const raw = String(text || '');
  const ids = [...raw.matchAll(ID)].map((m) => m[0]);
  // 先抠掉编号，避免把 HT-2026-0012 拆成 202/6/001/2
  const withoutIds = raw.replace(ID, ' ');
  const nums = [...withoutIds.matchAll(NUM)].map((m) => m[1]).filter((x) => x.replace(/[^0-9]/g, '').length >= 2 && !/^20\d{2}$/.test(x));
  return { numbers: [...new Set(nums)], ids: [...new Set(ids)] };
}

/** 证据文本集合（检索片段、文档原文、工具输出）。 */
export function evidenceText(evidence) {
  return (evidence || []).map((e) => String(e.text || e.snippet || e.body || e || '')).join('\n');
}

/** 校验：返回未落地的数字与编号；grounded=两者都为空。 */
export function verifyAnswer(answer, evidence) {
  const { numbers, ids } = extractClaims(answer);
  const hay = evidenceText(evidence);
  const unsupportedNumbers = numbers.filter((n) => !hay.includes(n) && !hay.includes(n.replace(/,/g, '')));
  const unsupportedIds = ids.filter((x) => !hay.includes(x));
  return { grounded: unsupportedNumbers.length === 0 && unsupportedIds.length === 0, unsupportedNumbers, unsupportedIds, numbers: numbers.length, ids: ids.length };
}

/** 降级策略：有未落地事实 → 只保留有据句子；仍无据则拒答。不允许"带数字的猜测"通过。 */
export function gateAnswer({ answer, evidence }) {
  const v = verifyAnswer(answer, evidence);
  if (v.grounded) return { ...v, action: 'pass', answer };
  const sentences = String(answer).split(/(?<=[。；！？\n])/).filter((s) => s.trim());
  const kept = sentences.filter((s) => {
    const c = extractClaims(s);
    return c.numbers.every((n) => evidenceText(evidence).includes(n)) && c.ids.every((x) => evidenceText(evidence).includes(x));
  });
  if (!kept.length) return { ...v, action: 'abstain', answer: '证据不足：答案中的数字/编号未在检索结果中出现，拒绝作答。' };
  return { ...v, action: 'downgrade', answer: kept.join('').trim() };
}
