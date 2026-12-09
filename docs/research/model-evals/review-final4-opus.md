# Opus 5.5 验收：待办清零 / GitHub 整合 / AI 原生

# 审查结论：**有债**

对内可以合并，对外不能宣称“质量提升”或“AI 原生”。评测一项**须先澄清才能算数**，澄清前按“不通过”处理。

> 复跑命令按常见仓库结构写（`results/`、`ir/`、`scripts/`、jsonl 字段 `id/split/a_pass/b_pass`）。路径和字段请替换成实际值，判定逻辑不变。

---

## 1) 156 题 +16.67pp、p≈0 能否作为证据 —— **不通过，需先澄清**

**硬伤 1：数字与 holdout 对不上**

- 41.67% = 5/12，58.33% = 7/12。
- 若只在 holdout 78 题上算，41.67% × 78 = 32.5，不是整数，不可能出现。
- 所以该数字要么是 dev+holdout 合并的 156 题（65 → 91，差 26 题），要么分母是 12（与 G1 的“12/12”同粒度，需排除算错文件的可能）。
- dev 参与过调优，合并口径存在污染，**不能用作对外证据**。

```bash
jq -s 'group_by(.split)|map({split:.[0].split,n:length,
  A:(map(select(.a_pass))|length),B:(map(select(.b_pass))|length)})' results/eval.jsonl
```

**硬伤 2：“零回退 + A/A 噪声 0”太完美**

- 26 胜 0 负时，McNemar 精确 p = 2⁻²⁵ ≈ 3e-8，CI 10.9~22.4pp 也与 n=156 的配对 Wald 区间吻合，算法本身没问题。
- 但 LLM 系统出现 c=0 且 A/A=0，通常说明以下之一：
  - 单次采样或温度为 0；
  - B 是 A 的超集（如 B = A + 兜底）；
  - 判分器是确定性规则，且由我们自己写。

```bash
jq -s '{gain:map(select(.b_pass and (.a_pass|not)))|length,
        loss:map(select(.a_pass and (.b_pass|not)))|length}' results/eval.jsonl
# A/A：同配置、不同 seed、temperature>0 跑 ≥5 次
for s in 1 2 3 4 5; do scripts/eval --arm A --seed $s --temp 0.7 --split holdout; done
```

**对外发布前还缺：**

1. **仅 holdout 的结果**，且 holdout 冻结时间早于 B 的最后一次改动（附 git 时间戳证明）。
2. **多次采样**（每题 k≥5）给出均值和方差，A/A 噪声必须非零且可量化。
3. **独立判分**：判分器与被测模型、出题人不能是同一方。人工盲评抽样 ≥30 题，报告与自动判分的一致率（Cohen κ）。
4. **出题独立性**：156 题若由改 IR 的人出，属于“考自己划的重点”。至少补一个外部或第三方题集。
5. **分类拆解**：按题型报告增益，确认 +16.67pp 不是集中在某一类上。
6. **成本**：B 的 token、延迟、调用次数变化。

---

## 2) “AI 原生”判定是否自证 —— **是，属于自证**

- 285 个动作的分母来自我们写的 IR，100% 只说明“IR 内自洽”。
- 它不能证明代码里没有 IR 之外的动作，也不能证明 gate 在运行时真的被执行。

**破除自证的三个检验：**

```bash
# a. 分母独立性：从代码路由或 handler 反向枚举动作，与 IR 求差集，差集应为空
scripts/enumerate-routes > /tmp/code_actions.txt
jq -r '.actions[].id' ir/*.json | sort > /tmp/ir_actions.txt
comm -23 <(sort /tmp/code_actions.txt) /tmp/ir_actions.txt

# b. 变异测试：随机删一个 gate，测试必须变红，否则 gate 只是装饰
scripts/mutate --remove-gate --sample 30 && npm test   # 期望 30/30 被杀死

# c. 运行时证据：以 AI principal 调用每个 aiMayNot 动作，全部应 403，且审计日志有记录
scripts/probe --principal ai --only aiMayNot --expect 403
```

**IR 守卫同样有自证问题：**

- 守卫模块 131/142，剩余 11 个模块的排除理由需要逐个写清楚。
- 前向转移声明是“从现有代码自动生成”，等于把现状固化成规约。所谓“越界 409”只能证明代码与它自己一致。
- “含跳步”要逐条列出，并由业务方签字确认这些跳步合法。

```bash
jq -r 'select(.guard==null)|.module' ir/*.json
jq -r '.transitions[]|select(.skip==true)|"\(.module) \(.from)->\(.to)"' ir/*.json
```

---

## 3) 负例还必须补哪些

