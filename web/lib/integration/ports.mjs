// integration/ports —— 外部件端口注册表：只描述"怎么连、许可边界、就绪判据"，不做内嵌。
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const CAT = resolve(HERE, '..', '..', 'data', 'integrations', 'catalog.json');

export function catalog() { return JSON.parse(readFileSync(CAT, 'utf8')); }

/** 就绪判据：只看环境配置是否齐，不看"以为能连"。 */
const ENV = {
  postiz: ['AIFLEE_POSTIZ_URL', 'AIFLEE_POSTIZ_KEY'],
  zulip: ['AIFLEE_ZULIP_URL', 'AIFLEE_ZULIP_TOKEN'],
  jitsi: ['AIFLEE_JITSI_URL'],
  keycloak: ['AIFLEE_OIDC_ISSUER', 'AIFLEE_OIDC_CLIENT_ID', 'AIFLEE_OIDC_CLIENT_SECRET'],
  openfga: ['AIFLEE_OPENFGA_URL'],
  opa: ['AIFLEE_OPA_URL'],
  immudb: ['AIFLEE_IMMUDB_URL'],
  kimai: ['AIFLEE_KIMAI_URL', 'AIFLEE_KIMAI_TOKEN'],
};

export function readiness(env = process.env) {
  const items = catalog().items.map((it) => {
    const need = ENV[it.id] || [];
    const ready = need.length > 0 && need.every((k) => !!env[k]);
    return { id: it.id, license: it.license, status: ready ? 'ready' : it.status, need, isolation: it.isolation };
  });
  return { items, ready: items.filter((x) => x.status === 'ready').length, total: items.length };
}

/** 许可边界检查：AGPL 组件不得出现在本仓源码树（只能通过 HTTP 调用）。 */
export function licenseGuard({ files = [], agplIds = ['postiz', 'kimai'] } = {}) {
  const violations = files.filter((f) => agplIds.some((id) => f.toLowerCase().includes(id)));
  return { ok: violations.length === 0, violations, rule: 'AGPL 只允许独立部署 + HTTP 适配，禁止拷贝源码/内嵌依赖' };
}
