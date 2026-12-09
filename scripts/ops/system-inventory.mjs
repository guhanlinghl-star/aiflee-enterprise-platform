// ops/system-inventory —— 穷举"一个 1 万人互联网公司还需要哪些系统"，并对照现状标状态。
import { writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { loadCatalog } from '../../web/lib/platform/catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'), { readOnly: true });
const cat = loadCatalog();
const hasTable = (t) => { try { db.prepare(`SELECT COUNT(*) c FROM ${t}`).get(); return true; } catch { return false; } };
const rows = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { return 0; } };
const moduleById = (id) => cat.find((m) => m.id === id);
const moduleRows = (id) => { const m = moduleById(id); if (!m) return 0; return rows('m_' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')); };

const S = (name, status, evidence, note = '') => ({ name, status, evidence, note });

const inventory = {
  A: { title: '订单到收款（O2C）', systems: [
    S('客户主档 CRM', 'partial', '模块 C01/m_ar_01 + co_customer 3000'),
    S('线索与商机', 'missing', '无表', '需 L2C/CRM'),
    S('报价与配置（CPQ）', 'missing', '无表'),
    S('销售订单与履约', 'partial', '模块 SC-25 / sales_order'),
    S('订阅计费与用量计量', 'missing', '无 metering/账单引擎', '互联网公司核心'),
    S('收入确认（IFRS15/ASC606）', 'missing', '无履约义务/分摊'),
    S('发票与开票', 'partial', 'invoice 40,320'),
    S('应收与核销', 'built', 'ar_item 40k+ / allocation'),
    S('催收与账龄（Dunning）', 'partial', '模块 AR-06 账龄视图'),
    S('收款网关/支付', 'missing', '仅 receipt 表，无网关'),
    S('退款与信用票', 'missing', '无表'),
  ]},
  B: { title: '采购到付款（P2P）', systems: [
    S('供应商主数据与准入', 'built', 'SC-03 + supplier 1,200'),
    S('请购与审批', 'built', 'SC-05 + 审批流'),
    S('询比价与招投标', 'partial', 'SC-06 模块，无过程数据'),
    S('采购订单与收货', 'built', 'PO 9,600+ / GR'),
    S('三单匹配与应付', 'built', 'ap_invoice 9,600 / 匹配容差'),
    S('付款与出纳', 'built', 'ap_payment 6,400（缺银行直连）'),
    S('费用报销与差旅', 'missing', '无报销单/差旅'),
    S('采购合同与框架价', 'missing', '无价格协议表'),
  ]},
  C: { title: '财务与会计（R2R）', systems: [
    S('总账与凭证', 'built', '100,800 张凭证 / 267,120 行，5 年平衡'),
    S('多币种与汇兑重估', 'partial', '仅 currency 字段，无重估'),
    S('固定资产与折旧', 'partial', 'FA 模块 8 个，无资产卡'),
    S('无形资产与研发资本化', 'missing', '无表'),
    S('成本核算（订单/工序）', 'partial', 'CO 模块，无工序数据'),
    S('资金与现金流预测', 'missing', '无资金计划'),
    S('预算与滚动预测（FP&A）', 'partial', 'budget 表空'),
    S('合并报表与内部往来抵消', 'missing', '无合并引擎'),
    S('税务申报与数电票', 'partial', 'co_tax 240 条；无发票平台对接'),
    S('转让定价与同期资料', 'missing', ''),
    S('电子会计档案（归档/销毁）', 'missing', '无归档模块'),
    S('关账编排与检查清单', 'partial', 'period_close 有表，无编排'),
  ]},
  D: { title: '人力资源（HCM）', systems: [
    S('组织与编制', 'built', 'org 138 / 11,500 人'),
    S('招聘 ATS', 'partial', 'HR-04/05 模块，无流程数据'),
    S('入职与离职', 'partial', 'HR-07/08 模块'),
    S('考勤与排班', 'built', '506,000 打卡；排班弱'),
    S('假勤与额度', 'built', '60,000 明细 + 余额'),
    S('薪酬计算与发放', 'missing', '无 payroll run 数据/引擎'),
    S('社保公积金与个税', 'missing', '仅有 PAYROLL 税种占位'),
    S('绩效与 OKR', 'partial', 'HR-12/13 模块'),
    S('培训与证书', 'missing', '无 LMS'),
    S('员工自助 ESS', 'partial', '移动端 /m'),
    S('员工关系与申诉', 'missing', ''),
  ]},
  E: { title: '项目与交付', systems: [
    S('项目立项与预算', 'partial', 'co_project 200'),
    S('WBS 与里程碑', 'partial', 'milestone 表空'),
    S('工时与人力投入', 'built', 'co_ts 400,000'),
    S('项目核算与毛利', 'missing', '无项目成本归集'),
    S('交付验收与回款挂钩', 'missing', ''),
    S('资源调度与产能', 'missing', ''),
  ]},
  F: { title: '法务与合规', systems: [
    S('合同全生命周期（CLM）', 'partial', 'co_contract 6,000，无审批/版本'),
    S('案件与诉讼管理', 'partial', 'co_case 480'),
    S('知识产权（专利/商标）', 'missing', ''),
    S('合规义务与政策库', 'missing', ''),
    S('数据合规（GDPR/个保法）', 'partial', '字段分级 + 掩码'),
    S('举报与调查（Whistleblowing）', 'missing', ''),
    S('电子签章', 'missing', ''),
  ]},
  G: { title: '审计与内控', systems: [
    S('审计日志与哈希链', 'built', '60,000 条 + 锚点'),
    S('内控矩阵与 SOD', 'partial', 'IC-03 模块'),
    S('风险登记与评估', 'missing', ''),
    S('审计计划与整改跟踪', 'missing', ''),
    S('取证与电子发现（e-discovery）', 'missing', ''),
  ]},
  H: { title: '数据与智能平台', systems: [
    S('主数据 MDM', 'partial', 'mdm_entity/merge/xref'),
    S('数据湖仓（Iceberg/Paimon）', 'missing', '未接'),
    S('CDC 增量同步', 'missing', ''),
    S('指标平台与口径管理', 'partial', 'data-map + 契约'),
    S('数据质量与血缘', 'partial', '契约质量规则，无列级血缘'),
    S('BI 与自助分析', 'partial', '驾驶舱/报表'),
    S('实验平台（A/B）', 'missing', ''),
    S('特征/向量检索', 'partial', '本地检索 Recall@5 1.0'),
  ]},
  I: { title: 'IT 与安全', systems: [
    S('身份联邦（OIDC/SSO）', 'missing', '本地口令，未接 Keycloak'),
    S('MFA 与条件访问', 'missing', ''),
    S('RBAC/ABAC 授权', 'partial', '角色 + 字段级掩码'),
    S('密钥与密管（KMS/Vault）', 'missing', '引用 secretRef'),
    S('SIEM 与告警', 'missing', ''),
    S('DLP 与审计取证', 'missing', ''),
    S('资产与 CMDB', 'missing', ''),
    S('备份与灾备（RPO/RTO）', 'partial', '演练 9/9，RTO 40ms（玩具量级）'),
    S('可观测性（日志/指标/追踪）', 'missing', ''),
  ]},
  J: { title: '协同与办公', systems: [
    S('即时沟通', 'partial', '/chat + Zulip 端口登记'),
    S('会议与纪要', 'partial', '/meeting + 转写骨架'),
    S('任务与项目协作', 'partial', 'IR 一步任务'),
    S('文档与知识库', 'partial', 'co_doc 20,000 + 检索'),
    S('审批流引擎', 'partial', '自研状态机 + IR 守卫'),
    S('日程与日历', 'missing', ''),
    S('邮件与通知', 'partial', 'webhook 收信'),
  ]},
  K: { title: '营销与增长', systems: [
    S('广告投放与排期', 'partial', 'ads 骨架 + Postiz 端口'),
    S('内容与社媒运营', 'partial', 'adapter 三档'),
    S('SEO/站点分析', 'missing', ''),
    S('营销自动化（MA）', 'missing', ''),
    S('渠道与联盟', 'missing', ''),
    S('会员与积分', 'missing', ''),
  ]},
  L: { title: '客户服务', systems: [
    S('工单与 SLA', 'partial', 'C11 模块'),
    S('知识库自助', 'partial', 'KB'),
    S('客服质检', 'missing', ''),
    S('客户满意度（NPS）', 'missing', ''),
  ]},
  M: { title: '研发与交付工程', systems: [
    S('代码与 CI/CD', 'missing', '不在平台范围'),
    S('发布与变更管理', 'missing', 'release 表空'),
    S('缺陷与需求管理', 'missing', ''),
  ]},

  O: { title: '制造/供应链延伸（互联网硬件/自营）', systems: [
    S('MES 制造执行', 'missing', '无表'),
    S('WMS 仓储管理', 'missing', '仅有库存余额'),
    S('TMS 运输与运费', 'missing', ''),
    S('需求预测（APS）', 'missing', ''),
    S('质检与不良', 'partial', 'SC-09 模块'),
    S('条码/序列号追溯', 'missing', ''),
  ]},
  P: { title: '资金与司库', systems: [
    S('银行直连与流水对账', 'missing', '无银企直连'),
    S('票据与承兑', 'missing', 'TR 模块占位'),
    S('资金池与内部计息', 'missing', ''),
    S('外汇与套保', 'missing', ''),
    S('收付计划与头寸', 'missing', ''),
  ]},
  Q: { title: '税务专项', systems: [
    S('增值税勾选与进项认证', 'missing', ''),
    S('数电票开具/红冲', 'missing', ''),
    S('企业所得税预缴与汇算', 'partial', 'co_tax 占位'),
    S('个税代扣与专项附加', 'missing', ''),
    S('印花税/附加税台账', 'missing', ''),
    S('转让定价文档', 'missing', ''),
  ]},
  R: { title: '数据治理与隐私', systems: [
    S('数据分级与目录', 'partial', 'IC-07 + 字典'),
    S('隐私影响评估（PIA）', 'missing', ''),
    S('跨境传输评估', 'missing', ''),
    S('用户同意与撤回', 'partial', '考勤同意'),
    S('留存与销毁策略', 'partial', 'retention 模块'),
    S('数据主体请求（DSR）', 'missing', ''),
  ]},
  T: { title: '行业与生态', systems: [
    S('开放平台与 API 网关', 'missing', ''),
    S('合作伙伴门户', 'missing', ''),
    S('供应商门户', 'missing', ''),
    S('客户门户/自助', 'missing', ''),
    S('电子商城', 'missing', ''),
    S('计费与订阅管理', 'missing', ''),
  ]},
  N: { title: '治理与运营', systems: [
    S('流程挖掘与优化', 'partial', 'process-insight + SLA'),
    S('质量门禁与发布评审', 'built', 'release-gate 7 项'),
    S('知识资产与培训', 'partial', '文档/检索'),
    S('董事会与经营分析', 'missing', ''),
  ]},
};

const out = { at: new Date().toISOString(), categories: Object.keys(inventory).length, systems: 0, built: 0, partial: 0, missing: 0, detail: inventory };
for (const c of Object.values(inventory)) for (const s of c.systems) { out.systems++; out[s.status]++; }
writeFileSync(resolve(ROOT, 'backups/system-inventory.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ categories: out.categories, systems: out.systems, built: out.built, partial: out.partial, missing: out.missing }, null, 1));
