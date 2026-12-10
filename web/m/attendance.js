import { $, esc, get, post, ensure, geo, deviceId, toast } from '/m/app.js';
async function refresh() {
  const t = await get('/api/platform/hr/attendance/today');
  $('#state').innerHTML = t.complete ? '<span class="pill ok">今日已完整打卡</span>' : '<span class="pill bad">尚未完整</span>';
  $('#punches').innerHTML = (t.punches || []).map((p) => `<div class="item"><div><b>${p.kind === 'in' ? '上班' : '下班'}</b><div class="sub">${esc(p.method)} · ${esc(String(p.at).replace('T', ' ').slice(0, 16))}</div></div><span class="pill ${p.status === 'ok' ? 'ok' : 'bad'}">${esc(p.status)}${p.distance_m != null ? ' · ' + p.distance_m + 'm' : ''}</span></div>`).join('') || '<div class="sub">今天还没有记录</div>';
  $('#auto').textContent = t.autoEnabled ? '自动打卡：已开启' : '自动打卡：未开启（需显式同意）';
}
async function punch(kind) {
  if (!navigator.onLine) return toast('离线状态只能查看，不能打卡');
  try {
    let pos = null;
    try { pos = await geo(); } catch (e) { toast(e.message); }
    const d = await post('/api/platform/hr/attendance/punch', { kind, method: pos ? 'mobile' : 'manual', lat: pos?.lat, lng: pos?.lng, deviceId });
    toast(d.status === 'ok' ? '打卡成功' : `已记录（${d.status}）：${d.distance_m ?? '无定位'}m`);
    await refresh();
  } catch (e) { toast('失败：' + e.message); }
}
$('#in').onclick = () => punch('in');
$('#out').onclick = () => punch('out');
$('#autoBtn').onclick = async () => {
  try { const t = await get('/api/platform/hr/attendance/today'); await post('/api/platform/hr/attendance/auto-consent', { enabled: !t.autoEnabled }); toast(t.autoEnabled ? '已关闭自动打卡' : '已开启自动打卡（仅围栏内生效）'); await refresh(); }
  catch (e) { toast('失败：' + e.message); }
};
(async () => { try { await ensure(); } catch (e) { if (e.code === 'NEED_LOGIN') { location.href = '/m'; return; } throw e; } await refresh(); })();
