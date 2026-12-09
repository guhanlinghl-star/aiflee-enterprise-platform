// platform/seed —— 合成数据（可重复、确定性）：组织、人员、采购、销售、财务、合同、资产、招聘。
// 所有金额与单据都是编的，用于跑通链路与对账；不是真实企业数据。
import crypto from 'node:crypto';
import { hashPassword } from './auth.mjs';
import { CHART } from '../accounting/chart.mjs';

const now = () => new Date().toISOString();
const pad = (n, w = 4) => String(n).padStart(w, '0');
const day = (i, m = 1) => new Date(Date.UTC(2026, m - 1, 1 + (i % 27))).toISOString().slice(0, 10);
const id = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();

export const ACCOUNTS = CHART.map(([code, name, type]) => [code, name, type]);

export function seed(db) {
  const tx = (fn) => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
  tx(() => {
    // 组织
    const orgs = [['OU001', '总部', null], ['OU002', '研发', 'OU001'], ['OU003', '销售', 'OU001'], ['OU004', '财务', 'OU001']];
    const oi = db.prepare('INSERT OR IGNORE INTO org_unit (id,name,parent_id) VALUES (?,?,?)');
    for (const o of orgs) oi.run(...o);

    // 人员：E001 HR、E002 研发经理、E003 财务经理、E004 员工、E005 采购、E006 法务、E007 行政
    const emps = [
      ['E001', '王芳', 'OU001', null, 'active', '2020-01-06', 'hr'],
      ['E002', '李强', 'OU002', null, 'active', '2020-03-02', 'manager'],
      ['E003', '张敏', 'OU004', null, 'active', '2020-05-11', 'finance'],
      ['E004', '赵磊', 'OU002', 'E002', 'active', '2022-05-09', 'employee'],
      ['E005', '陈静', 'OU001', 'E002', 'active', '2021-08-16', 'procurement'],
      ['E006', '刘洋', 'OU001', null, 'active', '2021-02-01', 'legal'],
      ['E007', '周婷', 'OU001', null, 'active', '2022-11-07', 'admin'],
    ];
    const ei = db.prepare('INSERT OR IGNORE INTO employee (employee_id,name,org_id,manager_id,status,hire_date,role,password_hash) VALUES (?,?,?,?,?,?,?,?)');
    // 演示口令：aiflee-<员工编号>；生产由 IdP 接管，口令不入库或走 MFA
    for (const e of emps) ei.run(...e, hashPassword('aiflee-' + e[0]));
    // 扩到 30 人，便于看规模
    for (let i = 8; i <= 30; i++) {
      ei.run('E' + pad(i, 3), '员工' + pad(i, 2), i % 3 === 0 ? 'OU003' : 'OU002', 'E002', 'active', day(i), 'employee', hashPassword('aiflee-E' + pad(i, 3)));
    }

    // 供应商
    const si = db.prepare('INSERT OR IGNORE INTO supplier (supplier_id,name,category,status,rating) VALUES (?,?,?,?,?)');
    for (let i = 1; i <= 8; i++) si.run('SUP' + pad(i, 3), '供应商' + pad(i, 2), ['IT设备', '办公用品', '物流服务', '原材料'][i % 4], 'active', 3 + (i % 3));

    // 采购申请 → 订单 → 收货
    const pri = db.prepare(`INSERT OR IGNORE INTO purchase_request
      (request_id,request_no,supplier_id,item,amount,budget_code,requester_id,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)`);
    const poi = db.prepare('INSERT OR IGNORE INTO purchase_order (po_id,request_id,supplier_id,amount,status,expected_date,created_at) VALUES (?,?,?,?,?,?,?)');
    const gri = db.prepare('INSERT OR IGNORE INTO goods_receipt (receipt_id,po_id,received_at,qty,amount,accepted) VALUES (?,?,?,?,?,?)');
    for (let i = 1; i <= 20; i++) {
      const rid = 'PR' + pad(i);
      const amount = 5000 + i * 4200;
      const approved = i % 5 !== 0;
      pri.run(rid, 'PR-2026-' + pad(i), 'SUP' + pad((i % 8) + 1, 3), '物料' + pad(i, 2), amount, 'BUD-' + pad((i % 5) + 1), 'E004',
        approved ? 'ordered' : 'rejected', day(i));
      if (approved) {
        const pid = 'PO' + pad(i);
        poi.run(pid, rid, 'SUP' + pad((i % 8) + 1, 3), amount, 'received', day(i + 3), day(i));
        gri.run('GR' + pad(i), pid, day(i + 5), 1, amount, 1);
      }
    }

    // 销售订单
    const soi = db.prepare('INSERT OR IGNORE INTO sales_order (order_id,order_no,customer,amount,status,order_time) VALUES (?,?,?,?,?,?)');
    for (let i = 1; i <= 20; i++) soi.run('SO' + pad(i), 'SO-2026-' + pad(i), '客户' + pad((i % 6) + 1, 2), 20000 + i * 3100, i % 4 === 0 ? 'paid' : i % 3 === 0 ? 'invoiced' : 'confirmed', day(i));

    // 合同 / 资产 / 文档
    const ci = db.prepare('INSERT OR IGNORE INTO contract (contract_id,contract_no,party,amount,status,effective_date,signed_at) VALUES (?,?,?,?,?,?,?)');
    for (let i = 1; i <= 8; i++) ci.run('CT' + pad(i), 'HT-2026-' + pad(i), '客户' + pad((i % 6) + 1, 2), 50000 + i * 9000, i % 4 === 0 ? 'signed' : 'active', day(i), i % 4 === 0 ? day(i + 2) : null);
    const ai = db.prepare('INSERT OR IGNORE INTO asset (asset_id,name,category,status,location,original_value,original_net,acquired_at,book_value) VALUES (?,?,?,?,?,?,?,?,?)');
    // 购置价（含税）存 original_value；账面净值按不含税起算（进项税抵消）
    for (let i = 1; i <= 12; i++) {
      const gross = 6000 + i * 800;
      const net = +(gross / 1.13).toFixed(2);
      ai.run('AS' + pad(i), ['笔记本电脑', '服务器', '打印机', '办公桌椅'][i % 4] + pad(i, 2),
        ['IT', 'IT', '办公', '办公'][i % 4], i % 3 === 0 ? 'assigned' : 'in_stock', '总部' + (i % 3),
        gross, net, day(i), net);
    }
    const di = db.prepare('INSERT OR IGNORE INTO document (document_id,title,mime,owner,acl,version,uri,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)');
    // 8 篇员工可读，2 篇仅 HR（用于验证 ACL 过滤的两个方向）
    for (let i = 1; i <= 10; i++) di.run('DOC' + pad(i), '制度文件' + pad(i, 2) + '.pdf', 'application/pdf', 'E001',
      i <= 8 ? 'employee,manager,hr' : 'hr', 1, 'oss://kb/doc' + i + '.pdf',
      crypto.createHash('sha256').update('doc' + i).digest('hex'), day(i));

    // 招聘
    const ri = db.prepare('INSERT OR IGNORE INTO requisition (req_id,title,org_id,headcount,status,opened_at) VALUES (?,?,?,?,?,?)');
    for (let i = 1; i <= 4; i++) ri.run('REQ' + pad(i), ['后端工程师', '算法工程师', '财务专员', '采购专员'][i - 1], ['OU002', 'OU002', 'OU004', 'OU001'][i - 1], 2, 'open', day(i));
    const cai = db.prepare('INSERT OR IGNORE INTO candidate (candidate_id,req_id,name,stage,score,updated_at) VALUES (?,?,?,?,?,?)');
    const stages = ['applied', 'screened', 'interview', 'offer', 'hired', 'rejected'];
    for (let i = 1; i <= 12; i++) cai.run('CA' + pad(i), 'REQ' + pad((i % 4) + 1), '候选人' + pad(i, 2), stages[i % 6], 60 + (i * 7) % 40, day(i));
    const ofi = db.prepare('INSERT OR IGNORE INTO offer (offer_id,candidate_id,employee_id,start_date,salary,status) VALUES (?,?,?,?,?,?)');
    for (let i = 1; i <= 6; i++) ofi.run('OF' + pad(i), 'CA' + pad(i), 'E' + pad(24 + i, 3), day(i + 10), 18000 + i * 2000, i % 3 === 0 ? 'declined' : i % 2 === 0 ? 'accepted' : 'issued');
    const oci = db.prepare('INSERT OR IGNORE INTO onboarding_case (case_id,employee_id,start_date,status,tasks_json,created_at) VALUES (?,?,?,?,?,?)');
    for (let i = 1; i <= 6; i++) oci.run('OB' + pad(i), 'E' + pad(24 + i, 3), day(i + 12), i % 3 === 0 ? 'confirmed' : i % 2 === 0 ? 'probation' : 'in_progress', JSON.stringify(['账号', '工位', '导师', '培训']), day(i));

    // 科目
    const aci = db.prepare('INSERT OR IGNORE INTO account (code,name,type) VALUES (?,?,?)');
    for (const a of ACCOUNTS) aci.run(...a);

    // 预算（5 个科目 × 2026 年）
    const bi = db.prepare('INSERT OR IGNORE INTO budget (budget_code,year,subject,amount,used,owner_org) VALUES (?,?,?,?,?,?)');
    const subjects = ['IT设备', '差旅', '办公', '市场', '人力'];
    for (let i = 0; i < 5; i++) bi.run('BUD-' + (i + 1), 2026, subjects[i], 500000 + i * 200000, 0, 'OU00' + ((i % 4) + 1));
  });
  return summary(db);
}

export function summary(db) {
  const c = (t) => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  return {
    employees: c('employee'), suppliers: c('supplier'), purchase_requests: c('purchase_request'),
    purchase_orders: c('purchase_order'), receipts: c('goods_receipt'), sales_orders: c('sales_order'),
    contracts: c('contract'), assets: c('asset'), documents: c('document'),
    requisitions: c('requisition'), candidates: c('candidate'), offers: c('offer'), onboarding: c('onboarding_case'),
    accounts: c('account'), vouchers: c('voucher'), ar_items: c('ar_item'), invoices: c('invoice')
  };
}
