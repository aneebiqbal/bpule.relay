#!/usr/bin/env bash
# V14.2 — the ONE controlled PostgreSQL restart that enables archiving.
#
#   RELAY_PITR_DSN=... scripts/release/pitr-enable-archiving.sh phase0 --apply
#   RELAY_PITR_RESTART_APPROVED=1 RELAY_PITR_DSN=... \
#     scripts/release/pitr-enable-archiving.sh phase1 --apply
#
# Phase 0 makes every change that does NOT need a restart (archive_command and
# archive_timeout are PGC_SIGHUP; pg_reload_conf applies them). Phase 1 makes
# the single restart-only change (archive_mode is PGC_POSTMASTER), restarts
# once, verifies the archiver, and takes the first base backup.
#
# Phase 1 is hard-gated: without RELAY_PITR_RESTART_APPROVED=1 it prints the
# plan and exits 0 without touching the server. It also refuses to restart when
# archive_command is still empty (phase 0 not applied).
set -euo pipefail

PHASE="${1:-}"
APPLY=0
if [ "${2:-}" = "--apply" ]; then APPLY=1; fi
[ "$PHASE" = "phase0" ] || [ "$PHASE" = "phase1" ] || {
  echo "usage: pitr-enable-archiving.sh phase0|phase1 [--apply]" >&2
  exit 2
}

DSN="${RELAY_PITR_DSN:-${RELAY_DDL_DATABASE_URL:-}}"
WAL_ROOT="${RELAY_PITR_WAL_ROOT:-/var/lib/relay/wal}"
BASE_ROOT="${RELAY_PITR_BASE_ROOT:-/var/lib/relay/base}"
OFFSITE_ROOT="${RELAY_OFFSITE_STAGING:-/var/lib/relay/offsite}"
PG_SERVICE="${RELAY_PG_SERVICE:-postgresql}"
ARCHIVE_CMD="test ! -f $WAL_ROOT/%f && cp %p $WAL_ROOT/%f"
PSQL=(psql "$DSN" -Atc)
[ -n "$DSN" ] || { echo "RELAY_PITR_DSN (owner DDL connection) required" >&2; exit 2; }

run_psql() { "${PSQL[@]}" "$1"; }

# pitr-base-backup.sh connects with PGPASSWORD + RELAY_PGHOST/PORT/USER, not the
# DSN. Derive them so the post-restart backup is turnkey; an explicit env var
# still wins.
derive_pg_env_from_dsn() {
  local rest creds hostpart user pass hostport host port
  rest="${DSN#postgres://}"; rest="${rest#postgresql://}"
  creds="${rest%%@*}"; hostpart="${rest#*@}"
  user="${creds%%:*}"; pass="${creds#*:}"
  hostport="${hostpart%%/*}"
  host="${hostport%%:*}"; port="${hostport#*:}"
  [ "$port" = "$hostport" ] && port=5432
  [ -n "${RELAY_PGUSER:-}" ] || export RELAY_PGUSER="$user"
  [ -n "${RELAY_PGHOST:-}" ] || export RELAY_PGHOST="$host"
  [ -n "${RELAY_PGPORT:-}" ] || export RELAY_PGPORT="$port"
  if [ -z "${PGPASSWORD:-}" ] && [ -n "$pass" ]; then export PGPASSWORD="$pass"; fi
}

phase0() {
  echo "phase 0 — reload-only archiving configuration (no restart)"
  if [ "$APPLY" != "1" ]; then
    echo "dry-run: would set archive_command and archive_timeout, then pg_reload_conf()"
    echo "archive_command=$ARCHIVE_CMD"
    echo "archive_timeout=300"
    echo "pass --apply to write them"
    return 0
  fi
  # The archive destination must exist and be writable by the postgres user.
  if sudo -n true 2>/dev/null; then
    sudo install -d -o postgres -g postgres -m 700 "$WAL_ROOT" "$BASE_ROOT" "$OFFSITE_ROOT"
  else
    echo "warning: passwordless sudo unavailable; create $WAL_ROOT $BASE_ROOT $OFFSITE_ROOT owned by postgres" >&2
  fi
  run_psql "alter system set archive_command = '$ARCHIVE_CMD'" >/dev/null
  run_psql "alter system set archive_timeout = '300'" >/dev/null
  run_psql "select pg_reload_conf()" >/dev/null
  echo "archive_mode=$(run_psql 'show archive_mode') (unchanged until the phase-1 restart)"
  echo "archive_command=$(run_psql 'show archive_command')"
  echo "archive_timeout=$(run_psql 'show archive_timeout')"
  echo "phase 0 applied; schedule the single phase-1 restart"
}

phase1() {
  echo "phase 1 — single controlled restart for archive_mode=on"
  if [ "${RELAY_PITR_RESTART_APPROVED:-0}" != "1" ]; then
    echo "REFUSED: RELAY_PITR_RESTART_APPROVED=1 is required for the restart." >&2
    echo "plan: alter system set archive_mode='on'; pg_switch_wal(); checkpoint; restart $PG_SERVICE; verify; first base backup." >&2
    exit 3
  fi
  if [ "$APPLY" != "1" ]; then
    echo "dry-run: approval present but --apply absent; no change made"
    return 0
  fi
  ARCHIVE_COMMAND="$(run_psql 'show archive_command')"
  if [ -z "$ARCHIVE_COMMAND" ]; then
    echo "REFUSED: archive_command is empty; run phase0 first so WAL has an archive destination" >&2
    exit 3
  fi

  run_psql "alter system set archive_mode = 'on'" >/dev/null
  run_psql "select pg_switch_wal()" >/dev/null
  run_psql "checkpoint" >/dev/null
  echo "restarting $PG_SERVICE (the one authorized restart)"
  sudo systemctl restart "$PG_SERVICE"

  # Wait for the cluster to accept connections again.
  ok=0
  for _ in $(seq 1 60); do
    if run_psql 'select 1' >/dev/null 2>&1; then ok=1; break; fi
    sleep 1
  done
  [ "$ok" = "1" ] || { echo "PostgreSQL did not come back within 60s" >&2; exit 4; }

  MODE="$(run_psql 'show archive_mode')"
  FAILED="$(run_psql 'select failed_count from pg_stat_archiver')"
  LAST_FAILED="$(run_psql 'select coalesce(last_failed_wal, '') from pg_stat_archiver')"
  echo "archive_mode=$MODE archiver_failed_count=$FAILED last_failed_wal=${LAST_FAILED:-<none>}"
  [ "$MODE" = "on" ] || { echo "archive_mode is not on after restart" >&2; exit 4; }
  [ "$FAILED" = "0" ] || { echo "archiver reports failures; inspect pg_stat_archiver" >&2; exit 4; }

  echo "taking the first base backup"
  derive_pg_env_from_dsn
  RELAY_PITR_BASE_ROOT="$BASE_ROOT" RELAY_PITR_WAL_ROOT="$WAL_ROOT" \
    "$(dirname "$0")/pitr-base-backup.sh"
  echo "phase 1 complete — archiving on, first base backup taken"
}

case "$PHASE" in
  phase0) phase0 ;;
  phase1) phase1 ;;
esac
