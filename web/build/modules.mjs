// modules —— 企业门户模块注册表：从 259 表数据仓生成各板块指标与示例明细。
// 只读源库；输出 web/data/modules.json，供 /api/modules 与 enterprise.html 使用。
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const DB = resolve(ROOT, 'output', 'sim_data', 'yunqi_hr.db');
const db = new DatabaseSync(DB);
const one = (sql, ...p) => db.prepare(sql).get(...p) || {};
const all = (sql, ...p) => db.prepare(sql).all(...p) || [];
const n = (v) => Number(v || 0);
const generatedAt = new Date().toISOString();

const hr = {
  total: n(one('SELECT COUNT(*) c FROM PPL01_dim_employee').c),
  active: n(one("SELECT COUNT(*) c FROM PPL01_dim_employee WHERE emp_status IN ('正式在职','试用期') AND (termination_date IS NULL OR termination_date = '')").c),
  orgs: n(one('SELECT COUNT(*) c FROM ORG02_dim_org_unit').c),
  positions: n(one('SELECT COUNT(*) c FROM ORG07_dim_position').c),
  skills: n(one('SELECT COUNT(*) c FROM POP18_dim_skill').c),
  employments: n(one('SELECT COUNT(*) c FROM PPL09_fact_employment').c),
};

const finance = {
  invoices: n(one('SELECT COUNT(*) c FROM FIN16_fact_invoice').c),
  arItems: n(one('SELECT COUNT(*) c FROM FIN17_fact_ar_item').c),
  apItems: n(one('SELECT COUNT(*) c FROM FIN20_fact_ap_item').c),
  budgets: n(one('SELECT COUNT(*) c FROM FIN25_fact_budget').c),
  arBalance: n(one('SELECT SUM(unpaid_amount) s FROM FIN17_fact_ar_item').s),
  overdue: n(one("SELECT COUNT(*) c FROM FIN17_fact_ar_item WHERE ar_status <> '已结清' AND overdue_days > 0").c),
  dso: n(one('SELECT AVG(dso_days) s FROM FIN18_snap_ar_aging').s),
};
const arBuckets = all(`SELECT aging_bucket, SUM(ar_balance) balance, COUNT(*) items, AVG(dso_days) dso
  FROM FIN18_snap_ar_aging GROUP BY aging_bucket
  ORDER BY CASE aging_bucket
    WHEN '未到期' THEN 0 WHEN '1-30天' THEN 1 WHEN '31-60天' THEN 2
    WHEN '61-90天' THEN 3 WHEN '91-180天' THEN 4 WHEN '181-365天' THEN 5
    WHEN '1年以上' THEN 6 ELSE 9 END`);
const invoiceRecent = all(`SELECT invoice_no, buyer_name, invoice_date, amount_incl_tax, invoice_status
  FROM FIN16_fact_invoice ORDER BY invoice_date DESC LIMIT 8`);

const sales = {
  leads: n(one('SELECT COUNT(*) c FROM BIZ05_fact_lead').c),
  opportunities: n(one('SELECT COUNT(*) c FROM BIZ07_fact_opportunity').c),
  orders: n(one('SELECT COUNT(*) c FROM BIZ13_fact_order').c),
  subscriptions: n(one('SELECT COUNT(*) c FROM BIZ15_fact_subscription').c),
  payments: n(one('SELECT COUNT(*) c FROM BIZ19_fact_payment').c),
  orderAmount: n(one('SELECT SUM(order_amount) s FROM BIZ13_fact_order').s),
  paidAmount: n(one('SELECT SUM(paid_amount) s FROM BIZ13_fact_order').s),
};

const supply = {
  suppliers: n(one('SELECT COUNT(*) c FROM FIN08_dim_supplier').c),
  purchaseOrders: 0,
  deliveries: 0,
  note: '源库有供应商主数据与订单，无完整采购/库存/物流表；本板块先设计，后接 WMS/SCM。',
};

const project = {
  projects: n(one('SELECT COUNT(*) c FROM PRJ01_dim_project').c),
  members: n(one('SELECT COUNT(*) c FROM PRJ08_fact_project_member').c),
  timesheets: n(one('SELECT COUNT(*) c FROM PRJ10_fact_timesheet').c),
  risks: n(one('SELECT COUNT(*) c FROM PRJ24_fact_project_risk').c),
  budget: n(one('SELECT SUM(budget_total_amount) s FROM PRJ01_dim_project').s),
};

