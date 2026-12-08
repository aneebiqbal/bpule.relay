#!/bin/bash
# Activate one Relay release on the control VPS.
#
# Called by .github/workflows/deploy.yml after the release tarballs are
# uploaded, and usable by hand:
#
#   bash deploy/activate.sh <sha>
#
# It publishes a deploy status file the app serves at /api/deploy-status (the
# progress banner), applies migrations when an owner DDL connection is
# available, switches `relay-current`, restarts pm2, health-checks, then keeps
# only this release on disk.
set -euo pipefail

SHA="${1:?usage: activate.sh <sha>}"
# Overridable so the rollback path can be exercised on a disposable filesystem.
BASE="${RELAY_DEPLOY_BASE:-/home/deploy/apps}"
SRC="$BASE/relay"
RELEASE="$BASE/relay-releases/$SHA"
CURRENT="$BASE/relay-current"
STATUS="$BASE/deploy-status.json"
STARTED="$(date -Is)"

write_status() {
  local state="$1" err="${2:-}"
  printf '{"state":"%s","sha":"%s","startedAt":"%s","finishedAt":"%s","error":%s}\n' \
    "$state" "$SHA" "$STARTED" "$(date -Is)" \
    "$(node -e 'process.stdout.write(JSON.stringify(process.argv[1] || ""))' "$err")" > "$STATUS"
}

fail() {
  write_status failed "$1"
  echo "DEPLOY FAILED: $1"
  exit 1
}

write_status deploying

cd "$RELEASE"
[ -f release.tar.gz ] && tar -xzf release.tar.gz && rm -f release.tar.gz
[ -f ops.tar.gz ] && tar -xzf ops.tar.gz && rm -f ops.tar.gz

ln -sfn "$SRC/.env.production" "$RELEASE/.env.production"

# Schema first: the new build must never serve against an old schema. With no
# owner DDL connection the runner performs a read-only pending check and fails
# closed; RELAY_SKIP_MIGRATIONS=1 is the explicit app-only override.
#
# Precedence: the DDL URL the dispatcher passed (repository secret) wins over
# the ambient VPS file, so a stale RELAY_DDL_DATABASE_URL in .env.production
# cannot silently override it. .env.ddl is the last resort.
DDL_URL="${RELAY_DDL_DATABASE_URL:-}"
set -a
# shellcheck disable=SC1091
. .env.production
set +a
if [ -z "$DDL_URL" ]; then
  DDL_URL="${RELAY_DDL_DATABASE_URL:-}"
fi
if [ -z "$DDL_URL" ] && [ -f "$SRC/.env.ddl" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$SRC/.env.ddl"
  set +a
  DDL_URL="${RELAY_DDL_DATABASE_URL:-}"
fi
if [ -n "$DDL_URL" ]; then
  export RELAY_DDL_DATABASE_URL="$DDL_URL"
fi
# Aiven presents a private CA. The migration runner verifies with
# DATABASE_SSL_CA (a PEM path or body). Some VPS env files name it
# AIVEN_CA_CERT_PATH, which no code reads; translate that name, then fall back
# to the CA installed at the app source directory.
if [ -z "${DATABASE_SSL_CA:-}" ] && [ -n "${AIVEN_CA_CERT_PATH:-}" ]; then
  export DATABASE_SSL_CA="$AIVEN_CA_CERT_PATH"
fi
if [ -z "${DATABASE_SSL_CA:-}" ] && [ -f "$SRC/aiven-ca.pem" ]; then
  export DATABASE_SSL_CA="$SRC/aiven-ca.pem"
  export DATABASE_SSL_VERIFY=true
fi
if [ "${RELAY_SKIP_MIGRATIONS:-0}" = "1" ]; then
  echo "RELAY_SKIP_MIGRATIONS=1: skipping the schema step (app-only deploy)."
elif [ -n "$DDL_URL" ]; then
  node scripts/apply-migrations.mjs || fail "migration step failed"
else
  echo "No owner DDL URL: verifying migration state read-only."
  node scripts/apply-migrations.mjs || fail "pending migrations require an owner DDL connection"
fi

# Scheduled workers (guarded: a missing passwordless sudo must not fail deploy).
if sudo -n true 2>/dev/null; then
  sudo bash deploy/install-job-discovery.sh || echo "job timer install failed"
else
  echo "passwordless sudo unavailable; install deploy/install-job-discovery.sh manually"
fi

# Atomic switch. The release we were serving is remembered so a failed health
# check can put it back — switching `relay-current` and then discovering the new
# build is unhealthy would otherwise leave production on the broken release.
PREVIOUS="$(readlink -f "$CURRENT" 2>/dev/null || true)"
ln -sfn "$RELEASE" "$BASE/relay-next"
mv -Tf "$BASE/relay-next" "$CURRENT"

pm2 delete relay || true
cd "$CURRENT"
HOSTNAME=127.0.0.1 PORT=3000 RELAY_GIT_SHA="$SHA" pm2 start server.js --name relay

ok=0
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3000/login -o /dev/null; then ok=1; break; fi
  sleep 2
done
if [ "$ok" != "1" ]; then
  # Roll back to the release that was live before this attempt.
  if [ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ]; then
    echo "health check failed; rolling back to $PREVIOUS"
    ln -sfn "$PREVIOUS" "$CURRENT"
    pm2 delete relay || true
    cd "$PREVIOUS"
    HOSTNAME=127.0.0.1 PORT=3000 RELAY_GIT_SHA="$(basename "$PREVIOUS")" pm2 start server.js --name relay
    for _ in $(seq 1 30); do
      if curl -fsS http://127.0.0.1:3000/login -o /dev/null; then break; fi
      sleep 2
    done
  fi
  fail "health check failed"
fi
pm2 save

# Keep the last few releases so a rollback target survives, not just this one.
find "$BASE/relay-releases" -mindepth 1 -maxdepth 1 -type d ! -name "$SHA" \
  | xargs -r ls -dt | tail -n +3 | xargs -r rm -rf

write_status live
echo "activated $SHA"
