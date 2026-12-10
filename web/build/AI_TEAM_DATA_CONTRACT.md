# AI 人才组队 · 数据契约 v1（Lead 冻结版）

生成物：
- `web/data/ai-team-data.js` → 内容为 `window.AI_TEAM = {...};`（末尾一个分号，UTF-8）
- `web/data/ai-team-data.json` → 同一对象，纯 JSON（给测试/其他脚本用）

生成脚本：`web/build/ai-team-data.mjs`，运行 `node web/build/ai-team-data.mjs`（在仓库根目录或 web/ 下都能跑）。
要求：**确定性**。同一输入两次运行，除 `meta.generatedAt` 外逐字节一致；`meta.generatedAt` 直接取 `meta.asOf + 'T00:00:00+08:00'`，不要用 `new Date()`。

真实数据源（全部只读）：
- `web/data/talent-data.json`（3000 在册、61 技能、645 岗位、147 组织）
- `web/data/organization-graph.json`（组织树 + 600 异动事件）
- `web/lib/talent-search.mjs` 的 `loadTalentIndex()`（**姓名/城市/等级/技能等级**以它为准，保证与「人才搜推」一致；它内部已处理 246 位画像姓名与确定性姓名）
- `output/sim_data/csv/PRJ*.csv`、`ORG*.csv`、`POP*.csv`
- `web/lib/talent-arena.js`（只读解析其中 `const PROJECTS = [...]`；解析失败用文末兜底表，不能构建失败）

命名：`personId` 一律用 `E00000001` 这种；`name` 用索引里的 `name`；项目 `code` 用 `PRJ00xxx`。

---

## 顶层结构

```js
window.AI_TEAM = {
  schemaVersion: 1,
  meta: {...},        // 见下
  forms: [Form],      // 9 个 AI 角色形态（含 FDE）
  teamForms: [TeamForm], // 6 个组队模板
  projects: [Project],   // 14 个真实立项项目，按优先级/预算排序
  sandbox: {teams: [SandboxTeam]}, // 6 支沙盘编队（与 talent-arena.js 对齐）
  dataGaps: [Gap],       // 12 条补数清单
  kpis: {...},
  legend: {...}
}
```

### meta

```js
meta: {
  asOf: '2026-10-31',
  generatedAt: '2026-10-31T00:00:00+08:00',
  title: 'AI 人才组队',
  subtitle: '从立项拆解到编队落地',
  disclaimer: '演示数据：项目/人员均为项目内模拟数据，不指向真实个人；AI 角色供给为技能代理测算，不是任职资格结论。',
  counts: { people: 3000, projects: 176, projectsInBoard: 14, forms: 9, teamForms: 6, sandboxTeams: 6 },
  formulas: {
    fdeFit: '规则评分，非模型预测。基础 30 分 + 各驱动项加权，clamp 0–100：项目类型、优先级、风险、规模、需求变更率、健康度、延期、客户属性。驱动项见 projects[].fdeFit.drivers。',
    candidateFit: 'fit = round(100 × (0.55×技能代理覆盖 + 0.15×职级契合 + 0.10×组织邻近 + 0.20×可用性))。技能覆盖按 forms[].capabilities 权重加权；公司无对应技能标签的能力记为 unobservable，不计入分母、单独列出。',
    supply: '可迁移供给 = 对某形态技能代理覆盖 ≥ 0.60 的人；关键缺口 = 覆盖 ≥ 0.60 且职级在带内的人 < 3。',
    sandboxUpgrade: 'AI 编队增配按每个 AI 席位折算 0.5 个传统 FTE 产能（演示假设，不是承诺）；缺口 = max(0, 需求 FTE − 现有 FTE − AI 折算)。'
  },
  sources: [
    {key:'talent', label:'人才与技能', detail:'talent-data.json · 3000 人 / 61 技能', rows:3000},
    {key:'org', label:'组织与异动', detail:'organization-graph.json · 147 组织 / 600 事件', rows:147},
    {key:'project', label:'项目立项与执行', detail:'PRJ01/03/07/08/09/18/24/33/34', rows:176},
    {key:'arena', label:'沙盘编队假设', detail:'lib/talent-arena.js · 12 人 / 6 编队', rows:6}
  ],
  notes: ['FDE 等 AI 形态在公司岗位序列中不存在，岗位匹配不可用，只能做技能代理与缺口标注。', '可用性来自 PRJ08 在项成员的实际 FTE，不是实时占用。']
}
```

### Form（9 个）

