#!/usr/bin/env bash
set -euo pipefail

# Idempotent installer for Afro AI daily recovery backups (7-day retention)
# Uses disk-backed /var/tmp/afro-ai-backup instead of RAM-backed /run so 1 GB VPS hosts do not OOM.

APP_DIR="${APP_DIR:-/opt/afro-ai}"
BACKUP_ENV="${BACKUP_ENV:-/srv/afro-ai/shared/backup.env}"
APP_ENV="${APP_ENV:-/srv/afro-ai/shared/.env}"
STAGING_DIR="/var/tmp/afro-ai-backup"
STATUS_DIR="/srv/afro-ai/backups"
RUN_NOW=0

for arg in "$@"; do
  case "$arg" in
    --run-now) RUN_NOW=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

echo "=== 1. VPS Memory & Disk Hygiene Snapshot (Read-Only) ==="
free -h || true
swapon --show || echo "(no swap configured)"
df -h / /var/tmp /run 2>/dev/null || df -h /
journalctl --disk-usage 2>/dev/null || true
if [ -d "$APP_DIR/dist.prev" ]; then
  du -sh "$APP_DIR/dist.prev" || true
fi

echo ""
echo "=== 2. Checking Required Backup Configuration (no secrets printed) ==="
for f in "$APP_ENV" "$BACKUP_ENV"; do
  if [ ! -f "$f" ]; then
    echo "Missing required environment file: $f" >&2
    exit 1
  fi
done

set -a
# shellcheck disable=SC1090
source "$APP_ENV"
# shellcheck disable=SC1090
source "$BACKUP_ENV"
set +a

MISSING=0
for key in BACKUP_R2_ACCOUNT_ID BACKUP_R2_BUCKET_NAME BACKUP_R2_ACCESS_KEY_ID BACKUP_R2_SECRET_ACCESS_KEY BACKUP_RETENTION_DAYS R2_ACCOUNT_ID R2_BUCKET_NAME R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do
  if [ -z "${!key:-}" ]; then
    echo "Missing required variable: $key" >&2
    MISSING=1
  fi
done
if [ "$MISSING" -ne 0 ]; then
  echo "Fill in missing keys in $BACKUP_ENV (or $APP_ENV) and re-run." >&2
  exit 1
fi
if [ "${BACKUP_RETENTION_DAYS:-}" != "7" ]; then
  echo "BACKUP_RETENTION_DAYS must be 7 (matches approved seven-day retention policy)." >&2
  exit 1
fi

echo ""
echo "=== 3. Installing Private Disk Staging & Systemd Units ==="
install -d -m 0700 -o root -g afro "$STAGING_DIR"
install -d -m 0750 -o root -g afro "$STATUS_DIR"
install -m 0644 "$APP_DIR/scripts/backup/systemd/afro-ai-backup.service" /etc/systemd/system/afro-ai-backup.service
install -m 0644 "$APP_DIR/scripts/backup/systemd/afro-ai-backup.timer" /etc/systemd/system/afro-ai-backup.timer

systemctl daemon-reload
systemctl enable --now afro-ai-backup.timer
systemctl list-timers afro-ai-backup.timer --no-pager || true

if [ "$RUN_NOW" -eq 1 ]; then
  echo ""
  echo "=== 4. Running Immediate Verified Off-Server Backup ==="
  systemctl start afro-ai-backup.service
  if [ -f "$STATUS_DIR/status.json" ]; then
    cat "$STATUS_DIR/status.json"
    echo ""
  fi
fi

echo "Done."
