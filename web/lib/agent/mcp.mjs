// agent/mcp —— 最小 MCP 客户端（stdio JSON-RPC）：initialize → tools/list → tools/call。
import { spawn } from 'node:child_process';
export function connect({ cmd, args = [], env = {} }) {
  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  let buf = Buffer.alloc(0);
  const pending = new Map();
  let seq = 0;
  child.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    let idx;
    while ((idx = buf.indexOf(0x0a)) >= 0) {
      const line = buf.slice(0, idx).toString(); buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      const p = pending.get(msg.id); if (p) { pending.delete(msg.id); p.resolve(msg); }
    }
  });
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('mcp timeout: ' + method)); } }, 15000);
  });
  return {
    async initialize() { return send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'aiflee', version: '1.0.0' } }); },
    // HTTP 传输：同一 JSON-RPC 形状，走 POST
    http: (url) => ({
      async call(method, params) { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params: params || {} }) }); if (!r.ok) throw new Error('mcp http ' + r.status); return (await r.json()).result; },
      async listTools() { return (await this.call('tools/list', {})).tools || []; },
      async callTool(name, args) { return this.call('tools/call', { name, arguments: args || {} }); },
    }),
    async listTools() { const r = await send('tools/list', {}); return r.result?.tools || []; },
    async callTool(name, args) { const r = await send('tools/call', { name, arguments: args || {} }); return r.result; },
    close() { try { child.kill(); } catch {} },
  };
}
