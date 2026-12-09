// ops/pii-scan —— 敏感数据扫描：库、DWD、API 响应、备份，全部不得出现明文。
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PATTERNS = [
  { name: '身份证', re: /\b\d{17}[\dXx]\b/ },
  { name: '银行卡', re: /\b\d{16,19}\b/ },
  { name: '手机号', re: /\b1[3-9]\d{9}\b/ },
  { name: '薪资明文', re: /\bsalary\s*[:=]\s*\d{4,}/ }
];
let hits = 0;
const report = [];

function scanText(label, text) {
  for (const p of PATTERNS) {
    const m = text.match(p.re);
    if (m) { report.push({ label, pattern: p.name, sample: m[0].slice(0, 4) + '***' }); hits++; }
  }
}

// 1) 平台库：只扫「可能是敏感字段」的列（按列名判定），避免业务单号误报
const PII_COLUMN = /mobile|phone|id_no|identity|bank|account_no|salary|card|contact/i;
const dbPath = resolve(ROOT, 'web/data/platform.db');
if (existsSync(dbPath)) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  for (const t of tables) {
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name).filter((c) => PII_COLUMN.test(c));
    if (!cols.length) continue;
    const rows = db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(',')} FROM "${t}"`).all();
    scanText('db:' + t, JSON.stringify(rows));
  }
  db.close();
}
// 2) 备份（含加密后的二进制也不能出现明文）
const bk = resolve(ROOT, 'backups');
if (existsSync(bk)) {
  for (const d of readdirSync(bk).filter((x) => !x.startsWith('.'))) {
    const p = join(bk, d);
    for (const f of readdirSync(p)) {
      const buf = readFileSync(join(p, f));
      scanText('backup:' + d + '/' + f, buf.toString('latin1'));
    }
  }
}
// 3) 生产 API 响应样本
const API_SAMPLE = resolve(ROOT, 'web/data/pii-api-sample.json');
if (existsSync(API_SAMPLE)) scanText('api', readFileSync(API_SAMPLE, 'utf8'));

console.log(JSON.stringify({ patterns: PATTERNS.map((p) => p.name), hits, findings: report.slice(0, 10), ok: hits === 0 }, null, 2));
process.exit(hits === 0 ? 0 : 1);
