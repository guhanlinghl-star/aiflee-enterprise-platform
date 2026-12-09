// analytics/pg-rehearsal —— 用 PGlite（PostgreSQL 19 WASM，进程内）演练迁移：
// 建 PG 方言 schema、搬同一批数据、用 PG 算试算与账龄，再与 SQLite 结论对比。
import { PGlite } from '@electric-sql/pglite';

const DDL = `
CREATE TABLE IF NOT EXISTS account (code text PRIMARY KEY, name text NOT NULL, type text NOT NULL);
CREATE TABLE IF NOT EXISTS voucher (
  voucher_id text PRIMARY KEY, voucher_no text NOT NULL, period text NOT NULL, voucher_date date NOT NULL,
  source_type text NOT NULL, source_id text NOT NULL, memo text,
  status text NOT NULL CHECK (status IN ('draft','posted','reversed')), created_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS voucher_line (
  line_id text PRIMARY KEY, voucher_id text NOT NULL REFERENCES voucher(voucher_id),
  account_code text NOT NULL REFERENCES account(code),
  direction text NOT NULL CHECK (direction IN ('debit','credit')),
  amount_cents bigint NOT NULL, memo text);
CREATE TABLE IF NOT EXISTS ar_item (
  ar_item_id text PRIMARY KEY, invoice_id text NOT NULL, customer text NOT NULL,
  amount numeric(18,2) NOT NULL, received numeric(18,2) NOT NULL DEFAULT 0,
  due_date date NOT NULL, status text NOT NULL, created_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS idx_vl_voucher ON voucher_line(voucher_id);
CREATE INDEX IF NOT EXISTS idx_voucher_period ON voucher(period);

-- 已过账不可改（PG 触发器写法与 SQLite 不同，这是迁移要验证的点）
CREATE OR REPLACE FUNCTION deny_posted_change() RETURNS trigger AS $$
BEGIN
  IF (SELECT status FROM voucher WHERE voucher_id = COALESCE(NEW.voucher_id, OLD.voucher_id)) = 'posted' THEN
    RAISE EXCEPTION '已过账凭证分录不可修改';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_vl_immutable ON voucher_line;
CREATE TRIGGER trg_vl_immutable BEFORE UPDATE OR DELETE ON voucher_line
  FOR EACH ROW EXECUTE FUNCTION deny_posted_change();
`;

export async function rehearse(db) {
  const pg = await PGlite.create();
  const out = { steps: [] };
  await pg.exec(DDL);
  out.steps.push('DDL 建立（含 FK、CHECK、plpgsql 触发器）');

  // 搬数据
  const accts = db.prepare('SELECT code,name,type FROM account').all();
  for (const a of accts) await pg.query('INSERT INTO account VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [a.code, a.name, a.type]);
  const vs = db.prepare('SELECT * FROM voucher').all();
  for (const v of vs) {
    await pg.query('INSERT INTO voucher VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [v.voucher_id, v.voucher_no, v.period, v.voucher_date, v.source_type, v.source_id, v.memo, v.status, new Date(v.created_at)]);
  }
  const ls = db.prepare('SELECT * FROM voucher_line').all();
  for (const l of ls) {
    await pg.query('INSERT INTO voucher_line VALUES ($1,$2,$3,$4,$5,$6)', [l.line_id, l.voucher_id, l.account_code, l.direction, String(l.amount_cents), l.memo]);
  }
  const ars = db.prepare('SELECT * FROM ar_item').all();
  for (const a of ars) {
    await pg.query('INSERT INTO ar_item VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [a.ar_item_id, a.invoice_id, a.customer, a.amount, a.received, a.due_date, a.status, new Date(a.created_at)]);
  }
  out.steps.push(`搬运 ${accts.length} 科目 / ${vs.length} 凭证 / ${ls.length} 分录 / ${ars.length} 应收`);

  // PG 独立重算
  const tb = await pg.query(`
    SELECT COALESCE(SUM(amount_cents) FILTER (WHERE direction='debit'),0)::bigint d,
           COALESCE(SUM(amount_cents) FILTER (WHERE direction='credit'),0)::bigint c
    FROM voucher_line l JOIN voucher v USING (voucher_id) WHERE v.status='posted'`);
  const d = BigInt(tb.rows[0].d), c = BigInt(tb.rows[0].c);

  // 窗口函数算账龄（SQLite 侧没有窗口函数对照，这里验证 PG 能力）
  const aging = await pg.query(`
    WITH x AS (SELECT customer, amount-received AS open_amt,
      CASE WHEN CURRENT_DATE <= due_date THEN 'current'
           WHEN CURRENT_DATE - due_date <= 30 THEN 'd1_30'
           WHEN CURRENT_DATE - due_date <= 60 THEN 'd31_60'
           WHEN CURRENT_DATE - due_date <= 90 THEN 'd61_90' ELSE 'over_90' END AS bucket
      FROM ar_item WHERE status IN ('open','partial'))
    SELECT bucket, SUM(open_amt) amt, COUNT(*) n FROM x GROUP BY bucket ORDER BY bucket`);

  // 触发器验证：试图改已过账分录必须报错
  let triggerBlocked = false;
  try {
    await pg.query("UPDATE voucher_line SET amount_cents = amount_cents + 1 WHERE voucher_id = (SELECT voucher_id FROM voucher WHERE status='posted' LIMIT 1)");
  } catch { triggerBlocked = true; }

  const sq = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='debit' THEN amount_cents END),0) d,
    COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents END),0) c FROM voucher_line l
    JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.status='posted'`).get();

  const g = await pg.query('SELECT version() v, current_database() db');
  return {
    engine: 'pglite', version: String(g.rows[0].v).split(' ').slice(0, 3).join(' '), database: g.rows[0].db,
    pg: { debit: Number(d) / 100, credit: Number(c) / 100, balanced: d === c },
    sqlite: { debit: Number(sq.d) / 100, credit: Number(sq.c) / 100 },
    aging: aging.rows.map((r) => ({ bucket: r.bucket, amount: Number(r.amt), count: Number(r.n) })),
    triggerBlocked,
    ok: d === BigInt(sq.d) && c === BigInt(sq.c) && triggerBlocked,
    steps: out.steps
  };
}
