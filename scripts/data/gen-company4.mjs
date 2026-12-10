// data/gen-company4 —— 校招/内推/岗位/面试/Offer/在职全生命周期 + AI 动态岗位 + 空表补齐。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new DatabaseSync(resolve(ROOT, 'web/data/company.db'));
db.exec('PRAGMA journal_mode=WAL'); db.exec('PRAGMA synchronous=OFF');
let seed = 424242;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const money = (a, b) => Math.round((a + rnd() * (b - a)) * 100) / 100;
const pad = (n, w = 4) => String(n).padStart(w, '0');
const day = (y, m) => `${y}-${pad(m, 2)}-${pad(int(1, 28), 2)}`;
const ts = (y, m) => `${day(y, m)}T${pad(int(8, 20), 2)}:${pad(int(0, 59), 2)}:00Z`;
const batch = (sql, rows, size = 4000) => { const st = db.prepare(sql); for (let i = 0; i < rows.length; i += size) { try { db.exec('BEGIN'); } catch {} for (const r of rows.slice(i, i + size)) { try { st.run(...r); } catch {} } try { db.exec('COMMIT'); } catch {} } };
const YEARS = [2022, 2023, 2024, 2025, 2026];

for (const s of [
  `CREATE TABLE IF NOT EXISTS job_position (id TEXT PRIMARY KEY, code TEXT, title TEXT, family TEXT, level TEXT, jd TEXT, requirements TEXT, headcount INTEGER, org_id TEXT, status TEXT, opened_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS referral (id TEXT PRIMARY KEY, candidate_id TEXT, referrer_id TEXT, relation TEXT, reward REAL, status TEXT, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS campus_event (id TEXT PRIMARY KEY, school TEXT, city TEXT, event_date TEXT, channel TEXT, applicants INTEGER, offers INTEGER)`,
  `CREATE TABLE IF NOT EXISTS campus_candidate (id TEXT PRIMARY KEY, event_id TEXT, name TEXT, school TEXT, major TEXT, degree TEXT, grad_year INTEGER, stage TEXT, score REAL)`,
  `CREATE TABLE IF NOT EXISTS interview (id TEXT PRIMARY KEY, candidate_id TEXT, round TEXT, interviewer TEXT, score REAL, result TEXT, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS ai_dynamic_role (id TEXT PRIMARY KEY, role_key TEXT, title TEXT, capabilities TEXT, source_tasks TEXT, autonomy TEXT, status TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS ai_role_snapshot (id TEXT PRIMARY KEY, period TEXT, role_key TEXT, task_mix TEXT, headcount_ai REAL, headcount_human REAL, note TEXT)`,
]) db.exec(s);

// ---------- 岗位体系（含 AI 岗位族）----------
const FAMILIES = ['研发', '产品', '设计', '数据', '算法', '测试', '运维/SRE', '安全', '运营', '市场', '销售', '客服', '财务', '税务', '法务', '采购', 'HR', '行政', 'AI 工程', 'AI 运营'];
const LEVELS = ['P4', 'P5', 'P6', 'P7', 'P8', 'M2', 'M3', 'M4'];
const orgs = db.prepare("SELECT id,name FROM org_unit WHERE id LIKE 'OU-%'").all();
const jobs = [];
for (let i = 0; i < 600; i++) {
  const fam = pick(FAMILIES);
  const title = `${fam}工程师/专家 ${LEVELS[i % LEVELS.length]}`;
  jobs.push([`JP-${pad(i, 5)}`, `JOB-${pad(i, 4)}`, title, fam, LEVELS[i % LEVELS.length],
    `负责${fam}方向的核心交付；参与架构与评审；对结果负责。`,
    `本科及以上；${int(1, 8)} 年以上${fam}经验；熟悉 ${pick(['Go/Python/Java', '数据分析', '云原生', '合规审查', '投放优化'])}。`,
    int(1, 20), pick(orgs).id, rnd() > 0.25 ? 'open' : 'closed', day(pick(YEARS), int(1, 12))]);
}
batch('INSERT OR REPLACE INTO job_position (id,code,title,family,level,jd,requirements,headcount,org_id,status,opened_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', jobs);

// ---------- 招聘需求 / 候选人 / 面试 / Offer / 入职 ----------
const reqs = [], cands = [], interviews = [], offers = [], onboarding = [], referrals = [];
for (let i = 0; i < 400; i++) reqs.push([`RQ-${pad(i, 5)}`, `${pick(FAMILIES)}-${int(1, 30)}人`, pick(orgs).id, int(1, 30), pick(['open', 'open', 'filled', 'paused']), day(pick(YEARS), int(1, 12))]);
batch('INSERT OR REPLACE INTO requisition (req_id,title,org_id,headcount,status,opened_at) VALUES (?,?,?,?,?,?)', reqs);

