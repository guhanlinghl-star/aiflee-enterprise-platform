// hr/digital_worker —— 数字员工（Agent）建模：定义、实例、任务、替代方案、AI 原生组织。
const now = () => new Date().toISOString();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS agent_definition (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, role_family TEXT NOT NULL, purpose TEXT,
    autonomy TEXT NOT NULL CHECK (autonomy IN ('L0','L1','L2','L3','L4')),
    tools TEXT, permissions TEXT, kpi TEXT, monthly_cost REAL, human_owner TEXT, guardrails TEXT)`,
  `CREATE TABLE IF NOT EXISTS agent_instance (
    id TEXT PRIMARY KEY, def_id TEXT NOT NULL, org_id TEXT, status TEXT, tasks_done INTEGER DEFAULT 0,
    quality REAL, started_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS agent_task (
    id TEXT PRIMARY KEY, agent_id TEXT, kind TEXT, status TEXT, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS replacement_plan (
    role_family TEXT PRIMARY KEY, headcount INTEGER, automation_pct REAL, horizon_months INTEGER,
    fte_released REAL, new_roles TEXT, risk_note TEXT)`,
];

/** 自主级别定义：L0 只建议 → L4 闭环自治（仍受审计与熔断）。 */
export const AUTONOMY = {
  L0: '只读建议，所有动作人工执行',
  L1: '可起草草稿，人工确认后生效',
  L2: '可在沙箱执行，生产动作需审批',
  L3: '可执行低风险生产动作，事后抽检',
  L4: '可在限额内闭环自治，实时留痕 + 熔断',
};

/** 岗位家族 → 可自动化比例（模拟样例，非承诺）。 */
export const REPLACEMENT = [
  { role_family: '数据录入与对账', headcount: 620, automation_pct: 0.85, horizon_months: 12, new_roles: '对账规则维护 40 / 异常复核 60', risk_note: '月末峰值仍需人工兜底' },
  { role_family: '基础客服', headcount: 1400, automation_pct: 0.70, horizon_months: 12, new_roles: '复杂工单专家 120 / 质检 40', risk_note: '投诉与舆情必须人接' },
  { role_family: '内容初稿与校对', headcount: 480, automation_pct: 0.60, horizon_months: 12, new_roles: '内容策划 80 / 品牌审校 30', risk_note: '品牌与法务口径需人定' },
  { role_family: '测试与回归', headcount: 760, automation_pct: 0.55, horizon_months: 18, new_roles: '测试架构 60 / 质量工程 50', risk_note: '探索性测试与线上验证仍需人' },
  { role_family: '报表与经营分析', headcount: 340, automation_pct: 0.65, horizon_months: 12, new_roles: '指标口径 owner 30 / 分析 40', risk_note: '口径争议必须人裁决' },
  { role_family: '招聘初筛与排期', headcount: 260, automation_pct: 0.50, horizon_months: 18, new_roles: '雇主品牌 20 / 面试官 40', risk_note: '录用决策不得由 AI 单独做' },
  { role_family: '合同初审', headcount: 150, automation_pct: 0.45, horizon_months: 24, new_roles: '合规专家 25 / 合同运营 15', risk_note: '诉讼与重大条款必须律师签字' },
  { role_family: '广告投放优化', headcount: 320, automation_pct: 0.60, horizon_months: 12, new_roles: '策略 40 / 创意 30', risk_note: '预算超阈值需人审批' },
  { role_family: '一线研发编码', headcount: 4200, automation_pct: 0.25, horizon_months: 24, new_roles: 'AI 工程 300 / 评审 200', risk_note: '架构与线上责任仍归人' },
  { role_family: '产品与设计', headcount: 900, automation_pct: 0.20, horizon_months: 24, new_roles: 'AI 产品 120', risk_note: '需求取舍与用户洞察需人' },
  { role_family: '销售与客户关系', headcount: 800, automation_pct: 0.15, horizon_months: 24, new_roles: '大客户 60', risk_note: '关系与信任不可替代' },
  { role_family: '管理与决策', headcount: 810, automation_pct: 0.10, horizon_months: 36, new_roles: 'AI 运营官 40 / Agent 治理 30', risk_note: '责任主体必须是人' },
];

/** 替代方案汇总：净人数变化 = 释放 FTE − 新增角色。 */
export function buildReplacementPlan(rows = REPLACEMENT) {
  const total = rows.reduce((n, r) => n + r.headcount, 0);
  const released = rows.reduce((n, r) => n + r.headcount * r.automation_pct, 0);
  const newRoles = rows.reduce((n, r) => n + (r.new_roles.match(/\d+/g)?.reduce((s, v) => s + Number(v), 0) || 0), 0);
  const byHorizon = rows.reduce((acc, r) => {
    const k = r.horizon_months <= 12 ? '12 个月内' : r.horizon_months <= 24 ? '12–24 个月' : '24–36 个月';
    acc[k] = (acc[k] || 0) + r.headcount * r.automation_pct;
    return acc;
  }, {});
  return {
    scope: total, releasedFte: +released.toFixed(0), newRoles, netChange: +(released - newRoles).toFixed(0),
    byHorizon: Object.fromEntries(Object.entries(byHorizon).map(([k, v]) => [k, +v.toFixed(0)])),
    rows: rows.map((r) => ({ ...r, releasedFte: +(r.headcount * r.automation_pct).toFixed(0) })),
  };
}

/** Agent 目录：按职能列出"数字员工"。 */
export const AGENT_CATALOG = [
  ['研发', '代码评审 Agent', 'L1', '评审缺陷/规范/安全', '静态分析、CI、依赖库'],
  ['研发', '测试生成 Agent', 'L2', '生成用例并在沙箱跑', '单测框架、沙箱 CI'],
  ['研发', '发布守夜 Agent', 'L2', '发布前检查 + 回滚建议', '部署平台、监控'],
  ['数据', '指标口径 Agent', 'L1', '解释指标与血缘', '指标平台、契约'],
  ['数据', '报表生成 Agent', 'L2', '按模板出日报/月报草稿', '数仓、模板'],
  ['数据', '质量巡检 Agent', 'L2', '发现空值/漂移并开单', '质量规则、工单'],
  ['财务', '对账 Agent', 'L2', '银行/子账对账差异定位', '对账引擎、银行流水'],
  ['财务', '凭证草稿 Agent', 'L1', '按规则出建议分录', '规则引擎、科目表'],
  ['财务', '税务合规 Agent', 'L1', '申报前检查与差异说明', '税务引擎'],
  ['法务', '合同初审 Agent', 'L1', '条款比对与风险标注', '合同库、条款库'],
  ['法务', '合规巡检 Agent', 'L2', '数据/隐私条款扫描', '策略库'],
  ['采购', '三单匹配 Agent', 'L2', 'PO/GR/发票匹配与差异', '采购、发票'],
  ['采购', '供应商背调 Agent', 'L1', '工商/风险信息汇总', '外部数据源'],
  ['运营', '工单分派 Agent', 'L3', '按 SLA 与技能分派', '工单、值班表'],
  ['运营', '容量预测 Agent', 'L2', '按历史预测资源需求', '监控、成本'],
  ['客服', '一线应答 Agent', 'L3', '知识库内自助解决', '知识库、工单'],
  ['客服', '质检 Agent', 'L2', '抽检对话与合规', '对话日志'],
  ['HR', '招聘初筛 Agent', 'L1', '简历匹配与排期建议', 'ATS'],
  ['HR', '考勤异常 Agent', 'L2', '异常识别与提醒', '考勤、假勤'],
  ['HR', '学习路径 Agent', 'L1', '按技能差距给课程', '技能画像、LMS'],
  ['HR', '离职风险 Agent', 'L1', '聚合信号给管理者', '绩效、司龄、敬业'],
  ['市场', '投放优化 Agent', 'L1', '出价与素材建议', '广告平台'],
  ['市场', '内容排期 Agent', 'L2', '生成排期并送审', '内容库、Postiz'],
  ['销售', '线索评分 Agent', 'L1', '按行为打分排序', 'CRM'],
  ['安全', '告警降噪 Agent', 'L3', '聚合告警并升级', 'SIEM'],
  ['安全', '权限复核 Agent', 'L1', '发现越权与闲置授权', '授权库'],
  ['质量', '缺陷归因 Agent', 'L1', '聚类缺陷与根因假设', '缺陷库'],
  ['治理', 'AI 用量治理 Agent', 'L2', '按额度告警与拦截', 'AI 网关'],
];

/** AI 原生组织形态：四层。 */
export const ORG_FORM = {
  layers: [
    { name: '意图层（人）', holds: '目标、取舍、责任、关系', count: '管理者 + 业务 owner', authority: '最终裁决与人际承诺' },
    { name: '编排层（Agent）', holds: '任务拆解、派工、状态汇总', count: '项目编排/资源编排 Agent', authority: '在预算与权限内派工' },
    { name: '执行层（Agent + 人）', holds: '具体动作：写、测、对账、应答', count: '数字员工 + 专家', authority: '按自治级别执行' },
    { name: '保障层（人 + Agent）', holds: '审计、合规、安全、质量', count: '审计官 + 守夜 Agent', authority: '可否决、可熔断' },
  ],
  rules: [
    '责任必须落在具名的人：AI 不承担法律与道德责任',
    '自治级别与金额/风险绑定：越高风险越低自治',
    '每个 Agent 有 owner、额度、熔断开关与 kill switch',
    'Agent 之间不直接授权：经人确认或策略引擎',
    '所有 Agent 动作进事件链与 AI 证据链',
  ],
};

export function seedAgents(db, { orgs = [] } = {}) {
  for (const d of DDL) db.exec(d);
  const defs = AGENT_CATALOG.map(([family, name, autonomy, purpose, tools], i) => {
    const id = `AG-${String(i + 1).padStart(3, '0')}`;
    db.prepare('INSERT OR REPLACE INTO agent_definition (id,name,role_family,purpose,autonomy,tools,permissions,kpi,monthly_cost,human_owner,guardrails) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, name, family, purpose, autonomy, tools, family === '财务' ? 'finance.read' : 'object.read', '准确率与处理量', 3000 + i * 250, 'E10002', '限额/熔断/人工确认点');
    return id;
  });
  let n = 0;
  for (const org of orgs) for (let k = 0; k < 2; k++) {
    const def = defs[(n + k) % defs.length];
    db.prepare('INSERT OR REPLACE INTO agent_instance (id,def_id,org_id,status,tasks_done,quality,started_at) VALUES (?,?,?,?,?,?,?)')
      .run(`AI-${org}-${k}`, def, org, 'active', (n * 37 + k * 11) % 500, +(0.8 + ((n + k) % 20) / 100).toFixed(2), '2025-01-01');
    n++;
  }
  const plan = buildReplacementPlan();
  for (const r of plan.rows) db.prepare('INSERT OR REPLACE INTO replacement_plan (role_family,headcount,automation_pct,horizon_months,fte_released,new_roles,risk_note) VALUES (?,?,?,?,?,?,?)')
    .run(r.role_family, r.headcount, r.automation_pct, r.horizon_months, r.releasedFte, r.new_roles, r.risk_note);
  return { definitions: defs.length, instances: n, plan };
}

export function orgSnapshot(db) {
  for (const d of DDL) db.exec(d);
  const one = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
  const all = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch { return []; } };
  return {
    definitions: all('SELECT * FROM agent_definition ORDER BY role_family, id'),
    instances: one('SELECT COUNT(*) c FROM agent_instance WHERE status=?', 'active').c,
    byFamily: all('SELECT role_family, COUNT(*) c FROM agent_definition GROUP BY role_family ORDER BY c DESC'),
    plan: all('SELECT * FROM replacement_plan ORDER BY fte_released DESC'),
    autonomy: AUTONOMY,
    form: ORG_FORM,
  };
}
