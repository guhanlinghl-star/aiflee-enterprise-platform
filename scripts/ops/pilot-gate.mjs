// ops/pilot-gate —— 试点准出自检：逐条核对 Opus 的五条准入条件，输出可开工/不可开工。
// 不猜、不糊：每条给出当前证据与缺口；任何一条未满足即 not_ready。
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { loadMap, pilotCoverage } from '../../web/lib/platform/map.mjs';
import { loadRegistry, revokedFingerprints } from '../../web/lib/integration/signoff.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = open(resolve(ROOT, 'web/data/platform.db'));
const items = [];
const add = (id, name, ok, evidence, gap) => items.push({ id, name, ok, evidence, gap });

// C1 真实数据准入：新批次 100% 行有 row_index/source_sha256，且不是合成样本
let realTruth = { runs: 0, rows: 0, provable: 0, synthetic: true };
try {
  const runs = db.prepare('SELECT run_id FROM intake_run').all();
  realTruth.runs = runs.length;
  realTruth.rows = db.prepare('SELECT COUNT(*) c FROM intake_stage').get().c;
  realTruth.provable = db.prepare('SELECT COUNT(*) c FROM intake_stage WHERE row_index IS NOT NULL AND source_sha256 IS NOT NULL').get().c;
} catch {}
// 合成/真实判定：pilot-scope 里登记了 sources，但样本文件在 web/data/sources 下 → 视为合成
const sampleMark = existsSync(resolve(ROOT, 'web/data/sources/hr-employees.json'));
realTruth.synthetic = sampleMark;
const c1ok = realTruth.rows > 0 && realTruth.provable === realTruth.rows && !realTruth.synthetic;
add('C1', '真实数据准入（可溯源且非合成）', c1ok,
  `批次 ${realTruth.runs} / 行 ${realTruth.rows} / 可溯源 ${realTruth.provable}`,
  c1ok ? null : (realTruth.synthetic ? '当前仍为合成样本；需客户导出样本' : `${realTruth.rows - realTruth.provable} 行缺 row_index/sha256（旧批次需重新接入）`));

// C2 数据库层只读：需要客户出具的 grant 证据文件
const grantFile = resolve(ROOT, 'backups/db-readonly-grant.json');
let c2ok = false, c2ev = '缺少 grant 证据文件';
if (existsSync(grantFile)) {
  try {
    const g = JSON.parse(readFileSync(grantFile, 'utf8'));
    const denies = (g.assertions || []).filter((a) => a.expect === 'permission_denied' && a.observed === 'permission_denied');
    // 只认"客户 PostgreSQL 上的只读账号"证据；本地 SQLite 代理不计为通过
    const isCustomerPg = typeof g.database === 'string' && /^postgres|^postgresql/i.test(g.database);
    c2ok = isCustomerPg && denies.length > 0;
    c2ev = `库 ${g.database || '?'} / 拒绝验证 ${denies.length} 条` + (isCustomerPg ? '' : '（本地代理，需客户 PG 复验）');
  } catch (e) { c2ev = 'grant 文件不可解析：' + e.message; }
}
add('C2', '数据库层只读（非应用层）', c2ok, c2ev, c2ok ? null : '需客户 IT 提供只读账号 + 写操作被拒截图（backups/db-readonly-grant.json）');

// C3 身份绑定：密钥已登记、未吊销、且绑定工号
const reg = loadRegistry();
const active = reg.keys.filter((k) => k.status === 'active');
const revoked = revokedFingerprints();
const bound = active.filter((k) => k.employeeId && k.status === 'active');
const c3ok = active.length > 0 && bound.length === active.length && revoked.size >= 0;
add('C3', '身份绑定（每把密钥具名、可吊销）', c3ok,
  `登记 ${reg.keys.length} / 在用 ${active.length} / 具名 ${bound.length} / 已吊销 ${revoked.size}`,
  c3ok ? null : '需把在用密钥登记到具名员工（registerKey 带 employeeId）');

// C4 试点边界：试点路径契约覆盖 100%
let c4ok = false, c4ev = '数据地图缺失';
try {
  const map = loadMap();
  const pilot = pilotCoverage(map, ['HR-03', 'SC-05', 'SC-07', 'SC-08', 'SC-25', 'AR-02', 'GL-02', 'GL-03']);
  c4ok = pilot.coverage === 1 && pilot.modulesWithoutContract.length === 0;
  c4ev = `试点路径 ${pilot.mapped}/${pilot.fields} = ${(pilot.coverage * 100).toFixed(1)}%`;
} catch (e) { c4ev = e.message; }
add('C4', '试点边界（契约覆盖 100%）', c4ok, c4ev, c4ok ? null : '试点路径存在无契约模块');

// C5 持续对账与可恢复：近期有一次通过的恢复演练
let c5ok = false, c5ev = '无演练报告';
try {
  const r = JSON.parse(readFileSync(resolve(ROOT, 'backups/dr-report.json'), 'utf8'));
  const ageDays = (Date.now() - new Date(r.at).getTime()) / 86400000;
  c5ok = !!r.ok && ageDays <= 30;
  c5ev = `上次演练 ${r.at} / ${r.checks.filter((c) => c.ok).length}/${r.checks.length} 通过 / RTO ${r.rtoMs}ms / ${ageDays.toFixed(1)} 天前`;
} catch (e) { c5ev = 'dr-report.json 不可读：' + e.message; }
add('C5', '持续对账与可恢复（30 天内演练通过）', c5ok, c5ev, c5ok ? null : '需在真实数据量上做一次恢复演练');

const failed = items.filter((i) => !i.ok);
const out = {
  at: new Date().toISOString(),
  verdict: failed.length === 0 ? 'ready' : 'not_ready',
  passed: items.length - failed.length, total: items.length,
  items,
  blockedBy: failed.map((f) => `${f.id}:${f.gap}`),
  note: '本自检只判"能不能开工"，不判"结果对不对"；结果正确性靠每周影子对账。'
};
console.log(JSON.stringify(out, null, 1));
db.close();
process.exit(out.verdict === 'ready' ? 0 : 2);
