// agent/skills —— 技能自举：从成功的工具轨迹里提炼"流程"（tool 序列 + 参数形状），存入记忆 kind=skill。
export function deriveSkill({ goal, trace }) {
  const calls = (trace || []).filter((x) => x.type === 'tool' && x.ok);
  if (!calls.length) return null;
  const steps = calls.map((c) => ({ tool: c.name, argKeys: Object.keys(c.args || {}) }));
  return { name: 'skill:' + String(goal).slice(0, 24), steps, confidence: Math.min(0.9, 0.5 + calls.length * 0.1) };
}
export async function learnSkill(db, { goal, trace, memory }) {
  const sk = deriveSkill({ goal, trace });
  if (!sk) return null;
  return memory.remember(db, { kind: 'skill', key: sk.name, value: JSON.stringify(sk.steps), source: 'trace:' + goal.slice(0, 20), confidence: sk.confidence });
}
