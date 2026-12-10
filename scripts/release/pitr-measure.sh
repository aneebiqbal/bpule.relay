#!/usr/bin/env bash
# V14.2 — read-only production measurement for PITR sizing.
#
#   RELAY_PITR_DSN=... scripts/release/pitr-measure.sh [--seconds 60]
#
# Measures the two numbers the V14.1 runbook says must be measured, never
# extrapolated: actual WAL generation (two LSN samples) and free disk capacity
# on the data / WAL / base volumes. Then runs the static diag.sql.
#
# Strictly read-only: it only runs SELECT/SHOW, sleeps, and reads df. It refuses
# to execute diag.sql if that file ever gains a write statement.
set -euo pipefail

DSN="${RELAY_PITR_DSN:-${RELAY_DDL_DATABASE_URL:-${DATABASE_URL:-}}}"
SECONDS="${RELAY_PITR_MEASURE_SECONDS:-60}"
WAL_ROOT="${RELAY_PITR_WAL_ROOT:-/var/lib/relay/wal}"
BASE_ROOT="${RELAY_PITR_BASE_ROOT:-/var/lib/relay/base}"
DIAG="$(dirname "$0")/diag.sql"

while [ $# -gt 0 ]; do
  case "$1" in
    --seconds) SECONDS="${2:?--seconds requires a value}"; shift 2 ;;
    --seconds=*) SECONDS="${1#*=}"; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ -n "$DSN" ] || { echo "RELAY_PITR_DSN (or RELAY_DDL_DATABASE_URL/DATABASE_URL) required" >&2; exit 2; }
case "$SECONDS" in ''|*[!0-9]*) echo "--seconds must be a positive integer" >&2; exit 2 ;; esac
[ "$SECONDS" -gt 0 ] || { echo "--seconds must be > 0" >&2; exit 2; }

if [ -f "$DIAG" ] && grep -qiE '^[[:space:]]*(insert|update|delete|drop|alter|create|truncate)[[:space:]]' "$DIAG"; then
  echo "refusing to run diag.sql: it contains a write statement" >&2
  exit 2
fi

PSQL=(psql "$DSN" -Atc)
L1="$("${PSQL[@]}" "select pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')")"
sleep "$SECONDS"
L2="$("${PSQL[@]}" "select pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')")"
BYTES=$(( L2 - L1 ))

# shellcheck disable=SC2016
awk -v b="$BYTES" -v s="$SECONDS" 'BEGIN {
  printf "wal_bytes_per_second=%d\n", b / s
  printf "wal_mib_per_day=%.1f\n", b * 86400 / s / 1048576
  printf "wal_gib_per_day=%.3f\n", b * 86400 / s / 1073741824
  printf "wal_14d_gib=%.2f\n", b * 86400 * 14 / s / 1073741824
}'

DATA_DIR="$("${PSQL[@]}" "select setting from pg_settings where name = 'data_directory'")"
echo "data_directory=$DATA_DIR"
echo "--- df -h (data / wal / base) ---"
df -h "$DATA_DIR" "$WAL_ROOT" "$BASE_ROOT" 2>/dev/null || df -h

if [ -f "$DIAG" ]; then
  echo "--- diag.sql ---"
  psql "$DSN" -P pager=off -v ON_ERROR_STOP=0 -f "$DIAG"
fi
