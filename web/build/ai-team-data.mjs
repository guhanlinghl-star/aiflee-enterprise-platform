#!/usr/bin/env node
/**
 * web/build/ai-team-data.mjs
 * 「AI 人才组队」数据包生成器（唯一写入方）。
 *
 * 运行：node web/build/ai-team-data.mjs（仓库根目录或 web/ 下均可）
 * 输出：web/data/ai-team-data.json、web/data/ai-team-data.js
 *
 * 确定性：不读 Date.now()、不生成随机数；generatedAt 固定为 meta.asOf + 'T00:00:00+08:00'。
 * 只读源数据：web/data/talent-data.json、web/lib/talent-search.mjs(loadTalentIndex)、
 *            output/sim_data/csv/PRJ01/03/07/08/09/18/24/26/33/34、ORG02、web/lib/talent-arena.js。
 *
 * 所有测算公式在函数上方注释：输入 → 公式 → 输出。异常一律 `throw new Error('ai-team-data: ...')`，
 * 不做静默兜底（唯一例外：arena PROJECTS/PEOPLE 解析失败时按契约文末 FALLBACK 表兜底并打印告警）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTalentIndex } from '../lib/talent-search.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const ROOT = path.resolve(WEB, '..');
const CSV_DIR = path.join(ROOT, 'output', 'sim_data', 'csv');
const ARENA_PATH = path.join(WEB, 'lib', 'talent-arena.js');
const OUT_JSON = path.join(WEB, 'data', 'ai-team-data.json');
const OUT_JS = path.join(WEB, 'data', 'ai-team-data.js');

const AS_OF = '2026-10-31';
const GENERATED_AT = `${AS_OF}T00:00:00+08:00`;
const ARENA_MONTH = 6; // 沙盘统一观测点：第 6 个月
const COST_DAYS_PER_MONTH = 21.75; // PRJ08 daily_cost_rate × 21.75 = 月成本（元）
const SUPPLY_COVERAGE = 0.6; // 形态可迁移供给阈值（契约 meta.formulas.supply）

const fail = (msg) => { throw new Error(`ai-team-data: ${msg}`); };
const round = (v, d = 1) => { const p = 10 ** d; return Math.round((Number(v) + Number.EPSILON) * p) / p; };
const round2 = (v) => round(v, 2);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const uniq = (arr) => Array.from(new Set(arr));
const median = (arr) => {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : round((s[mid - 1] + s[mid]) / 2, 1);
};

// ---------------- CSV（RFC4180，PRJ18 含引号字段） ----------------
function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', inQuote = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuote) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else inQuote = false;
      } else field += ch;
    } else if (ch === '"') inQuote = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift();
  if (!header) fail('CSV 为空');
  return rows.filter((r) => r.some((c) => c !== '')).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = r[i] === undefined ? '' : r[i]; });
    return o;
  });
}
function readCsv(name) {
  const p = path.join(CSV_DIR, `${name}.csv`);
  if (!fs.existsSync(p)) fail(`缺少源文件 ${p}`);
  return parseCsv(fs.readFileSync(p, 'utf8'));
}
function groupBy(rows, key) {
  const m = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}
const byDateDesc = (a, b) => (a < b ? 1 : a > b ? -1 : 0);

// ---------------- 读源数据 ----------------
const idx = await loadTalentIndex();
if (!idx || !Array.isArray(idx.people) || !idx.skillMeta) fail('loadTalentIndex() 结构异常');
const SKILLS = new Map(); // code -> {code,name,category}
for (const [code, meta] of idx.skillMeta) SKILLS.set(code, { code, name: meta.name, category: meta.category });
if (SKILLS.size !== 61) fail(`技能表应为 61 项，实际 ${SKILLS.size}`);
function skillOf(code) {
  const s = SKILLS.get(code);
  if (!s) fail(`技能 code 不存在于 talent-data: ${code}`);
  return s;
}

const prj01 = readCsv('PRJ01_dim_project');
const prj03 = readCsv('PRJ03_dim_project_role');
const prj07 = readCsv('PRJ07_fact_project_milestone');
const prj08 = readCsv('PRJ08_fact_project_member');
const prj09 = readCsv('PRJ09_snap_project_fte_monthly');
const prj18 = readCsv('PRJ18_fact_requirement');
const prj24 = readCsv('PRJ24_fact_project_risk');
const prj26 = readCsv('PRJ26_fact_change_request');
const prj33 = readCsv('PRJ33_fact_post_evaluation');
const prj34 = readCsv('PRJ34_snap_project_health_weekly');
const org02 = readCsv('ORG02_dim_org_unit');
if (prj01.length !== 176) fail(`PRJ01 应为 176 行，实际 ${prj01.length}`);
const projectByCode = new Map(prj01.map((r) => [r.project_code, r]));
const orgById = new Map(org02.map((r) => [r.org_id, r]));
const roleById = new Map(prj03.map((r) => [r.role_code, r]));

const gReq = groupBy(prj18, 'project_code');
const gMem = groupBy(prj08, 'project_code');
const gFte = groupBy(prj09, 'project_code');
const gHealth = groupBy(prj34, 'project_code');
const gRisk = groupBy(prj24, 'project_code');
const gMs = groupBy(prj07, 'project_code');
const gCr = groupBy(prj26, 'project_code');
const gPe = groupBy(prj33, 'project_code');

// 人员可用性：在项 = member_status 表示在项 且（actual_leave_date 为空 或 > 快照日）。
// 输入：PRJ08 每人的在场行 → 公式：availability = 1 − min(1, Σ actual_fte/100)；
// 无在项记录（缺工时台账）按 0.5 半可用保守假设（注释即契约口径）。
const activeFteByEmp = new Map();
for (const r of prj08) {
  if (r.member_status !== '在场') continue;
  if (r.actual_leave_date && r.actual_leave_date <= AS_OF) continue;
  const fte = (num(r.actual_fte) || 0) / 100;
  activeFteByEmp.set(r.emp_id, (activeFteByEmp.get(r.emp_id) || 0) + fte);
}
const availabilityOf = (empId) => {
  if (!activeFteByEmp.has(empId)) return 0.5; // 缺工时台账，按半可用保守假设
  return round2(clamp(1 - Math.min(1, activeFteByEmp.get(empId)), 0, 1));
};

// 职级月成本：PRJ08 在场成员 daily_cost_rate 的职级均值 × 21.75 / 10000 → 万元/月。
const gradeCostWan = (() => {
  const acc = new Map();
  for (const r of prj08) {
    if (r.member_status !== '在场') continue;
    const g = r.job_grade_at_join;
    if (!g) continue;
    const rate = num(r.daily_cost_rate);
    if (rate === null) continue;
    if (!acc.has(g)) acc.set(g, { n: 0, sum: 0 });
    const a = acc.get(g); a.n++; a.sum += rate;
  }
  const m = new Map();
  for (const [g, a] of acc) m.set(g, round((a.sum / a.n) * COST_DAYS_PER_MONTH / 10000, 2));
  return m;
})();

// 组织邻近代数：用 talent-data 的 deptPathIds（与 ORG02 同 id 体系），最多上溯 2 级。
const deptById = new Map(idx.departments.map((d) => [d.id, d]));
function ancestors(deptId, maxDepth = 2) {
  const out = new Set();
  let cur = deptId;
  for (let i = 0; i <= maxDepth && cur; i++) {
    if (cur !== 'ORG0001') out.add(cur);
    const d = deptById.get(cur) || orgById.get(cur);
    cur = d ? (d.parentId || '') : '';
    if (!cur) break;
  }
  return out;
}

// ---------------- FALLBACK（契约文末；解析失败时的兜底） ----------------
const FALLBACK_TEAMS = [
  { id: 'recommend', name: '星图推荐重构', team: '星图先锋队', strategy: '增长与体验', roles: ['算法', '后端', '数据'], demand: [2, 2.5, 3, 3, 3, 2.5, 2, 2, 1, 0, 0, 0], start: 1, end: 9 },
  { id: 'console', name: '增长实验工作台', team: '增长实验队', strategy: '增长与体验', roles: ['前端', '后端', '测试'], demand: [0, 0, 1.5, 2, 2, 2.5, 2.5, 3, 3, 2.5, 2, 1.5], start: 3, end: 12 },
  { id: 'copilot', name: '研发智能助手', team: '智能助手攻坚队', strategy: '智能化突破', roles: ['算法', '前端', '后端'], demand: [0, 1.5, 2, 2.5, 3, 3, 3, 2.5, 2.5, 2, 2, 1.5], start: 2, end: 12 },
  { id: 'customer', name: '智能客服 2.0', team: '客服突击队', strategy: '智能化突破', roles: ['后端', '算法', '测试'], demand: [1.5, 2, 2.5, 3, 3, 2.5, 2, 1, 0, 0, 0, 0], start: 1, end: 8 },
  { id: 'data', name: '数据中台升级', team: '数据基石队', strategy: '技术底座', roles: ['数据', '后端', '测试'], demand: [2, 2.5, 3, 3, 2.5, 2, 1.5, 1.5, 1.5, 1.5, 1, 1], start: 1, end: 12 },
  { id: 'cloud', name: '云原生可靠性', team: '云盾保障队', strategy: '技术底座', roles: ['运维', '后端', '测试'], demand: [1.5, 1.5, 2, 2, 2, 2.5, 2.5, 2, 2, 2, 1.5, 1.5], start: 1, end: 12 },
];
const FALLBACK_HOME = { recommend: 2, console: 2, copilot: 2, customer: 2, data: 2, cloud: 2 };
const STRATEGY_NAME = { growth: '增长与体验', intelligence: '智能化突破', foundation: '技术底座' };

// ---------------- 解析 talent-arena.js（只读） ----------------
function sliceBalanced(src, startIdx, open, close) {
  // 从 open 处开始做括号配对（跳过字符串内的括号）
  let depth = 0, quote = '';
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return src.slice(startIdx, i + 1);
    }
  }
  return null;
}
function extractLiteral(src, anchor, open, close) {
  const at = src.indexOf(anchor);
  if (at < 0) fail(`arena 解析失败：找不到 ${anchor}`);
  // anchor 以开括号结尾（如 `const PROJECTS = [`），直接从 anchor 的末字符开始配对，
  // 否则会跳到字面量内部的第一个括号，静默解析出错误数据。
  let start = at + anchor.length - 1;
  if (src[start] !== open) start = src.indexOf(open, at + anchor.length);
  if (start < 0) fail(`arena 解析失败：${anchor} 后无 ${open}`);
  const lit = sliceBalanced(src, start, open, close);
  if (!lit) fail(`arena 解析失败：${anchor} 括号不闭合`);
  return lit;
}
function ariaErr(why) {
  console.warn(`[ai-team-data] WARN 解析 talent-arena.js 失败（${why}），PROJECTS/PEOPLE 使用契约兜底表。`);
}

let ARENA_TEAMS = FALLBACK_TEAMS;
let ARENA_PEOPLE = [];
let ARENA_SKILL_LV = {};
let ARENA_NEEDS = {};
let arenaParsed = false;
const arenaSrc = fs.readFileSync(ARENA_PATH, 'utf8');
try {
  const projectsLit = extractLiteral(arenaSrc, 'const PROJECTS = [', '[', ']');
  const peopleLit = extractLiteral(arenaSrc, 'const PEOPLE = [', '[', ']');
  const skillLit = extractLiteral(arenaSrc, 'const SKILL_LV = {', '{', '}');
  const needsLit = extractLiteral(arenaSrc, 'const NEEDS = {', '{', '}');
  ARENA_TEAMS = (0, eval)(`(${projectsLit})`);
  const rawPeople = (0, eval)(`(${peopleLit})`);
  ARENA_PEOPLE = rawPeople.map((p) => ({ id: p[0], name: p[1], role: p[2], level: p[3], skills: p[4], home: p[5], from: p[6], to: p[7] }));
  ARENA_SKILL_LV = (0, eval)(`(${skillLit})`);
  ARENA_NEEDS = (0, eval)(`(${needsLit})`);
  if (ARENA_TEAMS.length !== 6) throw new Error(`PROJECTS 应为 6 条，实际 ${ARENA_TEAMS.length}`);
  if (ARENA_PEOPLE.length !== 12) throw new Error(`PEOPLE 应为 12 条，实际 ${ARENA_PEOPLE.length}`);
  if (!ARENA_TEAMS.every((t) => Array.isArray(t.demand) && t.demand.length === 12)) throw new Error('PROJECTS demand 非 12 月数组');
  if (Object.keys(ARENA_NEEDS).length !== 6) throw new Error('NEEDS 应覆盖 6 支编队');
  arenaParsed = true;
} catch (err) {
  // 契约：PROJECTS 解析失败不能构建失败 → 用兜底表；但健康度/技能覆盖依赖 SKILL_LV/NEEDS，
  // 缺失时无法诚实计算，显式失败而不是编造。
  ariaErr(err.message);
  ARENA_TEAMS = FALLBACK_TEAMS;
  ARENA_PEOPLE = [];
  if (!Object.keys(ARENA_SKILL_LV).length || !Object.keys(ARENA_NEEDS).length) {
    fail(`arena SKILL_LV/NEEDS 解析失败且无契约兜底，无法计算沙盘健康度：${err.message}`);
  }
}

// ---------------- 9 形态定义 ----------------
const FORM_DEFS = [
  {
    id: 'fde', name: 'FDE 前置交付工程师', en: 'Forward Deployed Engineer', family: 'delivery',
    tagline: '扎在客户现场，把 AI 变成能验收的结果。',
    mission: '在客户现场完成问题定义、方案共创与上线落地，对首价值时间与验收结果负责。',
    responsibilities: [
      '驻场访谈业务干系人，把模糊诉求收敛成可验收的问题清单',
      '用客户真实数据搭最小可用原型，四周内跑出可见效果',
      '定义验收口径与回滚方案，守住上线质量底线',
      '把现场知识沉淀成可复用的交付资产，而不是一次性项目',
    ],
    capabilities: [['SK_PMO_0803', 0.34, 3], ['SK_BIZ_0902', 0.26, 3], ['SK_SOFT_1001', 0.22, 3], ['SK_PMO_0802', 0.18, 3]],
    unobservable: ['客户现场驻场', '方案共创与价值假设', '客户关系与商务推进'],
    deliverables: ['现场诊断报告与价值假设', '可运行的原型或灰度版本', '验收清单与知识转移文档'],
    metrics: [{ name: '首价值时间', target: '≤ 4 周' }, { name: '验收一次通过率', target: '≥ 80%' }],
    interfaces: { up: '交付负责人 / 客户成功', down: 'AI 应用、评测、平台形态' },
    misfit: ['把 FDE 当外包实施，只做配置不改方案', '没有现场授权，无法承诺范围', '只懂技术、不愿面对客户'],
    grade: { min: 'P5', max: 'P8' }, color: '#4f7cff', icon: 'fde',
    closestRoles: ['实施顾问', '项目经理'],
    needUnobservable: ['客户现场驻场', '客户关系与商务推进'],
  },
  {
    id: 'ai-app', name: 'AI 应用工程师', en: 'AI Application Engineer', family: 'build',
    tagline: '把模型能力接进业务流程，跑得稳比跑得炫重要。',
    mission: '在既有系统里集成模型与检索能力，交付可运维、可回滚的 AI 应用。',
    responsibilities: ['设计 RAG / 工具调用链路并做失败兜底', '把检索、Prompt、后处理拆成可测试模块', '与平台协作完成灰度、监控与回滚', '沉淀可复用的应用模板'],
    capabilities: [['SK_ENG_0001', 0.32, 3], ['SK_DAT_0306', 0.30, 3], ['SK_DAT_0307', 0.22, 2], ['SK_PRD_0701', 0.16, 2]],
    unobservable: ['真实业务流量下的效果', '线上事故处置经验'],
    deliverables: ['可灰度的 AI 应用服务', '检索与调用链路设计说明', '回滚与降级预案'],
    metrics: [{ name: '首版上线周期', target: '≤ 6 周' }, { name: 'P95 时延', target: '≤ 3 秒' }],
    interfaces: { up: '技术负责人', down: '平台、评测' },
    misfit: ['只做 Demo 不管线上', '把模型当黑盒、不设兜底'],
    grade: { min: 'P4', max: 'P7' }, color: '#12b886', icon: 'app',
    closestRoles: ['开发工程师', '算法工程师'],
    needUnobservable: ['真实业务流量下的效果', '线上事故处置经验'],
  },
  {
    id: 'agent', name: 'Agent 编排工程师', en: 'Agent Orchestration Engineer', family: 'build',
    tagline: '让多步任务自己跑完，而不是一步一问。',
    mission: '设计多智能体与工具编排，把长流程任务拆成可观测、可恢复的步骤。',
    responsibilities: ['拆解任务图并定义工具边界', '处理上下文、记忆与失败重试', '为 Agent 行为建立轨迹与审计', '与控制面、平台对接运行态'],
    capabilities: [['SK_DAT_0305', 0.34, 3], ['SK_DAT_0306', 0.30, 3], ['SK_DAT_0307', 0.22, 2], ['SK_BAC_0101', 0.14, 2]],
    unobservable: ['长流程任务的稳定性', '工具生态与权限边界'],
    deliverables: ['任务编排图与工具清单', '可回放的执行轨迹', '异常恢复策略'],
    metrics: [{ name: '任务完成率', target: '≥ 85%' }, { name: '平均人工接管次数', target: '≤ 0.3 次/任务' }],
    interfaces: { up: '产品负责人 / 技术负责人', down: '平台、安全' },
    misfit: ['把 Agent 当聊天机器人', '流程不可观测、出错无法定位'],
    grade: { min: 'P5', max: 'P8' }, color: '#7c5cff', icon: 'agent',
    closestRoles: ['算法工程师', '开发工程师'],
    needUnobservable: ['长流程任务的稳定性', '工具生态与权限边界'],
  },
  {
    id: 'model', name: '模型训练与调优工程师', en: 'Model Engineer', family: 'build',
    tagline: '把通用模型调成懂业务的模型。',
    mission: '负责领域继续预训练、微调与效果评估，对指标达标与训练成本负责。',
    responsibilities: ['构建训练与评测数据管线', '设计微调、对齐与消融实验', '做离线与在线指标归因', '控制训练与推理成本'],
    capabilities: [['SK_DAT_0305', 0.38, 3], ['SK_DAT_0304', 0.28, 3], ['SK_ENG_0001', 0.20, 3], ['SK_DAT_0308', 0.14, 2]],
    unobservable: ['领域语料质量', '算力供给稳定性'],
    deliverables: ['模型卡与实验报告', '可复现的训练配置', '上线模型与回滚版本'],
    metrics: [{ name: '离线指标提升', target: '≥ 5%' }, { name: '单次训练成本', target: '≤ 预算 90%' }],
    interfaces: { up: '算法负责人', down: '数据、评测、平台' },
    misfit: ['只堆数据不看评测', '训练不可复现、版本失控'],
    grade: { min: 'P6', max: 'P9' }, color: '#e8590c', icon: 'model',
    closestRoles: ['算法工程师', '数据工程师'],
    needUnobservable: ['领域语料质量', '算力供给稳定性'],
  },
  {
    id: 'ai-pm', name: 'AI 产品经理', en: 'AI Product Manager', family: 'define',
    tagline: '先定义什么值得做，再决定怎么做。',
    mission: '把业务问题翻译成 AI 可解的问题，定义验收标准与优先级。',
    responsibilities: ['做用户研究与需求分析，砍掉伪 AI 需求', '写清验收口径与失败边界', '组织灰度与效果复盘', '协调业务、算法与交付'],
    capabilities: [['SK_PRD_0701', 0.40, 2], ['SK_PRD_0703', 0.32, 2], ['SK_PMO_0801', 0.28, 2]],
    unobservable: ['业务方真实付费意愿', '组织内部推动力'],
    deliverables: ['AI 需求规格与验收标准', '优先级与范围基线', '灰度复盘报告'],
    metrics: [{ name: '需求返工率', target: '≤ 15%' }, { name: '上线后采纳率', target: '≥ 60%' }],
    interfaces: { up: '业务负责人', down: '算法、交付、评测' },
    misfit: ['把 AI 当万能锤', '只写功能不写验收'],
    grade: { min: 'P5', max: 'P8' }, color: '#0ca678', icon: 'pm',
    closestRoles: ['产品负责人', '项目经理'],
    needUnobservable: ['业务方真实付费意愿', '组织内部推动力'],
  },
  {
    id: 'data-eval', name: '数据与评测工程师', en: 'Data & Evaluation Engineer', family: 'assure',
    tagline: '没有评测集，就没有 AI 交付。',
    mission: '构建评测集与数据基线，用可复现的指标判断 AI 是否真的更好。',
    responsibilities: ['从真实需求里抽评测样本', '维护离线评测与回归集', '做 A/B 实验与显著性判断', '盯数据质量与标注一致性'],
    capabilities: [['SK_PRD_0705', 0.34, 3], ['SK_DAT_0309', 0.30, 3], ['SK_QAS_0501', 0.22, 2], ['SK_DAT_0301', 0.14, 2]],
    unobservable: ['业务标注资源', '线上真实分布漂移'],
    deliverables: ['评测集与标注规范', '基线与对比报告', '回归测试流水线'],
    metrics: [{ name: '评测覆盖率', target: '≥ 80% 验收项' }, { name: '回归缺陷漏出率', target: '≤ 5%' }],
    interfaces: { up: 'AI 产品经理 / 技术负责人', down: '知识、应用、平台' },
    misfit: ['拿训练集当评测集', '只看均值不看长尾'],
    grade: { min: 'P4', max: 'P7' }, color: '#f59f00', icon: 'eval',
    closestRoles: ['测试工程师', '数据工程师'],
    needUnobservable: ['业务标注资源', '线上真实分布漂移'],
  },
  {
    id: 'platform', name: 'AI 平台工程师', en: 'AI Platform Engineer', family: 'build',
    tagline: '让每个 AI 应用都能被部署、被观测、被回滚。',
    mission: '提供模型服务、评测流水线与运行观测，降低 AI 交付的重复建设。',
    responsibilities: ['维护模型服务与推理网关', '搭 CI/CD 与灰度发布', '做可观测性与成本看板', '制定多租户与配额策略'],
    capabilities: [['SK_OPS_0401', 0.30, 3], ['SK_OPS_0402', 0.28, 3], ['SK_OPS_0406', 0.24, 2], ['SK_OPS_0404', 0.18, 2]],
    unobservable: ['GPU 资源调度实况', '跨云网络时延'],
    deliverables: ['模型服务与发布流水线', '观测看板与告警', '资源配额与成本报告'],
    metrics: [{ name: '发布成功率', target: '≥ 99%' }, { name: '单位推理成本', target: '季度下降 10%' }],
    interfaces: { up: '技术负责人', down: '应用、模型、安全' },
    misfit: ['平台做完没人用', '只管资源不管成本'],
    grade: { min: 'P5', max: 'P8' }, color: '#1c7ed6', icon: 'platform',
    closestRoles: ['运维工程师', '开发工程师'],
    needUnobservable: ['GPU 资源调度实况', '跨云网络时延'],
  },
  {
    id: 'sec', name: 'AI 安全与合规工程师', en: 'AI Security & Compliance Engineer', family: 'assure',
    tagline: '先划红线，再谈效率。',
    mission: '负责数据分级、模型安全与合规评审，对上线红线与审计证据负责。',
    responsibilities: ['做数据分类分级与出境评估', '评审提示注入、越权与泄露风险', '准备等保与审计材料', '建安全事件响应预案'],
    capabilities: [['SK_SEC_0602', 0.40, 2], ['SK_SEC_0603', 0.34, 2], ['SK_SEC_0601', 0.26, 2]],
    unobservable: ['监管口径变化', '客户合同中的特殊条款'],
    deliverables: ['安全评审意见', '分级清单与整改项', '审计证据包'],
    metrics: [{ name: '高危问题关闭率', target: '100%' }, { name: '评审一次通过率', target: '≥ 85%' }],
    interfaces: { up: '合规负责人 / 技术负责人', down: '平台、数据、交付' },
    misfit: ['上线前才拉安全进来', '只签字不给整改路径'],
    grade: { min: 'P5', max: 'P8' }, color: '#e03131', icon: 'sec',
    closestRoles: ['运维工程师', '技术负责人'],
    needUnobservable: ['监管口径变化', '客户合同中的特殊条款'],
  },
  {
    id: 'knowledge', name: '知识与数据治理工程师', en: 'Knowledge Engineer', family: 'assure',
    tagline: '知识库的质量，决定 AI 回答的上限。',
    mission: '负责知识抽取、清洗、切分与更新机制，让检索结果可追溯、可维护。',
    responsibilities: ['建知识入库与版本流程', '做文档切分、去重与权限对齐', '维护检索效果与召回评估', '治理过期与冲突内容'],
    capabilities: [['SK_DAT_0307', 0.34, 3], ['SK_DAT_0306', 0.30, 3], ['SK_DAT_0301', 0.22, 2], ['SK_BIZ_0903', 0.14, 2]],
    unobservable: ['文档权限的细粒度控制', '业务专家的隐性知识'],
    deliverables: ['知识库与更新流程', '检索质量报告', '权限与过期治理清单'],
    metrics: [{ name: '召回准确率', target: '≥ 90%' }, { name: '知识过期率', target: '≤ 10%' }],
    interfaces: { up: 'AI 产品经理', down: '评测、平台' },
    misfit: ['一次性灌库、不做更新', '忽略权限与版本'],
    grade: { min: 'P4', max: 'P7' }, color: '#5f3dc4', icon: 'knowledge',
    closestRoles: ['数据工程师', '产品负责人'],
    needUnobservable: ['文档权限的细粒度控制', '业务专家的隐性知识'],
  },
];

const FAMILY_NAME = { delivery: '交付', build: '构建', define: '定义', assure: '保障' };
const FORMS = FORM_DEFS.map((f) => {
  if (!Object.values(FAMILY_NAME).includes(FAMILY_NAME[f.family])) fail(`形态 ${f.id} family 非法`);
  const caps = f.capabilities.map(([code, weight, minLevel]) => {
    const s = skillOf(code);
    return { code, name: s.name, weight, minLevel };
  });
  const wsum = sum(caps.map((c) => c.weight));
  if (Math.abs(wsum - 1) > 1e-9) fail(`形态 ${f.id} 能力权重和 ${wsum} ≠ 1`);
  return { ...f, capabilities: caps };
});
const FORM_BY_ID = new Map(FORMS.map((f) => [f.id, f]));
const FORM_IDS = ['fde', 'ai-app', 'agent', 'model', 'ai-pm', 'data-eval', 'platform', 'sec', 'knowledge'];
if (FORMS.length !== 9 || FORM_IDS.some((id, i) => FORMS[i].id !== id)) fail('9 形态 id 顺序不符合契约');

/**
 * 形态可迁移供给
 * 输入：3000 人的技能等级（loadTalentIndex，level = certified||manager||self）
 * 公式：coverage = Σ w_i × min(1, level_i / minLevel_i)；coverage ≥ 0.60 记为可迁移
 * 输出：{people, certified, coverageAvg}；certified = 供给人群中至少 1 项能力 certifiedLevel≠null 的人数
 */
