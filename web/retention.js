// retention —— 20 年保留与归档：分层成本、数据集介质、处置策略。
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => '¥' + Number(v || 0).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
const COLORS = { hot: '#ff375f', warm: '#ff9f0a', cold: '#64d2ff', frozen: '#5e5ce6' };
async function boot() {
  try {
    const r = await fetch('/api/retention', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    const s = d.scenario || {};
    $('#rt-month').textContent = money(s.totalMonthlyCny);
    $('#rt-year').textContent = money(s.totalYearlyCny);
    $('#rt-save').textContent = ((s.savingRatio || 0) * 100).toFixed(1) + '%';
    const tiers = s.tiers || [];
    const total = tiers.reduce((n, t) => n + t.volumeTb, 0) || 1;
    $('#rt-bar').innerHTML = tiers.map((t) => `<div style="width:${(t.volumeTb / total * 100).toFixed(2)}%;background:${COLORS[t.tier] || '#999'}"></div>`).join('');
    const meta = Object.fromEntries((d.tiers || []).map((x) => [x.id, x]));
    $('#rt-legend').innerHTML = tiers.map((t) => {
      const m = meta[t.tier] || {};
      return `<span>${esc(t.tier)} ${t.volumeTb}TB · ${money(t.monthlyCny)}/月 · ${esc(m.media || '')}</span>`;
    }).join('');
    $('#rt-tiers').innerHTML = tiers.map((t) => {
      const m = meta[t.tier] || {};
      return `<tr><td><b style="color:${COLORS[t.tier]}">${esc(t.tier)}</b></td><td>${esc(m.window || '')}</td><td>${esc(m.media || '')}</td><td>${m.online ? '在线' : '离线'}</td><td>${esc(m.restore || '')}</td><td>${t.volumeTb} TB</td><td>${money(t.monthlyCny)}</td></tr>`;
    }).join('');
    $('#rt-datasets').innerHTML = (d.datasets || []).map((x) => `<tr><td>${esc(x.dataset)}</td><td>${esc(x.tier)}</td><td>${esc(x.retentionYears)} 年</td><td>${esc(x.disposal)}</td><td>${esc(x.media || '')}</td><td>${x.objectLock ? 'Object Lock' : '—'}</td><td>${esc(x.restore)}</td></tr>`).join('');
  } catch (e) {
    $('#rt-tiers').innerHTML = `<tr><td colspan="7">加载失败：${esc(e.message)}</td></tr>`;
  }
}
boot();
