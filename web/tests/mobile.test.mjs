// mobile —— 手机端能力：考勤（手机/邮箱/自动）、请假审批链、广告运营审批闸门。
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from '../lib/platform/db.mjs';
import { allDdl, loadCatalog } from '../lib/platform/catalog.mjs';
import { seed } from '../lib/platform/seed.mjs';
import { bootstrapLedger } from '../lib/platform/finance.mjs';
import { runEtl } from '../lib/platform/etl.mjs';
import { runAllModules } from '../lib/platform/modules.mjs';
import { seedSites, punchMobile, punchEmail, parseEmailPunch, setAutoConsent, autoPunch, todayOf, roster } from '../lib/hr/attendance.mjs';
import { seedBalances, submitLeave, decideLeave, balanceOf, pendingFor, myLeaves } from '../lib/hr/leave.mjs';
import { createChannel, createCampaign, approveCampaign, createContent, submitContent, approveContent, publishQueued, overview } from '../lib/marketing/ads.mjs';

const SITE = { lat: 31.2304, lng: 121.4737 };
const FAR = { lat: 31.4000, lng: 121.4737 };

function fresh() {
  const d = open(':memory:');
  for (const s of allDdl(loadCatalog()).split(';\n\n').map((x) => x.trim()).filter(Boolean)) { try { d.exec(s.replace(/;$/, '')); } catch {} }
  seed(d); bootstrapLedger(d); runEtl(d, { instances: [] }); runAllModules(d);
  seedSites(d); seedBalances(d);
  return d;
}

test('考勤：围栏内手机打卡 ok，围栏外记 exception（不伪造）', () => {
  const d = fresh();
  const a = punchMobile(d, { employeeId: 'E004', ...SITE, deviceId: 'dev-1' });
  assert.equal(a.status, 'ok');
  assert.ok(a.distance_m <= 300);
  const b = punchMobile(d, { employeeId: 'E005', ...FAR });
  assert.equal(b.status, 'exception');
  assert.ok(b.distance_m > 300);
  d.close();
});

test('考勤：手机打卡必须有定位', () => {
  const d = fresh();
  assert.throws(() => punchMobile(d, { employeeId: 'E004' }), /必须提供定位/);
  d.close();
});

test('考勤：邮箱打卡解析上班/下班与工号；无工号则拒', () => {
  assert.deepEqual(parseEmailPunch('E006 上班打卡'), { kind: 'in', employeeId: 'E006' });
  assert.deepEqual(parseEmailPunch('E007 下班 check-out'), { kind: 'out', employeeId: 'E007' });
  assert.equal(parseEmailPunch('随便一封邮件').kind, null);
  const d = fresh();
  assert.equal(punchEmail(d, { rawEmail: 'E006 上班打卡' }).ok, true);
  assert.equal(punchEmail(d, { rawEmail: '没有工号' }).ok, false);
  d.close();
});

test('考勤：自动打卡必须显式同意，且不重复、不出围栏', () => {
  const d = fresh();
  assert.equal(autoPunch(d, { employeeId: 'E007', ...SITE }).ok, false);
  setAutoConsent(d, { employeeId: 'E007', enabled: true });
  assert.equal(autoPunch(d, { employeeId: 'E007', ...SITE }).ok, true);
  assert.equal(autoPunch(d, { employeeId: 'E007', ...SITE }).ok, false, '同日不重复');
  setAutoConsent(d, { employeeId: 'E008', enabled: true });
  assert.equal(autoPunch(d, { employeeId: 'E008', ...FAR }).ok, false, '围栏外不生效');
  d.close();
});

test('考勤：当日汇总与花名册可查', () => {
  const d = fresh();
  punchMobile(d, { employeeId: 'E004', kind: 'in', ...SITE });
  punchMobile(d, { employeeId: 'E004', kind: 'out', ...SITE });
  const t = todayOf(d, { employeeId: 'E004' });
  assert.equal(t.complete, true);
  assert.equal(t.punches.length, 2);
  assert.ok(roster(d).some((r) => r.employee_id === 'E004' && r.out_at));
  d.close();
});