```js
{
  id:'fde',                 // fde / ai-app / agent / model / ai-pm / data-eval / platform / sec / knowledge
  name:'FDE 前置交付工程师', en:'Forward Deployed Engineer',
  family:'delivery',        // delivery / build / define / assure
  tagline:'扎在客户现场，把 AI 变成能验收的结果。',
  mission:'...',            // 一句话使命
  responsibilities:[ '...', ... ],   // 4–5 条
  capabilities:[ {code:'SK_PMO_0803', name:'交付实施方法', weight:0.28, minLevel:3}, ... ], // 权重和 = 1，只允许 61 技能里的 code
  unobservable:[ '客户现场驻场', '方案共创', ... ],  // 公司无标签、不能测的能力，2–4 条
  deliverables:[ '...', ... ],  // 2–3 条
  metrics:[ {name:'首价值时间', target:'≤ 4 周'}, ... ], // 2–3 条
  interfaces:{ up:'...', down:'...' },
  misfit:[ '...', ... ],     // 2–3 条常见误配
  grade:{min:'P5', max:'P8'},
  scarcity:{level:'高', supply:0, closestRoles:['实施顾问','项目经理'], note:'...'},
  supply:{people:0, certified:0, coverageAvg:0}, // 用 61 技能代理真实计算
  color:'#...', icon:'fde'   // icon 见下
}
```

- 9 个形态 id 固定：`fde`、`ai-app`、`agent`、`model`、`ai-pm`、`data-eval`、`platform`、`sec`、`knowledge`。
- `icon` 固定枚举：`fde | app | agent | model | pm | eval | platform | sec | knowledge`。
- `supply.people` = 3000 人中技能代理覆盖 ≥0.60 的人数；`certified` = 其中至少 1 项能力为 certified 的（`certifiedLevel != null`）。`coverageAvg` 为 0–1，保留 2 位小数。

### TeamForm（6 个）

```js
{
  id:'fde-spearhead',
  name:'FDE 尖刀组', en:'FDE Spearhead',
  tagline:'一个小队，四周内把价值放到客户桌上。',
  size:{min:3, max:3, typical:3},
  composition:[ {formId:'fde', count:1, fte:1, note:'组长，驻场'}, ... ],
  fte:3,
  fitTypes:['客户定制','内部工具'],
  fitWhen:'需求不确定、需要现场共创、要快速看到价值。',
  notFit:'平台长期建设、纯训练/预研。',
  ttfv:{min:3, max:5, unit:'周'},
  costBand:'中',                 // 低/中/高
  monthlyCostWan: 14.2,          // 按 PRJ08 各职级日均成本 × 21.75 推算，保留 1 位
  risks:[ '...', '...' ],        // 2–3 条
  kpis:[ '...', '...' ]          // 2–3 条
}
```

- 6 个 id 固定：`fde-spearhead`、`ai-delivery`、`platform-mix`、`cocreate`、`model-sprint`、`lean-fde`。
- `composition[].formId` 只能取 9 个形态 id；`count` 可为 0.5（兼职）；`fte` 与 count 一致（0.5 表示半人）。

### Project（14 个）

选择规则（写进脚本注释）：从 `PRJ01` 中 `lifecycle_status ∈ {进行中, 已立项, 立项审批中, 延期}` 的项目里，按 `project_type` 分组各取 1–2 个（优先级 P0>P1>P2，其次预算降序），共 12–14 个，必须覆盖：客户定制、自研产品、战略攻坚、基础设施、数据治理、技术预研、合规改造、内部工具。

```js
{
  code:'PRJ00103', name:'华东制造客户扩容', short:'华东制造扩容',
  type:'客户定制', priority:'P1', status:'进行中',
  org:{id:'ORG0064', name:'云与客户服务事业群'},   // 用 ORG02 的 org_name
  period:{start:'2026-08', end:'2027-08', months:13},
  effortPm:10.2, budget:6436224.3, scale:'大', risk:'高',
  facts:{                    // 全部真实聚合，没有就 0/null
    requirements: number, requirementsDone: number, changeRate: number, storyPoints: number,
    actualFte: number, members: number, overtimeRate: number,
    health: number|null, healthLight:'绿|黄|红|null', redWeeks: number,
    satisfaction: number|null, roi: number|null, milestones: number, milestoneHitRate: number|null
  },
  fdeFit:{ score: 86, level:'强烈建议', tone:'strong',   // tone: strong|recommend|optional|no；level 对应 强烈建议/建议/可选/不需要
    drivers:[ {key:'type', label:'项目类型', value:'客户定制', weight:0.22, points:22, note:'客户现场交付'} ],
    verdict:'...',            // 一句话结论
    counterpoints:['...']     // 1–2 条反方证据
  },
  recommendedTeamFormId:'fde-spearhead',
  alternativeTeamFormIds:['ai-delivery','lean-fde'],
  aiDecomp:{
    summary:'...',
    confidence:'中',          // 高/中/低
    assumptions:['...'],      // 2–3 条
    workstreams:[ Workstream ] // 4–6 个
  },
  needs:[ Need ],             // 5–7 个角色槽位
  candidates:[ Candidate ]    // 每个 need 3–4 个，按 needId 关联
}
```

