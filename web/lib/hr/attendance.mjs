// hr/attendance —— 考勤：手机打卡（定位+设备）、邮箱打卡（邮件解析）、自动打卡（同意+围栏+审计）。
// 铁律：自动打卡必须显式同意；不在围栏内一律记为 exception；每次打卡留证据与审计。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';

const now = () => new Date().toISOString();
const day = () => now().slice(0, 10);
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export const DDL = [
  `CREATE TABLE IF NOT EXISTS attendance_punch (
    punch_id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, work_date TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('in','out')), method TEXT NOT NULL CHECK (method IN ('mobile','email','auto','manual')),
    at TEXT NOT NULL, lat REAL, lng REAL, distance_m REAL, geofence_ok INTEGER,
    device_id TEXT, source_ref TEXT, evidence_sha256 TEXT, status TEXT NOT NULL CHECK (status IN ('ok','exception','pending_review')))`,
  `CREATE TABLE IF NOT EXISTS attendance_consent (
    employee_id TEXT PRIMARY KEY, auto_enabled INTEGER NOT NULL DEFAULT 0, consented_at TEXT, revoked_at TEXT,
    geofence_m INTEGER NOT NULL DEFAULT 300, note TEXT)`,
  `CREATE TABLE IF NOT EXISTS attendance_geofence (
    site_id TEXT PRIMARY KEY, name TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, radius_m INTEGER NOT NULL DEFAULT 300)`,
  `CREATE INDEX IF NOT EXISTS idx_punch_day ON attendance_punch(employee_id, work_date)`,
  `CREATE TABLE IF NOT EXISTS attendance_device (
    employee_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, bound_at TEXT NOT NULL, last_seen_at TEXT)`,
];

const EARTH = 6371000;
const distance = (a, b) => {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH * Math.asin(Math.sqrt(x)));
};

export function seedSites(db, sites = [{ siteId: 'HQ', name: '总部', lat: 31.2304, lng: 121.4737, radius: 300 }]) {
  for (const d of DDL) db.exec(d);
  const ins = db.prepare('INSERT OR IGNORE INTO attendance_geofence (site_id,name,lat,lng,radius_m) VALUES (?,?,?,?,?)');
  for (const s of sites) ins.run(s.siteId, s.name, s.lat, s.lng, s.radius);
  return { sites: db.prepare('SELECT COUNT(*) c FROM attendance_geofence').get().c };
}

function nearestSite(db, lat, lng) {
  const sites = db.prepare('SELECT * FROM attendance_geofence').all();
  let best = null;
  for (const s of sites) {
    const d = distance({ lat, lng }, { lat: s.lat, lng: s.lng });
    if (!best || d < best.distance_m) best = { site: s, distance_m: d };
  }
  return best;
}

