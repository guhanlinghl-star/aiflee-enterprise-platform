// DSH Harness 客户端：把 AIFLEE 的问答请求交给本机 DeepSeek Harness 执行。
// 走 dsh-remote RPC（127.0.0.1:17890），不依赖外部 API Key；
// 模型、工具、会话事件流都由 Harness 负责，AIFLEE 只负责检索证据与展示。
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

const BASE = (process.env.AIFLEE_HARNESS_URL || 'http://127.0.0.1:17890').replace(/\/+$/, '');
const SESSION_ID = process.env.AIFLEE_HARNESS_SESSION || 'aiflee-qa-deepseek-flash-v1';
const PRESET = process.env.AIFLEE_HARNESS_PRESET || 'minimal';
const PROVIDER = process.env.AIFLEE_HARNESS_PROVIDER || 'deepseek-account';
const MODEL = process.env.AIFLEE_HARNESS_MODEL || 'deepseek-flash';
const CWD = process.env.AIFLEE_HARNESS_CWD || join(homedir(), 'Library', 'Application Support', 'AIFLEE', 'qa-workspace');
const TOKEN_FILE = join(homedir(), '.dsh', 'dsh-remote', 'token.txt');
const TURN_TIMEOUT = Number(process.env.AIFLEE_HARNESS_TIMEOUT_MS || 90000);
const RPC_TIMEOUT = 15000;

let token = process.env.AIFLEE_HARNESS_TOKEN || '';
if (!token) {
  try { token = readFileSync(TOKEN_FILE, 'utf8').trim(); } catch {}
}

let lastSeq = -1;
let chain = Promise.resolve();

function endpoint() { return BASE + '/api/dsh-remote/rpc'; }

async function rpc(method, params = {}, timeoutMs = RPC_TIMEOUT) {
  if (!token) throw new Error('未找到 DSH Harness 访问令牌（~/.dsh/dsh-remote/token.txt）');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(endpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dsh-remote-token': token },
      body: JSON.stringify({ id: randomUUID(), method, params }),
      signal: ctl.signal,
    });
    const text = await r.text();
    let j;
    try { j = JSON.parse(text); } catch { throw new Error(`Harness RPC 返回非 JSON（HTTP ${r.status}）`); }
    if (!r.ok || j.ok !== true) throw new Error(j.error || `Harness RPC ${method} 失败（HTTP ${r.status}）`);
    return j.result;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`Harness RPC ${method} 超时`);
    throw e;
  } finally { clearTimeout(timer); }
}

function eventText(ev) {
  const msg = ev?.data?.message;
  if (!msg || !Array.isArray(msg.content)) return '';
  return msg.content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n').trim();
}

async function lastSeqOf(sessionId) {
  let cursor = -1;
  for (let from = 0; from < 20000; from += 500) {
    const r = await rpc('readEventRange', { sessionId, fromSeq: from, toSeq: from + 499, maxEvents: 600 });
    const events = r?.events || [];
    if (!events.length) break;
    cursor = events[events.length - 1].seq;
    if (events.length < 500) break;
  }
  return cursor;
}

async function runOnce({ system, user }) {
  const t0 = Date.now();
  mkdirSync(CWD, { recursive: true });

  // 第一次调用（或服务重启后）先对齐事件游标；之后只读新增事件。
  if (lastSeq < 0) lastSeq = await lastSeqOf(SESSION_ID);

  const prompt = `${system}\n\n${user}`;
  const accepted = await rpc('prompt', {
    sessionId: SESSION_ID,
    desktopPath: CWD,
    presetId: PRESET,
    model: { provider: PROVIDER, model: MODEL },
    text: prompt,
    requestId: randomUUID(),
  });
  if (accepted?.accepted !== true) throw new Error('Harness 未接受本次提问');

  const started = Date.now();
  let running = true;
  while (Date.now() - started < TURN_TIMEOUT) {
    await new Promise((r) => setTimeout(r, 450));
    try {
      const st = await rpc('sessionStatus', { sessionId: SESSION_ID });
      running = st?.running === true;
      if (!running) break;
    } catch { /* 轮询抖动不致命，继续等 */ }
  }
  if (running) {
    try { await rpc('cancel', { sessionId: SESSION_ID }); } catch {}
    throw new Error('Harness 回答超时');
  }

  let answer = '';
  let meta = null;
  let usage = null;
  for (let round = 0; round < 4; round += 1) {
    const from = lastSeq + 1;
    const r = await rpc('readEventRange', { sessionId: SESSION_ID, fromSeq: from, toSeq: from + 299, maxEvents: 400 });
    const events = r?.events || [];
    if (!events.length) break;
    for (const ev of events) {
      lastSeq = Math.max(lastSeq, ev.seq);
      if (ev.type === 'assistant/message') {
        const text = eventText(ev);
        if (text) {
          answer = text;
          meta = ev.data?.message?.source || null;
          usage = ev.data?.usage || null;
        }
      }
    }
    if (events.length < 300) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!answer) throw new Error('Harness 没有返回可读回答');

  return {
    answer,
    provider: meta?.provider || PROVIDER,
    model: meta?.model || MODEL,
    usage,
    sessionId: SESSION_ID,
    tookMs: Date.now() - t0,
  };
}

/** 串行执行：同一个 Harness 会话不能并发提问。 */
export function askHarness(payload) {
  const run = chain.then(() => runOnce(payload), () => runOnce(payload));
  chain = run.catch(() => {});
  return run;
}

export async function harnessStatus() {
  try {
    const t0 = Date.now();
    const p = await rpc('ping', {}, 3000);
    return { ok: p?.ok === true, endpoint: BASE, model: `${PROVIDER}/${MODEL}`, sessionId: SESSION_ID, tookMs: Date.now() - t0 };
  } catch (e) {
    return { ok: false, endpoint: BASE, model: `${PROVIDER}/${MODEL}`, error: String(e?.message || e) };
  }
}

export const HARNESS = { endpoint: BASE, provider: PROVIDER, model: MODEL, sessionId: SESSION_ID, preset: PRESET };
