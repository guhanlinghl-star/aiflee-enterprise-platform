// 人才搜推 · 混合检索（零依赖）
// 一条查询同时走四条链路：
//   1) 语义向量：中文 bigram + 英文词 → IDF 加权哈希向量（1536 维）→ 余弦
//   2) 关键词：BM25（k1=1.2, b=0.72）
//   3) 技能：61 项技能词典 + 别名，按等级与稀缺度折算覆盖度
//   4) 图谱：组织邻近（同部门 / 同父部门 / 同事业群）+ 技能 Jaccard
// 四路归一化后融合；没有技能条件时自动重归一，避免“空维度”拉低所有人。
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
export const DIM = 1536;
const K1 = 1.2;
const B = 0.72;
const MAX_LIMIT = 50;
const CACHE_MS = 0;

// 融合权重：技能条件存在 / 不存在（五维：语义 / BM25F / 技能 / 图谱 / 岗位 JD）
const W = { vector: 0.30, keyword: 0.22, skill: 0.26, graph: 0.10, job: 0.12 };
const W_NO_SKILL = { vector: 0.40, keyword: 0.30, skill: 0, graph: 0.12, job: 0.18 };
const W_SIMILAR = { skill: 0.45, graph: 0.3, text: 0.15, talent: 0.1 };

// 字段化索引：不同字段对“像不像这个岗位/技能”的贡献不同，BM25F 与向量共用。
const FIELD_W = { name: 1.4, role: 2.4, skills: 3.2, dept: 1.1, job: 1.8, tags: 0.8 };
const FIELD_KEYS = Object.keys(FIELD_W);
const DEGREE_RANK = { 大专: 1, 本科: 2, 硕士: 3, 博士: 4 };
const PERF_RANK = { C: 1, B: 2, A: 3, S: 4 };

// 岗位族：用于“研发/产品/销售”这类角色词的硬过滤与同族加权。
const FAMILY_RULES = [
  ['算法', /算法|机器学习|推荐|大模型|NLP|CV|计算机视觉/i],
  ['产品', /产品/],
  ['设计', /设计|交互|视觉|UI|UX/i],
  ['测试', /测试|QA/i],
  ['安全', /安全|渗透|等保/],
  ['数据', /数据|数仓|BI|数据分析/i],
  ['销售', /销售|客户经理|商务|BD|客户成功/i],
  ['客服', /客服|审核|内容审核/],
  ['市场', /市场|品牌|公关/],
  ['运营', /运营|内容/],
  ['人力', /HR|人力|招聘/i],
  ['财务', /财务|会计|FP&\s*A/i],
  ['项目', /项目|PMO|交付/],
  ['研发', /研发|开发|工程师|技术|前端|后端|客户端|架构/i],
];
const FAMILY_LABEL = Object.fromEntries(FAMILY_RULES.map(([k]) => [k, k]));
// “研发”是宽口径：算法/测试/数据/安全都算研发体系；产品/设计不并入。
const FAMILY_GROUP = { 研发: ['研发', '算法', '测试', '数据', '安全'] };

const STOP = new Set(
  ('的 了 和 与 及 或 在 是 有 我 你 他 她 它 们 帮 请 找 要 想 能 会 做 过 一个 一位 几个 哪些 什么 怎么 如何 ' +
    '以及 优先 最好 以上 以下 左右 需要 要求 负责 相关 经验 年 岁 人 名 位 个 我们 公司 内部 推荐 筛选 看看 ' +
    '查看 一下 现在 目前 可以 希望 必须 熟悉 精通 掌握 了解 具备 拥有 背景 方向 领域 岗位 职位 人才 候选 候选人 ' +
    '并且 同时 最好 优先 考虑 比较 适合 合适 匹配 寻找 物色 靠谱 优秀 能力 技能 工作经验 ' +
    '谁适合 适合做 谁合适 找人 找人选 推荐几个 有没有 是否 帮我 帮忙 看看 一个 一些 这个 那个').split(/\s+/)
);

const CITIES = ['北京', '上海', '深圳', '广州', '杭州', '成都', '武汉', '南京', '西安', '香港', '苏州', '厦门', '重庆', '天津'];

// 技能别名：只放高辨识度的词，避免“推荐 / 排序 / 管理”这类意图词造成误命中。
const SKILL_ALIASES = {
  SK_DAT_0305: ['大模型', '微调', 'sft', 'llm微调', '模型微调', '大模型训练', '指令微调'],
  SK_DAT_0306: ['rag', '检索增强', '知识库问答', '知识库'],
  SK_DAT_0307: ['向量检索', '向量库', '向量数据库', 'embedding', 'faiss', 'milvus'],
  SK_DAT_0308: ['推荐系统', '推荐算法', '召回排序', '排序模型'],
  SK_DAT_0309: ['ab实验', 'a/b', 'abtest', '实验设计', 'ab 实验'],
  SK_DAT_0304: ['机器学习', 'ml', '模型工程'],
  SK_DAT_0301: ['数仓', '数据仓库', '分层建模', '维度建模'],
  SK_DAT_0303: ['flink', '实时计算', '流计算'],
  SK_DAT_0302: ['spark', '离线计算'],
  SK_ENG_0001: ['python'],
  SK_ENG_0002: ['golang', 'go语言', 'go 开发'],
  SK_ENG_0003: ['java'],
  SK_ENG_0004: ['typescript', 'ts'],
  SK_ENG_0005: ['rust'],
  SK_ENG_0006: ['cpp'],
  SK_ENG_0007: ['sql'],
  SK_ENG_0008: ['bash', 'shell脚本'],
  SK_BAC_0101: ['微服务', '服务化', 'springcloud'],
  SK_BAC_0102: ['分布式事务'],
  SK_BAC_0103: ['kafka', '消息队列', 'mq'],
  SK_BAC_0104: ['redis', '缓存设计'],
  SK_BAC_0105: ['grpc'],
  SK_BAC_0106: ['istio', '服务网格'],
  SK_BAC_0107: ['事件驱动', 'eda'],
  SK_OPS_0401: ['kubernetes', 'k8s', '容器编排'],
  SK_OPS_0402: ['容器化', 'docker', '镜像治理'],
  SK_OPS_0403: ['terraform', 'iac', '基础设施即代码'],
  SK_OPS_0404: ['可观测性', '链路追踪', 'apm', '监控体系'],
  SK_OPS_0405: ['云成本', '成本优化', 'finops'],
  SK_OPS_0406: ['ci/cd', 'cicd', '流水线', '持续集成', '持续交付'],
  SK_QAS_0501: ['自动化测试', '测试开发', '接口测试', 'ui自动化'],
  SK_QAS_0502: ['性能测试', '压测', 'jmeter'],
  SK_QAS_0503: ['混沌工程', '故障演练'],
  SK_SEC_0601: ['渗透测试', '安全测试', '攻防', '漏洞挖掘'],
  SK_SEC_0602: ['数据安全', '安全合规', '隐私保护'],
  SK_SEC_0603: ['等保', '等级保护'],
  SK_PRD_0701: ['需求分析', '需求管理', 'prd'],
  SK_PRD_0702: ['原型设计', 'axure', 'figma'],
  SK_PRD_0703: ['用户研究', '用研', '用户调研'],
  SK_PRD_0704: ['交互设计', 'ux', 'ui设计'],
  SK_PRD_0705: ['数据分析', '取数'],
  SK_BIZ_0901: ['saas', '商业化', '订阅', '变现'],
  SK_BIZ_0902: ['客户成功', 'csm', '续约', '客户运营'],
  SK_BIZ_0903: ['内容审核', '审核运营'],
  SK_BIZ_0904: ['海外市场', '出海', '国际化', '海外拓展'],
  SK_BIZ_0905: ['财务分析', 'fp&a', '经营分析', '财务'],
  SK_BIZ_0906: ['招聘全流程', '招聘', 'recruit'],
  SK_SOFT_1001: ['结构化表达', '汇报表达'],
  SK_SOFT_1002: ['跨部门协作', '跨团队协同'],
  SK_SOFT_1003: ['团队辅导', '带教', '人才辅导'],
  SK_SOFT_1004: ['商务谈判', '谈判'],
  SK_LAN_1101: ['商务英语', 'english'],
  SK_LAN_1102: ['法语', 'french'],
  SK_PMO_0801: ['敏捷', 'scrum', 'agile'],
  SK_PMO_0802: ['项目风险管理', '风险管控'],
  SK_PMO_0803: ['交付实施', '实施方法'],
  SK_FED_0201: ['react'],
  SK_FED_0202: ['vue'],
  SK_FED_0203: ['小程序'],
  SK_FED_0204: ['前端工程化'],
  SK_FED_0205: ['web性能', '首屏优化'],
};

