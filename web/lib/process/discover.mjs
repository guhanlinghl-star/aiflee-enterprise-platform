// process/discover —— 从 action_run 事件日志自动发现流程（AS-IS）：DFG、变体、耗时。
// 不依赖 PM4Py：先给出可核对的最小发现结果，PM4Py 可作后续独立进程补充。
export function buildLog(db, { since, source = 'audit' } = {}) {
  // 优先用审计链（每次写入必记），退回 action_run（业务动作）
  let rows = [];
  if (source === 'audit') {
    rows = db.prepare(`SELECT id, action, object_type, object_id, actor, '' AS state, at AS created_at
      FROM audit_log ${since ? "WHERE at >= '" + since + "'" : ''} ORDER BY object_id, at`).all();
  }
  if (!rows.length) {
    rows = db.prepare(`SELECT id, action, object_type, object_id, actor, state, created_at
      FROM action_run ${since ? "WHERE created_at >= '" + since + "'" : ''} ORDER BY object_id, created_at`).all();
  }
  const cases = new Map();
  for (const r of rows) {
    const key = r.object_type + ':' + r.object_id;
    if (!cases.has(key)) cases.set(key, { caseId: key, objectType: r.object_type, events: [] });
    cases.get(key).events.push({ action: r.action, actor: r.actor, at: r.created_at, state: r.state });
  }
  return [...cases.values()];
}

/** 直接跟随图（DFG）：节点=动作，边=相邻发生次数。 */
export function discover(log) {
  const nodes = new Map();
  const edges = new Map();
  const variants = new Map();
  let events = 0;
  const durations = [];
  for (const c of log) {
    events += c.events.length;
    const seq = c.events.map((e) => e.action);
    variants.set(seq.join(' → '), (variants.get(seq.join(' → ')) || 0) + 1);
    for (const e of c.events) nodes.set(e.action, (nodes.get(e.action) || 0) + 1);
    for (let i = 0; i < seq.length - 1; i++) {
      const k = seq[i] + '\u0000' + seq[i + 1];
      edges.set(k, (edges.get(k) || 0) + 1);
    }
    if (c.events.length >= 2) {
      const t0 = new Date(c.events[0].at).getTime();
      const t1 = new Date(c.events.at(-1).at).getTime();
      if (Number.isFinite(t0) && Number.isFinite(t1)) durations.push(t1 - t0);
    }
  }
  const nodeList = [...nodes.entries()].map(([id, count], i) => ({ id, label: id, count, layer: i }));
  const edgeList = [...edges.entries()].map(([k, count]) => { const [from, to] = k.split('\u0000'); return { from, to, count }; });
  const topVariants = [...variants.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([seq, count]) => ({ seq, count }));
  return {
    summary: {
      cases: log.length, events, activities: nodes.size, edges: edgeList.length,
      variants: variants.size,
      avgCaseLength: +(events / Math.max(1, log.length)).toFixed(2),
      avgDurationHours: durations.length ? +(durations.reduce((n, x) => n + x, 0) / durations.length / 3600000).toFixed(2) : null
    },
    nodes: nodeList, edges: edgeList, topVariants
  };
}

/** 偏差：实际路径与期望路径（定义的动作序列）比对。 */
export function conformance(log, expectedSeq) {
  let ok = 0, dev = 0;
  const deviations = [];
  for (const c of log) {
    const seq = c.events.map((e) => e.action);
    const isOk = seq.length === expectedSeq.length && seq.every((a, i) => a === expectedSeq[i]);
    if (isOk) { ok++; continue; }
    dev++;
    deviations.push({ caseId: c.caseId, actual: seq, expected: expectedSeq });
  }
  return { cases: log.length, conforming: ok, deviating: dev, fitness: +(ok / Math.max(1, log.length)).toFixed(4), deviations: deviations.slice(0, 10) };
}
