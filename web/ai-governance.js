const $ = (s) => document.querySelector(s);
let T = '';
async function login() { const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E002', password: 'aiflee-E002' }) }); const d = await r.json(); if (!r.ok) throw new Error(d.error); T = d.token; }
const get = async (u) => { const r = await fetch(u, { headers: { 'x-platform-token': T } }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; };
const post = async (u, b) => { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-token': T }, body: JSON.stringify(b || {}) }); const d = await r.json(); if (!r.ok) throw Object.assign(new Error(d.error || r.status), { payload: d }); return d; };
(async () => {
  await login();
  const [pol, q] = await Promise.all([get('/api/platform/ai/policy'), get('/api/platform/ai/quota')]);
  $('#policy').innerHTML = `<div><span class="chip ok">允许 ${pol.allow_classes.join('/')}</span><span class="chip warn">脱敏 ${pol.redact_classes.join('/')}</span><span class="chip ${pol.external_models_allowed ? 'bad' : 'ok'}">外部模型 ${pol.external_models_allowed ? '已开' : '关闭'}</span></div>
    <div style="font-size:12px;color:#6b7280;margin-top:8px">Prompt 上限 ${pol.max_prompt_chars.toLocaleString()} 字符</div>`;
  $('#quota').innerHTML = `<div style="font-size:12px">本月请求 <b>${q.usage.requests}</b> / ${q.plan.monthly_requests}；Token <b>${(q.usage.tokens_in + q.usage.tokens_out).toLocaleString()}</b> / ${q.plan.monthly_tokens.toLocaleString()}；成本 <b>${q.usage.cost_cents}</b> 分 / ${q.plan.monthly_cost_cents}</div>`;
  let a;
  try { a = await get('/api/platform/ai/analytics'); } catch (e) { a = null; }
  const s = a?.summary || {};
  $('#kpis').innerHTML = [['调用', s.calls ?? 0], ['拒绝', s.denied ?? 0], ['脱敏', s.redactedCalls ?? 0], ['Tickets', s.tokensOut ?? 0], ['成本(分)', s.costCents ?? 0]].map(([a2, b]) => `<div class="k"><b>${b}</b><span>${a2}</span></div>`).join('');
  $('#class').innerHTML = Object.entries(s.byClass || {}).map(([k, v]) => `<div style="font-size:12px;margin:4px 0"><span class="chip">${k}</span>${v}</div>`).join('') || '<span style="font-size:12px;color:#6b7280">暂无调用</span>';
  $('#sens').innerHTML = (a?.sensitive || []).map((x) => `<div style="font-size:12px;margin:4px 0"><span class="chip warn">${x.kind}</span>${x.c} 次 · ${x.users} 人</div>`).join('') || '<span style="font-size:12px;color:#6b7280">无敏感上传尝试</span>';
  $('#go').onclick = async () => {
    try { const r = await post('/api/platform/ai/gateway', { prompt: $('#prompt').value, purpose: 'ask', external: false }); $('#out').textContent = JSON.stringify({ callId: r.callId, class: r.dataClass, redactions: r.redactions, answer: String(r.text).slice(0, 160) }, null, 1); }
    catch (e) { $('#out').textContent = '拒绝：' + e.message + '\n' + JSON.stringify(e.payload || {}); }
  };
})().catch((e) => { document.querySelector('main').innerHTML = `<p>加载失败：${e.message}</p>`; });