const FORM_SUPPLY = new Map();
for (const form of FORMS) {
  const caps = form.capabilities;
  const pool = [];
  for (const p of idx.people) {
    const lv = new Map(p.skills.map((s) => [s.code, s]));
    let cov = 0;
    let cert = false;
    for (const c of caps) {
      const s = lv.get(c.code);
      const level = s ? s.level : 0;
      cov += c.weight * Math.min(1, level / c.minLevel);
      if (s && s.certified > 0) cert = true;
    }
    cov = round2(cov);
    if (cov >= SUPPLY_COVERAGE) pool.push({ p, cov, cert });
  }
  const grade0 = form.grade;
  const inBand = pool.filter((x) => inGrade(x.p.grade, grade0));
  FORM_SUPPLY.set(form.id, {
    people: pool.length,
    certified: pool.filter((x) => x.cert).length,
    coverageAvg: pool.length ? round2(sum(pool.map((x) => x.cov)) / pool.length) : 0,
    inGrade: inBand.length,
  });
}
function inGrade(grade, band) {
  const rank = gradeRank(grade);
  return rank >= gradeRank(band.min) && rank <= gradeRank(band.max);
}
function gradeRank(g) {
  const s = String(g || '');
  if (/^P\d+$/.test(s)) return Number(s.slice(1));
  if (/^M\d+$/.test(s)) return 10 + Number(s.slice(1));
  return 0;
}
function nearestGrade(g) { // 取职级带上人数最多的职级，用于成本估算
  let best = null, bestN = -1;
  for (let r = gradeRank(g.min); r <= gradeRank(g.max); r++) {
    const label = r <= 9 ? `P${r}` : `M${r - 10}`;
    const n = idx.people.filter((p) => p.grade === label).length;
    if (n > bestN) { bestN = n; best = label; }
  }
  return best;
}
function scarcityOf(form) {
  const s = FORM_SUPPLY.get(form.id);
  const level = s.people >= 40 ? '低' : s.people >= 15 ? '中' : s.people >= 5 ? '高' : '极高';
  return {
    level, supply: s.people, closestRoles: form.closestRoles,
    note: `技能代理覆盖 ≥ ${SUPPLY_COVERAGE} 的 ${s.people} 人；仅代表标签可迁移，不代表可直接任职。`,
  };
}
const FORM_UNIT_COST = new Map(); // 形态标准席位月成本（万元）
for (const form of FORMS) {
  const g = nearestGrade(form.grade);
  const c = gradeCostWan.get(g);
  if (c === undefined) fail(`PRJ08 缺少职级 ${g} 的日均成本，无法估算 ${form.id} 席位成本`);
  FORM_UNIT_COST.set(form.id, c);
}

