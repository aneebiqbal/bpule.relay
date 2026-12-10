#!/usr/bin/env bash
# V14.2 — bounded local WAL archive retention.
#
#   scripts/release/pitr-wal-prune.sh [--apply] [--retain-days N]
#
# The V14.1 base-backup script prunes base directories but leaves archived WAL
# unbounded. With archive_mode=on and 16 MB segments, an idle cluster still
# writes a segment every archive_timeout (300 s), so the archive grows without
# limit. This script bounds it.
#
# Safety: the retain window is raised to the age of the oldest retained base
# backup, so it can never delete a segment still required to recover any base
# we keep. Dry-run is the default; only --apply deletes.
set -euo pipefail

WAL_ROOT="${RELAY_PITR_WAL_ROOT:-/var/lib/relay/wal}"
BASE_ROOT="${RELAY_PITR_BASE_ROOT:-/var/lib/relay/base}"
RETAIN_DAYS="${RELAY_PITR_RETAIN_DAYS:-14}"
APPLY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1; shift ;;
    --retain-days) RETAIN_DAYS="${2:?--retain-days requires a value}"; shift 2 ;;
    --retain-days=*) RETAIN_DAYS="${1#*=}"; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
case "$RETAIN_DAYS" in ''|*[!0-9]*) echo "--retain-days must be a positive integer" >&2; exit 2 ;; esac
[ "$RETAIN_DAYS" -ge 1 ] || { echo "--retain-days must be >= 1" >&2; exit 2; }
[ -d "$WAL_ROOT" ] || { echo "WAL archive not found: $WAL_ROOT (nothing to prune)"; exit 0; }

# The oldest retained base sets the floor: WAL older than that base is not
# needed to recover it, but WAL newer than it is. Keep max(requested, floor).
OLDEST_BASE_DAYS=0
OLDEST_BASE_DATE="$(find "$BASE_ROOT" -mindepth 1 -maxdepth 1 -type d \
  -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' -print 2>/dev/null \
  | sort | head -1 || true)"
if [ -n "$OLDEST_BASE_DATE" ]; then
  OLDEST_BASE_DATE="$(basename "$OLDEST_BASE_DATE")"
  # GNU date on the VPS, BSD date on macOS.
  if OLDEST_EPOCH="$(date -u -d "$OLDEST_BASE_DATE" +%s 2>/dev/null)"; then
    :
  else
    OLDEST_EPOCH="$(date -j -u -f '%Y-%m-%d' "$OLDEST_BASE_DATE" +%s)"
  fi
  OLDEST_BASE_DAYS=$(( ( $(date +%s) - OLDEST_EPOCH ) / 86400 ))
fi
EFFECTIVE_DAYS="$RETAIN_DAYS"
if [ "$OLDEST_BASE_DAYS" -gt "$EFFECTIVE_DAYS" ]; then
  EFFECTIVE_DAYS="$OLDEST_BASE_DAYS"
  echo "note: oldest retained base is $OLDEST_BASE_DAYS days old; keeping at least that much WAL"
fi

SELECT=(find "$WAL_ROOT" -type f -name '????????????????????????' -mtime "+$EFFECTIVE_DAYS")
COUNT="$("${SELECT[@]}" -print 2>/dev/null | wc -l | tr -d ' ')"
BYTES_KB="$("${SELECT[@]}" -print0 2>/dev/null | xargs -0 -r du -k 2>/dev/null | awk '{ s += $1 } END { print s + 0 }')"

echo "wal_root=$WAL_ROOT retain_days=$RETAIN_DAYS effective_days=$EFFECTIVE_DAYS oldest_base=$OLDEST_BASE_DATE"
echo "segments_beyond_retention=$COUNT bytes_kb=$BYTES_KB"
if [ "$COUNT" = "0" ]; then
  echo "nothing to prune"
  exit 0
fi
if [ "$APPLY" != "1" ]; then
  echo "dry-run: no files removed (pass --apply to delete)"
  exit 0
fi
"${SELECT[@]}" -exec rm -f {} +
echo "pruned $COUNT WAL segments"
