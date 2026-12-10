# Relay V14.1 — deploy & migration health

Read-only verification of the production deploy path. No restart, no migration,
no retention change.

## Authorized deploy workflow

Production deploys only through the GitHub **Deploy Relay** workflow
(`.github/workflows/deploy.yml`), never on merge:

1. Open the workflow → **Run workflow** on the ref to deploy (or pin `release_sha`).
2. Type `I APPROVE` in `confirm_production_release`. Anything else fails the gate.
3. The workflow checks out the exact SHA, builds, packages the standalone app and
   the ops assets (`supabase/migrations`, `scripts/apply-migrations.mjs`,
   `deploy/`, `scripts/release/`), and uploads both tarballs to
   `/home/deploy/apps/relay-releases/<sha>/`.
4. It stages the owner DDL URL as a base64 `0600` file (never inline in a command).
5. On the VPS it runs `scripts/release/v13-preflight-0044.mjs` (fails closed if
   0044 is skipped and the hand-run correction is absent), then
   `bash deploy/activate.sh <sha>`.
6. `activate.sh` applies migrations with the owner DDL URL (or fails closed when
   only app/service credentials exist), switches `relay-current` atomically,
   restarts pm2, and health-checks `http://127.0.0.1:3000/login`. A failed health
   check rolls back to the previous release.
7. It writes `/home/deploy/apps/deploy-status.json`, which the app serves at
   `/api/deploy-status`.

Rollback is the same deliberate act: dispatch the workflow for the previous SHA
with `I APPROVE`.

## Health endpoints

| Endpoint | Auth | What it proves |
|---|---|---|
| `/api/deploy-status` | none (public) | `state` (`deploying`/`live`/`failed`), `sha`, `startedAt`, `finishedAt`, `error`; `idle` when the status file is absent |
| `/api/admin/health` | signed-in rep with `VIEW_TEAM_ANALYTICS` | DB-aggregated release health: `aiHealth`, `providerHealth`, `actionHealth`, `releaseHealth`, `leadHealth`, `repHealth`, `missingMigrations`, `healthy`, plus `scheduler`, `researchBudget`, `researchBudgetReconciliation` |
| `/api/cron/*` | `Authorization: Bearer $CRON_SECRET` | scheduler/worker liveness; all gated by `requireCronSecret` |
| `scripts/apply-migrations.mjs` (no DDL URL) | read-only | exits 0 only when the migration ledger is up to date; otherwise fails closed with the pending list |

`/api/admin/health` makes **no AI calls and no writes**. `missingMigrations`
detects missing core tables (`42P01`); `healthy` is false when any core table is
missing or when ≥10% of the last 24 h of `ai_traces` failed.

## Verification checklist (read-only)

```bash
# Deploy identity: sha must equal the approved release.
curl -fsS https://<host>/api/deploy-status

# Admin health (session cookie required): missingMigrations must be [],
# scheduler.deadJobs should be 0, researchBudgetReconciliation.ok true.
curl -fsS -b "$SESSION_COOKIE" https://<host>/api/admin/health

# Migration ledger is current (read-only; no DDL URL needed).
RELAY_DDL_DATABASE_URL= node scripts/apply-migrations.mjs
```

- [ ] `/api/deploy-status.sha` equals the approved commit and `state=live`.
- [ ] `/api/admin/health.missingMigrations` is `[]`.
- [ ] `/api/admin/health.healthy` is `true`; `aiHealth.failed` is under 10%.
- [ ] `scheduler.deadJobs` is 0 and `scheduler.staleRunningJobs` is 0.
- [ ] `researchBudgetReconciliation.ok` is `true` (no reserved-but-unused drift).
- [ ] `node scripts/apply-migrations.mjs` reports no pending migrations.
- [ ] The cron timers are active and the last run of each is within its interval.

## Owner actions

1. Deploy only via the workflow with `I APPROVE` for the exact SHA.
2. After each deploy, record the `/api/deploy-status` sha and the
   `/api/admin/health` snapshot.
3. Treat `missingMigrations`, `healthy=false`, or `deadJobs>0` as a release
   blocker and roll back with a pinned-SHA dispatch.
