// connector-contract —— manifest → 生成 client → mock sandbox → 契约测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { generateClient } from '../lib/connector/codegen.mjs';
import { startMock } from '../lib/connector/mock.mjs';
import { validateManifest } from '../lib/connector/manifest.mjs';

const manifest = JSON.parse(await readFile(new URL('../data/connectors/attendance.json', import.meta.url), 'utf8'));
const dir = '/tmp/aiflee-connector-' + process.pid;

test.after(async () => { await rm(dir, { recursive: true, force: true }); });

test('generated client reads and is idempotent against mock', async () => {
  assert.equal(validateManifest(manifest).ok, true);
  await mkdir(dir, { recursive: true });
  const file = resolve(dir, 'client.mjs');
  await writeFile(file, generateClient(manifest));
  const mod = await import(pathToFileURL(file).href);
  process.env.ATTENDANCE_API_KEY = 'test-key';
  const mock = await startMock(manifest);
  try {
    const client = mod.createClient({ baseUrl: mock.url });
    const obj = await client.readObject('LeaveBalance', 'B-1');
    assert.equal(obj.id, 'B-1');
    const a = await client.action('leave.sync', { id: 'L-1', leave_id: 'L-1', days: 2 }, 'K-1');
    const b = await client.action('leave.sync', { id: 'L-1', leave_id: 'L-1', days: 2 }, 'K-1');
    assert.equal(a.receipt, b.receipt);
    await assert.rejects(() => client.action('leave.sync', { id: 'L-1' }, ''), /Idempotency/);
  } finally {
    await mock.close();
  }
});
