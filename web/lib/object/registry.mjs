// object/registry —— 企业对象注册表：ObjectType、字段、关系、Owner、SoR、版本。
import { readFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'objects');
const TYPE = /^[A-Z][A-Za-z0-9]+$/;
const FIELD_TYPES = ['string', 'number', 'integer', 'boolean', 'date', 'datetime', 'object', 'array'];
const CARD = ['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many'];

export function validateObject(o, file = '') {
  const errors = [];
  const e = (m) => errors.push((file ? file + ': ' : '') + m);
  if (!o || !TYPE.test(o.objectType || '')) e('objectType 必须大驼峰');
  if (!o.name) e('name 必填');
  if (!o.ownerDomain) e('ownerDomain 必填');
  if (!o.systemOfRecord) e('systemOfRecord 必填');
  if (!/^\d+\.\d+\.\d+$/.test(o.schemaVersion || '')) e('schemaVersion 必须 semver');
  if (!Array.isArray(o.lifecycle) || !o.lifecycle.length) e('lifecycle 不能为空');
  const names = new Set();
  for (const f of o.fields || []) {
    if (!f.name || names.has(f.name)) e('字段名为空或重复：' + f.name);
    names.add(f.name);
    if (!FIELD_TYPES.includes(f.type)) e('字段类型非法：' + f.name);
  }
  for (const r of o.relations || []) {
    if (!r.name || !r.target) e('关系缺 name/target');
    if (!CARD.includes(r.cardinality)) e('关系基数非法：' + r.name);
  }
  if (!o.access || !Array.isArray(o.access.read) || !Array.isArray(o.access.write)) e('access.read/write 必填');
  return { ok: errors.length === 0, errors };
}

export async function loadObjects() {
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    const def = JSON.parse(await readFile(join(DIR, f), 'utf8'));
    out.push({ file: f, definition: def, validation: validateObject(def, f) });
  }
  return out;
}
