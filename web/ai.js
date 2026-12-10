const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bold = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
let TOKEN = '';
async function login() {
  if (TOKEN) return;
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E003', password: 'aiflee-E003' }) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || '登录失败');
  TOKEN = d.token;
  $('#meta').textContent = `已登录 ${d.user.name}（${d.user.id}·${d.user.role}）`;
}
function add(role, text, kind) {
  const chat = $('#chat');
  const el = document.createElement('div');
  el.className = 'msg ' + role;
  el.innerHTML = role === 'bot' ? bold(text) : esc(text);
  chat.appendChild(el);
  if (kind) { const k = document.createElement('div'); k.className = 'kind'; k.textContent = '依据：' + kind; chat.appendChild(k); }
  chat.scrollTop = chat.scrollHeight;
}
async function ask(q) {
  if (!q.trim()) return;
  add('me', q);
  try {
    await login();
    const r = await fetch('/api/platform/ai', { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-token': TOKEN }, body: JSON.stringify({ q }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || r.status);
    add('bot', d.answer, d.kind);
  } catch (e) { add('bot', '出错：' + e.message); }
}
$('#send').addEventListener('click', () => { const v = $('#q').value; $('#q').value = ''; ask(v); });
$('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = $('#q').value; $('#q').value = ''; ask(v); } });
const CHIPS = ['试算平不平', '本月净利多少', '有多少模块', '流程合规度', '对账差多少', '审计链完整吗', '有多少张凭证', '账龄情况'];
$('#chips').innerHTML = CHIPS.map((c) => `<button class="chip">${esc(c)}</button>`).join('');
document.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => ask(b.textContent)));
add('bot', '我是平台取数助手。问账务、模块、流程、对账、审计、接入，都从真实接口取数；没有口径就说没有。', 'intent-router');
