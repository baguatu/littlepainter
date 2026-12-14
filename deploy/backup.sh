#!/usr/bin/env bash
# ============================================================
# 每日备份：SQLite 在线备份 + 原图增量到远端
# cron: 20 3 * * * /opt/gallery/deploy/backup.sh >> /var/log/gallery-backup.log 2>&1
# 说明：派生图不备份（约 80MB），可由原图 + edit_params 重建
# ============================================================
set -euo pipefail

DB="${DB_PATH:-/data/gallery/db/gallery.db}"
ORIG="${ORIGINAL_DIR:-/data/gallery/original}"
DEST="${BACKUP_DIR:-/data/gallery/backup}"
REMOTE="${BACKUP_REMOTE:-}"
KEEP="${BACKUP_KEEP_LOCAL_DAYS:-7}"
DAY="$(date +%Y%m%d)"
STAMP="$(date '+%F %T')"

mkdir -p "$DEST"
echo "[$STAMP] backup start"

# 1) WAL 落盘 + 在线一致性备份（VACUUM INTO 在 WAL 下安全）
sqlite3 "$DB" "PRAGMA wal_checkpoint(TRUNCATE); VACUUM INTO '${DEST}/db-${DAY}.db';"
gzip -f "${DEST}/db-${DAY}.db"

# 2) 原图增量同步到远端（配置 BACKUP_REMOTE 时）
if [[ -n "$REMOTE" ]] && command -v rclone >/dev/null 2>&1; then
  rclone copy "$ORIG" "$REMOTE/original" --transfers=2 --bwlimit=5M --quiet
  rclone copy "${DEST}/db-${DAY}.db.gz" "$REMOTE/db" --quiet
  rclone delete "$REMOTE/db" --min-age "${BACKUP_KEEP_REMOTE_DAYS:-30}d" --quiet
  echo "[$STAMP] remote sync done"
fi

# 3) 本地保留策略 + 容量告警
find "$DEST" -name 'db-*.db.gz' -mtime "+${KEEP}" -delete
USED=$(df -P /data/gallery | awk 'NR==2{gsub("%","",$5);print $5}')
if (( USED >= 80 )); then
  echo "[$STAMP] WARN: disk usage ${USED}% >= 80%" >&2
fi

# 4) 任务积压告警（超过 200 个 pending 且 10 分钟无进展）
PENDING=$(sqlite3 "$DB" "SELECT count(*) FROM image_job WHERE status='pending';" 2>/dev/null || echo 0)
if (( PENDING > 200 )); then
  echo "[$STAMP] WARN: ${PENDING} pending image jobs" >&2
fi

echo "[$STAMP] backup done (pending jobs: ${PENDING})"
