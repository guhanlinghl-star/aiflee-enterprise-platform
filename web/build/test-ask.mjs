/* 问答与接口契约冒烟测试：只校验可确定的部分（不评判模型措辞），避免 LLM 波动导致假失败。
   用法：node web/build/test-ask.mjs [base] */
import { request } from 'node:http';

const BASE = process.argv[2] || 'http://127.0.0.1:8797';
const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };

function call(method, path, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(path, BASE);
    const req = request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null; try { json = JSON.parse(data); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text: data, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

const login = await call('POST', '/api/login', {
  body: 'password=1234',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
});
const cookie = String(login.headers['set-cookie'] || '').split(';')[0];
ok(!!cookie, '登录失败，未拿到 cookie');
const H = { cookie, 'content-type': 'application/json' };

const ask = async (q) => call('POST', '/api/ask', { body: { q }, headers: H });
const cases = [
  { q: '公司在职员工总数是多少？', expectSource: '在职', expectNum: '3000' },
  { q: '公司人力成本和人均成本是多少？', expectSource: '人力成本', expectNum: '13.1' },
  { q: '薪酬带宽和薪酬竞争力如何？', expectSource: '薪酬带宽', expectNum: '24,048' },
  { q: '薪酬带宽和薪酬竞争力如何？', expectSource: '薪酬带宽', expectNum: '24,048' },
  { q: '项目人效和项目超期情况如何？', expectSource: '项目', expectNum: '176' },
  { q: '绩效分布是否合理？高绩效占比多少？', expectSource: '绩效', expectNum: '52.1' },
  { q: '管理层有多少人？', expectSource: '管理者', expectNum: '147' },
];
for (const c of cases) {
  const r = await ask(c.q);
  ok(r.status === 200, `${c.q} 返回 ${r.status}`);
  if (r.status !== 200) continue;
  const d = r.json;
  ok(Array.isArray(d.hits) && d.hits.length > 0, `${c.q} 缺少 hits`);
  ok(typeof d.cached === 'boolean', `${c.q} 缺少 cached 布尔`);
  ok((d.sources || []).some((s) => String(s.title).includes(c.expectSource)), `${c.q} 证据未命中「${c.expectSource}」`);
  ok((d.timings || {}).totalMs < 8000, `${c.q} 用时过长 ${(d.timings || {}).totalMs}ms`);
  const body = String(d.answer || '');
  const digits = body.replace(/[,，\s]/g, '');
  ok(digits.includes(c.expectNum.replace(/[,，\s]/g, '')), `${c.q} 答案未出现 ${c.expectNum}（模型措辞可接受偏差时请复核）`);
}

/* 边界与工具层 */
ok((await call('POST', '/api/ask', { body: {}, headers: H })).status === 400, '空问题应 400');
ok((await call('POST', '/api/ask', { body: { q: '   ' }, headers: H })).status === 400, '空白问题应 400');
ok((await call('POST', '/api/ask', { body: '{"q":', headers: H })).status === 400, '坏 JSON 应 400');
const r405 = await call('PUT', '/api/ask?q=x', { headers: H });
ok(r405.status === 405 && (r405.headers.allow || '').includes('POST'), '405 应带 Allow: POST');
ok((await call('GET', '/api/talent-search?q=%E7%AE%97%E6%B3%95&limit=abc', { headers: { cookie } })).status === 400, 'limit=abc 应 400');
ok((await call('GET', '/api/report?key=nope', { headers: { cookie } })).status === 404, '未知报告应 404');
const okRep = await call('GET', '/api/report?key=p-core', { headers: { cookie } });
ok(okRep.status === 200 && (okRep.json?.sections || []).length >= 10, '报告 API 节数不足');
ok((await call('GET', '/api/ask?q=%E5%9C%A8%E8%81%8C%E4%BA%BA%E6%95%B0') ).status === 401, '未登录应 401');

if (fails.length) {
  console.error('问答契约失败 ' + fails.length + ' 项：\n - ' + fails.join('\n - '));
  process.exit(1);
}
console.log(`问答契约通过：${cases.length} 题 + 边界 9 项`);