// ---------------- 6 组队模板 ----------------
/**
 * 组队模板月成本
 * 输入：composition 的形态与人数、forms[].grade 代表职级、PRJ08 职级日均成本
 * 公式：monthlyCostWan = round(Σ count_i × (日均成本_grade × 21.75 / 10000), 1)
 * 输出：teamForms[].monthlyCostWan（万元/月，标准席位口径）
 */
const TEAM_FORM_DEFS = [
  {
    id: 'fde-spearhead', name: 'FDE 尖刀组', en: 'FDE Spearhead',
    tagline: '一个小队，四周内把价值放到客户桌上。',
    composition: [['fde', 1, '组长，驻场'], ['ai-app', 1, '应用集成'], ['data-eval', 1, '评测基线']],
    fitTypes: ['客户定制', '合规改造'], fitWhen: '需求不确定、需要现场共创、要快速看到价值。', notFit: '平台长期建设、纯训练与预研。',
    ttfv: { min: 3, max: 5, unit: '周' }, costBand: '中',
    risks: ['现场授权不清，FDE 退化成外包实施', '客户数据拿不到，原型验证停摆', '小队撤离后能力没留在客户侧'],
    kpis: ['首价值时间 ≤ 4 周', '验收一次通过率 ≥ 80%', '现场知识回流 ≥ 3 条/项目'],
  },
  {
    id: 'ai-delivery', name: 'AI 交付混合组', en: 'AI Delivery Mix',
    tagline: '交付、应用、Agent、评测各一人，覆盖从现场到上线。',
    composition: [['fde', 1, '现场负责人'], ['ai-app', 1, '应用与 RAG'], ['agent', 1, '流程编排'], ['data-eval', 1, '评测与回归']],
    fitTypes: ['客户定制', '自研产品', '数据治理'], fitWhen: '既要现场交付，又要把 AI 能力真正接进系统。', notFit: '只需单人支持的小项目、纯合规评审。',
    ttfv: { min: 4, max: 6, unit: '周' }, costBand: '中',
    risks: ['四个角色到位节奏不一致，现场空转', 'Agent 稳定性不足，人工接管成本反升'],
    kpis: ['首价值时间 ≤ 6 周', '上线后采纳率 ≥ 60%', '回归缺陷漏出率 ≤ 5%'],
  },
  {
    id: 'platform-mix', name: '平台混编组', en: 'Platform Mix',
    tagline: '平台打底、应用落地、安全守线。',
    composition: [['platform', 1, '平台与发布'], ['ai-app', 1, '应用集成'], ['agent', 1, '编排与工具'], ['sec', 0.5, '安全评审兼职']],
    fitTypes: ['基础设施', '数据治理', '战略攻坚'], fitWhen: '要建可复用的 AI 底座，多个应用共用一套运行与评测能力。', notFit: '一次性客户交付、需要驻场共创。',
    ttfv: { min: 6, max: 10, unit: '周' }, costBand: '中',
    risks: ['平台能力建完没人用', 'GPU/算力预算未锁定，排期反复'],
    kpis: ['发布成功率 ≥ 99%', '单位推理成本季度降 10%', '接入应用数 ≥ 3'],
  },
  {
    id: 'cocreate', name: '共创小队', en: 'Co-create Squad',
    tagline: '产品、交付、知识三方共创，先把问题定义对。',
    composition: [['ai-pm', 1, '产品定义'], ['fde', 1, '现场验证'], ['knowledge', 1, '知识与数据']],
    fitTypes: ['合规改造', '客户定制', '内部工具'], fitWhen: '问题本身没定义清楚，需要边共创边收敛范围。', notFit: '范围已锁定、只差排期执行的交付。',
    ttfv: { min: 2, max: 4, unit: '周' }, costBand: '中',
    risks: ['共创没有决策人，讨论无法收敛', '知识治理被当成一次性灌库'],
    kpis: ['需求返工率 ≤ 15%', '首价值时间 ≤ 4 周', '范围变更次数 ≤ 2'],
  },
  {
    id: 'model-sprint', name: '模型冲刺组', en: 'Model Sprint',
    tagline: '训练、评测、平台三线并行，八周见指标。',
    composition: [['model', 1, '训练与调优'], ['data-eval', 1, '评测集与回归'], ['platform', 0.5, '训练/推理平台兼职']],
    fitTypes: ['技术预研', '战略攻坚', '自研产品'], fitWhen: '核心不确定性在模型效果与训练成本，需要快速实验迭代。', notFit: '客户现场交付、合规签字类项目。',
    ttfv: { min: 6, max: 8, unit: '周' }, costBand: '高',
    risks: ['算力排队导致实验周期翻倍', '评测集与线上分布不一致，指标虚高'],
    kpis: ['离线指标提升 ≥ 5%', '单次训练成本 ≤ 预算 90%', '实验可复现率 100%'],
  },
  {
    id: 'lean-fde', name: '轻量 FDE', en: 'Lean FDE',
    tagline: '一个人先顶上去，验证值得再扩编。',
    composition: [['fde', 1, '单人驻场/远程支持']],
    fitTypes: ['内部工具', '客户定制'], fitWhen: '预算有限，先验证价值假设再决定是否扩编。', notFit: '需要算法训练、平台建设或多系统集成的项目。',
    ttfv: { min: 2, max: 4, unit: '周' }, costBand: '低',
    risks: ['单点依赖，人员一变动项目停摆', '能力边界外的问题被迫硬接'],
    kpis: ['首价值时间 ≤ 4 周', '验证通过后再扩编比例 ≥ 50%'],
  },
];
const TEAM_FORMS = TEAM_FORM_DEFS.map((t) => {
  const composition = t.composition.map(([formId, count, note]) => {
    if (!FORM_BY_ID.has(formId)) fail(`组队模板 ${t.id} 引用了不存在的形态 ${formId}`);
    return { formId, count, fte: count, note };
  });
  const fte = round(sum(composition.map((c) => c.fte)), 1);
  const monthlyCostWan = round(sum(composition.map((c) => c.count * FORM_UNIT_COST.get(c.formId))), 1);
  const size = { min: Math.ceil(fte), max: Math.ceil(fte), typical: Math.ceil(fte) };
  return {
    id: t.id, name: t.name, en: t.en, tagline: t.tagline, size, composition, fte,
    fitTypes: t.fitTypes, fitWhen: t.fitWhen, notFit: t.notFit, ttfv: t.ttfv, costBand: t.costBand,
    monthlyCostWan, risks: t.risks, kpis: t.kpis,
  };
});
const TEAM_FORM_BY_ID = new Map(TEAM_FORMS.map((t) => [t.id, t]));
if (TEAM_FORMS.length !== 6) fail('组队模板应为 6 个');

// ---------------- 立项看板：14 个项目 ----------------
/**
 * 选择规则（契约 Project 节）：从 PRJ01 的 active 状态项目里按 project_type 分组，
 * 每种类型取 1–2 个（优先级 P0>P1>P2，其次预算降序），共 12–14 个，覆盖 8 种类型。
 * 本迭代落定 14 个 code（客户定制 2 / 自研 2 / 战略攻坚 2 / 技术预研 2 / 基础设施 2 / 数据治理 2 / 合规改造 1 / 内部工具 1）。
 */
const PROJECT_CODES = [
  'PRJ00103', 'PRJ00113', // 客户定制
  'PRJ00053', 'PRJ00062', // 自研产品
  'PRJ00089', 'PRJ00068', // 战略攻坚
  'PRJ00098', 'PRJ00097', // 技术预研
  'PRJ00042', 'PRJ00048', // 基础设施
  'PRJ00147',             // 内部工具
  'PRJ00163',             // 合规改造
  'PRJ00166', 'PRJ00172', // 数据治理
];
const ACTIVE_STATUS = new Set(['进行中', '已立项', '立项审批中', '延期']);
const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
const SCALE_RANK = { 小: 0, 中: 1, 大: 2, 超大: 3 };
const RISK_RANK = { 低: 0, 中: 1, 高: 2, 极高: 3 };

function monthSpan(start, end) {
  // 输入：计划起止日期（YYYY-MM-DD）→ 公式：含首尾的自然月数 → 输出：{start:'YYYY-MM', end, months}
  if (!start || !end) return { start: null, end: null, months: null };
  const [ys, ms] = start.split('-').map(Number);
  const [ye, me] = end.split('-').map(Number);
  const months = Math.max(1, (ye - ys) * 12 + (me - ms) + 1);
  return { start: start.slice(0, 7), end: end.slice(0, 7), months };
}
function latestBy(rows, ...keys) {
  if (!rows || !rows.length) return null;
  return rows.slice().sort((a, b) => {
    for (const k of keys) { const c = byDateDesc(a[k] || '', b[k] || ''); if (c) return c; }
    return 0;
  })[0];
}
const isLive = (r) => r.member_status === '在场' && (!r.actual_leave_date || r.actual_leave_date > AS_OF);

/**
 * facts 聚合（全部来自 CSV，禁止手填）
 *
 * 输入：PRJ18 需求行、PRJ08 成员行（member_status=在场 且未离场）、PRJ09 工时快照、
 *       PRJ34 健康周、PRJ07 里程碑、PRJ33 后评价、PRJ24 风险台账
 * 公式：
 *   requirements     = count(PRJ18.project_code = code)
 *   requirementsDone = count(状态 ∈ {已上线,已验收})
 *   changeRate       = count(PRJ26) / requirements（requirements=0 → null；PRJ18.change_count 全表为 0，故改用 PRJ26）
 *   storyPoints      = Σ PRJ18.story_points
 *   actualFte        = Σ PRJ08.actual_fte / 100（仅在场行，保留 2 位）
 *   members          = distinct count(PRJ08.emp_id)（仅在场行）
 *   overtimeRate     = Σ PRJ09.overtime_hours / Σ PRJ09.total_hours（最新快照期，保留 3 位）
 *   health/light     = PRJ34 最新周的 overall_score / health_light
 *   redWeeks         = count(PRJ34.health_light = 红)
 *   milestones       = count(PRJ07)；milestoneHitRate = 按时完成里程碑 / 已完成里程碑（无 → null）
 *   satisfaction/roi = PRJ33 最新一条（本项目无记录 → null，见 dataGaps g11）
 *   riskCount        = count(PRJ24.risk_status ≠ 已关闭)（契约外附加字段，报告列为契约偏差）
 * 输出：facts 对象 + 供拆解/评分复用的 meta（原始行、最新健康周、最新工时期）
 */
