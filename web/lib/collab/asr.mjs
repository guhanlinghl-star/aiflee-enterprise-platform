// collab/asr —— 可插拔转写提供方：local / openai-compatible / http。没有就明说没有。
// 约定：返回 {ok, text?, provider, reason?}；绝不返回伪造文本。
export const PROVIDERS = {
  local: { id: 'local', label: '本地 whisper', need: ['AIFLEE_WHISPER_BIN'], hint: 'pip install faster-whisper 或安装 whisper.cpp' },
  openai: { id: 'openai', label: 'OpenAI 兼容 /audio/transcriptions', need: ['AIFLEE_ASR_URL', 'AIFLEE_ASR_KEY'], hint: '例：https://api.openai.com/v1/audio/transcriptions 或本地 faster-whisper-server' },
  http: { id: 'http', label: '自定义 HTTP 转写服务', need: ['AIFLEE_ASR_URL'], hint: 'POST 音频二进制，返回 {text}' },
};

export function detectProvider(env = process.env) {
  const want = env.AIFLEE_ASR_PROVIDER;
  const ids = want ? [want] : Object.keys(PROVIDERS);
  for (const id of ids) {
    const p = PROVIDERS[id];
    if (!p) continue;
    if (p.need.every((k) => env[k])) return { id, ...p, configured: true };
  }
  return { id: null, configured: false, reason: '未配置任何转写提供方；可选：' + Object.values(PROVIDERS).map((p) => `${p.id}（${p.label}）`).join(' / '), hints: Object.values(PROVIDERS).map((p) => ({ id: p.id, need: p.need, hint: p.hint })) };
}

/**
 * 转写入口。transport 可注入（测试用），默认 fetch。
 * 未配置提供方 → {ok:false, reason}，不产生任何文本。
 */
export async function transcribe(buffer, { env = process.env, transport = fetch, mime = 'audio/wav', name = 'meeting.wav' } = {}) {
  const p = detectProvider(env);
  if (!p.configured) return { ok: false, provider: null, reason: p.reason, hints: p.hints };
  if (p.id === 'http') {
    const r = await transport(env.AIFLEE_ASR_URL, { method: 'POST', headers: { 'content-type': mime }, body: buffer });
    if (!r.ok) return { ok: false, provider: p.id, reason: 'HTTP ' + r.status };
    const j = await r.json();
    return j && j.text ? { ok: true, provider: p.id, text: String(j.text) } : { ok: false, provider: p.id, reason: '返回无 text 字段' };
  }
  if (p.id === 'openai') {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mime }), name);
    form.append('model', env.AIFLEE_ASR_MODEL || 'whisper-1');
    const r = await transport(env.AIFLEE_ASR_URL, { method: 'POST', headers: { authorization: 'Bearer ' + env.AIFLEE_ASR_KEY }, body: form });
    if (!r.ok) return { ok: false, provider: p.id, reason: 'HTTP ' + r.status };
    const j = await r.json();
    return j && j.text ? { ok: true, provider: p.id, text: String(j.text) } : { ok: false, provider: p.id, reason: '返回无 text 字段' };
  }
  // local：需外部进程，平台不直接调用
  return { ok: false, provider: 'local', reason: '本地转写需外部 CLI；请用 openai/http 提供方或手工贴转写', hints: [PROVIDERS.local.hint] };
}
