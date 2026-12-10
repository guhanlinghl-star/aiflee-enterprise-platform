/* 独立的 12 人研发排兵布阵演示；不读取本站人员库或旧沙盘状态。 */
(function (root) {
  'use strict';
  const YEAR = 2027;
  const AS_OF_MONTH = 6; // 固定模拟观测时点；浏览月份不会改变实际完成状态。
  const STRATEGIES = [
    { id: 'growth', name: '增长与体验', color: '#3b82f6', goal: '推荐升级 + 实验闭环，打通从体验到增长的研发链路。', rhythm: 'Q1 模型攻坚 → Q3 实验上线 → Q4 成效复盘' },
    { id: 'intelligence', name: '智能化突破', color: '#a78bfa', goal: '以可靠的 AI 交付为前提，让客服与研发协作进入智能化。', rhythm: 'Q1 知识治理 → Q2 业务试点 → Q4 规模推广' },
    { id: 'foundation', name: '技术底座', color: '#2dd4bf', goal: '统一数据口径、提升系统韧性，为业务创新提供稳定底座。', rhythm: 'Q1 链路迁移 → Q3 容灾演练 → Q4 降本验收' }
  ];
  const PROJECTS = [
    { id: 'recommend', name: '星图推荐重构', short: '推荐重构', strategy: 'growth', owner: '林知远', actualProgress: 55, start: 1, end: 9, roles: ['算法', '后端', '数据'], demand: [2, 2.5, 3, 3, 3, 2.5, 2, 2, 1, 0, 0, 0], goal: '完成召回与排序升级，建立可解释的实验闭环。', phases: [[1, '架构设计'], [3, '模型攻坚'], [6, '灰度验证'], [9, '交付验收']] },
    { id: 'copilot', name: '研发智能助手', short: '研发助手', strategy: 'intelligence', owner: '许星河', actualProgress: 28, start: 2, end: 12, roles: ['算法', '前端', '后端'], demand: [0, 1.5, 2, 2.5, 3, 3, 3, 2.5, 2.5, 2, 2, 1.5], goal: '代码检索、生成与评审协作，先验证质量再扩大使用。', phases: [[2, '需求验证'], [4, '原型开发'], [7, '内测评估'], [10, '规模推广']] },
    { id: 'customer', name: '智能客服 2.0', short: '智能客服', strategy: 'intelligence', owner: '顾清禾', actualProgress: 65, start: 1, end: 8, roles: ['后端', '算法', '测试'], demand: [1.5, 2, 2.5, 3, 3, 2.5, 2, 1, 0, 0, 0, 0], goal: '知识库问答与人工兜底，确保回答可靠和业务可追溯。', phases: [[1, '知识治理'], [3, '集成开发'], [6, '业务试点'], [8, '稳定交接']] },
    { id: 'console', name: '增长实验工作台', short: '增长工作台', strategy: 'growth', owner: '苏沐', actualProgress: 25, start: 3, end: 12, roles: ['前端', '后端', '测试'], demand: [0, 0, 1.5, 2, 2, 2.5, 2.5, 3, 3, 2.5, 2, 1.5], goal: '统一实验配置与结果洞察，缩短增长实验的交付周期。', phases: [[3, '方案设计'], [5, '平台开发'], [8, '实验上线'], [11, '成效复盘']] },
    { id: 'data', name: '数据中台升级', short: '数据中台', strategy: 'foundation', owner: '周以宁', actualProgress: 42, start: 1, end: 12, roles: ['数据', '后端', '测试'], demand: [2, 2.5, 3, 3, 2.5, 2, 1.5, 1.5, 1.5, 1.5, 1, 1], goal: '指标口径统一、血缘治理与实时数据链路优化。', phases: [[1, '口径梳理'], [3, '链路迁移'], [6, '质量验收'], [9, '持续运营']] },
    { id: 'cloud', name: '云原生可靠性', short: '云原生', strategy: 'foundation', owner: '程屿', actualProgress: 50, start: 1, end: 12, roles: ['运维', '后端', '测试'], demand: [1.5, 1.5, 2, 2, 2, 2.5, 2.5, 2, 2, 2, 1.5, 1.5], goal: '容灾演练与资源弹性，建立发布可靠性护栏。', phases: [[1, '现状评估'], [4, '弹性改造'], [7, '容灾演练'], [10, '降本验收']] }
  ];
  const PEOPLE = [
    ['e01', '林知远', '算法', 'P7', '推荐 / 排序', 'recommend', 1, 12, 4.8],
    ['e02', '陈望', '后端', 'P6', '检索 / Java', 'recommend', 1, 12, 3.6],
    ['e03', '许星河', '算法', 'P7', '大模型 / RAG', 'copilot', 1, 12, 4.8],
    ['e04', '沈弈', '前端', 'P6', '编辑器 / React', 'copilot', 2, 12, 3.5],
    ['e05', '顾清禾', '后端', 'P7', '知识系统 / API', 'customer', 1, 12, 4.5],
    ['e06', '唐棠', '测试', 'P5', '质量 / 自动化', 'customer', 1, 9, 2.8],
    ['e07', '苏沐', '前端', 'P6', '数据可视化', 'console', 1, 12, 3.5],
    ['e08', '陆砚', '后端', 'P6', '实验平台 / Go', 'console', 1, 12, 3.6],
    ['e09', '周以宁', '数据', 'P7', '实时计算 / 治理', 'data', 1, 12, 4.6],
    ['e10', '温言', '数据', 'P6', '指标 / SQL', 'data', 1, 12, 3.4],
    ['e11', '程屿', '运维', 'P7', 'K8s / SRE', 'cloud', 1, 12, 4.5],
    ['e12', '宋澈', '测试', 'P6', '性能 / 容灾', 'cloud', 1, 12, 3.2]
  ].map(function (p) { return { id: p[0], name: p[1], role: p[2], level: p[3], skills: p[4], home: p[5], availableFrom: p[6], availableTo: p[7], monthlyCost: p[8] }; });
  const EVENTS = [
    { month: 2, project: 'copilot', title: '沈弈加入项目', detail: '前端工程师 2 月到岗；此前不计入可用供给。', type: 'people' },
    { month: 3, project: 'recommend', title: '推荐模型冲刺', detail: '算法与数据角色需求提高，关注跨项目借调。', type: 'milestone' },
    { month: 4, project: 'customer', title: '客服集成峰值', detail: '需求达 3 FTE，测试容量与知识质量共同影响交付。', type: 'risk' },
    { month: 6, project: 'data', title: '数据链路迁移验收', detail: '验收后需求回落，可释放数据角色支援推荐。', type: 'milestone' },
    { month: 7, project: 'cloud', title: '容灾演练窗口', detail: '可靠性需求达 2.5 FTE，建议保留测试支援。', type: 'risk' },
    { month: 8, project: 'customer', title: '客服收尾交接', detail: '8 月后需求归零，原人员不会自动转岗，需在编队中调整。', type: 'milestone' },
    { month: 9, project: 'console', title: '增长实验发布', detail: '需求达 3 FTE，跨项目冲突会折算可交付供给。', type: 'risk' },
    { month: 10, project: 'customer', title: '唐棠进入休假期', detail: '10–12 月不可用；分配仍保留但不产生供给。', type: 'people' },
    { month: 10, project: 'recommend', title: '推荐项目已验收', detail: '10 月起需求归零，可将核心人才转向研发助手。', type: 'milestone' },
    { month: 12, project: 'copilot', title: '年度交付复盘', detail: '检查全年缺口、招聘投入和人员占用，不仅关注当前月。', type: 'milestone' }
  ];
  const PRESETS = [{ id: 'now', name: '现状' }, { id: 'focus', name: '重点攻坚' }, { id: 'balanced', name: '均衡配置' }, { id: 'support', name: '释放支援' }];
  const HIRE_MONTHS = [4, 4, 5, 6, 7, 8];
  const clamp = (n, a, b) => Math.min(b, Math.max(a, Number.isFinite(Number(n)) ? Number(n) : a));
  const round = n => Math.round(n * 100) / 100;
  const active = (p, m) => m >= p.start && m <= p.end;
  const available = (p, m) => m >= p.availableFrom && m <= p.availableTo;
  const match = (person, project) => project.roles.includes(person.role) ? 1 : 0.65;
  const orderedProjects = () => STRATEGIES.flatMap(s => PROJECTS.filter(p => p.strategy === s.id));
  const completedThrough = p => Math.min(AS_OF_MONTH + 1, p.start + (p.end - p.start + 1) * p.actualProgress / 100);
  const milestones = p => p.phases.map(a => ({ month: a[0], title: a[1], completed: a[0] < completedThrough(p) && a[0] <= AS_OF_MONTH }));
  function planningSnapshot() {
    return { year: YEAR, asOfMonth: AS_OF_MONTH, projects: orderedProjects().map(p => ({ id: p.id, strategy: p.strategy, actualProgress: p.actualProgress, completedThrough: round(completedThrough(p)), milestones: milestones(p) })), strategies: STRATEGIES.map(s => { const projects = PROJECTS.filter(p => p.strategy === s.id); return { id: s.id, progress: round(projects.reduce((sum, p) => sum + p.actualProgress, 0) / projects.length) }; }) };
  }
  function createState() {
    const state = { month: AS_OF_MONTH, strategy: 'all', selected: 'recommend', focusProject: '', view: '3d', aiLift: 1, hires: 0, preset: 'now', assignments: {} };
    for (let m = 1; m <= 12; m++) {
      state.assignments[m] = {};
      PEOPLE.forEach(p => { state.assignments[m][p.id] = [{ project: p.home, allocation: 100 }, { project: '', allocation: 0 }]; });
    }
    return state;
  }
  function applyPreset(state, id) {
    const next = createState();
    state.assignments = next.assignments;
    state.preset = id;
    state.aiLift = 1;
    state.hires = 0;
    if (id === 'now') return state;
    for (let m = 1; m <= 12; m++) {
      const plan = state.assignments[m];
      const put = (id, a, b) => { plan[id] = [{ project: a, allocation: b ? 50 : 100 }, { project: b || '', allocation: b ? 50 : 0 }]; };
      if (id === 'focus') {
        put('e03', m <= 6 ? 'recommend' : 'copilot');
        put('e10', m <= 6 ? 'recommend' : 'data');
        put('e12', m <= 8 ? 'customer' : 'cloud');
        put('e04', m >= 3 ? 'console' : 'copilot', m >= 3 ? 'copilot' : '');
      } else if (id === 'balanced') {
        const needs = PROJECTS.filter(p => active(p, m)).map(p => ({ p: p, remaining: p.demand[m - 1] }));
        PEOPLE.forEach(person => {
          if (!available(person, m)) { plan[person.id] = [{ project: '', allocation: 0 }, { project: '', allocation: 0 }]; return; }
          needs.sort((a, b) => (b.remaining * match(person, b.p) + (b.p.id === person.home ? 0.2 : 0)) - (a.remaining * match(person, a.p) + (a.p.id === person.home ? 0.2 : 0)));
          put(person.id, needs[0].p.id);
          needs[0].remaining -= match(person, needs[0].p);
        });
      } else if (id === 'support') {
        if (m <= 2) { put('e07', 'copilot'); put('e08', 'customer'); }
        if (m >= 6 && m <= 9) put('e10', 'data', 'recommend');
        if (m >= 9) { put('e05', 'copilot', 'console'); put('e06', 'console'); }
        if (m >= 10) { put('e01', 'copilot'); put('e02', 'console'); }
        if (m >= 8) put('e12', 'cloud', 'console');
      }
    }
    return state;
  }
  function setAssignment(state, month, personId, slot, project, allocation) {
    month = Math.round(clamp(month, 1, 12));
    if (!PEOPLE.some(p => p.id === personId) || ![0, 1].includes(slot)) return state;
    if (project && !PROJECTS.some(p => p.id === project)) return state;
    const a = [0, 50, 100].includes(Number(allocation)) ? Number(allocation) : 0;
    state.assignments[month][personId][slot] = { project: project, allocation: project ? a : 0 };
    state.preset = '';
    return state;
  }
  function calculate(state, month) {
    const m = Math.round(clamp(month || state.month, 1, 12));
    const lift = clamp(state.aiLift, 1, 1.5);
    const rows = PROJECTS.map(p => ({ project: p, demand: p.demand[m - 1], effectiveDemand: p.demand[m - 1] / lift, fte: 0, assignedFte: 0, hires: 0, members: [], roleFte: {}, active: active(p, m) }));
    const byId = Object.fromEntries(rows.map(r => [r.project.id, r]));
    const roster = [], conflicts = [];
    let used = 0, capacity = 0, idleAssigned = 0;
    PEOPLE.forEach(person => {
      const slots = (state.assignments[m] && state.assignments[m][person.id]) || [];
      const total = slots.reduce((sum, s) => sum + (byId[s.project] ? clamp(s.allocation, 0, 100) : 0), 0);
      const isAvailable = available(person, m);
      const conflict = total > 100;
      if (conflict) conflicts.push({ person: person, allocation: total });
      if (isAvailable) { capacity++; used += Math.min(total, 100) / 100; }
      roster.push({ person: person, slots: slots, allocation: total, available: isAvailable, conflict: conflict });
      slots.forEach(s => {
        const row = byId[s.project];
        if (!row || !s.allocation) return;
        const nominal = clamp(s.allocation, 0, 100) / 100;
        const actual = isAvailable ? nominal * Math.min(1, 100 / total) : 0;
        const matched = match(person, row.project);
        const fte = row.active ? actual * matched : 0;
        row.assignedFte += actual;
        row.fte += fte;
        row.roleFte[person.role] = (row.roleFte[person.role] || 0) + fte;
        row.members.push({ person: person, allocation: s.allocation, fte: round(fte), match: matched, available: isAvailable, conflict: conflict });
        if (!row.active) idleAssigned += actual;
      });
    });
    const hires = Math.round(clamp(state.hires, 0, 6));
    const arrived = HIRE_MONTHS.slice(0, hires).filter(h => h <= m).length;
    const recruited = [];
    for (let i = 0; i < arrived; i++) {
      const priorities = rows.filter(r => r.active).slice().sort((a, b) => (b.effectiveDemand - b.fte) - (a.effectiveDemand - a.fte));
      const row = priorities[0];
      if (!row || row.effectiveDemand <= row.fte) { recruited.push({ name: '招聘补充 ' + (i + 1), project: '', fte: 0, arrival: HIRE_MONTHS[i] }); continue; }
      const contribution = Math.min(1, row.effectiveDemand - row.fte);
      const role = row.project.roles[i % row.project.roles.length];
      row.fte += contribution; row.hires += contribution; row.roleFte[role] = (row.roleFte[role] || 0) + contribution;
      recruited.push({ name: '招聘补充 ' + (i + 1), project: row.project.id, role: role, fte: round(contribution), arrival: HIRE_MONTHS[i] });
      used += contribution;
    }
    rows.forEach(r => { r.gap = round(Math.max(0, r.effectiveDemand - r.fte)); r.surplus = round(Math.max(0, r.fte - r.effectiveDemand)); r.fte = round(r.fte); r.assignedFte = round(r.assignedFte); r.effectiveDemand = round(r.effectiveDemand); });
    const baseCost = PEOPLE.reduce((sum, p) => sum + (available(p, m) ? p.monthlyCost : 0), 0);
    const cost = baseCost + arrived * 3.5;
    const annualIncrementalCost = HIRE_MONTHS.slice(0, hires).reduce((sum, h) => sum + (13 - h) * 3.5, 0);
    return { month: m, projects: rows, roster: roster, recruits: recruited, conflicts: conflicts, availablePeople: capacity, arrivedHires: arrived, capacity: capacity + arrived, utilization: round(used / (capacity + arrived) * 100), allocatedFte: round(used), inactiveAllocation: round(idleAssigned), totalFte: round(rows.reduce((s, r) => s + r.fte, 0)), totalDemand: round(rows.reduce((s, r) => s + r.effectiveDemand, 0)), gap: round(rows.reduce((s, r) => s + r.gap, 0)), cost: round(cost), incrementalCost: round(arrived * 3.5), annualIncrementalCost: round(annualIncrementalCost) };
  }
  function yearSummary(state) {
    const months = Array.from({ length: 12 }, (_, i) => calculate(state, i + 1));
    return { months: months, gapFteMonths: round(months.reduce((s, m) => s + m.gap, 0)), cost: round(months.reduce((s, m) => s + m.cost, 0)), conflictMonths: months.filter(m => m.conflicts.length).length };
  }
  const MODEL = { YEAR: YEAR, AS_OF_MONTH: AS_OF_MONTH, strategies: STRATEGIES, projects: PROJECTS, people: PEOPLE, events: EVENTS, presets: PRESETS, hireMonths: HIRE_MONTHS, createState: createState, applyPreset: applyPreset, setAssignment: setAssignment, calculate: calculate, yearSummary: yearSummary, planningSnapshot: planningSnapshot };
  if (typeof module !== 'undefined' && module.exports) module.exports = MODEL;
  root.TalentSandboxModel = MODEL;

  function initTalentSandbox() {
    if (!root.document) return null;
    if (root.talentSandbox && root.talentSandbox.dispose) root.talentSandbox.dispose();
    const doc = root.document;
    const ids = ['sbCanvas', 'sbStrategies', 'sbViews', 'sbMonth', 'sbMonthLabel', 'sbPlay', 'sbReset', 'sbPresets', 'sbLevers', 'sbStats', 'sbProjectList', 'sbSelected', 'sbRoster', 'sbEvents', 'sbTimeline', 'sbInsight', 'sbStatus'];
    const dom = Object.fromEntries(ids.map(id => [id, doc.getElementById(id)]));
    if (!dom.sbCanvas) return null;
    const state = createState();
    const B = root.TalentBattleModel;
    state.battle = B ? B.createState() : { taskAssignments: {}, flags: [], history: [] };
    state.selectedTask = B ? B.tasks.find(t => t.project === state.selected && state.month >= t.start && state.month <= t.end).id : '';
    state.selectedPerson = '';
    const undoStack = [];
    if (dom.sbLevers) dom.sbLevers.replaceChildren();
    if (root.innerWidth < 600) state.view = 'plan';
    const cleanup = [];
    let timer = null, disposed = false, engine = null;
    const el = (tag, cls, text) => { const node = doc.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = String(text); return node; };
    const clear = node => { if (node) node.replaceChildren(); };
    const on = (node, event, fn, options) => { if (!node) return; node.addEventListener(event, fn, options); cleanup.push(() => node.removeEventListener(event, fn, options)); };
    const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
    const f = n => Number(n).toFixed(1);
    const signed = n => (n > 0 ? '+' : '') + f(n);
    const color = p => STRATEGIES.find(s => s.id === p.strategy).color;
    const visible = p => state.strategy === 'all' || p.strategy === state.strategy;
    const note = text => { if (dom.sbStatus) dom.sbStatus.textContent = text; };
    const selectProject = id => { state.selected = id; state.focusProject = id; if (B) { const tasks = B.tasks.filter(t => t.project === id); state.selectedTask = (tasks.find(t => state.month >= t.start && state.month <= t.end) || tasks[0]).id; } render(); };
    const remember = () => { undoStack.push(JSON.stringify(state)); if (undoStack.length > 40) undoStack.shift(); };
    function undo() { if (!undoStack.length) return; const snapshot = JSON.parse(undoStack.pop()); Object.keys(state).forEach(key => { delete state[key]; }); Object.assign(state, snapshot); render(); note('已撤销上一项变更，人员编队、任务绑定与目标旗恢复。'); }
    function selectTask(id) { if (!B || !B.tasks.some(t => t.id === id)) return; state.selectedTask = id; state.selected = B.tasks.find(t => t.id === id).project; if (state.focusProject && state.focusProject !== state.selected) state.focusProject = ''; render(); }
    function assignPerson(personId, taskId) {
      if (!B) return false;
      const person = PEOPLE.find(p => p.id === personId), task = B.tasks.find(t => t.id === taskId); if (!person || !task) return false;
      const evaluation = B.evaluate(person, task, state.month); if (!evaluation.available) { note(person.name + '在' + state.month + '月不可用，未更改任何分配。请调整月份或选择其他员工。'); return false; }
      remember(); setAssignment(state, state.month, person.id, 0, task.project, 100); setAssignment(state, state.month, person.id, 1, '', 0); B.setTask(state.battle, state.month, person.id, task.id);
      state.selectedTask = task.id; state.selected = task.project; state.selectedPerson = ''; if (state.focusProject && state.focusProject !== task.project) state.focusProject = ''; render();
      const planned = state.month < task.start || state.month > task.end;
      note(person.name + ' → ' + task.name + '（' + state.month + '月 100%，已清空副项目占用）；模拟匹配 ' + f(evaluation.score) + '%。' + (planned ? '此任务不在浏览月执行，仅登记计划，供给为 0。' : '') + (!evaluation.roleMatch || evaluation.missingSkills.length ? '提示：' + (!evaluation.roleMatch ? '岗位不匹配；' : '') + evaluation.missingSkills.map(s => s.name + ' ' + s.actualLevel + '/' + s.requiredLevel).join('、') + '，允许推演但需验证/辅导。' : '岗位与模拟技能要求相符。')); return true;
    }
    function makeDrop(node, taskId) {
      node.dataset.taskId = taskId;
      node.addEventListener('dragover', e => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; node.classList.add('is-drop-target'); });
      node.addEventListener('dragleave', () => node.classList.remove('is-drop-target'));
      node.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); node.classList.remove('is-drop-target'); const id = e.dataTransfer && (e.dataTransfer.getData('application/x-ts-person') || e.dataTransfer.getData('text/plain')); if (id) assignPerson(id, taskId); });
    }
    function taskAction(taskId) { if (state.selectedPerson) assignPerson(state.selectedPerson, taskId); else selectTask(taskId); }
    function renderBattle(result) {
      if (!B) return;
      const tasks = B.getAssignments(state.battle, state.month, PEOPLE, result), task = B.tasks.find(t => t.id === state.selectedTask) || B.tasks[0], current = tasks.find(r => r.task.id === task.id);
      const get = id => doc.getElementById(id), search = get('sbPeopleSearch'), query = search ? search.value.trim().toLowerCase() : '', pool = get('sbPeopleList'), board = get('sbTaskBoard'), detail = get('sbTaskDetail'), matches = get('sbMatchList'), flags = get('sbFlags');
      if (get('sbPoolTask')) get('sbPoolTask').textContent = '评估任务：' + task.name;
      if (get('sbSelectedTaskName')) get('sbSelectedTaskName').textContent = task.name;
      const evaluated = PEOPLE.map(person => ({ person: person, evaluation: B.evaluate(person, task, state.month), roster: result.roster.find(r => r.person.id === person.id) })).sort((a, b) => b.evaluation.score - a.evaluation.score || a.person.id.localeCompare(b.person.id));
      clear(pool);
      evaluated.filter(row => !query || (row.person.name + ' ' + row.person.role + ' ' + row.person.skills + ' ' + row.person.level).toLowerCase().includes(query)).forEach(row => {
        const person = row.person, ev = row.evaluation, card = button('', 'ts-drag-person' + (state.selectedPerson === person.id ? ' is-selected' : '') + (!ev.available ? ' is-unavailable' : '') + (!ev.roleMatch ? ' is-mismatch' : ''), () => { state.selectedPerson = state.selectedPerson === person.id ? '' : person.id; render(); note(state.selectedPerson ? '已选 ' + person.name + '，点击任一任务地块/任务卡即可调配；也可拖拽。' : '已取消人员选择。'); });
        card.dataset.personId = person.id; card.draggable = ev.available; card.setAttribute('aria-pressed', String(state.selectedPerson === person.id));
        const head = el('span', 'ts-drag-person-head'); head.append(el('strong', '', person.name), el('b', ev.score >= 70 ? 'ts-good' : 'ts-risk', f(ev.score) + '%')); card.append(head, el('span', 'ts-drag-person-meta', person.role + ' · ' + person.level + ' · ' + (ev.available ? state.month + '月可用' : '本月不可用')), el('small', 'ts-drag-person-skills', person.skills), el('small', 'ts-drag-person-fit', '岗位 ' + Math.round(ev.roleMatch * 100) + '% / 技能 ' + Math.round(ev.skillCoverage * 100) + '% / 级别 ' + Math.round(ev.levelFit * 100) + '%'), el('small', ev.missingSkills.length ? 'ts-risk' : 'ts-good', ev.missingSkills.length ? '缺口：' + ev.missingSkills.map(s => s.name + ' ' + s.actualLevel + '→' + s.requiredLevel).join(' · ') : '模拟技能满足'));
        const locations = tasks.filter(r => r.members.some(m => m.person.id === person.id)).map(r => r.task.name); card.append(el('small', 'ts-muted', (locations.length ? locations.join(' / ') : '未编队') + ' · 占用 ' + row.roster.allocation + '%'));
        card.title = ev.explanation; card.addEventListener('dragstart', e => { if (!ev.available) { e.preventDefault(); return; } e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-ts-person', person.id); e.dataTransfer.setData('text/plain', person.id); card.classList.add('is-dragging'); }); card.addEventListener('dragend', () => { card.classList.remove('is-dragging'); doc.querySelectorAll('.is-drop-target').forEach(n => n.classList.remove('is-drop-target')); }); if (pool) pool.append(card);
      });
      if (get('sbPoolSummary')) get('sbPoolSummary').textContent = PEOPLE.length + ' 名实名员工 · ' + result.availablePeople + ' 名本月可用 · ' + (state.selectedPerson ? '已选择 ' + PEOPLE.find(p => p.id === state.selectedPerson).name : '按当前任务模拟匹配降序');
      clear(board);
      orderedProjects().filter(visible).forEach(project => {
        const group = el('section', 'ts-task-group'); group.style.setProperty('--ts-color', color(project)); const rows = tasks.filter(r => r.task.project === project.id); group.append(el('h4', '', project.name + ' · 3项任务')); const grid = el('div', 'ts-task-group-grid');
        rows.forEach(row => { const t = row.task, card = button('', 'ts-task-card' + (state.selectedTask === t.id ? ' is-selected' : '') + (row.active ? ' is-active' : ' is-inactive') + (row.gap ? ' is-risk' : ''), () => taskAction(t.id)); makeDrop(card, t.id); card.append(el('strong', 'ts-task-name', t.name), el('small', 'ts-task-meta', t.start + '–' + t.end + '月 · 难度 ' + t.difficulty + '/5 · 完成 ' + t.progress + '%'), el('span', 'ts-task-count', row.assignedPeople + '名有效 / ' + row.members.length + '名编队 · ' + f(row.fte) + '/' + row.requiredPeople + ' FTE'), el('small', 'ts-task-members', row.members.length ? row.members.map(m => m.person.name + ' · ' + m.person.role).join('、') : '暂无人员，拖入或点击选人后调配'), el('small', 'ts-task-status', row.active ? '执行中 · 缺口 ' + f(row.gap) + ' FTE' : (row.status === 'future' ? '未来计划' : '非当前执行期') + ' · 计划需求 ' + row.plannedPeople + '名，当前不产生供给')); const bar = el('span', 'ts-progress'), fill = el('span'); fill.style.width = t.progress + '%'; bar.append(fill); card.append(bar); grid.append(card); }); group.append(grid); if (board) board.append(group);
      });
      clear(detail);
      if (detail) { detail.append(el('p', 'ts-help', task.start + '–' + task.end + '月 · 地形难度 ' + task.difficulty + '/5（非优先级） · 完成 ' + task.progress + '%，固定六月观测'), el('p', '', '要求岗位：' + task.requiredRoles.join(' / ') + '；最低级别 ' + task.requiredLevel), el('p', '', '要求技能：' + task.requiredSkills.map(s => s.name + ' L' + s.level).join(' · ')), el('p', 'ts-help', '当前 ' + current.assignedPeople + '名有效成员 / ' + current.members.length + '名编队；' + f(current.fte) + ' FTE，执行需求 ' + current.requiredPeople + ' FTE；计划需求 ' + current.plannedPeople + '名。')); current.members.forEach(m => detail.append(el('div', 'ts-member', m.person.name + ' · ' + m.person.role + ' · 占用 ' + m.allocation + '% / 供给 ' + f(m.fte) + ' FTE · 模拟匹配 ' + f(m.evaluation.score) + '%' + (m.explicit ? ' · 显式调配' : ' · 默认编队')))); detail.append(el('small', 'ts-help', B.assumption)); }
      clear(matches);
      if (matches) { matches.append(el('p', 'ts-help', '模拟匹配 = 技能覆盖×50 + 岗位匹配×35 + 级别符合×15；不可用为0，不作真实人事评价。')); evaluated.forEach(row => { const ev = row.evaluation, match = el('details', 'ts-match-row' + (!ev.roleMatch ? ' is-mismatch' : '')); const summary = el('summary'); summary.append(el('strong', '', row.person.name + ' · ' + row.person.role + ' ' + row.person.level), el('b', ev.score >= 70 ? 'ts-good' : 'ts-risk', f(ev.score) + '%')); match.append(summary); ev.details.forEach(text => match.append(el('small', '', text))); const assign = button('调配到此任务', 'ts-chip', () => assignPerson(row.person.id, task.id)); assign.disabled = !ev.available; match.append(assign); matches.append(match); }); }
      clear(flags);
      state.battle.flags.forEach(flag => { const t = B.tasks.find(t => t.id === flag.taskId), row = el('div', 'ts-flag-row'); row.append(button('⚑ ' + flag.title + ' · ' + flag.month + '月 · ' + t.name, 'ts-flag-name', () => { state.month = flag.month; selectTask(t.id); }), button('删除', 'ts-chip', () => { remember(); B.removeFlag(state.battle, flag.id); render(); note('已删除目标旗，可撤销。'); })); if (flags) flags.append(row); });
      if (flags && !state.battle.flags.length) flags.append(el('p', 'ts-help', '选定任务后填写目标和月份插旗；旗帜与任务联动，不会改写完成事实。'));
      if (get('sbUndo')) get('sbUndo').disabled = !undoStack.length;
    }
    function chips(container, items, current, action) {
      clear(container); if (!container) return;
      items.forEach(item => { const b = button(item.name, 'ts-chip' + (item.id === current ? ' is-active' : ''), () => action(item.id)); b.setAttribute('aria-pressed', String(item.id === current)); if (item.color) b.style.setProperty('--ts-color', item.color); container.append(b); });
    }
    function metric(container, label, value, hint, cls) {
      const box = el('div', cls || 'ts-metric'); box.append(el('span', 'ts-stat-label', label), el('strong', 'ts-stat-value', value)); if (hint) box.append(el('small', 'ts-stat-note', hint)); container.append(box);
    }
    function renderControls() {
      chips(dom.sbStrategies, [{ id: 'all', name: '全部战略' }].concat(STRATEGIES), state.strategy, id => { state.strategy = id; state.focusProject = ''; if (!visible(PROJECTS.find(p => p.id === state.selected))) state.selected = PROJECTS.find(visible).id; render(); });
      chips(dom.sbViews, [{ id: '3d', name: '三维沙盘' }, { id: 'plan', name: '二维甘特' }], state.view, id => { state.view = id; if (id === '3d' && !engine) { state.view = 'plan'; note('当前环境不支持 WebGL，已使用可交互二维甘特。'); } render(); });
      chips(dom.sbPresets, PRESETS, state.preset, id => { remember(); applyPreset(state, id); state.battle.taskAssignments = {}; render(); note('已应用“' + PRESETS.find(p => p.id === id).name + '”全年方案；人员分配可继续按月微调。'); });
      if (dom.sbMonth) { dom.sbMonth.min = 1; dom.sbMonth.max = 12; dom.sbMonth.step = 1; dom.sbMonth.value = state.month; dom.sbMonth.setAttribute('aria-label', '2027 年模拟月份'); }
      if (dom.sbMonthLabel) dom.sbMonthLabel.textContent = YEAR + ' 年 ' + state.month + ' 月';
      if (dom.sbPlay) { dom.sbPlay.textContent = timer ? '暂停播放' : '播放全年'; dom.sbPlay.setAttribute('aria-pressed', String(!!timer)); }
      if (dom.sbLevers && !dom.sbLevers.children.length) {
        [{ key: 'aiLift', title: 'AI 提效', min: 1, max: 1.5, step: 0.05, help: '需求 ÷ 提效倍数；不增加人数。' }, { key: 'hires', title: '招聘补充', min: 0, max: 6, step: 1, help: '4 / 4 / 5 / 6 / 7 / 8 月依次入场，自动支援最大缺口。' }].forEach(l => {
          const box = el('div', 'ts-lever'), head = el('label', 'ts-lever-head'), output = el('strong');
          const input = el('input'); input.type = 'range'; input.min = l.min; input.max = l.max; input.step = l.step; input.id = 'ts-' + l.key; input.dataset.lever = l.key; head.htmlFor = input.id; head.append(el('span', '', l.title), output); box.append(head, input, el('small', 'ts-help', l.help)); dom.sbLevers.append(box);
          on(input, 'input', () => { state[l.key] = Number(input.value); state.preset = ''; render(); });
        });
      }
      if (dom.sbLevers) dom.sbLevers.querySelectorAll('input').forEach(input => { input.value = state[input.dataset.lever]; input.previousSibling.lastChild.textContent = input.dataset.lever === 'aiLift' ? state.aiLift.toFixed(2) + '×' : state.hires + ' 人'; });
    }
    function renderStats(result, baseline, annual) {
      clear(dom.sbStats); if (!dom.sbStats) return;
      metric(dom.sbStats, '有效供给', f(result.totalFte) + ' FTE', result.availablePeople + ' 名可用员工 + ' + result.arrivedHires + ' 名招聘', 'ts-stat');
      metric(dom.sbStats, '项目总缺口', f(result.gap) + ' FTE', '较现状 ' + signed(result.gap - baseline.gap) + ' FTE', 'ts-stat' + (result.gap > 0 ? ' ts-risk' : ' ts-good'));
      metric(dom.sbStats, '人员占用', f(result.utilization) + '%', result.conflicts.length + ' 人冲突 · 闲置项目占用 ' + f(result.inactiveAllocation), 'ts-stat');
      metric(dom.sbStats, '当月人力成本', f(result.cost) + ' 万元', '招聘增量 +' + f(result.incrementalCost) + ' 万 · 全年 +' + f(result.annualIncrementalCost) + ' 万', 'ts-stat');
      const plan = doc.getElementById('sbStrategyPlan');
      clear(plan);
      if (plan) STRATEGIES.forEach((s, index) => {
        const rows = result.projects.filter(r => r.project.strategy === s.id);
        const tile = button('', 'ts-strategy-card' + (state.strategy === s.id ? ' is-active' : ''), () => { state.strategy = state.strategy === s.id ? 'all' : s.id; state.focusProject = ''; if (!visible(PROJECTS.find(p => p.id === state.selected))) state.selected = rows[0].project.id; render(); });
        tile.style.setProperty('--ts-color', s.color); tile.setAttribute('aria-pressed', String(state.strategy === s.id));
        const progress = planningSnapshot().strategies.find(p => p.id === s.id).progress;
        tile.append(el('span', 'ts-strategy-index', '战略 0' + (index + 1) + ' · 完成 ' + progress + '%'), el('strong', '', s.name), el('p', '', s.goal), el('small', '', s.rhythm));
        const progressBar = el('span', 'ts-progress ts-strategy-progress'), progressFill = el('span'); progressFill.style.width = progress + '%'; progressBar.append(progressFill); tile.append(progressBar);
        const metrics = el('div', 'ts-strategy-resources'); metrics.append(el('span', '', rows.length + ' 项目 · ' + f(rows.reduce((sum, r) => sum + r.fte, 0)) + ' FTE'), el('span', 'ts-risk', '缺口 ' + f(rows.reduce((sum, r) => sum + r.gap, 0)))); tile.append(metrics); plan.append(tile);
      });
    }
    function renderProjects(result) {
      clear(dom.sbProjectList); if (!dom.sbProjectList) return;
      result.projects.filter(r => visible(r.project)).forEach(r => {
        const b = button('', 'ts-project' + (state.selected === r.project.id ? ' is-selected' : '') + (r.gap > 0 ? ' is-risk' : ''), () => selectProject(r.project.id));
        b.style.setProperty('--ts-color', color(r.project)); b.setAttribute('aria-pressed', String(state.selected === r.project.id));
        const head = el('span', 'ts-project-head'); head.append(el('strong', '', r.project.name), el('small', r.gap ? 'ts-risk' : 'ts-good', r.active ? (r.gap ? '缺 ' + f(r.gap) : '供给充足') : '未在执行'));
        const metrics = el('span', 'ts-project-metrics', '完成 ' + r.project.actualProgress + '% · ' + r.project.start + '–' + r.project.end + '月 · 供给 ' + f(r.fte) + ' / ' + f(r.effectiveDemand) + ' FTE');
        const bar = el('span', 'ts-progress'), fill = el('span'); fill.style.width = r.project.actualProgress + '%'; bar.append(fill); b.append(head, metrics, bar); dom.sbProjectList.append(b);
      });
    }
    function renderDetail(result) {
      const r = result.projects.find(r => r.project.id === state.selected), p = r.project;
      clear(dom.sbSelected); if (!dom.sbSelected) return;
      const head = el('div', 'ts-detail-head'); head.style.setProperty('--ts-color', color(p)); head.append(el('span', 'ts-chip', STRATEGIES.find(s => s.id === p.strategy).name), el('h3', '', p.name), el('p', 'ts-muted', p.goal));
      dom.sbSelected.append(head);
      const phase = p.phases.filter(a => a[0] <= state.month).pop();
      dom.sbSelected.append(el('p', 'ts-help', '负责人 ' + p.owner + ' · 计划 ' + p.start + '–' + p.end + ' 月 · 浏览 ' + state.month + ' 月：' + (r.active ? phase[1] : '非计划执行期')));
      const completion = el('div', 'ts-project-completion'); completion.append(el('strong', '', '截至 2027/06 已完成 ' + p.actualProgress + '%（模拟）'), el('small', 'ts-help', '完成状态固定于六月观测快照；调整月份、人员、AI或招聘不会改写已完成事实。')); const completionBar = el('span', 'ts-progress'), completionFill = el('span'); completionFill.style.width = p.actualProgress + '%'; completionBar.append(completionFill); completion.append(completionBar); dom.sbSelected.append(completion);
      const grid = el('div', 'ts-detail-metrics'); metric(grid, '原始需求', f(r.demand)); metric(grid, '有效需求', f(r.effectiveDemand)); metric(grid, '有效供给', f(r.fte)); metric(grid, '缺口', f(r.gap), r.surplus ? '富余 ' + f(r.surplus) : '', r.gap ? 'ts-metric ts-risk' : 'ts-metric ts-good'); dom.sbSelected.append(grid);
      dom.sbSelected.append(el('h4', '', '角色与编队'));
      const roles = el('div', 'ts-role-list'); p.roles.forEach(role => roles.append(el('span', 'ts-chip', role + ' ' + f(r.roleFte[role] || 0) + ' FTE'))); dom.sbSelected.append(roles);
      if (!r.members.length && !r.hires) dom.sbSelected.append(el('p', 'ts-muted', '尚无人员分配，可在下方编队加入。'));
      r.members.forEach(member => {
        const row = el('div', 'ts-member'); row.append(el('strong', '', member.person.name), el('span', '', member.person.role + ' · ' + member.allocation + '% → ' + f(member.fte) + ' FTE'), el('small', member.conflict || !member.available ? 'ts-risk' : 'ts-muted', !member.available ? '当前月不可用' : member.conflict ? '超配折算' : member.match < 1 ? '跨角色 ×0.65' : '角色匹配')); dom.sbSelected.append(row);
      });
      result.recruits.filter(h => h.project === p.id).forEach(h => dom.sbSelected.append(el('div', 'ts-member', h.name + ' · ' + h.role + ' · ' + h.arrival + ' 月到岗 · ' + f(h.fte) + ' FTE')));
      dom.sbSelected.append(el('h4', '', '阶段节点'));
      milestones(p).forEach(a => { const row = el('div', 'ts-event ' + (a.completed ? 'is-complete' : 'is-planned')); row.append(el('span', 'ts-event-month', (a.completed ? '◆ ' : '◇ ') + a.month + ' 月'), el('span', '', a.title), el('small', 'ts-muted', a.completed ? '六月观测：已完成' : '六月观测：未完成计划')); dom.sbSelected.append(row); });
    }
    function renderRoster(result) {
      clear(dom.sbRoster); if (!dom.sbRoster) return;
      const table = el('table', 'ts-roster-table'), caption = el('caption', 'ts-help', state.month + ' 月编队 · 12 位合成员工 · 修改仅作用本月；项目甲 + 乙超过 100% 将按比例折算。'); table.append(caption);
      const thead = el('thead'), tr = el('tr'); ['研发员工 / 能力', '项目甲 / 占用', '项目乙 / 占用', '当月状态'].forEach(t => tr.append(el('th', '', t))); thead.append(tr); table.append(thead);
      const body = el('tbody');
      result.roster.forEach(item => {
        const p = item.person, row = el('tr', item.conflict ? 'ts-conflict' : '');
        const person = el('td'), wrap = el('div', 'ts-person'), meta = el('div', 'ts-person-meta'); meta.append(el('strong', '', p.name), el('span', '', p.role + ' · ' + p.level), el('small', 'ts-muted', p.skills)); wrap.append(el('span', 'ts-avatar', p.name.slice(-2)), meta); person.append(wrap); row.append(person);
        [0, 1].forEach(slot => {
          const td = el('td'), field = el('div', 'ts-assignment'), select = el('select'), amount = el('select');
          select.setAttribute('aria-label', p.name + ' 项目' + (slot ? '乙' : '甲')); amount.setAttribute('aria-label', p.name + ' 项目' + (slot ? '乙' : '甲') + '占用比例');
          select.dataset.focusKey = p.id + '-' + slot + '-project'; amount.dataset.focusKey = p.id + '-' + slot + '-allocation';
          const none = el('option', '', '未分配'); none.value = ''; select.append(none);
          PROJECTS.forEach(project => { const option = el('option', '', project.short + (active(project, state.month) ? '' : '（非执行期）')); option.value = project.id; select.append(option); });
          [0, 50, 100].forEach(n => { const option = el('option', '', n + '%'); option.value = n; amount.append(option); });
          const assignment = item.slots[slot] || { project: '', allocation: 0 }; select.value = assignment.project; amount.value = assignment.allocation;
          select.addEventListener('change', () => { remember(); if (B) B.setTask(state.battle, state.month, p.id, ''); setAssignment(state, state.month, p.id, slot, select.value, select.value && !Number(amount.value) ? 100 : amount.value); render(); note(p.name + '的 ' + state.month + ' 月分配已保存。'); });
          amount.addEventListener('change', () => { remember(); setAssignment(state, state.month, p.id, slot, select.value, amount.value); render(); note(p.name + '的 ' + state.month + ' 月占用已更新。'); });
          field.append(select, amount); td.append(field); row.append(td);
        });
        const status = el('td'); status.append(el('strong', item.conflict || !item.available ? 'ts-risk' : 'ts-good', !item.available ? '不可用' : item.conflict ? '冲突 ' + item.allocation + '%' : item.allocation + '%'), el('small', 'ts-muted', p.availableFrom + '–' + p.availableTo + ' 月可用')); row.append(status); body.append(row);
      }); table.append(body); dom.sbRoster.append(table);
      dom.sbRoster.append(el('p', 'ts-help', '成本单位为万元：在岗员工全额月成本计入；招聘每人 3.5 万/月，到岗起计算。招聘为额外模拟资源，不混入 12 人画像。AI 和调配本身不新增成本。'));
    }
    function renderEvents(result, annual, baseline) {
      clear(dom.sbEvents);
      if (dom.sbEvents) {
        const events = EVENTS.filter(e => e.month >= state.month && e.month <= Math.min(12, state.month + 2) && (state.strategy === 'all' || visible(PROJECTS.find(p => p.id === e.project))));
        if (!events.length) dom.sbEvents.append(el('p', 'ts-muted', '未来三个月暂无已设定事件。'));
        events.forEach(event => { const row = button('', 'ts-event', () => { state.month = event.month; state.selected = event.project; render(); }); const content = el('span'); content.append(el('strong', '', event.title), el('small', 'ts-muted', event.detail)); row.append(el('span', 'ts-event-month', event.month + ' 月'), content); dom.sbEvents.append(row); });
      }
      clear(dom.sbTimeline);
      if (dom.sbTimeline) {
        const header = el('div', 'ts-timeline-row ts-timeline-header'); header.append(el('strong', '', '项目 / 月份'));
        annual.months.forEach(m => { const b = button(m.month + '月', 'ts-timeline-month' + (m.month === state.month ? ' is-current' : '') + (m.month === AS_OF_MONTH ? ' is-observation' : '') + (m.month <= AS_OF_MONTH ? ' is-past' : ' is-future'), () => { state.month = m.month; render(); }); b.title = (m.month <= AS_OF_MONTH ? '过去' : '未来计划') + ' · 全局缺口 ' + f(m.gap) + ' FTE'; header.append(b); }); dom.sbTimeline.append(header);
        orderedProjects().filter(visible).forEach(p => {
          const row = el('div', 'ts-timeline-row'); row.style.setProperty('--ts-color', color(p)); row.append(button(p.short + ' · ' + p.actualProgress + '%', 'ts-timeline-project' + (p.id === state.selected ? ' is-selected' : ''), () => selectProject(p.id)));
          annual.months.forEach(m => {
            const r = m.projects.find(r => r.project.id === p.id), phase = milestones(p).find(a => a.month === m.month), portion = clamp(completedThrough(p) - m.month, 0, 1);
            const b = button('', 'ts-timeline-cell' + (r.active ? ' is-running' : ' is-idle') + (r.active ? portion >= 1 ? ' is-complete' : portion > 0 ? ' is-partial is-planned' : ' is-planned' : '') + (r.gap ? ' is-risk' : '') + (m.month === state.month ? ' is-current' : '') + (m.month === state.month && p.id === state.selected ? ' is-active' : ''), () => { state.month = m.month; state.selected = p.id; state.focusProject = p.id; render(); });
            b.style.setProperty('--ts-complete', Math.round(portion * 100) + '%');
            b.setAttribute('aria-label', p.name + '，' + m.month + ' 月，供给 ' + f(r.fte) + '，缺口 ' + f(r.gap) + (phase ? '，' + phase.title : '')); b.setAttribute('aria-pressed', String(m.month === state.month && p.id === state.selected));
            b.title = (phase ? phase.title + ' · ' + (phase.completed ? '已完成' : '未完成计划') + ' · ' : '') + (r.active ? '项目完成 ' + p.actualProgress + '%；浏览月供给 ' + f(r.fte) + ' / 需求 ' + f(r.effectiveDemand) + ' FTE' : '非执行期');
            b.append(el('span', '', r.active ? (portion >= 1 ? '已完成' : portion > 0 ? '推进中' : '计划') : '—')); if (phase) b.append(el('i', 'ts-phase-dot ' + (phase.completed ? 'is-complete' : 'is-planned'), phase.completed ? '◆' : '◇')); row.append(b);
          }); dom.sbTimeline.append(row);
        });
      }
      clear(dom.sbInsight);
      if (dom.sbInsight) {
        const biggest = result.projects.slice().sort((a, b) => b.gap - a.gap)[0];
        dom.sbInsight.append(el('strong', '', result.conflicts.length ? '先消除人员超配，再讨论新增资源。' : biggest.gap ? '当前瓶颈：' + biggest.project.name : '当前月供需基本平衡，仍需检查后续峰值。'));
        dom.sbInsight.append(el('p', '', '全年累计缺口 ' + f(annual.gapFteMonths) + ' FTE·月，较现状 ' + signed(annual.gapFteMonths - baseline.gapFteMonths) + '；全年成本 ' + f(annual.cost) + ' 万元。' + (result.inactiveAllocation ? '非执行项目仍占用 ' + f(result.inactiveAllocation) + ' FTE，建议释放支援。' : '可用人员按月份和角色匹配折算供给。')));
        dom.sbInsight.append(el('small', 'ts-help', '全局指标不随战略筛选变化；缺口逐项目求和，富余不抵消其他项目缺口。角色匹配 1.0，跨角色 0.65；超配按 100% 封顶分摊。所有结论仅用于合成情景讨论。'));
      }
    }
    const canvas = dom.sbCanvas;
    canvas.setAttribute('aria-label', '2027 年研发项目时间沙盘，月份横轴、项目纵深、人员竖向；可在项目列表键盘选择');
    canvas.setAttribute('role', 'img');
    const planCanvas = el('canvas', 'ts-plan-canvas'); planCanvas.setAttribute('role', 'img'); planCanvas.setAttribute('aria-label', '二维项目甘特，点击项目月份选择详情，亦可通过项目列表操作'); canvas.insertAdjacentElement('afterend', planCanvas);
    let planRects = [];
    function dimensions() { const box = canvas.parentElement.getBoundingClientRect(); const cssHeight = parseFloat(root.getComputedStyle(canvas).height); return { width: Math.max(1, canvas.parentElement.clientWidth || box.width || 700), height: Math.max(360, cssHeight || 540) }; }
    function drawPlan() {
      const size = dimensions(), ratio = Math.min(root.devicePixelRatio || 1, 2), compact = size.width < 600;
      planCanvas.width = size.width * ratio; planCanvas.height = size.height * ratio; planCanvas.style.width = '100%'; planCanvas.style.height = size.height + 'px';
      const ctx = planCanvas.getContext('2d'); if (!ctx) return;
      ctx.scale(ratio, ratio); ctx.fillStyle = '#0b1426'; ctx.fillRect(0, 0, size.width, size.height); ctx.textBaseline = 'middle';
      const left = compact ? 92 : 180, right = 22, top = 94, bottom = 45, cell = (size.width - left - right) / 12, rowHeight = (size.height - top - bottom) / 6;
      const xAt = month => left + (month - 1) * cell, nowX = xAt(AS_OF_MONTH + 1), rows = orderedProjects(), result = calculate(state);
      ctx.font = '600 ' + (compact ? 13 : 17) + 'px "PingFang SC", sans-serif'; ctx.fillStyle = '#edf4ff'; ctx.fillText('公司研发规划 · 2027', 18, 25);
      ctx.font = (compact ? 10 : 12) + 'px "PingFang SC", sans-serif'; ctx.fillStyle = '#9badc6'; ctx.fillText('实心：已完成 · 虚线：未完成计划 · 固定观测：6 月', 18, 49);
      ctx.fillStyle = '#b4c6df'; ctx.fillText('过去 / 已发生', left, 70); ctx.fillStyle = '#869dbd'; ctx.fillText('未来 / 计划', Math.min(size.width - 88, nowX + 10), 70);
      ctx.fillStyle = '#ffffff04'; ctx.fillRect(left, top, nowX - left, size.height - top - bottom); planRects = [];
      for (let m = 1; m <= 12; m++) { const x = xAt(m); ctx.strokeStyle = '#203149'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, top - 10); ctx.lineTo(x, size.height - bottom); ctx.stroke(); ctx.font = (compact ? 9 : 12) + 'px "PingFang SC", sans-serif'; ctx.fillStyle = m === state.month ? '#fff' : '#8ca3c1'; ctx.fillText(String(m), x + cell / 2 - 4, top - 12); }
      rows.forEach((p, i) => {
        const y = top + i * rowHeight, shown = visible(p), r = result.projects.find(r => r.project.id === p.id), mid = y + rowHeight * 0.48;
        ctx.globalAlpha = shown ? 1 : 0.22;
        if (i % 2 === 0) { const strategy = STRATEGIES.find(s => s.id === p.strategy); ctx.fillStyle = color(p); ctx.font = '600 ' + (compact ? 10 : 12) + 'px "PingFang SC", sans-serif'; ctx.fillText(strategy.name, 14, y + 12); }
        ctx.fillStyle = '#e1ebfb'; ctx.font = '600 ' + (compact ? 11 : 14) + 'px "PingFang SC", sans-serif'; ctx.fillText(p.short, compact ? 12 : 26, mid - 4);
        ctx.fillStyle = '#9eb3d0'; ctx.font = (compact ? 9 : 11) + 'px "PingFang SC", sans-serif'; ctx.fillText(p.actualProgress + '% · ' + p.owner, compact ? 12 : 26, mid + 16);
        const start = xAt(p.start), end = xAt(p.end + 1), complete = xAt(completedThrough(p)), barHeight = compact ? 17 : 24;
        ctx.fillStyle = color(p); ctx.globalAlpha = (shown ? 1 : 0.22) * 0.78; ctx.fillRect(start, mid - barHeight / 2, complete - start, barHeight); ctx.globalAlpha = shown ? 1 : 0.22;
        ctx.strokeStyle = color(p); ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.strokeRect(complete, mid - barHeight / 2, end - complete, barHeight); ctx.setLineDash([]);
        milestones(p).forEach(a => { const mx = xAt(a.month) + cell / 2; ctx.beginPath(); ctx.moveTo(mx, mid - barHeight / 2 - 5); ctx.lineTo(mx + 4, mid - barHeight / 2 - 1); ctx.lineTo(mx, mid - barHeight / 2 + 3); ctx.lineTo(mx - 4, mid - barHeight / 2 - 1); ctx.closePath(); ctx.fillStyle = a.completed ? color(p) : '#0b1426'; ctx.fill(); ctx.strokeStyle = color(p); ctx.stroke(); if (!compact) { ctx.font = '10px "PingFang SC", sans-serif'; ctx.fillStyle = '#b1c2da'; ctx.fillText(a.title, Math.min(end - 48, Math.max(start, mx - 20)), mid - 28); } });
        if (p.id === state.selected) { ctx.strokeStyle = '#eef6ff'; ctx.lineWidth = 1; ctx.strokeRect(start - 3, mid - barHeight / 2 - 3, end - start + 6, barHeight + 6); }
        if (!compact) { ctx.fillStyle = '#b5c7e0'; ctx.font = '11px "PingFang SC", sans-serif'; const names = r.members.map(m => m.person.name + ' · ' + m.person.role + ' ' + m.allocation + '%').join('   /   '); ctx.fillText(names || '当前月尚无人员分配', start, mid + 32, end - start); }
        if (shown) for (let m = p.start; m <= p.end; m++) planRects.push({ x: xAt(m), y: y, w: cell, h: rowHeight, project: p.id, month: m });
      });
      ctx.globalAlpha = 1; ctx.strokeStyle = '#f4c76c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(nowX, top - 7); ctx.lineTo(nowX, size.height - bottom); ctx.stroke();
      const inspectionX = xAt(state.month) + cell / 2; ctx.strokeStyle = '#9fbcdf'; ctx.lineWidth = 1; ctx.setLineDash([2, 5]); ctx.beginPath(); ctx.moveTo(inspectionX, top); ctx.lineTo(inspectionX, size.height - bottom); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#b9cce5'; ctx.font = (compact ? 9 : 11) + 'px "PingFang SC", sans-serif'; ctx.fillText('浏览 ' + state.month + ' 月编队 · 完成度固定截至 6 月，不随假设改变', 18, size.height - 21);
    }
    on(planCanvas, 'click', event => { const rect = planCanvas.getBoundingClientRect(), x = (event.clientX - rect.left) * dimensions().width / rect.width, y = (event.clientY - rect.top) * dimensions().height / rect.height; const hit = planRects.find(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h); if (hit) { state.month = hit.month; state.selected = hit.project; render(); } });
    function createEngine() {
      const T = root.THREE; if (!T) return null;
      let renderer;
      try { renderer = new T.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false }); } catch (error) { return null; }
      renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2)); renderer.setClearColor(0x0b1426); renderer.outputEncoding = T.sRGBEncoding; renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.08;
      const scene = new T.Scene(), camera = new T.OrthographicCamera(-18, 18, 14, -14, 0.1, 200), group = new T.Group(); scene.add(group);
      scene.add(new T.HemisphereLight(0xdcecff, 0x263548, 1.65)); const light = new T.DirectionalLight(0xffffff, 1.7); light.position.set(-10, 25, 10); scene.add(light);
      let theta = 0.025, elevation = 0.83, zoom = 1, targets = [], start = null, moved = false, labels = [], lastFocus = '';
      const layer = el('div', 'ts-scene-labels'); layer.style.position = 'absolute'; layer.style.inset = '0'; layer.style.pointerEvents = 'none'; canvas.parentElement.append(layer);
      const leaders = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'); leaders.classList.add('ts-scene-leaders'); leaders.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none'; layer.append(leaders);
      const tooltip = el('div', 'ts-map-tooltip'); tooltip.hidden = true; tooltip.setAttribute('aria-hidden', 'true'); canvas.parentElement.append(tooltip);
      const monthX = m => (m - 6.5) * 2, edgeX = m => (m - 7) * 2;
      const sceneProjectId = () => state.focusProject || (root.innerWidth <= 600 ? state.selected : '');
      function disposeGroup() {
        while (group.children.length) { const obj = group.children[0]; group.remove(obj); obj.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { const mats = Array.isArray(o.material) ? o.material : [o.material]; mats.forEach(mat => mat.dispose()); } }); }
        clear(layer); leaders.replaceChildren(); layer.append(leaders); labels = [];
      }
      function box(w, h, d, x, y, z, tint, opacity) {
        const mesh = new T.Mesh(new T.BoxGeometry(Math.max(0.01, w), h, d), new T.MeshStandardMaterial({ color: new T.Color(tint).convertSRGBToLinear(), roughness: 0.58, transparent: opacity < 1, opacity: opacity, metalness: 0.12 })); mesh.position.set(x, y, z); group.add(mesh); return mesh;
      }
      function line(points, tint, dashed, opacity) {
        const geometry = new T.BufferGeometry().setFromPoints(points.map(p => new T.Vector3(p[0], p[1], p[2])));
        const options = { color: tint, transparent: true, opacity: opacity === undefined ? 1 : opacity, depthTest: true };
        const material = dashed ? new T.LineDashedMaterial(Object.assign(options, { dashSize: 0.3, gapSize: 0.2 })) : new T.LineBasicMaterial(options);
        const object = new T.Line(geometry, material); if (dashed) object.computeLineDistances(); group.add(object); return object;
      }
      function frame(startX, endX, z, tint, dashed) {
        const y = 0.22, a = z - 0.55, b = z + 0.55; return line([[startX, y, a], [endX, y, a], [endX, y, b], [startX, y, b], [startX, y, a]], tint, dashed, 0.94);
      }
      function label(node, x, y, z, kind, project) {
        node.style.position = 'absolute'; node.style.transform = 'none'; node.style.transition = 'none'; node.style.pointerEvents = node.tagName === 'BUTTON' ? 'auto' : 'none'; if (project) node.style.setProperty('--ts-color', color(project)); node.style.zIndex = kind === 'person' ? '3' : '2'; layer.append(node); let leader = null; if (kind === 'person' || kind === 'task' || kind === 'flag') { leader = doc.createElementNS('http://www.w3.org/2000/svg', 'line'); leader.setAttribute('stroke', project ? color(project) : '#a9cfff'); leader.setAttribute('stroke-width', kind === 'person' ? '1.4' : '1'); leader.setAttribute('opacity', '0.7'); leaders.append(leader); } labels.push({ node: node, position: new T.Vector3(x, y, z), kind: kind, project: project, leader: leader }); return node;
      }
      function projectLabel(p, x, y, z, r) {
        const node = button('', 'ts-project-label' + (p.id === state.selected ? ' is-selected' : ''), () => selectProject(p.id)); node.append(el('strong', '', p.short), el('span', '', '已完成 ' + p.actualProgress + '%'), el('small', '', p.start + '–' + p.end + ' 月 · ' + p.owner)); node.title = p.name + '；点击聚焦项目与实名编队'; node.setAttribute('aria-label', node.title); return label(node, x, y, z, 'project', p);
      }
      function pick(event) {
        const rect = canvas.getBoundingClientRect(), pointer = new T.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), ray = new T.Raycaster(); ray.setFromCamera(pointer, camera); return ray.intersectObjects(targets)[0];
      }
      function hover(event) {
        const hit = pick(event); tooltip.hidden = !hit; if (!hit) return;
        const data = hit.object.userData, row = calculate(state).projects.find(r => r.project.id === data.project), rect = canvas.parentElement.getBoundingClientRect(); clear(tooltip);
        if (B && data.task) { const assignment = B.getAssignments(state.battle, state.month, PEOPLE, calculate(state)).find(r => r.task.id === data.task), task = assignment.task; tooltip.append(el('strong', '', task.name + ' · 完成 ' + task.progress + '%'), el('span', '', task.start + '–' + task.end + '月 · 地形难度 ' + task.difficulty + '/5（非优先级） · ' + assignment.assignedPeople + '/' + assignment.plannedPeople + '人 · ' + f(assignment.fte) + ' FTE'), el('small', '', assignment.members.map(m => m.person.name + ' · ' + m.person.role + ' · 匹配 ' + f(m.evaluation.score) + '%').join(' / ') || '暂无编队；拖入员工可推演')); }
        else tooltip.append(el('strong', '', (data.milestone ? data.milestone + ' · ' + (data.completed ? '已完成' : '未完成计划') + ' · ' : '') + row.project.name + ' · 完成 ' + row.project.actualProgress + '%'), el('span', '', '固定观测截至 6 月 · 浏览 ' + state.month + ' 月：供给 ' + f(row.fte) + ' / 需求 ' + f(row.effectiveDemand) + ' FTE'), el('small', '', row.members.map(m => m.person.name + ' · ' + m.person.role + ' ' + m.allocation + '%').join(' / ') || '当前月尚无人员分配'));
        tooltip.style.left = Math.max(10, Math.min(event.clientX - rect.left + 14, rect.width - 310)) + 'px'; tooltip.style.top = Math.max(15, Math.min(event.clientY - rect.top + 12, rect.height - 115)) + 'px';
      }
      function measuredLabelHeight(item, width, minimum) {
        if (!item) return minimum;
        const node = item.node; node.style.width = width + 'px'; node.style.minWidth = '0'; node.style.maxWidth = 'none'; node.style.height = 'auto'; node.style.minHeight = '0'; node.style.maxHeight = 'none'; node.style.overflow = 'visible'; node.style.boxSizing = 'border-box';
        return Math.ceil(Math.max(minimum, node.scrollHeight || 0, node.getBoundingClientRect().height || 0));
      }
      function screenLanes(size) {
        const focusId = sceneProjectId(), mobile = root.innerWidth <= 600, projects = focusId ? orderedProjects().filter(p => p.id === focusId) : orderedProjects();
        const contentLeft = mobile ? 12 : 184, contentWidth = Math.max(120, size.width - contentLeft - 20), maxPersonColumns = Math.max(1, Math.floor(contentWidth / 154)), taskCell = contentWidth / (mobile ? 1 : 3), taskWidth = Math.min(mobile ? 360 : 246, taskCell - 12);
        let top = mobile ? 80 : focusId ? Math.max(150, size.height * 0.32) : 72;
        const lanes = projects.map(project => {
          const projectLabels = labels.filter(item => item.project && item.project.id === project.id), people = projectLabels.filter(item => item.kind === 'person'), tasks = projectLabels.filter(item => item.kind === 'task'), flags = projectLabels.filter(item => item.kind === 'flag'), personColumns = Math.max(1, Math.min(maxPersonColumns, people.length)), rows = Math.max(1, Math.ceil(people.length / personColumns)), personWidth = Math.min(202, contentWidth / personColumns - 12), captionWidth = mobile ? contentWidth : 152;
          const taskHeight = Math.max(taskWidth < 190 ? 80 : 55, ...tasks.map(item => measuredLabelHeight(item, taskWidth, taskWidth < 190 ? 80 : 55))), personHeight = Math.max(65, ...people.map(item => measuredLabelHeight(item, personWidth, 65))), strategyHeight = measuredLabelHeight(projectLabels.find(item => item.kind === 'strategy'), 152, 22), captionHeight = measuredLabelHeight(projectLabels.find(item => item.kind === 'project'), captionWidth, mobile ? 52 : 64), captionTop = strategyHeight + 6;
          const flagWidth = Math.max(22, captionWidth / Math.max(1, flags.length) - 3); flags.forEach(item => { item.node.style.whiteSpace = 'nowrap'; item.node.style.textOverflow = 'ellipsis'; });
          const flagHeight = Math.max(mobile ? 22 : 25, ...flags.map(item => measuredLabelHeight(item, flagWidth, mobile ? 22 : 25))), flagTop = captionTop + captionHeight + 8, captionBottom = flags.length ? flagTop + flagHeight : captionTop + captionHeight;
          const taskTop = mobile ? captionBottom + 16 : 4, taskStride = taskHeight + 12, personTop = mobile ? taskTop + tasks.length * taskStride + 4 : taskHeight + 16, personStride = personHeight + 8;
          const height = Math.max(144, personTop + rows * personStride + 6, captionBottom + 12);
          const lane = { project: project, top: top, height: height, people: people, personColumns: personColumns, personWidth: personWidth, personHeight: personHeight, personTop: personTop, personStride: personStride, taskWidth: taskWidth, taskHeight: taskHeight, taskTop: taskTop, taskStride: taskStride, strategyHeight: strategyHeight, captionWidth: captionWidth, captionHeight: captionHeight, captionTop: captionTop, flagWidth: flagWidth, flagHeight: flagHeight, flagTop: flagTop }; top += height; return lane;
        });
        return { lanes: lanes, contentLeft: contentLeft, contentWidth: contentWidth, mobile: mobile, requiredHeight: Math.max(mobile ? 760 : 960, top + 24) };
      }
      function positionLabels(size) {
        const offsetLeft = canvas.offsetLeft, offsetTop = canvas.offsetTop, layout = screenLanes(size);
        layer.hidden = state.view !== '3d';
        labels.forEach(item => {
          const point = item.position.clone().project(camera), node = item.node, lane = item.project && layout.lanes.find(row => row.project.id === item.project.id);
          let width = node.offsetWidth || 100, height = node.offsetHeight || 24, x = offsetLeft + (point.x + 1) * size.width / 2 - width / 2, y = offsetTop + (1 - point.y) * size.height / 2 - height;
          node.hidden = false;
          if (lane) {
            const baseY = offsetTop + lane.top, left = offsetLeft + layout.contentLeft;
            if (item.kind === 'project') { width = lane.captionWidth; height = lane.captionHeight; x = offsetLeft + 12; y = baseY + lane.captionTop; }
            else if (item.kind === 'strategy') { width = 152; height = lane.strategyHeight; x = offsetLeft + 12; y = baseY; }
            else if (item.kind === 'task') { const siblings = labels.filter(label => label.kind === 'task' && label.project.id === item.project.id), index = siblings.indexOf(item), cell = layout.contentWidth / (layout.mobile ? 1 : 3); width = lane.taskWidth; height = lane.taskHeight; x = left + (layout.mobile ? 0 : cell * index) + (cell - width) / 2; y = baseY + lane.taskTop + (layout.mobile ? index * lane.taskStride : 0); }
            else if (item.kind === 'person') { const index = lane.people.indexOf(item), column = index % lane.personColumns, row = Math.floor(index / lane.personColumns), cell = layout.contentWidth / lane.personColumns; width = lane.personWidth; height = lane.personHeight; x = left + column * cell + (cell - width) / 2; y = baseY + lane.personTop + row * lane.personStride; }
            else if (item.kind === 'milestone') { const siblings = labels.filter(label => label.kind === 'milestone' && label.project.id === item.project.id), cell = layout.contentWidth / Math.max(1, siblings.length); width = Math.min(170, cell - 10); height = 30; x = left + cell * siblings.indexOf(item) + (cell - width) / 2; y = baseY - 48; }
            else if (item.kind === 'flag') { const siblings = labels.filter(label => label.kind === 'flag' && label.project.id === item.project.id), cell = lane.captionWidth / Math.max(1, siblings.length); width = lane.flagWidth; height = lane.flagHeight; x = offsetLeft + 12 + cell * siblings.indexOf(item); y = baseY + lane.flagTop; }
            else { node.hidden = true; }
            node.style.width = width + 'px'; node.style.minWidth = '0'; node.style.maxWidth = 'none'; node.style.height = height + 'px'; node.style.minHeight = '0'; node.style.maxHeight = height + 'px'; node.style.overflow = 'hidden'; node.style.boxSizing = 'border-box';
          } else {
            if (item.kind === 'axis') { const text = node.textContent || ''; if (/^\d+月$/.test(text)) { const month = Number(text.slice(0, -1)), ticks = layout.mobile ? [1, 3, 6, 9, 12] : Array.from({ length: 12 }, (_, i) => i + 1), index = ticks.indexOf(month), cell = layout.contentWidth / ticks.length; node.hidden = index < 0; width = Math.min(44, cell - 4); node.style.width = width + 'px'; node.style.minWidth = '0'; node.style.maxWidth = width + 'px'; node.style.whiteSpace = 'nowrap'; node.style.textAlign = 'center'; x = offsetLeft + layout.contentLeft + (index + 0.5) * cell - width / 2; y = offsetTop + 40; }
              else if (text.indexOf('观测时点') >= 0) { width = layout.mobile ? Math.min(172, layout.contentWidth * 0.56) : 188; node.style.width = width + 'px'; node.style.minWidth = '0'; node.style.whiteSpace = 'nowrap'; x = offsetLeft + layout.contentLeft; y = offsetTop + 10; }
              else if (text.indexOf('编队浏览') >= 0) { width = layout.mobile ? Math.min(116, layout.contentWidth * 0.42) : 128; node.style.width = width + 'px'; node.style.minWidth = '0'; node.style.whiteSpace = 'nowrap'; x = offsetLeft + size.width - width - 20; y = offsetTop + 10; }
              else if (text.indexOf('过去') >= 0 || text.indexOf('未来') >= 0) { node.hidden = true; }
            }
          }
          node.style.transform = 'none'; node.style.left = Math.round(x) + 'px'; node.style.top = Math.round(y) + 'px';
          node.dataset.screenLane = lane ? lane.project.id : 'axis';
          if (item.leader) { const ax = offsetLeft + (point.x + 1) * size.width / 2, ay = offsetTop + (1 - point.y) * size.height / 2; item.leader.style.display = node.hidden ? 'none' : ''; item.leader.setAttribute('x1', Math.round(ax)); item.leader.setAttribute('y1', Math.round(ay)); item.leader.setAttribute('x2', Math.round(clamp(ax, x + 8, x + width - 8))); item.leader.setAttribute('y2', Math.round(ay >= y + height / 2 ? y + height : y)); }
        });
      }
      function draw() {
        if (disposed || state.view !== '3d') { layer.hidden = true; return; }
        const size = dimensions(), requiredHeight = screenLanes(size).requiredHeight; if (Math.abs(size.height - requiredHeight) > 1) { canvas.style.height = requiredHeight + 'px'; size.height = requiredHeight; }
        const aspect = size.width / size.height, focus = !!sceneProjectId();
        renderer.setSize(size.width, size.height, false);
        const halfWidth = (focus ? 15.5 : 18.7) / zoom; camera.left = -halfWidth; camera.right = halfWidth; camera.top = halfWidth / aspect; camera.bottom = -halfWidth / aspect;
        const target = new T.Vector3(focus ? 0 : -0.7, 0.3, focus ? 1 : 0);
        camera.position.copy(target).add(new T.Vector3(Math.sin(theta) * 44, Math.sin(elevation) * 44, Math.cos(theta) * Math.cos(elevation) * 44)); camera.lookAt(target); camera.updateProjectionMatrix(); camera.updateMatrixWorld(); renderer.render(scene, camera); positionLabels(size);
      }
      function update() {
        disposeGroup(); targets = []; tooltip.hidden = true;
        if (sceneProjectId() !== lastFocus) { zoom = 1; theta = 0.025; elevation = 0.83; lastFocus = sceneProjectId(); }
        const focus = !!sceneProjectId(), rows = orderedProjects().filter(p => visible(p) && (!focus || p.id === sceneProjectId())), result = calculate(state), battleRows = B ? B.getAssignments(state.battle, state.month, PEOPLE, result) : [];
        const laneZ = index => focus ? 0 : (index - 2.5) * 4.2 + (Math.floor(index / 2) - 1) * 0.7;
        box(31.5, 0.18, focus ? 13 : 28, -0.7, -0.3, focus ? 1 : 0, 0x111e32, 1);
        const minZ = focus ? -4.5 : -12.3, maxZ = focus ? 6.3 : 12.3;
        box(12, 0.035, maxZ - minZ, -6, -0.18, (minZ + maxZ) / 2, 0x254164, 0.2);
        for (let m = 1; m <= 12; m++) {
          line([[monthX(m), -0.1, minZ], [monthX(m), -0.1, maxZ]], 0x324760, false, 0.28);
          const axis = el('span', 'ts-axis-label' + (m === state.month ? ' is-selected' : ''), m + '月'); label(axis, monthX(m), 0.1, minZ - 1, 'axis');
        }
        line([[0, 0.1, minZ], [0, 0.1, maxZ]], 0xf4c76c, false, 0.95);
        label(el('span', 'ts-scene-now', '观测时点 · 2027/06'), 0, 0.3, minZ - 2, 'axis');
        line([[monthX(state.month), 0.15, minZ], [monthX(state.month), 0.15, maxZ]], 0x91b4df, true, 0.8);
        label(el('span', 'ts-scene-now is-inspection', '编队浏览 · ' + state.month + '月'), monthX(state.month), 0, maxZ + 1, 'axis');
        label(el('span', 'ts-axis-label', '过去 · 已发生'), -7, 0, minZ - 2, 'axis'); label(el('span', 'ts-axis-label', '未来 · 计划'), 7, 0, minZ - 2, 'axis');
        STRATEGIES.forEach((s, index) => {
          const groupRows = rows.filter(p => p.strategy === s.id); if (!groupRows.length) return;
          const z = focus ? -3.6 : laneZ(index * 2) - 3;
          const tag = el('div', 'ts-strategy-label'); tag.style.setProperty('--ts-color', s.color); tag.style.padding = '4px 8px'; tag.append(el('strong', '', '0' + (index + 1) + ' · ' + s.name));
          label(tag, focus ? -10 : -15.3, 0.2, z, 'strategy', groupRows[0]);
          if (!focus) line([[-13.4, 0, laneZ(index * 2) - 1.2], [-13.4, 0, laneZ(index * 2 + 1) + 1.2]], s.color, false, 0.65);
        });
        rows.forEach(p => {
          const index = orderedProjects().findIndex(q => q.id === p.id), z = laneZ(index), r = result.projects.find(r => r.project.id === p.id), startX = edgeX(p.start), endX = edgeX(p.end + 1), doneX = edgeX(completedThrough(p)), tint = color(p);
          const base = box(endX - startX, 0.14, 1.12, (startX + endX) / 2, 0, z, tint, 0.1); base.userData = { project: p.id, month: state.month }; targets.push(base);
          const done = box(doneX - startX, 0.32, 1.12, (startX + doneX) / 2, 0.16, z, tint, 0.94); done.userData = base.userData; targets.push(done);
          frame(startX, doneX, z, tint, false); frame(doneX, endX, z, tint, true);
          if (p.id === state.selected) frame(startX - 0.1, endX + 0.1, z, 0xf0f5ff, false);
          projectLabel(p, focus ? 0 : -10.4, focus ? 0.25 : 0.4, focus ? -3.6 : z - 0.72, r);
          milestones(p).forEach(a => {
            const x = monthX(a.month), geometry = new T.OctahedronGeometry(focus ? 0.22 : 0.17), material = new T.MeshBasicMaterial({ color: tint, wireframe: !a.completed });
            const marker = new T.Mesh(geometry, material); marker.position.set(x, 0.5, z - 0.6); marker.userData = Object.assign({}, base.userData, { milestone: a.title, completed: a.completed }); group.add(marker); targets.push(marker);
            if (B && (!focus || root.innerWidth <= 600)) return;
            const node = button('', 'ts-milestone-label ' + (a.completed ? 'is-complete' : 'is-planned'), () => { state.selected = p.id; state.focusProject = p.id; state.month = a.month; render(); });
            node.append(el('span', '', a.completed ? '◆' : '◇'), el('small', '', a.month + '月 · ' + a.title)); node.title = a.month + '月 · ' + a.title + ' · ' + (a.completed ? '观测时已完成' : '未完成计划'); node.setAttribute('aria-label', p.name + ' ' + node.title); label(node, x, 0.65, z - (focus ? 1.8 : 0.7), 'milestone', p);
          });
          const projectTasks = battleRows.filter(row => row.task.project === p.id);
          projectTasks.forEach(row => {
            const task = row.task, x = monthX((task.start + task.end) / 2), height = 0.22 + task.difficulty * 0.19, width = Math.min(focus ? 5.6 : 4.4, (task.end - task.start + 1) * 1.25), depth = focus ? 2.2 : 1.15;
            const terrain = box(width, height, depth, x, height / 2 + 0.3, z, tint, row.active ? 0.8 : 0.36); terrain.userData = { project: p.id, task: task.id, month: state.month, difficulty: task.difficulty }; targets.push(terrain);
            const summit = height + 0.3, doneWidth = width * task.progress / 100;
            if (doneWidth > 0) { const surface = box(doneWidth, 0.1, depth, x - width / 2 + doneWidth / 2, summit + 0.05, z, tint, 1); surface.userData = terrain.userData; targets.push(surface); }
            line([[x - width / 2, summit + 0.12, z - depth / 2], [x + width / 2, summit + 0.12, z - depth / 2], [x + width / 2, summit + 0.12, z + depth / 2], [x - width / 2, summit + 0.12, z + depth / 2], [x - width / 2, summit + 0.12, z - depth / 2]], tint, task.progress < 100, 0.95);
            for (let level = 1; level < task.difficulty; level++) line([[x - width / 2, 0.3 + height * level / task.difficulty, z + depth / 2 + 0.01], [x + width / 2, 0.3 + height * level / task.difficulty, z + depth / 2 + 0.01]], 0xb2d3f7, false, 0.38);
            const node = button('', 'ts-task-label' + (task.id === state.selectedTask ? ' is-selected' : '') + (!row.active ? ' is-inactive' : ''), () => taskAction(task.id)); makeDrop(node, task.id); node.dataset.difficulty = task.difficulty; node.dataset.terrainHeight = height.toFixed(2); node.append(el('strong', 'ts-task-name', task.name), el('small', 'ts-task-meta', '难度 ' + task.difficulty + '/5 · ' + row.assignedPeople + '/' + row.plannedPeople + '人 · ' + f(row.fte) + ' FTE · ' + task.progress + '%')); node.title = task.start + '–' + task.end + '月；有效 ' + row.assignedPeople + '名，编队 ' + row.members.length + '名；需求 ' + row.requiredPeople + ' FTE；地形高度由难度生成（不是业务优先级）。点击查看 / 拖入员工。'; label(node, x, summit + 0.3, z - (focus ? 1.5 : 0.55), 'task', p);
            state.battle.flags.filter(flag => flag.taskId === task.id).forEach((flag, flagIndex) => {
              const poleX = x + width / 2 - 0.28, poleZ = z + 0.28 + flagIndex * 0.18; line([[poleX, summit, poleZ], [poleX, summit + 1.35, poleZ]], 0xf9d881, false, 1);
              const fabric = new T.Mesh(new T.PlaneGeometry(0.6, 0.4), new T.MeshBasicMaterial({ color: 0xf4c76c, side: T.DoubleSide })); fabric.position.set(poleX + 0.3, summit + 1.1, poleZ); fabric.userData = terrain.userData; group.add(fabric); targets.push(fabric);
              const tag = button('⚑ ' + flag.title + ' · ' + flag.month + '月', 'ts-target-flag', () => { state.month = flag.month; selectTask(task.id); }); tag.dataset.flagId = flag.id; tag.title = task.name + '目标：' + flag.title; label(tag, poleX + 0.3, summit + 1.65, poleZ + 0.3, 'flag', p);
            });
          });
          const unique = [];
          const sourceMembers = B ? projectTasks.flatMap(row => row.members.map(member => Object.assign({}, member, { task: row.task }))) : r.members;
          sourceMembers.forEach(member => { const prior = unique.find(m => m.person.id === member.person.id); if (prior) { prior.allocation += member.allocation; prior.fte = round(prior.fte + member.fte); } else unique.push(Object.assign({}, member)); });
          unique.forEach((member, personIndex) => {
            const squad = member.task ? unique.filter(m => m.task && m.task.id === member.task.id) : unique, indexInSquad = squad.indexOf(member), columns = Math.min(focus ? 4 : 3, squad.length), column = (indexInSquad < 0 ? personIndex : indexInSquad) % columns, squadRow = Math.floor((indexInSquad < 0 ? personIndex : indexInSquad) / columns);
            const spacing = focus ? 3.6 : 1.65, centerX = member.task ? monthX((member.task.start + member.task.end) / 2) : clamp(monthX(state.month), -5.5, 5.5), x = centerX + (column - (columns - 1) / 2) * spacing, personZ = z + (focus ? 3.2 : 1.15) + squadRow * (focus ? 2.6 : 1.5), scale = focus ? 1.45 : 1;
            const model = new T.Group(); model.position.set(x, 0.35, personZ); model.scale.setScalar(scale); group.add(model);
            const personColor = member.available ? tint : '#63758c';
            const torso = new T.Mesh(new T.CylinderGeometry(0.19, 0.25, 0.52, 10), new T.MeshStandardMaterial({ color: personColor, roughness: 0.5 })); torso.position.y = 0.64; model.add(torso);
            const head = new T.Mesh(new T.SphereGeometry(0.19, 14, 10), new T.MeshStandardMaterial({ color: 0xf2d3b2, roughness: 0.65 })); head.position.y = 1.09; model.add(head);
            [-1, 1].forEach(side => {
              const leg = new T.Mesh(new T.CylinderGeometry(0.065, 0.075, 0.38, 8), new T.MeshStandardMaterial({ color: 0x9db4cd, roughness: 0.8 })); leg.position.set(side * 0.105, 0.2, 0); model.add(leg);
              const arm = new T.Mesh(new T.CylinderGeometry(0.055, 0.055, 0.42, 8), new T.MeshStandardMaterial({ color: personColor, roughness: 0.6 })); arm.position.set(side * 0.29, 0.62, 0); arm.rotation.z = side * -0.18; model.add(arm);
            });
            model.traverse(object => { object.userData = { project: p.id, month: state.month, person: member.person.id, task: member.task ? member.task.id : '' }; if (object.isMesh) targets.push(object); });
            const node = button('', 'ts-person-label' + (member.conflict ? ' is-conflict' : '') + (!member.available ? ' is-unavailable' : '') + (member.evaluation && !member.evaluation.roleMatch ? ' is-mismatch' : ''), () => { state.selected = p.id; state.focusProject = p.id; state.selectedPerson = member.person.id; if (member.task) state.selectedTask = member.task.id; render(); });
            node.dataset.personId = member.person.id; node.dataset.projectId = p.id; node.dataset.taskId = member.task ? member.task.id : '';
            node.append(el('strong', 'ts-person-label-name', member.person.name), el('span', 'ts-person-label-meta', member.person.role + ' · ' + member.person.level), el('small', 'ts-person-label-project', (member.task ? member.task.name : p.short) + ' · ' + member.allocation + '%' + (member.conflict ? ' 超配' : !member.available ? ' 不可用' : '')));
            node.title = state.month + '月：' + member.person.name + '，' + member.person.role + '，' + p.name + (member.task ? '，任务：' + member.task.name : '') + '，占用' + member.allocation + '%，有效供给' + f(member.fte) + ' FTE'; node.setAttribute('aria-label', node.title);
            label(node, x, 0.35 + 1.42 * scale, personZ, 'person', p);
          });
          if (!unique.length) label(el('span', 'ts-axis-label', state.month + '月暂无分配员工'), 0, 0.8, z + 1.5, 'axis', p);
          if (r.hires) label(el('span', 'ts-axis-label', '招聘补充 ' + f(r.hires) + ' FTE（模拟）'), 8.5, 0.5, z + 0.8, 'axis', p);
        });
        draw();
      }
      on(canvas, 'pointerleave', () => { tooltip.hidden = true; });
      on(canvas, 'pointerdown', e => { tooltip.hidden = true; start = { x: e.clientX, y: e.clientY, theta: theta, elevation: elevation }; moved = false; canvas.setPointerCapture(e.pointerId); });
      on(canvas, 'pointermove', e => { if (!start) { hover(e); return; } const dx = e.clientX - start.x, dy = e.clientY - start.y; if (Math.abs(dx) + Math.abs(dy) > 5) moved = true; theta = clamp(start.theta + dx * 0.002, -0.34, 0.34); elevation = clamp(start.elevation + dy * 0.002, 0.64, 1.04); draw(); });
      on(canvas, 'pointerup', e => { if (!start) return; start = null; if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); if (moved) return; const hit = pick(e); if (!hit) return; const data = hit.object.userData; if (data.task) taskAction(data.task); else selectProject(data.project); });
      on(canvas, 'dragover', e => { if (!B) return; e.preventDefault(); const hit = pick(e); if (e.dataTransfer) e.dataTransfer.dropEffect = hit && hit.object.userData.task ? 'move' : 'none'; });
      on(canvas, 'drop', e => { if (!B) return; e.preventDefault(); start = null; const hit = pick(e), personId = e.dataTransfer && (e.dataTransfer.getData('application/x-ts-person') || e.dataTransfer.getData('text/plain')); if (personId && hit && hit.object.userData.task) assignPerson(personId, hit.object.userData.task); else note('请将员工拖入具体任务地形或带名称的任务标签，不是空白地面。'); });
      on(canvas, 'pointercancel', () => { start = null; });
      on(canvas, 'wheel', e => { e.preventDefault(); zoom = clamp(zoom - e.deltaY * 0.00045, 0.85, 1.5); draw(); }, { passive: false });
      return { update: update, resize: () => { if (sceneProjectId() !== lastFocus) update(); else draw(); }, reset: () => { theta = 0.025; elevation = 0.83; zoom = 1; draw(); }, setVisible: visible => { layer.hidden = !visible; tooltip.hidden = true; }, dispose: () => { disposeGroup(); renderer.dispose(); layer.remove(); tooltip.remove(); } };
    }
    engine = createEngine();
    if (!engine) { state.view = 'plan'; note('WebGL 不可用，已启用可交互二维甘特。'); }
    function render() {
      if (disposed) return;
      if (B && (!B.tasks.find(t => t.id === state.selectedTask) || B.tasks.find(t => t.id === state.selectedTask).project !== state.selected)) { const tasks = B.tasks.filter(t => t.project === state.selected); state.selectedTask = (tasks.find(t => state.month >= t.start && state.month <= t.end) || tasks[0]).id; }
      const focusKey = doc.activeElement && doc.activeElement.dataset.focusKey;
      const result = calculate(state), baseline = calculate(createState(), state.month), annual = yearSummary(state), baseAnnual = yearSummary(createState());
      renderControls(); renderStats(result, baseline, annual); renderProjects(result); renderDetail(result); renderRoster(result); renderEvents(result, annual, baseAnnual); renderBattle(result);
      canvas.hidden = state.view !== '3d'; planCanvas.hidden = state.view !== 'plan'; canvas.style.display = state.view === '3d' ? 'block' : 'none'; planCanvas.style.display = state.view === 'plan' ? 'block' : 'none'; if (engine) engine.setVisible(state.view === '3d'); if (engine && state.view === '3d') engine.update(); else drawPlan();
      const focusLabel = doc.getElementById('sbFocusLabel'); if (focusLabel) focusLabel.textContent = root.innerWidth <= 600 && state.view === '3d' ? '窄屏项目聚焦 · ' + PROJECTS.find(p => p.id === (state.focusProject || state.selected)).name : state.focusProject ? '项目聚焦 · ' + PROJECTS.find(p => p.id === state.focusProject).name : '公司研发全景 · 3 战略 / 6 项目';
      const overview = doc.getElementById('sbOverview'); if (overview) overview.setAttribute('aria-pressed', String(!state.focusProject));
      if (focusKey && dom.sbRoster) { const target = Array.from(dom.sbRoster.querySelectorAll('select')).find(s => s.dataset.focusKey === focusKey); if (target) target.focus({ preventScroll: true }); }
    }
    on(dom.sbMonth, 'input', () => { state.month = Number(dom.sbMonth.value); render(); });
    on(doc.getElementById('sbPeopleSearch'), 'input', () => renderBattle(calculate(state)));
    on(doc.getElementById('sbUndo'), 'click', undo);
    on(doc.getElementById('sbFlagAdd'), 'click', () => { if (!B) return; const titleInput = doc.getElementById('sbFlagTitle'), monthInput = doc.getElementById('sbFlagMonth'), title = titleInput ? titleInput.value.trim() : ''; if (!title) { note('请填写具体目标，例如“排序灰度效果达到验收阈值”。'); if (titleInput) titleInput.focus(); return; } remember(); const flag = B.addFlag(state.battle, state.selectedTask, title, monthInput ? Number(monthInput.value) : state.month); if (flag) { if (titleInput) titleInput.value = ''; render(); note('目标旗已插入 ' + flag.month + '月所选任务；可点击旗定位，可撤销。'); } });
    on(dom.sbPlay, 'click', () => { if (timer) { root.clearInterval(timer); timer = null; } else { timer = root.setInterval(() => { state.month = state.month % 12 + 1; render(); }, 1400); } renderControls(); });
    on(dom.sbReset, 'click', () => { if (engine) engine.reset(); note('已恢复全年正交视角；模拟方案与人员分配不变。'); });
    on(doc.getElementById('sbOverview'), 'click', () => { state.focusProject = ''; state.strategy = 'all'; if (engine) engine.reset(); render(); });
    let observer = null;
    if (root.ResizeObserver) { observer = new root.ResizeObserver(() => { if (state.view === '3d' && engine) engine.resize(); else drawPlan(); }); observer.observe(canvas.parentElement); }
    else on(root, 'resize', () => { if (engine && state.view === '3d') engine.resize(); else drawPlan(); });
    if (dom.sbStatus) { dom.sbStatus.setAttribute('role', 'status'); dom.sbStatus.setAttribute('aria-live', 'polite'); }
    const api = { state: state, calculate: () => calculate(state), render: render, focus: id => { if (PROJECTS.some(p => p.id === id)) selectProject(id); }, overview: () => { state.focusProject = ''; state.strategy = 'all'; if (engine) engine.reset(); render(); }, planningSnapshot: planningSnapshot, assignTask: assignPerson, selectTask: selectTask, undo: undo, battleAssignments: () => B ? B.getAssignments(state.battle, state.month, PEOPLE, calculate(state)) : [], applyPreset: id => { remember(); applyPreset(state, id); state.battle.taskAssignments = {}; render(); }, dispose: () => { disposed = true; if (timer) root.clearInterval(timer); cleanup.forEach(fn => fn()); if (observer) observer.disconnect(); if (engine) engine.dispose(); planCanvas.remove(); } };
    root.talentSandbox = api; render(); return api;
  }
  root.initTalentSandbox = initTalentSandbox;
  // Keep this independent module bootable when other page work changes the inline initializer.
  if (root.document) {
    const boot = () => { if (!root.talentSandbox && root.document.getElementById('sbCanvas')) initTalentSandbox(); };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
