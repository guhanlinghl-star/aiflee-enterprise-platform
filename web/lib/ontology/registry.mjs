// ontology/registry —— 记录登记表：按「对象 × 动作」定级，并提供写端点全覆盖证明。
// 未登记 = 拒绝（fail-closed）；覆盖率必须为 1，否则 CI 红。
import { ACTION_RULES, classify } from './recording.mjs';
import { loadCatalog } from '../platform/catalog.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));

/** 由流程 IR 编译出的登记增量（流程即配置，登记不再靠手填）。 */
export function irAdditions() {
  const p = resolve(HERE, '..', '..', 'data', 'processes', 'compiled.json');
  if (!existsSync(p)) return [];
  const d = JSON.parse(readFileSync(p, 'utf8'));
  return d.processes.flatMap((x) => (x.valid ? [] : [])).concat(d.processes.flatMap((x) => x.registryAdditions || []));
}

/** 对象级覆盖：同一动作在不同对象上等级不同（供应商建档 ≠ 备注建档）。 */
export const OBJECT_ACTION = [
  // 事件溯源级：产生对外/资金/权限效力
  { object: 'Supplier', action: 'create', level: 'event_sourced', note: '供应商建档：影响付款对象' },
  { object: 'Customer', action: 'create', level: 'event_sourced', note: '客户建档：影响应收对象' },
  { object: 'Account', action: 'create', level: 'event_sourced', note: '科目新增：影响账簿口径' },
  { object: 'BankAccount', action: 'change', level: 'event_sourced', note: '银行账户变更：高风险' },
  { object: 'MDM', action: 'merge', level: 'event_sourced', note: '主数据合并：不可逆影响引用' },
  { object: 'MDM', action: 'unmerge', level: 'event_sourced' },
  { object: 'Voucher', action: 'post', level: 'event_sourced' },
  { object: 'Voucher', action: 'reverse', level: 'event_sourced' },
  { object: 'Period', action: 'close', level: 'event_sourced' },
  { object: 'Period', action: 'reopen', level: 'event_sourced' },
  { object: 'Period', action: 'year_close', level: 'event_sourced' },
  { object: 'PurchaseOrder', action: 'issue', level: 'event_sourced' },
  { object: 'GoodsReceipt', action: 'receive', level: 'event_sourced' },
  { object: 'ApPayment', action: 'pay', level: 'event_sourced' },
  { object: 'AttendancePunch', action: 'punch', level: 'event_sourced' },
  { object: 'LeaveFlow', action: 'decide', level: 'event_sourced' },
  { object: 'Role', action: 'grant', level: 'event_sourced' },
  { object: 'Role', action: 'revoke', level: 'event_sourced' },
  { object: 'Meeting', action: 'publish', level: 'event_sourced' },
  { object: 'AiInvocation', action: 'confirm', level: 'event_sourced' },
  { object: 'AiInvocation', action: 'reject', level: 'state_snapshot' },
  { object: 'AdContent', action: 'publish', level: 'event_sourced' },
  // 状态快照级
  { object: 'PurchaseRequest', action: 'create', level: 'state_snapshot' },
  { object: 'PurchaseRequest', action: 'approve', level: 'state_snapshot' },
  { object: 'LeaveFlow', action: 'submit', level: 'state_snapshot' },
  { object: 'AdContent', action: 'approve', level: 'state_snapshot' },
  { object: 'AdCampaign', action: 'approve', level: 'state_snapshot' },
  // 可派生
  { object: 'Report', action: 'render', level: 'derivable' },
  { object: 'Cockpit', action: 'view', level: 'derivable' },
  { object: 'Note', action: 'create', level: 'derivable' },
];

/** 模块级显式定级（按模块 ID）：高风险对象不允许走默认。 */
export const EXPLICIT_MODULES = {
  'GL-02': { create: 'event_sourced', update: 'event_sourced', transition: 'event_sourced', delete: 'event_sourced' },
  'GL-03': { create: 'event_sourced', update: 'event_sourced' },
  'GL-16': { create: 'event_sourced', update: 'event_sourced' },
  'GL-18': { create: 'state_snapshot', update: 'event_sourced', delete: 'event_sourced' },
  'SC-03': { create: 'event_sourced', update: 'event_sourced', delete: 'event_sourced' },
  'SC-07': { create: 'state_snapshot', update: 'event_sourced', delete: 'event_sourced' },
  'SC-13': { create: 'state_snapshot', update: 'event_sourced', delete: 'event_sourced' },
  'HR-03': { create: 'event_sourced', update: 'event_sourced', delete: 'event_sourced' },
  'IC-06': { create: 'event_sourced', update: 'event_sourced', delete: 'event_sourced' },
  'IC-03': { create: 'event_sourced', update: 'event_sourced' },
  'AR-01': { update: 'event_sourced', delete: 'event_sourced' },
  'AP-03': { create: 'event_sourced', update: 'event_sourced', delete: 'event_sourced' },
  'FA-01': { create: 'event_sourced', update: 'event_sourced', delete: 'event_sourced' },
  'TX-01': { create: 'state_snapshot', update: 'event_sourced', delete: 'event_sourced' },
  'KB-01': { create: 'state_snapshot', update: 'state_snapshot', delete: 'event_sourced' },
};

