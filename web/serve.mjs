import { handleInsightRoutes } from './routes/insight.mjs';
// aiflee.top 站点服务（零依赖）
// - 静态页：/ → app.html（登录后），/login → login.html，/workbench → 旧落地页
// - 口令登录：cookie 会话（HMAC 签名），口令复用 ~/.dsh/aicw-gate.password
// - 只读、不记录访客内容；/__health 供 launchd / 隧道探活
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { enhanceReportHTML } from './lib/report-page-injection.mjs';
import { prepareAppHTML, canonicalAppLocation } from './lib/site-entry.mjs';
let ASK = null, REPORTS = null, WORKFLOW = null, CONNECTOR = null, OBJECT = null, DATASET = null, PLATFORM = null;
const loadAsk = async () => (ASK ||= await import('./lib/ask.mjs'));
const loadTalentSearch = async () => (TALENT_SEARCH ||= await import('./lib/talent-search.mjs'));
const loadReports = async () => (REPORTS ||= await import('./lib/reports.mjs'));
const loadWorkflow = async () => (WORKFLOW ||= await import('./lib/workflow/engine.mjs'));
const loadConnector = async () => (CONNECTOR ||= await import('./lib/connector/manifest.mjs'));
const loadObject = async () => (OBJECT ||= await import('./lib/object/registry.mjs'));
const loadDataset = async () => (DATASET ||= await import('./lib/dataset/registry.mjs'));
const loadPlatform = async () => {
  if (!PLATFORM) {
    const [db, seed, finance, etl, audit, auth, service, modules] = await Promise.all([
      import('./lib/platform/db.mjs'), import('./lib/platform/seed.mjs'),
      import('./lib/platform/finance.mjs'), import('./lib/platform/etl.mjs'),
      import('./lib/platform/audit.mjs'), import('./lib/platform/auth.mjs'),
      import('./lib/platform/service.mjs'), import('./lib/platform/modules.mjs')
    ]);
    const conn = db.open();
    // 首次启动自动建库 + 合成数据 + 过账 + ETL
    const empty = conn.prepare('SELECT COUNT(*) c FROM employee').get().c === 0;
    if (empty) {
      seed.seed(conn);
      finance.bootstrapLedger(conn);
      etl.runEtl(conn, { instances: [] });
    }
    const recon = await import('./lib/platform/recon.mjs');
    const kbEval = await import('./lib/platform/kb-eval.mjs');
    const ontology = await import('./lib/platform/ontology.mjs');
    const statements = await import('./lib/accounting/statements.mjs');
    const crud = await import('./lib/platform/crud.mjs');
    const catalog = await import('./lib/platform/catalog.mjs');
    const connector = await import('./lib/integration/connector.mjs');
    const manifests = await import('./lib/integration/manifests.mjs');
    const dataMap = await import('./lib/platform/map.mjs');
    const control = await import('./lib/integration/control.mjs');
    const guard = await import('./lib/integration/guard.mjs');
    const processDiscover = await import('./lib/process/discover.mjs');
    const retention = await import('./lib/platform/retention.mjs');
    const aiRouter = await import('./lib/platform/ai.mjs');
    const meeting = await import('./lib/collab/meeting.mjs');
    const meetingAudio = await import('./lib/collab/audio.mjs');
    const chat = await import('./lib/collab/chat.mjs');
    const whitelist = await import('./lib/platform/whitelist.mjs');
    const freeze = await import('./lib/platform/freeze.mjs');
    const cockpit = await import('./lib/platform/cockpit.mjs');
    const p2p = await import('./lib/supply/p2p.mjs');
    const attendance = await import('./lib/hr/attendance.mjs');
    const leave = await import('./lib/hr/leave.mjs');
    const ads = await import('./lib/marketing/ads.mjs');
    const emailIn = await import('./lib/integration/email.mjs');
    const dictMod = await import('./lib/ontology/dictionary.mjs');
    const registryMod = await import('./lib/ontology/registry.mjs');
    const recordingMod = await import('./lib/ontology/recording.mjs');
    const irMod = await import('./lib/process/ir.mjs');
    const authz = await import('./lib/platform/authz.mjs');
    const stepup = await import('./lib/platform/stepup.mjs');
    const quota = await import('./lib/platform/quota.mjs');
    const gateway = await import('./lib/ai/gateway.mjs');
    const aiAnalytics = await import('./lib/ai/analytics.mjs');
    const talent = await import('./lib/hr/talent.mjs');
    const aiops = await import('./lib/hr/aiops.mjs');
    const dw = await import('./lib/hr/digital_worker.mjs');
    const hiring = await import('./lib/hr/hiring.mjs');
    const pipe = await import('./lib/knowledge/pipeline.mjs');
    const ingest = await import('./lib/knowledge/ingest.mjs');
    const store = await import('./lib/knowledge/store.mjs');
    const agent = await import('./lib/agent/index.mjs');
    const slaMod = await import('./lib/process/sla.mjs');
    const aiEv = await import('./lib/ontology/ai-evidence.mjs');
    const adapters = await import('./lib/marketing/adapters.mjs');
    const switchover = await import('./lib/integration/switchover.mjs');
    const evoucher = await import('./lib/accounting/evoucher.mjs');
    const duck = await import('./lib/analytics/duck.mjs');
    const pgRehearsal = await import('./lib/analytics/pg-rehearsal.mjs');
    PLATFORM = { db: conn, seed, finance, etl, audit, auth, service, modules, recon, kbEval, ontology, statements, crud, catalog, connector, manifests, dataMap, control, guard, processDiscover, retention, aiRouter, meeting, meetingAudio, chat, whitelist, freeze, cockpit, evoucher, p2p, switchover, attendance, leave, ads, emailIn, adapters, dictMod, registryMod, recordingMod, irMod, slaMod, authz, stepup, quota, gateway, aiAnalytics, talent, aiops, dw, hiring, pipe, ingest, store, agent, duck, pgRehearsal, ready: true };
  }
  return PLATFORM;
};

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.argv[2] || process.env.AIFLEE_SITE_PORT || 8797);
const HOST = process.env.AIFLEE_SITE_HOST || '127.0.0.1';

const HOME = homedir();
const STATE_DIR = join(HOME, 'Library', 'Application Support', 'AIFLEE', 'site');
const PW_FILE = join(HOME, '.dsh', 'aicw-gate.password');
const PW_FILE_SITE = join(HOME, '.dsh', 'aiflee-site.password');
const SECRET_FILE = join(STATE_DIR, '.session-secret');

const COOKIE = 'aiflee_session';
const TTL = 7 * 24 * 3600 * 1000;

