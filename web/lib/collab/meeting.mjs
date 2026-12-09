// collab/meeting —— 会议纪要：转写文本 → 议题/决议/行动项 → 落库（可审计、可追溯）。
// 边界：抽取是"规则优先 + 置信度"，不编造；未确认的行动项不派活。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { ddlFor, byId } from '../platform/catalog.mjs';

const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS meeting (
    meeting_id TEXT PRIMARY KEY, title TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
    organizer_id TEXT, participants_json TEXT, transcript_sha256 TEXT, status TEXT NOT NULL
      CHECK (status IN ('draft','reviewed','published')), created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meeting_decision (
    decision_id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL, text TEXT NOT NULL,
    decided_by TEXT, confidence REAL NOT NULL, source_line INTEGER, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meeting_action (
    action_id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL, text TEXT NOT NULL,
    owner_id TEXT, due_date TEXT, confidence REAL NOT NULL, source_line INTEGER,
    task_id TEXT, status TEXT NOT NULL CHECK (status IN ('proposed','confirmed','dismissed')),
    created_at TEXT NOT NULL)`,
];

const ACTION_RE = /(负责|牵头|跟进|完成|提交|输出|对接|排期|上线|交付)/;
const DECISION_RE = /(决定|决议|定了|通过|拍板|确认采用|统一口径|批准)/;
const OWNER_RE = /([A-Z]\d{3}|[\u4e00-\u9fa5]{2,3})(?=[，,：:\s]?(负责|牵头|跟进))/;
const DUE_RE = /(\d{1,2}\s*月\s*\d{1,2}\s*[日号]|本周[一二三四五]|下周[一二三四五]|月底|\d{4}-\d{2}-\d{2})/;

const splitSentences = (text) => String(text || '')
  .split(/\r?\n|(?<=[。！？!?])\s*/).map((s) => s.trim()).filter((s) => s.length >= 4);

export function extract(transcript) {
  const lines = splitSentences(transcript);
  const decisions = []; const actions = []; const pending = [];
  lines.forEach((line, i) => {
    const isDecision = DECISION_RE.test(line);
    const isAction = ACTION_RE.test(line);
    const owner = (line.match(OWNER_RE) || [])[1] || null;
    const due = (line.match(DUE_RE) || [])[0] || null;
    if (isDecision && !isAction) {
      decisions.push({ text: line, confidence: owner ? 0.9 : 0.75, line: i, decidedBy: owner });
    } else if (isAction) {
      const conf = +Math.min(0.95, (owner ? 0.5 : 0.2) + (due ? 0.3 : 0) + 0.2).toFixed(2);
      actions.push({ text: line, owner, due, confidence: conf, line: i });
    } else if (/(待确认|再议|下次讨论|待定|不确定)/.test(line)) {
      pending.push({ text: line, line: i });
    }
  });
  return { decisions, actions, pending, lines: lines.length };
}

export function createMeeting(db, { title, startedAt, organizer = 'E002', participants = [], transcript, publish = false }) {
  for (const d of DDL) db.exec(d);
  const ex = extract(transcript);
  const mid = uid('MTG');
  const sha = crypto.createHash('sha256').update(String(transcript || '')).digest('hex');
  return withTx(db, () => {
    db.prepare('INSERT INTO meeting (meeting_id,title,started_at,organizer_id,participants_json,transcript_sha256,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(mid, title, startedAt || now(), organizer, JSON.stringify(participants), sha, publish ? 'published' : 'draft', now());
    const insD = db.prepare('INSERT INTO meeting_decision (decision_id,meeting_id,text,decided_by,confidence,source_line,created_at) VALUES (?,?,?,?,?,?,?)');
    for (const d of ex.decisions) insD.run(uid('DEC'), mid, d.text, d.decidedBy, d.confidence, d.line, now());
    const insA = db.prepare('INSERT INTO meeting_action (action_id,meeting_id,text,owner_id,due_date,confidence,source_line,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)');
    for (const a of ex.actions) insA.run(uid('ACT'), mid, a.text, a.owner, a.due, a.confidence, a.line, 'proposed', now());
    appendAudit(db, { actor: organizer, action: 'meeting.create', objectType: 'Meeting', objectId: mid, payload: { decisions: ex.decisions.length, actions: ex.actions.length, sha } });
    return { meetingId: mid, sha256: sha, decisions: ex.decisions.length, actions: ex.actions.length, pending: ex.pending.length, extracted: ex, status: publish ? 'published' : 'draft' };
  });
}

/** 人工确认后才生成任务；其余置 dismissed。 */
export function confirmActions(db, { meetingId, actionIds = [], actor = 'E002' }) {
  for (const d of DDL) db.exec(d);
  // 任务落到 SC-22（生产工单/任务）表；表未建时按目录即时补建（幂等）
  try { db.prepare('SELECT 1 FROM m_sc_22 LIMIT 1'); }
  catch { try { db.exec(ddlFor(byId('SC-22'))); } catch { /* 目录不可用时降级 */ } }
  const out = { confirmed: 0, dismissed: 0, tasks: [] };
  return withTx(db, () => {
    const acts = db.prepare('SELECT * FROM meeting_action WHERE meeting_id=?').all(meetingId);
    for (const a of acts) {
      if (actionIds.includes(a.action_id)) {
        const taskId = uid('TASK');
        // 按目录字段插入（SC-22 的字段是 wo_id/item/qty/start/end，不是 name/start_date）
        db.prepare(`INSERT OR IGNORE INTO m_sc_22 (id, wo_id, item, qty, "start", "end", status, created_at, updated_at, created_by, source_system) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
          .run(taskId, a.action_id, a.text.slice(0, 120), 1, now().slice(0, 10), a.due_date || null, byId('SC-22').states[0], now(), now(), actor, 'meeting');
        db.prepare("UPDATE meeting_action SET status='confirmed', task_id=? WHERE action_id=?").run(taskId, a.action_id);
        out.confirmed++; out.tasks.push({ actionId: a.action_id, taskId, owner: a.owner_id, due: a.due_date });
      } else if (a.status === 'proposed') {
        db.prepare("UPDATE meeting_action SET status='dismissed' WHERE action_id=?").run(a.action_id);
        out.dismissed++;
      }
    }
    db.prepare("UPDATE meeting SET status='published' WHERE meeting_id=?").run(meetingId);
    appendAudit(db, { actor, action: 'meeting.confirm', objectType: 'Meeting', objectId: meetingId, payload: { confirmed: out.confirmed, dismissed: out.dismissed } });
    return out;
  });
}

export function getMeeting(db, meetingId) {
  for (const d of DDL) db.exec(d);
  const m = db.prepare('SELECT * FROM meeting WHERE meeting_id=?').get(meetingId);
  if (!m) throw Object.assign(new Error('会议不存在'), { code: 404 });
  return {
    meeting: { ...m, participants: JSON.parse(m.participants_json || '[]') },
    decisions: db.prepare('SELECT * FROM meeting_decision WHERE meeting_id=?').all(meetingId),
    actions: db.prepare('SELECT * FROM meeting_action WHERE meeting_id=?').all(meetingId)
  };
}

export function listMeetings(db, { limit = 20 } = {}) {
  try { return db.prepare('SELECT meeting_id,title,started_at,status FROM meeting ORDER BY started_at DESC LIMIT ?').all(limit); }
  catch { return []; }
}
