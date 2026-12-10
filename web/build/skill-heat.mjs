#!/usr/bin/env node
// 技能族覆盖热力：由 web/data/talent-data.json 计算，产出 web/data/skill-heat.js
// 口径：覆盖合计 = 该族技能记录条数（一人多技能会重复计入，即人次）；
//       实证人数 = 该族至少一条记录带认证等级的**去重人数**；
//       覆盖率 = 覆盖合计 / 3000；实证率 = 实证人数 / 3000；
//       实证占比 = 实证人数 / 该族去重持有人数。
import {readFile, writeFile} from 'node:fs/promises';

const src = new URL('../data/talent-data.json', import.meta.url);
const out = new URL('../data/skill-heat.js', import.meta.url);
const data = JSON.parse(await readFile(src, 'utf8'));
const population = data.summary?.people || 3000;

const byCat = new Map();
for (const person of data.people) {
  for (const skill of person.skills || []) {
    const cat = byCat.get(skill.category) || {skills: new Set(), holders: new Set(), attested: new Set(), records: 0};
    cat.skills.add(skill.code);
    cat.holders.add(person.id);
    if (skill.certifiedLevel) cat.attested.add(person.id);
    cat.records += 1;
    byCat.set(skill.category, cat);
  }
}

const cats = [...byCat].map(([name, c]) => ({
  name,
  skills: c.skills.size,
  records: c.records,
  holders: c.holders.size,
  attested: c.attested.size,
  coveragePct: +(c.records / population * 100).toFixed(1),
  holderPct: +(c.holders.size / population * 100).toFixed(1),
  attestedPct: +(c.attested.size / population * 100).toFixed(1),
  attestedShare: c.holders.size ? +(c.attested.size / c.holders.size * 100).toFixed(1) : 0
})).sort((a, b) => b.records - a.records);

const payload = {
  schemaVersion: 1,
  asOf: data.meta?.asOf || '2026-10-31',
  skillAsOf: data.meta?.skillAsOf || '2026-09-30',
  population,
  withSkills: data.summary?.withSkills,
  withCertified: data.summary?.withCertifiedSkills,
  cats,
  note: '覆盖合计按技能记录条数计（人次，一人多技能重复计入）；实证人数为带认证等级的记录人数去重后结果；两者分母均为 3,000 在职人口。'
};

await writeFile(out, 'window.SKILL_HEAT=' + JSON.stringify(payload) + ';\n');
console.log(`skill-heat: ${cats.length} 类, ${cats.reduce((a, b) => a + b.records, 0)} 条记录`);
