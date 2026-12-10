// collab/chat —— 企业沟通：频道/私聊、成员、消息、@机器人。
// 铁律：非成员不能读写；@AI 的回答必须走同一套取数路由，并标注为 AI 生成。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';

const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS chat_channel (
    channel_id TEXT PRIMARY KEY, name TEXT NOT NULL, purpose TEXT, kind TEXT NOT NULL CHECK (kind IN ('channel','dm')),
    created_by TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS chat_member (
    channel_id TEXT NOT NULL, employee_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
    joined_at TEXT NOT NULL, PRIMARY KEY (channel_id, employee_id))`,
  `CREATE TABLE IF NOT EXISTS chat_message (
    message_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, author_id TEXT NOT NULL,
    body TEXT NOT NULL, is_ai INTEGER NOT NULL DEFAULT 0, mentions_json TEXT,
    thread_id TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS chat_read (
    channel_id TEXT NOT NULL, employee_id TEXT NOT NULL, last_read_at TEXT NOT NULL,
    PRIMARY KEY (channel_id, employee_id))`,
  `CREATE INDEX IF NOT EXISTS idx_chat_msg ON chat_message(channel_id, at)`,
];

const isMember = (db, channelId, employeeId) =>
  !!db.prepare('SELECT 1 x FROM chat_member WHERE channel_id=? AND employee_id=?').get(channelId, employeeId);

export function createChannel(db, { name, purpose = '', kind = 'channel', createdBy, members = [] }) {
  for (const d of DDL) db.exec(d);
  if (!name || !String(name).trim()) throw Object.assign(new Error('频道名不能为空'), { code: 422 });
  return withTx(db, () => {
    const existing = db.prepare('SELECT channel_id FROM chat_channel WHERE name=?').get(name);
    if (existing) return { channelId: existing.channel_id, duplicated: true };
    const cid = uid('CH');
    db.prepare('INSERT INTO chat_channel (channel_id,name,purpose,kind,created_by,created_at) VALUES (?,?,?,?,?,?)')
      .run(cid, name, purpose, kind, createdBy, now());
    const ins = db.prepare('INSERT OR IGNORE INTO chat_member (channel_id,employee_id,role,joined_at) VALUES (?,?,?,?)');
    ins.run(cid, createdBy, 'owner', now());
    for (const m of members) ins.run(cid, m, 'member', now());
    appendAudit(db, { actor: createdBy, action: 'chat.channel.create', objectType: 'ChatChannel', objectId: cid, payload: { name, members: members.length + 1 } });
    return { channelId: cid, name, kind, members: members.length + 1 };
  });
}

export function listChannels(db, { employeeId }) {
  for (const d of DDL) db.exec(d);
  const rows = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM chat_member m WHERE m.channel_id=c.channel_id) members,
    (SELECT MAX(at) FROM chat_message g WHERE g.channel_id=c.channel_id) last_at
    FROM chat_channel c JOIN chat_member me ON me.channel_id=c.channel_id AND me.employee_id=?
    ORDER BY COALESCE(last_at,c.created_at) DESC`).all(employeeId);
  return rows;
}

export function postMessage(db, { channelId, authorId, body, aiRouter, platform, threadId = null }) {
  for (const d of DDL) db.exec(d);
  if (!isMember(db, channelId, authorId)) throw Object.assign(new Error('不是该频道成员，不能发言'), { code: 403 });
  const text = String(body || '').trim();
  if (!text) throw Object.assign(new Error('消息为空'), { code: 422 });
  if (text.length > 4000) throw Object.assign(new Error('消息超过 4000 字'), { code: 413 });
  const mentions = [...text.matchAll(/@([\w\u4e00-\u9fa5.-]{1,20})/g)].map((m) => m[1]);
  const mid = uid('MSG');
  return withTx(db, () => {
    db.prepare('INSERT INTO chat_message (message_id,channel_id,author_id,body,is_ai,mentions_json,thread_id,at) VALUES (?,?,?,?,?,?,?,?)')
      .run(mid, channelId, authorId, text, 0, JSON.stringify(mentions), threadId, now());
    // @AI / @助手：走平台取数路由，标注 is_ai=1
    let reply = null;
    if (/(^|\s)@(ai|AI|助手|机器人)/.test(text) && aiRouter && platform) {
      const q = text.replace(/@(ai|AI|助手|机器人)/g, '').trim();
      let out;
      try { out = aiRouter.askPlatform(platform, q); } catch (e) { out = { answer: '取数失败：' + e.message, kind: 'error' }; }
      const rid = uid('MSG');
      db.prepare('INSERT INTO chat_message (message_id,channel_id,author_id,body,is_ai,mentions_json,thread_id,at) VALUES (?,?,?,?,?,?,?,?)')
        .run(rid, channelId, 'AI', `[AI·${out.kind}] ${out.answer}\n（AI 生成，需人工确认）`, 1, '[]', mid, now());
      reply = { messageId: rid, kind: out.kind, answer: out.answer };
    }
    appendAudit(db, { actor: authorId, action: 'chat.message.post', objectType: 'ChatChannel', objectId: channelId, payload: { messageId: mid, mentions, ai: !!reply } });
    return { messageId: mid, mentions, reply };
  });
}

export function listMessages(db, { channelId, employeeId, limit = 50, before = null }) {
  for (const d of DDL) db.exec(d);
  if (!isMember(db, channelId, employeeId)) throw Object.assign(new Error('不是该频道成员'), { code: 403 });
  const rows = db.prepare(`SELECT message_id,author_id,body,is_ai,thread_id,at FROM chat_message
    WHERE channel_id=? ${before ? 'AND at < ?' : ''} ORDER BY at DESC LIMIT ?`)
    .all(...(before ? [channelId, before, limit] : [channelId, limit]));
  db.prepare('INSERT OR REPLACE INTO chat_read (channel_id,employee_id,last_read_at) VALUES (?,?,?)').run(channelId, employeeId, now());
  return rows.reverse();
}

export function stats(db) {
  for (const d of DDL) db.exec(d);
  const c = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { return 0; } };
  return { channels: c('chat_channel'), members: c('chat_member'), messages: c('chat_message'), aiMessages: c('chat_message WHERE is_ai=1') };
}
