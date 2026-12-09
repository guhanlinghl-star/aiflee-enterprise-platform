// operations —— 运营闭环页：跑闭环、看试算平衡、ETL 覆盖、审计链。
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => '¥' + Number(v || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
function log(m) { const el = $('#op-log'); el.textContent = m; }
let TOKEN = '';
async function login(userId, password) {
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId, password }) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || '登录失败');
  TOKEN = d.token;
  const el = document.querySelector('#login-state');
  if (el) el.textContent = `${d.user.name}（${d.user.id}·${d.user.role}）已登录`;
  return TOKEN;
}
async function ensureToken() {
  if (TOKEN) return TOKEN;
  return login(document.querySelector('#mod-user')?.value || 'E002', document.querySelector('#mod-pass')?.value || 'aiflee-E002');
}
const H = async () => ({ 'content-type': 'application/json', 'x-platform-token': await ensureToken() });
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: await H(), body: JSON.stringify(body || {}) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
  return d;
}
async function loadAll() {
  const headers = await H();
  const get = (u) => fetch(u, { headers }).then((r) => r.json());
  const [st, tb, au, md, onto] = await Promise.all([
    get('/api/platform/status'), get('/api/platform/trial-balance'), get('/api/platform/audit'),
    get('/api/platform/modules'), get('/api/platform/ontology')
  ]);
  if (onto && onto.result) {
    const v = onto.validation || {}, r = onto.result;
    $('#ont-sum').innerHTML = `对象 <b>${v.objects}</b> · 关系 <b>${v.relations}</b> · 不变量 <b>${v.axioms}</b> · 结构 <span class="${v.ok ? 'ok' : 'bad'}">${v.ok ? '自洽' : '有问题'}</span> · 实跑 <b>${r.passed}/${r.total}</b>`;
    $('#ont-body').innerHTML = (r.items || []).map((i) => `<tr><td>${esc(i.id)}</td><td>${esc(i.name)}</td><td>${i.expect}</td><td>${i.got ?? '—'}</td><td class="${i.ok ? 'ok' : 'bad'}">${i.ok ? '通过' : '违规'}</td></tr>`).join('');
  }
  const ROW = [
    ['财务', '报销/预算/关账', `报销 ${md.finance.expenses} · 预算 ${md.finance.budgets}（已用 ${Math.round(md.finance.budgetUsed)}）· 已关账 ${md.finance.periods}`],
    ['供应链', '库存台账/出入库', `物料 ${md.supply.stockItems} · 流水 ${md.supply.txn} · 在库 ${md.supply.stockQty}`],
    ['资产', '台账/领用/折旧', `资产 ${md.asset.total} · 已领用 ${md.asset.assigned} · 折旧记录 ${md.asset.depreciations} · 净值 ${Math.round(md.asset.bookValue)}`],
    ['项目', '工时/里程碑', `工时单 ${md.project.timesheets}（${md.project.hours} 小时）· 里程碑 ${md.project.milestones}`],
    ['产品', '发布', `发布 ${md.product.releases}`],
    ['战略', 'OKR check-in', `check-in ${md.strategy.checkins}`],
    ['人力资源', '绩效/假期/薪酬', `目标 ${md.hr.goals} · 评审 ${md.hr.reviews} · 假期额度 ${md.hr.leaveBalances} · 薪酬批次 ${md.hr.payrollRuns}（${md.hr.payrollItems} 人）`],
    ['知识', '文档/分块', `文档 ${md.knowledge.documents} · 分块 ${md.knowledge.chunks}`]
  ];
  $('#mod-body').innerHTML = ROW.map(([a, b, c]) => `<tr><td><b>${a}</b></td><td>${b}</td><td>${c}</td></tr>`).join('');
  if (st.error) throw new Error(st.error);
  const o = st.objects || {}, f = st.finance || {};
  $('#op-stats').innerHTML = [
    ['员工', o.employees], ['采购申请', o.purchase_requests], ['销售订单', o.sales_orders],
    ['凭证', f.vouchers], ['分录', f.lines], ['动作', st.actions]
  ].map(([k, v]) => `<div><b>${v ?? '—'}</b><span>${k}</span></div>`).join('');
  $('#tb-body').innerHTML = (tb.accounts || []).map((a) => `<tr><td>${esc(a.code)}</td><td>${esc(a.name)}</td><td>${money(a.debit)}</td><td>${money(a.credit)}</td><td><b>${money(a.balance)}</b></td></tr>`).join('');
  $('#tb-sum').innerHTML = `借方合计 <b>${money(tb.totalDebit)}</b> · 贷方合计 <b>${money(tb.totalCredit)}</b> · <span class="${tb.balanced ? 'ok' : 'bad'}">${tb.balanced ? '平衡' : '不平'}</span>`;
  const cov = st.etl || {};
  const items = (cov.items || []);
  $('#etl-body').innerHTML = items.map((x) => `<tr><td>${esc(x.dataset)}</td><td class="${x.status === 'ok' ? 'ok' : 'bad'}">${esc(x.status)}</td><td>${x.rows_in}</td><td>${x.rows_out}</td><td>${x.rows_in - x.rows_out}</td></tr>`).join('') || '<tr><td colspan="5">未跑</td></tr>';
  const chain = au.chain || {};
  $('#audit-sum').innerHTML = `共 <b>${chain.entries}</b> 条 · <span class="${chain.ok ? 'ok' : 'bad'}">${chain.ok ? '链完整' : '链被篡改'}</span>` + (au.anchor ? ` · 锚点 <span class="${au.anchor.ok ? 'ok' : 'bad'}">${au.anchor.ok ? '匹配' : '不匹配'}</span>` : ' · 未锚定');
  $('#audit-body').innerHTML = (au.entries || []).slice(0, 12).map((e) => `<tr><td>${esc((e.at || '').replace('T', ' ').slice(0, 19))}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td><td>${esc(e.object_type)}</td></tr>`).join('');
}
document.querySelectorAll('button[data-loop]').forEach((b) => {
  b.addEventListener('click', async () => {
    b.disabled = true; log('运行中…');
    try {
      const out = await post('/api/platform/loops', { loop: b.dataset.loop });
      const steps = out.steps || [];
      log(`${b.textContent}\n` + steps.map((s, i) => `${i + 1}. ${s.action || ''} · ${s.state || ''} · 审计 ${String(s.audit_hash || '').slice(0, 12)}…`).join('\n'));
      await loadAll();
    } catch (e) { log('失败：' + e.message); }
    finally { b.disabled = false; }
  });
});
$('#run-all').addEventListener('click', async () => {
  const btn = $('#run-all'); btn.disabled = true; $('#all-state').textContent = '运行中…';
  try {
    const out = await post('/api/platform/modules/run', {});
    const bad = Object.entries(out.modules).filter(([, v]) => !v.ok);
    $('#all-state').textContent = bad.length ? `失败 ${bad.length}：${bad.map(([k, v]) => k + '(' + v.error + ')').join('; ')}` : `${Object.keys(out.modules).length} 个模块全部通过`;
    await loadAll();
  } catch (e) { $('#all-state').textContent = '失败：' + e.message; }
  finally { btn.disabled = false; }
});
$('#run-etl').addEventListener('click', async () => {
  log('ETL 运行中…');
  try {
    const out = await post('/api/platform/etl', {});
    log(`ETL 完成：${out.results.filter((r) => r.status === 'ok').length}/${out.results.length} 通过`);
    await loadAll();
  } catch (e) { log('ETL 失败：' + e.message); }
});
document.querySelector('#mod-login')?.addEventListener('click', async () => {
  try { await login(document.querySelector('#mod-user').value.trim(), document.querySelector('#mod-pass').value); await loadAll(); }
  catch (e) { document.querySelector('#login-state').textContent = '失败：' + e.message; }
});
ensureToken().then(() => loadAll()).catch((e) => {
  const el = document.querySelector('#login-state'); if (el) el.textContent = '未登录：' + e.message;
  log('加载失败：' + e.message);
});
