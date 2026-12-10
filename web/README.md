# aiflee.top · 人力资源 AI 工作台

## 当前版本：模块化 deck（2026-11-10）

本节优先于下方早期迭代记录。主站重做为 Apple 风格的模块化 deck：十个模块按导航切换、各自铺满视口，顺序为提问工作台 → 数据资产 → 技术标签 → 人才画像 → 人才搜推 → AI 人才组队 → 组织沙盘 → 报告中心 → 报告全景 → 人力驾驶舱；桌面顶栏与移动端底部 tabbar 共用同一套 hash 路由。视觉层写在 `web/lib/shell.css`（最后加载，覆盖旧样式），交互层写在 `web/lib/app-shell.js`。

数据侧沿用 2026-11-10 的数据工作台版本：数据资产、数据地图和可点击知识图谱；技术标签与人员卡片来自项目模拟来源。旧的 28 方向 / 10 人画像仍存于历史脚本供旧报告模板使用，不是当前项目明细统计。

- `web/lib/assets.mjs` 从已有源文件实测登记 18 项资产，包含字段、粒度、主键、非空率、重复键及外键检查。数据资产模块的图谱仍展示样本图谱（73 节点、69 边）；智能问答的图谱扩展使用 147 个组织节点的全量组织图。
- `web/lib/talent-growth.js` / `.css`：人员画像抽屉的首个 tab「成长鱼骨」。脊柱为月份时间轴（默认 24 个月，可切 12 个月），上方画个人轨迹（项目周期条、技能点菱形、晋升旗标、绩效折线），下方画组织轨迹（管理人数、平均受管时长、年均离职率、年均绩效分、年均晋升率、年均转岗率，均分直系 / 全量两条序列）；悬停或点按月份显示当月全部读数，右侧列出关键节点。个人侧取 `talent-profiles.json` 字段；组织与管理指标按管理幅度、职级、绩效做确定性推算（同一员工结果一致），图下注明口径；个人贡献者的组织序列取所在团队口径并与公司基线对比。
- `web/lib/talent-search.mjs`：启动时把 3,000 人、61 项技能、147 个组织节点、645 个岗位 JD、600 条异动建成运行时索引；6 字段 BM25F（k1=1.2 / b=0.72）+ 1,536 维字段加权 IDF 哈希向量（L2 归一化、余弦）+ 技能图谱 + 岗位 JD 五维召回，融合权重 0.30 / 0.22 / 0.26 / 0.10 / 0.12，无技能条件时重归一为 0.40 / 0.30 / 0 / 0.12 / 0.18；同部门最多 3 人。姓名优先取 246 人画像池，其余按工号确定性生成演示姓名，不冒充真实员工。
- `web/lib/talent-data.mjs`：PPL01 共 4,500 人，报告只纳入正式在职 2,238 + 试用期 762 = 3,000 人；排除已离职 1,500 人。人口基准 2026-10-31，技能快照 2026-09-30。
- 技能字典 61 项；当期 9,120 条技能记录覆盖 2,625 人，375 人缺记录。认证、主管、自评字段分开解释，缺记录不算零能力，不推断成长、人格或淘汰风险。
- 主站人员卡片：项目前 60 条白名单中展示前 12 人，可查看实际模拟评级来源。全量部门/技能/资料覆盖筛选、分页、证据与 CSV 导出在 `/talent-report.html`。
- `/api/assets` 与 `/api/talent-data` 均需登录，返回部署时生成的只读 JSON 快照，不是实时数据库查询。`web/build/prepare-workspace.mjs` 在发布前从工作区生成快照，再复制至常驻目录，无需暴露源 CSV 敏感字段。
- 50 张旧报告卡新增图型预览（明确为示意，不填假实测值）；146 个结构样板新增数据契约与验收约束。已有其他报告中的模拟常量仍是演示规则，尚未全部迁移为全量 CSV 计算。
- `web/vendor/workspace.js` / `web/vendor/workspace.css` 提供紧凑卡片、资产搜索、血缘图、实体搜索/类型筛选/一度邻域和移动端布局。

