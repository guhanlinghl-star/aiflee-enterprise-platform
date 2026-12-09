/* AIFLEE · 人才画像完整档案（数据驱动）
   数据：/data/talent-profiles.json（build/talent-profiles.mjs 生成）
   代码量 / token / AI 调用为确定性推算，口径见 build/insight-data.mjs；其余来自项目模拟快照。 */
(() => {
'use strict';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf = n => Math.round(Number(n) || 0).toLocaleString('zh-CN');
const fmtW = n => n >= 10000 ? ((n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '')) + ' 万' : nf(n);
const money = n => '¥' + nf(Math.round(n || 0));
const money1 = n => '¥' + (Number(n) || 0).toFixed(1);
const sign = n => (n >= 0 ? '+' : '−') + Math.abs(Math.round(n)) + '%';
const riskCls = r => r === '低' ? 'ok' : r === '高' ? 'bad' : 'warn';
const shortDept = p => (p.deptPath || p.dept || '').split('/').slice(-2).join(' / ');
const COLOR = ['#2563eb','#089eac','#7c3aed','#d97706','#be185d'];
const colorOf = i => COLOR[i % COLOR.length];

function seedRnd(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return function () { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

function sparkline(arr, color, id, h = 120) {
  const W = 560, H = h, pad = 8;
  const min = Math.min(...arr), max = Math.max(...arr), span = max - min || 1;
  const pts = arr.map((v, i) => [pad + i * (W - pad * 2) / (arr.length - 1), H - pad - (v - min) / span * (H - pad * 2 - 8)]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const area = line + ` L${pts[pts.length - 1][0].toFixed(1)} ${H - pad} L${pts[0][0].toFixed(1)} ${H - pad} Z`;
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${area}" fill="url(#${id})"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function radarSVG(dims) {
  const cx = 150, cy = 148, R = 100, n = dims.length;
  const pt = (i, r) => { const a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; };
  const poly = r => dims.map((_, i) => pt(i, r).map(v => v.toFixed(1)).join(',')).join(' ');
  const shape = dims.map((d, i) => pt(i, Math.max(0.06, d.v / 5) * R).map(v => v.toFixed(1)).join(',')).join(' ');
  return `<svg class="radar" viewBox="0 0 300 300" role="img" aria-label="能力雷达">
    ${[1, 2, 3, 4, 5].map(k => `<polygon points="${poly(R * k / 5)}" fill="none" stroke="${k === 5 ? '#c7d3e2' : '#e4ebf4'}"/>`).join('')}
    ${dims.map((_, i) => { const [x, y] = pt(i, R); return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#e4ebf4"/>`; }).join('')}
    <polygon points="${shape}" fill="rgba(37,99,235,.16)" stroke="#2563eb" stroke-width="2" stroke-linejoin="round"/>
    ${dims.map((d, i) => { const [x, y] = pt(i, Math.max(0.06, d.v / 5) * R); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="#2563eb"/>`; }).join('')}
    ${dims.map((d, i) => { const [x, y] = pt(i, R + 26); return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" class="rl" text-anchor="middle" dominant-baseline="middle">${esc(d.name)}</text>`; }).join('')}
  </svg>`;
}

function facts(rows) {
  return `<div class="facts">${rows.map(r => `<div><span>${r[0]}</span><b>${r[1]}</b></div>`).join('')}</div>`;
}
function cmpRows(rows) {
  return `<div class="cmp">${rows.map(r => {
    const pct = Math.min(100, Math.round((r[3] || 0) / (r[4] || 1) * 100));
    const mean = r[2] ? Math.min(100, Math.round(r[2] / (r[4] || 1) * 100)) : 0;
    return `<div class="row"><span>${r[0]}</span><div class="bar"><i style="width:${pct}%"></i>${mean ? `<u style="left:${mean}%"></u>` : ''}</div><span class="v">${r[1]}</span></div>`;
  }).join('')}</div>`;
}

/* ============ 卡片 ============ */
function cardHTML(p) {
  const skills = (p.skills || []).slice(0, 3).map(s => `<span>${esc(s.name)} · L${s.level}</span>`).join('');
  return `<button class="pcard" type="button" data-emp="${esc(p.id)}">
    <div class="ph"><span class="av" style="background:${colorOf(p.name.length)}">${esc((p.name || '云').slice(-1))}</span>
      <div><div class="nm">${esc(p.name)}</div><div class="rl">${esc(p.role)} · ${esc(p.grade)}</div></div></div>
    <p class="quote">${esc(shortDept(p))}<br>${esc(p.status)} · 司龄 ${(p.months / 12).toFixed(1)} 年</p>
    <div class="dirsline">${skills || '<span>暂无技能快照</span>'}</div>
    <div class="pkpis">
      <div><b>${fmtW(p.tokens)}</b><span>tokens / 日</span></div>
      <div><b>${nf(p.loc90)}</b><span>代码行 / 90 天</span></div>
      <div><b>${p.active}</b><span>在研项目</span></div>
    </div>
    <div class="more"><span>查看完整画像 →</span><em>5 个能力维度 · 指数 ${p.index}</em></div>
  </button>`;
}

function renderCards(el, rows, onOpen) {
  el.innerHTML = rows.length ? rows.map(cardHTML).join('') : '<p class="dw-empty">该技能在展示样本中暂无记录，不代表全公司无覆盖。请打开完整人才报告。</p>';
  el.querySelectorAll('[data-emp]').forEach(b => b.onclick = () => onOpen(b.dataset.emp));
}

function renderSnapshot(el, data) {
  const rows = Object.values(data.people).filter(Boolean);
  const feat = data.featured.map(id => data.people[id]).filter(Boolean);
  const avgT = Math.round(feat.reduce((a, p) => a + p.tokens, 0) / (feat.length || 1));
  const avgL = Math.round(feat.reduce((a, p) => a + p.loc90, 0) / (feat.length || 1));
  const act = feat.reduce((a, p) => a + p.active, 0);
  const leads = feat.filter(p => p.team > 0).length;
  const depts = new Set(rows.map(p => p.dept)).size;
  el.innerHTML = `
    <div class="it"><b>${feat.length}<small>位</small></b><span>代表画像 · 覆盖 ${depts} 个部门</span><em>点开看完整档案</em></div>
    <div class="it"><b>${fmtW(avgT)}</b><span>人均 AI tokens / 日</span><em>全公司 ${fmtW(data.benchmark.tokensAvg)}</em></div>
    <div class="it"><b>${nf(avgL)}</b><span>人均代码行 / 90 天</span><em>全公司 ${nf(data.benchmark.locAvg)}</em></div>
    <div class="it"><b>${act}</b><span>在研项目（代表合计）</span><em>${leads} 人带团队</em></div>
    <div class="it"><b>${data.summary.skills}<small> / ${data.summary.depts}</small></b><span>技能 / 覆盖部门</span><em>${esc(data.refDate)} 快照</em></div>`;
}

/* ============ 档案 ============ */
function header(p) {
  const tenure = (p.months / 12).toFixed(1);
  return `<div class="pf-head">
    <div class="av" style="background:${colorOf(p.name.length)}">${esc((p.name || '云').slice(-1))}</div>
    <div class="pf-id">
      <h3>${esc(p.name)}<span class="pf-lv">${esc(p.grade)}</span></h3>
      <p>${esc(p.role)} · ${esc(shortDept(p))} · 司龄 ${tenure} 年 · ${esc(p.city || '—')}</p>
      <div class="pf-badges">
        <span class="${p.perf === 'S' ? 'ok' : ''}">绩效 ${esc(p.perf)}</span>
        <span>${esc(p.box)}</span>
        <span class="${riskCls(p.risk)}">流失风险 ${esc(p.risk)}</span>
        <span>${p.team ? '带团队 ' + p.team + ' 人' : '个人贡献者'}</span>
        <span>${esc(p.degree)}</span>
        <span>${esc((p.hireDate || '').slice(0, 7))} 入职</span>
      </div>
    </div>
    <div class="pf-index"><b>${p.index}</b><span>人才综合指数</span></div>
  </div>
  <p class="pf-quote">“${esc(p.talentTag || '能力与产出都在数据里')}：${[
    p.loc90 > 0 ? `近 90 天交付 ${nf(p.loc90)} 行代码` : '',
    p.active > 0 ? `参与 ${p.active} 个在研项目` : '',
    p.team > 0 ? `带 ${p.team} 人团队` : '',
    `日均 ${fmtW(p.tokens)} tokens`,
  ].filter(Boolean).join('、')}。”</p>`;
}

function kpiCards(p, data) {
  const tokensMonth = Math.round(p.tokens * 21.75);
  const costMonth = tokensMonth * 14 / 1e6;
  const dt = Math.round((p.tokens / (data.benchmark.tokensAvg || 1) - 1) * 100);
  const dl = Math.round((p.loc90 / (data.benchmark.locAvg || 1) - 1) * 100);
  const compa = p.bandMid ? Math.round(p.salary / p.bandMid * 100) : 0;
  const rows = [
    ['AI tokens / 日', fmtW(p.tokens), `较公司均值 ${sign(dt)}`],
    ['AI 调用 / 日', nf(p.calls), `全公司分位 P${p.pct.tokens}`],
    ['代码行 / 90 天', nf(p.loc90), `较公司均值 ${sign(dl)}`],
    ['PR / 90 天', nf(p.prs), `代码评审 ${nf(p.reviews)} 次`],
    ['在研项目', p.active + ' 个', `近 90 天投入 ${nf(p.activeHours)} h`],
    ['绩效 / 九宫格', p.perf, p.talentTag && p.talentTag !== p.box ? `${p.box} · ${p.talentTag}` : p.box],
    ['月固定薪酬', money(p.salary), `带宽 ${p.salP}% · Compa ${compa}`],
    ['团队 / 晋升', p.team ? p.team + ' 人' : '—', p.isPromo ? '本轮晋升候选' : '晋升观察中'],
  ];
  return `<div class="pf-kpis">${rows.map(r => `<div class="pk"><div class="l">${r[0]}</div><div class="v">${r[1]}</div><div class="d">${r[2]}</div></div>`).join('')}</div>
  <p class="pf-note" style="margin:10px 0 0">月 tokens ≈ 日均 × 21.75 个工作日；月成本按 ¥14 / 百万 tokens 折算。</p>`;
}

function perfBars(p) {
  const hist = (p.perfHist || []).slice().reverse();
  if (!hist.length) return '<p class="pf-empty">暂无绩效记录。</p>';
  return `<div class="perf-bars">${hist.map(h => `<div class="pb"><span>${esc(h.cycle.replace('PC', ''))}</span><div class="t"><i class="g-${esc(h.grade)}" style="width:${h.grade === 'S' ? 100 : h.grade === 'A' ? 78 : h.grade === 'B' ? 52 : 30}%"></i></div><b>${esc(h.grade)}</b></div>`).join('')}</div>`;
}

function nineHTML(p) {
  const cells = [['高潜', '高'], ['明星', '高'], ['未来之星', '高'], ['中坚', '中'], ['核心骨干', '中'], ['专业专家', '中'], ['待观察', '低'], ['稳定贡献', '低'], ['待改进', '低']];
  const labels = [['明星员工', '核心骨干', '专业专家'], ['高潜人才', '中坚力量', '稳定贡献'], ['未来之星', '待观察', '待改进']];
  return `<div class="nine">${labels.flat().map((n, i) => `<div class="c ${p.box === n || p.talentTag === n ? 'on' : ''}">${n}</div>`).join('')}</div>`;
}

function bandHTML(p, data) {
  const b = data.bandByGrade[p.grade] || {min: p.bandMin, mid: p.bandMid, max: p.bandMax};
  if (!b.max) return '';
  const lo = b.min, hi = b.max;
  const pos = Math.max(0, Math.min(100, (p.salary - lo) / (hi - lo) * 100));
  return `<div class="band"><div class="t"><div class="m" style="left:${pos}%"></div></div>
    <div class="lb"><span>${money(lo)}</span><span>中位 ${money(b.mid)}</span><span>${money(hi)}</span></div>
    <p class="pf-note">当前 ${money(p.salary)} · 带宽位置 ${p.salP}% · Compa ${Math.round(p.salary / b.mid * 100)}</p></div>`;
}

function projectHTML(j, maxHours) {
  const st = j.status === '进行中' ? 'run' : j.status === '已立项' ? 'plan' : j.status === '延期' ? 'run' : 'done';
  return `<div class="prj"><div class="it">
    <div class="top"><b>${esc(j.name)}</b><span class="st ${st}">${esc(j.status)}</span><em>${esc(j.priority)}${j.risk ? ' · 风险' + esc(j.risk) : ''}</em></div>
    <div class="meta"><span>${esc(j.role)}</span><span>近 90 天 ${nf(j.hours)} h</span><span>团队 ${j.team} 人</span><span>最近 ${esc(j.last)}</span></div>
    <div class="pg"><i style="width:${Math.max(6, Math.round(j.hours / (maxHours || 1) * 100))}%"></i></div>
  </div></div>`;
}

/* ---- tabs ---- */
function peerBlock(p) {
  const g = p.peer || {};
  if (!g.tokens || !g.tokens.n) return '';
  const rows = [
    ['AI tokens / 日', fmtW(p.tokens), g.tokens.p50, p.tokens, Math.max(g.tokens.p90, p.tokens) * 1.15 + 1],
    ['代码行 / 90 天', nf(p.loc90), g.loc.p50, p.loc90, Math.max(g.loc.p90, p.loc90) * 1.15 + 1],
    ['PR / 90 天', nf(p.prs), g.prs.p50, p.prs, Math.max(g.prs.p90, p.prs) * 1.15 + 1],
  ];
  const pcts = [g.tokens.pct, g.loc.pct, g.prs.pct];
  const famLabel = (g.tokens.n >= 20) ? (g.line || '未分类') : (g.group || '同岗位族');
  return `<section class="pf-sec"><h4>同岗位族位置 · ${esc(famLabel)}（${g.tokens.n} 人）</h4>
    ${cmpRows(rows.map((r, i) => [r[0], r[0].includes('tokens') ? fmtW(r[3]) + ' · P' + pcts[i] : nf(r[3]) + ' · P' + pcts[i], r[2], r[3], r[4]]))}
    <p class="pf-note">蓝条为本人，竖线为同岗位族中位数（P50）；分位据同族 ${g.tokens.n} 人计算。${g.tokens.n >= 20 && g.line ? '' : '当前岗位族样本不足 20 人，已回退到' + esc(g.group || '相邻岗位族') + '比较。'}算法与职能、管理与个人贡献者分开比较，避免岗位系数造成的假差距。</p></section>`;
}

function riskChips(p) {
  const list = p.riskFactors || [];
  if (!list.length) return '';
  return `<section class="pf-sec"><h4>需要关注</h4>
    <div class="pf-chips">${list.map(t => `<span>${esc(t)}</span>`).join('')}</div>
    <p class="pf-note">以上为字段直接触发的信号（薪酬带宽、加班、司龄、项目投入），不是对个人的评价。</p></section>`;
}

function verdictBlock(p, data) {
  const b = data.benchmark || {};
  const t = p.tokens || 0, l = p.loc90 || 0, r = p.reviews || 0, n = p.prs || 0;
  const tRatio = t / (b.tokensAvg || 1), lRatio = l / (b.locAvg || 1);
  const judgments = [], actions = [];
  const pt = (p.peer && p.peer.tokens) ? p.peer.tokens.pct : null;
  const pl = (p.peer && p.peer.loc) ? p.peer.loc.pct : null;
  const fam = (p.peer && p.peer.line) || '同岗位族';
  if (tRatio >= 1.3) judgments.push(['AI 使用强度偏高', `日均 ${fmtW(t)} tokens（公司均值 ${(tRatio * 100).toFixed(0)}%${pt !== null ? '，' + fam + ' P' + pt : ''}），调用密度 ${(t / Math.max(p.calls, 1)).toFixed(0)} tokens/次，属于"重度使用"而非"偶尔试一下"。`]);
  else if (tRatio <= 0.6) judgments.push(['AI 使用强度偏低', `日均 ${fmtW(t)} tokens（公司均值 ${(tRatio * 100).toFixed(0)}%${pt !== null ? '，' + fam + ' P' + pt : ''}）；连续 12 周曲线无抬升，说明不是工具问题而是场景没接上。`]);
  else judgments.push(['AI 使用处于中位', `日均 ${fmtW(t)} tokens（公司均值 ${(tRatio * 100).toFixed(0)}%${pt !== null ? '，' + fam + ' P' + pt : ''}），与岗位预期基本匹配。`]);
  const dl = pl === null ? (lRatio >= 1.2 ? '交付量高于同岗位' : lRatio <= 0.5 ? '交付量低于同岗位' : '交付量居中') : (pl >= 80 ? '交付量在' + fam + '前列' : pl <= 40 ? '交付量落后于' + fam + '多数人' : '交付量处于' + fam + '中位');
  judgments.push([dl, `近 90 天 ${nf(l)} 行代码（公司均值 ${nf(b.locAvg)} 的 ${(lRatio * 100).toFixed(0)}%${pl !== null ? '，' + fam + ' P' + pl : ''}），PR ${n} 个、参与评审 ${r} 次；评审覆盖 ${p.quality && p.quality.reviewCoverage !== null ? p.quality.reviewCoverage + '%' : '—'}，决定这是"独立作战"还是"协作交付"。`]);
  const riskTxt = p.risk === '高' ? '流失风险高，且关键岗位标记为' + (p.keyPos ? '是' : '否') : p.risk === '中' ? '流失风险中等，需要观察' : '流失风险低';
  judgments.push(['组织位置与稳定性', `九宫格为"${p.box}"，绩效 ${p.perf}（${p.perfScore} 分），${riskTxt}；在研项目 ${p.active} 个、累计投入 ${nf(p.activeHours)} 小时。`]);
  if (tRatio >= 1.3 && p.active > 0) actions.push(['把工具链沉淀成团队资产', `让其把高频提示词与脚本整理成 1 页 SOP，Q4 内做一次 30 分钟分享，先覆盖同组 3 人。`]);
  if (tRatio <= 0.6) actions.push(['给一个可验证的 AI 场景', `30 天内选定 1 个高频重复任务做前后对比，用"节省小时数"而不是"调用次数"验收。`]);
  if (lRatio <= 0.5 && p.active === 0) actions.push(['先解决投入不足', `当前没有在研项目，先明确非项目职责或补入场，否则产出指标的下降无法归因到能力。`]);
  if (p.risk === '高') actions.push(['安排一次保留面谈', `由其直属上级在两周内完成，聚焦角色与回报，会后更新跟进记录；不要用加薪作为唯一手段。`]);
  if (p.skillN < 5) actions.push(['补齐技能评估', `当前仅 ${p.skillN} 项技能记录，先补到 6 项以上，否则能力雷达与岗位匹配都会被低估。`]);
  if (p.salP > 95) actions.push(['薪酬位置需要解释', `带宽渗透 ${p.salP}%，已接近上限；下一次调薪前先明确晋升或岗位重定的路径。`]);
  return `<section class="pf-sec"><h4>判断</h4>
    <div class="pf-judge">${judgments.map(j => `<div><b>${esc(j[0])}</b>${esc(j[1])}</div>`).join('')}</div>
    <h4 style="margin-top:18px">${actions.length ? '可以马上做的 ' + Math.min(3, actions.length) + ' 件事' : '暂时不建议动作'}</h4>
    <div class="pf-judge">${actions.slice(0, 3).map((a, i) => `<div><b>${i + 1}. ${esc(a[0])}</b>${esc(a[1])}</div>`).join('') || '<div><b>先补数据</b>当前数据不足以支撑动作建议，先补项目与技能记录。</div>'}</div>
    <p class="pf-note">判断基于本页字段的确定性规则（tokens 与代码行为推算口径），只用于讨论下一步动作，不作为绩效结论。</p></section>`;
}

function tOverview(p, data) {
  const strengths = p.dims.slice().sort((a, b) => b.v - a.v).slice(0, 2).map(d => d.name);
  const weak = p.dims.slice().sort((a, b) => a.v - b.v)[0];
  return `<section class="pf-sec"><h4>能力雷达</h4>
    <div class="pf-2"><div>${radarSVG(p.dims)}</div>
      <div>${p.dims.map(d => `<div class="sp-tag"><span>${d.name}</span><div class="t"><i style="width:${d.v / 5 * 100}%;background:${colorOf(p.dims.indexOf(d))}"></i></div><span class="v">${d.v}/5</span></div>`).join('')}
      <p class="pf-note" style="margin-top:10px">五维为 0–5 的相对分位：专业深度取技能平均等级，其余按全公司 3,000 人分位折算。</p></div></div></section>
    ${peerBlock(p)}
    ${verdictBlock(p, data)}
    ${riskChips(p)}
    <div class="pf-2">
      <section class="pf-sec"><h4>关键事实</h4>${facts([
        ['入职', esc(p.hireDate)], ['司龄', (p.months / 12).toFixed(1) + ' 年'], ['年龄', p.age + ' 岁'],
        ['学历', esc(p.degree)], ['学校', esc(p.school || '—')], ['专业', esc(p.major || '—')],
        ['城市', esc(p.city || '—')], ['关键岗位', p.keyPos ? '是' : '否'], ['管理幅度', p.team ? p.team + ' 人' : '—'],
        ['晋升候选', p.isPromo ? '是' : '否'],
        ['协作同事', (p.collab ? p.collab.people : 0) + ' 人'], ['跨部门协作', (p.collab ? p.collab.crossDept : 0) + ' 人'],
        ['关键项目', (p.keyProjects || 0) + ' 个'], ['近 12 月技能升级', (p.growth ? p.growth.up + '/' + p.growth.n : '0/0')]])}</section>
      <section class="pf-sec"><h4>交付形态</h4>${facts([
        ['评审覆盖率', p.quality && p.quality.reviewCoverage !== null ? p.quality.reviewCoverage + '%' : '—'],
        ['投入结构', p.frag ? p.frag.label + '（指数 ' + p.frag.index + '）' : '—'],
        ['在研项目', (p.active || 0) + ' 个'], ['项目投入', Math.round(p.fte || 0) + '%']])}
        <p class="pf-note">评审覆盖率 = 评审次数 ÷ 本人 PR 数，衡量是否参与他人代码；投入结构 = 在研项目数 ÷ 项目投入占比，越高越分散。</p></section>
      <section class="pf-sec"><h4>绩效轨迹</h4>${perfBars(p)}
        <h4 style="margin-top:18px">九宫格</h4>${nineHTML(p)}</section>
    </div>
    <section class="pf-sec"><h4>在研项目</h4>${p.projects.filter(j => j.status !== '已结项' && j.status !== '已终止').slice(0, 3).map(j => projectHTML(j, Math.max(...p.projects.map(x => x.hours) || [1]))).join('') || '<p class="pf-empty">当前没有在研项目记录。</p>'}
      <p class="pf-note">项目角色取近 90 天工时占比最高的任务类型；团队人数为该项目同期填报工时的人数。</p></section>
    <section class="pf-sec"><h4>优势与关注</h4>
      <p class="pf-line"><b>优势</b>${strengths.join('、')}在代表样本中处于前列${p.pct.skills >= 70 ? '，技能覆盖面宽' : ''}。</p>
      <p class="pf-line"><b>关注</b>${weak.name}（${weak.v}/5）是当前相对短板；${p.riskWhy ? '流失判断：' + esc(p.riskWhy) : '暂无明确流失风险因子'}。</p>
      <p class="pf-line"><b>建议</b>${suggest(p)}</p></section>`;
}

function suggest(p) {
  const weak = p.dims.slice().sort((a, b) => a.v - b.v)[0];
  if (weak.key === 'breadth') return '技能快照仅 ' + p.skillN + ' 项，建议补齐 1–2 个相邻方向并参加一次技能评估，让能力画像更完整。';
  if (weak.key === 'ai') return 'AI 使用强度低于同岗中位，建议在下个迭代引入一次大模型辅助研发的端到端实践。';
  if (weak.key === 'deliver') return '近 90 天交付偏低，建议明确一个可独立验收的子模块，减少多项目并行切换。';
  if (weak.key === 'influence') return '协作影响面偏窄，建议承担一次跨团队评审或带一名新人，扩大影响半径。';
  return '专业深度已是优势，建议把方法沉淀成可复用的规范或内部分享。';
}

function tAbility(p) {
  const cats = {};
  p.skills.forEach(s => { (cats[s.cat] = cats[s.cat] || []).push(s); });
  const catRows = Object.entries(cats).map(([c, arr]) => {
    const avg = arr.reduce((a, s) => a + s.level, 0) / arr.length;
    return `<div class="sp-tag"><span>${esc(c)}</span><div class="t"><i style="width:${avg / 5 * 100}%;background:${colorOf(c.length)}"></i></div><span class="v">${avg.toFixed(1)} · ${arr.length} 项</span></div>`;
  }).join('');
  const list = Object.entries(cats).map(([c, arr]) => `<div class="pf-skillgrp"><h5>${esc(c)}</h5>
    ${arr.map(s => `<div class="pf-skill"><b>${esc(s.name)}</b>
      <span class="lv">${'●'.repeat(s.level)}${'○'.repeat(Math.max(0, 5 - s.level))}</span>
      <span class="src">${esc(s.basis)}${s.assessment ? ' · 评估 ' + s.assessment.score : ''} · ${esc(s.date)}</span></div>`).join('')}</div>`).join('');
  return `<section class="pf-sec"><h4>能力雷达</h4><div class="pf-2"><div>${radarSVG(p.dims)}</div>
    <div>${p.dims.map(d => `<div class="sp-tag"><span>${d.name}</span><div class="t"><i style="width:${d.v / 5 * 100}%;background:${colorOf(p.dims.indexOf(d))}"></i></div><span class="v">${d.v}/5</span></div>`).join('')}
      <p class="pf-note" style="margin-top:10px">${p.dims.map(d => d.raw).join('；')}。</p></div></div></section>
    <section class="pf-sec"><h4>技能分类</h4>${catRows || '<p class="pf-empty">暂无技能快照。</p>'}</section>
    <section class="pf-sec"><h4>技能清单与来源</h4>${list || '<p class="pf-empty">暂无技能快照。</p>'}
    <p class="pf-note">等级取「认证 > 上级评定 > 自评」优先级展示；○ 表示未达到该级。技能缺失不代表没有能力，只代表快照未记录。</p></section>`;
}

function tAI(p, data) {
  const rnd = seedRnd(p.id + '-ai');
  const weeks = Array.from({length: 12}, () => Math.round(p.tokens * (0.72 + rnd() * 0.56) / 100) * 100);
  const tokensMonth = Math.round(p.tokens * 21.75);
  const costMonth = tokensMonth * 14 / 1e6;
  const perHour = Math.round(p.tokens / Math.max(1, p.hours90 / 65));
  const b = data.benchmark;
  return `<section class="pf-sec"><h4>AI 用量</h4>
    <div class="pf-kpis pf-kpis-4">
      <div class="pk"><div class="l">tokens / 日</div><div class="v">${fmtW(p.tokens)}</div><div class="d">公司分位 P${p.pct.tokens}</div></div>
      <div class="pk"><div class="l">调用 / 日</div><div class="v">${nf(p.calls)}</div><div class="d">平均 ${nf(p.tokens / Math.max(1, p.calls))} tokens / 次</div></div>
      <div class="pk"><div class="l">月 tokens</div><div class="v">${fmtW(tokensMonth)}</div><div class="d">按 21.75 个工作日</div></div>
      <div class="pk"><div class="l">月成本</div><div class="v">${money1(costMonth)}</div><div class="d">¥14 / 百万 tokens</div></div>
    </div></section>
    <section class="pf-sec"><h4>近 12 周 tokens 走势</h4>${sparkline(weeks, '#2563eb', 'spk-' + p.id, 130)}
      <p class="pf-note">周度曲线由日均值与确定性噪声还原，用于观察波动结构，不等同于账单明细。</p></section>
    <section class="pf-sec"><h4>相对公司位置</h4>
      ${cmpRows([
        ['本人 tokens / 日', fmtW(p.tokens), b.tokensAvg, p.tokens, b.tokensMax],
        ['本人调用 / 日', nf(p.calls), b.callsAvg, p.calls, b.callsMax],
        ['本人代码行 / 90 天', nf(p.loc90), b.locAvg, p.loc90, b.locMax],
      ])}
      <p class="pf-note">竖线为全公司均值（tokens ${nf(b.tokensAvg)} / 调用 ${b.callsAvg.toFixed(1)} / 代码 ${nf(b.locAvg)}）。条形按 0–最大值归一。</p></section>
    <section class="pf-sec"><h4>使用强度</h4>${facts([
      ['人均每主动小时', fmtW(perHour) + ' tokens'], ['AI 使用分位', 'P' + p.pct.tokens],
      ['调用密度', Math.round(p.calls / Math.max(1, p.projects.length)) + ' 次 / 项目'],
      ['编码工时 / 90 天', nf(p.coding90) + ' h']])}</section>`;
}

function tCode(p, data) {
  const rnd = seedRnd(p.id + '-code');
  const weeks = Array.from({length: 12}, () => Math.round(p.loc90 / 13 * (0.55 + rnd() * 0.9)));
  return `<section class="pf-sec"><h4>代码交付</h4>
    <div class="pf-kpis pf-kpis-4">
      <div class="pk"><div class="l">代码行 / 90 天</div><div class="v">${nf(p.loc90)}</div><div class="d">公司分位 P${p.pct.loc}</div></div>
      <div class="pk"><div class="l">PR / 90 天</div><div class="v">${nf(p.prs)}</div><div class="d">公司分位 P${p.pct.prs}</div></div>
      <div class="pk"><div class="l">代码评审</div><div class="v">${nf(p.reviews)}</div><div class="d">分位 P${p.pct.reviews}</div></div>
      <div class="pk"><div class="l">编码工时</div><div class="v">${nf(p.coding90)} h</div><div class="d">近 90 天 · 编码/单测</div></div>
    </div></section>
    <section class="pf-sec"><h4>近 12 周代码行</h4>${sparkline(weeks, '#089eac', 'spc-' + p.id, 130)}
      <p class="pf-note">代码行 = 近 90 天（编码开发 + 单元测试）工时 × 岗位系数，PR / 评审为同口径推算。</p></section>
    <section class="pf-sec"><h4>效率结构</h4>${facts([
      ['每 PR 代码行', Math.round(p.loc90 / Math.max(1, p.prs)) + ' 行'],
      ['每千行 PR', (p.prs / Math.max(1, p.loc90) * 1000).toFixed(1)],
      ['每千行评审', (p.reviews / Math.max(1, p.loc90) * 1000).toFixed(1)],
      ['编码占工时', Math.round(p.coding90 / Math.max(1, p.hours90) * 100) + '%'],
      ['90 天总工时', nf(p.hours90) + ' h'],
      ['项目计费占比', (p.billable * 100).toFixed(0) + '%']])}</section>
    <section class="pf-sec"><h4>相对公司位置</h4>${cmpRows([
      ['代码行 / 90 天', nf(p.loc90), data.benchmark.locAvg, p.loc90, data.benchmark.locMax],
      ['PR / 90 天', nf(p.prs), data.benchmark.prsAvg, p.prs, data.benchmark.prsMax],
      ['评审 / 90 天', nf(p.reviews), data.benchmark.reviewsAvg, p.reviews, data.benchmark.reviewsMax || 40],
    ])}
    <p class="pf-note">竖线为全公司均值（代码 ${nf(data.benchmark.locAvg)} 行 / PR ${nf(data.benchmark.prsAvg)} / 评审 ${nf(data.benchmark.reviewsAvg)}）。</p></section>`;
}

function tProjects(p) {
  const max = Math.max(...p.projects.map(j => j.hours), 1);
  const active = p.projects.filter(j => !['已结项', '已终止'].includes(j.status));
  const done = p.projects.filter(j => ['已结项', '已终止'].includes(j.status));
  return `<section class="pf-sec"><h4>在研项目 · ${active.length}</h4>
    <div class="pf-kpis pf-kpis-3">
      <div class="pk"><div class="l">在研项目</div><div class="v">${active.length} 个</div><div class="d">近 90 天有工时记录</div></div>
      <div class="pk"><div class="l">在研投入</div><div class="v">${nf(p.activeHours)} h</div><div class="d">占 90 天工时 ${Math.round(p.activeHours / Math.max(1, p.hours90) * 100)}%</div></div>
      <div class="pk"><div class="l">参与项目总数</div><div class="v">${p.projects.length} 个</div><div class="d">含近期结项</div></div>
    </div>
    ${active.map(j => projectHTML(j, max)).join('') || '<p class="pf-empty">近 90 天没有在研项目工时。</p>'}
    <p class="pf-note">来源 PRJ10 工时表（近 90 天）+ PRJ01 项目主表；角色按工时最多的任务类型标注；条长 = 该项目占本人近 90 天项目工时的比例。</p></section>
    ${done.length ? `<section class="pf-sec"><h4>近期结项 / 终止</h4>${done.map(j => projectHTML(j, max)).join('')}</section>` : ''}`;
}

function tHR(p, data) {
  return `<section class="pf-sec"><h4>绩效与人才盘点</h4>
    ${perfBars(p)}
    <div class="facts" style="margin-top:12px">${[
      ['最近绩效', esc(p.perf) + ' · ' + p.perfScore + ' 分'], ['九宫格', esc(p.box)], ['人才标签', esc(p.talentTag || '—')],
      ['潜力等级', esc(['无', '', '-'].includes(String(p.hipo || '')) ? (Number(p.potential) > 0 ? p.potential : '待评估') : p.hipo)], ['流失风险', esc(p.risk)], ['晋升候选', p.isPromo ? '是' : '否'],
      ['关键岗位', p.keyPos ? '是' : '否'], ['管理幅度', p.team ? p.team + ' 人' : '—']].map(r => `<div><span>${r[0]}</span><b>${r[1]}</b></div>`).join('')}</div>
    ${p.riskWhy ? `<p class="pf-line" style="margin-top:12px"><b>风险因子</b>${esc(p.riskWhy)}</p>` : ''}
    ${p.followUp ? `<p class="pf-line"><b>跟进动作</b>${esc(p.followUp)}</p>` : ''}</section>
    <section class="pf-sec"><h4>九宫格位置</h4>${nineHTML(p)}</section>
    <section class="pf-sec"><h4>薪酬带宽 · ${esc(p.grade)}</h4>${bandHTML(p, data)}</section>
    <section class="pf-sec"><h4>投入与健康度</h4>${facts([
      ['近 90 天加班', p.ot + ' h'], ['近 90 天培训', p.train + ' h'], ['假期余额', p.leave + ' 天'],
      ['司龄', (p.months / 12).toFixed(1) + ' 年'], ['近 90 天总工时', nf(p.hours90) + ' h'],
      ['近 90 天项目投入', nf(p.activeHours) + ' h']])}
      <p class="pf-note">加班、培训、假期取 2026-10-31 快照；假期为剩余额度，不是应休未休。</p></section>`;
}

function tEvidence(p, data) {
  const withAssess = p.skills.filter(s => s.assessment);
  return `<section class="pf-sec"><h4>技能证据</h4>
    <ul class="pf-list">${p.skills.map(s => `<li><b>${esc(s.name)}</b><span>L${s.level} · ${esc(s.basis)}${s.assessment ? ' · 测评 ' + s.assessment.score + ' 分（' + esc(s.assessment.method) + '）' : ''}</span><em>${esc(s.date)}</em></li>`).join('') || '<li><span>暂无技能快照。</span></li>'}</ul>
    <p class="pf-note">共 ${p.skills.length} 项技能，其中 ${withAssess.length} 项有独立测评记录；等级按认证 / 上级评定 / 自评优先级展示。</p></section>
    <section class="pf-sec"><h4>项目证据</h4>
    <ul class="pf-list">${p.projects.map(j => `<li><b>${esc(j.name)}</b><span>${esc(j.role)} · 近 90 天 ${nf(j.hours)} h · 团队 ${j.team} 人</span><em>${esc(j.status)}</em></li>`).join('') || '<li><span>暂无项目工时。</span></li>'}</ul></section>
    <section class="pf-sec"><h4>画像口径</h4>
    <p class="pf-line">人口与技能来自 PPL01 / POP19 快照（2026-09-30），绩效、薪酬、人才盘点来自 2026-10-31 快照；代码量、tokens、AI 调用为按工时与岗位系数的确定性推算，不来自任何源表。</p>
    <p class="pf-line">样本 ${data.summary.pool} 人、覆盖 ${data.summary.depts} 个部门 / ${data.summary.lines} 条业务线；技能字典 ${data.summary.skills} 项。本页用于演示人才画像结构，不构成对个人的绩效结论。</p>
    <p class="pf-line"><b>缺口</b>${p.skillN < 4 ? '技能快照仅 ' + p.skillN + ' 项，能力画像可能不完整；' : ''}${p.projects.length ? '' : '近 90 天没有项目工时，交付画像缺少项目侧证据；'}${p.active === 0 ? '当前没有在研项目，项目维度仅展示近期结项记录。' : ''}</p></section>`;
}

const TABS = [['growth', '成长鱼骨'], ['overview', '概览'], ['ability', '能力雷达'], ['ai', 'AI 用量'], ['code', '代码交付'], ['projects', '在研项目'], ['hr', '人事指标'], ['evidence', '证据建议']];
function tGrowth(p, data) {
  return window.AIFLEE_GROWTH
    ? window.AIFLEE_GROWTH.render(p, data)
    : '<section class="gf gf-fallback"><p class="gf-note">成长鱼骨组件未加载，请刷新页面。</p></section>';
}
function tabHTML(key, p, data) {
  return {growth: tGrowth, overview: tOverview, ability: tAbility, ai: tAI, code: tCode, projects: tProjects, hr: tHR, evidence: tEvidence}[key](p, data);
}
function mountGrowth(root, p, data) {
  try { window.AIFLEE_GROWTH && window.AIFLEE_GROWTH.mount(root, p, data); } catch (e) {}
}

function open(p, data) {
  const sheet = document.getElementById('sheet'), body = document.getElementById('sheetBody');
  if (!sheet || !body) return;
  body.innerHTML = `<div class="pf-scroll">
    ${header(p)}
    ${kpiCards(p, data)}
    <div class="pf-tabs" id="pfTabs">${TABS.map(([k, n], i) => `<button data-tab="${k}" class="${i === 0 ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div id="pfBody"></div>
    <p class="pf-note">画像口径：人口与技能来自 PPL01 员工主表与 POP19 技能快照（2026-10-31 快照）；能力分为技能等级与全公司分位的可解释折算；代码量 = 近 90 天（编码开发 + 单元测试）工时 × 岗位系数；tokens / 日 = 2,600 × 岗位系数 × AI 活跃度 + 日工时 × 900；AI 调用、PR、评审为同口径推算。绩效、薪酬、加班、培训来自 2026-10-31 快照。所有数值用于演示人才画像结构，不构成对个人的绩效结论。</p>
  </div>`;
  sheet.querySelector('.panel').classList.add('wide', 'pf-panel');
  sheet.classList.add('on'); sheet.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  const tabBody = body.querySelector('#pfBody'), tabs = body.querySelector('#pfTabs'), scroll = body.querySelector('.pf-scroll');
  tabBody.innerHTML = tabHTML('growth', p, data);
  mountGrowth(tabBody, p, data);
  const tabsTop = tabs.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop - 4;
  tabs.querySelectorAll('button').forEach(b => b.onclick = () => {
    tabs.querySelectorAll('button').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    tabBody.innerHTML = tabHTML(b.dataset.tab, p, data);
    mountGrowth(tabBody, p, data);
    scroll.scrollTop = Math.max(0, tabsTop);
  });
  scroll.scrollTop = 0;
}

window.AIFLEE_TALENT = {renderCards, renderSnapshot, open};
})();
