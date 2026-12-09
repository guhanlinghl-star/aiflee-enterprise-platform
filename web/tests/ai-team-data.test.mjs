/**
 * AI 人才组队数据包验收（node:test）
 * 运行：node web/tests/ai-team-data.test.mjs
 *
 * 覆盖：
 *  1) schemaVersion / meta 口径
 *  2) forms 恰 9 个且 id 集合固定；每个形态 supply>0（口径见下）
 *  3) teamForms 恰 6 个
 *  4) projects 12–14 个，字段/工作流/需求/候选人数量与枚举
 *  5) sandbox.teams 恰 6 个且 fictional === true
 *  6) dataGaps 恰 12 条、priority ∈ {P0,P1,P2}
 *  7) 所有 need.skill / task.skill 的 code 都存在于 talent-data.json 的 61 项技能
 *  8) 候选人姓名非空且不是 "null"/"undefined"，且与 loadTalentIndex() 同名同 id
 *  9) 候选人 availability ∈ [0,1]
 * 10) 两次构建（除 generatedAt）逐字节一致
 *
 * supply 口径（与 web/build/ai-team-data.mjs 一致）：
 *   对每个形态 forms[].capabilities 的 (weight, minLevel)，按人算
 *   coverage = Σ weight × min(1, 技能等级 / minLevel)（等级取 certified||manager||self），
 *   coverage ≥ 0.60 即计入 supply.people。技能等级与姓名都来自 loadTalentIndex()。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const WEB = join(ROOT, 'web');
const DATA_JSON = join(WEB, 'data', 'ai-team-data.json');
const DATA_JS = join(WEB, 'data', 'ai-team-data.js');
const BUILD = join(WEB, 'build', 'ai-team-data.mjs');

const FORM_IDS = ['fde', 'ai-app', 'agent', 'model', 'ai-pm', 'data-eval', 'platform', 'sec', 'knowledge'];
const TEAM_FORM_IDS = ['fde-spearhead', 'ai-delivery', 'platform-mix', 'cocreate', 'model-sprint', 'lean-fde'];
const ICONS = ['fde', 'app', 'agent', 'model', 'pm', 'eval', 'platform', 'sec', 'knowledge'];
const FAMILIES = ['delivery', 'build', 'define', 'assure'];
const TONES = ['strong', 'recommend', 'optional', 'no'];
const PRIORITIES = ['P0', 'P1', 'P2'];
const COVERAGE_MIN = 0.6;

const data = JSON.parse(readFileSync(DATA_JSON, 'utf8'));
const talentRaw = JSON.parse(readFileSync(join(WEB, 'data', 'talent-data.json'), 'utf8'));
const skillCodes = new Set((talentRaw.skills || []).map((s) => s.code));
const index = await (await import('../lib/talent-search.mjs')).loadTalentIndex();

function assertNoBadName(name, where) {
  assert.equal(typeof name, 'string', `${where} 姓名必须是字符串`);
  const trimmed = name.trim();
  assert.ok(trimmed.length > 0, `${where} 姓名为空`);
  assert.ok(!['null', 'undefined', 'NaN'].includes(trimmed), `${where} 姓名是占位值 ${trimmed}`);
}

/** supply 口径复算：capabilities 加权覆盖 ≥ 0.60 的人数 */
function recomputeSupply(form) {
  const caps = form.capabilities;
  assert.ok(caps.length >= 3, `${form.id} capabilities 太少`);
  const weightSum = caps.reduce((a, c) => a + c.weight, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-6, `${form.id} capabilities 权重和应为 1，实际 ${weightSum}`);
  let people = 0;
  let certified = 0;
  for (const p of index.people) {
    const lv = new Map(p.skills.map((s) => [s.code, s]));
    let cov = 0;
    let anyCertified = false;
    for (const c of caps) {
      const s = lv.get(c.code);
      cov += c.weight * Math.min(1, (s ? s.level : 0) / c.minLevel);
      // certified 口径与生成脚本一致：供给人群里至少 1 项能力有认证记录
      if (s && s.certified > 0) anyCertified = true;
    }
    if (cov >= COVERAGE_MIN) {
      people += 1;
      if (anyCertified) certified += 1;
    }
  }
  return { people, certified };
}

