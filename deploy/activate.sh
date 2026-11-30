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
BASE=/home/deploy/apps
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
set -a
# shellcheck disable=SC1091
. .env.production
set +a
DDL_URL="${RELAY_DDL_DATABASE_URL:-}"
if [ -z "$DDL_URL" ] && [ -f "$SRC/.env.ddl" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$SRC/.env.ddl"
  set +a
fi
if [ -n "$DDL_URL" ]; then
  export RELAY_DDL_DATABASE_URL="$DDL_URL"
fi
# Aiven presents a private CA. The migration runner verifies with
# DATABASE_SSL_CA (a PEM path or body); .env.production only carries
# AIVEN_CA_CERT_PATH for the runtime, which this script does not read.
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

# Atomic switch.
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
[ "$ok" = "1" ] || fail "health check failed"
pm2 save

# Keep exactly one release: the one we just activated.
find "$BASE/relay-releases" -mindepth 1 -maxdepth 1 -type d ! -name "$SHA" -exec rm -rf {} +

write_status live
echo "activated $SHA"