function insertPunch(db, { employeeId, kind, method, at = now(), lat, lng, deviceId, sourceRef, status, distance_m, geofenceOk }) {
  const id = uid('PUN');
  const evidence = sha(`${employeeId}|${day()}|${kind}|${method}|${at}|${lat ?? ''}|${lng ?? ''}|${sourceRef ?? ''}`);
  db.prepare(`INSERT INTO attendance_punch (punch_id,employee_id,work_date,kind,method,at,lat,lng,distance_m,geofence_ok,device_id,source_ref,evidence_sha256,status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, employeeId, at.slice(0, 10), kind, method, at, lat ?? null, lng ?? null, distance_m ?? null, geofenceOk ?? null, deviceId ?? null, sourceRef ?? null, evidence, status);
  appendAudit(db, { actor: employeeId, action: 'attendance.punch', objectType: 'AttendancePunch', objectId: id, payload: { kind, method, status, distance_m } });
  return { punchId: id, employeeId, kind, method, status, distance_m, evidence_sha256: evidence, at };
}

/** 绑定设备（一人一机）：首次绑定成功，之后换机需管理员解绑。 */
export function bindDevice(db, { employeeId, deviceId, actor = null }) {
  for (const d of DDL) db.exec(d);
  const cur = db.prepare('SELECT * FROM attendance_device WHERE employee_id=?').get(employeeId);
  if (cur && cur.device_id !== deviceId) {
    if (!actor) throw Object.assign(new Error('该员工已绑定其它设备，换机需管理员解绑'), { code: 409, boundDevice: cur.device_id });
    db.prepare('UPDATE attendance_device SET device_id=?, bound_at=?, last_seen_at=? WHERE employee_id=?').run(deviceId, now(), now(), employeeId);
    appendAudit(db, { actor, action: 'attendance.device.rebind', objectType: 'AttendanceDevice', objectId: employeeId, payload: { deviceId } });
    return { employeeId, deviceId, rebound: true };
  }
  db.prepare('INSERT OR REPLACE INTO attendance_device (employee_id,device_id,bound_at,last_seen_at) VALUES (?,?,?,?)').run(employeeId, deviceId, cur?.bound_at || now(), now());
  return { employeeId, deviceId, rebound: false };
}

export function deviceMismatch(db, { employeeId, deviceId }) {
  const cur = db.prepare('SELECT device_id FROM attendance_device WHERE employee_id=?').get(employeeId);
  return !!(cur && deviceId && cur.device_id !== deviceId);
}

/** 手机打卡：必须在围栏内；不在围栏内记为 exception（不伪造记录）。 */
export function punchMobile(db, { employeeId, kind = 'in', lat, lng, deviceId }) {
  for (const d of DDL) db.exec(d);
  if (typeof lat !== 'number' || typeof lng !== 'number') throw Object.assign(new Error('手机打卡必须提供定位'), { code: 422 });
  const near = nearestSite(db, lat, lng);
  if (!near) throw Object.assign(new Error('未配置打卡点'), { code: 409 });
  const ok = near.distance_m <= near.site.radius_m;
  const mismatch = deviceMismatch(db, { employeeId, deviceId });
  const status = !ok ? 'exception' : mismatch ? 'exception' : 'ok';
  const p = insertPunch(db, { employeeId, kind, method: 'mobile', lat, lng, deviceId, sourceRef: near.site.site_id + (mismatch ? ':device_mismatch' : ''), status, distance_m: near.distance_m, geofenceOk: ok ? 1 : 0 });
  return { ...p, device_mismatch: mismatch, reason: !ok ? 'out_of_geofence' : mismatch ? 'device_mismatch' : null };
}

/** 邮箱打卡：解析主题/正文（含"打卡 上班"等），落 email 方式。 */
export function parseEmailPunch(text) {
  const t = String(text || '');
  const kind = /(上班|签到|到岗|check[\s-]?in)/i.test(t) ? 'in' : /(下班|签退|离岗|check[\s-]?out)/i.test(t) ? 'out' : null;
  const emp = (t.match(/\b(E\d{3})\b/) || [])[1] || null;
  return { kind, employeeId: emp };
}

export function punchEmail(db, { rawEmail, receivedAt = now() }) {
  for (const d of DDL) db.exec(d);
  const p = parseEmailPunch(rawEmail);
  if (!p.kind || !p.employeeId) return { ok: false, reason: '邮件内容无法识别为打卡（需含 E 工号与 上班/下班）' };
  return { ok: true, punch: insertPunch(db, { employeeId: p.employeeId, kind: p.kind, method: 'email', at: receivedAt, sourceRef: sha(rawEmail).slice(0, 16), status: 'ok' }) };
}

/** 自动打卡开关：必须显式同意；撤销后立即失效。 */
export function setAutoConsent(db, { employeeId, enabled, note = '', geofenceM = 300 }) {
  for (const d of DDL) db.exec(d);
  db.prepare('INSERT OR REPLACE INTO attendance_consent (employee_id,auto_enabled,consented_at,revoked_at,geofence_m,note) VALUES (?,?,?,?,?,?)')
    .run(employeeId, enabled ? 1 : 0, enabled ? now() : null, enabled ? null : now(), geofenceM, note);
  appendAudit(db, { actor: employeeId, action: enabled ? 'attendance.auto.enable' : 'attendance.auto.revoke', objectType: 'AttendanceConsent', objectId: employeeId, payload: { note } });
  return { employeeId, autoEnabled: !!enabled, geofenceM };
}

/** 自动打卡：仅对已同意、在围栏内、当日尚无该类型记录者生效；否则不写。 */
export function autoPunch(db, { employeeId, kind = 'in', lat, lng }) {
  for (const d of DDL) db.exec(d);
  const c = db.prepare('SELECT * FROM attendance_consent WHERE employee_id=?').get(employeeId);
  if (!c || !c.auto_enabled) return { ok: false, reason: '未开启自动打卡（需显式同意）' };
  const exist = db.prepare('SELECT 1 x FROM attendance_punch WHERE employee_id=? AND work_date=? AND kind=?').get(employeeId, day(), kind);
  if (exist) return { ok: false, reason: '今日该类型已打卡，不重复' };
  const near = nearestSite(db, lat, lng);
  if (!near || near.distance_m > Math.min(c.geofence_m, near.site.radius_m)) return { ok: false, reason: '不在围栏内，自动打卡不生效', distance_m: near?.distance_m ?? null };
  return { ok: true, punch: insertPunch(db, { employeeId, kind, method: 'auto', lat, lng, sourceRef: near.site.site_id, status: 'ok', distance_m: near.distance_m, geofenceOk: 1 }) };
}

export function todayOf(db, { employeeId, date = day() }) {
  for (const d of DDL) db.exec(d);
  const rows = db.prepare('SELECT punch_id,kind,method,at,status,distance_m,evidence_sha256 FROM attendance_punch WHERE employee_id=? AND work_date=? ORDER BY at').all(employeeId, date);
  const consent = db.prepare('SELECT auto_enabled,geofence_m FROM attendance_consent WHERE employee_id=?').get(employeeId);
  return { employeeId, date, punches: rows, complete: rows.some((r) => r.kind === 'in') && rows.some((r) => r.kind === 'out'), autoEnabled: !!consent?.auto_enabled, geofenceM: consent?.geofence_m ?? null };
}

export function roster(db, { date = day() } = {}) {
  for (const d of DDL) db.exec(d);
  return db.prepare(`SELECT p.employee_id, e.name,
    MAX(CASE WHEN p.kind='in' THEN p.at END) in_at,
    MAX(CASE WHEN p.kind='out' THEN p.at END) out_at,
    SUM(CASE WHEN p.status='exception' THEN 1 ELSE 0 END) exceptions
    FROM attendance_punch p LEFT JOIN employee e ON e.employee_id=p.employee_id
    WHERE p.work_date=? GROUP BY p.employee_id ORDER BY p.employee_id`).all(date);
}
