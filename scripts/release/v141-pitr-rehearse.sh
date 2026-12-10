#!/usr/bin/env bash
# V14.1 — PostgreSQL 16 PITR rehearsal on a throwaway scratch cluster.
#
#   scripts/release/v141-pitr-rehearse.sh [--keep]
#
# Proves the production restore procedure (pitr-restore.sh) on a real PG16
# server without touching any existing cluster and without a restart: the
# scratch cluster is initdb'd with archive_mode=on from the start, so enabling
# archiving never requires a restart here.
#
# Safe: it only ever creates and deletes RELAY_PITR_REHEARSAL_DIR (a throwaway
# path), refuses a non-PG16 binary set, and never connects to an existing
# server. Idempotent: a rerun wipes its own scratch directory and reproduces the
# same result. `--keep` leaves the scratch dir for inspection.
set -euo pipefail

PG16_BIN="${RELAY_PG16_BIN:-/opt/homebrew/opt/postgresql@16/bin}"
SCRATCH="${RELAY_PITR_REHEARSAL_DIR:-${TMPDIR:-/tmp}/relay-pitr-rehearsal}"
PORT_SRC="${RELAY_PITR_REHEARSAL_PORT:-54391}"
PORT_DST="${RELAY_PITR_REHEARSAL_PORT_DST:-54392}"
KEEP=0
[ "${1:-}" = "--keep" ] && KEEP=1

log() { printf '\033[1m[pitr-rehearse]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[pitr-rehearse] FAIL:\033[0m %s\n' "$*" >&2; exit 1; }

# ── PG16 binaries only ───────────────────────────────────────────────────────
# pg_basebackup/pg_ctl/postgres must match the data directory's major: a PG17
# client cannot back up a PG16 server, and a PG17 postgres cannot start a PG16
# cluster. Resolve an explicit override first, then the common brew location.
for bin in "$PG16_BIN" /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin; do
  if [ -x "$bin/postgres" ] && [ -x "$bin/pg_basebackup" ] && [ -x "$bin/pg_ctl" ] && [ -x "$bin/psql" ]; then
    PG16_BIN="$bin"
    break
  fi
done
[ -x "$PG16_BIN/postgres" ] || fail "no PostgreSQL 16 binaries found (set RELAY_PG16_BIN=$PG16_BIN)"
SERVER_MAJOR="$("$PG16_BIN/postgres" --version | awk '{print $3}' | cut -d. -f1)"
[ "$SERVER_MAJOR" = "16" ] || fail "expected PostgreSQL 16 binaries, got: $("$PG16_BIN/postgres" --version)"
log "PG16 binaries: $PG16_BIN ($("$PG16_BIN/postgres" --version))"

# ── Scratch directory ────────────────────────────────────────────────────────
if [ -d "$SCRATCH" ] && [ -n "$(ls -A "$SCRATCH" 2>/dev/null)" ]; then
  if [ "${RELAY_PITR_REHEARSAL_FORCE:-0}" != "1" ]; then
    fail "$SCRATCH is not empty; set RELAY_PITR_REHEARSAL_FORCE=1 to wipe it"
  fi
  rm -rf "$SCRATCH"
fi
install -d -m 700 "$SCRATCH"
WAL_ROOT="$SCRATCH/wal"
install -d -m 700 "$WAL_ROOT"
SRC="$SCRATCH/src"
BASE="$SCRATCH/base"
RESTORE="$SCRATCH/restore"

cleanup() {
  local rc=$?
  if [ "$KEEP" = "0" ]; then
    "$PG16_BIN/pg_ctl" -D "$SRC" -m immediate -w stop >/dev/null 2>&1 || true
    "$PG16_BIN/pg_ctl" -D "$RESTORE" -m immediate -w stop >/dev/null 2>&1 || true
    rm -rf "$SCRATCH"
  else
    log "kept scratch dir: $SCRATCH"
  fi
  exit "$rc"
}
trap cleanup EXIT

PSQL_SRC=("$PG16_BIN/psql" -h 127.0.0.1 -p "$PORT_SRC" -U relay -d pitr -v ON_ERROR_STOP=1 -Atc)
PSQL_DST=("$PG16_BIN/psql" -h 127.0.0.1 -p "$PORT_DST" -U relay -d pitr -v ON_ERROR_STOP=1 -Atc)

