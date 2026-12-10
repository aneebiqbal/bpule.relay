# Relay V14.2 — operations certification

Branch `feat/v142-ops` (baseline `37540a87`). No production change, no
PostgreSQL restart, no retention change, no paid infrastructure change. Every
new script defaults to a dry-run and is idempotent/reversible. Production access
was **not** available in this environment, so every measurement below says
whether it was really taken or is a prepared command for the owner.

## 1. Canonical deployment workflow — verified (static)

`.github/workflows/deploy.yml` remains the only production path:

- trigger: `workflow_dispatch` only (no push/merge auto-deploy);
- gate: `confirm_production_release == "I APPROVE"`;
- identity: `RELEASE_SHA=$(git rev-parse HEAD)` from the checked-out commit;
- packages `supabase/migrations`, `scripts/apply-migrations.mjs`, `deploy/` and
  `scripts/release/` into the ops tarball;
- stages the owner DDL URL as a base64 `0600` file (never inline);
- on the VPS: `scripts/release/v13-preflight-0044.mjs`, then
  `deploy/activate.sh <sha>` (schema first, atomic `relay-current` switch, pm2
  restart, health check, automatic rollback on failure).

`ci.yml` keeps the release gate that parses both workflows as YAML and fails if
`deploy.yml` reintroduces a Vercel reference. `tests/release-approval-gate.test.ts`
and `tests/deploy-rollback.test.ts` already pin this behaviour;
`tests/v142-ops-certification.test.ts` re-asserts the contracts on this branch.

## 2. PostgreSQL 16 recovery — rehearsed (real)

`scripts/release/v141-pitr-rehearse.sh` was run on this machine against real
PostgreSQL **16.16** (Homebrew) on 2026-12-10:

```
PG16 binaries: /opt/homebrew/opt/postgresql@16/bin (postgres (PostgreSQL) 16.16)
source started on 127.0.0.1:54391 (archive_mode=on from initdb, no restart)
target time: 2026-12-10 20:54:25.267478+00
source rows: A=3 B=3; recovered: A1 A2 A3
measurement (KB): base=4364 wal_archive=65540 source_data=80360 archived_segments=4
PASS — batch A recovered, batch B excluded, recovery promoted on 127.0.0.1:54392
```

Batch A recovered, batch B excluded, recovered node promoted
(`pg_is_in_recovery=f`). This is the restoration proof; the production restore
drill against a real base backup remains an owner action.

The scratch WAL figure (64 MB / 4 segments) is **two forced `pg_switch_wal()`
calls plus the base backup's `-X stream` segment**, not a production rate. Do not
extrapolate from it.

## 3. Production WAL and disk — measured 2026-12-10

Authorized read-only diagnostic run `48648616026` against production
(`relay_local`, PostgreSQL 16.16):

| Metric | Value |
|---|---|
| WAL generation | **1033 B/s = 85.2 MiB/day = 0.083 GiB/day** |
| 14-day WAL projection | **1.16 GiB** |
| Data volume | 77 GiB total, 25 GiB used, **49 GiB free (34%)** |
| DB size | 250 MB |
| WAL since init | 32 GB |
| `archive_mode` / `wal_level` | `off` / `replica` |
| `archive_command` / `archive_timeout` | `(disabled)` / `0` |
| `max_wal_size` / `checkpoint_timeout` | 1 GB / 5 min |
| `pg_stat_archiver` | 0 archived, 0 failed |
| Durable budget ledger | 28 settled / 28 failed; expired holds 0 |
| Service/app budget grants | all `t` (`reserve/settle/release/status/recover`, `app_reserve`) |

Sizing conclusion: at 0.083 GiB/day, a 14-day WAL window needs ~1.2 GiB of archive
space — trivial against 49 GiB free. Disk is not a constraint for PITR; the only
blocker is the one restart to enable `archive_mode`.

Prepared, read-only path (added):

- `scripts/release/diag.sql` — SELECT/SHOW only: identity, `archive_mode`,
  `wal_level`, `archive_command`, `archive_timeout`, DB size, WAL bytes since
  init, `pg_stat_archiver`, replication slots, durable-budget health and the
  service-role privilege check. `pitr-measure.sh` refuses to run it if a write
  statement ever appears.
- `scripts/release/pitr-measure.sh` — samples `pg_current_wal_lsn()` twice over
  a configurable window and prints `wal_bytes_per_second`, `wal_gib_per_day` and
  a 14-day projection, plus `df -h` on the data/WAL/base volumes.
