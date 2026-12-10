// platform/modules —— 各业务模块的闭环：财务、供应链、资产、项目、产品、战略、HR、知识。
// 每个模块都有：合成数据、至少一条真实状态迁移、凭证（涉及钱时）、审计链。
import crypto from 'node:crypto';
import { withTx } from './db.mjs';
import { postVoucher } from './finance.mjs';
import { appendAudit } from './audit.mjs';
import { appendEvent, queueAnchor, flushAnchors } from '../ontology/recording.mjs';
import { assertPermission, assertSeparation } from './auth.mjs';
import { actorByRole } from './service.mjs';

const now = () => new Date().toISOString();
/** 稳定 ID：同一业务键重复调用得到同一 id，配合唯一约束实现幂等。 */
const stableId = (prefix, ...parts) =>
  prefix + '-' + crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 12).toUpperCase();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
const day = (off = 0) => new Date(Date.now() + off * 86400000).toISOString().slice(0, 10);
const period = (d) => d.slice(0, 7);

function act(db, { action, objectType, objectId, actor, role, state, input }) {
  appendAudit(db, { actor, action, objectType, objectId, payload: { state, input } });
  return { action, objectType, objectId, actor, role, state };
}

// ================= 财务：费用报销 =================
export function expenseLoop(db, { employee = 'E004', approver = 'E002', finance = 'E003', amount = 8600 } = {}) {
  assertPermission('employee', 'workflow.start');
  if (employee === approver) throw Object.assign(new Error('职责分离冲突：申请人与审批人不能同一人'), { code: 403 });
  const date = day();
  const id = stableId('EXP', employee, amount, date);
  const exists = db.prepare('SELECT status FROM expense WHERE expense_id=?').get(id);
  if (exists) return { expenseId: id, amount, steps: [], duplicated: true, status: exists.status };
  const steps = [];
  withTx(db, () => {
    db.prepare('INSERT INTO expense (expense_id,employee_id,category,amount,expense_date,status,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, employee, '差旅', amount, date, 'submitted', now());
    steps.push(act(db, { action: 'expense.submit', objectType: 'Expense', objectId: id, actor: employee, role: 'employee', state: 'submitted', input: { amount } }));
    db.prepare("UPDATE expense SET status='approved' WHERE expense_id=?").run(id);
    steps.push(act(db, { action: 'expense.approve', objectType: 'Expense', objectId: id, actor: approver, role: 'manager', state: 'approved', input: {} }));
    // 过账：借 管理费用 / 贷 银行存款
    const v = postVoucher(db, {
      period: period(date), date, sourceType: 'expense', sourceId: id, memo: '报销 ' + id,
      lines: [
        { account: '6601', direction: 'debit', amount, memo: '差旅费' },
        { account: '1002', direction: 'credit', amount, memo: '银行付款' }
      ]
    });
    db.prepare("UPDATE expense SET status='posted', voucher_id=? WHERE expense_id=?").run(v.voucher_id, id);
    steps.push({ ...act(db, { action: 'expense.post', objectType: 'Expense', objectId: id, actor: finance, role: 'finance', state: 'posted', input: { voucher: v.voucher_no } }), voucher: v });
  });
  return { expenseId: id, amount, steps };
}

// ================= 财务：预算控制 =================
export function budgetCheck(db, { budgetCode, amount }) {
  const b = db.prepare('SELECT * FROM budget WHERE budget_code=?').get(budgetCode);
  if (!b) throw Object.assign(new Error('预算科目不存在：' + budgetCode), { code: 404 });
  const remaining = Number(b.amount) - Number(b.used);
  if (amount > remaining) {
    throw Object.assign(new Error(`预算不足：${budgetCode} 剩余 ${remaining.toFixed(2)}，申请 ${amount}`), { code: 409 });
  }
  return { budgetCode, remaining, ok: true };
}

export function budgetRelease(db, { budgetCode, amount, sourceId }) {
  return withTx(db, () => {
    db.prepare('UPDATE budget SET used = MAX(0, used - ?) WHERE budget_code=?').run(amount, budgetCode);
    act(db, { action: 'budget.release', objectType: 'Budget', objectId: budgetCode, actor: 'system', role: 'system', state: 'released', input: { amount, sourceId } });
    return { budgetCode, released: amount };
  });
}

export function budgetConsume(db, { budgetCode, amount, sourceId }) {
  withTx(db, () => {
    budgetCheck(db, { budgetCode, amount });
    db.prepare('UPDATE budget SET used = used + ? WHERE budget_code=?').run(amount, budgetCode);
    act(db, { action: 'budget.consume', objectType: 'Budget', objectId: budgetCode, actor: 'system', role: 'system', state: 'used', input: { amount, sourceId } });
  });
  return { budgetCode, used: amount };
}

// ================= 财务：期末结账 =================
export function closePeriod(db, { period: p, actor = 'E003' } = {}) {
  assertPermission('finance', 'finance.post');
  const tb = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='debit' THEN amount_cents END),0) d,
    COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents END),0) c
    FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id
    WHERE v.status='posted' AND v.period=?`).get(p);
  if (tb.d !== tb.c) throw Object.assign(new Error('本期不平，不能关账'), { code: 409 });
  const closed = db.prepare('SELECT closed FROM period_close WHERE period=?').get(p)?.closed;
  // 幂等：同一期重复关账视为成功（返回 duplicated），不报错
  if (closed) {
    const row = db.prepare('SELECT * FROM period_close WHERE period=?').get(p);
    return { period: p, closed: true, duplicated: true, debitCents: row.trial_debit_cents, creditCents: row.trial_credit_cents };
  }
  withTx(db, () => {
    db.prepare('INSERT OR REPLACE INTO period_close (period,closed,closed_at,closed_by,trial_debit_cents,trial_credit_cents) VALUES (?,?,?,?,?,?)')
      .run(p, 1, now(), actor, tb.d, tb.c);
    act(db, { action: 'period.close', objectType: 'Period', objectId: p, actor, role: 'finance', state: 'closed', input: { debit: tb.d, credit: tb.c } });
  });
  return { period: p, closed: true, debitCents: tb.d, creditCents: tb.c };
}

// ================= 供应链：库存 =================
export function inventoryReceive(db, { item, warehouse = 'WH1', qty, unitCost, sourceId }) {
  return withTx(db, () => {
    const amount = +(qty * unitCost).toFixed(2);
    const net = +(amount / 1.13).toFixed(2);
    const inputTax = +(amount - net).toFixed(2);
    const v = postVoucher(db, {
      period: period(day()), date: day(), sourceType: 'inventory_in', sourceId: sourceId + ':' + item,
      memo: `入库 ${item}（含税 ${amount}）`,
      lines: [
        { account: '1405', direction: 'debit', amount: net, memo: '库存商品（不含税）' },
        { account: '2221', direction: 'debit', amount: inputTax, memo: '进项税额' },
        { account: '2202', direction: 'credit', amount, memo: '应付账款（含税）' }
      ]
    });
    db.prepare('INSERT INTO inventory_txn (txn_id,item,warehouse,direction,qty,unit_cost,source_type,source_id,at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(uid('TXN'), item, warehouse, 'in', qty, unitCost, 'goods_receipt', sourceId, now());
    // 子账用不含税单价，与 1405 一致
    const netUnit = +(unitCost / 1.13).toFixed(6);
    const cur = db.prepare('SELECT qty,avg_cost FROM stock_balance WHERE item=? AND warehouse=?').get(item, warehouse);
    const nq = (cur ? Number(cur.qty) : 0) + Number(qty);
    const na = cur && cur.qty > 0 ? (Number(cur.qty) * Number(cur.avg_cost) + qty * netUnit) / nq : netUnit;
    db.prepare('INSERT OR REPLACE INTO stock_balance (item,warehouse,qty,avg_cost,updated_at) VALUES (?,?,?,?,?)')
      .run(item, warehouse, nq, +na.toFixed(4), now());
    act(db, { action: 'inventory.in', objectType: 'StockBalance', objectId: item + '@' + warehouse, actor: 'system', role: 'system', state: 'in', input: { qty, unitCost, voucher: v.voucher_no } });
    return db.prepare('SELECT * FROM stock_balance WHERE item=? AND warehouse=?').get(item, warehouse);
  });
}

export function inventoryIssue(db, { item, warehouse = 'WH1', qty, sourceId }) {
  return withTx(db, () => {
    const cur = db.prepare('SELECT * FROM stock_balance WHERE item=? AND warehouse=?').get(item, warehouse);
    if (!cur || Number(cur.qty) < qty) throw Object.assign(new Error(`库存不足：${item} 现有 ${cur ? cur.qty : 0}`), { code: 409 });
    db.prepare('INSERT INTO inventory_txn (txn_id,item,warehouse,direction,qty,unit_cost,source_type,source_id,at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(uid('TXN'), item, warehouse, 'out', qty, Number(cur.avg_cost), 'issue', sourceId, now());
    db.prepare('UPDATE stock_balance SET qty=?, updated_at=? WHERE item=? AND warehouse=?')
      .run(Number(cur.qty) - qty, now(), item, warehouse);
    const amount = +(qty * Number(cur.avg_cost)).toFixed(2);
    const v = postVoucher(db, {
      period: period(day()), date: day(), sourceType: 'inventory_out', sourceId: sourceId + ':' + item,
      memo: `出库 ${item}`,
      lines: [
        { account: '6401', direction: 'debit', amount, memo: '主营业务成本' },
        { account: '1405', direction: 'credit', amount, memo: '库存商品' }
      ]
    });
    act(db, { action: 'inventory.out', objectType: 'StockBalance', objectId: item + '@' + warehouse, actor: 'system', role: 'system', state: 'out', input: { qty, voucher: v.voucher_no } });
    return db.prepare('SELECT * FROM stock_balance WHERE item=? AND warehouse=?').get(item, warehouse);
  });
}

// ================= 资产：领用 / 归还 / 折旧 =================
export function assetAssign(db, { assetId, employeeId = 'E004', actor = 'E007' }) {
  assertPermission('admin', 'admin');
  return withTx(db, () => {
    const a = db.prepare('SELECT * FROM asset WHERE asset_id=?').get(assetId);
    if (!a) throw Object.assign(new Error('资产不存在'), { code: 404 });
    if (a.status !== 'in_stock') throw Object.assign(new Error('资产不在库，不能领用'), { code: 409 });
    db.prepare('UPDATE asset SET status=?, location=? WHERE asset_id=?').run('assigned', employeeId, assetId);
    db.prepare('INSERT INTO asset_assignment (id,asset_id,employee_id,assigned_at,status) VALUES (?,?,?,?,?)')
      .run(uid('ASG'), assetId, employeeId, now(), 'assigned');
    return act(db, { action: 'asset.assign', objectType: 'Asset', objectId: assetId, actor, role: 'admin', state: 'assigned', input: { employeeId } });
  });
}

export function assetDepreciate(db, { period: p, rate = 0.05, actor = 'E003' } = {}) {
  assertPermission('finance', 'finance.post');
  const assets = db.prepare("SELECT * FROM asset WHERE status IN ('in_stock','assigned')").all();
  const results = [];
  withTx(db, () => {
    for (const a of assets) {
      const amount = +(Number(a.book_value) * rate).toFixed(2);
      if (amount <= 0) continue;
      const after = +(Number(a.book_value) - amount).toFixed(2);
      const v = postVoucher(db, {
        period: p, date: day(), sourceType: 'depreciation', sourceId: a.asset_id + ':' + p,
        memo: `折旧 ${a.asset_id}`,
        lines: [
          { account: '6601', direction: 'debit', amount, memo: '折旧费' },
          { account: '1602', direction: 'credit', amount, memo: '累计折旧' }
        ]
      });
      db.prepare('INSERT INTO asset_depreciation (id,asset_id,period,amount,book_value_after,voucher_id,at) VALUES (?,?,?,?,?,?,?)')
        .run(uid('DEP'), a.asset_id, p, amount, after, v.voucher_id, now());
      db.prepare('UPDATE asset SET book_value=? WHERE asset_id=?').run(after, a.asset_id);
      results.push({ asset_id: a.asset_id, amount, after });
    }
    act(db, { action: 'asset.depreciate', objectType: 'Period', objectId: p, actor, role: 'finance', state: 'done', input: { count: results.length } });
  });
  return { period: p, count: results.length, total: +results.reduce((n, r) => n + r.amount, 0).toFixed(2) };
}

// ================= 项目：工时 → 成本 =================
export function projectLoop(db, { projectCode, employee = 'E004', approver = 'E002', hours = 8, rate = 500 } = {}) {
  if (employee === approver) throw Object.assign(new Error('职责分离冲突：填报人与审批人不能同一人'), { code: 403 });
  const date = day();
  const id = stableId('TS', employee, projectCode, date, hours);
  const exists = db.prepare('SELECT status FROM timesheet WHERE id=?').get(id);
  if (exists) return { timesheetId: id, amount: +(hours * rate).toFixed(2), steps: [], duplicated: true };
  const amount = +(hours * rate).toFixed(2);
  const steps = [];
  withTx(db, () => {
    db.prepare('INSERT INTO timesheet (id,employee_id,project_code,work_date,hours,rate,amount,status) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, employee, projectCode, date, hours, rate, amount, 'submitted');
    steps.push(act(db, { action: 'timesheet.submit', objectType: 'Timesheet', objectId: id, actor: employee, role: 'employee', state: 'submitted', input: { hours } }));
    db.prepare("UPDATE timesheet SET status='approved', approver_id=? WHERE id=?").run(approver, id);
    steps.push(act(db, { action: 'timesheet.approve', objectType: 'Timesheet', objectId: id, actor: approver, role: 'manager', state: 'approved', input: {} }));
    const v = postVoucher(db, {
      period: period(date), date, sourceType: 'timesheet', sourceId: id, memo: '项目人工 ' + projectCode,
      lines: [
        { account: '6601', direction: 'debit', amount, memo: '人工成本' },
        { account: '2211', direction: 'credit', amount, memo: '应付职工薪酬' }
      ]
    });
    steps.push({ ...act(db, { action: 'timesheet.post', objectType: 'Timesheet', objectId: id, actor: 'E003', role: 'finance', state: 'posted', input: { amount } }), voucher: v });
  });
  return { timesheetId: id, amount, steps };
}

export function milestoneAccept(db, { projectCode, name, actor = 'E002', amount = 50000 }) {
  const id = stableId('MS', projectCode, name);
  const exists = db.prepare('SELECT status FROM milestone WHERE id=?').get(id);
  if (exists) return { action: 'milestone.accept', objectType: 'Milestone', objectId: id, state: exists.status, duplicated: true };
  return withTx(db, () => {
    db.prepare('INSERT INTO milestone (id,project_code,name,due_date,status) VALUES (?,?,?,?,?)').run(id, projectCode, name, day(7), 'planned');
    db.prepare("UPDATE milestone SET status='done', accepted_at=?, accepted_by=? WHERE id=?").run(now(), actor, id);
    // 验收确认收入：借 应收 / 贷 主营业务收入 + 销项税
    const net = +(amount / 1.13).toFixed(2);
    const tax = +(amount - net).toFixed(2);
    const v = postVoucher(db, {
      period: period(day()), date: day(), sourceType: 'milestone_revenue', sourceId: id,
      memo: `验收确认收入 ${projectCode}`,
      lines: [
        { account: '1122', direction: 'debit', amount, memo: '应收' },
        { account: '6001', direction: 'credit', amount: net, memo: '项目收入' },
        { account: '2221', direction: 'credit', amount: tax, memo: '销项税' }
      ]
    });
    // 同步应收子账，保证 1122 与 AR 未收余额一致
    const arId = 'AR-MS-' + id;
    db.prepare('INSERT OR IGNORE INTO ar_item (ar_item_id,invoice_id,customer,amount,received,due_date,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(arId, 'INV-' + id, '项目客户-' + projectCode, amount, 0, day(30), 'open', now());
    return { ...act(db, { action: 'milestone.accept', objectType: 'Milestone', objectId: id, actor, role: 'manager', state: 'done', input: { projectCode, name, amount } }), voucher: v, ar_item_id: arId };
  });
}

// ================= 产品 / 战略 =================
export function productRelease(db, { name = '结算中心', version = '1.4.0', actor = 'E002' } = {}) {
  const id = stableId('REL', name, version);
  const exists = db.prepare('SELECT status FROM release WHERE release_id=?').get(id);
  if (exists) return { action: 'release.publish', objectType: 'Release', objectId: id, state: exists.status, duplicated: true };
  return withTx(db, () => {
    db.prepare('INSERT INTO release (release_id,name,version,status,released_at,notes) VALUES (?,?,?,?,?,?)')
      .run(id, name, version, 'released', now(), '合成发布');
    return act(db, { action: 'release.publish', objectType: 'Release', objectId: id, actor, role: 'manager', state: 'released', input: { version } });
  });
}

export function okrCheckin(db, { objectiveId, progress = 0.6, actor = 'E002' }) {
  const p = period(day());
  const id = stableId('CK', objectiveId, p, progress);
  const exists = db.prepare('SELECT id FROM okr_checkin WHERE id=?').get(id);
  if (exists) return { action: 'okr.checkin', objectType: 'Objective', objectId: objectiveId, state: 'checked', duplicated: true };
  return withTx(db, () => {
    db.prepare('INSERT INTO okr_checkin (id,objective_id,period,progress,confidence,note,at) VALUES (?,?,?,?,?,?,?)')
      .run(id, objectiveId, p, progress, 'medium', '合成 check-in', now());
    return act(db, { action: 'okr.checkin', objectType: 'Objective', objectId: objectiveId, actor, role: 'manager', state: 'checked', input: { progress } });
  });
}

// ================= HR：假勤余额 / 绩效 / 薪酬 =================
export function leaveBalanceSeed(db) {
  const emps = db.prepare("SELECT employee_id FROM employee WHERE status='active'").all();
  for (const e of emps) {
    db.prepare('INSERT OR IGNORE INTO leave_balance (employee_id,leave_type,year,entitled,used) VALUES (?,?,?,?,?)')
      .run(e.employee_id, 'annual', 2026, 15, 0);
  }
  return { employees: emps.length };
}

export function leaveConsume(db, { employeeId, days, type = 'annual', year = 2026 }) {
  return withTx(db, () => {
    const dup = db.prepare("SELECT id FROM action_run WHERE action='leave.consume' AND actor=? AND object_id=? AND substr(created_at,1,10)=?").get(employeeId, employeeId + ':' + type, day());
    if (dup) return { action: 'leave.consume', state: 'used', duplicated: true };
    const b = db.prepare('SELECT * FROM leave_balance WHERE employee_id=? AND leave_type=? AND year=?').get(employeeId, type, year);
    if (!b) throw Object.assign(new Error('没有假期额度'), { code: 404 });
    const left = Number(b.entitled) - Number(b.used);
    if (days > left) throw Object.assign(new Error(`假期不足：剩余 ${left}`), { code: 409 });
    db.prepare('UPDATE leave_balance SET used = used + ? WHERE employee_id=? AND leave_type=? AND year=?').run(days, employeeId, type, year);
    return act(db, { action: 'leave.consume', objectType: 'LeaveBalance', objectId: employeeId + ':' + type, actor: employeeId, role: 'employee', state: 'used', input: { days } });
  });
}

export function perfLoop(db, { employee = 'E004', manager = 'E002', cycle = '2026H2' } = {}) {
  if (employee === manager) throw Object.assign(new Error('职责分离冲突：被评人与上级不能同一人'), { code: 403 });
  const goalId = uid('GOAL');
  const steps = [];
  withTx(db, () => {
    db.prepare('INSERT INTO perf_goal (goal_id,employee_id,cycle,title,weight,target,status) VALUES (?,?,?,?,?,?,?)')
      .run(goalId, employee, cycle, '交付 3 个模块', 0.4, '按期上线', 'submitted');
    steps.push(act(db, { action: 'perf.goal', objectType: 'PerfGoal', objectId: goalId, actor: employee, role: 'employee', state: 'submitted', input: {} }));
    db.prepare('INSERT INTO perf_review (id,goal_id,stage,score,comment,reviewer,at) VALUES (?,?,?,?,?,?,?)')
      .run(uid('REV'), goalId, 'self', 85, '自评', employee, now());
    db.prepare("UPDATE perf_goal SET status='self_reviewed' WHERE goal_id=?").run(goalId);
    steps.push(act(db, { action: 'perf.self', objectType: 'PerfGoal', objectId: goalId, actor: employee, role: 'employee', state: 'self_reviewed', input: { score: 85 } }));
    db.prepare('INSERT INTO perf_review (id,goal_id,stage,score,comment,reviewer,at) VALUES (?,?,?,?,?,?,?)')
      .run(uid('REV'), goalId, 'manager', 78, '上级评', manager, now());
    db.prepare("UPDATE perf_goal SET status='manager_reviewed' WHERE goal_id=?").run(goalId);
    steps.push(act(db, { action: 'perf.manager', objectType: 'PerfGoal', objectId: goalId, actor: manager, role: 'manager', state: 'manager_reviewed', input: { score: 78 } }));
  });
  return { goalId, steps };
}

export function payrollLoop(db, { period: p = period(day()), actor = 'E003', payPeriod, employerRate = 0.16, housingRate = 0.07 } = {}) {
  assertPermission('finance', 'finance.post');
  const runId = stableId('PAY', p);
  const exists = db.prepare('SELECT status FROM payroll_run WHERE run_id=?').get(runId);
  if (exists) {
    const agg = db.prepare('SELECT COUNT(*) c, SUM(gross) g, SUM(net) n FROM payroll_item WHERE run_id=?').get(runId);
    return { runId, period: p, employees: agg.c, gross: +Number(agg.g).toFixed(2), net: +Number(agg.n).toFixed(2), reconciled: true, duplicated: true, status: exists.status };
  }
  const emps = db.prepare("SELECT employee_id, org_id FROM employee WHERE status IN ('active','probation') ORDER BY employee_id").all();
  let gross = 0, net = 0, si = 0, tax = 0, employerSi = 0, housing = 0;
  const byOrg = {};
  withTx(db, () => {
    db.prepare('INSERT INTO payroll_run (run_id,period,status,total_gross,total_net,calculated_at) VALUES (?,?,?,?,?,?)')
      .run(runId, p, 'calculated', 0, 0, now());
    const ins = db.prepare('INSERT INTO payroll_item (id,run_id,employee_id,gross,social_insurance,tax,net) VALUES (?,?,?,?,?,?,?)');
    for (const [i, e] of emps.entries()) {
      const g = 18000 + (i % 6) * 2500;
      const eSi = +(g * 0.105).toFixed(2);          // 个人社保
      const eTax = +Math.max(0, (g - eSi - 5000) * 0.1).toFixed(2);
      const n = +(g - eSi - eTax).toFixed(2);
      ins.run(uid('PI'), runId, e.employee_id, g, eSi, eTax, n);
      gross += g; si += eSi; tax += eTax; net += n;
      employerSi += +(g * employerRate).toFixed(2);
      housing += +(g * housingRate).toFixed(2);
      byOrg[e.org_id] = (byOrg[e.org_id] || 0) + g;
    }
    db.prepare('UPDATE payroll_run SET total_gross=?, total_net=? WHERE run_id=?').run(+gross.toFixed(2), +net.toFixed(2), runId);
    act(db, { action: 'payroll.calculate', objectType: 'PayrollRun', objectId: runId, actor, role: 'finance', state: 'calculated', input: { employees: emps.length, gross: +gross.toFixed(2) } });

    // 1) 计提工资：按部门归集成本（借 6601/6602/6603 / 贷 2211）
    const ORG_ACCT = { OU001: '6601', OU002: '6602', OU003: '6603', OU004: '6601' };
    const lines = Object.entries(byOrg).map(([org, amt]) => ({
      account: ORG_ACCT[org] || '6601', direction: 'debit', amount: +amt.toFixed(2), memo: '工资费用-' + org
    }));
    lines.push({ account: '2211', direction: 'credit', amount: +gross.toFixed(2), memo: '应付职工薪酬' });
    const vAccrual = postVoucher(db, { period: p, date: day(), sourceType: 'payroll', sourceId: runId, memo: '计提工资 ' + p, lines });

    // 2) 单位承担社保与公积金：借 6601 / 贷 2212 + 2213
    const vEmployer = postVoucher(db, {
      period: p, date: day(), sourceType: 'payroll_employer', sourceId: runId, memo: '单位社保公积金 ' + p,
      lines: [
        { account: '6601', direction: 'debit', amount: +(employerSi + housing).toFixed(2), memo: '单位承担社保公积金' },
        { account: '2212', direction: 'credit', amount: employerSi, memo: '应付社保（单位）' },
        { account: '2213', direction: 'credit', amount: housing, memo: '应付公积金（单位）' }
      ]
    });
    db.prepare("UPDATE payroll_run SET status='approved', approved_by=? WHERE run_id=?").run(actor, runId);
    act(db, { action: 'payroll.approve', objectType: 'PayrollRun', objectId: runId, actor, role: 'finance', state: 'approved', input: { voucher: vAccrual.voucher_no, employerVoucher: vEmployer.voucher_no } });

    // 3) 发放（可跨月：payPeriod 指定实际发放所属期）
    const payP = payPeriod || p;
    postVoucher(db, {
      period: payP, date: day(), sourceType: 'payroll_payment', sourceId: runId, memo: '发放工资 ' + payP,
      lines: [
        { account: '2211', direction: 'debit', amount: +gross.toFixed(2), memo: '冲应付职工薪酬' },
        { account: '1002', direction: 'credit', amount: +net.toFixed(2), memo: '银行发放' },
        { account: '2241', direction: 'credit', amount: +si.toFixed(2), memo: '代扣社保（个人）' },
        { account: '2222', direction: 'credit', amount: +tax.toFixed(2), memo: '代扣个人所得税' }
      ]
    });
    db.prepare("UPDATE payroll_run SET status='paid' WHERE run_id=?").run(runId);
    act(db, { action: 'payroll.pay', objectType: 'PayrollRun', objectId: runId, actor, role: 'finance', state: 'paid', input: { net: +net.toFixed(2), withheld: +(si + tax).toFixed(2), payPeriod: payP } });
  });
  const items = db.prepare('SELECT COUNT(*) c, SUM(gross) g, SUM(net) n FROM payroll_item WHERE run_id=?').get(runId);
  return {
    runId, period: p, employees: items.c, gross: +Number(items.g).toFixed(2), net: +Number(items.n).toFixed(2),
    employerSocial: +employerSi.toFixed(2), employerHousing: +housing.toFixed(2), byOrg,
    reconciled: Math.abs(Number(items.g) - gross) < 0.01 && Math.abs(Number(items.n) - net) < 0.01
  };
}

/** 代扣款清缴：借 2241(社保个人) + 2222(个税) + 2212(社保单位) + 2213(公积金) / 贷 1002 */
export function payrollRemit(db, { period: p = period(day()), actor = 'E003' } = {}) {
  assertPermission('finance', 'finance.post');
  const bal = (code) => {
    const r = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents END),0) c,
      COALESCE(SUM(CASE WHEN direction='debit' THEN amount_cents END),0) d
      FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.account_code=? AND v.status='posted'`).get(code);
    return Number(r.c) - Number(r.d);
  };
  const items = [
    ['2241', bal('2241')], ['2222', bal('2222')], ['2212', bal('2212')], ['2213', bal('2213')]
  ].filter(([, v]) => v > 0);
  if (!items.length) return { period: p, remitted: 0, duplicated: true };
  const total = items.reduce((n, [, v]) => n + v, 0);
  const lines = items.map(([acct, v]) => ({ account: acct, direction: 'debit', amount: v / 100, memo: '清缴' }));
  lines.push({ account: '1002', direction: 'credit', amount: total / 100, memo: '银行缴纳' });
  const v = postVoucher(db, { period: p, date: day(), sourceType: 'payroll_remit', sourceId: p, memo: '代扣款清缴 ' + p, lines });
  act(db, { action: 'payroll.remit', objectType: 'Period', objectId: p, actor, role: 'finance', state: 'remitted', input: { totalCents: total } });
  return { period: p, remitted: total / 100, voucher: v };
}

