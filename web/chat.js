const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bold = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
let TOKEN = '', ME = '', CUR = '';
const H = () => ({ 'content-type': 'application/json', 'x-platform-token': TOKEN });
async function login() {
  if (TOKEN) return;
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E005', password: 'aiflee-E005' }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error);
  TOKEN = d.token; ME = d.user.id; $('#who').textContent = `${d.user.name}·${d.user.role}`;
}
async function get(u) { const r = await fetch(u, { headers: H() }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; }
async function post(u, b) { const r = await fetch(u, { method: 'POST', headers: H(), body: JSON.stringify(b || {}) }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; }
async function loadChannels() {
  const d = await get('/api/platform/chat/channels');
  $('#channels').innerHTML = (d.channels || []).map((c) => `<div class="chan ${c.channel_id === CUR ? 'on' : ''}" data-id="${esc(c.channel_id)}" data-name="${esc(c.name)}">${esc(c.name)}<span>${c.members}</span></div>`).join('') || '<div class="sub">还没有频道</div>';
  document.querySelectorAll('.chan').forEach((el) => el.addEventListener('click', () => openChannel(el.dataset.id, el.dataset.name)));
}
async function openChannel(id, name) {
  CUR = id; $('#cname').textContent = name; $('#cdesc').textContent = '';
  await loadChannels();
  await loadMessages();
}
async function loadMessages() {
  if (!CUR) return;
  const d = await get('/api/platform/chat/' + encodeURIComponent(CUR) + '/messages');
  const box = $('#msgs'); box.innerHTML = '';
  for (const m of d.messages) {
    const cls = m.is_ai ? 'ai' : (m.author_id === ME ? 'mine' : 'other');
    const el = document.createElement('div');
    el.className = 'm ' + cls;
    el.innerHTML = bold(m.body);
    box.appendChild(el);
    const meta = document.createElement('div'); meta.className = 'meta2';
    meta.textContent = `${m.author_id} · ${String(m.at).replace('T', ' ').slice(0, 19)}` + (m.is_ai ? ' · AI' : '');
    box.appendChild(meta);
  }
  box.scrollTop = box.scrollHeight;
  $('#cstat').textContent = `${d.messages.length} 条`;
}
$('#send').addEventListener('click', async () => {
  const v = $('#msg').value.trim(); if (!v || !CUR) return;
  $('#msg').value = '';
  try { await post('/api/platform/chat/' + encodeURIComponent(CUR) + '/messages', { body: v }); await loadMessages(); }
  catch (e) { alert('发送失败：' + e.message); }
});
$('#msg').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#send').click(); });
$('#newBtn').addEventListener('click', async () => {
  const name = $('#newName').value.trim(); if (!name) return;
  try { const c = await post('/api/platform/chat/channels', { name, members: ['E002', 'E003'] }); $('#newName').value = ''; CUR = c.channelId; await loadChannels(); await openChannel(c.channelId, name); }
  catch (e) { alert('创建失败：' + e.message); }
});
(async () => { try { await login(); await loadChannels(); } catch (e) { $('#msgs').innerHTML = `<div class="sub">${esc(e.message)}</div>`; } })();
