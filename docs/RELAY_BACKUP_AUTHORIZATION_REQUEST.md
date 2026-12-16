# Backup & restore certification — owner authorization request

Status: **Partially verified.** The restore path has been rehearsed against a
real PostgreSQL 16.16 scratch cluster, and a scheduled logical dump has run on
the VPS. No backup telemetry is recorded by the application and no production
restore drill has been run, so the admin surface still says **Not verified**.
This document is the single request an owner approves to finish certification.
No infrastructure is changed by this request.

## 1. What is true right now (verified)

| Question | Answer | Evidence |
|---|---|---|
| Production PostgreSQL | **16.16**, VPS-local `127.0.0.1:5432/relay_local` | Read-only diagnostic run `48648616026` (2026-12-10) |
| WAL archiving / PITR | **Off.** `archive_mode=off`, `wal_level=replica`, `archive_command` disabled, `archive_timeout=0`; `pg_stat_archiver` 0 archived / 0 failed | Same diagnostic run |
| Scheduled logical backup | **Daily at 03:17, 14-day retention** | `docs/RELAY_V14.2_OPS.md` §3/§7, `docs/RELAY_V141_PITR_RUNBOOK.md` |
| Where that dump lives | Host script `/home/deploy/pgbackups/dump.sh` (not committed to this repo); VPS-local destination `/home/deploy/pgbackups/` | `.github/workflows/relay-diag.yml` reads its password from that path; no copy exists in git history |
| Backup scripts in this repository | **Yes** — `scripts/release/pitr-measure.sh`, `pitr-enable-archiving.sh`, `pitr-base-backup.sh`, `pitr-wal-prune.sh`, `pitr-offsite-backup.sh`, `pitr-restore.sh`, `v141-pitr-rehearse.sh` | `scripts/release/` |
| Restore path verified | **Yes, on a scratch cluster.** `v141-pitr-rehearse.sh` on real PG 16.16: batch A recovered, batch B excluded, node promoted; `pitr-restore.sh` then promoted on the same base | `docs/RELAY_V141_PITR_RUNBOOK.md` §1, `docs/RELAY_V14.2_OPS.md` §2 |
| Production restore drill | **None recorded.** The rehearsal used a throwaway `initdb` cluster; it did not touch production data | Same runbooks |
| Backup telemetry | **None.** `relay_ai_usage`-style telemetry does not exist for backups; no backup/restore tables are written | Schema search; admin System panel |
| Recovery point objective (RPO) today | **Up to 24 h** — one logical dump per day | Runbooks §7 |
| Recovery time objective (RTO) today | **Unmeasured** for a logical restore; PITR estimate 10–15 min for a ~0.5 GB DB | `docs/RELAY_V14.2_OPS.md` §7 |
| Measured WAL generation | **1033 B/s = 85.2 MiB/day**; 14-day projection **1.16 GiB**; data volume 77 GiB total, **49 GiB free (34%)** | Diagnostic run `48648616026` |
| Encrypted offsite copy | **Not configured.** `pitr-offsite-backup.sh` exists and defaults to dry-run | `docs/RELAY_V14.2_OPS.md` §5 |

Two claims in the previous version of this document were wrong and are
corrected here: PITR scripts **do** exist in the repository, and the backup
destination is **known** (VPS-local `/home/deploy/pgbackups/`), although the
daily dump script itself is host-local and was never committed.

## 2. Required infrastructure access

- Read access to `/home/deploy/pgbackups/` (dump script, destination, timestamps)
  — already used read-only by the Relay DB Diagnostic workflow.
- Approval to run **one isolated restore drill** into a throwaway database
  (`relay_restore_check`), never into production.
- Approval to choose the offsite destination and passphrase.
- A named owner who can approve the one restart window for `archive_mode=on`.

## 3. Proposed isolated restore procedure

The PITR scripts already in `scripts/release/` are the procedure. For the daily
logical dump, the equivalent isolated check is:

1. Confirm the newest dump under `/home/deploy/pgbackups/` and its timestamp.
2. Restore it into an isolated database, never production:
   `pg_restore --clean --if-exists --dbname=relay_restore_check <newest.dump>`
3. Record: dump file, size, start time, finish time, checksum verification.
4. Run a bounded integrity query set on the restored copy (row counts for
   `leads`, `messages`, `action_events`, `daily_accountability`; a checksum on
   `action_events` id order).