发布：`bash web/deploy.sh`（先生成 assets / talent-data / organization-graph 快照，再生成 `data/talent-profiles.json`，生成失败则不更改运行站点）。浏览器回归：`node web/build/test-workspace.mjs`；线上回归：`TEST_BASE=https://aiflee.top node web/build/test-workspace.mjs`。测试脚本依赖当前主机 `/tmp/aiflee-report-qa/node_modules/playwright-core` 与 Chrome；不是项目生产依赖。

## 早期版本记录（以下为历史说明）

| 环节 | 状态 |
| --- | --- |
| 前端 | `web/app.html`（Apple 风格模块化 deck：提问工作台 / 数据资产 / 技术标签 / 人才画像 / 人才搜推 / AI 人才组队 / 组织沙盘 / 报告中心 / 报告全景 / 人力驾驶舱，`lib/shell.css` + `lib/app-shell.js`）+ `web/login.html` 登录页 |
| 登录 | 口令 `1234`（`~/.dsh/aiflee-site.password`），HMAC 签名 cookie，7 天有效，20 次/5 分钟限流 |
| 本地服务 | `127.0.0.1:8797`，launchd `com.aicw.aiflee-site` 常驻，登录自启 |
| 隧道 | `dsh-gate-aiflee`（`74e69585-32fd-4e1d-9ef4-e8594dec4802`），launchd `com.aicw.cloudflared-aiflee` 常驻 |
| Cloudflare | zone `aiflee.top`（`3f1c0ac5838ff8e620dc4d049a758522`）已建，状态 initializing；两条 CNAME（apex / www）已加，指向隧道 |
| 阿里云 | NS 已改为 `adi/gannon.ns.cloudflare.com`（2026-11-09 16:45Z，whois 已确认） |
| 公网域名 | **已生效**：`https://aiflee.top` / `https://www.aiflee.top` 可访问（2026-11-09 17:13Z 激活，17:22Z 起 HTTPS 正常）；HTTP 已强制跳转 HTTPS |

服务端与域名配置都已就绪，等 DNS 传播完成即自动生效，无需再改代码。

## 访问

```
https://aiflee.top
口令 1234
```

临时预览地址仍可用（备用）：`https://optimal-seminars-three-intellectual.trycloudflare.com`

## 页面结构

