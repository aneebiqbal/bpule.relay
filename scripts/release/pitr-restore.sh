#!/usr/bin/env bash
# V13.4 PITR restore. Recovers a base backup and replays WAL to a target time.
#
#   RELAY_PITR_BASE=/var/lib/relay/base/2026-12-10 \
#   RELAY_PITR_RESTORE=/var/lib/relay/restore \
#   RELAY_PITR_TARGET='2026-12-10 13:58:06.499068+00' \
#   scripts/release/pitr-restore.sh
#
# Omit RELAY_PITR_TARGET to replay to the latest archived WAL. The recovered
# node promotes on completion. Requires: /var/lib/relay/wal (archive_mode=on).
set -euo pipefail

BASE_ROOT="${RELAY_PITR_BASE:?RELAY_PITR_BASE required (base backup dir)}"
RESTORE="${RELAY_PITR_RESTORE:?RELAY_PITR_RESTORE required}"
WAL_ROOT="${RELAY_PITR_WAL_ROOT:-/var/lib/relay/wal}"
PORT="${RELAY_PITR_PORT:-5433}"
TARGET="${RELAY_PITR_TARGET:-}"

install -d -m 700 "$RESTORE"
rm -rf "$RESTORE"/*
tar -xzf "$BASE_ROOT/base.tar.gz" -C "$RESTORE"
[ -f "$BASE_ROOT/pg_wal.tar.gz" ] && tar -xzf "$BASE_ROOT/pg_wal.tar.gz" -C "$RESTORE" || true
: > "$RESTORE/recovery.signal"

{
  echo "restore_command = 'cp $WAL_ROOT/%f %p'"
  echo "recovery_target_action = 'promote'"
  [ -n "$TARGET" ] && echo "recovery_target_time = '$TARGET'"
  echo "archive_mode = off"
} >> "$RESTORE/postgresql.conf"

pg_ctl -D "$RESTORE" -l "$RESTORE/restore.log" -w start -o "-p $PORT"
echo "recovered node promoted on port $PORT (target: ${TARGET:-latest})"