const SURNAMES =
  '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤';
const GIVEN_A =
  '伟芳娜秀英敏静丽强磊军洋勇艳杰娟涛明超霞平刚玉兰萍红文博宇轩浩然子涵欣怡雨桐思远晨曦若彤嘉怡俊杰天佑诗涵一诺梓萱浩宇可欣佳琪雅静慧敏晓东晓峰建华凯文志远思琪雨泽梦瑶欣妍家豪睿泽';
const GIVEN_B = '华强军平辉鹏飞鑫波斌宇浩凯健俊帆辰阳诚昊然哲铭睿泽宁康乐安';

let STATE = null;
let LOADING = null;

// ---------------------------------------------------------------- 工具函数

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // 再混一轮，避免相近 id 落在相邻桶
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function round1(n) {
  return Math.round(n * 1000) / 10;
}

/** 生成确定性演示姓名：同一 id 永远得到同一姓名；246 位画像人物用真实画像姓名。 */
function makeName(seed, used) {
  const h = hash32(seed);
  let name = SURNAMES[h % SURNAMES.length] + GIVEN_A[(h >>> 7) % GIVEN_A.length];
  if (h % 3 !== 0) name += GIVEN_B[(h >>> 15) % GIVEN_B.length];
  if (used && used.has(name)) {
    name = SURNAMES[(h + 11) % SURNAMES.length] + GIVEN_A[(h + 3) % GIVEN_A.length] + GIVEN_B[(h + 5) % GIVEN_B.length];
    if (used.has(name)) name += String(used.size % 9 + 1);
  }
  if (used) used.add(name);
  return name;
}