- `/` → `app.html`，**模块化 deck（模块即页面）**：顶栏（桌面）与底部 tabbar（≤1120px）切换模块，同一时刻只展示一个模块，面板占满视口并独立滚动。支持 `#ask` … `#panorama` 深链、浏览器前进/后退、`←` `→` 键切换；首个模块固定为提问工作台。
  1. **AI 提问工作台**（首屏）：单一对话框水平、垂直居中；标题「先问清楚，再做决定」与说明放在对话框内，不另设 KPI/侧栏。对话框含证据助手开场、输入框、6 个示例问题；回答按「判断 / 依据 / 动作 / 证据 / 图谱」组织，找人问题附 3 张候选人卡与「在人才搜推中查看全部」。已接入本机 DSH Harness（DeepSeek V4.1 Flash），只有 Harness 不可用时才回退本地演示规则并明确标注。
  2. **数据资产**：资产目录 / 数据地图 / 知识图谱三个 tab；字段字典、质量实测、血缘与使用治理口径。
  3. **技术标签体系（三层）**：
     - 第一层 5 个技术域：AI 模型 / AI 应用 / 软件工程 / 数据与云 / 安全与治理
     - 第二层 28 个方向：大语言模型、推荐与搜索、计算机视觉、多模态、语音与音频、生成与创作、具身智能 / RAG 与知识、AI 产品化、Agent 与工具、评测与质量、端侧 AI / 后端、前端、数据库技术、测试与质量、客户端与跨端、研发效能 / 数据工程、云技术、算力与训练平台、可观测性、数据标注与合成 / 数据安全与隐私、合规与审计、AI 安全、攻防对抗、模型治理
     - 第三层 61 项技能快照（2,625 / 3,000 人有记录），按项目技能字典展示覆盖人数；点任一技能跳到人才画像并筛选。
  4. **人才画像**：12 张代表卡（从 246 人代表样本中展示，样本由 3,000 人在职员工按业务线 × 部门 × 技能覆盖抽取）；卡片显示日均 tokens、近 90 天代码行、在研项目与综合指数。点开为 1180px 宽的完整档案：8 个 KPI（AI 用量 / 代码交付 / 在研项目 / 绩效九宫格 / 薪酬带宽 / 晋升与风险）+ 8 个 tab（成长鱼骨 / 概览 / 能力雷达 / AI 用量 / 代码交付 / 在研项目 / 人事指标 / 证据建议），默认落在成长鱼骨，含五维雷达、技能与来源、12 周趋势、公司均值对比、九宫格、薪酬带宽、项目工时与口径说明。数据由 `web/build/talent-profiles.mjs` 生成 `web/data/talent-profiles.json`，渲染在 `web/lib/talent-profile.css` + `web/lib/talent-profile.js`。
  5. **人才搜推**：自然语言搜索台 + 解析 chips（技能/等级/职级/城市/部门/司龄/绩效/学历/岗位族/资历/放宽）+ 候选人列表（匹配分、五维 breakdown、覆盖与资历、命中技能、推荐理由、查看证据/找相似/完整画像/加入短名单）+ 右侧「检索链路」（向量 → BM25F → 图谱 → 岗位 JD → 融合）+ L0–L4 数据分层条 + 详情抽屉。支持 `#talent` 深链、按姓名查看本人档案、相似人才扩散；短名单存 `localStorage` 并可复制 CSV。服务端接口 `POST /api/talent-search`，返回 `results / parsed / facets / stats / layers`；前端在 `web/lib/talent-search.js` + `web/lib/talent-search.css`，索引与排序在 `web/lib/talent-search.mjs`。
  6. **AI 人才组队**：从 176 个立项中筛出 14 个在管项目，按 8 项驱动给 FDE 适配度打分（规则评分，非模型预测），再把项目拆成 4–6 个工作流、每个任务标 AI 杠杆与承担比例，最后按 6 个组队模板给出角色槽位与候选人；下半部分为九种 AI 形态图鉴（FDE 前置交付 + AI 应用 / Agent / 模型 / AI 产品 / 数据与评测 / 平台 / 安全合规 / 知识工程）与 12 条数据缺口。数据由 `web/build/ai-team-data.mjs` 从 `output/sim_data/csv` 生成 `web/data/ai-team-data.js`，前端在 `web/lib/ai-team.js` + `ai-team.css`。
  7. **组织沙盘**：3 条战略 / 6 个项目 / 12 位研发的 3D 战略人员模拟；三维沙盘与二维甘特切换，含人员池、任务板、缺口与情景预设。首次进入该模块才初始化 Three.js，避免隐藏时零尺寸。沙盘下方新增「AI 编队升级」（`lib/sandbox-ai.js`）：每队 0–3 个 AI 席位、按 0.5 FTE/席位折算，应用后写回 `window.talentArena.applyAIUpgrade()` 收窄缺口，可撤销。
  8. **报告中心**：17 个分析维度 × 50 份报告，覆盖 7 类对象（人 / 组织 / 岗位 / 项目 / 业务 / 产品 / 战略）与 12 个人力资源板块。每份按「识别 → 分析洞察 → 决策」三层展开，每条信号标注来源表（POP19 / ORG10 / PRJ08 / PTL33 …），决策层给出动作、责任人与预期效果；两张专题入口（insight-report / talent-report）与按对象 × 类型即时生成。
    维度：组织效能、编制与成本、招聘与配置、绩效与激励、薪酬与竞争力、技能与培训、人才盘点与继任、离职与保留、协同与干部、项目与人效、业务与经营、产品与技术、战略与 OKR、合规与风险、文化与体验、多元与公平、区域与用工。
  9. **报告全景**：14 类 / 146 份样板（50 份已接入演示 + 96 份路线图），支持关键词搜索与按类筛选；点开为统一样板页（问题、指标、口径、证据等级、图表建议、误读与验收）。
  10. **人力驾驶舱**：`6 个主题 × 经营指标`的管理视角面板（经营关键指标、业务收入 × 人力成本、人才流动、组织健康六维、职级结构、招聘漏斗、人力预算、技能供给矩阵、九宫格、人效对比、区域分布），数据来自 `data/metrics.json`，交互在 `lib/hr-cockpit.js`。
