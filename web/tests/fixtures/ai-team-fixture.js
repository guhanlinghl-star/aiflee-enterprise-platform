/* 极小假数据：只够渲染 AI 组队板块骨架，供未拿到真实数据时跑通浏览器测试。
   真实数据 web/data/ai-team-data.js 到位后，测试自动切换，不再使用本文件。 */
(() => {
  'use strict';

  const forms = [
    {
      id: 'fde', name: 'FDE 前置交付工程师', en: 'Forward Deployed Engineer', icon: 'fde', color: '#0071e3',
      family: '交付', tagline: '把需求、数据、评测和验收带到客户现场。',
      mission: '在需求不确定的项目里，用可运行的切片换回真实约束。',
      responsibilities: ['现场拆解需求', '搭建可运行原型', '定义验收口径', '把问题带回产品与工程'],
      capabilities: [
        { code: 'S01', name: '需求访谈', weight: 0.22, minLevel: 3 },
        { code: 'S02', name: '原型交付', weight: 0.2, minLevel: 3 },
        { code: 'S03', name: '数据评测', weight: 0.18, minLevel: 2 }
      ],
      unobservable: ['客户现场影响力', '模糊需求下的取舍'],
      deliverables: ['4 周可运行切片', '验收清单', '复用资产'],
      metrics: [{ name: '首价值周期', target: '≤5 周' }],
      interfaces: { up: '项目负责人 / 客户', down: 'AI 应用、平台、数据评测' },
      misfit: ['把 FDE 当驻场外包', '需求已冻结还前置 FDE'],
      grade: { min: 'P6', max: 'P7' },
      scarcity: { level: '极高', supply: 18, closestRoles: ['解决方案架构师', '资深实施'], note: '全国可迁移供给不足 20 人。' },
      supply: { people: 18, certified: 4, coverageAvg: 0.62 }
    },
    { id: 'ai-app', name: 'AI 应用工程师', en: 'AI Application Engineer', icon: 'app', tagline: '把模型接进业务流程。', mission: '构建可上线的 AI 应用。', responsibilities: ['应用开发'], capabilities: [], unobservable: [], deliverables: ['应用'], metrics: [], interfaces: {}, misfit: ['只会调 API'], grade: { min: 'P5', max: 'P6' }, scarcity: { level: '高', supply: 60 }, supply: { people: 60, certified: 20, coverageAvg: 0.58 } },
    { id: 'agent', name: 'Agent 工程师', en: 'Agent Engineer', icon: 'agent', tagline: '让模型会调用工具。', mission: '构建可控的 Agent 流程。', responsibilities: ['编排'], capabilities: [], unobservable: [], deliverables: ['Agent'], metrics: [], interfaces: {}, misfit: ['无评测就上线'], grade: { min: 'P5', max: 'P7' }, scarcity: { level: '高', supply: 42 }, supply: { people: 42, certified: 11, coverageAvg: 0.51 } },
    { id: 'model', name: '模型工程师', en: 'Model Engineer', icon: 'model', tagline: '训练与微调。', mission: '把模型能力做到可用。', responsibilities: ['训练'], capabilities: [], unobservable: [], deliverables: ['模型'], metrics: [], interfaces: {}, misfit: ['用训练解决数据问题'], grade: { min: 'P6', max: 'P8' }, scarcity: { level: '高', supply: 35 }, supply: { people: 35, certified: 9, coverageAvg: 0.55 } },
    { id: 'ai-pm', name: 'AI 产品经理', en: 'AI Product Manager', icon: 'pm', tagline: '定义什么值得被 AI 做。', mission: '把业务问题翻译成 AI 边界。', responsibilities: ['定义'], capabilities: [], unobservable: [], deliverables: ['PRD'], metrics: [], interfaces: {}, misfit: ['只写需求不验效果'], grade: { min: 'P6', max: 'P7' }, scarcity: { level: '中', supply: 80 }, supply: { people: 80, certified: 22, coverageAvg: 0.6 } },
    { id: 'data-eval', name: '数据评测工程师', en: 'Data & Evaluation', icon: 'eval', tagline: '没有评测就没有 AI 交付。', mission: '让效果可被度量。', responsibilities: ['评测集'], capabilities: [], unobservable: [], deliverables: ['评测报告'], metrics: [], interfaces: {}, misfit: ['拿离线分数代替业务验收'], grade: { min: 'P5', max: 'P7' }, scarcity: { level: '极高', supply: 12 }, supply: { people: 12, certified: 3, coverageAvg: 0.44 } },
    { id: 'platform', name: 'AI 平台工程师', en: 'AI Platform Engineer', icon: 'platform', tagline: '把能力变成基础设施。', mission: '提供稳定、可观测的 AI 底座。', responsibilities: ['平台'], capabilities: [], unobservable: [], deliverables: ['平台'], metrics: [], interfaces: {}, misfit: ['过度建设平台'], grade: { min: 'P6', max: 'P8' }, scarcity: { level: '中', supply: 55 }, supply: { people: 55, certified: 18, coverageAvg: 0.57 } },
    { id: 'sec', name: 'AI 安全与合规', en: 'AI Security & Compliance', icon: 'sec', tagline: '先划红线，再谈效果。', mission: '让 AI 使用可审计。', responsibilities: ['合规'], capabilities: [], unobservable: [], deliverables: ['评估报告'], metrics: [], interfaces: {}, misfit: ['上线前才找合规'], grade: { min: 'P6', max: 'P8' }, scarcity: { level: '极高', supply: 9 }, supply: { people: 9, certified: 2, coverageAvg: 0.4 } },
    { id: 'knowledge', name: '知识工程师', en: 'Knowledge Engineer', icon: 'knowledge', tagline: '把组织经验变成可检索资产。', mission: '构建可维护的知识底座。', responsibilities: ['知识治理'], capabilities: [], unobservable: [], deliverables: ['知识库'], metrics: [], interfaces: {}, misfit: ['把文档堆进向量库'], grade: { min: 'P5', max: 'P7' }, scarcity: { level: '中', supply: 109 }, supply: { people: 109, certified: 30, coverageAvg: 0.63 } }
  ];

  const teamForms = [
    {
      id: 'fde-spearhead', name: 'FDE 尖刀组', en: 'FDE Spearhead', tagline: '一个 FDE 带两名应用与评测，四周拿到首价值。',
      size: { min: 3, max: 4, typical: 3 }, fte: 3.5, fitTypes: ['探索型', '共创型'], fitWhen: '需求未冻结、需要现场共创、4 周内要可运行切片', notFit: '需求稳定、纯算力交付', ttfv: { min: 4, max: 5, unit: '周' }, costBand: '中', monthlyCostWan: 38.5, risks: ['FDE 供给不足', '客户侧接口人不到位'], kpis: ['首价值周期'], composition: []
    },
    {
      id: 'ai-delivery', name: 'AI 交付组', en: 'AI Delivery Squad', tagline: '产品、应用、评测、平台的标准交付编队。',
      size: { min: 5, max: 6, typical: 5 }, fte: 5.5, fitTypes: ['交付型'], fitWhen: '需求基本明确、要进入规模化交付', notFit: '早期探索、需求高频变化', ttfv: { min: 6, max: 8, unit: '周' }, costBand: '高', monthlyCostWan: 56, risks: ['跨角色协同成本', '评测资源排队'], kpis: ['按期交付率'], composition: []
    },
    {
      id: 'lean-fde', name: '精益 FDE 组', en: 'Lean FDE', tagline: '一个 FDE 加平台自助能力，压低固定编制。',
      size: { min: 2, max: 3, typical: 2 }, fte: 2.5, fitTypes: ['探索型', '轻量型'], fitWhen: '单点场景验证、预算受限', notFit: '多工作流并行、强合规场景', ttfv: { min: 3, max: 4, unit: '周' }, costBand: '低', monthlyCostWan: 26, risks: ['单点依赖 FDE'], kpis: ['验证成本'], composition: []
    }
  ];

  const driverLabels = [
    ['requirement', '需求不确定性'], ['verification', '可验证性'], ['change', '变更频率'], ['data', '数据可用性'],
    ['stakeholder', '干系人复杂度'], ['onSite', '现场共创需求'], ['aiLeverage', 'AI 杠杆'], ['risk', '交付风险']
  ];

  function project(i, name, type, priority) {
    const score = i === 0 ? 86 : i === 1 ? 74 : 60 - i;
    return {
      code: 'PRJ' + String(i + 1).padStart(2, '0'), name: name, short: name.slice(0, 8),
      type: type, priority: priority, status: i % 3 === 0 ? '进行中' : '待启动',
      org: { id: 'ORG' + i, name: i % 2 ? '云与智能事业部' : '企业数字化事业部' },
      period: { start: '2026-08-01', end: '2026-12-31', months: 5 },
      effortPm: 22.5, budget: 1200000, scale: i === 0 ? '集团级' : '单事业部', risk: i === 0 ? '中高' : '中',
      facts: {
        requirements: 120, requirementsDone: 74, changeRate: 0.28, storyPoints: 320,
        actualFte: 8.5, members: 11, overtimeRate: 0.17, health: 72, healthLight: i === 0 ? '黄' : '绿',
        redWeeks: 2, satisfaction: 3.8, roi: 1.6, milestones: 6, milestoneHitRate: 0.67
      },
      fdeFit: {
        score: score, level: score >= 80 ? '强烈建议' : '建议', tone: score >= 80 ? 'strong' : 'recommend',
        drivers: driverLabels.map((d, k) => ({
          key: d[0], label: d[1], value: ['高', '中', '低'][(i + k) % 3], weight: 0.12, points: 12 - k,
          note: '来自 PRJ' + String(i + 1).padStart(2, '0') + ' 台账'
        })),
        verdict: '需求尚未冻结、验收口径需要现场共创，FDE 前置能缩短首价值周期。',
        counterpoints: ['客户侧数据接口人每周只能投入 0.5 天。', '若 3 周内需求冻结，FDE 可降为兼职。']
      },
      recommendedTeamFormId: 'fde-spearhead',
      alternativeTeamFormIds: ['ai-delivery', 'lean-fde'],
      aiDecomp: {
        summary: name + '：把项目拆成两个可验收工作流，先用两周做出可运行切片，再补齐评测与上线。',
        confidence: '中',
        assumptions: ['客户能提供 2 个真实样本集', '业务方能每周参加一次验收'],
        workstreams: [
          {
            id: 'ws1', name: name + ' · 需求与切片共创', objective: '把模糊需求收敛成可验收切片。', deliverable: '可运行 Demo',
            tasks: [
              { id: 'T1', name: name + ' · 现场访谈与需求拆解', source: 'PRJ18', requirementId: 'REQ-12', storyPoints: 8, aiLeverage: '中', aiShare: 0.3, formId: 'fde', roleCode: 'FDE', fte: 1, skills: [{ code: 'S01', name: '需求访谈', level: 3 }], output: '需求切片', acceptance: '业务方签字', note: '' },
              { id: 'T2', name: name + ' · 可运行原型搭建', source: 'template', storyPoints: 13, aiLeverage: '高', aiShare: 0.55, formId: 'fde', roleCode: 'FDE', fte: 1, skills: [{ code: 'S02', name: '原型交付', level: 3 }], output: 'Demo', acceptance: '跑通主流程', note: '' }
            ]
          },
          {
            id: 'ws2', name: name + ' · 评测与上线准备', objective: '让效果可度量。', deliverable: '评测报告',
            tasks: [
              { id: 'T3', name: name + ' · 评测集与指标定义', source: 'template', storyPoints: 5, aiLeverage: '中', aiShare: 0.4, formId: 'data-eval', roleCode: 'EVAL', fte: 1, skills: [{ code: 'S03', name: '数据评测', level: 2 }], output: '评测集', acceptance: '覆盖 3 类场景', note: '' }
            ]
          }
        ]
      },
      needs: [
        {
          id: 'N1', formId: 'fde', roleCode: 'FDE', title: 'FDE 前置交付', fte: 2, grade: { min: 'P6', max: 'P7' },
          mustSkills: [{ code: 'S01', name: '需求访谈', level: 3 }, { code: 'S02', name: '原型交付', level: 3 }],
          unobservable: ['客户现场影响力'], source: 'PRJ18', priority: '必配'
        },
        {
          id: 'N2', formId: 'data-eval', roleCode: 'EVAL', title: '数据评测', fte: 1, grade: { min: 'P5', max: 'P6' },
          mustSkills: [{ code: 'S03', name: '数据评测', level: 2 }], unobservable: [], source: 'template', priority: '建议'
        }
      ],
      candidates: i > 1 ? [] : [
        { needId: 'N1', personId: 'P' + i + '01', name: i === 0 ? '林知远' : '周砚秋', dept: '解决方案部', deptPath: '云与智能 / 解决方案部', position: '资深解决方案架构师', grade: 'P7', city: '上海', status: '内部可转', fit: 86, coverage: 0.78, availability: 0.8, gradeFit: 1, deptNear: true, reasons: ['做过 3 个同类共创项目', '技能覆盖 FDE 前 3 项'], gaps: ['缺评测经验'], unobservable: ['客户现场影响力'] },
        { needId: 'N1', personId: 'P' + i + '02', name: i === 0 ? '陈屿' : '许闻舟', dept: '交付部', deptPath: '云与智能 / 交付部', position: '实施顾问', grade: 'P6', city: '北京', status: '内部可转', fit: 79, coverage: 0.66, availability: 0.5, gradeFit: 1, deptNear: true, reasons: ['交付经验完整'], gaps: ['缺原型能力'], unobservable: ['模糊需求取舍'] },
        { needId: 'N2', personId: 'P' + i + '03', name: i === 0 ? '苏念' : '顾清和', dept: '数据平台部', deptPath: '云与智能 / 数据平台部', position: '数据工程师', grade: 'P6', city: '杭州', status: '内部可转', fit: 82, coverage: 0.74, availability: 0.9, gradeFit: 1, deptNear: false, reasons: ['评测集建设经验'], gaps: [], unobservable: [] },
        { needId: 'N2', personId: 'P' + i + '04', name: i === 0 ? '何棠' : '沈青梧', dept: '算法部', deptPath: '云与智能 / 算法部', position: '算法工程师', grade: 'P5', city: '深圳', status: '内部可转', fit: 73, coverage: 0.55, availability: 0.6, gradeFit: 1, deptNear: false, reasons: ['离线评测熟练'], gaps: ['缺业务验收经验'], unobservable: [] }
      ]
    };
  }

  const projects = [
    project(0, '零售智能导购共创', '探索型', 'P0'),
    project(1, '制造知识库问答', '交付型', 'P0'),
    project(2, '客服 Agent 试点', '探索型', 'P1'),
    project(3, '合同审查助手', '交付型', 'P1'),
    project(4, '研发代码助手', '平台型', 'P0'),
    project(5, '门店补货预测', '探索型', 'P1'),
    project(6, '财务对账自动化', '交付型', 'P1'),
    project(7, '营销素材生成', '探索型', 'P2'),
    project(8, '供应链风险预警', '平台型', 'P2'),
    project(9, 'HR 政策问答', '交付型', 'P2'),
    project(10, '工业质检视觉', '探索型', 'P2'),
    project(11, '数据资产盘点', '平台型', 'P2')
  ];

  const gapSeed = [
    ['P0', '岗位族', '没有 AI 岗位族', '九种形态只能停留在技能代理'],
    ['P0', '使用观测', '没有员工 AI 使用观测', 'AI 承担比例无法被验证'],
    ['P0', '任务拆解', '没有任务级 WBS', '组队只能按角色不能按任务'],
    ['P1', '匹配口径', 'FDE 适配度尚未回测', '分数只能排序不能预测'],
    ['P1', 'JD', '缺少 AI 岗位 JD 对照', '外部招聘无法校准'],
    ['P1', '供给', '可迁移供给未去重', '总量可能高估'],
    ['P1', '可用性', '员工可用性靠自报', 'FTE 折算不稳定'],
    ['P2', '成本', '缺职级费率', '单位经济无法核算'],
    ['P2', '质量', '缺交付质量基线', '验收标准不一致'],
    ['P2', '驻场', '缺驻场成本口径', 'FDE 经济性算不清'],
    ['P2', '外部', '外部人才池未接入', '稀缺形态无兜底'],
    ['P2', '资产', 'AI 资产复用未计量', '复利效应看不到']
  ];

  window.AI_TEAM = {
    schemaVersion: '0.9-fixture',
    meta: {
      asOf: '2026-10-31',
      generatedAt: '2026-11-11T00:00:00+08:00',
      title: 'AI 人才组队',
      subtitle: '立项拆解到编队落地',
      disclaimer: '测试假数据：仅用于渲染骨架，不代表任何真实项目或个人。',
      counts: { people: 3000, projects: 176, projectsInBoard: 12, forms: 9, teamForms: 3, sandboxTeams: 6 },
      formulas: {
        fdeFit: '30 + 8 项加权得分，规则阈值分档。',
        candidateFit: '0.55 技能 + 0.15 职级 + 0.10 组织邻近 + 0.20 可用性。',
        supply: '61 项 AI 技能代理去重求和。',
        sandboxUpgrade: '沙盘编制增配，不写回源台账。'
      },
      sources: [{ key: 'projects', label: '项目台账', detail: '测试假数据', rows: 176 }],
      notes: ['本页不构成任职或录用结论。']
    },
    kpis: {
      projectsInBoard: 12, fdeRecommended: 6, transferableSupply: 420, criticalGapForms: 5,
      medianTtfvWeeks: 5, gapCount: { p0: 3, p1: 4, p2: 5 }
    },
    forms: forms,
    teamForms: teamForms,
    projects: projects,
    dataGaps: gapSeed.map((g, i) => ({
      id: 'G' + String(i + 1).padStart(2, '0'), priority: g[0], area: g[1], missing: g[2], impact: g[3],
      evidence: '测试假数据，仅用于渲染。', fix: '由数据与 HR 共同补齐。', owner: 'HRBP + 数据团队',
      effort: (i % 3 + 1) + ' 周', enables: i < 3 ? ['form-match', 'task-wbs'] : ['quality']
    })),
    legend: {}
  };
})();