5. Capture the **recovery point** actually achieved (the dump's `completed_at`).
6. Tear the isolated database down: `dropdb relay_restore_check`.

For point-in-time recovery, the rehearsed path is:

```bash
RELAY_PITR_BASE=/var/lib/relay/base/<date> \
RELAY_PITR_RESTORE=/var/lib/relay/restore \
RELAY_PITR_WAL_ROOT=/var/lib/relay/wal \
RELAY_PITR_TARGET='<verified target time>' \
RELAY_PITR_PORT=5433 \
  scripts/release/pitr-restore.sh
```

It refuses a non-empty restore directory unless `RELAY_PITR_FORCE=1`, selects
the matching PostgreSQL major, and polls `pg_is_in_recovery()` until the node
promotes. It writes only inside `RELAY_PITR_RESTORE`.

## 4. Expected recovery point

- **Today:** the last successful 03:17 dump → RPO up to 24 h.
- **After phase 0 + phase 1** (`archive_timeout=300`, daily base backup): RPO
  ≤ ~5 minutes plus archive lag. Both require the owner's separate approval.

## 5. Required evidence (to be filed back into the admin surface)

- Dump destination, schedule and retention (`/home/deploy/pgbackups/`, 03:17,
  14 days) and the newest dump's `completed_at`.
- Last successful logical dump timestamp and size.
- Last verified restore: isolated target, integrity results, achieved recovery
  point, and RTO.
- Archiver health after enabling (`pg_stat_archiver.failed_count = 0`).
- 14-day on-VPS and offsite storage totals, once measured.

## 6. Operational risks

- A restore drill touches a copy, not production — but it consumes I/O and
  storage on the host; schedule it off-peak.
- Enabling WAL archiving needs **one** restart (`archive_mode` is
  `PGC_POSTMASTER`). Phase 1 refuses to restart while `archive_command` is
  empty, so a restart cannot silently archive nothing and climb `failed_count`.
- The offsite passphrase is unrecoverable if lost; there is no key escrow.
- The diagnostic workflow reads the dump password from
  `/home/deploy/pgbackups/dump.sh`; if that path changes it fails closed rather
  than falling back to an inline secret.
- Retention is age-based (`find -mtime`); the oldest-base floor in
  `pitr-wal-prune.sh` prevents pruning WAL still needed by a retained base.
- A PITR restore rolls the durable AI budget ledger back with the cluster;
  restore to the latest archived WAL unless an incident demands an earlier
  target, and never restore over the live cluster.

## 7. Exact commands requiring approval

None are run by this application. The owner (or an authorized operator) would
run, at a scheduled off-peak window:

```bash
# 0. Read-only sizing (already run once; re-run before enabling).
RELAY_PITR_DSN=<owner-ddl-dsn> scripts/release/pitr-measure.sh --seconds 60

# 1. Phase 0 — reload only, NO restart.
RELAY_PITR_DSN=<owner-ddl-dsn> scripts/release/pitr-enable-archiving.sh phase0 --apply

# 2. Phase 1 — the ONE restart, hard-gated on the approval variable.
RELAY_PITR_RESTART_APPROVED=1 RELAY_PITR_DSN=<owner-ddl-dsn> \
  scripts/release/pitr-enable-archiving.sh phase1 --apply

# 3. Daily base backup after the 03:17 logical dump (needs PGPASSWORD).
PGPASSWORD=... scripts/release/pitr-base-backup.sh

# 4. Bound the local WAL archive (never below the oldest retained base).
scripts/release/pitr-wal-prune.sh --apply

# 5. Encrypted offsite copy (owner-chosen destination + passphrase).
RELAY_OFFSITE_DEST='s3://bucket/relay/' RELAY_OFFSITE_PASSPHRASE=... \
  scripts/release/pitr-offsite-backup.sh --apply

# 6. First production restore drill (reversible; writes only inside
#    RELAY_PITR_RESTORE).
RELAY_PITR_BASE=/var/lib/relay/base/<date> \
RELAY_PITR_RESTORE=/var/lib/relay/restore \
RELAY_PITR_WAL_ROOT=/var/lib/relay/wal \
  scripts/release/pitr-restore.sh
```

Approving this request authorizes: the isolated restore drill, the integrity
queries, filing the evidence, phase 0 (reload only), and phase 1 (the single
restart) once `archive_command` is set. It does **not** authorize changing the
production backup schedule, restoring into production, restarting PostgreSQL
outside the gated phase-1 window, or modifying external storage beyond the
chosen offsite destination.
