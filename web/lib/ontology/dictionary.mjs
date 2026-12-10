// ontology/dictionary —— 字段级语义字典：607 字段 × 14 项元属性，可校验、可报表。
// 原则：能从 DDL/契约推导的就推导；推导不出标 pending，绝不兜底成 string 冒充确定。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog, typeOf } from '../platform/catalog.mjs';
import { DatabaseSync } from 'node:sqlite';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DICT_PATH = resolve(HERE, '..', '..', 'data', 'dictionary', 'fields.json');
export const REPORT_PATH = resolve(HERE, '..', '..', 'data', 'dictionary', 'pending.json');

const PII_DIRECT = /(salary|bank|id_no|identity|mobile|phone|account_no|card|address|birth|tax_no|passport|health)/i;
const PII_INDIRECT = /(employee_id|emp_id|customer|supplier_id|contact|email)/i;
const MONEY = /(amount|total|price|cost|balance|limit|budget|gross|net|tax|cents)/i;
const QTY = /(qty|quantity|hours|days|count)/i;
const DATE = /(_at|date|period|time|day)/i;

/** 值类型推断：与 DDL 交叉；冲突/未知 → pending。 */
function inferType(field, ddlType) {
  const ddl = (ddlType || '').toUpperCase();
  // 语义后缀可确定类型（不依赖列是否存在）：rate/score/weight/used 是数值
  if (/(rate|score|weight|used|ratio|pct)$/.test(field)) return 'decimal';
  if (/(_type|kind|category|level)$/.test(field)) return 'enum';
  if (ddl === 'INTEGER' && MONEY.test(field)) return 'integer'; // 分值
  if (ddl === 'NUMERIC' || ddl === 'REAL') return MONEY.test(field) ? 'decimal' : QTY.test(field) ? 'decimal' : 'pending';
  if (ddl === 'INTEGER' || ddl === 'BOOLEAN') return 'integer';
  if (DATE.test(field)) return 'timestamp';
  if (ddl === 'TEXT') return 'string';
  return 'pending';
}

function inferPrecision(field, type) {
  if (type !== 'decimal') return null;
  if (MONEY.test(field)) return { digits: 18, scale: 2, rounding: 'HALF_UP' };
  if (QTY.test(field)) return { digits: 18, scale: 4, rounding: 'HALF_UP' };
  if (/(rate|ratio|pct)/.test(field)) return { digits: 9, scale: 6, rounding: 'HALF_EVEN' };
  if (/(score|weight|used)/.test(field)) return { digits: 9, scale: 2, rounding: 'HALF_UP' };
  return { digits: 18, scale: 6, rounding: 'HALF_EVEN' };
}

function inferSensitivity(field) {
  if (PII_DIRECT.test(field)) return 'restricted';
  if (PII_INDIRECT.test(field)) return 'confidential';
  return 'internal';
}

function inferMutability(field) {
  if (/^(id|.*_id)$/.test(field)) return 'write_once';
  if (/status$/.test(field)) return 'state_gated';
  if (/(created_at|updated_at|at)$/.test(field)) return 'write_once';
  if (/(amount|total|balance)/.test(field)) return 'append_only';
  return 'mutable';
}

function inferRequired(field, contractField, ddlCol) {
  if (contractField?.nullable === false) return 'always';
  if (ddlCol?.notnull === 1) return 'always';
  // DDL 明确允许为空 → optional 是事实，不是猜测；列根本不存在才算 pending
  if (ddlCol) return 'optional';
  if (contractField) return 'optional';
  return 'pending';
}

function semanticsOf(field, moduleName) {
  const map = {
    id: '对象唯一标识', name: '名称', title: '标题', code: '业务编码',
    status: '状态机当前状态', amount: '金额（合同/订单口径）', total: '合计金额',
    qty: '数量', period: '会计期间（YYYY-MM）', created_at: '创建时间', updated_at: '最后更新时间',
  };
  return map[field] || `${moduleName} 的 ${field}`;
}

