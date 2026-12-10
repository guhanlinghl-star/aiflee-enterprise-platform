// chassis-check —— Node 侧调用 Rust 内核做双跑比对：同一输入两侧结论必须一致。
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadDatasets } from '../lib/dataset/registry.mjs';
import { loadObjects } from '../lib/object/registry.mjs';

import { fileURLToPath } from 'node:url';
const RELEASE = '/Users/ghl/Projects/AI工作台/target/release/wb-chassis';
const DEBUG = '/Users/ghl/Projects/AI工作台/target/debug/wb-chassis';
const BIN = process.env.WB_CHASSIS || (existsSync(RELEASE) ? RELEASE : DEBUG);
const DS = fileURLToPath(new URL('../data/datasets/', import.meta.url));
const OBJ = fileURLToPath(new URL('../data/objects/', import.meta.url));

let rust;
try {
  const raw = execFileSync(BIN, ['all', DS, OBJ, '--json'], { encoding: 'utf8' });
  rust = JSON.parse(raw);
} catch (e) {
  if (e.stdout) {
    try { rust = JSON.parse(e.stdout); } catch {}
  }
  if (!rust) { console.error('RUST 调用失败：', e.message); process.exit(2); }
}

const ds = await loadDatasets();
const obj = await loadObjects();
const nodeFail = ds.filter((x) => !x.validation.ok).length + obj.filter((x) => !x.validation.ok).length;
const rustFail = rust.fail;
const nodePass = ds.length + obj.length - nodeFail;

console.log(`NODE pass=${nodePass} fail=${nodeFail} (datasets=${ds.length} objects=${obj.length})`);
console.log(`RUST pass=${rust.pass} fail=${rust.fail}`);
const agree = nodeFail === rustFail;
console.log(agree ? 'PASS 双跑一致' : 'FAIL 双跑不一致（契约/对象规则漂移）');
process.exit(agree ? 0 : 1);
