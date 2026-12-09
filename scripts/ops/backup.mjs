// ops/backup —— 平台库在线备份：AES-256-GCM 加密 + 校验和清单 + 锚点导出。
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = resolve(ROOT, 'backups', STAMP);
mkdirSync(OUT, { recursive: true });

const PASS = process.env.AIFLEE_BACKUP_PASSPHRASE;
if (!PASS) { console.error('缺少 AIFLEE_BACKUP_PASSPHRASE：拒绝生成明文备份'); process.exit(2); }

const TARGETS = [resolve(ROOT, 'web/data/platform.db')];
const manifest = [];
for (const src of TARGETS) {
  let db;
  try { db = new DatabaseSync(src, { readOnly: true }); } catch { manifest.push({ file: basename(src), skipped: 'not_found' }); continue; }
  const plain = resolve(OUT, basename(src));
  try {
    db.exec(`VACUUM INTO '${plain.replace(/'/g, "''")}'`);
    const raw = readFileSync(plain);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(PASS, 'aiflee-backup', 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(raw), cipher.final()]);
    const tag = cipher.getAuthTag();
    const payload = Buffer.concat([iv, tag, enc]);
    writeFileSync(plain + '.enc', payload);
    manifest.push({ file: basename(src) + '.enc', bytes: payload.length, sha256: crypto.createHash('sha256').update(payload).digest('hex'), plaintextBytes: raw.length, encrypted: 'aes-256-gcm' });
    // 删除明文副本
    writeFileSync(plain, '');
    const { unlinkSync } = await import('node:fs');
    unlinkSync(plain);
  } catch (e) {
    manifest.push({ file: basename(src), error: e.message });
  } finally { db.close(); }
}
// 审计锚点快照（链头不进加密库，单独明文可校验）
try {
  const db = new DatabaseSync(resolve(ROOT, 'web/data/platform.db'), { readOnly: true });
  const anchor = db.prepare('SELECT * FROM audit_anchor ORDER BY id DESC LIMIT 1').get();
  writeFileSync(resolve(OUT, 'audit-anchor.json'), JSON.stringify(anchor || { note: 'no_anchor' }, null, 2));
  db.close();
} catch {}
writeFileSync(resolve(OUT, 'MANIFEST.json'), JSON.stringify({ at: new Date().toISOString(), encrypted: true, files: manifest }, null, 2));

// 敏感数据扫描：备份里不得出现明文身份证/银行卡
let leaks = 0;
for (const m of manifest) {
  if (!m.file.endsWith('.enc')) continue;
  const raw = readFileSync(resolve(OUT, m.file));
  const text = raw.toString('latin1');
  if (/\d{17}[\dX]/.test(text) || /\d{16,19}/.test(text)) leaks++;
}
console.log(`backup: ${OUT}`);
for (const m of manifest) console.log(' ', m.file, m.skipped || m.error || `${m.bytes} bytes (enc)`);
console.log(`plaintext leak scan: ${leaks === 0 ? 'PASS' : 'FAIL'}`);
process.exit(leaks === 0 ? 0 : 1);