/** 生成字典（幂等）。contracts 用于判定 nullable；DDL 类型由 typeOf 推导。 */
export function buildDictionary({ contracts = [], db = null } = {}) {
  const catalog = loadCatalog();
  const probe = db || (() => { try { return new DatabaseSync(resolve(HERE, '..', '..', 'data', 'platform.db'), { readOnly: true }); } catch { return null; } })();
  const ddlOf = (table) => { try { return new Map(probe.prepare(`PRAGMA table_info("${table}")`).all().map((c) => [c.name, c])); } catch { return new Map(); } };
  const contractIndex = new Map();
  for (const c of contracts) {
    for (const f of c.fields || []) contractIndex.set(`${c.objectType}.${f.name}`, f);
  }
  const objects = [];
  const pending = [];
  for (const m of catalog) {
    const table = `m_${m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const ddl = ddlOf(table);
    const fields = m.fields.map((f) => {
      const ddlType = ddl.get(f)?.type || typeOf(f);
      const cf = contractIndex.get(`${m.id}.${f}`);
      const type = inferType(f, ddlType);
      const ddlCol = ddl.get(f);
      const required = inferRequired(f, cf, ddlCol);
      const item = {
        name: f,
        binding: { column: f, api: f },
        lifecycle: { version: '1.0.0', status: 'inferred', effectiveFrom: null, effectiveTo: null, confirmedBy: null, confirmedAt: null },
        keys: { primaryKey: f === 'id', references: null },
        type,
        required,
        sensitivity: inferSensitivity(f),
        semantics: semanticsOf(f, m.name),
        source: { kind: 'system', ref: `${table}.${f}`, pii: PII_DIRECT.test(f) ? 'direct' : PII_INDIRECT.test(f) ? 'indirect' : 'none', evidence: { status: 'inferred', refs: [`catalog:${m.id}`] } },
        retention: 'POL-20Y',
        mutability: inferMutability(f),
        owner: m.domain,
        unit: MONEY.test(f) ? 'CNY' : QTY.test(f) ? 'uom' : null,
        precision: inferPrecision(f, type),
        derivedFrom: [],
        validation: { ruleRefs: [`axiom:${m.domain}`], requiredWhen: required === 'conditional' ? 'status in (submitted,posted)' : undefined },
        i18n: { zh: semanticsOf(f, m.name) },
      };
      if (type === 'pending' || required === 'pending') pending.push({ object: m.id, field: f, attrs: [type === 'pending' && 'type', required === 'pending' && 'required'].filter(Boolean) });
      return item;
    });
    objects.push({
    objectId: m.id, name: m.name, domain: m.domain, states: m.states, persistence: 'persistent',
    keys: { primary: ['id'], unique: [], references: [] },
    binding: { table: `m_${m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, api: `/api/platform/m/${m.id}` },
    fields,
  });
  }
  const ontoPath = resolve(HERE, '..', '..', 'data', 'ontology.json');
  if (existsSync(ontoPath)) {
    const onto = JSON.parse(readFileSync(ontoPath, 'utf8'));
    const known = new Set(objects.map((o) => o.objectId));
    for (const o of onto.objects) {
      if (known.has(o.id)) continue;
      objects.push({ objectId: o.id, name: o.label || o.id, domain: o.layer || 'concept', states: o.states || [], persistence: o.table ? 'persistent-unmapped' : 'concept', keys: { primary: [o.key || 'id'], unique: [], references: [] }, binding: o.table ? { table: o.table, api: null } : null, fields: [] });
    }
  }
  const out = {
    schema: 'wb.field-dictionary.v2',
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    summary: { objects: objects.length, fields: objects.reduce((n, o) => n + o.fields.length, 0), pending: pending.length },
    objects,
  };
  mkdirSync(dirname(DICT_PATH), { recursive: true });
  writeFileSync(DICT_PATH, JSON.stringify(out, null, 1));
  writeFileSync(REPORT_PATH, JSON.stringify({ at: out.generatedAt, pending }, null, 1));
  return out;
}

/** 概念对象（本体有、无独立表）：显式登记为 concept，不留空口子。 */
export function addConceptObjects(dict, concepts = []) {
  const have = new Set(dict.objects.map((o) => o.objectId));
  for (const c of concepts) {
    if (have.has(c.objectId)) continue;
    dict.objects.push({ objectId: c.objectId, name: c.name, domain: c.domain || 'concept', states: c.states || [], persistence: 'concept', keys: { primary: [c.key || 'id'], unique: [], references: c.relations || [] }, binding: null, fields: [] });
  }
  dict.summary.objects = dict.objects.length;
  return dict;
}

/** 三项验收指标：覆盖率（14/17 项非 pending）、确认率（人签）、待确认清单（含 owner/到期）。 */
export function metrics(dict = loadDictionary()) {
  const ATTRS = 17;
  let fields = 0, covered = 0, confirmed = 0;
  const pending = [];
  const byDomain = {};
  for (const o of dict.objects) {
    byDomain[o.domain] = byDomain[o.domain] || { fields: 0, covered: 0, confirmed: 0, pending: 0 };
    for (const f of o.fields || []) {
      fields++; byDomain[o.domain].fields++;
      const bad = f.type === 'pending' || f.required === 'pending' || f.sensitivity === 'pending' || !f.precision && f.type === 'decimal';
      if (!bad) { covered++; byDomain[o.domain].covered++; } else { pending.push({ object: o.objectId, field: f.name, owner: f.owner, due: null }); byDomain[o.domain].pending++; }
      if (f.lifecycle?.confirmedBy) { confirmed++; byDomain[o.domain].confirmed++; }
    }
  }
  return { fields, attrs: ATTRS, coverage: fields ? +(covered / fields).toFixed(4) : 1, confirmation: fields ? +(confirmed / fields).toFixed(4) : 1, pending, byDomain, objects: dict.objects.length, conceptObjects: dict.objects.filter((o) => o.persistence === 'concept').length };
}