test('schemaVersion 与 meta 口径', () => {
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.meta.asOf, '2026-10-31');
  assert.equal(data.meta.generatedAt, '2026-10-31T00:00:00+08:00');
  assert.equal(data.meta.counts.people, index.people.length);
  assert.equal(data.meta.counts.projects, 176);
  assert.equal(data.meta.counts.projectsInBoard, data.projects.length);
  assert.equal(data.meta.counts.forms, 9);
  assert.equal(data.meta.counts.teamForms, 6);
  assert.equal(data.meta.counts.sandboxTeams, 6);
  for (const key of ['fdeFit', 'candidateFit', 'supply', 'scarceForms', 'sandboxUpgrade']) {
    assert.ok(baseType(data.meta.formulas[key]) === 'string', `meta.formulas.${key} 缺失`);
  }
  assert.equal(data.meta.sources.length, 4);
  assert.equal(data.meta.notes.length, 2);
});

function baseType(v) {
  return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
}

test('forms 恰 9 个、id 集合固定、每个形态 supply>0', () => {
  assert.equal(data.forms.length, 9);
  assert.deepEqual(data.forms.map((f) => f.id).sort(), FORM_IDS.slice().sort());
  for (const form of data.forms) {
    assert.ok(FORM_IDS.includes(form.id), `未知形态 ${form.id}`);
    assert.equal(typeof form.name, 'string');
    assert.ok(form.name.length > 0, `${form.id} name 为空`);
    assert.ok(FAMILIES.includes(form.family), `${form.id} family 非法：${form.family}`);
    assert.ok(ICONS.includes(form.icon), `${form.id} icon 非法：${form.icon}`);
    assert.equal(form.grade.min[0], 'P');
    assert.equal(form.grade.max[0], 'P');
    assert.ok(form.responsibilities.length >= 3, `${form.id} 职责过少`);
    assert.ok(form.deliverables.length >= 2, `${form.id} 交付物过少`);
    assert.ok(form.metrics.length >= 2, `${form.id} 指标过少`);
    assert.ok(form.misfit.length >= 2, `${form.id} 误配过少`);
    assert.ok(form.unobservable.length >= 2, `${form.id} 不可观测能力过少`);
    for (const cap of form.capabilities) {
      assert.ok(skillCodes.has(cap.code), `${form.id} 能力 ${cap.code} 不在 61 技能里`);
    }
    // supply 由 talent-data 的技能等级复算：覆盖率 ≥ 0.60 的人数
    const expect = recomputeSupply(form);
    assert.ok(expect.people > 0, `${form.id} supply 必须 > 0`);
    assert.equal(form.supply.people, expect.people, `${form.id} supply.people 与复算不一致`);
    assert.equal(form.supply.certified, expect.certified, `${form.id} supply.certified 与复算不一致`);
    assert.ok(form.supply.people <= index.people.length);
    assert.ok(['低', '中', '高', '极高'].includes(form.scarcity.level), `${form.id} scarcity.level 非法`);
  }
  // 稀缺形态是展示口径：supply < 10 人；id 列表按供给人数升序且与计数一致
  const scarce = data.forms.filter((f) => f.supply.people < 10)
    .sort((a, b) => (a.supply.people - b.supply.people) || a.id.localeCompare(b.id));
  assert.equal(data.kpis.scarceForms, data.kpis.scarceFormIds.length);
  assert.deepEqual(data.kpis.scarceFormIds, scarce.map((f) => f.id));
  for (const id of data.kpis.scarceFormIds) {
    const f = data.forms.find((x) => x.id === id);
    assert.ok(f && f.supply.people < 10, `scarceFormIds 里的 ${id} 供给应 < 10`);
  }
});

test('teamForms 恰 6 个，字段完整', () => {
  assert.equal(data.teamForms.length, 6);
  assert.deepEqual(data.teamForms.map((t) => t.id).sort(), TEAM_FORM_IDS.slice().sort());
  for (const tf of data.teamForms) {
    assert.ok(tf.name && tf.en && tf.tagline);
    assert.ok(tf.size.min >= 1 && tf.size.max >= tf.size.min);
    assert.ok(tf.composition.length >= 1, `${tf.id} composition 为空`);
    for (const c of tf.composition) {
      assert.ok(FORM_IDS.includes(c.formId), `${tf.id} 引用未知形态 ${c.formId}`);
      assert.ok(c.count > 0);
    }
    assert.ok(tf.fte > 0, `${tf.id} fte 必须 > 0`);
    assert.ok(Number.isFinite(tf.monthlyCostWan), `${tf.id} monthlyCostWan 非数字`);
    assert.ok(tf.ttfv.min > 0 && tf.ttfv.max >= tf.ttfv.min, `${tf.id} ttfv 非法`);
    assert.ok(tf.fitTypes.length >= 1, `${tf.id} fitTypes 为空`);
    assert.ok(tf.risks.length >= 1, `${tf.id} risks 为空`);
  }
});

