// integration/manifests —— 已登记的企业系统连接器 manifest（只读优先）。
export const MANIFESTS = [
  {
    id: 'hr-employees',
    system: 'HR',
    mode: 'read_only',
    channel: 'file_json',
    objects: [{ name: 'employee', external_key: 'employee_id', of_record: 'HR', writable_fields: [], required_fields: ['employee_id', 'name', 'status'] }],
    reconcile: { count: true, tolerance: 0 }
  },
  {
    id: 'erp-purchase-orders',
    system: 'ERP',
    mode: 'read_only',
    channel: 'file_json',
    objects: [{ name: 'purchase_order', external_key: 'po_no', of_record: 'ERP', writable_fields: [], amount_field: 'amount', required_fields: ['po_no', 'supplier_id', 'amount'] }],
    reconcile: { count: true, amount_fields: ['amount'], tolerance: 0.01 }
  }
];
