# Relay V15 — backlog & acceptance map

Integration branch `feat/relay-v15`. Simplicity is the acceptance criterion.
Status: **integrated, verified, merged to `main`, deployed and verified in
production.** The live tip is authoritative: `/api/version.sha` =
`93594b759b0b544ccafb514567ba56116d5af0e2` (`/api/deploy-status` `state: live`,
verified 2026-12-12). Historical deploy evidence:
`docs/archive/RELAY_V15_V16_DEPLOY_EVIDENCE.md`.

## Closed workstreams

| # | Workstream | Agent | Branch | Status |
|---|---|---|---|---|
| 1 | IA audit + nav consolidation | 1 | `feat/v15-ia` | merged + deployed |
| 2 | Unified Team command center | 2 | `feat/v15-team` | merged + deployed |
| 3 | Simple profile management | 3 | `feat/v15-profiles` | merged + deployed |
| 4 | Channels & daily targets | 4 | `feat/v15-channels` | merged + deployed |
| 5 | Unified task assignment | 5 | `feat/v15-tasks` | merged + deployed |
| 6 | Rep daily workspace | 6 | `feat/v15-rep` | merged + deployed |
| 7 | Owner 30-second brief + follow-up | 7 | `feat/v15-owner` | merged + deployed |
| 8 | Design audit + browser acceptance | 8 | `feat/v15-design` | merged + deployed |

## Mission requirement → where it lands

| Requirement | Landing surface |
|---|---|
| Add rep / invite / role / activate | `/team` People tab → `api/team/people` |
| Create profile (one compact form) | `/team` Profiles tab → `api/team/profile-onboarding` |
| Assign profile / backup | `/team` Profiles inline selects |
| Add LinkedIn / Upwork / Email / WhatsApp / Other | `/team` Profiles → Add channel |
| Daily targets, custom activity types | `/team` Profiles → `channel-target-editor.tsx` → `api/admin/work-setup` |
| Assign / edit / reassign / bulk tasks | `/team` Work tab + `/tasks` |
| Recurrence, templates, duplicate | `api/tasks/*` (idempotent `<template>:<date>:<rep>`) |
| Rep sees work, one next action, log completion | `/dashboard` → `rep-today-surface.tsx` |
| Owner 30-second brief + follow-up | `/dashboard` → `v4-manager-home.tsx` |
| Primary/backup coverage, gaps | `/team` overview strip + `manager-overview.ts` |
| Recovered opportunities as assignable work | `/team` overview; dossiers preserved, honestly labelled |

## Acceptance — met

- 27-step Team management journey (`scripts/qa/v15-acceptance.mjs`): **27/27
  steps, 4/4 security checks**, desktop + mobile, no overflow.
- 22-step journey (`scripts/qa/v15-journey.mjs`): **22/22 steps**, desktop +
  mobile.
- Production smoke (`scripts/qa/v15-production-smoke.mjs`): **22/22 checks**,
  desktop 1440 + mobile 375.
- V16 integrated re-run (`scripts/qa/v16-journey.mjs`): **34/34 steps, 5/5
  security checks** — `qa-artifacts/v16/journey-2026-12-11T20-11-33-620Z/`.
- Defect fixes and their regressions: `docs/v15/bugfix-addendum.md`.

## Completed since the previous update (V16 closure)

1. **One task editor** — Team → Work uses the canonical `AssignTaskDialog`
   instead of its stripped `TaskComposer` clone; `/tasks` remains the personal
   surface over the same `assigned_tasks`.
2. **One profile-create writer** — the compact Team form and the advanced wizard
   both write through `/api/team/profile-onboarding`; the parallel
   `/api/team/profiles` writer is deleted.
3. **One invite writer** — `src/lib/auth/invite-person.ts`; Team → People and
   Admin → People authorize locally then call it.
4. **One channel-target editor** — the canonical `ChannelTargetEditor`
   (work-setup writer); a fresh channel seeds default lanes from its presets.
5. **One channel-management surface** — routine channel/target/schedule
   management lives in `/team`; `/admin/channels` is no longer on the routine
   path.
6. **Relative-time hydration warning fixed** — the React #418 mismatch on the rep
   dashboard is gone; production smoke reports zero page errors.
7. **Persisted scheduling** — `schedule_overrides` + `overrides` on
   `POST/GET /api/admin/work-setup`; pauses/exceptions survive reload.
8. **Inactive employees** — `listActiveAssignableReps` / `isActiveRep` are the
   one authority; pickers, roster and day-derivation loaders all honour them.
9. **Backup transfer** — `POST /api/team/assignments/transfer` previews then
   confirms; attribution and completed-work history preserved.
10. **Admin Control Center** reduced to Issues & Data; the duplicate Profiles/Team
    tabs and dead admin team-command surfaces were removed.
11. **Legacy target authorities retired** — `/api/admin/targets*` deleted;
    setup-assistant, rep-operating-plan and manage-people-dialog write through
    `saveWorkSetup`. One target authority.
12. **Profile Intelligence is enrichment-only** — CV batch, merge, enrich and a
    read-only identity picker; the duplicate People management tab is gone.
13. **Holidays** managed inside `/team` → Schedule; `organizations.holidays` is
    honoured by the working-day clock; closures and exceptions persist.
