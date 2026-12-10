/* AIFLEE report reader: local, read-only, no model or business API calls. */
(function () {
  'use strict';
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const arr = value => Array.isArray(value) ? value : [];
  const text = value => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const sections = [['overview','概况与范围'],['metrics','数据与指标'],['visual','材料与图表'],['hypotheses','待检验解释'],['options','选项比较'],['actions','行动与验收'],['sources','来源明细'],['method','方法与口径'],['benchmark','对照与基准'],['risks','风险与边界'],['questions','核查问题'],['review','复核与交付']];
  const fallback = {
    audience:'业务负责人、HRBP与数据负责人', purpose:'先核实报告所需材料与指标口径，再讨论有边界的业务选项。',
    sources:['经授权的对象主数据与统计范围','指标计算输入、版本与主键记录','经确认的可比基准与反证材料'],
    hypotheses:[{claim:'当前差异可能由采集范围或定义不一致造成，而非对象本身发生变化。',support:'同一对象在不同来源中的日期、分母或计量单位不一致。',refute:'同口径复算与独立抽样均复现该差异。',check:'对齐主键、期间和计量单位；保留无法解释的例外。'}],
    options:[{title:'先做口径核验',benefit:'形成可复算的材料基础',cost:'需要数据与业务共同抽样',condition:'获得最小必要授权',risk:'不能据此声称业务效果已改善'},{title:'限域验证候选解释',benefit:'验证问题是否值得继续投入',cost:'需要复核者、对照与停止条件',condition:'口径与来源完成核查后',risk:'样本偏差可能限制外推'}],
    actions:[{task:'核对对象范围、指标定义与来源版本',owner:'业务负责人 + 数据负责人',acceptance:'输入记录、去重规则、缺失说明与复算结果可追溯',stop:'授权缺失或无法复算时停止形成结论'}],
    cautions:['描述性差异不是因果证明；缺失材料不按零值处理。'], questions:['本次讨论的对象、期间与授权范围由谁确认？','什么证据会推翻当前解释？'],privacy:'只使用最小必要、经授权的聚合材料；保留纠错、异议与人工复核渠道。'
  };
  let catalog = [], current = null, overlay = null, trigger = null, bodyStyle = null, isolated = [], observer = null, drawerTrigger = null;
  const q = selector => overlay && overlay.querySelector(selector);
  function profileFor(title, category) {
    const all = window.AIFLEE_REPORT_PROFILES || {};
    const overrides = all.overrides || {};
    // Generated variants inherit the exact base-title safety override, never bypass it via a suffix.
    const base = title.split(/[：:]/)[0].trim();
    return Object.assign({}, fallback, all.fallback || {}, (all.categories || {})[category] || {}, overrides[base] || {}, overrides[title] || {});
  }
  function normalize(kind, record, context) {
    const ctx = context || {}, rawTitle = kind === 'spec' ? record.n : record.name;
    const exact = catalog.find(c => c.kind === kind && (kind === 'report' ? c.report === record : c.item === record)) || catalog.find(c => c.kind === kind && c.title === rawTitle && (!ctx.category || c.category === ctx.category));
    const category = ctx.category || (exact && exact.category) || '综合报告';
    const item = kind === 'spec' ? record : ctx.item || (exact && exact.item) || {};
    const spec = ctx.spec || (exact && exact.spec) || {};
    const title = rawTitle || '未命名报告', profile = profileFor(title, category);
    return {kind, record, title, category, item, spec, profile, id:exact ? exact.id : '', scope:kind === 'spec' ? (item.o || '对象待确认') : (record.scope || ctx.objName || '范围待确认'), objName:ctx.objName || item.o || category,
      demo:kind === 'report' && record.key !== 'plan' && arr(record.ident).length > 0 && !profile.suppressed};
  }
  function section(id, html, caption) {
    const index = sections.findIndex(s => s[0] === id);
    return `<section class="ar-section" id="ar-${id}" aria-labelledby="ar-heading-${id}"><div class="ar-section-head"><span>${String(index + 1).padStart(2,'0')}</span><h2 id="ar-heading-${id}">${esc(sections[index][1])}</h2>${caption ? `<small>${esc(caption)}</small>` : ''}</div>${html}</section>`;
  }
  const paragraph = value => `<p>${esc(value)}</p>`;
  const list = values => `<ul class="ar-list">${arr(values).map(v => `<li>${esc(text(v) || v.label || v.title || v.name || '材料待说明')}</li>`).join('')}</ul>`;
  const dl = rows => `<dl class="ar-definition">${rows.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v || '待确认')}</dd></div>`).join('')}</dl>`;
  function contentHTML(c) {
    const p = c.profile, r = c.record, sp = c.spec, item = c.item, blocked = !!p.suppressed;
    const title = p.safeTitle || c.title;
    const ident = c.demo ? arr(r.ident) : [];
    const metrics = !blocked ? String(item.m || '').split(/[；;]/).map(s => s.trim()).filter(Boolean) : [];
    const status = blocked ? '安全重构 · 未实测' : c.demo ? '固定虚构演示 · 未实测' : '方法设计 · 未实测';
    const notice = blocked ? '原条目涉及高风险个人推断或自动人事决策，已停用原方法与数字。此处仅呈现安全替代方案，不推断人格、忠诚、离职或淘汰风险，不执行监控排名与人事写入。' : c.demo ? '本页仅展示既有报告 ident 中的固定虚构材料，不代表真实企业或员工观测。分析、目标、行动均待检验；字段字典不是证据，不据此作因果或人员判断。' : '本页是报告定义与方法设计，不是实测结论。尚无经核验观测值；不补造趋势、概率、排名或外部基准。';
    const header = `<header class="ar-hero"><p class="ar-eyebrow">AI人力资源工作台 / DECISION WORKSPACE</p><h1 id="ar-title" tabindex="-1">${esc(title)}</h1><p class="ar-subtitle">${esc(p.purpose || kindBrief(c))}</p><div class="ar-meta"><span class="ar-tag ar-tag-blue">${esc(c.category)}</span><span class="ar-tag ar-tag-amber">${esc(status)}</span><span class="ar-tag">只读 · 无模型判断</span></div><p class="ar-print-meta">条目：${esc(c.title)} · 对象：${esc(c.objName)} · 范围：${esc(c.scope)} · 数据状态：${esc(status)} · 观察期间：未提供 / 未核验</p>${blocked && title !== c.title ? `<p class="ar-origin">原条目名称（仅追溯）：${esc(c.title)}</p>` : ''}</header><div class="ar-notice">${esc(notice)}</div>`;
    const kpis = `<div class="ar-kpis"><article><small>当前材料性质</small><b>${esc(c.demo ? '固定虚构' : '未实测')}</b><p>${esc(c.demo ? '仅限既有识别层，不补造观测' : '缺失不等于零值或无能力')}</p></article><article><small>决策权限</small><b>人工复核</b><p>没有批准、发送或自动写入</p></article><article><small>本条目指标</small><b>${esc(blocked ? '已停用原定义' : (metrics[0] || (ident[0] && ident[0][0]) || '定义待确认'))}</b><p>${esc(blocked ? '安全替代方案优先' : '指标名称不代表已有观测')}</p></article></div>`;
    let html = header + section('overview',kpis + `<div class="ar-card">${dl([['使用者',p.audience],['专业使用目的',p.purpose],['本条目问题',blocked ? '原高风险问题停用；采用上方安全目的' : item.q || p.purpose],['分析对象',blocked ? '仅限经授权的流程与组织聚合层面' : item.o || c.objName],['统计范围',c.scope],['期间与更新','未提供已核验期间；真实接入前需明确快照与事件期间']])}</div>`);
    const metricBody = ident.length ? `<div class="ar-table-wrap" tabindex="0" aria-label="固定虚构指标材料，可横向滚动"><table><thead><tr><th>既有识别项</th><th>固定虚构材料</th><th>原文来源标记（未核验）</th></tr></thead><tbody>${ident.map(row => `<tr><th scope="row">${esc(row[0])}</th><td>${esc(row[1])}<small>固定虚构 · 非实测</small></td><td>${esc(row[2] || '未提供')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="ar-empty"><b>${blocked ? '原个人推断指标不予呈现' : '尚无可核验观测值'}</b><p>${blocked ? '替代报告仅检查授权、材料缺口与流程质量，不输出个体风险分。' : '等待授权来源、期间、分母与复算材料。不将空白填为零，不画模拟走势。'}</p></div>`;
    html += section('metrics', `<div class="ar-card">${metricBody}${metrics.length ? `<h3>本条目的指标定义清单</h3>${list(metrics)}` : ''}<p class="ar-footnote">识别项、指标定义、字典字段与已核验来源分开展示。现有目标或差距不新增为观测 KPI。</p></div>`);
    const requirements = [['指标定义',blocked ? !!p.safeDefinition : !!sp.def,'已有定义文本，仍须核验计算边界'],['对照设计',blocked ? !!p.safeControl : !!sp.ctl,'仅为拟用对照，未取得可比样本'],['授权观测',false,'未提供真实授权来源与观测'],['独立复算',false,'未提供计算脚本与抽样复核记录']];
    html += section('visual', `<div class="ar-grid2"><div class="ar-card"><h3>材料准备状态</h3><div class="ar-readiness">${requirements.map(([name,defined,note]) => `<div><span class="ar-state ${defined ? 'ar-state-defined' : ''}" aria-hidden="true"></span><div><b>${esc(name)}</b><small>${esc(note)}</small></div><span class="ar-tag">${defined ? '定义已列' : '待提供'}</span></div>`).join('')}</div><p class="ar-footnote">状态图仅表示页面材料是否列出，不表示数据覆盖率、质量分或验证进度。</p></div><div class="ar-card"><h3>图表设计（未绘制观测）</h3>${dl([['原建议图型',blocked ? '原图型停用' : sp.chart || '取得观测后再选图'],['绘图前提','每个图点可定位授权记录；标明单位、分母、期间、缺失与对照'],['无观测时','保留空状态；不生成随机趋势或模拟置信区间']])}</div></div>`);
    // Only existing ident is a numeric demo surface. Legacy insights/targets are not observations.
    const hypotheses = arr(p.hypotheses);
    html += section('hypotheses', `<div class="ar-grid2">${hypotheses.map((h,i) => `<article class="ar-card ar-hypothesis"><span class="ar-tag ar-tag-amber">H${i+1} · 待检验</span><h3>${esc(h.claim)}</h3>${dl([['可能支持它的材料',h.support],['能够反驳它的材料',h.refute],['检查方法',h.check]])}</article>`).join('')}</div>`, '解释不是已验证结论');
    html += section('options', `<div class="ar-grid2">${arr(p.options).map((o,i) => `<article class="ar-card"><span class="ar-eyebrow">OPTION ${String(i+1).padStart(2,'0')}</span><h3>${esc(o.title)}</h3>${dl([['收益（非效果承诺）',o.benefit],['投入 / 代价',o.cost],['适用前提',o.condition],['失败风险',o.risk]])}</article>`).join('')}</div><p class="ar-footnote">选项用于讨论，不预设最优解；“暂不干预、先补证据”始终可选。</p>`);
    const actions = arr(p.actions);
    html += section('actions', `<div class="ar-card">${actions.map((a,i) => `<article class="ar-action"><span>${String(i+1).padStart(2,'0')}</span><div><h3>${esc(a.task)}</h3>${dl([['拟责任角色',a.owner],['验收材料',a.acceptance],['停止条件',a.stop]])}</div><b class="ar-tag ar-tag-amber">待确认</b></article>`).join('')}<p class="ar-footnote">未指定真实负责人或实际日期；本工作台不发送任务、不执行审批、不写入人事系统。</p></div>`);
    html += section('sources', `<div class="ar-card"><h3>本条目待核查材料</h3>${list(p.sources)}${!blocked && c.demo ? `<h3>原报告口径与关联标记</h3>${paragraph(r.note || '未提供原口径说明')}${list(arr(r.links).map(l => `${text(l[0])} · ${text(l[1])}`))}` : ''}<div class="ar-callout">全域数据字典 / 人力字段字典是数据结构与字段释义，不是来源证据、业务观察或因果证明。以上材料清单未连接真实源表，也不意味着数据已取得。</div><button class="ar-btn" type="button" data-ar="evidence">查看证据核验清单 ↗</button></div>`);
    const methodNames = {A:'拟用因果识别设计',B:'拟用纵向 / 匹配对照设计',C:'拟用横截面描述设计'};
    html += section('method', `<div class="ar-card">${dl([['本条目计算定义',blocked ? p.safeDefinition || '高风险原定义已停用；仅使用安全替代流程核查' : sp.def || '尚无精确计算定义，需先明确输入、去重、分子与分母'],['方法设计标记',blocked ? '不适用原 A/B/C 方法' : `${sp.lvl || '未指定'} · ${methodNames[sp.lvl] || '方法待确认'} · 未实测`],['证据状态','A/B/C 是旧方法设计标签，不是已证实的证据等级；无观测、无经核验对照、无因果结论']])}<details open><summary>复算契约与统计边界</summary>${list(['保留对象主键与输入版本；检查跨表一对多膨胀，按正确单位去重。','区分快照期间与事件期间；缺失单独记录，公开分母、排除范围和口径变更。','比率不能简单平均；多层组织不重复累加下属人口、营收或预算。','对照不足、样本不足或授权缺失时保留描述 / 空状态；因果需设计成立且逐项假设通过核验。'])}</details></div>`);
    html += section('benchmark', `<div class="ar-card">${dl([['本条目拟定对照',blocked ? p.safeControl || '停用个体风险排名与惩罚性对照' : sp.ctl || '基准尚未明确，不自动选择市场中位数'],['可比性检查','对象职责、业务环境、期间、规模、计量单位与记录方式需逐项对齐'],['基准材料状态','未取得已核验基准值；前后变化仍可能受同期政策、资源与业务变化影响']])}<div class="ar-callout">不把市场、兄弟部门或前期自动视作合格对照；不能仅凭“前后改善”宣称方案有效。</div></div>`);
    html += section('risks', `<div class="ar-card ar-risk">${(blocked ? p.safeTrap : sp.trap) ? `<h3>本条目特有误读</h3>${paragraph(blocked ? p.safeTrap : sp.trap)}` : ''}${list(p.cautions)}${!blocked && c.demo && r.risk ? paragraph(`原演示风险说明：${r.risk}`) : ''}<h3>隐私与决策边界</h3>${paragraph(p.privacy)}<p>不推断人格、忠诚、离职 / 淘汰风险，不从行为监控形成个人排名，不输出自动招聘、晋升、薪酬、绩效或解雇结论。关键异议、权限或安全条件未解决时停止进入人事决策。</p></div>`);
    html += section('questions', `<div class="ar-card">${arr(p.questions).map((question,i) => `<details class="ar-question"><summary>${String(i+1).padStart(2,'0')}　${esc(question)}</summary><p>由使用者提供授权材料与复核意见；此页没有预填答案，也不保存个人信息。明确支持与反对材料后再形成结论。</p></details>`).join('')}</div>`);
    html += section('review', `<div class="ar-card"><h3>交付前检查（仅本次会话标记）</h3><p>勾选只是本地自查，不是批准、提交或已完成验收；切换报告会重置，本页不持久化。</p><div class="ar-checks">${['对象、期间、授权与使用目的已明确','源记录、口径与缺失说明可追溯','每个观测值可复算；无资料处未补造','替代解释、反证和停止条件已审阅','人工复核、隐私与异议渠道已确认'].map((label,i) => `<label><input type="checkbox" data-review="${i}"><span>${esc(label)}</span></label>`).join('')}</div><p class="ar-review-state" role="status" aria-live="polite">自查尚未标记；未形成任何批准。</p><div class="ar-inline-actions"><button class="ar-btn" type="button" data-ar="markdown">下载当前报告 Markdown</button><button class="ar-btn" type="button" data-ar="print">打印当前报告</button></div></div>`);
    return html + '<footer class="ar-footer">AI人力资源工作台 · 证据与判断分离 · 本地只读报告<br>没有真实模型调用、审批、API写入或部署</footer>';
  }
  function kindBrief(c) { return c.kind === 'spec' ? c.item.q : c.record.brief; }
  function navigationHTML() { return sections.map(([id,label],i) => `<a href="#ar-${id}" data-section="${id}">${String(i+1).padStart(2,'0')} <span>${esc(label)}</span></a>`).join(''); }
  function createOverlay() {
    trigger = document.activeElement;
    bodyStyle = {overflow:document.body.style.overflow, paddingRight:document.body.style.paddingRight};
    const gap = Math.max(0,window.innerWidth-document.documentElement.clientWidth);
    if (gap) document.body.style.paddingRight = gap + 'px';
    document.body.style.overflow = 'hidden';
    overlay = document.createElement('div'); overlay.className = 'ar-overlay'; overlay.id = 'aiflee-report-workspace';
    overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true'); overlay.setAttribute('aria-labelledby','ar-title');
    overlay.innerHTML = `<div class="ar-panel"><header class="ar-toolbar"><div class="ar-toolbar-primary"><button type="button" class="ar-btn" data-ar="close" aria-label="关闭报告并返回打开位置">← 返回 / 关闭</button><span class="ar-brand"><b>AI人力资源工作台</b></span><span class="ar-position"></span><button type="button" class="ar-btn" data-ar="prev">← 上份</button><button type="button" class="ar-btn" data-ar="next">下份 →</button></div><div class="ar-toolbar-secondary"><details class="ar-picker"><summary>选择 / 搜索报告 <span class="ar-catalog-count"></span></summary><div class="ar-picker-popover"><label for="ar-search">搜索全部报告与方法条目</label><input id="ar-search" type="search" placeholder="标题、分类、类型" autocomplete="off"><p class="ar-search-count" role="status" aria-live="polite"></p><div class="ar-results"></div></div></details><span class="ar-toolbar-caption">定义 ≠ 观测 ≠ 因果</span><button type="button" class="ar-btn" data-ar="evidence">来源核验</button><button type="button" class="ar-btn" data-ar="print">打印</button><button type="button" class="ar-btn" data-ar="markdown">Markdown ↓</button></div></header><nav class="ar-topnav" aria-label="报告章节导航">${navigationHTML()}</nav><div class="ar-scroll"><div class="ar-layout"><aside class="ar-sidebar"><p class="ar-eyebrow">REPORT CONTENTS</p><nav aria-label="报告侧栏目录">${navigationHTML()}</nav><div class="ar-side-note"><b>先核查，再判断</b><p>演示不等于观测；方法不等于证据。报告不会自动执行人事决策。</p></div></aside><main class="ar-main"></main></div></div><div class="ar-live ar-sr-only" role="status" aria-live="polite"></div><div class="ar-drawer-wrap" hidden><div class="ar-drawer-backdrop" data-ar="drawer-close"></div><aside class="ar-drawer" role="dialog" aria-modal="true" aria-labelledby="ar-evidence-title" tabindex="-1"><button type="button" class="ar-btn" data-ar="drawer-close">← 返回报告</button><h2 id="ar-evidence-title">证据核验清单</h2><div class="ar-evidence-body"></div></aside></div></div>`;
    isolated = Array.from(document.body.children).filter(el => !['SCRIPT','STYLE','LINK'].includes(el.tagName)).map(el => ({el,inert:el.inert}));
    isolated.forEach(({el}) => { el.inert = true; });
    document.body.appendChild(overlay);
    overlay.addEventListener('click',onClick); overlay.addEventListener('keydown',onKey);
    document.addEventListener('keydown',onOutsideKey);
    q('#ar-search').addEventListener('input',renderCatalog);
    overlay.addEventListener('change',event => { if (event.target.matches('[data-review]')) q('.ar-review-state').textContent = `已标记 ${q('.ar-checks').querySelectorAll('input:checked').length} / 5 项本地自查；未批准、未提交、未保存。`; });
    q('.ar-picker').addEventListener('toggle',() => { if (q('.ar-picker').open) q('#ar-search').focus(); });
  }
  function focusables(root) { return Array.from(root.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),summary,[tabindex="0"]')).filter(el => !el.closest('[hidden]') && !el.closest('[inert]') && el.getClientRects().length); }
  function onOutsideKey(event) {
    if (overlay && !overlay.contains(event.target)) onKey(event);
  }
  function onKey(event) {
    const drawer = q('.ar-drawer-wrap');
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!drawer.hidden) closeDrawer(); else if (q('.ar-picker').open) {q('.ar-picker').open=false;q('.ar-picker summary').focus();} else close(); }
    if (event.key === 'Tab') {
      const items = focusables(!drawer.hidden ? q('.ar-drawer') : overlay), first = items[0], last = items[items.length-1];
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || !items.includes(document.activeElement))) {event.preventDefault();last.focus();}
      else if (!event.shiftKey && (document.activeElement === last || !items.includes(document.activeElement))) {event.preventDefault();first.focus();}
    }
  }
  function onClick(event) {
    const button = event.target.closest('[data-ar]');
    if (button) {
      const action = button.dataset.ar;
      if (action === 'close') close();
      else if (action === 'prev' || action === 'next') switchRelative(action === 'prev' ? -1 : 1);
      else if (action === 'print') window.print();
      else if (action === 'markdown') downloadMarkdown();
      else if (action === 'evidence') openDrawer(button);
      else if (action === 'drawer-close') closeDrawer();
      else if (action === 'select') openEntry(catalog[Number(button.dataset.index)]);
      return;
    }
    const link = event.target.closest('[data-section]');
    if (link) {event.preventDefault(); const target = q('#ar-' + link.dataset.section); if (target) {target.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',block:'start'});q('#ar-heading-'+link.dataset.section).setAttribute('tabindex','-1');q('#ar-heading-'+link.dataset.section).focus({preventScroll:true});} }
  }
  function renderCatalog() {
    if (!overlay) return;
    const query = q('#ar-search').value.trim().toLocaleLowerCase();
    const matches = catalog.map((entry,index) => ({entry,index})).filter(({entry}) => `${entry.title} ${entry.category} ${entry.kind === 'spec' ? '方法定义 样板' : '固定虚构演示 报告'}`.toLocaleLowerCase().includes(query));
    q('.ar-catalog-count').textContent = `(${catalog.length})`;
    q('.ar-search-count').textContent = `${matches.length} / ${catalog.length} 个精确条目；同名报告与方法分别保留`;
    q('.ar-results').innerHTML = matches.length ? matches.map(({entry,index}) => `<button type="button" data-ar="select" data-index="${index}" ${current && entry.id === current.id ? 'aria-current="true"' : ''}><b>${esc(entry.title)}</b><small>${esc(entry.category)} · ${entry.kind === 'spec' ? '方法定义 / 未实测' : '既有报告 / 固定虚构'}</small></button>`).join('') : '<p class="ar-empty">没有匹配条目。请缩短关键词。</p>';
  }
  function updatePosition() {
    const index = current ? catalog.findIndex(e => e.id === current.id) : -1;
    q('.ar-position').textContent = index < 0 ? '临时报告' : `${index+1} / ${catalog.length}`;
    q('[data-ar="prev"]').disabled = index <= 0;
    q('[data-ar="next"]').disabled = index < 0 || index >= catalog.length-1;
  }
  function openEntry(entry) {
    if (!entry) return;
    const context = {category:entry.category,item:entry.item,spec:entry.spec};
    const c = normalize(entry.kind,entry.kind === 'spec' ? entry.item || {n:entry.title} : entry.report || {name:entry.title,key:'plan'},context);
    c.id = entry.id; render(c);
  }
  function switchRelative(delta) { const index = catalog.findIndex(e => e.id === current.id); if (index >= 0) openEntry(catalog[index+delta]); }
  function render(c) {
    if (!overlay) createOverlay();
    closeDrawer(false); if (observer) observer.disconnect();
    current = c; q('.ar-main').innerHTML = contentHTML(c); q('.ar-scroll').scrollTop = 0;
    q('.ar-picker').open = false; q('#ar-search').value = '';
    q('.ar-main').classList.remove('ar-switch-in'); void q('.ar-main').offsetWidth; q('.ar-main').classList.add('ar-switch-in');
    updatePosition(); renderCatalog();
    overlay.dataset.kind = c.kind; overlay.dataset.entryId = c.id;
    document.body.classList.add('ar-print-active');
    q('#ar-title').focus({preventScroll:true});
    q('.ar-live').textContent = `${c.profile.safeTitle || c.title}，${c.kind === 'spec' ? '方法设计' : '固定虚构演示'}，未实测。`;
    markSection('overview');
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => { const visible = entries.filter(e=>e.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top); if (visible.length) markSection(visible[0].target.id.replace('ar-','')); },{root:q('.ar-scroll'),rootMargin:'-5% 0px -65% 0px',threshold:0});
      q('.ar-main').querySelectorAll('.ar-section').forEach(el=>observer.observe(el));
    }
  }
  function markSection(id) { overlay.querySelectorAll('[data-section]').forEach(a => { if(a.dataset.section===id) a.setAttribute('aria-current','location'); else a.removeAttribute('aria-current'); }); }
  function openDrawer(button) {
    drawerTrigger = button;
    const p = current.profile;
    q('.ar-evidence-body').innerHTML = `<p class="ar-notice">没有后台明细读取。以下是需要补充的证据核验要求，不能视作已经取得或验证的来源。</p><h3>条目与范围</h3>${dl([['报告',p.safeTitle || current.title],['对象',current.objName],['范围',current.scope],['数据状态','未实测；固定虚构材料不是证据']])}<h3>待核查材料</h3>${list(p.sources)}<h3>每个来源应记录</h3>${list(['记录 / 文件标识、负责角色、授权依据与使用目的','版本、采集日期、观察期间、对象主键及连接规则','缺失与排除说明、分母、单位、去重与复算方法','独立复核结果、反证材料、异议处理与撤回条件'])}<div class="ar-callout">字典字段仅说明数据结构。本页不对源材料作“已核验”标记，也不生成审批。</div>`;
    q('.ar-drawer-wrap').hidden = false; q('.ar-toolbar').inert=true; q('.ar-topnav').inert=true; q('.ar-scroll').inert=true;
    q('.ar-drawer [data-ar="drawer-close"]').focus();
  }
  function closeDrawer(restore) { if (!overlay) return; const wrap=q('.ar-drawer-wrap'); if (!wrap || wrap.hidden) return; wrap.hidden=true;q('.ar-toolbar').inert=false;q('.ar-topnav').inert=false;q('.ar-scroll').inert=false;if(restore !== false && drawerTrigger && drawerTrigger.isConnected) drawerTrigger.focus();drawerTrigger=null; }
  function close() {
    if (!overlay) return;
    if (observer) observer.disconnect(); observer=null;
    document.removeEventListener('keydown',onOutsideKey);
    overlay.remove();overlay=null;current=null;
    isolated.forEach(({el,inert})=>{if(el.isConnected)el.inert=inert;});isolated=[];
    document.body.style.overflow=bodyStyle.overflow;document.body.style.paddingRight=bodyStyle.paddingRight;
    document.body.classList.remove('ar-print-active');
    if (trigger && trigger.isConnected && !trigger.disabled) trigger.focus({preventScroll:true});trigger=null;
  }
  function readableText(node) {
    if (node.nodeType === 3) return node.textContent;
    if (node.nodeType !== 1 || ['BUTTON','INPUT','SCRIPT','STYLE'].includes(node.tagName)) return '';
    const block = ['SECTION','DIV','P','H2','H3','LI','DT','DD','SUMMARY','TR','LABEL','ARTICLE','DETAILS'].includes(node.tagName);
    return (block ? '\n' : '') + Array.from(node.childNodes).map(readableText).join(node.tagName === 'TR' ? ' | ' : '') + (block ? '\n' : '');
  }
  function downloadMarkdown() {
    if (!current) return;
    const title = current.profile.safeTitle || current.title;
    const metadata = [`# ${title}`,'',`- 原条目：${current.title}`,`- 分类：${current.category}`,`- 对象：${current.objName}`,`- 范围：${current.scope}`,`- 数据性质：${current.demo ? '固定虚构演示' : '方法设计 / 安全替代'}；未实测`,`- 观察期间：未提供 / 未核验`,`- 权限：只读；未批准、未提交、无真实模型或人事写入`,''];
    const lines = Array.from(q('.ar-main').querySelectorAll('.ar-section')).map(el=>`## ${el.querySelector('h2').textContent}\n\n${readableText(el).replace(/\n[ \t]*\n(?:[ \t]*\n)+/g,'\n\n').trim()}\n`);
    const url=URL.createObjectURL(new Blob([metadata.join('\n')+'\n'+lines.join('\n')],{type:'text/markdown;charset=utf-8'}));
    const anchor=document.createElement('a');anchor.href=url;anchor.download=`AI人力资源工作台_${title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')}_未实测.md`;document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    q('.ar-live').textContent='已下载当前报告 Markdown，包含范围、数据性质、来源要求与复核状态；不表示已批准。';
  }
  window.AifleeReports = {
    setCatalog(entries) { catalog=arr(entries).map((entry,index)=>Object.assign({},entry,{id:String(entry.id || `${entry.kind || 'report'}-${index}`),title:String(entry.title || (entry.report && entry.report.name) || (entry.item && entry.item.n) || '未命名条目'),category:String(entry.category || '综合报告'),kind:entry.kind === 'spec' ? 'spec' : 'report'})); if(overlay){updatePosition();renderCatalog();} return catalog.length; },
    mount(report,context) { if (!report || typeof report !== 'object') return false;render(normalize('report',report,context));return true; },
    openSpec(item,category,context) { if (!item || typeof item !== 'object') return false;render(normalize('spec',item,Object.assign({},context || {},{category:category || (context && context.category)})));return true; },
    close
  };
})();