const SCHOOLS = ['清华', '北大', '浙大', '复旦', '上交', '南大', '中科大', '哈工大', '武大', '华科', '北邮', '西电', '电子科大'];
const STAGES = ['applied', 'screened', 'interview', 'offer', 'hired', 'rejected'];
for (let i = 0; i < 50000; i++) {
  const y = pick(YEARS);
  const stage = pick(STAGES);
  const id = `CD-${pad(i, 6)}`;
  cands.push([id, pick(reqs)[0], `候选人${pad(i, 5)}`, stage, +rnd().toFixed(2), ts(y, int(1, 12))]);
  if (stage !== 'applied') for (let k = 0; k < int(1, 3); k++) interviews.push([`IV-${pad(i, 6)}-${k}`, id, `${k + 1} 面`, `员工${pad(int(1, 11500), 5)}`, +rnd().toFixed(2), pick(['pass', 'pass', 'reject', 'hold']), ts(y, int(1, 12))]);
  if (stage === 'offer' || stage === 'hired') offers.push([`OF-${pad(i, 6)}`, id, null, day(y, int(1, 12)), money(20000, 80000), pick(['issued', 'accepted', 'declined', 'expired'])]);
  if (stage === 'hired') onboarding.push([`ON-${pad(i, 6)}`, null, day(y, int(1, 12)), pick(['in_progress', 'completed']), '[]', ts(y, int(1, 12))]);
  if (rnd() > 0.9) referrals.push([`REF-${pad(i, 6)}`, id, `E${pad(10000 + int(1, 11500), 5)}`, pick(['同事', '校友', '朋友']), money(1000, 8000), pick(['valid', 'hired', 'invalid']), ts(y, int(1, 12))]);
}
batch('INSERT OR REPLACE INTO candidate (candidate_id,req_id,name,stage,score,updated_at) VALUES (?,?,?,?,?,?)', cands, 5000);
batch('INSERT OR REPLACE INTO interview (id,candidate_id,round,interviewer,score,result,at) VALUES (?,?,?,?,?,?,?)', interviews, 5000);
batch('INSERT OR REPLACE INTO offer (offer_id,candidate_id,employee_id,start_date,salary,status) VALUES (?,?,?,?,?,?)', offers, 5000);
batch('INSERT OR REPLACE INTO onboarding_case (case_id,employee_id,start_date,status,tasks_json,created_at) VALUES (?,?,?,?,?,?)', onboarding, 5000);
batch('INSERT OR REPLACE INTO referral (id,candidate_id,referrer_id,relation,reward,status,at) VALUES (?,?,?,?,?,?,?)', referrals, 5000);

// ---------- 校招专场 ----------
const events = [], ccands = [];
for (let i = 0; i < 36; i++) {
  const y = int(2023, 2026);
  const school = pick(SCHOOLS);
  events.push([`CE-${pad(i, 4)}`, school, pick(['北京', '上海', '杭州', '深圳', '成都', '西安']), day(y, pick([9, 10, 11])), pick(['宣讲会', '双选会', '线上直播']), int(200, 3000), int(10, 200)]);
  for (let k = 0; k < int(100, 400); k++) ccands.push([`CC-${pad(i, 4)}-${pad(k, 4)}`, `CE-${pad(i, 4)}`, `校招${pad(k, 4)}`, school, pick(['计算机', '软件', '数学', '统计', '电子']), pick(['本科', '硕士']), y, pick(STAGES), +rnd().toFixed(2)]);
}
batch('INSERT OR REPLACE INTO campus_event (id,school,city,event_date,channel,applicants,offers) VALUES (?,?,?,?,?,?,?)', events);
batch('INSERT OR REPLACE INTO campus_candidate (id,event_id,name,school,major,degree,grad_year,stage,score) VALUES (?,?,?,?,?,?,?,?,?)', ccands, 5000);