- `/login` → 登录页（与主站同一套设计语言）。
- `/workbench` → 保留的原「AI 工作台」落地页。
- `/__health` → 健康检查（不需要登录）。

设计口径：参考 Apple 官网的排版节奏——大字号均衡标题（`text-wrap:balance`）、玻璃拟态导航 + 滑动指示 pill、模块进场与卡片 stagger、悬浮抬升 / 渐变描边 / 极光背景；`prefers-reduced-motion` 下关闭动效。所有模块 1440 / 1024 / 390 三档均无横向溢出。

演示口径：数据为模拟数据（云启科技 3,000 人，五层组织，更新 2026-10-31）；画像与报告由前端规则生成，问答优先走本机 DSH Harness（`POST /api/ask` → `dsh-remote`），失败时才回退本地规则并标注；页面已明确标注「演示数据」。

智能问答默认通过本机 **DSH Harness** 调用 **DeepSeek V4.1 Flash**：服务端 `web/lib/harness.mjs` 走 `dsh-remote` RPC（默认 `http://127.0.0.1:17890`，令牌读 `~/.dsh/dsh-remote/token.txt`），会话 `aiflee-qa-deepseek-flash-v1`、preset `minimal`、provider `deepseek-account`、model `deepseek-flash`。可用 `AIFLEE_HARNESS_URL`、`AIFLEE_HARNESS_SESSION` 覆盖；Harness 不可用时才回退到 `AIFLEE_BASE_URL` + `AIFLEE_MODEL` 的 OpenAI 兼容端点。问答检索同时使用 6 字段 BM25F、1,536 维字段向量、岗位 JD 与 4,453 节点全量图谱，证据覆盖 3,000 在职、147 组织、61 技能、645 JD、246 画像与职级/城市/绩效/风险聚合。找人意图（谁合适 / 推荐 / 补位 / 继任）会先调人才搜推取 6 位候选人，再交给模型总结，回答里可用 `[C1]` 引用。

## 日常发布

```bash
bash web/deploy.sh                     # 发布 web/ 到常驻目录并重启
bash web/deploy.sh --from-workbench    # 先从 AI工作台/site/index.html 同步落地页
bash web/status.sh                     # 本地 → 隧道 → 域名 自检
```

截图在 `web/screenshots/`：`hero.png`、`desktop.jpg`（整页）、`mobile.jpg`、`profile.png`（画像抽屉）、`login.png`。

## 文件

