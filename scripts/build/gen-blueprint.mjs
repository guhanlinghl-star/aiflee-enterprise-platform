// build/gen-blueprint —— 由目录 + 本体 + 登记表生成"每模块 8 部件"架构蓝图，并校验缺件。
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../../web/lib/platform/catalog.mjs';
import { loadDictionary } from '../../web/lib/ontology/dictionary.mjs';
import { coverageReport } from '../../web/lib/ontology/registry.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const catalog = loadCatalog();
const dict = loadDictionary();
const reg = coverageReport();
const dictByObject = new Map(dict.objects.map((o) => [o.objectId, o]));
const levelOf = (m, act) => reg.rows.find((r) => r.object === m.id && r.action === act)?.level || null;

export const PARTS = ['capability', 'agent', 'events', 'contract', 'guard', 'invariant', 'ux', 'dataScope'];

const modules = catalog.map((m) => {
  const o = dictByObject.get(m.id);
  const levels = ['create', 'transition', 'delete'].map((a) => levelOf(m, a)).filter(Boolean);
  return {
    id: m.id, name: m.name, domain: m.domain, states: m.states.length,
    parts: {
      capability: true,
      agent: m.domain === 'finance' || m.domain === 'hr' ? (m.id === 'GL-02' ? 'L1 建议分录' : 'L1 建议') : 'L1 建议',
      events: levels.includes('event_sourced') ? 'event_sourced' : 'state_snapshot',
      contract: !!o && (o.fields || []).length > 0,
      guard: reg.rows.some((r) => r.object === m.id) ? '登记' : null,
      invariant: m.id === 'GL-02' || m.id === 'SC-05' || m.id === 'AP-03' ? '有' : '口径待定义',
      ux: ['finance', 'supply', 'hr'].includes(m.domain) ? 'web+mobile' : 'web',
      dataScope: m.domain === 'finance' ? 'legal_entity+book' : 'org',
    },
    fields: (o?.fields || []).length,
  };
});

const missing = modules.filter((m) => !m.parts.contract || !m.parts.guard || !(m.states >= 2) || m.parts.invariant === '口径待定义');
const byDomain = {};
for (const m of modules) {
  byDomain[m.domain] = byDomain[m.domain] || { modules: 0, full: 0 };
  byDomain[m.domain].modules++;
  if (missing.indexOf(m) === -1) byDomain[m.domain].full++;
}
const out = {
  version: '1.0.0',
  generatedAt: new Date().toISOString(),
  layers: [
    { level: 'L6', name: '交互', holds: '收集意图/预览影响/展示证据/发起确认', may: ['L5 API'], mustNot: ['直连模型', '领域写 API', '直连数据库'] },
    { level: 'L5', name: '执行编排', holds: '意图→IR→校验→执行；工作流/Agent/重试/补偿', may: ['L4 公开契约', 'L3 治理接口'], mustNot: ['直写领域库', '把模型输出当授权'] },
    { level: 'L4', name: '领域能力', holds: '业务命令/不变量/领域状态/事件', may: ['L3', 'L2 端口'], mustNot: ['跨域私库', '循环同步调用', '依赖 L5/L6'] },
    { level: 'L3', name: '治理与控制', holds: '鉴权/分类脱敏/额度/二次确认/审计/门禁', may: ['L2 元数据', 'L1 基础设施'], mustNot: ['回调领域私有逻辑', '替代领域命令写状态'] },
    { level: 'L2', name: '数据与事件', holds: '对象定义/Schema 版本/事件链/血缘/存储端口', may: ['L1'], mustNot: ['内嵌领域审批', '反向依赖上层'] },
    { level: 'L1', name: '基础设施', holds: '运行时/存储/密钥/遥测/构建部署', may: ['受管基础设施'], mustNot: ['业务规则', '领域对象'] },
  ],
  writePath: 'L6 → L5 → L4 → L2；L4 写入前调 L3 校验；业务状态与 outbox 同事务；事件按幂等键去重',
  loop: {
    states: ['PLAN', 'BUILD', 'VERIFY', 'RELEASE', 'CLOSE', 'BLOCKED'],
    transitions: [
      { from: 'PLAN', to: 'BUILD', when: '负责人接受范围与风险等级' },
      { from: 'PLAN', to: 'BLOCKED', when: '缺 owner/契约/回滚方案' },
      { from: 'BUILD', to: 'VERIFY', when: '候选提交可构建' },
      { from: 'VERIFY', to: 'RELEASE', when: '回归通过且门禁可判定项通过' },
      { from: 'VERIFY', to: 'BUILD', when: '失败证据绑定；重试预算内' },
      { from: 'RELEASE', to: 'CLOSE', when: '放量前门禁 7/7 且观察窗达标' },
      { from: 'CLOSE', to: 'PLAN', when: '还有下一批' },
      { from: 'CLOSE', to: 'DONE', when: '本批验收关闭且证据归档' },
    ],
    neverAuto: ['自批/自授权/绕门禁', '付款/最终过账/调薪/解雇/删生产数据/不可逆迁移/对外发敏感信息', '对未知结果盲重试（先按幂等键查实际状态）'],
  },
  pillars: [
    { id: 'P1', name: '意图驱动执行', mechanism: '人给目标，Agent 拆解并回执', proof: '每个动作有 task 与 owner' },
    { id: 'P2', name: 'Agent 编排', mechanism: '编排 Agent 派工、汇总', proof: '派工有预算与权限边界' },
    { id: 'P3', name: '证据与闸门', mechanism: 'AI 只建议，生效需人签', proof: '无确认 403；内容变 409' },
    { id: 'P4', name: '数据治理', mechanism: '分类→脱敏→额度→留痕', proof: '敏感不落原文；k≥5 抑制' },
    { id: 'P5', name: '自治与熔断', mechanism: 'L0-L4 自治 + 熔断/额度', proof: '一键停写 423' },
  ],
  templates: {
    parts: PARTS,
    instance: { id: 'GL-02', capability: '过账', agent: 'L1 建议分录', events: 'event_sourced', contract: '612 字段字典', guard: 'IR 守卫', invariant: '借贷平衡', ux: 'web+mobile', dataScope: 'legal_entity+book' },
  },
  modules, summary: { modules: modules.length, full: modules.length - missing.length, missing: missing.length, byDomain },
};
writeFileSync(resolve(ROOT, 'web/data/architecture/blueprint.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ modules: out.summary.modules, full: out.summary.full, missing: out.summary.missing, byDomain }, null, 1));
