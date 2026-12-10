// ontology —— 字段字典 / 记录分级 / 事件链 / AI 证据与人工闸门。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { allDdl, loadCatalog } from '../lib/platform/catalog.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { buildDictionary, validateDictionary, checkDomainMinimums, loadDictionary, metrics } from '../lib/ontology/dictionary.mjs';
const loadDictMetrics = () => metrics(loadDictionary());
import { classify, appendEvent, verifyEventChain, replayStream } from '../lib/ontology/recording.mjs';
import { recordInvocation, confirmInvocation, assertHumanConfirmed, aiEvidenceReport, AI_GATES, recordRejection, confirmDual, requiresDual } from '../lib/ontology/ai-evidence.mjs';

test('字典：607+ 字段全部可校验，且无重复/非法枚举', () => {
  const dict = loadDictionary();
  const v = validateDictionary(dict);
  assert.ok(dict.summary.fields >= 607, '字段数：' + dict.summary.fields);
  assert.equal(v.ok, true, v.problems.slice(0, 5).join(' | '));
  assert.deepEqual(v.problems, []);
});

test('字典：五域最小字段集齐全（曾缺 supplier_id/status/object_type 等，已补）', () => {
  const m = checkDomainMinimums(loadDictionary());
  assert.equal(m.ok, true, JSON.stringify(m.items.filter((x) => !x.ok)));
});

test('字典：覆盖率与确认率分开报，确认率不冒充推断', () => {
  const d = loadDictMetrics();
  assert.ok(d.coverage >= 0.95, '覆盖率应 ≥95%：' + d.coverage);
  assert.equal(d.confirmation, 0, '尚无人工签字，确认率必须为 0（不得虚报）');
  assert.equal(d.pending.length, 0, '待确认清单应为空或如实列出');
});

test('记录分级：过账/关账 = 事件溯源；草稿创建 = 可派生；未登记动作拒绝', () => {
  assert.equal(classify('voucher.post').level, 'event_sourced');
  assert.equal(classify('period.reopen').level, 'event_sourced');
  assert.equal(classify('crud.create').level, 'derivable');
  assert.equal(classify('crud.transition').level, 'state_snapshot');
  assert.equal(classify('unknown.action').level, 'unclassified');
});

test('事件链：幂等去重、哈希连续、可重放', () => {
  const d = open(':memory:');
  const a = appendEvent(d, { streamType: 'voucher', streamId: 'V1', action: 'voucher.post', actor: 'E003', payload: { n: 1 }, idempotencyKey: 'k1' });
  const b = appendEvent(d, { streamType: 'voucher', streamId: 'V1', action: 'voucher.post', actor: 'E003', payload: { n: 1 }, idempotencyKey: 'k1' });
  assert.equal(a.duplicated, false);
  assert.equal(b.duplicated, true);
  appendEvent(d, { streamType: 'voucher', streamId: 'V1', action: 'voucher.reverse', actor: 'E003', payload: { n: -1 }, idempotencyKey: 'k2' });
  const chain = verifyEventChain(d);
  assert.equal(chain.events, 2);
  assert.equal(chain.ok, true);
  assert.deepEqual(replayStream(d, { streamType: 'voucher', streamId: 'V1' }).actions, ['voucher.post', 'voucher.reverse']);
  d.close();
});

test('事件链：篡改任一事件即验链失败', () => {
  const d = open(':memory:');
  appendEvent(d, { streamType: 'voucher', streamId: 'V2', action: 'voucher.post', actor: 'E003', payload: { n: 1 }, idempotencyKey: 'a' });
  appendEvent(d, { streamType: 'voucher', streamId: 'V2', action: 'voucher.post', actor: 'E003', payload: { n: 2 }, idempotencyKey: 'b' });
  assert.equal(verifyEventChain(d).ok, true);
  d.prepare("UPDATE event_log SET payload_json='{\"n\":99}' WHERE seq=2").run();
  assert.equal(verifyEventChain(d).ok, false, '篡改后必须断链');
  d.close();
});

