const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let TOKEN = '', DATA = null;
async function login() {
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E003', password: 'aiflee-E003' }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error); TOKEN = d.token;
}
async function get(u) { const r = await fetch(u, { headers: { 'x-platform-token': TOKEN } }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; }
function layout(nodes) {
  // 按出现顺序分层；同层均分
  const cols = Math.min(6, Math.max(2, Math.ceil(Math.sqrt(nodes.length))));
  const W = 1100, H = 460, padX = 90, padY = 60;
  const rows = Math.ceil(nodes.length / cols);
  return nodes.map((n, i) => ({
    ...n,
    x: padX + (i % cols) * ((W - padX * 2) / Math.max(1, cols - 1 || 1)),
    y: padY + Math.floor(i / cols) * ((H - padY * 2) / Math.max(1, rows - 1 || 1))
  }));
}
function render(d) {
  const nodes = layout(d.nodes.slice(0, 18));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const svg = $('#p-canvas');
  const maxC = Math.max(1, ...nodes.map((n) => n.count));
  svg.innerHTML = '';
  for (const e of d.edges) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', a.x); line.setAttribute('y1', a.y);
    line.setAttribute('x2', b.x); line.setAttribute('y2', b.y);
    line.setAttribute('class', 'edge');
    line.setAttribute('stroke-width', Math.min(4, 1 + Math.log2(1 + e.count)));
    svg.appendChild(line);
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('x', (a.x + b.x) / 2); t.setAttribute('y', (a.y + b.y) / 2 - 3);
    t.setAttribute('class', 'elabel'); t.textContent = e.count;
    svg.appendChild(t);
  }
  for (const n of nodes) {
    const r = 10 + 14 * (n.count / maxC);
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('class', 'node' + (n.count >= maxC * 0.5 ? ' hot' : ''));
    g.setAttribute('transform', `translate(${n.x},${n.y})`);
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('r', r);
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('text-anchor', 'middle'); t.setAttribute('dy', r + 12);
    t.textContent = n.id.length > 22 ? n.id.slice(0, 21) + '…' : n.id;
    g.appendChild(c); g.appendChild(t);
    g.addEventListener('click', () => {
      document.querySelectorAll('.node').forEach((x) => x.classList.remove('hot'));
      g.classList.add('hot');
      $('#p-detail').innerHTML = `<b>${esc(n.id)}</b> · 发生 <b>${n.count}</b> 次<br>出边：${d.edges.filter((e) => e.from === n.id).map((e) => esc(e.to) + '(' + e.count + ')').join('、') || '—'}<br>入边：${d.edges.filter((e) => e.to === n.id).map((e) => esc(e.from) + '(' + e.count + ')').join('、') || '—'}`;
    });
    svg.appendChild(g);
  }
}
async function main() {
  await login();
  DATA = await get('/api/platform/process');
  const s = DATA.summary;
  $('#p-kpi').innerHTML = [['案例', s.cases], ['事件', s.events], ['活动', s.activities], ['连边', s.edges], ['变体', s.variants], ['平均步数', s.avgCaseLength]]
    .map(([k, v]) => `<div><b>${v ?? '—'}</b><span>${k}</span></div>`).join('');
  render(DATA);
  const top = DATA.topVariants || [];
  $('#p-detail').innerHTML = '<b>Top 变体</b><br>' + (top.map((v) => `${esc(v.seq)} × ${v.count}`).join('<br>') || '—');
}
main().catch((e) => { $('#p-detail').textContent = '失败：' + e.message; });
