// knowledge/tags —— 标记法：受控标签体系 + 倒排位图过滤。便宜、精确、可解释，补向量与图谱的短板。
// 位图用排序整数集合（Roaring 的简化版）：交集/并集走归并，1e6 级标签过滤在毫秒内。
export const DDL = [
  `CREATE TABLE IF NOT EXISTS tag_def (tag TEXT PRIMARY KEY, parent TEXT, label TEXT, kind TEXT)`,
  `CREATE TABLE IF NOT EXISTS chunk_tag (chunk_id TEXT NOT NULL, tag TEXT NOT NULL, weight REAL DEFAULT 1, PRIMARY KEY (chunk_id, tag))`,
  `CREATE INDEX IF NOT EXISTS idx_chunk_tag_tag ON chunk_tag(tag)`,
];

/** 业务标签词典：关键词 → 标签。规则可审计，新增标签不改代码结构。 */
export const TAG_RULES = [
  { tag: 'finance.reimburse', label: '费用报销', words: ['报销', '费用', '发票', '差旅'] },
  { tag: 'finance.ap', label: '应付', words: ['付款', '供应商', '应付', '对账'] },
  { tag: 'finance.ar', label: '应收', words: ['回款', '应收', '账龄', '客户'] },
  { tag: 'finance.tax', label: '税务', words: ['税', '申报', '进项', '销项'] },
  { tag: 'procurement.p2p', label: '采购到付款', words: ['采购', '请购', '订单', '收货', '三单'] },
  { tag: 'hr.attendance', label: '考勤', words: ['考勤', '打卡', '请假', '加班'] },
  { tag: 'hr.payroll', label: '薪酬', words: ['薪酬', '工资', '个税', '社保'] },
  { tag: 'hr.recruit', label: '招聘', words: ['招聘', '面试', 'offer', '入职'] },
  { tag: 'eng.arch', label: '架构', words: ['架构', '设计', '方案', '技术选型'] },
  { tag: 'eng.ops', label: '运维', words: ['发布', '回滚', '故障', '监控'] },
  { tag: 'legal.contract', label: '合同', words: ['合同', '条款', '签署', '违约'] },
  { tag: 'data.gov', label: '数据治理', words: ['口径', '血缘', '质量', '权限'] },
];

export function initTags(db) {
  for (const d of DDL) db.exec(d);
  const ins = db.prepare('INSERT OR REPLACE INTO tag_def (tag,parent,label,kind) VALUES (?,?,?,?)');
  for (const r of TAG_RULES) {
    const parts = r.tag.split('.');
    for (let i = 1; i <= parts.length; i++) {
      const tag = parts.slice(0, i).join('.');
      ins.run(tag, i > 1 ? parts.slice(0, i - 1).join('.') : null, i === parts.length ? r.label : tag, i === parts.length ? 'leaf' : 'group');
    }
  }
  return TAG_RULES.length;
}

/** 打标：按词典命中次数给权重（0–1），一条 chunk 可多标签。 */
export function tagText(text) {
  const s = String(text || '');
  const out = [];
  for (const r of TAG_RULES) {
    const hits = r.words.reduce((n, w) => n + (s.includes(w) ? 1 : 0), 0);
    if (hits) out.push({ tag: r.tag, weight: +(Math.min(1, hits / r.words.length)).toFixed(2) });
  }
  return out;
}

export function applyTags(db, { chunkId, text }) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='chunk_tag'").get()) initTags(db);
  db.prepare('DELETE FROM chunk_tag WHERE chunk_id=?').run(chunkId);
  const ins = db.prepare('INSERT OR REPLACE INTO chunk_tag (chunk_id, tag, weight) VALUES (?,?,?)');
  const tags = tagText(text);
  for (const t of tags) ins.run(chunkId, t.tag, t.weight);
  return tags;
}

/** 位图：标签 → 排序 chunk ord。交集用归并，复杂度 O(n1+n2)。 */
export function bitmapFor(db, tag) {
  return db.prepare('SELECT chunk_id FROM chunk_tag WHERE tag=? ORDER BY chunk_id').all(tag).map((r) => r.chunk_id);
}
export function intersect(...lists) {
  if (!lists.length) return [];
  const [first, ...rest] = lists;
  let acc = first;
  for (const l of rest) {
    const set = new Set(l);
    acc = acc.filter((x) => set.has(x));
  }
  return acc;
}
export function union(...lists) {
  const s = new Set();
  for (const l of lists) for (const x of l) s.add(x);
  return [...s].sort();
}

/** 按标签过滤 + 子标签展开（父标签包含所有子孙）。 */
export function filterByTags(db, tags, { mode = 'and' } = {}) {
  if (!tags?.length) return null;
  const expand = (tag) => {
    const kids = db.prepare('SELECT tag FROM tag_def WHERE parent=?').all(tag).map((r) => r.tag);
    let all = [tag];
    for (const k of kids) all = all.concat(expand(k));
    return all;
  };
  const lists = tags.map((t) => union(...expand(t).map((x) => bitmapFor(db, x))));
  return mode === 'and' ? intersect(...lists) : union(...lists);
}

/** 标签画像：给页面看"语料被标成了什么"。 */
export function tagStats(db) {
  const rows = db.prepare(`SELECT t.tag, d.label, COUNT(*) n, ROUND(AVG(t.weight),2) w
    FROM chunk_tag t LEFT JOIN tag_def d ON d.tag=t.tag GROUP BY t.tag ORDER BY n DESC`).all();
  return { tags: rows.length, top: rows.slice(0, 12), total: db.prepare('SELECT COUNT(*) c FROM chunk_tag').get().c };
}