test('AI 闸门：无人工确认拒绝；建议人不能自确认；内容变更后旧确认失效', () => {
  const d = open(':memory:');
  const inv = recordInvocation(d, { purpose: 'post', modelId: 'm', promptVersion: 'p1', inputRef: 'doc:1', input: '草稿A', invokedBy: 'AI' });
  assert.throws(() => assertHumanConfirmed(d, { invocationId: inv.invocationId, action: 'voucher.post' }), /人工确认/);
  assert.throws(() => confirmInvocation(d, { invocationId: inv.invocationId, confirmedBy: 'AI', content: '草稿A' }), /不能同一人/);
  confirmInvocation(d, { invocationId: inv.invocationId, confirmedBy: 'E003', content: '草稿A' });
  assert.equal(assertHumanConfirmed(d, { invocationId: inv.invocationId, action: 'voucher.post', confirmedBy: 'E003', currentContent: '草稿A' }).ok, true);
  assert.throws(() => assertHumanConfirmed(d, { invocationId: inv.invocationId, action: 'voucher.post', confirmedBy: 'E003', currentContent: '草稿B' }), /旧确认失效/);
  const r = aiEvidenceReport(d);
  assert.ok(r.denied >= 2);
  assert.ok(Object.keys(AI_GATES).length === 6);
  d.close();
});

test('AI 证据：被拒建议留存；高风险动作要求双人确认', () => {
  const d = open(':memory:');
  const a = recordInvocation(d, { purpose: 'post', modelId: 'm', promptVersion: 'p1', inputRef: 'doc:2', input: '草稿B', invokedBy: 'deepseek', proposer: 'E003' });
  recordRejection(d, { invocationId: a.invocationId, rejectedBy: 'E002', reason: '科目错误' });
  assert.equal(aiEvidenceReport(d).rejected, 1);
  const b = recordInvocation(d, { purpose: 'post', modelId: 'm', promptVersion: 'p1', inputRef: 'doc:3', input: '草稿C', invokedBy: 'deepseek', proposer: 'E003' });
  assert.throws(() => confirmDual(d, { invocationId: b.invocationId, first: 'E002', second: 'E002', content: 'x' }), /两名不同/);
  assert.equal(confirmDual(d, { invocationId: b.invocationId, first: 'E002', second: 'E001', content: '草稿C' }).first, 'E002');
  assert.equal(requiresDual('period.reopen'), true);
  assert.equal(requiresDual('crud.create'), false);
  d.close();
});

// ---------------- 登记/落实分离 + 锚定队列 + 反关账发事件 ----------------
import { coverageReport, levelOf, REALIZED } from '../lib/ontology/registry.mjs';
import { queueAnchor, flushAnchors } from '../lib/ontology/recording.mjs';
import { closePeriod } from '../lib/platform/modules.mjs';
import { reopenPeriod } from '../lib/accounting/statements.mjs';

test('登记率与落实率必须分开：登记 100%，落实只认真的发事件的动作', () => {
  const c = coverageReport();
  assert.equal(c.unregistered, 0);
  assert.equal(c.registrationRate, 1);
  assert.ok(c.explicitRate > 0, '显式定级率应 >0');
  assert.ok(c.realizedRate < 0.05, '落实率必须远小于登记率（当前 ' + c.realizedRate + '）');
  assert.equal(c.realized, REALIZED.length);
});

test('对象×动作定级：供应商建档=事件级，备注=可派生，未登记动作=unclassified', () => {
  assert.equal(levelOf('Supplier', 'create').level, 'event_sourced');
  assert.equal(levelOf('Note', 'create').level, 'derivable');
  assert.equal(levelOf('Whatever', 'frobnicate').level, 'unclassified');
});

test('反关账发事件并重新排队锚定；锚定队列可幂等落锚', () => {
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d); bootstrapLedger(d); runEtl(d, { instances: [] }); runAllModules(d);
  closePeriod(d, { period: '2025-02' });
  reopenPeriod(d, { period: '2025-02', actor: 'E003', reason: 'qa' });
  const chain = verifyEventChain(d);
  assert.ok(chain.events >= 2, '关账与反关账都应发事件：' + chain.events);
  assert.equal(chain.ok, true);
  const a = flushAnchors(d, {});
  assert.ok(a.flushed >= 1, '待锚定应被落锚');
  const b = flushAnchors(d, {});
  assert.equal(b.flushed, 0, '重复落锚应幂等');
  d.close();
});

