// 移动端公共：平台身份、API、渲染工具
export const $ = (s) => document.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const toast = (m) => { const t = $('#toast'); if (!t) return; t.textContent = m; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => (t.style.display = 'none'), 2600); };
export const session = { token: localStorage.getItem('aiflee.mtoken') || '', user: JSON.parse(localStorage.getItem('aiflee.muser') || 'null') };
export async function login(userId) {
  const pw = 'aiflee-' + userId;
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId, password: pw }) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || '登录失败');
  session.token = d.token; session.user = d.user;
  localStorage.setItem('aiflee.mtoken', d.token); localStorage.setItem('aiflee.muser', JSON.stringify(d.user));
  return d;
}
export async function get(u) {
  const r = await fetch(u, { headers: { 'x-platform-token': session.token } });
  const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d;
}
export async function post(u, b) {
  const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-token': session.token }, body: JSON.stringify(b || {}) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d;
}
export async function ensure() {
  if (session.token && session.user) return session.user;
  throw Object.assign(new Error('未登录'), { code: 'NEED_LOGIN' });
}

export function loginCard(container, { onDone } = {}) {
  container.innerHTML = `
    <div class="card"><div class="sub">登录（演示口令自动为 aiflee-工号）</div>
      <label>员工工号</label><input id="lgUser" value="E004" autocapitalize="characters">
      <button class="btn" id="lgBtn">登录</button></div>`;
  document.querySelector('#lgBtn').onclick = async () => {
    try {
      const d = await login(document.querySelector('#lgUser').value.trim().toUpperCase());
      if (onDone) await onDone(d.user); else location.reload();
    } catch (e) { toast('登录失败：' + e.message); }
  };
}
export function me() { return session.user || {}; }
export function geo() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('设备不支持定位'));
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }), (e) => rej(new Error('定位被拒绝：' + e.message)), { enableHighAccuracy: true, timeout: 8000 });
  });
}
export const deviceId = (() => {
  let d = localStorage.getItem('aiflee.device');
  if (!d) { d = 'dev-' + Math.random().toString(36).slice(2, 10); localStorage.setItem('aiflee.device', d); }
  return d;
})();

// 注册离线壳（PWA）
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/m/sw.js').catch(() => {});
}