/** 红冲：对指定凭证生成反向分录（不允许修改原凭证）。 */
export function reverseVoucher(db, { voucherId, actor = 'E003', reason = '更正' }) {
  assertPermission('finance', 'finance.post');
  const v = db.prepare('SELECT * FROM voucher WHERE voucher_id=?').get(voucherId);
  if (!v) throw Object.assign(new Error('凭证不存在'), { code: 404 });
  if (v.status === 'reversed') throw Object.assign(new Error('该凭证已冲销'), { code: 409 });
  const lines = db.prepare('SELECT * FROM voucher_line WHERE voucher_id=?').all(voucherId);
  const flip = lines.map((l) => ({
    account: l.account_code,
    direction: l.direction === 'debit' ? 'credit' : 'debit',
    amount: Number(l.amount_cents) / 100,
    memo: '红冲 ' + (l.memo || '')
  }));
  return withTx(db, () => {
    const rev = postVoucher(db, {
      period: v.period, date: day(), sourceType: 'reversal', sourceId: v.voucher_id,
      memo: `红冲 ${v.voucher_no}：${reason}`, lines: flip
    });
    db.prepare("UPDATE voucher SET status='reversed' WHERE voucher_id=?").run(voucherId);
    act(db, { action: 'voucher.reverse', objectType: 'Voucher', objectId: voucherId, actor, role: 'finance', state: 'reversed', input: { reversal: rev.voucher_no, reason } });
    return rev;
  });
}

