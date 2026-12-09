// process/ir —— 流程中间表示（Process IR）：把"人怎么做事"编译成本体构件。
// 一个流程 = 触发 + 活动 + 决策 + 事件 + 涉及对象/字段 + 不变量 + AI 闸门。
// 编译产物：对象/关系/动作/状态机/不变量/事件 schema/移动任务卡/AI 提示位。
import crypto from 'node:crypto';
import { loadCatalog } from '../platform/catalog.mjs';

const sha = (s) => crypto.createHash('sha256').update(JSON.stringify(s)).digest('hex');

export const IR_VERSION = '1.0.0';

/** IR 结构校验：缺一个字段就编译不出可信产物，宁可拒绝。 */
export function validateIR(ir) {
  const p = [];
  if (!ir.id || !/^[A-Z][A-Z0-9_-]+$/.test(ir.id)) p.push('id 必须是大写短横线标识');
  if (!ir.name) p.push('name 必填');
  if (!Array.isArray(ir.actors) || !ir.actors.length) p.push('actors 至少一个角色');
  if (!Array.isArray(ir.objects) || !ir.objects.length) p.push('objects 至少一个对象');
  for (const o of ir.objects || []) {
    if (!o.id || !o.name) p.push('object 需 id/name');
    if (!Array.isArray(o.states)) p.push(`object ${o.id} 缺 states`);
  }
  const minActs = ir.kind === 'view' ? 1 : 2;
  if (!Array.isArray(ir.activities) || ir.activities.length < minActs) p.push(`activities 至少${minActs}步`);
  for (const a of ir.activities || []) {
    if (!a.id || !a.verb) p.push('activity 需 id/verb');
    if (!a.actor) p.push(`activity ${a.id} 缺 actor`);
    if (!Array.isArray(a.consumes) || !Array.isArray(a.produces)) p.push(`activity ${a.id} 需 consumes/produces`);
    if (!['derivable', 'state_snapshot', 'event_sourced'].includes(a.recording)) p.push(`activity ${a.id} recording 非法`);
    if (!a.gate) p.push(`activity ${a.id} 缺 gate（ai/human/both）`);
  }
  if (!Array.isArray(ir.invariants) || !ir.invariants.length) p.push('至少一条不变量');
  return { ok: p.length === 0, problems: p };
}

/** 编译：IR → 可落到本体/登记表/状态机/任务卡/AI 闸门的产物（纯函数，确定性）。 */
export function compile(ir, { catalog = loadCatalog() } = {}) {
  const v = validateIR(ir);
  if (!v.ok) throw Object.assign(new Error('IR 不合法：' + v.problems.join('；')), { code: 422, problems: v.problems });

  const objects = ir.objects.map((o) => ({
    objectId: o.catalogId || o.id, declaredId: o.id, name: o.name, layer: o.layer || 'business',
    key: 'id', lifetime: 'lifecycle', states: o.states,
    // 对象与目录表绑定：有对应模块则复用，否则标记待建
    binding: catalog.some((m) => m.id === (o.catalogId || o.id)) ? { table: `m_${(o.catalogId || o.id).toLowerCase().replace(/[^a-z0-9]+/g, '_')}` } : null,
    fields: o.fields || [],
  }));

  const relations = [];
  for (const a of ir.activities) {
    for (const c of a.consumes || []) relations.push({ src: a.object || ir.objects[0].id, rel: 'consumes', dst: c });
    for (const p of a.produces || []) relations.push({ src: a.object || ir.objects[0].id, rel: 'produces', dst: p });
  }

  const actions = ir.activities.map((a) => ({
    action: `${(ir.objects.find((o) => o.id === a.object)?.catalogId || a.object || ir.objects[0].id)}.${a.verb}`,
    actor: a.actor, recording: a.recording, gate: a.gate,
    aiMay: a.aiMay || null, aiMayNot: a.aiMayNot || null,
    idempotency: a.idempotency || 'client_key',
  }));

  const stateMachines = ir.objects.map((o) => ({ objectId: o.id, states: o.states, transitions: (o.transitions || []) }));

  const invariants = ir.invariants.map((i, idx) => ({ id: `${ir.id}-AX${idx + 1}`, statement: i.statement, check: i.check || null, blocking: i.blocking !== false }));

  const events = ir.activities.filter((a) => a.recording === 'event_sourced').map((a) => ({
    eventType: `${a.object || ir.objects[0].id}.${a.verb}`,
    stream: a.object || ir.objects[0].id,
    payloadFields: [...new Set([...(a.consumes || []), ...(a.produces || [])])],
  }));

  const tasks = ir.activities.map((a) => ({
    taskId: `${ir.id}:${a.id}`, title: a.title || `${a.verb} ${a.object || ''}`.trim(),
    actor: a.actor, surface: a.surface || 'web', singleStep: a.singleStep !== false,
    fields: a.produces || [], api: a.api || null,
  }));

  const aiPrompts = ir.activities.filter((a) => a.gate === 'ai' || a.gate === 'both').map((a) => ({
    activityId: a.id, purpose: a.aiPurpose || 'suggest',
    promptSlot: `${ir.id}.${a.id}`, humanConfirmRequired: true,
  }));

  const registryAdditions = actions.map((a) => ({ object: a.action.split('.')[0], action: a.action.split('.').slice(1).join('.'), level: a.recording, source: `ir:${ir.id}`, gate: a.gate }));
  return {
    irId: ir.id, irVersion: IR_VERSION, name: ir.name, hash: sha(ir), registryAdditions,
    objects, relations, actions, stateMachines, invariants, events, tasks, aiPrompts,
    summary: { objects: objects.length, relations: relations.length, actions: actions.length, events: events.length, tasks: tasks.length, aiPrompts: aiPrompts.length, invariants: invariants.length },
  };
}

