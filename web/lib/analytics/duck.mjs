// analytics/duck —— DuckDB 分析层：从 SQLite 抽事实到列存，独立重算报表做双算对账。
// 用途：证明"同一套数据、两个引擎、结论必须一致"。
import { DuckDBInstance } from '@duckdb/node-api';

export async function withDuck(fn, path = ':memory:') {
  const inst = await DuckDBInstance.create(path);
  const conn = await inst.connect();
  try { return await fn(conn); } finally { conn.closeSync?.(); }
}

/** 把凭证事实灌进 DuckDB（列存），返回行数。 */
export async function loadFacts(conn, { vouchers, lines }) {
  await conn.run('CREATE OR REPLACE TABLE voucher (voucher_id VARCHAR, period VARCHAR, status VARCHAR, source_type VARCHAR, voucher_date VARCHAR)');
  await conn.run('CREATE OR REPLACE TABLE voucher_line (voucher_id VARCHAR, account_code VARCHAR, direction VARCHAR, amount_cents BIGINT)');
  for (const v of vouchers) await conn.run('INSERT INTO voucher VALUES ($1,$2,$3,$4,$5)', v);
  for (const l of lines) await conn.run('INSERT INTO voucher_line VALUES ($1,$2,$3,$4)', l);
  return { vouchers: vouchers.length, lines: lines.length };
}

/** 用 DuckDB 独立算试算平衡与损益，返回与 SQLite 对比所需的数字（元）。 */
export async function duckStatements(conn, { period = null } = {}) {
  const p = period;
  const where = p ? `AND v.period = '${p}'` : '';
  const tb = await conn.runAndReadAll(`
    SELECT SUM(amount_cents) FILTER (WHERE direction='debit') d,
           SUM(amount_cents) FILTER (WHERE direction='credit') c,
           COUNT(*) n
    FROM voucher_line l JOIN voucher v USING (voucher_id)
    WHERE v.status='posted' ${where}`);
  const row = tb.getRowObjects()[0] || {};
  const d = Number(row.d || 0), c = Number(row.c || 0);
  const pl = await conn.runAndReadAll(`
    SELECT
      SUM(CASE WHEN direction='credit' AND account_code LIKE '6%' THEN amount_cents ELSE 0 END) revenue,
      SUM(CASE WHEN direction='debit'  AND account_code LIKE '6%' THEN amount_cents ELSE 0 END) expense
    FROM voucher_line l JOIN voucher v USING (voucher_id)
    WHERE v.status='posted' ${p ? `AND v.period='${p}'` : ''}`);
  const pr = pl.getRowObjects()[0] || {};
  return { debit: d / 100, credit: c / 100, balanced: d === c, lines: Number(row.n || 0), revenue: Number(pr.revenue || 0) / 100, expense: Number(pr.expense || 0) / 100, netProfit: (Number(pr.revenue || 0) - Number(pr.expense || 0)) / 100 };
}

/** 导出 Parquet（冷/温层落地）。 */
export async function exportParquet(conn, dir) {
  await conn.run(`COPY voucher TO '${dir}/voucher.parquet' (FORMAT PARQUET)`);
  await conn.run(`COPY voucher_line TO '${dir}/voucher_line.parquet' (FORMAT PARQUET)`);
  const q = await conn.runAndReadAll(`SELECT COUNT(*) n FROM read_parquet('${dir}/voucher_line.parquet')`);
  return { dir, lines: Number(q.getRowObjects()[0].n) };
}

/** SQLite ↔ DuckDB 双算对账。 */
export async function crossCheck(db) {
  const vouchers = db.prepare("SELECT voucher_id, period, status, source_type, voucher_date FROM voucher WHERE status='posted'").all().map((v) => [v.voucher_id, v.period, v.status, v.source_type, v.voucher_date]);
  const lines = db.prepare("SELECT l.voucher_id, l.account_code, l.direction, l.amount_cents FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.status='posted'").all().map((l) => [l.voucher_id, l.account_code, l.direction, Number(l.amount_cents)]);
  return withDuck(async (conn) => {
    await loadFacts(conn, { vouchers, lines });
    const duck = await duckStatements(conn);
    const sq = db.prepare(`SELECT SUM(CASE WHEN direction='debit' THEN amount_cents END) d, SUM(CASE WHEN direction='credit' THEN amount_cents END) c FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE v.status='posted'`).get();
    const sqlite = { debit: Number(sq.d) / 100, credit: Number(sq.c) / 100 };
    return {
      engine: 'duckdb', version: (await conn.runAndReadAll('SELECT version() v')).getRowObjects()[0].v,
      duckdb: duck, sqlite,
      diff: { debit: +(duck.debit - sqlite.debit).toFixed(2), credit: +(duck.credit - sqlite.credit).toFixed(2) },
      ok: duck.debit === sqlite.debit && duck.credit === sqlite.credit && duck.balanced
    };
  });
}
