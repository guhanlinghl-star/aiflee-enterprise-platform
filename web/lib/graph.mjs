// 轻量知识图谱：节点/边从数据源构建，支持子图查询
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, '..', 'data');

export function buildGraph() {
  const src = JSON.parse(readFileSync(join(DATA, 'hr_source.json'), 'utf8'));
  const M = JSON.parse(readFileSync(join(DATA, 'metrics.json'), 'utf8'));
  const nodes = new Map();
  const edges = [];
  const add = (id, type, label, extra = {}) => { nodes.set(id, { id, type, label, ...extra }); return id; };
  const link = (a, b, rel) => { if (nodes.has(a) && nodes.has(b)) edges.push({ from: a, to: b, rel }); };

  add('co', 'company', src.meta.company, { hc: src.meta.headcount });

  for (const d of src.depts) {
    add('dept:' + d.code, 'dept', d.name, { hc: d.head, attrition: M.deptAttrition[d.code] });
    link('co', 'dept:' + d.code, '设有');
  }
  for (const p of src.positions) {
    add('pos:' + p.id, 'position', p.name, { reqDays: p.reqDays, open: p.open, family: p.family });
    link('dept:' + p.dept, 'pos:' + p.id, '设岗');
  }
  for (const p of src.projects) {
    add('prj:' + p.code, 'project', p.name, { demand: p.demand, ready: p.ready, gap: Math.max(0, p.demand - p.ready) });
    link('dept:' + p.dept, 'prj:' + p.code, '承接');
  }
  for (const p of src.people) {
    add('emp:' + p.id, 'person', p.name, { role: p.role, level: p.level, dept: p.dept });
    link('dept:' + p.dept, 'emp:' + p.id, '所属');
    for (const [sk, lv] of Object.entries(p.skills)) {
      const sid = 'skill:' + sk;
      if (!nodes.has(sid)) add(sid, 'skill', sk);
      edges.push({ from: 'emp:' + p.id, to: sid, rel: '掌握', w: lv });
    }
  }
  for (const m of ['companyAttrition','rdAttrition','coreShare','costYi','costPerHeadWan','revenuePerHeadWan','projectGap','spanMedian']) {
    add('metric:' + m, 'metric', m, { value: M[m] });
    link('co', 'metric:' + m, '指标');
  }
  for (const t of M.sources) add('tbl:' + t, 'table', t);

  return { nodes, edges };
}

export function subgraph(g, seeds, depth = 1) {
  const keep = new Set(seeds);
  let frontier = [...seeds];
  for (let d = 0; d < depth; d++) {
    const next = [];
    for (const e of g.edges) {
      if (frontier.includes(e.from) && !keep.has(e.to)) { keep.add(e.to); next.push(e.to); }
      if (frontier.includes(e.to) && !keep.has(e.from)) { keep.add(e.from); next.push(e.from); }
    }
    frontier = next;
  }
  return {
    nodes: [...keep].map((id) => g.nodes.get(id)).filter(Boolean),
    edges: g.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
  };
}

export function neighbours(g, id) {
  const out = [];
  for (const e of g.edges) {
    if (e.from === id) out.push({ id: e.to, rel: e.rel });
    else if (e.to === id) out.push({ id: e.from, rel: e.rel });
  }
  return out.map((o) => ({ ...o, node: g.nodes.get(o.id) })).filter((o) => o.node);
}

export function resolveByName(g, name) {
  for (const n of g.nodes.values()) {
    if (n.label === name || n.label.includes(name)) return n.id;
  }
  return null;
}
