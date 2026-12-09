import { $, esc, get, post, ensure, loginCard, toast } from '/m/app.js';
const LIMIT = 50000;
async function refresh() {
  const d = await get('/api/platform/mobile/purchase-pending');
  const items = d.items || [];
  $('#list').innerHTML = items.map((p) => {
    const big = Number(p.amount) > LIMIT;
    return `<div class="card">
      <div class="row"><div><b>${esc(p.request_no || p.request_id)}</b>
        <div class="sub">${esc(p.item)}</div>
        <div class="sub">金额 ¥${Number(p.amount).toLocaleString('zh-CN')} · 供应商 ${esc(p.supplier_id)}</div>
        <div class="sub">申请人 ${esc(p.requester_id)} · 预算 ${esc(p.budget_code || '—')} · ${esc(p.status)}</div>
      </div><span class="pill ${big ? 'bad' : ''}">${big ? '大额' : ''}</span></div>
      ${big ? `<div class="sub" style="margin-top:8px;color:#b4233c">超过移动端审批阈值 ¥${LIMIT.toLocaleString('zh-CN')}：需勾选二次确认，建议回桌面端处理。</div>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="cf-${esc(p.request_id)}" style="width:auto"> 我已核对完整单据，确认下单</label>` : ''}
      <div class="row" style="margin-top:10px">
        <button class="btn ok" style="margin:0" data-ok="${esc(p.request_id)}">${big ? '二次确认后通过' : '通过并下单'}</button>
        <button class="btn bad" style="margin:0" data-no="${esc(p.request_id)}">驳回</button>
      </div></div>`;
  }).join('') || '<div class="card"><div class="sub">没有待审批的采购申请</div></div>';
  document.querySelectorAll('[data-ok]').forEach((b) => b.onclick = () => decide(b.dataset.ok, 'approve'));
  document.querySelectorAll('[data-no]').forEach((b) => b.onclick = () => decide(b.dataset.no, 'reject'));
}
async function decide(requestId, decision) {
  if (!navigator.onLine) return toast('离线状态只能查看，不能提交');
  try {
    const cf = document.querySelector('#cf-' + requestId);
    if (decision === 'approve' && cf && !cf.checked) return toast('请先勾选二次确认');
    const r = await post('/api/platform/mobile/purchase-decide', { requestId, decision, confirm: cf ? cf.checked : false });
    toast(decision === 'approve' ? `已通过并生成订单：${r.poId || r.requestId}` : '已驳回');
    await refresh();
  } catch (e) { toast('失败：' + e.message); }
}
(async () => {
  try { await ensure(); } catch (e) { if (e.code === 'NEED_LOGIN') { loginCard($('#list'), { onDone: () => location.reload() }); return; } throw e; }
  await refresh();
})();
