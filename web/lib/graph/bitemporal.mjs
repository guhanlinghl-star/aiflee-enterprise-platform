// graph/bitemporal —— 双时态边（吸收 Graphiti 设计）：valid_from/to 是"事实何时为真"，recorded_at 是"系统何时知道"。
// 关键：过期不覆盖、只标失效；查询可按任一轴回看。
export const DDL = [
  `CREATE TABLE IF NOT EXISTS edge_bitemporal (
    id TEXT PRIMARY KEY, src_type TEXT NOT NULL, src_id TEXT NOT NULL, rel TEXT NOT NULL,
    dst_type TEXT NOT NULL, dst_id TEXT NOT NULL,
    valid_from TEXT NOT NULL, valid_to TEXT, recorded_at TEXT NOT NULL,
    superseded_by TEXT, payload_json TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_bt_lookup ON edge_bitemporal(src_type, src_id, rel)`,
];

export const now = () => new Date().toISOString();

/** 断言一条事实；同 (src,rel,dst) 的旧版本自动标失效并指向新版本（不删除）。 */
export function assertFact(db, { srcType, srcId, rel, dstType, dstId, validFrom = now(), validTo = null, recordedAt = now(), payload = null }) {
  for (const d of DDL) db.exec(d);
  const id = `BT-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  const old = db.prepare(`SELECT id FROM edge_bitemporal WHERE src_type=? AND src_id=? AND rel=? AND dst_type=? AND dst_id=? AND valid_to IS NULL`).all(srcType, srcId, rel, dstType, dstId);
  db.prepare(`INSERT INTO edge_bitemporal (id,src_type,src_id,rel,dst_type,dst_id,valid_from,valid_to,recorded_at,payload_json) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(id, srcType, srcId, rel, dstType, dstId, validFrom, validTo, recordedAt, JSON.stringify(payload));
  for (const o of old) db.prepare('UPDATE edge_bitemporal SET valid_to=?, superseded_by=? WHERE id=?').run(validFrom, id, o.id);
  return { id, superseded: old.map((o) => o.id) };
}

/** 事实时间轴：某时刻为真的边。 */
export function asOf(db, { at, srcType = null, srcId = null, rel = null }) {
  for (const d of DDL) db.exec(d);
  const sql = `SELECT * FROM edge_bitemporal WHERE valid_from <= ? AND (valid_to IS NULL OR valid_to > ?)
    ${srcType ? 'AND src_type=?' : ''} ${srcId ? 'AND src_id=?' : ''} ${rel ? 'AND rel=?' : ''}`;
  const args = [at, at, ...[srcType, srcId, rel].filter(Boolean)];
  return db.prepare(sql).all(...args);
}

/** 系统时间轴：截至某时刻系统"已经知道"的边（用于审计与重放）。 */
export function asKnownAt(db, { at }) {
  for (const d of DDL) db.exec(d);
  return db.prepare('SELECT * FROM edge_bitemporal WHERE recorded_at <= ? AND (valid_to IS NULL OR valid_to > ?)').all(at, at);
}

/** 冲突检测：同一 (src,rel) 同时有两个有效目标。 */
export function conflicts(db, { at = now() } = {}) {
  for (const d of DDL) db.exec(d);
  const rows = asOf(db, { at });
  const seen = new Map(); const out = [];
  for (const r of rows) {
    const k = `${r.src_type}:${r.src_id}:${r.rel}`;
    if (seen.has(k)) out.push({ key: k, a: seen.get(k), b: r });
    else seen.set(k, r);
  }
  return out;
}
