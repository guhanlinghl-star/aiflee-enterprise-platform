import {readFileSync,writeFileSync} from 'node:fs';
const p=new URL('../app.html',import.meta.url);let s=readFileSync(p,'utf8');
const replace=(a,b)=>{if(!s.includes(a))throw new Error('missing anchor: '+a.slice(0,70));s=s.replace(a,b);};
replace('<section id="tags" style="background:#fff">',`<section id="data-assets" class="dw-section">
 <div class="wrap">
  <div class="dw-heading"><div><p class="eyebrow">DATA INTELLIGENCE / 数据底座</p><h2>让数据有地图，让结论有来处。</h2><p class="lede">资产目录管理字段与质量，数据地图连接源表与指标，知识图谱把人、岗、项目和证据串起来。所有计数来自项目模拟文件，不沿用参考图中的人员与数字。</p></div><span class="dw-status" id="assetStatus" role="status">正在读取项目数据…</span></div>
  <div class="dw-stats" id="assetStats"></div>
  <div class="dw-shell">
   <div class="dw-tabbar" role="tablist" aria-label="数据工作台"><button type="button" role="tab" aria-controls="catalogPanel" data-dwtab="catalog" aria-selected="true" class="on">▤ 数据资产</button><button type="button" role="tab" aria-controls="lineagePanel" data-dwtab="lineage" aria-selected="false">◇ 数据地图</button><button type="button" role="tab" aria-controls="knowledgePanel" data-dwtab="knowledge" aria-selected="false">⌘ 知识图谱</button><span>源表 → 实体 → 指标 → 报告</span></div>
   <div id="catalogPanel" class="dw-catalog" role="tabpanel"><div class="dw-list-pane"><label for="assetSearch" class="dw-muted">资产 / 字段 / 来源检索</label><input class="dw-input" id="assetSearch" placeholder="搜索：员工、技能、项目…"><div class="dw-list" id="catalogList"></div></div><div class="dw-detail" id="assetDetail"></div></div>
   <div id="lineagePanel" role="tabpanel" hidden><div id="lineageView"></div></div>
   <div id="knowledgePanel" role="tabpanel" hidden><div class="dw-graph-toolbar"><label class="sr-only" for="graphSearch">查找图谱实体</label><input class="dw-input" id="graphSearch" placeholder="查找实体：算法、星图、张岚…"><label class="sr-only" for="graphType">实体类型</label><select id="graphType"><option>所有实体类型</option></select></div><div class="dw-graph-layout"><div class="dw-graph-canvas"><svg id="knowledgeSvg" viewBox="0 0 780 440" aria-label="实体一度关系图" role="group"></svg><div class="dw-graph-caption">点击节点切换中心 · 明确关系，不推断因果 · 图谱样本与全量资产分开登记</div></div><aside class="dw-graph-detail" id="graphDetail"></aside></div><div class="dw-graph-list" id="graphList"></div></div>
  </div>
  <div class="dw-warnings" id="assetWarnings" role="status"></div>
 </div>
</section>
<section id="tags" style="background:#fff">`);
replace('12条独立虚构样例，非本站3,000人数据；非真实AI分析。','某互联网科技 3,000 名在职模拟员工；按项目技能快照计算覆盖，人员明细可筛选、查看依据并导出。');
replace('<div class="mods rv" id="mods"></div>',`<div class="module-briefs"><a href="#data-assets"><i>▤</i><b>数据与治理</b><span>源表、主键、版本、覆盖与异常<br>登记资产 → 追溯血缘</span></a><a href="talent-report.html#skills"><i>▥</i><b>人才与能力</b><span>在职人口、技能等级与覆盖<br>群体分布 → 人员证据</span></a><a href="#sandbox"><i>◇</i><b>战略与编组</b><span>需求、已备、缺口与预算<br>切换假设 → 核查可行性</span></a><a href="#panorama"><i>↗</i><b>报告与行动</b><span>口径、对照、边界与责任<br>查阅模板 → 人工确认</span></a></div>
    <div class="mods rv" id="mods"></div>`);
replace('模型调用未接入，回答由演示规则生成。','问答支持服务端模型调用，失败时明确回退为演示规则；报告含模拟模板和脚本计算，均不代表真实企业结论。');
replace('<span class="vconf">置信度 高 · 86%</span>','<span class="vconf">模拟指标 · 描述性分析</span>');
replace('来源 HRIS · 人员异动表 · n=143','来源：网站模拟指标集；全量项目明细另见数据资产（不同编码，尚未映射）');
replace("['向量', '146 份文档'],\n    ['图谱', '189 个节点'],", "['检索', '字符哈希向量'],\n    ['图谱', '源数据实体关系'],");
replace('<script src="/vendor/three.min.js"></script>','<script src="/vendor/three.min.js"></script>');
replace('</body>','<script src="/vendor/workspace.js"></script>\n</body>');
// Add method-specific data contracts to every existing detailed template.
replace('    <div class="rp-note">口径与来源：${item.o}',`    <div class="dw-contract"><h5>数据契约与报告验收</h5><p><b>计算单位：</b>\${item.o}；输出指标：\${item.m}。</p><ul><li>按对象主键去重；快照与发生期间分别保存，跨表连接检查一对多膨胀。</li><li>缺值单独计数并披露分母；无对照或样本不足时仅报告描述，不输出因果或预测概率。</li><li>先核验定义“\${sp.def||'指标待定义'}”，再锁定对照“\${sp.ctl||'待补基准'}”；外部基准未接入时不可填造。</li><li>每条行动附责任角色、拟定时点、验收指标、风险与停止条件，未经人确认不自动执行。</li></ul><p><b>交付验收：</b>源表版本可追溯、主键对齐、统计范围清晰、图表值可由同一脚本复算、结论保留反证渠道。</p><a href="#data-assets" onclick="document.querySelector('[data-close]').click()">回到数据资产检查来源 ↗</a></div>
    <div class="rp-note">口径与来源：\${item.o}`);
writeFileSync(p,s);
console.log('workspace markup integrated');
