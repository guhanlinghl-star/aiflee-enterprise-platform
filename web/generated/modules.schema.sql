-- 由 modules-catalog.jsonl 生成，请勿手改
CREATE TABLE IF NOT EXISTS m_gl_01 (
  "id" TEXT PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT,
  "parent_code" TEXT,
  "normal_side" TEXT,
  "report_line" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_02 (
  "id" TEXT PRIMARY KEY,
  "voucher_no" TEXT,
  "period" TEXT,
  "date" TEXT,
  "source_type" TEXT,
  "source_id" TEXT,
  "memo" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','posted','reversed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_03 (
  "id" TEXT PRIMARY KEY,
  "voucher_id" TEXT,
  "account_code" INTEGER,
  "direction" TEXT,
  "amount_cents" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'posted' CHECK ("status" IN ('posted','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_04 (
  "id" TEXT PRIMARY KEY,
  "template_code" TEXT,
  "lines_json" TEXT,
  "auto_reverse" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_05 (
  "id" TEXT PRIMARY KEY,
  "dim_code" TEXT,
  "name" TEXT NOT NULL,
  "values_json" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_06 (
  "id" TEXT PRIMARY KEY,
  "dim_code" TEXT,
  "value_code" TEXT,
  "name" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_07 (
  "id" TEXT PRIMARY KEY,
  "account_code" INTEGER,
  "period" TEXT,
  "opening" TEXT,
  "debit" TEXT,
  "credit" TEXT,
  "closing" TEXT,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_08 (
  "id" TEXT PRIMARY KEY,
  "account_code" INTEGER,
  "date" TEXT,
  "voucher_no" TEXT,
  "amount" NUMERIC,
  "balance" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_09 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "total_debit" NUMERIC,
  "total_credit" NUMERIC,
  "balanced" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_10 (
  "id" TEXT PRIMARY KEY,
  "account_code" INTEGER,
  "period" TEXT,
  "opening" TEXT,
  "period_debit" TEXT,
  "period_credit" TEXT,
  "closing" TEXT,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_11 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "line" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_12 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "line" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_13 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "line" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_14 (
  "id" TEXT PRIMARY KEY,
  "template_code" TEXT,
  "name" TEXT NOT NULL,
  "layout_json" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_15 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "closed_by" INTEGER,
  "closed_at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','closing','closed','reopened')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_16 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "action" TEXT,
  "actor" TEXT,
  "at" TEXT,
  "evidence" TEXT,
  "status" TEXT NOT NULL DEFAULT 'recorded' CHECK ("status" IN ('recorded','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_17 (
  "id" TEXT PRIMARY KEY,
  "year" TEXT,
  "retained_earnings" TEXT,
  "carry_forward" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_18 (
  "id" TEXT PRIMARY KEY,
  "currency" TEXT,
  "period" TEXT,
  "rate_type" NUMERIC,
  "rate" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_19 (
  "id" TEXT PRIMARY KEY,
  "currency_code" TEXT,
  "name" TEXT NOT NULL,
  "decimals" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_gl_20 (
  "id" TEXT PRIMARY KEY,
  "voucher_id" TEXT,
  "currency" TEXT,
  "rate" NUMERIC,
  "local_amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_01 (
  "id" TEXT PRIMARY KEY,
  "customer_id" TEXT,
  "name" TEXT NOT NULL,
  "tax_no" TEXT,
  "credit_limit" NUMERIC,
  "currency" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','suspended','blacklist')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_02 (
  "id" TEXT PRIMARY KEY,
  "invoice_no" TEXT,
  "buyer" TEXT,
  "invoice_date" TEXT,
  "amount" NUMERIC,
  "tax" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','issued','red','paid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_03 (
  "id" TEXT PRIMARY KEY,
  "invoice_id" TEXT,
  "customer" TEXT,
  "amount" NUMERIC,
  "received" TEXT,
  "due_date" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','partial','settled','written_off')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_04 (
  "id" TEXT PRIMARY KEY,
  "receipt_no" TEXT,
  "customer" TEXT,
  "amount" NUMERIC,
  "method" TEXT,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'received' CHECK ("status" IN ('received','bounced')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_05 (
  "id" TEXT PRIMARY KEY,
  "receipt_id" TEXT,
  "ar_item_id" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'applied' CHECK ("status" IN ('applied','reversed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_06 (
  "id" TEXT PRIMARY KEY,
  "customer" TEXT,
  "bucket" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_07 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "method" TEXT,
  "amount" NUMERIC,
  "evidence" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','approved')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_08 (
  "id" TEXT PRIMARY KEY,
  "ar_item_id" TEXT,
  "amount" NUMERIC,
  "reason" TEXT,
  "approver" TEXT,
  "status" TEXT NOT NULL DEFAULT 'approved' CHECK ("status" IN ('approved','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_09 (
  "id" TEXT PRIMARY KEY,
  "customer" TEXT,
  "amount" NUMERIC,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'received' CHECK ("status" IN ('received','applied','refunded')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_10 (
  "id" TEXT PRIMARY KEY,
  "contract_id" TEXT,
  "total" NUMERIC,
  "recognized" TEXT,
  "remaining" TEXT,
  "status" TEXT NOT NULL DEFAULT 'recognized' CHECK ("status" IN ('recognized','deferred')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_11 (
  "id" TEXT PRIMARY KEY,
  "customer" TEXT,
  "period" TEXT,
  "amount" NUMERIC,
  "confirmed_at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','sent','confirmed','disputed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ar_12 (
  "id" TEXT PRIMARY KEY,
  "customer" TEXT,
  "level" INTEGER,
  "at" TEXT,
  "outcome" TEXT,
  "status" TEXT NOT NULL DEFAULT 'planned' CHECK ("status" IN ('planned','sent','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_01 (
  "id" TEXT PRIMARY KEY,
  "supplier_id" TEXT,
  "name" TEXT NOT NULL,
  "tax_no" TEXT,
  "payment_terms" TEXT,
  "bank" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','suspended','blacklist')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_02 (
  "id" TEXT PRIMARY KEY,
  "invoice_no" TEXT,
  "supplier" TEXT,
  "amount" NUMERIC,
  "tax" TEXT,
  "po_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','matched','approved','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_03 (
  "id" TEXT PRIMARY KEY,
  "invoice_id" TEXT,
  "supplier" TEXT,
  "amount" NUMERIC,
  "paid" TEXT,
  "due_date" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','partial','settled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_04 (
  "id" TEXT PRIMARY KEY,
  "request_no" TEXT,
  "supplier" TEXT,
  "amount" NUMERIC,
  "applicant" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','submitted','approved','paid','rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_05 (
  "id" TEXT PRIMARY KEY,
  "payment_no" TEXT,
  "supplier" TEXT,
  "amount" NUMERIC,
  "bank_account" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'paid' CHECK ("status" IN ('paid','failed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_06 (
  "id" TEXT PRIMARY KEY,
  "po_id" TEXT,
  "gr_id" TEXT,
  "invoice_id" TEXT,
  "diff_amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','matched','exception')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_07 (
  "id" TEXT PRIMARY KEY,
  "supplier" TEXT,
  "amount" NUMERIC,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'paid' CHECK ("status" IN ('paid','applied','refunded')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_08 (
  "id" TEXT PRIMARY KEY,
  "gr_id" TEXT,
  "amount" NUMERIC,
  "period" TEXT,
  "status" TEXT NOT NULL DEFAULT 'estimated' CHECK ("status" IN ('estimated','reversed','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ap_09 (
  "id" TEXT PRIMARY KEY,
  "supplier" TEXT,
  "bucket" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_fa_01 (
  "id" TEXT PRIMARY KEY,
  "asset_id" TEXT,
  "name" TEXT NOT NULL,
  "category" TEXT,
  "original_net" TEXT,
  "book_value" TEXT,
  "status" TEXT NOT NULL DEFAULT 'in_stock' CHECK ("status" IN ('in_stock','assigned','retired','disposed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_fa_02 (
  "id" TEXT PRIMARY KEY,
  "category" TEXT,
  "depreciation_method" TEXT,
  "useful_life" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_fa_03 (
  "id" TEXT PRIMARY KEY,
  "asset_id" TEXT,
  "period" TEXT,
  "amount" NUMERIC,
  "book_after" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_fa_04 (
  "id" TEXT PRIMARY KEY,
  "asset_id" TEXT,
  "employee" TEXT,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'assigned' CHECK ("status" IN ('assigned','returned','transferred')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_fa_05 (
  "id" TEXT PRIMARY KEY,
  "asset_id" TEXT,
  "period" TEXT,
  "recoverable" TEXT,
  "impairment" TEXT,
  "status" TEXT NOT NULL DEFAULT 'tested' CHECK ("status" IN ('tested','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_fa_06 (
  "id" TEXT PRIMARY KEY,
  "asset_id" TEXT,
  "method" TEXT,
  "proceeds" TEXT,
  "gain_loss" TEXT,
  "status" TEXT NOT NULL DEFAULT 'approved' CHECK ("status" IN ('approved','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_fa_07 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "location" TEXT,
  "counted" INTEGER,
  "diff" TEXT,
  "status" TEXT NOT NULL DEFAULT 'planned' CHECK ("status" IN ('planned','counting','done')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_fa_08 (
  "id" TEXT PRIMARY KEY,
  "cip_id" TEXT,
  "name" TEXT NOT NULL,
  "budget" TEXT,
  "accumulated" TEXT,
  "status" TEXT NOT NULL DEFAULT 'in_progress' CHECK ("status" IN ('in_progress','transferred')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_01 (
  "id" TEXT PRIMARY KEY,
  "expense_id" TEXT,
  "employee" TEXT,
  "category" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','submitted','approved','posted','rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_02 (
  "id" TEXT PRIMARY KEY,
  "budget_code" TEXT,
  "year" TEXT,
  "amount" NUMERIC,
  "used" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_03 (
  "id" TEXT PRIMARY KEY,
  "budget_code" TEXT,
  "amount" NUMERIC,
  "source_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'consumed' CHECK ("status" IN ('consumed','released')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_04 (
  "id" TEXT PRIMARY KEY,
  "cc_code" TEXT,
  "name" TEXT NOT NULL,
  "org_id" TEXT,
  "owner" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_05 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "rule_id" TEXT,
  "amount" NUMERIC,
  "allocations_json" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_06 (
  "id" TEXT PRIMARY KEY,
  "rule_code" TEXT,
  "basis" TEXT,
  "driver" TEXT,
  "targets_json" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_07 (
  "id" TEXT PRIMARY KEY,
  "item" TEXT,
  "version" INTEGER,
  "material" TEXT,
  "labor" TEXT,
  "overhead" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','revised')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_08 (
  "id" TEXT PRIMARY KEY,
  "item" TEXT,
  "period" TEXT,
  "standard" TEXT,
  "actual" TEXT,
  "variance" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','confirmed','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_09 (
  "id" TEXT PRIMARY KEY,
  "item" TEXT,
  "period" TEXT,
  "material" TEXT,
  "labor" TEXT,
  "overhead" TEXT,
  "total" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','confirmed','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_co_10 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "from_cc" TEXT,
  "to_cc" TEXT,
  "amount" NUMERIC,
  "basis" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tr_01 (
  "id" TEXT PRIMARY KEY,
  "account_id" INTEGER,
  "bank" TEXT,
  "account_no" INTEGER,
  "currency" TEXT,
  "gl_code" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tr_02 (
  "id" TEXT PRIMARY KEY,
  "txn_id" TEXT,
  "account_id" INTEGER,
  "at" TEXT,
  "amount" NUMERIC,
  "direction" TEXT,
  "ref" TEXT,
  "status" TEXT NOT NULL DEFAULT 'imported' CHECK ("status" IN ('imported','matched','unmatched')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tr_03 (
  "id" TEXT PRIMARY KEY,
  "account_id" INTEGER,
  "period" TEXT,
  "book_balance" NUMERIC,
  "bank_balance" NUMERIC,
  "diff" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','balanced','exception')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tr_04 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "type" TEXT,
  "amount" NUMERIC,
  "actual" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','approved','executed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tr_05 (
  "id" TEXT PRIMARY KEY,
  "bill_no" TEXT,
  "type" TEXT,
  "amount" NUMERIC,
  "due_date" TEXT,
  "status" TEXT NOT NULL DEFAULT 'received' CHECK ("status" IN ('received','endorsed','discounted','matured')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tr_06 (
  "id" TEXT PRIMARY KEY,
  "loan_id" TEXT,
  "lender" TEXT,
  "principal" TEXT,
  "rate" NUMERIC,
  "maturity" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','repaid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tx_01 (
  "id" TEXT PRIMARY KEY,
  "tax_code" TEXT,
  "name" TEXT NOT NULL,
  "rate" NUMERIC,
  "scope" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tx_02 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "tax_code" TEXT,
  "base" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','declared')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tx_03 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "tax_code" TEXT,
  "base" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','declared','transferred_out')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tx_04 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "output" TEXT,
  "input" TEXT,
  "payable" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','filed','paid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tx_05 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "employee" TEXT,
  "taxable" TEXT,
  "tax" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','declared','paid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tx_06 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "employee" TEXT,
  "base" TEXT,
  "employer" TEXT,
  "employee_part" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','declared','paid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tx_07 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "taxable" TEXT,
  "rate" NUMERIC,
  "tax" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','declared','paid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_tx_08 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "type" TEXT,
  "base" TEXT,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','declared')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_pr_01 (
  "id" TEXT PRIMARY KEY,
  "run_id" TEXT,
  "period" TEXT,
  "total_gross" NUMERIC,
  "total_net" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','calculated','approved','paid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_pr_02 (
  "id" TEXT PRIMARY KEY,
  "run_id" TEXT,
  "employee" TEXT,
  "gross" TEXT,
  "si" TEXT,
  "tax" TEXT,
  "net" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','approved','paid','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_pr_03 (
  "id" TEXT PRIMARY KEY,
  "period" TEXT,
  "employee" TEXT,
  "amount" NUMERIC,
  "type" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','approved','paid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_pr_04 (
  "id" TEXT PRIMARY KEY,
  "year" TEXT,
  "employee" TEXT,
  "refund" TEXT,
  "payable" TEXT,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','declared')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ic_01 (
  "id" TEXT PRIMARY KEY,
  "instance_id" TEXT,
  "key" TEXT,
  "version" INTEGER,
  "current_node" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','completed','rejected','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ic_02 (
  "id" TEXT PRIMARY KEY,
  "task_id" TEXT,
  "instance_id" TEXT,
  "assignee" TEXT,
  "action" TEXT,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','done','delegated','escalated')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ic_03 (
  "id" TEXT PRIMARY KEY,
  "action" TEXT,
  "role" TEXT,
  "conflict_with" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ic_04 (
  "id" TEXT PRIMARY KEY,
  "seq" INTEGER,
  "actor" TEXT,
  "action" TEXT,
  "object" TEXT,
  "hash" TEXT,
  "prev_hash" TEXT,
  "object_type" TEXT,
  "object_id" TEXT,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'recorded' CHECK ("status" IN ('recorded','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ic_05 (
  "id" TEXT PRIMARY KEY,
  "at" TEXT,
  "head_hash" TEXT,
  "signature" TEXT,
  "entries" TEXT,
  "status" TEXT NOT NULL DEFAULT 'anchored' CHECK ("status" IN ('anchored','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ic_06 (
  "id" TEXT PRIMARY KEY,
  "policy_id" TEXT,
  "role" TEXT,
  "resource" TEXT,
  "field" TEXT,
  "effect" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ic_07 (
  "id" TEXT PRIMARY KEY,
  "dataset" TEXT,
  "level" INTEGER,
  "pii" TEXT,
  "retention_years" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_ic_08 (
  "id" TEXT PRIMARY KEY,
  "attachment_id" TEXT,
  "voucher_id" TEXT,
  "sha256" TEXT,
  "mime" TEXT,
  "status" TEXT NOT NULL DEFAULT 'uploaded' CHECK ("status" IN ('uploaded','linked')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_01 (
  "id" TEXT PRIMARY KEY,
  "item_code" TEXT,
  "name" TEXT NOT NULL,
  "spec" TEXT,
  "unit" TEXT,
  "category" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','obsolete')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_02 (
  "id" TEXT PRIMARY KEY,
  "category_code" TEXT,
  "name" TEXT NOT NULL,
  "parent" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_03 (
  "id" TEXT PRIMARY KEY,
  "supplier_id" TEXT,
  "docs_json" TEXT,
  "reviewer" TEXT,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'applied' CHECK ("status" IN ('applied','reviewed','approved','rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_04 (
  "id" TEXT PRIMARY KEY,
  "supplier_id" TEXT,
  "period" TEXT,
  "otd" TEXT,
  "quality" TEXT,
  "score" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'calculated' CHECK ("status" IN ('calculated','confirmed','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_05 (
  "id" TEXT PRIMARY KEY,
  "request_id" TEXT,
  "item" TEXT,
  "amount" NUMERIC,
  "budget_code" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','submitted','approved','rejected','ordered','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_06 (
  "id" TEXT PRIMARY KEY,
  "rfq_id" TEXT,
  "items_json" TEXT,
  "quotes_json" TEXT,
  "winner" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','closed','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_07 (
  "id" TEXT PRIMARY KEY,
  "po_id" TEXT,
  "request_id" TEXT,
  "supplier" TEXT,
  "amount" NUMERIC,
  "supplier_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','received','closed','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_08 (
  "id" TEXT PRIMARY KEY,
  "receipt_id" TEXT,
  "po_id" TEXT,
  "qty" NUMERIC,
  "amount" NUMERIC,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'received' CHECK ("status" IN ('received','rejected','returned')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_09 (
  "id" TEXT PRIMARY KEY,
  "qc_id" TEXT,
  "receipt_id" TEXT,
  "sample" TEXT,
  "result" TEXT,
  "defects" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','passed','failed','concession')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_10 (
  "id" TEXT PRIMARY KEY,
  "return_id" TEXT,
  "po_id" TEXT,
  "qty" NUMERIC,
  "amount" NUMERIC,
  "reason" TEXT,
  "status" TEXT NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested','approved','posted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_11 (
  "id" TEXT PRIMARY KEY,
  "item" TEXT,
  "warehouse" TEXT,
  "qty" NUMERIC,
  "avg_cost" TEXT,
  "status" TEXT NOT NULL DEFAULT 'view' CHECK ("status" IN ('view')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_12 (
  "id" TEXT PRIMARY KEY,
  "txn_id" TEXT,
  "item" TEXT,
  "warehouse" TEXT,
  "direction" TEXT,
  "qty" NUMERIC,
  "cost" TEXT,
  "status" TEXT NOT NULL DEFAULT 'recorded' CHECK ("status" IN ('recorded','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_13 (
  "id" TEXT PRIMARY KEY,
  "warehouse_id" TEXT,
  "name" TEXT NOT NULL,
  "location" TEXT,
  "type" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_14 (
  "id" TEXT PRIMARY KEY,
  "bin_id" TEXT,
  "warehouse_id" TEXT,
  "code" TEXT NOT NULL,
  "capacity" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_15 (
  "id" TEXT PRIMARY KEY,
  "batch_no" TEXT,
  "item" TEXT,
  "qty" NUMERIC,
  "mfg_date" TEXT,
  "exp_date" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','consumed','expired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_16 (
  "id" TEXT PRIMARY KEY,
  "transfer_id" TEXT,
  "from_wh" TEXT,
  "to_wh" TEXT,
  "qty" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','shipped','received')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_17 (
  "id" TEXT PRIMARY KEY,
  "count_id" INTEGER,
  "warehouse" TEXT,
  "book_qty" NUMERIC,
  "actual_qty" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'planned' CHECK ("status" IN ('planned','counting','done')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_18 (
  "id" TEXT PRIMARY KEY,
  "item" TEXT,
  "warehouse" TEXT,
  "min_qty" NUMERIC,
  "max_qty" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_19 (
  "id" TEXT PRIMARY KEY,
  "item" TEXT,
  "warehouse" TEXT,
  "type" TEXT,
  "level" INTEGER,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','acknowledged','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_20 (
  "id" TEXT PRIMARY KEY,
  "item" TEXT,
  "period" TEXT,
  "qty" NUMERIC,
  "method" TEXT,
  "confidence" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','approved')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_21 (
  "id" TEXT PRIMARY KEY,
  "run_id" TEXT,
  "period" TEXT,
  "demands_json" TEXT,
  "supplies_json" TEXT,
  "status" TEXT NOT NULL DEFAULT 'planned' CHECK ("status" IN ('planned','released')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_22 (
  "id" TEXT PRIMARY KEY,
  "wo_id" TEXT,
  "item" TEXT,
  "qty" NUMERIC,
  "start" TEXT,
  "end" TEXT,
  "status" TEXT NOT NULL DEFAULT 'planned' CHECK ("status" IN ('planned','released','in_progress','completed','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_23 (
  "id" TEXT PRIMARY KEY,
  "issue_id" TEXT,
  "wo_id" TEXT,
  "item" TEXT,
  "qty" NUMERIC,
  "cost" TEXT,
  "status" TEXT NOT NULL DEFAULT 'issued' CHECK ("status" IN ('issued','returned')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_24 (
  "id" TEXT PRIMARY KEY,
  "os_id" TEXT,
  "supplier" TEXT,
  "item" TEXT,
  "qty" NUMERIC,
  "cost" TEXT,
  "status" TEXT NOT NULL DEFAULT 'issued' CHECK ("status" IN ('issued','received','settled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_25 (
  "id" TEXT PRIMARY KEY,
  "order_id" TEXT,
  "customer" TEXT,
  "amount" NUMERIC,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','confirmed','shipped','invoiced','paid','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_26 (
  "id" TEXT PRIMARY KEY,
  "ship_id" TEXT,
  "order_id" TEXT,
  "carrier" TEXT,
  "tracking" TEXT,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'picked' CHECK ("status" IN ('picked','shipped','delivered','returned')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_27 (
  "id" TEXT PRIMARY KEY,
  "return_id" TEXT,
  "order_id" TEXT,
  "qty" NUMERIC,
  "amount" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested','approved','received','credited')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_28 (
  "id" TEXT PRIMARY KEY,
  "customer" TEXT,
  "limit" NUMERIC,
  "used" NUMERIC,
  "hold" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','frozen')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_29 (
  "id" TEXT PRIMARY KEY,
  "policy_id" TEXT,
  "customer" TEXT,
  "item" TEXT,
  "price" NUMERIC,
  "valid_from" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_sc_30 (
  "id" TEXT PRIMARY KEY,
  "supplier_id" TEXT,
  "portal_user" TEXT,
  "capabilities" TEXT,
  "status" TEXT NOT NULL DEFAULT 'invited' CHECK ("status" IN ('invited','active')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_01 (
  "id" TEXT PRIMARY KEY,
  "org_id" TEXT,
  "name" TEXT NOT NULL,
  "parent_id" TEXT,
  "type" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_02 (
  "id" TEXT PRIMARY KEY,
  "position_id" TEXT,
  "name" TEXT NOT NULL,
  "org_id" TEXT,
  "grade" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_03 (
  "id" TEXT PRIMARY KEY,
  "employee_id" TEXT,
  "name" TEXT NOT NULL,
  "org_id" TEXT,
  "manager_id" TEXT,
  "role" TEXT,
  "status" TEXT NOT NULL DEFAULT 'probation' CHECK ("status" IN ('probation','active','left')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_04 (
  "id" TEXT PRIMARY KEY,
  "req_id" TEXT,
  "title" TEXT NOT NULL,
  "org_id" TEXT,
  "headcount" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','filled','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_05 (
  "id" TEXT PRIMARY KEY,
  "candidate_id" TEXT,
  "req_id" TEXT,
  "stage" TEXT,
  "score" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'applied' CHECK ("status" IN ('applied','screened','interview','offer','hired','rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_06 (
  "id" TEXT PRIMARY KEY,
  "offer_id" TEXT,
  "candidate" TEXT,
  "start_date" TEXT,
  "salary" TEXT,
  "status" TEXT NOT NULL DEFAULT 'issued' CHECK ("status" IN ('issued','accepted','declined')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_07 (
  "id" TEXT PRIMARY KEY,
  "case_id" TEXT,
  "employee_id" TEXT,
  "tasks_json" TEXT,
  "status" TEXT NOT NULL DEFAULT 'in_progress' CHECK ("status" IN ('in_progress','probation','confirmed','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_08 (
  "id" TEXT PRIMARY KEY,
  "case_id" TEXT,
  "employee_id" TEXT,
  "last_day" TEXT,
  "handover" TEXT,
  "status" TEXT NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested','approved','handover','done')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_09 (
  "id" TEXT PRIMARY KEY,
  "employee_id" TEXT,
  "date" TEXT,
  "shift" TEXT,
  "in" TEXT,
  "out" TEXT,
  "hours" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'recorded' CHECK ("status" IN ('recorded','exception')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_10 (
  "id" TEXT PRIMARY KEY,
  "employee" TEXT,
  "type" TEXT,
  "year" TEXT,
  "entitled" TEXT,
  "used" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','closed','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_11 (
  "id" TEXT PRIMARY KEY,
  "leave_id" TEXT,
  "employee" TEXT,
  "type" TEXT,
  "days" TEXT,
  "status" TEXT NOT NULL DEFAULT 'submitted' CHECK ("status" IN ('submitted','approved','rejected','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_12 (
  "id" TEXT PRIMARY KEY,
  "goal_id" TEXT,
  "employee" TEXT,
  "cycle" TEXT,
  "weight" NUMERIC,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','submitted','self_reviewed','manager_reviewed','calibrated')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_13 (
  "id" TEXT PRIMARY KEY,
  "goal_id" TEXT,
  "stage" TEXT,
  "score" NUMERIC,
  "reviewer" TEXT,
  "status" TEXT NOT NULL DEFAULT 'self' CHECK ("status" IN ('self','manager','calibration')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_14 (
  "id" TEXT PRIMARY KEY,
  "objective_id" TEXT,
  "title" TEXT NOT NULL,
  "kr_count" INTEGER,
  "progress" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','scored')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_hr_15 (
  "id" TEXT PRIMARY KEY,
  "course_id" TEXT,
  "name" TEXT NOT NULL,
  "hours" NUMERIC,
  "participants" TEXT,
  "status" TEXT NOT NULL DEFAULT 'planned' CHECK ("status" IN ('planned','ongoing','completed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_01 (
  "id" TEXT PRIMARY KEY,
  "document_id" TEXT,
  "title" TEXT NOT NULL,
  "mime" TEXT,
  "owner" TEXT,
  "acl" TEXT,
  "sha256" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_02 (
  "id" TEXT PRIMARY KEY,
  "chunk_id" TEXT,
  "document_id" TEXT,
  "seq" INTEGER,
  "text" TEXT,
  "tokens" TEXT,
  "status" TEXT NOT NULL DEFAULT 'indexed' CHECK ("status" IN ('indexed','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_03 (
  "id" TEXT PRIMARY KEY,
  "chunk_id" TEXT,
  "embedding" TEXT,
  "model" TEXT,
  "status" TEXT NOT NULL DEFAULT 'indexed' CHECK ("status" IN ('indexed','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_04 (
  "id" TEXT PRIMARY KEY,
  "case_id" TEXT,
  "query" TEXT,
  "expect" TEXT,
  "recall" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','retired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_05 (
  "id" TEXT PRIMARY KEY,
  "dataset" TEXT,
  "owner" TEXT,
  "sla" TEXT,
  "fields_json" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','deprecated')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_06 (
  "id" TEXT PRIMARY KEY,
  "entity" TEXT,
  "table" TEXT,
  "dataset" TEXT,
  "level" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_07 (
  "id" TEXT PRIMARY KEY,
  "from" TEXT,
  "to" TEXT,
  "type" TEXT,
  "run_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'recorded' CHECK ("status" IN ('recorded','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_08 (
  "id" TEXT PRIMARY KEY,
  "task_id" TEXT,
  "dataset" TEXT,
  "cron" TEXT,
  "last_run" TEXT,
  "rows" TEXT,
  "status" TEXT NOT NULL DEFAULT 'scheduled' CHECK ("status" IN ('scheduled','running','ok','failed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_09 (
  "id" TEXT PRIMARY KEY,
  "connector_id" TEXT,
  "system" TEXT,
  "auth_ref" TEXT,
  "objects_json" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_10 (
  "id" TEXT PRIMARY KEY,
  "action" TEXT,
  "object_type" TEXT,
  "object_id" TEXT,
  "actor" TEXT,
  "state" TEXT,
  "status" TEXT NOT NULL DEFAULT 'succeeded' CHECK ("status" IN ('succeeded','failed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_11 (
  "id" TEXT PRIMARY KEY,
  "event_id" TEXT,
  "type" TEXT,
  "payload" TEXT,
  "at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'recorded' CHECK ("status" IN ('recorded','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);

CREATE TABLE IF NOT EXISTS m_kb_12 (
  "id" TEXT PRIMARY KEY,
  "mdm_id" TEXT,
  "type" TEXT,
  "canonical" TEXT,
  "aliases" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','merged')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  source_system TEXT
);
