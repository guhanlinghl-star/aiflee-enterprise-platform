// 组织架构/人员组成/人员组织事件：实际模拟 CSV，严格区分当前人口与历史记录。
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildTalentData } from './talent-data.mjs';

const CSV_DIR = new URL('../../output/sim_data/csv/', import.meta.url);
const FILES = {
  organizations: 'ORG02_dim_org_unit.csv', employees: 'PPL01_dim_employee.csv',
  positions: 'ORG07_dim_position.csv', employment: 'PPL09_fact_employment.csv',
  changes: 'PPL10_fact_job_change.csv', statuses: 'PPL18_fact_employee_status_history.csv',
  projects: 'PRJ01_dim_project.csv', members: 'PRJ08_fact_project_member.csv',
  assessments: 'POP20_fact_skill_assessment.csv',
};
const EVENT_LIMIT_PER_TYPE = 120;
const pick = (row, fields) => Object.fromEntries(fields.map((field) => [field, row[field] ?? null]));
const countBy = (rows, field) => rows.reduce((out, row) => { const key = row[field] || '未知'; out[key] = (out[key] || 0) + 1; return out; }, {});
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '');

function parseCSV(text) {
  const records = []; let row = [], value = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; }
      else if (quoted || value === '') quoted = !quoted;
      else value += c;
    } else if (c === ',' && !quoted) { row.push(value); value = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(value); if (row.some((v) => v !== '')) records.push(row); row = []; value = '';
    } else value += c;
  }
  if (quoted) throw new Error('Organization CSV has an unclosed quoted field');
  if (value !== '' || row.length) { row.push(value); records.push(row); }
  const headers = records.shift() || [];
  if (new Set(headers).size !== headers.length) throw new Error('Organization CSV has duplicate field names');
  return records.map((values, i) => {
    if (values.length !== headers.length) throw new Error(`Organization CSV row ${i + 2}: expected ${headers.length} fields, got ${values.length}`);
    return Object.fromEntries(headers.map((key, j) => [key, values[j]]));
  });
}

