// accounting/chart —— 标准会计科目表（一级 + 常用明细），含报表归属与借贷方向。
// 报表归属：bs=资产负债表，pl=利润表，cf=现金流量表（间接法用）。
export const CHART = [
  // ---- 资产 ----
  ['1001', '库存现金', 'asset', 'debit', 'bs.cash'],
  ['1002', '银行存款', 'asset', 'debit', 'bs.cash'],
  ['1012', '其他货币资金', 'asset', 'debit', 'bs.cash'],
  ['1122', '应收账款', 'asset', 'debit', 'bs.receivable'],
  ['1123', '预付账款', 'asset', 'debit', 'bs.prepayment'],
  ['1221', '其他应收款', 'asset', 'debit', 'bs.other_recv'],
  ['1231', '坏账准备', 'asset', 'credit', 'bs.receivable_contra'],
  ['1401', '材料采购', 'asset', 'debit', 'bs.inventory'],
  ['1403', '原材料', 'asset', 'debit', 'bs.inventory'],
  ['1405', '库存商品', 'asset', 'debit', 'bs.inventory'],
  ['1408', '委托加工物资', 'asset', 'debit', 'bs.inventory'],
  ['1601', '固定资产', 'asset', 'debit', 'bs.fixed_asset'],
  ['1602', '累计折旧', 'asset', 'credit', 'bs.fixed_asset_contra'],
  ['1604', '在建工程', 'asset', 'debit', 'bs.cip'],
  ['1701', '无形资产', 'asset', 'debit', 'bs.intangible'],
  ['1702', '累计摊销', 'asset', 'credit', 'bs.intangible_contra'],
  ['1801', '长期待摊费用', 'asset', 'debit', 'bs.lt_prepaid'],
  ['1901', '待处理财产损溢', 'asset', 'debit', 'bs.other'],
  // ---- 负债 ----
  ['2001', '短期借款', 'liability', 'credit', 'bs.st_loan'],
  ['2202', '应付账款', 'liability', 'credit', 'bs.payable'],
  ['2203', '预收账款', 'liability', 'credit', 'bs.advance'],
  ['2211', '应付职工薪酬', 'liability', 'credit', 'bs.payroll_payable'],
  ['2212', '应付社会保险费（单位）', 'liability', 'credit', 'bs.payroll_payable'],
  ['2213', '应付住房公积金（单位）', 'liability', 'credit', 'bs.payroll_payable'],
  ['2221', '应交税费-增值税', 'liability', 'credit', 'bs.tax_payable'],
  ['2222', '应交个人所得税', 'liability', 'credit', 'bs.tax_payable'],
  ['2231', '应付利息', 'liability', 'credit', 'bs.other_payable'],
  ['2241', '其他应付款-代扣款', 'liability', 'credit', 'bs.other_payable'],
  ['2242', '应交社会保险费（代扣）', 'liability', 'credit', 'bs.payroll_payable'],
  ['2501', '长期借款', 'liability', 'credit', 'bs.lt_loan'],
  // ---- 权益 ----
  ['4001', '实收资本', 'equity', 'credit', 'bs.capital'],
  ['4002', '资本公积', 'equity', 'credit', 'bs.capital_reserve'],
  ['4101', '盈余公积', 'equity', 'credit', 'bs.surplus_reserve'],
  ['4103', '本年利润', 'equity', 'credit', 'bs.retained'],
  ['4104', '利润分配', 'equity', 'credit', 'bs.retained'],
  // ---- 损益 ----
  ['5001', '生产成本', 'expense', 'debit', 'pl.cost_production'],
  ['5101', '制造费用', 'expense', 'debit', 'pl.cost_production'],
  ['5401', '劳务成本', 'expense', 'debit', 'pl.cost_service'],
  ['6001', '主营业务收入', 'revenue', 'credit', 'pl.revenue'],
  ['6051', '其他业务收入', 'revenue', 'credit', 'pl.revenue_other'],
  ['6111', '投资收益', 'revenue', 'credit', 'pl.invest_income'],
  ['6301', '营业外收入', 'revenue', 'credit', 'pl.non_op_income'],
  ['6401', '主营业务成本', 'expense', 'debit', 'pl.cost'],
  ['6402', '其他业务成本', 'expense', 'debit', 'pl.cost_other'],
  ['6403', '税金及附加', 'expense', 'debit', 'pl.tax_surcharge'],
  ['6601', '管理费用', 'expense', 'debit', 'pl.admin_expense'],
  ['6602', '研发费用', 'expense', 'debit', 'pl.rd_expense'],
  ['6603', '销售费用', 'expense', 'debit', 'pl.selling_expense'],
  ['6604', '财务费用', 'expense', 'debit', 'pl.finance_expense'],
  ['6701', '资产减值损失', 'expense', 'debit', 'pl.impairment'],
  ['6711', '营业外支出', 'expense', 'debit', 'pl.non_op_expense'],
  ['6801', '所得税费用', 'expense', 'debit', 'pl.income_tax'],
];

export const BY_CODE = new Map(CHART.map(([code, name, type, normal, report]) => [code, { code, name, type, normal, report }]));
export const isContra = (code) => ['1231', '1602', '1702'].includes(code);
export const isProfitLoss = (code) => {
  const a = BY_CODE.get(code);
  return !!a && (a.type === 'revenue' || a.type === 'expense');
};
