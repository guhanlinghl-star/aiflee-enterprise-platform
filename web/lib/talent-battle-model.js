/* 研发战场演示模型：任务、技能等级、岗位要求均为模拟假设，不是能力证据或人事决策。
 * 只消费项目计算结果，不改变全公司供给、招聘或成本模型。
 */
(function (root) {
  'use strict';
  const AS_OF_MONTH = 6;
  const ASSUMPTION = '任务要求与技能等级为演示模拟假设，未经真实台账或能力证据验证；不用于人事决策。';
  const WEIGHTS = Object.freeze({ skill: 50, role: 35, level: 15 });
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(n)) ? Number(n) : lo));
  const monthOf = m => Math.round(clamp(m === undefined ? AS_OF_MONTH : m, 1, 12));
  const round = n => Math.round(n * 100) / 100;
  // 向下展示 FTE，避免逐任务四舍五入使任务总供给超过项目结果。
  const floorFte = n => Math.floor(Math.max(0, n) * 100 + 1e-9) / 100;
  function task(project, suffix, name, start, end, difficulty, progress, roles, skills, people, level) {
    return { id: project + '-' + suffix, name: name, project: project, start: start, end: end,
      difficulty: difficulty, progress: progress, asOfMonth: AS_OF_MONTH,
      requiredRoles: roles, requiredSkills: skills.map(s => ({ name: s[0], level: s[1] })),
      requiredPeople: people, requiredLevel: level, assumption: ASSUMPTION };
  }
  // 三段允许交界轻微重叠；截至六月的进度不会随浏览月份或调配改变。
  const tasks = [
    task('recommend', 'design', '召回架构与样本治理', 1, 3, 3, 100, ['算法', '数据'], [['推荐', 3], ['治理', 3]], 2, 'P6'),
    task('recommend', 'rank', '排序模型与检索攻坚', 3, 7, 5, 58, ['算法', '后端', '数据'], [['排序', 4], ['检索', 3]], 3, 'P7'),
    task('recommend', 'release', '推荐灰度与实验验收', 7, 9, 3, 0, ['后端', '测试', '算法'], [['实验平台', 3], ['质量', 3]], 2, 'P6'),
    task('copilot', 'prototype', '代码知识索引原型', 2, 4, 3, 100, ['算法', '后端'], [['RAG', 3], ['检索', 3]], 2, 'P6'),
    task('copilot', 'build', '智能编辑器与生成链路', 4, 8, 5, 32, ['算法', '前端', '后端'], [['大模型', 4], ['编辑器', 3], ['React', 3]], 3, 'P7'),
    task('copilot', 'scale', '助手质量评估与规模推广', 8, 12, 4, 0, ['算法', '测试', '后端'], [['质量', 4], ['自动化', 3]], 3, 'P6'),
    task('customer', 'knowledge', '客服知识治理与兜底设计', 1, 3, 3, 100, ['后端', '算法'], [['知识系统', 3], ['RAG', 3]], 2, 'P6'),
    task('customer', 'pilot', '问答集成与业务试点', 3, 6, 4, 72, ['后端', '测试', '算法'], [['API', 3], ['质量', 3], ['自动化', 3]], 3, 'P6'),
    task('customer', 'handover', '可靠性验收与稳定交接', 7, 8, 3, 0, ['测试', '后端'], [['自动化', 3], ['知识系统', 3]], 2, 'P6'),
    task('console', 'design', '增长实验配置方案', 3, 5, 2, 100, ['前端', '后端'], [['实验平台', 2], ['数据可视化', 2]], 2, 'P5'),
    task('console', 'platform', '实验平台与洞察开发', 5, 9, 4, 30, ['前端', '后端', '测试'], [['数据可视化', 3], ['实验平台', 3], ['Go', 3]], 3, 'P6'),
    task('console', 'review', '实验发布与成效复盘', 9, 12, 3, 0, ['前端', '数据', '测试'], [['指标', 3], ['质量', 3]], 2, 'P6'),
    task('data', 'standards', '指标口径与血缘梳理', 1, 3, 3, 100, ['数据', '后端'], [['指标', 3], ['治理', 3]], 2, 'P6'),
    task('data', 'migration', '实时链路迁移与质量验收', 3, 7, 5, 48, ['数据', '后端', '测试'], [['实时计算', 4], ['SQL', 3], ['治理', 3]], 2, 'P7'),
    task('data', 'operate', '数据治理持续运营', 7, 12, 3, 0, ['数据', '测试'], [['治理', 3], ['指标', 3]], 2, 'P6'),
    task('cloud', 'audit', '可靠性基线与发布护栏', 1, 4, 3, 100, ['运维', '测试', '后端'], [['SRE', 3], ['质量', 3]], 2, 'P6'),
    task('cloud', 'elastic', '弹性改造与容灾准备', 4, 8, 5, 56, ['运维', '测试', '后端'], [['K8s', 4], ['性能', 3], ['容灾', 3]], 3, 'P7'),
    task('cloud', 'drill', '容灾演练与降本验收', 8, 12, 4, 0, ['运维', '测试'], [['容灾', 4], ['SRE', 3]], 2, 'P6')
  ];
  const byTask = Object.fromEntries(tasks.map(t => [t.id, t]));
  function list(value) {
    if (Array.isArray(value)) return value.flatMap(list);
    if (typeof value === 'string') return value.split(/[\/、,，;；|]/).map(s => s.trim()).filter(Boolean);
    return [];
  }
  function numericLevel(value) {
    const match = String(value === undefined ? '' : value).match(/\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : 0;
  }
  function getSkillLevels(person) {
    person = person || {};
    // 调用方显式 skillLevels 优先；未声明的技能保持未知0，不凭岗位补全。
    if (person.skillLevels && typeof person.skillLevels === 'object') {
      return Object.fromEntries(Object.entries(person.skillLevels).map(([name, level]) => [name, clamp(level, 0, 5)]));
    }
    const assumedLevel = clamp(numericLevel(person.level) - 2, 1, 5);
    const result = {};
    (Array.isArray(person.skills) ? person.skills : list(person.skills)).forEach(skill => {
      if (skill && typeof skill === 'object' && skill.name) result[skill.name] = clamp(skill.level === undefined ? assumedLevel : skill.level, 0, 5);
      else list(skill).forEach(name => { result[name] = assumedLevel; });
    });
    return result;
  }
  function isAvailable(person, month) {
    const from = person.availableFrom === undefined ? 1 : Number(person.availableFrom);
    const to = person.availableTo === undefined ? 12 : Number(person.availableTo);
    if (month < from || month > to) return false;
    const availability = person.availability;
    if (availability && Object.prototype.hasOwnProperty.call(availability, month)) return Number(availability[month]) > 0;
    return true;
  }
  function evaluate(person, target, month) {
    person = person || {};
    target = typeof target === 'string' ? byTask[target] : target;
    if (!target) return { score: 0, roleMatch: 0, skillCoverage: 0, missingSkills: [], available: false, levelFit: 0, details: ['任务不存在'], explanation: '任务不存在；' + ASSUMPTION };
    const m = monthOf(month), levels = getSkillLevels(person);
    const roles = list(person.role || person.roles), requiredRoles = list(target.requiredRoles);
    const roleMatch = !requiredRoles.length || roles.some(role => requiredRoles.includes(role)) ? 1 : 0;
    const requirements = target.requiredSkills || [];
    const missingSkills = [];
    const skillDetails = requirements.map(requirement => {
      const requiredLevel = clamp(requirement.level, 1, 5);
      const actualLevel = levels[requirement.name] || 0;
      const gap = Math.max(0, requiredLevel - actualLevel);
      if (gap) missingSkills.push({ name: requirement.name, requiredLevel: requiredLevel, actualLevel: actualLevel, gap: gap });
      return { name: requirement.name, actualLevel: actualLevel, requiredLevel: requiredLevel, coverage: Math.min(1, actualLevel / requiredLevel) };
    });
    const skillCoverage = requirements.length ? skillDetails.reduce((sum, s) => sum + s.coverage, 0) / requirements.length : 1;
    const actualLevel = numericLevel(person.level), requiredLevel = numericLevel(target.requiredLevel) || target.difficulty + 2;
    const levelFit = requiredLevel ? Math.min(1, actualLevel / requiredLevel) : 1;
    const available = isAvailable(person, m);
    const contributions = { skill: round(skillCoverage * WEIGHTS.skill), role: round(roleMatch * WEIGHTS.role), level: round(levelFit * WEIGHTS.level) };
    const score = available ? round(skillCoverage * WEIGHTS.skill + roleMatch * WEIGHTS.role + levelFit * WEIGHTS.level) : 0;
    const details = [
      '技能覆盖 ' + round(skillCoverage * 100) + '% × 50% = ' + contributions.skill + ' 分；每技能按 min(实际等级/要求等级,1) 等权计算',
      '岗位匹配 ' + (roleMatch ? '符合' : '不符合') + ' × 35% = ' + contributions.role + ' 分',
      '级别 P' + actualLevel + ' / P' + requiredLevel + ' × 15% = ' + contributions.level + ' 分（不足级别严格扣分）',
      m + '月' + (available ? '可用' : '不可用，总分归零'), ASSUMPTION
    ];
    skillDetails.forEach(s => details.push(s.name + '：模拟等级 ' + s.actualLevel + ' / 要求 ' + s.requiredLevel));
    return { score: score, roleMatch: roleMatch, skillCoverage: skillCoverage, missingSkills: missingSkills,
      available: available, levelFit: levelFit, details: details, explanation: details.join('；'),
      skillLevels: levels, skillDetails: skillDetails, contributions: contributions, assumption: ASSUMPTION };
  }
  function createState() { return { taskAssignments: {}, flags: [], history: [] }; }
  function setTask(battle, month, personId, taskId) {
    const m = monthOf(month);
    if (!battle || !personId || (taskId && !byTask[taskId])) return battle;
    battle.taskAssignments = battle.taskAssignments || {};
    battle.taskAssignments[m] = battle.taskAssignments[m] || {};
    if (taskId) battle.taskAssignments[m][personId] = taskId;
    else delete battle.taskAssignments[m][personId];
    battle.history = battle.history || [];
    battle.history.push({ type: 'assignment', month: m, personId: personId, taskId: taskId || '' });
    return battle;
  }
  function addFlag(battle, taskId, title, month) {
    if (!battle || !byTask[taskId] || !String(title || '').trim()) return null;
    battle.flags = battle.flags || [];
    battle.history = battle.history || [];
    let index = battle.history.length + 1;
    while (battle.flags.some(f => f.id === 'flag-' + index)) index++;
    const flag = { id: 'flag-' + index, taskId: taskId, title: String(title).trim().slice(0, 120), month: monthOf(month) };
    battle.flags.push(flag);
    battle.history.push({ type: 'flag-add', flagId: flag.id, taskId: taskId, month: flag.month });
    return flag;
  }
  function removeFlag(battle, flagId) {
    if (!battle) return battle;
    battle.flags = (battle.flags || []).filter(f => f.id !== flagId);
    battle.history = battle.history || [];
    battle.history.push({ type: 'flag-remove', flagId: flagId });
    return battle;
  }
  function getAssignments(battle, month, people, projectsResult) {
    const m = monthOf(month);
    const peopleById = Object.fromEntries((people || []).map(p => [p.id, p]));
    const projectRows = Array.isArray(projectsResult) ? projectsResult : (projectsResult && projectsResult.projects) || [];
    const rows = tasks.map(t => {
      const active = m >= t.start && m <= t.end;
      return { task: t, members: [], assignedPeople: 0, fte: 0, gap: 0,
        requiredPeople: active ? t.requiredPeople : 0, plannedPeople: t.requiredPeople,
        averageMatch: 0, active: active, status: active ? 'active' : m < t.start ? 'future' : 'past' };
    });
    const rowById = Object.fromEntries(rows.map(r => [r.task.id, r]));
    const pins = battle && battle.taskAssignments && battle.taskAssignments[m] || {};
    const globalLimit = !Array.isArray(projectsResult) && projectsResult && Number.isFinite(Number(projectsResult.totalFte))
      ? Math.max(0, Number(projectsResult.totalFte)) : Infinity;
    const inputTotal = projectRows.reduce((sum, r) => sum + Math.max(0, Number(r.fte) || 0), 0);
    const globalScale = inputTotal > globalLimit && inputTotal > 0 ? globalLimit / inputTotal : 1;
    projectRows.forEach(projectRow => {
      const projectId = typeof projectRow.project === 'string' ? projectRow.project : projectRow.project && projectRow.project.id;
      const candidates = tasks.filter(t => t.project === projectId);
      if (!candidates.length) return;
      const activeTasks = candidates.filter(t => rowById[t.id].active);
      const members = projectRow.members || [];
      const memberTotal = members.reduce((sum, member) => sum + Math.max(0, Number(member.fte) || 0), 0);
      const projectLimit = Math.max(0, Number(projectRow.fte) || 0);
      const projectScale = memberTotal > projectLimit && memberTotal > 0 ? projectLimit / memberTotal : 1;
      members.forEach(member => {
        const person = member.person && typeof member.person === 'object' ? member.person : peopleById[member.personId || member.person];
        if (!person) return;
        const pinned = byTask[pins[person.id]];
        const explicit = Boolean(pinned && pinned.project === projectId);
        let selected = explicit ? pinned : null;
        if (!selected) {
          const eligible = activeTasks.length ? activeTasks : candidates;
          selected = eligible.slice().sort((a, b) => {
            // 非执行期保留最近计划任务，不激活future任务、不创造人员供给。
            if (!activeTasks.length) {
              const distance = t => m < t.start ? t.start - m : m - t.end;
              const delta = distance(a) - distance(b);
              if (delta) return delta;
            }
            return evaluate(person, b, m).score - evaluate(person, a, m).score || a.start - b.start;
          })[0];
        }
        const row = rowById[selected.id], evaluation = evaluate(person, selected, m);
        const fte = row.active && projectRow.active !== false && evaluation.available && member.available !== false
          ? Math.max(0, Number(member.fte) || 0) * projectScale * globalScale : 0;
        row.members.push(Object.assign({}, member, { person: person, taskId: selected.id, project: projectId,
          evaluation: evaluation, fte: fte, explicit: explicit }));
      });
    });
    rows.forEach(row => {
      row.assignedPeople = new Set(row.members.filter(member => member.fte > 0).map(member => member.person.id)).size;
      row.fte = floorFte(row.members.reduce((sum, member) => sum + member.fte, 0));
      row.gap = round(Math.max(0, row.requiredPeople - row.fte));
      row.averageMatch = row.members.length ? round(row.members.reduce((sum, member) => sum + member.evaluation.score, 0) / row.members.length) : 0;
    });
    return rows;
  }
  const model = { AS_OF_MONTH: AS_OF_MONTH, assumption: ASSUMPTION, weights: WEIGHTS, tasks: tasks,
    createState: createState, evaluate: evaluate, getSkillLevels: getSkillLevels, getAssignments: getAssignments,
    setTask: setTask, addFlag: addFlag, removeFlag: removeFlag };
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  root.TalentBattleModel = model;
})(typeof window !== 'undefined' ? window : globalThis);