Workstream：

```js
{
  id:'ws1', name:'现场诊断与价值对齐', objective:'...', deliverable:'...',
  tasks:[ Task ]  // 3–6 个
}
```

Task：

```js
{
  id:'t1', name:'驻场访谈 3 个车间班组，产出痛点清单',
  source:'template' | 'PRJ18',      // PRJ18 表示任务名直接来自真实需求
  requirementId:'REQ0000123'|null, storyPoints: number|null,
  aiLeverage:'高'|'中'|'低',        // 高 = AI 可承担主要工作量
  aiShare: 0.7,                     // 0–1，AI 可承担比例
  formId:'fde',                     // 见 9 形态
  roleCode:'PR-OPS',                // PRJ03 角色码或空串
  fte: 0.5,
  skills:[ {code:'SK_PMO_0803', name:'交付实施方法', level:3}, ... ], // 1–3 个，只允许 61 技能
  output:'...', acceptance:'...', note:'...'
}
```

Need：

```js
{
  id:'n1', formId:'fde', roleCode:'PR-OPS', title:'现场交付负责人',
  fte:1, grade:{min:'P5', max:'P7'},
  mustSkills:[ {code, name, level} ],   // 2–4 个
  unobservable:['...'],                 // 0–2 个
  source:'PRJ03 PR-OPS · FDE 能力画像',
  priority:'必配'|'建议'|'可选'
}
```

Candidate：

```js
{
  needId:'n1', personId:'E00000123', name:'陈望', dept:'云与客户服务事业群/交付中心', deptPath:'...',
  position:'实施顾问', grade:'P6', city:'上海', status:'正式在职',
  fit: 82, coverage: 0.71, availability: 0.35,      // 0–1，两位小数
  gradeFit: 1, deptNear: false,
  reasons:[ '交付实施方法 L4 / 要求 L3', '客户成功运营 L5' ],   // 2–3 条，来自真实等级
  gaps:[ '缺：需求分析（要求 L3，现 L2）' ],                     // 0–2 条
  unobservable:['客户现场驻场']                                  // 0–2 条
}
```

排序：同一 need 内 `fit` 降序；fit 相同按 personId。

### SandboxTeam（6 个）

id 固定与 `talent-arena.js` 对齐：`recommend`、`console`、`copilot`、`customer`、`data`、`cloud`。

```js
{
  id:'recommend', project:'星图推荐重构', team:'星图先锋队', strategy:'增长与体验',
  roles:['算法','后端','数据'],
  baseline:{ demandFte:2.3, currentHeadcount:2, currentFte:2, gapFte:0.3, health:88, monthlyCostWan:22.6 },
  upgrades:[
    { teamFormId:'fde-spearhead', name:'FDE 尖刀组', additions:[{formId:'fde', label:'FDE', count:1, note:'驻场'}],
      headcount:5, addedFte:3, fteAfter:5, gapAfter:0, healthEst:93, ttfvWeeks:4, monthlyCostWan:38.4,
      why:'...', risk:'...' }
  ],
  recommendation:{ teamFormId:'fde-spearhead', why:'...' }
}
```

- `baseline.demandFte` 用 PROJECTS 的 demand 数组在项目 active 月份上取均值（保留 1 位）；`currentHeadcount` 用 PEOPLE 的 home 归属计数；`currentFte` = 在岗且岗位契合的人数（岗位匹配 1.0 / 跨岗 0.7，与 arena 口径一致）；`health` 用 arena 同款公式估算（55% 人员满足度 + 45% 关键技能覆盖度，取 6 月观测点）；拿不准就按 arena 口径写明注释。
- `upgrades` 至少给 3 个：`fde-spearhead`、`ai-delivery`、`platform-mix`；每个数字都要能由 baseline + teamForm 组合推出来，`why` 是一句人话。