const product = {
  features: n(one('SELECT COUNT(*) c FROM PDT04_dim_feature').c),
  requirements: n(one('SELECT COUNT(*) c FROM PDT14_fact_product_requirement').c),
  releases: n(one('SELECT COUNT(*) c FROM PDT16_fact_product_release').c),
  bugs: n(one('SELECT COUNT(*) c FROM PDT25_fact_bug').c),
  escaped: n(one('SELECT COUNT(*) c FROM PDT25_fact_bug WHERE is_escaped = 1').c),
};

const strategy = {
  objectives: n(one('SELECT COUNT(*) c FROM STR03_fact_strategy_objective').c),
  initiatives: n(one('SELECT COUNT(*) c FROM STR06_fact_strategy_initiative').c),
  okrObjectives: n(one('SELECT COUNT(*) c FROM OKR02_dim_okr_objective').c),
  okrKrs: n(one('SELECT COUNT(*) c FROM OKR03_dim_okr_key_result').c),
};

let objectDefs = [];
try {
  const objDir = resolve(ROOT, 'web/data/objects');
  objectDefs = readdirSync(objDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(resolve(objDir, f), 'utf8')));
} catch {}
const objectStats = {
  objects: objectDefs.length,
  fields: objectDefs.reduce((n, o) => n + (o.fields || []).length, 0),
  relations: objectDefs.reduce((n, o) => n + (o.relations || []).length, 0),
};
let datasetDefs = [];
try {
  const dsDir = resolve(ROOT, 'web/data/datasets');
  datasetDefs = readdirSync(dsDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(resolve(dsDir, f), 'utf8')));
} catch {}
const datasetStats = {
  datasets: datasetDefs.length,
  fields: datasetDefs.reduce((n, d) => n + (d.fields || []).length, 0),
  quality: datasetDefs.reduce((n, d) => n + (d.quality || []).length, 0),
};
const dsCount = (prefix) => datasetDefs.filter((d) => d.dataset.startsWith(prefix)).length;
const tierOf = (t) => datasetDefs.filter((d) => d.storage?.tier === t).length;

let assets = { assets: [] };
try { assets = JSON.parse(readFileSync(resolve(ROOT, 'web/data/assets.json'), 'utf8')); } catch {}

