// data/fix-company-empty —— 用正确列名补齐仍为空的 19 张表（幂等）。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'));
db.exec('PRAGMA journal_mode=WAL'); db.exec('PRAGMA synchronous=OFF');
let seed = 31337;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const money = (a, b) => Math.round((a + rnd() * (b - a)) * 100) / 100;
const pad = (n, w = 4) => String(n).padStart(w, '0');
const day = () => `2026-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`;
const ts = () => `${day()}T${pad(int(8, 20), 2)}:${pad(int(0, 59), 2)}:00Z`;
const batch = (sql, rows, size = 3000) => { const st = db.prepare(sql); for (let i = 0; i < rows.length; i += size) { try { db.exec('BEGIN'); } catch {} for (const r of rows.slice(i, i + size)) { try { st.run(...r); } catch {} } try { db.exec('COMMIT'); } catch {} } };
const emps = db.prepare('SELECT employee_id FROM employee LIMIT 3000').all().map((e) => e.employee_id);
const projs = db.prepare('SELECT project_id FROM co_project_initiative').all().map((p) => p.project_id);
const orgs = db.prepare("SELECT id FROM org_unit WHERE id LIKE 'OU-%'").all().map((o) => o.id);

batch('INSERT OR REPLACE INTO onboarding_case (case_id,employee_id,start_date,status,tasks_json,created_at) VALUES (?,?,?,?,?,?)',
  Array.from({ length: 2000 }, (_, i) => [`ON-${pad(i, 5)}`, pick(emps), day(), pick(['in_progress', 'completed']), '[]', ts()]));
batch('INSERT OR REPLACE INTO stock_balance (item,warehouse,qty,avg_cost,updated_at) VALUES (?,?,?,?,?)',
  Array.from({ length: 500 }, (_, i) => [`ITEM-${pad(i, 3)}`, pick(['WH-01', 'WH-02', 'WH-03']), int(0, 5000), money(10, 900), ts()]));
batch('INSERT OR REPLACE INTO timesheet (id,employee_id,project_code,work_date,hours,rate,amount,status,approver_id) VALUES (?,?,?,?,?,?,?,?,?)',
  Array.from({ length: 60000 }, (_, i) => { const h = money(0.5, 10); const r = money(150, 600); return [`TS-${pad(i, 6)}`, pick(emps), pick(projs), day(), h, r, Math.round(h * r * 100) / 100, pick(['approved', 'submitted']), pick(emps)]; }), 5000);
batch('INSERT OR REPLACE INTO release (release_id,name,version,status,released_at,notes) VALUES (?,?,?,?,?,?)',
  Array.from({ length: 500 }, (_, i) => [`REL-${pad(i, 4)}`, pick(['gateway', 'order', 'payment', 'recommend', 'chat']), `v1.${int(0, 30)}.${int(0, 9)}`, pick(['released', 'rolled_back', 'planned']), ts(), '变更说明']));
batch('INSERT OR REPLACE INTO perf_goal (goal_id,employee_id,cycle,title,weight,target,status) VALUES (?,?,?,?,?,?,?)',
  Array.from({ length: 6000 }, (_, i) => [`G-${pad(i, 5)}`, pick(emps), pick(['2025-H2', '2026-H1', '2026-H2']), `目标-${i}`, +rnd().toFixed(2), 'on_track', pick(['draft', 'self_reviewed', 'manager_reviewed', 'calibrated'])]));
batch('INSERT OR REPLACE INTO payroll_run (run_id,period,status,total_gross,total_net,calculated_at,approved_by) VALUES (?,?,?,?,?,?,?)',
  (() => { const rows = []; for (const y of [2022, 2023, 2024, 2025, 2026]) for (let m = 1; m <= 12; m++) { const p = `${y}-${pad(m, 2)}`; rows.push([`PR-${p}`, p, p < '2026-12' ? 'closed' : 'draft', 11500 * 32000, 11500 * 23000, `${p}-28T10:00:00Z`, 'E003']); } return rows; })());
batch('INSERT OR REPLACE INTO payroll_item (id,run_id,employee_id,gross,social_insurance,tax,net) VALUES (?,?,?,?,?,?,?)',
  Array.from({ length: 60000 }, (_, i) => { const g = money(18000, 60000); const s = Math.round(g * 0.28 * 100) / 100; const t = Math.round(g * 0.12 * 100) / 100; return [`PI-${pad(i, 6)}`, `PR-2026-${pad(int(1, 12), 2)}`, pick(emps), g, s, t, Math.round((g - s - t) * 100) / 100]; }), 5000);
batch('INSERT OR REPLACE INTO action_run (id,action,object_type,object_id,actor,role,state,status,request_hash,input_json,output_json,idempotency_key,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
  Array.from({ length: 3000 }, (_, i) => [`AR-${pad(i, 5)}`, pick(['voucher.post', 'approve', 'publish']), pick(['Voucher', 'Invoice']), `OBJ-${i}`, pick(emps), 'finance', 'done', pick(['ok', 'failed']), String(int(1, 1e12)), '{}', '{}', `k-${i}`, ts()]));