function buildFacts(code) {
  const reqs = gReq.get(code) || [];
  const mems = (gMem.get(code) || []).filter(isLive);
  const fteRows = gFte.get(code) || [];
  const healthRows = gHealth.get(code) || [];
  const pms = gMs.get(code) || [];
  const crs = gCr.get(code) || [];
  const pes = gPe.get(code) || [];

  const latestPeriod = fteRows.length ? fteRows.map((r) => r.snapshot_period).sort().at(-1) : null;
  const latestFte = latestPeriod ? fteRows.filter((r) => r.snapshot_period === latestPeriod) : [];
  const hours = sum(latestFte.map((r) => num(r.total_hours) || 0));
  const overtime = sum(latestFte.map((r) => num(r.overtime_hours) || 0));
  const latestHealth = latestBy(healthRows, 'snapshot_week', 'week_start_date');
  const completedMs = pms.filter((r) => ['已达成', '已延期', '已合并', '已取消'].includes(r.milestone_status));
  const onTimeMs = completedMs.filter((r) => (num(r.delay_days) || 0) <= 0);

  return {
    facts: {
      requirements: reqs.length,
      requirementsDone: reqs.filter((r) => ['已上线', '已验收'].includes(r.requirement_status)).length,
      changeRate: reqs.length ? round(crs.length / reqs.length, 3) : null,
      storyPoints: sum(reqs.map((r) => num(r.story_points) || 0)),
      actualFte: round2(sum(mems.map((r) => (num(r.actual_fte) || 0) / 100))),
      members: new Set(mems.map((r) => r.emp_id)).size,
      overtimeRate: hours > 0 ? round(overtime / hours, 3) : null,
      health: latestHealth ? round(num(latestHealth.overall_score), 1) : null,
      healthLight: latestHealth ? latestHealth.health_light : null,
      redWeeks: healthRows.filter((r) => r.health_light === '红').length,
      satisfaction: pes.length ? num(latestBy(pes, 'eval_date', 'eval_base_date').customer_satisfaction) : null,
      roi: pes.length ? num(latestBy(pes, 'eval_date', 'eval_base_date').roi) : null,
      milestones: pms.length,
      milestoneHitRate: completedMs.length ? round(onTimeMs.length / completedMs.length, 3) : null,
      riskCount: (gRisk.get(code) || []).filter((r) => r.risk_status !== '已关闭').length,
    },
    meta: {
      reqs, mems, fteRows, healthRows, pms, crs, pes, latestHealth, latestPeriod,
      risks: gRisk.get(code) || [],
    },
  };
}

/**
 * FDE 适配度（规则评分，非模型预测）
 * 输入：PRJ01 类型/优先级/风险/规模/组织、PRJ18 需求数、PRJ26 变更数、PRJ34 健康度、计划结束日
 * 公式：score = clamp(round(30 + Σ driverScore_i), 0, 100)
 *       driverScore_i = weight_i × 100 × factor_i（8 项权重和 0.70 → 满分 30+70=100）
 * 输出：{score, level, tone, drivers[], verdict, counterpoints[]}
 */
const FDE_DRIVERS = [
  { key: 'type', label: '项目类型', weight: 0.22, factors: { 客户定制: 1, 合规改造: 0.9, 数据治理: 0.8, 战略攻坚: 0.55, 自研产品: 0.5, 基础设施: 0.35, 内部工具: 0.25, 技术预研: 0.2, 市场活动支撑: 0.1 } },
  { key: 'priority', label: '优先级', weight: 0.08, factors: { P0: 1, P1: 0.75, P2: 0.45, P3: 0.2 } },
  { key: 'risk', label: '风险等级', weight: 0.10, factors: { 极高: 1, 高: 0.85, 中: 0.55, 低: 0.25 } },
  { key: 'scale', label: '项目规模', weight: 0.06, factors: { 超大: 1, 大: 0.8, 中: 0.55, 小: 0.3 } },
];
const FDE_TONE = [
  { min: 80, tone: 'strong', level: '强烈建议' },
  { min: 65, tone: 'recommend', level: '建议' },
  { min: 45, tone: 'optional', level: '可选' },
  { min: 0, tone: 'no', level: '不需要' },
];
function fdeFitOf(base, facts, meta, orgName, orgPath) {
  const drivers = [];
  const push = (key, label, weight, factor, value, note) => {
    drivers.push({ key, label, value, weight, points: round(weight * 100 * factor, 1), note });
  };
  const typeFactor = FDE_DRIVERS[0].factors[base.project_type];
  if (typeFactor === undefined) fail(`PRJ01 未知 project_type=${base.project_type}（${base.project_code}）`);
  push('type', '项目类型', 0.22, typeFactor, base.project_type, `PRJ01 project_type=${base.project_type}`);
  push('priority', '优先级', 0.08, FDE_DRIVERS[1].factors[base.priority] ?? 0.2, base.priority, `PRJ01 priority=${base.priority}`);
  const riskOpen = (meta.risks || []).filter((r) => r.risk_status !== '已关闭').length;
  push('risk', '风险等级', 0.10, FDE_DRIVERS[2].factors[base.risk_level] ?? 0.25, base.risk_level,
    `PRJ01 risk_level=${base.risk_level}；PRJ24 未关闭风险 ${riskOpen} 条`);
  push('scale', '项目规模', 0.06, FDE_DRIVERS[3].factors[base.scale_level] ?? 0.3, base.scale_level, `PRJ01 scale_level=${base.scale_level}`);

  const changeRate = facts.changeRate;
  const changeFactor = changeRate === null ? 0.5 : clamp(changeRate / 0.2, 0, 1);
  push('changeRate', '需求变更率', 0.06, changeFactor, changeRate,
    changeRate === null ? 'PRJ18 无需求记录，取中性 0.5' : `${(changeRate * 100).toFixed(1)}%（PRJ26 ${meta.crs.length} 条变更 / PRJ18 ${facts.requirements} 条需求）`);

  const health = facts.health;
  const healthFactor = health === null ? 0.5 : clamp((100 - health) / 100, 0, 1);
  push('health', '项目健康度', 0.10, healthFactor, health,
    health === null ? 'PRJ34 无健康快照，取中性 0.5' : `${health} 分 / ${facts.healthLight}（PRJ34 最新周）`);

  const end = base.planned_end_date || '';
  const delayFactor = base.lifecycle_status === '延期' ? 1 : (end && end < AS_OF ? 0.6 : 0.1);
  push('delay', '延期信号', 0.05, delayFactor, base.lifecycle_status,
    `${base.lifecycle_status}，计划结束 ${end || '未填'}（快照日 ${AS_OF}）`);

  const custFactor = /客户成功|交付实施|销售|商业化/.test(orgPath) ? 1 : 0.2;
  push('customer', '客户属性', 0.03, custFactor, orgName, `org=${base.org_id} ${orgName}（${orgPath}）`);

  const raw = 30 + sum(drivers.map((d) => d.points));
  const score = clamp(Math.round(raw), 0, 100);
  const tone = FDE_TONE.find((t) => score >= t.min);
  const counterpoints = [];
  if (health !== null && health >= 80) counterpoints.push(`健康度 ${health} 分偏高，短期不一定需要驻场介入`);
  if (changeRate !== null && changeRate < 0.05) counterpoints.push(`需求变更率 ${(changeRate * 100).toFixed(1)}% 偏低，范围相对稳定`);
  if (health === null) counterpoints.push('尚无健康度快照，评分里该项按中性 0.5 计');
  if (['技术预研', '内部工具', '基础设施'].includes(base.project_type)) counterpoints.push(`${base.project_type}不直接面对客户现场，FDE 收益有限`);
  const verdict = `${tone.level}：${base.project_type} · ${base.priority} · ${base.scale_level}${facts.health === null ? '（无健康快照）' : `，健康度 ${facts.health}`}，规则分 ${score}/100。`;
  return { score, level: tone.level, tone: tone.tone, drivers, verdict, counterpoints: counterpoints.slice(0, 2) };
}

