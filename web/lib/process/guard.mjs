// process/guard —— 运行期按 IR 守卫：非法转移必须被拒绝（IR 成为运行时入口，而非镜像）。
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const COMPILED = resolve(HERE, '..', '..', 'data', 'processes', 'compiled.json');

let cache = null;
export function transitionsByModule() {
  if (cache) return cache;
  const map = new Map();
  if (existsSync(COMPILED)) {
    const d = JSON.parse(readFileSync(COMPILED, 'utf8'));
    for (const p of d.processes) {
      for (const sm of p.stateMachines || []) {
        for (const t of sm.transitions || []) {
          if (!map.has(sm.objectId)) map.set(sm.objectId, []);
          map.get(sm.objectId).push({ from: t.from, to: t.to, by: t.by || null, process: p.irId });
        }
      }
    }
  }
  cache = map;
  return map;
}

/**
 * 校验一次转移是否被 IR 允许。
 * 规则：IR 声明了该模块的转移 → 只允许声明内的；未声明（auto IR 没有显式 transitions）→ 放行但标记 unconstrained。
 */
export function assertTransitionAllowed(moduleId, from, to) {
  const map = transitionsByModule();
  const list = map.get(moduleId);
  if (!list || !list.length) return { constrained: false, allowed: true };
  const hit = list.find((t) => t.from === from && t.to === to);
  if (hit) return { constrained: true, allowed: true, by: hit.by, process: hit.process };
  return {
    constrained: true, allowed: false,
    allowedTo: [...new Set(list.filter((t) => t.from === from).map((t) => t.to))],
    process: list[0]?.process || null,
  };
}

export function reloadGuard() { cache = null; return transitionsByModule(); }
