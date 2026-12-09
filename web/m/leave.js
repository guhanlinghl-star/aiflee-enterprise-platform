import { $, esc, get, post, ensure, toast } from '/m/app.js';
async function refresh() {
  const [b, mine] = await Promise.all([get('/api/platform/hr/leave/balance'), get('/api/platform/hr/leave/mine')]);
  $('#bal').textContent = `${b.remaining} / ${b.entitled} 天`;
  $('#mine').innerHTML = (mine.items || []).map((l) => `<div class="item"><div><b>${esc(l.leave_type)} ${esc(l.start_date)}→${esc(l.end_date)}</b><div class="sub">${l.days} 天 · ${l.need_hrbp ? '需 HRBP' : '经理即可'}</div></div><span class="pill ${l.status === 'approved' ? 'ok' : l.status === 'rejected' ? 'bad' : ''}">${esc(l.status)}</span></div>`).join('') || '<div class="sub">没有记录</div>';
}
$('#submit').onclick = async () => {
  if (!navigator.onLine) return toast('离线状态只能查看，不能提交');
  try {
    const r = await post('/api/platform/hr/leave', { leaveType: $('#type').value, startDate: $('#start').value, endDate: $('#end').value, reason: $('#reason').value });
    toast(`已提交：${r.days} 天，路线 ${r.route.join('→')}`);
    await refresh();
  } catch (e) { toast('失败：' + e.message); }
};
(async () => { try { await ensure(); } catch (e) { if (e.code === 'NEED_LOGIN') { location.href = '/m'; return; } throw e; } const today = new Date().toISOString().slice(0, 10); $('#start').value = today; $('#end').value = today; await refresh(); })();