// ---------------- 任务拆解模板 ----------------
const AI_BAND_NOTE = {
  auto: 'AI 承担 50–70%：任务有评测集或可回滚，AI 产出能自动校验。',
  judge: 'AI 承担 20–40%：需人工判断与现场沟通，AI 只做辅助。',
  human: 'AI 承担 0–15%：合规签字与客户关系不能外包给模型。',
};
const WS_LIB = {
  diagnose: {
    name: '现场诊断与价值对齐', band: 'judge',
    objective: '在客户现场把模糊诉求收敛成可验收的问题，并给出可量化价值假设。',
    deliverable: '诊断报告 + 价值假设 + 首版交付范围',
    tasks: [
      { name: '驻场访谈 3 类关键干系人，产出痛点清单', formId: 'fde', aiLeverage: '中', aiShare: 0.25, fte: 0.5, skills: [['SK_PMO_0803', 3], ['SK_SOFT_1001', 3]], output: '痛点清单（按频次/影响排序）', acceptance: '客户业务负责人确认无重大遗漏' },
      { name: '梳理现有系统与数据流，标注改造边界', formId: 'fde', aiLeverage: '中', aiShare: 0.3, fte: 0.4, skills: [['SK_PMO_0803', 3], ['SK_BIZ_0902', 3]], output: '系统/数据流清单与边界图', acceptance: '技术负责人确认边界' },
      { name: '共创价值假设，估算可量化收益', formId: 'fde', aiLeverage: '低', aiShare: 0.2, fte: 0.3, skills: [['SK_BIZ_0902', 3], ['SK_PMO_0802', 3]], output: '价值假设与收益区间', acceptance: '客户方与 PMO 共同签字' },
      { name: '输出诊断报告与首版交付范围', formId: 'fde', aiLeverage: '中', aiShare: 0.35, fte: 0.3, skills: [['SK_PMO_0803', 3], ['SK_SOFT_1001', 2]], output: '诊断报告', acceptance: '范围进入需求基线' },
    ],
  },
  scope: {
    name: '需求与验收口径', band: 'judge',
    objective: '把立项意图拆成可交付、可验收的需求条目，并冻结一期范围。',
    deliverable: '需求规格 + 验收标准 + 变更基线',
    tasks: [
      { name: '拆解需求并定义每条验收口径', formId: 'ai-pm', aiLeverage: '中', aiShare: 0.3, fte: 0.4, skills: [['SK_PRD_0701', 3], ['SK_SOFT_1001', 3]], output: '需求规格与验收标准', acceptance: '业务负责人逐条确认' },
      { name: '建立范围基线与变更控制机制', formId: 'ai-pm', aiLeverage: '低', aiShare: 0.25, fte: 0.3, skills: [['SK_PMO_0801', 2]], output: '范围基线与变更流程', acceptance: 'PMO 备案' },
      { name: '组织业务方评审并冻结一期范围', formId: 'ai-pm', aiLeverage: '低', aiShare: 0.2, fte: 0.3, skills: [['SK_PRD_0703', 2], ['SK_PMO_0801', 2]], output: '评审纪要与冻结范围', acceptance: '双方负责人签字' },
    ],
  },
  data: {
    name: '数据与评测基线', band: 'auto',
    objective: '先有可复现的评测集与基线，再谈模型效果。',
    deliverable: '评测集 + 基线报告 + 回归脚本',
    tasks: [
      { name: '盘点可用数据与权限，产出缺口清单', formId: 'data-eval', aiLeverage: '高', aiShare: 0.6, fte: 0.4, skills: [['SK_PRD_0705', 3], ['SK_DAT_0301', 2]], output: '数据清单与缺口', acceptance: '数据owner确认可获取' },
      { name: '构建 200 条以上评测集并完成标注', formId: 'data-eval', aiLeverage: '高', aiShare: 0.65, fte: 0.5, skills: [['SK_PRD_0705', 3], ['SK_DAT_0309', 3]], output: '评测集与标注规范', acceptance: '抽样一致性 ≥ 90%' },
      { name: '测基线指标并固化回归脚本', formId: 'data-eval', aiLeverage: '高', aiShare: 0.6, fte: 0.4, skills: [['SK_QAS_0501', 2], ['SK_DAT_0309', 3]], output: '基线报告与回归流水线', acceptance: '可在 CI 一键重跑' },
    ],
  },
  build: {
    name: '核心能力开发', band: 'auto',
    objective: '把模型能力接进业务流程，并保证可观测、可回滚。',
    deliverable: '可灰度服务 + 回滚预案',
    tasks: [
      { name: '搭最小可用链路（检索 + 生成 + 兜底）', formId: 'ai-app', aiLeverage: '高', aiShare: 0.65, fte: 0.6, skills: [['SK_ENG_0001', 3], ['SK_DAT_0306', 3]], output: '可运行链路', acceptance: '端到端跑通 3 条主流程' },
      { name: '接业务系统并加灰度开关', formId: 'ai-app', aiLeverage: '高', aiShare: 0.6, fte: 0.5, skills: [['SK_ENG_0001', 3], ['SK_DAT_0307', 2]], output: '灰度版本', acceptance: '开关可秒级回切' },
      { name: '补齐监控、降级与回滚预案', formId: 'ai-app', aiLeverage: '高', aiShare: 0.55, fte: 0.4, skills: [['SK_OPS_0404', 2], ['SK_ENG_0001', 2]], output: '监控与预案', acceptance: '演练通过一次' },
    ],
  },
  model: {
    name: '模型训练与调优', band: 'auto',
    objective: '用可复现实验把通用模型调到业务可用的指标。',
    deliverable: '模型卡 + 可复现实验 + 上线版本',
    tasks: [
      { name: '构建领域训练/微调数据管线', formId: 'model', aiLeverage: '高', aiShare: 0.6, fte: 0.5, skills: [['SK_DAT_0305', 3], ['SK_DAT_0301', 2]], output: '数据管线与版本', acceptance: '数据可追溯到源' },
      { name: '跑微调与消融实验，产出模型卡', formId: 'model', aiLeverage: '中', aiShare: 0.55, fte: 0.6, skills: [['SK_DAT_0305', 3], ['SK_DAT_0304', 3]], output: '模型卡与实验报告', acceptance: '指标提升可复现' },
      { name: '离线评测达标后做小流量验证', formId: 'model', aiLeverage: '中', aiShare: 0.5, fte: 0.4, skills: [['SK_DAT_0309', 2], ['SK_ENG_0001', 2]], output: '小流量报告', acceptance: '核心指标不劣化' },
    ],
  },
  platform: {
    name: '平台与可观测', band: 'auto',
    objective: '提供可复用、可观测、可计价的 AI 运行底座。',
    deliverable: '服务与发布流水线 + 观测看板',
    tasks: [
      { name: '部署模型服务与推理网关', formId: 'platform', aiLeverage: '高', aiShare: 0.6, fte: 0.5, skills: [['SK_OPS_0401', 3], ['SK_OPS_0402', 3]], output: '推理服务与网关', acceptance: '压测达标' },
      { name: '接入 CI/CD 与灰度发布', formId: 'platform', aiLeverage: '高', aiShare: 0.6, fte: 0.4, skills: [['SK_OPS_0406', 3], ['SK_OPS_0401', 2]], output: '发布流水线', acceptance: '一键回滚演练通过' },
      { name: '建可观测性与成本看板', formId: 'platform', aiLeverage: '高', aiShare: 0.55, fte: 0.4, skills: [['SK_OPS_0404', 3], ['SK_OPS_0405', 2]], output: '看板与告警', acceptance: '成本可按项目归集' },
    ],
  },
  compliance: {
    name: '合规与安全评审', band: 'human',
    objective: '在上线前划清数据与模型红线，留下可审计证据。',
    deliverable: '评审意见 + 整改清单 + 审计包',
    tasks: [
      { name: '数据分类分级与出境评估', formId: 'sec', aiLeverage: '低', aiShare: 0.1, fte: 0.4, skills: [['SK_SEC_0602', 3], ['SK_SEC_0603', 2]], output: '分级清单', acceptance: '合规负责人签字' },
      { name: '模型安全评审（注入/越权/泄露）', formId: 'sec', aiLeverage: '低', aiShare: 0.05, fte: 0.3, skills: [['SK_SEC_0601', 2], ['SK_SEC_0602', 3]], output: '评审意见与整改项', acceptance: '高危项 100% 关闭' },
      { name: '出具评审结论并跟踪整改闭环', formId: 'sec', aiLeverage: '低', aiShare: 0, fte: 0.3, skills: [['SK_SEC_0602', 2]], output: '审计证据包', acceptance: '可对外提供' },
    ],
  },
  launch: {
    name: '上线迁移与运营', band: 'judge',
    objective: '把系统切到生产并让业务真正用起来。',
    deliverable: '上线方案 + 培训 + 运营机制',
    tasks: [
      { name: '制定上线与回滚方案', formId: 'fde', aiLeverage: '中', aiShare: 0.35, fte: 0.3, skills: [['SK_PMO_0803', 2], ['SK_PMO_0802', 2]], output: '上线方案', acceptance: '变更评审通过' },
      { name: '灰度发布并完成业务验证', formId: 'fde', aiLeverage: '中', aiShare: 0.3, fte: 0.4, skills: [['SK_BIZ_0902', 2], ['SK_QAS_0501', 2]], output: '灰度报告', acceptance: '业务指标达标' },
      { name: '培训与知识转移', formId: 'fde', aiLeverage: '中', aiShare: 0.25, fte: 0.3, skills: [['SK_SOFT_1001', 2], ['SK_BIZ_0902', 2]], output: '培训材料与移交单', acceptance: '客户侧可独立操作' },
    ],
  },
  client: {
    name: '客户关系与拓展', band: 'human',
    objective: '管理客户预期，识别二期机会，不把交付做成一次性买卖。',
    deliverable: '客户沟通机制 + 二期机会清单',
    tasks: [
      { name: '客户关系维护与期望管理', formId: 'fde', aiLeverage: '低', aiShare: 0, fte: 0.3, skills: [['SK_BIZ_0902', 2], ['SK_SOFT_1004', 2]], output: '客户沟通纪要', acceptance: '关键干系人满意度不回退' },
      { name: '商务范围确认与二期机会识别', formId: 'fde', aiLeverage: '低', aiShare: 0.05, fte: 0.3, skills: [['SK_SOFT_1004', 2], ['SK_BIZ_0901', 2]], output: '二期机会清单', acceptance: '销售与交付共同确认' },
      { name: '沉淀客户侧成功案例', formId: 'fde', aiLeverage: '低', aiShare: 0.1, fte: 0.2, skills: [['SK_SOFT_1001', 2]], output: '案例材料', acceptance: '可对外复用' },
    ],
  },
  enable: {
    name: '推广与能力沉淀', band: 'judge',
    objective: '让能力留在组织里，而不是留在某个人身上。',
    deliverable: '培训 + 模板 + 采纳率机制',
    tasks: [
      { name: '内部推广与使用培训', formId: 'ai-pm', aiLeverage: '中', aiShare: 0.35, fte: 0.4, skills: [['SK_SOFT_1001', 3], ['SK_BIZ_0901', 2]], output: '培训与答疑记录', acceptance: '覆盖目标用户 80%' },
      { name: '制定采纳率指标与复盘机制', formId: 'ai-pm', aiLeverage: '中', aiShare: 0.3, fte: 0.3, skills: [['SK_PRD_0705', 2], ['SK_PMO_0801', 2]], output: '指标体系与复盘模板', acceptance: '月度可出数' },
      { name: '沉淀可复用模板与规范', formId: 'ai-pm', aiLeverage: '中', aiShare: 0.3, fte: 0.3, skills: [['SK_SOFT_1001', 3], ['SK_PMO_0803', 2]], output: '模板包', acceptance: '至少 2 个项目复用' },
    ],
  },
};
const TYPE_WS = {
  客户定制: ['diagnose', 'scope', 'data', 'build', 'compliance', 'client'],
  自研产品: ['scope', 'build', 'data', 'platform', 'enable'],
  战略攻坚: ['model', 'data', 'build', 'platform', 'compliance'],
  技术预研: ['model', 'data', 'platform', 'scope', 'enable'],
  基础设施: ['platform', 'compliance', 'data', 'launch'],
  数据治理: ['scope', 'data', 'platform', 'compliance', 'launch'],
  合规改造: ['scope', 'compliance', 'data', 'launch', 'enable'],
  内部工具: ['scope', 'build', 'launch', 'enable'],
};

/**
 * 任务级 AI 承担比例（aiShare）分档（契约外附加字段，报告里列为契约偏差）
 * 输入：workstream 模板任务（band: auto|judge|human）+ 该任务 fte
 * 公式：auto aiShare 0.50–0.70（有评测集/可回滚，AI 产出可自动校验）；
 *       judge 0.20–0.40（需人工判断与现场沟通）；human 0–0.15（合规签字/客户关系）
 *       workstream.aiRatio = round(Σ(aiShare×fte) / Σfte, 2)
 * 输出：tasks[].aiShare、workstreams[].aiRatio + aiRatioNote（分档理由一句话）
 */