/** 中文 bigram + 英文/数字词；整段短中文也保留，兼顾技能全名。 */
export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const out = [];
  for (const m of s.matchAll(/[\u3400-\u9fff]+/g)) {
    const run = m[0];
    if (run.length === 1) out.push(run);
    else {
      if (run.length <= 6) out.push(run);
      for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2));
    }
  }
  for (const m of s.matchAll(/[a-z0-9][a-z0-9+#.]*/g)) {
    const w = m[0].replace(/\.$/, '');
    if (w.length >= 2) out.push(w);
  }
  return out.filter((t) => t && !STOP.has(t) && !/^\d+$/.test(t));
}

function uniq(arr) {
  return [...new Set(arr)];
}

function tierWeight(meta) {
  // 稀缺技能权重更高；覆盖人数越少越“贵”
  const rarity = clamp(1 - num(meta.people) / 3000, 0.15, 1);
  return 1 + (meta.scarce ? 0.45 : 0) + (meta.core ? 0.2 : 0) + rarity * 0.55;
}

function familyFromText(text) {
  for (const [key, re] of FAMILY_RULES) if (re.test(text)) return key;
  return '';
}

/** 先看岗位名，再看组织路径：避免“销售部里的运营经理”被误判成销售。 */
function familyOfPerson(role, path) {
  return familyFromText(role || '') || familyFromText(path || '') || '其他';
}

/** 只把明确的“角色词”识别为岗位族；技能词（推荐系统/机器学习）不硬过滤。 */
function detectFamily(q) {
  const s = String(q || '');
  const roleish = /(工程师|经理|负责人|专员|专家|总监|主管|助理|代表|顾问|架构师|设计师|分析师|研究员|HRBP|HR|销售|运营|客服|审核|产品|研发|开发|测试|算法|前端|后端|数据|财务|招聘|交付|市场|品牌)/i;
  if (!roleish.test(s)) return null;
  for (const [key, re] of FAMILY_RULES) {
    if (!re.test(s)) continue;
    // “数据平台/数据平台部”是部门，不是岗位族；交给部门解析。
    if (key === '数据' && /数据平台|数据中心|数据部/.test(s)) continue;
    return { key, label: FAMILY_LABEL[key] || key };
  }
  return null;
}

function gradeRank(g) {
  const m = String(g || '').match(/^([PM])(\d+)$/);
  if (!m) return 0;
  const n = Number(m[2]);
  return m[1] === 'P' ? n : 9 + n;
}

/** “负责人/总监/主管/组长”是资历线索，不是岗位族；返回目标职级 rank。 */
function detectSeniority(q) {
  const s = String(q || '');
  if (/负责人|总监/.test(s)) return { target: 7, label: '负责人' };
  if (/主管|组长/.test(s)) return { target: 6, label: '主管/组长' };
  return null;
}

function levelWindow(q, start, end) {
  const ctx = q.slice(Math.max(0, start - 10), Math.min(q.length, end + 10));
  if (/首席|专家|精通|高阶|资深/.test(ctx)) return 4;
  if (/熟悉|掌握|熟练|会用|做过|主导/.test(ctx)) return 3;
  if (/了解|接触过|初步/.test(ctx)) return 2;
  return 3;
}

function findAlias(q, alias) {
  const a = String(alias).toLowerCase();
  if (/^[a-z0-9+#./ -]+$/.test(a)) {
    const re = new RegExp(`(^|[^a-z0-9+#])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9+#])`, 'i');
    const m = re.exec(q);
    return m ? m.index + m[1].length : -1;
  }
  return q.toLowerCase().indexOf(a);
}

// ---------------------------------------------------------------- 索引构建

async function build() {
  const [raw, profilesRaw, insightRaw, graphRaw] = await Promise.all([
    readJson('talent-data.json'),
    readJson('talent-profiles.json').catch(() => ({ people: {} })),
    readJson('insight-data.json').catch(() => ({ people: [] })),
    readJson('organization-graph.json').catch(() => ({ events: [] })),
  ]);

  const profiles = profilesRaw.people || {};
  const insight = new Map((insightRaw.people || []).map((p) => [p.emp_id, p]));
  const eventsByPerson = new Map();
  for (const e of graphRaw.events || []) {
    const pid = e.person?.id || e.personId || '';
    if (!pid) continue;
    let arr = eventsByPerson.get(pid);
    if (!arr) eventsByPerson.set(pid, (arr = []));
    arr.push(e);
  }
  const deptById = new Map((raw.departments || []).map((d) => [d.id, d]));
  const skillMeta = new Map((raw.skills || []).map((s) => [s.code, s]));
  const jobById = new Map((raw.jobProfiles || []).map((j) => [j.id, j]));
  const usedNames = new Set(Object.values(profiles).map((x) => x?.name).filter(Boolean));
  const people = [];
  const postings = new Map();
  const postingsF = new Map();
  const df = new Map();
  const dfF = new Map();
  const fieldTotals = Object.fromEntries(FIELD_KEYS.map((f) => [f, 0]));

  const skillAliases = new Map();
  for (const s of raw.skills || []) {
    const aliases = uniq([s.name, ...(SKILL_ALIASES[s.code] || [])]).filter((x) => String(x).trim().length >= 2);
    skillAliases.set(s.code, aliases);
  }

  for (const [i, p] of (raw.people || []).entries()) {
    const prof = profiles[p.id] || null;
    const ins = insight.get(p.id) || null;
    const name = prof?.name || makeName(p.id, usedNames);
    const role = p.position || prof?.role || '';
    const deptPathIds = p.departmentPathIds || [p.departmentId];
    const topLine = deptPathIds.length > 1 ? (deptById.get(deptPathIds[1])?.name || '') : '';
    const city = prof?.city || ins?.city || '北京';
    const degree = prof?.degree || ins?.degree || '本科';

    const skills = (p.skills || []).map((s) => {
      const meta = skillMeta.get(s.code) || {};
      const level = num(s.certifiedLevel) || num(s.managerLevel) || num(s.selfLevel) || 0;
      return {
        code: s.code,
        name: s.name || meta.name,
        category: s.category || meta.category,
        level,
        self: num(s.selfLevel),
        manager: num(s.managerLevel),
        certified: num(s.certifiedLevel),
        scarce: !!meta.scarce,
        core: !!meta.core,
        weight: tierWeight(meta),
      };
    });
    const skillMap = new Map(skills.map((s) => [s.code, s]));
    const evs = eventsByPerson.get(p.id) || [];
    const lastEvent = evs.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0] || null;
    const lastMoveMonths = lastEvent?.date ? ageMonths(lastEvent.date) : null;
    const tags = uniq(
      [
        prof?.talentTag,
        prof?.box,
        ins?.ninebox,
        prof?.perf || ins?.perf,
        prof?.keyPos || ins?.keyPos ? '关键岗' : '',
        prof?.hipo && prof.hipo !== '无' ? '高潜' : '',
        lastMoveMonths != null && lastMoveMonths <= 12 ? '近期异动' : '',
      ].filter(Boolean)
    );

    const job = jobById.get(p.positionId) || null;
    const jobSkillNames = String(job?.jd?.skills || '').split('|').map((x) => x.trim()).filter(Boolean);
    const jobText = job ? [
      job.name,
      job.duty,
      job.jd?.purpose,
      ...(job.jd?.duties || []).map((x) => x.duty),
      ...(job.jd?.requirements || []).map((x) => x.content),
      job.jd?.skills,
    ].filter(Boolean).join(' ') : '';

    // 字段化文档：name / role / skills / dept / job / tags。
    // 向量和 BM25F 使用同一份字段，但 BM25F 按字段单独做长度归一化。
    const fieldTexts = {
      name,
      role: `${role} ${role}`,
      skills: skills.map((s) => s.name).join(' '),
      dept: `${p.departmentPath || p.department || ''} ${p.department || ''} ${topLine}`,
      job: jobText,
      tags: tags.join(' '),
    };
    const fields = {};
    const flen = {};
    const tf = new Map();
    let docTokens = 0;
    for (const field of FIELD_KEYS) {
      const text = fieldTexts[field] || '';
      const ft = tokenize(text);
      flen[field] = ft.length;
      docTokens += ft.length;
      fieldTotals[field] += ft.length;
      const ftm = new Map();
      for (const t of ft) ftm.set(t, (ftm.get(t) || 0) + 1);
      fields[field] = ftm;
      for (const [t, count] of ftm) {
        tf.set(t, (tf.get(t) || 0) + count * FIELD_W[field]);
        const key = `${field}\u0000${t}`;
        let farr = postingsF.get(key);
        if (!farr) postingsF.set(key, (farr = []));
        farr.push([i, count]);
        dfF.set(key, (dfF.get(key) || 0) + 1);
      }
    }

    const person = {
      i,
      id: p.id,
      empNo: p.employeeNo,
      name,
      role,
      family: familyOfPerson(role, p.departmentPath || p.department),
      deptId: p.departmentId,
      dept: p.department,
      deptPath: p.departmentPath,
      deptPathIds,
      topLine,
      grade: p.grade,
      city,
      degree,
      status: p.status,
      hireDate: p.hireDate,
      months: num(prof?.months) || ageMonths(p.hireDate),
      age: num(prof?.age) || num(ins?.age),
      female: prof?.female ?? ins?.female ?? null,
      profile: !!prof,
      perf: prof?.perf || ins?.perf || '',
      perfScore: num(prof?.perfScore) || num(ins?.perfScore),
      ninebox: prof?.box || ins?.ninebox || '',
      potential: num(prof?.potential) || num(ins?.potential),
      risk: prof?.risk || ins?.risk || '',
      keyPos: !!(prof?.keyPos ?? ins?.keyPos),
      salary: num(prof?.salary) || num(ins?.salary),
      talentTag: prof?.talentTag || '',
      job: job ? { id: job.id, name: job.name, family: familyOfPerson(job.name, job.departmentPath), skills: jobSkillNames } : null,
      jobSkillNames,
      tags,
      moves: evs.length,
      lastMove: lastEvent ? { date: lastEvent.date, label: lastEvent.label, type: lastEvent.type } : null,
      lastMoveMonths,
      skills,
      skillMap,
      fields,
      flen,
      tf,
      len: docTokens,
      vec: null,
      nameToks: uniq(tokenize(name)),
    };
    people.push(person);
    for (const t of tf.keys()) {
      df.set(t, (df.get(t) || 0) + 1);
      let arr = postings.get(t);
      if (!arr) postings.set(t, (arr = []));
      arr.push([i, tf.get(t)]);
    }
  }

  const N = people.length || 1;
  const avgLenF = Object.fromEntries(FIELD_KEYS.map((f) => [f, fieldTotals[f] / N || 1]));

  // IDF 加权哈希向量：文档侧按字段权重累加，查询侧按 IDF 加权，两侧同一空间。
  for (const p of people) {
    const v = new Float32Array(DIM);
    for (const [t, tfv] of p.tf) {
      const idf = Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
      const w = (1 + Math.log(Math.max(0.05, tfv))) * idf;
      const h = fnv1a(t);
      const idx = h % DIM;
      v[idx] += (h >>> 16) & 1 ? w : -w;
    }
    let norm = 0;
    for (let k = 0; k < DIM; k++) norm += v[k] * v[k];
    norm = Math.sqrt(norm) || 1;
    for (let k = 0; k < DIM; k++) v[k] /= norm;
    p.vec = v;
  }

  // 技能共现图：技能 A 出现时，技能 B 也出现的 Jaccard。用于查询扩展与图谱解释。
  const holders = new Map();
  for (const p of people) {
    const codes = uniq(p.skills.filter((s) => s.level > 0).map((s) => s.code));
    for (const c of codes) holders.set(c, (holders.get(c) || 0) + 1);
  }
  const cooc = new Map();
  for (const p of people) {
    const codes = uniq(p.skills.filter((s) => s.level > 0).map((s) => s.code));
    for (let a = 0; a < codes.length; a++) {
      for (let b = a + 1; b < codes.length; b++) {
        let m = cooc.get(codes[a]);
        if (!m) cooc.set(codes[a], (m = new Map()));
        m.set(codes[b], (m.get(codes[b]) || 0) + 1);
        m = cooc.get(codes[b]);
        if (!m) cooc.set(codes[b], (m = new Map()));
        m.set(codes[a], (m.get(codes[a]) || 0) + 1);
      }
    }
  }
  const skillRelated = new Map();
  for (const [code, m] of cooc) {
    const a = holders.get(code) || 1;
    const arr = [...m.entries()].map(([other, co]) => ({
      code: other,
      name: skillMeta.get(other)?.name || other,
      co,
      jaccard: co / Math.max(1, a + (holders.get(other) || 1) - co),
    })).filter((x) => x.jaccard >= 0.02).sort((x, y) => y.jaccard - x.jaccard).slice(0, 8);
    skillRelated.set(code, arr);
  }

  const jobSkills = [...jobById.values()].reduce((n, j) => n + String(j.jd?.skills || '').split('|').filter(Boolean).length, 0);
  const orgEdges = (raw.departments || []).filter((d) => d.parentId).length;
  const skillEdges = people.reduce((n, p) => n + p.skills.filter((s) => s.level > 0).length, 0);
  const eventNodes = (graphRaw.events || []).length;
  const graphNodes = N + (raw.departments || []).length + jobById.size + (raw.skills || []).length + eventNodes;
  const graphEdges = skillEdges + N /* 人-岗位 */ + N /* 人-组织 */ + orgEdges + jobSkills + eventNodes * 2;
  const layers = [
    { id: 'L0', name: '原始层', count: 4, detail: 'talent-data / profiles / insight / organization-graph' },
    { id: 'L1', name: '实体层', count: graphNodes, detail: `${N} 人 · ${(raw.departments || []).length} 组织 · ${jobById.size} 岗位 · ${(raw.skills || []).length} 技能 · ${eventNodes} 异动` },
    { id: 'L2', name: '特征层', count: 16, detail: '技能等级 / 司龄 / 绩效 / 九宫格 / 风险 / 组织路径 / 岗位 JD / 城市学历' },
    { id: 'L3', name: '索引层', count: DIM + FIELD_KEYS.length, detail: `BM25F ${FIELD_KEYS.length} 字段 · ${DIM} 维向量 · 技能共现图 · 组织邻接` },
    { id: 'L4', name: '服务层', count: 4, detail: '查询解析 → 字段召回 → 图谱扩展 → 融合与多样性' },
  ];

  const featured = (profilesRaw.featured || []).filter((id) => people.some((p) => p.id === id));

  return {
    company: raw.meta?.company || '某互联网科技',
    asOf: raw.meta?.asOf || '',
    people,
    byId: new Map(people.map((p) => [p.id, p])),
    postings,
    postingsF,
    df,
    dfF,
    N,
    avgLenF,
    fields: FIELD_KEYS,
    jobById,
    skillRelated,
    skillMeta,
    skillAliases,
    deptById,
    featured,
    profilesPool: Object.keys(profiles).length,
    departments: raw.departments || [],
    layers,
    graph: { nodes: graphNodes, edges: graphEdges, personSkill: skillEdges, personJob: N, personOrg: N, orgEdges, jobSkills, events: eventNodes },
    stats: {
      indexed: N,
      skills: (raw.skills || []).length,
      jobs: jobById.size,
      graphNodes,
      graphEdges,
      events: eventNodes,
      fields: FIELD_KEYS.length,
      skillPeople: (raw.skills || []).reduce((a, s) => a + (s.people || 0), 0),
      depts: (raw.departments || []).length,
      profiles: Object.keys(profiles).length,
      withSkills: (raw.summary?.withSkills) || people.filter((p) => p.skills.length).length,
      missingSkills: (raw.summary?.withoutSkills) || people.filter((p) => !p.skills.length).length,
      featured: featured.length,
      builtAt: Date.now(),
    },
  };
}

function ageMonths(hireDate) {
  if (!hireDate) return 0;
  const d = new Date(hireDate);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.max(0, Math.round((Date.now() - d.getTime()) / (30.44 * 864e5)));
}

function readJson(name) {
  return readFile(join(DATA_DIR, name), 'utf8').then((s) => JSON.parse(s));
}

export function loadTalentIndex() {
  if (STATE) return Promise.resolve(STATE);
  if (!LOADING) {
    LOADING = build()
      .then((s) => (STATE = s))
      .catch((e) => {
        LOADING = null;
        throw e;
      });
  }
  return LOADING;
}

// ---------------------------------------------------------------- 查询解析

export function parseQuery(q, state) {
  const original = String(q || '').trim().slice(0, 300);
  const s = original.toLowerCase();
  const parsed = {
    q: original,
    skills: [],
    grades: [],
    cities: [],
    depts: [],
    keywords: [],
    intent: { recruit: false, similar: false },
  };

  // 技能：全名优先，再别名；同义词合并，等级取上下文
  const found = [];
  for (const [code, aliases] of state.skillAliases) {
    let best = null;
    for (const alias of aliases) {
      const idx = findAlias(original, alias);
      if (idx >= 0 && (!best || alias.length > best.alias.length)) best = { idx, alias };
    }
    if (best) {
      const meta = state.skillMeta.get(code) || {};
      found.push({
        code,
        name: meta.name || best.alias,
        category: meta.category || '',
        required: levelWindow(original, best.idx, best.idx + best.alias.length),
        scarce: !!meta.scarce,
        core: !!meta.core,
        alias: best.alias,
      });
    }
  }
  // 去掉被更长别名包含的误命中（如“大模型”命中“大模型微调”）
  parsed.skills = found.filter((a) => !found.some((b) => b !== a && b.alias.length > a.alias.length && b.alias.includes(a.alias)));

  // 职级：P6-P8 / P7 以上 / 单独 P7
  const rankOf = (g) => (/^M/.test(g) ? 10 + Number(g.slice(1)) : Number(g.slice(1)));
  const gradeMatches = [...original.matchAll(/\b([PM])([1-9])\b/gi)].map((m) => (m[1].toUpperCase() + m[2]).toUpperCase());
  if (gradeMatches.length) {
    const uniqGrades = uniq(gradeMatches);
    const range = original.match(/([PM][1-9])\s*[-~到至]\s*([PM][1-9])/i);
    if (range) {
      const a = range[1].toUpperCase();
      const b = range[2].toUpperCase();
      for (let r = Math.min(rankOf(a), rankOf(b)); r <= Math.max(rankOf(a), rankOf(b)); r++) {
        parsed.grades.push(r >= 11 ? 'M' + (r - 10) : 'P' + r);
      }
    } else if (/以上|及以上|起|\+/.test(original)) {
      const top = Math.max(...uniqGrades.map(rankOf));
      const series = gradeMatches[0][0].toUpperCase();
      for (let r = top; r <= (series === 'P' ? 9 : 14); r++) parsed.grades.push(r >= 11 ? 'M' + (r - 10) : 'P' + r);
    } else if (/以下|及以下/.test(original)) {
      const low = Math.min(...uniqGrades.map(rankOf));
      for (let r = low; r >= 1; r--) parsed.grades.push(r >= 11 ? 'M' + (r - 10) : 'P' + r);
    } else {
      parsed.grades.push(...uniqGrades);
    }
  }

  // 城市
  parsed.cities = CITIES.filter((c) => s.includes(c));

  // 部门：全名命中，或去掉“中心/部/组”等后缀的别名命中（至少 3 字，避免“产品”误过滤）
  const deptHits = [];
  for (const d of state.departments) {
    if (!d.name || d.id === state.departments[0]?.id) continue;
    const aliases = uniq([d.name, d.name.replace(/(中心|事业部|事业群|部|组|办公室|委员会|科)$/u, '')]).filter((x) => x.length >= 3);
    for (const a of aliases) {
      if (s.includes(a.toLowerCase())) {
        deptHits.push({ id: d.id, name: d.name, alias: a, len: a.length });
        break;
      }
    }
  }
  deptHits.sort((a, b) => b.len - a.len);
  const seenDept = new Set();
  const skillAliasText = parsed.skills.map((x) => x.alias.toLowerCase());
  for (const h of deptHits) {
    if (seenDept.has(h.id)) continue;
    // 部门别名恰好是某个技能名的一部分时（如“商业化” ⊂ “SaaS 商业化”），不把部门当硬过滤
    if (skillAliasText.some((x) => x.includes(h.alias.toLowerCase()))) continue;
    // 有更长的部门名命中时，短的父部门不再单独作为过滤条件
    if (deptHits.some((o) => o !== h && o.id !== h.id && o.len > h.len && state.deptById.get(o.id)?.parentId === h.id)) continue;
    seenDept.add(h.id);
    parsed.depts.push({ id: h.id, name: h.name });
  }

  // 司龄 / 工作年限：支持 3 年以上、5 年以下、3-5 年
  const yearRange = original.match(/(\d{1,2})\s*[-~到至]\s*(\d{1,2})\s*年/);
  if (yearRange) {
    parsed.minMonths = Number(yearRange[1]) * 12;
    parsed.maxMonths = Number(yearRange[2]) * 12 + 11;
  } else {
    const ym = original.match(/(\d{1,2})\s*年\s*(以上|及以上|以下|以内|起|\+)?/);
    if (ym && ym[2]) {
      const months = Number(ym[1]) * 12;
      if (/以下|以内/.test(ym[2])) parsed.maxMonths = months + 11;
      else parsed.minMonths = months;
    }
  }

  // 绩效：绩效 S/A/B/C、高绩效
  if (/高绩效/.test(original)) parsed.perfMin = 3;
  const pm = original.match(/绩效\s*([SABC])/i);
  if (pm) parsed.perfMin = PERF_RANK[pm[1].toUpperCase()] || null;

  // 学历：本科 / 本科以上 / 硕士
  const dm = original.match(/(大专|本科|硕士|博士)(以上|及以上)?/);
  if (dm) parsed.degreeMin = DEGREE_RANK[dm[1]] || null;

  // 风险 / 关键岗 / 高潜
  const rm = original.match(/(?:风险|稳定性)\s*(低|中|高)/) || original.match(/(低|中|高)风险/);
  if (rm) parsed.risk = rm[1];
  if (/关键岗|关键岗位|核心岗位/.test(original)) parsed.keyPos = true;
  if (/高潜/.test(original)) parsed.potentialMin = 4;

  // 岗位族：只在有明确角色词、且没有部门硬过滤时生效
  parsed.family = detectFamily(original);
  parsed.familyStrict = !!parsed.family && !parsed.depts.length;
  parsed.seniority = detectSeniority(original);

  // 关键词：去掉过滤条件、结构化条件与停用词后剩下的检索词
  let rest = original;
  for (const x of parsed.skills) rest = rest.replace(new RegExp(x.alias, 'ig'), ' ');
  for (const g of uniq(gradeMatches)) rest = rest.replace(new RegExp(g, 'ig'), ' ');
  for (const c of parsed.cities) rest = rest.replace(new RegExp(c, 'g'), ' ');
  for (const d of parsed.depts) rest = rest.replace(new RegExp(d.name, 'g'), ' ');
  rest = rest.replace(/(?:司龄|经验|工作年限|年限)?\s*\d{1,2}\s*(?:[-~到至]\s*\d{1,2}\s*)?年\s*(?:以上|及以上|以下|以内|起|\+)?/g, ' ');
  rest = rest.replace(/绩效\s*[SABC](?:\s*以上)?/ig, ' ').replace(/高绩效/g, ' ');
  rest = rest.replace(/(大专|本科|硕士|博士)(以上|及以上)?/g, ' ');
  rest = rest.replace(/(?:风险|稳定性)\s*(低|中|高)/g, ' ').replace(/(低|中|高)风险/g, ' ');
  rest = rest.replace(/关键岗|关键岗位|核心岗位|高潜/g, ' ');
  parsed.keywords = uniq(tokenize(rest)).filter((t) => t.length >= 2).slice(0, 12);

  parsed.intent.recruit = /找人|推荐|候选人|人才|搜|招聘|补位|接替|接棒|轮岗|内部调配|谁合适|谁适合/.test(original);
  parsed.intent.similar = /相似|类似|相近|像他|像她|对标/.test(original);
  return parsed;
}

// ---------------------------------------------------------------- 检索主体

function bm25f(state, queryTokens) {
  const scores = new Float32Array(state.N);
  const jobScores = new Float32Array(state.N);
  for (const t of uniq(queryTokens)) {
    for (const field of FIELD_KEYS) {
      const list = state.postingsF.get(`${field}\u0000${t}`);
      if (!list) continue;
      const n = state.dfF.get(`${field}\u0000${t}`) || 1;
      const idf = Math.log(1 + (state.N - n + 0.5) / (n + 0.5));
      const avg = state.avgLenF[field] || 1;
      for (const [i, tf] of list) {
        const p = state.people[i];
        const denom = tf + K1 * (1 - B + (B * (p.flen[field] || 0)) / avg);
        const w = FIELD_W[field] * idf * ((tf * (K1 + 1)) / denom);
        scores[i] += w;
        if (field === 'job') jobScores[i] += w;
      }
    }
  }
  return { scores, jobScores };
}

function queryVector(state, tokens) {
  const v = new Float32Array(DIM);
  const tf = new Map();
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
  for (const [t, n] of tf) {
    const dfv = state.df.get(t) || 0.5;
    const idf = Math.log(1 + (state.N - dfv + 0.5) / (dfv + 0.5));
    const w = (1 + Math.log(n)) * idf;
    const h = fnv1a(t);
    v[h % DIM] += (h >>> 16) & 1 ? w : -w;
  }
  let norm = 0;
  for (let k = 0; k < DIM; k++) norm += v[k] * v[k];
  norm = Math.sqrt(norm) || 1;
  for (let k = 0; k < DIM; k++) v[k] /= norm;
  return v;
}

function cosine(a, b) {
  let d = 0;
  for (let i = 0; i < DIM; i++) d += a[i] * b[i];
  return clamp(d, -1, 1);
}

function orgRelation(a, b) {
  if (!a.deptId || !b.deptId) return { score: 0.1, relation: '同公司' };
  if (a.deptId === b.deptId) return { score: 1, relation: '同部门' };
  const as = new Set(a.deptPathIds);
  const bs = b.deptPathIds;
  if (bs.some((id) => as.has(id))) return { score: 0.82, relation: '上下级部门' };
  if (as.has(bs[0]) || bs[0] === a.deptId) return { score: 0.82, relation: '上下级部门' };
  if (a.topLine && a.topLine === b.topLine) return { score: 0.58, relation: '同事业群' };
  return { score: 0.12, relation: '跨事业群' };
}

function skillJaccard(a, b) {
  if (!a.skills.length || !b.skills.length) return 0;
  const as = new Set(a.skills.filter((s) => s.level > 0).map((s) => s.code));
  const bs = new Set(b.skills.filter((s) => s.level > 0).map((s) => s.code));
  if (!as.size || !bs.size) return 0;
  let inter = 0;
  for (const c of as) if (bs.has(c)) inter++;
  return inter / (as.size + bs.size - inter);
}

function roleSimilarity(a, b) {
  const at = new Set(tokenize(a.role));
  const bt = new Set(tokenize(b.role));
  if (!at.size || !bt.size) return 0;
  let inter = 0;
  for (const t of at) if (bt.has(t)) inter++;
  return inter / Math.min(at.size, bt.size);
}

function passesFilters(p, parsed, filters, state) {
  if (filters.status && p.status !== filters.status) return false;
  if (filters.city && p.city !== filters.city) return false;
  if (Array.isArray(filters.cities) && filters.cities.length && !filters.cities.includes(p.city)) return false;
  if (filters.grade && filters.grade !== 'all' && p.grade !== filters.grade) return false;
  if (Array.isArray(filters.grades) && filters.grades.length && !filters.grades.includes(p.grade)) return false;
  if (filters.dept && filters.dept !== 'all') {
    const d = state.deptById.get(filters.dept);
    const name = d?.name || filters.dept;
    if (!p.deptPath.includes(name)) return false;
  }
  if (parsed.cities.length && !parsed.cities.includes(p.city)) return false;
  if (parsed.grades.length && !parsed.grades.includes(p.grade)) return false;
  if (parsed.depts.length) {
    const inDept = parsed.depts.some((d) => p.deptPathIds.includes(d.id));
    if (!inDept) return false;
  }
  if (filters.minLevel) {
    const ok = parsed.skills.some((sk) => (p.skillMap.get(sk.code)?.level || 0) >= filters.minLevel);
    if (!ok) return false;
  }
  // 结构化条件：司龄 / 绩效 / 学历 / 风险 / 关键岗 / 高潜 / 岗位族
  if (parsed.minMonths && p.months < parsed.minMonths) return false;
  if (parsed.maxMonths && p.months > parsed.maxMonths) return false;
  if (parsed.perfMin && (PERF_RANK[p.perf] || 0) < parsed.perfMin) return false;
  if (parsed.degreeMin && (DEGREE_RANK[p.degree] || 0) < parsed.degreeMin) return false;
  if (parsed.risk && p.risk !== parsed.risk) return false;
  if (parsed.keyPos && !p.keyPos) return false;
  if (parsed.potentialMin && p.potential < parsed.potentialMin) return false;
  if (parsed.familyStrict && parsed.family) {
    const allowed = FAMILY_GROUP[parsed.family.key] || [parsed.family.key];
    if (!allowed.includes(p.family)) return false;
  }
  if (filters.perf && filters.perf.length && !filters.perf.includes(p.perf)) return false;
  if (filters.degreeMin && (DEGREE_RANK[p.degree] || 0) < filters.degreeMin) return false;
  if (filters.family && p.family !== filters.family) return false;
  return true;
}

function skillScoreFor(p, parsed) {
  if (!parsed.skills.length) return { value: null, matched: [] };
  let total = 0;
  let hit = 0;
  const matched = [];
  for (const sk of parsed.skills) {
    const own = p.skillMap.get(sk.code);
    const level = own?.level || 0;
    const weight = own?.weight || tierWeight({ people: 60, scarce: sk.scarce, core: sk.core });
    total += weight;
    if (level > 0) {
      hit += weight * clamp(level / Math.max(2, sk.required), 0, 1);
      matched.push({ code: sk.code, name: sk.name, level, required: sk.required, scarce: sk.scarce });
    }
  }
  return { value: total ? clamp(hit / total, 0, 1) : 0, matched };
}

function graphScoreFor(p, seeds, state) {
  let best = { value: 0, bestName: '', relation: '', shared: 0 };
  for (const s of seeds) {
    if (s.p === p) continue;
    const j = skillJaccard(p, s.p);
    const org = orgRelation(p, s.p);
    const role = roleSimilarity(p, s.p);
    const v = clamp(j * 0.55 + org.score * 0.35 + role * 0.1, 0, 1);
    if (v > best.value) {
      let shared = 0;
      const bs = new Set(s.p.skills.map((x) => x.code));
      for (const c of p.skills) if (bs.has(c.code)) shared++;
      best = {
        value: v,
        bestName: s.p.name,
        relation: org.relation,
        shared,
        seedScore: s.textScore,
      };
    }
  }
  // 只和“高相关种子”比较，弱种子的图缘分不抬高陌生人
  return best;
}

function reasonsFor(p, parsed, matched, graph, jobScore) {
  const rs = [];
  if (matched.length) {
    const top = matched
      .slice()
      .sort((a, b) => b.level / b.required - a.level / a.required)
      .slice(0, 3)
      .map((m) => `${m.name} L${m.level}`)
      .join('、');
    rs.push(`命中 ${matched.length}/${parsed.skills.length} 项条件技能：${top}`);
  }
  if (graph && graph.value > 0.28 && graph.bestName) {
    if (graph.shared >= 2) rs.push(`图谱邻接：与「${graph.bestName}」共享 ${graph.shared} 项技能，${graph.relation}`);
    else rs.push(`图谱邻接：与「${graph.bestName}」${graph.relation}，能力结构相近`);
  }
  if (p.perf === 'S' || (p.perfScore && p.perfScore >= 90)) rs.push(`绩效 ${p.perf || p.perfScore}${p.ninebox ? ' · ' + p.ninebox : ''}`);
  else if (p.ninebox && /核心|明星|骨干/.test(p.ninebox)) rs.push(`九宫格：${p.ninebox}`);
  if (jobScore > 0.22 && p.job) rs.push(`岗位 JD 相关：${p.job.name}${p.job.family ? ' · ' + p.job.family : ''}`);
  if (p.lastMoveMonths != null && p.lastMoveMonths <= 12) rs.push(`近 12 个月有异动：${p.lastMove?.label || '内部调动'}`);
  if (p.keyPos) rs.push('关键岗位，调动需走继任方案');
  if (!p.skills.length) rs.push('技能快照缺失，建议先补充能力证据');
  if (!rs.length) rs.push(`岗位与履历文本相关：${p.role}${p.dept ? ' · ' + p.dept : ''}`);
  return rs.slice(0, 3);
}

function tagsFor(p, matched) {
  const t = [];
  if (p.profile) t.push('画像完整');
  if (p.keyPos) t.push('关键岗');
  if (p.talentTag && /高潜|核心|骨干/.test(p.talentTag)) t.push(p.talentTag);
  else if (p.ninebox && /核心|明星|骨干/.test(p.ninebox)) t.push(p.ninebox);
  if (matched.some((m) => m.scarce)) t.push('稀缺技能');
  if (!p.skills.length) t.push('技能快照缺失');
  return uniq(t).slice(0, 4);
}

function toResult(p, score, breakdown, matched, graph) {
  return {
    id: p.id,
    empNo: p.empNo,
    name: p.name,
    role: p.role,
    dept: p.dept,
    deptPath: p.deptPath,
    grade: p.grade,
    city: p.city,
    score: round1(score),
    breakdown: {
      vector: round1(breakdown.vector),
      keyword: round1(breakdown.keyword),
      skill: breakdown.skill == null ? null : round1(breakdown.skill),
      graph: round1(breakdown.graph),
      job: breakdown.job == null ? null : round1(breakdown.job),
      coverage: breakdown.coverage == null ? null : round1(breakdown.coverage),
      seniorityFit: breakdown.seniorityFit == null ? null : round1(breakdown.seniorityFit),
    },
    matchedSkills: matched.map((m) => ({ name: m.name, level: m.level, required: m.required, scarce: !!m.scarce })),
    reasons: (() => {
      const rs = reasonsFor(p, breakdown.parsed || { skills: [] }, matched, graph, breakdown.job || 0);
      if (breakdown.coverage != null && breakdown.coverage < 1 && matched.length) {
        const req = (breakdown.parsed?.skills || []).length || 0;
        rs.unshift(`仅覆盖 ${uniq(matched.map((m) => m.code)).length}/${req} 项条件技能`);
      }
      return rs.slice(0, 3);
    })(),
    tags: tagsFor(p, matched),
    profile: p.profile,
    meta: {
      perf: p.perf,
      perfScore: p.perfScore,
      ninebox: p.ninebox,
      potential: p.potential,
      risk: p.risk,
      keyPos: p.keyPos,
      months: p.months,
      age: p.age,
      degree: p.degree,
      city: p.city,
      status: p.status,
      family: p.family,
      job: p.job?.name || '',
      coverage: breakdown.coverage == null ? null : round1(breakdown.coverage),
      seniorityFit: breakdown.seniorityFit == null ? null : round1(breakdown.seniorityFit),
    },
  };
}

function diversify(list, limit) {
  const perDept = new Map();
  const out = [];
  const rest = [];
  for (const item of list) {
    const key = item.deptId || item.dept;
    const n = perDept.get(key) || 0;
    if (n < 3) {
      perDept.set(key, n + 1);
      out.push(item);
      if (out.length >= limit) break;
    } else rest.push(item);
  }
  if (out.length < limit) {
    for (const item of rest) {
      out.push(item);
      if (out.length >= limit) break;
    }
  }
  // 先按部门限额挑人，但最终仍按综合分排序，避免低分候选人插在高分前面。
  return out.sort((a, b) => b.score - a.score);
}

function personResult(state, seed, t0) {
  const matched = seed.skills.slice().sort((a, b) => b.level - a.level).slice(0, 10)
    .map((s) => ({ ...s, required: s.level }));
  const r = toResult(seed, 100, { vector: null, keyword: null, skill: null, graph: null, job: null }, matched, { value: 0, relation: '本人', bestName: seed.name, shared: 0 });
  r.score = null;
  r.person = true;
  r.breakdown = { vector: null, keyword: null, skill: null, graph: null, job: null, coverage: null, seniorityFit: null };
  const reasons = ['当前查看：本人档案'];
  if (seed.keyPos) reasons.push('关键岗位，调动需走继任方案');
  if (seed.perf) reasons.push(`绩效 ${seed.perf}${seed.ninebox ? ' · ' + seed.ninebox : ''}`);
  r.reasons = reasons.slice(0, 3);
  r.tags = uniq([...r.tags.filter((t) => t !== '技能快照缺失'), '本人']).slice(0, 4);
  const tookMs = Math.round(performance.now() - t0);
  return {
    mode: 'person',
    query: seed.name,
    seed: r,
    parsed: { skills: [], grades: [], cities: [], depts: [], keywords: [] },
    results: [r],
    facets: facetCounts([r]),
    stats: { indexed: state.N, candidates: 1, tookMs, graph: state.graph, layers: state.layers, recall: { vector: 0, keyword: 0, graph: 0, job: 0, structured: 1 } },
    tookMs,
  };
}

function facetCounts(results) {
  const depts = new Map();
  const grades = new Map();
  const cities = new Map();
  const skills = new Map();
  for (const r of results) {
    depts.set(r.dept, (depts.get(r.dept) || 0) + 1);
    grades.set(r.grade, (grades.get(r.grade) || 0) + 1);
    cities.set(r.city, (cities.get(r.city) || 0) + 1);
    for (const m of r.matchedSkills) skills.set(m.name, (skills.get(m.name) || 0) + 1);
  }
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));
  return { depts: top(depts, 8), grades: top(grades, 10), cities: top(cities, 6), skills: top(skills, 8) };
}