// 路由：路径 → 文件
const ROUTES = {
  '/': 'app.html',
  '/hr': 'app.html',
  '/enterprise': 'enterprise.html',
  '/module': 'module.html',
  '/workflow': 'workflow.html',
  '/objects': 'objects.html',
  '/datasets': 'datasets.html',
  '/storage': 'storage.html',
  '/retention': 'retention.html',
  '/operations': 'operations.html',
  '/statements': 'statements.html',
  '/modules': 'modules.html',
  '/process': 'process.html',
  '/ai': 'ai.html',
  '/meeting': 'meeting.html',
  '/chat': 'chat.html',
  '/m': 'm/index.html',
  '/m/attendance': 'm/attendance.html',
  '/m/leave': 'm/leave.html',
  '/m/approve': 'm/approve.html',
  '/m/me': 'm/me.html',
  '/m/approve-po': 'm/approve-po.html',
  '/m/task': 'm/task.html',
  '/m/sw.js': 'm/sw.js',
  '/m/manifest.webmanifest': 'm/manifest.webmanifest',
  '/m/style.css': 'm/style.css',
  '/m/icon.svg': 'm/icon.svg',
  '/cockpit': 'cockpit.html',
  '/ontology': 'ontology.html',
  '/company': 'company.html',
  '/future': 'future.html',
  '/roadmap': 'roadmap.html',
  '/pipeline': 'pipeline.html',
  '/dataflow': 'dataflow.html',
  '/strategy': 'strategy.html',
  '/ai-governance': 'ai-governance.html',
  '/ai-org': 'ai-org.html',
  '/hiring': 'hiring.html',
  '/talent': 'talent.html',
  '/login': 'login.html',
  '/workbench': 'index.html',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

let PASSWORD = '';
let SECRET = '';

async function init() {
  try {
    try { PASSWORD = (await readFile(PW_FILE_SITE, 'utf8')).trim(); } catch {}
    if (!PASSWORD) PASSWORD = (await readFile(PW_FILE, 'utf8')).trim();
  } catch {}
  if (!PASSWORD && process.env.AIFLEE_PASSWORD) PASSWORD = process.env.AIFLEE_PASSWORD;
  if (!PASSWORD) {
    PASSWORD = randomBytes(4).toString('hex');
    await mkdir(STATE_DIR, { recursive: true });
    await writeFile(join(STATE_DIR, '.password'), PASSWORD + '\n', { mode: 0o600 });
    console.warn('[aiflee-site] 未找到口令文件，已生成：', PASSWORD);
  }
  try {
    SECRET = (await readFile(SECRET_FILE, 'utf8')).trim();
  } catch {}
  if (!SECRET) {
    SECRET = randomBytes(32).toString('hex');
    await mkdir(STATE_DIR, { recursive: true });
    await writeFile(SECRET_FILE, SECRET + '\n', { mode: 0o600 });
  }
}

function sign(exp) {
  return createHmac('sha256', SECRET).update(String(exp)).digest('base64url');
}

function cookieFor(exp) {
  return `${exp}.${sign(exp)}`;
}

function authOk(req) {
  const raw = req.headers.cookie || '';
  const hit = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  if (!hit) return false;
  const val = hit.slice(COOKIE.length + 1);
  const dot = val.indexOf('.');
  if (dot < 0) return false;
  const exp = Number(val.slice(0, dot));
  const sig = val.slice(dot + 1);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const want = sign(exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

function same(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

const FAILS = new Map();
let TALENT_SEARCH = null;
const SEARCHES = new Map(); // 搜推限流：每 IP 每小时 240 次
const ASKS = new Map();   // 问答限流：每 IP 每小时 60 次
function askAllowed(ip) {
  const now = Date.now();
  const rec = ASKS.get(ip) || { n: 0, at: now };
  if (now - rec.at > 3600e3) { rec.n = 0; rec.at = now; }
  rec.n += 1;
  ASKS.set(ip, rec);
  return rec.n <= Number(process.env.AIFLEE_ASK_PER_HOUR || 240);
}
function searchAllowed(ip) {
  const now = Date.now();
  const rec = SEARCHES.get(ip) || { n: 0, at: now };
  if (now - rec.at > 3600e3) { rec.n = 0; rec.at = now; }
  rec.n += 1;
  SEARCHES.set(ip, rec);
  return rec.n <= 240;
}
/* 默认只认 socket 地址；部署在反向代理后才开 AIFLEE_TRUST_PROXY=1，
   且取 XFF 的最右一跳（最接近本机的那段），避免客户端伪造第一段绕过限流。 */
function clientIp(req) {
  const sock = req.socket?.remoteAddress || 'unknown';
  if (String(process.env.AIFLEE_TRUST_PROXY || '') === '1') {
    const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return sock;
}
function throttled(ip) {
  const rec = FAILS.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.at > 5 * 60e3) { FAILS.delete(ip); return false; }
  return rec.n >= 20;
}
function noteFailure(ip) {
  const rec = FAILS.get(ip);
  if (!rec || Date.now() - rec.at > 5 * 60e3) FAILS.set(ip, { n: 1, at: Date.now() });
  else rec.n += 1;
}

function safePath(urlPath) {
  const p = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  const rel = normalize(p).replace(/^([/\\])+/, '');
  if (rel.includes('..')) return null;
  const abs = resolve(join(ROOT, rel));
  if (abs !== ROOT && !abs.startsWith(ROOT + sep)) return null;
  return abs;
}

async function readBody(req, limit = 4096) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** 统一错误响应：只接受数字状态码，未知一律 500，避免非法状态码把进程打崩。 */
function sendErr(res, e, fallback = 400) {
  const code = typeof e?.code === 'number' && e.code >= 100 && e.code < 600 ? e.code : fallback;
  const payload = { error: String(e?.message || e) };
  if (e && e.remaining) payload.remaining = e.remaining;
  if (e && e.policy) payload.policy = e.policy;
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  return res.end(JSON.stringify(payload));
}

function send_json(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  return res.end(JSON.stringify(obj));
}

function redirect(res, location, headers = {}) {
  res.writeHead(303, { location, ...headers });
  res.end();
}


function acceptsGzip(req) {
  return String((req.headers['accept-encoding'] || '')).includes('gzip');
}
/* 统一的响应出口：>8KB 的文本/JSON 自动 gzip，2.5MB 的组织图谱可以压到 ~0.4MB */
function sendBody(req, res, status, type, body, headers = {}) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const head = { 'content-type': type, 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', ...headers };
  if (buf.length > 8192 && acceptsGzip(req) && /^(application\/json|text\/|application\/javascript|image\/svg)/.test(type)) {
    buf = gzipSync(buf, { level: 6 });
    head['content-encoding'] = 'gzip';
    head['vary'] = 'accept-encoding';
  }
  head['content-length'] = buf.length;
  res.writeHead(status, head);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

async function serveFile(res, file, isHead, req) {
  const s = await stat(file);
  if (s.isDirectory()) return false;
  let body = enhanceReportHTML(file, await readFile(file));
  const entry = file === join(ROOT, 'app.html') ? await prepareAppHTML(body, ROOT) : null;
  if (entry) body = entry.body;
  const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
  sendBody(req, res, 200, type, body, {
    ...(entry ? { 'x-aiflee-release': entry.revision } : {}),
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
  });
  return true;
}

const server = createServer(async (req, res) => {
  const started = Date.now();
  const url = new URL(req.url || '/', 'http://x');
  const pathname = url.pathname;

  if (pathname === '/__health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, port: PORT, root: ROOT, pid: process.pid }));
  }

  if (pathname === '/api/metrics' && (req.method === 'GET' || req.method === 'HEAD')) {
    try {
      const body = readFileSync(join(ROOT, 'data', 'metrics.json'));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch { res.writeHead(500); return res.end('metrics unavailable'); }
  }

  if (pathname === '/api/modules' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const body = await readFile(join(ROOT, 'data', 'modules.json'));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: '模块注册表未生成，请先运行 node web/build/modules.mjs' }));
    }
  }

  // 平台身份：服务端签发 token；角色只从 token 取，不信任客户端 header
  if (pathname === '/api/platform/login' && req.method === 'POST') {
    if (!authOk(req)) { res.writeHead(401); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const P = await loadPlatform();
      const body = JSON.parse(await readBody(req, 4096));
      const uid = String(body.userId || '');
      const ip = clientIp(req);
      const emp = P.db.prepare('SELECT employee_id,name,role,status,password_hash FROM employee WHERE employee_id=?').get(uid);
      const fail = (code, reason) => {
        P.db.prepare('INSERT INTO login_attempt (at,user_id,ok,reason,ip) VALUES (?,?,?,?,?)').run(new Date().toISOString(), uid, 0, reason, ip);
        P.audit.appendAudit(P.db, { actor: uid || 'anonymous', action: 'auth.login.failed', objectType: 'User', objectId: uid || '-', payload: { reason } });
        res.writeHead(code, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: reason }));
      };
      if (!emp) return fail(401, '凭证无效');
      if (emp.status === 'left') return fail(403, '已离职，禁止登录');
      if (!P.auth.verifyPassword(body.password, emp.password_hash)) return fail(401, '凭证无效');
      P.db.prepare('INSERT INTO login_attempt (at,user_id,ok,reason,ip) VALUES (?,?,?,?,?)').run(new Date().toISOString(), uid, 1, 'ok', ip);
      P.audit.appendAudit(P.db, { actor: uid, action: 'auth.login', objectType: 'User', objectId: uid, payload: { role: emp.role } });
      const token = P.auth.issueToken({ userId: emp.employee_id, role: emp.role, ttlSec: 3600 });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ token, user: { id: emp.employee_id, name: emp.name, role: emp.role }, permissions: P.auth.permissionsOf(emp.role) }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  // 平台 API 统一身份闸门：token 无效/缺失一律 401；角色来自 token
  if (pathname.startsWith('/api/platform/') && !['/api/platform/login'].includes(pathname)) {
    const raw = req.headers['x-platform-token'] || (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
    const P = await loadPlatform();
    const id = P.auth.verifyToken(raw);
    if (!id) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthenticated：需要平台 token' })); }
    req.platform = id;
  }

  if (pathname === '/api/platform/status' && req.method === 'GET') {
    if (!authOk(req)) { res.writeHead(401); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const P = await loadPlatform();
      const tb = P.finance.trialBalance(P.db, null);
      const chain = P.audit.verifyChain(P.db);
      const cov = P.etl.etlCoverage(P.db);
      const c = (t) => P.db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({
        objects: { employees: c('employee'), suppliers: c('supplier'), purchase_requests: c('purchase_request'),
          purchase_orders: c('purchase_order'), receipts: c('goods_receipt'), sales_orders: c('sales_order'),
          contracts: c('contract'), assets: c('asset'), documents: c('document'),
          requisitions: c('requisition'), candidates: c('candidate'), offers: c('offer'), onboarding: c('onboarding_case') },
        finance: { vouchers: c('voucher'), lines: c('voucher_line'), invoices: c('invoice'), ar_items: c('ar_item'),
          receipts: c('receipt'), allocations: c('allocation'), trialBalance: { balanced: tb.balanced, debit: tb.totalDebit, credit: tb.totalCredit } },
        etl: cov, audit: { entries: chain.entries, ok: chain.ok },
        recon: (() => { try { return P.recon.reconcileAll(P.db); } catch (e) { return { ok: false, error: e.message }; } })(),
        kbEval: (() => { try { const e = P.kbEval.evaluateSearch(P.db, { role: 'hr' }); return { recall: e.recall, refusalAccuracy: e.refusalAccuracy, mrr: e.mrr, cases: e.cases, answerable: e.answerable, refusal: e.refusal }; } catch (err) { return { ok: false, error: err.message }; } })(),
        ontology: (() => { try { const v = P.ontology.validateOntology(P.db); const a = P.ontology.runAxioms(P.db); return { objects: v.objects, relations: v.relations, axioms: v.axioms, structural: v.ok, violations: a.items.filter((i) => !i.ok).map((i) => i.id + i.name), passed: a.passed, total: a.total }; } catch (err) { return { ok: false, error: err.message }; } })(),
        actions: c('action_run')
      }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/process' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const log = P.processDiscover.buildLog(P.db, {});
      const d = P.processDiscover.discover(log);
      const expected = ['crud.create', 'crud.transition'];
      const conf = P.processDiscover.conformance(log.filter((c) => c.events.length > 1), expected);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ ...d, conformance: { fitness: conf.fitness, conforming: conf.conforming, deviating: conf.deviating, expected } }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/control' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      for (const d of P.control.DDL) P.db.exec(d);
      const body = JSON.parse(await readBody(req, 4096));
      const run = P.connector.runs(P.db, { limit: 50 }).find((r) => r.connector === body.connector);
      if (!run) { res.writeHead(404); return res.end(JSON.stringify({ error: '该连接器还没有接入批次' })); }
      const { doc, sha256 } = P.control.loadControl(body.controlFile || 'erp-gl-control.json');
      const scope = JSON.parse(readFileSync(new URL('./data/pilot-scope.json', import.meta.url), 'utf8'));
      const signoff = await import('./lib/integration/signoff.mjs');
      const signed = body.signature ? body : signoff.signControlAsymmetric({
        controlId: body.controlId || 'CTL-01', values: doc.values, tolerance: doc.tolerance,
        period: scope.period.start.slice(0, 7), signer: body.signer || '待客户签署',
        identity: signoff.loadOrCreateIdentity((body.signer || 'pilot').replace(/[^\w\u4e00-\u9fa5-]/g, '') || 'pilot')
      });
      const out = P.control.reconcileControl(P.db, { runId: run.run_id, control: { ...signed, file: doc.file || 'erp-gl-control.json', sha256 }, controlId: signed.controlId, dimensions: body.dimensions || ['订单数', '金额合计'], requireSignature: body.requireSignature !== false });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/readonly-proof' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const fp = P.guard.fingerprint(P.db);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ tables: fp.tables, sha256: fp.sha256, note: '接入前后的业务表指纹；不一致即只读违规' }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/chat/channels' && req.method === 'GET') {
    const P = await loadPlatform();
    const who = req.platform || {};
    try {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ channels: P.chat.listChannels(P.db, { employeeId: who.userId }), stats: P.chat.stats(P.db) }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/chat/channels' && req.method === 'POST') {
    const P = await loadPlatform();
    const who = req.platform || {};
    try {
      const body = JSON.parse(await readBody(req, 8192));
      const out = P.chat.createChannel(P.db, { name: body.name, purpose: body.purpose || '', kind: body.kind || 'channel', createdBy: who.userId, members: body.members || [] });
      res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (/^\/api\/platform\/chat\/[^/]+\/messages$/.test(pathname)) {
    const P = await loadPlatform();
    const who = req.platform || {};
    const channelId = decodeURIComponent(pathname.split('/')[4]);
    try {
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ messages: P.chat.listMessages(P.db, { channelId, employeeId: who.userId }) }));
      }
      if (req.method === 'POST') {
        const body = JSON.parse(await readBody(req, 8192));
        const out = P.chat.postMessage(P.db, { channelId, authorId: who.userId, body: body.body, aiRouter: P.aiRouter, platform: P });
        res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      res.writeHead(405); return res.end(JSON.stringify({ error: 'method not allowed' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/meeting/audio' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      const out = await P.meetingAudio.saveAudio(P.db, { buffer: buf, name: q.get('name') || 'meeting.wav', mime: req.headers['content-type'] || 'audio/wav', meetingId: q.get('meetingId') || null, seconds: q.get('seconds') ? Number(q.get('seconds')) : null });
      res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/meeting/audio' && req.method === 'GET') {
    const P = await loadPlatform();
    const q = new URL('http://x' + req.url).searchParams;
    try {
      const out = q.get('id') ? P.meetingAudio.getAudio(P.db, q.get('id')) : { items: P.meetingAudio.listAudio(P.db, { meetingId: q.get('meetingId') || undefined }), capability: P.meetingAudio.canTranscribeLocally() };
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/meeting' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const body = JSON.parse(await readBody(req, 262144));
      const out = P.meeting.createMeeting(P.db, { title: body.title || '未命名会议', transcript: body.transcript || '', participants: body.participants || [], organizer: (req.platform && req.platform.userId) || 'E002', publish: !!body.publish });
      res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname.startsWith('/api/platform/meeting/') && req.method === 'POST') {
    const P = await loadPlatform();
    const parts = pathname.split('/').filter(Boolean).slice(3);
    try {
      const body = JSON.parse(await readBody(req, 65536));
      if (parts[1] === 'confirm') {
        const out = P.meeting.confirmActions(P.db, { meetingId: parts[0], actionIds: body.actionIds || [], actor: (req.platform && req.platform.userId) || 'E002' });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      res.writeHead(405); return res.end(JSON.stringify({ error: 'method not allowed' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/meeting' && req.method === 'GET') {
    const P = await loadPlatform();
    const q = new URL('http://x' + req.url).searchParams;
    try {
      const out = q.get('id') ? P.meeting.getMeeting(P.db, q.get('id')) : { meetings: P.meeting.listMeetings(P.db) };
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/process/sla' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ summary: P.slaMod.overdueSummary(P.db) }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/mobile/ir-tasks' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const fs = await import('node:fs');
      const { join } = await import('node:path');
      const proc = JSON.parse(fs.readFileSync(join(ROOT, 'data', 'processes', 'compiled.json'), 'utf8'));
      // 服务端先授权再分页：角色 → 允许域；游标绑定查询
      const ROLE_DOMAINS = { finance: ['finance'], hr: ['hr'], hrbp: ['hr'], procurement: ['supply'], supply: ['supply'], admin: null, manager: ['finance', 'supply', 'hr'] };
      const q = new URL('http://x' + req.url).searchParams;
      const allowed = ROLE_DOMAINS[(req.platform && req.platform.role) || 'employee'];
      if (allowed === undefined) throw Object.assign(new Error('当前角色无任务查看权限'), { code: 403 });
      const limit = Math.min(Number(q.get('limit') || 20), 50);
      const cursor = q.get('cursor') || null;
      const all = P.irMod.pendingTransitions(P.db, { processes: proc.processes.filter((x) => x.valid), allowedDomains: allowed, cursor });
      const items = all.slice(0, limit);
      const next = all.length > limit ? items[items.length - 1].id : null;
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ items, next, total: all.length }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/mobile/ir-task' && req.method === 'POST') {
    const P = await loadPlatform();
    const who = req.platform || {};
    try {
      const b = JSON.parse(await readBody(req, 8192));
      // 角色来自服务端会话，不由客户端指定；无对应角色则拒绝
      const ROLE_MAP = { finance: 'finance', hr: 'hr', hrbp: 'hr', procurement: 'procurement', supply: 'procurement', admin: 'admin', manager: 'manager' };
      const role = ROLE_MAP[who.role] || null;
      if (!role) throw Object.assign(new Error('当前账号无推进权限（角色未映射）'), { code: 403 });
      // 乐观锁：带 expectedStatus 时，状态已被别人推进则 412
      if (b.expectedStatus) {
        const m0 = P.catalog.byId(b.module);
        const t0 = `m_${b.module.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
        const row = P.db.prepare(`SELECT status FROM "${t0}" WHERE "id"=?`).get(b.key);
        if (!row) throw Object.assign(new Error('记录不存在'), { code: 404 });
        if (row.status !== b.expectedStatus) throw Object.assign(new Error(`记录已被推进（当前 ${row.status}），请刷新`), { code: 412 });
      }
      const out = P.crud.transition(P.db, b.module, b.key, { to: b.to, actor: who.userId || 'mobile', role, note: 'IR 一步任务' });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (await handleInsightRoutes({ req, res, pathname, readBody, send_json, sendErr, loadPlatform, ROOT, join })) return;

  if (pathname.startsWith('/api/platform/hr/attendance')) {
    const P = await loadPlatform();
    const who = req.platform || {};
    try {
      if (pathname === '/api/platform/hr/attendance/today' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify(P.attendance.todayOf(P.db, { employeeId: who.userId })));
      }
      if (pathname === '/api/platform/hr/attendance/punch' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req, 8192));
        const out = b.method === 'email'
          ? P.attendance.punchEmail(P.db, { rawEmail: b.rawEmail || '' })
          : P.attendance.punchMobile(P.db, { employeeId: who.userId, kind: b.kind || 'in', lat: b.lat, lng: b.lng, deviceId: b.deviceId });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      if (pathname === '/api/platform/hr/attendance/auto-consent' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req, 4096));
        const out = P.attendance.setAutoConsent(P.db, { employeeId: who.userId, enabled: !!b.enabled, note: b.note || '' });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      if (pathname === '/api/platform/hr/attendance/roster' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ items: P.attendance.roster(P.db, {}) }));
      }
      res.writeHead(404); return res.end(JSON.stringify({ error: 'not found' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname.startsWith('/api/platform/hr/leave')) {
    const P = await loadPlatform();
    const who = req.platform || {};
    try {
      if (pathname === '/api/platform/hr/leave/balance' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify(P.leave.balanceOf(P.db, { employeeId: who.userId })));
      }
      if (pathname === '/api/platform/hr/leave/mine' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ items: P.leave.myLeaves(P.db, { employeeId: who.userId }) }));
      }
      if (pathname === '/api/platform/hr/leave/pending' && req.method === 'GET') {
        const role = (who.role === 'hrbp' || who.role === 'hr') ? 'hrbp' : 'manager';
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ items: P.leave.pendingFor(P.db, { role }) }));
      }
      if (pathname === '/api/platform/hr/leave' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req, 8192));
        const out = P.leave.submitLeave(P.db, { employeeId: who.userId, leaveType: b.leaveType, startDate: b.startDate, endDate: b.endDate, reason: b.reason });
        res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      if (pathname === '/api/platform/hr/leave/decide' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req, 8192));
        const role = (who.role === 'hrbp' || who.role === 'hr') ? 'hrbp' : 'manager';
        const out = P.leave.decideLeave(P.db, { leaveId: b.leaveId, actor: who.userId, decision: b.decision || 'approve', role, note: b.note || '' });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      res.writeHead(404); return res.end(JSON.stringify({ error: 'not found' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/mobile/tasks' && req.method === 'GET') {
    const P = await loadPlatform();
    const who = req.platform || {};
    try {
      const leaves = P.leave.pendingFor(P.db, { role: (who.role === 'hrbp' || who.role === 'hr') ? 'hrbp' : 'manager' });
      const att = P.attendance.todayOf(P.db, { employeeId: who.userId });
      const items = [
        ...leaves.map((l) => ({ title: `${l.name || l.employee_id} 的请假待批`, kind: 'leave', at: l.start_date, status: l.status, id: l.leave_id })),
        ...(att.complete ? [] : [{ title: att.punches.length ? '今日缺少一次打卡' : '今日尚未打卡', kind: 'attendance', at: att.date, status: 'todo' }]),
      ];
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ items }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/p2p' && req.method === 'POST') {
    const P = await loadPlatform();
    const who = (req.platform && req.platform.userId) || 'E005';
    try {
      if (!P.whitelist.isModuleAllowed('SC-05')) throw Object.assign(new Error('采购模块未通过验收'), { code: 403 });
      const body = JSON.parse(await readBody(req, 8192));
      if (body.action === 'requisition') {
        const r = P.p2p.createRequisition(P.db, { supplierId: body.supplierId || 'SUP-001', item: body.item || '移动端申请', amount: body.amount || 1000, requester: who });
        res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(r));
      }
      const out = P.p2p.p2pEndToEnd(P.db, { supplierId: body.supplierId, item: body.item, amount: body.amount || 113000, invoiceAmount: body.invoiceAmount });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ...out, by: who }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/switchover' && (req.method === 'GET' || req.method === 'POST')) {
    const P = await loadPlatform();
    const who = (req.platform && req.platform.userId) || 'E003';
    try {
      if (req.method === 'GET') {
        const q = new URL('http://x' + req.url).searchParams;
        const period = q.get('period') || '2026-12';
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ period, totals: P.switchover.periodTotals(P.db, period), writeback: P.switchover.writebackStatus(P.db) }));
      }
      const body = JSON.parse(await readBody(req, 8192));
      if (body.action === 'opening') return send_json(res, 200, P.switchover.importOpening(P.db, { period: body.period, balances: body.balances, actor: who }));
      if (body.action === 'parallel') return send_json(res, 200, P.switchover.parallelReconcile(P.db, { period: body.period, sourceLines: body.sourceLines, tolerance: body.tolerance, actor: who }));
      if (body.action === 'writeback') {
        if (who !== body.secondApprover && !body.secondApprover) throw Object.assign(new Error('开启回写需第二审批人'), { code: 403 });
        return send_json(res, 200, P.switchover.setWriteback(P.db, { enabled: !!body.enabled, period: body.period, actor: who, secondApprover: body.secondApprover, legalEntity: body.legalEntity }));
      }
      res.writeHead(400); return res.end(JSON.stringify({ error: 'unknown action' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/cockpit' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const out = P.cockpit.cockpit(P.db, { moduleId: q.get('module') || undefined, status: q.get('status') || undefined });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/accounting' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const period = q.get('period') || '2026-12';
      const out = { period, balanceSheetLines: P.statements.accountBalanceSheet(P.db, { period }), seals: P.evoucher.listSeals(P.db, { limit: 5 }), sealAnchor: P.evoucher.verifySealAnchor(P.db) };
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/accounting' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const body = JSON.parse(await readBody(req, 8192));
      const who = (req.platform && req.platform.userId) || 'E003';
      if (body.action === 'reopen') return send_json(res, 200, P.statements.reopenPeriod(P.db, { period: body.period, actor: who, reason: body.reason || 'manual' }));
      if (body.action === 'closeYear') return send_json(res, 200, P.statements.closeYear(P.db, { year: body.year, actor: who }));
      if (body.action === 'anchorSeals') return send_json(res, 200, P.evoucher.anchorSeals(P.db, { by: who }));
      if (body.action === 'verifySealAnchor') return send_json(res, 200, P.evoucher.verifySealAnchor(P.db));
      res.writeHead(400); return res.end(JSON.stringify({ error: 'unknown action' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/evoucher' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const body = JSON.parse(await readBody(req, 16384));
      if (body.action === 'propose') {
        const out = P.evoucher.propose(P.db, { event: body.event, gross: body.gross, taxRate: body.taxRate });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      if (body.action === 'autoPost') {
        const out = P.evoucher.autoPost(P.db, { event: body.event, gross: body.gross, period: body.period, date: body.date, sourceType: body.sourceType || 'manual', sourceId: body.sourceId || 'x', approver: (req.platform && req.platform.userId) || body.approver, taxRate: body.taxRate });
        res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      if (body.action === 'verifySeal') {
        const out = P.evoucher.verifySeal(P.db, body.voucherId);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      res.writeHead(400); return res.end(JSON.stringify({ error: 'unknown action' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/freeze' && (req.method === 'GET' || req.method === 'POST')) {
    const P = await loadPlatform();
    try {
      for (const d of P.freeze.DDL) P.db.exec(d);
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify(P.freeze.status(P.db)));
      }
      const raw = await readBody(req, 4096);
      if (!raw || !raw.trim()) throw Object.assign(new Error('请求体为空'), { code: 400 });
      const body = JSON.parse(raw);
      if (typeof body.frozen !== 'boolean') throw Object.assign(new Error('frozen 必须是布尔值'), { code: 400 });
      const out = P.freeze.setFreeze(P.db, { frozen: body.frozen, actor: (req.platform && req.platform.userId) || 'ops', reason: body.reason || '' });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/ai' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const body = JSON.parse(await readBody(req, 16384));
      const out = P.aiRouter.askPlatform(P, body.q);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/provenance' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const q = new URL('http://x' + req.url).searchParams;
      const runId = q.get('runId');
      const out = runId ? P.connector.traceRow(P.db, { runId, extKey: q.get('extKey') || undefined })
        : { runs: P.connector.runs(P.db, { limit: 20 }) };
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/retention-plan' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const out = P.retention.plan(P.db);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/data-map' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const map = P.dataMap.loadMap();
      const q = new URL('http://x' + req.url).searchParams;
      const pilotModules = ['HR-03', 'SC-05', 'SC-07', 'SC-08', 'SC-25', 'AR-02', 'GL-02', 'GL-03'];
      const pilot = P.dataMap.pilotCoverage(map, pilotModules);
      const filtered = P.dataMap.query(map, { module: q.get('module') || undefined, domain: q.get('domain') || undefined, level: q.get('level') || undefined, dataset: q.get('dataset') || undefined });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ summary: map.summary, pilotCoverage: pilot, checklist: P.dataMap.intakeChecklist(map), ...filtered }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/integration' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      for (const d of P.connector.DDL) P.db.exec(d);
      const scope = JSON.parse(readFileSync(new URL('./data/pilot-scope.json', import.meta.url), 'utf8'));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ scope, connectors: P.manifests.MANIFESTS.map((m) => ({ id: m.id, system: m.system, mode: m.mode, channel: m.channel, objects: m.objects.map((o) => o.name) })), runs: P.connector.runs(P.db, { limit: 10 }) }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/integration/run' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      for (const d of P.connector.DDL) P.db.exec(d);
      const body = JSON.parse(await readBody(req, 4096));
      const def = P.manifests.MANIFESTS.find((m) => m.id === body.connector);
      if (!def) { res.writeHead(404); return res.end(JSON.stringify({ error: '连接器不存在' })); }
      const run = P.connector.ingest(P.db, { manifest: def, sourceFile: body.source, recon: def.reconcile || {} });
      const scope = JSON.parse(readFileSync(new URL('./data/pilot-scope.json', import.meta.url), 'utf8'));
      const recon = (scope.reconciliations || []).find((r) => r.object === run.object) || { id: 'R-ADHOC', dimensions: ['订单数'], tolerance: 0.01 };
      const shadow = P.connector.shadowReconcile(P.db, { runId: run.runId, recon });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ run, shadow }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/catalog' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const cat = P.catalog.loadCatalog();
      const st = P.crud.stats(P.db, cat);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ ...P.catalog.catalogStats(cat), rows: st.rows, byDomainRows: st.byDomain, modules: cat.map((m) => ({ id: m.id, name: m.name, domain: m.domain, states: m.states, fields: m.fields })) }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname.startsWith('/api/platform/m/')) {
    const P = await loadPlatform();
    const who = req.platform || {};
    const parts = pathname.split('/').filter(Boolean).slice(3);
    const modId = decodeURIComponent(parts[0] || '');
    if (!P.whitelist.isModuleAllowed(modId)) { res.writeHead(403); return res.end(JSON.stringify({ error: `模块未通过验收，禁止调用：${modId}` })); }
    try {
      if (req.method === 'GET' && parts.length === 1) {
        const out = P.crud.list(P.db, modId, { limit: 200, role: (req.platform && req.platform.role) || 'employee' });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify(out));
      }
      if (req.method === 'GET' && parts.length === 2) {
        const out = P.crud.get(P.db, modId, decodeURIComponent(parts[1]), { role: (req.platform && req.platform.role) || 'employee' });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify(out));
      }
      if (req.method === 'POST' && parts.length === 1) {
        const body = JSON.parse(await readBody(req, 65536));
        const out = P.crud.create(P.db, modId, { data: body.data || {}, actor: who.userId, role: who.role });
        res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      if (req.method === 'POST' && parts[2] === 'transition') {
        const body = JSON.parse(await readBody(req, 16384));
        const out = P.crud.transition(P.db, modId, decodeURIComponent(parts[1]), { to: body.to, note: body.note, actor: who.userId, role: who.role });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(out));
      }
      res.writeHead(405); return res.end(JSON.stringify({ error: 'method not allowed' }));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/statements' && req.method === 'GET') {
    const P = await loadPlatform();
    const q = new URL('http://x' + req.url).searchParams;
    const period = q.get('period') || undefined;
    try {
      const tb = P.statements.trialBalanceSheet(P.db, { period });
      const bs = P.statements.balanceSheet(P.db, { period });
      const pl = P.statements.incomeStatement(P.db, { period });
      const cf = P.statements.cashFlow(P.db, { period });
      const ag = P.statements.aging(P.db, {});
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ trialBalance: { balanced: tb.balanced, debit: tb.totalDebit, credit: tb.totalCredit, accounts: tb.accounts.length },
        balanceSheet: { assets: bs.assets, liabilities: bs.liabilities, equity: bs.equity, balanced: bs.balanced, detail: bs.detail },
        incomeStatement: pl, cashFlow: cf, aging: ag }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/engines' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const out = { engines: [] };
      const du = await P.duck.crossCheck(P.db);
      out.engines.push({ name: 'sqlite', role: 'OLTP 事务库', version: '3.54', debit: du.sqlite.debit, ok: true });
      out.engines.push({ name: 'duckdb', role: '列存分析 + Parquet', version: du.version, debit: du.duckdb.debit, netProfit: du.duckdb.netProfit, ok: du.ok, diff: du.diff });
      const pg = await P.pgRehearsal.rehearse(P.db);
      out.engines.push({ name: 'pglite(PostgreSQL 19)', role: '迁移演练 / PG 方言', version: pg.version, debit: pg.sqlite.debit, pgDebit: pg.pg.debit, triggerBlocked: pg.triggerBlocked, ok: pg.ok });
      out.ok = out.engines.every((e) => e.ok);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/ontology' && req.method === 'GET') {
    const P = await loadPlatform();
    try {
      const onto = P.ontology.loadOntology();
      const v = P.ontology.validateOntology(P.db, onto);
      const a = P.ontology.runAxioms(P.db, onto);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ ...onto, validation: v, result: a }));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/modules' && (req.method === 'GET' || req.method === 'HEAD')) {
    const P = await loadPlatform();
    const c = (q) => { try { return P.db.prepare(q).get().c; } catch { return null; }; };
    const s = (q) => { try { return P.db.prepare(q).get().s; } catch { return null; }; };
    const data = {
      finance: { expenses: c('SELECT COUNT(*) c FROM expense'), budgets: c('SELECT COUNT(*) c FROM budget'),
        budgetUsed: s('SELECT COALESCE(SUM(used),0) s FROM budget'), periods: c('SELECT COUNT(*) c FROM period_close WHERE closed=1') },
      supply: { stockItems: c('SELECT COUNT(*) c FROM stock_balance'), txn: c('SELECT COUNT(*) c FROM inventory_txn'),
        stockQty: s('SELECT COALESCE(SUM(qty),0) s FROM stock_balance') },
      asset: { total: c('SELECT COUNT(*) c FROM asset'), assigned: c("SELECT COUNT(*) c FROM asset WHERE status='assigned'"),
        depreciations: c('SELECT COUNT(*) c FROM asset_depreciation'), bookValue: s('SELECT COALESCE(SUM(book_value),0) s FROM asset') },
      project: { timesheets: c('SELECT COUNT(*) c FROM timesheet'), hours: s('SELECT COALESCE(SUM(hours),0) s FROM timesheet'),
        milestones: c('SELECT COUNT(*) c FROM milestone') },
      product: { releases: c('SELECT COUNT(*) c FROM release') },
      strategy: { checkins: c('SELECT COUNT(*) c FROM okr_checkin') },
      hr: { goals: c('SELECT COUNT(*) c FROM perf_goal'), reviews: c('SELECT COUNT(*) c FROM perf_review'),
        leaveBalances: c('SELECT COUNT(*) c FROM leave_balance'), payrollRuns: c('SELECT COUNT(*) c FROM payroll_run'),
        payrollItems: c('SELECT COUNT(*) c FROM payroll_item') },
      knowledge: { documents: c('SELECT COUNT(*) c FROM document'), chunks: c('SELECT COUNT(*) c FROM doc_chunk') }
    };
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(data));
  }

  if (pathname === '/api/platform/modules/run' && req.method === 'POST') {
    const P = await loadPlatform();
    try {
      const out = P.modules.runAllModules(P.db, {});
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/loops' && req.method === 'POST') {
    if (!authOk(req)) { res.writeHead(401); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const P = await loadPlatform();
      const body = JSON.parse(await readBody(req, 16384));
      const who = req.platform || {};
      const which = body.loop;
      // 身份只来自 token；闭环内每一步用不同角色，但都由服务端决定
      // 闭环内固定三种角色，职责分离天然成立；token 只负责授权调用
      const out = which === 'procure' ? P.service.procureClosedLoop(P.db)
        : which === 'order2cash' ? P.service.orderToCashLoop(P.db, { actor: 'E004', finance: 'E003' })
        : which === 'recruit' ? P.service.recruitLoop(P.db)
        : null;
      if (!out) { res.writeHead(400); return res.end(JSON.stringify({ error: '未知闭环：' + which })); }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 400); }
  }

  if (pathname === '/api/platform/etl' && req.method === 'POST') {
    if (!authOk(req)) { res.writeHead(401); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const P = await loadPlatform();
      const out = P.etl.runEtl(P.db, { instances: [] });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) { return sendErr(res, e, 500); }
  }

  if (pathname === '/api/platform/audit' && req.method === 'GET') {
    if (!authOk(req)) { res.writeHead(401); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    const P = await loadPlatform();
    const chain = P.audit.verifyChain(P.db);
    const anchor = P.audit.verifyAgainstAnchor(P.db);
    const rows = P.db.prepare('SELECT id,at,actor,action,object_type,object_id,hash,prev_hash FROM audit_log ORDER BY seq DESC LIMIT 50').all();
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ chain, anchor, entries: rows }));
  }

  if (pathname === '/api/platform/trial-balance' && req.method === 'GET') {
    if (!authOk(req)) { res.writeHead(401); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    const P = await loadPlatform();
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(P.finance.trialBalance(P.db, null)));
  }

  if (pathname === '/api/retention' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const body = await readFile(join(ROOT, 'data', 'retention-plan.json'));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: '归档计划未生成，请运行 node web/build/retention-plan.mjs' }));
    }
  }

  if (pathname === '/api/datasets' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const { loadDatasets } = await loadDataset();
      const list = await loadDatasets();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ datasets: list }));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: String(e.message || e) }));
    }
  }

  if (pathname === '/api/objects' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const { loadObjects } = await loadObject();
      const list = await loadObjects();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ objects: list }));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: String(e.message || e) }));
    }
  }

  if (pathname === '/api/connectors' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const { loadManifests } = await loadConnector();
      const list = await loadManifests();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ connectors: list }));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: String(e.message || e) }));
    }
  }

  if (pathname === '/api/workflows' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const { list } = await loadWorkflow();
      const out = await list();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(out));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: String(e.message || e) }));
    }
  }

  if ((pathname === '/api/workflows/start' || pathname === '/api/workflows/decision') && req.method === 'POST') {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const body = JSON.parse(await readBody(req, 16384));
      const { start, decide } = await loadWorkflow();
      const out = pathname.endsWith('/start') ? await start(body) : await decide(body);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: String(e.message || e) }));
    }
  }

  if (pathname === '/api/login' && req.method === 'POST') {
    const ip = clientIp(req);
    if (throttled(ip)) {
      res.writeHead(303, { location: '/login?e=2', 'retry-after': '300' });
      return res.end();
    }
    let pw = '';
    try {
      const body = await readBody(req);
      if ((req.headers['content-type'] || '').includes('application/json')) {
        pw = String(JSON.parse(body).password || '');
      } else {
        pw = new URLSearchParams(body).get('password') || '';
      }
    } catch {}
    if (!pw || !same(pw, PASSWORD)) {
      noteFailure(ip);
      return redirect(res, '/login?e=1');
    }
    FAILS.delete(ip);
    const exp = Date.now() + TTL;
    return redirect(res, '/', {
      'set-cookie': `${COOKIE}=${cookieFor(exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL / 1000}`,
    });
  }

  if (pathname === '/api/logout') {
    return redirect(res, '/login', {
      'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    });
  }

  if (['/api/assets', '/api/talent-data', '/api/organization-graph'].includes(pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    try {
      const file = pathname === '/api/assets' ? 'assets.json' : pathname === '/api/talent-data' ? 'talent-data.json' : 'organization-graph.json';
      const body = await readFile(join(ROOT, 'data', file));
      return sendBody(req, res, 200, 'application/json; charset=utf-8', body, { 'cache-control': 'no-cache' });
    } catch {
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: '项目模拟数据快照未生成，请重新部署' }));
    }
  }

  if (pathname === '/api/report' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    const key = (url.searchParams.get('key') || '').toLowerCase();
    // 优先返回新的完整报告（10k+ 字、9 图、20+ 节）；旧 12 节模板仅在没有新文件时兜底。
    if (/^[a-z0-9-]{2,40}$/i.test(key)) {
      try {
        const raw = await readFile(join(ROOT, 'data', 'reports', key + '.json'), 'utf8');
        return sendBody(req, res, 200, 'application/json; charset=utf-8', raw, { 'cache-control': 'no-store' });
      } catch {}
    }
    const { buildReport } = await loadReports();
    const r = buildReport(key);
    if (!r) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unknown report' })); }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(r));
  }

  if (pathname === '/api/talent-search' && (req.method === 'GET' || req.method === 'POST')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    const ip = clientIp(req);
    if (!searchAllowed(ip)) { res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'retry-after': '60' }); return res.end(JSON.stringify({ error: '检索过于频繁，请稍后再试', retryAfterSec: 60 })); }
    let opts = {};
    try {
      if (req.method === 'POST') {
        const body = await readBody(req, 8192);
        opts = (req.headers['content-type'] || '').includes('application/json') ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
      } else {
        opts = {
          q: url.searchParams.get('q') || '',
          mode: url.searchParams.get('mode') || 'search',
          seedId: url.searchParams.get('seedId') || '',
          limit: url.searchParams.get('limit') || 12,
        };
      }
    } catch { res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ error: 'bad body' })); }
    if (opts.limit !== undefined && opts.limit !== '' && !/^\d+$/.test(String(opts.limit))) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'limit 必须是 1–60 的整数' }));
    }
    try {
      const { searchTalent } = await loadTalentSearch();
      const out = await searchTalent({
        mode: opts.mode,
        q: opts.q,
        seedId: opts.seedId,
        name: opts.name,
        limit: opts.limit,
        filters: opts.filters && typeof opts.filters === 'object' ? opts.filters : undefined,
      });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    } catch (e) {
      const code = e.code === 'SEED_NOT_FOUND' ? 404 : 500;
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: '检索服务异常：' + e.message }));
    }
  }

  if (pathname === '/api/ask' && (req.method === 'GET' || req.method === 'POST')) {
    if (!authOk(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    const ip = clientIp(req);
    if (!askAllowed(ip)) { res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'retry-after': '60' }); return res.end(JSON.stringify({ error: '请求过于频繁，请稍后再试', retryAfterSec: 60 })); }
    let q = '';
    try {
      if (req.method === 'POST') {
        const body = await readBody(req, 8192);
        q = (req.headers['content-type'] || '').includes('application/json') ? String(JSON.parse(body).q || '') : (new URLSearchParams(body).get('q') || '');
      } else {
        q = url.searchParams.get('q') || '';
      }
    } catch { res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ error: 'bad body' })); }
    q = q.trim().slice(0, 300);
    if (!q) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: '缺少问题' })); }
    try {
      const { ask } = await loadAsk();
      const out = await ask(q);
      // 字段契约稳定：hits 与 sources 同源，cached 恒为布尔
      const body = { ...out, hits: out.hits || out.sources || [], cached: out.cached === true };
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(body));
    } catch (e) {
      // 细节只进服务端日志：不把密钥、路径或上游原文回显给浏览器
      console.error('[ask] 处理失败:', e && e.stack ? e.stack : e);
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: '服务异常，请稍后再试' }));
    }
  }

  const authed = authOk(req);

  if (pathname === '/login') {
    if (authed) return redirect(res, '/');
    try { return await serveFile(res, join(ROOT, 'login.html'), req.method === 'HEAD', req); } catch {}
    res.writeHead(404); return res.end('login page missing');
  }

  // 静态资源不需要登录：否则 CSS/JS 被 303 成登录页 HTML，页面必然白屏
  const isAsset = pathname.startsWith('/vendor/')
    || /\.(css|js|mjs|map|woff2?|ttf|png|jpe?g|webp|svg|ico|json|txt)$/i.test(pathname);

  if (!authed && !isAsset) {
    return redirect(res, '/login');
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD, POST', 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: 'method not allowed', allow: ['GET', 'HEAD', 'POST'] }));
  }

  
const WORKBENCH_BACK = `<style>
/* /workbench 是从另一项目同步的落地页：只做展示层增强，不改它的内容与逻辑 */
.wb-back{position:fixed;right:18px;bottom:18px;z-index:9999;display:inline-flex;align-items:center;gap:8px;
  padding:12px 16px;border-radius:999px;background:#0b1424;color:#fff;text-decoration:none;
  font:600 13px/1 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;box-shadow:0 10px 28px rgba(11,20,36,.28)}
.wb-back:hover{background:#14233d}
.wb-back span{font-size:11px;font-weight:400;color:#9fb2cd}
@media(max-width:760px){
  .wb-back{left:14px;right:14px;bottom:14px;justify-content:center}
  .flow{overflow-x:auto;-webkit-overflow-scrolling:touch;flex-wrap:nowrap!important;padding-bottom:8px}
  .flow .step{flex:0 0 150px}
}
</style>
<a class="wb-back" href="app.html#ask">← 返回 AI 人力资源工作台 <span>登录后可用</span></a>`;

async function serveWorkbench(res, head) {
  const target = join(ROOT, 'index.html');
  const html = await readFile(target);
  const out = html.toString('utf8').replace('</body>', WORKBENCH_BACK + '\n</body>');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(head ? '' : out);
}

  const mapped = ROUTES[pathname];
  const canonical = canonicalAppLocation(pathname, url.search);
  if (canonical) return redirect(res, canonical, { 'cache-control': 'no-store' });
  if (pathname === '/workbench') {
    try { return await serveWorkbench(res, req.method === 'HEAD'); } catch (e) { /* fall through */ }
  }
  const target = mapped ? join(ROOT, mapped) : safePath(pathname);
  if (!target) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('bad request');
  }

  try {
    if (await serveFile(res, target, req.method === 'HEAD', req)) return;
  } catch {}

  try {
    const idx = join(target, 'app.html');
    if (await serveFile(res, idx, req.method === 'HEAD', req)) return;
  } catch {}

  res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><meta charset="utf-8"><title>404</title><p>404 Not Found</p>');
});

init().then(() => {
  server.listen(PORT, HOST, () => {
    console.log(`[aiflee-site] http://${HOST}:${PORT} root=${ROOT} pid=${process.pid}`);
  });
}).catch((e) => {
  console.error('[aiflee-site] init failed', e);
  process.exit(1);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
