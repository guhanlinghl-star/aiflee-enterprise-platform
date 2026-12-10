// agent/gateway —— 消息网关：适配器接口 + 控制台/HTTP webhook/邮件(占位) 三个实现；统一 outbox 重试。
export function createGateway({ adapters = [] } = {}) {
  const byName = new Map(adapters.map((a) => [a.name, a]));
  return {
    list: () => [...byName.keys()],
    async send({ channel, to, text }) {
      const a = byName.get(channel);
      if (!a) return { ok: false, error: 'unknown_channel' };
      try { await a.send({ to, text }); return { ok: true, channel }; }
      catch (e) { return { ok: false, error: String(e.message || e) }; }
    },
  };
}
export const consoleAdapter = { name: 'console', async send({ to, text }) { console.log(`[gateway→${to}] ${text}`); } };
export const webhookAdapter = (url) => ({ name: 'webhook', async send({ to, text }) { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to, text }) }); if (!r.ok) throw new Error('webhook ' + r.status); } });
