/* ==========================================================================
   AI 人才组队 · 立项拆解 → 编队落地
   数据：window.AI_TEAM（契约 web/build/AI_TEAM_DATA_CONTRACT.md）
   挂载：#aiTeamRoot
   ========================================================================== */
(() => {
  'use strict';

  const ROOT_ID = 'aiTeamRoot';
  const MODULE_ID = 'ai-team';

  const FORM_SHORT = {
    fde: 'FDE', 'ai-app': 'AI 应用', agent: 'Agent', model: '模型',
    'ai-pm': 'AI 产品', 'data-eval': '数据与评测', platform: '平台',
    sec: '安全合规', knowledge: '知识工程'
  };
  const PRI_ORDER = { P0: 0, P1: 1, P2: 2 };
  const PLAN_SIZE_NOTE = '模板人数是可跑起来的最小配置；组队画布按本项目工作流推导槽位，两者口径不同，实际编制取较大值并走预算审批。';

  const ICON_PATHS = {
    fde: '<path d="M4 20V9l8-5 8 5v11"/><path d="M9 20v-6h6v6"/><path d="M4 20h16"/>',
    app: '<rect x="3" y="4" width="18" height="14" rx="2.5"/><path d="M3 9h18M8 20h8"/>',
    agent: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
    model: '<path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9"/><circle cx="12" cy="12" r="2.2"/>',
    pm: '<path d="M6 4h9l4 4v12H6z"/><path d="M14 4v4h4M9 13h7M9 16h4"/>',
    eval: '<path d="M5 19V5M5 19h14"/><path d="m8 15 3-4 3 2 4-6"/><circle cx="18" cy="7" r="1.2"/>',
    platform: '<rect x="3" y="4" width="18" height="6" rx="1.6"/><rect x="3" y="14" width="18" height="6" rx="1.6"/><path d="M7 7h.01M7 17h.01"/>',
    sec: '<path d="M12 3 5 6v5c0 4.4 2.9 8.2 7 10 4.1-1.8 7-5.6 7-10V6l-7-3Z"/><path d="m9.2 12 2 2 3.8-4"/>',
    knowledge: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 5.5v16M8 7h8M8 11h6"/>'
  };

  let data = null;
  let state = null;
  let els = {};
  let lastError = null;

  /* ------------------------------------------------------------------ utils */
  const list = v => (Array.isArray(v) ? v : []);
  const num = v => { if (v == null || v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, m => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
  ));
  const safe = (v, fb = '—') => (v == null || v === '' ? fb : String(v));
  const fmtNum = v => { const x = num(v); return x == null ? '—' : x.toLocaleString('zh-CN'); };
  const fmt1 = (v, fb = '—') => { const x = num(v); return x == null ? fb : (Math.round(x * 10) / 10).toFixed(1); };
  const pct = (v, fb = '—') => { const x = num(v); return x == null ? fb : Math.round(clamp(x, 0, 1) * 100) + '%'; };
  const ratioPct = (v, fb = '—') => {
    const x = num(v); if (x == null) return fb;
    return (x >= 0 && x <= 1 ? Math.round(x * 100) : Math.round(x)) + '%';
  };
  const moneyWan = v => {
    const x = num(v); if (x == null || x === 0) return '—';
    return (Math.round(x / 10000 * 10) / 10).toFixed(1);
  };
  const gradeText = g => {
    if (!g) return '—';
    const a = safe(g.min, ''), b = safe(g.max, '');
    if (a && b) return a === b ? a : a + '–' + b;
    return a || b || '—';
  };
  const median = arr => {
    const xs = arr.filter(v => Number.isFinite(v)).sort((a, b) => a - b);
    if (!xs.length) return null;
    const m = Math.floor(xs.length / 2);
    return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
  };
  const colorOf = f => {
    const c = String((f && f.color) || '');
    return /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#0071e3';
  };
  const iconSvg = icon => '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICON_PATHS[icon] || ICON_PATHS.fde) + '</svg>';

  /* ----------------------------------------------------------------- entry */
  function getData() {
    const d = window.AI_TEAM;
    return d && typeof d === 'object' ? d : null;
  }
  function hasProjects(d) {
    return !!(d && Array.isArray(d.projects) && d.projects.length);
  }
  function moduleFromDetail(detail) {
    if (typeof detail === 'string') return detail;
    if (detail && typeof detail === 'object') return String(detail.module || detail.id || '');
    return '';
  }

  /* --------------------------------------------------------------- entities */
  function formById(id) { return list(data && data.forms).find(f => f && f.id === id) || null; }
  function formShort(id) {
    if (FORM_SHORT[id]) return FORM_SHORT[id];
    const f = formById(id);
    return f ? String(f.name || id).split(/\s+/)[0] : safe(id, '—');
  }
  function formName(id) { const f = formById(id); return f ? safe(f.name, id) : safe(id, '未命名形态'); }
  function teamFormById(id) { return list(data && data.teamForms).find(t => t && t.id === id) || null; }
  function projectNeeds(p) { return list(p && p.needs); }
  function candidatesFor(p, needId) {
    if (!p) return [];
    if (Array.isArray(p.candidates)) return p.candidates.filter(c => c && c.needId === needId);
    if (p.candidates && Array.isArray(p.candidates[needId])) return p.candidates[needId];
    return [];
  }
  function selectedCandidate(p, need) {
    const cs = candidatesFor(p, need && need.id);
    if (!cs.length) return null;
    const id = state && state.candidates[need.id];
    return cs.find(c => c && c.personId === id) || cs[0];
  }
  function currentProject() {
    if (!hasProjects(data)) return null;
    return data.projects.find(p => p && p.code === state.projectCode) || data.projects[0];
  }
  function teamFormOptions(p) {
    const all = list(data && data.teamForms);
    const ids = [];
    if (p) {
      if (p.recommendedTeamFormId) ids.push(p.recommendedTeamFormId);
      list(p.alternativeTeamFormIds).forEach(id => { if (!ids.includes(id)) ids.push(id); });
      if (ids.length < 3) all.forEach(t => { if (ids.length < 3 && t && !ids.includes(t.id)) ids.push(t.id); });
    } else {
      all.slice(0, 3).forEach(t => ids.push(t.id));
    }
    return ids.map(teamFormById).filter(Boolean).slice(0, 3);
  }
  function activeTeamForm(p) {
    const options = teamFormOptions(p);
    const found = options.find(t => t.id === state.teamFormId);
    return found || options[0] || null;
  }

  /* ------------------------------------------------------------------ state */
  function resetProjectState(p) {
    const wss = list(p && p.aiDecomp && p.aiDecomp.workstreams);
    state.expanded = new Set();
    wss.slice(0, 2).forEach((_, i) => state.expanded.add(String(i)));
    state.candidates = {};
    projectNeeds(p).forEach(need => {
      const cs = candidatesFor(p, need.id);
      if (cs.length) state.candidates[need.id] = cs[0].personId;
    });
    const options = teamFormOptions(p);
    const want = p && p.recommendedTeamFormId;
    state.teamFormId = (want && options.some(t => t.id === want)) ? want : (options[0] ? options[0].id : '');
  }
  function initState() {
    state = {
      projectCode: data.projects[0].code,
      typeFilter: 'all',
      priFilter: 'all',
      expanded: new Set(),
      candidates: {},
      teamFormId: '',
      gapFilter: 'all'
    };
    resetProjectState(currentProject());
  }

  /* --------------------------------------------------------------- skeletons */
  function shellHTML() {
    return '' +
      '<div class="ait-page">' +
        '<header class="ait-hero">' +
          '<p class="eyebrow">AI 人才组队 · 立项拆解 → 编队落地</p>' +
          '<h2>先判断这段活能不能被验证，再决定谁上。</h2>' +
          '<p class="ait-lede">把在管项目拆成可验收的工作流，再判断哪些活交给 AI、哪些人必须到场。<br>' +
          'FDE 适配度是规则评分，候选人匹配分只解释「为什么是他」，都不构成任职或录用结论。</p>' +
          '<div class="ait-kpis" id="aitKpis" aria-label="AI 组队关键指标"></div>' +
        '</header>' +

        '<section class="ait-workbench" id="aitWorkbench" aria-label="立项判断工作台">' +
          '<div class="ait-col ait-col-pool">' +
            '<div class="ait-panel">' +
              '<div class="ait-panel-head"><h3 class="ait-panel-title">项目池</h3><span class="ait-panel-count" id="aitProjectCount"></span></div>' +
              '<p class="ait-panel-note" id="aitPoolNote">按类型与优先级筛选，点选项目查看立项判断。</p>' +
              '<div class="ait-filter-bar">' +
                '<select class="ait-select" id="aitTypeFilter" aria-label="按项目类型筛选"></select>' +
                '<div class="ait-pri-chips" id="aitPriFilter" role="group" aria-label="按优先级筛选"></div>' +
              '</div>' +
              '<div class="ait-project-list" id="aitProjectList" role="list" aria-live="polite"></div>' +
            '</div>' +
          '</div>' +
          '<div class="ait-col ait-col-judge" id="aitJudge"></div>' +
          '<div class="ait-col ait-col-decomp" id="aitDecomp"></div>' +
        '</section>' +

        '<section class="ait-section" id="aitCanvasSection" aria-labelledby="aitCanvasTitle">' +
          '<div class="ait-section-head"><div class="ait-section-head-main">' +
            '<h3 class="ait-section-title" id="aitCanvasTitle">组队画布</h3>' +
            '<p class="ait-section-lede">每个槽位给 3–4 名候选人。换人会即时重算可用 FTE、月成本与缺口；右侧汇总是当前选择的结果，不是最终任命。</p>' +
          '</div></div>' +
          '<div class="ait-canvas"><div class="ait-slots" id="aitSlots"></div><aside id="aitSummary"></aside></div>' +
        '</section>' +

        '<section class="ait-section" id="aitPlanSection" aria-labelledby="aitPlanTitle">' +
          '<div class="ait-section-head"><div class="ait-section-head-main">' +
            '<h3 class="ait-section-title" id="aitPlanTitle">方案对比</h3>' +
            '<p class="ait-section-lede">推荐模板 + 2 个备选。切换方案会同步右侧汇总的成本、首价值与模板风险。</p>' +
            '<p class="ait-plan-caveat" id="aitPlanCaveat">模板人数是可跑起来的最小配置；组队画布按本项目工作流推导槽位，两者口径不同，实际编制取较大值并走预算审批。</p>' +
          '</div></div>' +
          '<div class="ait-plan" id="aitPlan"></div>' +
        '</section>' +

        '<section class="ait-section" id="aitForms" aria-labelledby="aitFormsTitle">' +
          '<div class="ait-section-head"><div class="ait-section-head-main">' +
            '<h3 class="ait-section-title" id="aitFormsTitle">九种 AI 形态，FDE 不是万能药。</h3>' +
            '<p class="ait-section-lede">只有需求不确定、需要现场共创、且能在 4 周左右验收的项目，才值得把 FDE 放到最前面。其余 8 种形态各有明确的误配场景，点名之前先看职责边界。</p>' +
          '</div><button type="button" class="ait-btn" data-act="open-first-form">查看 FDE 详情 →</button></div>' +
          '<div class="ait-forms-grid" id="aitFormsGrid"></div>' +
        '</section>' +

        '<section class="ait-section" id="aitGaps" aria-labelledby="aitGapsTitle">' +
          '<div class="ait-section-head"><div class="ait-section-head-main">' +
            '<h3 class="ait-section-title" id="aitGapsTitle">数据缺口：' + list(data.dataGaps).length + ' 条，先补 ' + Math.min(3, list(data.dataGaps).length) + ' 条。</h3>' +
            '<p class="ait-section-lede">缺什么、影响什么、拿什么证据、谁来补、补多久、补上解锁什么。优先级不是工作量排序，而是「不补就没法验证」的排序。</p>' +
          '</div></div>' +
          '<div id="aitGapSummary"></div>' +
          '<div class="ait-gap-filter" id="aitGapFilter" role="group" aria-label="按优先级筛选数据缺口"></div>' +
          '<div class="ait-gap-grid" id="aitGapList" aria-live="polite"></div>' +
        '</section>' +

        '<footer class="ait-note" id="aitNote"></footer>' +

        '<dialog class="ait-modal" id="aitFormDialog" aria-labelledby="aitFormDialogTitle">' +
          '<div class="ait-modal-head">' +
            '<div class="ait-modal-head-main"><p class="ait-modal-kicker">角色形态详情</p>' +
            '<h3 id="aitFormDialogTitle">形态</h3><p id="aitFormDialogSub"></p></div>' +
            '<button type="button" class="ait-modal-close" data-act="close-form" aria-label="关闭形态详情">×</button>' +
          '</div>' +
          '<div class="ait-modal-body" id="aitFormDialogBody"></div>' +
        '</dialog>' +
      '</div>';
  }

  function emptyHTML() {
    return '' +
      '<div class="ait-empty">' +
        '<p class="eyebrow">AI 人才组队</p>' +
        '<h2>数据还在路上。</h2>' +
        '<p>本模块读取 <code>window.AI_TEAM</code>。当前 <code>/data/ai-team-data.js</code> 尚未就绪，或 <code>projects</code> 为空，' +
        '所以先不渲染工作台。其他模块不受影响；数据到位后重新进入本页即可。</p>' +
        '<p class="ait-panel-note">失败原因不会写到 console，也不会阻塞导航。</p>' +
        '<button type="button" class="ait-btn ait-btn-primary" data-act="retry">重新尝试</button>' +
      '</div>';
  }

  function errorHTML() {
    return '' +
      '<div class="ait-empty">' +
        '<p class="eyebrow">AI 人才组队</p>' +
        '<h2>渲染没有完成。</h2>' +
        '<p>数据结构与契约不一致，页面已停在可读状态。请检查 <code>window.AI_TEAM</code> 的 <code>projects / needs / candidates</code> 字段。</p>' +
        '<button type="button" class="ait-btn" data-act="retry">重新尝试</button>' +
      '</div>';
  }

  /* ------------------------------------------------------------------- KPI */
  function kpiValues() {
    const k = (data && data.kpis) || {};
    const projects = list(data && data.projects);
    const forms = list(data && data.forms);
    const fde = projects.filter(p => p && p.fdeFit && (p.fdeFit.tone === 'strong' || p.fdeFit.tone === 'recommend')).length;
    const supply = forms.reduce((s, f) => s + (num(f && f.supply && f.supply.people) || 0), 0);
    const ttfv = projects.map(p => {
      const tf = teamFormById(p && p.recommendedTeamFormId);
      return tf && tf.ttfv ? num(tf.ttfv.max) ?? num(tf.ttfv.typical) : null;
    });
    return {
      projects: num(k.projectsInBoard) ?? projects.length,
      fde: num(k.fdeRecommended) ?? fde,
      supply: num(k.transferableSupply) ?? supply,
      scarce: num(k.scarceForms) ?? forms.filter(f => f && f.supply && (num(f.supply.people) || 0) < 10).length,
      scarceForms: scarceFormList(k, forms),
      ttfv: num(k.medianTtfvWeeks) ?? median(ttfv) ?? null,
      gapCount: k.gapCount || {}
    };
  }

  function scarceFormList(k, forms) {
    const byId = new Map(forms.map(f => [f && f.id, f]));
    const supplied = list(k.scarceFormIds).map(id => byId.get(id)).filter(Boolean);
    const pool = supplied.length ? supplied : forms.filter(f => f && f.supply && (num(f.supply.people) || 0) < 10);
    return pool.slice().sort((a, b) =>
      (num(a.supply && a.supply.people) || 0) - (num(b.supply && b.supply.people) || 0)
    ).slice(0, 3);
  }



  function renderKPIs() {
    if (!els.kpis) return;
    const v = kpiValues();
    const types = new Set(list(data.projects).map(p => p && p.type).filter(Boolean));
    const p0 = list(data.projects).filter(p => p && p.priority === 'P0').length;
    const items = [
      { label: '在管项目', value: fmtNum(v.projects), unit: '个', sub: '覆盖 ' + types.size + ' 类 · ' + p0 + ' 个 P0' },
      { label: '建议 FDE 编队', value: fmtNum(v.fde), unit: '个', sub: '强烈建议 + 建议' },
      { label: '可迁移供给', value: fmtNum(v.supply), unit: '人', sub: '9 形态技能代理合计' },
      { label: '稀缺形态', value: fmtNum(v.scarce), unit: '类', sub: v.scarceForms.length
          ? v.scarceForms.map(f => (FORM_SHORT[f.id] || String(f.name || f.id).replace(/工程师$/, '')) + ' ' +
              fmtNum(f.supply && f.supply.people) + ' 人').join(' / ')
          : '供给 <10 人的形态' },
      { label: '中位首价值周期', value: v.ttfv == null ? '—' : fmt1(v.ttfv, '—').replace('.0', ''), unit: '周', sub: '按推荐模板 P50' }
    ];
    els.kpis.innerHTML = items.map(it =>
      '<div class="ait-kpi">' +
        '<span class="ait-kpi-label">' + esc(it.label) + '</span>' +
        '<span class="ait-kpi-val">' + esc(it.value) + '<i>' + esc(it.unit) + '</i></span>' +
        '<span class="ait-kpi-sub">' + esc(it.sub) + '</span>' +
      '</div>'
    ).join('');
  }

  /* -------------------------------------------------------------- 项目筛选 */
  function filteredProjects() {
    return list(data && data.projects).filter(p => {
      if (!p) return false;
      if (state.typeFilter !== 'all' && p.type !== state.typeFilter) return false;
      if (state.priFilter !== 'all' && p.priority !== state.priFilter) return false;
      return true;
    });
  }

  function renderTypeOptions() {
    if (!els.typeFilter) return;
    const types = [];
    list(data.projects).forEach(p => { if (p && p.type && !types.includes(p.type)) types.push(p.type); });
    els.typeFilter.innerHTML = '<option value="all">全部类型</option>' +
      types.map(t => '<option value="' + esc(t) + '">' + esc(t) + '</option>').join('');
    els.typeFilter.value = state.typeFilter;
  }

  function renderPriChips() {
    if (!els.priFilter) return;
    const projects = list(data.projects);
    const counts = { all: projects.length, P0: 0, P1: 0, P2: 0 };
    projects.forEach(p => { if (p && counts[p.priority] != null) counts[p.priority] += 1; });
    els.priFilter.innerHTML = ['all', 'P0', 'P1', 'P2'].map(k => {
      const label = k === 'all' ? '全部' : k;
      return '<button type="button" class="ait-chip" data-pri-filter="' + k + '" aria-pressed="' +
        String(state.priFilter === k) + '">' + label + '<span class="ait-sr"> ' + counts[k] + ' 个</span></button>';
    }).join('');
  }

  function renderProjectList() {
    if (!els.projectList) return;
    const projects = filteredProjects();
    const total = list(data.projects).length;
    if (els.projectCount) els.projectCount.textContent = projects.length + ' / ' + total;
    if (els.poolNote) {
      const src = (data.meta && data.meta.counts && data.meta.counts.projects) || total;
      els.poolNote.textContent = '从 ' + fmtNum(src) + ' 个立项中筛出 ' + total + ' 个在管项目；分数为 FDE 适配度规则评分。';
    }
    if (!projects.length) {
      els.projectList.innerHTML = '<p class="ait-panel-note" style="margin:10px 2px">当前筛选下没有项目。换个类型或优先级试试。</p>';
      return;
    }
    els.projectList.innerHTML = projects.map(p => {
      const fit = p.fdeFit || {};
      const on = p.code === state.projectCode;
      return '<button type="button" class="ait-project" role="listitem" data-project-code="' + esc(p.code) + '" aria-pressed="' + String(on) + '">' +
        '<span class="ait-project-main">' +
          '<span class="ait-project-name">' + esc(safe(p.name, p.short || p.code)) + '</span>' +
          '<span class="ait-project-meta">' + esc(safe(p.type, '未分类')) + ' · ' + esc(safe(p.priority, '—')) + ' · ' + esc(safe(p.status, '—')) + '</span>' +
        '</span>' +
        '<span class="ait-score-badge" data-tone="' + esc(safe(fit.tone, 'optional')) + '" title="FDE 适配度 ' + esc(safe(fit.score, '—')) + ' 分">' +
          esc(safe(fit.score, '—')) + '<small>分</small>' +
        '</span>' +
      '</button>';
    }).join('');
  }

  /* ----------------------------------------------------------------- 判断卡 */
  function factChips(p) {
    const f = (p && p.facts) || {};
    const out = [];
    const missingTitle = '该项目无 PRJ18/PRJ09 记录';
    const add = (label, val, missing, warn) => {
      if (missing || val == null || val === '') {
        out.push('<span class="ait-fact is-missing" title="' + missingTitle + '">' + esc(label) +
          ' <b>—<i>（未接入）</i></b></span>');
        return;
      }
      out.push('<span class="ait-fact"' + (warn ? ' data-warn="1"' : '') + '>' + esc(label) + ' <b>' + esc(val) + '</b></span>');
    };
    const req = num(f.requirements);
    const reqDone = num(f.requirementsDone);
    const reqKnown = req != null && req > 0;
    add('需求完成', reqKnown && reqDone != null ? fmtNum(reqDone) + ' / ' + fmtNum(req) : null, !(reqKnown && reqDone != null));
    add('需求变更率', reqKnown && num(f.changeRate) != null ? ratioPct(f.changeRate) : null, !(reqKnown && num(f.changeRate) != null));

    const members = num(f.members);
    const actualFte = num(f.actualFte);
    // 同组样本全 0 时，0 表示「未接入」，不是「真的为 0」。
    const staffKnown = (members != null && members > 0) || (actualFte != null && actualFte > 0);
    add('实际 FTE', staffKnown && actualFte != null ? fmt1(actualFte) : null, !(staffKnown && actualFte != null));
    add('在项成员', staffKnown && members != null ? fmtNum(members) : null, !(staffKnown && members != null));
    if (f.health != null || f.healthLight) {
      add('项目健康度', f.health == null ? null : fmt1(f.health) + (f.healthLight ? ' · ' + f.healthLight : ''),
        f.health == null, f.healthLight === '红' || f.healthLight === '黄');
    }

    const milestones = num(f.milestones);
    const hitRate = num(f.milestoneHitRate);
    const msKnown = milestones != null && milestones > 0;
    add('里程碑命中率', msKnown && hitRate != null ? ratioPct(hitRate) : null, !(msKnown && hitRate != null));
    add('加班率', staffKnown && num(f.overtimeRate) != null ? ratioPct(f.overtimeRate) : null, !(staffKnown && num(f.overtimeRate) != null));
    return out.join('');
  }

  function renderJudge() {
    const p = currentProject();
    if (!p || !els.judge) return;
    const fit = p.fdeFit || {};
    const drivers = list(fit.drivers);
    const totalPoints = drivers.reduce((s, d) => s + (num(d.points) || 0), 0) || 1;
    const score = clamp(num(fit.score) || 0, 0, 100);
    const budget = p.budget == null ? '—' : (num(p.budget) ? moneyWan(p.budget) + ' 万' : '—');
    const months = (p.period && num(p.period.months)) || null;
    const orgName = (p.org && p.org.name) || '—';
    const period = p.period ? safe(p.period.start, '—') + '–' + safe(p.period.end, '—') : '—';

    els.judge.innerHTML = '' +
      '<article class="ait-panel" aria-labelledby="aitJudgeTitle">' +
        '<div class="ait-judge-head">' +
          '<div class="ait-judge-main">' +
            '<p class="ait-kicker">立项判断 · ' + esc(safe(p.type, '未分类')) + ' / ' + esc(safe(p.priority, '—')) + '</p>' +
            '<h3 class="ait-judge-title" id="aitJudgeTitle">' + esc(safe(p.name, p.code)) + '</h3>' +
            '<p class="ait-judge-sub">' + esc(orgName) + ' · ' + esc(period) + (months ? ' · ' + months + ' 个月' : '') +
              ' · 预算 ' + esc(budget) + ' · 规模 ' + esc(safe(p.scale, '—')) + ' · 风险 ' + esc(safe(p.risk, '—')) + '</p>' +
          '</div>' +
          '<div class="ait-score" data-tone="' + esc(safe(fit.tone, 'optional')) + '">' +
            '<b>' + esc(safe(fit.score, '—')) + '</b><span>FDE 适配度 / 100</span><i>' + esc(safe(fit.level, '未评级')) + '</i>' +
          '</div>' +
        '</div>' +
        '<div class="ait-meter" data-tone="' + esc(safe(fit.tone, 'optional')) + '" role="img" aria-label="FDE 适配度 ' + score + ' 分"><i style="width:' + score + '%"></i></div>' +
        '<p class="ait-driver-base">基础 30 分 + 8 项驱动加权 = ' + esc(safe(fit.score, '—')) + ' 分；每项都能解释到字段。</p>' +
        '<ul class="ait-drivers">' + drivers.map(d => {
          const pts = num(d.points) || 0;
          const w = Math.max(2, Math.round(pts / totalPoints * 100));
          return '<li class="ait-driver">' +
            '<span class="ait-driver-top"><span class="ait-driver-name">' + esc(safe(d.label, d.key)) + '</span>' +
              '<span class="ait-driver-pts">+' + pts + ' <i>· 权重 ' + Math.round((num(d.weight) || 0) * 100) + '%</i></span></span>' +
            '<span class="ait-driver-bar"><i style="width:' + w + '%"></i></span>' +
            '<span class="ait-driver-note">' + esc(safe(d.value, d.note || '—')) + (d.note ? ' · ' + esc(d.note) : '') + '</span>' +
          '</li>';
        }).join('') + '</ul>' +
        (fit.verdict ? '<p class="ait-verdict"><b>判断：</b>' + esc(fit.verdict) + '</p>' : '') +
        (list(fit.counterpoints).length ? '<ul class="ait-counter" aria-label="反方证据">' +
          list(fit.counterpoints).map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>' : '') +
        '<div class="ait-facts">' + factChips(p) + '</div>' +
      '</article>';
  }

  /* ----------------------------------------------------------------- 拆解 */
  function renderDecomp() {
    const p = currentProject();
    if (!p || !els.decomp) return;
    const ai = p.aiDecomp || {};
    const wss = list(ai.workstreams);
    const allTasks = wss.reduce((s, w) => s + list(w && w.tasks).length, 0);
    const totalFte = wss.reduce((s, w) => s + list(w && w.tasks).reduce((x, t) => x + (num(t && t.fte) || 0), 0), 0);
    const allOpen = wss.length > 0 && wss.every((_, i) => state.expanded.has(String(i)));

    const body = wss.length ? wss.map((ws, i) => {
      const open = state.expanded.has(String(i));
      const tasks = list(ws.tasks);
      const fte = tasks.reduce((s, t) => s + (num(t && t.fte) || 0), 0);
      return '<article class="ait-ws" data-ws="' + i + '" data-open="' + (open ? '1' : '0') + '">' +
        '<h4 style="margin:0">' +
          '<button type="button" class="ait-ws-head" data-act="toggle-ws" data-ws="' + i + '" aria-expanded="' + String(open) + '" aria-controls="aitWsb' + i + '">' +
            '<span class="ait-ws-idx">' + String(i + 1).padStart(2, '0') + '</span>' +
            '<span class="ait-ws-name">' + esc(safe(ws.name, '工作流 ' + (i + 1))) + '</span>' +
            '<span class="ait-ws-meta">' + tasks.length + ' 任务 · ' + fmt1(fte).replace('.0', '') + ' FTE</span>' +
            '<span class="ait-chev" aria-hidden="true">▾</span>' +
          '</button>' +
        '</h4>' +
        '<div class="ait-ws-body" id="aitWsb' + i + '"' + (open ? '' : ' hidden') + '>' +
          '<p class="ait-ws-obj">' + (ws.objective ? '<b>目标：</b>' + esc(ws.objective) + ' ' : '') +
            (ws.deliverable ? '<b>交付：</b>' + esc(ws.deliverable) : '') + '</p>' +
          '<ul class="ait-tasks">' + tasks.map(t => taskHTML(t)).join('') + '</ul>' +
        '</div>' +
      '</article>';
    }).join('') : '<p class="ait-panel-note">拆解尚未生成。</p>';

    els.decomp.innerHTML = '' +
      '<div class="ait-panel">' +
        '<div class="ait-panel-head"><h3 class="ait-panel-title">AI 拆解</h3>' +
          '<span class="ait-conf">置信 ' + esc(safe(ai.confidence, '中')) + '</span></div>' +
        '<p class="ait-decomp-summary">' + esc(safe(ai.summary, '把项目拆成工作流后，逐项标注 AI 可承担比例与形态。')) + '</p>' +
        (list(ai.assumptions).length ? '<ul class="ait-assumptions">' +
          list(ai.assumptions).map(a => '<li>' + esc(a) + '</li>').join('') + '</ul>' : '') +
        '<div class="ait-decomp-tools">' +
          '<span>' + wss.length + ' 个工作流 · ' + allTasks + ' 项任务 · ' + fmt1(totalFte).replace('.0', '') + ' FTE</span>' +
          '<button type="button" class="ait-btn ait-btn-sm" data-act="toggle-all" aria-pressed="' + String(allOpen) + '">' +
            (allOpen ? '全部收起' : '全部展开') + '</button>' +
        '</div>' +
        '<div class="ait-ws-list">' + body + '</div>' +
      '</div>';
  }

  function taskHTML(t) {
    const lev = safe(t.aiLeverage, '低');
    const share = num(t.aiShare);
    const skills = list(t.skills);
    const meta = [];
    if (share != null) meta.push('AI 承担 <b>' + Math.round(clamp(share, 0, 1) * 100) + '%</b>');
    meta.push('形态 <b>' + esc(formShort(t.formId)) + '</b>');
    if (t.fte != null) meta.push('<b>' + fmt1(t.fte).replace('.0', '') + '</b> FTE');
    if (t.source) meta.push('来源 <b>' + esc(t.source === 'PRJ18' ? '真实需求' : t.source) + '</b>');
    if (t.storyPoints != null) meta.push(esc(t.storyPoints) + ' 点');
    return '<li class="ait-task">' +
      '<div class="ait-task-top"><span class="ait-task-name">' + esc(safe(t.name, '未命名任务')) + '</span>' +
        '<span class="ait-lev" data-lev="' + esc(lev) + '">' + esc(lev) + '杠杆</span></div>' +
      '<div class="ait-task-meta">' + meta.join('<span aria-hidden="true">·</span>') + '</div>' +
      (skills.length ? '<div class="ait-skills">' + skills.map(s =>
        '<span class="ait-skill">' + esc(safe(s.name, s.code)) + '<i>L' + esc(safe(s.level, '—')) + '</i></span>'
      ).join('') + '</div>' : '') +
    '</li>';
  }

  function syncAccordions() {
    if (!els.decomp) return;
    const p = currentProject();
    const wss = list(p && p.aiDecomp && p.aiDecomp.workstreams);
    els.decomp.querySelectorAll('.ait-ws').forEach(art => {
      const i = String(art.dataset.ws);
      const open = state.expanded.has(i);
      art.dataset.open = open ? '1' : '0';
      const btn = art.querySelector('.ait-ws-head');
      const body = art.querySelector('.ait-ws-body');
      if (btn) btn.setAttribute('aria-expanded', String(open));
      if (body) body.hidden = !open;
    });
    const allOpen = wss.length > 0 && wss.every((_, i) => state.expanded.has(String(i)));
    const toggle = els.decomp.querySelector('[data-act="toggle-all"]');
    if (toggle) {
      toggle.textContent = allOpen ? '全部收起' : '全部展开';
      toggle.setAttribute('aria-pressed', String(allOpen));
    }
  }

  /* ----------------------------------------------------------------- 画布 */
  function slotHTML(p, need) {
    const cs = candidatesFor(p, need.id);
    const selected = state.candidates[need.id];
    const must = list(need.mustSkills);
    return '<article class="ait-slot" data-need="' + esc(need.id) + '">' +
      '<header class="ait-slot-head">' +
        '<span class="ait-slot-form">' + esc(formShort(need.formId)) + '</span>' +
        '<h4 class="ait-slot-title">' + esc(safe(need.title, formName(need.formId))) + '</h4>' +
        '<span class="ait-slot-pri" data-pri="' + esc(safe(need.priority, '可选')) + '">' + esc(safe(need.priority, '可选')) + '</span>' +
      '</header>' +
      '<p class="ait-slot-meta">' + esc(gradeText(need.grade)) + ' · <b>' + fmt1(need.fte).replace('.0', '') + ' FTE</b>' +
        (must.length ? ' · 必备：' + must.map(s => esc(safe(s.name, s.code))).join(' / ') : '') + '</p>' +
      '<div class="ait-cands" role="group" aria-label="' + esc(safe(need.title, '槽位')) + '候选人">' +
        (cs.length ? cs.map(c => candidateHTML(need, c, selected)).join('') :
          '<p class="ait-slot-meta" style="margin:2px">暂无可匹配候选人：这一槽位需要先补岗位序列或外部人才池。</p>') +
      '</div>' +
    '</article>';
  }

  function candidateHTML(need, c, selected) {
    const on = selected === c.personId;
    const reasons = list(c.reasons);
    const gaps = list(c.gaps);
    const unobs = list(c.unobservable);
    return '<button type="button" class="ait-cand" data-cand-need="' + esc(need.id) + '" data-cand-id="' + esc(c.personId) + '" aria-pressed="' + String(on) + '">' +
      '<span class="ait-cand-head"><span class="ait-cand-name">' + esc(safe(c.name, c.personId)) + '</span>' +
        '<span class="ait-cand-fit" title="匹配分（0.55 技能代理 + 0.15 职级 + 0.10 组织邻近 + 0.20 可用性）">' + esc(safe(c.fit, '—')) + ' 分</span></span>' +
      '<span class="ait-cand-role">' + esc(safe(c.position, '—')) + ' · ' + esc(safe(c.grade, '—')) + ' · ' + esc(safe(c.city, '—')) +
        (c.deptNear ? ' · 组织邻近' : '') + '</span>' +
      '<span class="ait-cand-stats"><i>技能覆盖 <b>' + pct(c.coverage) + '</b></i><i>可用性 <b>' + pct(c.availability) + '</b></i><i>' + esc(safe(c.status, '状态未知')) + '</i></span>' +
      (reasons.length ? '<span class="ait-cand-reasons">' + reasons.map(r => '<em>' + esc(r) + '</em>').join('') + '</span>' : '') +
      (gaps.length ? '<span class="ait-cand-gaps">缺：' + gaps.map(esc).join('；') + '</span>' : '') +
      (unobs.length ? '<span class="ait-cand-unobs">不可观测：' + unobs.map(esc).join('、') + '</span>' : '') +
    '</button>';
  }

  function computeSummary() {
    const p = currentProject();
    const needs = projectNeeds(p);
    let heads = 0, planFte = 0, availFte = 0, gapCount = 0, unobs = 0;
    needs.forEach(need => {
      const fte = num(need.fte);
      const f = fte == null ? 1 : fte;
      heads += 1;
      planFte += f;
      const c = selectedCandidate(p, need);
      const av = c ? num(c.availability) : null;
      availFte += f * clamp(av == null ? 1 : av, 0, 1);
      gapCount += list(c && c.gaps).length;
      unobs += list(c && c.unobservable).length;
    });
    const tf = activeTeamForm(p);
    const tfFte = (tf && num(tf.fte)) || planFte || 1;
    const cost = tf && num(tf.monthlyCostWan) != null ? num(tf.monthlyCostWan) * (availFte / tfFte) : null;
    const ttfv = tf && tf.ttfv
      ? fmt1(tf.ttfv.min, '—').replace('.0', '') + '–' + fmt1(tf.ttfv.max, '—').replace('.0', '') + ' ' + safe(tf.ttfv.unit, '周')
      : '—';
    return { p, tf, heads, planFte, availFte, cost, ttfv, gapCount, unobs, risks: list(tf && tf.risks).length };
  }

  function renderCanvas() {
    const p = currentProject();
    if (!p || !els.slots) return;
    els.slots.innerHTML = projectNeeds(p).length
      ? projectNeeds(p).map(need => slotHTML(p, need)).join('')
      : '<div class="ait-panel"><p class="ait-panel-note" style="margin:0">该项目还没有角色槽位。</p></div>';
    renderSummary();
  }

  function renderSummary() {
    if (!els.summary) return;
    const s = computeSummary();
    const tf = s.tf;
    els.summary.innerHTML = '' +
      '<div class="ait-summary" id="aitSummaryCard" aria-live="polite">' +
        '<div class="ait-summary-head"><h4>当前编队</h4><span>' + esc(tf ? tf.name : '未选方案') +
          (tf ? '<br>' + esc(safe(tf.costBand, '—')) + '成本带' : '') + '</span></div>' +
        '<div class="ait-summary-grid">' +
          '<div class="ait-sum-item"><span class="ait-sum-label">人数</span><span class="ait-sum-val" data-sum="heads">' + s.heads + '<i>人</i></span></div>' +
          '<div class="ait-sum-item is-accent"><span class="ait-sum-label">可用 FTE</span><span class="ait-sum-val" data-sum="fte">' + fmt1(s.availFte) + '<i>/ 编制 ' + fmt1(s.planFte) + '</i></span></div>' +
          '<div class="ait-sum-item is-accent"><span class="ait-sum-label">月成本</span><span class="ait-sum-val" data-sum="cost">' + (s.cost == null ? '—' : fmt1(s.cost)) + '<i>万元</i></span></div>' +
          '<div class="ait-sum-item"><span class="ait-sum-label">首价值</span><span class="ait-sum-val" data-sum="ttfv">' + esc(s.ttfv) + '</span></div>' +
          '<div class="ait-sum-item"><span class="ait-sum-label">风险</span><span class="ait-sum-val" data-sum="risk">' + esc(safe(s.p && s.p.risk, '—')) + '<i>' + s.risks + ' 条模板风险</i></span></div>' +
          '<div class="ait-sum-item" title="所选候选人的能力缺口与不可观测项聚合，不是 sandbox FTE 缺口"><span class="ait-sum-label">候选缺口</span><span class="ait-sum-val" data-sum="gaps">' + s.gapCount + '<i>条 · 不可观测 ' + s.unobs + '</i></span></div>' +
        '</div>' +
        '<p class="ait-summary-note">可用 FTE = Σ 槽位 FTE × 候选可用性。月成本 = 方案模板月成本 × 可用 FTE / 模板 FTE，是演示折算，不是个人级成本；准确单位经济需补 PRJ08 职级费率与 AI 用量。</p>' +
      '</div>';
  }

  /* --------------------------------------------------------------- 方案对比 */
  function renderPlan() {
    const p = currentProject();
    if (!p || !els.plan) return;
    const forms = teamFormOptions(p);
    if (!forms.length) {
      els.plan.innerHTML = '<div class="ait-panel"><p class="ait-panel-note" style="margin:0">组队模板尚未就绪。</p></div>';
      return;
    }
    const tabs = forms.map(tf =>
      '<button type="button" class="ait-plan-tab" role="tab" data-team-form="' + esc(tf.id) + '" aria-selected="' +
        String(state.teamFormId === tf.id) + '">' + esc(safe(tf.name, tf.id)) +
        '<small>' + (tf.id === p.recommendedTeamFormId ? '推荐' : '备选') + '</small></button>'
    ).join('');
    const rows = forms.map(tf => {
      const active = state.teamFormId === tf.id;
      const size = (tf.size && tf.size.typical) || (num(tf.fte) || 0) || '—';
      const ttfv = tf.ttfv ? fmt1(tf.ttfv.min, '—').replace('.0', '') + '–' + fmt1(tf.ttfv.max, '—').replace('.0', '') + ' ' + safe(tf.ttfv.unit, '周') : '—';
      return '<tr data-active="' + String(active) + '">' +
        '<td><span class="ait-plan-name">' + esc(safe(tf.name, tf.id)) + '</span>' +
          '<span class="ait-plan-tag' + (tf.id === p.recommendedTeamFormId ? '' : ' is-alt') + '">' +
          (tf.id === p.recommendedTeamFormId ? '推荐方案' : '备选方案') + '</span></td>' +
        '<td class="ait-plan-num">' + esc(size) + ' 人</td>' +
        '<td class="ait-plan-num">' + fmt1(tf.fte).replace('.0', '') + '</td>' +
        '<td class="ait-plan-num">' + fmt1(tf.monthlyCostWan) + ' 万</td>' +
        '<td class="ait-plan-num">' + esc(ttfv) + '</td>' +
        '<td>' + esc(safe(tf.fitWhen, '—')) + '<span class="ait-plan-fit">不适合：' + esc(safe(tf.notFit, '—')) + '</span></td>' +
        '<td>' + esc(safe(list(tf.risks)[0], '—')) + '</td>' +
        '<td class="ait-plan-use">' +
          (active ? '<span class="ait-plan-tag">当前方案</span>' :
            '<button type="button" class="ait-btn ait-btn-sm" data-team-form="' + esc(tf.id) + '">选用</button>') +
        '</td>' +
      '</tr>';
    }).join('');
    els.plan.innerHTML = '' +
      '<div class="ait-plan-tabs" role="tablist" aria-label="组队方案">' + tabs + '</div>' +
      '<div class="ait-table-wrap" tabindex="0" role="region" aria-label="方案对比表，可横向滚动">' +
        '<table class="ait-plan-table" aria-describedby="aitPlanCaveat">' +
          '<thead><tr><th scope="col">方案</th>' +
            '<th scope="col">模板人数 <span class="ait-info" tabindex="0" role="img" aria-label="' + esc(PLAN_SIZE_NOTE) + '" title="' + esc(PLAN_SIZE_NOTE) + '">i</span></th>' +
            '<th scope="col">模板 FTE</th>' +
            '<th scope="col">月成本</th><th scope="col">首价值</th><th scope="col">适用与边界</th>' +
            '<th scope="col">主要风险</th><th scope="col"><span class="ait-sr">操作</span></th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>';
  }

  /* --------------------------------------------------------------- 九形态 */
  function formCardHTML(f) {
    const supply = f.supply || {};
    const scarcity = f.scarcity || {};
    const caps = list(f.capabilities).slice(0, 3);
    const color = colorOf(f);
    if (f.id === 'fde') {
      return '<button type="button" class="ait-form-card ait-form-fde" data-form-id="' + esc(f.id) + '" data-form="fde" aria-haspopup="dialog" aria-controls="aitFormDialog">' +
        '<span class="ait-form-fde-main">' +
          '<span class="ait-form-card-top"><span class="ait-form-glyph">' + iconSvg(f.icon || 'fde') + '</span>' +
            '<span class="ait-form-tag">最稀缺 · 前置交付</span></span>' +
          '<span class="ait-form-name">' + esc(safe(f.name, 'FDE')) + '</span>' +
          '<span class="ait-form-en">' + esc(safe(f.en, 'Forward Deployed Engineer')) + '</span>' +
          '<span class="ait-form-tagline">' + esc(safe(f.tagline, f.mission || '')) + '</span>' +
          '<span class="ait-form-nums">' +
            '<i><b>' + fmtNum(supply.people) + '</b>人可迁移</i>' +
            '<i>稀缺度 <b>' + esc(safe(scarcity.level, '—')) + '</b></i>' +
            '<i>平均覆盖 <b>' + pct(supply.coverageAvg) + '</b></i>' +
            '<i>职级 <b>' + esc(gradeText(f.grade)) + '</b></i>' +
          '</span>' +
          '<span class="ait-form-foot">打开职责、能力权重与常见误配 →</span>' +
        '</span>' +
        '<span class="ait-form-fde-side">' +
          '<span class="ait-form-side-label">为什么排第一</span>' +
          '<span class="ait-form-side-lead">它不是更贵的实施顾问，而是把「需求、数据、评测、验收」带到客户现场的那个人。</span>' +
          '<span class="ait-form-caps">' + caps.map(c =>
            '<span>' + esc(safe(c.name, c.code)) + ' ' + Math.round((num(c.weight) || 0) * 100) + '%</span>'
          ).join('') + '</span>' +
          (list(f.misfit).length ? '<span class="ait-form-misfit"><b>常见误配：</b>' + esc(list(f.misfit)[0]) + '</span>' : '') +
        '</span>' +
      '</button>';
    }
    return '<button type="button" class="ait-form-card" data-form-id="' + esc(f.id) + '" data-form="' + esc(f.icon || '') + '" aria-haspopup="dialog" aria-controls="aitFormDialog">' +
      '<span class="ait-form-card-top">' +
        '<span class="ait-form-glyph">' + iconSvg(f.icon) + '</span>' +
        '<span class="ait-form-tag">' + esc(safe(scarcity.level, '—')) + '稀缺</span>' +
      '</span>' +
      '<span class="ait-form-name">' + esc(safe(f.name, f.id)) + '</span>' +
      '<span class="ait-form-en">' + esc(safe(f.en, '')) + '</span>' +
      '<span class="ait-form-tagline">' + esc(safe(f.tagline, f.mission || '')) + '</span>' +
      '<span class="ait-form-nums">' +
        '<i><b>' + fmtNum(supply.people) + '</b>人供给</i>' +
        '<i>覆盖 <b>' + pct(supply.coverageAvg) + '</b></i>' +
        '<i><span class="ait-form-dot" style="background:' + color + '"></span></i>' +
      '</span>' +
      '<span class="ait-form-foot">职责 / 能力 / 误配 →</span>' +
    '</button>';
  }

  function renderForms() {
    if (!els.formsGrid) return;
    const forms = list(data.forms);
    if (!forms.length) {
      els.formsGrid.innerHTML = '<div class="ait-panel"><p class="ait-panel-note" style="margin:0">形态图鉴未就绪。</p></div>';
      return;
    }
    const ordered = forms.slice().sort((a, b) => (a.id === 'fde' ? -1 : b.id === 'fde' ? 1 : 0));
    els.formsGrid.innerHTML = ordered.map(formCardHTML).join('');
  }

  function openForm(id) {
    const f = formById(id);
    if (!f || !els.dialog) return;
    const supply = f.supply || {};
    const scarcity = f.scarcity || {};
    const caps = list(f.capabilities);
    const resp = list(f.responsibilities);
    const unobs = list(f.unobservable);
    const deliv = list(f.deliverables);
    const metrics = list(f.metrics);
    const misfit = list(f.misfit);
    const interfaces = f.interfaces || {};

    els.dialogTitle.textContent = safe(f.name, id);
    els.dialogSub.textContent = [f.en, f.tagline].filter(Boolean).join(' · ') || '';
    els.dialogBody.innerHTML = '' +
      '<div class="ait-modal-grid">' +
        '<div class="ait-modal-block is-full"><h4>一句话使命</h4><p>' + esc(safe(f.mission, f.tagline || '—')) + '</p></div>' +
        '<div class="ait-modal-block"><h4>职责</h4><ul>' +
          (resp.length ? resp.map(r => '<li>' + esc(r) + '</li>').join('') : '<li>—</li>') + '</ul></div>' +
        '<div class="ait-modal-block"><h4>能力权重（61 技能代理）</h4>' +
          (caps.length ? caps.map(c =>
            '<div class="ait-cap"><b>' + esc(safe(c.name, c.code)) + '</b><span>' +
              Math.round((num(c.weight) || 0) * 100) + '% · ≥L' + esc(safe(c.minLevel, '—')) + '</span></div>'
          ).join('') : '<p>—</p>') +
        '</div>' +
        '<div class="ait-modal-block"><h4>交付物</h4><ul>' +
          (deliv.length ? deliv.map(d => '<li>' + esc(d) + '</li>').join('') : '<li>—</li>') + '</ul></div>' +
        '<div class="ait-modal-block"><h4>度量</h4><div class="ait-modal-metrics">' +
          (metrics.length ? metrics.map(m => '<div class="ait-metric"><b>' + esc(safe(m.name, '—')) + '</b>' + esc(safe(m.target, '—')) + '</div>').join('') : '<p>—</p>') +
        '</div></div>' +
        '<div class="ait-modal-block"><h4>接口</h4><p><b style="color:var(--ait-ink2)">向上：</b>' + esc(safe(interfaces.up, '—')) +
          '<br><b style="color:var(--ait-ink2)">向下：</b>' + esc(safe(interfaces.down, '—')) + '</p></div>' +
        '<div class="ait-modal-block"><h4>公司暂时测不到的能力</h4><ul>' +
          (unobs.length ? unobs.map(u => '<li>' + esc(u) + '</li>').join('') : '<li>—</li>') + '</ul></div>' +
        '<div class="ait-modal-block is-full"><h4>常见误配</h4><ul class="ait-modal-misfit">' +
          (misfit.length ? misfit.map(m => '<li>' + esc(m) + '</li>').join('') : '<li>—</li>') + '</ul></div>' +
      '</div>' +
      '<div class="ait-modal-meta">' +
        '<span>可迁移供给 <b>' + fmtNum(supply.people) + '</b> 人</span>' +
        '<span>认证级 <b>' + fmtNum(supply.certified) + '</b> 人</span>' +
        '<span>平均覆盖 <b>' + pct(supply.coverageAvg) + '</b></span>' +
        '<span>稀缺度 <b>' + esc(safe(scarcity.level, '—')) + '</b></span>' +
        '<span>职级带 <b>' + esc(gradeText(f.grade)) + '</b></span>' +
        (list(scarcity.closestRoles).length ? '<span>最接近岗位 <b>' + esc(list(scarcity.closestRoles).join(' / ')) + '</b></span>' : '') +
      '</div>' +
      (scarcity.note ? '<p class="ait-summary-note" style="margin-top:10px">' + esc(scarcity.note) + '</p>' : '');

    if (typeof els.dialog.showModal === 'function') {
      if (!els.dialog.open) els.dialog.showModal();
    } else {
      els.dialog.setAttribute('open', '');
    }
  }

  function closeForm() {
    if (!els.dialog) return;
    if (typeof els.dialog.close === 'function' && els.dialog.open) els.dialog.close();
    else els.dialog.removeAttribute('open');
  }

  /* --------------------------------------------------------------- 数据缺口 */
  function sortedGaps() {
    return list(data.dataGaps).slice().sort((a, b) =>
      (PRI_ORDER[a && a.priority] == null ? 9 : PRI_ORDER[a.priority]) -
      (PRI_ORDER[b && b.priority] == null ? 9 : PRI_ORDER[b.priority])
    );
  }

  function renderGapSummary() {
    if (!els.gapSummary) return;
    const gaps = sortedGaps();
    const top = gaps.slice(0, 3);
    const p0 = gaps.filter(g => g && g.priority === 'P0');
    const restP0 = p0.slice(3);
    const restNote = restP0.length
      ? 'P0 共 ' + p0.length + ' 条；余下 ' + restP0.length + ' 条（' +
        restP0.map(g => esc(safe(g.area, '未分类'))).join('、') + '）见下方清单，不列入先补。'
      : '';
    els.gapSummary.innerHTML = '' +
      '<div class="ait-gap-summary">' +
        '<div><h4>先补这 ' + Math.min(3, gaps.length) + ' 条</h4><ol class="ait-gap-first">' +
          (top.length ? top.map(g =>
            '<li><span><b>' + esc(safe(g.area, '未分类')) + '</b>' + esc(safe(g.missing, '')) + '</span></li>'
          ).join('') : '<li><span>缺口清单尚未就绪。</span></li>') +
        '</ol></div>' +
        '<p class="ait-gap-reason"><b>顺序理由：</b>没有 AI 岗位族，九种形态只能停留在技能代理；没有 AI 技能标签，' +
        '可迁移供给无法按技能代理核算；没有任务级 WBS，组队只能按角色而不能按任务。这三条补齐前，本页匹配分只用于排序与解释，不构成任职结论。' +
        restNote + '</p>' +
      '</div>';
  }

  function renderGapFilter() {
    if (!els.gapFilter) return;
    const counts = { all: 0, P0: 0, P1: 0, P2: 0 };
    list(data.dataGaps).forEach(g => { if (g && counts[g.priority] != null) counts[g.priority] += 1; });
    counts.all = list(data.dataGaps).length;
    els.gapFilter.innerHTML = ['all', 'P0', 'P1', 'P2'].map(k =>
      '<button type="button" class="ait-chip" data-gap-filter="' + k + '" aria-pressed="' + String(state.gapFilter === k) + '">' +
        (k === 'all' ? '全部' : k) + '<small>' + counts[k] + '</small></button>'
    ).join('');
  }

  function gapCardHTML(g) {
    const enables = list(g.enables);
    return '<article class="ait-gap-card" data-gap-id="' + esc(g.id) + '" data-pri="' + esc(safe(g.priority, 'P2')) + '">' +
      '<header class="ait-gap-head">' +
        '<span class="ait-pri" data-pri="' + esc(safe(g.priority, 'P2')) + '">' + esc(safe(g.priority, 'P2')) + '</span>' +
        '<span class="ait-gap-area">' + esc(safe(g.area, '未分类')) + '</span>' +
        '<span class="ait-gap-effort">' + esc(safe(g.effort, '—')) + '</span>' +
      '</header>' +
      '<h4 class="ait-gap-missing">' + esc(safe(g.missing, '—')) + '</h4>' +
      '<dl class="ait-gap-rows">' +
        '<div class="ait-gap-row"><dt>影响</dt><dd>' + esc(safe(g.impact, '—')) + '</dd></div>' +
        '<div class="ait-gap-row"><dt>证据</dt><dd>' + esc(safe(g.evidence, '—')) + '</dd></div>' +
        '<div class="ait-gap-row"><dt>怎么补</dt><dd>' + esc(safe(g.fix, '—')) + '</dd></div>' +
      '</dl>' +
      '<div class="ait-gap-foot"><span>谁补 <b>' + esc(safe(g.owner, '—')) + '</b></span>' +
        (enables.length ? '<span class="ait-enables">解锁 ' + enables.map(e => '<span>' + esc(e) + '</span>').join('') + '</span>' : '') +
      '</div>' +
    '</article>';
  }

  function renderGapList() {
    if (!els.gapList) return;
    const gaps = sortedGaps().filter(g => state.gapFilter === 'all' || (g && g.priority === state.gapFilter));
    els.gapList.innerHTML = gaps.length
      ? gaps.map(gapCardHTML).join('')
      : '<div class="ait-panel"><p class="ait-panel-note" style="margin:0">该优先级下没有缺口。</p></div>';
  }

  function renderGaps() {
    renderGapSummary();
    renderGapFilter();
    renderGapList();
  }

  /* --------------------------------------------------------------- 底部口径 */
  function renderNote() {
    if (!els.note) return;
    const meta = data.meta || {};
    const formulas = meta.formulas || {};
    const sources = list(meta.sources);
    const notes = list(meta.notes);
    const formulaRows = [
      ['FDE 适配度', formulas.fdeFit],
      ['候选人匹配分', formulas.candidateFit],
      ['可迁移供给', formulas.supply],
      ['沙盘增配', formulas.sandboxUpgrade]
    ].filter(r => r[1]);
    els.note.innerHTML = '' +
      '<p><b>口径：</b>' + esc(safe(meta.disclaimer, '演示数据：项目与人员均为项目内模拟数据，不指向真实个人。')) + '</p>' +
      '<p><b>快照：</b>' + esc(safe(meta.asOf, '—')) + ' · 在册 ' +
        fmtNum(meta.counts && meta.counts.people) + ' 人 · 立项池 ' + fmtNum(meta.counts && meta.counts.projects) +
        ' 个 · 本页呈现 ' + fmtNum(list(data.projects).length) + ' 个在管项目；不读取实时台账。</p>' +
      (formulaRows.length ? '<details><summary>公式与代理指标（点开）</summary><ul class="ait-note-formulas">' +
        formulaRows.map(r => '<li><b>' + esc(r[0]) + '</b>' + esc(r[1]) + '</li>').join('') +
        '</ul>' +
        (sources.length ? '<ul class="ait-note-sources">' + sources.map(s =>
          '<li>' + esc(safe(s.label, s.key)) + ' · ' + esc(safe(s.detail, '')) + (s.rows != null ? ' · ' + fmtNum(s.rows) + ' 行' : '') + '</li>'
        ).join('') + '</ul>' : '') +
        '</details>' : '') +
      (notes.length ? '<p>' + notes.map(esc).join(' ') + '</p>' : '');
  }

  /* ------------------------------------------------------------------ render */
  function cacheEls() {
    els = {
      root: els.root,
      kpis: document.getElementById('aitKpis'),
      projectCount: document.getElementById('aitProjectCount'),
      poolNote: document.getElementById('aitPoolNote'),
      typeFilter: document.getElementById('aitTypeFilter'),
      priFilter: document.getElementById('aitPriFilter'),
      projectList: document.getElementById('aitProjectList'),
      judge: document.getElementById('aitJudge'),
      decomp: document.getElementById('aitDecomp'),
      slots: document.getElementById('aitSlots'),
      summary: document.getElementById('aitSummary'),
      plan: document.getElementById('aitPlan'),
      formsGrid: document.getElementById('aitFormsGrid'),
      gapSummary: document.getElementById('aitGapSummary'),
      gapFilter: document.getElementById('aitGapFilter'),
      gapList: document.getElementById('aitGapList'),
      note: document.getElementById('aitNote'),
      dialog: document.getElementById('aitFormDialog'),
      dialogTitle: document.getElementById('aitFormDialogTitle'),
      dialogSub: document.getElementById('aitFormDialogSub'),
      dialogBody: document.getElementById('aitFormDialogBody')
    };
  }

  function renderOnce(root) {
    data = getData();
    root.innerHTML = shellHTML();
    els.root = root;
    cacheEls();
    initState();
    renderKPIs();
    renderTypeOptions();
    renderPriChips();
    renderProjectList();
    renderJudge();
    renderDecomp();
    renderCanvas();
    renderPlan();
    renderForms();
    renderGaps();
    renderNote();
  }

  /* ----------------------------------------------------------------- events */
  function selectProject(code) {
    if (!code || code === state.projectCode) return;
    const p = list(data.projects).find(x => x && x.code === code);
    if (!p) return;
    state.projectCode = code;
    resetProjectState(p);
    renderProjectList();
    renderJudge();
    renderDecomp();
    renderCanvas();
    renderPlan();
  }

  function selectCandidate(needId, personId) {
    const p = currentProject();
    if (!p) return;
    const cs = candidatesFor(p, needId);
    if (!cs.some(c => c && c.personId === personId)) return;
    state.candidates[needId] = personId;
    if (els.slots) {
      els.slots.querySelectorAll('.ait-cand').forEach(btn => {
        if (btn.dataset.candNeed === needId) {
          btn.setAttribute('aria-pressed', String(btn.dataset.candId === personId));
        }
      });
    }
    renderSummary();
  }

  function selectTeamForm(id) {
    const p = currentProject();
    if (!p || !id) return;
    if (!teamFormOptions(p).some(t => t.id === id)) return;
    if (state.teamFormId === id) return;
    state.teamFormId = id;
    renderPlan();
    renderSummary();
  }

  function toggleAllWorkstreams() {
    const p = currentProject();
    const wss = list(p && p.aiDecomp && p.aiDecomp.workstreams);
    const allOpen = wss.length > 0 && wss.every((_, i) => state.expanded.has(String(i)));
    if (allOpen) state.expanded.clear();
    else wss.forEach((_, i) => state.expanded.add(String(i)));
    syncAccordions();
  }

  function onRootClick(e) {
    const target = e.target;
    if (!target || !target.closest) return;

    const dialog = target.closest('dialog');
    if (dialog && target === dialog) { closeForm(); return; }

    const projectBtn = target.closest('[data-project-code]');
    if (projectBtn && els.root.contains(projectBtn)) { selectProject(projectBtn.dataset.projectCode); return; }

    const formCard = target.closest('[data-form-id]');
    if (formCard && els.root.contains(formCard)) { openForm(formCard.dataset.formId); return; }

    const cand = target.closest('[data-cand-id]');
    if (cand && els.root.contains(cand)) {
      selectCandidate(cand.dataset.candNeed, cand.dataset.candId);
      return;
    }

    const teamBtn = target.closest('[data-team-form]');
    if (teamBtn && els.root.contains(teamBtn)) { selectTeamForm(teamBtn.dataset.teamForm); return; }

    const priBtn = target.closest('[data-pri-filter]');
    if (priBtn) {
      state.priFilter = priBtn.dataset.priFilter;
      renderPriChips();
      renderProjectList();
      const visible = filteredProjects();
      if (visible.length && !visible.some(p => p.code === state.projectCode)) {
        selectProject(visible[0].code);
      }
      return;
    }

    const gapBtn = target.closest('[data-gap-filter]');
    if (gapBtn) {
      state.gapFilter = gapBtn.dataset.gapFilter;
      renderGapFilter();
      renderGapList();
      return;
    }

    const act = target.closest('[data-act]');
    if (!act) return;
    const what = act.dataset.act;
    if (what === 'toggle-all') { toggleAllWorkstreams(); return; }
    if (what === 'toggle-ws') {
      const i = String(act.dataset.ws);
      if (state.expanded.has(i)) state.expanded.delete(i);
      else state.expanded.add(i);
      syncAccordions();
      return;
    }
    if (what === 'close-form') { closeForm(); return; }
    if (what === 'retry') { ensureRendered(true); return; }
    if (what === 'open-first-form') {
      const fde = formById('fde') || list(data.forms)[0];
      if (fde) openForm(fde.id);
    }
  }

  function onRootChange(e) {
    if (e.target && e.target.id === 'aitTypeFilter') {
      state.typeFilter = e.target.value || 'all';
      renderProjectList();
      const visible = filteredProjects();
      if (visible.length && !visible.some(p => p.code === state.projectCode)) {
        selectProject(visible[0].code);
      }
    }
  }

  function bindRoot(root) {
    if (root.dataset.aitBound === '1') return;
    root.dataset.aitBound = '1';
    root.addEventListener('click', onRootClick);
    root.addEventListener('change', onRootChange);
  }

  /* ------------------------------------------------------------------- boot */
  function ensureRendered(force) {
    const root = document.getElementById(ROOT_ID);
    if (!root) return;
    bindRoot(root);
    data = getData();
    if (!hasProjects(data)) {
      if (root.dataset.aitState !== 'empty') {
        root.dataset.aitState = 'empty';
        root.innerHTML = emptyHTML();
        els = { root: root };
      }
      return;
    }
    if (root.dataset.aitState === 'ready' && !force) return;
    try {
      renderOnce(root);
      root.dataset.aitState = 'ready';
    } catch (err) {
      lastError = err;
      root.dataset.aitState = 'error';
      root.innerHTML = errorHTML(err);
      els = { root: root };
    }
  }

  function onModuleShow(e) {
    if (moduleFromDetail(e.detail) !== MODULE_ID) return;
    ensureRendered();
    const root = document.getElementById(ROOT_ID);
    if (root && root.dataset.aitState === 'ready') {
      requestAnimationFrame(() => {
        const mh = document.getElementById('masthead');
        if (mh && mh.offsetHeight) root.style.setProperty('--ait-mh', mh.offsetHeight + 'px');
      });
    }
  }

  document.addEventListener('aiflee:module', onModuleShow);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => ensureRendered(), { once: true });
  } else {
    ensureRendered();
  }

  window.AI_TEAMBoard = {
    render: ensureRendered,
    get state() { return state; },
    get data() { return data; },
    get lastError() { return lastError; },
    selectProject: selectProject,
    selectCandidate: selectCandidate,
    selectTeamForm: selectTeamForm
  };
})();
