#!/usr/bin/env bash
# Rehearse the Relay V13 pending-migration set against an isolated scratch DB.
#
#   scripts/release/v13-rehearse.sh [--probe-seeds]
#
# Defaults to the local QA fixture as the schema source and a throwaway
# `relay_v13_rehearsal` database. It copies the source SCHEMA ONLY plus the
# migration ledger, then runs the real runner in its normal mode with the
# documented skip list. Nothing in the source database is modified.
#
# `--probe-seeds` additionally applies 0044/0079/0080 one at a time (each in
# its own transaction) and prints the real error, reproducing the per-migration
# verdicts in docs/RELAY_V13_RELEASE_CLOSURE.md.
#
# Safe: refuses a non-local source, refuses scratch == source, and never
# touches production. Idempotent: the scratch database is dropped and recreated.
set -euo pipefail

PGUSER="${PGUSER:-mac}"
PGPORT="${PGPORT:-5433}"
SOURCE_DB="${SOURCE_DB:-relay_local_mac}"
SCRATCH_DB="${SCRATCH_DB:-relay_v13_rehearsal}"
SKIP_MIGRATIONS="${SKIP_MIGRATIONS:-0044,0079,0080}"
PROBE_SEEDS=0
PROBE_FAILURES=0
[ "${1:-}" = "--probe-seeds" ] && PROBE_SEEDS=1

case "$SOURCE_DB" in *aivencloud*|*relay_prod*) echo "refusing a non-local source: $SOURCE_DB" >&2; exit 2 ;; esac
[ "$SCRATCH_DB" != "$SOURCE_DB" ] || { echo "scratch DB must differ from source" >&2; exit 2; }

# pg_dump must match the server major; psql is backward compatible and is fine.
PSQL=(psql -U "$PGUSER" -p "$PGPORT")
SERVER_MAJOR="$("${PSQL[@]}" -d postgres -Atc 'show server_version' | cut -d. -f1)"
PGDUMP="$(command -v pg_dump)"
for dir in "/opt/homebrew/opt/postgresql@${SERVER_MAJOR}/bin" "/usr/local/opt/postgresql@${SERVER_MAJOR}/bin"; do
  [ -x "$dir/pg_dump" ] && PGDUMP="$dir/pg_dump" && break
done
DUMP=("$PGDUMP" -U "$PGUSER" -p "$PGPORT")

echo "source=$SOURCE_DB scratch=$SCRATCH_DB server=${SERVER_MAJOR} pg_dump=$PGDUMP"
"${PSQL[@]}" -d postgres -c "drop database if exists $SCRATCH_DB" >/dev/null
"${PSQL[@]}" -d postgres -c "create database $SCRATCH_DB" >/dev/null

# Schema only, then the ledger rows, so the runner sees the same pending set as
# the source. Data (orgs, profiles, reps) is intentionally absent.
"${DUMP[@]}" -d "$SOURCE_DB" --schema-only --no-owner --no-privileges \
  | "${PSQL[@]}" -d "$SCRATCH_DB" -q
"${DUMP[@]}" -d "$SOURCE_DB" --data-only -t supabase_migrations.schema_migrations \
  | "${PSQL[@]}" -d "$SCRATCH_DB" -q

echo "== release-path rehearsal (RELAY_SKIP_MIGRATIONS=$SKIP_MIGRATIONS) =="
DATABASE_SSL=false \
RELAY_DDL_DATABASE_URL="postgres://${PGUSER}@localhost:${PGPORT}/${SCRATCH_DB}" \
RELAY_SKIP_MIGRATIONS="$SKIP_MIGRATIONS" \
  node scripts/apply-migrations.mjs

echo "ledger rows: $("${PSQL[@]}" -d "$SCRATCH_DB" -Atc 'select count(*) from supabase_migrations.schema_migrations')"

if [ "$PROBE_SEEDS" = 1 ]; then
  echo "== seed probes (each in one transaction; an org is added so 0079/0080 reach their real dependency) =="
  "${PSQL[@]}" -d "$SCRATCH_DB" -q -c \
    "insert into organizations (id, name) values ('11111111-1111-1111-1111-111111111111','rehearsal') on conflict (id) do nothing"
  for file in 0044_seed_revenue_identities.sql 0079_seed_client_contracts.sql 0080_seed_portfolio_projects.sql; do
    if "${PSQL[@]}" -d "$SCRATCH_DB" --single-transaction -v ON_ERROR_STOP=1 -q \
        -f "supabase/migrations/$file" >/tmp/v13_probe.log 2>&1; then
      echo "PASS $file"
    else
      echo "FAIL $file :: $(grep -m1 ERROR /tmp/v13_probe.log || tail -1 /tmp/v13_probe.log)"
      PROBE_FAILURES=$((PROBE_FAILURES + 1))
    fi
  done
  # A failing probe is a verdict, not a note: a release rehearsal that exits 0
  # while a seed migration fails would certify nothing.
  [ "$PROBE_FAILURES" -eq 0 ] || { echo "$PROBE_FAILURES seed migration(s) failed" >&2; exit 1; }
fi
