// hr/leave —— 请假：移动端一键提交、额度校验、审批链（经理→HRBP 超 3 天）、余额回写。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';

const now = () => new Date().toISOString();
const day = () => now().slice(0, 10);
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS leave_balance2 (
    employee_id TEXT NOT NULL, leave_type TEXT NOT NULL, year INTEGER NOT NULL,
    entitled REAL NOT NULL, used REAL NOT NULL DEFAULT 0, PRIMARY KEY (employee_id, leave_type, year))`,
  `CREATE TABLE IF NOT EXISTS leave_flow (
    leave_id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, leave_type TEXT NOT NULL,
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, days REAL NOT NULL, reason TEXT,
    status TEXT NOT NULL CHECK (status IN ('submitted','manager_approved','hrbp_approved','approved','rejected','cancelled')),
    need_hrbp INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, decided_at TEXT)`,
];

export function seedBalances(db, { year = 2026, entitled = 15 } = {}) {
  for (const d of DDL) db.exec(d);
  const emps = db.prepare("SELECT employee_id FROM employee WHERE status IN ('active','probation')").all();
  const ins = db.prepare('INSERT OR IGNORE INTO leave_balance2 (employee_id,leave_type,year,entitled,used) VALUES (?,?,?,?,0)');
  for (const e of emps) ins.run(e.employee_id, 'annual', year, entitled);
  return { balances: db.prepare('SELECT COUNT(*) c FROM leave_balance2').get().c };
}

export function balanceOf(db, { employeeId, year = 2026, type = 'annual' }) {
  for (const d of DDL) db.exec(d);
  const b = db.prepare('SELECT * FROM leave_balance2 WHERE employee_id=? AND leave_type=? AND year=?').get(employeeId, type, year);
  if (!b) return { employeeId, entitled: 0, used: 0, remaining: 0 };
  return { employeeId, entitled: Number(b.entitled), used: Number(b.used), remaining: Number(b.entitled) - Number(b.used) };
}

/** 提交请假（移动端：只填类型/起止/事由）。天数按自然日算，>3 天需 HRBP。 */
export function submitLeave(db, { employeeId, leaveType = 'annual', startDate, endDate, reason = '' }) {
  for (const d of DDL) db.exec(d);
  const days = Math.max(1, Math.round((new Date(endDate) - new Date(startDate)) / 86400000) + 1);
  const bal = balanceOf(db, { employeeId });
  if (days > bal.remaining) throw Object.assign(new Error(`假期余额不足：剩余 ${bal.remaining} 天，申请 ${days} 天`), { code: 409 });
  const needHrbp = days > 3;
  const id = uid('LV');
  db.prepare('INSERT INTO leave_flow (leave_id,employee_id,leave_type,start_date,end_date,days,reason,status,need_hrbp,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, employeeId, leaveType, startDate, endDate, days, reason, 'submitted', needHrbp ? 1 : 0, day());
  appendAudit(db, { actor: employeeId, action: 'leave.submit', objectType: 'LeaveFlow', objectId: id, payload: { days, needHrbp } });
  return { leaveId: id, days, needHrbp, status: 'submitted', route: needHrbp ? ['manager', 'hrbp'] : ['manager'] };
}

/** 审批一步：按路线推进；自审禁止。 */
export function decideLeave(db, { leaveId, actor, decision = 'approve', role = 'manager', note = '' }) {
  for (const d of DDL) db.exec(d);
  return withTx(db, () => {
    const f = db.prepare('SELECT * FROM leave_flow WHERE leave_id=?').get(leaveId);
    if (!f) throw Object.assign(new Error('请假单不存在'), { code: 404 });
    if (['approved', 'rejected', 'cancelled'].includes(f.status)) throw Object.assign(new Error(`已终态：${f.status}`), { code: 409 });
    if (f.employee_id === actor) throw Object.assign(new Error('不能审批自己的申请'), { code: 403 });
    if (decision === 'reject') {
      db.prepare("UPDATE leave_flow SET status='rejected', decided_at=? WHERE leave_id=?").run(now(), leaveId);
      appendAudit(db, { actor, action: 'leave.reject', objectType: 'LeaveFlow', objectId: leaveId, payload: { note } });
      return { leaveId, status: 'rejected' };
    }
    let next = f.status;
    if (f.status === 'submitted' && role === 'manager') next = f.need_hrbp ? 'manager_approved' : 'approved';
    else if (f.status === 'manager_approved' && role === 'hrbp') next = 'approved';
    else throw Object.assign(new Error(`当前状态 ${f.status} 不允许 ${role} 审批`), { code: 409 });
    db.prepare('UPDATE leave_flow SET status=?, decided_at=? WHERE leave_id=?').run(next, next === 'approved' ? now() : null, leaveId);
    if (next === 'approved') {
      const b = db.prepare('SELECT * FROM leave_balance2 WHERE employee_id=? AND leave_type=? AND year=?').get(f.employee_id, f.leave_type, 2026);
      if (b) db.prepare('UPDATE leave_balance2 SET used = used + ? WHERE employee_id=? AND leave_type=? AND year=?').run(f.days, f.employee_id, f.leave_type, 2026);
    }
    appendAudit(db, { actor, action: 'leave.decide', objectType: 'LeaveFlow', objectId: leaveId, payload: { next, role } });
    return { leaveId, status: next, days: f.days };
  });
}

export function myLeaves(db, { employeeId }) {
  for (const d of DDL) db.exec(d);
  return db.prepare('SELECT leave_id,leave_type,start_date,end_date,days,status,need_hrbp FROM leave_flow WHERE employee_id=? ORDER BY created_at DESC LIMIT 20').all(employeeId);
}

export function pendingFor(db, { role }) {
  for (const d of DDL) db.exec(d);
  const where = role === 'hrbp' ? "status='manager_approved'" : "status='submitted'";
  return db.prepare(`SELECT l.*, e.name FROM leave_flow l LEFT JOIN employee e ON e.employee_id=l.employee_id WHERE l.${where} ORDER BY l.created_at LIMIT 20`).all();
}