// ---------- AI 动态岗位：任务组合决定岗位 ----------
const TASK_TYPES = ['接口开发', '前端页面', '数据管道', '模型微调', '测试用例', '故障修复', '方案设计', '对账核销', '工单分派', '内容审核'];
const CAPS = { '接口开发': ['Go/Python', 'API 设计', '契约测试'], '前端页面': ['React', '可视化', '性能优化'], '数据管道': ['SQL', 'Airflow', '质量校验'], '模型微调': ['PyTorch', '数据标注', '评测'], '测试用例': ['测试设计', '自动化', '回归'], '故障修复': ['排障', '可观测性', '回滚'], '方案设计': ['架构', '权衡', '文档'], '对账核销': ['对账', '差异定位', '合规'], '工单分派': ['SLA', '技能匹配', '沟通'], '内容审核': ['合规', '品牌口径', '抽样'] };
const roles = [], snaps = [];
for (const t of TASK_TYPES) {
  const key = 'AIR-' + t.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 6);
  roles.push([key, `AI ${t}工程师（动态）`, JSON.stringify(CAPS[t]), JSON.stringify([t]), 'L2', 'active', '2025-01-01']);
}
batch('INSERT OR REPLACE INTO ai_dynamic_role (id,role_key,title,capabilities,source_tasks,autonomy,status,created_at) VALUES (?,?,?,?,?,?,?,?)', roles.map((r) => [r[0], ...r]));
// 12 个月的任务组合迁移：早期偏"接口开发/测试"，2026 偏"模型微调/数据管道"
for (let m = 1; m <= 12; m++) {
  const period = `2026-${pad(m, 2)}`;
  const mix = { '接口开发': 30 - m, '测试用例': 20 - (m % 5), '模型微调': 5 + m * 2, '数据管道': 8 + m, '故障修复': 10, '内容审核': 4 + (m % 3) };
  for (const [t, w] of Object.entries(mix)) {
    const key = 'AIR-' + t.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 6);
    snaps.push([`SN-${period}-${key}`, period, key, JSON.stringify(mix), +(w / 10).toFixed(1), +(Math.max(1, 12 - w / 10)).toFixed(1), w > 20 ? '任务集中，需真人兜底' : '可由 Agent 主跑']);
  }
}
batch('INSERT OR REPLACE INTO ai_role_snapshot (id,period,role_key,task_mix,headcount_ai,headcount_human,note) VALUES (?,?,?,?,?,?,?)', snaps);

