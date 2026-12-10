#!/usr/bin/env bash
# V13.4 PITR base backup. Run daily after the 03:17 logical dump.
# Requires: PGPASSWORD (owner), pg_basebackup 16, /var/lib/relay/{base,wal}.
set -euo pipefail

BASE_ROOT="${RELAY_PITR_BASE_ROOT:-/var/lib/relay/base}"
WAL_ROOT="${RELAY_PITR_WAL_ROOT:-/var/lib/relay/wal}"
RETAIN_DAYS="${RELAY_PITR_RETAIN_DAYS:-14}"
HOST="${RELAY_PGHOST:-127.0.0.1}"
PORT="${RELAY_PGPORT:-5432}"
USER="${RELAY_PGUSER:-relay_admin}"

: "${PGPASSWORD:?PGPASSWORD required}"
mkdir -p "$BASE_ROOT" "$WAL_ROOT" "$BASE_ROOT/$(date +%F)"

pg_basebackup -h "$HOST" -p "$PORT" -U "$USER" \
  -D "$BASE_ROOT/$(date +%F)" -Ft -z -X stream -c fast -P

# WAL is archived by the server (archive_command). Keep the local base set bounded.
find "$BASE_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime "+$RETAIN_DAYS" -exec rm -rf {} +

echo "base backup complete: $BASE_ROOT/$(date +%F)"
