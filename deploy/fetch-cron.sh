#!/bin/bash
# ─── 定时抓取脚本 (配合 crontab 使用) ───
#
# 在阿里云 ECS 上, 除了内置 scheduler 外, 可用 crontab 作为额外保障:
#
#   crontab -e
#   # 每30分钟触发一次抓取
#   */30 * * * * /opt/looki/deploy/fetch-cron.sh >> /var/log/looki-fetch.log 2>&1
#
# 或者每小时:
#   0 * * * * /opt/looki/deploy/fetch-cron.sh >> /var/log/looki-fetch.log 2>&1

set -e

LOOKI_URL="${LOOKI_URL:-http://localhost:3000}"

echo "[$(date -Iseconds)] Triggering fetch..."
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "${LOOKI_URL}/api/refresh")

if [ "$HTTP_CODE" = "200" ]; then
  echo "[$(date -Iseconds)] Fetch triggered successfully (HTTP $HTTP_CODE)"
else
  echo "[$(date -Iseconds)] WARNING: Fetch trigger returned HTTP $HTTP_CODE"
fi
