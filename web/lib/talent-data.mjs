import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const DEFAULT_CSV_DIR = fileURLToPath(new URL('../../output/sim_data/csv/', import.meta.url));
const SOURCE_FILES = {
  employees: 'PPL01_dim_employee.csv', organizations: 'ORG02_dim_org_unit.csv',
  positions: 'ORG07_dim_position.csv', jd: 'ORG10_fact_jd_version.csv',
  qualifications: 'ORG11_fact_position_qualification.csv',
  skills: 'POP18_dim_skill.csv', snapshots: 'POP19_snap_employee_skill.csv',
  assessments: 'POP20_fact_skill_assessment.csv'
};

// RFC 4180 quoted fields, embedded commas/newlines and UTF-8 BOM; no dependencies.
function parseCSV(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (quoted || cell === '') quoted = !quoted;
      else cell += c;
    } else if (c === ',' && !quoted) { row.push(cell); cell = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); if (row.some(v => v !== '')) rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (quoted) throw new Error('Talent CSV has an unclosed quoted field');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const headers = rows.shift() || [];
  return rows.map((values, i) => {
    if (values.length !== headers.length) throw new Error(`Talent CSV row ${i + 2}: expected ${headers.length} fields, got ${values.length}`);
    return Object.fromEntries(headers.map((key, j) => [key, values[j]]));
  });
}
const level = value => /^L[1-5]$/.test(value || '') ? Number(value.slice(1)) : null;
const countBy = (rows, key) => rows.reduce((out, r) => { const k = r[key] || '未知'; out[k] = (out[k] || 0) + 1; return out; }, {});
const safeJSON = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };

/** Build the site's simulated talent report. Await buildTalentData(), then JSON-serialize.
 * Options are intended for tests/deployment relocation, not public HTTP parameters.
 * Population is the PPL01 current status, NOT a historical reconstruction.
 */
