/*!
 * 组织沙盘 · AI 编队升级（sa-upgrade）
 * 在 #sandbox .ta-shell 内、p.ta-note 之前插入一节编队推演：
 *   给 6 支编队各配 0–3 个 AI 席位 → 有效 FTE / 缺口 / 健康度 / 交付周期即时变化。
 * 数据：window.AI_TEAM.sandbox.teams（见 web/build/AI_TEAM_DATA_CONTRACT.md）。
 * 沙盘接口：window.talentArena.applyAIUpgrade / clearAIUpgrade（存在才启用，点击时判断）。
 * 本文件不修改 talent-arena.js，也不触碰 3D 编队本身。
 */
(function (root) {
  'use strict';

  var doc = root.document;
  var FTE_PER_SEAT = 0.5;       // 契约 meta.formulas.sandboxUpgrade
  var MAX_SEATS = 3;
  var CYCLE_FLOOR = 0.6;        // 周期下限：原周期的 60%
  var DEFAULT_CYCLE_WEEKS = 12; // 契约未提供基线周期时的假设值
  var TEAM_ORDER = ['recommend', 'console', 'copilot', 'customer', 'data', 'cloud'];

  var STRATEGY = {
    growth: { name: '增长与体验', color: '#3b82f6' },
    intelligence: { name: '智能化突破', color: '#a78bfa' },
    foundation: { name: '技术底座', color: '#2dd4bf' }
  };
  var STRATEGY_BY_NAME = {
    '增长与体验': STRATEGY.growth,
    '智能化突破': STRATEGY.intelligence,
    '技术底座': STRATEGY.foundation
  };

  var seatState = [];
  var ui = null;
  var mountedSection = null;
  var applied = false;
  var appliedKey = '';

  /* ---------------------------------------------------------------- utils */

  function el(tag, cls, text) {
    var node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function mark(node, name) {
    node.setAttribute('data-sa-' + name, '');
    return node;
  }

  function toNum(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
  }

  function pickNum(list, fallback) {
    for (var i = 0; i < list.length; i += 1) {
      var n = toNum(list[i]);
      if (n !== null) return n;
    }
    return fallback;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function r1(value) {
    return Math.round((value + Number.EPSILON) * 10) / 10;
  }

  function fmtNum(value, digits) {
    var d = typeof digits === 'number' ? digits : 1;
    var rounded = Number(value.toFixed(d));
    return String(rounded);
  }

  function fmtFte(value) {
    return fmtNum(value, 1);
  }

  function roundInt(value) {
    return Math.round(value);
  }

  function seatsMap() {
    var map = {};
    for (var i = 0; i < seatState.length; i += 1) map[seatState[i].team.id] = seatState[i].seats;
    return map;
  }

  function seatsKey() {
    return seatState.map(function (item) { return item.team.id + ':' + item.seats; }).join('|');
  }

  function totalSeats() {
    return seatState.reduce(function (sum, item) { return sum + item.seats; }, 0);
  }

  function totalAiFte() {
    return r1(seatState.reduce(function (sum, item) { return sum + item.seats * FTE_PER_SEAT; }, 0));
  }

  function applyApi() {
    var arena = root.talentArena;
    return arena && typeof arena.applyAIUpgrade === 'function' ? arena : null;
  }

  function undoApi() {
    var arena = root.talentArena;
    return arena && typeof arena.clearAIUpgrade === 'function' ? arena : null;
  }

  /* ------------------------------------------------------------- data map */

  function readTeams() {
    var sandbox = root.AI_TEAM && root.AI_TEAM.sandbox;
    var list = sandbox && sandbox.teams;
    if (!Array.isArray(list) || !list.length) return [];
    var out = [];
    var seen = {};
    for (var i = 0; i < list.length; i += 1) {
      var raw = list[i];
      if (!raw || !raw.id || seen[raw.id]) continue;
      seen[raw.id] = true;
      out.push(normalizeTeam(raw));
    }
    out.sort(function (a, b) {
      var ia = TEAM_ORDER.indexOf(a.id);
      var ib = TEAM_ORDER.indexOf(b.id);
      if (ia < 0) ia = TEAM_ORDER.length + 1;
      if (ib < 0) ib = TEAM_ORDER.length + 1;
      return ia - ib;
    });
    return out;
  }

  function normalizeTeam(raw) {
    var base = raw.baseline || {};
    var id = String(raw.id);
    var currentFte = pickNum([base.currentFte, raw.currentFte, base.currentHeadcount, raw.currentHeadcount], 2);
    var gapRaw = pickNum([base.gapFte, raw.gapFte], null);
    var demandFte = pickNum([base.demandFte, raw.demandFte], null);
    if (demandFte === null) demandFte = currentFte + (gapRaw === null ? 0 : Math.max(0, gapRaw));
    var gapBefore = gapRaw === null ? Math.max(0, r1(demandFte - currentFte)) : Math.max(0, gapRaw);
    var health = clamp(pickNum([base.health, raw.health], 75), 0, 100);
    var cycle = pickNum([
      base.ttfvWeeks, base.cycleWeeks, base.deliveryWeeks,
      raw.ttfvWeeks, raw.cycleWeeks, raw.deliveryWeeks
    ], null);
    var cycleAssumed = cycle === null || cycle <= 0;
    if (cycleAssumed) cycle = DEFAULT_CYCLE_WEEKS;
    var seatCostWan = pickNum([
      base.aiSeatMonthlyCostWan, raw.aiSeatMonthlyCostWan,
      base.aiSeatCostWan, raw.aiSeatCostWan
    ], null);
    var recommended = pickNum([
      raw.aiSeatsRecommended,
      raw.recommendedSeats,
      raw.recommendation && raw.recommendation.aiSeats,
      raw.recommendation && raw.recommendation.aiSeatsRecommended
    ], null);
    if (recommended === null) {
      // 契约没有 aiSeatsRecommended：有缺口才推荐，按 0.5 FTE/席位向上取整，最多 3 席。
      recommended = gapBefore > 0.05 ? clamp(Math.ceil(gapBefore / FTE_PER_SEAT), 1, MAX_SEATS) : 0;
    }
    var strategy = STRATEGY_BY_NAME[raw.strategy] || STRATEGY[raw.strategy] || {
      name: raw.strategy || '未分板块',
      color: '#94a3b8'
    };
    return {
      id: id,
      teamName: raw.team || raw.name || raw.short || id,
      projectName: raw.project && raw.project !== (raw.team || raw.name) ? raw.project : '',
      strategyName: strategy.name,
      color: strategy.color,
      currentFte: currentFte,
      demandFte: demandFte,
      gapBefore: gapBefore,
      health: health,
      cycleWeeks: cycle,
      cycleAssumed: cycleAssumed,
      seatCostWan: seatCostWan,
      recommended: clamp(Math.round(recommended), 0, MAX_SEATS),
      fictional: raw.fictional === true
    };
  }

  /* -------------------------------------------------------------- compute */

  function compute(team, seats) {
    var aiFte = r1(seats * FTE_PER_SEAT);
    var effFte = r1(team.currentFte + aiFte);
    var gapAfter = Math.max(0, r1(team.gapBefore - aiFte));

    // 健康度沿用沙盘公式：55% 人力满足度 + 45% 关键技能覆盖。
    // 数据只给健康度总分，因此先反推技能覆盖，再用有效 FTE 抬升人力满足度。
    var staffBefore = team.demandFte > 0 ? Math.min(1, team.currentFte / team.demandFte) : 1;
    var coverage = clamp((team.health / 100 - 0.55 * staffBefore) / 0.45, 0, 1);
    var staffAfter = team.demandFte > 0 ? Math.min(1, effFte / team.demandFte) : 1;
    var healthAfter = seats > 0
      ? clamp(roundInt(100 * (0.55 * staffAfter + 0.45 * coverage)), roundInt(team.health), 100)
      : roundInt(team.health);

    // 周期按有效 FTE 比例缩放，下限 60%。
    var cycleAfter = team.cycleWeeks;
    if (seats > 0) {
      var ratio = team.currentFte > 0 ? team.currentFte / Math.max(effFte, 0.001) : CYCLE_FLOOR;
      cycleAfter = r1(team.cycleWeeks * Math.max(CYCLE_FLOOR, Math.min(1, ratio)));
    }

    return {
      aiFte: aiFte,
      effFte: effFte,
      gapAfter: gapAfter,
      healthBefore: roundInt(team.health),
      healthAfter: healthAfter,
      cycleBefore: team.cycleWeeks,
      cycleAfter: cycleAfter
    };
  }

  /* ----------------------------------------------------------------- view */

  function build() {
    var section = el('section', 'sa-upgrade');
    section.setAttribute('data-sa-mounted', '1');
    section.setAttribute('aria-labelledby', 'saUpgradeTitle');
    ui = null;
    applied = false;
    appliedKey = '';

    section.appendChild(buildHead());

    var teams = readTeams();
    if (!teams.length) {
      seatState = [];
      var empty = el('p', 'sa-empty', '暂无编队数据：等待 window.AI_TEAM.sandbox.teams（6 支编队）注入后，这里会显示每队 AI 席位对有效人力、缺口、健康度与交付周期的影响。');
      empty.setAttribute('data-sa-empty', '1');
      section.appendChild(empty);
      section.appendChild(buildFoot());
      mountedSection = section;
      return section;
    }

    seatState = teams.map(function (team) { return { team: team, seats: 0, nodes: null }; });
    section.appendChild(buildSummary());
    section.appendChild(buildNotice());

    var list = el('ul', 'sa-teams');
    list.setAttribute('aria-label', '六支编队的 AI 席位推演');
    for (var i = 0; i < seatState.length; i += 1) list.appendChild(buildRow(seatState[i]));
    section.appendChild(list);
    section.appendChild(buildFoot());

    mountedSection = section;
    updateAll();
    return section;
  }

  function buildHead() {
    var head = el('header', 'sa-head');
    head.appendChild(el('p', 'sa-eyebrow', '组织沙盘 · 编队推演 · AI 席位'));

    var row = el('div', 'sa-head-row');
    var titles = el('div', 'sa-titles');
    var title = el('h2', 'sa-title', 'AI 编队升级');
    title.id = 'saUpgradeTitle';
    titles.appendChild(title);
    titles.appendChild(el('p', 'sa-lede', 'AI 席位不占编制，但占评测集和接口人。给每支编队配 0–3 个 AI 席位，看有效人力、缺口、健康度与交付周期怎么变。'));

    var meta = el('p', 'sa-head-meta');
    meta.appendChild(el('span', '', '0.5 FTE / 席位'));
    meta.appendChild(el('span', '', '0–3 席 / 队'));
    meta.appendChild(el('span', '', '模拟编队 · 非真实台账'));
    row.appendChild(titles);
    row.appendChild(meta);
    head.appendChild(row);
    return head;
  }

  function buildSummary() {
    var wrap = el('div', 'sa-summary');
    var kpis = el('div', 'sa-kpis');

    kpis.appendChild(buildKpi('AI 席位合计', 'total-seats', '0–18 席 · 每队 0–3', '0'));
    kpis.appendChild(buildKpi('折算释放 FTE', 'total-ai', '席位合计 × 0.5 FTE', '0'));
    kpis.appendChild(buildKpi('已覆盖缺口编队', 'gap-covered', '缺口被补齐的编队数', '0'));
    kpis.appendChild(buildKpi('月成本增量', 'cost', '接入 AI 席位单价后显示', '需成本口径'));
    wrap.appendChild(kpis);

    var actions = el('div', 'sa-actions');
    var recommend = actionButton('recommend', '按推荐补齐', 'sa-btn');
    var reset = actionButton('reset', '重置', 'sa-btn is-quiet');
    var apply = actionButton('apply', '应用到沙盘', 'sa-btn is-primary');
    var undo = actionButton('undo', '撤销应用', 'sa-btn is-quiet');
    undo.hidden = true;
    actions.appendChild(recommend);
    actions.appendChild(reset);
    actions.appendChild(apply);
    actions.appendChild(undo);
    wrap.appendChild(actions);

    var status = el('p', 'sa-status', '调整任一编队的 AI 席位，四项指标与汇总即时重算。');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    wrap.appendChild(status);

    ui = {
      apply: apply,
      undo: undo,
      status: status,
      notice: null,
      totalSeats: wrap.querySelector('[data-sa-total-seats]'),
      totalAi: wrap.querySelector('[data-sa-total-ai]'),
      gapCovered: wrap.querySelector('[data-sa-gap-covered]'),
      cost: wrap.querySelector('[data-sa-cost]'),
      costHint: wrap.querySelector('[data-sa-cost-hint]'),
      gapHint: wrap.querySelector('[data-sa-gap-covered-hint]'),
      aiHint: wrap.querySelector('[data-sa-total-ai-hint]')
    };

    recommend.addEventListener('click', onRecommend);
    reset.addEventListener('click', onReset);
    apply.addEventListener('click', onApply);
    undo.addEventListener('click', onUndo);
    return wrap;
  }

  function buildKpi(label, key, hint, initial) {
    var box = el('div', 'sa-kpi');
    box.appendChild(el('span', 'sa-kpi-label', label));
    var value = mark(el('b', 'sa-kpi-value', initial), key);
    if (key === 'cost') value.classList.add('is-small');
    box.appendChild(value);
    var hintNode = mark(el('small', 'sa-kpi-hint', hint), key + '-hint');
    box.appendChild(hintNode);
    return box;
  }

  function actionButton(action, label, cls) {
    var button = el('button', cls, label);
    button.type = 'button';
    button.setAttribute('data-sa-action', action);
    return button;
  }

  function buildNotice() {
    var notice = el('p', 'sa-notice', '沙盘接口已就绪：点击「应用到沙盘」后才会改变推演缺口；未应用前仅为沙盘外推演。');
    notice.setAttribute('data-sa-notice', '');
    if (ui) ui.notice = notice;
    return notice;
  }

  function buildRow(item) {
    var team = item.team;
    var row = el('li', 'sa-team');
    row.setAttribute('data-team', team.id);
    row.style.setProperty('--sa-c', team.color);

    /* 队名 + 战略板块标签 + 项目名 */
    var nameCell = el('div', 'sa-team-name');
    var titleLine = el('div', 'sa-team-line');
    titleLine.appendChild(el('b', 'sa-team-title', team.teamName));
    var tag = el('span', 'sa-strategy', team.strategyName);
    titleLine.appendChild(tag);
    nameCell.appendChild(titleLine);
    if (team.projectName) nameCell.appendChild(el('small', 'sa-project', team.projectName));
    row.appendChild(nameCell);

    /* 现有人力 FTE */
    var humanCell = el('div', 'sa-cell sa-human');
    humanCell.appendChild(el('span', 'sa-label', '现有人力'));
    humanCell.appendChild(el('b', 'sa-value', fmtFte(team.currentFte) + ' FTE'));
    row.appendChild(humanCell);

    /* AI 席位 stepper */
    var seatsCell = el('div', 'sa-cell sa-seats');
    seatsCell.appendChild(el('span', 'sa-label', 'AI 席位'));
    var stepper = el('div', 'sa-stepper');
    stepper.setAttribute('role', 'group');
    stepper.setAttribute('aria-label', team.teamName + ' AI 席位，当前 0 个');
    var minus = el('button', 'sa-step', '\u2212');
    minus.type = 'button';
    minus.setAttribute('data-sa-step', '-1');
    minus.setAttribute('aria-label', team.teamName + '：减少 1 个 AI 席位');
    var output = mark(el('output', 'sa-seat-count', '0'), 'seats');
    output.setAttribute('aria-live', 'polite');
    var plus = el('button', 'sa-step', '+');
    plus.type = 'button';
    plus.setAttribute('data-sa-step', '1');
    plus.setAttribute('aria-label', team.teamName + '：增加 1 个 AI 席位');
    stepper.appendChild(minus);
    stepper.appendChild(output);
    stepper.appendChild(plus);
    seatsCell.appendChild(stepper);
    row.appendChild(seatsCell);

    /* AI 折算 FTE */
    var aiCell = el('div', 'sa-cell sa-ai');
    aiCell.appendChild(el('span', 'sa-label', 'AI 折算'));
    var aiValue = mark(el('b', 'sa-value', '+0 FTE'), 'ai');
    aiValue.dataset.before = '0';
    aiValue.dataset.after = '0';
    aiCell.appendChild(aiValue);
    row.appendChild(aiCell);

    /* 有效 FTE */
    var effCell = el('div', 'sa-cell sa-eff');
    effCell.appendChild(el('span', 'sa-label', '有效 FTE'));
    var effValue = mark(el('b', 'sa-value', fmtFte(team.currentFte)), 'eff');
    effValue.dataset.before = fmtFte(team.currentFte);
    effValue.dataset.after = fmtFte(team.currentFte);
    effCell.appendChild(effValue);
    row.appendChild(effCell);

    /* 健康度 / 缺口 / 交付周期：前 → 后 */
    var health = buildDeltaCell('health', '健康度', 'health', String(roundInt(team.health)), String(roundInt(team.health)));
    var gap = buildDeltaCell('gap', '缺口', 'gap', fmtFte(team.gapBefore), fmtFte(team.gapBefore));
    var cycle = buildDeltaCell('cycle', '交付周期 · 周', 'cycle', fmtFte(team.cycleWeeks), fmtFte(team.cycleWeeks));
    row.appendChild(health.cell);
    row.appendChild(gap.cell);
    row.appendChild(cycle.cell);

    minus.addEventListener('click', function () { changeSeats(item, -1); });
    plus.addEventListener('click', function () { changeSeats(item, 1); });

    item.nodes = {
      seats: output,
      minus: minus,
      plus: plus,
      stepper: stepper,
      ai: aiValue,
      eff: effValue,
      health: health,
      gap: gap,
      cycle: cycle
    };

    updateRow(item);
    return row;
  }

  function buildDeltaCell(area, label, markName, beforeText, afterText) {
    var cell = el('div', 'sa-cell sa-' + area);
    var labelEl = el('span', 'sa-label', label);
    if (area === 'cycle') labelEl.title = '基准 12 周为假设，按有效 FTE 比例缩放，下限 60%；契约未给基线周期的队统一按 12 周';
    cell.appendChild(labelEl);
    var value = mark(el('b', 'sa-value sa-delta'), markName);
    var before = el('span', 'sa-before', beforeText);
    var arrow = el('i', 'sa-arrow', '\u2192');
    var after = el('span', 'sa-after', afterText);
    var same = String(beforeText) === String(afterText);
    if (same) {
      value.classList.add('is-static');
      arrow.hidden = true;
      after.hidden = true;
    }
    value.appendChild(before);
    value.appendChild(arrow);
    value.appendChild(after);
    value.dataset.before = beforeText;
    value.dataset.after = afterText;
    value.setAttribute('aria-label', same ? String(beforeText) : beforeText + ' 变为 ' + afterText);
    cell.appendChild(value);
    return { cell: cell, value: value, before: before, arrow: arrow, after: after };
  }

  function buildFoot() {
    var foot = el('p', 'sa-foot');
    foot.setAttribute('data-sa-foot', '');
    foot.textContent = '口径：有效 FTE = 人力 FTE + 0.5 × AI 席位；缺口 = max(0, 需求 FTE − 人力 FTE − AI 折算)，缺口按覆盖折算；交付周期按有效 FTE 比例缩放，下限为原周期的 60%（契约未提供基线周期的编队按 12 周假设）；健康度沿用沙盘公式（55% 人力满足度 + 45% 关键技能覆盖），AI 席位只抬升人力满足度。面板按假设折算；沙盘按 0.5 FTE/席位抵扣人力需求，实际以缺口变化为准。假设值，需真实 AI 工时校准。';
    return foot;
  }

  /* ---------------------------------------------------------- interaction */

  function changeSeats(item, delta) {
    var next = clamp(item.seats + delta, 0, MAX_SEATS);
    if (next === item.seats) return;
    item.seats = next;
    updateAll();
    var m = compute(item.team, item.seats);
    announce(item.team.teamName + '：AI 席位 ' + item.seats + ' 个，有效 ' + fmtFte(m.effFte) +
      ' FTE，缺口 ' + fmtFte(m.gapAfter) + '，健康度 ' + m.healthAfter + ' 分，周期 ' + fmtFte(m.cycleAfter) + ' 周。');
  }

  function onRecommend() {
    for (var i = 0; i < seatState.length; i += 1) seatState[i].seats = seatState[i].team.recommended;
    updateAll();
    announce('已按推荐补齐 ' + totalSeats() + ' 个 AI 席位，折算 ' + fmtFte(totalAiFte()) + ' FTE。仍可手动微调。');
  }

  function onReset() {
    for (var i = 0; i < seatState.length; i += 1) seatState[i].seats = 0;
    updateAll();
    announce('已重置：全部编队 AI 席位归零，指标回到原始基线。');
  }

  function onApply() {
    var arena = applyApi();
    if (!arena) {
      syncApplyState();
      announce('沙盘接口尚未就绪：当前为预览模式，未应用任何席位，也未改变 3D 排布。');
      return;
    }
    if (!seatState.length) return;
    if (!applied && totalSeats() === 0) {
      announce('当前每队 AI 席位都是 0，无需应用到沙盘；先给编队配置席位。');
      return;
    }

    var map = seatsMap();
    var expected = {};
    Object.keys(map).forEach(function (id) { if (map[id]) expected[id] = map[id]; });

    try {
      arena.applyAIUpgrade(map);
    } catch (err) {
      applied = false;
      appliedKey = '';
      syncApplyState();
      announce('应用失败：' + (err && err.message ? err.message : '沙盘接口异常') + '。未改变沙盘状态。');
      return;
    }

    // 不伪造「已应用」：必须读回 arena.state.aiSeats 回执。
    var state = root.talentArena && root.talentArena.state;
    var receipt = state && state.aiSeats;
    var confirmed = !!receipt && Object.keys(expected).every(function (id) { return Number(receipt[id]) === expected[id]; });
    if (!confirmed) {
      applied = false;
      appliedKey = '';
      syncApplyState();
      announce('沙盘接口已调用，但未读到 aiSeats 回执；不标记为已应用。');
      return;
    }

    applied = true;
    appliedKey = seatsKey();
    syncApplyState();

    var narrowed = [];
    for (var i = 0; i < seatState.length; i += 1) {
      var item = seatState[i];
      if (!item.seats) continue;
      var m = compute(item.team, item.seats);
      if (item.team.gapBefore - m.gapAfter > 0.001) narrowed.push(item.team.teamName);
    }
    var names = narrowed.slice(0, 2).join('、');
    announce('已应用 ' + totalSeats() + ' 个 AI 席位；' + (names ? names + '缺口收窄。' : '沙盘需求与缺口已重算。') + '实际以沙盘缺口数字为准。');
  }

  function onUndo() {
    var arena = undoApi();
    if (!arena) {
      syncApplyState();
      announce('沙盘未提供 clearAIUpgrade 接口，无法撤销。');
      return;
    }
    try {
      arena.clearAIUpgrade();
    } catch (err) {
      announce('撤销失败：' + (err && err.message ? err.message : '沙盘接口异常') + '。沙盘状态可能未恢复。');
      return;
    }
    var state = root.talentArena && root.talentArena.state;
    var receipt = state && state.aiSeats;
    var cleared = !!receipt && Object.keys(receipt).length === 0;
    applied = false;
    appliedKey = '';
    syncApplyState();
    announce(cleared
      ? '已撤销应用：沙盘回到原始人力口径。'
      : '已调用撤销接口，但 aiSeats 回执未清空；请检查沙盘状态。');
  }

  function announce(message) {
    if (ui && ui.status) ui.status.textContent = message;
  }

  /* ----------------------------------------------------------- view sync */

  function updateRow(item) {
    if (!item.nodes) return;
    var team = item.team;
    var nodes = item.nodes;
    var m = compute(team, item.seats);

    nodes.seats.textContent = String(item.seats);
    nodes.minus.disabled = item.seats <= 0;
    nodes.plus.disabled = item.seats >= MAX_SEATS;
    nodes.stepper.setAttribute('aria-label', team.teamName + ' AI 席位，当前 ' + item.seats + ' 个');

    nodes.ai.textContent = '+' + fmtFte(m.aiFte) + ' FTE';
    nodes.ai.dataset.after = fmtFte(m.aiFte);
    nodes.ai.classList.toggle('is-up', item.seats > 0);

    nodes.eff.textContent = fmtFte(m.effFte);
    nodes.eff.dataset.after = fmtFte(m.effFte);
    nodes.eff.classList.toggle('is-up', item.seats > 0);

    setDelta(nodes.health, String(m.healthBefore), String(m.healthAfter));
    setDelta(nodes.gap, fmtFte(team.gapBefore), fmtFte(m.gapAfter));
    setDelta(nodes.cycle, fmtFte(m.cycleBefore), fmtFte(m.cycleAfter));

    nodes.health.value.classList.remove('is-good', 'is-warn', 'is-risk');
    nodes.health.value.classList.add(m.healthAfter >= 85 ? 'is-good' : m.healthAfter >= 70 ? 'is-warn' : 'is-risk');

    nodes.gap.value.classList.remove('is-good', 'is-warn', 'is-risk');
    nodes.gap.value.classList.add(m.gapAfter <= 0.05 ? 'is-good' : m.gapAfter >= 0.5 ? 'is-risk' : 'is-warn');

    nodes.cycle.value.classList.toggle('is-up', m.cycleAfter < m.cycleBefore - 0.01);
  }

  function setDelta(cell, beforeText, afterText) {
    var same = String(beforeText) === String(afterText);
    cell.before.textContent = beforeText;
    cell.after.textContent = afterText;
    cell.value.dataset.before = beforeText;
    cell.value.dataset.after = afterText;
    cell.value.classList.toggle('is-static', same);
    cell.arrow.hidden = same;
    cell.after.hidden = same;
    cell.value.setAttribute('aria-label', same ? String(beforeText) : beforeText + ' 变为 ' + afterText);
  }

  function updateSummary() {
    if (!ui) return;
    var seats = 0;
    var aiFte = 0;
    var covered = 0;
    var gapTeams = 0;
    var cost = 0;
    var costKnown = seatState.some(function (item) { return item.team.seatCostWan !== null; });
    var usedTeams = 0;

    for (var i = 0; i < seatState.length; i += 1) {
      var item = seatState[i];
      var m = compute(item.team, item.seats);
      seats += item.seats;
      aiFte += m.aiFte;
      if (item.team.gapBefore > 0.05) {
        gapTeams += 1;
        if (m.gapAfter <= 0.05) covered += 1;
      }
      if (item.seats > 0) {
        usedTeams += 1;
        if (item.team.seatCostWan === null) costKnown = false;
        else cost += item.seats * item.team.seatCostWan;
      }
    }

    aiFte = r1(aiFte);
    cost = r1(cost);

    ui.totalSeats.textContent = String(seats);
    ui.totalAi.textContent = fmtFte(aiFte);
    ui.aiHint.textContent = usedTeams ? usedTeams + ' 队 · 0.5 FTE/席' : '席位 × 0.5 FTE';
    ui.gapCovered.textContent = String(covered);
    ui.gapHint.textContent = gapTeams ? '共 ' + gapTeams + ' 支编队有缺口' : (seatState.length ? '当前 6 支编队均无缺口' : '暂无编队数据');

    if (costKnown) {
      ui.cost.textContent = '+' + fmtFte(cost) + ' 万/月';
      ui.cost.classList.remove('is-small');
      if (ui.costHint) ui.costHint.textContent = cost > 0 ? '按数据席位单价估算' : '尚未配置 AI 席位';
    } else {
      ui.cost.textContent = '需成本口径';
      ui.cost.classList.add('is-small');
      if (ui.costHint) ui.costHint.textContent = '数据未提供席位单价';
    }
    ui.cost.title = costKnown ? 'AI 席位月成本增量（按数据中的席位单价）' : '数据未提供 AI 席位单价，暂不估算成本';
  }

  function updateAll() {
    if (!seatState.length) return;
    for (var i = 0; i < seatState.length; i += 1) updateRow(seatState[i]);
    updateSummary();
    syncApplyState();
  }

  function syncApplyState() {
    if (!ui) return;
    var arena = applyApi();
    if (!arena) {
      ui.apply.disabled = true;
      ui.apply.textContent = '预览模式（沙盘未开放接口）';
      ui.apply.title = 'window.talentArena.applyAIUpgrade 尚未就绪';
      ui.undo.hidden = true;
      if (ui.notice) ui.notice.textContent = '预览模式：以下为沙盘外推演，未改变 3D 排布。';
      return;
    }

    ui.apply.disabled = false;
    ui.apply.title = '把每队 AI 席位数写入沙盘推演（0.5 FTE/席位）';
    ui.undo.hidden = !applied;
    if (applied && seatsKey() !== appliedKey) {
      ui.apply.textContent = '配置已变更 · 重新应用';
      if (ui.notice) ui.notice.textContent = '面板已按新配置重算；沙盘仍是上次应用的席位值，点击「重新应用」后才会更新。';
    } else if (applied) {
      ui.apply.textContent = '已应用 · 缺口已重算';
      if (ui.notice) ui.notice.textContent = '已写入沙盘：沙盘按 0.5 FTE/席位抵扣人力需求；面板数字为假设折算，实际以沙盘缺口变化为准。';
    } else {
      ui.apply.textContent = '应用到沙盘';
      if (ui.notice) ui.notice.textContent = '沙盘接口已就绪：点击「应用到沙盘」后才会改变推演缺口；未应用前仅为沙盘外推演。';
    }
  }

  /* --------------------------------------------------------------- mount */

  function findNote(shell) {
    if (!shell) return null;
    for (var i = 0; i < shell.children.length; i += 1) {
      var child = shell.children[i];
      if (child.tagName === 'P' && (' ' + child.className + ' ').indexOf(' ta-note ') >= 0) return child;
    }
    return null;
  }

  function ensure() {
    var sandbox = doc.getElementById('sandbox');
    if (!sandbox) return null;
    var shell = sandbox.querySelector('.ta-shell');
    if (!shell) return null;

    var existing = shell.querySelector('.sa-upgrade');
    if (existing) {
      // 先挂载、后拿到数据时，用真实数据重建一次（空状态 → 行卡）。
      if (!existing.querySelector('.sa-teams') && readTeams().length) {
        var rebuilt = build();
        shell.replaceChild(rebuilt, existing);
        updateAll();
        return rebuilt;
      }
      return existing;
    }

    var section = build();
    var note = findNote(shell);
    if (note) shell.insertBefore(section, note);
    else shell.appendChild(section);
    updateAll();
    return section;
  }

  function moduleId(detail) {
    if (typeof detail === 'string') return detail;
    if (detail && typeof detail === 'object') return detail.module || detail.id || '';
    return '';
  }

  function onModule(event) {
    var id = moduleId(event && event.detail);
    if (id !== 'sandbox') return;
    ensure();
    updateAll();
  }

  function boot() {
    ensure();
    syncApplyState();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();

  root.addEventListener('aiflee:module', onModule);
  root.addEventListener('load', function () { updateAll(); });

  // arena 在 DOMContentLoaded 才 expose talentArena；这里做几次轻量补同步，不轮询、不改状态。
  [0, 120, 600, 1500].forEach(function (ms) {
    root.setTimeout(function () { ensure(); updateAll(); }, ms);
  });

  root.sandboxAI = {
    ensure: ensure,
    get mounted() { return !!mountedSection; },
    state: function () {
      return seatState.map(function (item) {
        return { id: item.team.id, team: item.team.teamName, seats: item.seats, recommended: item.team.recommended };
      });
    },
    constants: {
      ftePerSeat: FTE_PER_SEAT,
      maxSeats: MAX_SEATS,
      cycleFloor: CYCLE_FLOOR,
      defaultCycleWeeks: DEFAULT_CYCLE_WEEKS
    }
  };
})(typeof window !== 'undefined' ? window : this);
