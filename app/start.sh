#!/usr/bin/env bash
# 本机 / 手动启动；生产环境请改用 deploy/gallery-api.service（systemd）
set -e
cd "$(dirname "$0")"
if [ -f /etc/gallery.env ]; then set -a; . /etc/gallery.env; set +a; fi
if [ ! -f data/db/gallery.db ]; then echo "首次启动：初始化演示数据…"; node scripts/seed.js; fi
exec node server/index.js