test('幂等键含动作：同一来源"过账→反冲→再过账"不会撞键', () => {
  const d = open(':memory:');
  const a = appendEvent(d, { streamType: 'voucher', streamId: 'V9', action: 'voucher.post', actor: 'E', payload: { n: 1 }, idempotencyKey: 'src:1' });
  appendEvent(d, { streamType: 'voucher', streamId: 'V9', action: 'voucher.reverse', actor: 'E', payload: { n: 1 }, idempotencyKey: 'src:1' });
  const c = appendEvent(d, { streamType: 'voucher', streamId: 'V9', action: 'voucher.post', actor: 'E', payload: { n: 1 }, idempotencyKey: 'src:1' });
  assert.equal(a.duplicated, false);
  assert.equal(c.duplicated, true, '同动作同来源应去重');
  assert.equal(verifyEventChain(d).events, 2);
  d.close();
});

// ---------------- 流程 IR → 本体编译 ----------------
import { readFileSync, readdirSync } from 'node:fs';
import { create, transition } from '../lib/platform/crud.mjs';
import { pendingTransitions } from '../lib/process/ir.mjs';
import { validateIR, compile, diffAgainst } from '../lib/process/ir.mjs';
const fsMod = { readFileSync, readdirSync };
import { coverageReport as regCov, irAdditions } from '../lib/ontology/registry.mjs';

test('流程 IR：P2P/请假/广告 三份都能编译，且缺字段会拒绝', () => {
  const fs = fsMod;
  const dir = 'web/data/processes';
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ir.json'));
  assert.ok(files.length >= 3);
  for (const f of files) {
    const ir = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8'));
    assert.equal(validateIR(ir).ok, true, f + '：' + validateIR(ir).problems.join('；'));
    const c = compile(ir);
    assert.ok(c.actions.length >= 2);
    assert.ok(c.invariants.length >= 2);
    assert.ok(c.hash.length === 64);
  }
});

test('流程 IR：编译是确定性的（同输入同哈希）', () => {
  const fs = fsMod;
  const ir = JSON.parse(fs.readFileSync('web/data/processes/p2p.ir.json', 'utf8'));
  assert.equal(compile(ir).hash, compile(ir).hash);
});

test('流程 IR：编译出的动作自动进登记表（流程即配置）', () => {
  const adds = irAdditions();
  assert.ok(adds.length >= 10, 'IR 应产出登记增量：' + adds.length);
  const cov = regCov();
  assert.equal(cov.unregistered, 0);
  assert.ok(cov.rows.some((r) => r.source === 'ir'));
});

test('流程 IR：与现状对账能指出未登记/未落实/缺对象', () => {
  const fs = fsMod;
  const ir = JSON.parse(fs.readFileSync('web/data/processes/p2p.ir.json', 'utf8'));
  const c = compile(ir);
  const reg = regCov();
  const d = diffAgainst(c, { registryRows: reg.rows, realized: [] });
  assert.deepEqual(d.actionsUnregistered, []);
  assert.ok(d.actionsRegisteredButNotRealized.length >= 1, '应有待落实动作');
  assert.ok(Array.isArray(d.objectsMissing));
});

// ---------------- 代理 A/B 指出的缺陷回归 ----------------
test('事件幂等：键含记录+from→to+序号，同记录回环不吞事件', () => {
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d);
  const r = create(d, 'HR-03', { data: { name: '李四', org_id: 'OU1', status: 'probation' }, actor: 'system', role: 'hr' });
  transition(d, 'HR-03', r.id, { to: 'active', actor: 'E001', role: 'hr' });
  assert.equal(verifyEventChain(d).events, 1, '高风险模块的 transition 必须发事件');
  transition(d, 'HR-03', r.id, { to: 'left', actor: 'E001', role: 'hr' });
  assert.equal(verifyEventChain(d).events, 2, '再次推进必须产生新事件');
  d.close();
});

test('一步任务：默认过滤管理终态，且给"为什么可推进"', () => {
  const fs2 = fsMod;
  const proc = JSON.parse(fs2.readFileSync('web/data/processes/compiled.json', 'utf8'));
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d); bootstrapLedger(d); runEtl(d, { instances: [] }); runAllModules(d);
  const all = pendingTransitions(d, { processes: proc.processes.filter((x) => x.valid), includeTerminal: true });
  const filtered = pendingTransitions(d, { processes: proc.processes.filter((x) => x.valid) });
  assert.ok(filtered.length <= all.length);
  assert.ok(filtered.every((t) => !['archived', 'closed', 'cancelled', 'rejected', 'retired'].includes(t.to)), '不应含管理终态');
  assert.ok(filtered.every((t) => t.why && t.why.length > 4), '每条任务必须能解释为什么可推进');
  d.close();
});

