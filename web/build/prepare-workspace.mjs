import {writeFile} from 'node:fs/promises';
import {buildAssets} from '../lib/assets.mjs';
import {buildTalentData} from '../lib/talent-data.mjs';
import {buildOrganizationGraph} from '../lib/organization-graph.mjs';
import {maskDeep} from './brand-mask.mjs';
const generatedAt = new Date().toISOString();
const assets = buildAssets();
const talent = await buildTalentData();
assets.generatedAt = generatedAt;
talent.generatedAt = generatedAt;
await writeFile(new URL('../data/assets.json',import.meta.url), JSON.stringify(maskDeep(assets)));
await writeFile(new URL('../data/talent-data.json',import.meta.url), JSON.stringify(maskDeep(talent)));
// 技能族覆盖热力（实证 vs 覆盖），由 talent-data 聚合，供报告页直接引用
await import('./skill-heat.mjs');
// 人才画像快照（talent-profiles.mjs 以导入副作用写 data/talent-profiles.json）
await import('./talent-profiles.mjs');
const organizationGraph = await buildOrganizationGraph();
organizationGraph.generatedAt = generatedAt;
await writeFile(new URL('../data/organization-graph.json',import.meta.url),JSON.stringify(maskDeep(organizationGraph)));
console.log(`Prepared source snapshots: ${assets.assets.length} assets, ${assets.headcount} population, ${organizationGraph.organization.nodes.length} org units, ${organizationGraph.events.length} events`);
