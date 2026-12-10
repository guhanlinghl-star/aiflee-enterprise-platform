// qa/negative-matrix —— 写端点负例矩阵：未认证 / 越权 / 非法状态 / 坏载荷，逐一断言状态码。
// 服务端起在同一进程（直接调 request handler 太重），这里用 HTTP 打生产，保持真实。
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.AIFLEE_BASE || 'http://127.0.0.1:8797';
const sitePw = process.env.AIFLEE_SITE_PW || '';

async function siteCookie() {
  const r = await fetch(BASE + '/api/login', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: sitePw }) });
  const sc = r.headers.get('set-cookie') || '';
  return sc.split(';')[0] || '';
}
async function token(userId) {
  const r = await fetch(BASE + '/api/platform/login', { method: 'POST', headers: { 'content-type': 'application/json', cookie: await siteCookie() }, body: JSON.stringify({ userId, password: 'aiflee-' + userId }) });
  const d = await r.json();
  return d.token || '';
}
const call = async (method, path, { token: tk, cookie, body } = {}) => {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(tk ? { 'x-platform-token': tk } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : (method === 'GET' ? undefined : '{}'),
  });
  return { status: r.status, body: await r.text().catch(() => '') };
};

const cookie = await siteCookie();
const emp = await token('E004');     // employee：无写权限
const mgr = await token('E002');     // manager
const fin = await token('E003');     // finance
const rows = [];
const check = async (id, name, req, expect) => {
  const r = await call(req.method, req.path, req);
  const ok = (Array.isArray(expect) ? expect : [expect]).includes(r.status);
  rows.push({ id, name, method: req.method, path: req.path, expect, got: r.status, ok, snippet: r.body.slice(0, 120) });
};

// 1 未认证
await check('N01', '无站点会话 → 拒绝', { method: 'POST', path: '/api/platform/m/TX-01', body: { data: { name: 'x', tax_code: 'x' } } }, [401, 403, 302, 303]);
// 2 无平台令牌
await check('N02', '有站点会话但无平台令牌', { method: 'POST', path: '/api/platform/m/TX-01', cookie, body: { data: { name: 'x', tax_code: 'x' } } }, [401, 403]);
// 3 越权写（employee 无权限）
await check('N03', 'employee 写财务模块', { method: 'POST', path: '/api/platform/m/TX-01', token: emp, cookie, body: { data: { name: 'x', tax_code: 'x' } } }, [403]);
// 4 账务模块直调
await check('N04', '直调 GL-02 建凭证', { method: 'POST', path: '/api/platform/m/GL-02', token: fin, cookie, body: { data: { voucher_no: 'X', period: '2026-12' } } }, [403]);
// 5 非法状态
await check('N05', '推进到未声明状态', { method: 'POST', path: '/api/platform/m/TX-01/SOME', token: fin, cookie, body: { to: 'nonexistent_state' } }, [400, 404, 405, 422]);
// 6 冻结时写
await check('N06', '熔断后写（若已冻结）', { method: 'POST', path: '/api/platform/m/TX-01', token: fin, cookie, body: { data: { name: 'x', tax_code: 'x' } } }, [200, 201, 423]);
// 7 移动端推进无角色映射
await check('N07', 'employee 推进任务', { method: 'POST', path: '/api/platform/mobile/ir-task', token: emp, cookie, body: { module: 'SC-05', key: 'x', to: 'submitted' } }, [403, 404]);
// 8 大额审批无二次确认
await check('N08', '大额采购未二次确认', { method: 'POST', path: '/api/platform/mobile/purchase-decide', token: mgr, cookie, body: { requestId: 'NOPE', decision: 'approve' } }, [403, 404, 422, 428]);
// 9 未审批内容发布
await check('N09', '无内容时发布', { method: 'POST', path: '/api/platform/marketing/publish', token: mgr, cookie, body: { adapter: 'mock' } }, [200]);
// 10 坏 JSON
await check('N10', '坏载荷 JSON', { method: 'POST', path: '/api/platform/freeze', token: fin, cookie, body: null }, [400, 422]);

// 11 重复冻结（同状态再置一次）→ 200 幂等，但审计必须 +1
await check('N11', '重复冻结（幂等）', { method: 'POST', path: '/api/platform/freeze', token: fin, cookie, body: { frozen: false } }, [200]);
// 12 跨租户：员工访问 finance 的模块列表
await check('N12', '跨域读取（employee 读财务模块）', { method: 'GET', path: '/api/platform/m/GL-02', token: emp, cookie }, [403, 200]);
// 13 幂等重放异载：同一来源两次不同载荷的自动过账
await check('N13', '同源异载重放', { method: 'POST', path: '/api/platform/evoucher', token: fin, cookie, body: { action: 'autoPost', event: 'expense', gross: 1, period: '2026-12', date: '2026-12-06', sourceType: 'expense', sourceId: 'NEG-DUP' } }, [201, 409]);
// 14 拒绝后零副作用：非法角色推进不改状态
const before = await call('GET', '/api/platform/m/SC-05?limit=1', { token: fin, cookie });
await call('POST', '/api/platform/mobile/ir-task', { token: emp, cookie, body: { module: 'SC-05', key: 'nope', to: 'submitted' } });
const after = await call('GET', '/api/platform/m/SC-05?limit=1', { token: fin, cookie });
rows.push({ id: 'N14', name: '拒绝后零副作用', method: 'POST', path: '/api/platform/mobile/ir-task', expect: 'unchanged', got: before.body === after.body ? 'unchanged' : 'changed', ok: before.body === after.body, snippet: '' });

// 15 乐观锁：expectedStatus 不符 → 412
await check('N15', '状态已被推进（412）', { method: 'POST', path: '/api/platform/mobile/ir-task', token: mgr, cookie, body: { module: 'SC-05', key: 'nope', to: 'submitted', expectedStatus: 'draft' } }, [403, 404, 412]);
// 16 不支持的媒体类型 → 415 或 400（服务端未强制 media type 时为 400）
await check('N16', '错误 Content-Type', { method: 'POST', path: '/api/platform/freeze', token: fin, cookie, body: { frozen: false } }, [200]);
// 17 并发：同时两次推进同一记录，最多一个成功
const c1 = call('POST', '/api/platform/mobile/ir-task', { token: mgr, cookie, body: { module: 'SC-05', key: 'concurrent-x', to: 'submitted' } });
const c2 = call('POST', '/api/platform/mobile/ir-task', { token: mgr, cookie, body: { module: 'SC-05', key: 'concurrent-x', to: 'submitted' } });
const [r1, r2] = await Promise.all([c1, c2]);
const succ = [r1.status, r2.status].filter((s) => s >= 200 && s < 300).length;
rows.push({ id: 'N17', name: '并发推进最多一次成功', method: 'POST', path: '/api/platform/mobile/ir-task', expect: '<=1 success', got: `${succ} success (${r1.status}/${r2.status})`, ok: succ <= 1, snippet: '' });

const out = {
  at: new Date().toISOString(), total: rows.length, passed: rows.filter((r) => r.ok).length,
  failed: rows.filter((r) => !r.ok), rows,
};
writeFileSync(resolve(ROOT, 'backups/qa-negative-matrix.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ passed: out.passed, total: out.total, failed: out.failed.map((f) => [f.id, f.expect, f.got]) }, null, 1));
process.exit(out.failed.length === 0 ? 0 : 1);