export async function searchTalent(opts = {}) {
  const t0 = performance.now();
  const state = await loadTalentIndex();
  const mode = opts.mode === 'home' ? 'home'
    : opts.mode === 'similar' && opts.seedId ? 'similar'
    : opts.mode === 'person' ? 'person'
    : 'search';
  const limit = clamp(Number(opts.limit) || 12, 1, MAX_LIMIT);
  const filters = opts.filters && typeof opts.filters === 'object' ? opts.filters : {};
  if (mode === 'home') return homeResult(state, t0);

  if (mode === 'person') {
    const seed = (opts.seedId && state.byId.get(String(opts.seedId))) || state.people.find((p) => p.name === String(opts.name || ''));
    if (!seed) {
      const err = new Error('未找到该人才');
      err.code = 'SEED_NOT_FOUND';
      throw err;
    }
    return personResult(state, seed, t0);
  }

  if (mode === 'similar') {
    const seed = state.byId.get(String(opts.seedId));
    if (!seed) {
      const err = new Error('未找到种子人才');
      err.code = 'SEED_NOT_FOUND';
      throw err;
    }
    return similarResult(state, seed, limit, filters, t0, parseQuery(opts.q || '', state));
  }

  const q = String(opts.q || '').trim().slice(0, 300);
  if (!q) return homeResult(state, t0);
  const exactPerson = state.people.find((p) => p.name === q);
  if (exactPerson) return personResult(state, exactPerson, t0);
  const parsed = parseQuery(q, state);

  // “像某某 / 和某某相近”自动转相似人才模式
  if (parsed.intent.similar) {
    const named = state.people
      .filter((p) => q.includes(p.name))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (named) {
      const sim = await similarResult(state, named, limit, filters, t0, parsed);
      sim.query = q;
      return sim;
    }
  }

  // 技能共现扩展：RAG → 大模型微调/向量检索，补“同义但不同词”的召回。
  const relatedSkills = uniq(
    parsed.skills.flatMap((sk) => (state.skillRelated.get(sk.code) || []).filter((x) => x.jaccard >= 0.08).slice(0, 2).map((x) => x.name))
  ).filter((name) => !parsed.skills.some((sk) => sk.name === name));
  const tokens = uniq([
    ...parsed.keywords,
    ...parsed.skills.flatMap((sk) => tokenize(sk.alias)),
    ...relatedSkills.flatMap((name) => tokenize(name)),
  ]).filter((t) => {
    if (parsed.grades.some((g) => g.toLowerCase() === t)) return false;
    if (parsed.cities.some((c) => c === t)) return false;
    return true;
  });
  const bmres = bm25f(state, tokens);
  const bm = bmres.scores;
  const jobRaw = bmres.jobScores;
  const qv = queryVector(state, tokens);
  const vec = new Float32Array(state.N);
  for (let i = 0; i < state.N; i++) vec[i] = cosine(state.people[i].vec, qv);

  // 结构化条件可能过严（如“数据平台 5 年以上”实际只有 0 人）。
  // 先严格过滤；不足 3 人时依次放宽司龄、岗位族，并在响应里标明，避免“0 结果”。
  const relaxed = [];
  let effective = parsed;
  const applyFilters = (pr) => {
    const a = new Uint8Array(state.N);
    let n = 0;
    for (let i = 0; i < state.N; i++) {
      if (passesFilters(state.people[i], pr, filters, state)) { a[i] = 1; n++; }
    }
    return { a, n };
  };
  let { a: allowed, n: allowedCount } = applyFilters(effective);
  if (allowedCount < Math.min(3, limit) && (parsed.minMonths || parsed.maxMonths)) {
    effective = { ...effective, minMonths: null, maxMonths: null };
    ({ a: allowed, n: allowedCount } = applyFilters(effective));
    relaxed.push('司龄');
  }
  if (allowedCount < Math.min(3, limit) && effective.familyStrict) {
    effective = { ...effective, familyStrict: false };
    ({ a: allowed, n: allowedCount } = applyFilters(effective));
    relaxed.push('岗位族');
  }

  let maxBm = 0;
  let maxVec = 0;
  let maxJob = 0;
  for (let i = 0; i < state.N; i++) {
    if (!allowed[i]) continue;
    if (bm[i] > maxBm) maxBm = bm[i];
    if (jobRaw[i] > maxJob) maxJob = jobRaw[i];
    if (vec[i] > maxVec) maxVec = vec[i];
  }
  const hasSkills = parsed.skills.length > 0;
  const textless = tokens.length === 0 && !hasSkills;
  const weights = hasSkills ? W : W_NO_SKILL;

  // 先按文本相关度取图谱种子
  const seedPool = [];
  for (let i = 0; i < state.N; i++) {
    if (!allowed[i]) continue;
    const textScore = (maxBm ? bm[i] / maxBm : 0) * 0.45
      + (maxVec > 0 ? clamp(vec[i] / Math.max(0.3, maxVec), 0, 1) : 0) * 0.35
      + (maxJob ? clamp(jobRaw[i] / Math.max(0.25, maxJob), 0, 1) : 0) * 0.20;
    if (textScore > 0.02) seedPool.push({ p: state.people[i], textScore });
  }
  seedPool.sort((a, b) => b.textScore - a.textScore);
  const seeds = seedPool.slice(0, 20);

  const ranked = [];
  let candidates = 0;
  for (let i = 0; i < state.N; i++) {
    if (!allowed[i]) continue;
    const p = state.people[i];
    const kw = maxBm ? clamp(bm[i] / maxBm, 0, 1) : 0;
    const vv = maxVec > 0 ? clamp(vec[i] / Math.max(0.3, maxVec), 0, 1) : 0;
    const jv = maxJob > 0 ? clamp(jobRaw[i] / Math.max(0.25, maxJob), 0, 1) : 0;
    if (!textless && kw === 0 && vv === 0 && jv === 0 && !parsed.skills.length) continue;
    const sk = skillScoreFor(p, parsed);
    const graph = seeds.length ? graphScoreFor(p, seeds, state) : { value: 0, bestName: '', relation: '', shared: 0 };
    const skv = sk.value == null ? 0 : sk.value;
    let score = textless
      ? 0.3 + clamp((p.perfScore || 60) / 200, 0, 0.5) + (p.profile ? 0.06 : 0)
      : weights.vector * vv + weights.keyword * kw + weights.skill * skv + weights.graph * graph.value + weights.job * jv;

    // 全条件覆盖：两门硬技能只命中一门，不应压过两门都命中的人。
    const covered = uniq(sk.matched.map((m) => m.code)).length;
    const coverage = parsed.skills.length ? covered / parsed.skills.length : 1;
    const coverable = parsed.skills.filter((x) => (state.skillMeta.get(x.code)?.people || 0) > 0).length;
    if (!textless && coverable > 0 && coverage < 1) score *= 0.55 + 0.45 * coverage;

    // 资历匹配：产品负责人/主管不应由产品助理排第一。
    let seniorityFit = 1;
    if (!textless && parsed.seniority) {
      const target = parsed.seniority.target;
      const rank = gradeRank(p.grade);
      seniorityFit = clamp(0.5 + (rank - target) / 4, 0, 1);
      score *= 0.60 + 0.40 * seniorityFit;
    }

    // 技能条件完全未命中时，不进入主榜（仍可通过相似/图谱查看）
    if (hasSkills && sk.matched.length === 0 && score < 0.12) continue;
    candidates++;
    ranked.push({
      p,
      score,
      vv,
      kw,
      sk: sk.value,
      graph,
      job: jv,
      coverage,
      seniorityFit,
      matched: sk.matched,
      deptId: p.deptId,
    });
  }
  ranked.sort((a, b) => b.score - a.score);
  const diversified = diversify(ranked, limit);
  const results = diversified.map((r) => {
    const out = toResult(r.p, r.score, { vector: r.vv, keyword: r.kw, skill: r.sk, graph: r.graph.value, job: r.job, coverage: r.coverage, seniorityFit: r.seniorityFit, parsed }, r.matched, r.graph);
    if (textless) out.reasons = ['符合筛选条件，按绩效与画像完整度排序', ...out.reasons].slice(0, 3);
    return out;
  });

  const tookMs = Math.round(performance.now() - t0);
  return {
    mode: 'search',
    query: q,
    parsed: {
      skills: parsed.skills.map((s) => ({ code: s.code, name: s.name, required: s.required, scarce: s.scarce })),
      grades: parsed.grades,
      cities: parsed.cities,
      depts: parsed.depts.map((d) => d.name),
      keywords: parsed.keywords,
      minMonths: parsed.minMonths || null,
      maxMonths: parsed.maxMonths || null,
      perfMin: parsed.perfMin || null,
      degreeMin: parsed.degreeMin || null,
      risk: parsed.risk || null,
      keyPos: !!parsed.keyPos,
      potentialMin: parsed.potentialMin || null,
      family: parsed.family || null,
      seniority: parsed.seniority || null,
      relaxed,
      relatedSkills: relatedSkills.map((name) => ({ name })),
    },
    results,
    facets: facetCounts(ranked.slice(0, 120).map((r) => toResult(r.p, r.score, { vector: r.vv, keyword: r.kw, skill: r.sk, graph: r.graph.value, job: r.job, coverage: r.coverage, seniorityFit: r.seniorityFit }, r.matched, r.graph))),
    stats: {
      indexed: state.N,
      candidates,
      tookMs,
      fields: FIELD_KEYS.length,
      jobs: state.stats.jobs,
      events: state.stats.events,
      graph: state.graph,
      layers: state.layers,
      relaxed,
      recall: { vector: vec.filter((v) => v > 0.05).length, keyword: seedPool.filter((s) => s.textScore > 0.1).length, graph: seeds.length, job: jobRaw.filter((v) => v > 0).length, structured: allowedCount },
    },
    tookMs,
  };
}

