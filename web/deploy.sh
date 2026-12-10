#!/bin/bash
# 把 web/ 的最新前端发布到常驻目录，并重启站点服务。
# 用法：
#   bash web/deploy.sh                     # 发布 web/ 目录
#   bash web/deploy.sh --from-workbench    # 先从 AI工作台/site/index.html 取最新页（工作台页）
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
DEST="$HOME/Library/Application Support/AIFLEE/site"
# Prevent concurrent sessions from interleaving two publications.
LOCK="$HOME/Library/Application Support/AIFLEE/.deploy-lock"
mkdir -p "$(dirname "$LOCK")"
mkdir "$LOCK" 2>/dev/null || { echo "另一轮发布仍在进行，拒绝交错覆盖。"; exit 1; }
STAGE=""
BACKUP=""
STOPPED=0
MUTATED=0
cleanup() {
  if [[ "$STOPPED" == "1" ]]; then
    # A failed copy must restore the previous complete release before restart.
    if [[ "$MUTATED" == "1" && "$BACKUP" == "$HOME/Library/Application Support/AIFLEE/.rollback."* && -d "$BACKUP" && "$DEST" == "$HOME/Library/Application Support/AIFLEE/site" ]]; then
      cp "$BACKUP/"*.html "$BACKUP/serve.mjs" "$DEST/"
      rm -rf "${DEST:?}/lib" "${DEST:?}/data" "${DEST:?}/m" "${DEST:?}/vendor"
      cp -R "$BACKUP/lib" "$BACKUP/data" "$BACKUP/vendor" "$DEST/"
    fi
    # 发布后在"生产上下文"重新锚定审计链，保证库内锚点与库外 anchors.jsonl 一致
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.aicw.aiflee-site.plist" 2>/dev/null || true
  fi
  # All removal targets are fixed or mktemp-created, and verified here.
  [[ "$LOCK" == "$HOME/Library/Application Support/AIFLEE/.deploy-lock" ]] && rmdir "$LOCK" 2>/dev/null || true
  if [[ -n "$STAGE" && "$STAGE" == "$HOME/Library/Application Support/AIFLEE/.publish."* && -d "$STAGE" ]]; then rm -rf "${STAGE:?}"; fi
  if [[ -n "$BACKUP" && "$BACKUP" == "$HOME/Library/Application Support/AIFLEE/.rollback."* && -d "$BACKUP" ]]; then rm -rf "${BACKUP:?}"; fi
}
trap cleanup EXIT

if [[ "${1:-}" == "--from-workbench" ]]; then
  WB="/Users/ghl/Projects/AI工作台/site/index.html"
  [[ -f "$WB" ]] || { echo "找不到 $WB"; exit 1; }
  cp "$WB" "$HERE/index.html"
  echo "已从 AI工作台 同步最新页到 web/index.html"
fi

