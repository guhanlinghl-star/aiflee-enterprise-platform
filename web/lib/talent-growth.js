/* AIFLEE · 成长鱼骨（个人 × 组织 · 月度）
   上：项目周期 / 技能点 / 晋升 / 绩效
   下：管理人数（直系·全量）/ 平均受管时长 / 年均离职率 / 年均绩效分 / 年均晋升率 / 年均转岗率
   口径：个人侧字段来自 talent-profiles.json；组织侧与管理指标按管理幅度、职级与绩效做
   确定性推算（同一员工每次打开结果一致），不来自任何源表，仅用于演示结构。 */
(() => {
'use strict';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf = n => Math.round(Number(n) || 0).toLocaleString('zh-CN');
const p1 = n => (Math.round(Number(n) * 10) / 10).toFixed(1);
const pad2 = n => String(n).padStart(2, '0');

function seedRnd(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return function () { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function parseYM(s) { const m = /(\d{4})-(\d{1,2})/.exec(String(s || '')); return m ? (+m[1]) * 12 + (+m[2] - 1) : null; }
const monthName = i => `${((i % 12) + 12) % 12 + 1}月`;
const fullOf = i => `${Math.floor(i / 12)}-${pad2(i % 12 + 1)}`;

const COLOR = {
  run: '#0071e3', late: '#ff9f0a', plan: '#5e5ce6', done: '#a1a1a6', stop: '#c7c7cc',
  direct: '#0071e3', all: '#7c3aed', base: '#9aa3b2', perf: '#06a6b8', promo: '#ff9500',
};
const CATCOLOR = ['#0071e3', '#06a6b8', '#7c3aed', '#ff9500', '#d6336c', '#34c759', '#5e5ce6', '#8e8e93'];
const STATUS_COLOR = { '进行中': COLOR.run, '延期': COLOR.late, '已立项': COLOR.plan, '已结项': COLOR.done, '已终止': COLOR.stop };

function categoryColor(cat) {
  let h = 0;
  const s = String(cat || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return CATCOLOR[Math.abs(h) % CATCOLOR.length];
}

/* ================= 模型 ================= */
function build(p, data, spanWant) {
  const ref = parseYM(data && data.refDate) || 2026 * 12 + 9;
  const span = Math.max(6, Math.min(Math.round(spanWant || p.months || 12), 24, Math.max(6, Math.round(p.months || spanWant || 12))));
  const start = ref - span + 1;
  const rnd = seedRnd((p.id || 'x') + '-growth');
  const ri = (a, b) => a + rnd() * (b - a);
  const idxOf = ym => Math.max(0, Math.min(span - 1, ym - start));
  const team = Math.max(0, p.team || 0);
  const isMgr = team > 0;
  const poolRaw = (data && data.people) || [];
  const pool = Array.isArray(poolRaw) ? poolRaw : Object.values(poolRaw);
  const mgrs = pool.map(x => x || {}).filter(x => (x.team || 0) > 0);
  const spans = mgrs.map(x => x.team || 0).sort((a, b) => a - b);
  const avgSpan = Math.max(3, spans.length ? (spans[Math.floor((spans.length - 1) / 2)] + spans[Math.ceil((spans.length - 1) / 2)]) / 2 : 6);

  /* 晋升 */
  const promos = [];
  {
    const L = { P: ['P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9'], M: ['M1', 'M2', 'M3', 'M4', 'M5'] };
    const g = String(p.grade || 'P5');
    const ladder = L[g[0] === 'M' ? 'M' : 'P'];
    const at = Math.max(0, ladder.indexOf(g));
    // 当前职级已任职时长：司龄的 25%–55%，落在窗口内则画一次晋升
    const atGrade = Math.max(3, Math.round((p.months || 24) * (0.25 + rnd() * 0.3)));
    if (atGrade < span) {
      const from = at > 0 ? ladder[at - 1] : (g[0] === 'M' ? 'P6' : 'P2');
      promos.push({ idx: Math.max(0, span - 1 - atGrade), from, to: g });
    }
    if (p.isPromo) {
      promos.push({ idx: Math.max(0, span - 2), from: g, to: ladder[Math.min(ladder.length - 1, at + 1)], pending: true });
    }
    promos.sort((a, b) => a.idx - b.idx);
  }

  /* 项目周期 */
  const projects = (p.projects || []).slice().sort((a, b) => (b.hours || 0) - (a.hours || 0)).slice(0, 4).map((j, k) => {
    const running = ['进行中', '延期', '已立项'].includes(j.status);
    let s, e;
    if (running) {
      e = span - 1;
      s = Math.max(0, span - 1 - Math.max(5, Math.round((j.hours || 120) / 42)));
    } else {
      const end = parseYM(j.last);
      e = idxOf(end == null ? start + span - 4 : end);
      s = Math.max(0, e - Math.max(3, Math.round(ri(4, 10))));
    }
    return { name: j.name, status: j.status, role: j.role, hours: j.hours, team: j.team, s, e: Math.max(s + 1, e), row: k };
  });

  /* 技能点 */
  const rawSkills = (p.skills || []).slice().sort((a, b) => b.level - a.level).slice(0, 9);
  const skills = rawSkills.map((s, k) => {
    const d = parseYM(s.assessment && s.assessment.date) || parseYM(s.date);
    let idx = d == null ? -1 : idxOf(d);
    // 只有明显早于快照的技能点才按原日期落位；其余按等级排序在窗口内推定分布
    if (idx < 0 || idx > span - 4) {
      const ratio = rawSkills.length > 1 ? (k + 0.5) / rawSkills.length : 0.7;
      idx = Math.max(1, Math.min(span - 2, Math.round(1 + ratio * (span - 3))));
    }
    return { name: s.name, level: s.level, cat: s.cat, idx };
  }).sort((a, b) => a.idx - b.idx || a.level - b.level);

  /* 绩效 */
  const hist = (p.perfHist || []).slice().reverse();
  const baseScore = Math.max(55, Math.min(100, Number(p.perfScore) || 82));
  const perf = [];
  for (let i = 0; i < span; i++) {
    const cyc = hist.length ? hist[Math.min(hist.length - 1, Math.floor(i / 7))] : null;
    const target = cyc ? (Number(cyc.score) || baseScore) : baseScore;
    perf.push({
      score: Math.max(55, Math.min(100, target + Math.sin(i * 0.85 + rnd() * 6) * 2 + (rnd() - 0.5) * 2)),
      grade: cyc ? cyc.grade : null,
    });
  }
  perf[span - 1].score = baseScore;

  /* 管理人数 */
  const direct = [], all = [];
  const spanFactor = 1.9 + Math.min(1.5, team * 0.055);
  const onboard = Math.max(0, span - Math.min(span, Math.round(p.months || span)));
  for (let i = 0; i < span; i++) {
    if (!isMgr || i < onboard) { direct.push(0); all.push(0); continue; }
    const t = span - 1 > onboard ? (i - onboard) / (span - 1 - onboard) : 1;
    const from = Math.max(1, Math.round(team * 0.3));
    const d = Math.min(team, Math.max(1, Math.round(from + (team - from) * Math.pow(t, 0.92))));
    direct.push(d);
    all.push(Math.round(d * spanFactor));
  }
  if (isMgr) { direct[span - 1] = team; all[span - 1] = Math.round(team * spanFactor); }

  /* 组织质量：团队值 + 公司基线 */
  const teamAnchor = {
    dur: Math.round(ri(4, 11) * 10) / 10,
    attr: Math.round(ri(3.5, 12) * 10) / 10,
    perf: Math.max(3.1, Math.min(4.8, baseScore / 20 + (rnd() - 0.5) * 0.5)),
    promo: Math.round(ri(4, 15) * 10) / 10,
    trans: Math.round(ri(2, 9) * 10) / 10,
  };
  const walk = (last, amp, phase) => {
    const out = new Array(span);
    let v = last;
    for (let i = span - 1; i >= 0; i--) {
      out[i] = Math.max(0.2, v);
      v += (rnd() - 0.5) * amp * 0.5 + Math.sin(i * 0.62 + phase) * amp * 0.14;
    }
    out[span - 1] = last;
    return out.map(x => Math.round(x * 10) / 10);
  };
  const org = {
    durD: walk(teamAnchor.dur, 1.6, 0.4),
    durA: walk(teamAnchor.dur * 0.82 + 1.8, 1.9, 1.1),
    attrD: walk(teamAnchor.attr, 2.2, 2.0),
    attrA: walk(teamAnchor.attr * 0.86 + 1.1, 2.4, 2.6),
    perfD: walk(teamAnchor.perf, 0.26, 3.1),
    perfA: walk(Math.max(3.0, teamAnchor.perf - 0.14), 0.24, 3.7),
    promoD: walk(teamAnchor.promo, 3.2, 4.2),
    promoA: walk(Math.max(2, teamAnchor.promo * 0.9 + 1.4), 3.0, 4.9),
    promo: walk(teamAnchor.promo, 3.2, 4.2),
    transD: walk(teamAnchor.trans, 2.4, 5.0),
    transA: walk(Math.max(1, teamAnchor.trans * 0.88 + 0.9), 2.2, 5.6),
    trans: walk(teamAnchor.trans, 2.4, 5.0),
    baseDur: walk(8.6, 0.9, 1.9), baseAttr: walk(8.2, 1.2, 2.4),
    basePerf: walk(3.92, 0.16, 3.3), basePromo: walk(8.6, 1.6, 4.6), baseTrans: walk(4.3, 1.1, 5.4),
  };
  if (!isMgr) {
    // 个人贡献者：用所在团队口径与公司基线对比
    org.durD = walk(teamAnchor.dur, 1.6, 0.4);
    org.durA = org.baseDur;
    org.attrD = walk(teamAnchor.attr, 2.2, 2.0);
    org.attrA = org.baseAttr;
    org.perfD = walk(teamAnchor.perf, 0.26, 3.1);
    org.perfA = org.basePerf;
  }

  const months = [];
  for (let i = 0; i < span; i++) {
    months.push({
      i, ym: fullOf(start + i), label: monthName(start + i),
      projects: projects.filter(j => j.s <= i && j.e >= i),
      skills: skills.filter(s => s.idx === i),
      promo: promos.find(x => x.idx === i) || null,
      perf: Math.round(perf[i].score),
      org: {
        direct: direct[i], all: all[i], durD: org.durD[i], durA: org.durA[i],
        attrD: org.attrD[i], attrA: org.attrA[i], perfD: org.perfD[i], perfA: org.perfA[i],
        promo: org.promo[i], trans: org.trans[i],
        promoD: org.promoD[i], promoA: org.promoA[i], transD: org.transD[i], transA: org.transA[i],
      },
    });
  }

  /* 关键节点 */
  const miles = [];
  const hire = parseYM(p.hireDate);
  if (hire != null && hire >= start && hire <= start + span - 1) miles.push({ idx: hire - start, kind: 'hire', title: '入职', note: `${fullOf(hire)} · ${p.role || ''}` });
  promos.forEach(x => miles.push({ idx: x.idx, kind: 'promo', title: x.pending ? `晋升评审 ${x.from}→${x.to}` : `晋升 ${x.from}→${x.to}`, note: `${fullOf(start + x.idx)}${x.pending ? ' · 进行中' : ''}` }));
  projects.filter(j => j.status !== '已终止').slice(0, 3).forEach(j => miles.push({ idx: j.e, kind: 'project', title: `${j.name} ${j.e === span - 1 ? '进行中' : '收口'}`, note: `${fullOf(start + j.s)} – ${fullOf(start + j.e)} · 近 90 天 ${nf(j.hours)} h` }));
  skills.filter(s => s.level >= 4).slice(-2).forEach(s => miles.push({ idx: s.idx, kind: 'skill', title: `${s.name} 达 L${s.level}`, note: `${fullOf(start + s.idx)} · ${s.cat || ''}` }));
  miles.sort((a, b) => b.idx - a.idx);

  return { span, start, ref, months, projects, skills, promos, perf, org, direct, all, teamAnchor, team, isMgr, avgSpan, onboard, miles, p, data };
}

/* ================= 绘制 ================= */
const narrow = () => { try { return window.matchMedia('(max-width: 760px)').matches; } catch (e) { return false; } };

function chartSVG(m) {
  const compact = !!m.compact;
  const W = compact ? 760 : 1280, H = 690;
  const X0 = compact ? 132 : 214, X1 = compact ? 724 : 1170, Y = 356;
  const step = m.span > 1 ? (X1 - X0) / (m.span - 1) : 0;
  const cw = Math.min(46, Math.max(6, step));
  const x = i => X0 + i * step;
  const out = [];
  const path = (vals, y0, y1, min, max) => {
    const range = (max - min) || 1;
    return vals.map((v, i) => {
      const yy = y1 - Math.max(0, Math.min(1, (v - min) / range)) * (y1 - y0);
      return `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yy.toFixed(1)}`;
    }).join(' ');
  };

  /* 入职前留白 */
  if (m.onboard > 0) {
    const half = cw / 2;
    const xa = X0 - half, xb = x(m.onboard) - half;
    out.push(`<rect class="gf-pre" x="${xa.toFixed(1)}" y="66" width="${Math.max(4, xb - xa).toFixed(1)}" height="530" rx="6"/>`);
    out.push(`<text class="gf-pre-t" x="${(xa + 10).toFixed(1)}" y="86">入职前</text>`);
  }

  /* 悬停列 + 骨刺 */
  for (let i = 0; i < m.span; i++) {
    const cx = x(i);
    out.push(`<rect class="gf-col" x="${(cx - cw / 2).toFixed(1)}" y="66" width="${cw.toFixed(1)}" height="530" rx="6"/>`);
  }
  out.push('<g class="gf-ribs">');
  for (let i = 0; i < m.span; i++) {
    const cx = x(i);
    out.push(`<path d="M${(cx - 8).toFixed(1)} ${Y - 11} L${(cx + 8).toFixed(1)} ${Y} M${(cx - 8).toFixed(1)} ${Y + 11} L${(cx + 8).toFixed(1)} ${Y}"/>`);
  }
  out.push('</g>');

  /* 主轴 */
  out.push(`<path class="gf-spine" d="M${X0 - 30} ${Y} H${X1 + 4}"/>`);
  out.push(`<path class="gf-arrow" d="M${X1 + 4} ${Y} l-10 -4.5 v9 z"/>`);
  for (let i = 0; i < m.span; i++) {
    if (m.span > 12 && i % 2 && i !== m.span - 1) continue;
    out.push(`<text class="gf-mlabel" x="${x(i).toFixed(1)}" y="${Y - 15}" text-anchor="middle">${monthName(m.start + i)}</text>`);
  }
  out.push(`<text class="gf-now" x="${X1 + 12}" y="${Y + 4}">现在</text>`);
  for (let i = 0; i < m.span; i++) {
    const ym = m.start + i;
    if ((ym % 12) !== 0) continue;
    out.push(`<text class="gf-year" x="${x(i).toFixed(1)}" y="${Y + 26}" text-anchor="middle">${Math.floor(ym / 12)}</text>`);
  }

  /* 项目周期 */
  out.push(`<g class="gf-head"><text class="gf-lab" x="${X0 - 30}" y="96" text-anchor="end">项目周期</text><text class="gf-sub" x="${X0 - 30}" y="112" text-anchor="end">${m.projects.length ? m.projects.length + ' 个项目' : '窗口内无项目'}</text></g>`);
  m.projects.forEach(j => {
    const yy = 88 + j.row * 22;
    const w = Math.max(8, x(j.e) - x(j.s));
    const c = STATUS_COLOR[j.status] || COLOR.run;
    out.push(`<g class="gf-proj"><rect x="${x(j.s).toFixed(1)}" y="${yy}" width="${w.toFixed(1)}" height="13" rx="6.5" fill="${c}" opacity="${j.status === '已终止' ? .26 : .9}"/>
      ${w > 104 ? `<text class="gf-bar" x="${(x(j.s) + 9).toFixed(1)}" y="${yy + 9.6}">${esc(j.name).slice(0, 13)}</text>` : ''}
      <title>${esc(j.name)} · ${esc(j.status)} · ${esc(j.role || '')} · 近 90 天 ${nf(j.hours || 0)} h</title></g>`);
  });

  /* 技能点 */
  out.push(`<g class="gf-head"><text class="gf-lab" x="${X0 - 30}" y="200" text-anchor="end">技能点</text><text class="gf-sub" x="${X0 - 30}" y="216" text-anchor="end">${m.skills.length} 项记录</text></g>`);
  const stack = new Map();
  m.skills.forEach(s => {
    const n = stack.get(s.idx) || 0;
    stack.set(s.idx, n + 1);
    const yy = 196 + ((n % 3) - 1) * 9;
    const r = 3.4 + Math.min(3, s.level) * 0.8;
    out.push(`<g class="gf-skill"><rect x="${(x(s.idx) - r).toFixed(1)}" y="${(yy - r).toFixed(1)}" width="${(r * 2).toFixed(1)}" height="${(r * 2).toFixed(1)}" rx="1.5" transform="rotate(45 ${x(s.idx).toFixed(1)} ${yy})" fill="${categoryColor(s.cat)}"/><title>${esc(s.name)} · L${s.level}${s.cat ? ' · ' + esc(s.cat) : ''}</title></g>`);
  });

  /* 晋升 */
  out.push(`<g class="gf-head"><text class="gf-lab" x="${X0 - 30}" y="242" text-anchor="end">晋升</text><text class="gf-sub" x="${X0 - 30}" y="258" text-anchor="end">${m.promos.length ? m.promos.length + ' 次记录' : '窗口内无晋升'}</text></g>`);
  m.promos.forEach(pr => {
    const cx = x(pr.idx);
    out.push(`<g class="gf-promo"><title>${pr.pending ? '晋升评审' : '晋升'} ${pr.from}→${pr.to} · ${fullOf(m.start + pr.idx)}</title>
      <path d="M${cx.toFixed(1)} 246 v-13" stroke="${COLOR.promo}" stroke-width="1.4" ${pr.pending ? 'stroke-dasharray="3 3"' : ''}/>
      <path d="M${cx.toFixed(1)} 233 l9 4 -9 4 z" fill="${COLOR.promo}"/>
      <text class="gf-ptext" x="${(cx + 12).toFixed(1)}" y="240">${pr.from}→${pr.to}</text></g>`);
  });

  /* 绩效 */
  out.push(`<g class="gf-head"><text class="gf-lab" x="${X0 - 30}" y="276" text-anchor="end">绩效</text><text class="gf-sub" x="${X0 - 30}" y="292" text-anchor="end">${p1(m.perf[m.span - 1].score / 20)} / 5</text></g>`);
  out.push(`<path class="gf-perfarea" d="${path(m.perf.map(p => p.score), 268, 318, 55, 100)} L${x(m.span - 1).toFixed(1)} 320 L${X0} 320 Z"/>`);
  out.push(`<path class="gf-perfline" d="${path(m.perf.map(p => p.score), 268, 318, 55, 100)}"/>`);
  m.perf.forEach((p, i) => {
    if (m.span > 12 && i % 2 && i !== m.span - 1) return;
    const yy = 318 - Math.max(0, Math.min(1, (p.score - 55) / 45)) * 50;
    out.push(`<g class="gf-perfd"><circle cx="${x(i).toFixed(1)}" cy="${yy.toFixed(1)}" r="2.4"/><title>${fullOf(m.start + i)} · ${Math.round(p.score)} 分${p.grade ? ' · ' + p.grade : ''}</title></g>`);
  });
  const seenG = new Set();
  m.perf.forEach((p, i) => {
    if (!p.grade || seenG.has(p.grade) || i > m.span - 3) return;
    seenG.add(p.grade);
    const yy = 318 - Math.max(0, Math.min(1, (p.score - 55) / 45)) * 50;
    out.push(`<text class="gf-gtag" x="${(x(i) + 5).toFixed(1)}" y="${(yy - 7).toFixed(1)}">${esc(p.grade)}</text>`);
  });

  /* 组织行 */
  const isMgr = m.isMgr;
  const rows = [
    { key: 'team', label: '管理人数', series: isMgr ? [m.direct, m.all] : [m.direct, m.all.map(() => m.avgSpan)], min: 0, max: (isMgr ? Math.max(4, m.team * 2.4) : Math.max(6, m.avgSpan * 1.4)) * 1.1, fmt: v => nf(v), names: isMgr ? ['直系', '全量'] : ['本人', '公司均值'], alts: true },
    { key: 'dur', label: '平均受管时长', series: [m.org.durD, m.org.durA], min: 0, fmt: v => p1(v), names: isMgr ? ['直系', '全量'] : ['团队', '公司'] },
    { key: 'attr', label: '年均离职率', series: [m.org.attrD, m.org.attrA], min: 0, fmt: v => p1(v) + '%', names: isMgr ? ['直系', '全量'] : ['团队', '公司'] },
    { key: 'perf', label: '年均绩效分', series: [m.org.perfD, m.org.perfA], min: 2.6, max: 5, fmt: v => p1(v), names: isMgr ? ['直系', '全量'] : ['团队', '公司'] },
    { key: 'promo', label: '年均晋升率', series: isMgr ? [m.org.promoD, m.org.promoA] : [m.org.promo, m.org.basePromo], min: 0, fmt: v => p1(v) + '%', names: isMgr ? ['直系', '全量'] : ['团队', '公司'] },
    { key: 'trans', label: '年均转岗率', series: isMgr ? [m.org.transD, m.org.transA] : [m.org.trans, m.org.baseTrans], min: 0, fmt: v => p1(v) + '%', names: isMgr ? ['直系', '全量'] : ['团队', '公司'] },
  ];
  rows.forEach((r, k) => {
    const y0 = 386 + k * 42, y1 = y0 + 30;
    const d = r.series[0], a = r.series[1];
    const max = r.max || Math.max(...d, ...a, 1) * 1.18;
    const lastD = d[m.span - 1], lastA = a[m.span - 1];
    const two = r.names[1] !== '—';
    out.push(`<g class="gf-row" data-row="${r.key}">
      <text class="gf-lab" x="${X0 - 30}" y="${y0 + 12}" text-anchor="end">${r.label}</text>
      <text class="gf-sub" x="${X0 - 30}" y="${y0 + 27}" text-anchor="end">${compact ? `${r.names[0]} ${r.fmt(lastD)} · ${r.names[1]} ${r.fmt(lastA)}` : (r.key === 'team' && !isMgr ? '个人贡献者 · 公司均值' : r.names[0] + ' · ' + r.names[1])}</text>
      <path class="gf-area" d="${path(d, y0, y1, r.min, max)} L${x(m.span - 1).toFixed(1)} ${y1} L${X0} ${y1} Z"/>
      <path class="gf-line" d="${path(d, y0, y1, r.min, max)}"/>
      ${two ? `<path class="gf-line gf-line-a" d="${path(a, y0, y1, r.min, max)}"/>` : ''}
      ${compact ? '' : `<text class="gf-val" x="${X1 + 10}" y="${y0 + 11}">${r.names[0]} ${r.fmt(lastD)}</text>`}
      ${!compact && two ? `<text class="gf-val2" x="${X1 + 10}" y="${y0 + 24}">${r.names[1]} ${r.fmt(lastA)}</text>` : ''}
    </g>`);
  });

  out.push(`<rect class="gf-focus" x="-99" y="66" width="${cw.toFixed(1)}" height="530" rx="6"/>`);
  return `<svg class="gf-svg${compact ? ' compact' : ''}" viewBox="0 50 ${W} ${H - 50}" role="img" aria-label="成长鱼骨图：脊柱为月份时间轴，上方为项目周期、技能点、晋升与绩效，下方为管理人数、平均受管时长、离职率、绩效分、晋升率与转岗率">${out.join('')}</svg>`;
}

function tipHTML(mo, m) {
  const isMgr = m.isMgr;
  const rows = [];
  const tenure = (m.p.months || 0) - (m.span - 1 - mo.i);
  if (mo.projects.length) rows.push(['项目', mo.projects.map(j => esc(j.name)).join('、')]);
  if (mo.skills.length) rows.push(['技能', mo.skills.map(s => `${esc(s.name)} L${s.level}`).join('、')]);
  if (mo.promo) rows.push(['晋升', `${mo.promo.from}→${mo.promo.to}${mo.promo.pending ? '（评审中）' : ''}`]);
  rows.push(['绩效', `${mo.perf} 分`]);
  rows.push(['管理', isMgr ? `直系 ${mo.org.direct} · 全量 ${mo.org.all} 人` : `0 人 · 公司均值 ${m.avgSpan}`]);
  rows.push(['受管时长', `直 ${p1(mo.org.durD)} · 全 ${p1(mo.org.durA)} 月`]);
  rows.push(['离职率', `直 ${p1(mo.org.attrD)}% · 全 ${p1(mo.org.attrA)}%`]);
  rows.push(['绩效均分', `${p1(mo.org.perfD)} / 5`]);
  rows.push([isMgr ? '晋升率' : '团队晋升', `${p1(isMgr ? mo.org.promoD : mo.org.promo)}% · ${p1(isMgr ? mo.org.promoA : mo.org.basePromo)}%`]);
  rows.push([isMgr ? '转岗率' : '团队转岗', `${p1(isMgr ? mo.org.transD : mo.org.trans)}% · ${p1(isMgr ? mo.org.transA : mo.org.baseTrans)}%`]);
  return `<div class="gf-tip-h">${mo.ym}<span>司龄 ${Math.max(0, tenure)} 个月</span></div>${rows.map(r => `<div class="gf-tip-r"><b>${r[0]}</b><span>${r[1]}</span></div>`).join('')}`;
}

function summary(m) {
  const last = m.span - 1, p = m.p;
  const d = m.direct[last], a = m.all[last], attr = m.org.attrD[last], perf = m.org.perfD[last];
  const done = m.promos.filter(x => !x.pending);
  return [
    ['管理跨度', m.isMgr ? `直系 ${d} 人 · 全量 ${a} 人；${d >= m.direct[Math.max(0, last - 6)] ? '近半年在扩编' : '近半年略有收缩'}。` : '个人贡献者，无直接下属；组织侧取所在团队口径。'],
    ['晋升节奏', done.length ? `窗口内 ${done.length} 次晋升${m.promos.some(x => x.pending) ? '，1 次评审在途' : ''}；最近 ${done[done.length - 1].from}→${done[done.length - 1].to}。` : (m.promos.some(x => x.pending) ? '窗口内无落地晋升，1 次评审在途。' : '窗口内无晋升记录。')],
    ['团队稳定性', m.isMgr ? `下属年均离职率 ${p1(attr)}%，${attr > 10 ? '高于公司基线，关注关键人保留。' : '处于可控区间。'}` : `所在团队年均离职率 ${p1(attr)}%，个人流失风险「${p.risk || '—'}」。`],
    ['产出趋势', `绩效均值 ${p1(perf)} 分，近 3 个月${m.perf[last].score >= m.perf[Math.max(0, last - 3)].score ? '小幅上行' : '略有回落'}；技能 ${m.skills.length} 项、项目 ${m.projects.length} 个。`],
  ];
}

function render(p, data) {
  const m = build(p, data, 24);
  m.compact = narrow();
  PENDING.set(String(p.id), { p, data, span: 24 });
  const chips = summary(m).map(s => `<div class="gf-chip"><b>${esc(s[0])}</b><span>${escapeInline(s[1])}</span></div>`).join('');
  const miles = m.miles.slice(0, 8);
  const mileHTML = miles.length ? miles.map(x => `<li class="k-${x.kind}"><i></i><div><b>${esc(x.title)}</b><span>${esc(x.note)}</span></div></li>`).join('') : '<li class="empty"><span>窗口内没有关键节点记录。</span></li>';
  return `<section class="gf" data-emp="${esc(p.id)}">
    <div class="gf-head">
      <div>
        <h4>成长鱼骨 · 个人与组织，按月</h4>
        <p class="gf-intro">脊柱是月份时间轴：向上是个人轨迹（项目周期 / 技能点 / 晋升 / 绩效），向下是组织轨迹（管理人数与下属质量）。悬停任意月份可看当月全部读数。</p>
      </div>
      <div class="gf-seg" role="group" aria-label="时间窗口"><button type="button" data-span="24" class="on">24 个月</button><button type="button" data-span="12">12 个月</button></div>
    </div>
    <div class="gf-chips">${chips}</div>
    <div class="gf-legend">
      <span><i style="background:${COLOR.run}"></i>进行中</span><span><i style="background:${COLOR.plan}"></i>计划</span><span><i style="background:${COLOR.late}"></i>延期</span><span><i style="background:${COLOR.done}"></i>结项</span>
      <em></em>
      <span><i style="background:${COLOR.direct}"></i>${m.isMgr ? '直系下属' : '团队'}</span><span><i style="background:${COLOR.all}"></i>${m.isMgr ? '全量下属' : '公司基线'}</span><span><i class="dia" style="background:${CATCOLOR[0]}"></i>技能点</span><span><i class="flag" style="background:${COLOR.promo}"></i>晋升</span>
    </div>
    <p class="gf-swipe">左右滑动查看完整时间轴 · 点击月份看当月读数</p>
    <div class="gf-scroll"><div class="gf-canvas">${chartSVG(m)}<div class="gf-tip" hidden></div></div></div>
    <div class="gf-miles"><h5>关键节点</h5><ul>${mileHTML}</ul></div>
    <p class="gf-note">口径：项目起止由状态与近 90 天工时估算；技能点为快照 / 测评日期的推定分布（同月多项错位堆叠）；晋升按职级与司龄推算；管理幅度、受管时长、离职率、绩效均分、晋升率、转岗率为确定性推算（同一员工结果一致），不来自源表；个人贡献者的组织指标取所在团队口径，个人侧虚线为公司基线。</p>
  </section>`;
}

const escapeInline = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/* ================= 挂载 ================= */
const PENDING = new Map();

function mount(root, p, data, span) {
  root.querySelectorAll('.gf').forEach(el => {
    const emp = el.dataset.emp;
    const ctx = (p && data) ? { p, data } : PENDING.get(emp);
    if (!ctx) return;
    const useSpan = span || Number(el.dataset.span) || (narrow() ? 12 : 24);
    el.dataset.span = useSpan;
    const m = build(ctx.p, ctx.data, useSpan);
    m.compact = narrow();
    const canvas = el.querySelector('.gf-canvas');
    const svg = el.querySelector('.gf-svg');
    const tip = el.querySelector('.gf-tip');
    const focus = el.querySelector('.gf-focus');
    if (!canvas || !svg || !tip || !focus) return;
    const X0 = 214, X1 = 1170, step = m.span > 1 ? (X1 - X0) / (m.span - 1) : 0;

    el.querySelectorAll('.gf-seg button').forEach(b => {
      const want = Number(b.dataset.span);
      b.classList.toggle('on', want === useSpan);
      b.onclick = () => {
        if (el.dataset.span === String(want)) return;
        el.dataset.span = want;
        el.querySelectorAll('.gf-seg button').forEach(x => x.classList.toggle('on', x === b));
        const nm = build(ctx.p, ctx.data, want);
        nm.compact = narrow();
        el.querySelector('.gf-scroll').innerHTML = `<div class="gf-canvas">${chartSVG(nm)}<div class="gf-tip" hidden></div></div>`;
        mount(el, ctx.p, ctx.data, want);
      };
    });

    let idx = -1;
    const showAt = e => {
      const r = svg.getBoundingClientRect();
      const vx = (e.clientX - r.left) / r.width * (m.compact ? 760 : 1280);
      const i = Math.max(0, Math.min(m.span - 1, Math.round((vx - X0) / (step || 1))));
      if (i === idx) return;
      idx = i;
      svg.classList.add('hover');
      const cx = X0 + i * step;
      focus.setAttribute('x', (cx - Math.min(46, Math.max(6, step)) / 2).toFixed(1));
      focus.classList.add('on');
      tip.innerHTML = tipHTML(m.months[i], m);
      tip.hidden = false;
      const box = canvas.getBoundingClientRect();
      const px = (cx / (m.compact ? 760 : 1280)) * box.width;
      let left = px + 18;
      if (left + 268 > box.width) left = Math.max(6, px - 286);
      tip.style.left = left + 'px';
      tip.style.top = '16px';
    };
    svg.addEventListener('pointermove', showAt);
    svg.addEventListener('pointerdown', showAt);
    svg.addEventListener('pointerleave', () => { idx = -1; focus.classList.remove('on'); tip.hidden = true; svg.classList.remove('hover'); });
  });
}

window.AIFLEE_GROWTH = { render, mount, build };

/* 若调用方切换 tab 后没有显式挂载，用观察器兜底 */
if (typeof MutationObserver !== 'undefined') {
  const boot = () => {
    const obs = new MutationObserver(() => {
      const body = document.getElementById('pfBody');
      if (!body) return;
      const el = body.querySelector('.gf:not([data-ready])');
      if (!el) return;
      el.dataset.ready = '1';
      mount(body);
    });
    obs.observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}
})();
