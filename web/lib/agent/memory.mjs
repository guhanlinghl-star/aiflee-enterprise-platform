// agent/memory —— 记忆与技能：事实（facts）与流程（skills），带去重、置信度、来源；不存"模型幻觉"。
export const DDL = [
  `CREATE TABLE IF NOT EXISTS agent_memory (id TEXT PRIMARY KEY, kind TEXT, key TEXT, value TEXT, source TEXT, confidence REAL, at TEXT, use_count INTEGER DEFAULT 0)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_mem_key ON agent_memory(kind,key)`,
];
const sha = async (s) => (await import('node:crypto')).createHash('sha256').update(s).digest('hex').slice(0, 16);
export function init(db) { for (const d of DDL) db.exec(d); }
export async function remember(db, { kind, key, value, source, confidence = 0.5 }) {
  init(db);
  if (!source) throw Object.assign(new Error('记忆必须写来源（防幻觉入库）'), { code: 422 });
  const id = kind + '-' + await sha(key);
  db.prepare('INSERT INTO agent_memory (id,kind,key,value,source,confidence,at,use_count) VALUES (?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET value=excluded.value, source=excluded.source, confidence=excluded.confidence, at=excluded.at')
    .run(id, kind, key, String(value), source, confidence, new Date().toISOString());
  return { id, kind, key };
}
export function recall(db, { kind, q, limit = 10 }) {
  init(db);
  const rows = kind ? db.prepare('SELECT * FROM agent_memory WHERE kind=? AND (key LIKE ? OR value LIKE ?) ORDER BY confidence DESC LIMIT ?').all(kind, `%${q}%`, `%${q}%`, limit)
    : db.prepare('SELECT * FROM agent_memory WHERE key LIKE ? OR value LIKE ? ORDER BY confidence DESC LIMIT ?').all(`%${q}%`, `%${q}%`, limit);
  return rows;
}
export function touch(db, id) { try { db.prepare('UPDATE agent_memory SET use_count=use_count+1 WHERE id=?').run(id); } catch {} }