# Build source-backed snapshots before touching the running site.
node "$HERE/build/prepare-workspace.mjs"
node "$HERE/build/talent-profiles.mjs"
node "$HERE/build/ai-team-data.mjs"
node "$HERE/build/modules.mjs"
node "$HERE/build/connector-gen.mjs"
node "$HERE/build/retention-plan.mjs"
node "$HERE/build/init-platform.mjs" || true
node "$HERE/build/source-check.mjs" || true
# Finish a complete snapshot before touching the live directory.
STAGE="$(mktemp -d "$HOME/Library/Application Support/AIFLEE/.publish.XXXXXX")"
mkdir -p "$STAGE/vendor"
cp "$HERE/app.html" "$HERE/login.html" "$HERE/index.html" "$HERE/talent-report.html" "$HERE/insight-report.html" "$HERE/enterprise.html" "$HERE/module.html" "$HERE/enterprise.css" "$HERE/enterprise.js" "$HERE/module.js" "$HERE/workflow.html" "$HERE/workflow.js" "$HERE/objects.html" "$HERE/objects.js" "$HERE/datasets.html" "$HERE/datasets.js" "$HERE/storage.html" "$HERE/storage.js" "$HERE/retention.html" "$HERE/retention.js" "$HERE/operations.html" "$HERE/operations.js" "$HERE/statements.html" "$HERE/statements.js" "$HERE/modules.html" "$HERE/modules.js" "$HERE/process.html" "$HERE/process.js" "$HERE/ai.html" "$HERE/ai.js" "$HERE/meeting.html" "$HERE/meeting.js" "$HERE/chat.html" "$HERE/chat.js" "$HERE/cockpit.html" "$HERE/cockpit.js" "$HERE/ontology.html" "$HERE/ontology.js" "$HERE/company.html" "$HERE/company.js" "$HERE/strategy.html" "$HERE/strategy.js" "$HERE/talent.html" "$HERE/talent.js" "$HERE/ai-org.html" "$HERE/ai-org.js" "$HERE/hiring.html" "$HERE/hiring.js" "$HERE/future.html" "$HERE/future.js" "$HERE/roadmap.html" "$HERE/roadmap.js" "$HERE/pipeline.html" "$HERE/pipeline.js" "$HERE/dataflow.html" "$HERE/dataflow.js" "$HERE/agents-data.json" "$HERE/roadmap-data.json" "$HERE/ai-governance.html" "$HERE/ai-governance.js" "$HERE/serve.mjs" "$STAGE/"
cp "$HERE/vendor/"*.js "$HERE/vendor/"*.css "$STAGE/vendor/"
cp -R "$HERE/lib" "$STAGE/lib"
cp -R "$HERE/m" "$STAGE/m"
cp -R "$HERE/data" "$STAGE/data"
cp "$HERE/data/platform.db" "$STAGE/data/platform.db" 2>/dev/null || true
node --check "$STAGE/serve.mjs"
node --check "$STAGE/lib/site-entry.mjs"
node "$HERE/build/verify-release.mjs" "$STAGE"
mkdir -p "$DEST"
[[ "$DEST" == "$HOME/Library/Application Support/AIFLEE/site" && -d "$DEST" ]] || exit 1
BACKUP="$(mktemp -d "$HOME/Library/Application Support/AIFLEE/.rollback.XXXXXX")"
cp "$DEST/"*.html "$DEST/"*.css "$DEST/"*.js "$DEST/serve.mjs" "$BACKUP/"
cp -R "$DEST/lib" "$DEST/data" "$DEST/vendor" "$BACKUP/"
# Never serve HTML while its scripts/data are being removed. Short maintenance
# downtime is preferable to a mixed-version page; restart only after all copies.
launchctl bootout "gui/$(id -u)/com.aicw.aiflee-site" 2>/dev/null || true
STOPPED=1
if lsof -nP -iTCP:8797 -sTCP:LISTEN -t 2>/dev/null | head -1 | grep -q .; then
  echo "8797 仍有服务监听，拒绝覆盖在线资源。"; exit 1
fi
MUTATED=1
cp "$STAGE/"*.html "$STAGE/"*.css "$STAGE/"*.js "$STAGE/serve.mjs" "$DEST/"
mkdir -p "$DEST/vendor"
cp "$STAGE/vendor/"* "$DEST/vendor/"
rm -rf "${DEST:?}/lib" "${DEST:?}/data"
cp -R "$STAGE/lib" "$DEST/lib"
mkdir -p "$DEST/m"
cp -R "$HERE/m/." "$DEST/m/"
mkdir -p "$DEST/routes"
cp -R "$HERE/routes/." "$DEST/routes/"
if [ -d "$ROOT/node_modules" ]; then
  # 运行期依赖（DuckDB / PGlite）必须在 DEST 可见，否则 import 失败
  rm -rf "$DEST/node_modules"
  cp -R "$ROOT/node_modules" "$DEST/node_modules"
fi
cp -R "$STAGE/data" "$DEST/data"
# 发布后在"生产上下文"重新锚定，保证库内锚点与库外 anchors.jsonl 一致
( cd "$DEST" && node -e "import('./lib/platform/db.mjs').then(async m=>{const db=m.open();const a=await import('./lib/platform/audit.mjs');const r=a.anchorChain(db,'deploy');const v=a.verifyAgainstAnchor(db);console.log('anchor entries='+r.entries+' verify='+v.ok)})" ) || echo "WARN 锚定失败（不阻断发布）"
if ! launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.aicw.aiflee-site.plist" 2>/dev/null; then
  # 已 bootout 的旧 domain 有时 bootstrap 返回 I/O error；退回 load -w，保证站点不被打死。
  launchctl load -w "$HOME/Library/LaunchAgents/com.aicw.aiflee-site.plist" 2>/dev/null || true
  launchctl kickstart -k "gui/$(id -u)/com.aicw.aiflee-site" 2>/dev/null || true