test('请假：余额不足拒；>3 天走经理→HRBP；批准后扣减余额', () => {
  const d = fresh();
  assert.throws(() => submitLeave(d, { employeeId: 'E004', startDate: '2026-12-01', endDate: '2026-12-30' }), /余额不足/);
  const r = submitLeave(d, { employeeId: 'E004', startDate: '2026-12-08', endDate: '2026-12-12' });
  assert.equal(r.needHrbp, true);
  assert.deepEqual(r.route, ['manager', 'hrbp']);
  assert.equal(decideLeave(d, { leaveId: r.leaveId, actor: 'E002', role: 'manager' }).status, 'manager_approved');
  assert.equal(decideLeave(d, { leaveId: r.leaveId, actor: 'E001', role: 'hrbp' }).status, 'approved');
  assert.equal(balanceOf(d, { employeeId: 'E004' }).used, 5);
  d.close();
});

test('请假：自审被拒；短假只需经理；待办按角色过滤', () => {
  const d = fresh();
  const a = submitLeave(d, { employeeId: 'E002', startDate: '2026-12-09', endDate: '2026-12-09' });
  assert.throws(() => decideLeave(d, { leaveId: a.leaveId, actor: 'E002', role: 'manager' }), /不能审批自己/);
  const b = submitLeave(d, { employeeId: 'E005', startDate: '2026-12-09', endDate: '2026-12-10' });
  assert.equal(b.needHrbp, false);
  assert.ok(pendingFor(d, { role: 'manager' }).some((x) => x.leave_id === b.leaveId));
  assert.ok(myLeaves(d, { employeeId: 'E005' }).length >= 1);
  d.close();
});

test('广告：渠道不存明文凭证；活动与内容必须审批后才入队', () => {
  const d = fresh();
  const ch = createChannel(d, { platform: 'wechat', accountName: '企业号', secretRef: 'vault://wechat-1' });
  assert.equal(ch.status, 'connected');
  const c = createCampaign(d, { name: 'Q4 品牌', budget: 50000 });
  approveCampaign(d, { campaignId: c.campaignId, approver: 'E002' });
  const content = createContent(d, { campaignId: c.campaignId, channelId: ch.channelId, body: '新品发布', plannedAt: '2020-01-01T00:00:00Z' });
  assert.equal(content.status, 'draft');
  submitContent(d, { contentId: content.contentId });
  assert.equal(approveContent(d, { contentId: content.contentId, approver: 'E001' }).status, 'queued');
  const pub = publishQueued(d, {});
  assert.equal(pub.attempted, 1);
  assert.equal(pub.results[0].ok, true);
  assert.equal(overview(d).contents.published, 1);
  d.close();
});

test('广告：未审批内容不会被发布（幂等）', () => {
  const d = fresh();
  const ch = createChannel(d, { platform: 'douyin', accountName: '官方号' });
  const c = createCampaign(d, { name: 'X' });
  createContent(d, { campaignId: c.campaignId, channelId: ch.channelId, body: 'draft 内容', plannedAt: '2020-01-01T00:00:00Z' });
  const pub = publishQueued(d, {});
  assert.equal(pub.attempted, 0);
  d.close();
});

// ---------------- 邮箱接入 / 发布适配器 / 移动采购审批 ----------------
import { ingestEmail, imapConfig, inboxStats, DDL as EDDL } from '../lib/integration/email.mjs';
import { resolveAdapter, makeHttp, makePostiz, adapterCatalog } from '../lib/marketing/adapters.mjs';

