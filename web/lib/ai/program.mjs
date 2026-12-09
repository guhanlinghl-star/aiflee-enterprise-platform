// ai/program —— 吸收 DSPy 的设计：把"提示词"变成可编译、可评测、可回退的程序。
// 三个概念：Signature（输入→输出契约）、Module（带模板的调用）、compile（用标注集选最优变体）。
const now = () => new Date().toISOString();

export function signature({ name, inputs, outputs, rules = [] }) {
  for (const k of ['name', 'inputs', 'outputs']) if (!arguments[0]?.[k]) throw Object.assign(new Error(`Signature 缺 ${k}`), { code: 422 });
  return { kind: 'signature', name, inputs, outputs, rules };
}

/** 模板变体：同一 Signature 的多种提示组织方式，编译时择优。 */
export function variants(sig, templates = []) {
  return templates.map((t, i) => ({ id: `${sig.name}.v${i + 1}`, template: t }));
}

/**
 * 编译：给定 Module 的多个变体 + 标注用例（input→expected），逐变体跑一遍算分，返回最优与全部得分。
 * 不在编译期调用模型：由调用方提供 runner（便于离线、可复现、无外部依赖）。
 */
export async function compile({ sig, variants: vs, cases, runner, score = (a, b) => (String(a).trim() === String(b).trim() ? 1 : 0) }) {
  if (!vs?.length) throw Object.assign(new Error('至少需要一个变体'), { code: 422 });
  if (!cases?.length) throw Object.assign(new Error('至少需要一个标注用例'), { code: 422 });
  const results = [];
  for (const v of vs) {
    let total = 0; const detail = [];
    for (const c of cases) {
      let out;
      try { out = await runner({ variant: v, input: c.input }); } catch (e) { out = { error: e.message }; }
      const s = score(out?.output ?? out, c.expected);
      total += s;
      detail.push({ case: c.id || c.input, expected: c.expected, got: out?.output ?? out, score: s });
    }
    results.push({ variant: v.id, score: +(total / cases.length).toFixed(4), detail });
  }
  results.sort((a, b) => b.score - a.score);
  return { sig: sig.name, best: results[0], all: results, at: now() };
}

/** 回退：编译结果低于门槛时保留旧变体，不强行上线。 */
export function pickWithFallback({ compiled, previous = null, minScore = 0.8 }) {
  if (compiled.best.score >= minScore) return { chosen: compiled.best.variant, mode: 'compiled', score: compiled.best.score };
  if (previous) return { chosen: previous, mode: 'fallback', score: compiled.best.score };
  return { chosen: compiled.best.variant, mode: 'below_threshold_no_fallback', score: compiled.best.score };
}
