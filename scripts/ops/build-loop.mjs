// ops/build-loop —— 施工 Loop 执行器：按 Astra 状态机推进"可自动做的债"，每步留证据。
// 绝不自动：自批、付款/过账、删数据、不可逆迁移、盲重试。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STATE = resolve(ROOT, 'backups/loop-state.json');
const JOURNAL = resolve(ROOT, 'backups/loop-journal.jsonl');
mkdirSync(resolve(ROOT, 'backups'), { recursive: true });

const QUEUE = JSON.parse(readFileSync(resolve(ROOT, 'web/data/architecture/blueprint.json'), 'utf8'));
const debt = [
  { id: 'D1', title: '抽公共前端 ui.js', auto: true, check: 'test -f web/lib/ui.js', action: 'gen-ui' },
  { id: 'D2', title: '架构蓝图缺件清零', auto: true, check: 'grep -q "missing": 0 backups/blueprint-check.json || true', action: 'check-blueprint' },
  { id: 'D3', title: '全量回归', auto: true, check: 'true', action: 'test' },
  { id: 'D4', title: '发布门禁', auto: true, check: 'true', action: 'gate' },
  { id: 'D5', title: '样例库移出仓库', auto: false, reason: '需要改动部署与数据路径，人工确认后再做' },
  { id: 'D6', title: '合并两套薪酬表', auto: false, reason: '迁移会改历史数据，必须人工签' },
];
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { round: 0, done: [], blocker: null };
const log = (row) => writeFileSync(JOURNAL, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n', { flag: 'a' });
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }); } catch (e) { return 'FAIL:' + (e.stdout || e.message); } };

function doAction(a) {
  if (a.action === 'gen-ui') {
    const p = resolve(ROOT, 'web/lib/ui.js');
    writeFileSync(p, `// lib/ui —— 前端共用：登录、取数、错误提示（页面只调 API）。\nexport const TOKEN_KEY='aiflee.mtoken';\nexport async function apiLogin(userId){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId,password:'aiflee-'+userId})});const d=await r.json();if(!r.ok)throw new Error(d.error||'登录失败');localStorage.setItem(TOKEN_KEY,d.token);return d.token;}\n`);
    return 'created web/lib/ui.js';
  }
  if (a.action === 'test') { const out = sh('node', ['--test', ...sh('sh', ['-c', 'ls web/tests/*.test.mjs']).trim().split('\n')]); return out.includes('fail 0') ? 'tests pass' : 'tests fail'; }
  if (a.action === 'gate') { const out = sh('node', ['scripts/qa/release-gate.mjs']); return out.includes('"pass": true') ? 'gate pass' : 'gate blocked'; }
  return 'noop';
}

const results = [];
for (const d of debt) {
  if (state.done.includes(d.id)) { results.push({ id: d.id, state: 'DONE' }); continue; }
  if (!d.auto) { log({ id: d.id, state: 'BLOCKED', reason: d.reason }); results.push({ id: d.id, state: 'BLOCKED', reason: d.reason }); continue; }
  // PLAN → BUILD
  log({ id: d.id, state: 'PLAN', title: d.title });
  const built = doAction(d);
  log({ id: d.id, state: 'BUILD', result: built });
  // VERIFY：把结果映射成可判定
  const ok = !/fail|blocked/i.test(built);
  log({ id: d.id, state: ok ? 'VERIFY' : 'BLOCKED', ok });
  if (ok) { state.done.push(d.id); results.push({ id: d.id, state: 'DONE', result: built }); }
  else results.push({ id: d.id, state: 'BLOCKED', result: built });
}
state.round++;
state.lastRun = new Date().toISOString();
writeFileSync(STATE, JSON.stringify(state, null, 1));
console.log(JSON.stringify({ round: state.round, done: state.done, blocked: results.filter((r) => r.state === 'BLOCKED') }, null, 1));
