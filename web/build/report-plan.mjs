/**
 * report-plan.mjs — 50 份报告的板块结构计划（不含文案，文案由 kernels 提供）。
 * sections 语法：'type' 或 'type:param'；param 用逗号分隔。
 * 顺序即正文顺序；每份 11–16 节，同一维度内不同报告换掉至少 4 节，避免读起来一样。
 */

const KPI = {
  org: ['head', 'managers', 'avgSpan', 'depts'],
  cost: ['laborCost', 'costPerHead', 'revenuePerHead', 'budgetUsage'],
  recruit: ['reqs', 'apps', 'offers', 'stageDays'],
  perf: ['perfN', 'perfAvg', 'perfA', 'promoShare'],
  pay: ['salaryMedian', 'salaryP90', 'overBand', 'adjustAvg'],
  skill: ['skills', 'skillCoverage', 'tokensDaily', 'loc90'],
  talent: ['talentN', 'hipo', 'nineboxTop', 'successionReady'],
  retention: ['resignations', 'avoidablePct', 'turnoverNow', 'exitSat'],
  collab: ['crossLine', 'projectsPerPerson', 'multiProject', 'managerReady'],
  project: ['projects', 'activeProjects', 'healthAvg', 'milestoneLate'],
  biz: ['mrr', 'nrr', 'customers', 'arpa'],
  product: ['releases', 'codeLines', 'reqsProduct', 'rollback'],
  strategy: ['okrObjectives', 'okrProgress', 'battles', 'align'],
  risk: ['records', 'completeness', 'disputes', 'skillCoverage'],
  culture: ['otHours', 'trainHours', 'satisfaction', 'exitSat'],
  diversity: ['femalePct', 'femaleManager', 'promoFemale', 'payGap'],
  location: ['cities', 'seatOccupied', 'rent', 'modes'],
};

/* 通用尾部：证据 → 机制 → 反证 → 对标 → 风险 → 行动 → 验收 → 复核 → 来源 */
const TAIL = ['mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'];

