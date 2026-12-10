// routes/insight —— 洞察域路由：AI 闭环 / 招聘 / 人才 / AI 治理 / 二次确认 / 示例公司 / 本体。
// 抽自 serve.mjs，规则：只做协议转换，业务全部在 lib/。
export async function handleInsightRoutes({ req, res, pathname, readBody, send_json, sendErr, loadPlatform, ROOT, join }) {
  if (pathname === '/api/platform/aiops/risks' && (req.method === 'GET' || req.method === 'POST')) {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const period = q.get('period') || '2026-11';
      const company = P.talent.openCompanyDb(join(ROOT, 'data', 'company.db'));
      const out = P.aiops.extractRisks(P.db, { period, orgId: q.get('org') || null, dataDb: company });
      company.close();
      return send_json(res, 200, out);
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/aiops/monthly' && req.method === 'POST') {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      const b = JSON.parse(await readBody(req, 8192));
      const company = P.talent.openCompanyDb(join(ROOT, 'data', 'company.db'));
      const out = P.aiops.draftMonthly(P.db, { orgId: b.orgId || 'OU-0001', period: b.period || '2026-11', dataDb: company });
      company.close();
      return send_json(res, 200, out);
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/aiops/monthly/confirm' && req.method === 'POST') {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      const b = JSON.parse(await readBody(req, 8192));
      return send_json(res, 200, P.aiops.confirmMonthly(P.db, { draftId: b.draftId, confirmedBy: who.userId, content: b.content }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/hiring' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const cdb = P.talent.openCompanyDb(join(ROOT, 'data', 'company.db'));
      const view = q.get('view') || 'overview';
      let out;
      if (view === 'campus') out = P.hiring.campus(cdb);
      else if (view === 'referral') out = P.hiring.referral(cdb);
      else if (view === 'positions') out = { positions: P.hiring.positions(cdb) };
      else if (view === 'ai-roles') out = P.hiring.aiRoles(cdb);
      else out = { funnel: P.hiring.funnel(cdb), campus: P.hiring.campus(cdb), referral: P.hiring.referral(cdb), positions: P.hiring.positions(cdb, { limit: 8 }), aiRoles: P.hiring.aiRoles(cdb).roles.length };
      cdb.close();
      return send_json(res, 200, out);
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/hiring/propose-role' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const b = JSON.parse(await readBody(req, 8192));
      return send_json(res, 200, P.hiring.proposeDynamicRole({ taskMix: b.taskMix || { '接口开发': 10 } }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/org/ai-native' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      // 首次访问自动播种（幂等）：从 company.db 取组织清单
      const has = (() => { try { return P.db.prepare('SELECT COUNT(*) c FROM agent_definition').get().c; } catch { return 0; } })();
      if (!has) {
        const company = P.talent.openCompanyDb(join(ROOT, 'data', 'company.db'));
        const orgs = company.prepare("SELECT id FROM org_unit WHERE id LIKE 'OU-%'").all().map((o) => o.id);
        company.close();
        P.dw.seedAgents(P.db, { orgs });
      }
      return send_json(res, 200, P.dw.orgSnapshot(P.db));
    }
    catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/talent' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const cdb = P.talent.openCompanyDb(join(ROOT, 'data', 'company.db'));
      const view = q.get('view') || 'overview';
      let out;
      if (view === 'skills') out = { supply: P.talent.skillSupply(cdb, { limit: Number(q.get('limit') || 20) }) };
      else if (view === 'teams') out = { teams: P.talent.teamProfiles(cdb) };
      else if (view === 'managers') out = { managers: P.talent.managerProfiles(cdb) };
      else if (view === 'psych') out = P.talent.psychDistribution(cdb);
      else if (view === 'estimate') out = { accuracy: P.talent.estimateAccuracy(cdb), sample: P.talent.estimateHours(cdb, { taskType: q.get('type') || '接口开发', complexity: q.get('complexity') || 'M' }) };
      else if (view === 'strategy') out = P.talent.strategyMap(cdb);
      else out = { skills: P.talent.skillSupply(cdb, { limit: 10 }), teams: P.talent.teamProfiles(cdb).slice(0, 10), managers: P.talent.managerProfiles(cdb).slice(0, 10), psych: P.talent.psychDistribution(cdb) };
      cdb.close();
      return send_json(res, 200, out);
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/talent/assemble' && req.method === 'POST') {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      P.authz.assertAccess({ role: who.role, resource: 'object:read' });
      const b = JSON.parse(await readBody(req, 8192));
      const cdb = P.talent.openCompanyDb(join(ROOT, 'data', 'company.db'));
      const out = P.talent.assembleTeam(cdb, { skills: b.skills || [], size: b.size || 5, maxCostPerHour: b.maxCostPerHour || 600 });
      cdb.close();
      return send_json(res, 200, out);
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/talent/estimate' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const b = JSON.parse(await readBody(req, 8192));
      const cdb = P.talent.openCompanyDb(join(ROOT, 'data', 'company.db'));
      const out = P.talent.estimateHours(cdb, { taskType: b.taskType, complexity: b.complexity });
      cdb.close();
      return send_json(res, 200, out);
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/ai/policy' && (req.method === 'GET' || req.method === 'POST')) {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      if (req.method === 'GET') return send_json(res, 200, P.gateway.loadPolicy(P.db));
      P.authz.assertAccess({ role: who.role, resource: 'ai:admin' });
      const b = JSON.parse(await readBody(req, 8192));
      return send_json(res, 200, P.gateway.setPolicy(P.db, { policy: b.policy || b, updatedBy: who.userId }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/ai/quota' && (req.method === 'GET' || req.method === 'POST')) {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      if (req.method === 'GET') {
        const q = new URL('http://x' + req.url).searchParams;
        const subject = q.get('subject') || who.userId;
        return send_json(res, 200, { subject, plan: P.quota.planOf(P.db, subject), usage: P.quota.usageOf(P.db, subject), top: P.quota.topUsage(P.db, 10) });
      }
      P.authz.assertAccess({ role: who.role, resource: 'ai:admin' });
      const b = JSON.parse(await readBody(req, 8192));
      return send_json(res, 200, P.quota.setPlan(P.db, { subject: b.subject, plan: b.plan, updatedBy: who.userId }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/ai/gateway' && req.method === 'POST') {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      P.authz.assertAccess({ role: who.role, resource: 'ai:invoke' });
      const b = JSON.parse(await readBody(req, 65536));
      const out = await P.gateway.governedCall(P.db, {
        subject: who.userId, purpose: b.purpose || 'ask', model: b.model || 'deepseek-v4.1-flash',
        prompt: b.prompt || '', external: b.external !== false,
        invoke: async ({ prompt }) => {
          const r = P.aiRouter.askPlatform(P, prompt);
          return { text: String(r.answer || ''), tokensIn: Math.ceil(String(prompt).length / 4), tokensOut: Math.ceil(String(r.answer || '').length / 4), costCents: 1 };
        },
      });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { res.writeHead(typeof e.code === "number" ? e.code : 400); return res.end(JSON.stringify({ error: String(e.message || e), remaining: e.remaining || null })); }
  }

  if (pathname === '/api/platform/ai/analytics' && req.method === 'GET') {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      // 普通人看自己的用量；只有 ai.admin 看全公司聚合
      const isAdmin = P.authz.decide({ role: who.role, resource: 'ai:admin' }).allow;
      if (!isAdmin) return send_json(res, 200, { scope: 'self', summary: P.aiAnalytics.summary(P.db, { subject: who.userId }), sensitive: [], heavy: [] });
      return send_json(res, 200, { scope: 'org', summary: P.aiAnalytics.summary(P.db), sensitive: P.aiAnalytics.sensitiveEvents(P.db), heavy: P.aiAnalytics.heavyUsers(P.db) });
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/stepup/issue' && req.method === 'POST') {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      const b = JSON.parse(await readBody(req, 8192));
      return send_json(res, 200, P.stepup.issueChallenge(P.db, { actor: who.userId, op: b.op, target: b.target, payload: b.payload || null }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/stepup/confirm' && req.method === 'POST') {
    const P = await loadPlatform(); const who = req.platform || {};
    try {
      const b = JSON.parse(await readBody(req, 8192));
      return send_json(res, 200, P.stepup.confirmChallenge(P.db, { challengeId: b.challengeId, code: b.code, confirmer: who.userId }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/architecture' && req.method === 'GET') {
    try {
      const fs = await import('node:fs');
      const out = JSON.parse(fs.readFileSync(join(ROOT, 'data', 'architecture', 'roadmap-status.json'), 'utf8'));
      const bp = JSON.parse(fs.readFileSync(join(ROOT, 'data', 'architecture', 'data-engine-blueprint.json'), 'utf8'));
      out.modules = out.modules.map((m) => ({ ...m, downstream: bp.modules.find((x) => x.id === m.id)?.downstream || [] }));
      return send_json(res, 200, out);
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/knowledge/ingest' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const b = JSON.parse(await readBody(req, 2 << 20));
      if (!b.documentId || !b.text) return sendErr(res, { code: 422, message: 'documentId 与 text 必填' });
      const out = await P.ingest.ingest({ db: P.db, documentId: b.documentId, title: b.title, text: b.text, acl: b.acl, owner: (req.platform || {}).userId || 'system', validFrom: b.validFrom });
      return send_json(res, 201, out);
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/agent/run' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const b = JSON.parse(await readBody(req, 65536));
      if (!b.goal) return sendErr(res, { code: 422, message: 'goal 必填' });
      const { createRegistry, runLoop } = P.agent;
      const reg = createRegistry({ audit: () => {} });
      reg.register({ name: 'search_kb', schema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }, handler: async ({ q }) => { const r = await P.pipe.trace(P.db, { query: q, role: (req.platform || {}).role || 'employee', limit: 3 }); return { hits: r.stages.reranked.map((x) => x.snippet), grounded: r.grounded }; } });
      const planner = async ({ observation }) => observation ? { type: 'final', text: JSON.stringify(observation.result).slice(0, 800) } : { type: 'tool', name: 'search_kb', args: { q: b.goal } };
      const r = await runLoop({ goal: b.goal, registry: reg, planner, maxSteps: 4 });
      return send_json(res, 200, { ok: r.ok, final: r.final, steps: r.steps, trace: r.trace });
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/knowledge/feedback' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const b = JSON.parse(await readBody(req, 8192));
      if (!b.query || !b.chunkId) return sendErr(res, { code: 422, message: 'query 与 chunkId 必填' });
      return send_json(res, 201, P.store.addFeedback(P.db, { query: b.query, chunkId: b.chunkId, signal: b.signal || 'seen', actor: (req.platform || {}).userId || 'system' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/knowledge/events' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      return send_json(res, 200, { events: P.store.eventsFor(P.db, q.get('subject') || '') });
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/knowledge/profile' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      return send_json(res, 200, P.ingest.profile(P.db, { documentId: q.get('documentId') || '' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/knowledge/entities' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const doc = q.get('documentId');
      const rows = doc
        ? P.db.prepare('SELECT * FROM kg_entity WHERE document_id=? ORDER BY span_start LIMIT 500').all(doc)
        : P.db.prepare('SELECT type, COUNT(*) n FROM kg_entity GROUP BY type ORDER BY n DESC').all();
      return send_json(res, 200, { entities: rows });
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/pipeline' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const cdb = P.talent.openCompanyDb(join(ROOT, 'data', 'company.db'));
      const st = P.pipe.stats(P.db, cdb); cdb.close();
      if (!q.get('q')) return send_json(res, 200, { stats: st });
      const out = await P.pipe.trace(P.db, { query: q.get('q'), role: q.get('role') || 'employee', limit: Number(q.get('limit') || 5) });
      return send_json(res, 200, { stats: st, trace: out });
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/company/summary' && req.method === 'GET') {
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const cdb = new DatabaseSync(join(ROOT, 'data', 'company.db'), { readOnly: true });
      const one = (sql) => { try { return cdb.prepare(sql).get(); } catch { return null; } };
      const all = (sql) => { try { return cdb.prepare(sql).all(); } catch { return []; } };
      const employees = one('SELECT COUNT(*) c FROM employee').c;
      const vouchers = one('SELECT COUNT(*) c FROM voucher').c;
      const revenue = one("SELECT COALESCE(SUM(amount_cents),0) s FROM voucher_line WHERE direction='credit' AND account_code LIKE '6%'").s / 100;
      const ar = one('SELECT COALESCE(SUM(amount-received),0) s FROM ar_item').s; // 应收余额，不是开票总额
      const projects = one('SELECT COUNT(*) c FROM co_project_initiative').c;
      const topProjects = all('SELECT name,direction,budget,status FROM co_project_initiative ORDER BY budget DESC LIMIT 8');
      const byYear = all("SELECT substr(period,1,4) year, ROUND(SUM(amount_cents)/100,2) amount FROM voucher_line l JOIN voucher v ON v.voucher_id=l.voucher_id WHERE l.direction='credit' AND l.account_code LIKE '6%' GROUP BY year ORDER BY year");
      const tickets = { closed: one("SELECT COUNT(*) c FROM co_ticket WHERE status='closed'").c, open: one("SELECT COUNT(*) c FROM co_ticket WHERE status='open'").c };
      const incidents = one('SELECT COUNT(*) c FROM co_incident').c;
      const deploys = one('SELECT COUNT(*) c FROM co_deploy').c;
      const dhSessions = one('SELECT COUNT(*) c FROM co_dh_session').c;
      const dhAligned = one("SELECT COUNT(*) c FROM co_dh_session WHERE outcome='aligned'").c;
      const dhBlocked = one("SELECT COUNT(*) c FROM co_dh_session WHERE outcome='blocked'").c;
      const chats = one('SELECT COUNT(*) c FROM co_chat').c;
      const dailyReports = one('SELECT COUNT(*) c FROM co_daily_report').c;
      const aiReports = one('SELECT COUNT(*) c FROM co_daily_report WHERE ai_generated=1').c;
      cdb.close();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ employees, vouchers, revenue, ar, projects, topProjects, byYear, tickets, incidents, deploys, dhSessions, dhAligned, dhBlocked, chats, dailyReports, aiReports }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/ontology' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const view = q.get('view') || 'metrics';
      if (view === 'dictionary') return send_json(res, 200, { metrics: P.dictMod.metrics(P.dictMod.loadDictionary()), validation: P.dictMod.validateDictionary(P.dictMod.loadDictionary()) });
      if (view === 'recording') return send_json(res, 200, P.registryMod.coverageReport());
      if (view === 'events') return send_json(res, 200, P.recordingMod.verifyEventChain(P.db));
      if (view === 'ai') return send_json(res, 200, P.aiEv.aiEvidenceReport(P.db));
      return send_json(res, 200, { metrics: P.dictMod.metrics(P.dictMod.loadDictionary()), recording: P.registryMod.coverageReport(), events: P.recordingMod.verifyEventChain(P.db), ai: P.aiEv.aiEvidenceReport(P.db) });
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/ontology/confirm' && req.method === 'POST') {
    const P = await loadPlatform();
    const who = req.platform || {};
    try {
      const b = JSON.parse(await readBody(req, 8192));
      if (!b.objectId || !b.field) throw Object.assign(new Error('objectId/field 必填'), { code: 422 });
      const out = P.dictMod.confirmField({ objectId: b.objectId, field: b.field, by: who.userId || 'unknown' });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/mobile/purchase-pending' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const rows = P.db.prepare("SELECT request_id,request_no,item,amount,supplier_id,requester_id,status,created_at FROM purchase_request WHERE status='submitted' ORDER BY created_at DESC LIMIT 30").all();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ items: rows }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/mobile/purchase-decide' && req.method === 'POST') {
    const P = await loadPlatform();
    const who = req.platform || {};
    try {
      const b = JSON.parse(await readBody(req, 8192));
      // 大额审批护栏：超过阈值必须在桌面端或带二次确认
      const pr = P.db.prepare('SELECT amount FROM purchase_request WHERE request_id=?').get(b.requestId);
      const limit = Number(process.env.AIFLEE_MOBILE_APPROVE_LIMIT || 50000);
      if (b.decision !== 'reject' && pr && Number(pr.amount) > limit && b.confirm !== true) {
        res.writeHead(428, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: `金额 ${pr.amount} 超过移动端审批阈值 ${limit}，需二次确认或回桌面端`, confirmRequired: true, limit }));
      }
      if (b.decision === 'reject') {
        P.db.prepare("UPDATE purchase_request SET status='rejected' WHERE request_id=?").run(b.requestId);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ requestId: b.requestId, status: 'rejected' }));
      }
      const appr = P.p2p.approveRequisition(P.db, { requestId: b.requestId, approver: who.userId || 'E002' });
      const po = P.p2p.createPo(P.db, { requestId: b.requestId });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ...appr, poId: po.poId }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/hr/attendance/email' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const b = JSON.parse(await readBody(req, 65536));
      const out = P.emailIn.ingestEmail(P.db, { from: b.from, subject: b.subject, body: b.body, receivedAt: b.receivedAt });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/marketing/publish' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const b = JSON.parse(await readBody(req, 8192));
      const adapter = P.adapters.resolveAdapter(b.adapter || 'mock', b.options || {});
      const out = await P.ads.publishQueued(P.db, { adapter });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ...out, adapters: P.adapters.adapterCatalog() }));
    } catch (e) { return sendErr(res, e, 400); }
  }
  return false;
}
