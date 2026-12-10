import { $, esc, get, post, ensure, toast } from '/m/app.js';
async function refresh() {
  const d = await get('/api/platform/hr/leave/pending');
  const items = d.items || [];
  $('#list').innerHTML = items.map((l) => `<div class="card">
    <div class="row"><div><b>${esc(l.name || l.employee_id)}</b><div class="sub">${esc(l.leave_type)} ${esc(l.start_date)}→${esc(l.end_date)} · ${l.days} 天</div></div><span class="pill">${esc(l.status)}</span></div>
    ${l.reason ? `<div class="sub" style="margin-top:6px">${esc(l.reason)}</div>` : ''}
    <div class="row" style="margin-top:10px"><button class="btn ok" style="margin:0" data-ok="${esc(l.leave_id)}">通过</button><button class="btn bad" style="margin:0" data-no="${esc(l.leave_id)}">驳回</button></div>
  </div>`).join('') || '<div class="card"><div class="sub">没有待审批</div></div>';
  document.querySelectorAll('[data-ok]').forEach((b) => b.onclick = () => decide(b.dataset.ok, 'approve'));
  document.querySelectorAll('[data-no]').forEach((b) => b.onclick = () => decide(b.dataset.no, 'reject'));
}
async function decide(leaveId, decision) {
  if (!navigator.onLine) return toast('离线状态只能查看，不能提交');
  try { const r = await post('/api/platform/hr/leave/decide', { leaveId, decision }); toast('已处理：' + r.status); await refresh(); }
  catch (e) { toast('失败：' + e.message); }
}
(async () => { try { await ensure(); } catch (e) { if (e.code === 'NEED_LOGIN') { location.href = '/m'; return; } throw e; } await refresh(); })();
