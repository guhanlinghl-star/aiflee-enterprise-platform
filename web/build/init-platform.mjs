// build/init-platform —— 首次建库：schema + 合成数据 + 过账 + ETL + 审计锚点。
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../lib/platform/db.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { anchorChain } from '../lib/platform/audit.mjs';
import { loadCatalog, allDdl } from '../lib/platform/catalog.mjs';
import { seedModules } from '../lib/platform/seed-modules.mjs';
import { DDL as INTAKE_DDL, ingest } from '../lib/integration/connector.mjs';
import { MANIFESTS } from '../lib/integration/manifests.mjs';
import { syncGraph } from '../lib/graph/edge.mjs';
import { checkGraphIntegrity } from '../lib/graph/integrity.mjs';
import * as chatMod from '../lib/collab/chat.mjs';
import * as meetingMod from '../lib/collab/meeting.mjs';
import { seedScenario } from '../lib/platform/seed-scenario.mjs';
import { seedTenant, ensureDimensions, crossTenantCheck } from '../lib/platform/tenant.mjs';
import { seedTaxCodes, computeVat } from '../lib/accounting/tax.mjs';
import { seedRules } from '../lib/accounting/evoucher.mjs';
import { seedSites } from '../lib/hr/attendance.mjs';
import { seedBalances } from '../lib/hr/leave.mjs';
import { DDL as eventDDL } from '../lib/ontology/recording.mjs';
import { DDL as aiDDL } from '../lib/ontology/ai-evidence.mjs';
import { DDL as emailDDL } from '../lib/integration/email.mjs';
import { DDL as adsDDL } from '../lib/marketing/ads.mjs';
import { DDL as p2pDDL } from '../lib/supply/p2p.mjs';
import { DDL as attendanceDDL } from '../lib/hr/attendance.mjs';
import { DDL as leaveDDL } from '../lib/hr/leave.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { index as kbIndex } from '../lib/knowledge/search.mjs';
import { reconcileAll } from '../lib/platform/recon.mjs';
import { validateOntology, runAxioms } from '../lib/platform/ontology.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DB = resolve(ROOT, 'web/data/platform.db');
const force = process.argv.includes('--force');

