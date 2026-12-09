// connector/manifest —— 连接器声明校验：只允许登记过的对象/动作，禁止明文密钥与内联 URL。
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'connectors');
const SAFE = /^[a-z][a-z0-9_.-]{1,40}$/;

export function validateManifest(m, file = '') {
  const errors = [];
  const e = (msg) => errors.push((file ? file + ': ' : '') + msg);
  if (!m || !SAFE.test(m.connector || '')) e('connector 必须是 [a-z0-9_.-]');
  if (!/^\d+\.\d+\.\d+$/.test(m.version || '')) e('version 必须是 semver');
  if (!m.baseUrl || !/^https?:\/\//.test(m.baseUrl)) e('baseUrl 必须是 http(s)');
  if (!m.auth || !['oauth2', 'apiKey', 'basic', 'mtls'].includes(m.auth.type)) e('auth.type 必须是 oauth2/apiKey/basic/mtls');
  if (m.auth && m.auth.type === 'apiKey' && !m.auth.secretRef) e('apiKey 必须用 secretRef，不能明文');
  if (m.auth && (m.auth.apiKey || m.auth.password || m.auth.token)) e('禁止在 manifest 写明文密钥');
  if (!m.objects || !Object.keys(m.objects).length) e('objects 不能为空');
  if (!m.actions || !Object.keys(m.actions).length) e('actions 不能为空');
  for (const [name, a] of Object.entries(m.actions || {})) {
    if (!SAFE.test(name)) e('action 名非法：' + name);
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(a.method)) e(name + ' method 非法');
    if (!a.path || !a.path.startsWith('/')) e(name + ' path 必须以 / 开头');
    if (!a.idempotency) e(name + ' 必须声明 idempotency');
  }
  if (!m.tests || !m.tests.contract || !m.tests.contract.length) e('tests.contract 不能为空');
  if (!m.rateLimit || !m.rateLimit.qps) e('rateLimit.qps 必填');
  return { ok: errors.length === 0, errors };
}

export async function loadManifests() {
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    const m = JSON.parse(await readFile(join(DIR, f), 'utf8'));
    out.push({ file: f, manifest: m, validation: validateManifest(m, f) });
  }
  return out;
}