export async function buildTalentData({ csvDir = DEFAULT_CSV_DIR } = {}) {
  const asOf = '2026-10-31'; // Project REF_DATE, documented in output/sim_data/AUDIT_REPORT.md.
  const tables = Object.fromEntries(await Promise.all(Object.entries(SOURCE_FILES).map(async ([key, file]) =>
    [key, parseCSV(await readFile(resolve(csvDir, file), 'utf8'))])));
  const active = tables.employees.filter(e => ['正式在职', '试用期'].includes(e.emp_status) && !e.termination_date);
  const activeIds = new Set(active.map(e => e.emp_id));
  const orgMap = new Map(tables.organizations.map(o => [o.org_id, o]));
  const positionMap = new Map(tables.positions.map(p => [p.position_id, p]));
  const skillMap = new Map(tables.skills.map(s => [s.skill_code, s]));
  const dates = [...new Set(tables.snapshots.filter(s => s.data_date <= asOf).map(s => s.data_date))].sort();
  const skillAsOf = dates.at(-1) || null;
  const currentSnapshots = tables.snapshots.filter(s => activeIds.has(s.emp_id) && s.data_date === skillAsOf);
  const snapshotsByEmployee = new Map();
  const uniquePairs = new Set(); let duplicatePairs = 0;
  for (const s of currentSnapshots) {
    const pair = `${s.emp_id}/${s.skill_code}`;
    if (uniquePairs.has(pair)) duplicatePairs++;
    uniquePairs.add(pair);
    if (!snapshotsByEmployee.has(s.emp_id)) snapshotsByEmployee.set(s.emp_id, []);
    snapshotsByEmployee.get(s.emp_id).push(s);
  }
  const assessments = tables.assessments.filter(a => activeIds.has(a.emp_id) && a.assess_date && a.assess_date <= asOf);
  const latestAssessments = new Map(); const assessmentEmployees = new Set();
  for (const a of assessments) {
    assessmentEmployees.add(a.emp_id);
    const key = `${a.emp_id}/${a.skill_code}`;
    const old = latestAssessments.get(key);
    if (!old || a.assess_date > old.assess_date || (a.assess_date === old.assess_date && a.skill_assess_id > old.skill_assess_id)) latestAssessments.set(key, a);
  }
  const people = active.map(e => {
    const org = orgMap.get(e.org_id); const position = positionMap.get(e.position_id);
    const skills = (snapshotsByEmployee.get(e.emp_id) || []).map(s => {
      const dim = skillMap.get(s.skill_code); const a = latestAssessments.get(`${e.emp_id}/${s.skill_code}`);
      return {
        recordId: s.emp_skill_id, code: s.skill_code, name: dim?.skill_name || s.skill_code,
        category: dim?.skill_category || '未映射', date: s.data_date,
        selfLevel: level(s.self_level), managerLevel: level(s.manager_level), certifiedLevel: level(s.certified_level),
        basis: s.certify_basis || null, source: s.skill_source || null,
        // This is a recorded certification field, not verified project evidence.
        assessment: a ? { id: a.skill_assess_id, date: a.assess_date, scenario: a.assess_scenario,
          method: a.assess_method, level: level(a.level_after), score: a.assess_score ? Number(a.assess_score) : null,
          conclusion: a.assess_conclusion, comment: a.assess_comment, advice: a.development_advice } : null
      };
    }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    return {
      id: e.emp_id, employeeNo: e.emp_no, status: e.emp_status, departmentId: e.org_id,
      department: org?.org_name || e.org_id, departmentPath: org?.org_full_path || e.org_id,
      departmentPathIds: (org?.org_full_path_id || e.org_id).split('/'),
      positionId: e.position_id, position: position?.position_name || e.position_id,
      grade: e.grade_code, hireDate: e.hire_date, skills,
      skillCount: skills.length, certifiedSkillCount: skills.filter(s => s.certifiedLevel !== null).length,
      hasAssessment: assessmentEmployees.has(e.emp_id),
      coverage: skills.length ? skills.some(s => s.certifiedLevel !== null) ? 'certified' : 'recorded' : 'missing'
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
  const departments = tables.organizations.map(o => ({
    id: o.org_id, name: o.org_name, path: o.org_full_path, parentId: o.parent_org_id || null,
    directCount: people.filter(p => p.departmentId === o.org_id).length,
    count: people.filter(p => p.departmentPathIds.includes(o.org_id)).length
  })).filter(o => o.count > 0).sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
  const skills = tables.skills.map(s => {
    const records = currentSnapshots.filter(r => r.skill_code === s.skill_code);
    return { code: s.skill_code, name: s.skill_name, category: s.skill_category, definition: s.skill_definition,
      scale: s.level_scale, levelAnchors: [1, 2, 3, 4, 5].map(n => s[`level${n}_desc`]),
      core: s.is_core_skill === '1', scarce: s.is_scarce === '1',
      people: new Set(records.map(r => r.emp_id)).size,
      certifiedPeople: new Set(records.filter(r => level(r.certified_level) !== null).map(r => r.emp_id)).size };
  }).sort((a, b) => b.people - a.people || a.code.localeCompare(b.code));
  const jobProfiles = tables.positions.map(p => {
    const versions = tables.jd.filter(j => j.position_id === p.position_id && j.version_status === '生效' && j.effective_date <= asOf && (!j.expire_date || j.expire_date >= asOf));
    const jd = versions.sort((a, b) => b.effective_date.localeCompare(a.effective_date) || Number(b.version_no) - Number(a.version_no))[0];
    const requirements = jd ? tables.qualifications.filter(q => q.jd_version_id === jd.jd_version_id && q.requirement_status === '生效' && q.effective_date <= asOf) : [];
    return { id: p.position_id, name: p.position_name, departmentId: p.org_id,
      departmentPath: orgMap.get(p.org_id)?.org_full_path || p.org_id,
      people: people.filter(e => e.positionId === p.position_id).length,
      duty: p.position_duty, grade: p.job_grade_standard,
      jd: jd ? { id: jd.jd_version_id, version: jd.version_no, effectiveDate: jd.effective_date,
        purpose: jd.job_purpose, duties: safeJSON(jd.key_responsibilities, []),
        skills: jd.qual_skills, performanceStandard: jd.performance_standard,
        requirements: requirements.map(q => ({ id: q.qual_id, type: q.requirement_type,
          content: q.requirement_content, mustHave: q.is_must_have === '1', method: q.judge_method,
          threshold: q.judge_threshold, substitute: q.substitute_condition || null })) } : null };
  }).filter(p => p.people > 0).sort((a, b) => b.people - a.people || a.id.localeCompare(b.id));
  const coverage = countBy(people, 'coverage');
  const preHireSnapshots = currentSnapshots.filter(s => s.data_date < active.find(e => e.emp_id === s.emp_id).hire_date).length;
  return {
    schemaVersion: '1.0',
    meta: { company: '某互联网科技', simulated: true, asOf, skillAsOf, availableSkillDates: dates,
      generatedAt: new Date().toISOString(), mode: 'single-snapshot',
      populationRule: 'PPL01.emp_status ∈ {正式在职,试用期} 且 termination_date 为空；当前主数据口径，不重建历史人口',
      levelRule: '分别展示 self_level / manager_level / certified_level；缺失保留 null，不混合为综合能力分数',
      change: { applicable: false, reason: '源表有两期快照，但任务、评估一致性及人员口径未校准；本页不计算双期变化或A/B/C/D成长分型。' },
      aiUsage: { applicable: false, reason: '本报告未发现可核验的员工AI使用观测，不以技能名或项目参与代理工具采用。' },
      evidenceBoundary: '全部为项目模拟数据；评估文本为源记录，不是可访问的任务产物、独立复核或模型结论。',
      sources: Object.entries(SOURCE_FILES).map(([key, file]) => ({ key, path: `output/sim_data/csv/${file}`, rows: tables[key].length })),
      referenceSource: 'output/sim_data/AUDIT_REPORT.md · REF_DATE=2026-10-31',
      warnings: [
        ...(duplicatePairs ? [`当前快照存在 ${duplicatePairs} 条重复员工×技能记录，保留源行并按人去重统计覆盖。`] : []),
        ...(preHireSnapshots ? [`当前技能快照有 ${preHireSnapshots} 条日期早于当前 hire_date，源行保留；需核查再入职或生成时序。`] : []),
        '项目跨域语义审计提示部分状态链与主数据不一致；本页以PPL01当前状态为人口口径，不声称全库已校准。'
      ] },
    population: { total: tables.employees.length, active: people.length,
      terminated: tables.employees.filter(e => e.emp_status === '已离职').length,
      excludedOther: tables.employees.length - people.length - tables.employees.filter(e => e.emp_status === '已离职').length,
      activeStatuses: countBy(active, 'emp_status') },
    summary: { people: people.length, withSkills: people.filter(p => p.skillCount > 0).length,
      withCertifiedSkills: people.filter(p => p.certifiedSkillCount > 0).length,
      withoutSkills: people.filter(p => !p.skillCount).length,
      withAssessments: assessmentEmployees.size, snapshotRecords: currentSnapshots.length,
      assessmentRecords: assessments.length, skillDefinitions: skills.length,
      coverage: { certified: coverage.certified || 0, recorded: coverage.recorded || 0, missing: coverage.missing || 0 } },
    departments, skills, people, jobProfiles
  };
}