if (existsSync(DB) && !force) {
  console.log('platform.db 已存在，跳过（--force 重建）');
  process.exit(0);
}
const db = open(DB);
// 平台层基础设施：幂等，不依赖是否首次建库
{
  seedTenant(db); ensureDimensions(db); seedTaxCodes(db); seedRules(db);
  for (const d of [...eventDDL, ...aiDDL, ...emailDDL, ...adsDDL, ...p2pDDL, ...attendanceDDL, ...leaveDDL]) { try { db.exec(d); } catch {} }

// 142 模块表（幂等）
for (const stmt of allDdl(loadCatalog()).split(';\n\n').map((s) => s.trim()).filter(Boolean)) {
  try { db.exec(stmt.replace(/;$/, '')); } catch {}
}
const has = db.prepare('SELECT COUNT(*) c FROM employee').get().c;
if (has === 0) {
  seed(db);
  const fin = bootstrapLedger(db);
  const etl = runEtl(db, { instances: [] });
  // 一次性把八大模块全部跑出数据，保证门户一打开就有内容
  const mods = runAllModules(db);
  // 结构感知分块 + 嵌入（幂等）
  const docs = db.prepare('SELECT document_id,title,acl FROM document').all();
  for (const d of docs) {
    const body = db.prepare('SELECT text FROM doc_chunk WHERE document_id=? AND seq=0').get(d.document_id)?.text
      || `《${d.title}》为合成制度文件。`;
    await kbIndex({ db, documentId: d.document_id, text: '# ' + d.title + '\n' + body, acl: d.acl || 'employee,manager' });
  }
  const moduleSeed = seedModules(db);
  // 业务场景：30 天采购/销售/收付，把链路压出真实形状
  const scenario = seedScenario(db, { days: 30 });
  // P0.5 平台层：多法人维度预埋 + 主数据 + 税务
  const tenant = seedTenant(db);
  const patched = ensureDimensions(db);
  seedTaxCodes(db);
  const tenantCheck = crossTenantCheck(db);
  const vat = computeVat(db, { period: '2026-12' });
  // 企业沟通 + 会议：给页面一打开就有内容（合成数据）
  const ch = chatMod.createChannel(db, { name: '采购协同', purpose: '采购/财务/业务协同', createdBy: 'E005', members: ['E002', 'E003', 'E001'] });
  chatMod.postMessage(db, { channelId: ch.channelId, authorId: 'E005', body: '本月采购申请已全部提交，超 5 万的请财务复核。' });
  const ch2 = chatMod.createChannel(db, { name: '经营分析', createdBy: 'E002', members: ['E003', 'E001'] });
  chatMod.postMessage(db, { channelId: ch2.channelId, authorId: 'E002', body: '周一例会照常，议题：毛利与回款。' });
  const mt = meetingMod.createMeeting(db, { title: '10月经营分析会', organizer: 'E002', transcript: '决定下月起采购超 5 万统一走财务复核。\n李强负责整理超标清单，本周五提交。\n王芳跟进供应商准入材料。\n外包方案下次讨论再议。' });
  // 只读接入（G02）：HR + ERP 两个源各跑一次真实文件，落暂存与对账
  for (const d of INTAKE_DDL) db.exec(d);
  const intake = [];
  for (const m of MANIFESTS) {
    const file = { 'hr-employees': 'hr-employees.json', 'erp-purchase-orders': 'erp-pos.json' }[m.id];
    try { intake.push(ingest(db, { manifest: m, sourceFile: file, recon: m.reconcile || {} })); } catch (e) { intake.push({ connector: m.id, status: 'error', error: e.message }); }
  }
  const graph = syncGraph(db);
  const graphCheck = checkGraphIntegrity(db);
  const rec = reconcileAll(db);
  const onto = validateOntology(db);
  const ax = runAxioms(db);
  const anchor = anchorChain(db, 'bootstrap');
  const tb = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='debit' THEN amount_cents END),0) d,
    COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents END),0) c FROM voucher_line`).get();
  console.log(JSON.stringify({
    seeded: true, vouchers: db.prepare('SELECT COUNT(*) c FROM voucher').get().c,
    balanced: tb.d === tb.c, debitCents: tb.d,
    etlOk: etl.results.filter((r) => r.status === 'ok').length + '/' + etl.results.length,
    etlRows: etl.results.reduce((n, r) => n + r.rows_out, 0),
    auditEntries: anchor.entries, anchor: anchor.signature.slice(0, 12),
    financeErrors: fin.errors.length,
    modulesOk: Object.values(mods.modules).filter((x) => x.ok).length + '/' + Object.keys(mods.modules).length,
    reconOk: rec.ok, reconItems: rec.items.map((i) => `${i.name}:${i.diff}`),
    ontology: { objects: onto.objects, relations: onto.relations, axioms: onto.axioms, structural: onto.ok },
    axiomsPassed: `${ax.passed}/${ax.total}`,
    moduleRows: moduleSeed.created, moduleAdvanced: moduleSeed.advanced, scenario,
    tenant, dimensionColumns: patched.length, tenantCheck: tenantCheck.ok, vat12: vat,
    attendanceSites: sites.sites, leaveBalances: leaveBal.balances,
    intake: intake.map((i) => `${i.connector}:${i.status}:${i.rows_out ?? 0}`),
    graphEdges: graph.edges, graphIntegrity: graphCheck.ok,
    chat: chatMod.stats(db), meeting: mt.meetingId
  }, null, 2));
} else {
  console.log('已有数据，跳过 seed');
}
}

// 幂等增补：法人口径/规则/打卡点/假期额度（老库也要补齐）
const sites = seedSites(db);
const leaveBal = seedBalances(db);
db.close();
