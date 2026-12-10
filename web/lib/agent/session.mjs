// agent/session —— 会话持久化：SQLite + FTS5，支持续跑（resume）与检索历史。
export const DDL = [
  `CREATE TABLE IF NOT EXISTS agent_session (id TEXT PRIMARY KEY, title TEXT, created_at TEXT, updated_at TEXT, meta_json TEXT)`,
  `CREATE TABLE IF NOT EXISTS agent_message (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, at TEXT NOT NULL, trace_json TEXT)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS agent_message_fts USING fts5(content, content='agent_message', content_rowid='id')`,
];
export function init(db) { for (const d of DDL) db.exec(d); }
export function createSession(db, { id, title = '', meta = {} }) {
  init(db);
  const now = new Date().toISOString();
  db.prepare('INSERT OR REPLACE INTO agent_session (id,title,created_at,updated_at,meta_json) VALUES (?,?,?,?,?)').run(id, title, now, now, JSON.stringify(meta));
  return { id, title, createdAt: now };
}
export function append(db, { sessionId, role, content, trace = null }) {
  init(db);
  const now = new Date().toISOString();
  const r = db.prepare('INSERT INTO agent_message (session_id,role,content,at,trace_json) VALUES (?,?,?,?,?)').run(sessionId, role, String(content), now, trace ? JSON.stringify(trace) : null);
  db.prepare('UPDATE agent_session SET updated_at=? WHERE id=?').run(now, sessionId);
  try { db.prepare('INSERT INTO agent_message_fts (rowid, content) VALUES (?,?)').run(r.lastInsertRowid, String(content)); } catch { /* 无 FTS 时忽略 */ }
  return { id: Number(r.lastInsertRowid) };
}
export function history(db, { sessionId, limit = 50 }) {
  init(db);
  return db.prepare('SELECT id,role,content,at FROM agent_message WHERE session_id=? ORDER BY id DESC LIMIT ?').all(sessionId, limit).reverse();
}
export function search(db, { q, limit = 10 }) {
  init(db);
  try { return db.prepare('SELECT m.session_id, m.role, snippet(agent_message_fts,0,"[","]","…",10) s FROM agent_message_fts f JOIN agent_message m ON m.id=f.rowid WHERE agent_message_fts MATCH ? ORDER BY rank LIMIT ?').all(q, limit); }
  catch { return []; }
}