test('邮箱接入：打卡邮件转考勤并留证据；非打卡只记 other 不存正文', () => {
  const d = fresh();
  for (const s of EDDL) d.exec(s);
  const a = ingestEmail(d, { from: 'e006@corp', subject: 'E006 上班打卡', body: '到岗' });
  assert.equal(a.kind, 'punch');
  assert.ok(a.punch.punchId);
  assert.ok(a.evidence.length === 64);
  const b = ingestEmail(d, { from: 'x@corp', subject: '周报', body: '本周进展…' });
  assert.equal(b.kind, 'other');
  const row = d.prepare('SELECT body FROM email_inbox WHERE id=?').get(b.emailId);
  assert.ok(row.body.includes('non-punch'));
  assert.equal(inboxStats(d).punch, 1);
  d.close();
});

test('邮箱接入：未配置 IMAP 时明确不可用，不假装已连', () => {
  const c = imapConfig({});
  assert.equal(c.configured, false);
  assert.ok(c.hint.includes('webhook'));
  const ok = imapConfig({ AIfLEE: 1, AIFLEE_IMAP_HOST: 'imap.x', AIFLEE_IMAP_USER: 'u', AIFLEE_IMAP_SECRET_REF: 'vault://m' });
  assert.equal(ok.configured, true);
});

test('发布适配器：mock 成功；http 未配置报错；postiz 未配置报错；目录如实报就绪', async () => {
  const mock = resolveAdapter('mock');
  const r1 = await mock({ content_id: 'CNT-ABC123', channel_id: 'C1', body: 'x', planned_at: '' });
  assert.equal(r1.ok, true);
  const r2 = await resolveAdapter('http', { url: null, env: {} })({ content_id: 'C' });
  assert.equal(r2.ok, false);
  assert.ok(r2.error.includes('未配置'));
  const r3 = await makePostiz({ baseUrl: null, apiKey: null })({ content_id: 'C' });
  assert.equal(r3.ok, false);
  const cat = adapterCatalog({});
  assert.equal(cat.find((x) => x.id === 'mock').ready, true);
  assert.equal(cat.find((x) => x.id === 'postiz').ready, false);
});

test('发布适配器：注入 fetch 的 http 适配器带上 Bearer 并解析回执', async () => {
  const calls = [];
  const fake = async (url, opt) => { calls.push({ url, opt }); return { ok: true, status: 200, json: async () => ({ id: 'EXT-1' }) }; };
  const realFetch = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    const ad = makeHttp({ url: 'https://pub.local/x', tokenRef: 'tok' });
    const r = await ad({ content_id: 'CNT-1', channel_id: 'C', body: 'hello', planned_at: '2026-12-07T00:00:00Z' });
    assert.equal(r.ok, true);
    assert.equal(r.externalId, 'EXT-1');
    assert.equal(calls[0].opt.headers.authorization, 'Bearer tok');
  } finally { globalThis.fetch = realFetch; }
});

// ---------------- 设备绑定 / 大额审批护栏（服务端逻辑） ----------------
import { bindDevice, deviceMismatch } from '../lib/hr/attendance.mjs';

test('设备绑定：首次绑定成功；换机无管理员则拒；管理员可重绑', () => {
  const d = fresh();
  const a = bindDevice(d, { employeeId: 'E004', deviceId: 'dev-A' });
  assert.equal(a.rebound, false);
  assert.equal(deviceMismatch(d, { employeeId: 'E004', deviceId: 'dev-A' }), false);
  assert.equal(deviceMismatch(d, { employeeId: 'E004', deviceId: 'dev-B' }), true);
  assert.throws(() => bindDevice(d, { employeeId: 'E004', deviceId: 'dev-B' }), /已绑定其它设备/);
  const r = bindDevice(d, { employeeId: 'E004', deviceId: 'dev-B', actor: 'E007' });
  assert.equal(r.rebound, true);
  d.close();
});

test('设备不匹配的打卡记 exception（不静默通过）', () => {
  const d = fresh();
  bindDevice(d, { employeeId: 'E004', deviceId: 'dev-A' });
  const p = punchMobile(d, { employeeId: 'E004', lat: 31.2304, lng: 121.4737, deviceId: 'dev-B' });
  assert.equal(p.status, 'exception');
  assert.equal(p.device_mismatch, true);
  assert.equal(p.reason, 'device_mismatch');
  d.close();
});