function buildWorkstreams(project, facts, meta) {
  const keys = TYPE_WS[project.type];
  if (!keys) fail(`项目类型 ${project.type} 没有任务拆解模板`);
  const reqTasks = (meta.reqs || []).slice().sort((a, b) =>
    (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
    || (num(b.story_points) || 0) - (num(a.story_points) || 0)
    || String(a.requirement_id).localeCompare(String(b.requirement_id))
  ).slice(0, 3);
  let tSeq = 0;
  return keys.map((key, wi) => {
    const tpl = WS_LIB[key];
    const tasks = [];
    const mk = (t, src) => {
      tSeq++;
      const skills = t.skills.map(([code, level]) => ({ code, ...skillOf(code), level }));
      if (!skills.length || skills.length > 3) fail(`任务技能数应为 1–3：${t.name}`);
      return {
        id: `t${tSeq}`, name: t.name, source: src.source, requirementId: src.requirementId || null,
        storyPoints: src.storyPoints ?? null, aiLeverage: t.aiLeverage, aiShare: t.aiShare,
        formId: t.formId, roleCode: ROLE_CODE[t.formId] || '',
        fte: t.fte, skills, output: t.output, acceptance: t.acceptance,
        note: src.note || '',
      };
    };
    for (const t of tpl.tasks) tasks.push(mk(t, { source: 'template' }));
    if (key === 'scope') {
      for (const r of reqTasks) {
        tasks.push({
          id: `t${++tSeq}`, name: r.requirement_title, source: 'PRJ18', requirementId: r.requirement_id,
          storyPoints: num(r.story_points), aiLeverage: '中', aiShare: 0.3, formId: 'ai-pm',
          roleCode: 'PR-PO', fte: 0.3,
          skills: [{ code: 'SK_PRD_0701', ...skillOf('SK_PRD_0701'), level: 2 }],
          output: '需求条目与验收口径', acceptance: '业务方确认可验收',
          note: `PRJ18 真实需求 · ${r.requirement_status}`,
        });
      }
      if (tasks.length > 6) fail(`workstream scope 任务超过 6 个（${tasks.length}）`);
    }
    const fteSum = sum(tasks.map((t) => t.fte));
    const aiRatio = round(sum(tasks.map((t) => t.aiShare * t.fte)) / fteSum, 2);
    return { id: `ws${wi + 1}`, name: tpl.name, objective: tpl.objective, deliverable: tpl.deliverable, tasks, aiRatio, aiRatioNote: AI_BAND_NOTE[tpl.band] };
  });
}
const ROLE_CODE = { fde: 'PR-OPS', 'ai-app': 'PR-DEV', agent: 'PR-ALGO', model: 'PR-ALGO', 'ai-pm': 'PR-PO', 'data-eval': 'PR-QA', platform: 'PR-OPSM', sec: 'PR-TL', knowledge: 'PR-DATA' };

// ---------------- 角色槽位与候选人 ----------------
const FORM_SHORT = { fde: 'FDE', 'ai-app': 'AI 应用', agent: 'Agent', model: '模型', 'ai-pm': 'AI 产品', 'data-eval': '评测', platform: '平台', sec: '安全', knowledge: '知识' };
const NEED_TEMPLATE = {
  fde: { title: '现场交付负责人', fte: 1, priority: '必配', mustSkills: [['SK_PMO_0803', 3], ['SK_BIZ_0902', 3], ['SK_SOFT_1001', 2]] },
  'ai-app': { title: 'AI 应用开发工程师', fte: 1, priority: '必配', mustSkills: [['SK_ENG_0001', 3], ['SK_DAT_0306', 3], ['SK_DAT_0307', 2]] },
  agent: { title: 'Agent 编排工程师', fte: 1, priority: '必配', mustSkills: [['SK_DAT_0306', 3], ['SK_DAT_0307', 3], ['SK_BAC_0101', 2]] },
  model: { title: '模型训练与调优工程师', fte: 1, priority: '必配', mustSkills: [['SK_DAT_0305', 3], ['SK_DAT_0304', 3], ['SK_ENG_0001', 3]] },
  'ai-pm': { title: 'AI 产品经理', fte: 1, priority: '必配', mustSkills: [['SK_PRD_0701', 3], ['SK_PRD_0703', 2], ['SK_PMO_0801', 2]] },
  'data-eval': { title: '数据与评测工程师', fte: 1, priority: '必配', mustSkills: [['SK_PRD_0705', 3], ['SK_DAT_0309', 2], ['SK_QAS_0501', 2]] },
  platform: { title: 'AI 平台/SRE 工程师', fte: 1, priority: '必配', mustSkills: [['SK_OPS_0401', 3], ['SK_OPS_0402', 2], ['SK_OPS_0406', 2]] },
  sec: { title: '安全合规工程师', fte: 0.5, priority: '必配', mustSkills: [['SK_SEC_0602', 3], ['SK_SEC_0603', 2], ['SK_SEC_0601', 2]] },
  knowledge: { title: '知识与数据治理工程师', fte: 1, priority: '必配', mustSkills: [['SK_DAT_0306', 3], ['SK_DAT_0307', 2], ['SK_DAT_0301', 2]] },
};
const NEED_POOL = {
  客户定制: ['fde', 'ai-app', 'data-eval', 'ai-pm', 'sec', 'knowledge', 'platform'],
  自研产品: ['ai-pm', 'ai-app', 'agent', 'data-eval', 'platform', 'model', 'knowledge'],
  战略攻坚: ['model', 'data-eval', 'platform', 'agent', 'ai-pm', 'sec', 'knowledge'],
  技术预研: ['model', 'ai-pm', 'data-eval', 'platform', 'ai-app', 'agent', 'knowledge'],
  基础设施: ['platform', 'sec', 'data-eval', 'ai-app', 'ai-pm', 'model', 'knowledge'],
  数据治理: ['data-eval', 'knowledge', 'platform', 'ai-pm', 'sec', 'model', 'ai-app'],
  合规改造: ['sec', 'knowledge', 'data-eval', 'ai-pm', 'fde', 'platform', 'model'],
  内部工具: ['ai-app', 'ai-pm', 'fde', 'platform', 'data-eval', 'knowledge', 'agent'],
};
const PERSON_CANDIDATES = idx.people.filter((p) => {
  const n = String(p.name || '');
  return n && n !== 'null' && n !== 'undefined' && n !== 'NaN';
});
const PERSON_BY_ID = new Map(idx.people.map((p) => [p.id, p]));

/**
 * 候选人匹配
 * 输入：need.mustSkills（code/level）、人员技能等级、职级、组织、PRJ08 可用性
 * 公式：coverage = Σ w_i×min(1, level_i/require_i) / Σ w_i（w 取形态 capabilities 权重）
 *       fit = round(100×(0.55×coverage + 0.15×gradeFit + 0.10×deptNear + 0.20×availability))
 *       gradeFit：职级在带内 1；与带边相邻 1 级 0.6；其余 0.3
 * 输出：每 need 3 名候选人，按 fit 降序（同分按 personId）
 */
function buildCandidates(project, need, used) {
  const form = FORM_BY_ID.get(need.formId);
  const wmap = new Map(form.capabilities.map((c) => [c.code, c.weight]));
  const reqs = need.mustSkills;
  const wsum = sum(reqs.map((r) => wmap.get(r.code) || 0));
  if (wsum <= 0) fail(`need ${need.id} 的技能权重缺失`);
  const scored = [];
  for (const p of PERSON_CANDIDATES) {
    const lv = new Map(p.skills.map((s) => [s.code, s]));
    let cov = 0;
    for (const r of reqs) {
      const s = lv.get(r.code);
      cov += (wmap.get(r.code) || 0) * Math.min(1, (s ? s.level : 0) / r.level);
    }
    cov = cov / wsum;
    const rank = gradeRank(p.grade);
    const lo = gradeRank(need.grade.min), hi = gradeRank(need.grade.max);
    const gradeFit = rank >= lo && rank <= hi ? 1 : (rank === lo - 1 || rank === hi + 1 ? 0.6 : 0.3);
    const near = [...ancestors(p.deptId)].some((id) => ancestors(project.org.id).has(id));
    const availability = availabilityOf(p.id);
    const fit = clamp(Math.round(100 * (0.55 * cov + 0.15 * gradeFit + 0.10 * (near ? 1 : 0) + 0.20 * availability)), 0, 100);
    if (cov > 0) scored.push({ p, cov, gradeFit, near, availability, fit, lv });
  }
  if (!scored.length) fail(`need ${need.id}（${need.formId}）没有任何候选人具备相关技能`);
  scored.sort((a, b) => b.fit - a.fit || String(a.p.id).localeCompare(String(b.p.id)));
  const picked = [];
  const usedIds = new Set(used.map((c) => c.personId));
  for (const x of scored) {
    if (picked.length >= 3) break;
    if (usedIds.has(x.p.id)) continue;
    picked.push(x);
  }
  for (const x of scored) { // 去重后不足 3 人时允许同一人在项目内复用
    if (picked.length >= 3) break;
    if (!picked.includes(x)) picked.push(x);
  }
  picked.sort((a, b) => b.fit - a.fit || String(a.p.id).localeCompare(String(b.p.id)));
  const out = picked.map((x) => {
    const reasons = [];
    const gaps = [];
    for (const r of reqs) {
      const s = x.lv.get(r.code);
      const lvl = s ? s.level : 0;
      if (lvl >= r.level) reasons.push(`${r.name} L${lvl} / 要求 L${r.level}`);
      else gaps.push(`缺：${r.name}（要求 L${r.level}，现 ${lvl ? `L${lvl}` : '无记录'}）`);
    }
    const unobservable = form.needUnobservable.slice(0, 2);
    if (reasons.length < 2) {
      for (const s of x.p.skills.slice(0, 3)) {
        const txt = `${s.name} L${s.level}（相邻能力）`;
        if (!reasons.includes(txt) && reasons.length < 2) reasons.push(txt);
      }
    }
    return {
      needId: need.id, personId: x.p.id, name: x.p.name,
      dept: x.p.dept || '', deptPath: x.p.deptPath || '',
      position: (x.p.job && x.p.job.name) || x.p.role || '',
      grade: x.p.grade, city: x.p.city || '', status: x.p.status || '',
      fit: x.fit, coverage: round2(x.cov), availability: x.availability,
      gradeFit: x.gradeFit, deptNear: x.near,
      reasons: reasons.slice(0, 3), gaps: gaps.slice(0, 2), unobservable,
    };
  });
  return out;
}

function buildNeeds(project, facts) {
  const pool = NEED_POOL[project.type];
  if (!pool) fail(`项目类型 ${project.type} 没有槽位模板`);
  const count = clamp(5 + (project.scale === '超大' ? 1 : 0) + (RISK_RANK[project.risk] >= 2 ? 1 : 0), 5, 7);
  const use = pool.slice(0, count);
  if (use.length < 5) fail(`${project.code} 槽位不足 5 个`);
  return use.map((formId, i) => {
    const form = FORM_BY_ID.get(formId);
    const tpl = NEED_TEMPLATE[formId];
    const mustSkills = tpl.mustSkills.map(([code, level]) => ({ code, ...skillOf(code), level }));
    const fte = formId === 'fde' && project.type === '客户定制' && ['大', '超大'].includes(project.scale) ? 2 : tpl.fte;
    const priority = i < 3 ? '必配' : i < 5 ? '建议' : '可选';
    return {
      id: `n${i + 1}`, formId, roleCode: ROLE_CODE[formId], title: tpl.title, fte,
      grade: { ...form.grade }, mustSkills,
      unobservable: form.needUnobservable.slice(0, 2),
      source: `PRJ03 ${ROLE_CODE[formId]} · ${form.name} 能力画像`,
      priority,
    };
  });
}

// ---------------- 14 个项目组装 ----------------
const DECOMP_TEXT = {
  客户定制: {
    summary: (p, f) => `客户定制交付：${f.requirements} 条需求、${f.members} 名在项成员，范围受客户验收口径约束，优先用 FDE 驻场收敛需求再扩编。`,
    assumptions: ['按 PRJ18 需求条目估算工作范围，未做任务级 WBS', '客户现场数据可用性未验证，原型阶段存在返工'],
  },
  自研产品: {
    summary: (p, f) => `自研产品迭代：${f.requirements} 条需求、${f.actualFte} FTE 在项，先用评测集守住效果，再逐步提高 AI 承担比例。`,
    assumptions: ['按 PRJ18 需求优先级排序，未纳入内部用户反馈', '上线节奏假设按计划日期推进'],
  },
  战略攻坚: {
    summary: (p, f) => `战略攻坚：${f.requirements} 条需求、${f.actualFte} FTE 在项、${f.milestones} 个里程碑，核心不确定性在模型效果与算力供给。`,
    assumptions: ['训练/推理算力按现有配额估算', '攻关目标以 PRJ18 验收口径为准'],
  },
  技术预研: {
    summary: (p, f) => `技术预研：${f.requirements} 条需求、${f.actualFte} FTE 在项，先验证技术可行性与单位成本，不承诺交付日期。`,
    assumptions: ['预研结论允许为负，验收按实验报告而非上线功能', '算力与数据获取存在不确定性'],
  },
  基础设施: {
    summary: (p, f) => `基础设施建设：${f.requirements} 条需求、${f.actualFte} FTE 在项，收益体现在稳定性与成本，不直接产生客户价值。`,
    assumptions: ['按现有系统清单估算改造范围', '停机窗口未锁定'],
  },
  数据治理: {
    summary: (p, f) => `数据治理：${f.requirements} 条需求、${f.actualFte} FTE 在项，先统一口径与质量基线，再做 AI 消费。`,
    assumptions: ['数据 owner 配合度按现状估计', '历史数据质量未做全量盘点'],
  },
  合规改造: {
    summary: (p, f) => `合规改造：${f.requirements} 条需求、${f.actualFte} FTE 在项，验收以监管/审计口径为准，AI 只做辅助。`,
    assumptions: ['监管口径按当前版本执行', '整改范围依赖外部审计意见'],
  },
  内部工具: {
    summary: (p, f) => `内部工具：${f.requirements} 条需求、${f.actualFte} FTE 在项，价值在提效，需用采纳率证明而不是上线即完成。`,
    assumptions: ['按目标用户 80% 覆盖估算推广成本', '提效收益未做工时实测'],
  },
};
const TEAM_FORM_MAP = {
  客户定制: ['fde-spearhead', 'ai-delivery', 'cocreate'],
  自研产品: ['ai-delivery', 'model-sprint', 'platform-mix'],
  战略攻坚: ['ai-delivery', 'model-sprint', 'fde-spearhead'],
  技术预研: ['model-sprint', 'ai-delivery', 'platform-mix'],
  基础设施: ['platform-mix', 'ai-delivery', 'lean-fde'],
  数据治理: ['ai-delivery', 'platform-mix', 'cocreate'],
  合规改造: ['cocreate', 'lean-fde', 'platform-mix'],
  内部工具: ['lean-fde', 'cocreate', 'ai-delivery'],
};

/**
 * Project 基础字段口径（禁止手填，全部直读 PRJ01）
 * 输入：PRJ01 行（planned_start_date、planned_end_date、budget_total_amount、planned_effort_pm、scale_level、risk_level）
 * 公式：period = monthSpan(start,end)（含首尾自然月）；budget = round(budget_total_amount, 2)；
 *       effortPm = round(planned_effort_pm, 1)；scale/risk 直取枚举
 * 输出：period{start,end,months}、budget、effortPm、scale、risk
 */
const PROJECTS = PROJECT_CODES.map((code) => {
  const base = projectByCode.get(code);
  if (!base) fail(`PRJ01 缺少项目 ${code}`);
  if (!ACTIVE_STATUS.has(base.lifecycle_status)) fail(`${code} 状态 ${base.lifecycle_status} 不在立项看板范围`);
  const org = orgById.get(base.org_id);
  if (!org) fail(`${code} 的 org_id ${base.org_id} 不在 ORG02`);
  const { facts, meta } = buildFacts(code);
  const fdeFit = fdeFitOf(base, facts, meta, org.org_name, org.org_full_path);
  const project = {
    code,
    name: base.project_name,
    short: base.project_short_name,
    type: base.project_type,
    priority: base.priority,
    status: base.lifecycle_status,
    org: { id: base.org_id, name: org.org_name },
    period: monthSpan(base.planned_start_date, base.planned_end_date),
    effortPm: round(num(base.planned_effort_pm), 1),
    budget: round(num(base.budget_total_amount), 2),
    scale: base.scale_level,
    risk: base.risk_level,
    facts,
    fdeFit,
    // 顶层 verdict 是一句话结论（与 fdeFit.verdict 同源），便于卡片/列表直接取用
    verdict: fdeFit.verdict,
  };
  const needs = buildNeeds(project, facts);
  const candidates = [];
  for (const need of needs) candidates.push(...buildCandidates(project, need, candidates));
  const workstreams = buildWorkstreams(project, facts, meta);
  const summaryFn = DECOMP_TEXT[project.type];
  if (!summaryFn) fail(`类型 ${project.type} 缺拆解文案`);
  const confidence = facts.requirements >= 10 && facts.health !== null ? '高' : facts.requirements > 0 ? '中' : '低';
  project.recommendedTeamFormId = TEAM_FORM_MAP[project.type][0];
  project.alternativeTeamFormIds = TEAM_FORM_MAP[project.type].slice(1, 3);
  project.aiDecomp = {
    summary: summaryFn.summary(project, facts),
    confidence,
    assumptions: summaryFn.assumptions,
    workstreams,
  };
  project.needs = needs;
  project.candidates = candidates;
  return project;
});
PROJECTS.sort((a, b) => (PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]) || (b.budget - a.budget) || a.code.localeCompare(b.code));

// ---------------- 沙盘 6 支编队（只读 talent-arena.js，fictional:true） ----------------
/**
 * 沙盘口径（与 arena 一致）
 * 输入：ARENA_TEAMS（PROJECTS）、ARENA_PEOPLE、ARENA_SKILL_LV、ARENA_NEEDS
 * 公式：baseline.demandFte = 项目 active 月份 demand 均值（1 位）
 *       currentFte = 6 月观测点在岗人数（岗位契合 1.0 / 跨岗 0.7）
 *       gapFte = max(0, demandFte − currentFte)
 *       health = round(100 × (0.55 × min(1, fte/demand) + 0.45 × Σ min(1, bestSkill/need)/needCount))
 *       upgrade（AI 席位按 0.5 FTE 折算，传统席位 1.0）：
 *                effFte = Σ(非 AI count × 1 + AI count × 0.5)；fteAfter = currentFte + effFte
 *                gapAfter = max(0, demandFte − fteAfter)；staffAfter = min(1, fteAfter/demandFte)
 *                covAfter = Σ min(1, (bestSkill + 0.15×Σ亲和形态count)/need) / needCount
 *                healthEst = round(100 × (0.55×staffAfter + 0.45×covAfter))；
 *                monthlyCostWan = baseline + teamForm.monthlyCostWan
 *       推荐：按 strategy 选最贴合编队（growth/intelligence → ai-delivery，foundation → platform-mix）
 * 输出：sandbox.teams[6]
 */