/** 从 IR + 实时数据生成待办（一步任务卡）：处于某状态、且有下一状态的记录。 */
const TERMINAL_TARGETS = new Set(['archived', 'closed', 'cancelled', 'canceled', 'deleted', 'rejected', 'retired', 'obsolete', 'merged', 'failed']);

export function pendingTransitions(db, { processes = [], catalog = loadCatalog(), limit = 40, includeTerminal = false, allowedDomains = null, cursor = null } = {}) {
  const out = [];
  for (const p of processes) {
    for (const o of p.objects || []) {
      const m = catalog.find((c) => c.id === (o.objectId || o.id));
      if (allowedDomains && m && !allowedDomains.includes(m.domain)) continue;
      if (!m || m.states.length < 2) continue;
      const table = `m_${m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      const from = m.states[0];
      // 目标状态过滤：纯管理终态（归档/关闭/取消/驳回）默认不作为"一步任务"
      const to = m.states.slice(1).find((s) => includeTerminal || !TERMINAL_TARGETS.has(s)) || m.states[1];
      if (!includeTerminal && TERMINAL_TARGETS.has(to)) continue;
      let rows = [];
      try { rows = db.prepare(`SELECT * FROM "${table}" WHERE status=? LIMIT ?`).all(from, limit); } catch { continue; }
      for (const r of rows) {
        const key = r.id || r.employee_id || Object.values(r)[0];
        if (cursor && `${m.id}:${key}` <= cursor) continue;
        const ageDays = r.updated_at ? +((Date.now() - Date.parse(r.updated_at)) / 86400000).toFixed(1) : null;
        out.push({ id: `${m.id}:${key}`, module: m.id, key, title: `${m.name}：${from} → ${to}`, why: `当前处于「${from}」，下一步可推进到「${to}」`, ageDays, overdue: ageDays != null && ageDays > 2, from, to, recording: p.registryAdditions?.find((a) => a.object === m.id && a.action === 'transition')?.level || 'state_snapshot' });
      }
    }
  }
  return out;
}

/** 与现有系统的差异：哪些动作已有登记、哪些对象缺失、哪些事件还没落实。 */
export function diffAgainst(compiled, { registryRows = [], catalog = loadCatalog(), realized = [] } = {}) {
  const modIds = new Set(catalog.map((m) => m.id));
  const reg = new Set(registryRows.map((r) => `${r.object}.${r.action}`));
  const real = new Set(realized.map((r) => `${r.object}.${r.action}`));
  return {
    objectsMissing: compiled.objects.filter((o) => !modIds.has(o.objectId)).map((o) => `${o.declaredId}${o.binding ? '' : '(无目录表)'}`),
    actionsUnregistered: compiled.actions.filter((a) => !reg.has(a.action)).map((a) => a.action),
    actionsRegisteredButNotRealized: compiled.actions.filter((a) => reg.has(a.action) && !real.has(a.action)).map((a) => a.action),
    actionsRealized: compiled.actions.filter((a) => real.has(a.action)).map((a) => a.action),
  };
}
