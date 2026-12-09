#!/usr/bin/env bash
# fde/install —— 检查环境、生成数据、跑校验、起服务。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
cd "$ROOT"
echo "== 版本 =="; cat scripts/fde/version.json | head -6
echo "== 依赖 =="
node -e "const v=process.versions.node.split('.').map(Number); if(v[0]<24){console.error('需要 Node >= 24，当前 '+process.versions.node);process.exit(1)}; console.log('node',process.versions.node)"
CHASSIS="${WB_CHASSIS:-/Users/ghl/Projects/AI工作台/target/release/wb-chassis}"
if [ -x "$CHASSIS" ]; then echo "chassis OK: $CHASSIS"; else echo "chassis 缺失（不影响门户，只影响契约校验）"; fi
echo "== 契约/对象校验 =="
node web/build/chassis-check.mjs || true
echo "== 生成模块与归档计划 =="
node web/build/modules.mjs
node web/build/retention-plan.mjs
node web/build/source-check.mjs || true
echo "== 测试 =="
node --test web/tests/*.test.mjs 2>&1 | grep -E "^ℹ (tests|pass|fail)"
echo "== 完成 =="; echo "启动：node web/serve.mjs 8797"
