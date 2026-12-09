// ops/health —— 运行健康：端口、平台库、试算平衡、审计链、ETL 覆盖。
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dictMod = await import('../../web/lib/ontology/dictionary.mjs');
const eventMod = await import('../../web/lib/ontology/recording.mjs');
const aiMod = await import('../../web/lib/ontology/ai-evidence.mjs');
const require_dict = () => dictMod;
const require_event = () => eventMod;
const require_ai = () => aiMod;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dbPath = resolve(ROOT, 'web/data/platform.db');
const out = { at: new Date().toISOString(), checks: {} };
let fail = 0;
const check = (name, fn) => { try { out.checks[name] = fn(); } catch (e) { out.checks[name] = { ok: false, error: e.message }; fail++; } };

check('database', () => {
  if (!existsSync(dbPath)) throw new Error('platform.db 不存在');
  return { ok: true, path: dbPath };
});

let db;
if (existsSync(dbPath)) db = new DatabaseSync(dbPath, { readOnly: true });
check('trial_balance', () => {
  const rows = db.prepare(`SELECT a.type, COALESCE(SUM(CASE WHEN l.direction='debit' THEN l.amount END),0) d,
    COALESCE(SUM(CASE WHEN l.direction='credit' THEN l.amount END),0) c FROM account a
    LEFT JOIN voucher_line l ON l.account_code=a.code GROUP BY a.code`).all();
  const d = +rows.reduce((n, r) => n + Number(r.d), 0).toFixed(2);
  const c = +rows.reduce((n, r) => n + Number(r.c), 0).toFixed(2);
  if (Math.abs(d - c) > 0.005) throw new Error(`不平：${d} vs ${c}`);
  return { ok: true, debit: d, credit: c };
});
check('audit_chain', () => {
  const rows = db.prepare('SELECT * FROM audit_log ORDER BY seq').all();
  let prev = '0'.repeat(64), broken = 0;
  for (const r of rows) {
    const h = crypto.createHash('sha256').update(prev + '|' + r.id + '|' + r.at + '|' + r.actor + '|' + r.action + '|' + r.object_type + '|' + r.object_id + '|' + r.payload_json).digest('hex');
    if (r.prev_hash !== prev || h !== r.hash) broken++;
    prev = r.hash;
  }
  if (broken) throw new Error(`${broken} 条审计记录异常`);
  return { ok: true, entries: rows.length };
});
check('audit_anchor', () => {
  const a = db.prepare('SELECT * FROM audit_anchor ORDER BY id DESC LIMIT 1').get();
  if (!a) throw new Error('没有锚点');
  return { ok: true, entries: a.entries };
});

check('dictionary', () => {
  const d = require_dict();
  const v = d.validateDictionary(d.loadDictionary());
  if (!v.ok) throw new Error(v.problems.slice(0, 2).join(' | '));
  const m = d.checkDomainMinimums(d.loadDictionary());
  if (!m.ok) throw new Error('域最小集缺失：' + JSON.stringify(m.items.filter((x) => !x.ok)));
  return { ok: true, fields: v.fields, objects: v.objects };
});
check('event_chain', () => {
  const r = require_event();
  const v = r.verifyEventChain(db);
  if (!v.ok) throw new Error(`事件链断点：${v.broken}`);
  return { ok: true, events: v.events };
});
check('ai_evidence', () => {
  const a = require_ai();
  const r = a.aiEvidenceReport(db);
  if (r.unconfirmed > 0) throw new Error(`存在未确认的 AI 建议：${r.unconfirmed}`);
  return { ok: true, invocations: r.invocations, denied: r.denied };
});

check('ontology', () => {
  const p = resolve(ROOT, 'web/data/ontology.json');
  if (!existsSync(p)) throw new Error('ontology.json 不存在');
  const onto = JSON.parse(readFileSync(p, 'utf8'));
  let bad = 0;
  for (const a of onto.axioms) {
    const row = db.prepare(a.sql).get();
    const got = Number(Object.values(row)[0]);
    if (got !== a.expect) bad++;
  }
  if (bad) throw new Error(`${bad} 条不变量违规`);
  return { ok: true, objects: onto.objects.length, axioms: onto.axioms.length };
});
check('graph_integrity', () => {
  const g = db.prepare("SELECT COUNT(*) c FROM edge").get().c;
  if (g === 0) throw new Error('图谱为空：请运行 init-platform 或 syncGraph');
  const lines = db.prepare('SELECT COUNT(*) c FROM voucher_line').get().c;
  const edges = db.prepare("SELECT COUNT(*) c FROM edge WHERE src_type='VoucherLine' AND rel='belongs_to'").get().c;
  if (edges < lines) throw new Error(`图谱漏边：分录 ${lines}，边 ${edges}`);
  return { ok: true, edges: g, voucherLineEdges: edges };
});
check('etl', () => {
  const rows = db.prepare('SELECT status, COUNT(*) c FROM etl_run GROUP BY status').all();
  const bad = rows.find((r) => r.status !== 'ok');
  if (bad) throw new Error(`ETL 异常：${bad.status} ${bad.c}`);
  return { ok: true, runs: rows.reduce((n, r) => n + r.c, 0) };
});
if (db) db.close();
out.ok = fail === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