test('projects 12–14 个，字段与数量约束', () => {
  assert.ok(data.projects.length >= 12 && data.projects.length <= 14, `projects 数量 ${data.projects.length}`);
  const seen = new Set();
  for (const p of data.projects) {
    assert.ok(/^PRJ\d{5}$/.test(p.code), `项目 code 非法：${p.code}`);
    assert.ok(!seen.has(p.code), `项目 code 重复：${p.code}`);
    seen.add(p.code);
    assert.equal(typeof p.name, 'string');
    assert.ok(p.name.length > 0, `${p.code} name 为空`);
    assert.equal(typeof p.type, 'string');
    assert.ok(PRIORITIES.includes(p.priority), `${p.code} priority 非法：${p.priority}`);
    assert.equal(typeof p.verdict, 'string', `${p.code} 缺少 verdict`);
    assert.ok(p.verdict.length > 0, `${p.code} verdict 为空`);
    assert.ok(p.org.id && p.org.name, `${p.code} org 缺失`);
    assert.ok(p.period.start && p.period.end && p.period.months > 0, `${p.code} period 非法`);
    assert.ok(Number.isFinite(p.budget) && p.budget >= 0, `${p.code} budget 非数字`);
    // 风险数必须来自 PRJ24 聚合（契约外附加字段），且驱动依据要引用它
    assert.ok(Number.isInteger(p.facts.riskCount) && p.facts.riskCount >= 0, `${p.code} facts.riskCount 非法`);
    const riskDriver = p.fdeFit.drivers.find((d) => d.key === 'risk');
    assert.ok(riskDriver && riskDriver.note.includes('PRJ24'), `${p.code} 风险驱动未引用 PRJ24 风险数`);

    // FDE 适配度：0–100，drivers ≥ 6 且权重/得分可解释
    assert.ok(Number.isFinite(p.fdeFit.score) && p.fdeFit.score >= 0 && p.fdeFit.score <= 100, `${p.code} fdeFit.score 越界`);
    assert.ok(TONES.includes(p.fdeFit.tone), `${p.code} fdeFit.tone 非法`);
    assert.ok(p.fdeFit.drivers.length >= 6, `${p.code} fdeFit.drivers 少于 6`);
    for (const d of p.fdeFit.drivers) {
      assert.ok(d.key && d.label, `${p.code} driver 缺 key/label`);
      assert.ok(Number.isFinite(d.weight) && d.weight > 0, `${p.code}/${d.key} weight 非法`);
      assert.ok(Number.isFinite(d.points), `${p.code}/${d.key} points 非法`);
      assert.equal(typeof d.note, 'string');
      assert.ok(d.note.length > 0, `${p.code}/${d.key} note 为空`);
    }

    // 拆解：4–6 条工作流，每条 3–6 个任务
    const wss = p.aiDecomp.workstreams;
    assert.ok(wss.length >= 4 && wss.length <= 6, `${p.code} workstreams=${wss.length}`);
    const wsIds = new Set();
    for (const ws of wss) {
      assert.ok(!wsIds.has(ws.id), `${p.code} workstream id 重复 ${ws.id}`);
      wsIds.add(ws.id);
      assert.ok(ws.name && ws.objective && ws.deliverable, `${p.code}/${ws.id} 文案缺失`);
      assert.ok(Number.isFinite(ws.aiRatio) && ws.aiRatio >= 0 && ws.aiRatio <= 1, `${p.code}/${ws.id} aiRatio 越界`);
      assert.equal(typeof ws.aiRatioNote, 'string');
      assert.ok(ws.tasks.length >= 3 && ws.tasks.length <= 6, `${p.code}/${ws.id} tasks=${ws.tasks.length}`);
      const tIds = new Set();
      for (const t of ws.tasks) {
        assert.ok(!tIds.has(t.id), `${p.code}/${ws.id} task id 重复 ${t.id}`);
        tIds.add(t.id);
        assert.ok(t.name && t.output && t.acceptance, `${p.code}/${t.id} 文案缺失`);
        assert.ok(['高', '中', '低'].includes(t.aiLeverage), `${p.code}/${t.id} aiLeverage 非法`);
        assert.ok(t.aiShare >= 0 && t.aiShare <= 1, `${p.code}/${t.id} aiShare 越界`);
        assert.ok(FORM_IDS.includes(t.formId), `${p.code}/${t.id} formId 非法`);
        assert.ok(t.skills.length >= 1 && t.skills.length <= 3, `${p.code}/${t.id} skills 数量越界`);
        for (const s of t.skills) {
          assert.ok(skillCodes.has(s.code), `${p.code}/${t.id} 技能 ${s.code} 不在 61 技能里`);
        }
      }
    }

    // 角色槽位：5–7 个，每个 ≥ 3 名候选人
    assert.ok(p.needs.length >= 5 && p.needs.length <= 7, `${p.code} needs=${p.needs.length}`);
    const needIds = new Set();
    for (const n of p.needs) {
      assert.ok(!needIds.has(n.id), `${p.code} need id 重复 ${n.id}`);
      needIds.add(n.id);
      assert.ok(FORM_IDS.includes(n.formId), `${p.code}/${n.id} formId 非法`);
      assert.ok(['必配', '建议', '可选'].includes(n.priority), `${p.code}/${n.id} need.priority 非法`);
      assert.ok(n.fte > 0, `${p.code}/${n.id} fte 非正`);
      assert.ok(n.mustSkills.length >= 2 && n.mustSkills.length <= 4, `${p.code}/${n.id} mustSkills 数量越界`);
      assert.equal(typeof n.source, 'string');
      assert.ok(n.source.length > 0, `${p.code}/${n.id} source 为空`);
      for (const s of n.mustSkills) {
        assert.ok(skillCodes.has(s.code), `${p.code}/${n.id} 技能 ${s.code} 不在 61 技能里`);
      }
      const cands = p.candidates.filter((c) => c.needId === n.id);
      assert.ok(cands.length >= 3, `${p.code}/${n.id} 候选人只有 ${cands.length} 个`);
      // fit 降序、同分按 personId
      for (let i = 1; i < cands.length; i++) {
        const a = cands[i - 1];
        const b = cands[i];
        assert.ok(a.fit > b.fit || (a.fit === b.fit && a.personId.localeCompare(b.personId) <= 0),
          `${p.code}/${n.id} 候选人未按 fit 降序`);
      }
    }

    // 组队模板：推荐 1 + 备选 2，且互不重复
    assert.ok(TEAM_FORM_IDS.includes(p.recommendedTeamFormId), `${p.code} 推荐模板非法`);
    assert.equal(p.alternativeTeamFormIds.length, 2, `${p.code} 备选模板不是 2 个`);
    assert.equal(new Set([p.recommendedTeamFormId, ...p.alternativeTeamFormIds]).size, 3,
      `${p.code} 推荐/备选模板有重复`);
    for (const id of p.alternativeTeamFormIds) assert.ok(TEAM_FORM_IDS.includes(id), `${p.code} 备选模板非法 ${id}`);
  }
});

