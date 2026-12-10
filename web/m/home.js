import { $, esc, get, ensure, me, toast, loginCard } from '/m/app.js';
(async () => {
  try {
    const u = await ensure();
    $('#hi').textContent = `你好，${u.name || (u.id || u.employee_id)}`;
    $('#who').textContent = `${(u.id || u.employee_id)} · ${u.role}`;
    const [tasks, att, lv] = await Promise.all([
      get('/api/platform/mobile/tasks').catch(() => ({ items: [] })),
      get('/api/platform/hr/attendance/today').catch(() => ({})),
      get('/api/platform/hr/leave/pending').catch(() => ({ items: [] })),
    ]);
    const rows = (tasks.items || []);
    $('#app').innerHTML = `
      <div class="card"><div class="row"><div><div class="sub">今日打卡</div><div class="big">${att.complete ? '已完成' : (att.punches?.length ? '缺一次' : '未打卡')}</div></div>
      <span class="pill ${att.complete ? 'ok' : 'bad'}">${att.punches?.length || 0} 次</span></div>
      <button class="btn" onclick="location.href='/m/attendance'">去打卡</button></div>
      <div class="card"><div class="sub">待办（${rows.length}）</div>
        ${rows.length ? rows.slice(0, 6).map((t) => `<div class="item"><div><b>${esc(t.title)}</b><div class="sub">${esc(t.kind)} · ${esc(t.at || '')}</div></div><span class="pill">${esc(t.status || '')}</span></div>`).join('') : '<div class="sub" style="margin-top:8px">没有待办</div>'}
      </div>
      <div class="card"><div class="row"><div><div class="sub">待我审批</div><div class="big">${(lv.items || []).length}</div></div><button class="btn ghost" style="width:auto;padding:10px 14px" onclick="location.href='/m/approve'">去审批</button></div></div>
      <div class="card"><div class="sub">快捷</div><button class="btn ghost" onclick="location.href='/m/leave'">请假</button><button class="btn ghost" onclick="location.href='/m/me'">我的</button></div>`;
  } catch (e) {
    if (e.code === 'NEED_LOGIN') { loginCard($('#app'), { onDone: () => location.reload() }); return; }
    $('#app').innerHTML = `<div class="card">${esc(e.message)}</div>`;
  }
})();
