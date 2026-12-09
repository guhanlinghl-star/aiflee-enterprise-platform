// 只读资产目录：行数、字段、质量来自当前文件；网站样本与全项目模拟明细不混用。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGraph } from './graph.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HR_PATH = 'web/data/hr_source.json';
const METRICS_PATH = 'web/data/metrics.json';
const readJSON = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const pct = (n, total) => total ? Math.round(n / total * 10000) / 100 : null;
const empty = (v) => v === undefined || v === null || v === '';
const report = (id, name) => ({ id, name, href: '/api/report?key=' + encodeURIComponent(id), kind: 'report', source: 'web/lib/reports.mjs' });
const REPORTS = {
  people: [report('p-core', '核心人才画像'), report('p-aishift', 'AI 技能转型')],
  org: [report('o-five', '五层组织效能'), report('o-diag', '研发组织诊断')],
  job: [report('j-parse', '岗位解析'), report('j-match', '人岗匹配')],
  project: [report('pr-squad', '项目技术人才盘点'), report('o-deploy', '排兵布阵')],
  finance: [report('b-supply', '人才供给与人效')],
};

// 支持 CSV 引号、转义双引号、CRLF 和引号内换行；不以文件行数冒充记录数。
function parseCSV(text) {
  const records = [];
  let record = [], value = '', quoted = false;
  const finish = () => { record.push(value); if (record.some((v) => v !== '')) records.push(record); record = []; value = ''; };
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (c === ',' && !quoted) { record.push(value); value = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) { if (c === '\r' && text[i + 1] === '\n') i++; finish(); }
    else value += c;
  }
  if (quoted) throw new Error('CSV 存在未闭合引号');
  if (value !== '' || record.length) finish();
  const headers = records.shift() || [];
  if (new Set(headers).size !== headers.length) throw new Error('CSV 存在重复字段名');
  if (records.some((r) => r.length !== headers.length)) throw new Error('CSV 记录字段数与表头不一致');
  return records.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
}

function inspect(rows, primaryKey, coverage, warnings = []) {
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  let missingCells = 0;
  const fields = names.map((name) => {
    const values = rows.map((r) => r[name]);
    const missing = values.filter(empty).length;
    missingCells += missing;
    const types = [...new Set(values.filter((v) => !empty(v)).map((v) => Array.isArray(v) ? 'array' : typeof v))];
    return { name, type: types.length === 1 ? types[0] : types.length ? 'mixed' : 'unknown', nullable: missing > 0, nonNull: rows.length - missing, missing, completeness: pct(rows.length - missing, rows.length) };
  });
  const keys = primaryKey ? (Array.isArray(primaryKey) ? primaryKey : [primaryKey]) : [];
  const missingKeys = keys.length ? rows.filter((r) => keys.some((k) => empty(r[k]))).length : null;
  const usable = keys.length ? rows.filter((r) => keys.every((k) => !empty(r[k]))) : [];
  const distinctKeys = keys.length ? new Set(usable.map((r) => JSON.stringify(keys.map((k) => r[k])))).size : null;
  const duplicateKeys = keys.length ? usable.length - distinctKeys : null;
  const quality = { coverage, measuredRows: rows.length, fieldCount: names.length, completeness: pct(rows.length * names.length - missingCells, rows.length * names.length), missingCells, primaryKeyChecked: keys.length > 0, missingKeys, duplicateKeys, uniqueKeys: distinctKeys, uniqueness: keys.length ? pct(distinctKeys, rows.length) : null, warnings: [...warnings] };
  if (missingKeys) quality.warnings.push(`存在 ${missingKeys} 行缺失主键`);
  if (duplicateKeys) quality.warnings.push(`存在 ${duplicateKeys} 行重复主键`);
  return { fields, quality };
}

