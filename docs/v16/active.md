# V16 — Active (WS3): `reps.active` enforcement + authorized backup transfer

Branch `feat/v16-active`, base `ce17df79` (V15 production).
Scope: `src/lib/rep-day/**`, `src/lib/coverage/**`, `src/lib/tasks/{assigned-tasks,assignment,transfer}.ts`,
`src/app/api/team/assignments/**`, `src/components/rep/**`, `src/app/(app)/rep/**`.

## Audit table (path → before → after)

| Path | Before | After |
|---|---|---|
| `src/lib/coverage/access.ts` | No active-rep predicate; pickers read bare `reps`. | Exports `isActiveRep(row)` (explicit `false` = inactive; legacy row without the column = active) and `listActiveAssignableReps(client, orgId)` (`reps.active = true`, org-scoped, name-ordered). |
| `src/lib/rep-day/team.ts` (`loadTeamDay`) | Read every org rep; a deactivated rep with a check-in row rendered `WORKING`/`ACTIVE`. | `reps` query adds `.eq('active', true)`. Inactive reps are not on the board and are never counted as working. Outstanding work stays visible through tasks + transfer preview. |
| `src/lib/coverage/load.ts` (`loadCoverageFacts`) | Read `id, name` for all reps; an inactive primary/backup fell back to `AVAILABLE` on a working day and could be recommended; inactive covering reps stayed `BACKUP_ACTIVE`. | Reads `active`; inactive reps are pinned to `UNAVAILABLE`; seat chain, active coverage (covering rep), readiness and shift rows for inactive reps are dropped. Roster kept whole for name/attribution lookups. |
| `src/lib/coverage/actions.ts` (`configureCoverage`) | Any org member could be written as PRIMARY/OPERATOR/BACKUP. | Rejects a seat whose rep is missing or `active = false` (seats are still deactivated, never deleted). Both assignment APIs (`/api/team/assignments`, `/api/team/profiles/[id]/coverage`) funnel through this. |
| `src/lib/coverage/actions.ts` (`approveCoveragePlan`) | A COVER item activated any covering rep with eligibility. | Rejects a covering rep who is missing/inactive, per item, without blocking the other items. |
| `src/lib/tasks/assigned-tasks.ts` (`createAssignedTask`) | Only checked org membership. | Also rejects an inactive assignee (`Assignee not found in organization or inactive`). |
| `src/lib/tasks/assigned-tasks.ts` (`reassignAssignedTask`) | Only checked org membership. | Rejects an inactive new assignee. |
| `src/lib/tasks/assigned-tasks.ts` (`requestAssignedTaskTransfer`) | A rep could request a handoff to an inactive rep. | Target must exist and be active. |
| `src/lib/tasks/assigned-tasks.ts` (`countUnassignedOpenTasks`) | Counted only assignees missing from `reps` entirely; a deactivated assignee was not "unassigned". | Counts open work whose assignee is missing **or** `active = false` — visibly unassigned. |
| `src/lib/tasks/assignment.ts` (`materializeRecurringTasks`) | Built occurrences for every `assignee_rep_ids` entry. | Loads active reps and skips inactive assignees; never deletes existing rows. Stable `recurrence_key` still dedupes. |
| `src/lib/tasks/assignment.ts` (`editAssignedTask`) | Reassignment checked scope only. | Rejects an inactive target (org-scoped lookup). |
| `src/lib/tasks/assignment.ts` (`duplicateAssignedTask`) | Duplicated onto the current assignee. | Refuses when the assignee is missing/inactive. |
| `src/app/api/team/assignments/route.ts` | Preview could show an inactive seat; apply failed late. | Preview marks an inactive primary/operator/backup as an error; `configureCoverage` is the root guard. |
| `src/lib/tasks/transfer.ts` (new) | No consolidated authorized transfer. | `planTransfer` (pure), `previewTransfer`, `applyTransfer`. OPEN/IN_PROGRESS/WAITING only; DONE/CANCELLED untouched; conditional update + `TASK_REASSIGNED` audit; idempotent. |
| `src/app/api/team/assignments/transfer/route.ts` (new) | — | `POST` manager/admin/owner only, tenant-scoped, active target, `{ preview: { tasks, count }, transferred }`. |

### Paths audited, already correct (no change)

- `src/lib/tasks/load-unified-tasks.ts` `listAssignableReps` — already `.eq('active', true)`.
- `src/lib/operations/page-context.ts` `assignableReps` — already `.eq('active', true)`.
- `src/app/api/team/tasks/{route,patch}.ts`, `/api/team/tasks/bulk/route.ts`, `/api/admin/tasks/bulk-reassign/route.ts`, Upwork follow-up routes, `src/lib/opportunities/execution.ts` — all funnel through `createAssignedTask` / `reassignAssignedTask`, so the new guards apply.

