// module —— 通用板块页：按 ?m= 从模块注册表读取指标与示例明细。
const $ = (s) => document.querySelector(s);
const fmt = (v, unit) => {
  if (v == null || v === '') return '—';
  if (typeof v === 'number') {
    if (unit === '元' || unit === '¥') return '¥' + v.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
    return v.toLocaleString('zh-CN');
  }
  return String(v);
};
const statusLabel = (s) => s === 'live' ? '运行中' : s === 'beta' ? '可用' : '设计中';
const statusClass = (s) => s === 'live' ? 'live' : s === 'beta' ? 'beta' : 'design';

function tableHTML(t) {
  const cols = t.columns || [];
  const rows = t.rows || [];
  return `<div class="panel"><h2>${t.title}</h2><div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${fmt(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
}
async function boot() {
  const id = new URLSearchParams(location.search).get('m') || 'finance';
  try {
    const res = await fetch('/api/modules', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const all = [...(data.standalone || []), ...(data.groups || []).flatMap((g) => g.modules || [])];
    const m = all.find((x) => x.id === id);
    if (!m) throw new Error('未知板块：' + id);
    document.title = m.name + ' · aiflee.top';
    $('#mod-en').textContent = (m.en || m.id).toUpperCase();
    $('#mod-name').textContent = m.name;
    $('#mod-tagline').textContent = m.tagline || '';
    $('#mod-metrics').innerHTML = (m.metrics || []).map((x) => `<div><b>${fmt(x.value, x.unit)}</b><span>${x.label}${x.unit && x.unit !== '元' ? ' · ' + x.unit : ''}</span></div>`).join('');
    const detail = m.detail || {};
    const design = m.design || {};
    const tables = detail.tablesView || [];
    let html = '';
    if (design.objects || design.actions || design.kpis) {
      html += `<div class="panel"><h2>板块设计</h2><div class="roadmap">
        <div><b>对象</b><br>${(design.objects || []).join(' · ')}</div>
        <div><b>行动</b><br>${(design.actions || []).join(' · ')}</div>
        <div><b>指标</b><br>${(design.kpis || []).join(' · ')}</div>
      </div></div>`;
    }
    html += tables.map(tableHTML).join('');
    if (!tables.length) {
      html += `<div class="panel"><h2>本板块设计</h2><p class="note">${detail.note || m.tagline || ''}</p>
        <div class="roadmap"><div><b>对象</b><br>${(m.tables || []).join(' · ') || '待定义'}</div><div><b>下一步</b><br>数据接入 → 只读工作台 → 1 个 Action</div><div><b>状态</b><br>${statusLabel(m.status)}</div></div></div>`;
    }
    if (detail.note && tables.length) html += `<div class="panel"><h2>口径</h2><p class="note">${detail.note}</p></div>`;
    $('#mod-detail').innerHTML = html;
  } catch (e) {
    $('#mod-name').textContent = '加载失败';
    $('#mod-tagline').textContent = String(e.message || e);
  }
}
boot();
