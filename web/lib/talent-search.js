/* 人才搜推 · 前端交互
   依赖：lib/talent-search.mjs 提供的 /api/talent-search。
   设计原则：懒初始化（第一次进入 #talent 才拉首页数据），所有状态可回溯，
   推荐卡片同时给出四维分数与理由，避免“黑箱排名”。 */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (v) => (v == null || Number.isNaN(Number(v)) ? null : Math.max(0, Math.min(100, Number(v))));
  const MONTHS = (m) => (m == null ? '—' : m >= 12 ? `${(m / 12).toFixed(1)} 年` : `${m} 个月`);
  const SHORT_KEY = 'aiflee.talent.shortlist.v1';

  let booted = false;
  let home = null;
  let loading = false;
  let last = null;
  let lastParsed = null;
  let lastMode = 'home';
  let drawerId = null;
  let profilesCache = null;
  let shortlist = readShortlist();
  let homePromise = null;

  const el = {};
  function grab() {
    ['tsrForm', 'tsrInput', 'tsrSubmit', 'tsrExamples', 'tsrParse', 'tsrDept', 'tsrGrade', 'tsrCity', 'tsrClear',
      'tsrList', 'tsrCount', 'tsrStatPeople', 'tsrStatSkills', 'tsrStatDepts', 'tsrStatTook',
      'tsrVecN', 'tsrKwN', 'tsrGraphN', 'tsrJobN', 'tsrFusionN', 'tsrVecBar', 'tsrKwBar', 'tsrGraphBar', 'tsrJobBar', 'tsrFusionBar',
      'tsrWeights', 'tsrWeightsText', 'tsrChainSub', 'tsrShort', 'tsrShortN', 'tsrShortCsv', 'tsrShortClear',
      'tsrHot', 'tsrLayers', 'tsrLayerStrip', 'tsrScrim', 'tsrDrawer', 'tsrDrawerName', 'tsrDrawerRole', 'tsrDrawerBody', 'tsrDrawerClose',
      'tsrDrawerProfile', 'tsrDrawerAdd', 'tsrToast'].forEach((id) => { el[id] = $(id); });
  }

  function readShortlist() {
    try {
      const arr = JSON.parse(localStorage.getItem(SHORT_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter((x) => x && x.id) : [];
    } catch (_) { return []; }
  }
  function saveShortlist() {
    try { localStorage.setItem(SHORT_KEY, JSON.stringify(shortlist)); } catch (_) {}
  }
  const inShort = (id) => shortlist.some((x) => x.id === id);

  function toast(msg) {
    if (!el.tsrToast) return;
    el.tsrToast.textContent = msg;
    el.tsrToast.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.tsrToast.classList.remove('on'), 2200);
  }

  /* ------------------------------------------------------------------ 数据 */

  async function api(payload) {
    const r = await fetch('/api/talent-search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || `检索失败（HTTP ${r.status}）`);
    return out;
  }

  async function ensureHome() {
    if (home) return home;
    if (!homePromise) {
      homePromise = api({ mode: 'home' })
        .then((out) => { home = out; paintHome(out); return out; })
        .catch((e) => { homePromise = null; renderError(e.message); throw e; })
        .finally(() => { homePromise = null; });
    }
    return homePromise;
  }

  function paintHome(out) {
    if (!el.tsrStatPeople) return;
    const st = out.stats || {};
    el.tsrStatPeople.innerHTML = `${(st.indexed || 3000).toLocaleString()}<i>人</i>`;
    el.tsrStatSkills.innerHTML = `${st.skills || 61}<i>项</i>`;
    el.tsrStatDepts.innerHTML = `${st.depts || 147}<i>个</i>`;
    el.tsrStatTook.innerHTML = `${out.tookMs || 0}<i>ms</i>`;

    renderExamples(out.examples || []);
    renderFacets(out.facets || {});
    renderHot(out.hotSkills || []);
    renderChain(out);
    renderLayers(out);
    renderLayerStrip(out);
    lastMode = 'home';
    last = out;
    lastParsed = out.parsed;
    renderParse(out.parsed);
    if (el.tsrCount) el.tsrCount.innerHTML = `精选 <b>${out.results.length}</b> 人 · 共 ${(st.indexed || 3000).toLocaleString()} 人`;
    renderCards(out.results || [], { home: true });
    renderShortlist();
    if (!shortlist.length && out.results && out.results[0]) {
      // 首次进入不自动收藏，保持短名单为空态可读
    }
  }

  function renderExamples(list) {
    if (!el.tsrExamples) return;
    el.tsrExamples.innerHTML = '<span>试试</span>' + list.slice(0, 4).map((q) =>
      `<button type="button" class="tsr-example" data-q="${esc(q)}">${esc(q)}</button>`
    ).join('');
  }

  function fillSelect(select, placeholder, items, valueKey, labelKey) {
    if (!select) return;
    const cur = select.value;
    select.innerHTML = `<option value="">${esc(placeholder)}</option>` + items.map((x) => {
      const v = typeof valueKey === 'function' ? valueKey(x) : x[valueKey];
      const n = typeof labelKey === 'function' ? labelKey(x) : x[labelKey];
      return `<option value="${esc(v)}">${esc(n)}</option>`;
    }).join('');
    if ([...select.options].some((o) => o.value === cur)) select.value = cur;
  }

  function renderFacets(f) {
    const depts = (f.depts || []).map((d) => ({ value: d.name, label: `${d.name}（${d.count}）` }));
    fillSelect(el.tsrDept, '全部部门', depts, 'value', 'label');
    const order = { P3: 3, P4: 4, P5: 5, P6: 6, P7: 7, P8: 8, P9: 9, M1: 10, M2: 11, M3: 12, M4: 13 };
    const grades = (f.grades || []).map((g) => ({ value: g.name, label: `${g.name}（${g.count}）` }))
      .sort((a, b) => (order[a.value] || 99) - (order[b.value] || 99));
    fillSelect(el.tsrGrade, '全部职级', grades, 'value', 'label');
    const cities = (f.cities || []).map((c) => ({ value: c.name, label: `${c.name}（${c.count}）` }));
    fillSelect(el.tsrCity, '全部城市', cities, 'value', 'label');
  }

  function renderHot(list) {
    if (!el.tsrHot) return;
    el.tsrHot.innerHTML = list.slice(0, 10).map((s) =>
      `<button type="button" data-skill="${esc(s.name)}">${esc(s.name)}<b>${s.people || 0}</b></button>`
    ).join('');
  }

  function filters() {
    const out = {};
    if (el.tsrDept.value) out.dept = el.tsrDept.value;
    if (el.tsrGrade.value) out.grade = el.tsrGrade.value;
    if (el.tsrCity.value) out.city = el.tsrCity.value;
    return out;
  }

  /* --------------------------------------------------------------- 检索动作 */

  async function runSearch(q, opts = {}) {
    if (!booted) boot();
    if (loading) return;
    const query = String(q == null ? el.tsrInput.value : q).trim();
    if (!query && !opts.seedId && !opts.personId && !opts.personName) { toast('先输入一个检索条件'); el.tsrInput.focus(); return; }
    if (el.tsrInput && q != null) el.tsrInput.value = query;
    loading = true;
    if (el.tsrSubmit) { el.tsrSubmit.disabled = true; el.tsrSubmit.innerHTML = '检索中…'; }
    renderSkeletons();
    if (el.tsrCount) el.tsrCount.textContent = '正在四路召回…';
    try {
      const out = await api({
        mode: opts.personId ? 'person' : opts.seedId ? 'similar' : 'search',
        seedId: opts.personId || opts.seedId || undefined,
        name: opts.personName || undefined,
        q: query,
        filters: Object.keys(filters()).length ? filters() : undefined,
        limit: 12,
      });
      last = out; lastMode = out.mode === 'similar' ? 'similar' : out.mode === 'person' ? 'person' : 'search'; lastParsed = out.parsed;
      renderParse(out.parsed, out.seed);
      renderChain(out);
      renderLayers(out);
      renderLayerStrip(out);
      renderCards(out.results || [], { home: false, seed: out.seed });
      renderShortlist();
      paintCount(out);
      el.tsrStatTook.innerHTML = `${out.tookMs || 0}<i>ms</i>`;
      // 小屏：结果在首屏之外，提交后把结果区带进视口，避免「点了没反应」
      if (!opts.seedId && !opts.personId && el.tsrList && window.innerWidth <= 760) {
        const list = el.tsrList;
        if (list.getBoundingClientRect().top > window.innerHeight * 0.7) {
          setTimeout(() => list.scrollIntoView({ block: 'start', behavior: 'smooth' }), 120);
        }
      }
      if (!out.results.length) {
        el.tsrList.innerHTML = emptyHTML(query);
      } else if (opts.open) {
        openDrawer(out.results[0].id);
      }
    } catch (e) {
      renderError(e.message, query);
    } finally {
      loading = false;
      if (el.tsrSubmit) { el.tsrSubmit.disabled = false; el.tsrSubmit.innerHTML = '开始检索 <kbd>↵</kbd>'; }
    }
  }

  function paintCount(out) {
    if (!el.tsrCount) return;
    const n = (out.results || []).length;
    const cand = out.stats && out.stats.candidates;
    if (out.mode === 'person' && out.seed) {
      el.tsrCount.innerHTML = `当前查看 <b>${esc(out.seed.name)}</b> · 来自 3,000 人索引`;
    } else if (out.mode === 'similar' && out.seed) {
      el.tsrCount.innerHTML = `与 <b>${esc(out.seed.name)}</b> 相似 ${n} 人 · 候选池 ${cand || 0} 人`;
    } else {
      el.tsrCount.innerHTML = `推荐 <b>${n}</b> 人 · 候选池 ${(cand || 0).toLocaleString()} 人 · ${out.tookMs || 0}ms`;
    }
  }

  function emptyHTML(q) {
    return `<div class="tsr-empty"><strong>没有找到同时满足条件的人</strong>
      <p>「${esc(q)}」可能把条件收得太紧。试试去掉城市或职级，或换一个技能说法；前端类技能标签目前尚未补录，可以用岗位/部门来搜。</p>
      <button type="button" class="tsr-btn primary" data-act="clear">清空筛选条件再搜</button></div>`;
  }

  function renderError(msg, q) {
    if (!el.tsrList) return;
    if (el.tsrCount) el.tsrCount.textContent = '检索失败';
    el.tsrList.innerHTML = `<div class="tsr-empty"><strong>检索服务暂时不可用</strong>
      <p>${esc(msg || '请稍后重试')}。人才索引在首次检索时构建，若刚部署完成，请等待 1–2 秒再试。</p>
      <button type="button" class="tsr-btn primary" data-act="retry" data-q="${esc(q || '')}">重试</button></div>`;
  }

  function renderSkeletons() {
    if (!el.tsrList) return;
    el.tsrList.innerHTML = Array.from({ length: 3 }).map(() =>
      `<div class="tsr-skel"><i class="a"></i><div><i class="b"></i><i class="c"></i><i class="d"></i></div></div>`
    ).join('');
  }

  /* ------------------------------------------------------------- 查询解析 */

  function renderParse(p, seed) {
    if (!el.tsrParse) return;
    if (lastMode === 'person') { el.tsrParse.innerHTML = '<span class="lab">人物</span><span class="tsr-chip">本人档案 · 可点「找相似」扩展</span>'; return; }
    if (!p || (lastMode === 'home' && !seed)) { el.tsrParse.innerHTML = ''; return; }
    const chips = [];
    if (seed) chips.push(`<span class="tsr-chip">种子 <b>${esc(seed.name)}</b></span>`);
    for (const s of (p.skills || []).slice(0, 4)) {
      chips.push(`<span class="tsr-chip skill">技能 <b>${esc(s.name)}</b> ≥L${s.required || 3}${s.scarce ? ' · 稀缺' : ''}</span>`);
    }
    if ((p.grades || []).length) {
      const g = p.grades;
      chips.push(`<span class="tsr-chip">职级 <b>${esc(g.length > 2 ? `${g[0]}–${g[g.length - 1]}` : g.join(' / '))}</b></span>`);
    }
    if ((p.cities || []).length) chips.push(`<span class="tsr-chip">城市 <b>${esc(p.cities.join(' / '))}</b></span>`);
    for (const d of (p.depts || []).slice(0, 2)) chips.push(`<span class="tsr-chip">部门 <b>${esc(d.name)}</b></span>`);
    if (p.minMonths || p.maxMonths) {
      const t = p.minMonths && p.maxMonths ? `${Math.round(p.minMonths / 12)}–${Math.round(p.maxMonths / 12)} 年` : p.minMonths ? `${Math.round(p.minMonths / 12)} 年以上` : `${Math.round(p.maxMonths / 12)} 年以下`;
      chips.push(`<span class="tsr-chip">司龄 <b>${esc(t)}</b></span>`);
    }
    if (p.perfMin) chips.push(`<span class="tsr-chip">绩效 <b>${['', 'C', 'B', 'A', 'S'][p.perfMin] || ''}${p.perfMin >= 3 ? ' 及以上' : ''}</b></span>`);
    if (p.degreeMin) chips.push(`<span class="tsr-chip">学历 <b>${['', '大专', '本科', '硕士', '博士'][p.degreeMin] || ''} 及以上</b></span>`);
    if (p.risk) chips.push(`<span class="tsr-chip">风险 <b>${esc(p.risk)}</b></span>`);
    if (p.keyPos) chips.push('<span class="tsr-chip">关键岗</span>');
    if (p.potentialMin) chips.push('<span class="tsr-chip">高潜</span>');
    if (p.family) chips.push(`<span class="tsr-chip">岗位族 <b>${esc(p.family.label || p.family.key || p.family)}</b></span>`);
    if (p.seniority) chips.push(`<span class="tsr-chip">资历 <b>${esc(p.seniority.label)}</b></span>`);
    for (const x of (p.relaxed || [])) chips.push(`<span class="tsr-chip warn">已放宽 ${esc(x)}</span>`);
    if (!seed && !(p.skills || []).length && !(p.grades || []).length && !(p.cities || []).length && !(p.depts || []).length && !p.family) {
      chips.push('<span class="tsr-chip warn">未识别到硬条件 · 按语义与完整度排序</span>');
    }
    el.tsrParse.innerHTML = chips.length ? `<span class="lab">解析</span>${chips.join('')}` : '';
  }

  /* --------------------------------------------------------------- 检索链路 */

  function renderLayerStrip(out) {
    if (!el.tsrLayerStrip) return;
    const layers = (out.stats && out.stats.layers) || out.layers || [];
    el.tsrLayerStrip.innerHTML = layers.map((x, i) =>
      `${i ? '<span class="tsr-ls arrow">→</span>' : ''}<div class="tsr-ls"><b>${esc(x.id)}</b><span>${esc(x.name)}</span><em>${x.count == null ? '' : Number(x.count).toLocaleString()}</em></div>`
    ).join('');
  }

  function renderLayers(out) {
    if (!el.tsrLayers) return;
    const layers = (out.stats && out.stats.layers) || out.layers || [];
    const g = (out.stats && out.stats.graph) || out.graph || {};
    const note = g.nodes ? `<div class="tsr-layer note"><b>图谱</b><span>${g.nodes} 节点 · ${g.edges} 边</span><em></em><small>人—技能 ${g.personSkill} · 人—岗位 ${g.personJob} · 人—组织 ${g.personOrg} · 组织边 ${g.orgEdges} · 岗位—技能 ${g.jobSkills} · 异动 ${g.events || 0}</small></div>` : '';
    el.tsrLayers.innerHTML = layers.map((x) => `<div class="tsr-layer"><b>${esc(x.id)}</b><span>${esc(x.name)}</span><em>${x.count == null ? '' : Number(x.count).toLocaleString()}</em><small>${esc(x.detail || '')}</small></div>`).join('') + note;
  }

  function renderChain(out) {
    if (!el.tsrVecN) return;
    const st = out.stats || {};
    const rec = st.recall || {};
    const cand = st.candidates || 0;
    const n = cand || 1;
    const v = rec.vector || 0;
    const k = rec.keyword || 0;
    const g = rec.graph || 0;
    const j = rec.job || 0;
    const f = (out.results || []).length;
    if (out.mode === 'person') {
      el.tsrVecN.textContent = '—';
      el.tsrKwN.textContent = '—';
      el.tsrGraphN.textContent = '本人';
      el.tsrJobN.textContent = '—';
      el.tsrFusionN.textContent = '1 人';
      [el.tsrVecBar, el.tsrKwBar, el.tsrGraphBar, el.tsrJobBar, el.tsrFusionBar].forEach((b) => { b.style.width = '0'; });
      if (el.tsrChainSub) el.tsrChainSub.textContent = '正在查看本人档案；点「找相似」按技能与组织关系扩展。';
      if (el.tsrWeights) el.tsrWeights.innerHTML = '';
      return;
    }
    if (out.mode === 'home') {
      el.tsrVecN.textContent = '待检索';
      el.tsrKwN.textContent = '待检索';
      el.tsrGraphN.textContent = '待检索';
      el.tsrJobN.textContent = '待检索';
      el.tsrFusionN.textContent = `${f} 人`;
      [el.tsrVecBar, el.tsrKwBar, el.tsrGraphBar, el.tsrJobBar, el.tsrFusionBar].forEach((b) => { b.style.width = '0'; });
      if (el.tsrChainSub) el.tsrChainSub.textContent = '索引已就绪：字段召回 + 向量 + 图谱 + 岗位 JD，输入条件后开始。';
      if (el.tsrWeights) el.tsrWeights.innerHTML = '';
      return;
    }
    el.tsrVecN.textContent = `${v} 人`;
    el.tsrKwN.textContent = `${k} 人`;
    el.tsrGraphN.textContent = `${g} 个种子`;
    el.tsrJobN.textContent = `${j} 人`;
    el.tsrFusionN.textContent = `${f} 人`;
    el.tsrVecBar.style.width = `${Math.min(100, (v / n) * 100)}%`;
    el.tsrKwBar.style.width = `${Math.min(100, (k / n) * 100)}%`;
    el.tsrGraphBar.style.width = `${Math.min(100, (g / 20) * 100)}%`;
    el.tsrJobBar.style.width = `${Math.min(100, (j / n) * 100)}%`;
    el.tsrFusionBar.style.width = `${Math.min(100, (f / Math.max(12, n)) * 100)}%`;
    if (el.tsrChainSub) el.tsrChainSub.textContent = `候选池 ${cand.toLocaleString()} 人 · 岗位 JD 命中 ${rec.job || 0} 人 · ${out.tookMs || 0}ms · 同部门最多 3 人。`;
    const hasSkill = (out.parsed && out.parsed.skills || []).length > 0;
    const w = hasSkill ? [['语义', 30], ['BM25F', 22], ['技能', 26], ['图谱', 10], ['岗位', 12]] : [['语义', 40], ['BM25F', 30], ['技能', 0], ['图谱', 12], ['岗位', 18]];
    if (el.tsrWeights) el.tsrWeights.innerHTML = w.map(([k2, v2]) => `<span class="tsr-weight">${k2} <b>${v2}%</b></span>`).join('');
    if (el.tsrWeightsText) el.tsrWeightsText.textContent = w.filter((x) => x[1]).map((x) => `${x[1]} ${x[0]}`).join(' · ');
  }

  /* --------------------------------------------------------------- 候选人卡 */

  function badge(text, cls) { return text ? `<span class="tsr-badge ${cls || ''}">${esc(text)}</span>` : ''; }

  function card(r, opts) {
    const homeCard = !!(opts && opts.home);
    const personCard = !!r.person;
    const score = r.score == null ? null : Number(r.score);
    const v = score == null ? 0 : Math.max(0, Math.min(100, score));
    const b = r.breakdown || {};
    const bars = [
      ['语义', 'v', b.vector],
      ['关键词', 'k2', b.keyword],
      ['技能', 's', b.skill],
      ['图谱', 'g', b.graph],
      ['岗位', 'j', b.job],
    ].map(([label, cls, val]) => {
      const n = pct(val);
      return `<div class="tsr-bar ${cls}"><div class="k"><span>${label}</span><b>${n == null ? '—' : Math.round(n)}</b></div><div class="track"><i style="width:${n == null ? 0 : n}%"></i></div></div>`;
    }).join('');

    const skills = (r.matchedSkills || []).slice(0, 5).map((s) =>
      `<span class="tsr-skill ${s.scarce ? 'scarce' : ''}" title="要求 ≥L${s.required}，本人 L${s.level}">${esc(s.name)}<b>L${s.level}</b></span>`
    ).join('') || (r.meta && r.meta.job
      ? `<span class="tsr-skill tag">岗位 ${esc(r.meta.job)}</span>`
      : (r.meta && r.meta.family ? `<span class="tsr-skill tag">岗位族 ${esc(r.meta.family)}</span>` : '<span class="tsr-skill miss">结构化条件命中</span>'));

    const reasons = (r.reasons || []).slice(0, 3).map((x) => `<li>${esc(x)}</li>`).join('');
    const saved = inShort(r.id);
    return `<article class="tsr-card" data-id="${esc(r.id)}">
      <div class="tsr-ring" style="--v:${v}" aria-label="匹配分 ${score == null ? (personCard ? '本人' : '精选') : score}"><span>${score == null ? '★' : Math.round(score)}</span><small>${score == null ? (personCard ? '本人' : '精选') : '匹配'}</small></div>
      <div class="tsr-main">
        <div class="tsr-top">
          <div>
            <h4 class="tsr-name"><button type="button" class="tsr-name-link" data-act="detail" data-id="${esc(r.id)}">${esc(r.name)}</button></h4>
            <div class="tsr-role">${esc(r.role || '—')}</div>
          </div>
          <div class="tsr-badges">
            ${badge(r.grade, 'grade')}
            ${badge(r.city, 'city')}
            ${r.meta && r.meta.perf ? badge(`绩效 ${r.meta.perf}`, 'perf') : ''}
            ${r.meta && r.meta.keyPos ? badge('关键岗', 'key') : ''}
            ${r.meta && r.meta.coverage != null && r.meta.coverage < 100 ? badge(`覆盖 ${r.meta.coverage}%`, 'warn') : ''}
          </div>
        </div>
        <div class="tsr-meta">
          <span>${esc(r.dept || '—')}</span><i></i>
          <span>${esc(r.deptPath || '')}</span><i></i>
          <span>司龄 ${MONTHS(r.meta && r.meta.months)}</span>
          ${r.meta && r.meta.ninebox ? `<i></i><span>${esc(r.meta.ninebox)}</span>` : ''}
        </div>
        ${homeCard || personCard ? '' : `<div class="tsr-bars">${bars}</div>`}
        <div class="tsr-matched">${homeCard || personCard
          ? (r.tags || []).slice(0, 4).map((t) => `<span class="tsr-skill tag">${esc(t)}</span>`).join('') || '<span class="tsr-skill tag">精选样本</span>'
          : skills}</div>
        <ul class="tsr-reasons">${reasons}</ul>
        <div class="tsr-actions">
          <button type="button" class="tsr-btn primary" data-act="detail" data-id="${esc(r.id)}">查看证据</button>
          <button type="button" class="tsr-btn" data-act="similar" data-id="${esc(r.id)}">找相似</button>
          ${r.profile ? `<button type="button" class="tsr-btn" data-act="profile" data-id="${esc(r.id)}">完整画像</button>` : ''}
          <button type="button" class="tsr-btn" data-act="short" data-id="${esc(r.id)}" aria-pressed="${saved}">${saved ? '已在短名单' : '加入短名单'}</button>
        </div>
      </div>
    </article>`;
  }

  function renderCards(list, opts = {}) {
    if (!el.tsrList) return;
    if (!list.length) { el.tsrList.innerHTML = ''; return; }
    el.tsrList.innerHTML = list.map((r, i) => card(r, opts)).join('');
    el.tsrList.querySelectorAll('.tsr-card').forEach((c, i) => { c.style.animationDelay = `${Math.min(i, 8) * 45}ms`; });
  }

  function byId(id) {
    if (last && last.results) {
      const hit = last.results.find((x) => x.id === id);
      if (hit) return hit;
    }
    if (home && home.results) return home.results.find((x) => x.id === id) || null;
    return null;
  }

  /* ----------------------------------------------------------------- 抽屉 */

  function openDrawer(id) {
    const r = byId(id);
    if (!r) return;
    drawerId = id;
    el.tsrDrawerName.textContent = r.name;
    el.tsrDrawerRole.textContent = `${r.role || '—'} · ${r.dept || '—'}`;
    const b = r.breakdown || {};
    const bars = [['语义', b.vector], ['关键词', b.keyword], ['技能', b.skill], ['图谱', b.graph], ['岗位', b.job]].map(([k, v]) => {
      const n = pct(v);
      return `<div class="tsr-bar"><div class="k"><span>${k}</span><b>${n == null ? '—' : Math.round(n)}</b></div><div class="track"><i style="width:${n == null ? 0 : n}%"></i></div></div>`;
    }).join('');
    const skills = (r.matchedSkills || []).map((s) =>
      `<div class="skill-line"><span>${esc(s.name)}${s.scarce ? ' · 稀缺' : ''}</span><b>L${s.level} <small style="color:var(--faint);font-weight:400">/ 要求 L${s.required}</small></b></div>`
    ).join('') || '<p class="tsr-foot" style="margin:0">当前没有命中的技能证据。</p>';
    const m = r.meta || {};
    el.tsrDrawerBody.innerHTML = `
      <section><h5>匹配总览</h5>
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:10px">
          <div class="tsr-ring" style="--v:${r.score == null ? 0 : r.score};--sz:64px"><span>${r.score == null ? '★' : Math.round(r.score)}</span><small>匹配</small></div>
          <div style="font-size:12px;line-height:1.7;color:var(--sub)">${(r.reasons || []).map((x) => esc(x)).join('<br>')}</div>
        </div>
        <div class="tsr-bars">${bars}</div>
      </section>
      <section><h5>基本信息</h5>
        <dl class="kv">
          <dt>工号</dt><dd>${esc(r.empNo || '—')}</dd>
          <dt>职级</dt><dd>${esc(r.grade || '—')}</dd>
          <dt>部门</dt><dd>${esc(r.deptPath || r.dept || '—')}</dd>
          <dt>城市</dt><dd>${esc(r.city || '—')}</dd>
          <dt>司龄</dt><dd>${MONTHS(m.months)}</dd>
          <dt>学历</dt><dd>${esc(m.degree || '—')}</dd>
          <dt>绩效</dt><dd>${esc(m.perf || '—')}${m.perfScore ? ` · ${m.perfScore}` : ''}</dd>
          <dt>九宫格</dt><dd>${esc(m.ninebox || '—')}</dd>
          <dt>潜力</dt><dd>${esc(m.potential == null ? '—' : m.potential)}</dd>
          <dt>风险</dt><dd>${esc(m.risk || '—')}</dd>
          <dt>岗位族</dt><dd>${esc(m.family || '—')}${m.job ? ' · ' + esc(m.job) : ''}</dd>
          <dt>条件覆盖</dt><dd>${m.coverage == null ? '—' : esc(m.coverage) + '%'}</dd>
        </dl>
      </section>
      <section><h5>命中技能</h5>${skills}</section>
      <section><h5>口径</h5><p style="margin:0;font-size:11.5px;line-height:1.65;color:var(--faint)">匹配分是组内归一化后的相对值，只用于本次检索排序；技能等级取认证级 → 主管级 → 自评级。绩效、潜力、风险来自 2026-10-31 快照，不构成人事结论。</p></section>`;
    el.tsrDrawerAdd.textContent = inShort(id) ? '已在短名单' : '加入短名单';
    el.tsrDrawerProfile.style.display = r.profile ? '' : 'none';
    el.tsrScrim.classList.add('on');
    el.tsrDrawer.classList.add('on');
    el.tsrScrim.setAttribute('aria-hidden', 'false');
    el.tsrDrawer.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeDrawer() {
    el.tsrScrim.classList.remove('on');
    el.tsrDrawer.classList.remove('on');
    el.tsrScrim.setAttribute('aria-hidden', 'true');
    el.tsrDrawer.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    drawerId = null;
  }

  async function openProfile(id) {
    const r = byId(id);
    if (!r || !r.profile) { toast('该人才暂无完整画像样本'); return; }
    try {
      if (!profilesCache) {
        const res = await fetch('/data/talent-profiles.json', { credentials: 'same-origin' });
        if (!res.ok) throw new Error('画像数据未就绪');
        profilesCache = await res.json();
      }
      const p = profilesCache.people && profilesCache.people[id];
      if (!p) { toast('画像样本中未找到该人才'); return; }
      closeDrawer();
      if (window.AIFLEE_TALENT && typeof window.AIFLEE_TALENT.open === 'function') window.AIFLEE_TALENT.open(p, profilesCache);
      else toast('完整画像组件未加载');
    } catch (e) { toast(e.message || '打开画像失败'); }
  }

  /* --------------------------------------------------------------- 短名单 */

  function renderShortlist() {
    if (!el.tsrShort || !el.tsrShortN) return;
    el.tsrShortN.textContent = shortlist.length ? `· ${shortlist.length}` : '';
    el.tsrShort.innerHTML = shortlist.map((x) => `
      <div class="tsr-short-item">
        <span class="n">${esc(x.name)}</span>
        <span class="m">${esc(x.grade || '')} · ${esc(x.dept || '')}</span>
        <button type="button" data-act="unshort" data-id="${esc(x.id)}" aria-label="移出短名单">×</button>
      </div>`).join('');
    if (el.tsrList) {
      el.tsrList.querySelectorAll('[data-act="short"]').forEach((b) => {
        const saved = inShort(b.dataset.id);
        b.setAttribute('aria-pressed', saved ? 'true' : 'false');
        b.textContent = saved ? '已在短名单' : '加入短名单';
      });
    }
  }

  function toggleShort(id) {
    const r = byId(id);
    if (!r) return;
    if (inShort(id)) {
      shortlist = shortlist.filter((x) => x.id !== id);
      toast(`已从短名单移除 ${r.name}`);
    } else {
      shortlist.push({ id: r.id, name: r.name, role: r.role, dept: r.dept, grade: r.grade, city: r.city, score: r.score, addedAt: Date.now() });
      toast(`已加入短名单：${r.name}`);
    }
    saveShortlist();
    renderShortlist();
    if (drawerId === id) el.tsrDrawerAdd.textContent = inShort(id) ? '已在短名单' : '加入短名单';
  }

  async function copyShortlist() {
    if (!shortlist.length) { toast('短名单还是空的'); return; }
    const head = '姓名,工号,职级,部门,城市,匹配分';
    const rows = shortlist.map((x) => [x.name, x.empNo || '', x.grade || '', (x.dept || '').replace(/,/g, ' '), x.city || '', x.score == null ? '' : x.score].join(','));
    const text = [head, ...rows].join('\n');
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else {
        const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      toast(`已复制 ${shortlist.length} 人名单`);
    } catch (_) { toast('复制失败，请手动选择'); }
  }

  /* ----------------------------------------------------------------- 事件 */

  function bind() {
    el.tsrForm.addEventListener('submit', (e) => { e.preventDefault(); runSearch(el.tsrInput.value); });
    el.tsrExamples.addEventListener('click', (e) => {
      const b = e.target.closest('[data-q]'); if (!b) return;
      el.tsrInput.value = b.dataset.q; runSearch(b.dataset.q);
    });
    el.tsrHot.addEventListener('click', (e) => {
      const b = e.target.closest('[data-skill]'); if (!b) return;
      const q = `熟悉${b.dataset.skill}`;
      el.tsrInput.value = q; runSearch(q);
    });
    [el.tsrDept, el.tsrGrade, el.tsrCity].forEach((s) => s.addEventListener('change', () => {
      if (lastMode === 'home') { renderParse(lastParsed); el.tsrCount.textContent = '已选条件，点「开始检索」'; return; }
      runSearch(el.tsrInput.value);
    }));
    el.tsrClear.addEventListener('click', () => {
      el.tsrDept.value = ''; el.tsrGrade.value = ''; el.tsrCity.value = '';
      el.tsrInput.value = '';
      if (home) paintHome(home);
      else ensureHome().catch(() => {});
      toast('已清空条件');
    });
    el.tsrList.addEventListener('click', (e) => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      const act = a.dataset.act; const id = a.dataset.id;
      if (act === 'detail') { e.preventDefault(); openDrawer(id); }
      else if (act === 'similar') { runSearch(el.tsrInput.value || `与 ${(byId(id) || {}).name || ''} 相似`, { seedId: id }); }
      else if (act === 'profile') { openProfile(id); }
      else if (act === 'short') { toggleShort(id); }
      else if (act === 'clear') { el.tsrDept.value = ''; el.tsrGrade.value = ''; el.tsrCity.value = ''; el.tsrInput.value = ''; if (home) paintHome(home); else ensureHome().catch(() => {}); }
      else if (act === 'retry') { runSearch(a.dataset.q || el.tsrInput.value); }
    });
    el.tsrShort.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act="unshort"]'); if (!b) return;
      toggleShort(b.dataset.id);
    });
    el.tsrShortCsv.addEventListener('click', copyShortlist);
    el.tsrShortClear.addEventListener('click', () => {
      if (!shortlist.length) return;
      shortlist = []; saveShortlist(); renderShortlist(); toast('短名单已清空');
    });
    el.tsrDrawerClose.addEventListener('click', closeDrawer);
    el.tsrScrim.addEventListener('click', closeDrawer);
    el.tsrDrawerProfile.addEventListener('click', () => { if (drawerId) openProfile(drawerId); });
    el.tsrDrawerAdd.addEventListener('click', () => { if (drawerId) toggleShort(drawerId); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drawerId) closeDrawer();
      if (e.key === '/' && document.documentElement.dataset.module === 'talent' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        e.preventDefault(); el.tsrInput.focus();
      }
    });
  }

  function boot() {
    if (booted) return;
    grab();
    if (!el.tsrForm) return;
    booted = true;
    // 抽屉/遮罩/Toast 挂到 body，避免被 module 的层叠上下文压住
    [el.tsrScrim, el.tsrDrawer, el.tsrToast].forEach((n) => { if (n && n.parentNode !== document.body) document.body.appendChild(n); });
    bind();
    renderShortlist();
    if (location.hash.replace(/^#/, '') === 'talent') ensureHome();
  }

  function onModule(id) {
    if (id !== 'talent') return;
    boot();
    ensureHome().catch(() => {});
  }

  window.addEventListener('aiflee:module', (e) => {
    if (e && e.detail && e.detail.id) onModule(e.detail.id);
  });
  document.addEventListener('DOMContentLoaded', () => {
    boot();
    if (location.hash.replace(/^#/, '') === 'talent') ensureHome().catch(() => {});
  });
  if (document.readyState !== 'loading') {
    boot();
    if (location.hash.replace(/^#/, '') === 'talent') ensureHome().catch(() => {});
  }

  // 供智能问答“候选人卡片”跳转：先切模块，再带查询检索
  window.AIFLEE_TALENT_SEARCH = {
    run(q, opts) {
      const go = () => { el.tsrInput.value = q; return runSearch(q, opts || {}); };
      if (location.hash !== '#talent') { location.hash = '#talent'; setTimeout(go, 260); return Promise.resolve(); }
      return go();
    },
    open(id) { if (location.hash !== '#talent') location.hash = '#talent'; setTimeout(() => openDrawer(id), 260); },
  };
})();
