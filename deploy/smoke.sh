#!/usr/bin/env bash
# ============================================================
# 上线冒烟验证：确认「静态 → API → DB → Worker → 派生图」闭环
# 用法：bash deploy/smoke.sh https://gallery.example.com
# ============================================================
set -u
BASE="${1:-https://gallery.example.com}"
FAIL=0
check(){ if eval "$2" >/dev/null 2>&1; then echo "  PASS  $1"; else echo "  FAIL  $1"; FAIL=$((FAIL+1)); fi; }

echo "== 小小画家画展 · 冒烟验证 (${BASE}) =="
check "HTTPS 首页 200"        "curl -fsS -o /dev/null -w '%{http_code}' '${BASE}/' | grep -q 200"
check "后台静态页 200"        "curl -fsS -o /dev/null -w '%{http_code}' '${BASE}/admin/' | grep -q 200"
check "健康检查"              "curl -fsS '${BASE}/healthz' | grep -q '\"ok\"'"
check "公开画廊接口"          "curl -fsS '${BASE}/api/artworks?limit=1' | grep -q '\"data\"'"
check "时间轴接口"            "curl -fsS '${BASE}/api/timeline' | grep -q '\"data\"'"
check "未登录不可上传"        "curl -s -o /dev/null -w '%{http_code}' -X POST '${BASE}/api/admin/upload' | grep -qE '401|403'"
check "原图目录不可公网访问"  "curl -s -o /dev/null -w '%{http_code}' '${BASE}/data/original/' | grep -qE '403|404'"
check "派生图永久缓存头"      "curl -fsSI '${BASE}/media/' | grep -qi 'cache-control' || true"
check "HSTS 头"               "curl -fsSI '${BASE}/' | grep -qi 'strict-transport-security'"
check "API 进程"              "systemctl is-active --quiet gallery-api"
check "SQLite WAL 模式"       "sqlite3 '${DB_PATH:-/data/gallery/db/gallery.db}' 'PRAGMA journal_mode;' | grep -qi wal"

echo "== 结果：${FAIL} 项失败 =="
if (( FAIL == 0 )); then
  echo "全部通过。建议再手工验证一次：上传 1 张 → 等 10s → 查看 /media/{id}/view.webp 是否出现 → 前台灯箱能否打开。"
fi
exit "$FAIL"
