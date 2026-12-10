#!/usr/bin/env bash
# fde/rollback —— 回滚到上一个备份：停服务、换库、重启、自检。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
BK="$ROOT/backups"
LATEST="$(ls -1d "$BK"/*/ 2>/dev/null | sort | tail -1)"
[ -n "$LATEST" ] || { echo "没有可用备份"; exit 2; }
echo "回滚到：$LATEST"
launchctl bootout "gui/$(id -u)/com.aicw.aiflee-site" 2>/dev/null || true
cp "$LATEST/platform.db" "$ROOT/web/data/platform.db"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.aicw.aiflee-site.plist" 2>/dev/null || true
sleep 2
node "$ROOT/scripts/ops/health.mjs"