- `web/app.html` 主页面（单文件，内联 CSS/JS；数据都在脚本顶部：`L1` 三层标签、`PEOPLE` 人物（含 `dirs` 方向分与 `skills` 技能等级）、`DIMS` 分析维度、`DIMOF` 旧报告→维度映射、`REPORTS` 报告、`FACTS` 自由生成用的对象事实）
- `web/insight-report.html` 组织与人才数据洞察（5 份专题报告：成长性 / 技能图谱 / AI 盘点 / 迁移 / 岗位画像；基于 3,000 人全量切片，含多模型交叉复核与口径裁决；数据在 `web/data/insight.js`，可打印为 A4 PDF）
- `web/login.html` 登录页
- `web/index.html` 原 AI 工作台落地页（`/workbench`）
- `web/lib/talent-search.mjs` 人才搜推索引与混合检索（结构化 + BM25F + 向量 + 技能图谱 + 岗位 JD + 分层）
- `web/lib/harness.mjs` 本机 DSH Harness RPC 客户端（建会话 / 选模型 / 提问 / 轮询取回答）
- `web/lib/talent-search.js` / `talent-search.css` 搜推模块交互与样式
- `web/tests/talent-search.test.cjs` 搜推单元测试（16 组）
- `web/serve.mjs` 零依赖服务：静态路由、口令登录、HMAC cookie、限流、防穿越；`/api/talent-search`、`/api/ask`
- `web/deploy.sh` 发布脚本
- `web/status.sh` 自检脚本
- `~/.cloudflared/config-aiflee.yml` 隧道入口（只含 aiflee.top / www，不碰 guhanlin.top）
- `~/Library/LaunchAgents/com.aicw.aiflee-site.plist`
- `~/Library/LaunchAgents/com.aicw.cloudflared-aiflee.plist`

## 注意

- 本机 cert.pem 锁在 guhanlin.top zone 上，**不要**执行 `cloudflared tunnel route dns`（会创建 `aiflee.top.guhanlin.top` 之类的错误记录）。
- 改口令：编辑 `~/.dsh/aiflee-site.password` 后 `launchctl kickstart -k gui/$(id -u)/com.aicw.aiflee-site`（不再影响 guhanlin.top）。
- 前端不存任何模型密钥；登录校验在服务端。

## 报告中心的数据形状（对接模板时用这个结构）

每份报告是一条对象：

```js
{
  key:'p-core', obj:'person',            // obj: person|org|job|project|biz|product|strategy
  name:'核心人才画像：三人对比', scope:'个人 · 3 人',
  brief:'一句话说清这份报告要回答什么。',
  links:[['岗位','算法负责人'],['项目','星图推荐重构']],   // 跨模型关联
  ident:[[标签, 值, 来源表]],            // ① 识别：事实
  itake:'所以呢——一句话结论',
  insight:[[标签, 值, 来源表]],          // ② 分析洞察：为什么
  stake:'所以呢——一句话结论',
  acts:[[动作, 责任人, 预期效果]],       // ③ 决策：做什么
  risk:'不做的代价 / 风险提示',
  note:'口径与来源'
}
```

给了模板之后，只需要把模板里的字段名映射到 `ident` / `insight` / `acts` 三个数组即可；字段名建议直接引用全域字典的表编码（如 `POP19`、`PRJ10`、`STR06`），页面会原样显示为来源。

## 人才搜推（05）