fi
STOPPED=0
sleep 1

# —— 发布后自检 ——
# 曾经因为一次半成品发布（ask.mjs 初始化报错）导致问答整条链路 500，
# 这里把「服务端模块能加载 + 关键接口可用 + 页面能出内容」变成发布门槛。
FAIL=0
say() { printf '%s\n' "$*"; }
ok()  { say "  ✓ $1"; }
bad() { say "  ✗ $1"; FAIL=1; }

H=$(curl -fsS -m 4 http://127.0.0.1:8797/__health 2>/dev/null || true)
case "$H" in *'"ok":true'*) ok "health" ;; *) bad "health 未通过：${H:-无响应}" ;; esac

if ( cd "$DEST" && node -e "import('./lib/ask.mjs').then(()=>process.exit(0)).catch(e=>{console.error(e.message);process.exit(1)})" >/dev/null 2>&1 ); then
  ok "ask 模块可加载"
else
  bad "ask 模块加载失败（问答会 500），看：node -e \"import('./lib/ask.mjs')\""
fi

CK=$(curl -s -i -m 4 -X POST -d 'password=1234' http://127.0.0.1:8797/api/login 2>/dev/null | awk 'BEGIN{IGNORECASE=1}/^set-cookie:/{print $2; exit}' | tr -d '\r')
if [[ -n "${CK:-}" ]]; then
  ok "登录接口"
  RC=$(curl -s -o /dev/null -w '%{http_code}' -m 6 -H "cookie: $CK" 'http://127.0.0.1:8797/api/report?key=p-core' || echo 000)
  [[ "$RC" == "200" ]] && ok "报告接口（p-core）" || bad "报告接口返回 $RC"
  TS=$(curl -s -m 6 -H "cookie: $CK" 'http://127.0.0.1:8797/api/talent-search?q=%E7%AE%97%E6%B3%95&limit=2' 2>/dev/null | head -c 40)
  [[ "$TS" == *'"'* ]] && ok "人才检索接口" || bad "人才检索接口异常：$TS"
  AT=$(curl -s -m 6 -H "cookie: $CK" 'http://127.0.0.1:8797/data/ai-team-data.js' 2>/dev/null | head -c 60)
  [[ "$AT" == *'window.AI_TEAM'* ]] && ok "AI 组队数据包" || bad "AI 组队数据包缺失（AI 组队板块会显示空状态）：${AT:-无响应}"
  if [[ "${AIFLEE_SMOKE_ASK:-0}" == "1" ]]; then
    AN=$(curl -s -m 20 -X POST -H "cookie: $CK" -H 'content-type: application/json' -d '{"q":"公司在职员工总数是多少？"}' http://127.0.0.1:8797/api/ask 2>/dev/null)
    [[ "$AN" == *'"sources"'* && "$AN" != *'"error"'* ]] && ok "问答接口（含模型调用）" || bad "问答接口异常：$(printf '%s' "$AN" | head -c 120)"
  fi
else
  bad "登录接口拿不到 cookie"
fi

TMPHOME="$(mktemp -t aiflee-home)"
HC=$(curl -s -m 8 -o "$TMPHOME" -w '%{http_code}' -H "cookie: ${CK:-x}" http://127.0.0.1:8797/app.html 2>/dev/null || echo 000)
if [[ "$HC" == "200" ]] && head -c 400 "$TMPHOME" | grep -qi '<html'; then ok "首页 HTML"; else bad "首页 HTML 异常（HTTP $HC）"; fi
rm -f "$TMPHOME"

if [[ "$FAIL" != "0" ]]; then
  say ""
  say "⚠️  发布自检未通过：上面标 ✗ 的项会在浏览器里表现为页面空白、问答报错或没有数据。"
  say "    修好后重跑：bash web/deploy.sh"
  exit 1
fi
say ""
say "站点已发布并通过自检：http://127.0.0.1:8797/"
say "（带上 AIFLEE_SMOKE_ASK=1 可额外跑一次真实模型调用）"
