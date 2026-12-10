const $=(s)=>document.querySelector(s);
async function login(){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:'E002',password:'aiflee-E002'})});const d=await r.json();if(!r.ok)throw new Error(d.error);return d.token;}
let T='';
const get=async u=>{const r=await fetch(u,{headers:{'x-platform-token':T}});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
const STAGES=[['understand','查询理解'],['load','装载候选'],['filter','权限过滤'],['fuse','融合排序'],['rerank','细粒度重排'],['total','总计']];
function renderStats(s){
  const chunks = Number(s?.chunks || 0), vectors = Number(s?.vectors || 0);
  const cov = chunks > 0 ? (vectors / chunks) * 100 : 0;
  const rows = [['文档', Number(s?.documents || 0)], ['分块', chunks], ['有向量', vectors],
    ['向量覆盖', cov.toFixed(0) + '%'], ['实体', Number(s?.entities || 0)], ['审计条', Number(s?.audit || 0)]];
  $('#kpis').innerHTML = rows.map(([a, b]) => `<div><b>${typeof b === 'number' ? b.toLocaleString() : b}</b><span>${a}</span></div>`).join('');
}
function renderTrace(t){
  const c = t.counts || {};
  const rows = [
    { key: 'understand', label: '查询理解', n: '—', ms: t.timings?.understand },
    { key: 'load', label: '装载候选', n: c.chunks, ms: t.timings?.load },
    { key: 'filter', label: '权限过滤', n: c.allowed, ms: t.timings?.filter },
    { key: 'fuse', label: '融合排序', n: (t.stages?.fused || []).length, ms: t.timings?.fuse },
    { key: 'rerank', label: '细粒度重排', n: (t.stages?.reranked || []).length, ms: t.timings?.rerank },
    { key: 'total', label: '总计', n: t.totalMs + 'ms', ms: null },
  ];
  $('#stages').innerHTML = rows.map((r) => `<div class="stage ${r.key === 'rerank' ? 'on' : ''}"><b>${r.label}</b><div class="n">${typeof r.n === 'number' ? r.n.toLocaleString() : r.n}</div><div class="ms">${r.ms != null ? r.ms + ' ms' : '端到端'}</div></div>`).join('');
  $('#flow').innerHTML = '加工 → 分块 → 向量 → 索引 → BM25+向量 → RRF → late → 证据';
  $('#verdict').textContent = `${t.verdict} · 候选 ${c.chunks}（权限拒 ${c.denied}）· 允许 ${c.allowed} · 端到端 ${t.totalMs}ms`;
  const cols = [
    { title: 'BM25（词法）', items: t.stages.kw || [], field: 'score' },
    { title: '向量（语义）', items: t.stages.vec || [], field: 'score' },
    { title: 'RRF 融合', items: t.stages.fused || [], field: 'rrf' },
    { title: 'Late 重排', items: t.stages.reranked || [], field: 'late' },
  ];
  $('#cols').innerHTML = cols.map((col) => `<div><div style="font-size:10px;color:#8fa7c6;margin-bottom:4px">${col.title} · ${col.items.length}</div>${col.items.map((x, i) => `<div class="cand ${i === 0 ? 'top' : ''}"><div class="id">${x.id}${x.rank ? ' #' + x.rank : ''}</div><div class="sn">${String(x.snippet || '').slice(0, 54)}</div><div class="mono" style="color:#7bd1ff">${col.field} ${x[col.field] ?? ''}</div></div>`).join('') || '<div style="font-size:10px;color:#5b6b85">空</div>'}</div>`).join('');
  const r = t.route || {};
  const g = t.graph || { hops: 0, evidence: [] };
  $('#route').innerHTML = `<span class="chip">类型 ${r.kind||'—'}</span><span class="chip">引擎 ${t.engine||'—'}</span>`+
    `<span class="chip">编号 ${ (r.ids||[]).join(',') || '—'}</span><span class="chip">精确命中 ${(t.exact||[]).length}</span>`+
    `<span class="chip">图 ${g.hops} 跳 / ${(g.evidence||[]).length} 条证据</span><span class="chip">上下文回填 ${(t.context||[]).length}</span>`+
    ((g.evidence||[]).length?`<div style="margin-top:6px;font-size:10px;color:#7f95b3">${g.evidence.slice(0,4).map(e=>`${e.rel}: ${e.src} → ${e.dst}`).join(' · ')}</div>`:'');
  $('#ev').innerHTML = (t.evidence || []).map((e) => `<tr><td class="mono">${e.chunk}</td><td>${e.doc}</td><td>${e.late}</td></tr>`).join('') || '<tr><td colspan="3" style="color:#7f95b3">无证据（拒答）</td></tr>';
}
(async()=>{
  T=await login();
  renderStats((await get('/api/platform/pipeline')).stats);
  $('#ingest').onclick=async()=>{
    try{
      const body={documentId:$('#docId').value.trim(),title:'演示文档',text:$('#doc').value};
      const r=await fetch('/api/platform/knowledge/ingest',{method:'POST',headers:{'content-type':'application/json','x-platform-token':T},body:JSON.stringify(body)});
      const d=await r.json(); if(!r.ok) throw new Error(d.error||r.status);
      const p=await get('/api/platform/knowledge/profile?documentId='+encodeURIComponent(body.documentId));
      $('#ingestOut').innerHTML=`<b style="color:#7fe0a8">加工完成</b> · 块 ${d.chunks} · 实体 ${d.entities} · 关系 ${d.relations} · 边 ${d.edges} · 模型 ${d.model}`+
        `<div style="margin-top:6px">${p.entities.map(e=>`<span class="chip">${e.type} ${e.n}</span>`).join('')}</div>`;
      renderStats((await get('/api/platform/pipeline')).stats);
    }catch(e){$('#ingestOut').textContent='失败：'+e.message;}
  };
  $('#go').onclick=async()=>{try{const d=await get('/api/platform/pipeline?q='+encodeURIComponent($('#q').value));renderStats(d.stats);renderTrace(d.trace);}catch(e){$('#verdict').textContent='失败：'+e.message;}};
})();
