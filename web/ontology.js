const $ = (s) => document.querySelector(s);
let TOKEN = '';
async function login() {
  if (TOKEN) return;
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E002', password: 'aiflee-E002' }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error); TOKEN = d.token;
}
async function get(u) { const r = await fetch(u, { headers: { 'x-platform-token': TOKEN } }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; }
(async () => {
  await login();
  const all = await get('/api/platform/ontology');
  const m = all.metrics, rec = all.recording, ev = all.events, ai = all.ai;
  $('#kpi').innerHTML = [
    ['对象', m.objects], ['字段', m.fields], ['覆盖率', (m.coverage * 100).toFixed(2) + '%'], ['确认率', (m.confirmation * 100).toFixed(2) + '%'],
  ].map(([a, b]) => `<div class="card"><b>${b}</b><span>${a}</span></div>`).join('');
  $('#val').innerHTML = `<span class="ok">校验通过</span> · 待确认 ${(m.pending || []).length} 项 · 概念对象 ${m.conceptObjects || 0}`;
  $('#rec').innerHTML = `<span class="ok">端点 ${rec.endpoints}</span> · 未登记 ${rec.unregistered}<br>` +
    `登记率 ${(rec.registrationRate * 100).toFixed(2)}% · <b>显式定级率 ${(rec.explicitRate * 100).toFixed(2)}%</b> · <b class="${rec.realizedRate < 0.1 ? 'bad' : 'ok'}">落实率 ${(rec.realizedRate * 100).toFixed(2)}%</b>（${rec.realized} 个动作真的发事件）<br><span class="sub">` +
    Object.entries(rec.byLevel).map(([k, v]) => `${k} ${v}`).join(' · ') + `</span>`;
  $('#evt').innerHTML = `事件链 ${ev.events} 条 · 断点 ${ev.broken} · 分链 ${ev.scopes || 0} · <span class="${ev.ok ? 'ok' : 'bad'}">${ev.ok ? '完整' : '有断点'}</span><br>` +
    `AI 调用 ${ai.invocations} · 已确认 ${ai.confirmed} · 被拒 ${ai.rejected} · 拒绝执行 ${ai.denied}`;
  $('#dom').innerHTML = Object.entries(m.byDomain).map(([d, v]) => {
    const cov = v.fields ? v.covered / v.fields : 1, conf = v.fields ? v.confirmed / v.fields : 0;
    return `<tr><td>${d}</td><td>${v.fields}</td><td>${(cov * 100).toFixed(1)}%</td><td>${(conf * 100).toFixed(1)}%</td><td><div class="bar"><i style="width:${cov * 100}%"></i></div></td></tr>`;
  }).join('');
})().catch((e) => { document.querySelector('main').innerHTML = `<p>加载失败：${e.message}</p>`; });
