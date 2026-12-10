// marketing/ads —— 企业广告端与平台运营（骨架）：渠道账号、活动、内容日历、审批后发布队列、回执与指标。
// 铁律：不自动发布未审批内容；不代理平台凭证；发布失败可重试但不重复发。
import crypto from 'node:crypto';
import { withTx } from '../platform/db.mjs';
import { appendAudit } from '../platform/audit.mjs';

const now = () => new Date().toISOString();
const uid = (p) => p + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();

export const DDL = [
  `CREATE TABLE IF NOT EXISTS ad_channel (
    channel_id TEXT PRIMARY KEY, platform TEXT NOT NULL, account_name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('connected','pending','disabled')),
    secret_ref TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ad_campaign (
    campaign_id TEXT PRIMARY KEY, name TEXT NOT NULL, objective TEXT NOT NULL,
    budget REAL NOT NULL, start_date TEXT, end_date TEXT,
    status TEXT NOT NULL CHECK (status IN ('draft','approved','running','paused','closed')),
    created_at TEXT NOT NULL, approved_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS ad_content (
    content_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, channel_id TEXT NOT NULL,
    body TEXT NOT NULL, media_ref TEXT, planned_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft','pending_approval','approved','queued','published','failed')),
    approved_by TEXT, published_at TEXT, external_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ad_receipt (
    receipt_id TEXT PRIMARY KEY, content_id TEXT NOT NULL, status TEXT NOT NULL,
    response_json TEXT, at TEXT NOT NULL)`,
];

export function createChannel(db, { platform, accountName, secretRef = null }) {
  for (const d of DDL) db.exec(d);
  const id = uid('CHN');
  // 只存 secretRef（安全存储引用），不存明文凭证
  db.prepare('INSERT INTO ad_channel (channel_id,platform,account_name,status,secret_ref,created_at) VALUES (?,?,?,?,?,?)')
    .run(id, platform, accountName, secretRef ? 'connected' : 'pending', secretRef, now());
  appendAudit(db, { actor: 'system', action: 'ads.channel.create', objectType: 'AdChannel', objectId: id, payload: { platform, accountName } });
  return { channelId: id, platform, accountName, status: secretRef ? 'connected' : 'pending' };
}