## Tests

`tests/v16-active-enforcement.test.ts` (new, 18 tests, all passing):

- `isActiveRep` true/false/legacy; `listActiveAssignableReps` tenant + active filter.
- `createAssignedTask` / `reassignAssignedTask` refuse an inactive assignee.
- Recurring: only the active assignee is created; inactive skip → reactivation creates exactly one; a third run creates none; an existing occurrence is never deleted.
- Transfer planner: OPEN/IN_PROGRESS/WAITING only, source-scoped, DONE/CANCELLED excluded, `businessDate` boundary (undated always eligible), `taskIds` subset.
- Transfer preview/apply with a fake DB: 3 moved, 2 closed rows untouched, 3 `TASK_REASSIGNED` events, pending handoff cleared; second apply transfers 0 and emits no more events; inactive target refused.
- Source contracts: `loadTeamDay` active filter; coverage inactive handling; unassigned count; materialization active filter; route role/preview gate.

Targeted regressions run (all green): `v15-task-assignment`, `coverage-configure-idempotence`,
`unified-tasks`, `assignment-writers`, `task-execution-contracts`, `rep-home-assigned-visibility`,
`qa-command-centre`, `team-operating-contracts`, `operations-autopilot`, `upwork-contracts`,
`admin-team-command`, `v13-feedback`, `v131-feedback-security`, `v122-upwork-scope`,
`qa-relay-manager-permissions`, `assignment-perf`, `task-ux-contracts`,
`qa-relay-product-contracts`, `rep-home`, `rep-day-surface`, `team-command-center`, `team-live`,
`release-consolidation-contracts`, `cross-layer-invariants`, `v15-owner-followups`.
One fixture (`operations-autopilot`) needed active `reps` seeded for the new covering-rep guard.

Static: `pnpm exec tsc --noEmit` clean; changed files `eslint` 0 errors (one pre-existing
`CoverageMode` unused warning in `actions.ts`).

## Build note (environment, not code)

`pnpm build` in this worktree fails before touching app code: `node_modules` is a symlink to
`/Users/mac/Desktop/products/scout/node_modules`, and Turbopack rejects a symlink that leaves the
project root (`Symlink [project]/node_modules is invalid`). With the documented Turbopack workaround
(`turbopack.root` set to the common parent, temporarily `'/'`) the full `pnpm build` completes and
emits all routes. The workaround was reverted and is **not** committed; the main repo (real
`node_modules`) builds normally. Verification should run the build where `node_modules` is a real
directory, or with that root override.

## Integration notes for Team (preview UI)

- `POST /api/team/assignments/transfer` with `{ fromRepId, toRepId, preview: true }` returns
  `{ preview: { tasks, count }, transferred: 0 }`. Render `preview.tasks`
  (`id,title,status,kind,dueAt,profileId,revenueIdentityId,leadId`) then confirm with the same body
  minus `preview`. `taskIds` transfers an explicit subset; `businessDate` bounds by due date
  (undated tasks always eligible).
- Target picker must use `listActiveAssignableReps(client, orgId)` / `assignableReps` (already
  active-only). The API re-checks active + manager scope, so a stale UI cannot move work to a
  deactivated rep.
- `GET /api/team/...` task lists keep showing an inactive rep's open tasks (needed for the
  transfer). The command-centre roster already carries `activeByRep`; `loadTeamDay` now omits
  inactive reps from the Today board.

## Integration notes / gaps for the orchestrator

1. `src/lib/handoff/service.ts` `executeHandoff` writes `assigned_tasks.assignee_rep_id`
   directly (also leads/applications) with no active-target check. Unowned file — not changed.
   Recommended: reject an inactive `toRepId` before step 3/4 (reuse `isActiveRep`).
2. `src/app/api/admin/responsibilities/**` → `saveResponsibilityChain`
   (`src/lib/profiles/assignment.ts`) can still write a seat for an inactive rep. The coverage
   engine now ignores such seats, so no work results, but the stale seat is persisted. Unowned
   file — recommended active check in `assertSeatsInOrg` or the route.
3. `src/lib/scheduler/run.ts` `ensureRepDays` still creates `rep_day` rows for inactive reps.
   Harmless (`loadTeamDay` filters them); noted for completeness.
4. `src/lib/auth/**` does not block a deactivated rep from signing in; they keep seeing their
   existing work. No new work reaches them. If sign-in should be blocked, that is a Team/auth
   change.

## Blockers

None for this workstream. Build verification is the only environment caveat above.
