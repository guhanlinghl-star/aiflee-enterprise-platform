// connector-gen —— manifest → 生成客户端；--check 只校验不写。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateClient } from '../lib/connector/codegen.mjs';
import { validateManifest } from '../lib/connector/manifest.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const DATA = resolve(ROOT, 'web/data/connectors');
const OUT = resolve(ROOT, 'web/generated/connectors');
const check = process.argv.includes('--check');
const files = readFileSync(DATA + '/attendance.json', 'utf8');
const list = [JSON.parse(files)];
let bad = 0;
for (const m of list) {
  const v = validateManifest(m, m.connector);
  if (!v.ok) { console.error('INVALID', m.connector, v.errors); bad++; continue; }
  const code = generateClient(m);
  const dest = resolve(OUT, m.connector, 'client.mjs');
  if (check) {
    if (!existsSync(dest) || readFileSync(dest, 'utf8') !== code) { console.error('STALE', dest); bad++; }
    else console.log('OK', m.connector);
  } else {
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, code);
    console.log('GEN', dest);
  }
}
process.exit(bad ? 1 : 0);