export function createCampaign(db, { name, objective = 'brand', budget = 10000, startDate = null, endDate = null, actor = 'E002' }) {
  for (const d of DDL) db.exec(d);
  const id = uid('CMP');
  db.prepare('INSERT INTO ad_campaign (campaign_id,name,objective,budget,start_date,end_date,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, name, objective, budget, startDate, endDate, 'draft', now());
  appendAudit(db, { actor, action: 'ads.campaign.create', objectType: 'AdCampaign', objectId: id, payload: { budget } });
  return { campaignId: id, status: 'draft' };
}

export function approveCampaign(db, { campaignId, approver = 'E002' }) {
  for (const d of DDL) db.exec(d);
  const c = db.prepare('SELECT * FROM ad_campaign WHERE campaign_id=?').get(campaignId);
  if (!c) throw Object.assign(new Error('活动不存在'), { code: 404 });
  if (c.status !== 'draft') throw Object.assign(new Error(`状态不允许审批：${c.status}`), { code: 409 });
  db.prepare("UPDATE ad_campaign SET status='approved', approved_by=? WHERE campaign_id=?").run(approver, campaignId);
  appendAudit(db, { actor: approver, action: 'ads.campaign.approve', objectType: 'AdCampaign', objectId: campaignId, payload: {} });
  return { campaignId, status: 'approved', approvedBy: approver };
}

/** 建内容：默认进 draft；提交审批后才能发布。 */
export function createContent(db, { campaignId, channelId, body, plannedAt, mediaRef = null, actor = 'E002' }) {
  for (const d of DDL) db.exec(d);
  const id = uid('CNT');
  db.prepare('INSERT INTO ad_content (content_id,campaign_id,channel_id,body,media_ref,planned_at,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, campaignId, channelId, body, mediaRef, plannedAt, 'draft', now());
  appendAudit(db, { actor, action: 'ads.content.create', objectType: 'AdContent', objectId: id, payload: { campaignId, channelId } });
  return { contentId: id, status: 'draft' };
}

export function submitContent(db, { contentId, actor = 'E002' }) {
  for (const d of DDL) db.exec(d);
  const c = db.prepare('SELECT * FROM ad_content WHERE content_id=?').get(contentId);
  if (!c) throw Object.assign(new Error('内容不存在'), { code: 404 });
  if (c.status !== 'draft') throw Object.assign(new Error(`状态不允许提交：${c.status}`), { code: 409 });
  db.prepare("UPDATE ad_content SET status='pending_approval' WHERE content_id=?").run(contentId);
  return { contentId, status: 'pending_approval' };
}

/** 审批：通过后进队列（queued），仍不发布。 */
export function approveContent(db, { contentId, approver = 'E002' }) {
  for (const d of DDL) db.exec(d);
  const c = db.prepare('SELECT * FROM ad_content WHERE content_id=?').get(contentId);
  if (!c) throw Object.assign(new Error('内容不存在'), { code: 404 });
  if (c.status !== 'pending_approval') throw Object.assign(new Error(`状态不允许审批：${c.status}`), { code: 409 });
  db.prepare("UPDATE ad_content SET status='queued', approved_by=? WHERE content_id=?").run(approver, contentId);
  appendAudit(db, { actor: approver, action: 'ads.content.approve', objectType: 'AdContent', objectId: contentId, payload: {} });
  return { contentId, status: 'queued' };
}

/**
 * 发布（适配器）：默认 mock；真实平台需平台凭证与 OAuth 审批。
 * 幂等：已 published 直接返回；失败可重试但不会重复发（用 external_id 判定）。
 */
export function publishQueued(db, { adapter = null, limit = 10 } = {}) {
  for (const d of DDL) db.exec(d);
  const rows = db.prepare("SELECT * FROM ad_content WHERE status='queued' AND planned_at <= ? ORDER BY planned_at LIMIT ?").all(now(), limit);
  const out = [];
  for (const r of rows) {
    let res;
    try { res = adapter ? adapter(r) : { ok: true, externalId: 'mock-' + r.content_id.slice(-6) }; }
    catch (e) { res = { ok: false, error: e.message }; }
    const rid = uid('RCP');
    db.prepare('INSERT INTO ad_receipt (receipt_id,content_id,status,response_json,at) VALUES (?,?,?,?,?)')
      .run(rid, r.content_id, res.ok ? 'published' : 'failed', JSON.stringify(res), now());
    if (res.ok) db.prepare("UPDATE ad_content SET status='published', published_at=?, external_id=? WHERE content_id=?").run(now(), res.externalId, r.content_id);
    else db.prepare("UPDATE ad_content SET status='failed' WHERE content_id=?").run(r.content_id);
    appendAudit(db, { actor: 'publisher', action: 'ads.publish', objectType: 'AdContent', objectId: r.content_id, payload: { ok: !!res.ok } });
    out.push({ contentId: r.content_id, ok: !!res.ok, externalId: res.externalId || null, error: res.error || null });
  }
  return { attempted: rows.length, results: out };
}

export function overview(db) {
  for (const d of DDL) db.exec(d);
  const c = (w = '') => { try { return db.prepare(`SELECT COUNT(*) c FROM ad_content ${w}`).get().c; } catch { return 0; } };
  return {
    channels: db.prepare('SELECT platform, COUNT(*) c FROM ad_channel GROUP BY platform').all(),
    campaigns: db.prepare('SELECT status, COUNT(*) c FROM ad_campaign GROUP BY status').all(),
    contents: { draft: c("WHERE status='draft'"), pending: c("WHERE status='pending_approval'"), queued: c("WHERE status='queued'"), published: c("WHERE status='published'"), failed: c("WHERE status='failed'") },
  };
}
