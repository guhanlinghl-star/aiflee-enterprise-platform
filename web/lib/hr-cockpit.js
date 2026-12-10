/* ==========================================================================
   人力资源驾驶舱 (HR cockpit)
   自带数据 + 手绘 SVG 图表，无第三方图表库。
   所有数字为演示用虚构快照（2026-10-31，某互联网科技公司 3,000 人），
   口径在页面底部说明，不构成真实人事或经营结论。
   ========================================================================== */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ data */
  const SNAPSHOT = '2026-10-31';
  const MONTHS = ['11月', '12月', '1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月'];

  const BUS = [
    {
      id: 'ecom', name: '电商', people: 1150, rev: 268, cost: 18.4, attr: 13.2, enps: 32, fill: 92, days: 41, color: '#38bdf8',
      levels: [7, 20, 30, 25, 13, 5],
      attrSeries: [1.02, .86, 1.24, 1.31, .95, .78, .92, 1.05, 1.18, 1.26, 1.11, 1.09],
      netSeries: [12, 8, 22, 18, 14, 9, 11, 16, 20, 17, 13, 15],
      daySeries: [38, 44, 41, 39, 36, 34, 37, 40, 42, 41, 43, 45],
      radar: [82, 74, 71, 68, 79, 72]
    },
    {
      id: 'content', name: '内容与社区', people: 720, rev: 186, cost: 22.6, attr: 16.8, enps: 21, fill: 84, days: 48, color: '#a78bfa',
      levels: [10, 24, 29, 22, 11, 4],
      attrSeries: [1.3, 1.05, 1.42, 1.55, 1.2, .98, 1.12, 1.28, 1.44, 1.52, 1.38, 1.35],
      netSeries: [6, 2, 14, 10, 7, 3, 5, 8, 11, 9, 6, 7],
      daySeries: [46, 52, 48, 45, 43, 41, 44, 47, 49, 48, 50, 52],
      radar: [68, 71, 63, 58, 64, 61]
    },
    {
      id: 'cloud', name: '云与企业服务', people: 560, rev: 224, cost: 24.1, attr: 11.4, enps: 38, fill: 88, days: 42, color: '#34d399',
      levels: [5, 18, 28, 26, 16, 7],
      attrSeries: [.9, .8, 1.05, 1.12, .86, .72, .84, .92, 1.02, 1.08, .96, .94],
      netSeries: [10, 7, 16, 13, 11, 8, 9, 12, 15, 13, 10, 11],
      daySeries: [40, 45, 42, 40, 38, 36, 39, 41, 43, 42, 44, 46],
      radar: [76, 78, 74, 79, 62, 76]
    },
    {
      id: 'global', name: '国际化', people: 300, rev: 152, cost: 28.3, attr: 18.2, enps: 18, fill: 76, days: 55, color: '#fbbf24',
      levels: [12, 26, 28, 20, 10, 4],
      attrSeries: [1.45, 1.2, 1.62, 1.78, 1.38, 1.12, 1.28, 1.44, 1.62, 1.72, 1.55, 1.52],
      netSeries: [4, 1, 9, 7, 5, 2, 3, 6, 8, 6, 4, 5],
      daySeries: [52, 58, 55, 51, 48, 46, 49, 53, 56, 55, 57, 59],
      radar: [54, 62, 52, 46, 48, 51]
    },
    {
      id: 'corp', name: '平台与职能', people: 270, rev: 0, cost: 0, attr: 9.6, enps: 41, fill: 94, days: 33, color: '#f472b6',
      levels: [6, 20, 31, 25, 13, 5],
      attrSeries: [.7, .6, .82, .88, .68, .56, .64, .72, .8, .86, .76, .74],
      netSeries: [3, 2, 6, 5, 4, 3, 3, 4, 6, 5, 4, 4],
      daySeries: [30, 34, 32, 30, 28, 27, 29, 31, 33, 32, 33, 35],
      radar: [70, 69, 77, 81, 74, 78]
    }
  ];

  const LEVEL_LABELS = ['P4', 'P5', 'P6', 'P7', 'P8', 'P9+'];
  const LEVEL_COLORS = ['#64748b', '#38bdf8', '#34d399', '#a78bfa', '#fbbf24', '#f472b6'];
  const SKILL_ROWS = ['AI / 大模型', '云原生与运维', '数据工程', '前端与体验', '安全与合规', '产品与设计'];
  const SKILL_NEED = [70, 75, 70, 80, 75, 70];
  const SKILL_MATRIX = {
    ecom: [72, 64, 78, 88, 71, 76],
    content: [66, 52, 61, 82, 64, 84],
    cloud: [81, 92, 74, 68, 86, 58],
    global: [48, 44, 52, 61, 57, 49],
    corp: [58, 61, 66, 54, 79, 62]
  };
  const RADAR_AXES = ['人效水平', '组织敏捷', '人才供给', '保留能力', '成本效率', '文化氛围'];
  const RADAR_BENCH = [72, 68, 70, 72, 66, 71];
  const FUNNEL = [
    { k: '简历接收', v: 48600 }, { k: '初筛通过', v: 12400 }, { k: '业务面试', v: 5180 },
    { k: '终面通过', v: 2140 }, { k: '发出 Offer', v: 1020 }, { k: '实际入职', v: 862 }
  ];
  const TENURE = [{ k: '< 1 年', v: 24.6 }, { k: '1–2 年', v: 17.2 }, { k: '2–3 年', v: 12.4 }, { k: '3–5 年', v: 8.6 }, { k: '5 年以上', v: 4.2 }];
  const SUCCESSION = [
    { k: '技术负责人', v: 62, target: 70 }, { k: '产品负责人', v: 48, target: 70 },
    { k: '商业负责人', v: 71, target: 70 }, { k: '数据负责人', v: 55, target: 70 }, { k: '交付负责人', v: 39, target: 70 }
  ];
  const COST_Q = ['Q1', 'Q2', 'Q3', 'Q4'];
  const COST_SERIES = [
    { k: '固定薪酬', color: '#38bdf8', v: [8.6, 8.9, 9.2, 9.5] },
    { k: '奖金与提成', color: '#34d399', v: [1.9, 2.2, 1.7, 2.6] },
    { k: '福利与保障', color: '#a78bfa', v: [.9, .95, 1.0, 1.05] },
    { k: '招聘与培训', color: '#fbbf24', v: [.42, .38, .51, .47] }
  ];


  /* --------------------------------------------------------------- helpers */
  const TOTAL = BUS.reduce((a, b) => a + b.people, 0);
  const BIZ = BUS.filter(b => b.rev > 0);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const fx = (v, n = 1) => Number.isFinite(v) ? v.toFixed(n) : '—';
  const pct = v => fx(v, 1) + '%';
  const has = v => typeof v === 'number' && Number.isFinite(v);
  const sum = values => values.reduce((a, b) => a + b, 0);
  const ratio = (a, b) => b > 0 ? a / b : 0;
  const PROFILES = {
    ecom: { quarters: [1.35,1.41,1.48,.48], mix:[.75,.14,.07,.04], budget:4.9, funnel:[20000,5600,2300,1000,450], critical:[125,115], survey:[800,450,194], succession:[[18,12],[12,6],[10,8],[8,5],[14,6]], tenure:[20,25,20,25,10], exits:[42,23,17,13,5], highExits:9, nine:[50,100,160,70,220,250,40,130,130], regions:[210,150,150,620,20] },
    content: { quarters:[.68,.74,.85,.25], mix:[.72,.16,.08,.04], budget:2.4, funnel:[13000,3000,1300,510,260], critical:[75,63], survey:[500,220,115], succession:[[12,7],[10,4],[6,4],[5,2],[6,2]], tenure:[28,24,21,20,7], exits:[35,26,23,12,4], highExits:11, nine:[45,85,90,70,150,145,30,65,40], regions:[320,160,90,110,40] },
    cloud: { quarters:[.70,.74,.82,.26], mix:[.78,.10,.08,.04], budget:2.6, funnel:[8000,2200,1000,400,250], critical:[50,44], survey:[400,220,68], succession:[[14,10],[6,4],[8,6],[8,5],[16,7]], tenure:[15,20,25,28,12], exits:[30,24,25,16,5], highExits:5, nine:[20,65,105,35,130,125,15,35,30], regions:[120,100,270,50,20] },
    global: { quarters:[.28,.32,.36,.115], mix:[.68,.14,.10,.08], budget:1.0, funnel:[4900,1500,500,200,150], critical:[25,19], survey:[200,80,44], succession:[[6,2],[5,1],[8,4],[3,1],[8,2]], tenure:[40,26,18,12,4], exits:[48,26,16,8,2], highExits:7, nine:[30,45,35,40,60,40,15,20,15], regions:[30,50,25,15,180] },
    corp: { quarters:[.17,.18,.19,.06], mix:[.80,.08,.10,.02], budget:.65, funnel:[2700,700,300,130,110], critical:[50,47], survey:[200,110,28], succession:[[5,4],[4,3],[2,2],[4,3],[4,2]], tenure:[12,18,22,30,18], exits:[25,22,24,22,7], highExits:2, nine:[10,20,35,15,60,70,10,25,25], regions:[100,65,55,45,5] }
  };
  const REGION_NAMES = ['北京','上海','深圳','杭州','海外'];
  const NINE_NAMES = ['潜力待验证','重点培养','核心领军','绩效改善','稳健骨干','专业主力','支持提升','稳定贡献','经验专家'];
  function allocate(total, weights) {
    const raw = weights.map(v => total * v / sum(weights)), values = raw.map(Math.floor);
    const order = raw.map((v,i) => ({i,r:v-values[i]})).sort((a,b) => b.r-a.r || a.i-b.i);
    const remainder=total-sum(values); for (let i=0; i<remainder; i++) values[order[i].i]++;
    return values;
  }
  function linearScale(domain, range) {
    if (domain.length!==2 || range.length!==2 || !domain.every(Number.isFinite) || !range.every(Number.isFinite) || domain[1] <= domain[0]) throw new Error('Invalid finite increasing scale domain');
    return value => {if(!Number.isFinite(value))throw new Error('Scale value must be finite');return range[0] + clamp(ratio(value-domain[0],domain[1]-domain[0]),0,1)*(range[1]-range[0]);};
  }
  BUS.forEach(b => {
    const p = PROFILES[b.id]; p.q4October=p.quarters[3]; p.quarters[3]=p.q4October*3; p.annualBudget={ecom:5.88,content:2.88,cloud:3.12,global:1.2,corp:.78}[b.id]; b.profile = p;
    b.beginPeople = b.people - sum(b.netSeries); let opening = b.beginPeople;
    b.monthly = MONTHS.map((month,i) => { const closing = opening+b.netSeries[i], exposure = (opening+closing)/2, exits = Math.round(exposure*b.attrSeries[i]/100), hires = exits+b.netSeries[i]; const row = {month,opening,closing,exposure,exits,hires,net:b.netSeries[i],attr:ratio(exits,exposure)*100,days:b.daySeries[i]}; opening=closing; return row; });
    b.attrSeries = b.monthly.map(m=>m.attr); b.attr=ratio(sum(b.monthly.map(m=>m.exits)),sum(b.monthly.map(m=>m.exposure)))*1200;
    b.revenueAnnual = b.rev*b.people/10000; b.revenueYtd = b.revenueAnnual*10/12; b.costYtd=sum(p.quarters.slice(0,3))+p.quarters[3]/3; b.costForecast=sum(p.quarters); b.cost = b.revenueYtd ? b.costYtd/b.revenueYtd*100 : null;
    b.funnel = FUNNEL.map((f,i)=>({k:f.k,v:i===5?sum(b.monthly.map(m=>m.hires)):p.funnel[i]}));
    b.levelCounts=allocate(b.people,b.levels); const departures=sum(b.monthly.map(m=>m.exits)), exposure=sum(b.monthly.map(m=>m.exposure));
    const tenureExits=allocate(departures,p.exits); b.tenure=TENURE.map((t,i)=>({k:t.k,exits:tenureExits[i],exposure:exposure*p.tenure[i]/100}));
    b.succession=SUCCESSION.map((r,i)=>({k:r.k,total:p.succession[i][0],ready:p.succession[i][1],target:70}));
    b.costSeries=COST_SERIES.map((r,i)=>({k:r.k,color:r.color,v:p.quarters.map(q=>q*p.mix[i])}));
    b.enps=(p.survey[1]-p.survey[2])/p.survey[0]*100; b.fill=p.critical[1]/p.critical[0]*100; b.days=b.monthly[11].days;
  });
  function aggregate(list) {
    const people=sum(list.map(b=>b.people)), monthly=MONTHS.map((month,i)=>{const rows=list.map(b=>b.monthly[i]), exits=sum(rows.map(r=>r.exits)), exposure=sum(rows.map(r=>r.exposure)), hires=sum(rows.map(r=>r.hires)); return {month,exits,exposure,hires,net:sum(rows.map(r=>r.net)),opening:sum(rows.map(r=>r.opening)),closing:sum(rows.map(r=>r.closing)),attr:ratio(exits,exposure)*100,days:ratio(sum(rows.map(r=>r.days*r.hires)),hires)};});
    const revenueAnnual=sum(list.map(b=>b.revenueAnnual)), revenueYtd=sum(list.map(b=>b.revenueYtd)), costYtd=sum(list.map(b=>b.costYtd)),costForecast=sum(list.map(b=>b.costForecast));
    const sc={people,beginPeople:sum(list.map(b=>b.beginPeople)),rev:ratio(revenueAnnual*10000,people),revenueAnnual,revenueYtd,costYtd,costForecast,cost:revenueYtd?costYtd/revenueYtd*100:null,monthly,attr:ratio(sum(monthly.map(m=>m.exits)),sum(monthly.map(m=>m.exposure)))*1200,netSeries:monthly.map(m=>m.net),attrSeries:monthly.map(m=>m.attr),daySeries:monthly.map(m=>m.days),days:monthly[11].days,fill:ratio(sum(list.map(b=>b.profile.critical[1])),sum(list.map(b=>b.profile.critical[0])))*100,enps:ratio(sum(list.map(b=>b.profile.survey[1]-b.profile.survey[2])),sum(list.map(b=>b.profile.survey[0])))*100,radar:RADAR_AXES.map((_,i)=>ratio(sum(list.map(b=>b.radar[i]*b.people)),people)),levelCounts:LEVEL_LABELS.map((_,i)=>sum(list.map(b=>b.levelCounts[i]))),funnel:FUNNEL.map((r,i)=>({k:r.k,v:sum(list.map(b=>b.funnel[i].v))})),tenure:TENURE.map((r,i)=>{const exits=sum(list.map(b=>b.tenure[i].exits)), exposure=sum(list.map(b=>b.tenure[i].exposure));return{k:r.k,exits,exposure,v:ratio(exits,exposure)*1200};}),succession:SUCCESSION.map((r,i)=>{const total=sum(list.map(b=>b.succession[i].total)),ready=sum(list.map(b=>b.succession[i].ready));return{k:r.k,total,ready,v:ratio(ready,total)*100,target:70};}),costSeries:COST_SERIES.map((r,i)=>({k:r.k,color:r.color,v:COST_Q.map((_,j)=>sum(list.map(b=>b.costSeries[i].v[j])))})),nine:NINE_NAMES.map((k,i)=>({k,v:sum(list.map(b=>b.profile.nine[i]))})),regions:REGION_NAMES.map((k,i)=>({k,v:sum(list.map(b=>b.profile.regions[i]))})),budget:sum(list.map(b=>b.profile.annualBudget)),budgetYtd:sum(list.map(b=>b.profile.budget)),highExits:sum(list.map(b=>b.profile.highExits)),list};
    sc.levels=sc.levelCounts.map(v=>ratio(v,people)*100); return sc;
  }
  const COMPANY=aggregate(BUS);
  function scope(id) { const bu=BUS.find(b=>b.id===id), sc=aggregate(bu?[bu]:BUS); sc.bu=bu||null; return sc; }
  const MODEL={snapshot:SNAPSHOT,months:MONTHS,scope,aggregate,linearScale,allocate,assumptions:'所有BU财务账本、招聘事件、司龄暴露、继任分母、地域及九宫格均为显式模拟。人均营收以期末人数作演示分母；财务YTD口径2026年1–10月=前三季+Q4预测/3；Q4预测假设11–12月等于10月运行额。预算对比使用全年预计/全年预算。人力流动口径2025年11月–2026年10月。'};

  /* ---------------------------------------------------------------- svg dom */
  const NS = 'http://www.w3.org/2000/svg';
  function mk(tag, attrs) {
    const n = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
    return n;
  }
  function txt(parent, x, y, s, o) {
    o = o || {};
    const t = mk('text', { x: x, y: y, fill: o.fill || '#93a7c2', 'font-size': o.size || 10.5, 'text-anchor': o.anchor || 'start', 'font-weight': o.weight || 400, 'dominant-baseline': o.base || 'auto', opacity: o.opacity });
    t.textContent = s; t.style.pointerEvents='none';
    parent.appendChild(t);
    return t;
  }
  function box(parent, x, y, w, h, o) {
    o = o || {};
    const r = mk('rect', { x: x, y: y, width: Math.max(0, w), height: Math.max(0, h), rx: o.rx === undefined ? 3 : o.rx, fill: o.fill || '#38bdf8', opacity: o.opacity, stroke: o.stroke, 'stroke-width': o.sw, 'stroke-dasharray': o.dash, 'stroke-linecap': 'round' });
    if (o.tip) r.setAttribute('data-tip', o.tip);
    parent.appendChild(r);
    return r;
  }
  function ln(parent, x1, y1, x2, y2, o) {
    o = o || {};
    const l = mk('line', { x1: x1, y1: y1, x2: x2, y2: y2, stroke: o.stroke || 'rgba(140,180,230,.18)', 'stroke-width': o.w || 1, 'stroke-dasharray': o.dash, 'stroke-linecap': 'round' });
    parent.appendChild(l);
    return l;
  }
  function pth(parent, d, o) {
    o = o || {};
    const p = mk('path', { d: d, fill: o.fill || 'none', stroke: o.stroke, 'stroke-width': o.w || 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: o.opacity, 'stroke-dasharray': o.dash });
    p.style.pointerEvents='none'; parent.appendChild(p);
    return p;
  }
  function svgRoot(host, W, H, label) {
    host.textContent = '';
    const s = mk('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'hc-chart', role: 'img', 'aria-label': label || '' });
    // Small charts fit their desktop card; wide analytic charts retain readable internal scrolling on mobile.
    s.style.minWidth = Math.min(W, host.classList.contains('hc-wide-chart') ? 760 : 400) + 'px'; s.style.width='100%'; host.style.overflowX='auto'; host.style.overscrollBehaviorX='contain';
    s.style.maxHeight = (H + 40) + 'px';
    host.appendChild(s);
    return s;
  }
  function tipText(parts) { return parts.filter(Boolean).join('\n'); }

  /* ---------------------------------------------------------------- charts */
  function sparkline(vals, color, W, H) {
    const s = mk('svg', { viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true' });
    const min = Math.min.apply(null, vals), max = Math.max.apply(null, vals), span = max - min || 1;
    const px = i => (W - 2) * i / (vals.length - 1) + 1;
    const py = v => H - 2 - (H - 4) * (v - min) / span;
    let d = '';
    vals.forEach((v, i) => { d += (i ? ' L' : 'M') + fx(px(i), 1) + ',' + fx(py(v), 1); });
    const gid = 'hc-g-' + Math.random().toString(36).slice(2, 8);
    const defs = mk('defs'), grad = mk('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.appendChild(mk('stop', { offset: 0, 'stop-color': color, 'stop-opacity': .42 }));
    grad.appendChild(mk('stop', { offset: 1, 'stop-color': color, 'stop-opacity': 0 }));
    defs.appendChild(grad); s.appendChild(defs);
    pth(s, d + ' L' + fx(px(vals.length - 1), 1) + ',' + H + ' L' + fx(px(0), 1) + ',' + H + ' Z', { fill: 'url(#' + gid + ')' });
    pth(s, d, { stroke: color, w: 1.6 });
    s.appendChild(mk('circle', { cx: fx(px(vals.length - 1), 1), cy: fx(py(vals[vals.length - 1]), 1), r: 1.9, fill: color }));
    return s;
  }

  function hbars(host, W, rows, o) {
    o = o || {};
    const rowH = o.rowH || 26, padL = o.padL || 84, padR = o.padR || 46, top = o.top || 6;
    const H = top + rows.length * rowH + 4;
    const s = svgRoot(host, W, H, o.label);
    const track = W - padL - padR, max = o.max || Math.max.apply(null, rows.map(r => Math.max(r.v, r.target || 0))) * 1.08;
    rows.forEach((r, i) => {
      const y = top + i * rowH, bh = 11;
      txt(s, 0, y + bh, r.k, { size: 10.5, fill: '#b8c7dc' });
      box(s, padL, y, track, bh, { fill: 'rgba(255,255,255,.06)', rx: 4 });
      box(s, padL, y, track * clamp(r.v / max, 0, 1), bh, { fill: r.color || o.color || '#38bdf8', rx: 4, tip: r.tip });
      if (has(r.target)) {
        const tx = padL + track * clamp(r.target / max, 0, 1);
        ln(s, tx, y - 2, tx, y + bh + 2, { stroke: '#fbbf24', w: 1.4, dash: '3 2' });
      }
      txt(s, W - padR + 4, y + bh, r.text || fx(r.v, o.digits === undefined ? 0 : o.digits) + (o.unit || ''), { size: 10.5, fill: '#e6eefb', weight: 600 });
    });
    if (o.legend) { const l = document.createElement('div'); l.className = 'hc-legend'; l.innerHTML = o.legend; host.appendChild(l); }
    return s;
  }

  function donut(host, W, items, o) {
    o = o || {};
    const H = o.h || 190, cx = W * 0.3, cy = H / 2, R = Math.min(W * 0.26, H * 0.42), R2 = R * 0.6;
    const s = svgRoot(host, W, H, o.label);
    const total = items.reduce((a, x) => a + x.v, 0);
    let a0 = -Math.PI / 2;
    items.forEach(it => {
      const span = it.v / total * Math.PI * 2, a1 = a0 + span, big = span > Math.PI ? 1 : 0;
      const p = (a, r) => [fx(cx + r * Math.cos(a), 2), fx(cy + r * Math.sin(a), 2)];
      const A = p(a0, R), B = p(a1, R), C = p(a1, R2), D = p(a0, R2);
      pth(s, 'M' + A + ' A' + R + ',' + R + ' 0 ' + big + ' 1 ' + B + ' L' + C + ' A' + R2 + ',' + R2 + ' 0 ' + big + ' 0 ' + D + ' Z', { fill: it.color, opacity: .92 });
      a0 = a1;
    });
    txt(s, cx, cy - 4, o.center || total, { size: 19, weight: 600, fill: '#f6fbff', anchor: 'middle' });
    txt(s, cx, cy + 13, o.centerSub || '在册人数', { size: 10, fill: '#8ea3bd', anchor: 'middle' });
    let ly = cy - items.length * 9 + 6;
    items.forEach(it => {
      box(s, W * 0.58, ly - 7, 8, 8, { fill: it.color, rx: 2.5 });
      txt(s, W * 0.58 + 14, ly, it.k, { size: 10.5, fill: '#c3d2e5' });
      txt(s, W - 4, ly, fx(it.v / total * 100, 1) + '%', { size: 10.5, fill: '#e6eefb', weight: 600, anchor: 'end' });
      ly += 18;
    });
    return s;
  }

  function funnel(host, W, stages) {
    const H = 210, s = svgRoot(host, W, H, '招聘漏斗：每一环节的到达人数与相对首环节转化率');
    const rowH = H / stages.length, max = stages[0].v;
    stages.forEach((st, i) => {
      const y = i * rowH + 6, ratio = st.v / max;
      const wFull = (W - 132) * 0.96, w = Math.max(10, wFull * (0.34 + 0.66 * Math.sqrt(ratio)));
      const x = 96 + (wFull - w) / 2, h = rowH - 12;
      const nextRatio = i < stages.length - 1 ? stages[i + 1].v / st.v : null;
      const col = ['#38bdf8', '#22d3ee', '#34d399', '#a3e635', '#fbbf24', '#f472b6'][i % 6];
      box(s, x, y, w, h, { fill: col, opacity: .26 + 0.1 * (stages.length - i), rx: 5, tip: st.k + '：' + st.v.toLocaleString('zh-CN') + ' 人' });
      box(s, x, y, Math.max(3, w * 0.06), h, { fill: col, rx: 3 });
      txt(s, x + w / 2, y + h / 2 + 3.5, st.v.toLocaleString('zh-CN'), { size: 11.5, weight: 600, fill: '#f6fbff', anchor: 'middle' });
      txt(s, 0, y + h / 2 + 3.5, st.k, { size: 10.5, fill: '#b8c7dc' });
      txt(s, W - 4, y + h / 2 + 3.5, i === 0 ? '基数' : fx(ratio * 100, 1) + '%', { size: 10.5, fill: '#8ea3bd', anchor: 'end' });
      if (nextRatio !== null) txt(s, W - 4, y + h / 2 + 16, '↳ 环节 ' + fx(nextRatio * 100, 1) + '%', { size: 9.5, fill: '#6f849f', anchor: 'end' });
    });
    return s;
  }

  function scatter(host, W, pts, o) {
    const H = o.h || 250, padL = 40, padR = 14, padT = 14, padB = 30;
    const s = svgRoot(host, W, H, o.label);
    const x0 = padL, x1 = W - padR, y0 = H - padB, y1 = padT;
    const dX = [110, 300], dY = [8, 32];
    const px = v => x0 + (x1 - x0) * (v - dX[0]) / (dX[1] - dX[0]);
    const py = v => y0 - (y0 - y1) * (v - dY[0]) / (dY[1] - dY[0]);
    for (let v = dY[0]; v <= dY[1]; v += 6) { ln(s, x0, py(v), x1, py(v), { stroke: 'rgba(140,180,230,.10)' }); txt(s, x0 - 7, py(v) + 3.5, v + '%', { size: 9.5, fill: '#6f849f', anchor: 'end' }); }
    for (let v = 150; v <= dX[1]; v += 50) { ln(s, px(v), y0, px(v), y1, { stroke: 'rgba(140,180,230,.07)' }); txt(s, px(v), y0 + 13, v + '万', { size: 9.5, fill: '#6f849f', anchor: 'middle' }); }
    ln(s, x0, y0, x1, y0, { stroke: 'rgba(140,180,230,.28)' }); ln(s, x0, y1, x0, y0, { stroke: 'rgba(140,180,230,.28)' });
    const mx = px(o.avgX), my = py(o.avgY);
    ln(s, mx, y1, mx, y0, { stroke: 'rgba(251,191,36,.34)', dash: '4 3' });
    ln(s, x0, my, x1, my, { stroke: 'rgba(251,191,36,.34)', dash: '4 3' });
    txt(s, x1 - 2, y1 + 10, '公司人均营收 ' + fx(o.avgX, 0) + ' 万', { size: 9.5, fill: '#9a8a55', anchor: 'end' });
    txt(s, x0 + 4, my - 5, '公司人力成本率 ' + pct(o.avgY), { size: 9.5, fill: '#9a8a55' });
    txt(s, x1 - 2, y0 + 26, '右上：高成本高效率', { size: 9, fill: '#5f7690', anchor: 'end' });
    txt(s, x0 + 4, y1 + 10, '人力成本率', { size: 9.5, fill: '#6f849f' });
    pts.forEach(p => {
      const r = 8 + Math.sqrt(p.people / Math.PI) * 0.62;
      const g = mk('g');
      g.appendChild(mk('circle', { cx: px(p.x), cy: py(p.y), r: r + 5, fill: p.color, opacity: .12 }));
      const c = mk('circle', { cx: px(p.x), cy: py(p.y), r: r, fill: p.color, opacity: .82, stroke: 'rgba(255,255,255,.5)', 'stroke-width': p.dim ? .6 : 1.2 });
      c.setAttribute('data-bu',p.id); c.setAttribute('data-tip', tipText([p.name + ' · ' + p.people + ' 人', '人均营收 ' + p.x + ' 万元', '人力成本率 ' + pct(p.y), '主动离职率 ' + pct(p.attr), 'eNPS ' + p.enps, p.dim ? '非当前筛选；点击切换该业务单元' : '点击筛选该业务单元']));
      if (!p.dim) c.style.cursor = 'pointer';
      c.addEventListener('click', () => p.onClick && p.onClick()); c.style.cursor='pointer'; c.setAttribute('tabindex','0'); c.setAttribute('role','button'); c.setAttribute('aria-label',p.name+'，点击筛选业务'); c.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();p.onClick&&p.onClick();}});
      g.appendChild(c);
      const tx = px(p.x), ty = py(p.y) - r - 6;
      txt(g, tx, ty, p.name, { size: 10, fill: p.dim ? '#8ea3bd' : '#e6eefb', weight: p.dim ? 400 : 600, anchor: 'middle' });
      s.appendChild(g);
    });
    return s;
  }

  function combo(host, W, months, bars, lines, o) {
    const H=382,s=svgRoot(host,W,H,o.label),x0=52,x1=W-26,step=(x1-x0)/months.length;
    const panels=[{k:'月度净增',unit:'人',v:bars,color:'#38bdf8',bars:true,digits:0}].concat(lines);
    panels.forEach((panel,j)=>{
      const top=30+j*112,bottom=top+76,low=panel.bars?Math.min(0,...panel.v):0,high=Math.max(1,...panel.v)*1.18,scale=linearScale([low,high],[bottom,top]);
      txt(s,x0,top-10,panel.k+'（'+panel.unit+'）',{size:11,fill:panel.color,weight:600});
      for(let t=0;t<=2;t++){const v=low+(high-low)*t/2,y=scale(v);ln(s,x0,y,x1,y,{stroke:'rgba(140,180,230,.12)'});txt(s,x0-8,y+3,fx(v,panel.bars?0:1),{size:10,anchor:'end'});}
      let d=''; panel.v.forEach((v,i)=>{
        const x=x0+step*(i+.5),y=scale(v),tip=months[i]+' '+panel.k+'：'+fx(v,panel.digits??2)+panel.unit;
        if(panel.bars){const zero=scale(0);box(s,x-8,Math.min(y,zero),16,Math.max(1,Math.abs(zero-y)),{fill:v<0?'#f87171':panel.color,tip});}
        else {d+=(i?' L':'M')+fx(x,1)+','+fx(y,1);const c=mk('circle',{cx:x,cy:y,r:3,fill:panel.color,'data-tip':tip,tabindex:'0',role:'img','aria-label':tip});s.appendChild(c);}
        if(j===panels.length-1)txt(s,x,bottom+20,months[i],{size:10,anchor:'middle'});
      });
      if(!panel.bars)pth(s,d,{stroke:panel.color,w:2});
      txt(s,x1,top-10,'最新 '+fx(panel.v[panel.v.length-1],panel.digits??2)+panel.unit,{size:10,anchor:'end',fill:panel.color});
    });
    const legend=document.createElement('div');legend.className='hc-legend';legend.textContent='2025/11–2026/10 · 三面板分别使用人数、百分比、天数轴，曲线高度不可跨面板比较。';host.appendChild(legend);return s;
  }

  function heat(host, W, rows, cols, matrix, need, o) {
    o = o || {};
    const padL = 156, padB = 26, padT = 6, rowH = 30;
    const H = padT + rows.length * rowH + padB;
    const s = svgRoot(host, W, H, o.label);
    const cw = (W - padL) / cols.length;
    cols.forEach((c, j) => {
      txt(s, padL + cw * (j + 0.5), padT + 10, c.name, { size: 10, fill: c.dim ? '#6f849f' : '#b8c7dc', anchor: 'middle', weight: c.dim ? 400 : 600, opacity: c.dim ? .6 : 1 });
    });
    rows.forEach((rname, i) => {
      const y = padT + 16 + i * rowH;
      txt(s, 0, y + 12, rname, { size: 10.5, fill: '#b8c7dc' });
      txt(s, padL - 8, y + 12, '需 ' + need[i] + '%', { size: 9, fill: '#6f849f', anchor: 'end' });
      cols.forEach((c, j) => {
        const v = matrix[c.id][i], gap = v - need[i];
        const col = gap >= 0 ? '#34d399' : gap >= -12 ? '#fbbf24' : '#f87171';
        const op = .16 + .62 * clamp((v - 35) / 60, 0, 1);
        box(s, padL + cw * j + 3, y, cw - 6, rowH - 9, { fill: col, opacity: c.dim ? op * .35 : op, rx: 5, tip: c.name + ' · ' + rname + '：覆盖 ' + v + '%，要求 ' + need[i] + '%，差 ' + (gap > 0 ? '+' : '') + gap + 'pt' });
        txt(s, padL + cw * j + cw / 2, y + (rowH - 9) / 2 + 4, v + '%', { size: 10.5, weight: 600, fill: c.dim ? '#7d8ea6' : '#f2f8ff', anchor: 'middle', 'pointer-events': 'none' });
      });
    });
    const lg = document.createElement('div'); lg.className = 'hc-legend';
    lg.innerHTML = '<span><i style="background:#34d399"></i>达到要求</span><span><i style="background:#fbbf24"></i>差 12pt 内</span><span><i style="background:#f87171"></i>明显缺口</span><span>列可点击切换业务单元</span>';
    host.appendChild(lg);
    return s;
  }

  function radar(host, W, axes, values, bench, o) {
    o = o || {};
    const H = Math.max(294,o.h||250), cx = W / 2, cy = H / 2 + 4, R = Math.min(W * 0.30, (H-76)/2);
    const s = svgRoot(host, W, H, o.label);
    const n = axes.length, ang = i => -Math.PI / 2 + i * Math.PI * 2 / n;
    for (let ring = 1; ring <= 4; ring++) {
      const r = R * ring / 4, d = axes.map((_, i) => fx(cx + r * Math.cos(ang(i)), 1) + ',' + fx(cy + r * Math.sin(ang(i)), 1)).join(' ');
      pth(s, 'M' + d.replace(/ /g, ' L') + ' Z', { stroke: 'rgba(140,180,230,.13)', fill: 'none' });
    }
    axes.forEach((a, i) => {
      const x = cx + R * Math.cos(ang(i)), y = cy + R * Math.sin(ang(i));
      ln(s, cx, cy, x, y, { stroke: 'rgba(140,180,230,.14)' });
      const lx = cx + (R + 18) * Math.cos(ang(i)), ly = cy + (R + 14) * Math.sin(ang(i));
      txt(s, lx, ly + 3.5, a, { size: 10, fill: '#b8c7dc', anchor: Math.abs(lx - cx) < 6 ? 'middle' : lx > cx ? 'start' : 'end' });
      txt(s, lx, ly + 15, fx(values[i], 0), { size: 9.5, fill: '#9fd6ff', weight: 600, anchor: Math.abs(lx - cx) < 6 ? 'middle' : lx > cx ? 'start' : 'end' });
    });
    const ring = (arr, o2) => {
      const d = arr.map((v, i) => {
        const r = R * clamp(v / 100, 0, 1);
        return fx(cx + r * Math.cos(ang(i)), 1) + ',' + fx(cy + r * Math.sin(ang(i)), 1);
      }).join(' ');
      pth(s, 'M' + d.replace(/ /g, ' L') + ' Z', o2);
    };
    ring(bench, { stroke: 'rgba(251,191,36,.7)', w: 1.4, dash: '4 3' });
    ring(values, { fill: 'rgba(56,189,248,.24)', stroke: '#38bdf8', w: 1.8 });
    values.forEach((v, i) => {
      const r = R * clamp(v / 100, 0, 1);
      s.appendChild(mk('circle', { cx: cx + r * Math.cos(ang(i)), cy: cy + r * Math.sin(ang(i)), r: 2.6, fill: '#7dd3fc' }));
    });
    const lg = document.createElement('div'); lg.className = 'hc-legend';
    lg.innerHTML = '<span><i style="background:#38bdf8"></i>模拟评分（0–100）</span><span><i style="background:#fbbf24"></i>演示参考轮廓 · 非真实行业对标</span>';
    host.appendChild(lg);
    return s;
  }

  function stack(host, W, groups, series, o) {
    o = o || {};
    const H = o.h || 236, padL = 34, padR = 8, padT = 14, padB = 26;
    const s = svgRoot(host, W, H, o.label);
    const x0 = padL, x1 = W - padR, y0 = H - padB, y1 = padT;
    const totals = groups.map((_, i) => series.reduce((a, sr) => a + sr.v[i], 0));
    const max = Math.max.apply(null, totals) * 1.12;
    const step = (x1 - x0) / groups.length;
    for (let i = 0; i <= 3; i++) {
      const v = max * i / 3, y = y0 - (y0 - y1) * i / 3;
      ln(s, x0, y, x1, y, { stroke: 'rgba(140,180,230,.08)' });
      txt(s, x0 - 6, y + 3.5, fx(v, 1), { size: 9, fill: '#6f849f', anchor: 'end' });
    }
    groups.forEach((gname, i) => {
      let acc = 0;
      const bw = Math.min(46, step * 0.52);
      series.forEach(sr => {
        const v = sr.v[i], h = (y0 - y1) * v / max, y = y0 - (y0 - y1) * (acc + v) / max;
        box(s, x0 + step * (i + 0.5) - bw / 2, y, bw, Math.max(1, h - 1.2), { fill: sr.color, opacity: .9, rx: 2.5, tip: gname + ' ' + sr.k + '：' + fx(v, 2) + ' 亿元' + (i===3?'（Q4预测：10月运行额×3，11–12月未发生）':'（模拟已发生）') });
        acc += v;
      });
      txt(s, x0 + step * (i + 0.5), y0 + 14, gname, { size: 9.5, fill: '#8ea3bd', anchor: 'middle' });
      txt(s, x0 + step * (i + 0.5), y0 - (y0 - y1) * totals[i] / max - 5, fx(totals[i], 2), { size: 9.5, fill: '#e6eefb', weight: 600, anchor: 'middle' });
    });
    const lg = document.createElement('div'); lg.className = 'hc-legend';
    lg.innerHTML = series.map(sr => '<span><i style="background:' + sr.color + '"></i>' + sr.k + '</span>').join('')+'<span>Q4为预测（10月运行额×3）；YTD=前三季+Q4/3。非真实累计账。</span>';
    host.appendChild(lg);
    return s;
  }

  /* ------------------------------------------------------------------ view */
  let state = { bu: 'all' };

  const DETAIL_TOPICS={people:['人员规模与净增','期末−期初=近12个月逐月净增之和；增幅=净增÷期初。'],attr:['主动离职分析','年化离职率=观察期主动离职数÷人月暴露×12×100%；人月暴露为每月期初/期末人数均值之和，月线使用同一事件分子。'],revenue:['人均营收','1–10月模拟收入折年÷期末人数。公司含平台职能人数，其外部收入为0；该演示分母不是平均人数。'],cost:['成本与预算','1–10月分部成本账本求和÷同期分部收入求和，平台职能成本入分子；无收入部门成本率不适用。Q4为10月运行额乘3的预测；YTD=前三季+Q4/3，属于简化模拟而非真实累计账。'],succession:['关键岗与继任','到位率使用有合格任职者/关键岗总数；继任覆盖另用已盘点关键岗族的ready/total，两个指标不混用。'],funnel:['招聘转化与周期','近12个月各BU独立招聘漏斗合计；最终入职=逐月主动离职+净增。招聘周期以当月入职事件数加权。'],enps:['员工推荐意愿','问卷快照eNPS=(推荐者−贬损者)/有效答卷×100，非按部门人数平均。'],highExits:['高绩效主动流失','近3个月高绩效流失为BU显式模拟人数，占比使用同期全部主动离职事件为分母。'],skills:['战略技能盘点','技能覆盖为模拟人岗项比例。要求值是演示管理目标，不是真实员工测评或行业常模。'],tenure:['司龄段保留','各BU显式司龄人月暴露结构及流失分布；按流失事件和人月暴露加总，再计算各段年化率。'],nine:['人才九宫格','绩效横轴低→高、潜力纵轴低→高；所有格人数为BU显式模拟快照，合计等于期末人数，不用于真实员工评级。'],regions:['地域人才布局','地域为BU模拟工作地人数，5个地域求和等于在册人数；海外是合并口径，非国别配置建议。'],budget:['预算执行','实条为全年预计成本（Q1–Q3模拟已发生+Q4预测），竖线为全年批准预算。占比=全年预计/全年预算，非已经发生的执行率。'],radar:['组织模拟评分','0–100分主观模拟评分与演示参考轮廓；不是真实健康诊断，也不是真实行业对标。']};
  function openDetail(topic,buId,extra) {
    topic=DETAIL_TOPICS[topic]?topic:'people'; const sc=scope(buId||state.bu),spec=DETAIL_TOPICS[topic],dialog=document.getElementById('hcDetail'),title=document.getElementById('hcDetailTitle'),body=document.getElementById('hcDetailBody'); if(!dialog||!body)return;
    if(title)title.textContent=(sc.bu?sc.bu.name:'全公司')+' · '+spec[0]+(extra?' · '+extra:''); body.textContent='';
    const paragraph=(text,className)=>{const p=document.createElement('p');p.className=className||'hc-detail-note';p.textContent=text;body.appendChild(p);}; paragraph('模拟快照 '+SNAPSHOT+'。'+spec[1]);
    const table=document.createElement('table');table.className='hc-detail-table';const caption=document.createElement('caption');caption.textContent='部门模拟账本（当前筛选范围）';table.appendChild(caption);const head=document.createElement('tr');['部门','期初→期末','年化离职率','1–10月成本/收入(亿)'].forEach(v=>{const th=document.createElement('th');th.scope='col';th.textContent=v;head.appendChild(th);});table.appendChild(head);
    sc.list.forEach(b=>{const tr=document.createElement('tr');[b.name,b.beginPeople+' → '+b.people,pct(b.attr),fx(b.costYtd,3)+' / '+fx(b.revenueYtd,3)].forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.appendChild(td);});table.appendChild(tr);});const tableWrap=document.createElement('div');tableWrap.className='hc-detail-table-wrap';tableWrap.style.overflowX='auto';tableWrap.style.maxWidth='100%';table.style.minWidth='480px';tableWrap.appendChild(table);body.appendChild(tableWrap);dialog.style.overflowY='auto';
    if(topic==='succession')paragraph(sc.succession.map(r=>r.k+'：'+r.ready+'/'+r.total+'，'+pct(r.v)).join('；'));
    if(topic==='tenure')paragraph(sc.tenure.map(r=>r.k+'：'+r.exits+'次离职 / '+fx(r.exposure,1)+'人月，年化'+pct(r.v)).join('；'));
    if(topic==='funnel')paragraph(sc.funnel.map(r=>r.k+' '+r.v+'人').join(' → '));
    if(topic==='nine')paragraph(sc.nine.map(r=>r.k+' '+r.v+'人').join('；'));
    if(topic==='regions')paragraph(sc.regions.map(r=>r.k+' '+r.v+'人').join('；'));
    if(topic==='budget'||topic==='cost')paragraph('全年预计 '+fx(sc.costForecast,3)+'亿；全年预算 '+fx(sc.budget,3)+'亿；预计/预算 '+pct(ratio(sc.costForecast,sc.budget)*100)+'。YTD简化成本 '+fx(sc.costYtd,3)+'亿，同期预算 '+fx(sc.budgetYtd,3)+'亿。四季成本组件合计=年度预计；YTD仅取前三季+Q4/3。');
    if(topic==='enps')paragraph(sc.list.map(b=>b.name+'：有效答卷 '+b.profile.survey[0]+'，推荐者 '+b.profile.survey[1]+'，贬损者 '+b.profile.survey[2]).join('；'));
    if(topic==='skills')paragraph(sc.list.map(b=>b.name+'：'+SKILL_ROWS.map((n,i)=>n+' '+SKILL_MATRIX[b.id][i]+'%').join('、')).join('；'));
    paragraph('建议动作（演示）：先核对指标口径、部门数据和观察期；与业务负责人确认重点岗位及预算约束，再开展访谈/继任盘点/招聘渠道复盘。此处不执行真实人员调整或自动决策。','hc-detail-actions');
    if(!dialog.open){if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');} state.detail={topic,bu:sc.bu?sc.bu.id:'all'};
  }
  function renderAdditional(sc) {
    const nine=document.getElementById('hcNine');if(nine){const W=540,H=320,s=svgRoot(nine,W,H,'模拟人才九宫格，横轴绩效，纵轴潜力'),x0=90,y0=36,cw=142,ch=82;
      ['绩效低','绩效中','绩效高'].forEach((v,i)=>txt(s,x0+cw*(i+.5),20,v,{size:12,anchor:'middle'}));['潜力高','潜力中','潜力低'].forEach((v,i)=>txt(s,4,y0+ch*(i+.5),v,{size:12}));
      sc.nine.forEach((r,i)=>{const x=x0+(i%3)*cw,y=y0+Math.floor(i/3)*ch,color=i===2?'#34d399':i===6?'#f87171':'#38bdf8',rect=box(s,x+3,y+3,cw-6,ch-6,{fill:color,opacity:.22,tip:r.k+'：'+r.v+'人，'+pct(ratio(r.v,sc.people)*100)});rect.setAttribute('class','hc-nine-cell');rect.setAttribute('role','button');rect.setAttribute('tabindex','0');rect.setAttribute('aria-label',r.k+' '+r.v+'人，打开模拟盘点');const act=()=>openDetail('nine',state.bu,r.k);rect.addEventListener('click',act);rect.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act();}});txt(s,x+cw/2,y+31,r.k,{size:12,anchor:'middle'});txt(s,x+cw/2,y+58,r.v+' 人',{size:18,anchor:'middle',fill:'#e6eefb',weight:600});});txt(s,90,302,'模拟快照 · 九格合计 '+sc.people+' 人 · 点击格子查看口径',{size:11});}
    const regions=document.getElementById('hcRegions');if(regions){const svg=hbars(regions,540,sc.regions.map(r=>({k:r.k,v:r.v,text:r.v+'人 / '+pct(ratio(r.v,sc.people)*100),tip:r.k+'：'+sc.list.map(b=>b.name+' '+b.profile.regions[REGION_NAMES.indexOf(r.k)]+'人').join('、')})),{padL:60,padR:126,rowH:34,label:'模拟地域人才人数',max:Math.max(1,...sc.regions.map(r=>r.v))*1.1});svg.querySelectorAll('[data-tip]').forEach(n=>{n.classList.add('hc-region-bar');n.addEventListener('click',()=>openDetail('regions'));});}
    const budget=document.getElementById('hcBudget');if(budget){const rows=sc.list.map(b=>({k:b.name,v:b.costForecast,target:b.profile.annualBudget,text:fx(b.costForecast,2)+'亿 / '+pct(ratio(b.costForecast,b.profile.annualBudget)*100),color:b.costForecast>b.profile.annualBudget?'#f87171':'#34d399',tip:b.name+'：全年预计'+fx(b.costForecast,3)+'亿，全年预算'+fx(b.profile.annualBudget,3)+'亿，占比'+pct(ratio(b.costForecast,b.profile.annualBudget)*100)+'；1–10月简化已发生'+fx(b.costYtd,3)+'亿，Q4含未来两月预测'}));const svg=hbars(budget,540,rows,{padL:88,padR:140,rowH:34,label:'全年预计人力成本与全年预算子弹图，含Q4预测',max:Math.max(...rows.map(r=>Math.max(r.v,r.target)))*1.15,legend:'<span>实条=全年预计成本（含Q4预测）；竖线=全年预算；红色=预计超预算。单位：亿元。</span>'});svg.querySelectorAll('[data-tip]').forEach(n=>{n.classList.add('hc-budget-bar');n.addEventListener('click',()=>openDetail('budget'));});}
  }
  function kpiTile(o) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'hc-kpi' + (o.risk ? ' is-risk' : '');
    b.setAttribute('aria-label', o.label + '：' + o.value + o.unit + '，' + o.delta);
    const head = document.createElement('span'); head.className = 'hc-kpi-label'; head.textContent = o.label;
    const val = document.createElement('span'); val.className = 'hc-kpi-value';
    const strong = document.createElement('b'); strong.textContent = o.value;
    val.appendChild(strong);
    if (o.unit) { const u = document.createElement('i'); u.textContent = o.unit; val.appendChild(u); }
    const d = document.createElement('span'); d.className = 'hc-kpi-delta ' + (o.good ? 'is-good' : o.bad ? 'is-bad' : ''); d.textContent = o.delta;
    b.append(head, val, d); if(o.series && o.series.length>1)b.appendChild(sparkline(o.series,o.color||'#38bdf8',120,22));
    b.addEventListener('click', () => openDetail(o.topic || 'people'));
    return b;
  }

  function renderKpis(sc) {
    const host = document.getElementById('hcKpis');
    if (!host) return;
    host.textContent = '';
    const netSum = sc.netSeries.reduce((a, v) => a + v, 0);
    const netPct = ratio(netSum,sc.beginPeople)*100;
    const tiles = [
      { topic:'people',label:'在册人数',value:sc.people.toLocaleString('zh-CN'),unit:'人',delta:'近12月 '+(netSum>=0?'+':'')+netSum+' 人（'+fx(netPct,1)+'%）；期初 '+sc.beginPeople,good:netSum>=0,series:sc.monthly.map(m=>m.closing) },
      { topic:'attr',label:'主动离职率（年化）',value:fx(sc.attr,1),unit:'%',delta:sc.attr>14?'超过模拟管理阈值14%':'低于模拟管理阈值14%',bad:sc.attr>14,risk:sc.attr>16,series:sc.monthly.map((_,i)=>ratio(sum(sc.monthly.slice(0,i+1).map(m=>m.exits)),sum(sc.monthly.slice(0,i+1).map(m=>m.exposure)))*1200),color:'#f87171' },
      { topic:'revenue',label:'人均营收（年化）',value:sc.revenueYtd?fx(sc.rev,0):'—',unit:sc.revenueYtd?'万元':'',delta:sc.revenueYtd?'1–10月收入折年 ÷ 期末人数':'内部服务单元无外部收入',color:'#34d399' },
      { topic:'cost',label:'人力成本率',value:sc.cost===null?'—':fx(sc.cost,1),unit:sc.cost===null?'':'%',delta:'1–10月成本 '+fx(sc.costYtd,2)+' 亿；非行业对标',bad:sc.cost>22,color:'#a78bfa' },
      { topic:'succession',label:'关键岗到位率',value:fx(sc.fill,1),unit:'%',delta:sc.fill>=90?'达到模拟目标90%':'低于模拟目标90%',good:sc.fill>=90,bad:sc.fill<90,risk:sc.fill<80 },
      { topic:'funnel',label:'招聘周期',value:fx(sc.days,1),unit:'天',delta:'10月入职事件加权；环比 '+fx(sc.days-sc.daySeries[10],1)+' 天',bad:sc.days>45,series:sc.daySeries,color:'#22d3ee' },
      { topic:'enps',label:'eNPS',value:fx(sc.enps,1),unit:'分',delta:'模拟问卷快照；管理目标30，非行业常模',good:sc.enps>=30,bad:sc.enps<25 },
      { topic:'highExits',label:'高绩效主动流失',value:String(sc.highExits),unit:'人 / 近3月',delta:'占同期主动离职 '+pct(ratio(sc.highExits,sum(sc.monthly.slice(-3).map(m=>m.exits)))*100),bad:true }

    ];
    tiles.forEach(t => host.appendChild(kpiTile(t)));
    host.setAttribute('aria-label', (state.bu === 'all' ? '全公司' : sc.bu.name) + ' 八项关键人力指标');
  }

  function renderBuChips() {
    const host = document.getElementById('hcBuFilter');
    if (!host) return;
    host.textContent = '';
    [{ id: 'all', name: '全部', people: TOTAL }].concat(BUS).forEach(b => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.bu = b.id;
      btn.setAttribute('aria-pressed', String(state.bu === b.id));
      btn.innerHTML = b.name + '<small>' + b.people.toLocaleString('zh-CN') + '人</small>';
      btn.addEventListener('click', () => { state.bu = b.id; render(); });
      host.appendChild(btn);
    });
  }

  function buildAlerts(sc) {
    const bu=sc.bu?sc.bu.id:'all',lowest=sc.succession.reduce((a,b)=>a.v<b.v?a:b),tenure=sc.tenure.reduce((a,b)=>a.v>b.v?a:b),execution=ratio(sc.costForecast,sc.budget)*100,offer=ratio(sc.funnel[5].v,sc.funnel[4].v)*100;
    return [
      {lv:sc.attr>14?'risk':'info',bu,topic:'attr',t:'主动离职年化 '+pct(sc.attr)+' · 模拟阈值14%',d:'近12月 '+sum(sc.monthly.map(m=>m.exits))+' 次主动离职，暴露 '+fx(sum(sc.monthly.map(m=>m.exposure)),0)+' 人月。近3月高绩效流失 '+sc.highExits+' 人。',act:'查看保留分析'},
      {lv:lowest.v<55?'risk':'warn',bu,topic:'succession',t:lowest.k+'继任覆盖 '+pct(lowest.v),d:'已覆盖 '+lowest.ready+' / 已盘点 '+lowest.total+' 岗；模拟目标70%。关键岗到位率另为 '+pct(sc.fill)+'。',act:'打开继任盘点'},
      {lv:execution>100?'warn':'info',bu,topic:'budget',t:'全年预计/预算 '+pct(execution),d:'预计全年成本 '+fx(sc.costForecast,3)+' 亿 / 全年预算 '+fx(sc.budget,3)+' 亿（含Q4预测）。1–10月简化成本 '+fx(sc.costYtd,3)+' 亿。'+(sc.cost===null?'内部服务单元无外部收入，成本率不适用。':'成本率 '+pct(sc.cost)+'，按收入加总计算。'),act:'成本与预算穿透'},
      {lv:sc.days>45?'warn':'info',bu,topic:'funnel',t:'10月招聘周期 '+fx(sc.days,1)+' 天',d:'近12月 '+sc.funnel[5].v+' 人入职；Offer→实际到岗转化 '+pct(offer)+'。这不是Offer接受率。',act:'查看招聘漏斗'},
      {lv:tenure.v>18?'warn':'info',bu,topic:'tenure',t:tenure.k+'司龄段年化流失 '+pct(tenure.v),d:tenure.exits+' 次流失 / '+fx(tenure.exposure,1)+' 人月暴露；分布为部门显式模拟假设，建议先核验再归因。',act:'查看司龄分析'},
      {lv:'info',bu,topic:'nine',t:'人才九宫格 '+sc.people+' 人模拟快照',d:'九格人数与在册人数守恒。潜力/绩效为结构化模拟，不代表真实员工评价。',act:'打开人才盘点'},
      {lv:'info',bu,topic:'skills',t:'战略技能覆盖与岗位要求复核',d:'展示各BU六技能族的模拟覆盖和目标差距；不存在未经验证的行业基准。',act:'查看技能口径'}
    ];
  }
  function render() {
    const sc = scope(state.bu); renderAdditional(sc);
    renderBuChips();
    renderKpis(sc);

    const scat = document.getElementById('hcScatter');
    if (scat) {
      const pts = BIZ.map(b => ({
        id: b.id, name: b.name, people: b.people, x: b.rev, y: b.cost, attr: b.attr, enps: b.enps, color: b.color,
        dim: state.bu !== 'all' && state.bu !== b.id,
        onClick: () => { state.bu = b.id; render(); }
      }));
      scatter(scat, 620, pts, { avgX: COMPANY.rev, avgY: COMPANY.cost, h: 258, label: '各业务单元人均营收与人力成本率分布，气泡大小表示人数' });
    }

    const rad = document.getElementById('hcRadar');
    if (rad) radar(rad, 380, RADAR_AXES, sc.radar, RADAR_BENCH, { h: 294, label: '组织六维模拟评分与演示参考轮廓，非真实行业对标' });

    const flow = document.getElementById('hcFlow');
    if (flow) {
      combo(flow, 700, MONTHS, sc.netSeries, [
        { k: '月度主动离职率', v: sc.attrSeries, color: '#f87171', digits: 2, unit: '%' },
        { k: '招聘周期', v: sc.daySeries, color: '#22d3ee', digits: 0, unit: '天' }
      ], { label: '近 12 个月净增人数、月度主动离职率与招聘周期，三个独立量纲面板' });
    }

    const lv = document.getElementById('hcLevels');
    if (lv) donut(lv, 350, LEVEL_LABELS.map((k, i) => ({ k: k, v: sc.levelCounts[i], color: LEVEL_COLORS[i] })), { h: 208, center: sc.people.toLocaleString('zh-CN'), centerSub: '在册人数', label: '职级结构分布，整数人数守恒' });

    const fu = document.getElementById('hcFunnel');
    if (fu) funnel(fu, 540, sc.funnel);

    const ht = document.getElementById('hcHeat');
    if (ht) {
      const cols = BUS.map(b => ({ id: b.id, name: b.name, dim: state.bu !== 'all' && state.bu !== b.id }));
      const svg = heat(ht, 660, SKILL_ROWS, cols, SKILL_MATRIX, SKILL_NEED, { label: '六个关键技能族在各业务单元的覆盖率与要求差距' });
      cols.forEach((c, j) => {
        const cw = (660 - 156) / cols.length;
        const hit = mk('rect', { x: 156 + cw * j, y: 0, width: cw, height: 24, fill: 'transparent',role:'button',tabindex:'0','aria-label':c.name+'，切换技能盘点业务','data-bu':c.id });
        hit.style.cursor = 'pointer';
        const choose=()=>{state.bu=state.bu===c.id?'all':c.id;render();};hit.addEventListener('click',choose);hit.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose();}});
        svg.appendChild(hit);
      });
    }

    const suc = document.getElementById('hcSuccession');
    if (suc) {
      hbars(suc,540,sc.succession.map(x=>({k:x.k,v:x.v,target:70,color:x.v>=70?'#34d399':x.v>=55?'#fbbf24':'#f87171',text:pct(x.v)+' · '+x.ready+'/'+x.total,tip:x.k+'：已覆盖 '+x.ready+' / 盘点 '+x.total+'，覆盖 '+pct(x.v)+'，模拟目标70%'})),{rowH:34,padL:88,padR:116,max:100,label:'模拟关键岗族继任覆盖率',legend:'<span>分子=已具备继任者岗位，分母=已盘点岗位；竖线=模拟目标70%。</span>'});
    }

    const cost = document.getElementById('hcCost');
    if (cost) stack(cost, 540, ['Q1','Q2','Q3','Q4·预测'], sc.costSeries, { h: 246, label: '2026人力成本结构（亿元），Q1–Q3模拟实际，Q4为10月运行额乘3的预测' });

    const ten = document.getElementById('hcTenure');
    if (ten) {
      hbars(ten,540,sc.tenure.map(x=>({k:x.k,v:x.v,color:x.v>18?'#f87171':x.v>11?'#fbbf24':'#34d399',text:pct(x.v)+' / '+x.exits+'次',tip:x.k+'：'+x.exits+'次主动离职 / '+fx(x.exposure,1)+'人月暴露，年化 '+pct(x.v)})),{rowH:34,padL:78,padR:112,digits:1,label:'模拟司龄段主动离职年化率',legend:'<span>按司龄人月暴露计算年化率；部门分布为显式模拟假设，非按公司率缩放。</span>'});
    }

    const al = document.getElementById('hcAlerts');
    if (al) {
      al.textContent = '';
      const list = buildAlerts(sc);
      list.forEach(a => {
        const li = document.createElement('li');
        li.className = 'hc-alert is-' + a.lv;
        const ico = document.createElement('i'); ico.className = 'hc-alert-ico'; ico.textContent = a.lv === 'risk' ? '!' : a.lv === 'warn' ? '△' : 'i';
        const body = document.createElement('div'); body.className = 'hc-alert-body';
        const b = document.createElement('b'); b.textContent = a.t;
        const d = document.createElement('span'); d.textContent = a.d;
        body.append(b, d);
        const act = document.createElement('button'); act.type = 'button'; act.className = 'hc-alert-act'; act.textContent = a.act;
        act.addEventListener('click', () => openDetail(a.topic,a.bu));
        li.append(ico, body, act);
        al.appendChild(li);
      });
      const tag = document.getElementById('hcAlertCount');
      if (tag) {
        const risk = list.filter(a => a.lv === 'risk').length, warn = list.filter(a => a.lv === 'warn').length;
        tag.textContent = risk + ' 高风险 · ' + warn + ' 需关注';
        tag.className = 'hc-tag ' + (risk ? 'is-risk' : warn ? 'is-warn' : '');
      }
    }

    const note = document.getElementById('hcNote');
    if (note) {
      note.textContent='口径：流动观察期2025/11–2026/10；年化主动离职率=观察期主动离职事件/累计人月暴露×12×100%。净增为12月事件求和，增幅分母为期初。财务为2026年1–10月：人均营收=同期收入折年/期末人数；人力成本率=同期成本合计/收入合计，平台职能人数计入人均分母且其成本计入成本分子，外部收入为0、部门成本率不适用。Q4为预测（10月运行额×3，11–12月未发生）；YTD=前三季+Q4/3，属于简化模拟非真实累计账。预算图为全年预计成本/全年预算，不是已发生执行率。继任、司龄、漏斗、季度成本、预算、九宫格及地域均使用显式BU模拟账本/分母，不按人数份额线性缩放。eNPS按有效问卷数计算，关键岗到位与继任覆盖口径分开。所有管理阈值、雷达评分及参考轮廓均为演示假设，非真实行业对标或员工评价。快照 '+SNAPSHOT+'，3000人演示，不用于真实人事决策。';
    }
  }

  /* -------------------------------------------------------------- tooltips */
  let tip = null;
  function tipEl() {
    if (!tip) { tip = document.createElement('div'); tip.className = 'hc-tip'; tip.id='hcTooltip'; tip.setAttribute('role','tooltip'); tip.style.transform='none'; tip.style.whiteSpace='pre-line'; tip.style.boxSizing='border-box'; tip.style.maxWidth='min(280px, calc(100vw - 24px))'; document.body.appendChild(tip); }
    return tip;
  }
  function positionTip(x,y) { const rect=tip.getBoundingClientRect(); tip.style.left=clamp(x+12,12,Math.max(12,root.innerWidth-rect.width-12))+'px'; const above=y-rect.height-12;tip.style.top=clamp(above>=12?above:y+16,12,Math.max(12,root.innerHeight-rect.height-12))+'px'; }
  function bindTips() {
    const shell = document.getElementById('hcShell');
    if (!shell) return;
    shell.addEventListener('pointerover', e => {
      const t = e.target.closest && e.target.closest('[data-tip]');
      if (!t) return;
      const el = tipEl();
      el.textContent = t.getAttribute('data-tip');
      el.classList.add('is-on'); positionTip(e.clientX,e.clientY);
    });
    shell.addEventListener('focusin',e=>{const t=e.target.closest&&e.target.closest('[data-tip]');if(!t)return;const el=tipEl();el.textContent=t.getAttribute('data-tip');el.classList.add('is-on');const r=t.getBoundingClientRect();positionTip(r.left+r.width/2,r.top);});
    shell.addEventListener('focusout',()=>{if(tip)tip.classList.remove('is-on');});
    shell.addEventListener('pointermove', e => {
      if (!tip || !tip.classList.contains('is-on')) return;
      positionTip(e.clientX,e.clientY);
    });
    shell.addEventListener('pointerout', e => {
      const t = e.target.closest && e.target.closest('[data-tip]');
      if (t && tip) tip.classList.remove('is-on');
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && tip) tip.classList.remove('is-on'); });
  }

  /* ------------------------------------------------------------------ boot */
  let booted = false;
  function init() {
    if (booted || !document.getElementById('hcKpis')) return;
    booted = true;
    bindTips();
    const dialog=document.getElementById('hcDetail'),close=document.getElementById('hcDetailClose'); if(close)close.addEventListener('click',()=>{if(dialog&&dialog.close)dialog.close();else if(dialog)dialog.removeAttribute('open');state.detail=null;}); if(dialog)dialog.addEventListener('close',()=>{state.detail=null;});
    render();
  }
  root.hrCockpit = {
    init: init,
    render: function () { render(); },
    get state() { return state; },
    model: MODEL,
    setScope: function(id){state.bu=BUS.some(b=>b.id===id)?id:'all';render();return scope(state.bu);},
    openDetail: openDetail,
    data: { bus: BUS, company: COMPANY, get alerts(){return buildAlerts(scope(state.bu));}, funnel: COMPANY.funnel, skills: SKILL_MATRIX, succession: COMPANY.succession, tenure: COMPANY.tenure, cost: COMPANY.costSeries, profiles:PROFILES, radarAxes: RADAR_AXES, assumptions:MODEL.assumptions }
  };

  function autoboot() {
    init();
    if (window.addEventListener) window.addEventListener('aiflee:module', e => { if (e.detail && e.detail.id === 'cockpit') init(); });
  }
  if(typeof module==='object'&&module.exports)module.exports=MODEL;
  if(typeof document!=='undefined'){if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoboot);else autoboot();}
})(typeof window !== 'undefined' ? window : globalThis);