### Gap（12 条）

```js
{
  id:'g1', priority:'P0',               // P0 立刻补 / P1 本季度 / P2 可后置
  area:'岗位与编制',
  missing:'公司岗位序列没有 FDE / AI 应用 / Agent 等 AI 形态，645 个岗位里 0 个可用',
  impact:'组队只能按技能代理选人，不能按任职资格匹配；外部招聘没有对标 JD。',
  evidence:'ORG07 645 岗位 · ORG10 822 版 JD，均无 AI 形态岗位族',
  fix:'在 ORG07 增 AI 岗位族（FDE/AI 应用/Agent/评测/平台/安全），补 6–8 条 JD 与任职资格，先覆盖 3 个试点项目。',
  owner:'HRBP + 数字人才发展',
  effort:'2–3 周',
  enables:['form-match','jd-compare']   // 补上后解锁的能力，枚举自 form-match|jd-compare|supply|availability|unit-economics|quality|onsite|external|ai-asset|task-wbs
}
```

12 条缺口至少覆盖：AI 岗位序列/编制、AI 技能标签、员工 AI 使用观测、任务级 WBS、驻场记录、外部人才池、AI 单位经济（token/算力）、AI 交付质量与采纳率、技能-任务映射、实时可用性、客户价值归因、AI 资产台账。

### kpis

```js
kpis:{
  projectsInBoard: 14,
  fdeRecommended: 6,          // fdeFit.tone ∈ {strong, recommend}
  transferableSupply: 420,    // 9 形态 supply.people 去重人数
  criticalGapForms: 5,        // supply.people < 3 的形态数
  medianTtfvWeeks: 5,
  gapCount: {p0:4, p1:5, p2:3}
}
```

### legend

```js
legend:{
  tone:{strong:'强烈建议', recommend:'建议', optional:'可选', no:'不需要'},
  leverage:{'高':'AI 可承担主要工作量','中':'AI 辅助、人把关','低':'人主导、AI 打杂'},
  priority:{P0:'立刻补',P1:'本季度',P2:'可后置'}
}
```

---

## 数据诚实性红线

1. 不允许编造 `facts` / `supply` / `fit`：全部由脚本从源数据算出来，脚本里注明公式。
2. 公司没有的 AI 技能（Agent、提示工程、评测、驻场）不要伪装成有数据，放 `unobservable`。
3. `candidateFit` 只解释「为什么是他」，不给「录用建议」；不输出性别、年龄、绩效排名。
4. 项目名、组织名、人名保持源数据；不要新增虚构人员。
5. 沙盘 6 支编队是虚构演示，`sandbox` 里保留 `fictional:true` 标记（每个 team 加 `fictional: true`）。

## 兜底（解析 talent-arena.js 失败时）

```js
const FALLBACK_TEAMS = [
  {id:'recommend',name:'星图推荐重构',team:'星图先锋队',strategy:'增长与体验',roles:['算法','后端','数据'],demand:[2,2.5,3,3,3,2.5,2,2,1,0,0,0],start:1,end:9},
  {id:'console',name:'增长实验工作台',team:'增长实验队',strategy:'增长与体验',roles:['前端','后端','测试'],demand:[0,0,1.5,2,2,2.5,2.5,3,3,2.5,2,1.5],start:3,end:12},
  {id:'copilot',name:'研发智能助手',team:'智能助手攻坚队',strategy:'智能化突破',roles:['算法','前端','后端'],demand:[0,1.5,2,2.5,3,3,3,2.5,2.5,2,2,1.5],start:2,end:12},
  {id:'customer',name:'智能客服 2.0',team:'客服突击队',strategy:'智能化突破',roles:['后端','算法','测试'],demand:[1.5,2,2.5,3,3,2.5,2,1,0,0,0,0],start:1,end:8},
  {id:'data',name:'数据中台升级',team:'数据基石队',strategy:'技术底座',roles:['数据','后端','测试'],demand:[2,2.5,3,3,2.5,2,1.5,1.5,1.5,1.5,1,1],start:1,end:12},
  {id:'cloud',name:'云原生可靠性',team:'云盾保障队',strategy:'技术底座',roles:['运维','后端','测试'],demand:[1.5,1.5,2,2,2,2.5,2.5,2,2,2,1.5,1.5],start:1,end:12}
];
const FALLBACK_HOME = {recommend:2,console:2,copilot:2,customer:2,data:2,cloud:2};
```