test('sandbox.teams 恰 6 个且 fictional === true', () => {
  assert.equal(data.sandbox.teams.length, 6);
  // 必须来自 arena 真实解析，兜底表会显式标 fallback
  assert.equal(data.sandbox.source, 'talent-arena.js#PROJECTS');
  const ids = ['recommend', 'console', 'copilot', 'customer', 'data', 'cloud'];
  assert.deepEqual(data.sandbox.teams.map((t) => t.id).sort(), ids.slice().sort());
  for (const t of data.sandbox.teams) {
    assert.equal(t.fictional, true, `${t.id} 必须标记 fictional:true`);
    assert.ok(t.project && t.team && t.strategy, `${t.id} 基本字段缺失`);
    assert.ok(Number.isFinite(t.baseline.demandFte), `${t.id} demandFte 非数字`);
    assert.ok(Number.isFinite(t.baseline.currentFte), `${t.id} currentFte 非数字`);
    assert.ok(t.baseline.gapFte >= 0, `${t.id} gapFte 为负`);
    assert.ok(t.baseline.health >= 0 && t.baseline.health <= 100, `${t.id} health 越界`);
    assert.ok(t.upgrades.length >= 3, `${t.id} upgrades 少于 3`);
    for (const u of t.upgrades) {
      assert.ok(TEAM_FORM_IDS.includes(u.teamFormId), `${t.id} upgrade 模板非法`);
      assert.ok(u.addedFte > 0, `${t.id}/${u.teamFormId} addedFte 非正`);
      assert.ok(u.gapAfter >= 0, `${t.id}/${u.teamFormId} gapAfter 为负`);
      assert.ok(u.healthEst >= 0 && u.healthEst <= 100, `${t.id}/${u.teamFormId} healthEst 越界`);
      assert.ok(u.ttfvWeeks > 0);
      assert.ok(u.additions.length >= 1);
      for (const a of u.additions) assert.ok(FORM_IDS.includes(a.formId));
    }
    assert.ok(TEAM_FORM_IDS.includes(t.recommendation.teamFormId), `${t.id} recommendation 非法`);
    assert.ok(t.recommendation.why.length > 0);
  }
});

