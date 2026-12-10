// hr/talent —— 人才与组织洞察：技能供需、团队画像、继任、AI 组队、工时估算。
import { DatabaseSync } from 'node:sqlite';

const MEM = {};

/** 技能供给（按标签）与稀缺度。 */
export function skillSupply(cdb, { limit = 20 } = {}) {
  return cdb.prepare(`SELECT t.id, t.name, t.category, t.rarity, COUNT(s.employee_id) holders,
    ROUND(AVG(s.level),2) avg_level FROM skill_tag t LEFT JOIN employee_skill s ON s.skill_id=t.id
    GROUP BY t.id ORDER BY holders ASC, t.rarity DESC LIMIT ?`).all(limit);
}

/** 团队画像：规模、技能多样性、心理构成、风险。 */
export function teamProfiles(cdb, { limit = 20 } = {}) {
  return cdb.prepare(`SELECT t.org_id, t.size, t.avg_tenure_years, t.skill_diversity, t.psych_mix, t.risk_index, o.name
    FROM team_insight t LEFT JOIN org_unit o ON o.id=t.org_id ORDER BY t.size DESC LIMIT ?`).all(limit);
}

/** 管理者画像：跨度、团队规模、流失、敬业、决策与授权。 */
export function managerProfiles(cdb, { limit = 20 } = {}) {
  return cdb.prepare(`SELECT m.*, e.name FROM manager_profile m LEFT JOIN employee e ON e.employee_id=m.employee_id
    ORDER BY m.team_size DESC LIMIT ?`).all(limit);
}

/** 心理构成分布（公司级，仅聚合）。 */
export function psychDistribution(cdb) {
  const one = (col) => cdb.prepare(`SELECT ${col} k, COUNT(*) c FROM employee_psych GROUP BY ${col} ORDER BY c DESC`).all();
  return { mbti: one('mbti'), blood: one('blood'), zodiac: one('zodiac'), disc: one('disc'), chronotype: one('chronotype') };
}

/**
 * AI 组队：给定所需技能与人数，按 匹配度 × 可用度 × 成本 打分。
 * 可用度来自工时/项目负载（简化：技能等级越高越可派）。
 */
export function assembleTeam(cdb, { skills = [], size = 5, maxCostPerHour = 600 } = {}) {
  if (!skills.length) throw Object.assign(new Error('至少给一个技能'), { code: 422 });
  const placeholders = skills.map(() => '?').join(',');
  const rows = cdb.prepare(`SELECT e.employee_id, e.name, e.org_id, COUNT(s.skill_id) matched,
      ROUND(AVG(s.level),2) avg_level, GROUP_CONCAT(t.name, '/') skill_names
    FROM employee e JOIN employee_skill s ON s.employee_id=e.employee_id JOIN skill_tag t ON t.id=s.skill_id
    WHERE s.skill_id IN (${placeholders}) GROUP BY e.employee_id ORDER BY matched DESC, avg_level DESC LIMIT 200`).all(...skills);
  const scored = rows.map((r) => {
    const match = Math.min(1, (r.matched / skills.length) * 0.6 + (r.avg_level / 5) * 0.4);
    const cost = Math.round(200 + (r.avg_level || 1) * 60);
    const score = +(match * 0.7 + (1 - cost / maxCostPerHour) * 0.3).toFixed(3);
    return { ...r, match: +match.toFixed(3), costPerHour: cost, score };
  }).filter((x) => x.costPerHour <= maxCostPerHour).sort((a, b) => b.score - a.score);
  const team = scored.slice(0, size);
  return {
    requested: skills, size,
    team,
    coverage: +((new Set(team.flatMap((t) => t.skill_names.split('/'))).size) / Math.max(1, skills.length)).toFixed(2),
    avgScore: team.length ? +(team.reduce((n, t) => n + t.score, 0) / team.length).toFixed(3) : 0,
    hourlyCost: team.reduce((n, t) => n + t.costPerHour, 0),
  };
}

/** 工时估算：按 任务类型 × 复杂度 的历史中位数/分位，给出估算与置信区间。 */
export function estimateHours(cdb, { taskType, complexity }) {
  const rows = cdb.prepare(`SELECT actual_hours FROM work_estimate WHERE task_type=? AND complexity=?`).all(taskType, complexity).map((r) => r.actual_hours).sort((a, b) => a - b);
  if (!rows.length) throw Object.assign(new Error('没有该组合的历史数据'), { code: 404 });
  const q = (p) => rows[Math.min(rows.length - 1, Math.floor(p * rows.length))];
  const median = q(0.5), p10 = q(0.1), p90 = q(0.9);
  const devRows = cdb.prepare('SELECT AVG(ABS(deviation)) a FROM work_estimate WHERE task_type=?').get(taskType).a || 0.2;
  return { taskType, complexity, samples: rows.length, p10, median, p90, estimate: +median.toFixed(1), historicalDeviation: +Number(devRows).toFixed(3) };
}

/** 估算准确度：按任务类型统计偏差。 */
export function estimateAccuracy(cdb) {
  return cdb.prepare(`SELECT task_type, COUNT(*) n, ROUND(AVG(deviation),3) avg_dev, ROUND(AVG(ABS(deviation)),3) mape
    FROM work_estimate GROUP BY task_type ORDER BY mape ASC`).all();
}

/** 项目经验画像：员工参与过的项目、角色、结果。 */
export function experienceOf(cdb, employeeId) {
  return cdb.prepare(`SELECT x.project_id, p.name project, x.role, x.months, x.outcome, x.tech_stack
    FROM project_experience x LEFT JOIN co_project_initiative p ON p.project_id=x.project_id
    WHERE x.employee_id=? ORDER BY x.months DESC LIMIT 20`).all(employeeId);
}

/** 战略沙盘数据：事业部 → 战役 → 团队 → 风险。 */
export function strategyMap(cdb) {
  const projects = cdb.prepare(`SELECT project_id, name, direction, owner, budget, started_at, ended_at, status, kpi FROM co_project_initiative ORDER BY budget DESC`).all();
  const teams = cdb.prepare(`SELECT t.org_id, o.name, t.size, t.skill_diversity, t.risk_index, t.psych_mix FROM team_insight t LEFT JOIN org_unit o ON o.id=t.org_id ORDER BY t.size DESC LIMIT 40`).all();
  const risks = cdb.prepare(`SELECT project_id, kind, level, COUNT(*) c FROM co_risk GROUP BY project_id, kind, level`).all();
  const wbs = cdb.prepare(`SELECT project_id, COUNT(*) total, SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) done FROM co_wbs GROUP BY project_id`).all();
  const byStatus = projects.reduce((acc, p) => ((acc[p.status] = (acc[p.status] || 0) + 1), acc), {});
  return { projects, teams, risks, wbs, byStatus, totalBudget: projects.reduce((n, p) => n + p.budget, 0) };
}

export function openCompanyDb(path) { return new DatabaseSync(path, { readOnly: true }); }
