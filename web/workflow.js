// workflow —— 流程与审批前端：流程定义动态渲染表单、发起、切换身份审批、历史。
const $ = (s) => document.querySelector(s);
const state = { data: null, actor: 'E004', wf: null };
const toast = (m, bad) => { const t = $('#toast'); t.textContent = m; t.style.background = bad ? '#7f1d1d' : '#0b1424'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2400); };
const fmt = (s) => s ? s.replace('T', ' ').slice(0, 19) : '';
const statusText = (s) => ({ pending: '待审批', completed: '已完成', rejected: '已驳回', draft: '草稿' }[s] || s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nodeMap = (def) => Object.fromEntries((def?.nodes || []).map((n) => [n.id, n]));
const defOf = (key) => (state.data?.definitions || []).find((d) => d.workflowKey === key);
const defs = () => state.data?.definitions || [];

function renderStats() {
  const list = state.data?.instances || [];
  $('#wf-defs').textContent = String(defs().length);
  $('#wf-pending').textContent = String(list.filter((i) => i.status === 'pending').length);
  $('#wf-done').textContent = String(list.filter((i) => i.status === 'completed').length);
}
function renderWorkflowSelect() {
  const sel = $('#workflow-select');
  if (!sel) return;
  sel.innerHTML = defs().map((d) => `<option value="${esc(d.workflowKey)}">${esc(d.title || d.workflowKey)}</option>`).join('');
  state.wf = defs()[0]?.workflowKey || null;
  sel.value = state.wf || '';
}
function renderForm() {
  const def = defOf(state.wf);
  const box = $('#form-fields');
  if (!def) { box.innerHTML = '<div class="empty">没有可用流程</div>'; return; }
  box.innerHTML = (def.form?.fields || []).map((f) => {
    const id = 'field-' + f.name;
    if (f.type === 'select') {
      return `<div class="field"><label>${esc(f.label)}${f.required ? ' *' : ''}</label><select id="${id}">${(f.options || []).map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('')}</select></div>`;
    }
    const type = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text';
    return `<div class="field"><label>${esc(f.label)}${f.required ? ' *' : ''}</label><input id="${id}" type="${type}" ${f.required ? 'required' : ''} ${f.type === 'number' ? 'step="0.01"' : ''}></div>`;
  }).join('');
}
function renderFlow(inst) {
  const def = defOf(inst ? inst.workflowKey : state.wf);
  $('#flow-preview').innerHTML = (def?.nodes || []).map((n) => `<span class="${inst && n.id === inst.current ? 'on' : ''}">${esc(n.name || n.id)}</span>`).join('');
}
function renderInstances() {
  const list = state.data?.instances || [];
  const box = $('#instances');
  if (!list.length) { box.innerHTML = '<div class="empty">还没有流程实例</div>'; return; }
  box.innerHTML = list.map((i) => {
    const def = defOf(i.workflowKey);
    const nm = nodeMap(def || {});
    const cur = nm[i.current]?.name || i.current;
    const can = i.status === 'pending' && i.assignee === state.actor;
    const hist = (i.history || []).slice(-4).map((h) => `<div>${fmt(h.at)} · ${esc(h.actor)} · ${esc(h.action)}${h.comment ? ' · ' + esc(h.comment) : ''}</div>`).join('');
    const fields = Object.entries(i.variables || {}).filter(([k]) => !['decision', 'employee_id'].includes(k)).slice(0, 4).map(([k, v]) => `${esc(k)}=${esc(v)}`).join(' · ');
    return `<div class="inst">
      <div class="inst-head"><h3>${esc(i.id)} · ${esc(def?.title || i.workflowKey)}</h3><span class="badge ${esc(i.status)}">${statusText(i.status)}</span></div>
      <div class="meta">当前：${esc(cur)} · 审批人：${esc(i.assignee || '—')} · 发起人：${esc(i.actor)}</div>
      <div class="meta">${fields || '—'}</div>
      <div class="flow">${(def?.nodes || []).map((n) => `<span class="${n.id === i.current ? 'on' : ''}">${esc(n.name || n.id)}</span>`).join('')}</div>
      <div class="hist">${hist || '<div>暂无历史</div>'}</div>
      ${can ? `<div style="margin-top:10px;display:flex;gap:8px"><button class="btn ok" data-act="approve" data-id="${esc(i.id)}">批准</button><button class="btn bad" data-act="reject" data-id="${esc(i.id)}">驳回</button></div>` : ''}
    </div>`;
  }).join('');
}
function render() { renderStats(); renderFlow(); renderInstances(); }
async function load() {
  try {
    const r = await fetch('/api/workflows', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    state.data = await r.json();
    renderWorkflowSelect(); renderForm(); render();
  } catch (e) { $('#instances').innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`; }
}
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
  return d;
}
$('#actor').addEventListener('change', (e) => { state.actor = e.target.value; renderInstances(); });
$('#refresh').addEventListener('click', load);
$('#workflow-select').addEventListener('change', (e) => { state.wf = e.target.value; renderForm(); renderFlow(); });
$('#start-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const def = defOf(state.wf);
  if (!def) return;
  const btn = $('#start-btn'); btn.disabled = true;
  try {
    const form = {};
    for (const f of def.form?.fields || []) {
      const el = document.getElementById('field-' + f.name);
      form[f.name] = f.type === 'number' ? Number(el.value) : el.value;
    }
    await post('/api/workflows/start', { workflowKey: state.wf, actor: state.actor, form });
    toast('已发起'); await load();
  } catch (err) { toast('发起失败：' + err.message, true); }
  finally { btn.disabled = false; }
});
$('#instances').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  b.disabled = true;
  try {
    await post('/api/workflows/decision', { id: b.dataset.id, actor: state.actor, decision: b.dataset.act, comment: '' });
    toast(b.dataset.act === 'approve' ? '已批准' : '已驳回'); await load();
  } catch (err) { toast('审批失败：' + err.message, true); b.disabled = false; }
});
load();
