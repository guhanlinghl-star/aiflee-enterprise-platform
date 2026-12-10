const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let TOKEN = '', CAT = null;
async function login() {
  if (TOKEN) return;
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E002', password: 'aiflee-E002' }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error); TOKEN = d.token;
}
const H = () => ({ 'x-platform-token': TOKEN });
async function get(u) { const r = await fetch(u, { headers: H() }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; }
function renderCockpit(d) {
  const k = d.kpi || {};
  $('#kpi').innerHTML = [
    ['总记录', k.total], ['今日新增', k.today], ['近 7 天', k.week], ['异常项', k.anomalies],
  ].map(([a, b]) => `<div class="card"><b>${b ?? '—'}</b><span>${a}</span></div>`).join('');
  const status = k.byStatus || {};
  const max = Math.max(1, ...Object.values(status));
  $('#bars').innerHTML = Object.entries(status).map(([s, n]) => `<div class="bar" data-status="${esc(s)}" style="cursor:pointer"><span>${esc(s)} ▸</span><i style="width:${(n / max) * 100}%"></i><b>${n}</b></div>`).join('') || '<div style="font-size:12px;color:#8a94a6">无状态</div>';
  document.querySelectorAll('.bar[data-status]').forEach((el) => el.addEventListener('click', () => drillStatus(el.dataset.status)));
  const c = d.checks || {};
  $('#checks').innerHTML = Object.entries(c).map(([k2, v]) => `<span class="${v ? 'ok' : 'bad'}">${v ? '✓' : '✗'} ${esc(k2)}</span>`).join('') + (d.contract ? `<span style="color:#6b7280">契约：${esc(d.contract)}</span>` : '<span class="bad">无契约</span>');
  $('#ano').innerHTML = (d.anomalies || []).length ? d.anomalies.map((a) => `<span class="bad">${esc(a.field)} 空值 ${a.emptyRows}</span>`).join(' · ') : '<span class="ok">无异常空值</span>';
  const rows = d.recent || [];
  const cols = ['id', 'status', 'updated_at'].concat(Object.keys(rows[0] || {}).filter((x) => !['id', 'status', 'updated_at', 'created_by'].includes(x)).slice(0, 3));
  $('#recent-head').innerHTML = '<tr>' + cols.map((x) => `<th>${esc(x)}</th>`).join('') + '</tr>';
  $('#recent-body').innerHTML = rows.map((r) => '<tr>' + cols.map((x) => `<td title="${esc(r[x])}">${esc(r[x])}</td>`).join('') + '</tr>').join('') || '<tr><td colspan="6">无记录</td></tr>';
}
async function drillStatus(status) {
  try {
    const d = await get('/api/platform/cockpit?module=' + encodeURIComponent($('#pick').value) + '&status=' + encodeURIComponent(status));
    const rows = d.recent || [];
    const cols = ['id', 'status', 'updated_at'].concat(Object.keys(rows[0] || {}).filter((x) => !['id', 'status', 'updated_at'].includes(x)).slice(0, 3));
    $('#ano').innerHTML = `<b>下钻：${esc(status)}</b> · ${rows.length} 条`;
    $('#recent-head').innerHTML = '<tr>' + cols.map((x) => `<th>${esc(x)}</th>`).join('') + '</tr>';
    $('#recent-body').innerHTML = rows.map((r) => '<tr>' + cols.map((x) => `<td title="${esc(r[x])}">${esc(r[x])}</td>`).join('') + '</tr>').join('');
  } catch (e) { $('#ano').textContent = '下钻失败：' + e.message; }
}

async function main() {
  await login();
  CAT = await get('/api/platform/catalog');
  $('#pick').innerHTML = CAT.modules.map((m) => `<option value="${esc(m.id)}">${esc(m.domain)} · ${esc(m.id)} · ${esc(m.name)}</option>`).join('');
  $('#go').addEventListener('click', async () => {
    $('#msg').textContent = '体检中…';
    try { const d = await get('/api/platform/cockpit?module=' + encodeURIComponent($('#pick').value)); renderCockpit(d); $('#msg').textContent = ''; }
    catch (e) { $('#msg').textContent = '失败：' + e.message; }
  });
  $('#all').addEventListener('click', async () => {
    try {
      const d = await get('/api/platform/cockpit');
      const o = d.overview || {};
      $('#kpi').innerHTML = Object.entries(o).map(([dom, v]) => `<div class="card"><b>${v.rows}</b><span>${dom} · ${v.modules} 模块 · 今日 ${v.today}</span></div>`).join('');
      $('#bars').innerHTML = ''; $('#checks').innerHTML = ''; $('#ano').innerHTML = '选择具体模块可看异常与最近记录';
    } catch (e) { $('#msg').textContent = '失败：' + e.message; }
  });
  $('#go').click();
}
main().catch((e) => { $('#msg').textContent = '加载失败：' + e.message; });