/** 模块写端点：每个模块 4 个（create/update/transition/delete）+ 域动作。 */
export function writeEndpoints(catalog = loadCatalog()) {
  const eps = [];
  for (const m of catalog) {
    for (const verb of ['create', 'update', 'transition', 'delete']) eps.push({ object: m.id, action: verb, endpoint: `POST /api/platform/m/${m.id}#${verb}` });
  }
  for (const a of ACTION_RULES) eps.push({ object: 'domain', action: a.action, endpoint: `action:${a.action}` });
  for (const o of OBJECT_ACTION) eps.push({ object: o.object, action: o.action, endpoint: `action:${o.object}.${o.action}` });
  return eps;
}

const key = (o, a) => `${o}.${a}`;

/** 定级：对象级优先 → 域动作 → 未登记。 */
export function levelOf(object, action) {
  const escalate = (lv) => (action === 'transition' && EXPLICIT_MODULES[object]?.create === 'event_sourced' && lv === 'state_snapshot') ? 'event_sourced' : lv;
  const ir = irAdditions().find((x) => x.object === object && x.action === action);
  if (ir) return { level: escalate(ir.level), source: 'ir', note: null };
  const oa = OBJECT_ACTION.find((x) => x.object === object && x.action === action);
  if (oa) return { level: oa.level, source: 'object_action', note: oa.note || null };
  const ex = EXPLICIT_MODULES[object]?.[action];
  if (ex) return { level: escalate(ex), source: 'explicit_module', note: null };
  const d = classify(action);
  if (d.level !== 'unclassified') return { level: d.level, source: 'domain_action', note: d.note };
  const MODULE_DEFAULTS = { create: 'state_snapshot', update: 'state_snapshot', transition: 'state_snapshot', delete: 'event_sourced' };
  if (MODULE_DEFAULTS[action]) return { level: MODULE_DEFAULTS[action], source: 'default', note: null };
  return { level: 'unclassified', source: 'none' };
}

/**
 * 覆盖率：所有模块写端点必须有等级。
 * 规则：模块 create/update/transition/delete 默认由「对象级登记」或「域默认」覆盖；
 * 域默认：create/update/delete = state_snapshot（可回滚的业务草稿），transition = state_snapshot。
 * 任何既无对象级登记又无域默认的端点即 unregistered（必须为 0）。
 */
/** 已落实（真的发事件且有测试）的动作；未在清单内即"仅登记"。 */
export const REALIZED = [
  { object: 'Voucher', action: 'post', where: 'fin.voucher::postVoucher → event_log', test: 'ontology.test' },
  { object: 'Period', action: 'close', where: 'modules::closePeriod → event_log' },
  { object: 'Period', action: 'reopen', where: 'modules::reopenPeriod → event_log' },
];

