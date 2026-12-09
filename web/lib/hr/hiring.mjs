// hr/hiring —— 校招/社招/内推漏斗 + 岗位供给 + AI 动态岗位（任务变则岗位变）。
export function funnel(cdb) {
  // stage 是"当前所处阶段"；真实漏斗看"进入该阶段及以后"的累计
  const stages = ['applied', 'screened', 'interview', 'offer', 'hired'];
  const rows = cdb.prepare('SELECT stage, COUNT(*) c FROM candidate GROUP BY stage').all();
  const by = Object.fromEntries(rows.map((r) => [r.stage, r.c]));
  const total = rows.reduce((n, r) => n + r.c, 0);
  const rejected = by.rejected || 0;
  const entered = (idx) => stages.slice(idx).reduce((n, s) => n + (by[s] || 0), 0);
  const hired = by.hired || 0;
  return {
    total, rejected,
    stages: stages.map((s, idx) => { const n = entered(idx); return { stage: s, count: n, rate: total ? +(n / total).toFixed(3) : 0 }; }),
    offerAcceptRate: (() => { const o = cdb.prepare("SELECT status, COUNT(*) c FROM offer GROUP BY status").all(); const m = Object.fromEntries(o.map((x) => [x.status, x.c])); const issued = (m.issued || 0) + (m.accepted || 0) + (m.declined || 0); return issued ? +(((m.accepted || 0) + (m.hired || 0)) / issued).toFixed(3) : 0; })(),
    hired,
  };
}

export function campus(cdb) {
  const events = cdb.prepare('SELECT school, city, channel, applicants, offers, event_date FROM campus_event ORDER BY applicants DESC LIMIT 10').all();
  const total = cdb.prepare('SELECT COUNT(*) c FROM campus_candidate').get().c;
  const hired = cdb.prepare("SELECT COUNT(*) c FROM campus_candidate WHERE stage='hired'").get().c;
  const bySchool = cdb.prepare('SELECT school, COUNT(*) c FROM campus_candidate GROUP BY school ORDER BY c DESC LIMIT 8').all();
  return { events, candidates: total, hired, conversion: total ? +(hired / total).toFixed(3) : 0, bySchool };
}

export function referral(cdb) {
  const rows = cdb.prepare("SELECT status, COUNT(*) c FROM referral GROUP BY status").all();
  const total = rows.reduce((n, r) => n + r.c, 0);
  const hired = rows.find((r) => r.status === 'hired')?.c || 0;
  const reward = cdb.prepare("SELECT ROUND(SUM(reward),2) s FROM referral WHERE status='hired'").get().s || 0;
  return { total, hired, conversion: total ? +(hired / total).toFixed(3) : 0, rewardPaid: reward, byStatus: rows };
}

export function positions(cdb, { limit = 20 } = {}) {
  return cdb.prepare(`SELECT j.id, j.title, j.family, j.level, j.headcount, j.status, o.name org,
      (SELECT COUNT(*) FROM candidate c JOIN requisition r ON r.req_id=c.req_id WHERE r.org_id=j.org_id) applicants
    FROM job_position j LEFT JOIN org_unit o ON o.id=j.org_id ORDER BY j.headcount DESC LIMIT ?`).all(limit);
}

/** AI 动态岗位：任务组合 → 能力 → 岗位；给出每月演化。 */
export function aiRoles(cdb) {
  const roles = cdb.prepare('SELECT * FROM ai_dynamic_role').all();
  const snaps = cdb.prepare('SELECT * FROM ai_role_snapshot ORDER BY period').all();
  const byPeriod = {};
  for (const s of snaps) { byPeriod[s.period] = byPeriod[s.period] || []; byPeriod[s.period].push({ role: s.role_key, ai: s.headcount_ai, human: s.headcount_human, note: s.note }); }
  return { roles, periods: Object.keys(byPeriod).sort(), snapshots: byPeriod };
}

/** "新岗位模式"：按任务组合生成岗位，而不是按部门固定编制。 */
export function proposeDynamicRole({ taskMix }) {
  const caps = new Set();
  for (const t of Object.keys(taskMix)) {
    const c = { '接口开发': ['Go/Python', '契约测试'], '数据管道': ['SQL', '质量校验'], '模型微调': ['PyTorch', '评测'], '故障修复': ['排障', '可观测性'], '内容审核': ['合规', '品牌口径'], '对账核销': ['对账', '差异定位'] }[t];
    if (c) c.forEach((x) => caps.add(x));
  }
  const total = Object.values(taskMix).reduce((n, v) => n + v, 0) || 1;
  const top = Object.entries(taskMix).sort((a, b) => b[1] - a[1])[0];
  return {
    title: `AI ${top[0]} 工程师（任务绑定）`,
    capabilities: [...caps],
    sourceTasks: Object.keys(taskMix),
    autonomy: total > 40 ? 'L2' : 'L1',
    note: '岗位随任务组合变化：任务退出则该岗位自动收编，不新增固定编制',
  };
}