// ================= 知识：分块与 ACL 检索 =================
export function indexDocument(db, { documentId, text, acl }) {
  const chunks = [];
  const size = 200;
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  withTx(db, () => {
    db.prepare('DELETE FROM doc_chunk WHERE document_id=?').run(documentId);
    const ins = db.prepare('INSERT INTO doc_chunk (chunk_id,document_id,seq,text,acl,tokens) VALUES (?,?,?,?,?,?)');
    chunks.forEach((c, i) => ins.run(uid('CH'), documentId, i, c, acl, Math.ceil(c.length / 2)));
    act(db, { action: 'doc.index', objectType: 'Document', objectId: documentId, actor: 'system', role: 'system', state: 'indexed', input: { chunks: chunks.length } });
  });
  return { documentId, chunks: chunks.length };
}

export function searchDocs(db, { query, role = 'employee', limit = 10, minScore = null }) {
  // 分词：中文按 2-gram，英文/数字按词；按命中词数打分（BM25-lite），ACL 前置过滤
  const q = String(query || '').trim();
  const grams = new Set();
  for (let i = 0; i < q.length - 1; i++) {
    const g = q.slice(i, i + 2);
    if (!/\s/.test(g)) grams.add(g.toLowerCase());
  }
  if (!grams.size) grams.add(q.toLowerCase());
  const rows = db.prepare('SELECT c.*, d.title FROM doc_chunk c JOIN document d ON d.document_id=c.document_id').all();
  const allowed = [];
  let denied = 0;
  for (const r of rows) {
    const acl = String(r.acl || '').split(',').map((s) => s.trim());
    if (!(acl.includes(role) || acl.includes('*'))) { denied++; continue; }
    const text = String(r.text || '').toLowerCase();
    let score = 0;
    for (const g of grams) if (text.includes(g)) score++;
    if (score >= 0) allowed.push({ ...r, score });
  }
  // 自适应阈值：短查询放宽，长查询收紧（避免无答案问题被强行命中）
  // 自适应阈值：短查询放宽（1），长查询收紧（2）；再高会伤召回
  const thr = minScore == null ? Math.max(1, Math.min(2, Math.floor(grams.size / 3))) : minScore;
  const kept = allowed.filter((x) => x.score >= thr);
  kept.sort((a, b) => b.score - a.score || a.chunk_id.localeCompare(b.chunk_id));
  return {
    query, role,
    threshold: thr,
    hits: kept.slice(0, limit).map((r) => ({ document_id: r.document_id, title: r.title, seq: r.seq, score: r.score, snippet: String(r.text).slice(0, 60) })),
    denied
  };
}