function arenaMonth(teamId, m) {
  const lane = ARENA_TEAMS.find((t) => t.id === teamId);
  if (!lane) fail(`arena 缺少编队 ${teamId}`);
  const members = ARENA_PEOPLE.filter((p) => p.home === teamId);
  if (!members.length) fail(`arena 编队 ${teamId} 没有成员`);
  const active = m >= lane.start && m <= lane.end;
  let fte = 0;
  const avail = members.filter((p) => m >= p.from && m <= p.to);
  if (active) for (const p of avail) fte += lane.roles.includes(p.role) ? 1 : 0.7;
  const demand = active ? (num(lane.demand[m - 1]) || 0) : 0;
  const needs = (ARENA_NEEDS[teamId] || []).map(([name, level]) => ({ name, level }));
  if (!needs.length) fail(`arena NEEDS 缺少 ${teamId}`);
  const cov = needs.map((n) => {
    const best = Math.max(0, ...avail.map((p) => num(((ARENA_SKILL_LV[p.id] || {})[n.name])) || 0));
    const holders = avail.filter((p) => (num((ARENA_SKILL_LV[p.id] || {})[n.name]) || 0) >= n.level).map((p) => p.name);
    const state = best >= n.level ? (holders.length === 1 ? 'single' : 'ok') : best >= n.level - 1 ? 'weak' : 'missing';
    return { name: n.name, need: n.level, best, state, holders };
  });
  const coverage = sum(cov.map((c) => Math.min(1, c.best / c.need))) / cov.length;
  const staff = demand ? Math.min(1, fte / demand) : 1;
  return {
    lane, members, active, fte: round(fte, 1), demand,
    demandFte: round(sum(lane.demand.slice(lane.start - 1, lane.end)) / (lane.end - lane.start + 1), 1),
    gap: round(Math.max(0, demand - fte), 1),
    coverage: round2(coverage), cov, staff, health: demand ? Math.round(100 * (0.55 * staff + 0.45 * coverage)) : null,
  };
}
const AI_FORM_SET = new Set(['ai-app', 'agent', 'model', 'data-eval', 'platform', 'knowledge']);
// 形态 → 编队关键技能的补位假设（只在沙盘里用于估算增配后的覆盖度，不是公司技能标签）
const NEED_AFFINITY = {
  推荐算法: ['model', 'agent'], 检索: ['ai-app', 'agent', 'knowledge'], 服务端: ['platform', 'ai-app'],
  数据开发: ['data-eval', 'platform'], 前端工程: ['ai-app'], 可视化: ['ai-app', 'knowledge'],
  自动化测试: ['data-eval'], 大模型: ['model', 'agent'], API集成: ['ai-app', 'agent', 'platform'],
  数据治理: ['knowledge', 'data-eval'], 'K8s/SRE': ['platform'], 性能测试: ['platform', 'data-eval'],
};
const REC_BY_STRATEGY = { growth: 'ai-delivery', intelligence: 'ai-delivery', foundation: 'platform-mix' };
const AI_WORK_ITEMS = {
  growth: [
    { name: '实验配置与流量分配', share: 0.65, verifiable: true, formId: 'data-eval' },
    { name: '指标回归与异常归因', share: 0.6, verifiable: true, formId: 'data-eval' },
    { name: '用户反馈聚类', share: 0.55, verifiable: true, formId: 'ai-app' },
  ],
  intelligence: [
    { name: '知识库整理与问答回归', share: 0.65, verifiable: true, formId: 'knowledge' },
    { name: '工单分类与摘要', share: 0.6, verifiable: true, formId: 'agent' },
    { name: '评测集扩充', share: 0.6, verifiable: true, formId: 'data-eval' },
  ],
  foundation: [
    { name: '巡检与告警摘要', share: 0.6, verifiable: true, formId: 'platform' },
    { name: '容量与成本报表', share: 0.6, verifiable: true, formId: 'platform' },
    { name: '变更影响分析', share: 0.55, verifiable: true, formId: 'agent' },
  ],
};
const SANDBOX_TEAMS = ARENA_TEAMS.map((lane) => {
  const m = arenaMonth(lane.id, ARENA_MONTH);
  if (m.health === null) fail(`arena ${lane.id} 在 ${ARENA_MONTH} 月非 active，无法取健康度`);
  const baselineCost = round(sum(m.members.map((p) => gradeCostWan.get(p.level) || 0)), 1);
  const baseline = {
    demandFte: m.demandFte,
    currentHeadcount: m.members.length,
    currentFte: m.fte,
    gapFte: round(Math.max(0, m.demandFte - m.fte), 1),
    health: m.health,
    coverage: m.coverage,
    monthlyCostWan: baselineCost,
    skillGaps: m.cov.map((c) => ({ name: c.name, need: c.need, best: c.best, state: c.state, holders: c.holders })),
  };
  const upgrades = ['fde-spearhead', 'ai-delivery', 'platform-mix'].map((tfId) => {
    const tf = TEAM_FORM_BY_ID.get(tfId);
    const additions = tf.composition.map((c) => ({
      formId: c.formId, label: FORM_SHORT[c.formId], count: c.count, note: c.note,
    }));
    const addedFte = round(sum(additions.map((a) => a.count)), 1);
    const effFte = round2(sum(additions.map((a) => (AI_FORM_SET.has(a.formId) ? a.count * 0.5 : a.count))));
    const fteAfter = round(m.fte + effFte, 2);
    const gapAfter = round(Math.max(0, baseline.demandFte - fteAfter), 1);
    const staffAfter = baseline.demandFte ? Math.min(1, fteAfter / baseline.demandFte) : 1;
    const covDetail = m.cov.map((c) => {
      const gain = 0.15 * sum(additions.filter((a) => (NEED_AFFINITY[c.name] || []).includes(a.formId)).map((a) => a.count));
      return { name: c.name, need: c.need, best: c.best, gain: round(gain, 2), after: round(Math.min(c.need, c.best + gain), 2) };
    });
    const covAfter = round(sum(covDetail.map((c) => Math.min(1, c.after / c.need))) / covDetail.length, 3);
    const healthEst = Math.round(100 * (0.55 * staffAfter + 0.45 * covAfter));
    return {
      teamFormId: tfId, name: tf.name, additions,
      headcount: round(m.members.length + addedFte, 1), addedFte, effFte, fteAfter, gapAfter,
      healthEst, ttfvWeeks: tf.ttfv.max,
      monthlyCostWan: round(baselineCost + tf.monthlyCostWan, 1),
      aiSeats: sum(additions.filter((a) => AI_FORM_SET.has(a.formId)).map((a) => a.count)),
      skillGapBefore: baseline.skillGaps.filter((g) => g.state !== 'ok').map((g) => g.name),
      skillGapAfter: covDetail.filter((c) => c.after < c.need).map((c) => c.name),
      why: `${tf.name} 补 ${addedFte} 人（AI 折算 ${effFte} FTE，${additions.map((a) => a.label).join(' + ')}），缺口 ${baseline.gapFte}→${gapAfter} FTE，健康度估算 ${m.health}→${healthEst}。`,
      risk: tf.risks[0],
    };
  });
  const bestId = REC_BY_STRATEGY[lane.strategy] || 'fde-spearhead';
  const best = upgrades.find((u) => u.teamFormId === bestId) || upgrades[0];
  return {
    id: lane.id, project: lane.name, team: lane.team,
    strategy: STRATEGY_NAME[lane.strategy] || lane.strategy,
    roles: lane.roles,
    fictional: true,
    baseline,
    upgrades,
    recommendation: {
      teamFormId: best.teamFormId,
      why: `${best.name} 与「${STRATEGY_NAME[lane.strategy]}」目标最贴合：补 ${best.addedFte} 人（AI 折算 ${best.effFte} FTE），缺口 ${baseline.gapFte}→${best.gapAfter} FTE，健康度估算 ${m.health}→${best.healthEst}，${best.ttfvWeeks} 周见效。`,
    },
    aiSeatsRecommended: best.aiSeats,
    aiWorkItems: AI_WORK_ITEMS[lane.strategy],
  };
});

// ---------------- 12 条数据缺口 ----------------
const DATA_GAPS = [
  {
    id: 'g1', priority: 'P0', area: '岗位与编制',
    missing: '公司 645 个岗位里没有 FDE / AI 应用 / Agent / 评测 / 平台 / 安全等 AI 形态岗位族，可用岗位 0 个',
    impact: '组队只能按技能代理选人，不能按任职资格匹配；外部招聘也没有对标 JD。',
    evidence: 'talent-data.json 645 岗位 · 0 个 AI 形态岗位族',
    fix: '在岗位序列新增 AI 岗位族（9 形态），每族补 2–3 条 JD 与任职资格，先覆盖 3 个试点项目。',
    owner: 'HRBP + 数字人才发展', effort: '2–3 周', enables: ['form-match', 'jd-compare'],
  },
  {
    id: 'g2', priority: 'P0', area: 'AI 技能标签',
    missing: '61 项技能里没有 Agent 编排、提示工程、AI 评测、RAG 工程化等标签；5 个前端技能 0 人持有',
    impact: 'AI 形态供需只能用相邻技能代理，Agent/评测类供给被低估；前端类项目无法从技能库选人。',
    evidence: '61 技能 · SK_FED_0201–0205 各 0 人 · 375 人无任何技能记录',
    fix: '补 8–12 个 AI 技能标签并做一次全量认证/自评校准，优先覆盖试点项目成员。',
    owner: '人才发展 + 各形态负责人', effort: '3–4 周', enables: ['supply', 'quality'],
  },
  {
    id: 'g3', priority: 'P0', area: '任务级 WBS',
    missing: 'PRJ18 只有需求条目（3150 条），没有任务级 WBS、工时与角色分解；change_count 全表为 0',
    impact: '任务拆解只能模板化，无法用真实工时校验 FTE 与交付周期；变更率改用 PRJ26 变更请求数替代。',
    evidence: 'PRJ18 3150 条 · change_count 全 0 · PRJ26 213 条变更请求',
    fix: '在立项模板中强制任务级 WBS（任务/角色/工时/验收），变更走 PRJ26 并回写需求。',
    owner: 'PMO + 交付管理', effort: '1 个季度', enables: ['task-wbs', 'unit-economics'],
  },
  {
    id: 'g4', priority: 'P0', area: 'AI 交付质量与采纳率',
    missing: '没有上线后的 AI 采纳率、人工接管率、回答准确率等运行指标，只有项目健康度',
    impact: '无法证明 AI 是否真的提效，也无法判断何时可以扩大 AI 承担比例。',
    evidence: 'PRJ34 338 条周快照仅覆盖进度/成本/质量，无 AI 采纳指标',
    fix: '在应用侧埋点采纳率/接管率/准确率，按周回流到项目健康看板。',
    owner: '数据平台 + AI 产品', effort: '4–6 周', enables: ['quality', 'ai-asset'],
  },
  {
    id: 'g5', priority: 'P1', area: '员工 AI 使用观测',
    missing: '没有员工使用 AI 工具的频率、场景与节省工时数据',
    impact: '无法识别 AI 高潜人员，也无法评估培训效果。',
    evidence: 'talent-data.json 无 AI 使用字段 · 61 技能均为传统技能',
    fix: '接入 AI 工具使用日志（脱敏聚合），按部门/形态出月度使用画像。',
    owner: 'IT + 数据平台', effort: '4 周', enables: ['supply', 'ai-asset'],
  },
  {
    id: 'g6', priority: 'P1', area: '驻场记录',
    missing: 'PRJ08 只有项目成员与 FTE，没有驻场地点、驻场天数、客户现场准入记录',
    impact: 'FDE 的“现场”能力无法验证，驻场成本与差旅无法核算。',
    evidence: 'PRJ08 3526 行 · 无驻场/地点字段',
    fix: '在成员台账增加驻场地点、驻场天数、客户准入状态三个字段。',
    owner: '交付管理 + HRIS', effort: '3 周', enables: ['onsite', 'availability'],
  },
  {
    id: 'g7', priority: 'P1', area: 'AI 单位经济',
    missing: 'PRJ09 只有人工成本估算，没有 token 消耗、GPU 小时、推理单价',
    impact: 'AI 席位折算 0.5 FTE 只是演示假设，无法做成本收益对比。',
    evidence: 'PRJ09 2533 行 · labor_cost_est 有值，无算力/token 字段',
    fix: '按应用接入 token 与算力计量，月度归集到项目成本。',
    owner: '财务 + 平台', effort: '1 个季度', enables: ['unit-economics'],
  },
  {
    id: 'g8', priority: 'P1', area: '技能-任务映射',
    missing: '有技能标签和任务模板，但没有“任务需要哪些技能/等级”的标准映射',
    impact: '候选人匹配只能靠形态能力画像近似，无法逐任务校验。',
    evidence: '61 技能 × 14 项目任务模板 · 0 条标准映射',
    fix: '由各形态负责人共建任务-技能矩阵，先覆盖 9 形态的 20 个高频任务。',
    owner: '人才发展 + 形态负责人', effort: '4–6 周', enables: ['form-match', 'task-wbs'],
  },
  {
    id: 'g9', priority: 'P1', area: '实时可用性',
    missing: 'PRJ08 的可用性是快照口径，不反映未来 2–4 周释放计划',
    impact: '候选人可用性只能按当前 FTE 估算，排期容易撞车。',
    evidence: 'PRJ08 在场 1773 行 · actual_leave_date 全空 · 无释放计划字段',
    fix: '接入资源排期系统，提供未来 8 周可用性曲线。',
    owner: 'PMO + 资源管理', effort: '1 个季度', enables: ['availability'],
  },
  {
    id: 'g10', priority: 'P1', area: '外部人才池',
    missing: '没有外部 FDE/Agent/评测自由职业者或供应商人才池',
    impact: '内部供给不足时只能等招聘，无法快速补位。',
    evidence: 'talent-data.json 仅 3000 在册员工 · 外部池 0 人',
    fix: '建外部专家池（FDE、Agent、评测），签框架协议并做能力分级。',
    owner: '采购 + HR', effort: '1 个季度', enables: ['external', 'supply'],
  },
  {
    id: 'g11', priority: 'P2', area: '客户价值归因',
    missing: 'PRJ33 后评价 245 行，但本迭代 14 个项目 0 条记录，满意度/ROI 全部为空',
    impact: '无法回答“AI 交付到底带来多少客户价值”，也无法做续约定价。',
    evidence: 'PRJ33 245 行 · 14 个看板项目 0 行',
    fix: '项目结项 30 天内强制填后评价，纳入 PMO  gate。',
    owner: 'PMO + 客户成功', effort: '2 周', enables: ['unit-economics', 'quality'],
  },
  {
    id: 'g12', priority: 'P2', area: 'AI 资产台账',
    missing: '没有模型、提示词、评测集、Agent 工具的资产台账与复用记录',
    impact: '每个项目重复造轮子，AI 资产无法沉淀与计价。',
    evidence: '无资产台账表 · 项目交付物未登记复用次数',
    fix: '建 AI 资产台账（模型/提示词/评测集/工具），记录版本、负责人、复用项目。',
    owner: '平台 + 架构', effort: '1 个季度', enables: ['ai-asset', 'quality'],
  },
];
if (DATA_GAPS.length !== 12) fail(`dataGaps 应为 12 条，实际 ${DATA_GAPS.length}`);

