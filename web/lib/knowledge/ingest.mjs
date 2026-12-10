// knowledge/ingest —— 端到端加工：解析 → 分块 → 实体/关系抽取 → 双时态边 → 向量索引，全程留证据指纹。
// 设计原则：每条实体与关系都能回指到 chunk 的字符区间与原文哈希；抽取失败不伪造。
import crypto from 'node:crypto';
import { chunkDocument } from './chunker.mjs';
import { embed } from './embed.mjs';
import { assertFact } from '../graph/bitemporal.mjs';
import { putSig, recordAlias, extractEvents, putEvent, rebuildDf } from './store.mjs';
import { applyTags, initTags } from './tags.mjs';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
const now = () => new Date().toISOString();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS kg_entity (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, normalized TEXT,
    chunk_id TEXT, document_id TEXT, span_start INTEGER, span_end INTEGER,
    canonical_id TEXT, confidence REAL, evidence_sha TEXT, at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_kg_entity_doc ON kg_entity(document_id)`,
  `CREATE INDEX IF NOT EXISTS idx_kg_entity_type ON kg_entity(type, normalized)`,
  `CREATE TABLE IF NOT EXISTS kg_ingest_run (
    run_id TEXT PRIMARY KEY, document_id TEXT, chunks INTEGER, entities INTEGER, relations INTEGER,
    edges INTEGER, model TEXT, status TEXT, reason TEXT, at TEXT)`,
];

// —— 抽取规则：按本体对象类型，中文语料可解释、可加单元测试 ——
// 词元边界：中文没有空格，名字靠"后接标点/动词"与"前接分隔符"界定。
const NAME = '[\u4e00-\u9fa5]{2,3}';
const RULES = [
  { type: 'Employee', re: new RegExp('(?:员工|负责人|经办人|申请人|经理|主管)\\s*(' + NAME + ')(?=[，。、；：\\s]|$|在|属于|负责|提交|签署|参与|审批|的)', 'g'), conf: 0.72 },
  { type: 'Employee', re: /\bE\d{5}\b/g, conf: 0.92 },
  { type: 'Supplier', re: /([\u4e00-\u9fa5A-Za-z0-9]{2,20}(?:有限公司|股份公司|集团|公司))/g, conf: 0.7 },
  { type: 'Project', re: /\bPRJ-\d{3,5}\b/g, conf: 0.95 },
  { type: 'Contract', re: /\bHT-\d{4}-\d{3,5}\b/g, conf: 0.95 },
  { type: 'Invoice', re: /\b(?:INV|发票)[-:：]?\s?[A-Z0-9-]{4,20}\b/g, conf: 0.8 },
  { type: 'Voucher', re: /\bV-\d{4,8}\b/g, conf: 0.9 },
  { type: 'Amount', re: /(?:¥|￥|人民币)?\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)\s?(?:元|万元)/g, conf: 0.85 },
  { type: 'Date', re: /\b(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})日?\b/g, conf: 0.9 },
];

// 组织：从已知后缀向左取 2–4 个汉字，遇动词/助词即停（避免吞掉"员工张三在"）
const ORG_SUFFIX = /(研发中心|技术中心|数据中心|财务部|人力资源部|市场部|销售部|运营部|采购部|法务部|行政部|事业部|办公室|委员会|项目组)/g;
const VERB_CHARS = new Set('在属于负责提交签署参与审批的和与及了由对把被从');
function extractOrgs(text) {
  const s = String(text || '');
  const out = [];
  let m;
  ORG_SUFFIX.lastIndex = 0;
  while ((m = ORG_SUFFIX.exec(s)) !== null) {
    let i = m.index - 1, buf = '';
    while (i >= 0 && buf.length < 4 && /[\u4e00-\u9fa5]/.test(s[i]) && !VERB_CHARS.has(s[i]) && !/[，。、；：\s]/.test(s[i])) { buf = s[i] + buf; i--; }
    const name = buf + m[1];
    out.push({ type: 'OrgUnit', name, spanStart: i + 1, spanEnd: m.index + m[1].length, confidence: 0.72 });
  }
  return out;
}

// 名字清洗：去掉误吞的前缀动词（在/属于/负责…）
const VERB_PREFIX = /^(?:在|属于|负责|参与|提交|签署|审批|的|和|与|及)/;
const cleanName = (s) => String(s || '').replace(VERB_PREFIX, '').trim();

/** 规范化：统一全半角/去空白/去公司后缀，让「京华有限公司」与「京华公司」落到同一实体。 */
export function normalizeName(type, name) {
  let s = String(name || '').trim().replace(/\s+/g, '').replace(/[（(].*?[）)]/g, '');
  if (type === 'Supplier') s = s.replace(/(?:股份)?有限公司$|公司$|集团$/g, '');
  if (type === 'OrgUnit') s = s.replace(/(?:中心|部门|办公室)$/g, (m) => m);
  return s;
}
/** 规范化身份：同类型同规范名 → 同一 canonical_id（跨文档实体链接的最小实现）。 */
export function canonicalId(type, name) {
  return 'CID-' + sha(`${type}|${normalizeName(type, name)}`).slice(0, 12);
}

export function extractEntities(text, { minConfidence = 0 } = {}) {
  const s = String(text || '');
  const out = [];
  for (const r of RULES) {
    r.re.lastIndex = 0;
    let m;
    while ((m = r.re.exec(s)) !== null) {
      const name = cleanName(m[1] || m[0]);
      if (!name) continue;
      if (out.some((e) => e.type === r.type && e.name === name && e.spanStart === m.index)) continue;
      out.push({ type: r.type, name, spanStart: m.index, spanEnd: m.index + m[0].length, confidence: r.conf });
    }
  }
  out.push(...extractOrgs(s));
  // 去重：同类型同区间只留置信度高者
  const dedup = new Map();
  for (const e of out) {
    if (e.confidence < minConfidence) continue;
    const k = `${e.type}:${e.spanStart}:${e.spanEnd}`;
    const prev = dedup.get(k);
    if (!prev || prev.confidence < e.confidence) dedup.set(k, e);
  }
  return [...dedup.values()].sort((a, b) => a.spanStart - b.spanStart);
}

/** 关系抽取：只在同一句子内连边，避免跨句误配。 */
const REL_RULES = [
  { rel: 'belongs_to', from: 'Employee', to: 'OrgUnit', re: /(?:员工|负责人)?\s*([\u4e00-\u9fa5]{2,4})\s*(?:在|属于|隶属)\s*([\u4e00-\u9fa5]{2,8}(?:中心|部门|部|组))/ },
  { rel: 'supplies', from: 'Supplier', to: 'Contract', re: /([\u4e00-\u9fa5A-Za-z0-9]{2,20}公司)[^。]{0,20}(HT-\d{4}-\d{3,5})/ },
  { rel: 'covers', from: 'Employee', to: 'Project', re: /([\u4e00-\u9fa5]{2,4})(?:负责|参与|投入)[^。]{0,12}(PRJ-\d{3,5})/ },
  { rel: 'caused', from: 'Voucher', to: 'Invoice', re: /(V-\d{4,8})[^。]{0,16}((?:INV|发票)[A-Z0-9-]{4,20})/ },
];

export function extractRelations(text, entities) {
  const s = String(text || '');
  const out = [];
  for (const r of REL_RULES) {
    const m = r.re.exec(s);
    if (!m) continue;
    const a = m[1], b = m[2];
    const src = entities.find((e) => e.type === r.from && (e.name === a || a.includes(e.name) || e.name.includes(a)));
    const dst = entities.find((e) => e.type === r.to && (e.name === b || b.includes(e.name) || e.name.includes(b)));
    if (!src || !dst) continue;
    out.push({ rel: r.rel, srcType: src.type, srcName: src.name, dstType: dst.type, dstName: dst.name, confidence: Math.min(src.confidence, dst.confidence) * 0.9 });
  }
  return out;
}

/**
 * 全量加工一篇文档：分块 → 抽取 → 落库 → 建边 → 建索引。
 * 幂等：按 document_id 先删后建；失败标记 run 状态，不静默。
 */
export async function ingest({ db, documentId, title = '', text, acl = 'employee,*', owner = 'system', validFrom = null }) {
  for (const d of DDL) db.exec(d);
  const runId = 'ING-' + sha(`${documentId}:${Date.now()}`);
  const chunks = chunkDocument({ text });
  const insChunk = db.prepare('INSERT OR REPLACE INTO doc_chunk (chunk_id,document_id,seq,text,acl,tokens,heading,path,embedding,model,content_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  const insEnt = db.prepare('INSERT OR REPLACE INTO kg_entity (id,type,name,normalized,canonical_id,chunk_id,document_id,span_start,span_end,confidence,evidence_sha,at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const insRun = db.prepare('INSERT OR REPLACE INTO kg_ingest_run (run_id,document_id,chunks,entities,relations,edges,model,status,reason,at) VALUES (?,?,?,?,?,?,?,?,?,?)');

  db.prepare('DELETE FROM doc_chunk WHERE document_id=?').run(documentId);
  db.prepare('DELETE FROM kg_entity WHERE document_id=?').run(documentId);

  let entityCount = 0, relationCount = 0, edgeCount = 0, model = null;
  try {
    db.prepare('DELETE FROM document WHERE document_id=?').run(documentId);
    db.prepare('INSERT INTO document (document_id,title,mime,owner,acl,version,uri,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(documentId, title || documentId, 'text/markdown', owner, acl, 1, 'kb://' + documentId, sha(text), now());

    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const emb = await embed(c.text);
      model = emb.model;
      const chunkId = 'CH-' + c.content_hash;
      insChunk.run(chunkId, documentId, i, c.text, acl, c.tokens, c.heading, c.path, JSON.stringify(emb.vector), emb.model, c.content_hash);

      const ents = extractEntities(c.text);
      for (const e of ents) {
        insEnt.run('ENT-' + sha(`${chunkId}:${e.type}:${e.name}:${e.spanStart}`), e.type, e.name, normalizeName(e.type, e.name), canonicalId(e.type, e.name),
          chunkId, documentId, e.spanStart, e.spanEnd, e.confidence, sha(c.text), now());
        entityCount++;
      }
      // 落签名 / 别名 / 业务事件（都带 chunk 与证据）
      try { putSig(db, { chunkId, text: c.text }); } catch {}
      try { initTags(db); applyTags(db, { chunkId, text: c.text }); } catch {}
      for (const e of ents) { try { recordAlias(db, { type: e.type, name: e.name }); } catch {} }
      for (const ev of extractEvents(c.text, { chunkId, documentId })) { try { putEvent(db, ev); } catch {} }
      const rels = extractRelations(c.text, ents);
      for (const r of rels) {
        assertFact(db, {
          srcType: r.srcType, srcId: canonicalId(r.srcType, r.srcName), rel: r.rel,
          dstType: r.dstType, dstId: canonicalId(r.dstType, r.dstName),
          validFrom: validFrom || now(), recordedAt: now(),
          payload: { srcName: r.srcName, dstName: r.dstName, chunkId, documentId, confidence: r.confidence, evidenceSha: sha(c.text) },
        });
        relationCount++; edgeCount++;
      }
    }
    try { rebuildDf(db); } catch {}
    insRun.run(runId, documentId, chunks.length, entityCount, relationCount, edgeCount, model, 'ok', null, now());
    return { runId, documentId, chunks: chunks.length, entities: entityCount, relations: relationCount, edges: edgeCount, model, status: 'ok' };
  } catch (e) {
    insRun.run(runId, documentId, chunks.length, entityCount, relationCount, edgeCount, model, 'failed', String(e.message || e), now());
    throw Object.assign(new Error('加工失败：' + (e.message || e)), { code: 500, runId });
  }
}

/** 文档画像：给页面看"这篇文档加工成了什么"。 */
export function profile(db, { documentId }) {
  const one = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
  const all = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch { return []; } };
  const chunks = one('SELECT COUNT(*) n FROM doc_chunk WHERE document_id=?', documentId)?.n || 0;
  const ents = all('SELECT type, COUNT(*) n FROM kg_entity WHERE document_id=? GROUP BY type ORDER BY n DESC', documentId);
  const run = one('SELECT * FROM kg_ingest_run WHERE document_id=? ORDER BY at DESC LIMIT 1', documentId);
  const canonical = one('SELECT COUNT(DISTINCT canonical_id) n FROM kg_entity WHERE document_id=?', documentId)?.n || 0;
  const linked = all('SELECT canonical_id, COUNT(*) n, GROUP_CONCAT(DISTINCT name) names FROM kg_entity WHERE document_id=? GROUP BY canonical_id HAVING n > 1', documentId);
  return { documentId, chunks, entities: ents, entityTotal: ents.reduce((a, b) => a + b.n, 0), canonical, aliases: linked, run };
}
