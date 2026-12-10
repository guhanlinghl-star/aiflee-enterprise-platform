import { $, esc, ensure, loginCard } from '/m/app.js';
(async () => {
  let u;
  try { u = await ensure(); }
  catch (e) { if (e.code === 'NEED_LOGIN') { loginCard($('#app'), { onDone: () => location.reload() }); return; } throw e; }
  $('#app').innerHTML = `
    <div class="card"><div class="sub">当前账号</div><div class="big">${esc(u.name || (u.id || u.employee_id))}</div>
      <div class="sub">${esc((u.id || u.employee_id))} · ${esc(u.role)} · 设备 ${esc(localStorage.getItem('aiflee.device') || '')}</div>
      <button class="btn ghost" onclick="(async()=>{try{const ks=await caches.keys();await Promise.all(ks.map(k=>caches.delete(k)))}catch{};localStorage.clear();location.href='/m'})()">切换账号</button></div>
    <div class="card"><div class="sub">能力入口</div>
      <button class="btn ghost" onclick="location.href='/m/attendance'">考勤与自动打卡</button>
      <button class="btn ghost" onclick="location.href='/m/leave'">请假与余额</button>
      <button class="btn ghost" onclick="location.href='/m/approve'">审批</button>
      <button class="btn ghost" onclick="location.href='/cockpit'">桌面端驾驶舱</button></div>`;
})();
