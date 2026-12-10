// objects —— 对象模型页：ObjectType、字段、关系、Owner/SoR、版本。
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function boot() {
  try {
    const r = await fetch('/api/objects', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    const list = data.objects || [];
    $('#obj-count').textContent = String(list.length);
    $('#field-count').textContent = String(list.reduce((n, x) => n + (x.definition.fields || []).length, 0));
    $('#rel-count').textContent = String(list.reduce((n, x) => n + (x.definition.relations || []).length, 0));
    $('#obj-grid').innerHTML = list.map(({ definition: d, validation: v }) => `
      <div class="obj-card">
        <div class="obj-head"><div><h2>${esc(d.name)}</h2><code>${esc(d.objectType)}</code></div><span class="badge ${v.ok ? '' : 'bad'}">${v.ok ? '有效' : '校验失败'}</span></div>
        <div class="obj-meta">Owner：${esc(d.ownerDomain)} · SoR：${esc(d.systemOfRecord)} · v${esc(d.schemaVersion)} · 生命周期：${esc((d.lifecycle || []).join(' / '))}</div>
        <table><thead><tr><th>字段</th><th>类型</th><th>必填</th></tr></thead><tbody>
          ${(d.fields || []).map((f) => `<tr><td>${esc(f.name)} <span style="color:#9ca3af">${esc(f.label || '')}</span></td><td>${esc(f.type)}</td><td>${f.required ? '是' : ''}</td></tr>`).join('')}
        </tbody></table>
        <div class="rel">${(d.relations || []).map((r) => `<span>${esc(r.name)} → ${esc(r.target)} · ${esc(r.cardinality)}</span>`).join('') || '<span>无关系</span>'}</div>
      </div>`).join('');
  } catch (e) {
    $('#obj-grid').innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
}
boot();
