const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const m = (v) => v == null ? '—' : '¥' + Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let TOKEN = '';
async function login() {
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E002', password: 'aiflee-E002' }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error || '登录失败'); TOKEN = d.token;
}
async function get(u) { const r = await fetch(u, { headers: { 'x-platform-token': TOKEN } }); const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; }
async function main() {
  await login();
  const [st, en] = await Promise.all([get('/api/platform/statements'), get('/api/platform/engines')]);
  const tb = st.trialBalance, bs = st.balanceSheet, pl = st.incomeStatement.cumulative, cf = st.cashFlow;
  $('#s-kpi').innerHTML = [
    ['资产', m(bs.assets)], ['负债', m(bs.liabilities)], ['权益', m(bs.equity)],
    ['营业收入', m(pl.revenue)], ['净利', m(pl.netProfit)], ['经营现金流', m(cf.operatingCashFlow)]
  ].map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('');
  $('#s-tb').innerHTML = `借方 <b>${m(tb.debit)}</b> · 贷方 <b>${m(tb.credit)}</b> · <span class="${tb.balanced ? 'ok' : 'bad'}">${tb.balanced ? '平衡' : '不平'}</span>`;
  $('#s-tb-body').innerHTML = '';
  const bsRows = [...(bs.detail.asset || []), ...(bs.detail.liability || []), ...(bs.detail.equity || [])];
  $('#s-bs-body').innerHTML = bsRows.filter((x) => Math.abs(x[2]) > 0.005).map(([c, n, v]) => `<tr><td>${esc(c)}</td><td>${esc(n)}</td><td class="n">${m(v)}</td></tr>`).join('');
  $('#s-bs-sum').innerHTML = `资产 ${m(bs.assets)} = 负债 ${m(bs.liabilities)} + 权益 ${m(bs.equity)} · <span class="${bs.balanced ? 'ok' : 'bad'}">${bs.balanced ? '恒等式成立' : '不平'}</span>`;
  const P = [['营业收入', pl.revenue], ['营业成本', -pl.cost], ['毛利', pl.grossProfit], ['税金及附加', -pl.taxSurcharge], ['期间费用', -pl.opex], ['资产减值', -pl.impairment], ['营业利润', pl.operatingProfit], ['营业外净额', pl.nonOperating], ['利润总额', pl.totalProfit], ['所得税', -pl.incomeTax], ['净利润', pl.netProfit]];
  $('#s-pl-body').innerHTML = P.map(([k, v], i) => `<tr style="${k.includes('利润') || k === '毛利' ? 'font-weight:600' : ''}"><td>${esc(k)}</td><td class="n">${m(v)}</td></tr>`).join('');
  const C = [['净利润', cf.netProfit], ['加：折旧', cf.depreciation], ['应收变动', -cf.arChange], ['应付变动', cf.apChange], ['存货变动', -cf.inventoryChange], ['经营活动现金流', cf.operatingCashFlow]];
  $('#s-cf-body').innerHTML = C.map(([k, v]) => `<tr style="${k.includes('现金流') ? 'font-weight:600' : ''}"><td>${esc(k)}</td><td class="n">${m(v)}</td></tr>`).join('');
  const ag = st.aging; const B = [['current', '未到期'], ['d1_30', '1–30 天'], ['d31_60', '31–60 天'], ['d61_90', '61–90 天'], ['over_90', '90 天以上']];
  $('#s-ag').innerHTML = `应收合计 <b>${m(ag.arTotal)}</b> · 应付合计 <b>${m(ag.apTotal)}</b><br>` + B.map(([k, n]) => `${n}：${m(ag.receivable[k] || 0)}`).join(' · ');
  $('#s-eng').innerHTML = `三引擎结论一致：<span class="${en.ok ? 'ok' : 'bad'}">${en.ok ? '是' : '否'}</span>`;
  $('#s-eng-body').innerHTML = en.engines.map((e) => `<tr><td><b>${esc(e.name)}</b></td><td>${esc(e.role)}</td><td>${esc(e.version)}</td><td class="n">${m(e.debit)}</td><td class="${e.ok ? 'ok' : 'bad'}">${e.ok ? '一致' : '不一致'}</td></tr>`).join('');
}
main().catch((e) => { document.body.insertAdjacentHTML('afterbegin', `<pre style="color:#b4234a">${esc(e.message)}</pre>`); });
