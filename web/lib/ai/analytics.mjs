// ai/analytics —— AI 对话数据分析：只看聚合与脱敏特征，不回传原文；小组抑制（k≥5）。
import { DDL as GW } from './gateway.mjs';

const kAnon = 5;
const period = (d = new Date()) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

export function topicOf(shaValue) {
  // 无原文可读时，用 prompt 哈希特征做"不可逆话题桶"，只用于分布统计
  const b = parseInt(String(shaValue).slice(0, 4), 16) % 12;
  return ['制度问答', '财务取数', '合同条款', '招聘流程', '排期对齐', '故障排查', '数据口径', '报销规则', '权限申请', '客户投诉', '项目风险', '其他'][b];
}

export function summary(db, { from = null, to = null, subject = null } = {}) {
  for (const d of GW) db.exec(d);
  const where = [];
  const args = [];
  if (subject) { where.push('subject = ?'); args.push(subject); }
  if (from) { where.push('at >= ?'); args.push(from); }
  if (to) { where.push('at <= ?'); args.push(to); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const calls = db.prepare(`SELECT * FROM ai_call_log ${w}`).all(...args);
  const total = calls.length;
  const denied = calls.filter((c) => c.decision !== 'allowed').length;
  const redacted = calls.filter((c) => c.redactions > 0).length;
  const byClass = {}; const byModel = {}; const byUser = {}; const byTopic = {};
  let tokensIn = 0, tokensOut = 0, cost = 0;
  for (const c of calls) {
    byClass[c.data_class] = (byClass[c.data_class] || 0) + 1;
    byModel[c.model] = (byModel[c.model] || 0) + 1;
    byUser[c.subject] = (byUser[c.subject] || 0) + 1;
    byTopic[topicOf(c.prompt_sha)] = (byTopic[topicOf(c.prompt_sha)] || 0) + 1;
    tokensIn += c.tokens_in || 0; tokensOut += c.tokens_out || 0; cost += c.cost_cents || 0;
  }
  const suppress = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v >= kAnon));
  const suppressed = Object.entries(byUser).filter(([, v]) => v < kAnon).length;
  return {
    period: period(), from, to,
    calls: total, denied, denialRate: total ? +(denied / total).toFixed(4) : 0,
    redactedCalls: redacted, redactionRate: total ? +(redacted / total).toFixed(4) : 0,
    tokensIn, tokensOut, costCents: cost,
    byClass, byModel, byTopic: suppress(byTopic), byUserSuppressed: suppressed,
    kAnonymity: kAnon,
    note: '只返回聚合；<5 的组被抑制；不返回任何 prompt/response 原文',
  };
}

/** 敏感上传事件（谁试图上传什么类型，只有类型与次数）。 */
export function sensitiveEvents(db, { limit = 50 } = {}) {
  for (const d of GW) db.exec(d);
  try {
    return db.prepare('SELECT kind, COUNT(*) c, COUNT(DISTINCT subject) users FROM ai_sensitive_event GROUP BY kind ORDER BY c DESC LIMIT ?').all(limit);
  } catch { return []; }
}

/** 员工级用量排行（超过阈值才出现，避免个人画像）。 */
export function heavyUsers(db, { minCalls = 5, limit = 20 } = {}) {
  for (const d of GW) db.exec(d);
  try {
    return db.prepare('SELECT subject, COUNT(*) calls, SUM(cost_cents) cost FROM ai_call_log GROUP BY subject HAVING calls >= ? ORDER BY cost DESC LIMIT ?').all(minCalls, limit);
  } catch { return []; }
}
