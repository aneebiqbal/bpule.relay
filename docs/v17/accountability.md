# V17 — Accountability: daily BD lifecycle evidence

Workstream 3 (accountability), branch `feat/v17-accountability`.
Baseline `04f246aa` / `f72b8ced`.

## What was proved

The complete daily BD lifecycle on the existing Team and Today surfaces, with real
Better Auth sessions against the isolated staging clone (`relay_v15_design` on
`127.0.0.1:5433`). Harness: `scripts/qa/v17-accountability.mjs`.

Owner assigns work on `/tasks?assign=1` → rep sees it on `/dashboard` → rep marks
it done → owner's `/dashboard` open queue drops → overdue and blocked work is
immediate on the owner's Team surface.

Run evidence (9/9 assertions passed):

- Report: `qa-artifacts/v17/accountability-2026-12-11T19-56-58-279Z/report.md`
- JSON: `qa-artifacts/v17/accountability-2026-12-11T19-56-58-279Z/report.json`
- Screenshots: `01-owner-assigned.png`, `02-member-sees-task.png`,
  `03-owner-after-complete.png`, `04-owner-overdue-blocked.png`,
  `05-member-covered.png`, `06-manager-restored.png`, `07-manual-system.png`
  in the same directory.

### Verdict per assertion

| # | Assertion | Verdict | Evidence |
|---|---|---|---|
| 1 | Working-day schedules are respected (no work on non-working days) | **pass (after fix)** | `shouldGenerateTemplateForDate('DAILY', 2026-12-12, policy)` → false; recur on Sat 2026-12-12 created 0, on Mon 2026-12-14 created 1 then 0. |
| 2 | Paused activities generate no work | **pass** | Deactivated recurring template: recur created 0 and stored 0 rows for the working date; reactivating created 1. |
| 3 | Inactive reps receive no new assignments | **pass** | Direct `POST /api/tasks` to an inactive rep → 403; recurring materialization stored 0 rows; the assign composer excludes the inactive rep. |
| 4 | Backup coverage: primary away → backup operates; primary returns → single ownership, history retained | **pass** | REPLACE coverage: primary's `/api/rep/assigned-profiles` drops the identity, backup gains it as `access: "coverage"`; after expiry the primary regains it as `access: "primary"`; exactly one active `profile_coverage.PRIMARY`; the pre-existing `daily_accountability` row is unchanged. |
| 5 | Manual and system-recorded progress stay distinguishable | **pass (after fix)** | Member Today shows `1 manual · 7 system`; a `reply:` credit is system, a `manual:` credit is manual. |
| 6 | Recurring work is never duplicated (idempotent key) | **pass** | Same template + date + rep: first recur created 1, replay created 0 / skipped 1; exactly one stored row. |
| 7 | Historical performance unchanged after a target edit | **pass** | Assigned-task `quantityTarget` edit (`TASK_TARGET_CHANGED`) and a `daily_target_plans.target_count` edit leave the historical `daily_accountability` row byte-identical. |
| 8 | Overdue and blocked work is immediately visible to the owner | **pass** | Owner `/dashboard` shows the overdue task with an `Overdue` chip, the `WAITING` task with a `Blocked` chip, and the summary `1 overdue · 1 blocked`. |

## Fixes made (owned files)

1. **`src/lib/tasks/assignment.ts`** — recurring generation now respects the
   organization's working-day schedule. `shouldGenerateTemplateForDate` takes an
   optional `OperatingPolicy`; when present, a non-working day (weekend outside
   `working_days`, or a holiday via the policy) is never a generation day, even
   for `DAILY`. `materializeRecurringTasks` passes the loaded policy. Before the
   fix a `DAILY` template generated work on Saturday.

2. **`src/lib/rep-day/completed-activities.ts`** — the system-credit prefix list
   now includes every prefix the canonical store writes to
   `daily_accountability.source_event_ids`: `activity:`, `canonical:`,
   `reply:`, `prospect_capture:`. `reply:` (reply credit) and `prospect_capture:`
   (new capture credit) were previously mis-reported as rep-logged manual work.

## Tests

