/* 数据层契约测试：报告 JSON、目录、人物分片、健康度包的字段与口径一致性。
   用法：node web/build/test-data.mjs   （失败时退出码 1） */
import { readFile } from 'node:fs/promises';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = join(ROOT, 'data');
const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };

const readJSON = async (p) => JSON.parse(await readFile(p, 'utf8'));

const brief = await readJSON(join(DATA, 'insight-brief.json'));
const cat = await readJSON(join(DATA, 'report-catalog.json'));
const assets = await readJSON(join(DATA, 'assets.json'));

ok(cat.count === 50 && cat.reports.length === 50, `catalog 应为 50 份，实际 ${cat.reports.length}`);
const assetList = Array.isArray(assets) ? assets : (assets.assets || []);
ok(assetList.length >= 18, `资产应 ≥18，实际 ${assetList.length}`);
ok(brief.company?.active === 3000, `在职人数应为 3000，实际 ${brief.company?.active}`);

const keys = new Set();
for (const r of cat.reports) {
  ok(!keys.has(r.key), `目录 key 重复：${r.key}`); keys.add(r.key);
  ok(r.chars >= 10000, `${r.key} 字数不足 1 万：${r.chars}`);
  ok(r.chartCount >= 9, `${r.key} 图表不足 9 张：${r.chartCount}`);
  ok(r.kpis?.length >= 4, `${r.key} KPI 不足 4 个`);
  ok(r.thesis && r.thesis.length > 60, `${r.key} thesis 过短`);
  const doc = await readJSON(join(DATA, 'reports', r.key + '.json'));
  ok(doc.sections?.length >= 10, `${r.key} 节数不足：${doc.sections?.length}`);
  ok(doc.sections.length === r.sectionCount, `${r.key} 节数与目录不符`);
  const headings = new Set();
  for (const s of doc.sections) {
    ok(s.heading && s.heading.length > 3, `${r.key} 第 ${s.no} 节缺标题`);
    ok(!headings.has(s.heading), `${r.key} 标题重复：${s.heading}`); headings.add(s.heading);
    ok(!/从\s*0\s*到\s*0|从\s*—\s*到\s*—/.test(s.heading), `${r.key} 空区间标题：${s.heading}`);
    for (const b of s.blocks || []) {
      if (b.kind === 'table') {
        const n = (b.columns || []).length;
        ok(n > 0, `${r.key} 第 ${s.no} 节表格无列`);
        for (const row of b.rows || []) ok(row.length === n, `${r.key} 第 ${s.no} 节表格列数不一致`);
        ok(!(b.rows || []).every(row => row.every(c => c === '' || c == null)), `${r.key} 第 ${s.no} 节表格全空`);
      }
      if (b.kind === 'chart') {
        if (b.type === 'heatmap') {
          const rows = (b.rows || []).length, cols = (b.cols || []).length;
          ok(rows > 0 && cols > 0, `${r.key} 第 ${s.no} 节热力图缺行列`);
          ok((b.values || []).length === rows, `${r.key} 第 ${s.no} 节热力图行数不符`);
          for (const line of b.values || []) ok(line.length === cols, `${r.key} 第 ${s.no} 节热力图列数不符`);
        } else if (b.type === 'scatter') {
          const pts = (b.points || []).filter(p => Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
          ok(pts.length >= 3, `${r.key} 第 ${s.no} 节散点不足 3 个`);
        } else {
          const labels = (b.labels || []).length;
          ok(labels > 0, `${r.key} 第 ${s.no} 节图表缺 labels`);
          ok((b.series || []).length > 0, `${r.key} 第 ${s.no} 节图表无序列`);
          for (const sr of b.series || []) {
            ok((sr.values || []).length === labels, `${r.key} 第 ${s.no} 节图表长度不符 ${sr.values?.length}≠${labels}`);
            ok((sr.values || []).some(v => Number(v) !== 0), `${r.key} 第 ${s.no} 节图表全零`);
          }
        }
      }
    }
  }
}

/* 人物分片：数量、必填字段、数值范围 */
const files = readdirSync(join(DATA, 'profile')).filter(f => f.endsWith('.json'));
ok(files.length === 3000, `人物分片应为 3000 份，实际 ${files.length}`);
let tokens = 0, sampled = 0;
for (const [i, f] of files.entries()) {
  const d = await readJSON(join(DATA, 'profile', f));
  ok(/^E\d{8}$/.test(d.id), `${f} id 非法`);
  ok(d.name && d.dept && d.grade, `${f} 缺少姓名/部门/职级`);
  ok(Number.isFinite(d.tokens) && d.tokens >= 0, `${f} tokens 非法`);
  ok(Array.isArray(d.skills), `${f} skills 非数组`);
  if (i % 30 === 0) { tokens += d.tokens; sampled++; }
}
const avg = Math.round(tokens / sampled);
const avgAll = brief.ai?.avgTokensPerPerson || 0;
ok(Math.abs(avg - avgAll) / Math.max(1, avgAll) < 0.15, `分片 tokens 均值 ${avg} 与公司均值 ${avgAll} 偏差过大`);

/* 报告与目录字数一致 */
for (const r of cat.reports.slice(0, 10)) {
  const doc = await readJSON(join(DATA, 'reports', r.key + '.json'));
  ok(doc.chars === r.chars, `${r.key} 目录字数 ${r.chars} 与文件 ${doc.chars} 不一致`);
}

if (fails.length) {
  console.error('数据契约失败 ' + fails.length + ' 项：\n - ' + fails.slice(0, 12).join('\n - '));
  process.exit(1);
}
console.log(`数据契约通过：50 份报告 / ${files.length} 份人物分片 / ${assetList.length} 项资产；分片 tokens 均值 ${avg}`);
