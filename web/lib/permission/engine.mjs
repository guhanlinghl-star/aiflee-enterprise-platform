// permission/engine —— 身份与权限最小实现：员工目录 + 角色权限 + 职责分离。
// 生产替换为 Keycloak OIDC + OpenFGA；这里只证明流程引擎不依赖硬编码身份。
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'identity', 'employees.json');
let cache = null;

export async function loadIdentity() {
  if (cache) return cache;
  const raw = JSON.parse(await readFile(FILE, 'utf8'));
  if (!raw.employees || !raw.roles) throw new Error('身份目录缺 employees/roles');
  cache = raw;
  return raw;
}

export async function employee(actor) {
  const id = String(actor || '').trim();
  const data = await loadIdentity();
  return data.employees[id] ? { id, ...data.employees[id] } : null;
}

export async function permissionsOf(actor) {
  const e = await employee(actor);
  if (!e) return [];
  const data = await loadIdentity();
  return [...new Set((e.roles || []).flatMap((r) => data.roles[r] || []))];
}

export async function can(actor, permission) {
  return (await permissionsOf(actor)).includes(permission);
}

export async function assert(actor, permission) {
  const e = await employee(actor);
  if (!e) throw new Error('未登记的员工：' + actor);
  if (!(await can(actor, permission))) throw new Error('权限不足：' + actor + ' 缺少 ' + permission);
  return e;
}
