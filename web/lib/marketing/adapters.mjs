// marketing/adapters —— 发布适配器注册表：mock / http / postiz。真实发布必须有凭据与回执。
// 铁律：适配器只做"发一次并回执"，失败不重放已成功的；凭据只从 secretRef 解析。
export function makeMock() {
  return (content) => ({ ok: true, externalId: 'mock-' + content.content_id.slice(-6), adapter: 'mock', at: new Date().toISOString() });
}

export function makeHttp({ url, tokenRef = null, env = process.env } = {}) {
  const endpoint = url || env.AIFLEE_PUBLISH_HTTP_URL;
  const token = tokenRef || env.AIFLEE_PUBLISH_HTTP_TOKEN;
  return async (content) => {
    if (!endpoint) return { ok: false, error: '未配置发布 HTTP 端点（AIFLEE_PUBLISH_HTTP_URL）' };
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify({ contentId: content.content_id, channel: content.channel_id, body: content.body, plannedAt: content.planned_at }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, error: `HTTP ${r.status}`, response: j };
      return { ok: true, externalId: j.id || j.externalId || null, adapter: 'http', response: j };
    } catch (e) { return { ok: false, error: e.message }; }
  };
}

/** Postiz（AGPL-3.0，需独立部署）：只把内容推进它的队列，不在我们这边存平台 token。 */
export function makePostiz({ baseUrl = process.env.AIFLEE_POSTIZ_URL, apiKey = process.env.AIFLEE_POSTIZ_KEY, integrationId = process.env.AIFLEE_POSTIZ_INTEGRATION } = {}) {
  return async (content) => {
    if (!baseUrl || !apiKey) return { ok: false, error: '未配置 Postiz（AIFLEE_POSTIZ_URL / AIFLEE_POSTIZ_KEY）' };
    try {
      const r = await fetch(`${baseUrl.replace(/\/$/, '')}/api/public/v1/posts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: apiKey },
        body: JSON.stringify({ integrationId, content: content.body, publishAt: content.planned_at }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, error: `Postiz HTTP ${r.status}`, response: j };
      return { ok: true, externalId: j.id || null, adapter: 'postiz', response: j };
    } catch (e) { return { ok: false, error: e.message }; }
  };
}

export function resolveAdapter(name, opts = {}) {
  if (name === 'http') return makeHttp(opts);
  if (name === 'postiz') return makePostiz(opts);
  return makeMock();
}

export function adapterCatalog(env = process.env) {
  return [
    { id: 'mock', ready: true, note: '本地演示，不真发' },
    { id: 'http', ready: !!env.AIFLEE_PUBLISH_HTTP_URL, note: '自定义发布服务（POST JSON）' },
    { id: 'postiz', ready: !!(env.AIFLEE_POSTIZ_URL && env.AIFLEE_POSTIZ_KEY), note: 'Postiz AGPL 独立部署' },
  ];
}
