# Backup & restore certification — owner authorization request

Status: **Not verified.** Relay records no backup telemetry, so the admin
surface says so instead of implying a green light. This document is the single
request an owner approves to make backup a verified capability. No infrastructure
is changed by this request.

## 1. What is true right now

| Question | Answer |
|---|---|
| Does Relay show a healthy backup? | No — it shows **Not verified**. |
| Is backup telemetry recorded? | No. `relay_ai_usage`-style telemetry does not exist for backups. |
| Is there a backup script in this repository? | No (`scripts/` contains none). |
| Existing backup destination | **Unknown** — no destination is configured or recorded in this application. |
| Last verified restore | **None recorded.** |
| Recovery point objective (RPO) | **Not defined.** |

## 2. Required infrastructure access

- Read access to the PostgreSQL host and its backup/PITR configuration.
- Read access to the configured (or proposed) backup destination.
- Approval to run **one isolated restore into a throwaway database**, not the
  production database.
- A named owner who can approve the restore window.

## 3. Proposed isolated restore procedure

1. Confirm the production backup source and retention window.
2. Restore the newest backup into an isolated database (`relay_restore_check`),
   never into production.
3. Record: backup file, size, start time, finish time, checksum verification.
4. Run a bounded integrity query set on the restored copy (row counts for
   `leads`, `messages`, `action_events`, `daily_accountability`; a checksum on
   `action_events` id order).
5. Capture the **recovery point** actually achieved (the backup's `completed_at`).
6. Tear the isolated database down.

## 4. Expected recovery point

- Until a real backup exists: **no recoverable point**.
- After a scheduled backup is configured: the RPO is the backup interval (for
  example, 24 hours). PostgreSQL PITR, if enabled, can reduce that to the WAL
  retention window. Both require the owner's separate approval.

## 5. Required evidence (to be filed back into the admin surface)

- Backup destination and retention policy.
- Backup size and schedule.
- Last successful backup timestamp.
- Last verified restore timestamp, the isolated target, and the integrity results.
- The achieved RPO.

## 6. Operational risks

- A restore test touches a copy, not production — but it consumes I/O and
  storage on the host; schedule it off-peak.
- Enabling WAL archiving or PITR is an infrastructure change with cost and
  storage implications; it is **not** part of this request until separately
  approved.
- Restoring into production, restarting PostgreSQL, or changing external storage
  are **explicitly excluded** and need their own authorization.

## 7. Exact commands requiring approval

None are run by this application. The owner (or an authorized operator) would run,
at a scheduled off-peak window:

```bash
# 1. Restore the newest backup into an isolated database (example only — the
#    exact invocation depends on the chosen destination and tooling).
pg_restore --clean --if-exists --dbname=relay_restore_check /path/to/newest.dump

# 2. Bounded integrity checks on the restored copy.
psql -d relay_restore_check -c "select count(*) from leads;"
psql -d relay_restore_check -c "select count(*) from messages;"
psql -d relay_restore_check -c "select count(*) from action_events;"
psql -d relay_restore_check -c "select count(*) from daily_accountability;"

# 3. Tear the isolated database down.
dropdb relay_restore_check
```

Approving this request authorizes: the isolated restore, the integrity queries,
and filing the evidence. It does **not** authorize enabling WAL archiving,
changing the production backup schedule, restarting PostgreSQL, or modifying
external storage.