async function similarResult(state, seed, limit, filters, t0, parsed = { skills: [], grades: [], cities: [], depts: [], keywords: [] }) {
  const ranked = [];
  for (let i = 0; i < state.N; i++) {
    const p = state.people[i];
    if (p === seed) continue;
    if (!passesFilters(p, parsed, filters, state)) continue;
    const j = skillJaccard(seed, p);
    const org = orgRelation(seed, p);
    const text = clamp(cosine(seed.vec, p.vec), 0, 1);
    const talent = clamp((p.perfScore || 60) / 100 * 0.6 + clamp(p.potential / 5, 0, 1) * 0.4, 0, 1);
    const score = W_SIMILAR.skill * j + W_SIMILAR.graph * org.score + W_SIMILAR.text * text + W_SIMILAR.talent * talent;
    if (score < 0.08) continue;
    const shared = [];
    for (const s of seed.skills) {
      const o = p.skillMap.get(s.code);
      if (o && o.level > 0) shared.push({ code: s.code, name: s.name, level: o.level, required: s.level, scarce: s.scarce });
    }
    shared.sort((a, b) => b.level - a.level);
    ranked.push({ p, score, j, org, text, talent, shared, deptId: p.deptId });
  }
  ranked.sort((a, b) => b.score - a.score);
  const picked = diversify(ranked, limit);
  const results = picked.map((r) => {
    const reasons = [];
    if (r.shared.length) reasons.push(`与 ${seed.name} 共享 ${r.shared.length} 项技能：${r.shared.slice(0, 3).map((s) => `${s.name} L${s.level}`).join('、')}`);
    if (r.org.score >= 0.5) reasons.push(`组织关系：${r.org.relation}`);
    if (r.p.perf === 'S' || (r.p.perfScore && r.p.perfScore >= 90)) reasons.push(`绩效 ${r.p.perf || r.p.perfScore}${r.p.ninebox ? ' · ' + r.p.ninebox : ''}`);
    if (!reasons.length) reasons.push('能力结构与种子人才相近，可作跨界参考');
    return {
      id: r.p.id,
      empNo: r.p.empNo,
      name: r.p.name,
      role: r.p.role,
      dept: r.p.dept,
      deptPath: r.p.deptPath,
      grade: r.p.grade,
      city: r.p.city,
      score: round1(r.score),
      breakdown: { vector: round1(r.text), keyword: null, skill: round1(r.j), graph: round1(r.org.score), job: null },
      matchedSkills: r.shared.map((s) => ({ name: s.name, level: s.level, required: s.required, scarce: !!s.scarce })),
      reasons: reasons.slice(0, 3),
      tags: tagsFor(r.p, r.shared),
      profile: r.p.profile,
      meta: {
        perf: r.p.perf, perfScore: r.p.perfScore, ninebox: r.p.ninebox, potential: r.p.potential,
        risk: r.p.risk, keyPos: r.p.keyPos, months: r.p.months, age: r.p.age, degree: r.p.degree,
        city: r.p.city, status: r.p.status, family: r.p.family, job: r.p.job?.name || '',
        coverage: null, seniorityFit: null,
      },
    };
  });
  const tookMs = Math.round(performance.now() - t0);
  return {
    mode: 'similar',
    query: `与 ${seed.name} 相似`,
    seed: toResult(seed, 100, { vector: 1, keyword: 1, skill: 1, graph: 1, job: 1 }, [], { value: 0 }),
    parsed: {
      skills: (parsed.skills || []).map((s) => ({ code: s.code, name: s.name, required: s.required, scarce: s.scarce })),
      grades: parsed.grades || [], cities: parsed.cities || [], depts: (parsed.depts || []).map((d) => d.name),
      keywords: parsed.keywords || [], minMonths: parsed.minMonths || null, maxMonths: parsed.maxMonths || null,
      perfMin: parsed.perfMin || null, degreeMin: parsed.degreeMin || null, risk: parsed.risk || null,
      keyPos: !!parsed.keyPos, potentialMin: parsed.potentialMin || null, family: parsed.family || null,
      seniority: parsed.seniority || null, relaxed: parsed.relaxed || [],
    },
    results,
    facets: facetCounts(results),
    stats: { indexed: state.N, candidates: ranked.length, tookMs, jobs: state.stats.jobs, events: state.stats.events, graph: state.graph, layers: state.layers, recall: { vector: 0, keyword: 0, graph: ranked.length, job: 0, structured: ranked.length } },
    tookMs,
  };
}

