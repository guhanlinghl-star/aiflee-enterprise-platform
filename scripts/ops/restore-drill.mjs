// ops/restore-drill —— 恢复演练：把最新备份还原到临时库，校验行数与审计链，不碰生产。
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BK = resolve(ROOT, 'backups');
const dirs = readdirSync(BK).filter((d) => !d.startsWith('.')).sort();
if (!dirs.length) { console.error('没有备份可演练'); process.exit(2); }
const latest = join(BK, dirs.at(-1));
const tmp = join(BK, '.drill.db');
rmSync(tmp, { force: true });

const enc = join(latest, 'platform.db.enc');
const PASS = process.env.AIFLEE_BACKUP_PASSPHRASE;
const crypto2 = await import('node:crypto');
const { writeFileSync } = await import('node:fs');
if (PASS && existsSync(enc)) {
  const buf = readFileSync(enc);
  const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), body = buf.subarray(28);
  const key = crypto2.scryptSync(PASS, 'aiflee-backup', 32);
  const d = crypto2.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  writeFileSync(tmp, Buffer.concat([d.update(body), d.final()]));
  console.log('已解密备份到临时文件');
} else {
  const src = join(latest, 'platform.db');
  const srcDb0 = new DatabaseSync(src, { readOnly: true });
  srcDb0.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  srcDb0.close();
}
const srcDb = new DatabaseSync(tmp, { readOnly: true });
const counts = {};
for (const t of ['employee', 'voucher', 'voucher_line', 'audit_log', 'action_run', 'dwd_employee']) {
  counts[t] = srcDb.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
}
// 审计链校验（复制逻辑，避免依赖 lib 的相对路径）
const rows = srcDb.prepare('SELECT * FROM audit_log ORDER BY seq').all();
let prev = '0'.repeat(64), broken = 0;
for (const r of rows) {
  const h = (await import('node:crypto')).createHash('sha256')
    .update(prev + '|' + r.id + '|' + r.at + '|' + r.actor + '|' + r.action + '|' + r.object_type + '|' + r.object_id + '|' + r.payload_json)
    .digest('hex');
  if (r.prev_hash !== prev || h !== r.hash) broken++;
  prev = r.hash;
}
srcDb.close();
rmSync(tmp, { force: true });
const ok = broken === 0 && counts.audit_log > 0;
console.log(JSON.stringify({ backup: dirs.at(-1), counts, auditBroken: broken, ok }, null, 2));
process.exit(ok ? 0 : 1);