// ---------- 其余空表补齐 ----------
const emps = db.prepare('SELECT employee_id FROM employee LIMIT 3000').all().map((e) => e.employee_id);
const projs = db.prepare('SELECT project_id, name FROM co_project_initiative').all();
const fill = (sql, rows) => batch(sql, rows, 5000);
// 绩效 / OKR
const goals = [], reviews = [], okrs = [];
for (let i = 0; i < 6000; i++) {
  const gid = `G-${pad(i, 5)}`, e = pick(emps), y = pick([2024, 2025, 2026]);
  goals.push([gid, e, `目标-${i}`, `${y}-H${pick([1, 2])}`, +rnd().toFixed(2), pick(['on_track', 'at_risk', 'done']), `目标描述-${i}`]);
  reviews.push([`PR-${pad(i, 5)}`, gid, pick(['self', 'manager', 'calibration']), money(2, 5), pick(['优秀', '达标', '待改进']), `E${pad(10000 + int(1, 800), 5)}`, ts(y, int(1, 12))]);
}
for (let i = 0; i < 3000; i++) okrs.push([`OKR-${pad(i, 5)}`, `O-${i}`, pick(['2025-Q4', '2026-Q1', '2026-Q2', '2026-Q3']), +rnd().toFixed(2), +rnd().toFixed(2), pick(['进展正常', '有风险', '已达成']), ts(pick(YEARS), int(1, 12))]);
fill('INSERT OR REPLACE INTO perf_goal (goal_id,employee_id,title,cycle,weight,status,target) VALUES (?,?,?,?,?,?,?)', goals);
fill('INSERT OR REPLACE INTO perf_review (id,goal_id,stage,score,comment,reviewer,at) VALUES (?,?,?,?,?,?,?)', reviews);
fill('INSERT OR REPLACE INTO okr_checkin (id,objective_id,period,progress,confidence,note,at) VALUES (?,?,?,?,?,?,?)', okrs);
// 会议
const meetings = [], macts = [], mdecs = [];
for (let i = 0; i < 2000; i++) {
  const mid = `MTG-${pad(i, 5)}`, y = pick([2025, 2026]);
  meetings.push([mid, `${pick(['周会', '评审会', '复盘会', '对齐会'])}-${i}`, ts(y, int(1, 12)), ts(y, int(1, 12)), pick(emps), JSON.stringify([pick(emps), pick(emps)]), String(int(1, 1e9)), pick(['done', 'done', 'transcribing']), ts(y, int(1, 12))]);
  macts.push([`MA-${pad(i, 5)}`, mid, '跟进延期项并更新排期', pick(emps), day(y, int(1, 12)), +rnd().toFixed(2), int(1, 200), null, pick(['open', 'done'])]);
  mdecs.push([`MD-${pad(i, 5)}`, mid, pick(['冻结本周需求', '延后两周发布', '增加 2 名人力', '切换方案 B']), pick(emps), +rnd().toFixed(2), int(1, 200), ts(y, int(1, 12))]);
}
fill('INSERT OR REPLACE INTO meeting (meeting_id,title,started_at,ended_at,organizer_id,participants_json,transcript_sha256,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)', meetings);
fill('INSERT OR REPLACE INTO meeting_action (action_id,meeting_id,text,owner_id,due_date,confidence,source_line,task_id,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', macts);
fill('INSERT OR REPLACE INTO meeting_decision (decision_id,meeting_id,text,decided_by,confidence,source_line,created_at) VALUES (?,?,?,?,?,?,?)', mdecs);
// 聊天
const channels = [['#proj-a', '项目A'], ['#fin', '财务'], ['#hr', '人力'], ['#ops', '运营'], ['#random', '闲聊']];
fill('INSERT OR REPLACE INTO chat_channel (channel_id,name,purpose,kind,created_by,created_at) VALUES (?,?,?,?,?,?)', channels.map(([id, n], i) => [id, n, '协同', 'public', pick(emps), '2024-01-01']));
fill('INSERT OR REPLACE INTO chat_member (channel_id,employee_id,role,joined_at) VALUES (?,?,?,?)', Array.from({ length: 600 }, (_, i) => [pick(channels)[0], pick(emps), pick(['member', 'owner']), '2024-01-01']));
fill('INSERT OR REPLACE INTO chat_message (message_id,channel_id,author_id,body,is_ai,mentions_json,thread_id,at) VALUES (?,?,?,?,?,?,?,?)', Array.from({ length: 20000 }, (_, i) => [`MSG-${pad(i, 6)}`, pick(channels)[0], pick(emps), pick(['这个需求今天评审', '数据对不上', '发布窗口周四', '口径确认下', '客户要延期']), rnd() > 0.9 ? 1 : 0, JSON.stringify([]), null, ts(pick(YEARS), int(1, 12))]));
// 文档与分块
const docs = [], chunks = [];
for (let i = 0; i < 5000; i++) {
  const did = `DOC-${pad(i, 5)}`, t = `${pick(['SOP', '合同模板', '技术方案', '财务制度', '应急预案'])}-${i}`;
  docs.push([did, t, 'text/markdown', pick(emps), pick(['internal', 'restricted', 'public']), int(1, 8), `kb://${did}.md`, String(int(1, 1e9)), ts(pick(YEARS), int(1, 12))]);
  for (let k = 0; k < 3; k++) chunks.push([`CH-${pad(i, 5)}-${k}`, did, k, `分块内容 ${i}-${k} 关于 ${t}`, pick(['internal', 'restricted', 'public']), int(80, 400), `H${k}`, '/', null, 'local-hash-256', String(int(1, 1e9))]);
}
fill('INSERT OR REPLACE INTO document (document_id,title,mime,owner,acl,version,uri,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)', docs);
fill('INSERT OR REPLACE INTO doc_chunk (chunk_id,document_id,seq,text,acl,tokens,heading,path,embedding,model,content_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)', chunks, 5000);
// 资产
const assets = [], dep = [], assign = [];
for (let i = 0; i < 6000; i++) {
  const aid = `AST-${pad(i, 5)}`, v = money(3000, 30000);
  assets.push([aid, `${pick(['笔记本', '显示器', '服务器', '测试机', '门禁卡'])}-${i}`, pick(['IT', '办公', '机房']), pick(['in_stock', 'assigned', 'retired']), pick(['北京', '上海', '杭州']), v, v * 0.8, day(pick(YEARS), int(1, 12)), v * 0.6]);
  if (i % 3 === 0) dep.push([`AD-${pad(i, 5)}`, aid, `202${pick([4, 5, 6])}-${pad(int(1, 12), 2)}`, money(50, 500), v * 0.5, null, ts(2026, int(1, 12))]);
  if (i % 4 === 0) assign.push([`AA-${pad(i, 5)}`, aid, pick(emps), day(pick(YEARS), int(1, 12)), rnd() > 0.5 ? day(2026, int(1, 12)) : null, pick(['active', 'returned'])]);
}
fill('INSERT OR REPLACE INTO asset (asset_id,name,category,status,location,original_value,original_net,acquired_at,book_value) VALUES (?,?,?,?,?,?,?,?,?)', assets);
fill('INSERT OR REPLACE INTO asset_depreciation (id,asset_id,period,amount,book_value_after,voucher_id,at) VALUES (?,?,?,?,?,?,?)', dep);
fill('INSERT OR REPLACE INTO asset_assignment (id,asset_id,employee_id,assigned_at,returned_at,status) VALUES (?,?,?,?,?,?)', assign);
// 预算 / 合同 / 销售订单 / 里程碑 / 费用 / 关账 / 税务申报 / 凭证封印 / 事件 / 图
fill('INSERT OR REPLACE INTO budget (budget_code,year,subject,amount,used,owner_org) VALUES (?,?,?,?,?,?)', Array.from({ length: 1200 }, (_, i) => [`B-${pad(i, 4)}`, pick(YEARS), pick(['人力', '云资源', '市场', '差旅', '外包']), money(500000, 20000000), money(100000, 15000000), pick(orgs).id]));
const contracts = [];
for (let i = 0; i < 3000; i++) { const v = money(50000, 5000000); contracts.push([`CT-${pad(i, 5)}`, `HT-${pick(YEARS)}-${pad(i, 4)}`, `客户${pad(int(1, 3000), 5)}有限公司`, v, pick(['signed', 'signed', 'executing', 'closed']), day(pick(YEARS), int(1, 12)), day(pick(YEARS), int(1, 12))]); }
fill('INSERT OR REPLACE INTO contract (contract_id,contract_no,party,amount,status,effective_date,signed_at) VALUES (?,?,?,?,?,?,?)', contracts);
const orders = [];
for (let i = 0; i < 20000; i++) orders.push([`SO-${pad(i, 6)}`, `SO-${pick(YEARS)}-${pad(i, 5)}`, `客户${pad(int(1, 3000), 5)}`, money(1000, 500000), pick(['confirmed', 'invoiced', 'paid', 'cancelled']), ts(pick(YEARS), int(1, 12)), 'LE-001', 'BOOK-A', 'CNY']);
fill('INSERT OR REPLACE INTO sales_order (order_id,order_no,customer,amount,status,order_time,legal_entity_id,book_id,currency) VALUES (?,?,?,?,?,?,?,?,?)', orders);
fill('INSERT OR REPLACE INTO milestone (id,project_code,name,due_date,status,accepted_at,accepted_by) VALUES (?,?,?,?,?,?,?)', projs.slice(0, 200).flatMap((p, i) => Array.from({ length: 5 }, (_, k) => [`MS-${pad(i, 3)}-${k}`, p.project_id, `${p.name}-M${k + 1}`, day(pick(YEARS), int(1, 12)), pick(['done', 'done', 'pending']), day(pick([2025, 2026]), int(1, 12)), pick(emps)])));
fill('INSERT OR REPLACE INTO expense (expense_id,employee_id,category,amount,expense_date,status,voucher_id,created_at) VALUES (?,?,?,?,?,?,?,?)', Array.from({ length: 30000 }, (_, i) => [`EX-${pad(i, 6)}`, pick(emps), pick(['差旅', '餐饮', '办公', '培训', '云资源']), money(50, 8000), day(pick(YEARS), int(1, 12)), pick(['approved', 'approved', 'submitted', 'rejected']), null, ts(pick(YEARS), int(1, 12))]));
fill('INSERT OR REPLACE INTO period_close (period,closed,closed_at,closed_by,trial_debit_cents,trial_credit_cents) VALUES (?,?,?,?,?,?)', YEARS.flatMap((y) => Array.from({ length: 12 }, (_, m) => { const period = `${y}-${pad(m + 1, 2)}`; const d = 652496784696 / 60; return [period, period < '2026-12' ? 1 : 0, period < '2026-12' ? `${period}-28T10:00:00Z` : null, period < '2026-12' ? 'E003' : null, Math.round(d), Math.round(d)]; })));
fill('INSERT OR REPLACE INTO tax_filing (filing_id,period,code,base_amount,tax_amount,status,filed_at,evidence_sha256,source,detail_json,tax_entity_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)', YEARS.flatMap((y) => Array.from({ length: 12 }, (_, m) => { const p = `${y}-${pad(m + 1, 2)}`; return [`TF-${p}-VAT`, p, 'VAT13', money(1000000, 50000000), money(100000, 5000000), p < '2026-12' ? 'filed' : 'draft', p < '2026-12' ? `${p}-15T10:00:00Z` : null, String(int(1, 1e9)), 'voucher:account 2221', '{}', 'LE-001']; })));
// 凭证封印（抽样 5000）
const vids = db.prepare('SELECT voucher_id, voucher_no FROM voucher ORDER BY voucher_id LIMIT 5000').all();
fill('INSERT OR REPLACE INTO voucher_seal (voucher_id,voucher_no,sha256,prev_seal,sealed_by,sealed_at,source_ref) VALUES (?,?,?,?,?,?,?)', vids.map((v, i) => [v.voucher_id, v.voucher_no, String(int(1, 1e12)), i ? 'prev' : 'GENESIS', 'E003', ts(2026, int(1, 12)), 'auto']));
// 审批任务 / Agent 任务 / 登录失败 / 摄取批次 / 影子结果 / 广告 / 质检 / 邮件 / AI 调用
fill('INSERT OR REPLACE INTO approval_task (id,object_type,object_id,approver,status,created_at) VALUES (?,?,?,?,?,?)', Array.from({ length: 8000 }, (_, i) => [`AP-${pad(i, 5)}`, pick(['LeaveFlow', 'PurchaseRequest', 'ApPayment', 'AdContent']), `OBJ-${i}`, pick(emps), pick(['pending', 'approved', 'rejected']), ts(pick([2025, 2026]), int(1, 12))]));
fill('INSERT OR REPLACE INTO agent_task (id,agent_id,kind,status,at) VALUES (?,?,?,?,?)', Array.from({ length: 5000 }, (_, i) => [`AT-${pad(i, 5)}`, `AG-${pad(int(1, 28), 3)}`, pick(['review', 'generate', 'reconcile', 'triage']), pick(['done', 'done', 'failed']), ts(2026, int(1, 12))]));
fill('INSERT OR REPLACE INTO login_attempt (id,at,user_id,ok,reason,ip) VALUES (?,?,?,?,?,?)', Array.from({ length: 5000 }, (_, i) => [`LA-${pad(i, 5)}`, ts(pick(YEARS), int(1, 12)), pick(emps), rnd() > 0.1 ? 1 : 0, pick(['ok', 'wrong_password', 'throttled']), `10.0.${int(0, 255)}.${int(1, 254)}`]));
fill('INSERT OR REPLACE INTO intake_run (run_id,connector,object,mode,rows_in,rows_out,rows_rejected,amount_src,amount_dst,status,evidence_sha256,started_at,finished_at,diff_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', Array.from({ length: 300 }, (_, i) => [`IR-${pad(i, 5)}`, pick(['erp', 'bank', 'tax', 'hr']), pick(['purchase_order', 'invoice', 'voucher']), 'read_only', int(100, 5000), int(90, 5000), int(0, 30), money(1000, 1000000), money(1000, 1000000), pick(['ok', 'blocked']), String(int(1, 1e12)), ts(2026, int(1, 12)), ts(2026, int(1, 12)), '{}']));
fill('INSERT OR REPLACE INTO shadow_result (id,run_id,recon_id,object,dimension,source_value,computed_value,diff,tolerance,passed,at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', Array.from({ length: 2000 }, (_, i) => [`SR-${pad(i, 5)}`, `IR-${pad(int(1, 300), 5)}`, `R-${int(1, 10)}`, pick(['invoice', 'voucher', 'ar_item']), pick(['count', 'amount']), money(1000, 1000000), money(1000, 1000000), 0, 0.01, 1, ts(2026, int(1, 12))]));
fill('INSERT OR REPLACE INTO ad_channel (channel_id,platform,account_name,status,secret_ref,created_at) VALUES (?,?,?,?,?,?)', [['CH-1', 'wechat', '企业号', 'connected', 'vault://w1', '2025-01-01'], ['CH-2', 'douyin', '官方号', 'connected', 'vault://d1', '2025-01-01'], ['CH-3', 'xiaohongshu', '品牌号', 'pending', null, '2025-01-01']]);
fill('INSERT OR REPLACE INTO ad_campaign (campaign_id,name,objective,budget,start_date,end_date,status,created_at,approved_by) VALUES (?,?,?,?,?,?,?,?,?)', Array.from({ length: 300 }, (_, i) => [`CMP-${pad(i, 4)}`, `投放-${i}`, pick(['brand', 'lead', 'gmv']), money(10000, 2000000), day(pick([2025, 2026]), int(1, 12)), day(2026, int(1, 12)), pick(['running', 'paused', 'closed']), ts(2025, int(1, 12)), 'E002']));
fill('INSERT OR REPLACE INTO ad_content (content_id,campaign_id,channel_id,body,media_ref,planned_at,status,approved_by,published_at,external_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', Array.from({ length: 2000 }, (_, i) => [`CNT-${pad(i, 5)}`, `CMP-${pad(int(1, 300), 4)}`, pick(['CH-1', 'CH-2', 'CH-3']), `创意文案-${i}`, null, ts(2026, int(1, 12)), pick(['published', 'queued', 'draft']), 'E001', ts(2026, int(1, 12)), `ext-${i}`, ts(2026, int(1, 12))]));
fill('INSERT OR REPLACE INTO ad_receipt (receipt_id,content_id,status,response_json,at) VALUES (?,?,?,?,?)', Array.from({ length: 1000 }, (_, i) => [`RC-${pad(i, 5)}`, `CNT-${pad(i, 5)}`, 'published', '{}', ts(2026, int(1, 12))]));
fill('INSERT OR REPLACE INTO qc_inspection (qc_id,receipt_id,result,sample_qty,defects,at,inspector) VALUES (?,?,?,?,?,?,?)', Array.from({ length: 3000 }, (_, i) => [`QC-${pad(i, 5)}`, `GR-${pad(int(1, 9600), 7)}`, pick(['passed', 'passed', 'failed', 'concession']), int(1, 50), int(0, 5), ts(2026, int(1, 12)), pick(emps)]));
fill('INSERT OR REPLACE INTO email_inbox (id,from_addr,subject,body,received_at,kind,handled,evidence_sha256,at) VALUES (?,?,?,?,?,?,?,?,?)', Array.from({ length: 2000 }, (_, i) => [`EM-${pad(i, 5)}`, `E${pad(10000 + int(1, 11500), 5)}@corp`, '上班打卡', '到岗', ts(2026, int(1, 12)), 'punch', 1, String(int(1, 1e12)), ts(2026, int(1, 12))]));
fill('INSERT OR REPLACE INTO ai_invocation (invocation_id,purpose,model_id,model_version,prompt_version,input_ref,input_sha256,output_ref,confidence,evidence_refs_json,policy_version,invoked_by,invoked_at,proposer,second_approver,rejected_reason,confirmed_by,confirmed_at,confirmed_content_sha256,decision) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', Array.from({ length: 3000 }, (_, i) => [`AI-${pad(i, 5)}`, pick(['post', 'close', 'publish', 'reconcile']), 'deepseek-v4.1-flash', 'v1', 'p1', `doc:${i}`, String(int(1, 1e12)), null, +rnd().toFixed(2), '[]', 'pol-v1', 'E002', ts(2026, int(1, 12)), 'E002', null, null, rnd() > 0.5 ? 'E003' : null, rnd() > 0.5 ? ts(2026, int(1, 12)) : null, null, rnd() > 0.5 ? 'confirmed' : null]));
fill('INSERT OR REPLACE INTO ai_gate_log (id,invocation_id,action,allowed,reason,at) VALUES (?,?,?,?,?,?)', Array.from({ length: 2000 }, (_, i) => [`GL-${pad(i, 5)}`, `AI-${pad(int(1, 3000), 5)}`, pick(['voucher.post', 'period.close']), rnd() > 0.3 ? 1 : 0, pick(['human_confirmed', 'no_confirm', 'stale_confirm']), ts(2026, int(1, 12))]));
fill('INSERT OR REPLACE INTO event_anchor (id,scope,head_hash,events,at,reason,external_ref) VALUES (?,?,?,?,?,?,?)', Array.from({ length: 200 }, (_, i) => [i + 1, 'global', String(int(1, 1e12)), int(1, 10000), ts(2026, int(1, 12)), pick(['period.close', 'daily', 'manual']), 'file:anchors.jsonl']));
fill('INSERT OR REPLACE INTO voucher_attachment (id,voucher_id,kind,name,sha256,bytes,added_at) VALUES (?,?,?,?,?,?,?)', Array.from({ length: 3000 }, (_, i) => [`ATT-${pad(i, 5)}`, `V-${pad(int(1, 100800), 7)}`, pick(['source_doc', 'invoice']), `票据-${i}.pdf`, String(int(1, 1e12)), int(1000, 2000000), ts(2026, int(1, 12))]));
fill('INSERT OR REPLACE INTO tax_code (code,name,rate,kind,effective_from,effective_to) VALUES (?,?,?,?,?,?)', [['VAT13', '增值税-13%', 0.13, 'vat_output', '2026-01-01', null], ['VAT13-IN', '进项-13%', 0.13, 'vat_input', '2026-01-01', null], ['SURTAX', '附加税', 0.12, 'surtax', '2026-01-01', null], ['CIT25', '企业所得税-25%', 0.25, 'income', '2026-01-01', null]]);
fill('INSERT OR REPLACE INTO autopost_rule (rule_id,event,name,lines_json,enabled,updated_at) VALUES (?,?,?,?,?,?)', [['AP-GR', 'goods_receipt', '采购收货', '[]', 1, '2026-01-01'], ['AR-INV', 'sales_invoice', '销售开票', '[]', 1, '2026-01-01']]);
// 事件链（近 5 万条）
const events2 = [];
let prev = 'GENESIS';
for (let i = 0; i < 50000; i++) { const h = String(int(1, 1e12)); events2.push([i + 1, `E-${pad(i, 6)}`, pick(['voucher', 'period', 'approval']), `S-${int(1, 5000)}`, pick(['voucher.post', 'period.close', 'approval.approve']), pick(emps), '{}', `k-${i}`, ts(2026, int(1, 12)), prev, h, 'v1', 'global', String(int(1, 1e12))]); prev = h; }
fill('INSERT INTO event_log (seq,event_id,stream_type,stream_id,action,actor,payload_json,idempotency_key,occurred_at,prev_hash,event_hash,schema_version,scope,payload_sha) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', events2, 5000);
// 图：员工-组织-项目-技能
const edges = [];
for (let i = 0; i < 40000; i++) edges.push(['Employee', pick(emps), 'belongs_to', 'OrgUnit', pick(orgs).id, '2024-01-01', 'etl']);
for (let i = 0; i < 20000; i++) edges.push(['Employee', pick(emps), 'contributes_to', 'Project', pick(projs).project_id, '2024-01-01', 'etl']);
fill('INSERT OR REPLACE INTO edge (src_type,src_id,rel,dst_type,dst_id,valid_from,valid_to,created_by) VALUES (?,?,?,?,?,?,?,?)', edges, 5000);
// 考勤设备/打卡/同意
fill('INSERT OR REPLACE INTO attendance_geofence (site_id,name,lat,lng,radius_m) VALUES (?,?,?,?,?)', [['HQ', '总部', 31.2304, 121.4737, 300], ['BJ', '北京', 39.9042, 116.4074, 300]]);
fill('INSERT OR REPLACE INTO attendance_device (employee_id,device_id,bound_at,last_seen_at) VALUES (?,?,?,?)', emps.slice(0, 5000).map((e, i) => [e, `dev-${i % 3000}`, '2025-01-01', ts(2026, int(1, 12))]));
fill('INSERT OR REPLACE INTO attendance_consent (employee_id,auto_enabled,consented_at,revoked_at,geofence_m,note) VALUES (?,?,?,?,?,?)', emps.slice(0, 5000).map((e) => [e, rnd() > 0.5 ? 1 : 0, '2026-01-01', null, 300, '']));
fill('INSERT OR REPLACE INTO attendance_punch (punch_id,employee_id,work_date,kind,method,at,lat,lng,distance_m,geofence_ok,device_id,source_ref,evidence_sha256,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', emps.slice(0, 3000).flatMap((e, i) => [['in', 'out'].map((k, j) => [`AP-${pad(i, 5)}-${j}`, e, '2026-12-01', k, 'mobile', `2026-12-01T09:0${j}:00Z`, 31.2304, 121.4737, int(0, 80), 1, `dev-${i % 3000}`, 'HQ', String(int(1, 1e12)), rnd() > 0.03 ? 'ok' : 'exception'])].flat()));
fill('INSERT OR REPLACE INTO leave_balance2 (employee_id,leave_type,year,entitled,used) VALUES (?,?,?,?,?)', emps.slice(0, 5000).map((e) => [e, 'annual', 2026, 15, money(0, 12)]));
fill('INSERT OR REPLACE INTO leave_flow (leave_id,employee_id,leave_type,start_date,end_date,days,reason,status,need_hrbp,created_at,decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', Array.from({ length: 8000 }, (_, i) => [`LV-${pad(i, 5)}`, pick(emps), pick(['annual', 'sick']), '2026-11-01', '2026-11-03', money(0.5, 5), '事由', pick(['approved', 'submitted', 'rejected']), 0, '2026-10-25', '2026-10-26']));
// DWD 镜像
for (const [dwd, src, cols] of [['dwd_sales_order', 'sales_order', 'order_id,order_no,customer,amount,status,order_time'], ['dwd_contract', 'contract', 'contract_id,contract_no,party,amount,status,effective_date,signed_at'], ['dwd_asset', 'asset', 'asset_id,name,category,status,location,original_value,book_value'], ['dwd_document', 'document', 'document_id,title,mime,owner,acl,version,uri,sha256'], ['dwd_project', 'co_project_initiative', 'project_id,name,status,budget,started_at,ended_at']]) {
  try {
    const map = { dwd_project: 'project_code,project_name,lifecycle_status,budget_total_amount,planned_start_date,planned_end_date' };
    const target = map[dwd] || cols;
    db.exec(`INSERT OR REPLACE INTO ${dwd} (${target},src_run) SELECT ${cols},'RUN-mirror' FROM ${src}`);
  } catch (e) { /* 字段不完全匹配时跳过，由审计报告暴露 */ }
}
const c = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { return -1; } };
console.log(JSON.stringify({
  job_position: c('job_position'), requisition: c('requisition'), candidate: c('candidate'), interview: c('interview'),
  offer: c('offer'), onboarding: c('onboarding_case'), referral: c('referral'), campus_event: c('campus_event'), campus_candidate: c('campus_candidate'),
  ai_roles: c('ai_dynamic_role'), role_snapshots: c('ai_role_snapshot'),
}, null, 1));