- 位置：`web/app.html` 的 `<section id="talent">`；交互在 `web/lib/talent-search.js`，样式 `web/lib/talent-search.css`，索引/排序在 `web/lib/talent-search.mjs`，接口 `POST /api/talent-search`。
- 索引：启动时从 `data/talent-data.json`（3,000 人 / 61 技能 / 147 组织 / 645 JD）、`data/talent-profiles.json`（246 人画像）、`data/insight-data.json`（绩效/城市/薪酬）+ `data/organization-graph.json`（147 组织 / 600 异动）构建；姓名优先取画像池，其余按工号确定性生成演示姓名。
- 分层：L0 原始层 4 张表；L1 实体层 4,453 节点（3,000 人 + 147 组织 + 645 岗位 + 61 技能 + 600 异动）；L2 特征层 16 维；L3 索引层 6 字段 + 1,536 维向量 + 技能共现图；L4 服务层查询解析 → 字段召回 → 图谱扩展 → 融合多样性 → DSH 问答归因。
- 召回：中文 bigram + 英文词分词；6 字段 BM25F（name/role/skills/dept/job/tags，k1=1.2 / b=0.72）；1,536 维字段加权 IDF 哈希向量；技能等级（认证 > 主管 > 自评，稀缺/核心加权）+ 技能共现；岗位 JD（purpose/duties/requirements/jd.skills）；组织图谱（同部门 / 上下级 / 同事业群 / 岗位相似）；600 条异动作为图谱事件与“近期异动”解释。
- 结构化：解析司龄/职级/城市/部门/绩效/学历/风险/关键岗/高潜/岗位族/负责人资历；严格过滤不足 3 人时依次放宽司龄、岗位族并在解析 chips 明示。
- 融合：`0.30 语义 + 0.22 BM25F + 0.26 技能 + 0.10 图谱 + 0.12 岗位 JD`；无技能条件时 `0.40 / 0.30 / 0 / 0.12 / 0.18`；技能覆盖不足按 `0.55 + 0.45*coverage` 惩罚，负责人/主管资历按 `0.60 + 0.40*fit` 惩罚；同部门最多 3 人。
- 模式：`search`（自然语言）、`similar`（seedId 或“像某人”，继承司龄/岗位族条件）、`home`（精选 6 人 + 热门技能 + 分面 + 分层）、`person`（按姓名/工号看本人档案）。
- 前端：解析 chips、部门/职级/城市过滤器、五维分数环与 breakdown、覆盖/资历、命中技能、推荐理由、检索链路、L0–L4 分层条与明细、详情抽屉、完整画像（复用 `window.AIFLEE_TALENT.open`）、短名单（`localStorage`，可复制 CSV）、`#talent` 深链、问答候选人点击跳转。

## AI 人才组队（06）

- 位置：`web/app.html` 的 `<section id="ai-team">`；交互在 `web/lib/ai-team.js`，样式 `web/lib/ai-team.css`，数据在 `web/data/ai-team-data.js`（`window.AI_TEAM`，由 `web/build/ai-team-data.mjs` 生成，契约见 `web/build/AI_TEAM_DATA_CONTRACT.md`）。
- 数据来源：`output/sim_data/csv` 的 `PRJ01`（176 项目）、`PRJ03`（10 个项目角色）、`PRJ07`（809 里程碑）、`PRJ08`（3,526 条成员区间）、`PRJ09`（2,533 条月度 FTE）、`PRJ18`（3,150 条需求）、`PRJ24`（风险台账）、`PRJ26`（变更请求）、`PRJ33`（245 条后评价）、`PRJ34`（338 条健康周快照）、`ORG02`（组织单元），叠加 `talent-data.json`（3,000 人 / 61 技能 / 645 岗位）与 `talent-arena.js` 的 6 支虚构编队。
- 评分口径：`fdeFit = clamp(30 + Σ 100×权重×因子, 0, 100)`，8 项驱动为项目类型 0.22、优先级 0.16、风险 0.17、规模 0.12、需求变更 0.12、项目健康 0.10、延期 0.06、客户属性 0.05；候选人匹配分 = 0.55 技能代理覆盖 + 0.15 职级契合 + 0.10 组织邻近 + 0.20 可用性，只表示「可迁移标签 + 在岗可用性」，不是任职结论。
- 页面结构：5 个 KPI（在管项目 / 建议 FDE 编队 / 可迁移供给 / 稀缺形态 / 中位首价值周期）→ 三栏工作台（项目池 · 立项判断卡 + 8 项驱动 · AI 拆解手风琴）→ 组队画布（槽位 × 候选人）→ 3 方案对比 → 九形态图鉴 → 12 条数据缺口（P0/P1/P2 + 先补 3 条）。
- 数据缺口：`dataGaps[]` 每条带 `missing / impact / evidence / fix / owner / effort`，其中 P0 为 AI 形态岗位与任职资格、AI 技能标签、任务级 WBS 与工时、AI 交付质量指标；证据都指向具体表与行数（如「645 个岗位里 0 个 AI 形态岗位」「PRJ18 3,150 条 change_count 全为 0」）。