export const PLAN = {
  /* ========== 特别报告（10） ========== */
  'p-core': {
    dim: 'talent', kpis: ['talentN', 'hipo', 'nineboxTop', 'successionReady'], bench: 'talent',
    sections: ['people:core3', 'kpi', 'dist:ninebox', 'ninebox', 'findings', 'talentRisk', 'succession', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'p-aishift': {
    dim: 'skill', kpis: ['skills', 'skillCoverage', 'tokensDaily', 'loc90'], bench: 'skill',
    sections: ['kpi', 'ai', 'dist:skillCat', 'skills', 'dept:tokens', 'trend:codingHours', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'j-parse': {
    dim: 'skill', kpis: ['skills', 'skillCoverage', 'tokensDaily', 'loc90'], bench: 'skill',
    sections: ['kpi', 'position:alg', 'skills:alg', 'skills', 'dist:skillCat', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'j-match': {
    dim: 'talent', kpis: ['talentN', 'hipo', 'nineboxTop', 'successionReady'], bench: 'talent',
    sections: ['kpi', 'match:alg', 'ninebox', 'cross:gradePerf', 'dist:ninebox', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'pr-squad': {
    dim: 'project', kpis: ['projects', 'activeProjects', 'healthAvg', 'milestoneLate'], bench: 'project',
    sections: ['kpi', 'project:PRJ00068', 'team:PRJ00068', 'skills', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'o-diag': {
    dim: 'org', kpis: ['head', 'managers', 'avgSpan', 'depts'], bench: 'org',
    sections: ['kpi', 'dist:grade', 'dept:head', 'span', 'trend:headcount', 'cross:gradePerf', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'o-deploy': {
    dim: 'org', kpis: ['head', 'managers', 'avgSpan', 'depts'], bench: 'org',
    sections: ['kpi', 'line', 'project:top', 'dist:grade', 'span', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'b-supply': {
    dim: 'biz', kpis: ['mrr', 'nrr', 'customers', 'arpa'], bench: 'biz',
    sections: ['kpi', 'line', 'biz', 'dept:head', 'trend:mrr', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'pd-debt': {
    dim: 'product', kpis: ['releases', 'codeLines', 'reqsProduct', 'rollback'], bench: 'product',
    sections: ['kpi', 'product', 'trend:codeLines', 'dept:hours', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  's-cap': {
    dim: 'strategy', kpis: ['okrObjectives', 'okrProgress', 'battles', 'align'], bench: 'strategy',
    sections: ['kpi', 'okr', 'skills:scarce', 'line', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 组织 org（2） ========== */
  'o-five': {
    dim: 'org', kpis: ['head', 'managers', 'avgSpan', 'depts'], bench: 'org',
    sections: ['kpi', 'span', 'dept:head', 'dist:grade', 'cross:spanPerf', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'o-span': {
    dim: 'org', kpis: ['head', 'managers', 'avgSpan', 'depts'], bench: 'org',
    sections: ['kpi', 'span', 'dept:perf', 'dist:tenure', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 成本 cost（3） ========== */
  'c-struct': {
    dim: 'cost', kpis: ['laborCost', 'costPerHead', 'revenuePerHead', 'budgetUsage'], bench: 'cost',
    sections: ['kpi', 'trend:cost', 'dept:cost', 'grade', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'c-budget': {
    dim: 'cost', kpis: ['laborCost', 'costPerHead', 'revenuePerHead', 'budgetUsage'], bench: 'cost',
    sections: ['kpi', 'budget', 'dept:head', 'trend:headcount', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'c-attrition': {
    dim: 'cost', kpis: ['laborCost', 'costPerHead', 'revenuePerHead', 'budgetUsage'], bench: 'cost',
    sections: ['kpi', 'reasons', 'trend:resignations', 'dept:cost', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 招聘 recruit（3） ========== */
  'r-funnel': {
    dim: 'recruit', kpis: ['reqs', 'apps', 'offers', 'stageDays'], bench: 'recruit',
    sections: ['kpi', 'funnel', 'trend:apps', 'channel', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'r-channel': {
    dim: 'recruit', kpis: ['reqs', 'apps', 'offers', 'stageDays'], bench: 'recruit',
    sections: ['kpi', 'channel', 'funnel', 'dist:grade', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'r-mobility': {
    dim: 'recruit', kpis: ['reqs', 'apps', 'offers', 'stageDays'], bench: 'recruit',
    sections: ['kpi', 'succession', 'dept:head', 'trend:headcount', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 绩效 perf（2） ========== */
  'f-dist': {
    dim: 'perf', kpis: ['perfN', 'perfAvg', 'perfA', 'promoShare'], bench: 'perf',
    sections: ['kpi', 'dist:perf', 'dept:perf', 'cross:gradePerf', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'f-incent': {
    dim: 'perf', kpis: ['perfN', 'perfAvg', 'perfA', 'promoShare'], bench: 'perf',
    sections: ['kpi', 'dist:perf', 'perfPay', 'dept:perf', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 薪酬 pay（2） ========== */
  's-band': {
    dim: 'pay', kpis: ['salaryMedian', 'salaryP90', 'overBand', 'adjustAvg'], bench: 'pay',
    sections: ['kpi', 'pay', 'penetration', 'grade', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  's-fair': {
    dim: 'pay', kpis: ['salaryMedian', 'salaryP90', 'overBand', 'adjustAvg'], bench: 'pay',
    sections: ['kpi', 'pay', 'diversity', 'dept:salary', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 技能 skill（3） ========== */
  'k-gap': {
    dim: 'skill', kpis: ['skills', 'skillCoverage', 'tokensDaily', 'loc90'], bench: 'skill',
    sections: ['kpi', 'skills', 'dist:skillCat', 'dept:tokens', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'k-roi': {
    dim: 'skill', kpis: ['skills', 'skillCoverage', 'tokensDaily', 'loc90'], bench: 'skill',
    sections: ['kpi', 'training', 'ai', 'dept:tokens', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'k-aging': {
    dim: 'skill', kpis: ['skills', 'skillCoverage', 'tokensDaily', 'loc90'], bench: 'skill',
    sections: ['kpi', 'skills:halfLife', 'dist:tenure', 'skills', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 人才 talent（3） ========== */
  't-grid': {
    dim: 'talent', kpis: ['talentN', 'hipo', 'nineboxTop', 'successionReady'], bench: 'talent',
    sections: ['kpi', 'ninebox', 'dist:ninebox', 'dept:perf', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  't-spof': {
    dim: 'talent', kpis: ['talentN', 'hipo', 'nineboxTop', 'successionReady'], bench: 'talent',
    sections: ['kpi', 'succession', 'project:spof', 'skills:scarce', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  't-succ': {
    dim: 'talent', kpis: ['talentN', 'hipo', 'nineboxTop', 'successionReady'], bench: 'talent',
    sections: ['kpi', 'succession', 'ninebox', 'dist:grade', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 留存 retention（3） ========== */
  'l-cause': {
    dim: 'retention', kpis: ['resignations', 'avoidablePct', 'turnoverNow', 'exitSat'], bench: 'retention',
    sections: ['kpi', 'reasons', 'trend:resignations', 'dept:risk', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'l-warn': {
    dim: 'retention', kpis: ['resignations', 'avoidablePct', 'turnoverNow', 'exitSat'], bench: 'retention',
    sections: ['kpi', 'talentRisk', 'perfPay', 'dist:tenure', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'l-early': {
    dim: 'retention', kpis: ['resignations', 'avoidablePct', 'turnoverNow', 'exitSat'], bench: 'retention',
    sections: ['kpi', 'dist:tenure', 'reasons', 'dept:head', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 协作 collab（2） ========== */
  'g-net': {
    dim: 'collab', kpis: ['crossLine', 'projectsPerPerson', 'multiProject', 'managerReady'], bench: 'collab',
    sections: ['kpi', 'line', 'dept:head', 'project:top', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'g-cadre': {
    dim: 'collab', kpis: ['crossLine', 'projectsPerPerson', 'multiProject', 'managerReady'], bench: 'collab',
    sections: ['kpi', 'span', 'succession', 'dist:grade', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 项目 project（2） ========== */
  'j-invest': {
    dim: 'project', kpis: ['projects', 'activeProjects', 'healthAvg', 'milestoneLate'], bench: 'project',
    sections: ['kpi', 'project:top', 'project:risk', 'trend:hours', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'j-health': {
    dim: 'project', kpis: ['projects', 'activeProjects', 'healthAvg', 'milestoneLate'], bench: 'project',
    sections: ['kpi', 'project:top', 'milestone', 'dept:hours', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 业务 biz（2） ========== */
  'b-bench': {
    dim: 'biz', kpis: ['mrr', 'nrr', 'customers', 'arpa'], bench: 'biz',
    sections: ['kpi', 'line', 'biz', 'trend:mrr', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'b-client': {
    dim: 'biz', kpis: ['mrr', 'nrr', 'customers', 'arpa'], bench: 'biz',
    sections: ['kpi', 'biz', 'dept:head', 'dist:city', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 产品 product（2） ========== */
  'd-struct': {
    dim: 'product', kpis: ['releases', 'codeLines', 'reqsProduct', 'rollback'], bench: 'product',
    sections: ['kpi', 'product', 'trend:releases', 'dept:hours', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'd-bottle': {
    dim: 'product', kpis: ['releases', 'codeLines', 'reqsProduct', 'rollback'], bench: 'product',
    sections: ['kpi', 'product', 'skills', 'dept:tokens', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 战略 strategy（2） ========== */
  'st-account': {
    dim: 'strategy', kpis: ['okrObjectives', 'okrProgress', 'battles', 'align'], bench: 'strategy',
    sections: ['kpi', 'okr', 'line', 'dept:head', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'st-okr': {
    dim: 'strategy', kpis: ['okrObjectives', 'okrProgress', 'battles', 'align'], bench: 'strategy',
    sections: ['kpi', 'okr', 'dist:grade', 'trend:headcount', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 风险 risk（2） ========== */
  'x-comply': {
    dim: 'risk', kpis: ['records', 'completeness', 'disputes', 'skillCoverage'], bench: 'risk',
    sections: ['kpi', 'quality', 'compliance', 'dist:type', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'x-quality': {
    dim: 'risk', kpis: ['records', 'completeness', 'disputes', 'skillCoverage'], bench: 'risk',
    sections: ['kpi', 'quality', 'skills', 'dist:city', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 文化 culture（3） ========== */
  'cul-engage': {
    dim: 'culture', kpis: ['otHours', 'trainHours', 'satisfaction', 'exitSat'], bench: 'culture',
    sections: ['kpi', 'overtime', 'training', 'reasons', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'cul-hours': {
    dim: 'culture', kpis: ['otHours', 'trainHours', 'satisfaction', 'exitSat'], bench: 'culture',
    sections: ['kpi', 'overtime', 'dept:ot', 'trend:ot', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'cul-brand': {
    dim: 'culture', kpis: ['otHours', 'trainHours', 'satisfaction', 'exitSat'], bench: 'culture',
    sections: ['kpi', 'training', 'reasons', 'dept:perf', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 多元 diversity（2） ========== */
  'dv-fair': {
    dim: 'diversity', kpis: ['femalePct', 'femaleManager', 'promoFemale', 'payGap'], bench: 'diversity',
    sections: ['kpi', 'diversity', 'dist:grade', 'dept:salary', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'dv-loss': {
    dim: 'diversity', kpis: ['femalePct', 'femaleManager', 'promoFemale', 'payGap'], bench: 'diversity',
    sections: ['kpi', 'diversity', 'reasons', 'dist:tenure', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },

  /* ========== 地域 location（2） ========== */
  'loc-layout': {
    dim: 'location', kpis: ['cities', 'seatOccupied', 'rent', 'modes'], bench: 'location',
    sections: ['kpi', 'location', 'dist:city', 'dept:head', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
  'loc-mode': {
    dim: 'location', kpis: ['cities', 'seatOccupied', 'rent', 'modes'], bench: 'location',
    sections: ['kpi', 'location', 'dist:type', 'overtime', 'findings', 'mechanism', 'counter', 'bench', 'risk', 'action', 'accept', 'question', 'source'],
  },
};

/* 每份报告追加：findings 必在机制之前；source/defs 固定在最后 */
export const SECTION_ORDER_NOTE = 'kpi → 分布/对比 → 趋势 → findings → mechanism → counter → bench → risk → action → accept → question → source';
