/* 人才沙盘 · 3D 项目泳道：横轴时间，纵轴战略下的项目泳道，泳道内是实名编队。
   独立虚构 12 人 / 6 项目演示数据，不读取真实人员台账。 */
(function (root) {
  'use strict';
  const YEAR = 2027, AS_OF = 6, MONTH_W = 2.4, HALF_SPAN = MONTH_W * 6, HALF_W = HALF_SPAN + 0.8;
  const E0 = 0.86, FIG_TOP = 1.78, LANE_GAP = 0.32, ZONE_GAP = 1.05, TOP_PAD = 78, BOTTOM_PAD = 28;
  const STRATEGIES = [
    { id: 'growth', name: '增长与体验', color: '#3b82f6', goal: '推荐升级 + 实验闭环，打通从体验到增长的研发链路' },
    { id: 'intelligence', name: '智能化突破', color: '#a78bfa', goal: '以可靠 AI 交付为前提，让客服与研发协作智能化' },
    { id: 'foundation', name: '技术底座', color: '#2dd4bf', goal: '统一数据口径、提升系统韧性，稳住业务底座' }
  ];
  const PROJECTS = [
    { id: 'recommend', name: '星图推荐重构', short: '推荐重构', team: '星图先锋队', strategy: 'growth', owner: '林知远', progress: 55, start: 1, end: 9, roles: ['算法', '后端', '数据'], demand: [2, 2.5, 3, 3, 3, 2.5, 2, 2, 1, 0, 0, 0], milestones: [[1, '架构设计'], [3, '模型攻坚'], [6, '灰度验证'], [9, '交付验收']] },
    { id: 'console', name: '增长实验工作台', short: '增长工作台', team: '增长实验队', strategy: 'growth', owner: '苏沐', progress: 25, start: 3, end: 12, roles: ['前端', '后端', '测试'], demand: [0, 0, 1.5, 2, 2, 2.5, 2.5, 3, 3, 2.5, 2, 1.5], milestones: [[3, '方案设计'], [5, '平台开发'], [8, '实验上线'], [11, '成效复盘']] },
    { id: 'copilot', name: '研发智能助手', short: '研发助手', team: '智能助手攻坚队', strategy: 'intelligence', owner: '许星河', progress: 28, start: 2, end: 12, roles: ['算法', '前端', '后端'], demand: [0, 1.5, 2, 2.5, 3, 3, 3, 2.5, 2.5, 2, 2, 1.5], milestones: [[2, '需求验证'], [4, '原型开发'], [7, '内测评估'], [10, '规模推广']] },
    { id: 'customer', name: '智能客服 2.0', short: '智能客服', team: '客服突击队', strategy: 'intelligence', owner: '顾清禾', progress: 65, start: 1, end: 8, roles: ['后端', '算法', '测试'], demand: [1.5, 2, 2.5, 3, 3, 2.5, 2, 1, 0, 0, 0, 0], milestones: [[1, '知识治理'], [3, '集成开发'], [6, '业务试点'], [8, '稳定交接']] },
    { id: 'data', name: '数据中台升级', short: '数据中台', team: '数据基石队', strategy: 'foundation', owner: '周以宁', progress: 42, start: 1, end: 12, roles: ['数据', '后端', '测试'], demand: [2, 2.5, 3, 3, 2.5, 2, 1.5, 1.5, 1.5, 1.5, 1, 1], milestones: [[1, '口径梳理'], [3, '链路迁移'], [6, '质量验收'], [9, '持续运营']] },
    { id: 'cloud', name: '云原生可靠性', short: '云原生', team: '云盾保障队', strategy: 'foundation', owner: '程屿', progress: 50, start: 1, end: 12, roles: ['运维', '后端', '测试'], demand: [1.5, 1.5, 2, 2, 2, 2.5, 2.5, 2, 2, 2, 1.5, 1.5], milestones: [[1, '现状评估'], [4, '弹性改造'], [7, '容灾演练'], [10, '降本验收']] }
  ];
  const BENCH = { id: 'bench', name: '机动待命池', short: '机动待命', team: '机动待命池', strategy: 'bench', roles: [], demand: new Array(12).fill(0), start: 99, end: -1, progress: 0, milestones: [] };
  const PEOPLE = [
    ['e01', '林知远', '算法', 'P7', '推荐 / 排序', 'recommend', 1, 12], ['e02', '陈望', '后端', 'P6', '检索 / Java', 'recommend', 1, 12],
    ['e03', '许星河', '算法', 'P7', '大模型 / RAG', 'copilot', 1, 12], ['e04', '沈弈', '前端', 'P6', '编辑器 / React', 'copilot', 2, 12],
    ['e05', '顾清禾', '后端', 'P7', '知识系统 / API', 'customer', 1, 12], ['e06', '唐棠', '测试', 'P5', '质量 / 自动化', 'customer', 1, 9],
    ['e07', '苏沐', '前端', 'P6', '数据可视化', 'console', 1, 12], ['e08', '陆砚', '后端', 'P6', '实验平台 / Go', 'console', 1, 12],
    ['e09', '周以宁', '数据', 'P7', '实时计算 / 治理', 'data', 1, 12], ['e10', '温言', '数据', 'P6', '指标 / SQL', 'data', 1, 12],
    ['e11', '程屿', '运维', 'P7', 'K8s / SRE', 'cloud', 1, 12], ['e12', '宋澈', '测试', 'P6', '性能 / 容灾', 'cloud', 1, 12]
  ].map(p => ({ id: p[0], name: p[1], role: p[2], level: p[3], skills: p[4], home: p[5], from: p[6], to: p[7] }));
  // 虚构技能等级 L1–L5（演示假设，不代表真实测评）与项目关键技能要求。
  const SKILL_LV = {
    e01: { 推荐算法: 5, 大模型: 3, 数据开发: 2 }, e02: { 服务端: 4, 检索: 4, API集成: 3 },
    e03: { 大模型: 5, 推荐算法: 3, 检索: 3 }, e04: { 前端工程: 4, 可视化: 2, API集成: 2 },
    e05: { API集成: 5, 服务端: 4, 大模型: 2 }, e06: { 自动化测试: 3, 性能测试: 2 },
    e07: { 前端工程: 4, 可视化: 5 }, e08: { 服务端: 4, API集成: 3, 'K8s/SRE': 2 },
    e09: { 数据开发: 5, 数据治理: 4 }, e10: { 数据治理: 3, 数据开发: 3, 可视化: 2 },
    e11: { 'K8s/SRE': 5, 性能测试: 2, 服务端: 2 }, e12: { 性能测试: 4, 自动化测试: 4, 'K8s/SRE': 2 }
  };
  const NEEDS = {
    recommend: [['推荐算法', 4], ['检索', 3], ['服务端', 3], ['数据开发', 3]], console: [['前端工程', 3], ['可视化', 3], ['服务端', 3], ['自动化测试', 3]],
    copilot: [['大模型', 4], ['前端工程', 3], ['API集成', 3], ['检索', 3]], customer: [['大模型', 3], ['API集成', 4], ['自动化测试', 3]],
    data: [['数据开发', 4], ['数据治理', 4], ['自动化测试', 2]], cloud: [['K8s/SRE', 4], ['性能测试', 3], ['服务端', 2]]
  };
  PEOPLE.forEach(p => { p.skillLv = SKILL_LV[p.id] || {}; });
  PROJECTS.forEach(p => { p.needs = NEEDS[p.id].map(n => ({ name: n[0], level: n[1] })); });
  BENCH.needs = [];
  const ROLE_COLORS = { 算法: '#a78bfa', 后端: '#60a5fa', 前端: '#fb923c', 数据: '#2dd4bf', 测试: '#f472b6', 运维: '#4ade80' };
  const LANES = STRATEGIES.reduce((list, s) => list.concat(PROJECTS.filter(p => p.strategy === s.id)), []).concat([BENCH]);

  const r1 = v => Math.round(v * 10) / 10;
  const fmt = v => (Math.round(v * 10) / 10).toString();
  const strategyOf = id => STRATEGIES.find(s => s.id === id);
  const laneOf = id => LANES.find(l => l.id === id) || BENCH;
  const colorOf = lane => lane.id === 'bench' ? '#94a3b8' : strategyOf(lane.strategy).color;
  const isAvailable = (p, m) => m >= p.from && m <= p.to;
  const isActive = (lane, m) => lane.id !== 'bench' && m >= lane.start && m <= lane.end;
  const fits = (p, lane) => lane.roles.indexOf(p.role) >= 0;
  const completedThrough = p => Math.min(AS_OF + 1, p.start + (p.end - p.start + 1) * p.progress / 100);
  const edgeX = v => (v - 1) * MONTH_W - HALF_SPAN;
  const monthX = m => edgeX(m + 0.5);

  function createState(month) {
    const assign = {};
    for (let m = 1; m <= 12; m++) { assign[m] = {}; PEOPLE.forEach(p => { assign[m][p.id] = p.home; }); }
    return { month: month || AS_OF, assign: assign, aiSeats: {}, scope: 'forward', history: [], selected: '', team: '' };
  }
  const teamOf = (s, id, m) => s.assign[m][id] || 'bench';
  const membersOf = (s, team, m) => PEOPLE.filter(p => teamOf(s, p.id, m) === team);
  function teamStats(s, team, m) {
    const lane = laneOf(team), list = membersOf(s, lane.id, m), active = isActive(lane, m);
    let fte = 0, ready = 0, away = 0, idle = 0;
    list.forEach(p => { if (!isAvailable(p, m)) away++; else if (!active) idle++; else { ready++; fte += fits(p, lane) ? 1 : 0.7; } });
    const demandRaw = active ? lane.demand[m - 1] : 0;
    // AI 席位折算：每个席位 0.5 FTE（契约 meta.formulas.sandboxUpgrade），只抵扣该队人力需求，不改人员排布。
    const ai = active ? Math.max(0, Math.min(4, Number((s.aiSeats || {})[lane.id]) || 0)) : 0;
    const demand = r1(Math.max(0, demandRaw - ai * 0.5)), gap = Math.max(0, r1(demand - fte));
    const status = lane.id === 'bench' ? 'bench' : !active ? (m < lane.start ? 'pending' : 'closed') : gap > 0.05 ? 'gap' : 'full';
    return { lane: lane, list: list, fte: r1(fte), demand: demand, demandRaw: demandRaw, ai: ai, aiFte: r1(ai * 0.5), gap: gap, ready: ready, away: away, idle: lane.id === 'bench' ? 0 : idle, active: active, status: status };
  }
  function summary(s, m) {
    const out = { demand: 0, fte: 0, gap: 0, idle: 0, away: 0, bench: 0, deployed: 0 };
    LANES.forEach(l => { const t = teamStats(s, l.id, m); out.demand += t.demand; out.fte += t.fte; out.gap += t.gap; out.idle += t.idle; out.away += t.away; if (l.id === 'bench') out.bench = t.list.length; else out.deployed += t.ready; });
    out.demand = r1(out.demand); out.fte = r1(out.fte); out.gap = r1(out.gap);
    return out;
  }
  function moveTo(s, personId, team, scope) {
    if (!PEOPLE.some(p => p.id === personId)) return false;
    const before = JSON.stringify(s.assign);
    writeRange(s, personId, laneOf(team).id, scope || s.scope);
    if (JSON.stringify(s.assign) === before) return false;
    s.history.push(before); if (s.history.length > 60) s.history.shift();
    return true;
  }
  function undo(s) { const prev = s.history.pop(); if (!prev) return false; s.assign = JSON.parse(prev); return true; }
  function slotsFor(s, lane, m) {
    const t = teamStats(s, lane.id, m), rank = p => (isAvailable(p, m) ? 0 : 2) + (fits(p, lane) ? 0 : 1);
    return { list: t.list.slice().sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1)), gaps: t.active ? Math.min(3, Math.ceil(t.gap - 0.05)) : 0, stats: t };
  }
  // 布局：依据画布宽度推导每世界单位像素，保证同行姓名、相邻行和泳道表头互不重叠。
  function computeLayout(s, width) {
    const ppu = width / (2 * HALF_W), sinE = Math.sin(E0), cosE = Math.cos(E0);
    const spacing = Math.max(1.7, 62 / ppu), rowGap = (38 + FIG_TOP * cosE * ppu) / (sinE * ppu);
    const perRow = Math.max(1, Math.floor((2 * HALF_SPAN - 1.8) / spacing) + 1), minDepth = Math.max(3, 82 / (sinE * ppu));
    const lanes = []; let z = 0;
    LANES.forEach((lane, i) => {
      if (i) z += lane.strategy === LANES[i - 1].strategy ? LANE_GAP : ZONE_GAP;
      let slots = 1;
      for (let m = 1; m <= 12; m++) { const f = slotsFor(s, lane, m); slots = Math.max(slots, f.list.length + f.gaps); }
      const rows = Math.ceil(slots / perRow), depth = Math.max(minDepth, rows * rowGap + 0.7);
      lanes.push({ lane: lane, top: z, depth: depth, bottom: z + depth, center: z + depth / 2 });
      z += depth;
    });
    const zc = z / 2;
    return { width: width, ppu: ppu, sinE: sinE, cosE: cosE, spacing: spacing, rowGap: rowGap, perRow: perRow, lanes: lanes, total: z, zc: zc,
      camTop: zc * sinE + TOP_PAD / ppu, camBottom: -((z - zc) * sinE + BOTTOM_PAD / ppu), height: Math.ceil(z * sinE * ppu + TOP_PAD + BOTTOM_PAD) };
  }
  function figureItems(s, layout, m) {
    const items = [];
    layout.lanes.forEach(L => {
      const f = slotsFor(s, L.lane, m), total = f.list.length + f.gaps; if (!total) return;
      const rows = Math.ceil(total / layout.perRow), offset = (L.depth - rows * layout.rowGap) / 2;
      for (let i = 0; i < total; i++) {
        const row = Math.floor(i / layout.perRow), count = Math.min(layout.perRow, total - row * layout.perRow), col = i % layout.perRow;
        const span = (count - 1) * layout.spacing, cx = Math.max(-HALF_SPAN + 0.9 + span / 2, Math.min(HALF_SPAN - 0.9 - span / 2, monthX(m)));
        const x = cx - span / 2 + col * layout.spacing, z = L.top + offset + row * layout.rowGap + layout.rowGap * 0.8;
        if (i < f.list.length) { const p = f.list[i]; const st = !isAvailable(p, m) ? 'away' : !isActive(L.lane, m) ? 'idle' : fits(p, L.lane) ? 'fit' : 'cross'; items.push({ kind: 'person', person: p, lane: L.lane, x: x, z: z, status: st, match: st === 'fit' || st === 'cross' ? match(p, L.lane.id) : null }); }
        else items.push({ kind: 'gap', lane: L.lane, x: x, z: z, gap: f.stats.gap });
      }
    });
    return items;
  }
  /* —— 技能匹配、编队健康、预警与智能补位 —— */
  const tierOf = v => v >= 85 ? 'great' : v >= 70 ? 'good' : v >= 55 ? 'warn' : 'risk';
  const TIER_NAME = { great: '优', good: '良', warn: '预警', risk: '错配', none: '—' };
  // 匹配分 = 40% 岗位契合（岗位在需求内 1.0，否则 0.3）+ 60% 技能达成（最强两项要求达成度按 7:3 加权）。
  function match(p, team) {
    const lane = typeof team === 'string' ? laneOf(team) : team;
    if (!lane.needs.length) return { score: null, tier: 'none', parts: [], role: false };
    const parts = lane.needs.map(n => { const have = p.skillLv[n.name] || 0; return { name: n.name, need: n.level, have: have, ratio: Math.min(1, have / n.level) }; });
    const r = parts.map(x => x.ratio).sort((a, b) => b - a), role = fits(p, lane);
    const score = Math.round(100 * (0.4 * (role ? 1 : 0.3) + 0.6 * (r[0] * 0.7 + (r[1] || 0) * 0.3)));
    return { score: score, tier: tierOf(score), parts: parts, role: role };
  }
  function coverage(s, team, m) {
    const lane = laneOf(team), members = membersOf(s, lane.id, m).filter(p => isAvailable(p, m));
    return lane.needs.map(n => {
      const holders = members.filter(p => (p.skillLv[n.name] || 0) >= n.level), best = members.reduce((a, p) => Math.max(a, p.skillLv[n.name] || 0), 0);
      return { name: n.name, need: n.level, best: best, holders: holders.map(p => p.name), state: best >= n.level ? (holders.length === 1 ? 'single' : 'ok') : best >= n.level - 1 ? 'weak' : 'missing' };
    });
  }
  function health(s, team, m) {
    const t = teamStats(s, team, m); if (!t.active) return null;
    const cov = coverage(s, team, m), c = cov.reduce((a, x) => a + Math.min(1, x.best / x.need), 0) / cov.length, staff = t.demand ? Math.min(1, t.fte / t.demand) : 1;
    return Math.round(100 * (0.55 * staff + 0.45 * c));
  }
  // 可调用人员：待命、所在项目未进行，或调出后原编队仍不缺人（超配）。
  function candidates(s, team, m, need) {
    const lane = laneOf(team);
    return PEOPLE.filter(p => isAvailable(p, m) && teamOf(s, p.id, m) !== lane.id).map(p => {
      const from = laneOf(teamOf(s, p.id, m)), ft = teamStats(s, from.id, m);
      const free = from.id === 'bench' || !ft.active ? 'free' : ft.fte - (fits(p, from) ? 1 : 0.7) >= ft.demand - 0.05 ? 'surplus' : 'busy';
      return { person: p, from: from, free: free, match: match(p, lane) };
    }).filter(c => c.free !== 'busy' && (!need || (c.person.skillLv[need.name] || 0) >= need.level)).sort((a, b) => b.match.score - a.match.score);
  }
  function alerts(s, m) {
    const out = [], push = (level, kind, team, text, detail, fix, person) => out.push({ id: kind + ':' + team + ':' + (person ? person.id : out.length), level: level, kind: kind, team: team, person: person ? person.id : '', text: text, detail: detail, fix: fix || null });
    PROJECTS.forEach(lane => {
      const t = teamStats(s, lane.id, m); if (!t.active) return;
      if (t.gap > 0) {
        const c = candidates(s, lane.id, m).find(x => x.match.score >= 55);
        push(t.gap >= 1 ? 'risk' : 'warn', 'gap', lane.id, lane.team + ' 人员缺口 ' + fmt(t.gap) + ' FTE', '需求 ' + fmt(t.demand) + ' / 供给 ' + fmt(t.fte) + (c ? '；建议调入 ' + c.person.name + '（匹配 ' + c.match.score + '，来自' + c.from.short + '）' : '；暂无可释放且匹配的人员，需招聘或调整排期'), c ? { person: c.person.id, team: lane.id } : null);
      }
      const cov = coverage(s, lane.id, m), singles = cov.filter(cv => cv.state === 'single');
      cov.forEach(cv => {
        if (cv.state === 'missing' || cv.state === 'weak') {
          const c = candidates(s, lane.id, m, { name: cv.name, level: cv.need })[0];
          push(cv.state === 'missing' ? 'risk' : 'warn', 'skill', lane.id, lane.team + ' 关键技能' + (cv.state === 'missing' ? '缺失' : '偏弱') + '：' + cv.name, '要求 L' + cv.need + '，编队最高 L' + cv.best + (c ? '；建议调入 ' + c.person.name + '（' + cv.name + ' L' + c.person.skillLv[cv.name] + '）' : '；暂无可释放的达标人员，建议招聘或培养'), c ? { person: c.person.id, team: lane.id } : null);
        }
      });
      if (singles.length) push('info', 'single', lane.id, lane.team + ' 单点依赖 ' + singles.length + ' 项', singles.map(cv => cv.name + '仅' + cv.holders[0]).join('、') + ' 达标，建议安排 AB 角与知识沉淀');
      if (t.fte - t.demand >= 1) push('info', 'surplus', lane.id, lane.team + ' 超配 ' + fmt(t.fte - t.demand) + ' FTE', '可释放人员支援缺口编队');
    });
    PEOPLE.forEach(p => {
      const lane = laneOf(teamOf(s, p.id, m));
      if (!isAvailable(p, m)) { if (lane.id !== 'bench') push('warn', 'away', lane.id, p.name + ' 本月不可用但仍占编', '在' + lane.team + '不计供给；可仅本月移至待命池', { person: p.id, team: 'bench', scope: 'month' }, p); return; }
      if (lane.id === 'bench' || !isActive(lane, m)) {
        const best = PROJECTS.filter(x => teamStats(s, x.id, m).gap > 0).map(x => ({ lane: x, mt: match(p, x) })).sort((a, b) => b.mt.score - a.mt.score)[0], ok = best && best.mt.score >= 55;
        push(lane.id === 'bench' ? 'info' : 'warn', 'idle', lane.id, p.name + (lane.id === 'bench' ? ' 空闲待命' : ' 空转（' + lane.short + (m < lane.start ? '未启动' : '已结项') + '）'), ok ? '建议支援 ' + best.lane.team + '（匹配 ' + best.mt.score + '）' : '暂无匹配的缺口编队，可安排预研、培训或技术债治理', ok ? { person: p.id, team: best.lane.id } : null, p);
        return;
      }
      const mt = match(p, lane);
      if (mt.tier === 'warn' || mt.tier === 'risk') {
        const weak = mt.parts.filter(x => x.have < x.need).map(x => x.name + ' L' + x.have + '/' + x.need).slice(0, 2).join('、');
        const better = PROJECTS.filter(x => x.id !== lane.id && isActive(x, m)).map(x => ({ lane: x, mt: match(p, x) })).sort((a, b) => b.mt.score - a.mt.score)[0], move = better && better.mt.score >= mt.score + 15;
        push(mt.tier, 'match', lane.id, p.name + ' 技能' + (mt.tier === 'risk' ? '错配' : '匹配偏低') + ' · ' + mt.score + ' 分', '在' + lane.team + (mt.role ? '' : '（岗位不在需求内）') + (weak ? '：' + weak : '') + (move ? '；更适合 ' + better.lane.team + '（' + better.mt.score + ' 分）' : ''), move ? { person: p.id, team: better.lane.id } : null, p);
      }
      if (p.to < 12 && p.to - m <= 2 && lane.end > p.to) push('warn', 'leave', lane.id, p.name + ' ' + p.to + ' 月后不可用', lane.team + ' 持续到 ' + lane.end + ' 月，需提前交接与补位');
    });
    const rank = { risk: 0, warn: 1, info: 2 };
    return out.sort((a, b) => rank[a.level] - rank[b.level]);
  }
  function yearTrend(s) {
    const out = [];
    for (let m = 1; m <= 12; m++) {
      const sm = summary(s, m), al = alerts(s, m), idle = PEOPLE.filter(p => isAvailable(p, m) && (teamOf(s, p.id, m) === 'bench' || !isActive(laneOf(teamOf(s, p.id, m)), m))).length;
      out.push({ month: m, gap: sm.gap, demand: sm.demand, fte: sm.fte, idle: idle, risk: al.filter(a => a.level === 'risk').length, warn: al.filter(a => a.level === 'warn').length });
    }
    return out;
  }
  function personYear(s, id) {
    const p = PEOPLE.find(x => x.id === id), out = [];
    for (let m = 1; m <= 12; m++) {
      const lane = laneOf(teamOf(s, id, m)), status = !isAvailable(p, m) ? 'away' : lane.id === 'bench' ? 'bench' : !isActive(lane, m) ? 'idle' : 'work';
      out.push({ month: m, team: lane.id, status: status, tier: status === 'work' ? match(p, lane.id).tier : 'none' });
    }
    return out;
  }
  function writeRange(s, personId, team, scope) { const to = scope === 'month' ? s.month : 12; for (let m = s.month; m <= to; m++) s.assign[m][personId] = team === 'bench' ? '' : team; }
  // 智能补位：优先把空闲、空转、超配人员中匹配分 ≥70 的人补到缺口最大的编队，可整体撤销。
  function autoFill(s, scope) {
    const m = s.month, before = JSON.stringify(s.assign), moves = [];
    for (let k = 0; k < 12; k++) {
      const needy = PROJECTS.map(l => ({ l: l, t: teamStats(s, l.id, m) })).filter(x => x.t.active && x.t.gap > 0).sort((a, b) => b.t.gap - a.t.gap);
      let hit = null; needy.some(x => { const c = candidates(s, x.l.id, m).find(c => c.match.score >= 70); if (c) hit = { c: c, team: x.l.id }; return !!c; });
      if (!hit) break;
      writeRange(s, hit.c.person.id, hit.team, scope || s.scope); moves.push({ person: hit.c.person.id, name: hit.c.person.name, from: hit.c.from.id, team: hit.team, score: hit.c.match.score });
    }
    if (moves.length) { s.history.push(before); if (s.history.length > 60) s.history.shift(); }
    return moves;
  }
  const MODEL = { YEAR, AS_OF, STRATEGIES, PROJECTS, PEOPLE, LANES, createState, teamStats, summary, moveTo, undo, completedThrough, computeLayout, figureItems, membersOf, teamOf, match, coverage, health, candidates, alerts, yearTrend, personYear, autoFill, tierOf };
  root.TalentArenaModel = MODEL;
  if (typeof module === 'object' && module.exports) module.exports = MODEL;
  if (!root.document) return;

  const el = (tag, cls, text) => { const n = root.document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const TIER_COLOR = { great: '#34d399', good: '#34d399', warn: '#fbbf24', risk: '#ef4444', none: '#64748b' };
  const statusText = { full: '满编', gap: '缺口', pending: '未启动', closed: '已结项', bench: '待命' };
  const statusName = { fit: '岗位匹配', cross: '跨岗支援 · 按 0.7 计', idle: '项目未进行 · 空转', away: '本月不可用' };

  /* —— 三维渲染（Three.js），失败时回落为同一投影的平面泳道 —— */
  function createRenderer3D(canvas) {
    const T = root.THREE; if (!T) return null;
    let renderer;
    try { renderer = new T.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true }); } catch (e) { return null; }
    if (!renderer.getContext()) return null;
    renderer.setPixelRatio(Math.min(2, root.devicePixelRatio || 1));
    const scene = new T.Scene(), camera = new T.OrthographicCamera(-10, 10, 10, -10, 0.5, 300), world = new T.Group();
    scene.add(world, new T.AmbientLight(0xffffff, 0.72));
    const sun = new T.DirectionalLight(0xffffff, 0.75); sun.position.set(-8, 20, 14); scene.add(sun);
    const geo = { box: new T.BoxGeometry(1, 1, 1), body: new T.CylinderGeometry(0.2, 0.3, 0.72, 14), head: new T.SphereGeometry(0.23, 16, 12), base: new T.CylinderGeometry(0.38, 0.38, 0.05, 24), ring: new T.TorusGeometry(0.5, 0.045, 8, 32), gem: new T.OctahedronGeometry(0.2), pole: new T.CylinderGeometry(0.035, 0.035, 1.5, 6) };
    const cache = {}, slabs = {}, figures = {}, owned = [];
    const mat = (color, opacity, opts) => { const key = color + '|' + opacity + '|' + JSON.stringify(opts || {}); if (!cache[key]) cache[key] = new T.MeshStandardMaterial(Object.assign({ color: color, transparent: opacity < 1, opacity: opacity, roughness: 0.6, metalness: 0.05 }, opts || {})); return cache[key]; };
    const box = (w, h, d, x, y, z, m) => { const mesh = new T.Mesh(geo.box, m); mesh.scale.set(w, h, d); mesh.position.set(x, y, z); world.add(mesh); return mesh; };
    function outline(x0, x1, z0, z1, color, dashed) {
      const g = new T.BufferGeometry().setFromPoints([[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]].map(p => new T.Vector3(p[0], 0.1, p[1])));
      const m = dashed ? new T.LineDashedMaterial({ color: color, dashSize: 0.32, gapSize: 0.22, transparent: true, opacity: 0.9 }) : new T.LineBasicMaterial({ color: color });
      const line = new T.Line(g, m); if (dashed) line.computeLineDistances(); world.add(line); owned.push(g, m); return line;
    }
    function figure(item, selected) {
      const g = new T.Group(), faded = item.status === 'away' ? 0.28 : item.status === 'idle' ? 0.55 : 1;
      if (item.kind === 'gap') {
        const ghost = new T.Mesh(geo.body, new T.MeshBasicMaterial({ color: 0xf87171, wireframe: true, transparent: true, opacity: 0.55 })); ghost.position.y = 0.42; g.add(ghost); owned.push(ghost.material);
        const ring = new T.Mesh(geo.base, mat('#ef4444', 0.55)); g.add(ring);
      } else {
        const ringColor = item.match ? TIER_COLOR[item.match.tier] : { idle: '#64748b', away: '#475569' }[item.status];
        g.add(new T.Mesh(geo.base, mat(ringColor, 0.95)));
        const body = new T.Mesh(geo.body, mat(ROLE_COLORS[item.person.role] || '#94a3b8', faded)); body.position.y = 0.42; g.add(body);
        const head = new T.Mesh(geo.head, mat('#f8fafc', faded)); head.position.y = 1.02; g.add(head);
        if (selected) { const halo = new T.Mesh(geo.ring, mat('#ffffff', 1, { emissive: '#ffffff', emissiveIntensity: 0.6 })); halo.rotation.x = Math.PI / 2; halo.position.y = 0.04; g.add(halo); }
        figures[item.person.id] = g;
      }
      g.scale.setScalar(1.32); g.position.set(item.x, 0, item.z); world.add(g);
    }
    return {
      mode: '3d',
      build(state, layout, items) {
        world.clear(); owned.splice(0).forEach(o => o.dispose()); Object.keys(slabs).forEach(k => delete slabs[k]); Object.keys(figures).forEach(k => delete figures[k]);
        const zones = {};
        layout.lanes.forEach(L => { const k = L.lane.strategy; zones[k] = zones[k] || { top: L.top, bottom: L.bottom }; zones[k].bottom = L.bottom; });
        Object.keys(zones).forEach(k => { const zn = zones[k], c = k === 'bench' ? '#64748b' : strategyOf(k).color; box(2 * HALF_SPAN + 1.1, 0.06, zn.bottom - zn.top + 0.5, 0, -0.2, (zn.top + zn.bottom) / 2, mat(c, 0.22)); });
        layout.lanes.forEach(L => {
          const lane = L.lane, color = colorOf(lane), inner = L.depth - 0.5;
          slabs[lane.id] = box(2 * HALF_SPAN, 0.3, L.depth - 0.1, 0, -0.17, L.center, new T.MeshStandardMaterial({ color: '#16253c', roughness: 0.9 })); owned.push(slabs[lane.id].material);
          box(HALF_SPAN, 0.02, L.depth - 0.1, -HALF_SPAN / 2, -0.02, L.center, mat('#ffffff', 0.045));
          if (lane.id !== 'bench') {
            const x0 = edgeX(lane.start), x1 = edgeX(lane.end + 1), xd = edgeX(completedThrough(lane)), z0 = L.center - inner / 2, z1 = L.center + inner / 2;
            if (xd > x0) { box(xd - x0, 0.26, inner, (x0 + xd) / 2, 0.11, L.center, mat(color, 0.72)); outline(x0, xd, z0, z1, color, false); }
            box(x1 - xd, 0.04, inner, (xd + x1) / 2, 0, L.center, mat(color, 0.13)); outline(xd, x1, z0, z1, color, true);
            lane.milestones.forEach(a => { const done = a[0] < completedThrough(lane) && a[0] <= AS_OF; const gem = new T.Mesh(geo.gem, done ? mat(color, 1, { emissive: color, emissiveIntensity: 0.3 }) : new T.MeshBasicMaterial({ color: color, wireframe: true })); if (!done) owned.push(gem.material); gem.position.set(monthX(a[0]), 0.5, z0 + 0.22); world.add(gem); });
          }
          const pole = new T.Mesh(geo.pole, mat('#cbd5e1', 1)); pole.position.set(-HALF_SPAN + 0.3, 0.75, L.top + 0.45); world.add(pole);
          box(0.72, 0.42, 0.04, -HALF_SPAN + 0.68, 1.27, L.top + 0.45, mat(color, 1, { emissive: color, emissiveIntensity: 0.25 }));
          const lv = state.laneLevel && state.laneLevel[lane.id];
          if (lv) { const c = lv === 'risk' ? '#ef4444' : '#f59e0b', bc = new T.Mesh(geo.gem, mat(c, 1, { emissive: c, emissiveIntensity: 0.8 })); bc.scale.set(1.3, 1.9, 1.3); bc.position.set(-HALF_SPAN + 0.3, 1.85, L.top + 0.45); world.add(bc); }
        });
        const lineMat = c => { const m = new T.LineBasicMaterial({ color: c, transparent: true, opacity: 0.35 }); owned.push(m); return m; };
        for (let e = 1; e <= 13; e++) { const g = new T.BufferGeometry().setFromPoints([new T.Vector3(edgeX(e), 0.06, -0.3), new T.Vector3(edgeX(e), 0.06, layout.total + 0.3)]); owned.push(g); world.add(new T.Line(g, lineMat(e <= AS_OF + 1 ? '#9fb7d6' : '#4b5f7a'))); }
        box(0.09, 0.55, layout.total + 0.6, edgeX(AS_OF + 1), 0.27, layout.zc, mat('#f5b94a', 0.75, { emissive: '#f5b94a', emissiveIntensity: 0.5 }));
        box(MONTH_W - 0.08, 0.03, layout.total + 0.6, monthX(state.month), 0.07, layout.zc, mat('#67e8f9', 0.13, { emissive: '#67e8f9', emissiveIntensity: 0.4 }));
        items.forEach(item => figure(item, item.person && item.person.id === state.selected));
      },
      draw(layout, view) {
        const R = 80, target = new T.Vector3(0, 0, layout.zc);
        camera.left = -HALF_W; camera.right = HALF_W; camera.top = layout.camTop; camera.bottom = layout.camBottom;
        camera.position.set(Math.sin(view.theta) * Math.cos(view.elev) * R, Math.sin(view.elev) * R, layout.zc + Math.cos(view.theta) * Math.cos(view.elev) * R);
        camera.up.set(0, 1, 0); camera.lookAt(target); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
        renderer.setSize(layout.width, layout.height, false); renderer.render(scene, camera);
      },
      project(x, y, z, layout) { const v = new T.Vector3(x, y, z).project(camera); return { x: (v.x + 1) / 2 * layout.width, y: (1 - v.y) / 2 * layout.height }; },
      ground(px, py, layout) {
        const ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2(px / layout.width * 2 - 1, 1 - py / layout.height * 2), camera);
        const hit = new T.Vector3(); return ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), 0), hit) ? { x: hit.x, z: hit.z } : null;
      },
      moveFigure(id, x, z) { const g = figures[id]; if (g) g.position.set(x, 0.45, z); },
      highlight(team) { Object.keys(slabs).forEach(k => slabs[k].material.color.set(k === team ? '#2b4f7e' : '#16253c')); }
    };
  }
  function createRenderer2D(canvas) {
    const ctx = canvas.getContext('2d'); let data = null, hl = '', drag = null;
    const project = (x, y, z, layout) => ({ x: (x + HALF_W) * layout.ppu, y: TOP_PAD + z * layout.sinE * layout.ppu - y * layout.cosE * layout.ppu });
    function rect(x0, x1, z0, z1, layout, fill, stroke, dash) { const a = project(x0, 0, z0, layout), b = project(x1, 0, z1, layout); ctx.fillStyle = fill; ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); if (stroke) { ctx.setLineDash(dash ? [6, 4] : []); ctx.strokeStyle = stroke; ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); ctx.setLineDash([]); } }
    return {
      mode: '2d',
      build(state, layout, items) { data = { state: state, items: items }; },
      draw(layout) {
        const dpr = Math.min(2, root.devicePixelRatio || 1); canvas.width = layout.width * dpr; canvas.height = layout.height * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, layout.width, layout.height);
        layout.lanes.forEach(L => {
          const lane = L.lane, c = colorOf(lane), inner = L.depth - 0.5;
          rect(-HALF_SPAN, HALF_SPAN, L.top, L.bottom, layout, lane.id === hl ? '#2b4f7e' : '#16253c');
          if (lane.id !== 'bench') { const xd = edgeX(completedThrough(lane)); rect(edgeX(lane.start), xd, L.center - inner / 2, L.center + inner / 2, layout, c + '99', c); rect(xd, edgeX(lane.end + 1), L.center - inner / 2, L.center + inner / 2, layout, c + '22', c, true); }
        });
        for (let e = 1; e <= 13; e++) { const a = project(edgeX(e), 0, 0, layout), b = project(edgeX(e), 0, layout.total, layout); ctx.strokeStyle = 'rgba(159,183,214,.25)'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
        rect(edgeX(data.state.month), edgeX(data.state.month + 1), -0.2, layout.total + 0.2, layout, 'rgba(103,232,249,.12)');
        rect(edgeX(AS_OF + 1) - 0.05, edgeX(AS_OF + 1) + 0.05, -0.2, layout.total + 0.2, layout, '#f5b94a');
        data.items.forEach(item => {
          const it = drag && item.person && item.person.id === drag.id ? Object.assign({}, item, drag) : item, foot = project(it.x, 0, it.z, layout), head = project(it.x, 1.02, it.z, layout);
          ctx.globalAlpha = it.status === 'away' ? 0.3 : 1;
          ctx.fillStyle = it.kind === 'gap' ? 'rgba(239,68,68,.45)' : it.match ? TIER_COLOR[it.match.tier] : ({ idle: '#64748b', away: '#475569' })[it.status]; ctx.beginPath(); ctx.ellipse(foot.x, foot.y, 10, 5, 0, 0, Math.PI * 2); ctx.fill();
          if (it.kind === 'gap') { ctx.setLineDash([3, 3]); ctx.strokeStyle = '#f87171'; ctx.strokeRect(foot.x - 5, head.y, 10, foot.y - head.y); ctx.setLineDash([]); }
          else { ctx.fillStyle = ROLE_COLORS[it.person.role]; ctx.fillRect(foot.x - 5, head.y + 4, 10, foot.y - head.y - 4); ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(head.x, head.y, 5.5, 0, Math.PI * 2); ctx.fill(); }
          ctx.globalAlpha = 1;
        });
      },
      project: project,
      ground(px, py, layout) { return { x: px / layout.ppu - HALF_W, z: (py - TOP_PAD) / (layout.sinE * layout.ppu) }; },
      moveFigure(id, x, z) { drag = { id: id, x: x, z: z }; },
      highlight(team) { hl = team || ''; }
    };
  }

  function initTalentArena() {
    const $ = id => root.document.getElementById(id);
    const canvas = $('taCanvas'); if (!canvas) return null;
    if (root.talentArena && root.talentArena.dispose) root.talentArena.dispose();
    const wrap = $('taCanvasWrap'), heads = $('taHeads'), overlay = $('taOverlay'), tip = $('taTip'), board = $('taBoard'), rosterBox = $('taRoster');
    let state = createState(AS_OF), alertList = [], alertFilter = 'all', alertsOpen = false, poolFilter = 'all', layout = null, items = [], view = { theta: 0, elev: E0 }, drag = null, dragId = '', playTimer = 0, frame = 0, disposed = false;
    const renderer = createRenderer3D(canvas) || createRenderer2D(canvas);
    const status = $('taStatus'), announce = text => { if (status) status.textContent = text; };
    if (renderer.mode === '2d') announce('当前浏览器未启用 WebGL，已切换为平面泳道视图；拖拽、编队与名单功能不受影响。');

    const axis = el('div', 'ta-axis'), names = el('div', 'ta-names'); overlay.append(axis, names);
    const months = []; for (let m = 1; m <= 12; m++) { const n = el('span', 'ta-axis-month', m + '月'); months.push(n); axis.append(n); }
    const obs = el('span', 'ta-axis-obs', '观测点 · 6月底'); axis.append(obs);

    const lane0 = t => t.lane;
    function teamMeta(t) {
      if (t.status === 'bench') return t.list.length ? t.list.length + ' 人待命 · 可调入' : '暂无待命人员';
      if (t.status === 'pending') return lane0(t).start + '月启动 · 预备 ' + t.list.length + ' 人';
      if (t.status === 'closed') return t.idle ? t.idle + ' 人空转 · 建议调出' : '无人员占用';
      return t.ready + '人 · ' + fmt(t.fte) + '/' + fmt(t.demand) + ' FTE' + (t.gap > 0 ? ' · 缺' + fmt(t.gap) : '');
    }
    function apply(personId, team, scope) {
      const person = PEOPLE.find(p => p.id === personId), lane = laneOf(team), from = state.month, to = (scope || state.scope) === 'month' ? from : 12;
      if (!person) return;
      if (!moveTo(state, personId, lane.id, scope)) { announce(person.name + ' 已在' + lane.team + '，无需调整。'); return; }
      state.selected = '';
      announce(person.name + (lane.id === 'bench' ? ' 已移入机动待命池' : ' 已调入「' + lane.team + '」') + '（' + (from === to ? from + ' 月' : from + '–12 月') + '）' + '。' + (lane.id !== 'bench' ? '技能匹配 ' + match(person, lane).score + ' 分（' + TIER_NAME[match(person, lane).tier] + '）' + (!fits(person, lane) ? '；岗位不在该项目需求内，按跨岗支援 0.7 计。' : '。') : ''));
      refresh();
    }
    function select(personId) { state.selected = state.selected === personId ? '' : personId; const p = PEOPLE.find(x => x.id === state.selected); announce(p ? '已选中 ' + p.name + '：点击目标泳道或编队名称完成调动，Esc 取消。' : '已取消选择。'); refresh(); }
    function teamClick(team) { if (state.selected) apply(state.selected, team); openTeam(team); }
    function openTeam(team) { state.team = team ? laneOf(team).id : ''; renderRoster(); if (state.team) { const h = rosterBox.querySelector('h4'); if (h) h.focus({ preventScroll: true }); } }

    function renderMap() {
      const map = $('taMap'); if (!map) return; map.textContent = '';
      STRATEGIES.forEach(st => {
        const projects = PROJECTS.filter(p => p.strategy === st.id), stats = projects.map(p => teamStats(state, p.id, state.month));
        const ready = stats.reduce((a, t) => a + t.ready, 0), demand = stats.reduce((a, t) => a + t.demand, 0), gap = stats.reduce((a, t) => a + t.gap, 0);
        const zone = el('article', 'ta-zone'); zone.style.setProperty('--c', st.color);
        const head = el('header'); head.append(el('b', '', st.name), el('span', 'ta-zone-meta', ready + ' 人在岗 · 需求 ' + fmt(demand) + ' FTE' + (gap > 0 ? ' · 缺口 ' + fmt(gap) : ' · 已满足')));
        zone.append(head, el('p', 'ta-zone-goal', st.goal));
        projects.forEach((p, i) => {
          const t = stats[i], row = el('button', 'ta-zone-row is-' + t.status); row.type = 'button'; row.dataset.team = p.id;
          const bar = el('span', 'ta-progress'), fill = el('i'); fill.style.width = p.progress + '%'; bar.append(fill);
          row.append(el('span', 'ta-zone-name', p.short), el('span', 'ta-zone-team', '⚑ ' + p.team), bar, el('span', 'ta-zone-pct', '完成 ' + p.progress + '%'), el('span', 'ta-zone-count', statusText[t.status] + (t.status === 'gap' ? ' ' + fmt(t.gap) : '') + ' · ' + t.list.length + ' 人'));
          row.addEventListener('click', () => teamClick(p.id)); zone.append(row);
        });
        map.append(zone);
      });
    }
    function renderStats() {
      const box = $('taStats'); if (!box) return; const s = summary(state, state.month); box.textContent = '';
      const hs = PROJECTS.map(p => health(state, p.id, state.month)).filter(v => v !== null), avg = hs.length ? Math.round(hs.reduce((a, v) => a + v, 0) / hs.length) : null;
      const free = PEOPLE.filter(p => isAvailable(p, state.month) && (teamOf(state, p.id, state.month) === 'bench' || !isActive(laneOf(teamOf(state, p.id, state.month)), state.month))).length;
      const risk = alertList.filter(a => a.level === 'risk').length, warn = alertList.filter(a => a.level === 'warn').length, skillWarn = alertList.filter(a => (a.kind === 'skill' || a.kind === 'match') && a.level !== 'info').length;
      [['在岗实名', s.deployed + ' 人', '', '本月可用并在进行中项目的人员'], ['需求 / 供给', s.demand + ' / ' + s.fte + ' FTE', '', '有效供给：岗位匹配 1.0、跨岗 0.7'], ['人员缺口', s.gap + ' FTE', s.gap > 0 ? 'is-risk' : 'is-good', '各编队缺口之和'],
        ['空闲 / 空转', free + ' 人', free ? 'is-warn' : 'is-good', '待命或所在项目未进行的可用人员', 'idle'], ['技能预警', skillWarn + ' 条', skillWarn ? 'is-risk' : 'is-good', '关键技能缺失 / 偏弱 / 人员错配', 'skill'],
        ['预警总数', risk + ' 高 · ' + warn + ' 中', risk ? 'is-risk' : warn ? 'is-warn' : 'is-good', '点击查看预警中心', 'all'], ['编队健康度', avg === null ? '—' : avg + ' 分', avg === null ? '' : avg >= 85 ? 'is-good' : avg >= 70 ? 'is-warn' : 'is-risk', '55% 人员满足度 + 45% 技能覆盖度'], ['机动待命', s.bench + ' 人', '', '未分配到项目的人员']]
        .forEach(x => { const n = el(x[4] ? 'button' : 'div', 'ta-stat ' + (x[2] || '')); if (x[4]) { n.type = 'button'; n.addEventListener('click', () => { alertFilter = x[4]; renderAlerts(); const a = $('taAlerts'); if (a) a.closest('section').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }); } n.title = x[3]; n.append(el('span', '', x[0]), el('b', '', x[1])); box.append(n); });
      $('taMonthLabel').textContent = YEAR + ' 年 ' + state.month + ' 月' + (state.month <= AS_OF ? ' · 已发生' : ' · 计划');
      $('taMonth').value = String(state.month);
      $('taUndo').disabled = !state.history.length;
      root.document.querySelectorAll('#taScope button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scope === state.scope)));
    }
    function renderPool() {
      const list = $('taPeople'); if (!list) return; const q = ($('taSearch').value || '').trim().toLowerCase(); list.textContent = '';
      const flagged = {}; alertList.forEach(a => { if (a.person && a.level !== 'info') flagged[a.person] = a.level === 'risk' || flagged[a.person] === 'risk' ? 'risk' : 'warn'; });
      const freeOf = p => isAvailable(p, state.month) && (teamOf(state, p.id, state.month) === 'bench' || !isActive(laneOf(teamOf(state, p.id, state.month)), state.month));
      const shown = PEOPLE.filter(p => (!q || (p.name + p.role + p.level + p.skills + Object.keys(p.skillLv).join('') + laneOf(teamOf(state, p.id, state.month)).team).toLowerCase().indexOf(q) >= 0) && (poolFilter === 'all' || (poolFilter === 'idle' ? freeOf(p) : !!flagged[p.id])));
      const chips = $('taPoolFilter');
      if (chips) { chips.textContent = ''; [['all', '全部', PEOPLE.length], ['idle', '空闲', PEOPLE.filter(freeOf).length], ['alert', '有预警', Object.keys(flagged).length]].forEach(c => { const b = el('button', 'ta-chip', c[1] + ' ' + c[2]); b.type = 'button'; b.dataset.filter = c[0]; b.setAttribute('aria-pressed', String(poolFilter === c[0])); b.addEventListener('click', () => { poolFilter = c[0]; renderPool(); }); chips.append(b); }); }
      $('taPoolCount').textContent = shown.length + ' / ' + PEOPLE.length + ' 人';
      shown.forEach(p => {
        const lane = laneOf(teamOf(state, p.id, state.month)), ok = isAvailable(p, state.month), card = el('div', 'ta-person' + (state.selected === p.id ? ' is-selected' : '') + (ok ? '' : ' is-away'));
        card.dataset.personId = p.id; card.draggable = true; card.tabIndex = 0; card.setAttribute('role', 'button'); card.setAttribute('aria-pressed', String(state.selected === p.id));
        card.setAttribute('aria-label', p.name + '，' + p.role + ' ' + p.level + '，当前' + lane.team + '。回车选中后点击目标编队调动');
        card.style.setProperty('--r', ROLE_COLORS[p.role]); card.style.setProperty('--c', colorOf(lane));
        const top = el('span', 'ta-person-top'); top.append(el('i', 'ta-dot'), el('b', '', p.name), el('span', 'ta-person-role', p.role + ' · ' + p.level));
        const mt = lane.id !== 'bench' && ok && isActive(lane, state.month) ? match(p, lane) : null;
        const badge = el('span', 'ta-fit ' + (mt ? 'is-' + mt.tier : !ok ? 'is-away' : 'is-free'), mt ? '匹配 ' + mt.score : !ok ? '不可用' : lane.id === 'bench' ? '空闲' : '空转');
        if (flagged[p.id]) card.classList.add('is-flag-' + flagged[p.id]);
        const mid = el('span', 'ta-person-mid'); mid.append(el('em', 'ta-person-team', lane.team), badge);
        const top3 = Object.keys(p.skillLv).sort((a, b) => p.skillLv[b] - p.skillLv[a]).slice(0, 3).map(k => k + ' L' + p.skillLv[k]).join(' · ');
        card.append(top, mid, el('small', '', ok ? top3 : '本月不可用 · ' + top3));
        card.addEventListener('dragstart', e => { dragId = p.id; e.dataTransfer.setData('text/plain', p.id); e.dataTransfer.effectAllowed = 'move'; card.classList.add('is-dragging'); });
        card.addEventListener('dragend', () => { dragId = ''; card.classList.remove('is-dragging'); highlight(''); });
        card.addEventListener('click', () => select(p.id));
        card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(p.id); } });
        list.append(card);
      });
    }
    function renderHeads() {
      heads.textContent = '';
      const groups = STRATEGIES.concat([{ id: 'bench', name: '机动', color: '#94a3b8' }]);
      groups.forEach(st => { const band = el('div', 'ta-band', st.name); band.dataset.strategy = st.id; band.style.setProperty('--c', st.color); heads.append(band); });
      layout.lanes.forEach(L => {
        const t = teamStats(state, L.lane.id, state.month), head = el('div', 'ta-head is-' + t.status + (state.team === L.lane.id ? ' is-open' : ''));
        head.dataset.team = L.lane.id; head.style.setProperty('--c', colorOf(L.lane));
        const btn = el('button', 'ta-team', '⚑ ' + L.lane.team); btn.type = 'button'; btn.setAttribute('aria-label', L.lane.team + '：查看编队名单' + (state.selected ? '并调入已选人员' : ''));
        btn.addEventListener('click', () => teamClick(L.lane.id));
        const hv = L.lane.id === 'bench' ? null : health(state, L.lane.id, state.month); if (hv !== null) head.title = L.lane.team + ' · 编队健康度 ' + hv + ' 分';
        head.append(el('span', 'ta-head-project', L.lane.id === 'bench' ? '未分配项目' : L.lane.short + ' · ' + statusText[t.status]), btn, el('span', 'ta-head-meta', teamMeta(t)));
        const mine = alertList.filter(a => a.team === L.lane.id && a.level !== 'info');
        if (mine.length) { const lv = mine.some(a => a.level === 'risk') ? 'risk' : 'warn', b = el('span', 'ta-head-alert is-' + lv, '⚠' + mine.length); b.title = mine.map(a => a.text).join('\n'); head.append(b); head.classList.add('has-alert'); }
        dropZone(head, () => L.lane.id); heads.append(head);
      });
    }
    function renderNames() {
      names.textContent = '';
      items.forEach(item => { if (item.kind !== 'person') return; const n = el('span', 'ta-name is-' + item.status + (item.match ? ' is-t-' + item.match.tier : '') + (state.selected === item.person.id ? ' is-selected' : ''), item.person.name); n.dataset.personId = item.person.id; n.style.setProperty('--r', ROLE_COLORS[item.person.role]); item.node = n; names.append(n); });
    }
    function renderRoster() {
      rosterBox.textContent = ''; rosterBox.hidden = !state.team; if (!state.team) return;
      const lane = laneOf(state.team), t = teamStats(state, lane.id, state.month), st = strategyOf(lane.strategy);
      rosterBox.style.setProperty('--c', colorOf(lane));
      const head = el('header'), title = el('h4', '', '⚑ ' + lane.team); title.id = 'taRosterTitle'; title.tabIndex = -1;
      const close = el('button', 'ta-roster-close', '×'); close.type = 'button'; close.setAttribute('aria-label', '关闭编队名单'); close.addEventListener('click', () => openTeam(''));
      head.append(el('span', 'ta-overline', '编队名单 · ' + YEAR + ' 年 ' + state.month + ' 月'), title, el('p', '', lane.id === 'bench' ? '尚未分配到项目的机动人员' : lane.name + ' · ' + st.name + ' · 负责人 ' + lane.owner), close);
      rosterBox.append(head);
      if (lane.id !== 'bench') {
        const grid = el('div', 'ta-roster-stats');
        [['需求', fmt(t.demand) + ' FTE'], ['供给', fmt(t.fte) + ' FTE'], ['缺口', t.gap > 0 ? fmt(t.gap) + ' FTE' : '无'], ['状态', statusText[t.status]]].forEach(x => { const n = el('div'); n.append(el('span', '', x[0]), el('b', '', x[1])); grid.append(n); });
        rosterBox.append(grid, el('p', 'ta-roster-roles', '需求岗位：' + lane.roles.join(' / ') + ' · 完成度 ' + lane.progress + '% · ' + lane.start + '–' + lane.end + ' 月' + (t.active ? ' · 健康度 ' + health(state, lane.id, state.month) : '')));
        const cov = el('div', 'ta-coverage'); cov.append(el('span', 'ta-overline', '关键技能覆盖（条长 = 编队最高等级，刻度 = 要求）'));
        coverage(state, lane.id, state.month).forEach(cv => { const row = el('div', 'ta-cov is-' + cv.state), bar = el('span', 'ta-cov-bar'), fill = el('i'); fill.style.width = Math.min(100, cv.best / 5 * 100) + '%'; const need = el('b'); need.style.left = cv.need / 5 * 100 + '%'; bar.append(fill, need); row.append(el('span', 'ta-cov-name', cv.name), bar, el('span', 'ta-cov-val', 'L' + cv.best + '/L' + cv.need + ' · ' + { ok: '达标', single: '单点', weak: '偏弱', missing: '缺失' }[cv.state])); row.title = cv.holders.length ? '达标：' + cv.holders.join('、') : '无人达标'; cov.append(row); });
        rosterBox.append(cov);
      }
      const ul = el('ul', 'ta-roster-list');
      if (!t.list.length) ul.append(el('li', 'ta-roster-empty', '暂无成员。把左侧人员卡或 3D 小人拖进这条泳道。'));
      t.list.forEach(p => {
        const s = !isAvailable(p, state.month) ? 'away' : !t.active ? 'idle' : fits(p, lane) ? 'fit' : 'cross', li = el('li', 'is-' + s); li.style.setProperty('--r', ROLE_COLORS[p.role]);
        const info = el('div'); info.append(el('b', '', p.name), el('span', '', p.role + ' · ' + p.level + ' · ' + p.skills));
        const mt = lane.id === 'bench' ? null : match(p, lane);
        if (mt) { const sk = el('span', 'ta-skill-chips'); mt.parts.forEach(x => { if (x.have) sk.append(el('i', x.have >= x.need ? 'is-ok' : 'is-low', x.name + ' L' + x.have)); }); if (!sk.childNodes.length) sk.append(el('i', 'is-low', '无相关技能')); info.append(sk); }
        li.append(el('i', 'ta-dot'), info, el('em', mt && (s === 'fit' || s === 'cross') ? 'is-' + mt.tier : '', lane.id === 'bench' ? '待命' : statusName[s] + (mt && (s === 'fit' || s === 'cross') ? ' · ' + mt.score : '')));
        if (lane.id !== 'bench') { const out = el('button', 'ta-mini', '移至待命'); out.type = 'button'; out.setAttribute('aria-label', '将' + p.name + '移至机动待命池'); out.addEventListener('click', () => apply(p.id, 'bench')); li.append(out); }
        ul.append(li);
      });
      rosterBox.append(ul);
      const others = PEOPLE.filter(p => teamOf(state, p.id, state.month) !== lane.id);
      if (others.length) {
        const add = el('div', 'ta-roster-add'), sel = el('select'); sel.setAttribute('aria-label', '选择调入' + lane.team + '的人员');
        others.map(p => ({ p: p, mt: lane.id === 'bench' ? null : match(p, lane) })).sort((a, b) => (b.mt ? b.mt.score : 0) - (a.mt ? a.mt.score : 0)).forEach(x => { const p = x.p, o = el('option', '', p.name + ' · ' + p.role + (x.mt ? ' · 匹配 ' + x.mt.score : '') + '（' + laneOf(teamOf(state, p.id, state.month)).short + '）'); o.value = p.id; sel.append(o); });
        const go = el('button', 'ta-mini is-primary', '调入编队'); go.type = 'button'; go.addEventListener('click', () => apply(sel.value, lane.id));
        add.append(sel, go); rosterBox.append(add);
      }
      rosterBox.append(el('p', 'ta-roster-tip', '调动按顶部「' + (state.scope === 'month' ? '仅调整本月' : '本月起生效') + '」执行，可撤销。'));
    }
    function locate(team) { openTeam(team); const st = root.document.querySelector('.ta-stage'); if (st) st.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    function renderAlerts() {
      const list = $('taAlerts'); if (!list) return; list.textContent = '';
      const groups = { all: () => true, risk: a => a.level === 'risk', skill: a => a.kind === 'skill' || a.kind === 'match' || a.kind === 'single', idle: a => a.kind === 'idle' || a.kind === 'away' || a.kind === 'surplus' || a.kind === 'leave', gap: a => a.kind === 'gap' };
      const tabs = $('taAlertTabs');
      if (tabs) { tabs.textContent = ''; [['all', '全部'], ['risk', '高风险'], ['gap', '人员缺口'], ['skill', '技能匹配'], ['idle', '空闲 / 交接']].forEach(t => { const b = el('button', 'ta-chip', t[1] + ' ' + alertList.filter(groups[t[0]]).length); b.type = 'button'; b.dataset.filter = t[0]; b.setAttribute('aria-pressed', String(alertFilter === t[0])); b.addEventListener('click', () => { alertFilter = t[0]; alertsOpen = false; renderAlerts(); }); tabs.append(b); }); }
      const sum = $('taAlertSummary'); if (sum) sum.textContent = YEAR + ' 年 ' + state.month + ' 月 · ' + alertList.filter(a => a.level === 'risk').length + ' 高 / ' + alertList.filter(a => a.level === 'warn').length + ' 中 / ' + alertList.filter(a => a.level === 'info').length + ' 提示';
      const shown = alertList.filter(groups[alertFilter] || groups.all), limit = alertsOpen ? shown.length : 7;
      if (!shown.length) list.append(el('li', 'ta-alert-empty', '该类别暂无预警。'));
      shown.slice(0, limit).forEach(a => {
        const li = el('li', 'ta-alert is-' + a.level); li.dataset.kind = a.kind;
        const body = el('div'); body.append(el('b', '', a.text), el('span', '', a.detail));
        const acts = el('div', 'ta-alert-acts');
        if (a.fix) { const fx = el('button', 'ta-mini is-primary', a.fix.team === 'bench' ? '移至待命' : '一键调入'); fx.type = 'button'; fx.setAttribute('aria-label', '处理预警：' + a.text); fx.addEventListener('click', () => apply(a.fix.person, a.fix.team, a.fix.scope)); acts.append(fx); }
        if (a.team && a.team !== 'bench') { const go = el('button', 'ta-mini', '查看编队'); go.type = 'button'; go.addEventListener('click', () => locate(a.team)); acts.append(go); }
        li.append(el('i', 'ta-alert-icon', a.level === 'risk' ? '!' : a.level === 'warn' ? '△' : 'i'), body, acts); list.append(li);
      });
      if (shown.length > 7) { const more = el('li', 'ta-alert-more'), b = el('button', 'ta-mini', alertsOpen ? '收起' : '展开全部 ' + shown.length + ' 条'); b.type = 'button'; b.addEventListener('click', () => { alertsOpen = !alertsOpen; renderAlerts(); }); more.append(b); list.append(more); }
    }
    function renderMatrix() {
      const table = $('taMatrix'); if (!table) return; table.textContent = '';
      const thead = el('thead'), hr = el('tr'); hr.append(el('th', '', '人员'));
      PROJECTS.forEach(p => { const th = el('th', isActive(p, state.month) ? '' : 'is-off'); th.style.setProperty('--c', strategyOf(p.strategy).color); th.append(el('span', '', p.short), el('small', '', isActive(p, state.month) ? p.needs.map(n => n.name).slice(0, 2).join('/') : (state.month < p.start ? '未启动' : '已结项'))); hr.append(th); });
      thead.append(hr); const tb = el('tbody');
      PEOPLE.forEach(p => {
        const tr = el('tr'), cur = teamOf(state, p.id, state.month), th = el('th'); th.style.setProperty('--r', ROLE_COLORS[p.role]); th.append(el('i', 'ta-dot'), el('b', '', p.name), el('small', '', p.role)); tr.append(th);
        PROJECTS.forEach(l => {
          const mt = match(p, l), td = el('td'), b = el('button', 'ta-cell is-' + mt.tier + (cur === l.id ? ' is-current' : '') + (isActive(l, state.month) ? '' : ' is-off'), String(mt.score)); b.type = 'button';
          b.dataset.personId = p.id; b.dataset.team = l.id;
          b.title = p.name + ' → ' + l.team + '：' + mt.score + ' 分（' + TIER_NAME[mt.tier] + '）\n' + mt.parts.map(x => x.name + ' L' + x.have + '/L' + x.need).join('，') + (cur === l.id ? '\n当前所在编队' : '\n点击调入');
          b.setAttribute('aria-label', p.name + '调入' + l.team + '，匹配' + mt.score + '分' + (cur === l.id ? '，当前所在' : ''));
          b.addEventListener('click', () => { if (cur !== l.id) apply(p.id, l.id); });
          td.append(b); tr.append(td);
        });
        tb.append(tr);
      });
      table.append(thead, tb);
    }
    function renderTrend() {
      const box = $('taTrend'); if (!box) return; box.textContent = '';
      const tr = yearTrend(state), maxGap = Math.max(1, ...tr.map(t => t.gap)), maxIdle = Math.max(1, ...tr.map(t => t.idle));
      tr.forEach(t => {
        const col = el('button', 'ta-trend-col' + (t.month === state.month ? ' is-current' : '') + (t.month <= AS_OF ? ' is-past' : '')); col.type = 'button';
        col.setAttribute('aria-label', t.month + '月：缺口 ' + t.gap + ' FTE，空闲 ' + t.idle + ' 人，高风险 ' + t.risk + ' 条');
        col.title = t.month + ' 月 · 需求 ' + t.demand + ' / 供给 ' + t.fte + ' FTE\n缺口 ' + t.gap + ' FTE · 空闲 ' + t.idle + ' 人 · 预警 ' + t.risk + ' 高 / ' + t.warn + ' 中';
        const bars = el('span', 'ta-trend-bars'), g = el('i', 'is-gap'), i = el('i', 'is-idle'); g.style.height = (t.gap / maxGap * 100) + '%'; i.style.height = (t.idle / maxIdle * 100) + '%'; bars.append(g, i);
        col.append(el('span', 'ta-trend-risk' + (t.risk ? ' is-on' : ''), t.risk ? t.risk + '高' : '·'), bars, el('span', 'ta-trend-m', t.month + '月')); col.addEventListener('click', () => setMonth(t.month)); box.append(col);
      });
      const sum = $('taTrendSummary'); if (sum) { const g = r1(tr.reduce((a, t) => a + t.gap, 0)), idle = tr.reduce((a, t) => a + t.idle, 0), peak = tr.slice().sort((a, b) => b.gap - a.gap)[0]; sum.textContent = '全年缺口 ' + g + ' FTE·月 · 空闲 ' + idle + ' 人·月 · 峰值 ' + peak.month + ' 月缺 ' + peak.gap; }
    }
    function renderSchedule() {
      const box = $('taSchedule'); if (!box) return; box.textContent = '';
      const head = el('div', 'ta-sch-row is-head'); head.append(el('span', 'ta-sch-name', '人员'));
      for (let m = 1; m <= 12; m++) head.append(el('span', 'ta-sch-m' + (m === state.month ? ' is-current' : ''), m + '月'));
      head.append(el('span', 'ta-sch-sum', '空闲')); box.append(head);
      PEOPLE.forEach(p => {
        const row = el('div', 'ta-sch-row'), name = el('span', 'ta-sch-name'), yr = personYear(state, p.id); name.style.setProperty('--r', ROLE_COLORS[p.role]); name.append(el('i', 'ta-dot'), el('b', '', p.name)); row.append(name);
        yr.forEach(c => {
          const lane = laneOf(c.team), cell = el('button', 'ta-sch-cell is-' + c.status + (c.tier === 'warn' || c.tier === 'risk' ? ' is-t-' + c.tier : '') + (c.month === state.month ? ' is-current' : ''), c.status === 'away' ? '—' : c.status === 'bench' ? '待' : c.status === 'idle' ? '空' : lane.short.slice(0, 2));
          cell.type = 'button'; cell.style.setProperty('--c', colorOf(lane));
          cell.title = p.name + ' · ' + c.month + ' 月：' + (c.status === 'away' ? '不可用' : c.status === 'bench' ? '机动待命（空闲）' : c.status === 'idle' ? lane.team + ' 未进行（空转）' : lane.team + ' · 匹配 ' + match(p, lane).score);
          cell.addEventListener('click', () => setMonth(c.month)); row.append(cell);
        });
        const idle = yr.filter(c => c.status === 'idle' || c.status === 'bench').length; row.append(el('span', 'ta-sch-sum' + (idle ? ' is-on' : ''), idle ? idle + ' 月' : '—'));
        box.append(row);
      });
    }
    function dropZone(node, teamAt) {
      node.addEventListener('dragover', e => { if (!dragId) return; const team = teamAt(e); if (!team) { highlight(''); return; } e.preventDefault(); e.dataTransfer.dropEffect = 'move'; highlight(team); });
      node.addEventListener('dragleave', e => { if (!node.contains(e.relatedTarget)) highlight(''); });
      node.addEventListener('drop', e => { const id = e.dataTransfer.getData('text/plain') || dragId, team = teamAt(e); highlight(''); if (!id || !team) return; e.preventDefault(); dragId = ''; apply(id, team); });
    }
    let lit = '';
    function highlight(team) { if (team === lit) return; lit = team; renderer.highlight(team);
      const mover = PEOPLE.find(p => p.id === (dragId || (drag && drag.item && drag.item.person.id)));
      if (mover && team) announce(team === 'bench' ? '松手将 ' + mover.name + ' 移入机动待命池' : '松手调入「' + laneOf(team).team + '」：技能匹配 ' + match(mover, team).score + ' 分（' + TIER_NAME[match(mover, team).tier] + '）'); heads.querySelectorAll('.ta-head').forEach(h => h.classList.toggle('is-drop', h.dataset.team === team)); schedule(); }

    const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    function laneAt(pt) { const g = renderer.ground(pt.x, pt.y, layout); if (!g || Math.abs(g.x) > HALF_SPAN + 1) return ''; const L = layout.lanes.find(l => g.z >= l.top - LANE_GAP && g.z <= l.bottom + LANE_GAP); return L ? L.lane.id : ''; }
    function figureAt(pt) {
      let best = null, bestD = 1e9;
      items.forEach(item => { if (item.kind !== 'person') return; const foot = renderer.project(item.x, 0, item.z, layout), head = renderer.project(item.x, FIG_TOP, item.z, layout); if (Math.abs(pt.x - foot.x) < 16 && pt.y > head.y - 22 && pt.y < foot.y + 8) { const d = Math.abs(pt.x - foot.x); if (d < bestD) { bestD = d; best = item; } } });
      return best;
    }
    function hover(pt) {
      const item = figureAt(pt) || items.find(i => i.kind === 'gap' && Math.hypot(renderer.project(i.x, 0.4, i.z, layout).x - pt.x, renderer.project(i.x, 0.4, i.z, layout).y - pt.y) < 16);
      let lines = null;
      if (item && item.kind === 'person') lines = [item.person.name + ' · ' + item.person.role + ' ' + item.person.level, item.lane.team + ' · ' + statusName[item.status], item.match ? '技能匹配 ' + item.match.score + ' 分（' + TIER_NAME[item.match.tier] + '）：' + item.match.parts.map(x => x.name + ' ' + x.have + '/' + x.need).join('，') : '技能：' + Object.keys(item.person.skillLv).map(k => k + ' L' + item.person.skillLv[k]).join('，')];
      else if (item) lines = [item.lane.team + ' · 人员缺口 ' + fmt(item.gap) + ' FTE', '需要岗位：' + item.lane.roles.join(' / ')];
      else {
        const team = laneAt(pt); canvas.style.cursor = team ? 'pointer' : 'grab';
        if (team) { const lane = laneOf(team), g = renderer.ground(pt.x, pt.y, layout), mm = lane.milestones.find(a => Math.abs(monthX(a[0]) - g.x) < 0.5 && Math.abs(layout.lanes.find(l => l.lane.id === team).top + 0.47 - g.z) < 0.6);
          lines = mm ? [lane.short + ' · ' + mm[0] + ' 月里程碑', mm[1] + ' · ' + (mm[0] < completedThrough(lane) && mm[0] <= AS_OF ? '已完成' : '计划')] : [lane.team + (lane.id === 'bench' ? '' : ' · ' + lane.name), teamMeta(teamStats(state, team, state.month)), '点击查看编队名单']; }
      }
      if (item) canvas.style.cursor = item.kind === 'person' ? 'grab' : 'default';
      tip.hidden = !lines; if (!lines) return; tip.textContent = ''; lines.forEach((l, i) => tip.append(el(i ? 'span' : 'b', '', l)));
      tip.style.left = Math.min(pt.x + 14, layout.width - 250) + 'px'; tip.style.top = Math.max(6, pt.y - 64) + 'px';
    }
    canvas.addEventListener('pointerdown', e => {
      if (e.button) return; const pt = local(e), item = figureAt(pt);
      drag = { x0: e.clientX, y0: e.clientY, moved: false, item: item, theta: view.theta, elev: view.elev, touch: e.pointerType === 'touch' };
      if (!drag.touch && (item || renderer.mode === '3d')) canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      const pt = local(e);
      if (!drag) { hover(pt); return; }
      if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 5) { drag.moved = true; tip.hidden = true; }
      if (!drag.moved || drag.touch) return;
      if (drag.item) { const g = renderer.ground(pt.x, pt.y, layout); if (g) { drag.item.x = g.x; drag.item.z = g.z; renderer.moveFigure(drag.item.person.id, g.x, g.z); } canvas.style.cursor = 'grabbing'; highlight(laneAt(pt)); schedule(); }
      else if (renderer.mode === '3d') { view.theta = Math.max(-0.5, Math.min(0.5, drag.theta + (e.clientX - drag.x0) * 0.004)); view.elev = Math.max(0.82, Math.min(1.25, drag.elev - (e.clientY - drag.y0) * 0.004)); schedule(); }
    });
    canvas.addEventListener('pointerup', e => {
      const d = drag; drag = null; if (!d) return; const pt = local(e);
      if (d.item && d.moved && !d.touch) { const team = laneAt(pt); highlight(''); if (team && team !== d.item.lane.id) apply(d.item.person.id, team); else refresh(); return; }
      if (d.moved) return;
      if (d.item) { select(d.item.person.id); return; }
      const team = laneAt(pt); if (team) teamClick(team);
    });
    canvas.addEventListener('pointercancel', () => { if (drag && drag.item) refresh(); drag = null; highlight(''); });
    canvas.addEventListener('pointerleave', () => { if (!drag) tip.hidden = true; });
    dropZone(wrap, e => laneAt(local(e)));
    dropZone(rosterBox, () => state.team);

    function positionOverlay() {
      const proj = (x, y, z) => renderer.project(x, y, z, layout);
      months.forEach((n, i) => { const p = proj(monthX(i + 1), 0, -0.25); n.style.left = Math.round(p.x - 22) + 'px'; n.style.top = (TOP_PAD - 38) + 'px'; n.className = 'ta-axis-month' + (i + 1 <= AS_OF ? ' is-past' : ' is-future') + (i + 1 === state.month ? ' is-current' : ''); });
      const o = proj(edgeX(AS_OF + 1), 0, -0.25); obs.style.left = Math.round(o.x - obs.offsetWidth / 2) + 'px'; obs.style.top = '8px';
      const placed = [];
      items.filter(i => i.node).map(i => ({ i: i, p: proj(i.x, FIG_TOP + 0.08, i.z) })).sort((a, b) => b.p.y - a.p.y).forEach(entry => {
        const n = entry.i.node, w = n.offsetWidth, h = n.offsetHeight; let left = entry.p.x - w / 2, top = entry.p.y - h;
        for (let k = 0; k < 8; k++) { const hit = placed.find(r => left < r.right + 2 && left + w > r.left - 2 && top < r.bottom + 2 && top + h > r.top - 2); if (!hit) break; top = hit.top - h - 3; }
        placed.push({ left: left, right: left + w, top: top, bottom: top + h }); n.style.left = Math.round(left) + 'px'; n.style.top = Math.round(top) + 'px';
      });
      let floor = 0;
      layout.lanes.forEach(L => {
        const head = heads.querySelector('.ta-head[data-team="' + L.lane.id + '"]'); if (!head) return;
        const y = proj(-HALF_SPAN, 0, L.center).y, h = head.offsetHeight, top = Math.max(floor, Math.round(y - h / 2)); head.style.top = top + 'px'; floor = top + h + 6;
      });
      heads.querySelectorAll('.ta-band').forEach(band => {
        const ls = layout.lanes.filter(L => L.lane.strategy === band.dataset.strategy), hs = ls.map(L => heads.querySelector('.ta-head[data-team="' + L.lane.id + '"]'));
        if (!hs.length) return; const top = parseFloat(hs[0].style.top), last = hs[hs.length - 1]; band.style.top = top + 'px'; band.style.height = (parseFloat(last.style.top) + last.offsetHeight - top) + 'px';
      });
    }
    // 横向滚动时，进入固定表头下方的标签整体隐藏，避免文字被切半或叠在表头上。
    function clipUnderHeads() { const sl = board.parentElement ? board.parentElement.scrollLeft : 0; overlay.querySelectorAll('.ta-axis-month,.ta-axis-obs,.ta-name').forEach(n => { n.style.visibility = parseFloat(n.style.left) < sl + 2 ? 'hidden' : ''; }); }
    function draw() { frame = 0; if (disposed || !layout) return; renderer.draw(layout, view); positionOverlay(); clipUnderHeads(); }
    function schedule() { if (!frame) frame = root.requestAnimationFrame(draw); }
    function refresh() {
      if (disposed) return;
      const width = Math.max(320, Math.floor(wrap.clientWidth));
      alertList = alerts(state, state.month); state.laneLevel = {}; alertList.forEach(a => { if (a.level !== 'info' && a.team !== 'bench' && state.laneLevel[a.team] !== 'risk') state.laneLevel[a.team] = a.level; });
      layout = computeLayout(state, width); items = figureItems(state, layout, state.month);
      canvas.style.height = layout.height + 'px'; board.style.height = layout.height + 'px'; heads.style.height = layout.height + 'px';
      renderer.build(state, layout, items); if (renderer.mode === '2d') renderer.moveFigure('', 0, 0);
      renderNames(); renderHeads(); renderMap(); renderStats(); renderPool(); renderRoster(); renderAlerts(); renderMatrix(); renderTrend(); renderSchedule();
      highlight(''); lit = ''; draw();
    }
    function reveal() {
      const scroller = board.parentElement; if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 2) return;
      const xs = items.map(i => renderer.project(i.x, 0, i.z, layout).x); if (!xs.length) xs.push(renderer.project(monthX(state.month), 0, 0, layout).x);
      const lo = Math.min.apply(null, xs) - 48, hi = Math.max.apply(null, xs) + 48, vis = scroller.clientWidth - heads.offsetWidth, s0 = scroller.scrollLeft;
      if (lo >= s0 && hi <= s0 + vis) return;
      scroller.scrollLeft = Math.max(0, hi - lo <= vis ? (lo + hi) / 2 - vis / 2 : lo); clipUnderHeads();
    }
    function setMonth(m) { state.month = Math.max(1, Math.min(12, m)); refresh(); reveal(); }
    function stopPlay() { if (playTimer) { root.clearInterval(playTimer); playTimer = 0; } $('taPlay').textContent = '▶ 推演全年'; }
    const on = (id, type, fn) => { const n = $(id); if (n) n.addEventListener(type, fn); };
    on('taMonth', 'input', e => { stopPlay(); setMonth(Number(e.target.value)); });
    on('taPlay', 'click', () => { if (playTimer) { stopPlay(); return; } if (state.month >= 12) setMonth(1); $('taPlay').textContent = '❚❚ 暂停'; playTimer = root.setInterval(() => { if (state.month >= 12) { stopPlay(); return; } setMonth(state.month + 1); }, 1100); });
    on('taUndo', 'click', () => { if (undo(state)) { announce('已撤销上一次调动。'); refresh(); } });
    on('taResetPlan', 'click', () => { const m = state.month, team = state.team, scope = state.scope; state = createState(m); state.team = team; state.scope = scope; announce('已恢复现状编队。'); refresh(); });
    on('taResetView', 'click', () => { view = { theta: 0, elev: E0 }; schedule(); });
    on('taSearch', 'input', renderPool);
    on('taAutoFill', 'click', () => { stopPlay(); const moves = autoFill(state, state.scope); if (!moves.length) { announce('智能补位：当前没有匹配分 ≥70 的空闲、空转或超配人员可补缺口，建议招聘或调整排期。'); refresh(); return; } announce('智能补位完成 ' + moves.length + ' 项：' + moves.map(x => x.name + ' → ' + laneOf(x.team).team + '（' + x.score + '）').join('；') + '。可撤销。'); refresh(); });
    root.document.querySelectorAll('#taScope button').forEach(b => b.addEventListener('click', () => { state.scope = b.dataset.scope; renderStats(); renderRoster(); }));
    const onKey = e => { if (e.key === 'Escape') { if (state.selected) select(state.selected); else if (state.team) openTeam(''); } };
    root.document.addEventListener('keydown', onKey);
    let resizeFrame = 0; const ro = root.ResizeObserver ? new root.ResizeObserver(() => { if (!resizeFrame) resizeFrame = root.requestAnimationFrame(() => { resizeFrame = 0; if (layout && Math.max(320, Math.floor(wrap.clientWidth)) !== layout.width) { refresh(); reveal(); } }); }) : null;
    if (ro) ro.observe(wrap);
    if (board.parentElement) board.parentElement.addEventListener('scroll', clipUnderHeads, { passive: true });
    refresh(); reveal();
    const api = {
      get state() { return state; }, get alerts() { return alertList; }, model: MODEL, mode: renderer.mode,
      moveTo: (id, team) => apply(id, team), openTeam: openTeam, undo: () => { if (undo(state)) refresh(); }, setMonth: setMonth, refresh: refresh,
      // AI 编队升级：把 { 队 id: 席位数 } 写进推演状态，缺口与状态随之变化；teamStats.ai 可读回。
      applyAIUpgrade(seats) {
        const next = {};
        Object.keys(seats || {}).forEach(k => { const n = Math.max(0, Math.min(4, Math.round(Number(seats[k]) || 0))); if (n) next[k] = n; });
        state.aiSeats = next; refresh(); return summary(state, state.month);
      },
      clearAIUpgrade() { state.aiSeats = {}; refresh(); },
      layout: () => layout,
      figureClient(id) { const item = items.find(i => i.person && i.person.id === id); if (!item) return null; const r = canvas.getBoundingClientRect(), p = renderer.project(item.x, 0.5, item.z, layout); return { x: r.left + p.x, y: r.top + p.y }; },
      laneClient(team, month) { const L = layout.lanes.find(l => l.lane.id === team); if (!L) return null; const r = canvas.getBoundingClientRect(), p = renderer.project(monthX(month || 1), 0, L.center, layout); return { x: r.left + p.x, y: r.top + p.y }; },
      dispose() { disposed = true; stopPlay(); if (ro) ro.disconnect(); root.document.removeEventListener('keydown', onKey); }
    };
    root.talentArena = api;
    return api;
  }
  root.initTalentArena = initTalentArena;
  const boot = () => { if (!root.talentArena && root.document.getElementById('taCanvas')) initTalentArena(); };
  if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})(typeof window !== 'undefined' ? window : globalThis);
