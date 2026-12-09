#!/bin/bash
# aiflee.top 链路自检：本地服务 → 隧道 → DNS → 公网
set -uo pipefail
ok()  { printf '  ✅ %s\n' "$1"; }
bad() { printf '  ❌ %s\n' "$1"; }

echo "1) 本地服务 127.0.0.1:8797"
if curl -fsS -m 3 http://127.0.0.1:8797/__health >/dev/null; then ok "健康检查通过"; else bad "未监听（launchctl kickstart -k gui/$(id -u)/com.aicw.aiflee-site）"; fi

echo "2) 隧道进程 dsh-gate-aiflee"
if pgrep -f "config-aiflee.yml" >/dev/null; then ok "cloudflared 在跑"; else bad "未运行（launchctl kickstart -k gui/$(id -u)/com.aicw.cloudflared-aiflee）"; fi

echo "3) DNS"
NS=$(dig +short NS aiflee.top | tr '\n' ' ')
echo "  NS: ${NS:-<空>}"
A=$(dig +short A aiflee.top | tr '\n' ' ')
echo "  A : ${A:-<空>}"

echo "4) 公网 https://aiflee.top"
CODE=$(curl -s -o /tmp/aiflee-check.html -w '%{http_code}' -m 15 https://aiflee.top/ || echo 000)
if [[ "$CODE" == "200" ]]; then ok "可访问（200）"; elif [[ "$CODE" == "303" ]]; then ok "可访问（303 → 登录页）"; else bad "返回 $CODE"; fi

echo "5) 登录页 https://aiflee.top/login"
CODE2=$(curl -s -o /dev/null -w '%{http_code}' -m 15 https://aiflee.top/login || echo 000)
[[ "$CODE2" == "200" ]] && ok "可访问（200）" || bad "返回 $CODE2"