## 人才沙盘（3D）

- 位置：`web/app.html` 的 `<section id="sandbox">`；由 `web/lib/talent-arena.js` 驱动（`ta-*` 结构），3D 画布是 `#taCanvas`，二维甘特在同一模块内切换。
- 依赖：`web/vendor/three.min.js`（three@0.149.0 UMD，本地 vendor，不走 CDN）；`serve.mjs` 对 `/vendor/*` 免登录。WebGL 不可用时回落二维投影。
- 内容：3 条战略（增长与体验 / 智能化突破 / 技术底座）、6 支编队（星图先锋队 / 增长实验队 / 智能助手攻坚队 / 客服突击队 / 数据基石队 / 云盾保障队）、12 位虚构研发；可拖人到泳道、按月推演、看预警中心 / 技能矩阵 / 投入节奏 / 排期。
- 口径：匹配分 = 40% 岗位契合 + 60% 技能达成（岗位契合 1.0 / 跨岗 0.7）；编队健康度 = 55% 人员满足度 + 45% 关键技能覆盖度。
- AI 编队升级（`lib/sandbox-ai.js` + `sandbox-ai.css`）：每队 0–3 个 AI 席位，1 席位折算 0.5 FTE 产能，只抵扣需求侧，不占编制、不改人员归属；「应用到沙盘」调用 `window.talentArena.applyAIUpgrade(seats)` 后缺口与空位变化，「撤销应用」回到未应用态。面板固定写明「沙盘外推演 / 演示假设值」。

## 报告全景（14 类 / 146 份）

- `<section id="panorama">`，数据在脚本里的 `const PANO`（14 个分类，每类 10–16 份）。
- 50 份「已接入」可直接点开三层报告（按名称匹配到 `REPORTS`）；96 份「路线图」点开是报告定义页：要回答的问题、关键指标、还缺什么数据、怎么验收。
- 分类计数：组织与编制 10、人力成本与预算 10、招聘与配置 10、绩效与激励 10、薪酬与福利 10、技能与学习 10、人才盘点与继任 10、离职与保留 10、干部与领导力 10、项目与人效 10、业务战略与 OKR 10、产品与技术 10、合规风险与员工关系 10、文化与多元体验 16。

## 导航与交互约定

- 模块顺序固定为：提问工作台 → 数据资产 → 技术标签 → 人才画像 → 人才搜推 → AI 人才组队 → 组织沙盘 → 报告中心 → 报告全景 → 人力驾驶舱。
- `lib/app-shell.js` 负责 hash 路由（`pushState` / `popstate`）、滑动指示 pill、滚动进度、模块内滚动复位、键盘左右切换与移动端 tabbar。
- 跨模块跳转（例如从技术标签点技能进入人才画像）由 `app-shell.js` 在 `#dirGrid [data-skill]` 点击后切到 `#people`，保证筛选先生效再显示面板。
- 沙盘在首次进入时懒初始化 `window.initTalentSandbox()`，切换后补发 `resize` 并 `render()`，保证 WebGL 画布尺寸正确。

## 报告样板（科学化）

146 份报告共用一张图纸，数据在脚本里的 `const SPEC`（键 = 报告名）+ `LVL` 说明：

1. **决策问题**：替谁回答什么（`item.q`、对象、决策场景）
2. **口径与算法**：指标定义、分子分母（`SPEC.def`）
3. **对照与基准**：跟谁比（`SPEC.ctl` + 横向/纵向基准）
4. **方法与证据等级**：A 因果 / B 纵向对照 / C 横截面描述（`SPEC.lvl`），并写升级路径（缺什么能升级）
5. **图表建议**：主图类型 + 为什么（`SPEC.chart`，`miniChart()` 画示意小图，`chartWhy()` 给理由）
6. **三层结论模板**：识别 / 洞察 / 决策 三行骨架
7. **常见误读**：这份报告最容易被读成什么（`SPEC.trap`）