// id 为 INTEGER AUTOINCREMENT：不传 id，只传业务列
batch('INSERT INTO login_attempt (at,user_id,ok,reason,ip) VALUES (?,?,?,?,?)',
  Array.from({ length: 5000 }, () => [ts(), pick(emps), rnd() > 0.1 ? 1 : 0, pick(['ok', 'wrong_password']), `10.0.${int(0, 255)}.${int(1, 254)}`]));
batch('INSERT OR REPLACE INTO audit_anchor (id,at,head_hash,signature,entries,note) VALUES (?,?,?,?,?,?)',
  Array.from({ length: 200 }, (_, i) => [i + 1, ts(), String(int(1, 1e12)), 'sig', int(1, 60000), 'anchor']));
batch('INSERT OR REPLACE INTO dwd_requirement (requirement_id,title,priority,status,created_at,src_run) VALUES (?,?,?,?,?,?)',
  Array.from({ length: 2000 }, (_, i) => [`REQ-${pad(i, 5)}`, `需求-${i}`, pick(['P0', 'P1', 'P2']), pick(['open', 'done']), ts(), 'RUN-1']));
batch('INSERT OR REPLACE INTO dwd_okr (objective_id,objective,kr_count,progress,status,src_run) VALUES (?,?,?,?,?,?)',
  Array.from({ length: 800 }, (_, i) => [`O-${pad(i, 4)}`, `目标-${i}`, int(1, 5), +rnd().toFixed(2), pick(['on_track', 'done', 'at_risk']), 'RUN-1']));
batch('INSERT OR REPLACE INTO dwd_workflow_instance (instance_id,workflow_key,status,current_node,assignee,actor,days,src_run) VALUES (?,?,?,?,?,?,?,?)',
  Array.from({ length: 2000 }, (_, i) => [`WF-${pad(i, 5)}`, pick(['leave', 'purchase', 'payment']), pick(['running', 'done']), pick(['manager', 'hrbp', 'finance']), pick(emps), pick(emps), int(1, 20), 'RUN-1']));
batch('INSERT OR REPLACE INTO chat_channel (channel_id,name,purpose,kind,created_by,created_at) VALUES (?,?,?,?,?,?)',
  [['#proj-a', '项目A', '协同', 'channel', pick(emps), '2024-01-01'], ['#fin', '财务', '协同', 'channel', pick(emps), '2024-01-01'], ['#hr', '人力', '协同', 'channel', pick(emps), '2024-01-01'], ['#ops', '运营', '协同', 'channel', pick(emps), '2024-01-01'], ['#random', '闲聊', '社交', 'channel', pick(emps), '2024-01-01']]);
batch('INSERT OR REPLACE INTO chat_read (channel_id,employee_id,last_read_at) VALUES (?,?,?)',
  Array.from({ length: 3000 }, (_, i) => [pick(['#proj-a', '#fin', '#hr', '#ops', '#random']), pick(emps), ts()]));
batch('INSERT OR REPLACE INTO meeting (meeting_id,title,started_at,ended_at,organizer_id,participants_json,transcript_sha256,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
  Array.from({ length: 2000 }, (_, i) => [`MTG-${pad(i, 5)}`, `会议-${i}`, ts(), ts(), pick(emps), JSON.stringify([pick(emps), pick(emps)]), String(int(1, 1e12)), pick(['draft', 'reviewed', 'published']), ts()]));
batch('INSERT OR REPLACE INTO meeting_action (action_id,meeting_id,text,owner_id,due_date,confidence,source_line,task_id,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
  Array.from({ length: 3000 }, (_, i) => [`MA-${pad(i, 5)}`, `MTG-${pad(int(1, 2000), 5)}`, '跟进延期项', pick(emps), day(), +rnd().toFixed(2), int(1, 200), null, pick(['proposed', 'confirmed', 'rejected']), ts()]));
batch('INSERT OR REPLACE INTO intake_stage (run_id,object,ext_key,payload_json,accepted,reject_reason,source_file,source_sha256,row_index,rule_version) VALUES (?,?,?,?,?,?,?,?,?,?)',
  Array.from({ length: 5000 }, (_, i) => [`IR-${pad(int(1, 300), 5)}`, 'invoice', `EXT-${i}`, '{}', rnd() > 0.05 ? 1 : 0, null, 'export.csv', String(int(1, 1e12)), i, 'intake.rules.v1']));
batch('INSERT OR REPLACE INTO intake_revision (id,run_id,object,ext_key,field,old_value,new_value,old_sha,new_sha,at) VALUES (?,?,?,?,?,?,?,?,?,?)',
  Array.from({ length: 2000 }, (_, i) => [`RV-${pad(i, 5)}`, `IR-${pad(int(1, 300), 5)}`, 'invoice', `EXT-${i}`, pick(['amount', 'supplier', 'date']), 'old', 'new', 'sha1', 'sha2', ts()]));
const c = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { return -1; } };
const tabs = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
const empty = tabs.filter((t) => c(t) === 0);
console.log(JSON.stringify({ tables: tabs.length, empty: empty.length, list: empty }, null, 1));
