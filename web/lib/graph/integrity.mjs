// graph/integrity —— 图与账本一致性：边不能凭空存在，事实不能漏边。
// 检查四类：VoucherLine→Voucher、VoucherLine→Account、Employee→OrgUnit、PurchaseOrder→PurchaseRequest。
const CHECKS = [
  { name: 'VoucherLine→Voucher', edgeSql: `SELECT COUNT(*) c FROM edge WHERE src_type='VoucherLine' AND rel='belongs_to'`, factSql: `SELECT COUNT(*) c FROM voucher_line`, note: '每条分录都应有一条 belongs_to 边' },
  { name: 'VoucherLine→Account', edgeSql: `SELECT COUNT(*) c FROM edge WHERE src_type='VoucherLine' AND rel='accounted_to'`, factSql: `SELECT COUNT(*) c FROM voucher_line WHERE account_code IN (SELECT code FROM account)`, note: '每条分录都应指向存在的科目' },
  { name: 'Employee→OrgUnit', edgeSql: `SELECT COUNT(*) c FROM edge WHERE src_type='Employee' AND rel='belongs_to'`, factSql: `SELECT COUNT(*) c FROM employee WHERE org_id IS NOT NULL`, note: '每个在职员工都属于某组织' },
  { name: 'PurchaseOrder→PurchaseRequest', edgeSql: `SELECT COUNT(*) c FROM edge WHERE src_type='PurchaseOrder' AND rel='fulfills'`, factSql: `SELECT COUNT(*) c FROM purchase_order WHERE request_id IS NOT NULL`, note: '每张采购订单都应追溯到申请' }
];

export function checkGraphIntegrity(db) {
  const items = [];
  for (const c of CHECKS) {
    let edges = 0, facts = 0, error = null;
    try { edges = db.prepare(c.edgeSql).get().c; } catch (e) { error = e.message; }
    try { facts = db.prepare(c.factSql).get().c; } catch (e) { error = e.message; }
    const missing = Math.max(0, facts - edges);
    items.push({ name: c.name, edges, facts, missing, ok: error === null && edges >= facts, note: c.note, error });
  }
  // 反向：边指向不存在的事实（悬空边）
  let dangling = 0, danglingError = null;
  try {
    dangling = db.prepare(`SELECT COUNT(*) c FROM edge e WHERE e.src_type='VoucherLine' AND NOT EXISTS (SELECT 1 FROM voucher_line l WHERE l.line_id=e.src_id)`).get().c;
  } catch (e) { danglingError = e.message; }
  items.push({ name: '悬空边（VoucherLine 已不存在）', edges: dangling, facts: 0, missing: 0, ok: dangling === 0, note: '边不得指向已删除事实', error: danglingError });
  return { at: new Date().toISOString(), items, ok: items.every((i) => i.ok) };
}
