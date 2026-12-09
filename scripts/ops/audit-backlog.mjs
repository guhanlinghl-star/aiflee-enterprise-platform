// ops/audit-backlog —— 全项目待办审计：把"声称做过"逐条换成可验证事实。
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../web/lib/platform/db.mjs';
import { loadCatalog } from '../../web/lib/platform/catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => (existsSync(resolve(ROOT, p)) ? JSON.parse(readFileSync(resolve(ROOT, p), 'utf8')) : null);
const db = open(resolve(ROOT, 'web/data/platform.db'));
const has = (t) => { try { db.prepare(`SELECT 1 FROM "${t}" LIMIT 1`); return true; } catch { return false; } };
const count = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c; } catch { return -1; } };

const readJsonl = (p) => { const f = resolve(ROOT, p); return existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };
const backlog = readJsonl('web/data/backlog.jsonl');
const catalog = loadCatalog();
const items = [];

// A. 能力事实（有/没有，不靠记忆）
items.push({ id: 'A1', area: '身份', claim: 'Keycloak/OIDC 接入', actual: process.env.AIFLEE_OIDC_ISSUER ? 'configured' : 'absent', todo: !process.env.AIFLEE_OIDC_ISSUER });
items.push({ id: 'A2', area: '数据', claim: '客户真实数据 + 只读证明', actual: existsSync(resolve(ROOT, 'backups/db-readonly-grant.json')) ? 'local proxy only' : 'absent', todo: true });
items.push({ id: 'A3', area: '质量', claim: '盲测集 ≥160 题', actual: (read('eval/pair-result.json')?.n ?? 0) + ' 题', todo: (read('eval/pair-result.json')?.n ?? 0) < 160 });
items.push({ id: 'A4', area: '质量', claim: '校验器人工校准', actual: 'not calibrated', todo: true });
items.push({ id: 'A5', area: '门禁', claim: '发布门禁 6 项', actual: read('backups/release-gate.json')?.pass ? 'pass' : 'fail/absent', todo: !read('backups/release-gate.json')?.pass });
items.push({ id: 'A6', area: '负例', claim: '412/并发/415/429 负例', actual: 'missing', todo: true });
items.push({ id: 'A7', area: '流程', claim: 'IR 守卫覆盖所有已声明流程', actual: '1 个流程（SC-05）', todo: true });
items.push({ id: 'A8', area: '适配器', claim: 'k=3 残差适配器复验', actual: 'toy only', todo: true });
items.push({ id: 'A9', area: '外部件', claim: 'Postiz/Jitsi/Flowable/Iceberg', actual: 'adapter skeleton only', todo: true });
items.push({ id: 'A10', area: '考勤', claim: '真实邮箱 IMAP/Graph', actual: 'webhook only', todo: true });

// B. backlog 落实率（按 AI 判定：existing 且表有数据）
const state = {};
let existingWithData = 0;
for (const b of backlog) {
  const m = catalog.find((c) => c.id === b.id);
  if (!m) continue;
  const c = count(`m_${m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`);
  if (c > 0) existingWithData++;
}
items.push({ id: 'B1', area: 'backlog', claim: `${backlog.length} 条（existing ${backlog.filter((b) => b.status === 'existing').length} / new ${backlog.filter((b) => b.status === 'new').length} / external ${backlog.filter((b) => b.status === 'external').length}）`, actual: `${existingWithData} 个 existing 模块已有数据`, todo: backlog.filter((b) => b.status === 'new').length > 0 });

// C. 模块深度（完整度报告的缺口）
const comp = read('backups/qa-module-completeness.json');
items.push({ id: 'C1', area: '模块', claim: `完整度 ${comp?.avgScore ?? '?'}/9`, actual: JSON.stringify(comp?.gapSummary ?? {}), todo: (comp?.gapSummary?.states ?? 0) + (comp?.gapSummary?.writePerm ?? 0) > 0 });

// D. 表格事实
items.push({ id: 'D1', area: '数据库', claim: '模块表 142 张', actual: `${catalog.length} 目录 / ${catalog.filter((m) => has('m_' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_'))).length} 建表`, todo: catalog.length !== catalog.filter((m) => has('m_' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_'))).length });
items.push({ id: 'D2', area: '事件', claim: '事件链覆盖', actual: `${count('event_log')} 事件 / ${count('anchor_queue') >= 0 ? 'anchor 表在' : '无'}`, todo: count('event_log') === 0 });

const todoList = items.filter((i) => i.todo);
const out = { at: new Date().toISOString(), checks: items.length, todo: todoList.length, items, todoList: todoList.map((t) => `${t.id} ${t.area}：${t.claim}（现状 ${t.actual}）`) };
writeFileSync(resolve(ROOT, 'backups/audit-backlog.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ checks: out.checks, todo: out.todo, todoList: out.todoList }, null, 1));
db.close();