export function buildAssets() {
  const src = readJSON(HR_PATH);
  const metrics = readJSON(METRICS_PATH);
  const warnings = [];
  const assets = [];
  const headcount = src.meta.headcount;
  const departmentTotal = src.depts.reduce((n, d) => n + Number(d.head || 0), 0);
  const departmentWarning = departmentTotal !== headcount
    ? `部门人数合计 ${departmentTotal} 与公司汇总人数 ${headcount} 不一致（差额 ${departmentTotal - headcount}）；部门不能直接相加作为公司人数，待核对重叠/统计口径。` : null;
  if (departmentWarning) warnings.push(departmentWarning);
  if (metrics.headcount !== headcount) warnings.push(`metrics.headcount=${metrics.headcount} 与 hr_source.meta.headcount=${headcount} 不一致。`);
  if (metrics.asOf !== src.meta.asOf) warnings.push(`指标日期 ${metrics.asOf} 与源数据日期 ${src.meta.asOf} 不一致。`);
  const sampleWarning = `hr_source.people 仅 ${src.people.length} 人样本（sample），公司 ${headcount} 人为汇总口径（aggregated），不是 ${headcount} 行员工明细；技能与人员图谱仅覆盖该样本。`;
  warnings.push(sampleWarning);

  function add(def, rows) {
    const measured = inspect(rows, def.primaryKey, def.coverage, def.warnings);
    const asset = { id: def.id, name: def.name, domain: def.domain, source: def.source, rows: rows.length, grain: def.grain, primaryKey: def.primaryKey ?? null, ...measured, coverage: def.coverage, status: measured.quality.warnings.length ? 'warning' : rows.length ? 'available' : 'empty', description: def.description, relations: [], reports: def.reports || [], graphNodeIds: def.graphNodeIds || [] };
    assets.push(asset);
    return asset;
  }
  function web(id, name, domain, section, grain, primaryKey, coverage, description, extra = {}) {
    return add({ id, name, domain, grain, primaryKey, coverage, description, source: { path: HR_PATH, section, table: extra.table || null, kind: 'simulated-web', generator: src.meta.generator, href: '/data/hr_source.json', ...extra.source }, ...extra }, src[section]);
  }
  const people = web('web:people', '员工画像样本', 'people', 'people', '一名样本员工', 'id', 'sample', sampleWarning, { table: 'PPL01 dim_employee（网站样本映射，非全量）', warnings: [sampleWarning], reports: REPORTS.people, graphNodeIds: src.people.map((p) => 'emp:' + p.id) });
  people.quality.populationHeadcount = headcount;
  people.quality.sampleShare = pct(people.rows, headcount);
  web('web:depts', '部门人数汇总', 'org', 'depts', '一个部门汇总', 'code', 'aggregated', '部门级模拟人数，不是员工明细；合计与公司口径需核对。', { warnings: departmentWarning ? [departmentWarning] : [], reports: REPORTS.org, graphNodeIds: src.depts.map((d) => 'dept:' + d.code) });
  const hcWarnings = src.headcount.filter((r) => ['hc', 'exits', 'hires'].some((k) => Number(r[k]) < 0)).length;
  web('web:headcount', '部门月度人数与流动', 'org', 'headcount', '部门 × 月', ['dept', 'period'], 'aggregated', '月度人数、离职和入职汇总，用于年化离职率；行数不是员工人数。', { warnings: [departmentWarning, hcWarnings ? `${hcWarnings} 条月度记录存在负人数/入职/离职值，需核对。` : null].filter(Boolean), reports: REPORTS.org });
  web('web:exits', '离职事件模拟样本', 'people', 'exits', '一条离职模拟记录', null, 'sample', '记录仅用于研发与核心离职结构计算；没有员工主键，不能与 people 自动关联或称为全公司全量离职。', { warnings: ['源记录没有稳定事件/员工主键；不推断人员身份或全量覆盖。'], reports: REPORTS.people });
  web('web:positions', '岗位与招聘供给汇总', 'job', 'positions', '一个岗位的招聘汇总', 'id', 'aggregated', '岗位要求、招聘天数和开放名额；不是逐条招聘需求明细。', { reports: REPORTS.job, graphNodeIds: src.positions.map((p) => 'pos:' + p.id) });
  web('web:projects', '项目人员需求汇总', 'project', 'projects', '一个项目的人力需求', 'code', 'aggregated', '需求人数与已备人数的项目汇总，不代表逐人项目成员记录。', { reports: REPORTS.project, graphNodeIds: src.projects.map((p) => 'prj:' + p.code) });
  web('web:comp', '部门成本与收入汇总', 'finance', 'comp', '一个部门的成本收入汇总', 'dept', 'aggregated', '成本与收入模拟汇总；人均指标分母为公司汇总人数，非样本人数。', { warnings: departmentWarning ? [departmentWarning] : [], reports: REPORTS.finance });
  const skillRows = src.people.flatMap((p) => Object.entries(p.skills || {}).map(([skill, level]) => ({ emp_id: p.id, skill, level })));
  add({ id: 'web:skills', name: '员工技能样本快照', domain: 'people', source: { path: HR_PATH, section: 'people[].skills', table: 'POP19（样本展开映射）', kind: 'derived-sample', href: '/data/hr_source.json' }, grain: '样本员工 × 技能', primaryKey: ['emp_id', 'skill'], coverage: 'sample', description: '从已存在的 people.skills 展开，不伪造全量技能快照。', warnings: [sampleWarning], reports: REPORTS.people, graphNodeIds: [...new Set(skillRows.map((r) => 'skill:' + r.skill))] }, skillRows);
  const metricRows = Object.entries(metrics).filter(([key]) => !['asOf', 'sources'].includes(key)).map(([key, value]) => ({ key, value }));
  add({ id: 'web:metrics', name: '网站报告指标集', domain: 'analytics', source: { path: METRICS_PATH, table: 'metrics', kind: 'derived-aggregated', generator: 'web/build/metrics.mjs', href: '/data/metrics.json', declaredTables: metrics.sources || [] }, grain: '一个顶层指标（嵌套分组保持原结构）', primaryKey: 'key', coverage: 'aggregated', description: '当前 metrics.json 实际指标条目；sources 是脚本声明的逻辑来源，不等于已对全项目 CSV 取数。', warnings: ['managers、spanMedian、channelYoY、bizYoY 是现有指标脚本的模拟常量，不是本模块实测结果。', ...(departmentWarning ? [departmentWarning] : [])], reports: Object.values(REPORTS).flat(), graphNodeIds: ['companyAttrition', 'rdAttrition', 'coreShare', 'costYi', 'costPerHeadWan', 'revenuePerHeadWan', 'projectGap', 'spanMedian'].map((key) => 'metric:' + key) }, metricRows);

  // 仅读取已定位的模拟表；不导出任何员工明细值或敏感字段值。
  const simulation = [
    ['PPL01', 'dim_employee', '员工主数据模拟明细', 'people', 'emp_id', '一名员工（含历史离职人员）', REPORTS.people],
    ['PPL11', 'fact_reporting_line', '员工汇报关系模拟明细', 'org', 'reporting_id', '一条汇报关系时间切片', REPORTS.org],
    ['ORG02', 'dim_org_unit', '组织单元模拟明细', 'org', 'org_id', '一个组织单元（含汇总节点）', REPORTS.org],
    ['ORG07', 'dim_position', '岗位模拟明细', 'job', 'position_id', '一个岗位', REPORTS.job],
    ['ORG05', 'fact_headcount_budget', '编制预算模拟明细', 'org', 'budget_id', '一条月度编制预算记录', REPORTS.org],
    ['PRJ01', 'dim_project', '项目主数据模拟明细', 'project', 'project_code', '一个项目', REPORTS.project],
    ['PRJ08', 'fact_project_member', '项目成员模拟明细', 'project', 'member_period_id', '一条项目成员进出场记录', REPORTS.project],
    ['POP18', 'dim_skill', '技能字典模拟明细', 'people', 'skill_code', '一个技能定义', REPORTS.people],
    ['POP19', 'snap_employee_skill', '员工技能模拟快照', 'people', 'emp_skill_id', '员工 × 技能 × 快照日', REPORTS.people],
  ];
  const simRows = new Map();
  for (const [code, table, name, domain, primaryKey, grain, reports] of simulation) {
    const path = `output/sim_data/csv/${code}_${table}.csv`;
    let rows;
    try { rows = parseCSV(readFileSync(join(ROOT, path), 'utf8')); }
    catch (error) { warnings.push(`${path} 未读取：${error.message}`); continue; }
    const id = 'sim:' + code;
    simRows.set(id, rows);
    const asset = add({ id, name, domain, primaryKey, grain, coverage: 'simulated-detail', source: { path, table: code + ' ' + table, kind: 'simulated-csv', href: null }, description: '真实存在的项目模拟 CSV；独立编码体系，不作为网站汇总指标或样本图谱的直接取数源。', warnings: ['项目模拟明细与网站样本/汇总未做编码映射；报告链接仅表示主题关联，不声称报告直接读取本表。'], reports: reports.map((r) => ({ ...r, relation: 'topic-only' })) }, rows);
    if (code === 'PPL01') {
      asset.quality.statusCounts = Object.fromEntries([...new Set(rows.map((r) => r.emp_status))].map((status) => [status, rows.filter((r) => r.emp_status === status).length]));
      asset.quality.activeRows = rows.filter((r) => ['正式在职', '试用期'].includes(r.emp_status)).length;
      warnings.push(`项目模拟 PPL01 实际 ${rows.length} 行（含历史离职人员），正式在职/试用期 ${asset.quality.activeRows} 行；与网站 people 的 ${people.rows} 人样本分开，不用 ${rows.length} 代替公司汇总 ${headcount}。`);
    }
  }

  const activeEmployees = (simRows.get('sim:PPL01') || []).filter((r) => ['正式在职', '试用期'].includes(r.emp_status));
  const activeIds = new Set(activeEmployees.map((r) => r.emp_id));
  const orgMap = new Map((simRows.get('sim:ORG02') || []).map((r) => [r.org_id, r]));
  const positionMap = new Map((simRows.get('sim:ORG07') || []).map((r) => [r.position_id, r]));
  const skillMap = new Map((simRows.get('sim:POP18') || []).map((r) => [r.skill_code, r]));
  const activeSkillRows = (simRows.get('sim:POP19') || []).filter((r) => activeIds.has(r.emp_id));
  const skillDates = [...new Set(activeSkillRows.map((r) => r.data_date))].sort();
  const skillByEmployee = new Map();
  const skillPeople = new Map();
  for (const r of activeSkillRows) {
    if (!skillByEmployee.has(r.emp_id)) skillByEmployee.set(r.emp_id, []);
    skillByEmployee.get(r.emp_id).push(r);
    if (!skillPeople.has(r.skill_code)) skillPeople.set(r.skill_code, new Set());
    skillPeople.get(r.skill_code).add(r.emp_id);
  }
  // 最新快照独立统计；目录保留零覆盖技能，不把双期记录数当作人数。
  const latestSkillDate = skillDates.at(-1) || null;
  const latestRows = activeSkillRows.filter((r) => r.data_date === latestSkillDate);
  const latestByEmployee = new Map();
  const latestPeople = new Map();
  const latestCertifiedPeople = new Map();
  for (const r of latestRows) {
    if (!latestByEmployee.has(r.emp_id)) latestByEmployee.set(r.emp_id, new Map());
    const rows = latestByEmployee.get(r.emp_id);
    const existing = rows.get(r.skill_code);
    if (!existing || (!existing.certified_level && r.certified_level)) rows.set(r.skill_code, r);
    if (!latestPeople.has(r.skill_code)) latestPeople.set(r.skill_code, new Set());
    latestPeople.get(r.skill_code).add(r.emp_id);
    if (/^L[1-5]$/.test(r.certified_level)) {
      if (!latestCertifiedPeople.has(r.skill_code)) latestCertifiedPeople.set(r.skill_code, new Set());
      latestCertifiedPeople.get(r.skill_code).add(r.emp_id);
    }
  }
  const latestSkills = [...skillMap].map(([code, skill]) => ({ code, name: skill.skill_name, category: skill.skill_category, people: latestPeople.get(code)?.size || 0, certifiedPeople: latestCertifiedPeople.get(code)?.size || 0 })).sort((a, b) => b.people - a.people || a.code.localeCompare(b.code));
  // 名字、工号均由项目模拟器虚构；严格白名单，不返回手机/证件/地址/邮箱。
  const employees = activeEmployees.slice(0, 60).map((r) => ({
    id: r.emp_id, empNo: r.emp_no, name: r.emp_name, orgId: r.org_id,
    department: orgMap.get(r.org_id)?.org_name || r.org_id,
    role: positionMap.get(r.position_id)?.position_name || r.position_id,
    positionId: r.position_id, grade: r.grade_code, level: r.grade_code, status: r.emp_status,
    simulated: true,
    skills: [...(latestByEmployee.get(r.emp_id)?.values() || [])].map((s) => ({ code: s.skill_code, name: skillMap.get(s.skill_code)?.skill_name || s.skill_code, level: s.certified_level || s.manager_level || s.self_level || null, basis: s.certified_level ? 'certified_level' : s.manager_level ? 'manager_level' : 'self_level', dataDate: s.data_date })),
  }));
  const employeeSummary = { source: 'output/sim_data/csv/PPL01_dim_employee.csv', coverage: 'simulated-detail', totalRows: (simRows.get('sim:PPL01') || []).length, activeRows: activeEmployees.length, displayedRows: employees.length, filter: 'emp_status in [正式在职, 试用期]', asOf: src.meta.asOf, simulated: true, privacy: '虚构姓名与工号；只返回人员表白名单字段', departments: [...orgMap.values()].map((o) => ({ id: o.org_id, name: o.org_name, activeRows: activeEmployees.filter((r) => r.org_id === o.org_id).length })).filter((o) => o.activeRows), skillRows: activeSkillRows.length, employeesWithSkills: skillByEmployee.size, skillCoverage: pct(skillByEmployee.size, activeEmployees.length), skillDates, skills: [...skillPeople].map(([code, ids]) => ({ code, name: skillMap.get(code)?.skill_name || code, people: ids.size })).sort((a, b) => b.people - a.people), skillLevelRule: 'certified_level > manager_level > self_level；不同证据级别不能混称已认证', skillDateWarning: '仅显示真实 data_date；未验证同员工同技能双期快照，不推断能力提升或下降。' };
  Object.assign(employeeSummary, { latestSkillDate, latestSkills, latestEmployeesWithSkills: latestByEmployee.size, latestSkillRows: latestRows.length, latestSkillCoverage: pct(latestByEmployee.size, activeEmployees.length), latestCertifiedRule: 'certifiedPeople 按最新快照 certified_level 为 L1-L5 的在职员工去重；不使用主管/自评分补作认证' });
  if (simRows.has('sim:PPL01') && activeEmployees.length !== headcount) warnings.push(`模拟员工在职 ${activeEmployees.length} 与网站公司汇总 ${headcount} 不一致，需核对。`);
  const byId = new Map(assets.map((a) => [a.id, a]));
  if (byId.has('sim:POP19')) Object.assign(byId.get('sim:POP19').quality, { activeRows: activeSkillRows.length, employeesWithSkills: skillByEmployee.size, dataDates: skillDates });
  const lineage = [];
  const relation = (source, target, label, extra = {}) => {
    if (!byId.has(source) || !byId.has(target)) return;
    const item = { source, target, label, ...extra };
    byId.get(source).relations.push(item);
    byId.get(target).relations.push(item);
    lineage.push(item);
  };
  relation('web:people', 'web:depts', '样本部门关联', { sourceField: 'dept', targetField: 'code' });
  relation('web:people', 'web:skills', '展开技能对象', { sourceField: 'id', targetField: 'emp_id', kind: 'derived' });
  for (const id of ['web:positions', 'web:projects', 'web:headcount', 'web:comp']) relation(id, 'web:depts', '部门编码关联', { sourceField: 'dept', targetField: 'code' });
  for (const id of ['web:headcount', 'web:exits', 'web:positions', 'web:projects', 'web:comp', 'web:depts']) relation(id, 'web:metrics', '指标脚本汇总', { kind: 'derived', transform: 'web/build/metrics.mjs' });
  const fk = (source, field, target, targetField, nullable = false) => {
    if (!simRows.has(source) || !simRows.has(target)) return;
    const keys = new Set(simRows.get(target).map((r) => r[targetField]));
    const rows = simRows.get(source);
    const missing = rows.filter((r) => empty(r[field])).length;
    const orphanRows = rows.filter((r) => !empty(r[field]) && !keys.has(r[field])).length;
    const check = { field, target, targetField, checkedRows: rows.length - missing, missing, nullable, orphanRows };
    const asset = byId.get(source);
    (asset.quality.foreignKeys ||= []).push(check);
    if (orphanRows || (!nullable && missing)) {
      asset.status = 'warning';
      const message = `${source}.${field} → ${target}.${targetField}：${orphanRows} 行未匹配，${missing} 行缺失${nullable ? '（允许为空）' : ''}。`;
      asset.quality.warnings.push(message); warnings.push(message);
    }
    relation(source, target, '模拟表外键关联', { sourceField: field, targetField, orphanRows, kind: 'foreign-key' });
  };
  fk('sim:PPL01', 'org_id', 'sim:ORG02', 'org_id');
  fk('sim:PPL01', 'position_id', 'sim:ORG07', 'position_id');
  fk('sim:PPL01', 'direct_manager_id', 'sim:PPL01', 'emp_id', true);
  fk('sim:PPL11', 'emp_id', 'sim:PPL01', 'emp_id');
  fk('sim:PPL11', 'manager_emp_id', 'sim:PPL01', 'emp_id', true);
  fk('sim:ORG07', 'org_id', 'sim:ORG02', 'org_id');
  fk('sim:ORG05', 'org_id', 'sim:ORG02', 'org_id');
  fk('sim:PRJ08', 'emp_id', 'sim:PPL01', 'emp_id');
  fk('sim:PRJ08', 'project_code', 'sim:PRJ01', 'project_code');
  fk('sim:POP19', 'emp_id', 'sim:PPL01', 'emp_id');
  fk('sim:POP19', 'skill_code', 'sim:POP18', 'skill_code');
  for (const asset of assets) {
    lineage.push({ source: asset.source.path + (asset.source.section ? '#' + asset.source.section : ''), target: asset.id, label: '读取实际数据', kind: 'source', rows: asset.rows });
    for (const r of asset.reports) lineage.push({ source: asset.id, target: 'report:' + r.id, label: r.relation === 'topic-only' ? '报告主题关联（非直接取数）' : '报告取数关联', kind: 'report', href: r.href });
  }
  const graph = buildGraph();
  const nodes = [...graph.nodes.values()];
  const edges = graph.edges.map(({ from, to, rel, ...rest }) => ({ source: from, target: to, label: rel, ...rest }));
  const domains = [['people', '人员与技能'], ['org', '组织与编制'], ['job', '岗位与招聘'], ['project', '项目与配置'], ['finance', '成本与人效'], ['analytics', '指标与报告']].map(([id, name]) => {
    const members = assets.filter((a) => a.domain === id);
    return { id, name, label: name, assets: members.map((a) => a.id), assetCount: members.length, rows: members.reduce((n, a) => n + a.rows, 0), rowCountMeaning: '异质表记录数之和，不是员工人数', warningCount: members.reduce((n, a) => n + a.quality.warnings.length, 0) };
  });
  return { asOf: src.meta.asOf, company: src.meta.company, headcount, assets, domains, nodes, edges, lineage, employees, employeeSummary, warnings: [...new Set([...warnings, ...assets.flatMap((asset) => asset.quality.warnings)])], reconciliation: { companyHeadcount: headcount, metricsHeadcount: metrics.headcount, departmentTotal, departmentDifference: departmentTotal - headcount, samplePeople: people.rows }, graphCoverage: { source: 'web/lib/graph.mjs#buildGraph', people: 'sample', personNodes: nodes.filter((n) => n.type === 'person').length, declaredTableNodes: 'metrics.sources 逻辑表名；不是 CSV 自动导入', nodes: nodes.length, edges: edges.length } };
}
