const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let TOKEN = '', CAT = null, CUR = null;
const log = (m) => { $('#m-log').textContent = typeof m === 'string' ? m : JSON.stringify(m, null, 1); };
async function login(role = 'E002') {
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: role, password: 'aiflee-' + role }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error || '登录失败'); TOKEN = d.token;
  return d;
}
const H = () => ({ 'content-type': 'application/json', 'x-platform-token': TOKEN });
async function get(u) { const r = await fetch(u, { headers: H() }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; }
async function post(u, b) { const r = await fetch(u, { method: 'POST', headers: H(), body: JSON.stringify(b || {}) }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; }
function renderList(m, data) {
  $('#m-meta').innerHTML = `<b>${esc(m.name)}</b> · ${esc(m.id)} · ${esc(m.domain)} · 状态机 ${m.states.map(esc).join(' → ')} · 共 <b>${data.total}</b> 条`;
  const cols = ['id', ...m.fields.filter((f) => f !== 'id').slice(0, 6), 'status', 'updated_at'];
  $('#m-head').innerHTML = '<tr>' + cols.map((c) => `<th>${esc(c)}</th>`).join('') + '</tr>';
  $('#m-body').innerHTML = data.rows.map((r) => '<tr>' + cols.map((c) => `<td title="${esc(r[c])}">${esc(r[c])}</td>`).join('') + '</tr>').join('');
}
async function load(modId) {
  CUR = CAT.modules.find((m) => m.id === modId);
  const data = await get('/api/platform/m/' + encodeURIComponent(modId));
  renderList(CUR, data);
  $('.pill').textContent = `${data.total} 条`;
  log(`${data.total} 条记录`);
}
async function main() {
  const me = await login('E002');
  log(`已登录 ${me.user.name}（${me.user.role}）`);
  CAT = await get('/api/platform/catalog');
  $('#m-pick').innerHTML = CAT.modules.map((m) => `<option value="${esc(m.id)}">${esc(m.domain)} · ${esc(m.id)} · ${esc(m.name)}</option>`).join('');
  $('#m-pick').addEventListener('change', (e) => load(e.target.value).catch((x) => log('失败：' + x.message)));
  $('#m-reload').addEventListener('click', () => load($('#m-pick').value).catch((x) => log('失败：' + x.message)));
  $('#m-next').addEventListener('click', async () => {
    try {
      const id = $('#m-id').value.trim(); if (!id) return log('先填记录 ID');
      const idx = CUR.states.indexOf((await get(`/api/platform/m/${encodeURIComponent(CUR.id)}/${encodeURIComponent(id)}`)).row.status);
      const next = CUR.states[Math.min(idx + 1, CUR.states.length - 1)];
      const out = await post(`/api/platform/m/${encodeURIComponent(CUR.id)}/${encodeURIComponent(id)}/transition`, { to: next });
      log(out); await load(CUR.id);
    } catch (x) { log('失败：' + x.message); }
  });
  await load(CAT.modules[0].id);
}
main().catch((e) => log('加载失败：' + e.message));
