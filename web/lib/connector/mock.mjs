// connector/mock —— 连接器 sandbox：按 manifest 起一个本地 mock，验证读/写/幂等。
import http from 'node:http';

export function startMock(manifest) {
  const seen = new Map();
  let n = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://x');
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET') {
      const id = decodeURIComponent(url.pathname.split('/').pop() || '');
      return send(200, { id, mock: true });
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const keyHeader = Object.entries(manifest.actions || {}).map(([, a]) => a.idempotency || '').find((x) => x.startsWith('header:'));
      const headerName = keyHeader ? keyHeader.slice(7) : 'x-idempotency-key';
      const key = req.headers[headerName.toLowerCase()];
      if (!key) return send(400, { error: 'missing idempotency key' });
      if (seen.has(key)) return send(200, seen.get(key));
      const out = { receipt: 'MOCK-' + (++n), ok: true, body: body ? JSON.parse(body) : null };
      seen.set(key, out);
      send(201, out);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: 'http://127.0.0.1:' + port, server, close: () => new Promise((r) => server.close(r)) });
    });
  });
}
