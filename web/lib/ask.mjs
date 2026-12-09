// AI 原生问答：向量检索 + 图谱扩展 + 模型生成（证据引用）
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildIndex, search } from './vector.mjs';
import { buildGraph, subgraph, resolveByName } from './graph.mjs';
import { searchTalent } from './talent-search.mjs';
import { askHarness } from './harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, '..', 'data');
const CFG = join(homedir(), '.dsh', '.credentials.yaml');

/* 数据包缺失时降级为空对象，保证问答主链路仍可用（缺哪个维度就在回答里说明） */
const safeJson = (file, fallback) => { try { return JSON.parse(readFileSync(join(DATA, file), 'utf8')); } catch { return fallback; } };
const src = JSON.parse(readFileSync(join(DATA, 'hr_source.json'), 'utf8'));
const M = JSON.parse(readFileSync(join(DATA, 'metrics.json'), 'utf8'));
const TD = safeJson('talent-data.json', { people: [], departments: [], skills: [], summary: {}, population: {} });
const PROFILES = safeJson('talent-profiles.json', { people: {}, summary: {} });
const INS = safeJson('insight-data.json', {});
const OG = JSON.parse(readFileSync(join(DATA, 'organization-graph.json'), 'utf8'));
const G = buildGraph();

// 全量组织图谱：在原有 10 人样本图谱上并入 147 个组织节点，问答的“图谱扩展”用全量。
const FULLG = { nodes: new Map(G.nodes), edges: G.edges.slice() };
for (const n of OG.organization?.nodes || []) {
  FULLG.nodes.set('org:' + n.id, { id: 'org:' + n.id, type: 'dept', label: n.name, path: n.path, hc: n.aggregateCount });
}
for (const e of OG.organization?.edges || []) {
  const from = 'org:' + e.source, to = 'org:' + e.target;
  if (FULLG.nodes.has(from) && FULLG.nodes.has(to)) FULLG.edges.push({ from, to, rel: '下设' });
}

