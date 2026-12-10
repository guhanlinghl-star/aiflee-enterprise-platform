// build/gen-data-engine —— 把 24 个模块拆成工程蓝图：输入/输出/算法/选型/结构/上下游/容量/验收，并校验 DAG。
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// 变参：up 为数组，其后为下游（可多个），最后两个是 capacity 与 acceptance
const M = (id, en, cn, input, output, alg, stack, data, up, ...rest) => {
  const acc = rest.pop(); const cap = rest.pop();
  const down = rest.flat();
  return { id, en, cn, input, output, algorithm: alg, stack, data, upstream: Array.isArray(up) ? up : [up], downstream: down, capacity: cap, acceptance: acc };
};
const mods = [
  M('01','Data Source Management','数据源管理',['文件','数据库','API','设备'],['数据源清单','接入契约'],'分类/连接探活/元数据抽取','Connector SDK, Schema Registry','source_registry',[],['02','11'],'1e4 数据源','每源可枚举字段与更新频率'),
  M('02','Data Ingestion','数据接入中心',['数据源'],['原始事件','批次'],'CDC/ETL/批流','Debezium, Kafka, Airbyte','intake_run/stage','01',['03','11'],'1e5 事件/秒','断点续传；重复投递幂等'),
  M('03','Data Parsing','数据解析中心',['原始文件'],['段落/表格/代码 AST'],'版面/OCR/AST','Docling, PaddleOCR, Tree-sitter','doc_chunk','02',['04','06','10'],'1e6 文档/日','格式识别准确率 ≥ 99%；页码可定位'),
  M('04','Data Cleaning','数据清洗中心',['解析结果'],['规范化记录','质量分'],'去重/标准化/消歧','Great Expectations, Soda','quality_report','03',['05','08'],'1e9 行','重复率下降；异常可解释'),
  M('05','Data Transformation','数据加工中心',['清洗记录'],['宽表/聚合/特征'],'ETL/ELT/窗口','Spark, Flink, dbt','dwd_*',['04'],['11','13'],'1e9 行/批','幂等重跑结果一致'),
  M('06','Semantic Engine','语义理解引擎',['文本/多模态'],['实体/关系/事件'],'LLM+NER+RE','vLLM, 本地 LLM','kg_extract','03',['07','08'],'1e6 文档/日','抽取可追溯原文与置信度'),
  M('07','Ontology Engine','本体管理引擎',['实体/关系'],['本体/约束/版本'],'OWL/SHACL/演进','自定义本体引擎','ontology.json',['06'],['08','09','18'],'1e4 概念','约束可执行；演进不破坏历史'),
  M('08','Knowledge Engine','知识工程引擎',['本体+抽取'],['知识三元组/证据'],'实体链接/消歧','知识图谱引擎','kg_triple',['06','07'],['09','14'],'1e9 三元组','每条知识有证据与版本'),
  M('09','Graph Engine','图谱引擎',['三元组'],['图/路径/子图'],'图遍历/多跳/社区','Neo4j/自研 edge','edge','08',['14','15'],'1e9 边','多跳查询 P95 < 500ms'),
  M('10','Embedding Engine','向量生成引擎',['文本/图像/音频'],['Dense/Sparse 向量'],'双塔/对比学习/量化','自研 256 维 / 专业模型','embedding','03',['13','14'],'1e9 向量','同源向量可比；模型版本隔离'),
  M('11','Data Lakehouse','数据湖仓中心',['批次/事件'],['快照/历史/表'],'Iceberg/快照/演进','Iceberg, Parquet, MinIO','lakehouse',['02'],['12','17'],'1e12 行','快照可回滚；Schema 演进兼容'),
  M('12','Storage Engine','多引擎存储',['表/向量/图/对象'],['存储服务'],'分区/分片/冷热','PostgreSQL, ClickHouse, Qdrant, MinIO','storage',['05','09','10','11'],['13','24'],'1PB','读写分离；跨引擎一致'),
  M('13','Index Engine','统一索引引擎',['表/向量/图'],['倒排/ANN/图索引'],'增量/重建/压实','OpenSearch, HNSW','index',['11','12'],['14'],'1e9 索引','增量更新 < 1min 可见'),
  M('14','Retrieval Engine','混合检索引擎',['查询'],['候选集'],'BM25+SPLADE+Dense+RRF','OpenSearch/Qdrant/自研 RRF','retrieval',['09','10','13'],['15'],'1e4 QPS','Recall@K 与延迟双达标'),
  M('15','Ranking Engine','智能排序引擎',['候选集'],['排序结果'],'粗排/精排/多样性','Cross-Encoder, LTR','rank','14',['16','19'],'1e4 QPS','NDCG 提升；分数可校准'),
  M('16','Cache Engine','缓存加速引擎',['查询/结果'],['缓存命中'],'多级/语义缓存/失效','Redis, 本地 LRU','cache',['15'],['24'],'1e5 QPS','撤权后缓存不可绕过'),
  M('17','Change Engine','变更传播引擎',['变更事件'],['影响集/重建计划'],'依赖图/影响分析/增量','自研 DAG','change_plan',['05','11'],['20','21'],'1e6 变更/日','影响不漏；可回滚'),
  M('18','Data Governance','数据治理中心',['目录/策略'],['权限/分级/审计'],'RBAC+ABAC+分级','authz, audit','governance',['01','07'],['24'],'1e3 策略','越权 0；敏感不落原文'),
  M('19','Evaluation Engine','评估引擎',['检索/排序结果'],['质量报告'],'Recall/NDCG/成本','eval harness','eval',['15'],['21'],'1e4 用例/轮','指标可复算；盲测隔离'),
  M('20','Workflow Engine','任务编排引擎',['DAG'],['运行实例'],'调度/重试/检查点','Temporal, Dagster','workflow',['17'],['21','22'],'1e5 任务/日','失败可续；重复执行幂等'),
  M('21','ModelOps','模型运维中心',['模型/版本'],['推理服务/评估'],'注册/灰度/回滚','vLLM, MLflow','modelops',['17','19'],['24'],'1e3 模型','漂移可检出；回滚可执行'),
  M('22','Observability','可观测性中心',['日志/指标/追踪'],['告警/面板'],'采集/关联/告警','OpenTelemetry, Prometheus','observability',['20'],['23'],'1e6 事件/分','故障可定位到调用链'),
  M('23','Resource Governance','资源治理中心',['资源用量'],['配额/调度'],'配额/GPU 调度/成本','Kubernetes, Ray','resource',['22'],['24'],'1e3 租户','超配额拒绝；成本可归因'),
  M('24','API & Service Gateway','服务与接口',['内部能力'],['对外 API/MCP'],'鉴权/限流/协议转换','自研 serve, MCP','api',['12','16','18','21','23'],[],'1e4 QPS','鉴权前置；错误码稳定'),

  M('25','Query Understanding & Routing','查询理解与检索路由',['查询','本体','用户上下文'],['路由决策','召回预算'],'查询分类/改写/路由','自研规则+LLM 分类','query_intent',['24','06','07'],['14','15'],'1e4 QPS','编号走纯词法；低置信回退默认混合'),
  M('26','Request-Level Authorization','请求级授权执行',['身份上下文','策略'],['过滤后的候选/缓存/证据'],'RLS+对象级+字段级','authz.executor','authz_req',['18','24'],['14','16','28'],'1e4 QPS','不同主体同查询结果不越权；撤权时限生效'),
  M('27','Feedback Capture','反馈采集与训练样本',['曝光/点击/采纳'],['训练样本/指标'],'曝光日志/负采样','自研 event + 归因','feedback',['24','14','15'],['19','21'],'1e6 事件/日','query_id 串起曝光/结果/模型版本；未曝光不作负样本'),
  M('28','Multi-Hop Evidence Assembly','多跳证据装配与校验',['图边','候选','授权'],['证据链/校验结论'],'有界扩展/逐跳鉴权','自研 + 09 图','evidence_chain',['09','14','25','26'],['24','19'],'1e3 QPS','每跳可回指有权限原文；不齐则标不完整或回退'),
];

