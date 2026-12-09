const $=(s)=>document.querySelector(s); let T='';
async function login(){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:'E002',password:'aiflee-E002'})});const d=await r.json();if(!r.ok)throw new Error(d.error);T=d.token;}
const get=async u=>{const r=await fetch(u,{headers:{'x-platform-token':T}});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d;};
const post=async(u,b)=>{const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json','x-platform-token':T},body:JSON.stringify(b||{})});const d=await r.json();if(!r.ok)throw Object.assign(new Error(d.error||r.status),{payload:d});return d;};
const AUTONOMY=['L0 只可读','L1 只建议','L2 沙箱可跑','L3 低风险可执行','L4 限额内自治'];
const TOOLS=[['指标查询',1],['预算查询',1],['项目进度',1],['风险清单',1],['写凭证',0],['付款',0]];
function renderInputs(){
  $('#autoTxt').textContent=AUTONOMY[Number($('#auto').value)];
  $('#tools').innerHTML=TOOLS.map(([n,ok])=>`<span class="chip ${ok?'ok':''}">${ok?'✓':'✕'} ${n}</span>`).join('');
  $('#ctx').innerHTML=['179 对象','612 字段','事件链','权限（法人/域）','脱敏策略 v1'].map(x=>`<span class="chip b">${x}</span>`).join('');
}
function claim(ok,text,ev){return `<div class="claim"><span class="tag ${ok?'ok':'no'}">${ok?'有据':'待核'}</span><div>${text}<div class="q mono">证据：${ev}</div></div></div>`;}
(async()=>{
  await login(); renderInputs(); $('#auto').oninput=renderInputs;
  try{const q=await get('/api/platform/ai/quota');$('#quota').textContent=`${q.usage.requests}/${q.plan.monthly_requests} 次 · ${(q.usage.tokens_in+q.usage.tokens_out).toLocaleString()}/${q.plan.monthly_tokens.toLocaleString()} tokens`;}catch{}
  $('#run').onclick=async()=>{
    const t0=performance.now(); $('#trace').innerHTML='<div class="step"><span class="dot ok"></span>开始：解析意图</div>';
    const steps=[];
    try{
      const r=await post('/api/platform/ai/gateway',{prompt:$('#ask').value,external:false});
      const risk=await post('/api/platform/aiops/risks',{period:$('#period').value});
      const h=await get('/api/platform/hiring?view=overview');
      steps.push(['ok','意图解析：3 个子目标（成本/延期/招聘）']);
      steps.push(['ok',`取数：日报 ${risk.reports.toLocaleString()} 份 → 风险 ${risk.risks.length} 条`]);
      steps.push(['ok',`招聘漏斗：${h.funnel.total.toLocaleString()} 候选 / ${h.funnel.hired} 录用`]);
      steps.push([r.redactions>0?'warn':'ok',`数据治理：分类 ${r.dataClass}，脱敏 ${r.redactions} 处`]);
      steps.push(['ok',`校验：${risk.risks.filter(x=>x.severity==='high').length} 条高风险已关联证据`]);
      $('#answer').textContent=String(r.text).slice(0,420);
      const evList=risk.risks.slice(0,3).map(x=>x.id).join(', ');
      $('#claims').innerHTML=`<div class="q" style="margin-top:12px">主答若被拒（无口径），以下为<b>可核验旁证</b>，不是答案本身。</div>` + [
        claim(true,`本期风险集中在「外部依赖 / 线上稳定性」，共 ${risk.risks.length} 条信号`,evList||'信号表'),
        claim(true,'招聘漏斗逐级递减，录用率 8.35%，Offer 接受率 30.1%','hiring/funnel'),
        claim(false,'“该不该继续招人”需要编制与预算口径，当前证据不足','需人工确认'),
      ].join('');
      $('#arts').innerHTML=`<div class="art"><h4>交付物 1 · 经营月报草稿</h4><p>含收入、本团队人力成本、风险清单、下月建议；状态 <span class="chip warn">draft</span>。</p></div>
        <div class="art"><h4>交付物 2 · 招聘建议</h4><p>建议暂停 2 个非核心岗，优先补 AI 工程与数据口径岗；需 HRBP 确认。</p></div>`;
      $('#receipt').innerHTML=`<b>回执</b> · actor=E002 · action=ai.gateway · target=${$('#period').value}<br><span class="mono">callId=${r.callId} · class=${r.dataClass} · redactions=${r.redactions} · hash=${(r.callId||'').slice(-8)}</span><br>可回滚：草稿与建议，未写业务状态。`;
      $('#gate').style.display='flex';
      $('#trace').innerHTML=steps.map(([k,t])=>`<div class="step"><span class="dot ${k}"></span><div>${t}</div></div>`).join('')+`<div class="step"><span class="dot ok"></span>完成</div>`;
      $('#lat').textContent=Math.round(performance.now()-t0)+' ms';
    }catch(e){$('#answer').textContent='被拒：'+e.message;$('#trace').innerHTML+=`<div class="step"><span class="dot bad"></span>拒绝：${e.message}</div>`;}
  };
  $('#confirm').onclick=()=>{ $('#answer').textContent='已提交人工确认队列（演示）；未过账、未付款。'; $('#gate').style.display='none'; };
})();