// ---------------- kpis / legend / meta ----------------
const transferable = uniq(FORMS.flatMap((f) => {
  const caps = f.capabilities;
  return idx.people.filter((p) => {
    const lv = new Map(p.skills.map((s) => [s.code, s]));
    const cov = sum(caps.map((c) => c.weight * Math.min(1, (lv.get(c.code)?.level || 0) / c.minLevel)));
    return cov >= SUPPLY_COVERAGE;
  }).map((p) => p.id);
})).length;
const fdeRecommended = PROJECTS.filter((p) => ['strong', 'recommend'].includes(p.fdeFit.tone)).length;
const criticalGapForms = FORMS.filter((f) => FORM_SUPPLY.get(f.id).inGrade < 3).length;
// 展示口径（非任职结论）：供给 < 10 人的形态视为稀缺形态，按 supply.people 升序给 id
const scarceFormList = FORMS.filter((f) => FORM_SUPPLY.get(f.id).people < 10)
  .sort((a, b) => (FORM_SUPPLY.get(a.id).people - FORM_SUPPLY.get(b.id).people) || a.id.localeCompare(b.id));
const scarceFormIds = scarceFormList.map((f) => f.id);
const ttfvValues = PROJECTS.map((p) => TEAM_FORM_BY_ID.get(p.recommendedTeamFormId).ttfv.max);
const gapCount = { p0: DATA_GAPS.filter((g) => g.priority === 'P0').length, p1: DATA_GAPS.filter((g) => g.priority === 'P1').length, p2: DATA_GAPS.filter((g) => g.priority === 'P2').length };

const meta = {
  asOf: AS_OF,
  generatedAt: GENERATED_AT,
  title: 'AI 人才组队',
  subtitle: '从立项拆解到编队落地',
  disclaimer: '演示数据：项目/人员均为项目内模拟数据，不指向真实个人；AI 角色供给为技能代理测算，不是任职资格结论。',
  counts: {
    people: idx.people.length,
    projects: prj01.length,
    projectsInBoard: PROJECTS.length,
    forms: FORMS.length,
    teamForms: TEAM_FORMS.length,
    sandboxTeams: SANDBOX_TEAMS.length,
  },
  formulas: {
    fdeFit: '规则评分，非模型预测。基础 30 分 + 各驱动项加权，clamp 0–100：项目类型、优先级、风险、规模、需求变更率、健康度、延期、客户属性。驱动项见 projects[].fdeFit.drivers。',
    candidateFit: 'fit = round(100 × (0.55×技能代理覆盖 + 0.15×职级契合 + 0.10×组织邻近 + 0.20×可用性))。技能覆盖按 forms[].capabilities 权重加权；公司无对应技能标签的能力记为 unobservable，不计入分母、单独列出。',
    supply: '可迁移供给 = 对某形态技能代理覆盖 ≥ 0.60 的人；关键缺口 = 覆盖 ≥ 0.60 且职级在带内的人 < 3。',
    scarceForms: '供给 < 10 人视为稀缺形态（展示口径，不是任职结论）；scarceFormIds 按 supply.people 升序。',
    sandboxUpgrade: 'AI 编队增配按每个 AI 席位折算 0.5 个传统 FTE 产能（演示假设，不是承诺）；缺口 = max(0, 需求 FTE − 现有 FTE − AI 折算)。',
  },
  sources: [
    { key: 'talent', label: '人才与技能', detail: 'talent-data.json · 3000 人 / 61 技能', rows: idx.people.length },
    { key: 'org', label: '组织与异动', detail: 'organization-graph.json · 147 组织 / 600 事件', rows: idx.departments.length },
    { key: 'project', label: '项目立项与执行', detail: 'PRJ01/03/07/08/09/18/24/33/34', rows: prj01.length },
    { key: 'arena', label: '沙盘编队假设', detail: 'lib/talent-arena.js · 12 人 / 6 编队', rows: ARENA_TEAMS.length },
  ],
  notes: [
    'FDE 等 AI 形态在公司岗位序列中不存在，岗位匹配不可用，只能做技能代理与缺口标注。',
    '可用性来自 PRJ08 在项成员的实际 FTE，不是实时占用。',
  ],
};

// ---------------- 校验（不合格显式失败，不写半成品） ----------------
function validate(obj) {
  const ids = obj.forms.map((f) => f.id);
  if (ids.length !== 9 || FORM_IDS.some((id, i) => ids[i] !== id)) fail('forms 必须恰为契约 9 个 id');
  if (obj.teamForms.length !== 6) fail('teamForms 必须为 6 个');
  if (obj.projects.length < 12 || obj.projects.length > 14) fail('projects 必须 12–14 个');
  if (obj.sandbox.teams.length !== 6) fail('sandbox.teams 必须为 6 个');
  if (obj.sandbox.source !== 'talent-arena.js#PROJECTS') {
    fail('sandbox 编队必须来自 talent-arena.js 的真实解析结果，拒绝写入兜底/臆造数据');
  }
  if (obj.dataGaps.length !== 12) fail('dataGaps 必须为 12 条');
  const skillCodes = new Set(SKILLS.keys());
  for (const f of obj.forms) {
    if (!(f.supply.people > 0)) fail(`形态 ${f.id} 供给为 0`);
    for (const c of f.capabilities) if (!skillCodes.has(c.code)) fail(`形态 ${f.id} 技能 ${c.code} 不存在`);
  }
  for (const p of obj.projects) {
    if (!p.code || !p.name || !p.type || !p.priority || !p.verdict) {
      if (!p.fdeFit || typeof p.fdeFit.score !== 'number') fail(`${p.code} 缺少 fdeFit.score`);
    }
    if (p.fdeFit.drivers.length < 6) fail(`${p.code} drivers < 6`);
    if (p.aiDecomp.workstreams.length < 4 || p.aiDecomp.workstreams.length > 6) fail(`${p.code} workstreams 数量越界`);
    for (const ws of p.aiDecomp.workstreams) {
      if (ws.tasks.length < 3 || ws.tasks.length > 6) fail(`${p.code}/${ws.id} tasks 数量越界`);
      for (const t of ws.tasks) {
        if (t.skills.length < 1 || t.skills.length > 3) fail(`${p.code}/${t.id} 技能数越界`);
        for (const s of t.skills) if (!skillCodes.has(s.code)) fail(`${p.code}/${t.id} 技能 ${s.code} 不存在`);
      }
    }
    if (p.needs.length < 5 || p.needs.length > 7) fail(`${p.code} needs 数量越界`);
    for (const n of p.needs) {
      if (n.mustSkills.length < 2 || n.mustSkills.length > 4) fail(`${p.code}/${n.id} mustSkills 数量越界`);
      for (const s of n.mustSkills) if (!skillCodes.has(s.code)) fail(`${p.code}/${n.id} 技能 ${s.code} 不存在`);
      const cs = p.candidates.filter((c) => c.needId === n.id);
      if (cs.length < 3) fail(`${p.code}/${n.id} 候选人不足 3`);
    }
    for (const c of p.candidates) {
      if (!c.name || ['null', 'undefined', 'NaN'].includes(c.name)) fail(`${p.code} 候选人姓名为空`);
      if (!(c.availability >= 0 && c.availability <= 1)) fail(`${p.code}/${c.personId} availability 越界`);
      if (c.fit < 0 || c.fit > 100) fail(`${p.code}/${c.personId} fit 越界`);
    }
    if (!TEAM_FORM_BY_ID.has(p.recommendedTeamFormId)) fail(`${p.code} 推荐组队模板不存在`);
    if (p.alternativeTeamFormIds.length !== 2) fail(`${p.code} 备选组队模板不是 2 个`);
    if (!['P0', 'P1', 'P2'].includes(p.priority)) fail(`${p.code} priority 非法`);
  }
  for (const t of obj.sandbox.teams) {
    if (t.fictional !== true) fail(`sandbox ${t.id} 缺少 fictional:true`);
    if (t.upgrades.length < 3) fail(`sandbox ${t.id} upgrades < 3`);
  }
  for (const g of obj.dataGaps) if (!['P0', 'P1', 'P2'].includes(g.priority)) fail(`gap ${g.id} priority 非法`);
  if (obj.meta.counts.sandboxTeams !== 6) fail('meta.counts.sandboxTeams 非 6');
}

const OUTPUT = {
  schemaVersion: 1,
  meta,
  forms: FORMS.map((f) => ({
    id: f.id, name: f.name, en: f.en, family: f.family, tagline: f.tagline, mission: f.mission,
    responsibilities: f.responsibilities, capabilities: f.capabilities, unobservable: f.unobservable,
    deliverables: f.deliverables, metrics: f.metrics, interfaces: f.interfaces, misfit: f.misfit,
    grade: f.grade, scarcity: scarcityOf(f), supply: FORM_SUPPLY.get(f.id), color: f.color, icon: f.icon,
  })),
  teamForms: TEAM_FORMS,
  projects: PROJECTS,
  sandbox: {
    // 来源标记：正常构建必须来自 talent-arena.js 的 PROJECTS；兜底时显式标出，测试会拒绝
    source: arenaParsed ? 'talent-arena.js#PROJECTS' : 'fallback:AI_TEAM_DATA_CONTRACT.md',
    teams: SANDBOX_TEAMS,
  },
  dataGaps: DATA_GAPS,
  kpis: {
    projectsInBoard: PROJECTS.length,
    fdeRecommended,
    transferableSupply: transferable,
    criticalGapForms,
    scarceForms: scarceFormIds.length,
    scarceFormIds,
    medianTtfvWeeks: median(ttfvValues),
    gapCount,
  },
  legend: {
    tone: { strong: '强烈建议', recommend: '建议', optional: '可选', no: '不需要' },
    leverage: { 高: 'AI 可承担主要工作量', 中: 'AI 辅助、人把关', 低: '人主导、AI 打杂' },
    priority: { P0: '立刻补', P1: '本季度', P2: '可后置' },
  },
};
validate(OUTPUT);

// 体积口径：契约要求 .js < 400KB，而 2 空格缩进会到 ~650KB，因此：
//   .json → 2 空格缩进（文档/脚本阅读）
//   .js   → 紧凑 JSON（与仓库既有 insight.js 同风格），仍对 `<` 做 \\u003c 转义防 XSS
const flat = JSON.stringify(OUTPUT).replace(/</g, '\\u003c');
const pretty = JSON.stringify(OUTPUT, null, 2).replace(/</g, '\\u003c');
const js = `window.AI_TEAM = ${flat};\n`;
if (Buffer.byteLength(js, 'utf8') > 400 * 1024) {
  fail(`ai-team-data.js 为 ${(Buffer.byteLength(js) / 1024).toFixed(0)}KB，超过 400KB 上限`);
}
fs.writeFileSync(OUT_JSON, `${pretty}\n`, 'utf8');
fs.writeFileSync(OUT_JS, js, 'utf8');

// 构建摘要（供人工核对；不写入产物）
const fdeScores = PROJECTS.map((p) => p.fdeFit.score);
console.log('[ai-team-data] 已生成');
console.log(`  forms supply: ${FORMS.map((f) => `${f.id}=${FORM_SUPPLY.get(f.id).people}`).join(' ')}`);
console.log(`  projects=${PROJECTS.length} fdeRange=${Math.min(...fdeScores)}-${Math.max(...fdeScores)} fdeRecommended=${fdeRecommended}`);
console.log(`  kpis=${JSON.stringify(OUTPUT.kpis)}`);
console.log(`  dataGaps=${JSON.stringify(gapCount)}  sandbox=${SANDBOX_TEAMS.length}`);
console.log(`  size: json=${(Buffer.byteLength(pretty) / 1024).toFixed(1)}KB js=${(Buffer.byteLength(js) / 1024).toFixed(1)}KB`);
