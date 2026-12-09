// build/gen-agents —— 数据流水线的 Agent 设计：每个环节谁做、读什么写什么、在哪停、失败怎么办。
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bp = JSON.parse(readFileSync(resolve(ROOT, 'web/data/architecture/data-engine-blueprint.json'), 'utf8'));
const A = (id, name, stage, modules, reads, writes, tools, autonomy, checkpoint, fail) => ({ id, name, stage, modules, reads, writes, tools, autonomy, checkpoint, fail });

const agents = [
  A('AG-SRC', '数据源 Agent', '接入', ['01', '02'], ['文件/库/API'], ['source_registry', 'intake_run'], ['connector', 'schema-probe'], 'L2', '源可枚举 + 字段契约存在', '缺源 → blocked(source_missing)，不猜'),
  A('AG-PARSE', '解析 Agent', '解析', ['03'], ['原始文件'], ['document', 'doc_chunk(粗)'], ['docling', 'paddleocr', 'tree-sitter'], 'L2', '页码/表格可定位', '格式不支持 → 标 unsupported，不伪造文本'),
  A('AG-CLEAN', '清洗 Agent', '清洗', ['04'], ['doc_chunk(粗)'], ['doc_chunk(净)', 'quality_report'], ['dedupe', 'normalize', 'pii-scan'], 'L2', '重复率/空值率达标', '质量分低 → 隔离待人工，不静默入库'),
  A('AG-CHUNK', '分块 Agent', '分块', ['05'], ['doc_chunk(净)'], ['doc_chunk(节/块)', 'document'], ['semantic-split'], 'L1', '父子块可回指', '边界不明 → 按段落退化'),
  A('AG-EMBED', '向量 Agent', '向量化', ['10'], ['chunk 文本'], ['embedding', 'embedding_version'], ['bge-m3/e5', 'quantize'], 'L2', '向量模型版本写入', '模型不匹配版本 → 拒绝混用'),
  A('AG-KG', '图谱 Agent', '图谱化', ['06', '07', '08', '09'], ['chunk + 本体'], ['kg_triple', 'edge_bitemporal'], ['ner', 're', 'entity-link', 'owl/shacl'], 'L1', '每条三元组带证据与置信度', '冲突 → 标 conflict，不覆盖'),
  A('AG-INDEX', '索引 Agent', '索引', ['11', '12', '13'], ['chunk + 向量 + 边'], ['inverted', 'ann', 'graph_index'], ['iceberg', 'hnsw/ivf', 'opensearch'], 'L2', '索引可重建、快照可回滚', '重建失败 → 保留旧索引并告警'),
  A('AG-RETRIEVE', '检索 Agent', '检索', ['25', '14'], ['查询 + 索引'], ['候选集', '检索轨迹'], ['bm25', 'dense', 'rrf', 'route'], 'L1', '每路召回数可解释', '某路空 → 降级并标注'),
  A('AG-RANK', '排序 Agent', '排序', ['15', '28'], ['候选集'], ['排序结果', '证据链'], ['cross-encoder', 'late-maxsim', 'ltr'], 'L1', '逐条给证据引用', '证据不齐 → 标不完整或拒答'),
  A('AG-GOV', '治理 Agent', '治理', ['18', '26'], ['身份/策略'], ['过滤决策', '审计'], ['authz', 'quota', 'stepup'], 'L2', '每次过滤留痕', '策略不可判定 → deny'),
  A('AG-EVAL', '评测 Agent', '评测', ['19', '27'], ['结果 + 反馈'], ['指标', '训练样本'], ['eval-harness', 'exposure-log'], 'L0', '指标可复算', '样本不足 → 不训练，保留旧模型'),
  A('AG-OPS', '运维 Agent', '运维', ['16', '17', '20', '21', '22', '23', '24'], ['运行态'], ['编排状态', '告警', '配额'], ['temporal', 'otel', 'k8s'], 'L2', '每步可重放', '超预算 → 熔断并交人工'),
];

// 校验：每个模块都被至少一个 Agent 覆盖；每个 Agent 字段齐全
const covered = new Set(agents.flatMap((a) => a.modules));
const missingModules = bp.modules.map((m) => m.id).filter((id) => !covered.has(id));
const problems = [];
for (const a of agents) for (const k of ['id', 'name', 'stage', 'reads', 'writes', 'tools', 'checkpoint', 'fail']) if (!a[k] || (Array.isArray(a[k]) && !a[k].length)) problems.push(`${a.id} 缺 ${k}`);
if (missingModules.length) problems.push('未覆盖模块：' + missingModules.join(','));

// 环节可视化：每个阶段展示什么
const stageVisuals = [
  { stage: '接入', show: ['源清单', '字段契约', '批次/水位', '阻断原因'], metric: '批次成功率 / 水位滞后', color: '#8fa7c6' },
  { stage: '解析', show: ['格式分布', '页/表格', 'OCR 置信度', '不支持清单'], metric: '解析成功率 / 定位可回指率', color: '#5aa9ff' },
  { stage: '清洗', show: ['重复率', '空值率', 'PII 命中', '质量分'], metric: '质量分分布 / 隔离量', color: '#7fe0a8' },
  { stage: '分块', show: ['文档/节/块计数', '父子关系', '平均块长'], metric: '块覆盖率 / 回指成功率', color: '#9bd1ff' },
  { stage: '向量化', show: ['向量数', '维度', '模型版本', '量化比'], metric: '覆盖率 / ANN 召回@100', color: '#ffb454' },
  { stage: '图谱化', show: ['实体/关系/三元组', '冲突数', '证据覆盖率'], metric: '实体链接准确率 / 冲突率', color: '#ff9a8f' },
  { stage: '索引', show: ['倒排/ANN/图索引', '快照', '重建状态'], metric: '索引可见延迟 / 重建耗时', color: '#c9a3ff' },
  { stage: '检索', show: ['各路候选数', '过滤拒', '融合分'], metric: 'Recall@K / P99', color: '#5aa9ff' },
  { stage: '排序', show: ['粗排→精排', '证据链', '拒答率'], metric: 'NDCG@10 / 引用支持率', color: '#7fe0a8' },
];
const out = { version: '1.0.0', generatedAt: new Date().toISOString(), agents, stageVisuals, coverage: { modules: bp.modules.length, covered: covered.size, missing: missingModules }, problems, ok: problems.length === 0 };
writeFileSync(resolve(ROOT, 'web/data/architecture/pipeline-agents.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ agents: agents.length, covered: covered.size + '/' + bp.modules.length, ok: out.ok, problems: problems.slice(0, 3) }, null, 1));
