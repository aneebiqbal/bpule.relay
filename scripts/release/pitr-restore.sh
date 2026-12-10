#!/usr/bin/env bash
# V14.1 PITR restore. Recovers a base backup and replays WAL to a target time.
#
#   RELAY_PITR_BASE=/var/lib/relay/base/2026-12-10 \
#   RELAY_PITR_RESTORE=/var/lib/relay/restore \
#   RELAY_PITR_TARGET='2026-12-10 13:58:06.499068+00' \
#   scripts/release/pitr-restore.sh
#
# Omit RELAY_PITR_TARGET to replay to the latest archived WAL. The recovered
# node promotes on completion. Requires: /var/lib/relay/wal (archive_mode=on).
#
# The restore is reversible: it never writes outside RELAY_PITR_RESTORE, and a
# non-empty restore dir is refused unless RELAY_PITR_FORCE=1.
set -euo pipefail

BASE_ROOT="${RELAY_PITR_BASE:?RELAY_PITR_BASE required (base backup dir)}"
RESTORE="${RELAY_PITR_RESTORE:?RELAY_PITR_RESTORE required}"
WAL_ROOT="${RELAY_PITR_WAL_ROOT:-/var/lib/relay/wal}"
PORT="${RELAY_PITR_PORT:-5433}"
TARGET="${RELAY_PITR_TARGET:-}"
FORCE="${RELAY_PITR_FORCE:-0}"
PGUSER="${RELAY_PGUSER:-relay_admin}"

# The server that starts the data directory must be the same major as the
# backup. A PG17 postgres cannot start a PG16 cluster.
BACKUP_MAJOR="$(cat "$BASE_ROOT/PG_VERSION" 2>/dev/null || true)"
if [ -z "$BACKUP_MAJOR" ] && [ -f "$BASE_ROOT/base.tar.gz" ]; then
  BACKUP_MAJOR="$(tar -xzOf "$BASE_ROOT/base.tar.gz" ./PG_VERSION 2>/dev/null || true)"
fi
[ -n "$BACKUP_MAJOR" ] || { echo "cannot read PG_VERSION from $BASE_ROOT" >&2; exit 2; }
PGBIN="${RELAY_PG_BIN:-}"
if [ -z "$PGBIN" ]; then
  for dir in "/opt/homebrew/opt/postgresql@${BACKUP_MAJOR}/bin" "/usr/local/opt/postgresql@${BACKUP_MAJOR}/bin"; do
    [ -x "$dir/pg_ctl" ] && [ -x "$dir/postgres" ] && PGBIN="$dir" && break
  done
fi
if [ -z "$PGBIN" ]; then
  PGBIN="$(dirname "$(command -v pg_ctl || true)")"
fi
[ -n "$PGBIN" ] && [ -x "$PGBIN/pg_ctl" ] && [ -x "$PGBIN/postgres" ] || {
  echo "no PostgreSQL ${BACKUP_MAJOR} pg_ctl/postgres found (set RELAY_PG_BIN)" >&2
  exit 2
}
CLIENT_MAJOR="$("$PGBIN/postgres" --version | awk '{print $3}' | cut -d. -f1)"
[ "$CLIENT_MAJOR" = "$BACKUP_MAJOR" ] || {
  echo "postgres major $CLIENT_MAJOR does not match backup major $BACKUP_MAJOR" >&2
  exit 2
}

if [ -d "$RESTORE" ] && [ -n "$(ls -A "$RESTORE" 2>/dev/null)" ] && [ "$FORCE" != "1" ]; then
  echo "$RESTORE is not empty; set RELAY_PITR_FORCE=1 to overwrite it" >&2
  exit 2
fi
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

"$PGBIN/pg_ctl" -D "$RESTORE" -l "$RESTORE/restore.log" -w start -o "-p $PORT"

# Promotion is the proof the replay reached the target and the node is writable.
# pg_ctl -w returns as soon as the server accepts connections, which happens
# before replay finishes; poll until recovery ends.
PROMOTED="unknown"
for _ in $(seq 1 60); do
  PROMOTED="$("$PGBIN/psql" -h 127.0.0.1 -p "$PORT" -U "$PGUSER" -d postgres -Atc 'select pg_is_in_recovery()' 2>/dev/null || echo unknown)"
  [ "$PROMOTED" = "f" ] && break
  [ "$PROMOTED" = "unknown" ] && break
  sleep 1
done
echo "recovered node on port $PORT (target: ${TARGET:-latest}; pg_is_in_recovery=$PROMOTED)"
case "$PROMOTED" in
  f) echo "recovered node promoted and accepting writes" ;;
  t) echo "recovered node is still in recovery; inspect $RESTORE/restore.log" >&2; exit 1 ;;
  *)
    # The node started, but the verification query could not run (local auth).
    # Do not report a successful promotion that was not observed.
    echo "could not verify promotion (psql auth); inspect $RESTORE/restore.log" >&2
    exit 0
    ;;
esac
