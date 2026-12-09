// platform/seed-scenario —— 业务场景合成数据：30 天的采购/销售/收款/付款/费用，用于把链路压出真实形状。
// 确定性：同一天同一序号生成同一单据；幂等：按 request_id/order_id 去重。
import crypto from 'node:crypto';
import { withTx } from './db.mjs';
import { bootstrapLedger } from './finance.mjs';

const day = (i) => new Date(Date.UTC(2026, 10, 1 + (i % 30))).toISOString().slice(0, 10);
const pad = (n, w = 4) => String(n).padStart(w, '0');

export function seedScenario(db, { suppliers = 12, customers = 20, days = 30, seedNo = 1 } = {}) {
  const out = { suppliers: 0, customers: 0, prs: 0, pos: 0, receipts: 0, orders: 0 };
  withTx(db, () => {
    const si = db.prepare('INSERT OR IGNORE INTO supplier (supplier_id,name,category,status,rating) VALUES (?,?,?,?,?)');
    for (let i = 1; i <= suppliers; i++) {
      si.run(`SUP-${pad(i, 3)}`, `供应商${pad(i, 2)}`, ['IT设备', '办公用品', '物流', '原材料'][i % 4], 'active', 3 + (i % 3));
      if (si.changes ?? 1) out.suppliers++;
    }
    const pri = db.prepare(`INSERT OR IGNORE INTO purchase_request (request_id,request_no,supplier_id,item,amount,budget_code,requester_id,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)`);
    const poi = db.prepare('INSERT OR IGNORE INTO purchase_order (po_id,request_id,supplier_id,amount,status,expected_date,created_at) VALUES (?,?,?,?,?,?,?)');
    const gri = db.prepare('INSERT OR IGNORE INTO goods_receipt (receipt_id,po_id,received_at,qty,amount,accepted) VALUES (?,?,?,?,?,?)');
    for (let i = 1; i <= days * 2; i++) {
      const rid = `PRC-${pad(seedNo * 1000 + i)}`;
      const amount = 3000 + ((i * 137) % 90000);
      const sid = `SUP-${pad((i % suppliers) + 1, 3)}`;
      pri.run(rid, `PR-2026-11-${pad(i)}`, sid, `物料${pad(i % 24 + 1, 2)}`, amount, `BUD-${(i % 5) + 1}`, 'E005', 'ordered', day(i));
      const pid = `POC-${pad(seedNo * 1000 + i)}`;
      poi.run(pid, rid, sid, amount, 'received', day(i + 2), day(i));
      gri.run(`GRC-${pad(seedNo * 1000 + i)}`, pid, day(i + 1), 1 + (i % 5), amount, 1);
      out.prs++; out.pos++; out.receipts++;
    }
    const soi = db.prepare('INSERT OR IGNORE INTO sales_order (order_id,order_no,customer,amount,status,order_time) VALUES (?,?,?,?,?,?)');
    for (let i = 1; i <= days * 2; i++) {
      const amount = 5000 + ((i * 211) % 120000);
      const st = i % 5 === 0 ? 'paid' : i % 3 === 0 ? 'invoiced' : 'confirmed';
      soi.run(`SOC-${pad(seedNo * 1000 + i)}`, `SO-2026-11-${pad(i)}`, `客户${pad((i % customers) + 1, 2)}`, amount, st, day(i));
      out.orders++;
    }
  });
  // 由场景数据驱动记账（凭证/应收/应付/核销）
  const fin = bootstrapLedger(db);
  return { ...out, financeErrors: fin.errors.length, invoices: fin.invoices.length, receipts: fin.receipts.length, payments: fin.payments.length };
}