- 证据等级分布：B 43 份、C 103 份、A 0 份——没有因果设计的报告不冒充 A 级，这是这套样板的第一条纪律。
- 已接入数据的 50 份可以直接从样板跳到「本期三层结论」；其余 96 份只定义结构与口径，不出数字。
- 扩展方式：在 `SPEC` 里加一条 `{def, ctl, lvl, chart, trap}` 即可，列表与抽屉自动生效。

## AI 原生层（对话 / 向量 / 图谱 / 报告取数）

| 组件 | 文件 | 说明 |
| --- | --- | --- |
| 源数据 | `build/gen-source.mjs` → `data/hr_source.json` | 确定性生成（LCG，seed 20261109）：439 条离职明细、6 个部门、10 人、8 个岗位、5 个项目 |
| 指标 | `build/metrics.mjs` → `data/metrics.json` | 从源数据算 20+ 指标（公司/研发离职率、核心人群占比、招聘周期、成本、人效、缺口…） |
| 向量 | `lib/vector.mjs` | 字符 bigram → FNV → 256 维归一化向量，余弦检索 |
| 图谱 | `lib/graph.mjs` | company/dept/position/project/person/skill/metric/table 八类节点，`subgraph(seeds, depth)` 取一度邻域 |
| 问答 | `lib/ask.mjs` | 约 1,100 份全量文档 → 向量 + 关键词 + 147 节点图谱 → DSH Harness（DeepSeek V4.1 Flash）生成（判断/依据/动作，带 [n]/[C1] 引注） |
| 报告取数 | `lib/reports.mjs` | 11 份报告的三层内容由脚本按指标计算（不是前端写死） |

接口（均需登录）：

- `POST /api/ask {q}` → `{answer, model, sources[], graph}`；限流 60 次/小时/IP
- `GET /api/report?key=o-five` → 服务端算好的报告对象（`ident/insight/acts` 三层 + `scope/itake/stake`）
- `GET /api/metrics` → 指标 JSON（前端与报告共用同一口径）

注意：`~/Library/LaunchAgents/com.aicw.aiflee-site.plist` 必须有 `NODE_USE_ENV_PROXY=1` 与 `HTTPS_PROXY`，否则 launchd 下的 Node `fetch` 无法出网（Node v24 起支持环境代理）。修改 plist 后要 `bootout` + `bootstrap`，`kickstart -k` 不会重载环境变量。


## 企业门户（2026-12-04）

- `/enterprise`：企业门户。AI 人力资源为独立板块；财务/销售/供应链/项目归“经营管理”；产品/战略/数据资产归“产品与战略”。
- `/module?m=finance|sales|supply|project|product|strategy|data`：通用板块页，指标与示例明细来自 `web/data/modules.json`。
- 数据注册表：`node web/build/modules.mjs` 从 `output/sim_data/yunqi_hr.db` 生成；`web/deploy.sh` 已自动执行。
- 现有 `/` 仍是 AI 人力资源工作台，保持独立入口；门户只是入口层，不改它的逻辑。

## 流程与审批（2026-12-04）

- `/workflow`：第一版垂直切片，支持 `start / approval / condition / end`。
- 流程定义：`web/data/workflows/hr-leave.json`；引擎：`web/lib/workflow/engine.mjs`；实例：`~/Library/Application Support/AIFLEE/workflow/instances.json`。
- 演示身份：E004 员工 → E002 经理 → 3 天以上 E003 HRBP；当前是 demo-only，生产接 Keycloak + Flowable。
- API：`GET /api/workflows`、`POST /api/workflows/start`、`POST /api/workflows/decision`。
