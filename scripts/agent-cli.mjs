// agent-cli —— 通用 Agent 的命令行入口：tools / run / chat（与 HTTP 共用同一运行时）。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRegistry } from '../web/lib/agent/tools.mjs';
import { runLoop } from '../web/lib/agent/loop.mjs';
import * as sessions from '../web/lib/agent/session.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/agent.db'));
const reg = createRegistry({ audit: () => {} });
reg.register({ name: 'search_kb', description: '检索知识库', schema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
  handler: async ({ q }) => { const p = await import('../web/lib/knowledge/pipeline.mjs'); const r = await p.trace(db, { query: q, role: 'employee', limit: 3 }); return { hits: r.stages.reranked.map((x) => x.snippet), grounded: r.grounded }; } });
reg.register({ name: 'now', description: '当前时间', schema: { type: 'object', properties: {}, required: [] }, handler: () => new Date().toISOString() });

const cmd = process.argv[2] || 'tools';
if (cmd === 'tools') console.log(JSON.stringify(reg.list(), null, 1));
if (cmd === 'run') {
  const goal = process.argv.slice(3).join(' ') || '检索"门禁"相关说明';
  const planner = async ({ observation }) => observation ? { type: 'final', text: JSON.stringify(observation.result).slice(0, 500) } : { type: 'tool', name: 'search_kb', args: { q: goal } };
  const r = await runLoop({ goal, registry: reg, planner });
  console.log(JSON.stringify({ ok: r.ok, final: r.final, steps: r.steps, calls: r.calls }, null, 1));
  process.exit(r.ok ? 0 : 1);
}