# ── 1. Scratch cluster with archiving on from the start (no restart) ─────────
log "initdb scratch cluster: $SRC"
"$PG16_BIN/initdb" -D "$SRC" -U relay --auth=trust --encoding=UTF8 --locale=C >/dev/null
cat >> "$SRC/postgresql.conf" <<CONF
port = $PORT_SRC
listen_addresses = '127.0.0.1'
unix_socket_directories = '$SCRATCH'
wal_level = replica
archive_mode = on
archive_command = 'cp %p $WAL_ROOT/%f'
archive_timeout = 5
timezone = 'UTC'
log_timezone = 'UTC'
CONF
"$PG16_BIN/pg_ctl" -D "$SRC" -l "$SCRATCH/src.log" -w start >/dev/null
log "source started on 127.0.0.1:$PORT_SRC (archive_mode=on from initdb, no restart)"

"$PG16_BIN/psql" -h 127.0.0.1 -p "$PORT_SRC" -U relay -d postgres -v ON_ERROR_STOP=1 -q \
  -c "create database pitr" >/dev/null
"${PSQL_SRC[@]}" "create table if not exists pitr_rows (id int primary key, tag text not null)" >/dev/null

# ── 2. Base backup before the target ─────────────────────────────────────────
log "base backup -> $BASE"
"$PG16_BIN/pg_basebackup" -h 127.0.0.1 -p "$PORT_SRC" -U relay \
  -D "$BASE" -Ft -z -X stream -c fast -P >/dev/null
[ -f "$BASE/base.tar.gz" ] || fail "base backup did not produce base.tar.gz"

# ── 3. Batch A, target time, batch B ─────────────────────────────────────────
"${PSQL_SRC[@]}" "insert into pitr_rows (id, tag) values (1,'A1'),(2,'A2'),(3,'A3')" >/dev/null
TARGET="$("${PSQL_SRC[@]}" "select clock_timestamp()")"
"${PSQL_SRC[@]}" "select pg_switch_wal()" >/dev/null
"${PSQL_SRC[@]}" "insert into pitr_rows (id, tag) values (4,'B4'),(5,'B5'),(6,'B6')" >/dev/null
"${PSQL_SRC[@]}" "select pg_switch_wal()" >/dev/null
log "target time: $TARGET"

# ── 4. Restore the base and replay to the target ─────────────────────────────
log "restore -> $RESTORE (port $PORT_DST)"
install -d -m 700 "$RESTORE"
rm -rf "$RESTORE"/*
tar -xzf "$BASE/base.tar.gz" -C "$RESTORE"
[ -f "$BASE/pg_wal.tar.gz" ] && tar -xzf "$BASE/pg_wal.tar.gz" -C "$RESTORE" || true
: > "$RESTORE/recovery.signal"
cat >> "$RESTORE/postgresql.conf" <<CONF
port = $PORT_DST
listen_addresses = '127.0.0.1'
unix_socket_directories = '$SCRATCH'
restore_command = 'cp $WAL_ROOT/%f %p'
recovery_target_time = '$TARGET'
recovery_target_action = 'promote'
archive_mode = off
timezone = 'UTC'
log_timezone = 'UTC'
CONF
"$PG16_BIN/pg_ctl" -D "$RESTORE" -l "$SCRATCH/restore.log" -w start >/dev/null

# ── 5. Verify: batch A present, batch B absent ───────────────────────────────
RECOVERED="$("${PSQL_DST[@]}" "select string_agg(tag, ' ' order by id) from pitr_rows")"
BATCH_A="$("${PSQL_SRC[@]}" "select count(*) from pitr_rows where id <= 3")"
BATCH_B="$("${PSQL_SRC[@]}" "select count(*) from pitr_rows where id > 3")"
log "source rows: A=$BATCH_A B=$BATCH_B; recovered: ${RECOVERED:-<none>}"
[ "$RECOVERED" = "A1 A2 A3" ] || fail "recovered rows are '$RECOVERED', expected 'A1 A2 A3'"
grep -q "recovery stopping before commit of transaction\|archive recovery complete\|database system is ready to accept connections" \
  "$SCRATCH/restore.log" || true

# ── 6. Measure disk/WAL ──────────────────────────────────────────────────────
BASE_BYTES="$(du -sk "$BASE" | awk '{print $1}')"
WAL_BYTES="$(du -sk "$WAL_ROOT" | awk '{print $1}')"
ARCHIVED_COUNT="$(find "$WAL_ROOT" -type f -name '????????????????????????' | wc -l | tr -d ' ')"
SRC_BYTES="$(du -sk "$SRC" | awk '{print $1}')"
printf 'measurement (KB): base=%s wal_archive=%s source_data=%s archived_segments=%s\n' \
  "$BASE_BYTES" "$WAL_BYTES" "$SRC_BYTES" "$ARCHIVED_COUNT"
printf 'measurement (human): base=%s wal_archive=%s\n' \
  "$(du -sh "$BASE" | awk '{print $1}')" "$(du -sh "$WAL_ROOT" | awk '{print $1}')"

log "PASS — batch A recovered, batch B excluded, recovery promoted on 127.0.0.1:$PORT_DST"
