// data/check-time —— 时间真实性检查：未来日期、期间越界、入职早于活动、周末打卡、闭环倒挂。
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'), { readOnly: true });
const TODAY = process.env.AIFLEE_TODAY || '2026-12-07';
const q = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch (e) { return { err: e.message }; } };
const checks = [];
const add = (id, name, actual, ok, note = '') => checks.push({ id, name, actual: String(actual), ok, note });

const maxV = q("SELECT MAX(voucher_date) d FROM voucher").d;
add('T1', '凭证日期不超过今天', maxV, maxV <= TODAY, `max=${maxV} today=${TODAY}`);
const badPeriod = q("SELECT COUNT(*) c FROM voucher WHERE substr(voucher_date,1,7) <> period").c;
add('T2', '凭证日期落在所属期间内', badPeriod, badPeriod === 0, 'date 与 period 一致');

const maxPay = q('SELECT MAX(period) p FROM co_payroll_run').p;
add('T3', '薪酬期间不超过今天所在月', maxPay, maxPay <= TODAY.slice(0, 7), `max=${maxPay}`);

const futureHire = q("SELECT COUNT(*) c FROM employee WHERE hire_date > ?", TODAY).c;
add('T4', '入职日期不在未来', futureHire, futureHire === 0);

const earlyHire = q("SELECT COUNT(*) c FROM co_daily_report r JOIN employee e ON e.employee_id=r.employee_id WHERE r.work_date < e.hire_date").c;
add('T5', '日报日期晚于入职日期', earlyHire, earlyHire === 0);

const weekend = q(`SELECT COUNT(*) c FROM co_attendance WHERE CAST(strftime('%w', work_date) AS INTEGER) IN (0,6)`).c;
add('T6', '考勤日期不含周末', weekend, weekend === 0, 'strftime %w 0/6 = 周日/周六');

const badAtt = q("SELECT COUNT(*) c FROM co_attendance WHERE substr(at,1,10) <> work_date").c;
add('T7', '打卡时间与工作日一致', badAtt, badAtt === 0);

const openAfter = q("SELECT COUNT(*) c FROM co_ticket WHERE closed_at IS NOT NULL AND closed_at < opened_at").c;
add('T8', '工单关闭不早于开启', openAfter, openAfter === 0);

const incRev = q("SELECT COUNT(*) c FROM co_incident WHERE resolved_at < started_at").c;
add('T9', '故障恢复不早于发生', incRev, incRev === 0);

const projOrder = q("SELECT COUNT(*) c FROM co_project_initiative WHERE ended_at < started_at").c;
add('T10', '项目结束不早于开始', projOrder, projOrder === 0);

const accOrder = q("SELECT COUNT(*) c FROM co_acceptance a JOIN co_project_initiative p ON p.project_id=a.project_id WHERE a.accepted_at < p.started_at").c;
add('T11', '验收晚于项目开始', accOrder, accOrder === 0);

const billOut = q("SELECT COUNT(*) c FROM co_billing WHERE period > ?", TODAY.slice(0, 7)).c;
add('T12', '账单期间不超过当前月', billOut, billOut === 0);

const futDh = q("SELECT COUNT(*) c FROM co_dh_session WHERE work_date > ?", TODAY).c;
add('T13', '数字人会话日期不在未来', futDh, futDh === 0);

const out = { at: new Date().toISOString(), today: TODAY, checks, passed: checks.filter((c) => c.ok).length, total: checks.length };
writeFileSync(resolve(ROOT, 'backups/check-time.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
