// 生成演示数据源（确定性），供 metrics / graph / vector 使用
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'data', 'hr_source.json');

let s = 20261109 >>> 0;
const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const DEPTS = [
  { code: 'RD',  name: '研发体系',   head: 1180, attr: 0.213, levels: ['P5','P6','P7','P8'], rev: 0 },
  { code: 'ALG', name: '算法平台部', head: 212,  attr: 0.159, levels: ['P5','P6','P7','P8'], rev: 0 },
  { code: 'PRD', name: '产品设计部', head: 186,  attr: 0.107, levels: ['P5','P6','P7'],      rev: 0 },
  { code: 'BIZ', name: '商业业务部', head: 640,  attr: 0.104, levels: ['P4','P5','P6','P7'], rev: 4.25e9 },
  { code: 'OPS', name: '运营与职能', head: 582,  attr: 0.076, levels: ['P4','P5','P6'],      rev: 0 },
  { code: 'CHN', name: '渠道业务部', head: 200,  attr: 0.115, levels: ['P4','P5','P6'],      rev: 3.04e8 },
];
const PLATFORM_REV = 1.03e9;
const MONTHS = ['2025-11','2025-12','2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10'];

const headcount = [];
const exits = [];
for (const d of DEPTS) {
  const totalExits = Math.round(d.head * d.attr);          // 全年离职人数（精确）
  const perMonth = Array(12).fill(0);
  for (let i = 0; i < totalExits; i++) perMonth[Math.floor(rnd() * 12)]++;
  for (let m = 0; m < 12; m++) {
    const hc = d.head + Math.round((rnd() - 0.5) * 6);
    headcount.push({ period: MONTHS[m], dept: d.code, hc, exits: perMonth[m], hires: perMonth[m] + Math.round((rnd() - 0.4) * 6) });
  }
  // 离职明细：核心人群（P5–P7 且司龄 1–3 年）占比 RD/ALG 71%、其他 52%
  const coreWant = Math.round(totalExits * (d.code === 'RD' || d.code === 'ALG' ? 0.71 : 0.52));
  for (let i = 0; i < totalExits; i++) {
    const isCore = i < coreWant;
    exits.push({
      empId: 'E' + (100000 + exits.length),
      dept: d.code,
      level: isCore ? pick(['P5','P6','P7']) : pick(d.levels.filter(l => l !== 'P5') .concat(['P4'])),
      tenure: isCore ? +(1 + rnd() * 1.9).toFixed(1) : +(3.2 + rnd() * 3.5).toFixed(1),
      reason: pick(['外部机会','晋升拥堵','薪酬','管理','家庭']),
    });
  }
}

const positions = [
  { id: 'POS-ALG-01', name: '资深算法工程师', dept: 'ALG', family: '算法', levelReq: 'P7', jdSkills: 38, reqDays: 62, open: 6 },
  { id: 'POS-ALG-02', name: '推荐算法工程师', dept: 'ALG', family: '算法', levelReq: 'P6', jdSkills: 26, reqDays: 54, open: 9 },
  { id: 'POS-ALG-03', name: '具身智能研究员', dept: 'ALG', family: '算法', levelReq: 'P7', jdSkills: 31, reqDays: 70, open: 4 },
  { id: 'POS-RD-01',  name: '后端工程师',     dept: 'RD',  family: '后端', levelReq: 'P6', jdSkills: 22, reqDays: 41, open: 18 },
  { id: 'POS-RD-02',  name: '前端架构师',     dept: 'RD',  family: '前端', levelReq: 'P8', jdSkills: 28, reqDays: 47, open: 3 },
  { id: 'POS-PRD-01', name: 'AI 产品经理',    dept: 'PRD', family: '产品', levelReq: 'P7', jdSkills: 24, reqDays: 52, open: 5 },
  { id: 'POS-BIZ-01', name: '渠道经理',       dept: 'BIZ', family: '业务', levelReq: 'P6', jdSkills: 16, reqDays: 35, open: 12 },
];

