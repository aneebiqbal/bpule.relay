#!/usr/bin/env bash
# V14.2 — encrypted offsite copy of the PITR base + WAL set.
#
#   RELAY_OFFSITE_DEST=s3://bucket/relay/ \
#   RELAY_OFFSITE_PASSPHRASE=... \
#     scripts/release/pitr-offsite-backup.sh --apply
#
# The only recovery copy must not stay on the VPS. This stages a compressed,
# encrypted archive in a 0700 directory, proves it decrypts, uploads it to the
# owner-chosen destination, and only then removes the plaintext staging file.
# Dry-run is the default; --apply is required to write or upload anything.
#
# Destination forms:
#   s3://bucket/prefix/            -> aws s3 cp
#   user@host:/path/               -> scp
#   /mnt/second-host/relay/        -> cp (a mounted second volume)
set -euo pipefail

BASE_ROOT="${RELAY_PITR_BASE_ROOT:-/var/lib/relay/base}"
WAL_ROOT="${RELAY_PITR_WAL_ROOT:-/var/lib/relay/wal}"
STAGING="${RELAY_OFFSITE_STAGING:-/var/lib/relay/offsite}"
DEST="${RELAY_OFFSITE_DEST:-}"
PASSPHRASE="${RELAY_OFFSITE_PASSPHRASE:-}"
RETAIN_DAYS="${RELAY_OFFSITE_RETAIN:-14}"
APPLY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1; shift ;;
    --retain-days) RETAIN_DAYS="${2:?--retain-days requires a value}"; shift 2 ;;
    --retain-days=*) RETAIN_DAYS="${1#*=}"; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

OPENSSL="$(command -v openssl || true)"
[ -n "$OPENSSL" ] || { echo "openssl is required" >&2; exit 2; }

NEWEST_BASE="$(find "$BASE_ROOT" -mindepth 1 -maxdepth 1 -type d \
  -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' -print 2>/dev/null \
  | sort | tail -1 || true)"
STAMP="$(date +%F)"
ARCHIVE="$STAGING/relay-offsite-$STAMP.tar.gz"
ENC="$ARCHIVE.enc"

if [ "$APPLY" != "1" ]; then
  echo "dry-run: would pack base ${NEWEST_BASE:-<none yet, run pitr-base-backup.sh first>} plus WAL $WAL_ROOT"
  echo "dry-run: would encrypt to $ENC (aes-256-cbc/pbkdf2)"
  echo "destination: ${DEST:-<RELAY_OFFSITE_DEST unset>}"
  echo "passphrase: ${PASSPHRASE:+<set>}${PASSPHRASE:-<RELAY_OFFSITE_PASSPHRASE unset>}"
  echo "pass --apply to stage, encrypt, upload and remove the plaintext archive"
  exit 0
fi

[ -n "$NEWEST_BASE" ] || { echo "no base backup found under $BASE_ROOT; run pitr-base-backup.sh first" >&2; exit 2; }
BASE_NAME="$(basename "$NEWEST_BASE")"

[ -n "$DEST" ] || { echo "RELAY_OFFSITE_DEST is required for --apply" >&2; exit 2; }
[ -n "$PASSPHRASE" ] || { echo "RELAY_OFFSITE_PASSPHRASE is required for --apply" >&2; exit 2; }

install -d -m 700 "$STAGING"
TAR_ARGS=(-czf "$ARCHIVE" -C "$BASE_ROOT" "$BASE_NAME")
if [ -d "$WAL_ROOT" ]; then
  TAR_ARGS+=(-C "$WAL_ROOT" .)
fi
tar "${TAR_ARGS[@]}"

# Encrypt from the environment, never the command line: `env:` keeps the
# passphrase out of the process list and shell history.
openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:RELAY_OFFSITE_PASSPHRASE \
  -in "$ARCHIVE" -out "$ENC"
chmod 600 "$ENC"
# Prove the copy decrypts before it leaves the host; a backup that cannot be
# read offsite is not a backup.
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:RELAY_OFFSITE_PASSPHRASE \
  -in "$ENC" -out /dev/null

case "$DEST" in
  s3://*)
    aws s3 cp "$ENC" "$DEST$(basename "$ENC")"
    ;;
  *:*)
    # scp treats `host:/path` as remote; a bare `host:path` is also remote.
    scp "$ENC" "$DEST"
    ;;
  *)
    install -d -m 700 "$DEST"
    cp "$ENC" "$DEST/"
    ;;
esac

rm -f "$ARCHIVE"
find "$STAGING" -maxdepth 1 -type f -name 'relay-offsite-*.enc' -mtime "+$RETAIN_DAYS" -exec rm -f {} +
echo "offsite copy uploaded: $DEST$(basename "$ENC")"
