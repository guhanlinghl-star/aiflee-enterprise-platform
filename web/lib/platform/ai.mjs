// platform/ai —— 平台意图路由：把自然语言问题落到真实 API 的数字上。
// 诚实边界：这是确定性意图路由 + 数据检索，不是自由对话模型；不确定就明说"没这项数据"。
const money = (v) => '¥' + Number(v || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 });

const ROUTES = [
  { id: 'seal2', match: /(V-[A-Z0-9]+).*(封印|校验)/i, build: (P, q) => {
      const id = (q.match(/(V-[A-Z0-9]+)/i) || [])[1];
      const v = P.evoucher.verifySeal(P.db, id);
      return { answer: v.ok ? `凭证 ${id} 封印校验通过` : `凭证 ${id} 封印校验失败：${v.reason || '哈希不匹配'}`, data: v };
    } },
  { id: 'income2', match: /(收入|营收|净利|净利润|利润)/, build: (P) => {
      const p2 = P.statements.incomeStatement(P.db).cumulative;
      return { answer: `2026-12 利润表：收入 ¥${p2.revenue.toLocaleString('zh-CN')}，净利 ¥${p2.netProfit.toLocaleString('zh-CN')}`, data: p2 };
    } },
  { id: 'balance', match: /(资产负债|资产|负债|权益)/, build: (P) => {
      const bs = P.statements.balanceSheet(P.db);
      return { answer: `资产 ${money(bs.assets)}，负债 ${money(bs.liabilities)}，权益 ${money(bs.equity)}；恒等式${bs.balanced ? '**成立**' : '**不成立**'}。`, data: bs };
    } },
  { id: 'trial', match: /(试算|借贷|平衡)/, build: (P) => {
      const tb = P.statements.trialBalanceSheet(P.db);
      const n = P.db.prepare("SELECT COUNT(*) c FROM voucher WHERE status='posted'").get().c;
      const lines = P.db.prepare('SELECT COUNT(*) c FROM voucher_line').get().c;
      return { answer: `当前已过账凭证 **${n}** 张、分录 **${lines}** 条；借方合计 ${money(tb.totalDebit)}，贷方合计 ${money(tb.totalCredit)}，${tb.balanced ? '**平衡**' : '**不平**'}。`, data: { vouchers: n, lines, debit: tb.totalDebit, credit: tb.totalCredit, balanced: tb.balanced } };
    } },
  { id: 'income', match: /(利润|收入|净利|毛利|成本)/, build: (P) => {
      const pl = P.statements.incomeStatement(P.db).cumulative;
      return { answer: `营业收入 ${money(pl.revenue)}，营业成本 ${money(pl.cost)}，毛利 ${money(pl.grossProfit)}，期间费用 ${money(pl.opex)}，净利润 ${money(pl.netProfit)}。`, data: pl };
    } },
  { id: 'aging', match: /(账龄|应收|应付|回款)/, build: (P) => {
      const a = P.statements.aging(P.db);
      return { answer: `应收合计 ${money(a.arTotal)}（90 天以上 ${money(a.receivable.over_90)}），应付合计 ${money(a.apTotal)}。`, data: a };
    } },
  { id: 'catalog', match: /(几个模块|多少模块|模块数|多少张表|表结构|字段)/, build: (P) => {
      const cat = P.catalog.loadCatalog(); const s = P.catalog.catalogStats(cat); const st = P.crud.stats(P.db, cat);
      return { answer: `共 **${s.modules}** 个模块、${s.fields} 个字段，已建表 ${st.modules} 张、记录 ${st.rows} 条；域分布：财务 ${s.byDomain.finance} / 供应链 ${s.byDomain.supply} / 平台 ${s.byDomain.platform} / 人力 ${s.byDomain.hr} / 知识 ${s.byDomain.knowledge}。`, data: { ...s, rows: st.rows } };
    } },
  { id: 'process', match: /(流程|审批|合规|偏差|变体)/, build: (P) => {
      const log = P.processDiscover.buildLog(P.db, {}); const d = P.processDiscover.discover(log);
      const conf = P.processDiscover.conformance(log.filter((c) => c.events.length > 1), ['crud.create', 'crud.transition']);
      return { answer: `事件日志中有 **${d.summary.cases}** 个案例、${d.summary.events} 个事件、${d.summary.activities} 个活动、${d.summary.variants} 个变体；对标准路径的合规度 **${(conf.fitness * 100).toFixed(2)}%**（${conf.conforming} 符合 / ${conf.deviating} 偏差）。`, data: { summary: d.summary, fitness: conf.fitness } };
    } },
  { id: 'recon', match: /(对账|差额|子账|平不平)/, build: (P) => {
      const r = P.recon.reconcileAll(P.db);
      const bad = r.items.filter((i) => !i.ok);
      return { answer: `子账对账 ${r.items.length} 项，${bad.length ? `**${bad.length} 项不平**：${bad.map((b) => b.name).join('、')}` : '**全部差 0**'}。`, data: r };
    } },
  { id: 'audit', match: /(审计|哈希|锚点|留痕)/, build: (P) => {
      const c = P.audit.verifyChain(P.db);
      return { answer: `审计链 **${c.entries}** 条，${c.ok ? '**完整**' : `**断裂 ${c.broken.length} 处**`}；链头 ${String(c.head).slice(0, 12)}…。`, data: { entries: c.entries, ok: c.ok } };
    } },
  { id: 'intake', match: /(接入|批次|溯源|控制数)/, build: (P) => {
      const rs = P.connector.runs(P.db, { limit: 5 });
      if (!rs.length) return { answer: '还没有接入批次。', data: { runs: [] } };
      return { answer: `最近 ${rs.length} 个接入批次：` + rs.map((r) => `${r.connector}（${r.status}，${r.rows_out} 行）`).join('、') + `。控制数对账需 Ed25519 签署。`, data: { runs: rs } };
    } },
  { id: 'autopost', match: /(记一下|凭证建议|怎么记账|自动凭证|记一笔)/, build: (P, q) => {
      const gross = Number((q.match(/(\d+(?:\.\d+)?)\s*(?:万|元|块)?/) || [])[1] || 0) * (/(万)/.test(q) ? 10000 : 1);
      if (!gross) return { answer: '请给出金额，例如「把 113000 元的收货单记一下」。我会用规则生成**建议分录**，由你确认后才落账。', data: null };
      const event = /(收货|入库|采购)/.test(q) ? 'goods_receipt' : /(开票|销售|收入)/.test(q) ? 'sales_invoice' : /(折旧)/.test(q) ? 'depreciation' : 'expense';
      const p2 = P.evoucher.propose(P.db, { event, gross });
      const lines = p2.lines.map((l) => `${l.direction === 'debit' ? '借' : '贷'} ${l.account} ¥${l.amount.toLocaleString('zh-CN')}`).join('；');
      return { answer: `建议分录（${event}，借贷${p2.balanced ? '**平衡**' : '**不平**'}）：\n${lines}\n仅建议，不落账；确认后需审批人执行 autoPost。`, data: p2 };
    } },
  { id: 'balance_sheet_lines', match: /(科目余额表|期初|本期发生|期末余额)/, build: (P, q) => {
      const period = (q.match(/(\d{4}-\d{2})/) || [])[1] || '2026-12';
      const a = P.statements.accountBalanceSheet(P.db, { period });
      const nonZero = a.rows.filter((r) => Math.abs(r.opening) > 0.005 || Math.abs(r.period) > 0.005 || Math.abs(r.closing) > 0.005);
      return { answer: `${period} 科目余额表：${nonZero.length} 个科目有余额；本期发生净额 ${money(a.periodNet)}，${a.balanced ? '**自洽**' : '**不平衡**'}。`, data: a };
    } },
  { id: 'seal', match: /(封印|电子凭证|凭证校验|篡改)/, build: (P, q) => {
      const id = (q.match(/(V-[A-Z0-9]+)/i) || [])[1];
      if (!id) { const list = P.evoucher.listSeals(P.db, { limit: 5 }); return { answer: `已封印凭证 ${list.length} 张（最近 5 张）。给我凭证号（如 V-XXXX）我逐张验签。`, data: list }; }
      const v = P.evoucher.verifySeal(P.db, id);
      return { answer: v.ok ? `凭证 ${id} 封印**校验通过**（签署人 ${v.sealedBy}）。` : `凭证 ${id} 封印**校验失败**：${v.reason || '哈希不匹配'}。`, data: v };
    } },
  { id: 'ontology', match: /(本体|不变量|对象|关系)/, build: (P) => {
      const v = P.ontology.validateOntology(P.db); const a = P.ontology.runAxioms(P.db);
      return { answer: `本体 ${v.objects} 个对象、${v.relations} 条关系、${v.axioms} 条不变量；结构${v.ok ? '自洽' : '有问题'}，实跑 **${a.passed}/${a.total}** 通过。`, data: { ...v, passed: a.passed, total: a.total } };
    } },
];

const NEW_ROUTES = new Set(['income2', 'balance', 'seal2', 'catalog']);

export function askPlatform(P, question) {
  const legacy = process.env.AIFLEE_LEGACY_ROUTER === '1';
  const q = String(question || '').trim();
  if (!q) return { kind: 'empty', answer: '问点什么吧，例如「试算平不平」「本月净利」「流程合规度」。', data: null };
  for (const r of ROUTES) {
    if (legacy && NEW_ROUTES.has(r.id)) continue;
    if (r.match.test(q)) {
      try { const out = r.build(P, q); return { kind: r.id, ...out }; }
      catch (e) { return { kind: r.id, answer: `查到了意图（${r.id}），但取数失败：${e.message}`, data: null, error: true }; }
    }
  }
  // 兜底：给能力清单，不要编答案
  return {
    kind: 'unknown',
    answer: '这个问题我没有对应的取数口径，不能凭空回答。我能答这些：试算平衡 / 财务报表 / 账龄 / 模块目录 / 流程合规 / 子账对账 / 审计链 / 接入批次 / 本体不变量。',
    data: { capabilities: ROUTES.map((r) => r.id) }
  };
}