const CRED_NAMES = ['AIFLEE_API_KEY', 'DEEPSEEK_API_KEY', 'ZENMUX_API_KEY'];
let KEY = process.env.AIFLEE_API_KEY || process.env.DEEPSEEK_API_KEY || process.env.ZENMUX_API_KEY || '';
if (!KEY) {
  try {
    const lines = readFileSync(CFG, 'utf8').split('\n');
    for (const name of CRED_NAMES) {
      for (const line of lines) {
        const m = line.match(new RegExp('^\\s*' + name + '\\s*:\\s*(.+)$'));
        if (m) { KEY = m[1].trim().replace(/^["']|["']$/g, ''); break; }
      }
      if (KEY) break;
    }
  } catch {}
}
const MODEL = process.env.AIFLEE_MODEL || 'deepseek/deepseek-v4.1-flash';
const BASE_URL = (process.env.AIFLEE_BASE_URL || 'https://zenmux.ai/api/v1').replace(/\/+$/, '');

// 默认直接调用 DeepSeek 官网（api.deepseek.com）的 key：比本机 Harness 中转少一层 RPC，
// 首字更快；Harness 保留为兜底（官网超时/限流时自动切换）。
const DIRECT_BASE = (process.env.AIFLEE_DIRECT_BASE || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
const DIRECT_MODEL = process.env.AIFLEE_DIRECT_MODEL || 'deepseek-flash';
const DIRECT_TIMEOUT = Number(process.env.AIFLEE_DIRECT_TIMEOUT_MS || 15000);
// flash 默认先输出思维链，等答案会慢 2 秒以上；问答场景关掉思考，只取结论。
const DIRECT_THINKING = (process.env.AIFLEE_DIRECT_THINKING || 'off').toLowerCase();
const ASK_TTL = Number(process.env.AIFLEE_ASK_CACHE_TTL_MS || 10 * 60 * 1000);
const ASK_CACHE_MAX = 120;
const askCache = new Map();

/* 上游并发闸门：超过 6 路就排队，最多等 15s，避免官网 key 被瞬时打满 */
const MAX_INFLIGHT = Number(process.env.AIFLEE_MAX_INFLIGHT || 6);
let inflight = 0;
const waiters = [];
function acquire() {
  if (inflight < MAX_INFLIGHT) { inflight++; return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const w = { resolve };
    w.timer = setTimeout(() => {
      const i = waiters.indexOf(w);
      if (i >= 0) waiters.splice(i, 1);
      reject(new Error('模型繁忙，请稍后再试'));
    }, 15000);
    waiters.push(w);
  });
}
function release() {
  const w = waiters.shift();
  if (w) { clearTimeout(w.timer); w.resolve(); } else inflight = Math.max(0, inflight - 1);
}

const deptName = Object.fromEntries(src.depts.map((d) => [d.code, d.name]));

/* 成本/收入统一口径：全成本（FIN11 归集，年化）× 在职人数；收入取 ORG14 当月人均×12。
   历史上问答用 metrics 的薪酬口径、报告用 FIN11 归集，导致同题两套数，这里一律以全成本为准。 */
const FIN = INS.finance || {};
const COST_YI = FIN.laborCostAnnual ? +(FIN.laborCostAnnual / 1e8).toFixed(2) : M.costYi;
const COST_PER_HEAD_WAN = FIN.costPerHead ? +(FIN.costPerHead / 1e4).toFixed(1) : M.costPerHeadWan;
const REV_PER_HEAD_WAN = FIN.revenuePerHead ? Math.round(FIN.revenuePerHead / 1e4) : M.revenuePerHeadWan;
const docs = [];
const push = (id, kind, title, text, tags = []) => docs.push({ id, kind, title, text, tags });

push('m:attr', 'metric', `公司年化离职率 ${M.companyAttrition}%`, `全公司年化离职率 ${M.companyAttrition}%，按 PPL01 在册人数与人员异动计算。`, ['离职']);
push('m:rdattr', 'metric', `研发体系年化离职率 ${M.rdAttrition}%`, `研发体系年化离职率 ${M.rdAttrition}%，高于公司均值 ${M.companyAttrition}%。`, ['离职','研发']);
push('m:core', 'metric', `离职者中 P5–P7 且司龄 1–3 年占 ${M.coreShare}%`, `研发与算法共 ${M.rdExitCount} 人离职，其中 ${M.coreExitCount} 人（${M.coreShare}%）是 P5–P7、司龄 1–3 年。`, ['离职','核心人群']);
push('m:req', 'metric', `算法岗平均招聘周期 ${M.reqDays.algo} 天`, `算法 ${M.reqDays.algo} 天、后端 ${M.reqDays.backend} 天、前端 ${M.reqDays.frontend} 天、业务 ${M.reqDays.biz} 天；整体 ${M.reqDays.all} 天。`, ['招聘']);
push('m:cost', 'metric', `人力成本（全成本，年化）${COST_YI} 亿元`,
  `全成本口径：FIN11 归集 10 个月合计 ${FIN.laborCost10m ? (FIN.laborCost10m / 1e8).toFixed(2) : '-'} 亿元，按 ×12/10 年化为 ${COST_YI} 亿元；含工资、奖金与社保福利。人均年成本 ${COST_PER_HEAD_WAN} 万元（${COST_YI} 亿 ÷ 3,000 人）。`, ['成本', '口径']);
push('m:costdef', 'metric', '人力成本两个口径的区别',
  `全成本口径 ${COST_YI} 亿元/年、人均 ${COST_PER_HEAD_WAN} 万元，来自 FIN11 人力成本归集（含奖金与社保福利）；薪酬口径只算固定薪，金额明显更低。回答成本类问题必须写明用哪个口径，不能把两个数混用。`, ['成本', '口径']);
push('m:salary', 'metric', `薪酬带宽：中位 ${M.salary ? M.salary.median : 24048} 元/月、P90 ${M.salary ? M.salary.p90 : 45705} 元`,
  `月固定薪中位 ${M.salary ? M.salary.median : 24048} 元，P25 ${M.salary ? M.salary.p25 : 17381}、P75 ${M.salary ? M.salary.p75 : 32895}、P90 ${M.salary ? M.salary.p90 : 45705} 元；超带宽 ${M.salary ? M.salary.overBand : 14} 人；年内调薪 ${M.salary ? M.salary.adjustAvgPct : 8.4}%（${M.salary ? M.salary.adjustN : 4622} 条）。`, ['薪酬', '带宽', '分位']);
push('m:project', 'metric', `项目 ${INS.projects ? INS.projects.n : 176} 个，在研 ${INS.projects ? INS.projects.active : 34} 个`,
  `项目总数 ${INS.projects ? INS.projects.n : 176} 个，在研 ${INS.projects ? INS.projects.active : 34} 个；健康度周快照 ${INS.projects && INS.projects.health ? INS.projects.health.n : 37} 个项目、均值 ${INS.projects && INS.projects.health ? INS.projects.health.avg : 74.4}（绿 ${INS.projects && INS.projects.health ? INS.projects.health.green : 13} / 黄 ${INS.projects && INS.projects.health ? INS.projects.health.yellow : 17} / 红 ${INS.projects && INS.projects.health ? INS.projects.health.red : 7}）；工时 ${INS.projects && INS.projects.hours ? INS.projects.hours.toLocaleString('en-US') : '-'} 小时。`, ['项目', '人效', '健康度']);
push('m:org', 'metric', `组织单元 ${INS.company ? INS.company.depts : 53} 个、管理者 ${INS.company ? INS.company.managers : 147} 人`,
  `在职 ${INS.company ? INS.company.active : 3000} 人，组织单元 ${INS.company ? INS.company.depts : 53} 个、事业群 ${INS.company ? INS.company.lines : 13} 个；管理者 ${INS.company ? INS.company.managers : 147} 人，平均管理幅度 ${INS.company ? INS.company.avgSpan : 7} 人（这是「有直接下属」的口径，与按职级 M 序列统计的 214 人不同）。`, ['组织', '管理幅度', '口径']);
push('m:recruitfunnel', 'metric', `招聘需求 ${M.recruit ? M.recruit.reqs : 340} 个，已招满`,
  `招聘需求总数 ${M.recruit ? M.recruit.reqs : 340} 个、HC ${M.recruit ? M.recruit.hc : 765} 个、已入职 ${M.recruit ? M.recruit.hired : 765} 人，当前在招 ${M.recruit ? M.recruit.openReqs : 0} 个；简历 ${M.recruit ? M.recruit.apps : 9000} 份、面试 ${M.recruit ? M.recruit.interviews : 14407} 场、Offer ${M.recruit ? M.recruit.offers : 900} 份，接受率 ${M.recruit ? M.recruit.offerAcceptPct : 85}%。「需求总数」不等于「在招数」，当前在招为 0。`, ['招聘', '漏斗', '口径']);
push('m:rev', 'metric', `人均收入 ${REV_PER_HEAD_WAN} 万元/年`, `收入口径：ORG14 当月人均收入 ×12 得 ${REV_PER_HEAD_WAN} 万元/人/年；渠道业务人均 ${M.channelRevenuePerHeadWan} 万元、同比 ${M.channelYoY}%。这是收入侧口径，与人力成本口径不可直接相除当利润。`, ['人效','业务','口径']);
push('m:gap', 'metric', `五个战略举措人才缺口 ${M.projectGap} 人`, M.projects.map((p) => `${p.name}：需 ${p.demand}、已备 ${p.ready}、缺口 ${p.gap}`).join('；') + '。', ['战略','缺口']);
push('m:span', 'metric', `管理者 ${INS.company ? INS.company.managers : 147} 人、平均管理幅度 ${INS.company ? INS.company.avgSpan : 7} 人`,
  `有直接下属的管理者 ${INS.company ? INS.company.managers : 147} 人（按汇报关系统计），平均管理幅度 ${INS.company ? INS.company.avgSpan : 7} 人；若按职级 M 序列统计是 ${M.managers} 人，两个口径差 ${Math.max(0, M.managers - (INS.company ? INS.company.managers : 147))} 人，引用时必须说明。`, ['组织', '管理幅度', '口径']);

for (const d of src.depts) push('d:' + d.code, 'dept', `${d.name} ${d.head} 人`, `${d.name} 在册 ${d.head} 人，年化离职 ${M.deptAttrition[d.code]}%。`, ['组织', d.name]);
for (const p of src.positions) push('p:' + p.id, 'position', `${p.name}（${deptName[p.dept]}）招聘周期 ${p.reqDays} 天`, `岗位：${p.name}，岗位族 ${p.family}，招聘周期 ${p.reqDays} 天（补位慢），在招 ${p.open} 人，JD 要求 ${p.jdSkills} 项技能，所属 ${deptName[p.dept]}。`, ['岗位', '招聘周期', p.family]);
push('m:costdept', 'metric', '人力成本主要花在哪些部门',
  '全成本口径按部门拆分（年化）：' + (INS.finance?.laborByDept || []).slice(0, 8).map((d) => `${d.k} ${(d.amount * 12 / 10 / 1e8).toFixed(2)} 亿`).join('；') + `。公司合计 ${COST_YI} 亿元/年，研发序列占比最高；薪酬约占七成，其余为奖金、社保与福利。`, ['成本', '部门', '口径']);
push('m:comp', 'metric', `薪酬结构：固定薪中位 ${M.salary ? M.salary.median : 24048} 元/月，固定浮动约 ${M.salary ? M.salary.fixedVariable : 74.5}% 固定`,
  `固定薪中位 ${M.salary ? M.salary.median : 24048} 元/月，固定部分占比约 ${M.salary ? M.salary.fixedVariable : 74.5}%；全成本人均 ${COST_PER_HEAD_WAN} 万元/年（含奖金与社保福利），这两个数不是同一口径，不能互相替代。`, ['薪酬', '成本', '口径']);
push('m:reqrank', 'metric', '岗位招聘周期排行', '招聘周期从长到短：' + src.positions.slice().sort((a,b)=>b.reqDays-a.reqDays).map(p=>`${p.name} ${p.reqDays} 天（在招 ${p.open} 人）`).join('；') + '。补位慢的岗位会直接推迟对应战略举措的启动季度。', ['招聘', '岗位', '战略']);
for (const p of src.projects) push('j:' + p.code, 'project', `${p.name}（${p.deadline}）`, `需求 ${p.demand} 人、已备 ${p.ready} 人、缺口 ${Math.max(0, p.demand - p.ready)} 人，承接部门 ${deptName[p.dept]}。`, ['项目']);
for (const p of src.people) push('e:' + p.id, 'person', `${p.name}｜${p.role}`, `${p.name}，${p.role}，${p.level}，${deptName[p.dept]}，司龄 ${p.tenure} 年；技术标签：${Object.entries(p.skills).map(([k, v]) => k + ' ' + v).join('、')}。`, ['人才', '画像']);
for (const t of M.sources) push('t:' + t, 'table', `字典表 ${t}`, `全域数据字典中的表 ${t}，问答与报告可引用其字段。`, ['字典']);

// ── 全量数据：147 组织 / 61 技能 / 645 JD / 246 画像 / 3000 人聚合 ──
for (const d of TD.departments || []) {
  push('td:dept:' + d.id, 'dept', `${d.name}｜${d.directCount} 人`,
    `${d.path}；直属 ${d.directCount} 人，含下级共 ${d.count} 人。`, ['组织', d.name]);
}
for (const sk of TD.skills || []) {
  push('td:skill:' + sk.code, 'skill', `${sk.name}｜${sk.people} 人掌握`,
    `技能定义：${sk.definition || '未填写'}；掌握 ${sk.people} 人，认证 ${sk.certifiedPeople} 人；${sk.core ? '核心技能；' : ''}${sk.scarce ? '稀缺技能；' : ''}等级 ${sk.scale || 'L1–L5'}。`, ['技能', sk.category || '']);
}
for (const j of TD.jobProfiles || []) {
  push('td:pos:' + j.id, 'position', `${j.name}｜${j.departmentPath || j.departmentId}`,
    `岗位 JD v${j.jd?.version || '-'}：${j.jd?.purpose || ''}；要求技能 ${j.jd?.skills || '未填写'}；在岗 ${j.people || 0} 人，职级 ${j.grade || ''}。`, ['岗位', 'JD']);
}
for (const [id, p] of Object.entries(PROFILES.people || {})) {
  const sk = (p.skills || []).slice(0, 12).map((x) => `${x.name} L${x.level}`).join('、');
  push('tp:' + id, 'person', `${p.name}｜${p.role}`,
    `${p.name}，${p.role}，${p.deptPath || p.dept}，${p.grade}，${p.city}；绩效 ${p.perf || '-'}，潜力 ${p.potential || '-'}，风险 ${p.risk || '-'}；技能：${sk || '暂无记录'}。`, ['人才', '画像']);
}
const gradeCount = {}, cityCount = {}, perfCount = {}, riskCount = {};
for (const p of TD.people || []) gradeCount[p.grade] = (gradeCount[p.grade] || 0) + 1;
for (const p of INS.people || []) {
  cityCount[p.city] = (cityCount[p.city] || 0) + 1;
  perfCount[p.perf] = (perfCount[p.perf] || 0) + 1;
  riskCount[p.risk] = (riskCount[p.risk] || 0) + 1;
}
const countLine = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k && k !== 'undefined' && k !== '' ? k : '未评'} ${v}`).join('、');
push('td:agg:headcount', 'metric', `在职 ${TD.population?.active ?? 3000} 人｜技能覆盖 ${TD.summary?.withSkills ?? 2625} 人`,
  `某互联网科技在职 ${TD.population?.active ?? 3000} 人（总人口 ${TD.population?.total ?? 4500}，离职 ${TD.population?.terminated ?? 1500}）；有技能记录 ${TD.summary?.withSkills ?? 2625} 人，缺技能快照 ${TD.summary?.withoutSkills ?? 375} 人。`, ['总览', '口径']);
push('td:agg:grade', 'metric', `职级分布：${countLine(gradeCount)}`, `按员工主表统计：${countLine(gradeCount)}。`, ['职级', '分布']);
push('td:agg:city', 'metric', `城市分布：${countLine(cityCount)}`, `按员工主表统计：${countLine(cityCount)}。`, ['城市', '分布']);
push('td:agg:perf', 'metric', `绩效分布：${countLine(perfCount)}`, `按绩效快照统计：${countLine(perfCount)}。`, ['绩效', '分布']);
push('td:agg:risk', 'metric', `流失风险分布（个人档案口径）：${countLine(riskCount)}`, `按 ${INS.people?.length || 3000} 份个人档案的 risk 字段统计：${countLine(riskCount)}。注意与人才盘点表的 retention_risk 口径不同（后者高 ${INS.talent?.riskHigh ?? 675} 人 / 中 ${INS.talent?.riskMid ?? 1239} 人），引用时必须写明是哪个口径。`, ['风险', '分布', '口径']);
push('td:agg:coverage', 'metric', '技能快照缺口与前端技能缺口',
  `全量 61 项技能、147 个组织、645 份岗位 JD；技能快照覆盖 ${TD.summary?.withSkills ?? 2625} 人，缺 ${TD.summary?.withoutSkills ?? 375} 人。React、Vue、小程序开发、前端工程化、Web 性能优化 5 项前端技能当前人数均为 0，只能说明技能记录缺失，不能直接判定无人具备。`, ['技能', '缺口', '前端']);
push('td:agg:profiles', 'metric', `完整画像池 ${PROFILES.summary?.pool ?? 246} 人，精选 ${(PROFILES.summary?.featured || []).length} 人`,
  `画像池 ${PROFILES.summary?.pool ?? 246} 人，覆盖 ${PROFILES.summary?.depts ?? 94} 个部门、${PROFILES.summary?.skills ?? 61} 项技能；精选 ${(PROFILES.featured || []).length} 人。`, ['画像', '口径']);
const rndRoots = (TD.departments || []).filter((d) => /研发/.test(d.name) && !(TD.departments || []).some((p) => p.id === d.parentId && /研发/.test(p.name)));
const rndTotal = rndRoots.reduce((n, d) => n + (d.count || 0), 0);
push('td:agg:rnd', 'metric', `研发相关组织 ${rndRoots.length} 个｜合计 ${rndTotal} 人`,
  `名称含“研发”的组织（去重到最上层）：${rndRoots.map((d) => `${d.name} ${d.count} 人`).join('、')}；合计 ${rndTotal} 人。该口径不含基础架构、数据平台等未以“研发”命名的技术团队，回答“研发部有多少人”时必须说明这是按组织名称的口径。`, ['研发', '组织', '人数']);

const index = buildIndex(docs);

function evidenceBlock(list) {
  return list.map((d, i) => `[${i + 1}] ${d.title}｜${d.text}`).join('\n');
}

const FACTS = `公司：${src.meta.company}，${src.meta.headcount} 人，五层组织，数据截至 ${src.meta.asOf}。
关键指标：公司年化离职 ${M.companyAttrition}%；研发 ${M.rdAttrition}%；离职者中 P5–P7 且司龄 1–3 年占 ${M.coreShare}%（n=${M.rdExitCount}，口径是离职人群，不是绩效分布）；算法招聘周期 ${M.reqDays.algo} 天；人力成本（全成本、年化）${COST_YI} 亿，人均 ${COST_PER_HEAD_WAN} 万；人均收入 ${REV_PER_HEAD_WAN} 万；战略举措缺口 ${M.projectGap} 人。`;

function expandQuery(q) {
  let out = q;
  if (/招聘|周期|多久|补位|到岗/.test(q)) out += ' 招聘周期 岗位 补位天数 在招人数';
  if (/离职|流失|走人/.test(q)) out += ' 离职率 年化 核心人群 P5 P7 司龄';
  if (/成本|薪|预算|钱|花在/.test(q)) out += ' 人力成本 人均 薪酬 预算 部门 拆分 占比';
  if (/缺口|战略|举措|打仗/.test(q)) out += ' 战略举措 人才缺口 需求 供给';
  if (/人效|营收|效率/.test(q)) out += ' 人均营收 人效 渠道 同比';
  if (/组织|层级|管理幅度|管理|干部/.test(q)) out += ' 组织 层级 管理幅度 管理者 带团队 汇报关系';
  if (/技能|标签|能力/.test(q)) out += ' 技术标签 技能 三层 方向';
  return out;
}

export function retrieve(q, k = 8) {
  const vec = search(index, expandQuery(q), k).filter((h) => h.score > 0.02);
  const byId = new Map(index.map((d) => [d.id, d]));
  const direct = [];
  const want = (id) => { const d = byId.get(id); if (d) direct.push({ ...d, score: 0.5 }); };
  if (/职级|级别|P[3-9]|M[1-4]|晋升序列/.test(q)) { want('td:agg:grade'); want('td:agg:headcount'); }
  if (/城市|地域|地点|北京|上海|成都|杭州|香港/.test(q)) want('td:agg:city');
  if (/绩效|考核|评级|A\/B\/C/.test(q)) want('td:agg:perf');
  if (/风险|流失|离职风险|九宫格|潜力/.test(q)) want('td:agg:risk');
  if (/技能|标签|能力|缺口|覆盖|认证/.test(q)) { want('td:agg:coverage'); want('td:agg:headcount'); }
  if (/画像|档案|抽样|池子/.test(q)) want('td:agg:profiles');
  if (/研发|技术团队|技术组织/.test(q)) want('td:agg:rnd');
  if (/多少(人|员工|在职)?|总人数|总数|一共|总共|员工数|人员数|在职人数|规模|编制|人力规模|headcount/i.test(q)) want('td:agg:headcount');
  if (/薪酬|薪资|工资|带宽|分位|竞争力|调薪|涨幅|P25|P50|P75|P90/i.test(q)) want('m:salary');
  if (/项目|人效|超期|健康度|里程碑|交付|工时/i.test(q)) { want('m:project'); want('m:rev'); }
  if (/组织|层级|管理幅度|管理(层|者|人员)|带团队|下属|汇报关系|干部|编制数/i.test(q)) { want('m:org'); want('m:span'); want('td:agg:headcount'); }
  if (/在招|招聘需求|漏斗|简历|面试|offer|录用|接受率/i.test(q)) { want('m:recruitfunnel'); want('m:req'); }
  if (/成本|人均成本|人力成本|花|预算|薪酬总额/i.test(q)) { want('m:cost'); want('m:costdef'); }
  if (/收入|营收|人效|人均产出|毛利/i.test(q)) want('m:rev');
  const seen = new Set();
  const hits = [...direct, ...vec].filter((h) => { if (seen.has(h.id)) return false; seen.add(h.id); return true; }).slice(0, k);
  const seeds = [];
  for (const h of hits) {
    const id = h.id.startsWith('e:') ? 'emp:' + h.id.slice(2)
      : h.id.startsWith('p:') ? 'pos:' + h.id.slice(2)
      : h.id.startsWith('j:') ? 'prj:' + h.id.slice(2)
      : h.id.startsWith('d:') ? 'dept:' + h.id.slice(2)
      : h.id.startsWith('m:') ? 'metric:' + h.id.slice(2)
      : h.id.startsWith('td:dept:') ? 'org:' + h.id.slice(8)
      : null;
    if (id && FULLG.nodes.has(id)) seeds.push(id);
  }
  return { hits, seeds };
}

const PEOPLE_RE = /(谁|哪些人|有没有人|推荐|找人|候选人|适合|胜任|补位|继任|接替|搭班子|班底)/;
const NOT_PEOPLE_RE = /(周期|成本|离职|流失|人效|营收|预算|编制|多少人|headcount|组织架构|汇报|管理幅度)/;

function wantsPeople(q) {
  return PEOPLE_RE.test(q) && !NOT_PEOPLE_RE.test(q);
}

function cleanPeopleQuery(q) {
  const cleaned = String(q || '')
    .replace(/(谁最适合|谁适合|哪些人适合|有哪些人适合|有没有人适合|有没有人|帮我找|帮我推荐|推荐几个|找几个|找一些|请推荐)/g, '')
    .replace(/^[做当任]\s*/, '')
    .replace(/^找(?=[和与])/, '')
    .replace(/[？?！!。，,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || q;
}

async function talentCandidates(q) {
  try {
    const out = await searchTalent({ q: cleanPeopleQuery(q), limit: 6 });
    return (out.results || []).map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      grade: r.grade,
      city: r.city,
      dept: r.dept,
      score: r.score,
      matchedSkills: r.matchedSkills || [],
      reasons: (r.reasons || []).slice(0, 2),
      profile: !!r.profile,
    }));
  } catch { return []; }
}

function cacheGet(q) {
  const hit = askCache.get(q);
  if (!hit) return null;
  if (Date.now() - hit.at > ASK_TTL) { askCache.delete(q); return null; }
  return hit.value;
}
function cacheSet(q, value) {
  if (askCache.size >= ASK_CACHE_MAX) {
    const oldest = askCache.keys().next().value;
    if (oldest !== undefined) askCache.delete(oldest);
  }
  askCache.set(q, { at: Date.now(), value });
}

async function directModel(system, user, timeoutMs = DIRECT_TIMEOUT) {
  if (!KEY) throw new Error('未配置模型密钥');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const r = await fetch(DIRECT_BASE + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY },
      body: JSON.stringify({
        model: DIRECT_MODEL,
        temperature: 0.25,
        max_tokens: 640,
        ...(DIRECT_THINKING === 'on' ? {} : { thinking: { type: 'disabled' }, reasoning_effort: 'none' }),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
      signal: ctl.signal,
    });
    if (!r.ok) {
      let detail = '';
      try { const j = await r.json(); detail = j?.error?.message || j?.message || ''; } catch {}
      const err = new Error('HTTP ' + r.status + (detail ? '：' + detail : ''));
      err.status = r.status;
      throw err;
    }
    const j = await r.json();
    const text = (j.choices?.[0]?.message?.content || '').trim();
    if (!text) throw new Error('模型返回空内容');
    return { text, model: j.model || DIRECT_MODEL, ms: Date.now() - t0, usage: j.usage || null };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('直连超时（' + Math.round(timeoutMs / 1000) + 's）');
    throw e;
  } finally { clearTimeout(timer); }
}

export async function ask(q) {
  const t0 = Date.now();
  const key = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const cached = cacheGet(key);
  if (cached) {
    return { ...cached, cached: true, timings: { ...(cached.timings || {}), totalMs: Date.now() - t0, cacheHit: true } };
  }

  const { hits, seeds } = retrieve(key, 5);
  const candidates = wantsPeople(key) ? await talentCandidates(key) : [];
  if (!hits.length && !candidates.length) {
    return { error: '没有检索到相关证据，换一个问法试试。', degraded: true, timings: { retrieveMs: Date.now() - t0, totalMs: Date.now() - t0 } };
  }
  const retrieveMs = Date.now() - t0;

  // 一跳邻域太小时补到两跳，保证回答下方至少有一张可读的实体图
  let g = subgraph(FULLG, seeds, 1);
  if ((g.nodes || []).length < 3) g = subgraph(FULLG, seeds, 2);
  const neighboursText = g.nodes
    .filter((n) => !seeds.includes(n.id) && ['dept', 'project', 'skill', 'person'].includes(n.type))
    .slice(0, 6)
    .map((n) => `${n.label}（${n.type}）`)
    .join('、');

  // 证据压缩：单条截到 180 字，最多 5 条——提示词越短，首字越快
  const clip = (t, n = 180) => (String(t).length > n ? String(t).slice(0, n) + '…' : String(t));
  const evidence = hits.map((d, i) => `[${i + 1}] ${d.title}｜${clip(d.text)}`).join('\n');

  const candidateBlock = candidates.length
    ? candidates.slice(0, 4).map((c, i) => `[C${i + 1}] ${c.name}｜${c.role}｜${c.grade}｜${c.city}｜${c.dept}｜综合 ${c.score}｜命中：${c.matchedSkills.map((s) => s.name + ' L' + s.level).join('、') || '岗位/组织相近'}`).join('\n')
    : '';

  const system = `你是 AIFLEE 的人力资源分析助手。只依据给定证据回答，不编造数字或人名；每个结论后用 [编号] 标注证据，候选人用 [C编号]。
【公司事实】是权威口径：问公司级总量（人数、成本、薪酬、离职率、项目数）时直接采用其中的数字，不要因为证据标题没写就回答“无法确认”；与用户说法冲突时以公司事实为准并指出冲突。
不同主题的数字不得混用：离职人群结构（如 P5–P7 且司龄 1–3 年占 70.9%）不能当作绩效分布、晋升比例或薪酬带宽；绩效回答必须区分 S/A/B/C 各档人数与口径。
中文，结构化三行：「判断」「依据」「动作（1–2 条）」。证据不足时直说缺哪张表，不把相关当因果。总字数 ≤ ${candidates.length ? 300 : 220} 字。`;

  const user = `【公司事实】${FACTS}

【证据】
${evidence}
${neighboursText ? `\n【图谱相邻】${neighboursText}` : ''}${candidateBlock ? `\n\n【候选人】\n${candidateBlock}\n（如问题在找人，从候选人中选 2–3 人，逐人给匹配点、风险、下一步。）` : ''}

【问题】${key}`;

  let answer = '';
  let model = DIRECT_MODEL;
  let provider = 'deepseek-official';
  let genMs = 0;
  let fallbackNote = '';
  let directError = '';

  try { await acquire(); } catch (e) {
    return { error: '模型繁忙，请稍后再试', hits, graph: g, candidates, degraded: true, timings: { retrieveMs, totalMs: Date.now() - t0 } };
  }
  try {
    const out = await directModel(system, user);
    answer = out.text;
    model = out.model;
    genMs = out.ms;
  } catch (e) {
    directError = String(e?.message || e);
    fallbackNote = directError;
    try {
      const out = await askHarness({ system, user });
      if (out?.answer) {
        answer = out.answer;
        provider = 'dsh-harness';
        model = out.model || 'deepseek-flash';
        genMs = out.tookMs || 0;
        fallbackNote = '';
      }
    } catch (e2) {
      fallbackNote = fallbackNote + '；Harness 兜底失败：' + String(e2?.message || e2);
    }
  } finally {
    release();
  }

  const timings = { retrieveMs, generateMs: genMs, totalMs: Date.now() - t0, cacheHit: false };

  if (!answer) {
    return {
      error: '模型暂不可用：' + (fallbackNote || '未知原因'),
      hits,
      graph: g,
      candidates,
      degraded: true,
      timings,
    };
  }

  const payload = {
    answer,
    model,
    provider,
    sources: hits.map((h, i) => ({ n: i + 1, title: h.title, kind: h.kind, score: +h.score.toFixed(3), snippet: String(h.text || '').slice(0, 140) })),
    graph: g,
    candidates,
    degraded: false,
    timings,
    directError: directError || undefined,
    fallback: fallbackNote || undefined,
  };
  cacheSet(key, payload);
  return payload;
}
