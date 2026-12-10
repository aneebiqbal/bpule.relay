# Relay V13.4 — PostgreSQL PITR design

Baseline: PostgreSQL 16.16, VPS-local `127.0.0.1:5432/relay_local`.
Today: `archive_mode=off`, `wal_level=replica`, daily logical dump 03:17
(14-day retention) → RPO up to 24 h. No WAL archive, no offsite copy.

## Design

- `wal_level=replica` (keep; enough for base backup + WAL replay).
- `archive_mode=on`, `archive_command='test ! -f /var/lib/relay/wal/%f && cp %p /var/lib/relay/wal/%f'`,
  `archive_timeout=300` (bounds RPO to ~5 min; verified it creates no empty
  segments while idle).
- Daily `pg_basebackup -Ft -z -X stream -c fast` after the logical dump,
  14-day retention. Scripts: `scripts/release/pitr-base-backup.sh`,
  `scripts/release/pitr-restore.sh`.
- Offsite: compress + encrypt the base + WAL set and push to object storage or a
  second host. The only recovery copy must not stay on the VPS.
- Restore: extract base to a `0700` dir, write `recovery.signal`, set
  `restore_command` + optional `recovery_target_time`, `recovery_target_action='promote'`.

## Local rehearsal (actually run)

Fresh `initdb` PG 17.9 cluster (PG16 mechanics identical); no existing server
restarted. Base backup → insert A1..A3 → record target time → force WAL switch →
insert B4..B6 → restore base + replay archive to target.

```
T1=2026-12-10 13:58:06.499068+00
archived_count=5  failed_count=0
source rows: A1 A2 A3 B4 B5 B6
recovery_target_time=2026-12-10 13:58:06.499068+00
batch_A_rows=3  batch_B_rows=0
recovered rows: A1 A2 A3
recovery stopping before commit of transaction 741, time …06.567035+00
```

**PITR proven: batch A recovered, batch B excluded.** Blocker: the provided local
5433 (PG 18.7, non-superuser) and 5432 (PG 17.9) both need a restart to enable
`archive_mode`; the rehearsal used a scratch cluster instead.

## Storage / cost (0.5 GB DB, 100 MB/day WAL assumed; measure production first)

| Item | Size |
|---|---|
| WAL archive, 14 days, uncompressed | ~1.6 GB |
| WAL archive, 14 days, compressed offsite | ~350 MB |
| Base backup, gzip | ~125 MB |
| Base backups, 14 days | ~1.75 GB |
| **On-VPS total** | **~3.4 GB** |
| **Offsite total** | **~2.1 GB** |

Offsite cost: B2 ~$0.01/mo, S3 ~$0.05/mo, second VPS ~$5/mo. RPO ≤ ~5–10 min;
RTO ≤ ~10–15 min for a 0.5 GB DB.

## Rollout (no disruptive change without authorization)

Phase 0 (no restart): create `/var/lib/relay/{wal,base,offsite}`; set
`archive_command`/`archive_timeout` + reload; add `pg_hba.conf` replication
lines; install the base-backup script + timer; add monitoring.
Phase 1 (one scheduled restart): `ALTER SYSTEM SET archive_mode='on'`,
`pg_switch_wal()`, `CHECKPOINT`, restart, verify `pg_stat_archiver.failed_count=0`,
take the first base backup.

Monitoring: alert on `failed_count>0`, archive lag >15 min, no base backup in
25 h, offsite sync age >25 h, archive/base disk >80%, restore drill >90 days.

## Owner actions

1. Measure production WAL rate and disk headroom (`pg_wal_lsn_diff`, `df -h`).
2. Approve the one restart window for `archive_mode=on`.
3. Choose the offsite target and credentials.
4. Schedule a restore drill and record RTO.