const projects = [
  { code: 'PRJ-SX-01', name: '星图推荐重构', dept: 'ALG', demand: 64, ready: 38, deadline: '2026-Q1', product: 'PDT-01' },
  { code: 'PRJ-KF-02', name: '智能客服 2.0', dept: 'RD',  demand: 42, ready: 22, deadline: '2026-Q2', product: 'PDT-02' },
  { code: 'PRJ-EM-03', name: '具身智能预研', dept: 'ALG', demand: 18, ready: 6,  deadline: '2026-Q3', product: 'PDT-03' },
  { code: 'PRJ-DP-04', name: '数据中台升级', dept: 'RD',  demand: 36, ready: 30, deadline: '2026-Q1', product: 'PDT-04' },
  { code: 'PRJ-OV-05', name: '海外渠道拓展', dept: 'BIZ', demand: 52, ready: 12, deadline: '2026-Q2', product: 'PDT-05' },
];

const comp = DEPTS.map(d => ({ dept: d.code, cost: d.head * 227000, revenue: d.rev }));
const people = [
  { id: 'P001', name: '张岚', role: '算法负责人', level: 'P8', dept: 'ALG', tenure: 4.2, skills: { '预训练': 5, '指令微调': 5, '偏好对齐': 4, '召回与排序': 5, '特征工程': 4 } },
  { id: 'P002', name: '李默', role: '前端架构师', level: 'P8', dept: 'RD', tenure: 3.6, skills: { '框架与组件': 5, '性能优化': 4, '数据可视化': 4 } },
  { id: 'P003', name: '王珂', role: '后端技术专家', level: 'P8', dept: 'RD', tenure: 5.1, skills: { '分布式系统': 5, '存储': 4, '高并发': 5, '稳定性': 4 } },
  { id: 'P004', name: '陈亦然', role: 'AI 应用工程师', level: 'P7', dept: 'PRD', tenure: 2.8, skills: { 'RAG 与知识': 5, 'Agent 与工具': 4, 'AI 产品化': 4 } },
  { id: 'P005', name: '周亦', role: '训练平台工程师', level: 'P7', dept: 'ALG', tenure: 3.1, skills: { '分布式训练': 5, '算力调度': 4, '推理加速': 4 } },
  { id: 'P006', name: '林澈', role: '推理基础设施', level: 'P8', dept: 'ALG', tenure: 4.7, skills: { '推理加速': 5, '云技术': 4, '可观测性': 3 } },
  { id: 'P007', name: '赵晴', role: '数据科学家', level: 'P6', dept: 'BIZ', tenure: 2.2, skills: { '评测与质量': 4, '数据工程': 4, '指标建模': 5 } },
  { id: 'P008', name: '郭畅', role: '全栈工程师', level: 'P6', dept: 'PRD', tenure: 1.9, skills: { '框架与组件': 4, '数据库技术': 4, '云技术': 3 } },
  { id: 'P009', name: '沈行', role: '具身智能研究员', level: 'P7', dept: 'ALG', tenure: 1.4, skills: { '具身智能': 5, '多模态': 4, '计算机视觉': 4 } },
  { id: 'P010', name: '何田', role: 'AI 安全负责人', level: 'P9', dept: 'RD', tenure: 2.6, skills: { 'AI 安全': 5, '数据安全与隐私': 4, '模型治理': 4 } },
];

const out = {
  meta: { company: '某互联网科技', headcount: DEPTS.reduce((a, d) => a + d.head, 0), asOf: '2026-10-31', seed: 20261109, generator: 'web/build/gen-source.mjs' },
  depts: DEPTS.map(({ code, name, head, attr, rev }) => ({ code, name, head, targetAttrition: attr, revenue: rev })),
  platformRevenue: PLATFORM_REV,
  headcount, exits, positions, projects, comp, people,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log('wrote hr_source.json', (JSON.stringify(out).length / 1024).toFixed(0) + 'KB', 'exits', exits.length);
