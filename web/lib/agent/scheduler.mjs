// agent/scheduler —— 轻量调度：内存队列 + 到期执行 + 失败重试上限；重启后不持久（持久化留给 Temporal 一类）。
export function createScheduler({ now = () => Date.now() } = {}) {
  const jobs = [];
  return {
    add({ id, at, run, maxRetries = 1 }) { jobs.push({ id, at, run, tries: 0, maxRetries, state: 'pending' }); return id; },
    async tick() {
      const t = now();
      const due = jobs.filter((j) => j.state === 'pending' && j.at <= t);
      for (const j of due) {
        j.tries++;
        try { await j.run(); j.state = 'done'; }
        catch (e) { j.state = j.tries > j.maxRetries ? 'failed' : 'pending'; j.at = t + 1000; j.error = String(e.message || e); }
      }
      return { ran: due.length, pending: jobs.filter((j) => j.state === 'pending').length };
    },
    list: () => jobs.map(({ run, ...j }) => j),
  };
}
