// storage —— 存储分层视图：热/温/冷、保留期、分区、格式、引擎、合规锁。
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TIERS = [
  { id: 'hot', name: '热数据', sub: '0–90 天 · 秒级', color: '#ff375f' },
  { id: 'warm', name: '温数据', sub: '90 天–2 年 · 秒到分钟', color: '#ff9f0a' },
  { id: 'cold', name: '冷数据', sub: '2 年+ · 分钟到小时 · 可查不可删', color: '#64d2ff' },
];
async function boot() {
  try {
    const r = await fetch('/api/datasets', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    const list = (data.datasets || []).map((x) => x.definition);
    const by = (t) => list.filter((d) => d.storage?.tier === t);
    $('#st-total').textContent = String(list.length);
    for (const t of TIERS) $('#st-' + t.id).textContent = String(by(t.id).length);
    $('#tier-grid').innerHTML = TIERS.map((t) => {
      const rows = by(t.id);
      return `<div class="tier" style="--c:${t.color}">
        <div class="num">${rows.length}</div>
        <h2>${t.name}</h2><div class="sub">${t.sub}</div>
        <table><thead><tr><th>数据集</th><th>格式</th><th>保留</th><th>锁</th></tr></thead><tbody>
        ${rows.map((d) => `<tr><td>${esc(d.dataset)}</td><td>${esc(d.storage.format)}</td><td>${esc(d.storage.retentionDays)}天</td><td>${d.storage.objectLock ? 'Object Lock' : '—'}</td></tr>`).join('') || '<tr><td colspan="4" style="color:#9ca3af">无</td></tr>'}
        </tbody></table></div>`;
    }).join('');
    const engines = [...new Set(list.flatMap((d) => d.storage?.engine || []))];
    $('#legend').innerHTML = engines.map((e) => `<span>引擎：${esc(e)}</span>`).join('')
      + `<span>分区：${esc([...new Set(list.flatMap((d) => d.storage?.partitionBy || []))].join('/'))}</span>`
      + `<span>湖表可重建：${list.filter((d) => d.storage?.rebuildable).length} 个</span>`;
  } catch (e) {
    $('#tier-grid').innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
}
boot();