- `.github/workflows/relay-diag.yml` — the authorized manual-dispatch workflow
  that runs both on the VPS. No writes, no restart, `permissions: contents: read`.

Owner run:

```bash
# GitHub → Actions → Relay DB Diagnostic → Run workflow (default 60 s window)
# or, on the VPS:
RELAY_PITR_DSN='postgres://relay_admin@127.0.0.1:5432/relay_local' \
  scripts/release/pitr-measure.sh --seconds 60
```

Record the output in this section: WAL GiB/day, DB size, free GiB on the data
and archive volumes.

## 4. Bounded WAL retention — prepared

`scripts/release/pitr-wal-prune.sh` (dry-run by default, `--apply` to delete)
bounds the local archive that the V14.1 base-backup script leaves unbounded.

- Keeps `RELAY_PITR_RETAIN_DAYS` (default 14), raised to the age of the oldest
  retained base backup, so it can never delete a segment still needed to recover
  a base we keep.
- Matches only real 24-hex WAL segment names.
- Run daily, **after** the offsite sync and before the next base backup.

```bash
scripts/release/pitr-wal-prune.sh                 # dry-run
scripts/release/pitr-wal-prune.sh --apply         # delete
```

## 5. Encrypted offsite backup — prepared (needs owner authorization)

`scripts/release/pitr-offsite-backup.sh` (dry-run by default, `--apply` to run)
packs the newest base backup plus the WAL set, encrypts with
`aes-256-cbc`/`pbkdf2` from `RELAY_OFFSITE_PASSPHRASE` (passed via `env:`, never
the command line), proves the copy decrypts, uploads to `RELAY_OFFSITE_DEST`
(`s3://…`, `user@host:/path`, or a mounted second volume), then removes the
plaintext staging archive.

```bash
RELAY_OFFSITE_DEST='s3://bucket/relay/' \
RELAY_OFFSITE_PASSPHRASE='…' \
  scripts/release/pitr-offsite-backup.sh            # dry-run
RELAY_OFFSITE_DEST='s3://bucket/relay/' \
RELAY_OFFSITE_PASSPHRASE='…' \
  scripts/release/pitr-offsite-backup.sh --apply
```

Owner must choose the destination and credentials. The only recovery copy must
not stay on the VPS.

## 6. The one controlled restart — prepared, NOT executed

`scripts/release/pitr-enable-archiving.sh`:

- `phase0 --apply` — no restart: creates `/var/lib/relay/{wal,base,offsite}`
  owned by postgres, `ALTER SYSTEM SET archive_command` + `archive_timeout=300`,
  `pg_reload_conf()`.
- `phase1 --apply` — hard-gated on `RELAY_PITR_RESTART_APPROVED=1`; refuses when
  `archive_command` is still empty; `ALTER SYSTEM SET archive_mode='on'`,
  `pg_switch_wal()`, `CHECKPOINT`, **one** `systemctl restart`, wait for
  readiness, verify `archive_mode=on` and `pg_stat_archiver.failed_count=0`, then
  take the first base backup.

Without the approval variable it prints the plan and exits 3 without touching
the server. No restart was performed in this work.

## 7. RPO / RTO

| State | RPO | RTO |
|---|---|---|
| Today (`archive_mode=off`, 03:17 logical dump, 14-day retention) | up to 24 h | unmeasured (logical restore) |
| After phase 0 + phase 1 (`archive_timeout=300`) | ≤ ~5 min + archive lag | 10–15 min for a ~0.5 GB DB (estimate; measure in the first drill) |

RPO is bounded by `archive_timeout=300`; it does not manufacture segments while
idle. RTO is dominated by base extract + WAL replay; the first restore drill must
record the real value and the runbook's 90-day drill cadence applies.

## 8. Service-role permissions — confirmed on the local clone

Read-only probe of `relay_local_mac` (PostgreSQL 18.7, 35 MB, migration ledger
254 rows including `20261218010000`):

```
reserve=t settle=t release=t status=t recover=t app_reserve=t
```

All six `has_function_privilege` checks returned true: `relay_service` can
reserve/settle/release/read/recover, and `relay_app` can reserve. Production
must be confirmed with `scripts/release/diag.sql` (same query) during the first
diagnostic run; the deploy workflow stages the owner DDL URL for migrations.

