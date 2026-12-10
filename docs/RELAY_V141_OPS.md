# Relay V14.1 — operations reliability

Branch `feat/v141-ops`. No production changes, no PostgreSQL restart, no
retention change. All scripts are idempotent and reversible; all examples are
sanitized.

## 1. PITR on PostgreSQL 16

- `scripts/release/v141-pitr-rehearse.sh` (new) — throws away a scratch PG16
  cluster, `initdb`'s it with `archive_mode=on` (so no restart is needed),
  takes a base backup, inserts batch A, records a target time, inserts batch B,
  then restores and replays WAL to the target. Verified on PostgreSQL 16.16:
  `recovered: A1 A2 A3`, batch B excluded, node promoted.
- `scripts/release/pitr-base-backup.sh` — resolves a `pg_basebackup` whose major
  matches the server (a PG17 client cannot back up PG16), records `PG_VERSION`
  beside the backup, warns when `archive_mode` is off, replaces only the same
  day's base on a rerun.
- `scripts/release/pitr-restore.sh` — selects `pg_ctl`/`postgres` from the
  backup major, refuses a mismatch, refuses a non-empty restore dir without
  `RELAY_PITR_FORCE=1`, and polls `pg_is_in_recovery()` until promotion.
- `docs/RELAY_V141_PITR_RUNBOOK.md` — step-by-step rehearsal, production
  measurement commands, rollout phases, restore drill, checklist, owner actions.

Measured on the scratch run: base 4.3 MB, WAL archive 64 MB / 4 segments for
two forced switches. Production WAL rate must be measured, not extrapolated.

## 2. Eval cron organization attribution

The cron attributed every run to a synthetic `00000000-…` system org that does
not exist, so the golden set was always empty and the run failed closed.

Decision: **disabled by default, explicit opt-in to a real configured org.**

- `RELAY_EVAL_ORGANIZATION_ID` unset → `GET /api/eval/cron-run` returns
  `200 {skipped:true}` instead of failing closed. No org, no run, no spend.
- Set → the route verifies the org exists (503 if not) and runs the harness
  with that org and the service client as the durable budget client.
- `runEvalHarness` / `runEval` / `generateDraft` / `structuredJsonChain` now
  thread `organizationId` + `budgetClient`, so the enabled path charges the
  real org's durable ledger and still fails closed when the budget is
  unavailable.

Owner action: set `RELAY_EVAL_ORGANIZATION_ID` to the org that owns the golden
set to re-enable the off-peak run. The scheduled run uses the org's golden set
and rulebook; the synthetic system rep has no per-rep voice profile, so the
enabled path measures the prompt with the default style.

## 3. Durable AI budget enforcement

Execution paths:

| Path | Durable org + client | Proof |
|---|---|---|
| API (Upwork extract, drafts) | resolved from the signed-in rep by `resolveTraceScope` / `getDbClient(authUserId)` | `tests/ai-budget-durable.test.ts` |
| Scheduler (daily cycle → dossier research) | `daily-cycle.ts` passes `ctx.client` as `budgetClient`; `createRuntimeInfer` forwards org + client | `tests/v141-ops-budget-durable.test.ts` |
| Cron (eval) | now forwards the configured org + service client | `tests/v141-ops-budget-durable.test.ts` |
| Upwork | same runtime seam as the API; no separate untracked path | runtime settles every exit |

`tests/v141-ops-budget-durable.test.ts` (new, 8 tests) pins the scheduler and
cron seams and the fail-closed end: a UUID org with no client reserves `null`
in production.

Production reservation audit (from `docs/RELAY_V14_PRODUCTION_AUDIT.md`): 54
rows on 2026-12-10 — 26 settled, 28 failed. The 28 failures are 23
`upwork_extraction` + 5 `connection_note`, all provider-side
`Groq json_validate_failed`; the runtime settles them as `failed` at $0. A
budget refusal creates no reservation row, so the ledger is consistent. No
budget-side defect found.

## 4. Deploy & migration health

`docs/RELAY_V141_DEPLOY_HEALTH.md` documents the authorized manual-dispatch
workflow (`I APPROVE`, pinned SHA), the `/api/deploy-status` and
`/api/admin/health` endpoints, the read-only migration check, and the
post-deploy verification checklist. No restart or retention change was made.

## 5. Files changed

- `scripts/release/v141-pitr-rehearse.sh` (new)
- `scripts/release/pitr-base-backup.sh`, `scripts/release/pitr-restore.sh`
- `src/app/api/eval/cron-run/route.ts`
- `src/app/api/eval/run/route.ts`, `src/lib/ai/eval.ts`, `src/lib/ai/draft.ts`,
  `src/lib/ai/provider.ts`
- `tests/v141-ops-budget-durable.test.ts` (new)
- `tests/ai-budget-durable.test.ts` (UTC-date fix for a timezone-dependent
  assertion)
- `docs/RELAY_V141_PITR_RUNBOOK.md`, `docs/RELAY_V141_DEPLOY_HEALTH.md`,
  `docs/RELAY_V141_OPS.md` (new)

## 6. Owner actions

1. Approve the one restart window for `archive_mode=on`; choose the offsite
   target; measure production WAL and disk.
2. Set `RELAY_EVAL_ORGANIZATION_ID` if the off-peak eval run should be enabled.
3. Schedule the first PITR restore drill and record RTO.
4. Deploy via the authorized workflow; verify with the health checklist.
