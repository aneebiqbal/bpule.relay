#!/usr/bin/env bash
# V14.1 PITR base backup. Run daily after the 03:17 logical dump.
# Requires: PGPASSWORD (owner), a pg_basebackup whose major matches the server,
# /var/lib/relay/{base,wal}.
#
# The client must be the same major as the server: a PG17 pg_basebackup cannot
# back up a PG16 server. RELAY_PG_BIN overrides the search; otherwise the
# matching Homebrew keg is used, then PATH.
set -euo pipefail

BASE_ROOT="${RELAY_PITR_BASE_ROOT:-/var/lib/relay/base}"
WAL_ROOT="${RELAY_PITR_WAL_ROOT:-/var/lib/relay/wal}"
RETAIN_DAYS="${RELAY_PITR_RETAIN_DAYS:-14}"
HOST="${RELAY_PGHOST:-127.0.0.1}"
PORT="${RELAY_PGPORT:-5432}"
USER="${RELAY_PGUSER:-relay_admin}"

: "${PGPASSWORD:?PGPASSWORD required}"
mkdir -p "$BASE_ROOT" "$WAL_ROOT"

# psql is backward compatible; only the backup client must match the server.
PSQL=(psql -h "$HOST" -p "$PORT" -U "$USER" -d postgres -Atc)
SERVER_MAJOR="$("${PSQL[@]}" 'show server_version' | cut -d. -f1)"
PGBIN="${RELAY_PG_BIN:-}"
if [ -z "$PGBIN" ]; then
  for dir in "/opt/homebrew/opt/postgresql@${SERVER_MAJOR}/bin" "/usr/local/opt/postgresql@${SERVER_MAJOR}/bin"; do
    [ -x "$dir/pg_basebackup" ] && PGBIN="$dir" && break
  done
fi
if [ -z "$PGBIN" ]; then
  PGBIN="$(dirname "$(command -v pg_basebackup || true)")"
fi
[ -n "$PGBIN" ] && [ -x "$PGBIN/pg_basebackup" ] || {
  echo "no pg_basebackup found for server major $SERVER_MAJOR (set RELAY_PG_BIN)" >&2
  exit 2
}
CLIENT_MAJOR="$("$PGBIN/pg_basebackup" --version | awk '{print $3}' | cut -d. -f1)"
[ "$CLIENT_MAJOR" = "$SERVER_MAJOR" ] || {
  echo "pg_basebackup major $CLIENT_MAJOR does not match server major $SERVER_MAJOR" >&2
  exit 2
}

ARCHIVE_MODE="$("${PSQL[@]}" 'show archive_mode')"
if [ "$ARCHIVE_MODE" != "on" ]; then
  # The base backup still runs, but without WAL archiving there is no PITR.
  echo "WARNING: archive_mode=$ARCHIVE_MODE — this backup cannot support point-in-time recovery." >&2
fi

DEST="$BASE_ROOT/$(date +%F)"
if [ -d "$DEST" ] && [ -n "$(ls -A "$DEST" 2>/dev/null)" ]; then
  # Same-day rerun replaces the day's base; the previous day is untouched.
  rm -rf "$DEST"
fi
mkdir -p "$DEST"

"$PGBIN/pg_basebackup" -h "$HOST" -p "$PORT" -U "$USER" \
  -D "$DEST" -Ft -z -X stream -c fast -P
# Record the server major beside the backup so pitr-restore.sh can select the
# matching postgres without extracting the tarball.
printf '%s\n' "$SERVER_MAJOR" > "$DEST/PG_VERSION"

# WAL is archived by the server (archive_command). Keep the local base set bounded.
find "$BASE_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime "+$RETAIN_DAYS" -exec rm -rf {} +

echo "base backup complete: $DEST (server pg$SERVER_MAJOR, archive_mode=$ARCHIVE_MODE)"
