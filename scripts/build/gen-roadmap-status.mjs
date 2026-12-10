// build/gen-roadmap-status —— 把 24 模块蓝图对照仓库现实，算出状态与进度，供路线图页面用。
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bp = JSON.parse(readFileSync(resolve(ROOT, 'web/data/architecture/data-engine-blueprint.json'), 'utf8'));
const exists = (p) => existsSync(resolve(ROOT, p));
const db = (() => { try { return new DatabaseSync(resolve(ROOT, 'web/data/platform.db'), { readOnly: true }); } catch { return null; } })();
const has = (t) => { try { db.prepare(`SELECT 1 FROM ${t} LIMIT 1`); return true; } catch { return false; } };

// 现实证据：每个模块对应到仓库里真实存在的文件/表
const EVIDENCE = {
  '01': { files: ['web/data/company.db'], tables: [], note: '合成样例 1.15 万人 / 5 年 / 352MB；连接器骨架在 integration' },
  '02': { files: ['web/lib/platform/catalog.mjs'], tables: ['intake_stage', 'intake_run'], note: 'intake_stage/run + connector 暂存' },
  '03': { files: ['web/lib/knowledge/chunker.mjs'], tables: ['document', 'doc_chunk'], note: '文本分块；PDF/OCR/代码解析未接' },
  '04': { files: ['web/lib/ontology/dictionary.mjs'], tables: [], note: '字段字典 + 质量规则；去重/消歧未做' },
  '05': { files: ['web/lib/platform/etl.mjs'], tables: ['dwd_employee'], note: 'ETL 装载 + DWD 镜像' },
  '06': { files: ['web/lib/platform/ai.mjs', 'web/lib/ai/gateway.mjs'], tables: ['ai_invocation'], note: '意图路由 + 受控网关' },
  '07': { files: ['web/data/ontology.json', 'web/build/gen-ontology.mjs'], tables: [], note: '179 对象 / 24 关系 / 16 不变量' },
  '08': { files: ['web/lib/knowledge/search.mjs'], tables: ['document', 'doc_chunk'], note: '知识库 + 检索；证据链在 recording' },
  '09': { files: ['web/lib/graph/edge.mjs'], tables: ['edge'], note: '1,936 边 + 图完整性检查；多跳查询未做' },
  '10': { files: ['web/lib/knowledge/embed.mjs'], tables: [], note: '256 维本地哈希向量；专业 Embedding 未接' },
  '11': { files: [], tables: ['voucher', 'period_close'], note: '**缺湖仓**：无 Iceberg/快照/时间旅行' },
  '12': { files: ['web/lib/platform/db.mjs'], tables: ['voucher'], note: 'SQLite(OLTP) + DuckDB(OLAP) 本机可用' },
  '13': { files: ['web/lib/platform/db.mjs'], tables: [], note: 'FTS5 + 哈希向量；ANN/HNSW 未接' },
  '14': { files: ['web/lib/knowledge/search.mjs'], tables: [], note: 'BM25+向量 RRF；Recall@5 1.0（小集）' },
  '15': { files: ['web/lib/knowledge/verify.mjs'], tables: [], note: 'RRF + 逐主张校验；LTR 未做' },
  '16': { files: ['web/m/sw.js'], tables: [], note: '前端 SW 缓存 + 查询缓存；无 Redis' },
  '17': { files: ['web/lib/integration/switchover.mjs'], tables: ['intake_revision', 'event_log'], note: '变更批次 + 事件链；影响分析未做' },
  '18': { files: ['web/lib/platform/authz.mjs', 'web/lib/platform/quota.mjs'], tables: ['authz_grant'], note: '权限/额度/二次确认/审计/门禁' },
  '19': { files: ['scripts/qa/verifier-adversarial.mjs', 'scripts/qa/release-gate.mjs'], tables: [], note: '对抗 12/12 + 门禁 8 项' },
  '20': { files: ['scripts/ops/build-loop.mjs', 'web/lib/process/ir.mjs'], tables: [], note: 'Loop 状态机 + IR 编译' },
  '21': { files: [], tables: [], note: '**缺 ModelOps**：无模型注册/灰度/回滚' },
  '22': { files: ['scripts/ops/health.mjs', 'scripts/ops/code-audit.mjs'], tables: ['audit_log'], note: '健康 10 项 + 审计链 + 代码体检' },
  '23': { files: ['web/lib/platform/quota.mjs', 'web/lib/platform/freeze.mjs'], tables: ['ai_quota'], note: '配额 + 熔断；K8s/GPU 调度未接' },
  '24': { files: ['web/serve.mjs', 'web/routes/insight.mjs'], tables: [], note: '88 路由 + 统一 sendErr' },
  '25': { files: ['web/lib/platform/ai.mjs'], tables: [], note: '意图路由已有；查询分类/预算分配未做' },
  '26': { files: ['web/lib/platform/authz.mjs'], tables: ['authz_grant'], note: '策略已定义；检索/缓存/证据的请求级执行未贯通' },
  '27': { files: [], tables: [], note: '**缺反馈闭环**：曝光/采纳/负样本未采集' },
  '28': { files: [], tables: [], note: '**缺多跳证据装配**：图谱有边，无逐跳鉴权与证据链校验' },
};
// 人工认清过的状态（证据只做注脚）：built=可跑通并有测试；partial=有骨架无闭环；missing=无
const HONEST = {
  '01': [ 'partial', 55 ], '02': [ 'partial', 60 ], '03': [ 'partial', 35 ], '04': [ 'partial', 45 ],
  '05': [ 'partial', 55 ], '06': [ 'partial', 60 ], '07': [ 'built', 100 ], '08': [ 'partial', 50 ],
  '09': [ 'partial', 45 ], '10': [ 'partial', 40 ], '11': [ 'missing', 0 ], '12': [ 'partial', 65 ],
  '13': [ 'partial', 45 ], '14': [ 'built', 90 ], '15': [ 'partial', 50 ], '16': [ 'partial', 40 ],
  '17': [ 'partial', 45 ], '18': [ 'built', 95 ], '19': [ 'built', 95 ], '20': [ 'built', 95 ],
  '21': [ 'missing', 0 ], '22': [ 'partial', 70 ], '23': [ 'partial', 65 ], '24': [ 'partial', 80 ],
  '25': [ 'partial', 50 ], '26': [ 'partial', 55 ], '27': [ 'missing', 0 ], '28': [ 'missing', 0 ],
};
let totalProgress = 0;
const modules = bp.modules.map((m) => {
  const e = EVIDENCE[m.id] || { files: [], tables: [], note: '' };
  const [status, progress] = HONEST[m.id] || ['missing', 0];
  totalProgress += progress;
  return { id: m.id, en: m.en, cn: m.cn, phase: Object.entries(bp.phases).find(([, ids]) => ids.includes(m.id))?.[0] || '', status, progress, evidence: { files: e.files, tables: e.tables, note: e.note }, capacity: m.capacity, stack: m.stack, acceptance: m.acceptance };
});
const by = modules.reduce((acc, m) => ((acc[m.status] = (acc[m.status] || 0) + 1), acc), {});
const phases = Object.entries(bp.phases).map(([id, ids]) => ({
  id, modules: ids, progress: Math.round(ids.reduce((n, i) => n + modules.find((m) => m.id === i).progress, 0) / ids.length),
}));
const out = {
  at: new Date().toISOString(), ok: bp.ok, modules, by, phases,
  overall: Math.round(totalProgress / modules.length),
  analysis: {
    strengths: ['权限/治理/门禁/评估已可跑（18/19/20/22/23/24 有真实现）', '本体与字典先行（179 对象 / 612 字段 / 16 不变量）', '检索有可复算基线（Recall@5 1.0 + 对手 12/12）'],
    gaps: ['11 湖仓缺失：无快照/时间旅行，1e9 资产无法版本化', '21 ModelOps 缺失：模型无注册/灰度/回滚', '03/04 仅文本：PDF/OCR/CAD/BIM 未接', '10 向量仅 256 维哈希：不是专业 Embedding', '09 图谱无多跳查询'],
    risks: [
      { risk: '先建检索后建湖仓 → 重算历史', weight: '高', fix: '把 11 提到 P1，先有 Iceberg/快照再谈增量' },
      { risk: '向量当主存储 → 成本失控', weight: '高', fix: '1e9×1024d ≈ 4TB，先量化/分片/冷热' },
      { risk: '权限事后补 → 返工全链', weight: '中', fix: '18 已在 P1，保持' },
      { risk: '样例库 352MB 入库 → 仓库膨胀', weight: '中', fix: '移出仓库，脚本按需生成' },
    ],
  },
};
writeFileSync(resolve(ROOT, 'web/data/architecture/roadmap-status.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ overall: out.overall, by: out.by, phases: phases.map((p) => [p.id, p.progress]) }, null, 1));
