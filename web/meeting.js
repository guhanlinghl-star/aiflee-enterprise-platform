const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let TOKEN = '', MID = '', DATA = null;
async function login() {
  if (TOKEN) return;
  const r = await fetch('/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'E002', password: 'aiflee-E002' }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error); TOKEN = d.token;
}
const H = () => ({ 'content-type': 'application/json', 'x-platform-token': TOKEN });
function render(d) {
  DATA = d;
  const dec = d.extracted.decisions.map((x) => `<div class="item dec"><span class="tag dec">决议</span>${esc(x.text)}<div class="meta">第 ${x.line + 1} 句 · 置信度 ${x.confidence}</div></div>`).join('');
  const acts = d.extracted.actions.map((x, i) => `<label class="item"><input class="chk" type="checkbox" data-i="${i}" ${x.confidence >= 0.6 ? 'checked' : ''}><span class="tag">行动项</span>${esc(x.text)}<div class="meta">责任人 ${esc(x.owner || '未识别')} · 截止 ${esc(x.due || '未识别')} · 置信度 ${x.confidence}</div></label>`).join('');
  const pends = d.extracted.pending.map((x) => `<div class="item pend"><span class="tag pend">待确认</span>${esc(x.text)}<div class="meta">不自动派活</div></div>`).join('');
  $('#out').innerHTML = (dec || acts || pends) ? (dec + acts + pends) : '<div class="empty">没抽到决议或行动项，可能是文本太短或没有「负责/决定」这类词。</div>';
  $('#stat').textContent = `决议 ${d.decisions} · 行动项 ${d.actions} · 待确认 ${d.pending}`;
}
$('#go').addEventListener('click', async () => {
  try {
    await login();
    const r = await fetch('/api/platform/meeting', { method: 'POST', headers: H(), body: JSON.stringify({ title: $('#title').value, transcript: $('#tr').value }) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error);
    MID = d.meetingId; render(d); $('#cstat').textContent = '';
  } catch (e) { $('#out').innerHTML = `<div class="empty">失败：${esc(e.message)}</div>`; }
});
$('#confirm').addEventListener('click', async () => {
  try {
    if (!MID) throw new Error('先抽取一次');
    await login();
    const ids = [...document.querySelectorAll('.chk')].filter((c) => c.checked).map((c) => DATA?.actions ? null : null);
    // 勾选索引 → 行动项 id：重新拉取该会议的行动项
    const g = await fetch('/api/platform/meeting?id=' + encodeURIComponent(MID), { headers: H() }).then((r) => r.json());
    const chosen = [...document.querySelectorAll('.chk')].map((c, i) => (c.checked ? g.actions[i]?.action_id : null)).filter(Boolean);
    const r = await fetch('/api/platform/meeting/' + encodeURIComponent(MID) + '/confirm', { method: 'POST', headers: H(), body: JSON.stringify({ actionIds: chosen }) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error);
    $('#cstat').textContent = `已生成任务 ${d.confirmed} 个，忽略 ${d.dismissed} 个`;
    $('#confirm').disabled = true;
  } catch (e) { $('#cstat').textContent = '失败：' + e.message; }
});
$('#demo').addEventListener('click', () => {
  $('#tr').value = '决定下月起采购超 5 万统一走财务复核。\n李强负责整理超标清单，本周五提交。\n王芳跟进供应商准入材料，月底前完成。\n外包方案下次讨论再议。';
});

// ---- 录音：MediaRecorder 直接上传，不依赖 ASR ----
let REC = null, CHUNKS = [], T0 = 0, TIMER = null;
async function uploadAudio(blob, seconds) {
  await login();
  const r = await fetch('/api/platform/meeting/audio?name=meeting.webm&seconds=' + Math.round(seconds), {
    method: 'POST', headers: { 'content-type': blob.type || 'audio/webm', 'x-platform-token': TOKEN }, body: blob
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || r.status);
  return d;
}
const recBtn = document.querySelector('#btn-rec'), recStat = document.querySelector('#rec-stat');
recBtn.addEventListener('click', async () => {
  if (REC && REC.state === 'recording') {
    REC.stop(); clearInterval(TIMER);
    recBtn.textContent = '● 录音'; recStat.textContent = '上传中…';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    REC = new MediaRecorder(stream); CHUNKS = []; T0 = Date.now();
    REC.ondataavailable = (e) => e.data.size && CHUNKS.push(e.data);
    REC.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      try {
        const blob = new Blob(CHUNKS, { type: REC.mimeType || 'audio/webm' });
        const d = await uploadAudio(blob, (Date.now() - T0) / 1000);
        recStat.textContent = `已上传 ${d.audioId} · ${(d.bytes / 1024).toFixed(1)}KB · 状态 ${d.status}${d.note ? ' · ' + d.note : ''}`;
      } catch (e) { recStat.textContent = '上传失败：' + e.message; }
    };
    REC.start();
    recBtn.textContent = '■ 停止';
    TIMER = setInterval(() => { recStat.textContent = `录音中 ${Math.round((Date.now() - T0) / 1000)}s…`; }, 1000);
  } catch (e) { recStat.textContent = '无法录音：' + e.message + '（需 https 或 localhost，并允许麦克风）'; }
});

// ---- 最近会议与音频 ----
async function loadRecent() {
  await login();
  const d = await fetch('/api/platform/meeting', { headers: { 'x-platform-token': TOKEN } }).then((r) => r.json());
  const sel = document.querySelector('#recent');
  sel.innerHTML = '<option value="">最近会议…</option>' + (d.meetings || []).map((m) => `<option value="${m.meeting_id}">${m.title} · ${String(m.started_at).slice(0, 16)} · ${m.status}</option>`).join('');
}
document.querySelector('#load')?.addEventListener('click', async () => {
  const id = document.querySelector('#recent').value; if (!id) return;
  await login();
  const d = await fetch('/api/platform/meeting?id=' + encodeURIComponent(id), { headers: { 'x-platform-token': TOKEN } }).then((r) => r.json());
  const dec = d.decisions.map((x) => `<div class="item dec"><span class="tag dec">决议</span>${esc(x.text)}<div class="meta">置信度 ${x.confidence}</div></div>`).join('');
  const acts = d.actions.map((x, i) => `<div class="item"><span class="tag">${x.status === 'confirmed' ? '已建任务' : x.status === 'dismissed' ? '已忽略' : '行动项'}</span>${esc(x.text)}<div class="meta">${esc(x.owner_id || '未识别')} · ${esc(x.due_date || '无截止')}</div></div>`).join('');
  document.querySelector('#out').innerHTML = `<div class="meta">会议 ${d.meeting.meeting_id} · 状态 ${d.meeting.status} · 转写 sha ${String(d.meeting.transcript_sha256).slice(0, 12)}…</div>` + dec + acts;
  MID = id; document.querySelector('#confirm').disabled = d.meeting.status === 'published';
});
document.querySelector('#audios')?.addEventListener('click', async () => {
  await login();
  const d = await fetch('/api/platform/meeting/audio', { headers: { 'x-platform-token': TOKEN } }).then((r) => r.json());
  const cap = d.capability || {};
  const list = (d.items || []).map((a) => `<div class="item">${esc(a.name)} · ${(a.bytes / 1024).toFixed(1)}KB · ${esc(a.transcribe_status)} · ${String(a.created_at).slice(0, 16)}</div>`).join('') || '<div class="empty">还没有音频</div>';
  document.querySelector('#out').innerHTML = `<div class="meta">转写能力：${cap.available ? '可用（' + esc(cap.provider) + '）' : '未配置 —— ' + esc(cap.reason || '')}</div>` + list;
});
loadRecent().catch(() => {});