## 9. Durable AI budgets — preserved

- The budget ledger (`relay_ai_budget_*`, migration `20261218010000`) lives in
  the cluster, so a physical `pg_basebackup` and a PITR restore carry it; no
  script excludes those tables.
- `tests/v142-ops-certification.test.ts` re-proves fail-closed: a UUID org with
  no durable client reserves `null` in production, and an unreachable/refusing
  ledger reserves `null`. A budget refusal creates no spend.
- Risk to record: a PITR restore to a time before a reservation settled will
  roll the ledger back with the rest of the cluster. Restore to the latest
  archived WAL unless a specific incident requires an earlier target, and never
  restore over the live cluster (the restore script writes only inside
  `RELAY_PITR_RESTORE`).

## 10. Eval cron — stays disabled

`RELAY_EVAL_ORGANIZATION_ID` is unset in the environment. `GET
/api/eval/cron-run` therefore returns `200 {skipped:true}` before constructing a
service client or running the harness; an unknown configured org returns 503.
No org, no run, no spend. Set it only to the org that owns the golden set.

## 11. Obsolete Vercel integrations

The repository has **no** Vercel hosting dependency (no `.vercel`, no
`vercel.json`, no `public/vercel.svg`; `deploy.yml` and the new diagnostic
workflow have no Vercel reference; `ci.yml` fails if one returns). The obsolete
artifacts are the two **external GitHub App** status contexts posted on every
PR:

- `Vercel – bpule-relay`
- `Vercel – scout-inbox`

Both link a "Account is blocked" page and are not code signals. Only the owner
can remove/suspend them (GitHub → Settings → Applications → Vercel), or unblock
the account. This is the "Vercel detach when authorized" backlog item.

## 12. Files changed

- `scripts/release/diag.sql` (new) — read-only ops/budget/permission diagnostic.
- `scripts/release/pitr-measure.sh` (new) — WAL rate + disk measurement.
- `scripts/release/pitr-wal-prune.sh` (new) — bounded WAL retention (dry-run).
- `scripts/release/pitr-offsite-backup.sh` (new) — encrypted offsite copy (dry-run).
- `scripts/release/pitr-enable-archiving.sh` (new) — the one approval-gated restart.
- `.github/workflows/relay-diag.yml` (new) — authorized read-only diagnostic.
- `tests/v142-ops-certification.test.ts` (new) — contract + fail-closed proofs.
- `docs/RELAY_V14.2_OPS.md` (new) — this report.

Existing `pitr-base-backup.sh` / `pitr-restore.sh` / `v141-pitr-rehearse.sh` are
unchanged; their contracts are pinned by the new tests.

## 13. Owner actions

1. Run the **Relay DB Diagnostic** workflow (or `pitr-measure.sh` on the VPS) and
   paste the WAL GiB/day, DB size and free disk into §3.
2. Approve the one restart window; then run `pitr-enable-archiving.sh phase0
   --apply` and `RELAY_PITR_RESTART_APPROVED=1 … phase1 --apply`.
3. Choose the offsite destination + passphrase; run
   `pitr-offsite-backup.sh --apply`; schedule the daily base backup, WAL prune
   and offsite sync with the monitoring alerts from the V14.1 runbook.
4. Schedule the first production restore drill; record the real RTO in §7.
5. Confirm production `relay_service` with `diag.sql` (§8).
6. Set `RELAY_EVAL_ORGANIZATION_ID` only if the off-peak eval run should run.
7. Remove/suspend the two obsolete Vercel GitHub App integrations (§11).

## 14. Risks

- **No production measurement yet.** Disk/WAL sizing is not evidence-backed until
  §3 is run. Do not enable archiving blind.
- **Archive command must exist before the restart.** `phase1` refuses otherwise;
  a restart with `archive_mode=on` and an empty `archive_command` writes no
  archive and leaves `failed_count` climbing.
- **Offsite passphrase loss is total.** There is no key escrow; store it in the
  password manager, not in the repo.
- **PITR rolls back the budget ledger** with everything else (§9).
- **The diagnostic workflow reads the backup password from
  `/home/deploy/pgbackups/dump.sh`.** If that path changes, the workflow fails
  closed rather than falling back to an inline secret.
- **Retention is age-based (`find -mtime`).** Restoring files with altered mtimes
  could prune early; the oldest-base floor is the safety net.
