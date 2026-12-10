# Relay V14.1 — PostgreSQL 16 PITR runbook

Baseline: production PostgreSQL **16.16**, `archive_mode=off`, `wal_level=replica`,
daily logical dump 03:17 with 14-day retention → RPO up to 24 h.

This runbook was exercised on a **real PostgreSQL 16.16 scratch cluster**. It does
not require a restart to test: the scratch cluster is `initdb`'d with
`archive_mode=on` from the start, so the restart question is never exercised.
Production still needs its own one-time restart window (Phase 1 below).

## 1. Rehearsal (no restart, no existing cluster touched)

```bash
# One-time: install the PG16 keg (macOS). Production already has PG16.
brew install postgresql@16

# Run the rehearsal. It creates a throwaway cluster under
# $TMPDIR/relay-pitr-rehearse, takes a base backup, inserts batch A, records a
# target time, inserts batch B, then restores the base and replays WAL to the
# target. Expected result: batch A recovered, batch B excluded.
scripts/release/v141-pitr-rehearse.sh
```

Observed on PostgreSQL 16.16 (2026-12-10):

```
PG16 binaries: /opt/homebrew/opt/postgresql@16/bin (postgres (PostgreSQL) 16.16)
source started on 127.0.0.1:54391 (archive_mode=on from initdb, no restart)
target time: 2026-12-10 20:02:38.000392+00
source rows: A=3 B=3; recovered: A1 A2 A3
measurement (KB): base=4364 wal_archive=65540 source_data=80360 archived_segments=4
PASS — batch A recovered, batch B excluded, recovery promoted on 127.0.0.1:54392
```

The adapted production restore script was then run against the same base:

```bash
RELAY_PITR_BASE="$TMPDIR/relay-pitr-rehearsal/base" \
RELAY_PITR_RESTORE="$TMPDIR/relay-pitr-rehearsal/restore2" \
RELAY_PITR_WAL_ROOT="$TMPDIR/relay-pitr-rehearsal/wal" \
RELAY_PITR_TARGET='2026-12-10 20:02:38.000392+00' \
RELAY_PITR_PORT=54393 RELAY_PGUSER=relay \
  scripts/release/pitr-restore.sh
# recovered node promoted on port 54393 (... pg_is_in_recovery=f)
```

`--keep` leaves the scratch directory for inspection; the default run removes it.
A non-empty scratch dir is refused unless `RELAY_PITR_REHEARSAL_FORCE=1`.

### What the measurement means

- `base=4.3M` for an empty 0.5 GB-class schema; the base backup is compressed
  tar (`-Ft -z`).
- `wal_archive=64M`, `archived_segments=4` for **two** forced `pg_switch_wal()`
  calls plus the base backup's `-X stream` segment. A forced switch writes a full
  16 MB segment even for a tiny transaction. Production WAL volume must be
  measured, not extrapolated from this toy run.
- `archive_timeout=300` bounds RPO to ~5 minutes once enabled. It does not
  manufacture segments while the cluster is idle; it forces a switch after 5
  minutes of segment inactivity.

## 2. Measure production before enabling (read-only)

```bash
# Database size and free disk on the VPS.
psql "$RELAY_DDL_DATABASE_URL" -Atc "select pg_size_pretty(pg_database_size(current_database()))"
df -h /var/lib/relay /var/lib/postgresql

# WAL generated over 60 seconds (run twice, subtract).
psql "$RELAY_DDL_DATABASE_URL" -Atc "select pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')"
sleep 60
psql "$RELAY_DDL_DATABASE_URL" -Atc "select pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')"

# Archiver health after Phase 1: failed_count must stay 0.
psql "$RELAY_DDL_DATABASE_URL" -c "select archived_count, failed_count, last_failed_wal, last_failed_time from pg_stat_archiver"
```

Sizing rule of thumb (measure, then confirm): WAL archive for 14 days ≈
`wal_bytes_per_day × 14`; base backups ≈ `daily_compressed_base × 14`. Keep the
on-VPS total under 80% of the volume; alert at 80%.

## 3. Production rollout (requires one authorized restart)

Phase 0 — no restart:

1. Create `/var/lib/relay/{wal,base,offsite}` owned by the postgres user.
2. Set `archive_command='test ! -f /var/lib/relay/wal/%f && cp %p /var/lib/relay/wal/%f'`
   and `archive_timeout=300`; `pg_reload_conf()` (no restart for these two).
3. Add `pg_hba.conf` replication lines for the backup role; reload.
4. Install `scripts/release/pitr-base-backup.sh` and a daily timer after 03:17.
5. Add monitoring: `failed_count>0`, archive lag >15 min, no base backup in 25 h,
   offsite sync age >25 h, archive/base disk >80%, restore drill >90 days.

Phase 1 — one scheduled restart (owner approval):

1. `ALTER SYSTEM SET archive_mode='on'` (restart-only parameter).
2. `pg_switch_wal()`, `CHECKPOINT`, restart.
3. Verify `show archive_mode` = `on` and `pg_stat_archiver.failed_count=0`.
4. Take the first base backup with `pitr-base-backup.sh`.

Offsite: compress + encrypt the base and WAL set and push to object storage or a
second host. The only recovery copy must not stay on the VPS.

## 4. Restore drill

```bash
RELAY_PITR_BASE=/var/lib/relay/base/2026-12-10 \
RELAY_PITR_RESTORE=/var/lib/relay/restore \
RELAY_PITR_WAL_ROOT=/var/lib/relay/wal \
RELAY_PITR_TARGET='2026-12-10 13:58:06.499068+00' \
RELAY_PITR_PORT=5433 \
  scripts/release/pitr-restore.sh
```

Omit `RELAY_PITR_TARGET` to replay to the latest archived WAL. The script selects
the `pg_ctl`/`postgres` major from the backup (`PG_VERSION` beside the tar, or
`./PG_VERSION` inside `base.tar.gz`), refuses a major mismatch, refuses a
non-empty restore dir unless `RELAY_PITR_FORCE=1`, and polls `pg_is_in_recovery()`
until the node promotes.

## 5. Verification checklist

- [ ] Rehearsal exits 0 and reports `recovered: A1 A2 A3`.
- [ ] `pitr-restore.sh` reports `pg_is_in_recovery=f`.
- [ ] Restored row counts/lists match the target-time snapshot, not the later state.
- [ ] `pg_stat_archiver.failed_count = 0` after the first archived segment.
- [ ] Base backup completes after the 03:17 logical dump, daily, for 7 days.
- [ ] Offsite copy is encrypted and restorable on a different host.
- [ ] Restore drill completed and RTO recorded within 90 days of the last drill.

## 6. Owner actions

1. Approve the one restart window for `archive_mode=on`.
2. Choose the offsite target and credentials.
3. Measure production WAL rate and disk headroom (section 2) and record the
   14-day on-VPS and offsite totals.
4. Schedule the first restore drill and record RTO.
