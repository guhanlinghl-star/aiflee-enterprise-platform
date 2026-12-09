// integration/email —— 邮箱接入（打卡/通知）：webhook 收信 + IMAP 适配器骨架。
// 只解析"打卡"类邮件；其它邮件不落库。凭据只从环境变量/安全引用读取。
import crypto from 'node:crypto';
import { appendAudit } from '../platform/audit.mjs';
import { punchEmail } from '../hr/attendance.mjs';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => new Date().toISOString();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS email_inbox (
    id TEXT PRIMARY KEY, from_addr TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
    received_at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('punch','other')),
    handled INTEGER NOT NULL DEFAULT 0, evidence_sha256 TEXT NOT NULL, at TEXT NOT NULL)`,
];

/** 收一封邮件：识别为打卡则转考勤，否则只记 other（不落正文全文）。 */
export function ingestEmail(db, { from, subject = '', body = '', receivedAt = now() }) {
  for (const d of DDL) db.exec(d);
  const blob = `${from}|${subject}|${body}|${receivedAt}`;
  const evidence = sha(blob);
  const looksPunch = /(打卡|签到|到岗|check[\s-]?in|check[\s-]?out|下班)/i.test(subject + body);
  const id = 'EML-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  db.prepare('INSERT INTO email_inbox (id,from_addr,subject,body,received_at,kind,handled,evidence_sha256,at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, String(from || ''), String(subject || '').slice(0, 200), looksPunch ? String(body || '').slice(0, 4000) : '(non-punch, body not stored)', receivedAt, looksPunch ? 'punch' : 'other', 0, evidence, now());
  let punch = null;
  if (looksPunch) {
    const res = punchEmail(db, { rawEmail: `${subject} ${body}`, receivedAt });
    punch = res.ok ? res.punch : { ok: false, reason: res.reason };
    db.prepare('UPDATE email_inbox SET handled=? WHERE id=?').run(res.ok ? 1 : 0, id);
  }
  appendAudit(db, { actor: 'email', action: 'email.ingest', objectType: 'EmailInbox', objectId: id, payload: { kind: looksPunch ? 'punch' : 'other', handled: !!punch?.punchId } });
  return { emailId: id, kind: looksPunch ? 'punch' : 'other', punch, evidence };
}

/** IMAP 适配器骨架：真实接入需 host/user/secretRef；不在此处保存明文。 */
export function imapConfig(env = process.env) {
  const configured = !!(env.AIFLEE_IMAP_HOST && env.AIFLEE_IMAP_USER && env.AIFLEE_IMAP_SECRET_REF);
  return {
    configured,
    host: env.AIFLEE_IMAP_HOST || null,
    user: env.AIFLEE_IMAP_USER || null,
    secretRef: env.AIFLEE_IMAP_SECRET_REF || null,
    folder: env.AIFLEE_IMAP_FOLDER || 'INBOX',
    hint: configured ? null : '设置 AIFLEE_IMAP_HOST / AIFLEE_IMAP_USER / AIFLEE_IMAP_SECRET_REF 后可开启轮询；当前仅支持 webhook 收信',
  };
}

export function inboxStats(db) {
  for (const d of DDL) db.exec(d);
  const c = (w = '') => { try { return db.prepare(`SELECT COUNT(*) c FROM email_inbox ${w}`).get().c; } catch { return 0; } };
  return { total: c(), punch: c("WHERE kind='punch'"), handled: c('WHERE handled=1'), other: c("WHERE kind='other'") };
}
