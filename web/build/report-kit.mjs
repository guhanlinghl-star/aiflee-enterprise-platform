/**
 * report-kit.mjs — 报告生成的公共零件：数字格式化、表格、图表 spec、口径说明。
 * 只做表达层，不做数据聚合；数据一律来自 web/.build/insight-data.json。
 */

export const REF_DATE = '2026-10-31';
export const SAMPLE_NOTE = '演示数据 · 某互联网科技公司 3,000 人在职 · 截止 2026-10-31';

/* ---------------- 数字 ---------------- */
export const n = (v, d = 0) => {
  const x = Number(v);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
};
export const pct = (v, d = 1) => (Number.isFinite(Number(v)) ? `${Number(v).toFixed(d)}%` : '—');
export const pp = (v, d = 1) => `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(d)} 个百分点`;
export const money = (v) => {
  const x = Number(v) || 0;
  if (Math.abs(x) >= 1e8) return `${(x / 1e8).toFixed(2)} 亿元`;
  if (Math.abs(x) >= 1e4) return `${(x / 1e4).toFixed(1)} 万元`;
  return `${n(x)} 元`;
};
export const moneyShort = (v) => {
  const x = Number(v) || 0;
  if (Math.abs(x) >= 1e8) return `${(x / 1e8).toFixed(1)}亿`;
  if (Math.abs(x) >= 1e4) return `${(x / 1e4).toFixed(0)}万`;
  return n(x);
};
export const num1 = (v) => (Number.isFinite(Number(v)) ? Number(v).toFixed(1) : '—');

/* ---------------- 表格 ---------------- */
/**
 * table({ columns:[{key,label,fmt:'text|num|pct|money|num1',align}], rows:[], note, total })
 */
export function table({ columns, rows, note = '', caption = '', total = null }) {
  return {
    kind: 'table',
    caption,
    note,
    columns: columns.map((c) => ({ key: c.key, label: c.label, fmt: c.fmt || 'text', align: c.align || (['num', 'pct', 'money', 'num1', 'moneyShort'].includes(c.fmt) ? 'right' : 'left') })),
    rows: rows.map((r) => Array.isArray(r) ? columns.map((c, i) => (r[i] === undefined || r[i] === null ? '' : r[i])) : columns.map((c) => (r[c.key] === undefined || r[c.key] === null ? '' : r[c.key]))),
    total: total ? columns.map((c) => (total[c.key] === undefined ? '' : total[c.key])) : null,
  };
}

/* ---------------- 图表 ---------------- */
const PALETTE = ['#2f6bff', '#12b3a8', '#f5a524', '#e5484d', '#7c5cff', '#35a854', '#0e9fca', '#c2571e'];
export function chart(spec) {
  return { kind: 'chart', palette: PALETTE, ...spec };
}
/** 单序列柱/线 */
export function seriesChart({ type = 'bar', title, labels, values, unit = '', note = '', color, stacked = false }) {
  return chart({ type, title, unit, note, labels, series: [{ name: title, values, color: color || PALETTE[0] }], stacked });
}
/** 多序列 */
export function multiChart({ type = 'line', title, labels, series, unit = '', note = '' }) {
  return chart({ type, title, unit, note, labels, series: series.map((s, i) => ({ color: PALETTE[i % PALETTE.length], ...s })) });
}
/** 分布（饼/环） */
export function donutChart({ title, items, note = '', unit = '' }) {
  return chart({
    type: 'donut', title, note, unit,
    labels: items.map((x) => x.k),
    series: [{ name: title, values: items.map((x) => (x.pct !== undefined ? x.pct : x.n)), colors: items.map((_, i) => PALETTE[i % PALETTE.length]) }],
  });
}
/** 热力矩阵 */
export function matrixChart({ title, rows, cols, values, note = '', unit = '' }) {
  return chart({ type: 'heatmap', title, note, unit, rows, cols, values });
}
/** 散点 */
export function scatterChart({ title, points, xLabel = '', yLabel = '', note = '', unit = '' }) {
  return chart({ type: 'scatter', title, note, unit, xLabel, yLabel, points });
}

/* ---------------- 段落 ---------------- */
export const para = (text) => ({ kind: 'p', text: text.trim() });
export const bullets = (items) => ({ kind: 'list', items: items.map((s) => s.trim()) });
export const callout = (title, text) => ({ kind: 'callout', title, text: text.trim() });
export const kv = (items) => ({ kind: 'kv', items });

export function section({ no, kicker, heading, blocks }) {
  return { no, kicker, heading, blocks: blocks.filter(Boolean) };
}

/* ---------------- 口径 ---------------- */
export const METRIC_DEF = {
  head: ['在职人数', 'PPL01 中 emp_status ∈ {正式在职, 试用期} 的人数，截止 2026-10-31。'],
  span: ['管理幅度', '直接下属人数均值；管理幅度 >10 人计为过载。'],
  perfAvg: ['绩效均分', '2026 上半年绩效周期 PC2026H1 的 final_score 均值，n=3,017（含部分已离职者）。'],
  perfA: ['A 及以上占比', 'PC2026H1 中 final_grade ∈ {A, S} 的人数占比。'],
  salaryMedian: ['薪酬中位数', '月固定现金（monthly_fixed_total）的 50 分位，不含奖金与股权。'],
  compa: ['Compa-Ratio', '个人月固定现金 ÷ 职级带宽中点；<0.8 为低配，>1.2 为高配。'],
  turnover: ['流失率', '区间内离职人数 ÷ 期初在职人数；月度口径未年化。'],
  ot: ['加班时长', 'POP06 审批通过的加班小时数（approved_hours）。'],
  tokens: ['日均 token', '推算口径：2,600 × 岗位系数 × 团队活跃度 + 日工时 × 900；不是真实计量。'],
  loc90: ['近 90 天代码行', '推算口径：近 90 天（编码开发 + 单元测试）工时 × 岗位系数；项目发布表合计 199,957 行为唯一真实锚点。'],
  health: ['项目健康度', 'PRJ34 周快照 overall_score 的均值，0–100；<60 计红。'],
  nrr: ['NRR', '净收入留存率，取自 BIZ38 订阅指标月表。'],
  okr: ['OKR 进度', 'OKR04 最新快照 progress_pct 均值。'],
};

export function defs(keys) {
  const rows = keys.filter((k) => METRIC_DEF[k]).map((k) => ({ k: METRIC_DEF[k][0], v: METRIC_DEF[k][1] }));
  return table({ columns: [{ key: 'k', label: '指标' }, { key: 'v', label: '口径与计算方式' }], rows, note: '口径随报告附带，避免同一指标在不同页面出现两种算法。' });
}