test('dataGaps 恰 12 条、priority ∈ {P0,P1,P2}', () => {
  assert.equal(data.dataGaps.length, 12);
  const ids = new Set();
  for (const g of data.dataGaps) {
    assert.ok(!ids.has(g.id), `gap id 重复 ${g.id}`);
    ids.add(g.id);
    assert.ok(PRIORITIES.includes(g.priority), `gap ${g.id} priority 非法`);
    assert.ok(g.missing && g.impact && g.evidence && g.fix, `gap ${g.id} 文案缺失`);
    assert.ok(Array.isArray(g.enables) && g.enables.length >= 1, `gap ${g.id} enables 为空`);
  }
  const count = (p) => data.dataGaps.filter((g) => g.priority === p).length;
  assert.equal(data.kpis.gapCount.p0, count('P0'));
  assert.equal(data.kpis.gapCount.p1, count('P1'));
  assert.equal(data.kpis.gapCount.p2, count('P2'));
});

test('所有候选人姓名/可用性/同源校验', () => {
  const byId = index.byId;
  assert.ok(byId instanceof Map, 'loadTalentIndex().byId 应为 Map');
  let checked = 0;
  for (const p of data.projects) {
    for (const c of p.candidates) {
      checked += 1;
      assertNoBadName(c.name, `${p.code}/${c.personId}`);
      assert.ok(c.personId && /^E\d{8}$/.test(c.personId), `${p.code} personId 非法：${c.personId}`);
      const person = byId.get(c.personId);
      assert.ok(person, `${p.code} 候选人 ${c.personId} 不在人才索引里`);
      // 姓名必须与「人才搜推」同源，不能自己造名
      assert.equal(c.name, person.name, `${p.code}/${c.personId} 姓名与人才索引不一致`);
      assert.equal(c.grade, person.grade);
      assert.equal(c.city, person.city);
      assert.equal(c.dept, person.dept);
      assert.equal(c.deptPath, person.deptPath);
      assert.ok(c.availability >= 0 && c.availability <= 1, `${p.code}/${c.personId} availability 越界`);
      assert.ok(c.fit >= 0 && c.fit <= 100, `${p.code}/${c.personId} fit 越界`);
      assert.ok(c.reasons.length >= 2 && c.reasons.length <= 3, `${p.code}/${c.personId} reasons 数量越界`);
      assert.ok(c.gaps.length <= 2, `${p.code}/${c.personId} gaps 过多`);
      assert.ok(c.unobservable.length <= 2, `${p.code}/${c.personId} unobservable 过多`);
      assert.equal(typeof c.position, 'string');
      assert.ok(c.position.length > 0, `${p.code}/${c.personId} position 为空`);
    }
  }
  assert.ok(checked > 0, '一个候选人也没有');
});

test('window.AI_TEAM 的 .js 与 .json 同构，且已做 < 转义', () => {
  const jsText = readFileSync(DATA_JS, 'utf8');
  assert.ok(jsText.startsWith('window.AI_TEAM = '), '.js 必须以 window.AI_TEAM = 开头');
  assert.ok(jsText.trimEnd().endsWith(';'), '.js 末尾必须有分号');
  const jsonText = jsText.slice('window.AI_TEAM = '.length).trim().replace(/;$/, '');
  assert.ok(!/[<>]/.test(jsonText), '.js 里不应出现未转义的尖括号');
  const fromJs = JSON.parse(jsonText);
  assert.deepEqual(fromJs, data, '.js 与 .json 内容不一致');
  assert.ok(Buffer.byteLength(jsText, 'utf8') < 400 * 1024,
    `.js 体积 ${(Buffer.byteLength(jsText) / 1024).toFixed(1)}KB 超过 400KB`);
});

test('两次构建（除 generatedAt）逐字节一致', () => {
  assert.ok(existsSync(BUILD), '生成脚本不存在');
  const run = () => {
    execFileSync(process.execPath, [BUILD], { cwd: ROOT, stdio: 'pipe' });
    return {
      json: readFileSync(DATA_JSON, 'utf8'),
      js: readFileSync(DATA_JS, 'utf8'),
    };
  };
  const mask = (s) => s.replace(/"generatedAt":\s*"[^"]*"/g, '"generatedAt":"<masked>"');
  const first = run();
  const second = run();
  assert.equal(mask(first.json), mask(second.json), '.json 两次构建不一致');
  assert.equal(mask(first.js), mask(second.js), '.js 两次构建不一致');
  // generatedAt 必须是固定值，不能是运行时间
  assert.ok(first.json.includes('"generatedAt": "2026-10-31T00:00:00+08:00"'), 'generatedAt 不是固定值');
});