// 校验：必填字段、DAG 无环、上下游引用存在
const ids = new Set(mods.map((m) => m.id));
const problems = [];
for (const m of mods) {
  for (const k of ['id', 'en', 'cn', 'input', 'output', 'algorithm', 'stack', 'data', 'capacity', 'acceptance']) if (!m[k] || (Array.isArray(m[k]) && !m[k].length)) problems.push(`${m.id} 缺 ${k}`);
  if (m.upstream.length && m.id !== '01') { /* 源模块允许无上游 */ }
  for (const u of m.upstream) if (!ids.has(u)) problems.push(`${m.id} 上游不存在 ${u}`);
  for (const d of m.downstream) if (!ids.has(d)) problems.push(`${m.id} 下游不存在 ${d}`);
}
// 找环
const color = new Map(); const stack = [];
const dfs = (id) => {
  color.set(id, 1); stack.push(id);
  const m = mods.find((x) => x.id === id);
  for (const d of m.downstream) {
    if (color.get(d) === 1) problems.push(`环：${stack.slice(stack.indexOf(d)).join('→')}→${d}`);
    else if (!color.get(d)) dfs(d);
  }
  color.set(id, 2); stack.pop();
};
for (const m of mods) if (!color.get(m.id)) dfs(m.id);

// 五阶段：每个模块只出现一次；09 图谱属于第二阶段（知识加工），24 属于第五阶段
const byPhase = {
  P1: ['01', '02', '03', '04', '05', '11', '18'],
  P2: ['06', '07', '08', '09', '10'],
  P3: ['12', '13', '14', '15', '16', '25', '26', '28'],
  P4: ['17', '19', '20', '21', '27'],
  P5: ['22', '23', '24'],
};
const retrievalRoutes = [
  { id: 'R1', name: '可过滤混合召回（默认主线）', mechanism: '学习型 embedding + 分片 ANN + 字段倒排并联；SPLADE 按边际收益启用；小过滤集精确回退', bottleneck: '语义漏召回 + 大范围扫描', cost: '4–8 人周', accept: 'ANN Top100 对精确向量召回 ≥95%；语义切片 Recall@100 +5pp；P99 守 SLO；ACL 零越权', fail: '离线达标但业务相关性不涨；高选择性过滤漏召回' },
  { id: 'R2', name: '预算感知学习排序', mechanism: '查询路由 + LambdaMART 学习融合/粗排；按不确定性动态调用 Cross-Encoder', bottleneck: '固定 RRF 与固定精排深度浪费', cost: '4–8 人周', accept: 'NDCG@10 +3%；精排成本 −25%；关键切片不退化', fail: '点击位置偏差；路由误判跳过必要精排' },
  { id: 'R3', name: '有界多跳证据检索（按需旁路）', mechanism: '拆解→首跳→限深限宽扩展→原文校验；预算耗尽回退单跳', bottleneck: '关系型查询找不齐证据', cost: '6–12 人周', accept: '多跳集证据链召回 +10pp；逐跳鉴权；旁路独立 P99', fail: '实体链接错/枢纽爆炸/过期边造成错误链' },
];
const roi = [
  { week: 'W1–2', item: '冻结现网基线：精确词/语义/多跳/高选择性过滤/新文档切片 + 接入曝光日志', risk: '只抽头部查询，掩盖长尾与权限问题' },
  { week: 'W2–7', item: '学习型 embedding 替换哈希；过滤感知 ANN；小集合精确回退；影子双跑', risk: '全量重建与双索引峰值成本' },
  { week: 'W3–6', item: '各路召回消融；编号直达；按查询开关 SPLADE；动态精排深度', risk: '平均指标变好但长尾退化' },
  { week: 'W6–10', item: 'LambdaMART 首版（保留 RRF 回退）', risk: '反馈稀疏/有偏；标注不足先保留规则路由' },
  { week: 'W9–12', item: '只选一个业务域试点两跳证据检索', risk: '图谱覆盖不足，增时延不增有效证据' },
];
const out = { version: '1.1.0', generatedAt: new Date().toISOString(), principle: ['统一数据模型', '多重表示', '增量演进'], modules: mods, phases: byPhase, retrievalRoutes, roi,
  astraVerdict: '混合检索基线已成形，但距 2026 亿级生产实践仍有明显差距：短板不是少一路召回，而是语义召回未验证、缺少可扩展向量检索、排序与反馈未闭环。',
  problems, ok: problems.length === 0 };
writeFileSync(resolve(ROOT, 'web/data/architecture/data-engine-blueprint.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ modules: mods.length, ok: out.ok, problems: problems.slice(0, 5), phases: Object.fromEntries(Object.entries(byPhase).map(([k, v]) => [k, v.length])) }, null, 1));
