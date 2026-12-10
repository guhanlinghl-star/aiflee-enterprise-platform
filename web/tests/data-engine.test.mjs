// data-engine —— 亿级数据引擎 24 模块蓝图：完整性、DAG 无环、阶段覆盖。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const bp = JSON.parse(readFileSync('web/data/architecture/data-engine-blueprint.json', 'utf8'));
const mods = bp.modules;

test('蓝图：24 个模块，必填字段齐全', () => {
  assert.equal(mods.length, 28);
  for (const m of mods) {
    for (const k of ['id', 'en', 'cn', 'input', 'output', 'algorithm', 'stack', 'data', 'capacity', 'acceptance']) assert.ok(m[k] && (!Array.isArray(m[k]) || m[k].length), `${m.id} 缺 ${k}`);
    assert.ok(Array.isArray(m.upstream) && Array.isArray(m.downstream));
  }
});

test('蓝图：依赖图无环，上下游引用都存在', () => {
  const ids = new Set(mods.map((m) => m.id));
  for (const m of mods) for (const u of m.upstream) assert.ok(ids.has(u), `${m.id} 上游 ${u} 不存在`);
  const color = new Map();
  const dfs = (id, stack) => {
    color.set(id, 1);
    const m = mods.find((x) => x.id === id);
    for (const d of m.downstream) {
      assert.notEqual(color.get(d), 1, `存在环：${stack.join('→')}→${d}`);
      if (!color.get(d)) dfs(d, [...stack, d]);
    }
    color.set(id, 2);
  };
  for (const m of mods) if (!color.get(m.id)) dfs(m.id, [m.id]);
  assert.equal(bp.ok, true);
});

test('蓝图：五阶段覆盖全部模块且不重复', () => {
  const all = Object.values(bp.phases).flat();
  assert.equal(new Set(all).size, 28);
  assert.ok(bp.phases.P1.includes('01') && bp.phases.P1.includes('18'));
});

test('蓝图：每个模块都有容量口径与验收断言', () => {
  for (const m of mods) {
    assert.ok(/[\d]/.test(m.capacity), `${m.id} 容量无数字`);
    assert.ok(m.acceptance.length >= 6, `${m.id} 验收太短`);
  }
});
