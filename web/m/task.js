import { $, esc, get, post, ensure, loginCard, toast } from '/m/app.js';
let pick = null;
async function refresh() {
  const d = await get('/api/platform/mobile/ir-tasks');
  const items = d.items || [];
  if (!items.length) { $('#list').innerHTML = '<div class="card"><div class="sub">没有可推进的任务</div></div>'; return; }
  if (!pick || !items.some((x) => x.module === pick)) pick = items[0].module;
  const mods = [...new Set(items.map((x) => x.module))];
  const cur = items.filter((x) => x.module === pick);
  $('#list').innerHTML = `
    <div class="card"><div class="sub">模块</div>
      <select id="pick">${mods.map((m) => `<option ${m === pick ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div>
    ${cur.slice(0, 5).map((t) => `<div class="card">
      <div class="row"><div><b>${esc(t.title)}</b><div class="sub">${esc(t.id)} · ${esc(t.from)} → ${esc(t.to)}</div></div><span class="pill">${esc(t.recording)}</span></div>
      <div class="row" style="margin-top:10px"><button class="btn ok" style="margin:0" data-go="${esc(t.id)}">推进到 ${esc(t.to)}</button></div>
    </div>`).join('')}`;
  $('#pick').onchange = (e) => { pick = e.target.value; refresh(); };
  document.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => go(b.dataset.go));
}
async function go(id) {
  if (!navigator.onLine) return toast('离线只能查看');
  const t = (await get('/api/platform/mobile/ir-tasks')).items.find((x) => x.id === id);
  if (!t) return;
  try {
    const r = await post('/api/platform/mobile/ir-task', { module: t.module, key: t.key, to: t.to });
    toast(`已推进：${r.status}`);
    await refresh();
  } catch (e) { toast('失败：' + e.message); }
}
(async () => {
  try { await ensure(); } catch (e) { if (e.code === 'NEED_LOGIN') { loginCard($('#list'), { onDone: () => location.reload() }); return; } throw e; }
  await refresh();
})();
