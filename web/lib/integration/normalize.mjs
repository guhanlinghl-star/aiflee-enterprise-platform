// integration/normalize —— 单位与格式归一：万元/元、千分位字符串、负号写法。
// 铁律：先归一，再对账；归一不了就 block，不猜。
const UNIT_FACTOR = { 元: 1, 人民币元: 1, CNY: 1, 万元: 10000, '万': 10000, thousand: 1000, k: 1000, million: 1e6, m: 1e6 };

export function parseAmount(raw, unit = '元') {
  if (raw === null || raw === undefined) return { ok: false, reason: 'null_amount' };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { ok: false, reason: 'non_finite' };
    return { ok: true, value: raw, unit, factor: 1 };
  }
  let s = String(raw).trim();
  if (!s) return { ok: false, reason: 'empty_amount' };
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s);
  s = s.replace(/[()]/g, '').replace(/[¥￥$,\s]/g, '').replace(/^[-+]/, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return { ok: false, reason: 'unparseable_amount', sample: String(raw).slice(0, 20) };
  const factor = UNIT_FACTOR[unit] ?? null;
  if (factor === null) return { ok: false, reason: 'unknown_unit', unit };
  const v = Number(s) * factor * (negative ? -1 : 1);
  return { ok: true, value: v, unit, factor };
}

/** 单位一致性检查：同一批数据不得混用单位。 */
export function checkUnitConsistency(rows, { unitField = 'amount_unit', defaultUnit = '元' } = {}) {
  const units = new Set(rows.map((r) => r[unitField] ?? defaultUnit));
  if (units.size > 1) return { ok: false, reason: 'mixed_units', units: [...units] };
  const unit = [...units][0] || defaultUnit;
  if (!(unit in UNIT_FACTOR)) return { ok: false, reason: 'unknown_unit', unit };
  return { ok: true, unit, factor: UNIT_FACTOR[unit] };
}

export function normalizeRows(rows, { amountField = 'amount', unit }) {
  const out = [];
  const errors = [];
  for (const [i, r] of rows.entries()) {
    const p = parseAmount(r[amountField], unit);
    if (!p.ok) { errors.push({ row: i, ...p }); continue; }
    out.push({ ...r, [amountField]: +p.value.toFixed(2) });
  }
  return { rows: out, errors, ok: errors.length === 0 };
}
