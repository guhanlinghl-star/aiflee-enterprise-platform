// agent/loop —— 单一 Agent 循环：提案 → 校验 → 工具调用 → 观察 → 终止；每步入轨迹，越界即停。
export async function runLoop({ goal, registry, planner, maxSteps = 8, budget = 32, ctx = {}, onStep = () => {} }) {
  const trace = [];
  let steps = 0, calls = 0;
  let observation = null;
  while (steps < maxSteps && calls < budget) {
    steps++;
    let proposal;
    try { proposal = await planner({ goal, trace, observation, step: steps }); }
    catch (e) { trace.push({ step: steps, type: 'planner_error', error: String(e.message || e) }); break; }
    if (!proposal || proposal.type === 'final') { trace.push({ step: steps, type: 'final', text: proposal?.text || '' }); return { ok: true, final: proposal?.text || '', trace, steps, calls }; }
    if (proposal.type === 'tool') {
      const r = await registry.call(proposal.name, proposal.args || {}, ctx);
      calls++;
      observation = r;
      trace.push({ step: steps, type: 'tool', name: proposal.name, ok: r.ok, error: r.error || null, result: r.result ?? null });
      if (!r.ok) { trace.push({ step: steps, type: 'halt', reason: r.error }); return { ok: false, error: r.error, trace, steps, calls }; }
      onStep({ step: steps, proposal, observation });
      continue;
    }
    trace.push({ step: steps, type: 'invalid_proposal' });
    return { ok: false, error: 'invalid_proposal', trace, steps, calls };
  }
  return { ok: false, error: calls >= budget ? 'budget_exceeded' : 'max_steps', trace, steps, calls };
}