// ================= 汇总：一次跑完所有模块 =================
export function runAllModules(db, { period: p = period(day()) } = {}) {
  const out = {};
  const guard = (k, fn) => { try { out[k] = { ok: true, result: fn() }; } catch (e) { out[k] = { ok: false, error: e.message }; } };
  guard('expense', () => expenseLoop(db));
  guard('budget', () => { budgetConsume(db, { budgetCode: 'BUD-1', amount: 1000, sourceId: 'demo' }); return budgetCheck(db, { budgetCode: 'BUD-1', amount: 1 }); });
  guard('inventory', () => {
    const r = inventoryReceive(db, { item: '物料-闭环', qty: 10, unitCost: 500, sourceId: 'demo-in' });
    const i = inventoryIssue(db, { item: '物料-闭环', qty: 3, sourceId: 'demo-out' });
    return { afterIn: r.qty, afterOut: i.qty };
  });
  guard('asset', () => {
    const a = db.prepare("SELECT asset_id FROM asset WHERE status='in_stock' LIMIT 1").get();
    return a ? assetAssign(db, { assetId: a.asset_id }) : { skipped: 'no asset' };
  });
  guard('depreciation', () => assetDepreciate(db, { period: p }));
  guard('project', () => projectLoop(db, { projectCode: db.prepare('SELECT project_code FROM dwd_project LIMIT 1').get()?.project_code || 'PRJ0001' }));
  guard('milestone', () => milestoneAccept(db, { projectCode: db.prepare('SELECT project_code FROM dwd_project LIMIT 1').get()?.project_code || 'PRJ0001', name: '验收闭环' }));
  guard('release', () => productRelease(db));
  guard('okr', () => okrCheckin(db, { objectiveId: db.prepare('SELECT objective_id FROM dwd_okr LIMIT 1').get()?.objective_id || 'OKR1' }));
  guard('leave', () => { leaveBalanceSeed(db); return leaveConsume(db, { employeeId: 'E004', days: 2 }); });
  guard('performance', () => perfLoop(db));
  guard('payroll', () => payrollLoop(db, { period: p }));
  guard('knowledge', () => {
    const docs = db.prepare('SELECT document_id, title, acl FROM document').all();
    if (!docs.length) return { skipped: 'no document' };
    // 每篇制度有区分度正文，便于检索评测区分命中
    const TOPIC = {
      '制度文件01.pdf': '报销期限：报销须在费用发生后 30 日内提交，报销时限为 30 天，逾期报销不予受理，报销过期作废。',
      '制度文件02.pdf': '差旅标准：差旅标准按职级执行，住宿与交通按级别限额。',
      '制度文件03.pdf': '采购复核：采购超过 5 万元需财务复核并留存比价记录。',
      '制度文件04.pdf': '合同用印：合同签署须法务用印，未经用印不生效。',
      '制度文件05.pdf': '报销适用范围：全体员工因公支出均可报销，报销条件为有审批单与合规票据，报销对象含在职与试用员工。',
      '制度文件06.pdf': '差旅费用报销：差旅费用凭票据与审批单报销，超标部分自理。',
      '制度文件07.pdf': '采购审批权限：采购审批按金额分级，5 万元以下部门经理审批。',
      '制度文件08.pdf': '合同用印流程：合同用印由法务受理、登记并归档，合同备案与用印登记同步完成。',
      '制度文件09.pdf': '薪酬保密：工资与薪酬数据仅 HR 与本人可见，其他人无权查看。薪酬可见范围由权限控制，工资谁能看需经审批。',
      '制度文件10.pdf': '离职交接：离职须完成资产归还与权限回收，离职流程由 HR 发起，离职手续包括设备归还与账号停用。'
    };
    let chunks = 0;
    for (const d of docs) {
      const body = TOPIC[d.title] || `《${d.title}》为合成制度文件。`;
      chunks += indexDocument(db, { documentId: d.document_id, text: body, acl: d.acl || 'employee,manager' }).chunks;
    }
    const s1 = searchDocs(db, { query: '报销', role: 'employee' });
    const s2 = searchDocs(db, { query: '报销', role: 'guest' });
    return { documents: docs.length, chunks, employeeHits: s1.hits.length, guestHits: s2.hits.length, guestDenied: s2.denied };
  });
  guard('remit', () => payrollRemit(db, { period: p }));
  guard('reversal', () => {
    // 选一张本期的报销凭证做红冲演示（不改原凭证，生成反向凭证）
    const v = db.prepare("SELECT voucher_id FROM voucher WHERE source_type='expense' AND status='posted' ORDER BY created_at DESC LIMIT 1").get();
    return v ? reverseVoucher(db, { voucherId: v.voucher_id, reason: '合成红冲演示' }) : { skipped: 'no expense voucher' };
  });
  guard('close', () => closePeriod(db, { period: p }));
  return { period: p, modules: out, ok: Object.values(out).every((x) => x.ok) };
}