**计数问题：** 列出的只有约 12 类，却标为 17/17。先把 17 类的清单落到文件里，避免口径漂移。

```bash
jq -r '.cases[].category' tests/negative/matrix.json | sort -u | wc -l
```

**必须补的（按风险排序）：**

| 类别 | 要点 |
|---|---|
| 越权 | 跨租户 / IDOR 水平越权；垂直提权；mass assignment（请求体夹带 `role`、`status`、`owner_id`） |
| 认证 | token 过期、吊销、篡改签名、`alg:none`、错误 audience/issuer（接 Keycloak 后必测） |
| AI 特有 | prompt injection 经工具参数或外部内容进入 gate 决策；aiMayNot 动作经 aiMay 动作**间接链式**触发 |
| 幂等 | 同 key 不同 body（应 409/422，不能静默重放）；key 过期；并发首次请求同 key |
| 外部依赖故障 | 下游超时、5xx、半成功时的补偿与回滚，零副作用要在**跨服务**层面成立 |
| 输入 | 413 超大载荷、422 语义错误、405、406、超长 unicode、边界数值、时区或时间格式 |
| 注入与 SSRF | SQL/NoSQL 注入、路径穿越、webhook 或回调 URL 的 SSRF（Postiz、Zulip 类集成必测） |
| 限流 | 429 及 Retry-After |
| 审计 | 每个拒绝路径都写入审计（immudb），且审计记录不可篡改、可校验 |
| 状态机并发 | 同一实体两个合法但互斥的转移并发执行，最终状态必须唯一 |

---

## 4) GitHub 端口登记是否等于整合完成 —— **不等于**

登记只证明“声明过”，证明不了“能跑、能坏、能恢复”。

**还缺：**

1. **版本钉死 + SBOM**：镜像 digest 或 commit 固定，SBOM 自动生成。
2. **许可证由工具扫描**，不靠手填。
   - 除 AGPL 外，还要逐个核实 GPL 系（如 Frappe HR）、带商业版或许可变更历史的组件（如 Axon Server、immudb 的具体版本）。
   - 以上组件的许可以扫描结果为准，本审查不替你断言。
3. **真实接线测试**：docker compose 拉起真实实例跑契约测试，不能只用 mock。
4. **故障注入**：每个外部件宕机、超时时，主系统的降级行为要符合预期。
5. **AGPL 隔离可验证**：
   - 主仓无这些组件的源码或依赖引入；
   - 只经网络协议交互；
   - 若改过它们的源码，需有对外提供源码的流程。

```bash
syft . -o spdx-json > sbom.json && grype sbom:sbom.json
scancode --license --json-pp lic.json . && jq '.license_detections[].license_expression' lic.json | sort | uniq -c
grep -rE 'postiz|kimai|frappe' package*.json go.mod requirements*.txt pom.xml 2>/dev/null   # 期望为空
docker compose -f deploy/integrations.yml up -d && scripts/contract-test --real
scripts/chaos --kill <each-service> --expect degrade
```

---

## 5) 门禁 7 项还缺什么才算发布门槛

**现有门禁的问题：**

- **门禁自身未经验证**：“全绿 exit 0”需要证明它会变红。

```bash
scripts/inject-fault --gate G1..G7 && scripts/gates; echo $?   # 每项都应能独立失败
```

- **G4 “257 个测试”是数量，不是质量**：要补覆盖率阈值和变异分数。
- **G3b 统计**：门禁必须锁定 holdout-only 口径，并校验 holdout 文件的哈希未变。

**缺失的门禁：**

| 新增 | 内容 |
|---|---|
| G8 安全 | SAST + 依赖 CVE（高危为 0）+ secrets 扫描 |
| G9 SBOM/许可 | 自动扫描，替代 G7 的人工声明 |
| G10 性能 | 关键路径 p95/p99 与吞吐 SLO，压测基线 |
| G11 可恢复 | DB 迁移回滚、备份恢复演练、版本回退 |
| G12 真实集成 | 外部件真实实例的契约测试 + 故障注入 |
| G13 可观测 | 关键告警存在且演练触发过 |
| G14 隐私 | HR、工时类 PII 的字段级访问控制和数据保留策略 |
| G15 可复现 | 干净 clone + 固定 seed 一键复跑，结果哈希一致 |
| G16 人工签字 | 跳步转移、aiMay 清单、许可结论需负责人签字 |

---

## 6) 一句话

**工程面扎实，但证据链多处自证：评测数字与 holdout 口径对不上，AI 原生的分母由自己定义，整合只到登记。先补 holdout-only 多次采样与独立判分、反向枚举与变异测试、真实集成与安全门禁，才能对外说“提升”和“AI 原生”。**