export async function buildOrganizationGraph() {
  const [talent, tables] = await Promise.all([
    buildTalentData(),
    Promise.all(Object.entries(FILES).map(async ([key, file]) => [key, parseCSV(await readFile(new URL(file, CSV_DIR), 'utf8'))])).then(Object.fromEntries),
  ]);
  const asOf = talent.meta.asOf;
  const warnings = [...talent.meta.warnings];
  const orgMap = new Map(tables.organizations.map((o) => [o.org_id, o]));
  const employeeMap = new Map(tables.employees.map((p) => [p.emp_id, p]));
  const positionMap = new Map(tables.positions.map((p) => [p.position_id, p]));
  const projectMap = new Map(tables.projects.map((p) => [p.project_code, p]));
  const skillMap = new Map(talent.skills.map((s) => [s.code, s]));
  const ancestors = new Map();
  for (const org of tables.organizations) {
    const path = []; const seen = new Set(); let current = org.org_id;
    while (current) {
      if (seen.has(current)) { warnings.push(`ORG02 组织父链存在循环：${org.org_id} → ${current}`); break; }
      seen.add(current);
      if (!orgMap.has(current)) { warnings.push(`ORG02 ${org.org_id} 父组织 ${current} 未匹配。`); break; }
      path.unshift(current); current = orgMap.get(current).parent_org_id;
    }
    ancestors.set(org.org_id, path);
  }
  const direct = new Map(), aggregate = new Map();
  for (const org of tables.organizations) { direct.set(org.org_id, []); aggregate.set(org.org_id, []); }
  for (const person of talent.people) {
    if (!direct.has(person.departmentId)) { warnings.push(`PPL01 ${person.id} 组织 ${person.departmentId} 未匹配。`); continue; }
    direct.get(person.departmentId).push(person);
    for (const id of ancestors.get(person.departmentId)) aggregate.get(id).push(person);
  }
  const orgRef = (id) => id ? { id, name: orgMap.get(id)?.org_name || id, path: orgMap.get(id)?.org_full_path || null, matched: orgMap.has(id) } : null;
  const positionRef = (id) => id ? { id, name: positionMap.get(id)?.position_name || id, organizationId: positionMap.get(id)?.org_id || null, matched: positionMap.has(id) } : null;
  const projectRef = (id) => id ? { id, name: projectMap.get(id)?.project_name || id, organization: orgRef(projectMap.get(id)?.org_id), matched: projectMap.has(id) } : null;
  const personRef = (id) => {
    const person = employeeMap.get(id);
    return id ? { id, employeeNo: person?.emp_no || null, simulated: true, matched: !!person, currentStatus: person?.emp_status || null, currentOrganization: orgRef(person?.org_id), currentPosition: positionRef(person?.position_id), currentGrade: person?.grade_code || null, contextRule: 'PPL01 当前主数据，不等于历史事件当时状态' } : null;
  };
  const nodes = tables.organizations.map((org) => ({
    id: org.org_id, label: org.org_name, name: org.org_name, type: 'organization', organizationType: org.org_type,
    parentId: org.parent_org_id || null, path: org.org_full_path,
    pathIds: ancestors.get(org.org_id), recordedPathIds: (org.org_full_path_id || '').split('/').filter(Boolean),
    level: Number(org.org_level), status: org.org_status, function: org.org_function,
    directCount: direct.get(org.org_id).length, aggregateCount: aggregate.get(org.org_id).length,
    sourceCurrentCount: org.current_headcount === '' ? null : Number(org.current_headcount),
    sourceApprovedCount: org.approved_headcount === '' ? null : Number(org.approved_headcount),
    sourceIsRollup: org.is_rollup === '1',
    source: { table: 'ORG02', path: 'output/sim_data/csv/' + FILES.organizations, fields: ['org_id', 'org_name', 'parent_org_id', 'org_full_path', 'org_full_path_id', 'org_level', 'current_headcount', 'approved_headcount', 'is_rollup'] },
  }));
  for (const node of nodes) {
    if (node.pathIds.join('/') !== node.recordedPathIds.join('/')) warnings.push(`ORG02 ${node.id} 父链与 org_full_path_id 不一致；聚合人数采用真实 parent_org_id 父链。`);
  }
  const edges = nodes.filter((n) => n.parentId && orgMap.has(n.parentId)).map((n) => ({ source: n.parentId, target: n.id, label: '下属组织', type: 'parent-child', sourceTable: 'ORG02', sourceField: 'parent_org_id' }));
  const people = talent.people.map((p) => ({
    id: p.id, employeeNo: p.employeeNo, simulated: true, status: p.status,
    organizationId: p.departmentId, positionId: p.positionId, position: p.position, grade: p.grade,
    skillCount: p.skillCount, certifiedSkillCount: p.certifiedSkillCount, coverage: p.coverage,
    skillCodes: [...new Set(p.skills.map((s) => s.code))],
  }));
  const workforce = {
    total: people.length, population: talent.population, byGrade: countBy(people, 'grade'),
    byStatus: countBy(people, 'status'), allRecordedStatuses: countBy(tables.employees, 'emp_status'),
    byOrganization: nodes.map((n) => ({ id: n.id, name: n.name, path: n.path, parentId: n.parentId,
      directCount: n.directCount, aggregateCount: n.aggregateCount,
      directGrades: countBy(direct.get(n.id), 'grade'), aggregateGrades: countBy(aggregate.get(n.id), 'grade'),
      directStatuses: countBy(direct.get(n.id), 'status'), aggregateStatuses: countBy(aggregate.get(n.id), 'status'),
      withSkills: aggregate.get(n.id).filter((p) => p.skillCount > 0).length,
      withCertifiedSkills: aggregate.get(n.id).filter((p) => p.certifiedSkillCount > 0).length,
    })),
    positions: talent.jobProfiles.map((p) => pick(p, ['id', 'name', 'departmentId', 'people', 'grade'])),
    skillAsOf: talent.meta.skillAsOf, skillDefinitions: talent.skills.length,
    skills: talent.skills.map((s) => pick(s, ['code', 'name', 'category', 'people', 'certifiedPeople'])), people,
    countRule: 'directCount=当前在职员工直接组织；aggregateCount=沿ORG02 parent_org_id父链包含子组织的去重人数；不可将所有层级aggregateCount相加。',
  };

  const employmentByPerson = new Map();
  for (const row of tables.employment) {
    if (!employmentByPerson.has(row.emp_id)) employmentByPerson.set(row.emp_id, []);
    employmentByPerson.get(row.emp_id).push(row);
  }
  // 历史组织/岗位只从有效期覆盖事件日的任职记录关联，不以当前组织替代。
  const historicalContext = (empId, date) => {
    const candidates = (employmentByPerson.get(empId) || []).filter((r) => validDate(r.start_date) && r.start_date <= date && (!r.expire_date || r.expire_date >= date)).sort((a, b) => b.start_date.localeCompare(a.start_date) || a.employment_id.localeCompare(b.employment_id));
    const row = candidates[0];
    return {
      organization: row ? orgRef(row.org_id) : null, position: row ? positionRef(row.position_id) : null,
      grade: row?.grade_code || null,
      contextSource: row ? { table: 'PPL09', recordId: row.employment_id, path: 'output/sim_data/csv/' + FILES.employment, fields: pick(row, ['employment_id', 'emp_id', 'start_date', 'expire_date', 'org_id', 'position_id', 'grade_code']) } : null,
      contextWarnings: candidates.length === 0 ? ['事件日期没有匹配任职切片，历史组织/岗位保持空。'] : candidates.length > 1 ? [`事件日期有 ${candidates.length} 条任职切片覆盖；按 start_date 最新、employment_id 排序选取，不推断主职。`] : [],
    };
  };
  const source = (key, row, idField, dateField, fields) => ({ table: FILES[key].split('_')[0], path: 'output/sim_data/csv/' + FILES[key], recordId: row[idField], dateField, fields: pick(row, fields) });
  const candidates = new Map();
  const omitted = { invalidDate: 0, afterAsOf: 0, unresolvedPerson: 0 };
  const offer = (event) => {
    if (!validDate(event.date)) { omitted.invalidDate++; return; }
    if (event.date > asOf) { omitted.afterAsOf++; return; }
    if (!event.person?.matched) omitted.unresolvedPerson++;
    if (!candidates.has(event.type)) candidates.set(event.type, []);
    candidates.get(event.type).push(event);
  };
  for (const row of tables.changes) {
    offer({ id: 'PPL10:' + row.change_id, type: 'job-change', date: row.effective_date,
      label: `${row.change_type} · ${row.emp_id}`, subtype: row.change_type,
      person: personRef(row.emp_id), organization: orgRef(row.after_org_id || row.before_org_id),
      position: positionRef(row.after_position_id || row.before_position_id), project: null,
      before: { organization: orgRef(row.before_org_id), position: positionRef(row.before_position_id), grade: row.before_grade_code || null },
      after: { organization: orgRef(row.after_org_id), position: positionRef(row.after_position_id), grade: row.after_grade_code || null },
      recordedReason: row.change_reason || null, approvalStatus: row.approval_status,
      dates: pick(row, ['apply_date', 'approve_date', 'effective_date']),
      source: source('changes', row, 'change_id', 'effective_date', ['change_id', 'emp_id', 'change_type', 'change_reason', 'apply_date', 'approve_date', 'effective_date', 'before_org_id', 'after_org_id', 'before_position_id', 'after_position_id', 'before_grade_code', 'after_grade_code', 'approval_status']),
      evidenceBoundary: '前后组织/岗位/职级及原因均为源记录；未将异动解释为能力或业务因果。',
    });
  }
  const changeIds = new Set(tables.changes.map((r) => r.change_id));
  for (const row of tables.statuses) {
    const context = historicalContext(row.emp_id, row.effective_date);
    offer({ id: 'PPL18:' + row.status_change_id, type: 'status-change', date: row.effective_date,
      label: `${row.from_status} → ${row.to_status} · ${row.emp_id}`, person: personRef(row.emp_id),
      ...context, project: null, before: { status: row.from_status }, after: { status: row.to_status }, recordedReason: row.change_reason || null,
      relatedRecord: row.related_change_id ? { table: 'PPL10', id: row.related_change_id, matched: changeIds.has(row.related_change_id), basis: '源 related_change_id 精确匹配，未按日期/人员猜测异动ID' } : null,
      source: source('statuses', row, 'status_change_id', 'effective_date', ['status_change_id', 'emp_id', 'from_status', 'to_status', 'effective_date', 'change_reason', 'related_change_id']),
      evidenceBoundary: '状态链是历史源记录，不覆盖PPL01当前人口口径；可能存在源语义不一致。',
    });
  }
  for (const row of tables.members) {
    for (const [type, dateField, label] of [['project-join', 'join_date', '项目入场'], ['project-leave', 'actual_leave_date', '项目实际离场']]) {
      if (!row[dateField]) continue;
      const context = historicalContext(row.emp_id, row[dateField]);
      offer({ id: `PRJ08:${row.member_period_id}:${type}`, type, date: row[dateField], label: `${label} · ${row.emp_id} · ${row.project_code}`,
        person: personRef(row.emp_id), ...context, project: projectRef(row.project_code),
        recordedReason: row.join_leave_reason || null, roleCode: row.role_code, memberStatus: row.member_status,
        dates: pick(row, ['join_date', 'planned_leave_date', 'actual_leave_date']),
        source: source('members', row, 'member_period_id', dateField, ['member_period_id', 'emp_id', 'project_code', 'role_code', 'join_date', 'planned_leave_date', 'actual_leave_date', 'member_status', 'join_leave_reason', 'job_grade_at_join']),
        evidenceBoundary: '仅以join_date/actual_leave_date生成事件；planned_leave_date不是已发生事件。join_leave_reason为整条成员记录原因，不自动判断为入场或离场的单独原因。',
      });
    }
  }
  for (const row of tables.assessments) {
    const context = historicalContext(row.emp_id, row.assess_date);
    offer({ id: 'POP20:' + row.skill_assess_id, type: 'skill-assessment', date: row.assess_date,
      label: `${row.assess_scenario} · ${skillMap.get(row.skill_code)?.name || row.skill_code} · ${row.emp_id}`,
      person: personRef(row.emp_id), ...context, project: null,
      skill: { code: row.skill_code, name: skillMap.get(row.skill_code)?.name || row.skill_code, category: skillMap.get(row.skill_code)?.category || null },
      before: { level: row.level_before || null }, after: { level: row.level_after || null },
      assessment: pick(row, ['assess_scenario', 'assess_method', 'assess_score', 'assess_conclusion', 'affects_level']),
      source: source('assessments', row, 'skill_assess_id', 'assess_date', ['skill_assess_id', 'emp_id', 'skill_code', 'assess_date', 'assess_scenario', 'assess_method', 'level_before', 'level_after', 'assess_score', 'assess_conclusion', 'affects_level']),
      evidenceBoundary: 'level_before/level_after为单条评估记录字段，不是经校准的双期能力变化；源表没有project_code，project保持null。',
    });
  }
  const events = [];
  const eventCounts = {};
  for (const [type, list] of candidates) {
    list.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const selected = list.slice(0, EVENT_LIMIT_PER_TYPE);
    eventCounts[type] = { available: list.length, displayed: selected.length, earliestAvailable: list.at(-1)?.date || null, latestAvailable: list[0]?.date || null };
    events.push(...selected);
  }
  events.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  // 仅连接已返回事件的同人时间序列；时间相邻不代表因果或审批关联。
  const byPerson = new Map();
  for (const event of events) {
    if (!byPerson.has(event.person.id)) byPerson.set(event.person.id, []);
    byPerson.get(event.person.id).push(event);
  }
  for (const list of byPerson.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    list.forEach((event, i) => { event.timeline = { previousId: list[i - 1]?.id || null, nextId: list[i + 1]?.id || null, scope: '仅已返回事件', relation: '同人时间相邻记录，非因果' }; });
  }
  const eventQuality = {
    scope: '已返回事件',
    missingHistoricalContext: events.filter((e) => e.type !== 'job-change' && !e.contextSource).length,
    ambiguousHistoricalContext: events.filter((e) => e.contextWarnings?.some((w) => w.includes('条任职切片覆盖'))).length,
    unresolvedRelatedChange: events.filter((e) => e.relatedRecord && !e.relatedRecord.matched).length,
    unmatchedPeople: events.filter((e) => !e.person?.matched).length,
    unmatchedOrganizations: events.filter((e) => e.organization && !e.organization.matched).length,
    unmatchedPositions: events.filter((e) => e.position && !e.position.matched).length,
    unmatchedProjects: events.filter((e) => e.project && !e.project.matched).length,
  };
  if (eventQuality.missingHistoricalContext) warnings.push(`已返回事件中 ${eventQuality.missingHistoricalContext} 条无法匹配历史任职切片，组织/岗位保留空。`);
  if (eventQuality.ambiguousHistoricalContext) warnings.push(`已返回事件中 ${eventQuality.ambiguousHistoricalContext} 条有多个任职切片覆盖；请查看 contextWarnings。`);
  if (eventQuality.unresolvedRelatedChange) warnings.push(`已返回状态事件中 ${eventQuality.unresolvedRelatedChange} 条 related_change_id 无法精确匹配PPL10，不按时间或人员猜测关联。`);
  return {
    organization: { nodes, edges, roots: nodes.filter((n) => !n.parentId).map((n) => n.id) },
    workforce, events,
    meta: { schemaVersion: '1.0', company: talent.meta.company, asOf, simulated: true,
      generatedAt: new Date().toISOString(), populationRule: talent.meta.populationRule,
      skillAsOf: talent.meta.skillAsOf, organizationCount: nodes.length, organizationEdgeCount: edges.length,
      activePeople: people.length, directCountSum: nodes.reduce((n, o) => n + o.directCount, 0),
      rootAggregateCount: nodes.filter((n) => !n.parentId).reduce((n, o) => n + o.aggregateCount, 0),
      sources: [...new Map([
        ...Object.entries(FILES).map(([key, file]) => ({ key, table: file.split('_')[0], path: 'output/sim_data/csv/' + file, rows: tables[key].length })),
        ...talent.meta.sources.map((s) => ({ ...s, table: s.path.split('/').at(-1).split('_')[0], via: 'buildTalentData' })),
      ].map((s) => [s.path, s])).values()],
      reusedBuilder: 'web/lib/talent-data.mjs#buildTalentData',
      eventSelection: { limitPerType: EVENT_LIMIT_PER_TYPE, rule: '按真实事件日期≤asOf；每类型最新120条，日期相同按ID；含当前在职及历史离职人员，非全量事件导出。', counts: eventCounts, omitted },
      eventQuality,
      historicalContextRule: 'PPL10使用其before/after明确字段；其余事件按PPL09任职有效期关联。没有历史切片时保留null；current*仅为当前主数据。',
      privacy: '只输出虚构工号/组织/岗位/职级/技能/事件状态；不返回姓名、证件、电话、邮箱、地址、薪资或操作者信息。',
      evidenceBoundary: '实际项目模拟记录，不推断因果；状态链、异动、任职及当前主数据可能未完全校准。事件关联只能说明记录关系，不能证明真实业务结果。',
      warnings: [...new Set(warnings)],
      csvDirectory: fileURLToPath(CSV_DIR),
    },
  };
}
