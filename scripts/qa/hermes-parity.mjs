// qa/hermes-parity —— Hermes Agent 能力对照：我们有哪些、缺哪些、怎么补；输出矩阵并可作门禁。
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const has = (p) => existsSync(resolve(ROOT, p));

const rows = [
  { id: 'H1', hermes: '单一 Agent 循环（AIAgent loop）', ours: 'agent/loop.mjs：提案→校验→调用→观察→终止', status: has('web/lib/agent/loop.mjs') ? 'covered' : 'missing' },
  { id: 'H2', hermes: '工具注册表（70+ 工具）', ours: 'agent/tools.mjs：schema 校验/权限/配额/dry-run/审计', status: has('web/lib/agent/tools.mjs') ? 'covered' : 'missing' },
  { id: 'H3', hermes: 'MCP 客户端（stdio/HTTP）', ours: 'agent/mcp.mjs：stdio + http 传输', status: has('web/lib/agent/mcp.mjs') ? 'covered' : 'missing' },
  { id: 'H4', hermes: '会话持久化 + 全文检索', ours: 'agent/session.mjs：SQLite + FTS5 + resume', status: has('web/lib/agent/session.mjs') ? 'covered' : 'missing' },
  { id: 'H5', hermes: '记忆 + 技能自举', ours: 'agent/memory.mjs + skills.mjs：事实/技能、来源必填、从轨迹提炼流程', status: has('web/lib/agent/skills.mjs') ? 'covered' : 'partial' },
  { id: 'H6', hermes: '多消息网关（Telegram/Discord/Slack/邮件）', ours: 'agent/gateway.mjs：适配器接口 + console/webhook；TG/Slack 适配器待接', status: 'partial' },
  { id: 'H7', hermes: 'ACP 编辑器接入', ours: '未做（走 HTTP API 可替代）', status: 'missing' },
  { id: 'H8', hermes: '终端沙箱（7 类）', ours: 'agent/sandbox.mjs：白名单+超时+输出上限（1 类，非 7 类）', status: 'partial' },
  { id: 'H9', hermes: '定时/后台任务', ours: 'agent/scheduler.mjs：内存调度+重试上限（不持久）', status: 'partial' },
  { id: 'H10', hermes: '多入口（CLI/API/库）', ours: 'scripts/agent-cli.mjs + agent/index.mjs + POST /api/agent/run', status: 'covered' },
  { id: 'H11', hermes: '多模型提供方注册', ours: 'embed/chat 提供方注册 + 模型角色配置', status: 'covered' },
  { id: 'H12', hermes: '可观测/追踪', ours: 'trace 入会话 + 审计链', status: 'covered' },
];
const covered = rows.filter((r) => r.status === 'covered').length;
const partial = rows.filter((r) => r.status.startsWith('partial')).length;
const missing = rows.filter((r) => r.status === 'missing').length;
const out = { at: new Date().toISOString(), total: rows.length, covered, partial, missing, coverage: +(((covered + partial * 0.5) / rows.length) * 100).toFixed(1), rows };
writeFileSync(resolve(ROOT, 'backups/hermes-parity.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ coverage: out.coverage, covered, partial, missing, gaps: rows.filter((r) => r.status !== 'covered').map((r) => r.id + ' ' + r.hermes) }, null, 1));