const modules = [
  {
    id: 'hr', name: 'AI 人力资源', en: 'People', group: 'standalone', route: '/', status: 'live',
    tagline: '人才画像、搜推、组织沙盘、报告与驾驶舱',
    design: { objects: ['PersonRef', 'Employment', 'Assignment', 'Position', 'OrgUnit', 'LeaveRequest', 'OnboardingCase'], actions: ['leave.propose / approve', 'onboarding.start', 'transfer.request'], kpis: ['招聘周期', '首年离职率', '人均产出'] },
    accent: '#0a84ff',
    metrics: [
      { label: '在职员工', value: hr.active, unit: '人' },
      { label: '组织节点', value: hr.orgs, unit: '个' },
      { label: '岗位', value: hr.positions, unit: '个' },
      { label: '技能', value: hr.skills, unit: '项' },
    ],
    tables: ['PPL01', 'PPL09', 'ORG02', 'ORG07', 'POP18', ' POP19'],
    detail: { kind: 'hr', note: '入口仍为现有 AI 人力资源工作台；后续接招聘/假勤/绩效工作台。' },
  },
  {
    id: 'finance', name: '财务', en: 'Finance', group: 'ops', route: '/module?m=finance', status: 'beta',
    tagline: '应收、发票、预算与关账异常',
    design: { objects: ['Invoice', 'ARItem', 'APItem', 'Payment', 'GLVoucher', 'Budget'], actions: ['invoice.check', 'ar.dispute', 'payment.propose', 'budget.adjust'], kpis: ['DSO', '关账天数', '预算执行率'] },
    accent: '#30d158',
    metrics: [
      { label: '发票', value: finance.invoices, unit: '张' },
      { label: '应收项', value: finance.arItems, unit: '条' },
      { label: '逾期', value: finance.overdue, unit: '条' },
      { label: '平均 DSO', value: Math.round(finance.dso), unit: '天' },
    ],
    tables: ['FIN16', 'FIN17', 'FIN18', 'FIN20', 'FIN25'],
    detail: {
      kind: 'finance',
      note: '示例明细来自 FIN16/FIN18；金额为源库模拟数据。',
      tablesView: [
        { title: '应收账龄', columns: ['账龄', '余额', '笔数', 'DSO'], rows: arBuckets.map((r) => [r.aging_bucket, r.balance, r.items, Math.round(r.dso || 0)]) },
        { title: '最近发票', columns: ['发票号', '买方', '日期', '含税金额', '状态'], rows: invoiceRecent.map((r) => [r.invoice_no, r.buyer_name, r.invoice_date, r.amount_incl_tax, r.invoice_status]) },
      ],
    },
  },
  {
    id: 'sales', name: '销售', en: 'Sales', group: 'ops', route: '/module?m=sales', status: 'beta',
    tagline: '线索、商机、订单、订阅与回款',
    design: { objects: ['Lead', 'Opportunity', 'Quote', 'Contract', 'Order', 'Subscription'], actions: ['lead.qualify', 'quote.approve', 'order.create', 'subscription.renew'], kpis: ['赢单率', 'NRR', '回款周期'] },
    accent: '#ff9f0a',
    metrics: [
      { label: '线索', value: sales.leads, unit: '条' },
      { label: '商机', value: sales.opportunities, unit: '个' },
      { label: '订单', value: sales.orders, unit: '单' },
      { label: '支付', value: sales.payments, unit: '笔' },
    ],
    tables: ['BIZ05', 'BIZ07', 'BIZ13', 'BIZ15', 'BIZ19'],
    detail: { kind: 'sales', note: '订单金额合计 ¥' + Math.round(sales.orderAmount).toLocaleString('zh-CN') + '，已付 ¥' + Math.round(sales.paidAmount).toLocaleString('zh-CN') + '；示例指标待接订单/回款工作台。' },
  },
  {
    id: 'supply', name: '供应链', en: 'Supply Chain', group: 'ops', route: '/module?m=supply', status: 'design',
    tagline: '供应商、采购、交付、库存与物流',
    design: { objects: ['Supplier', 'PurchaseOrder', 'Delivery', 'Inventory', 'Shipment', 'Return'], actions: ['po.approve', 'delivery.expedite', 'stock.transfer', 'goods.receive'], kpis: ['OTIF', '库存周转', '供应商准时率'] },
    accent: '#64d2ff',
    metrics: [
      { label: '供应商', value: supply.suppliers, unit: '家' },
      { label: '采购单', value: null, unit: '待建' },
      { label: '交付', value: null, unit: '待建' },
    ],
    tables: ['FIN08', 'BIZ13'],
    detail: { kind: 'supply', note: supply.note },
  },
  {
    id: 'contract', name: '合同', en: 'Contract', group: 'ops', route: '/module?m=contract', status: 'beta',
    tagline: '合同台账、履约、印章与归档',
    accent: '#ffd60a',
    metrics: [
      { label: '合同数据集', value: dsCount('legal.contract'), unit: '个' },
      { label: '字段', value: 6, unit: '个' },
      { label: 'SLA', value: 1440, unit: '分钟' },
    ],
    tables: ['legal.contract'],
    design: { objects: ['Contract', 'ContractVersion', 'Obligation', 'Seal'], actions: ['draft', 'approve', 'sign', 'archive'], kpis: ['履约率', '到期提醒', '用印合规'] },
    detail: { kind: 'contract', note: '先做合同台账/到期提醒；电子签接 DocuSeal。' },
  },
  {
    id: 'asset', name: '资产', en: 'Asset', group: 'ops', route: '/module?m=asset', status: 'beta',
    tagline: '固定资产、办公用品、IT 资产',
    accent: '#5e5ce6',
    metrics: [
      { label: '资产数据集', value: dsCount('asset.'), unit: '个' },
      { label: '字段', value: 5, unit: '个' },
      { label: 'SLA', value: 1440, unit: '分钟' },
    ],
    tables: ['asset.asset'],
    design: { objects: ['Asset', 'AssetAssignment', 'MaintenanceOrder'], actions: ['assign', 'return', 'maintain'], kpis: ['在库率', '维修周期', '盘点差异'] },
    detail: { kind: 'asset', note: '先做资产台账/领用；维修接工单。' },
  },
  {
    id: 'project', name: '项目', en: 'Delivery', group: 'ops', route: '/module?m=project', status: 'beta',
    tagline: '项目、里程碑、工时、成本与风险',
    design: { objects: ['Project', 'Milestone', 'ProjectMember', 'Timesheet', 'ProjectCost', 'Risk'], actions: ['project.create', 'timesheet.approve', 'change.request', 'acceptance.sign'], kpis: ['按时交付率', '利用率', '项目毛利'] },
    accent: '#bf5af2',
    metrics: [
      { label: '项目', value: project.projects, unit: '个' },
      { label: '成员', value: project.members, unit: '人次' },
      { label: '工时', value: project.timesheets, unit: '条' },
      { label: '风险', value: project.risks, unit: '条' },
    ],
    tables: ['PRJ01', 'PRJ08', 'PRJ10', 'PRJ24'],
    detail: { kind: 'project', note: '项目预算合计 ¥' + Math.round(project.budget).toLocaleString('zh-CN') + '；下一步接“立项→工时→验收→交接” Action。' },
  },
  {
    id: 'product', name: '产品', en: 'Product', group: 'product', route: '/module?m=product', status: 'beta',
    tagline: '需求、版本、灰度、缺陷与 SLO',
    design: { objects: ['Feature', 'Requirement', 'Release', 'Bug', 'Incident', 'SLO'], actions: ['requirement.review', 'release.publish', 'incident.review'], kpis: ['需求交付周期', '缺陷逃逸率', '可用性'] },
    accent: '#ff375f',
    metrics: [
      { label: '需求', value: product.requirements, unit: '条' },
      { label: '功能', value: product.features, unit: '个' },
      { label: '缺陷', value: product.bugs, unit: '个' },
      { label: '逃逸', value: product.escaped, unit: '个' },
    ],
    tables: ['PDT04', 'PDT14', 'PDT16', 'PDT25'],
    detail: { kind: 'product', note: '版本 ' + product.releases + ' 个；下一步接“需求评审→发布→事故复盘”。' },
  },
  {
    id: 'strategy', name: '战略', en: 'Strategy', group: 'product', route: '/module?m=strategy', status: 'beta',
    tagline: '战略目标、战役、经营会与 OKR',
    design: { objects: ['Objective', 'KeyResult', 'Initiative', 'OpsReview', 'ActionItem'], actions: ['objective.set', 'kr.checkin', 'ops.review', 'action.track'], kpis: ['KR 完成率', '承接率', '决议闭环率'] },
    accent: '#ffd60a',
    metrics: [
      { label: '战略目标', value: strategy.objectives, unit: '个' },
      { label: '举措', value: strategy.initiatives, unit: '个' },
      { label: 'OKR', value: strategy.okrObjectives, unit: '个' },
      { label: 'KR', value: strategy.okrKrs, unit: '条' },
    ],
    tables: ['STR03', 'STR06', 'OKR02', 'OKR03'],
    detail: { kind: 'strategy', note: '下一步接“目标对齐→check-in→经营会决议→行动项”。' },
  },
  {
    id: 'workflow', name: '流程与审批', en: 'Workflow', group: 'platform', route: '/workflow', status: 'beta',
    tagline: '自定义流程、审批、超时与审计',
    accent: '#0a84ff',
    metrics: [
      { label: '已发布流程', value: 2, unit: '个' },
      { label: '待审批', value: null, unit: '实时' },
      { label: '实例', value: null, unit: '实时' },
    ],
    tables: ['workflow.json', 'instances.json'],
    design: { objects: ['WorkflowDefinition', 'Instance', 'ApprovalTask', 'History'], actions: ['start', 'approve', 'reject', 'delegate'], kpis: ['审批时长', '一次通过率', '超时率'] },
    detail: { kind: 'workflow', note: '第一版支持 start/approval/condition/end；service/parallel 留给 Flowable。' },
  },
  {
    id: 'objects', name: '对象模型', en: 'Objects', group: 'platform', route: '/objects', status: 'beta',
    tagline: 'ObjectType、字段、关系、Owner 与 SoR',
    accent: '#bf5af2',
    metrics: [
      { label: '对象类型', value: objectStats.objects, unit: '个' },
      { label: '字段', value: objectStats.fields, unit: '个' },
      { label: '关系', value: objectStats.relations, unit: '条' },
    ],
    tables: ['objects/*.json'],
    design: { objects: ['ObjectType', 'Field', 'Relation', 'Lifecycle'], actions: ['define', 'validate', 'publish'], kpis: ['字段复用率', '关系覆盖率', '校验通过率'] },
    detail: { kind: 'objects', note: '对象是流程/表单/权限的共同根；生产接元数据引擎与迁移。' },
  },
  {
    id: 'connector', name: '集成连接器', en: 'Connectors', group: 'platform', route: '/module?m=connector', status: 'beta',
    tagline: '声明式 manifest、校验与契约测试',
    accent: '#64d2ff',
    metrics: [
      { label: '已登记连接器', value: 1, unit: '个' },
      { label: '动作', value: 1, unit: '个' },
      { label: '契约测试', value: 2, unit: '条' },
    ],
    tables: ['connectors/*.json', 'manifest'],
    design: { objects: ['Connector', 'Manifest', 'Action', 'ContractTest'], actions: ['validate', 'generate', 'publish'], kpis: ['校验通过率', '契约覆盖率', '失败率'] },
    detail: { kind: 'connector', note: '连接器只允许 secretRef；生产禁止内联 URL/明文密钥。' },
  },
  {
    id: 'datasets', name: '数据契约', en: 'Datasets', group: 'platform', route: '/datasets', status: 'beta',
    tagline: '来源、主键、字段、质量、SLA、血缘',
    accent: '#30d158',
    metrics: [
      { label: '数据集', value: datasetStats.datasets, unit: '个' },
      { label: '字段', value: datasetStats.fields, unit: '个' },
      { label: '质量规则', value: datasetStats.quality, unit: '条' },
    ],
    tables: ['datasets/*.json', 'OpenLineage'],
    design: { objects: ['Dataset', 'Contract', 'QualityRule', 'SLA'], actions: ['validate', 'generate', 'publish'], kpis: ['契约覆盖', 'SLA 达成', '质量通过率'] },
    detail: { kind: 'datasets', note: '对象是语义层，契约是数据面；字段不一致以对象为准并升级契约。' },
  },
  {
    id: 'knowledge', name: '文件与知识', en: 'Knowledge', group: 'platform', route: '/module?m=knowledge', status: 'beta',
    tagline: '文档、知识库、检索与归档',
    accent: '#64d2ff',
    metrics: [
      { label: '文档数据集', value: dsCount('knowledge.'), unit: '个' },
      { label: '字段', value: 6, unit: '个' },
      { label: 'SLA', value: 60, unit: '分钟' },
    ],
    tables: ['knowledge.document'],
    design: { objects: ['Document', 'Chunk', 'ACL'], actions: ['upload', 'index', 'archive'], kpis: ['检索命中', 'ACL 拒绝', '归档完整'] },
    detail: { kind: 'knowledge', note: '原文对象存储，chunk/embedding 为派生索引；ACL 继承。' },
  },
  {
    id: 'storage', name: '存储分层', en: 'Storage', group: 'platform', route: '/storage', status: 'beta',
    tagline: '热/温/冷、保留期、对象锁与存算分离',
    accent: '#ff9f0a',
    metrics: [
      { label: '热数据', value: tierOf('hot'), unit: '个' },
      { label: '温数据', value: tierOf('warm'), unit: '个' },
      { label: '冷数据', value: tierOf('cold'), unit: '个' },
    ],
    tables: ['contracts.storage', 'Iceberg/Catalog'],
    design: { objects: ['Dataset', 'Tier', 'Retention', 'ObjectLock'], actions: ['classify', 'compact', 'archive', 'restore'], kpis: ['冷热占比', '存储成本', '恢复时延'] },
    detail: { kind: 'storage', note: '热层 Postgres/StarRocks，温层 Iceberg，冷层归档 + Object Lock；派生层可重建。' },
  },
  {
    id: 'statements', name: '财务报表', en: 'Statements', group: 'ops', route: '/statements', status: 'beta',
    tagline: '资产负债表 / 利润表 / 现金流量表 + 账龄',
    accent: '#0a84ff',
    metrics: [
      { label: '报表', value: 3, unit: '张' },
      { label: '科目', value: 52, unit: '个' },
      { label: '引擎', value: 3, unit: '套' },
    ],
    tables: ['voucher', 'voucher_line', 'account'],
    design: { objects: ['Voucher', 'VoucherLine', 'Account', 'Period'], actions: ['pl.close', 'period.close'], kpis: ['试算平衡', '资产负债恒等', '净利', '账龄'] },
    detail: { kind: 'statements', note: 'SQLite/DuckDB/PGlite 三引擎同口径校验。' },
  },
  {
    id: 'modules', name: '业务模块', en: 'Modules', group: 'ops', route: '/operations', status: 'beta',
    tagline: '财务/供应链/资产/项目/产品/战略/HR/知识 八大模块闭环',
    accent: '#30d158',
    metrics: [
      { label: '模块', value: 8, unit: '个' },
      { label: '闭环步骤', value: 14, unit: '项' },
      { label: '合成数据', value: 40, unit: '万行' },
    ],
    tables: ['platform.db', 'dwd_*'],
    design: { objects: ['Expense', 'Budget', 'Period', 'StockBalance', 'AssetDepreciation', 'Timesheet', 'Milestone', 'Release', 'OkrCheckin', 'PerfGoal', 'PayrollRun', 'DocChunk'], actions: ['expense.submit', 'budget.consume', 'inventory.in', 'asset.depreciate', 'timesheet.approve', 'payroll.calculate', 'doc.index'], kpis: ['试算平衡', '预算执行', '库存准确', '薪酬核对'] },
    detail: { kind: 'modules', note: '合成数据；真实上线需接 IdP/流程引擎/湖仓。' },
  },
  {
    id: 'operations', name: '运营闭环', en: 'Operations', group: 'platform', route: '/operations', status: 'beta',
    tagline: '采购/销售/招聘闭环、试算平衡、ETL 与审计链',
    accent: '#30d158',
    metrics: [
      { label: '闭环', value: 3, unit: '条' },
      { label: '会计科目', value: 10, unit: '个' },
      { label: 'ETL 数据集', value: datasetStats.datasets, unit: '个' },
    ],
    tables: ['platform.db', 'dwd_*', 'voucher', 'audit_log'],
    design: { objects: ['Voucher', 'VoucherLine', 'ARItem', 'Receipt', 'Allocation', 'GoodsReceipt'], actions: ['procure.approve', 'procure.receive', 'procure.pay', 'sales.invoice', 'sales.receive'], kpis: ['试算平衡', 'ETL 对账差异', '审计链完整'] },
    detail: { kind: 'operations', note: '合成数据跑通；真实上线需接 Keycloak/Flowable 与真实源库。' },
  },
  {
    id: 'retention', name: '20 年保留', en: 'Retention', group: 'platform', route: '/retention', status: 'beta',
    tagline: '数据不删、冷热分层、离线归档与成本',
    accent: '#ff9f0a',
    metrics: [
      { label: '保留年数', value: 20, unit: '年' },
      { label: '热层数据集', value: tierOf('hot'), unit: '个' },
      { label: '冷/冻结', value: tierOf('cold'), unit: '个' },
    ],
    tables: ['retention-plan.json', 'Iceberg snapshots'],
    design: { objects: ['RetentionPolicy', 'ArchiveBundle', 'Media', 'DisposalRequest'], actions: ['classify', 'archive', 'verify', 'restore'], kpis: ['每年成本', '恢复时延', '校验通过率'] },
    detail: { kind: 'retention', note: '明细 20 年、汇总永久；5 年以上进本地硬盘，1 份异地，每年抽检 10% 哈希。' },
  },
  {
    id: 'data', name: '数据资产', en: 'Data', group: 'platform', route: '/module?m=data', status: 'beta',
    tagline: '资产目录、血缘、口径与权限',
    design: { objects: ['DataAsset', 'ObjectType', 'ActionDef', 'Permission', 'Event'], actions: ['ontology.publish', 'permission.grant', 'quality.repair'], kpis: ['资产覆盖率', '口径一致率', '权限拒绝率'] },
    accent: '#5e5ce6',
    metrics: [
      { label: '资产', value: (assets.assets || []).length, unit: '项' },
      { label: '字段', value: null, unit: '待统计' },
      { label: '表', value: 259, unit: '张' },
    ],
    tables: ['assets.json', 'OpenMetadata'],
    detail: { kind: 'data', note: '现有 assets.json 18 项资产；下一步接 OpenMetadata/血缘与字段级权限。' },
  },
];

const out = {
  schemaVersion: 1,
  generatedAt,
  source: { db: 'output/sim_data/yunqi_hr.db', tables: 259, rows: 2759519, simulated: true },
  standalone: modules.filter((m) => m.group === 'standalone'),
  groups: [
    { id: 'ops', name: '经营管理', subtitle: '财务 / 销售 / 供应链 / 项目', modules: modules.filter((m) => m.group === 'ops') },
    { id: 'product', name: '产品与战略', subtitle: '产品 / 战略', modules: modules.filter((m) => m.group === 'product') },
    { id: 'platform', name: '平台', subtitle: '流程与审批 / 数据资产', modules: modules.filter((m) => m.group === 'platform') },
  ],
};

writeFileSync(resolve(ROOT, 'web/data/modules.json'), JSON.stringify(out, null, 2));
console.log(`modules.json: ${modules.length} modules, generated ${generatedAt}`);
