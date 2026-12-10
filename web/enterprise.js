// enterprise —— 企业门户：读取模块注册表，渲染独立 HR 板块与两个分组。
const $ = (s) => document.querySelector(s);
const fmt = (v, unit) => {
  if (v == null) return '—';
  if (unit === '元' || unit === '¥') return '¥' + Number(v).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
  return Number(v).toLocaleString('zh-CN');
};
function statusLabel(s) { return s === 'live' ? '运行中' : s === 'beta' ? '可用' : '设计中'; }
function statusClass(s) { return s === 'live' ? 'live' : s === 'beta' ? 'beta' : 'design'; }
function metricsHTML(list) {
  return (list || []).slice(0, 4).map((m) => `<div><b>${fmt(m.value, m.unit)}</b><span>${m.label}${m.unit && m.unit !== '元' ? ' · ' + m.unit : ''}</span></div>`).join('');
}
function cardHTML(m) {
  return `<a class="card" href="${m.route}" style="--accent:${m.accent || '#0a84ff'}">
    <div class="card-head"><span class="en">${m.en || ''}</span><span class="status ${statusClass(m.status)}">${statusLabel(m.status)}</span></div>
    <h3>${m.name}</h3>
    <p>${m.tagline || ''}</p>
    <div class="card-metrics">${metricsHTML(m.metrics)}</div>
    <div class="card-foot"><span>${(m.tables || []).slice(0, 3).join(' · ')}</span><span class="go">进入 →</span></div>
  </a>`;
}
async function boot() {
  try {
    const res = await fetch('/api/modules', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const hr = (data.standalone || [])[0];
    if (hr) {
      $('#hr-card').href = hr.route || '/';
      $('#hr-metrics').innerHTML = metricsHTML(hr.metrics);
      $('#hr-card').querySelector('h3').textContent = hr.tagline || hr.name;
    }
    $('#stat-modules').textContent = String((data.standalone || []).length + (data.groups || []).reduce((n, g) => n + (g.modules || []).length, 0));
    const groups = data.groups || [];
    $('#ops-grid').innerHTML = (groups.find((g) => g.id === 'ops')?.modules || []).map(cardHTML).join('');
    $('#product-grid').innerHTML = (groups.find((g) => g.id === 'product')?.modules || []).map(cardHTML).join('');
    $('#platform-grid').innerHTML = (groups.find((g) => g.id === 'platform')?.modules || []).map(cardHTML).join('');
    const src = data.source || {};
    if (src.tables) $('#stat-tables').textContent = String(src.tables);
    if (src.rows) $('#stat-rows').textContent = (src.rows / 10000).toFixed(0) + ' 万';
  } catch (e) {
    $('#ops-grid').innerHTML = `<div class="card"><h3>加载失败</h3><p>${String(e.message || e)}</p></div>`;
  }
}
boot();
