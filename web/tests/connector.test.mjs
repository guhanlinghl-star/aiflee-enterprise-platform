// connector.test —— 连接器 manifest 校验：正常样例通过，明文密钥/缺幂等/缺测试必须失败。
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManifest, loadManifests } from '../lib/connector/manifest.mjs';

test('attendance manifest is valid', async () => {
  const list = await loadManifests();
  const a = list.find((x) => x.manifest.connector === 'attendance');
  assert.ok(a);
  assert.equal(a.validation.ok, true, JSON.stringify(a.validation.errors));
});

test('plaintext secret is rejected', () => {
  const r = validateManifest({
    connector: 'x', version: '1.0.0', baseUrl: 'https://x',
    auth: { type: 'apiKey', apiKey: 'plain' },
    objects: { A: {} }, actions: { a: { path: '/a', method: 'POST', idempotency: 'header:X' } },
    tests: { contract: ['x'] }, rateLimit: { qps: 1 }
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('明文')));
});

test('action without idempotency is rejected', () => {
  const r = validateManifest({
    connector: 'x', version: '1.0.0', baseUrl: 'https://x',
    auth: { type: 'apiKey', secretRef: 'X' },
    objects: { A: {} }, actions: { a: { path: '/a', method: 'POST' } },
    tests: { contract: ['x'] }, rateLimit: { qps: 1 }
  });
  assert.equal(r.ok, false);
});
