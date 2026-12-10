// data/fix-time —— 按时间真实性检查结果修正越界日期（幂等、可复跑）。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'));
db.exec('PRAGMA journal_mode=WAL'); db.exec('PRAGMA synchronous=OFF');
const TODAY = process.env.AIFLEE_TODAY || '2026-12-07';
const res = {};

db.exec('BEGIN');
// 1) 凭证日期不越过今天
res.voucherClamped = db.prepare("UPDATE voucher SET voucher_date=? WHERE voucher_date > ?").run(TODAY, TODAY).changes;
db.exec('COMMIT');

// 2) 日报日期不早于入职：改为入职日或当天（并保证 <= 今天）
db.exec('BEGIN');
res.dailyFixed = db.prepare(`UPDATE co_daily_report SET work_date = max((SELECT hire_date FROM employee e WHERE e.employee_id=co_daily_report.employee_id), '2024-01-01')
  WHERE work_date < (SELECT hire_date FROM employee e WHERE e.employee_id=co_daily_report.employee_id)`).run().changes;
res.dailyClamped = db.prepare('UPDATE co_daily_report SET work_date=? WHERE work_date > ?').run(TODAY, TODAY).changes;
db.exec('COMMIT');

// 3) 删除周末考勤（真实公司不发周末打卡），保留工作日
db.exec('BEGIN');
res.weekendRemoved = db.prepare("DELETE FROM co_attendance WHERE CAST(strftime('%w', work_date) AS INTEGER) IN (0,6)").run().changes;
db.exec('COMMIT');

// 4) 工单关闭不早于开启（顺延 1 天）
db.exec('BEGIN');
res.ticketFixed = db.prepare("UPDATE co_ticket SET closed_at = date(opened_at, '+1 day') WHERE closed_at IS NOT NULL AND closed_at < opened_at").run().changes;
res.ticketFuture = db.prepare('UPDATE co_ticket SET opened_at=? WHERE opened_at > ?').run(TODAY, TODAY).changes;
db.exec('COMMIT');

// 5) 故障恢复不早于发生（+1 小时）
db.exec('BEGIN');
res.incidentFixed = db.prepare("UPDATE co_incident SET resolved_at = datetime(started_at, '+1 hour') WHERE resolved_at < started_at").run().changes;
db.exec('COMMIT');

// 6) 项目结束不早于开始（交换）
db.exec('BEGIN');
res.projectSwapped = db.prepare(`UPDATE co_project_initiative SET started_at = ended_at, ended_at = started_at WHERE ended_at < started_at`).run().changes;
res.projectClamped = db.prepare('UPDATE co_project_initiative SET started_at=? WHERE started_at > ?').run(TODAY, TODAY).changes;
db.exec('COMMIT');

// 7) 验收晚于项目开始（+30 天）
db.exec('BEGIN');
res.acceptFixed = db.prepare(`UPDATE co_acceptance SET accepted_at = date((SELECT started_at FROM co_project_initiative p WHERE p.project_id=co_acceptance.project_id), '+30 day')
  WHERE accepted_at < (SELECT started_at FROM co_project_initiative p WHERE p.project_id=co_acceptance.project_id)`).run().changes;
res.acceptClamped = db.prepare('UPDATE co_acceptance SET accepted_at=? WHERE accepted_at > ?').run(TODAY, TODAY).changes;
db.exec('COMMIT');

// 8) 数字人会话不越过今天
db.exec('BEGIN');
res.dhClamped = db.prepare('UPDATE co_dh_session SET work_date=? WHERE work_date > ?').run(TODAY, TODAY).changes;
res.dhTurnClamped = db.prepare(`UPDATE co_dh_turn SET at = ? || substr(at, 11) WHERE at > ? || 'T23:59:59Z'`).run(TODAY, TODAY).changes;
db.exec('COMMIT');

console.log(JSON.stringify(res, null, 1));