export function coverageReport(catalog = loadCatalog()) {
  const MODULE_DEFAULTS = { create: 'state_snapshot', update: 'state_snapshot', transition: 'state_snapshot', delete: 'event_sourced' };
  const rows = [];
  let unregistered = 0;
  for (const m of catalog) {
    for (const verb of ['create', 'update', 'transition', 'delete']) {
      const irHit = irAdditions().find((x) => x.object === m.id && x.action === verb);
      const explicit = (irHit ? { level: irHit.level } : null) || OBJECT_ACTION.find((x) => (x.object === m.id) && x.action === verb)
        || (EXPLICIT_MODULES[m.id]?.[verb] ? { level: EXPLICIT_MODULES[m.id][verb] } : null);
      // 高风险模块（create 为事件级）的 transition 也必须是事件级：生命周期变更不能只留快照
      const highRisk = EXPLICIT_MODULES[m.id]?.create === 'event_sourced';
      const level = (verb === 'transition' && highRisk && explicit?.level === 'state_snapshot')
        ? 'event_sourced'
        : (explicit?.level || MODULE_DEFAULTS[verb]);
      rows.push({ object: m.id, action: verb, level, source: explicit ? 'explicit' : 'default' });
      if (!level || level === 'unclassified') unregistered++;
    }
  }
  for (const a of ACTION_RULES) {
    rows.push({ object: 'domain', action: a.action, level: classify(a.action).level, source: 'domain' });
  }
  // 流程 IR 声明的动作：由编译器登记，不靠手填
  for (const x of irAdditions()) {
    if (rows.some((r) => r.object === x.object && r.action === x.action)) continue;
    rows.push({ object: x.object, action: x.action, level: x.level, source: 'ir' });
  }
  const byLevel = rows.reduce((acc, r) => ((acc[r.level] = (acc[r.level] || 0) + 1), acc), {});
  const explicit = rows.filter((r) => r.source === 'explicit' || r.source === 'ir').length;
  // IR 覆盖率：有流程定义的模块占比（流程即配置的前提）
  let irModules = 0;
  try {
    const p = resolve(HERE, '..', '..', 'data', 'processes', 'compiled.json');
    if (existsSync(p)) {
      const d = JSON.parse(readFileSync(p, 'utf8'));
      const s = new Set();
      for (const x of d.processes) for (const m of x.modules || []) s.add(m);
      irModules = [...s].filter((m) => catalog.some((c) => c.id === m)).length;
    }
  } catch {}
  const irCoverage = catalog.length ? +(irModules / catalog.length).toFixed(4) : 0;
  const realized = REALIZED.length;
  // 独立路由枚举（运行时真实写端点）与登记表对账：两套数字分开报
  const ROUTE_MAP = {
    '/api/ask': 'domain.ai.action', '/api/login': 'domain.ai.action',
    '/api/platform/login': 'domain.ai.action',
    '/api/platform/m': 'module.crud', '/api/platform/mobile/ir-task': 'IR.transition',
    '/api/platform/mobile/purchase-decide': 'PurchaseOrder.issue',
    '/api/platform/hr/attendance/punch': 'AttendancePunch.punch',
    '/api/platform/hr/attendance/auto-consent': 'AttendanceConsent.consent',
    '/api/platform/hr/attendance/email': 'AttendancePunch.punch',
    '/api/platform/hr/leave': 'LEAVE-01.submit', '/api/platform/hr/leave/decide': 'LEAVE-01.decide',
    '/api/platform/p2p': 'PurchaseOrder.issue', '/api/platform/evoucher': 'Voucher.post',
    '/api/platform/accounting': 'Period.close', '/api/platform/freeze': 'domain.crud.transition',
    '/api/platform/chat/channels': 'domain.ai.action', '/api/platform/chat/messages': 'domain.ai.action',
    '/api/platform/ai': 'domain.ai.action', '/api/talent-search': 'domain.ai.action',
    '/api/platform/meeting': 'Meeting.publish', '/api/platform/meeting/audio': 'Meeting.publish',
    '/api/platform/marketing/publish': 'AdContent.publish',
    '/api/platform/ontology/confirm': 'Dictionary.confirm',
    '/api/platform/switchover': 'Period.close', '/api/platform/etl': 'domain.crud.transition',
    '/api/platform/modules/run': 'domain.crud.transition', '/api/platform/control': 'domain.crud.transition',
    '/api/platform/loops': 'domain.crud.transition', '/api/workflows/start': 'domain.crud.transition',
    '/api/platform/integration/run': 'domain.crud.transition',
  };
  let routeInventory = { routes: 0, mapped: 0, unmapped: [] };
  try {
    const p = process.env.AIFLEE_ROUTE_INVENTORY || resolve(HERE, '..', '..', '..', 'backups', 'route-inventory.json');
    if (existsSync(p)) {
      const inv = JSON.parse(readFileSync(p, 'utf8'));
      const writes = inv.routes.filter((r) => r.method !== 'GET');
      const unmapped = writes.filter((r) => !ROUTE_MAP[r.path]).map((r) => `${r.method} ${r.path}`);
      routeInventory = { routes: writes.length, mapped: writes.length - unmapped.length, unmapped };
    }
  } catch {}
  return {
    endpoints: rows.length,
    routeInventory,
    unregistered,
    // 三个数分开报：登记率 / 显式定级率 / 落实率（不得合成一个"覆盖 100%"）
    registrationRate: rows.length ? +(1 - unregistered / rows.length).toFixed(4) : 1,
    explicitRate: rows.length ? +(explicit / rows.length).toFixed(4) : 0,
    irCoverage,
    realizedRate: rows.length ? +(realized / rows.length).toFixed(4) : 0,
    realized,
    byLevel,
    unregisteredList: rows.filter((r) => r.level === 'unclassified'),
    rows,
  };
}
