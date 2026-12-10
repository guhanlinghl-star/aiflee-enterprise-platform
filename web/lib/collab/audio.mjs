// collab/audio —— 会议音频落盘与转写状态机（本机无 ASR 时降级为"已上传待转写"）。
// 铁律：音频默认不长期保留（默认 30 天）；无转写能力时明确告知，不假装已转写。
import { mkdirSync, writeFileSync, statSync, existsSync, rmSync } from 'node:fs';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';
import { transcribe, detectProvider } from './asr.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const AUDIO_DIR = process.env.AIFLEE_AUDIO_DIR || resolve(HERE, '..', '..', 'data', 'meetings');
const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS meeting_audio (
    audio_id TEXT PRIMARY KEY, meeting_id TEXT, name TEXT NOT NULL, mime TEXT NOT NULL,
    bytes INTEGER NOT NULL, seconds REAL, sha256 TEXT NOT NULL, path TEXT NOT NULL,
    transcribe_status TEXT NOT NULL CHECK (transcribe_status IN ('uploaded','transcribing','transcribed','failed','unsupported')),
    engine TEXT, error TEXT, retention_days INTEGER NOT NULL DEFAULT 30, created_at TEXT NOT NULL)`,
];

export function canTranscribeLocally() {
  const p = detectProvider();
  if (p.configured) return { available: true, provider: p.id, label: p.label };
  return { available: false, reason: p.reason, hints: p.hints };
}

export async function saveAudio(db, { buffer, name = 'meeting.wav', mime = 'audio/wav', meetingId = null, seconds = null, retentionDays = 30, tryTranscribe = true }) {
  for (const d of DDL) db.exec(d);
  if (!buffer || !buffer.length) throw Object.assign(new Error('音频为空'), { code: 422 });
  if (buffer.length > 200 * 1024 * 1024) throw Object.assign(new Error('音频超过 200MB，请分段'), { code: 413 });
  mkdirSync(AUDIO_DIR, { recursive: true });
  const aid = uid('AUD');
  const ext = extname(name).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.wav';
  const path = resolve(AUDIO_DIR, aid + ext);
  writeFileSync(path, buffer);
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const cap = canTranscribeLocally();
  let asr = { ok: false, reason: cap.reason };
  if (cap.available && tryTranscribe) {
    try { asr = await transcribe(buffer, { mime, name }); } catch (e) { asr = { ok: false, reason: '转写异常：' + e.message }; }
  }
  const finalStatus = asr.ok ? 'transcribed' : (cap.available ? 'failed' : 'unsupported');
  return withTx(db, () => {
    db.prepare(`INSERT INTO meeting_audio (audio_id,meeting_id,name,mime,bytes,seconds,sha256,path,transcribe_status,engine,error,retention_days,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(aid, meetingId, name, mime, buffer.length, seconds, sha, path, finalStatus, cap.provider || null, asr.ok ? null : (asr.reason || null), retentionDays, now());
    appendAudit(db, { actor: 'meeting', action: 'audio.upload', objectType: 'MeetingAudio', objectId: aid, payload: { bytes: buffer.length, sha } });
    return { audioId: aid, bytes: buffer.length, sha256: sha, status: finalStatus, engine: cap.provider || null, text: asr.ok ? asr.text : null, note: asr.ok ? '已转写' : (asr.reason || null), retentionDays };
  });
}

export function getAudio(db, audioId) {
  for (const d of DDL) db.exec(d);
  const r = db.prepare('SELECT * FROM meeting_audio WHERE audio_id=?').get(audioId);
  if (!r) throw Object.assign(new Error('音频不存在'), { code: 404 });
  return { ...r, exists: existsSync(r.path) };
}

/** 保留期清理：只删音频文件，不删会议与行动项（账务类不可删）。 */
export function purgeExpiredAudio(db, { asOf = new Date() } = {}) {
  for (const d of DDL) db.exec(d);
  const rows = db.prepare('SELECT * FROM meeting_audio').all();
  const deleted = [];
  for (const r of rows) {
    const ageDays = (asOf - new Date(r.created_at)) / 86400000;
    if (ageDays > r.retention_days) {
      try { if (existsSync(r.path)) rmSync(r.path, { force: true }); } catch { /* 忽略 */ }
      db.prepare('DELETE FROM meeting_audio WHERE audio_id=?').run(r.audio_id);
      deleted.push({ audio_id: r.audio_id, ageDays: +ageDays.toFixed(1) });
    }
  }
  if (deleted.length) appendAudit(db, { actor: 'ops', action: 'audio.purge', objectType: 'MeetingAudio', objectId: 'batch', payload: { deleted } });
  return { deleted: deleted.length, items: deleted };
}

export function listAudio(db, { meetingId } = {}) {
  for (const d of DDL) db.exec(d);
  return db.prepare('SELECT audio_id,name,bytes,seconds,transcribe_status,engine,created_at FROM meeting_audio WHERE (? IS NULL OR meeting_id=?) ORDER BY created_at DESC LIMIT 50').all(meetingId ?? null, meetingId ?? null);
}
