'use strict';
/* 人才搜推检索层回归：node web/tests/talent-search.test.cjs */
const assert = require('node:assert/strict');

let mod;
(async () => {
  mod = await import('../lib/talent-search.mjs');
  const state = await mod.loadTalentIndex();

  // 1. 分词
  {
    const t = mod.tokenize('熟悉 Kubernetes 与 RAG 检索增强');
    assert.ok(t.includes('kubernetes'), '英文词');
    assert.ok(t.includes('rag'), '英文缩写');
    assert.ok(t.includes('检索'), '中文 bigram');
    assert.ok(t.includes('检索增强'), '中文整段');
  }

  // 2. 查询解析：技能 / 等级 / 职级 / 城市
  {
    const p = mod.parseQuery('精通大模型微调和 RAG，P7 以上，北京', state);
    const codes = p.skills.map((s) => s.code);
    assert.ok(codes.includes('SK_DAT_0305'), '大模型微调');
    assert.ok(codes.includes('SK_DAT_0306'), 'RAG');
    const rag = p.skills.find((s) => s.code === 'SK_DAT_0306');
    assert.equal(rag.required, 4, '“精通”应推断为 L4');
    assert.deepEqual(p.grades, ['P7', 'P8', 'P9'], 'P7 以上仅同系列');
    assert.deepEqual(p.cities, ['北京']);
  }

  // 3. 查询解析：部门全名 / 别名
  {
    const p = mod.parseQuery('推荐算法组里谁适合做召回', state);
    assert.ok(p.depts.some((d) => d.name.includes('推荐算法')), '部门命中');
  }

  // 4. 技能别名（前端技能无样本，仍应识别为技能而非部门）
  {
    const p = mod.parseQuery('React 前端工程化', state);
    assert.ok(p.skills.some((s) => s.name === 'React'), 'React 技能');
    assert.ok(!p.depts.some((d) => d.name.includes('前端')), '前端组不应被当成硬过滤');
  }

  // 5. 检索主路径
  {
    const r = await mod.searchTalent({ q: '会大模型微调、RAG 的算法工程师，P7 以上，北京', limit: 8 });
    assert.equal(r.mode, 'search');
    assert.ok(r.results.length > 0, '有结果');
    assert.ok(r.results.length <= 8, 'limit 生效');
    assert.ok(r.stats.candidates >= r.results.length, '候选数');
    const top = r.results[0];
    assert.ok(top.score > 50 && top.score <= 100, '分数区间');
    assert.ok(top.name && top.role && top.dept && top.grade, '卡片字段');
    assert.ok(top.matchedSkills.length >= 1, '技能命中');
    assert.ok(top.reasons.length >= 1, '推荐理由');
    for (const k of ['vector', 'keyword', 'skill', 'graph', 'job']) {
      assert.ok(top.breakdown[k] == null || (top.breakdown[k] >= 0 && top.breakdown[k] <= 100), `${k} 分数范围`);
    }
    const sorted = r.results.every((x, i, a) => i === 0 || a[i - 1].score >= x.score);
    assert.ok(sorted, '按分数降序');
    assert.ok(r.results.every((x) => x.grade !== 'P6'), '职级过滤生效');
    assert.ok(r.results.every((x) => x.city === '北京'), '城市过滤生效');
    assert.ok(r.tookMs >= 0 && r.stats.indexed === 3000, '统计字段');
  }

  // 6. 技能条件：命中等级不足时应降权但不崩
  {
    const r = await mod.searchTalent({ q: '了解 Istio 的工程师', limit: 5 });
    assert.ok(r.results.length > 0);
    assert.ok(r.parsed.skills.some((s) => s.required === 2), '“了解” → L2');
  }

  // 7. 纯筛选查询：不再把 P7 当文本词
  {
    const r = await mod.searchTalent({ q: 'P7', limit: 5 });
    assert.equal(r.parsed.grades[0], 'P7');
    assert.ok(r.results.length > 0);
    assert.ok(r.results.every((x) => x.grade === 'P7'));
    assert.ok(r.results.every((x) => x.breakdown.vector === 0 && x.breakdown.keyword === 0), '纯筛选无文本分');
  }

  // 8. 部门多样性：同一部门最多 3 人
  {
    const r = await mod.searchTalent({ q: 'Java 后端工程师', limit: 12 });
    const byDept = {};
    for (const x of r.results) byDept[x.dept] = (byDept[x.dept] || 0) + 1;
    assert.ok(Object.values(byDept).every((n) => n <= 3), '同部门最多 3 人');
  }

  // 9. 相似人才
  {
    const seed = state.people.find((p) => p.name === '石婷怡');
    assert.ok(seed, '种子存在');
    const r = await mod.searchTalent({ mode: 'similar', seedId: seed.id, limit: 6 });
    assert.equal(r.mode, 'similar');
    assert.equal(r.seed.name, '石婷怡');
    assert.ok(r.results.length > 0);
    assert.ok(r.results.every((x) => x.id !== seed.id), '不含种子本人');
    assert.ok(r.results[0].matchedSkills.length > 0, '共享技能');
  }

  // 10. 自然语言“像某某”自动转相似模式
  {
    const r = await mod.searchTalent({ q: '找和石婷怡技能相近的研发', limit: 5 });
    assert.equal(r.mode, 'similar');
    assert.equal(r.seed.name, '石婷怡');
  }

  // 11. 首页数据
  {
    const r = await mod.searchTalent({ mode: 'home' });
    assert.equal(r.mode, 'home');
    assert.equal(r.stats.indexed, 3000);
    assert.ok(r.featured.length >= 6, '精选人才');
    assert.ok(r.hotSkills.length >= 6, '热门技能');
    assert.ok(r.examples.length >= 3, '示例问题');
    assert.ok(r.facets.depts.length > 0 && r.facets.cities.length > 0, '分面');
  }

  // 12. 无结果 / 超长查询 / 空查询
  {
    const r = await mod.searchTalent({ q: '量子引力咖啡师', limit: 5 });
    assert.equal(r.mode, 'search');
    assert.ok(Array.isArray(r.results), '空结果也是数组');
    const long = await mod.searchTalent({ q: 'A'.repeat(500), limit: 5 });
    assert.ok(Array.isArray(long.results));
    const empty = await mod.searchTalent({ q: '   ', limit: 5 });
    assert.equal(empty.mode, 'home');
  }

  // 13. 过滤：城市 + 职级
  {
    const r = await mod.searchTalent({ q: '产品经理', filters: { city: '上海', grades: ['P6', 'P7'] }, limit: 6 });
    assert.ok(r.results.every((x) => x.city === '上海' && ['P6', 'P7'].includes(x.grade)), '显式过滤');
  }

  // 14. 结构化解析：司龄 / 绩效 / 学历 / 资历
  {
    const p = mod.parseQuery('产品负责人，5 年以上，绩效 A，本科以上，上海', state);
    assert.equal(p.minMonths, 60, '5 年以上');
    assert.equal(p.perfMin, 3, '绩效 A');
    assert.equal(p.degreeMin, 2, '本科');
    assert.deepEqual(p.cities, ['上海']);
    assert.ok(p.seniority && p.seniority.target >= 6, '负责人资历');
    assert.equal(p.family && p.family.key, '产品', '岗位族');
  }

  // 15. 放宽策略：数据平台 5 年以上
  {
    const r = await mod.searchTalent({ q: '数据平台 5 年以上', limit: 6 });
    assert.ok(r.parsed.relaxed.includes('司龄'), '司龄不足时放宽');
    assert.ok(r.results.length > 0, '放宽后有结果');
    assert.equal(r.stats.events, 600, '异动事件进入索引');
    assert.equal(r.stats.graph.events, 600, '图谱含异动');
    assert.ok(r.stats.layers && r.stats.layers.length === 5, '五层');
  }

  // 16. 覆盖惩罚 + 五维 + 宽口径研发
  {
    const r = await mod.searchTalent({ q: '会大模型微调、RAG 的算法工程师，P7 以上，北京', limit: 10 });
    const top = r.results[0];
    assert.equal(top.meta.coverage, 100, 'Top 覆盖 2/2');
    assert.ok(r.results.some((x) => x.meta.coverage != null && x.meta.coverage < 100), '存在覆盖不足候选');
    assert.ok(top.breakdown.job != null, '岗位 JD 维度');
    const rd = await mod.searchTalent({ q: '研发', limit: 10 });
    const groups = ['研发', '算法', '测试', '数据', '安全'];
    assert.ok(rd.results.every((x) => !x.meta.family || groups.includes(x.meta.family)), '研发宽口径');
  }

  console.log('talent-search.test.cjs: 16 groups OK');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