// ---------------- IR 守卫 / 权限过滤 / 并发 ----------------
import { assertTransitionAllowed } from '../lib/process/guard.mjs';

test('IR 守卫：声明了合法转移时，运行期拒绝越界转移（IR 是入口）', () => {
  const ok = assertTransitionAllowed('SC-05', 'draft', 'submitted');
  assert.equal(ok.constrained, true);
  assert.equal(ok.allowed, true);
  const bad = assertTransitionAllowed('SC-05', 'draft', 'paid');
  assert.equal(bad.allowed, false);
  assert.ok(bad.allowedTo.includes('submitted'));
  // A7 之后所有模块都有前向声明：TX-01 draft→active 允许，active→draft 被拒
  assert.equal(assertTransitionAllowed('TX-01', 'draft', 'active').allowed, true);
  assert.equal(assertTransitionAllowed('TX-01', 'active', 'draft').allowed, false);
});

test('并发推进：同一记录只允许一次成功（第二次读到的状态已变）', () => {
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d);
  const r = create(d, 'HR-03', { data: { name: '并发', org_id: 'OU1', status: 'probation' }, actor: 'system', role: 'hr' });
  const a = transition(d, 'HR-03', r.id, { to: 'active', actor: 'E001', role: 'hr' });
  let second = null;
  try { transition(d, 'HR-03', r.id, { to: 'probation', actor: 'E002', role: 'hr' }); second = 'ok'; } catch (e) { second = e.code; }
  assert.equal(a.status, 'active');
  assert.ok(second === 409 || second === 403, '第二次必须被拒：' + second);
  d.close();
});

// ---------------- 流程时效（SLA）与卡点 ----------------
import { overdue, overdueSummary, slaDays } from '../lib/process/sla.mjs';

test('SLA：默认阈值可按状态给出，逾期按停留天数计算', () => {
  assert.equal(slaDays('submitted'), 1);
  assert.equal(slaDays('unknown_state'), null);
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d);
  const r = create(d, 'HR-11', { data: { leave_type: 'annual', start_date: '2026-12-01', end_date: '2026-12-02', days: 2, reason: 'x' }, actor: 'system', role: 'hr' });
  // 人为把更新时间推到 5 天前
  d.prepare("UPDATE m_hr_11 SET updated_at=datetime('now','-5 day') WHERE id=?").run(r.id);
  const o = overdue(d, { moduleId: 'HR-11' });
  assert.ok(o.length >= 1, '应有逾期项');
  assert.ok(o[0].overdueBy > 3);
  d.close();
});

test('SLA：全平台汇总只列有逾期项的模块', () => {
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d);
  const sum = overdueSummary(d);
  assert.ok(Array.isArray(sum));
  assert.ok(sum.every((x) => x.count > 0));
  d.close();
});

// ---------------- AI 原生自证破除：以 AI 主体调用"AI 不可做"的动作必须被拒 ----------------

test('AI 主体不能直接写账（必须经人工确认闸门）', () => {
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d); bootstrapLedger(d); runEtl(d, { instances: [] }); runAllModules(d);
  const before = d.prepare("SELECT COUNT(*) c FROM voucher WHERE status='posted'").get().c;
  // AI 身份走 crud.transition 直接推账：账务模块禁直推 + 状态机规则必须拦
  const row = d.prepare('SELECT voucher_id,status FROM voucher LIMIT 1').get();
  assert.throws(() => transition(d, 'GL-02', row.voucher_id, { to: 'posted', actor: 'ai-principal', role: 'admin' }), /(审批|IR|不允许|权限不足)/);
  assert.equal(d.prepare("SELECT COUNT(*) c FROM voucher WHERE status='posted'").get().c, before, '过账数不得变化');
  d.close();
});

test('AI 闸门：六类动作都禁止 AI 单独生效（结构断言）', () => {
  const keys = Object.keys(AI_GATES);
  assert.deepEqual(keys.sort(), ['approve', 'close', 'create', 'post', 'publish', 'reconcile']);
  for (const k of keys) assert.ok(AI_GATES[k].aiMayNot && AI_GATES[k].aiMayNot.length > 2, k + ' 必须写明 AI 不可做');
});
