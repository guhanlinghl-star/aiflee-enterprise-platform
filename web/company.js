const $ = (s) => document.querySelector(s);
let T = '';
async function login() { const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E002', password: 'aiflee-E002' }) }); const d = await r.json(); if (!r.ok) throw new Error(d.error); T = d.token; }
const get = async (u) => { const r = await fetch(u, { headers: { 'x-platform-token': T } }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; };
(async () => {
  await login();
  const s = await get('/api/platform/company/summary');
  const k = [
    ['员工', s.employees.toLocaleString()], ['凭证', s.vouchers.toLocaleString()],
    ['五年收入', (s.revenue/1e8).toFixed(1) + ' 亿'], ['应收', (s.ar/1e8).toFixed(1) + ' 亿'],
    ['项目', s.projects], ['数字人会话', s.dhSessions.toLocaleString()],
  ];
  $('#kpis').innerHTML = k.map(([a, b]) => `<div class="k"><b>${b}</b><span>${a}</span></div>`).join('');
  $('#projects').innerHTML = s.topProjects.map((p) => `<tr><td>${p.name}</td><td>${p.direction}</td><td>${(p.budget/1e4).toFixed(0)} 万</td><td><span class="chip ${p.status==='active'?'ok':'warn'}">${p.status}</span></td></tr>`).join('');
  const max = Math.max(...s.byYear.map((y) => y.amount));
  $('#years').innerHTML = s.byYear.map((y) => `<div style="display:grid;grid-template-columns:60px 1fr 70px;gap:8px;align-items:center;font-size:12px;margin:6px 0"><span>${y.year}</span><div class="bar"><i style="width:${(y.amount/max*100).toFixed(0)}%"></i></div><span>${(y.amount/1e8).toFixed(1)} 亿</span></div>`).join('');
  $('#ops').innerHTML = `<div><span class="chip ok">工单 ${s.tickets.closed} 关闭</span><span class="chip warn">${s.tickets.open} 未闭</span><span class="chip bad">故障 ${s.incidents}</span><span class="chip">发布 ${s.deploys}</span></div>
    <div style="margin-top:10px;font-size:12px;color:#6b7280">工单关闭率 ${(s.tickets.closed/(s.tickets.closed+s.tickets.open)*100).toFixed(1)}%</div>`;
  $('#dh').innerHTML = `<div><span class="chip ok">${s.dhSessions} 场对齐</span><span class="chip">${s.dhAligned} 已对齐</span><span class="chip warn">${s.dhBlocked} 阻塞</span></div>
    <div style="margin-top:10px;font-size:12px;color:#6b7280">员工对话 ${s.chats.toLocaleString()} 条 · 日报 ${s.dailyReports.toLocaleString()} 份（AI 生成 ${s.aiReports.toLocaleString()}）</div>`;
})().catch((e) => { document.querySelector('main').innerHTML = `<p>加载失败：${e.message}</p>`; });
