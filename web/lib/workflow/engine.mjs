// workflow/engine —— 最小审批状态机：只支持 start/form/approval/condition/end。
// 不直接写外部系统；service/parallel 明确拒绝，留给 Flowable 后端实现。
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { readAll, writeAll } from './store.mjs';
import { assert } from '../permission/engine.mjs';

const DEF_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'workflows');
const SAFE = /^[a-zA-Z0-9_.-]+$/;

export async function loadDefinitions() {
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(DEF_DIR)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    const d = JSON.parse(await readFile(join(DEF_DIR, f), 'utf8'));
    if (d.status === 'published') out.push(d);
  }
  return out;
}

export function assertDefinition(d) {
  if (!d || !SAFE.test(d.workflowKey || '')) throw new Error('workflowKey 非法');
  if (!/^\d+\.\d+\.\d+$/.test(d.version || '')) throw new Error('version 非法');
  const ids = new Set();
  for (const n of d.nodes || []) {
    if (!SAFE.test(n.id || '')) throw new Error('节点 id 非法：' + n.id);
    if (ids.has(n.id)) throw new Error('节点重复：' + n.id);
    ids.add(n.id);
    if (!['start', 'form', 'approval', 'condition', 'parallel', 'timer', 'service', 'subflow', 'end'].includes(n.type)) throw new Error('节点类型不支持：' + n.type);
    if (n.type === 'approval' && !n.assignee) throw new Error('审批节点缺 assignee：' + n.id);
  }
  const starts = (d.nodes || []).filter((n) => n.type === 'start');
  const ends = (d.nodes || []).filter((n) => n.type === 'end');
  if (starts.length !== 1 || ends.length !== 1) throw new Error('必须恰好一个 start 和一个 end');
  for (const e of d.edges || []) {
    if (!ids.has(e.from) || !ids.has(e.to)) throw new Error('边引用了不存在的节点：' + e.from + '→' + e.to);
  }
  return true;
}

function evalExpr(expr, vars) {
  const m = String(expr || '').trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) throw new Error('条件不支持：' + expr);
  const left = Number(vars[m[1]]);
  const right = Number(m[3]);
  if (Number.isNaN(left)) return false;
  switch (m[2]) {
    case '>': return left > right;
    case '<': return left < right;
    case '>=': return left >= right;
    case '<=': return left <= right;
    case '==': return left === right;
    case '!=': return left !== right;
    default: return false;
  }
}

function outgoing(def, nodeId) { return (def.edges || []).filter((e) => e.from === nodeId); }
function edgeMatches(edge, vars) {
  const c = String(edge.condition || '').trim();
  if (!c) return true;
  if (c === 'approve' || c === 'reject') return vars.decision === c;
  return evalExpr(c, vars);
}

function resolveAssignee(def, node) {
  const a = node.assignee || {};
  if (a.type === 'user') return a.value;
  if (def.actors?.[a.type]) return def.actors[a.type];
  return a.value || null;
}

function nodeById(def, id) { return (def.nodes || []).find((n) => n.id === id); }

function advance(def, inst, fromId) {
  let next = fromId;
  for (let guard = 0; guard < 50; guard++) {
    const node = nodeById(def, next);
    if (!node) throw new Error('节点不存在：' + next);
    if (node.type === 'end') {
      inst.current = node.id;
      inst.status = inst.variables.decision === 'reject' ? 'rejected' : 'completed';
      inst.updatedAt = new Date().toISOString();
      return inst;
    }
    if (node.type === 'approval') {
      const assignee = resolveAssignee(def, node);
      if (!assignee) throw new Error('无法解析审批人：' + node.id);
      inst.current = node.id;
      inst.status = 'pending';
      inst.assignee = assignee;
      inst.updatedAt = new Date().toISOString();
      return inst;
    }
    if (node.type === 'condition') {
      const edge = outgoing(def, node.id).find((e) => edgeMatches(e, inst.variables));
      if (!edge) throw new Error('条件没有命中分支：' + node.id);
      next = edge.to;
      continue;
    }
    if (node.type === 'start' || node.type === 'form') {
      const edge = outgoing(def, node.id)[0];
      if (!edge) throw new Error('节点没有出口：' + node.id);
      next = edge.to;
      continue;
    }
    throw new Error('原型不支持节点类型：' + node.type);
  }
  throw new Error('流程出现环或过深');
}

export async function start({ workflowKey, actor, form }) {
  await assert(actor, 'workflow.start');
  const defs = await loadDefinitions();
  const def = defs.find((d) => d.workflowKey === workflowKey);
  if (!def) throw new Error('流程不存在：' + workflowKey);
  assertDefinition(def);
  const hasDays = form?.days !== undefined && form?.days !== '';
  const days = hasDays ? Number(form.days) : null;
  if (hasDays && (!Number.isFinite(days) || days <= 0)) throw new Error('days 必须大于 0');
  for (const f of def.form?.fields || []) {
    if (f.required && (form?.[f.name] === undefined || form?.[f.name] === '')) throw new Error('缺少字段：' + f.name);
    if (f.type === 'number' && form?.[f.name] !== undefined && form?.[f.name] !== '') {
      if (!Number.isFinite(Number(form[f.name]))) throw new Error('字段必须是数字：' + f.name);
    }
  }
  const now = new Date().toISOString();
  const inst = {
    id: 'WF-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
    workflowKey: def.workflowKey,
    version: def.version,
    status: 'draft',
    current: 'start',
    assignee: null,
    actor,
    variables: { ...form, ...(hasDays ? { days } : {}), employee_id: actor, decision: null },
    history: [{ at: now, actor, action: 'start', node: 'start', decision: null }],
    createdAt: now,
    updatedAt: now
  };
  const startNode = def.nodes.find((n) => n.type === 'start');
  advance(def, inst, startNode.id);
  const all = await readAll();
  all.unshift(inst);
  await writeAll(all);
  return inst;
}

export async function decide({ id, actor, decision, comment }) {
  await assert(actor, 'workflow.approve');
  if (!['approve', 'reject'].includes(decision)) throw new Error('decision 必须是 approve/reject');
  const all = await readAll();
  const inst = all.find((x) => x.id === id);
  if (!inst) throw new Error('实例不存在：' + id);
  if (inst.status !== 'pending') throw new Error('实例不在待办状态');
  const defs = await loadDefinitions();
  const def = defs.find((d) => d.workflowKey === inst.workflowKey && d.version === inst.version);
  if (!def) throw new Error('流程版本不存在');
  const node = nodeById(def, inst.current);
  if (!node || node.type !== 'approval') throw new Error('当前节点不是审批节点');
  if (inst.assignee !== actor) throw new Error('当前审批人不是 ' + actor);
  if (inst.actor === actor) throw new Error('发起人不能审批自己的流程');
  inst.variables.decision = decision;
  inst.history.push({ at: new Date().toISOString(), actor, action: decision, node: node.id, decision, comment: comment || '' });
  const edge = outgoing(def, node.id).find((e) => edgeMatches(e, inst.variables));
  if (!edge) throw new Error('审批分支不存在');
  advance(def, inst, edge.to);
  inst.updatedAt = new Date().toISOString();
  await writeAll(all);
  return inst;
}

export async function list() {
  const [defs, instances] = await Promise.all([loadDefinitions(), readAll()]);
  return { definitions: defs, instances };
}