14. **Inactive employees** — `ensureRepDays`, `prepareCarryover` and the rep-day
    check-in path create no records for inactive reps; accountability counts only
    active seats while historical `daily_accountability` is unchanged.
15. **Apply channels** — `direct_apply` / `easy_apply` are no longer coerced to
    `other`; the task dialog exposes `FOLLOW_UP`.

## One prioritized backlog

Owner-gated production actions — **prepared, not executed**. Each is
idempotent/reversible and needs the stated authorization.

| P | Item | Exact action | Gate |
|---|---|---|---|
| P1 | Five contaminated style cards | `RELAY_DDL_DATABASE_URL=<owner-ddl-dsn> node scripts/release/v134-identity-remediation.mjs` (dry-run; exits 1 if a repair is required), then `--apply`, then `--audit`. Rollback: `--rollback`. Sent messages are counted, never rewritten. | Owner write auth (creates `relay_identity_remediation_audit`) |
| P1 | PostgreSQL 16 PITR — `archive_mode=on` | Sizing: `RELAY_PITR_DSN=<owner-ddl-dsn> scripts/release/pitr-measure.sh --seconds 60`. Then `... pitr-enable-archiving.sh phase0 --apply` (no restart), then `RELAY_PITR_RESTART_APPROVED=1 ... pitr-enable-archiving.sh phase1 --apply` (the one restart; refuses if `archive_command` is empty). | One approved restart window |
| P1 | Encrypted offsite backup | Choose `RELAY_OFFSITE_DEST` (`s3://…`, `user@host:/path`, or a mounted volume) and `RELAY_OFFSITE_PASSPHRASE`; `RELAY_OFFSITE_DEST=… RELAY_OFFSITE_PASSPHRASE=… scripts/release/pitr-offsite-backup.sh --apply` (dry-run first). | Owner destination + passphrase |
| P1 | Restore drill | `RELAY_PITR_BASE=/var/lib/relay/base/<date> RELAY_PITR_RESTORE=/var/lib/relay/restore RELAY_PITR_WAL_ROOT=/var/lib/relay/wal RELAY_PITR_TARGET='<timestamp>' scripts/release/pitr-restore.sh`; record the real RTO. Writes only inside `RELAY_PITR_RESTORE`. | Owner observes the drill |
| P2 | Upwork fit-score backfill | `npx tsx scripts/upwork-backfill-application-fit.ts` (dry-run), then `--apply`, then `--verify` (read-only, exits non-zero while any application lacks fit evidence). No built-in before-image: keep the dry-run output before `--apply`. | Owner write auth (service role) |
| P3 | Eval cron | Leave `RELAY_EVAL_ORGANIZATION_ID` unset. `GET /api/eval/cron-run` then returns `200 {skipped:true}` (cron-secret gated; 401 without). Set it only to the org that owns the golden set. | Spend auth |
| P3 | Obsolete Vercel integrations | Remove/suspend the two GitHub App installs `Vercel – bpule-relay` and `Vercel – scout-inbox` (GitHub → Settings → Applications → Vercel), or unblock the account. No repo change fixes the status contexts. | GitHub owner |

Standing operations once PITR is on: daily
`PGPASSWORD=… scripts/release/pitr-base-backup.sh`, then
`scripts/release/pitr-wal-prune.sh --apply`, then the offsite sync. Details:
`docs/RELAY_V14.2_OPS.md`, `docs/RELAY_V141_PITR_RUNBOOK.md`.

Code backlogs: **none accessible** — the target writer, Profile Intelligence,
apply-channel, holiday-writer and inactive-`rep_day` items were closed in the
consolidation.

Known limits (not actionable now):

- Analysis reuse caches are in-process (5-minute TTL). The deployment is a
  single PM2 process, so no shared cache state is required; revisit only if
  multi-instance clustering is introduced.

## Release gates — read-only verification

A human runs these; none mutates production.

| Gate | Command |
|---|---|
| Migrations | `RELAY_DDL_DATABASE_URL= node scripts/apply-migrations.mjs` (exits 0 only when the ledger is current); deploy run reports `missingMigrations: []`, `failed=0`. Re-apply safety on staging: `node scripts/qa/release-migration-idempotency.mjs`. |
| Durable AI budgets | `pnpm exec vitest run tests/v141-ops-budget-durable.test.ts tests/ai-budget-durable.test.ts`; production ledger health: `psql "$RELAY_PITR_DSN" -f scripts/release/diag.sql` (budget section) and `/api/admin/health.researchBudgetReconciliation`. |
| Scheduler health | `/api/admin/health` → `scheduler.deadJobs`, `scheduler.staleRunningJobs`; timers: `systemctl list-timers job-*.timer`; deploy runs `deploy/install-job-discovery.sh`. |
| Identity protection | `node scripts/release/v134-identity-remediation.mjs --self-check`; `pnpm exec vitest run tests/v134-recipient-identity-guard.test.ts tests/v142-identity-closure.test.ts`; journey security check `sender-identity-provenance`. |
| Tenant isolation | `pnpm exec vitest run tests/release-rls.test.ts tests/studio-rls-adversarial.test.ts`; CI `rls-adversarial` job on migration changes; journey security check `cross-tenant-access`. |
