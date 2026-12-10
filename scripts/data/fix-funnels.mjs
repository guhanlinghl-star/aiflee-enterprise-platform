// data/fix-funnels —— 让招聘漏斗符合真实递减（applied > screened > interview > offer > hired），校招同理。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'));
db.exec('PRAGMA journal_mode=WAL');
const cands = db.prepare('SELECT candidate_id FROM candidate ORDER BY candidate_id').all().map((c) => c.candidate_id);
const upd = db.prepare('UPDATE candidate SET stage=? WHERE candidate_id=?');
db.exec('BEGIN');
let i = 0;
const total = cands.length;               // 50,000
const screened = Math.round(total * 0.62);
const interviewed = Math.round(screened * 0.55);
const offered = Math.round(interviewed * 0.34);
const hired = Math.round(offered * 0.72);
for (const id of cands) {
  const s = i < hired ? 'hired' : i < offered ? 'offer' : i < interviewed ? 'interview' : i < screened ? 'screened' : i < total * 0.88 ? 'rejected' : 'applied';
  upd.run(s, id); i++;
}
db.exec('COMMIT');

// 校招：offer 数 = 投递 × 5–15%
const ev = db.prepare('SELECT id, applicants, offers FROM campus_event').all();
const updE = db.prepare('UPDATE campus_event SET offers=? WHERE id=?');
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
for (const e of ev) updE.run(Math.round(e.applicants * (0.05 + rnd() * 0.1)), e.id);
// 校招候选人阶段同比例
const cc = db.prepare('SELECT id FROM campus_candidate ORDER BY id').all().map((c) => c.id);
const updC = db.prepare('UPDATE campus_candidate SET stage=? WHERE id=?');
db.exec('BEGIN');
let k = 0;
for (const id of cc) { const s = k < cc.length * 0.08 ? 'hired' : k < cc.length * 0.2 ? 'offer' : k < cc.length * 0.45 ? 'interview' : k < cc.length * 0.7 ? 'screened' : 'applied'; updC.run(s, id); k++; }
db.exec('COMMIT');
const g = (q) => db.prepare(q).all();
console.log(JSON.stringify({ funnel: g('SELECT stage, COUNT(*) c FROM candidate GROUP BY stage'), campus: g('SELECT stage, COUNT(*) c FROM campus_candidate GROUP BY stage'), events: g('SELECT school, applicants, offers FROM campus_event ORDER BY applicants DESC LIMIT 3') }, null, 1));