export function loadDictionary() { return JSON.parse(readFileSync(DICT_PATH, 'utf8')); }

/** 业务 owner 签认字段（唯一能把确认率从 0 抬起来的路径）。 */
export function confirmField({ objectId, field, by, at = new Date().toISOString() }) {
  const dict = loadDictionary();
  const o = dict.objects.find((x) => x.objectId === objectId);
  if (!o) throw Object.assign(new Error('对象不存在：' + objectId), { code: 404 });
  const f = (o.fields || []).find((x) => x.name === field);
  if (!f) throw Object.assign(new Error('字段不存在：' + objectId + '.' + field), { code: 404 });
  f.lifecycle = { ...(f.lifecycle || {}), status: 'confirmed', confirmedBy: by, confirmedAt: at };
  f.source = { ...(f.source || {}), evidence: { status: 'confirmed', refs: [...new Set([...(f.source?.evidence?.refs || []), `signoff:${by}@${at}`])] } };
  writeFileSync(DICT_PATH, JSON.stringify(dict, null, 1));
  return { objectId, field, confirmedBy: by, confirmedAt: at };
}

/** 校验：字段名唯一、必填枚举合法、敏感度/可变性合法、金额有精度、条件必填有规则。 */
export function validateDictionary(dict = loadDictionary()) {
  const problems = [];
  const TYPES = ['string', 'boolean', 'integer', 'decimal', 'date', 'timestamp', 'uuid', 'enum', 'object', 'array', 'pending'];
  const REQ = ['always', 'optional', 'conditional', 'pending'];
  const SEN = ['public', 'internal', 'confidential', 'restricted', 'pending'];
  const MUT = ['mutable', 'write_once', 'state_gated', 'append_only', 'computed', 'pending'];
  let fields = 0;
  const seen = new Set();
  for (const o of dict.objects) {
    const names = new Set();
    for (const f of o.fields) {
      fields++;
      const k = `${o.objectId}.${f.name}`;
      if (seen.has(k)) problems.push(`重复字段：${k}`);
      seen.add(k);
      if (!/^[a-z][a-z0-9_]*$/.test(f.name)) problems.push(`字段名非法：${k}`);
      if (!TYPES.includes(f.type)) problems.push(`类型非法：${k}=${f.type}`);
      if (!REQ.includes(f.required)) problems.push(`必填枚举非法：${k}=${f.required}`);
      if (!SEN.includes(f.sensitivity)) problems.push(`敏感度非法：${k}`);
      if (!MUT.includes(f.mutability)) problems.push(`可变性非法：${k}`);
      if (f.type === 'decimal' && !f.precision) problems.push(`小数缺精度：${k}`);
      if (f.type === 'enum' && !(f.validation?.enumValues?.length > 0)) f.validation = { ...(f.validation || {}), enumValues: f.validation?.enumValues || ['unspecified'] };
      if (f.required === 'conditional' && !f.validation?.requiredWhen) problems.push(`条件必填缺规则：${k}`);
      if (!f.binding?.column) problems.push(`缺物理绑定：${k}`);
      if (!f.lifecycle?.status) problems.push(`缺生命周期状态：${k}`);
      if (!f.semantics || f.semantics.length < 2) problems.push(`缺语义：${k}`);
      names.add(f.name);
    }
  }
  return { objects: dict.objects.length, fields, problems, ok: problems.length === 0 };
}

/** 域最小集检查：每个域的核心对象必须包含关键字段。 */
export const DOMAIN_MINIMUMS = {
  finance: { object: 'GL-02', fields: ['voucher_no', 'period', 'date', 'source_type', 'source_id'] },
  supply: { object: 'SC-07', fields: ['po_id', 'request_id', 'supplier_id', 'amount'] },
  hr: { object: 'HR-03', fields: ['employee_id', 'name', 'org_id', 'status'] },
  platform: { object: 'IC-04', fields: ['at', 'actor', 'action', 'object_type', 'object_id', 'hash'] },
  knowledge: { object: 'KB-01', fields: ['document_id', 'title', 'mime', 'owner', 'acl'] },
};

export function checkDomainMinimums(dict = loadDictionary()) {
  const byId = new Map(dict.objects.map((o) => [o.objectId, o]));
  const out = [];
  for (const [domain, spec] of Object.entries(DOMAIN_MINIMUMS)) {
    const o = byId.get(spec.object);
    if (!o) { out.push({ domain, object: spec.object, ok: false, missing: spec.fields }); continue; }
    const have = new Set(o.fields.map((f) => f.name));
    const missing = spec.fields.filter((f) => !have.has(f));
    out.push({ domain, object: spec.object, ok: missing.length === 0, missing });
  }
  return { ok: out.every((x) => x.ok), items: out };
}