- New: `tests/v17-accountability-lifecycle.test.ts` (7 tests) — working-day gate
  with/without policy, materialization passes the policy, manual-vs-system prefix
  classification, and a guard that `planTaskEdit` never touches
  `daily_accountability`.
- Targeted run: `tests/v17-accountability-lifecycle.test.ts`,
  `tests/v15-task-assignment.test.ts`, `tests/rep-day-surface.test.ts`,
  `tests/qa-rep-day-state-machine.test.ts`, `tests/unified-tasks.test.ts` →
  **74 passed**.
- `pnpm exec tsc --noEmit` → clean.
- `pnpm lint` → **0 errors** (796 pre-existing warnings).
- `pnpm build` → green.

## Reproduce

```bash
# 1. disposable staging DB + fixtures
RELAY_STAGING_DATABASE_URL=postgres://mac@127.0.0.1:5433/relay_v15_design \
  node scripts/qa/v15-fixtures.mjs

# 2. app (this worktree) bound to the same DB
DATABASE_URL=postgres://mac@127.0.0.1:5433/relay_v15_design \
SERVICE_DATABASE_URL=postgres://mac@127.0.0.1:5433/relay_v15_design \
DATABASE_POOL_MAX=2 SERVICE_DATABASE_POOL_MAX=1 \
RELAY_DB_PROVIDER=postgres NEXT_PUBLIC_RELAY_DB_PROVIDER=postgres \
RELAY_AUTH_PROVIDER=aiven NEXT_PUBLIC_RELAY_AUTH_PROVIDER=aiven \
NEXT_PUBLIC_APP_URL=http://127.0.0.1:3217 \
BETTER_AUTH_TRUSTED_ORIGINS=http://127.0.0.1:3217 \
DATABASE_SSL=false pnpm exec next dev -p 3217 -H 127.0.0.1 --webpack &

# 3. lifecycle harness (reseeds fixtures by default; V17_SKIP_FIXTURES=1 to keep)
V17_BASE=http://127.0.0.1:3217 node scripts/qa/v17-accountability.mjs
```

## Blockers / integration notes

1. **`scripts/qa/**` is WS1's.** The contract assigns the accountability evidence
   a `scripts/qa/v17*` name; `scripts/qa/v17-accountability.mjs` is the only
   `v17*` file this workstream adds. WS1 should be aware of the collision.
2. **Port 3200 was occupied** by another worktree's server on the shared machine
   (`/Users/mac/Desktop/products/scout`, wildcard `*:3200`), so the harness ran
   this worktree's app on `127.0.0.1:3217`. The script takes `V17_BASE`; the
   assertions are port-independent. The task-specified `127.0.0.1:3200` should be
   free for the integrated run.
3. **Shared staging DB contention.** Other agents' servers hold pools against
   `relay_v15_design`; the run saw transient `53300 too many clients` and
   mid-run fixture reseeds that invalidate sessions. The harness retries 500s and
   re-authenticates on 401 for this reason. Absolute counts can drift if a reset
   lands mid-run; re-run the fixtures before a canonical measurement.
4. **`schedule_overrides` is absent** from this clone, so the dated-pause path in
   `src/lib/targets/load-plan-progress.ts` / `src/lib/operations/work-setup-write.ts`
   could not be exercised here. Pause was proved through the canonical recurring
   template's `active` flag, which is the V16 harness's definition. If the
   integrated clone has the table, the same harness can be extended with an
   override pause.
5. **`isOrgWorkingDay` reads `working_days` only** (holidays are not part of the
   operating policy). This is the canonical predicate used by the scheduler and
   send decisions, so recurring generation now matches it exactly; holiday
   handling would be an `org-clock` change owned by another workstream.

## Files changed

| File | Change |
|---|---|
| `src/lib/tasks/assignment.ts` | working-day gate for recurring generation |
| `src/lib/rep-day/completed-activities.ts` | complete system-credit prefix set |
| `scripts/qa/v17-accountability.mjs` | new lifecycle harness (integration note: WS1 owns `scripts/qa/**`) |
| `tests/v17-accountability-lifecycle.test.ts` | new contracts |
| `docs/v17/accountability.md` | this evidence |