function baseFacets(state) {
  const depts = new Map();
  const grades = new Map();
  const cities = new Map();
  const skills = new Map();
  for (const p of state.people) {
    depts.set(p.dept, (depts.get(p.dept) || 0) + 1);
    grades.set(p.grade, (grades.get(p.grade) || 0) + 1);
    cities.set(p.city, (cities.get(p.city) || 0) + 1);
  }
  for (const s of state.skillMeta.values()) skills.set(s.name, s.people || 0);
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));
  return { depts: top(depts, 10), grades: top(grades, 12), cities: top(cities, 6), skills: top(skills, 10) };
}

function homeResult(state, t0) {
  const featured = state.featured.length ? state.featured : state.people.slice(0, 6).map((p) => p.id);
  const cards = featured
    .slice(0, 6)
    .map((id) => state.byId.get(id))
    .filter(Boolean)
    .map((p) => ({
      id: p.id, empNo: p.empNo, name: p.name, role: p.role, dept: p.dept, deptPath: p.deptPath,
      grade: p.grade, city: p.city, score: null, breakdown: null, matchedSkills: [],
      reasons: [
        p.perf ? `绩效 ${p.perf}${p.ninebox ? ' · ' + p.ninebox : ''}` : `司龄 ${Math.round(p.months / 12)} 年`,
        `${p.skills.length} 项技能记录${p.keyPos ? ' · 关键岗位' : ''}`,
      ],
      tags: tagsFor(p, []), profile: p.profile,
      meta: { perf: p.perf, perfScore: p.perfScore, ninebox: p.ninebox, potential: p.potential, risk: p.risk, keyPos: p.keyPos, months: p.months, age: p.age, degree: p.degree, city: p.city, status: p.status },
    }));
  const hotSkills = (state.skillMeta ? [...state.skillMeta.values()] : [])
    .sort((a, b) => (b.people || 0) - (a.people || 0))
    .slice(0, 10)
    .map((s) => ({ code: s.code, name: s.name, category: s.category, people: s.people || 0, scarce: !!s.scarce }));
  return {
    mode: 'home',
    query: '',
    parsed: { skills: [], grades: [], cities: [], depts: [], keywords: [] },
    results: cards,
    featured: cards,
    facets: baseFacets(state),
    stats: { ...state.stats, candidates: 0, tookMs: Math.round(performance.now() - t0), fields: FIELD_KEYS.length, graph: state.graph, layers: state.layers, recall: { vector: 0, keyword: 0, graph: 0, job: 0, structured: 0 } },
    layers: state.layers,
    graph: state.graph,
    hotSkills,
    examples: [
      '会大模型微调、RAG 的算法工程师，P7 以上，北京',
      '能接 SaaS 商业化的产品负责人，上海',
      '找和石婷怡技能相近的研发，司龄 3 年以上',
      '海外市场拓展 + 商务英语，能接受出海',
    ],
    tookMs: Math.round(performance.now() - t0),
  };
}

export async function getTalentIndexStats() {
  const state = await loadTalentIndex();
  return { ...state.stats, dim: DIM, mode: 'hybrid' };
}

export default { searchTalent, loadTalentIndex, parseQuery, getTalentIndexStats, DIM };
