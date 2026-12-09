// datasets —— 数据契约页：来源/主键/字段/质量/SLA/访问/血缘。
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function boot() {
  try {
    const r = await fetch('/api/datasets', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    const list = data.datasets || [];
    $('#ds-count').textContent = String(list.length);
    $('#ds-fields').textContent = String(list.reduce((n, x) => n + (x.definition.fields || []).length, 0));
    $('#ds-quality').textContent = String(list.reduce((n, x) => n + (x.definition.quality || []).length, 0));
    $('#ds-grid').innerHTML = list.map(({ definition: d, validation: v }) => `
      <div class="ds-card">
        <div class="ds-head"><div><h2>${esc(d.dataset)}</h2><code>${esc(d.objectType)}</code></div><span class="badge ${v.ok ? '' : 'bad'}">${v.ok ? '有效' : '校验失败'}</span></div>
        <div class="ds-meta">Owner：${esc(d.ownerDomain)} · SoR：${esc(d.systemOfRecord)} · 来源：${esc((d.source.tables || []).join(', '))} · 模式：${esc(d.source.mode)} · SLA：${esc(d.sla.freshnessMinutes)} 分钟</div>
        <table><thead><tr><th>字段</th><th>类型</th><th>主键</th><th>PII</th></tr></thead><tbody>
          ${(d.fields || []).map((f) => `<tr><td>${esc(f.name)}</td><td>${esc(f.type)}</td><td>${(d.primaryKey || []).includes(f.name) ? '是' : ''}</td><td>${esc(f.pii || 'none')}</td></tr>`).join('')}
        </tbody></table>
        <div class="tags">${(d.quality || []).map((q) => `<span>${esc(q.rule)}: ${esc((q.fields || []).join(','))}</span>`).join('')}</div>
        <div class="tags">${(d.access.roles || []).map((r) => `<span>${esc(r)}</span>`).join('')}<span>→ ${esc((d.lineage.downstream || []).join(','))}</span></div>
      </div>`).join('');
  } catch (e) {
    $('#ds-grid').innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
}
boot();
