# V17 — friction workstream: /team operational friction

Agent: 2 (friction). Branch `feat/v17-friction`. Worktree `/tmp/v17/friction`.
Base `04f246aa`, **rebased onto `origin/main` `1094e59c`** (the owner's V16
consolidation). No new dashboard, no new management architecture — only fewer
steps, fewer repeated selections and simpler forms.

## 0. Rebase result

`origin/main` landed four commits mid-work (`2bc550bb` consolidate management
surfaces, `0cf1d71e` fresh-channel default lanes, `f8360b10` one profile-create
writer, `1094e59c` docs). They rewrote `team-command-center.tsx`,
`team-profile-detail.tsx` and `channel-target-editor.tsx`, deleted
`src/app/api/team/profiles/route.ts`, and replaced the inline task composer with
the shared `AssignTaskDialog` (`src/components/tasks/assign-task-dialog.tsx`).

The merge was clean (`ort`, no conflicts). I took the owner's newer version as
the base and re-applied only the friction reductions on top. **None of the
targeted friction was already removed by the consolidation** — the owner kept
the same `PeopleTab` / `ProfilesTab` / `WorkTab` / `TransferPanel` /
`ChannelTargetSection` surfaces, the same per-control target saves, the same
two-step transfer, the same rep-360-only leave path and the same empty
follow-up title. The reductions below therefore all still apply.

The one integration change: the follow-up title prefill now flows through the
shared dialog's `defaultTitle` prop instead of the removed inline `TaskComposer`.

## 1. Measurement harness

`scripts/qa/v17-friction.mjs` (new) drives the **real** `/team` workspace with
Playwright pointer clicks against an isolated local clone and records, per
workflow: pointer clicks, native-select changes, text fills, **canonical write
requests**, wall-clock time (first in-`/team` action → completion signal) and
whether the workflow left `/team`.

```bash
# one-off disposable fixture for the measured channel (idempotent)
psql "$RELAY_STAGING_DATABASE_URL" -f scripts/qa/v17-friction-fixtures.sql

BASE_URL=http://127.0.0.1:3399 node scripts/qa/v17-friction.mjs
ONLY=multi-activities,reassign node scripts/qa/v17-friction.mjs
OUT=qa-artifacts/v17/friction-after.json node scripts/qa/v17-friction.mjs
SHOTS=1 node scripts/qa/v17-friction.mjs
```

Environment: `BASE_URL`, `RELAY_STAGING_DATABASE_URL` (default
`postgres://mac@127.0.0.1:5433/relay_v17_friction`), `USER_EMAIL` /
`USER_PASSWORD` (Better Auth fixture `owner.stg@org-a.test`). Login, fixture
seeding, the initial `/team` load and screenshots are setup and never counted.

The harness branches on the real control that is present (legacy single-select
vs multi-select editor, rep filter vs rep 360), so the same script measures the
owner's `main` (before) and this branch (after). JSON evidence:
`qa-artifacts/v17/friction-before.json`, `qa-artifacts/v17/friction-after.json`.

### Fixture

The shared staging clone carries data from older runs (a `easy_apply` lane on a
LinkedIn channel, an allocation to a non-executable seat) that makes the
canonical writer reject an otherwise valid save. `scripts/qa/v17-friction-fixtures.sql`
gives the harness one clean channel — “A Solo LinkedIn” (PRIMARY `A Admin`,
four canonical lanes, no allocations) — and enables two more real LinkedIn
catalog activities so a multi-activity selection is representable. It is
idempotent and touches only the disposable clone.

## 2. Before / after (measured, rebased)

1440×900, local staging clone, production build. **Before = `origin/main`
`1094e59c`; after = this branch.** `writes` = canonical requests to
`/api/admin/work-setup`, `/api/team/tasks`, `/api/tasks`, 
`/api/team/assignments`, `/api/team/availability`, `/api/tasks/templates`,
`/api/team/people`.

| # | Workflow | Before clicks / selects / fills / writes / time | After clicks / selects / fills / writes / time | Result |
|---|---|---|---|---|
| 1 | Assign multiple daily activities | 3 / 2 / 0 / 2 / 21.0 s — **incomplete** | 7 / 0 / 0 / **1** / **1.1 s** — ✓ | **409 conflict fixed; 1 save** |
| 2 | Copy template between profiles | **unavailable in /team** | 2 / 0 / 0 / 1 / 0.8 s — ✓ | **new canonical wiring** |
| 3 | Create task with context (two in a row) | 9 / 3 / 2 / 2 / 1.1 s | **7 / 2 / 2** / 2 / 1.1 s | **−2 clicks, −1 select** |
| 4 | Inline edit task fields | 4 / 3 / 1 / 3 / 0.9 s | 4 / 3 / 1 / 3 / 0.9 s | already inline; verified |
| 5 | Change assignment (transfer) | 4 / 1 / 0 / 2 / 0.2 s | **3 / 1 / 0 / 1** / 0.2 s | **−1 click, −1 write** |
| 6 | Review incomplete work | 1 / 0 / 0 / 0 / 2.2 s (rep 360) | 1 / 1 / 0 / 0 / **1.2 s** (one filter) | **no context switch, 45% faster** |
| 7 | Manage absent employee (leave) | 3 / 1 / 0 / 1 / 0.9 s (rep 360) | **1 / 0 / 0** / 1 / **0.0 s** | **−2 clicks, −1 select** |
| 8 | Follow up with rep | 3 / 0 / 1 / 1 / 0.4 s | **2 / 0 / 0** / 1 / 0.4 s | **−1 click, −1 fill** |
| | **TOTAL** | 27 clicks, 11 writes, 27.4 s, 6/8 ok | 27 clicks, **10 writes**, **5.6 s**, **8/8 ok** | |

### The headline finding (priority 1)

The baseline **cannot finish** “assign two daily activities on one channel”.
The second save on the same channel returns `409 CONFLICT`:

```
{"error":"This account was changed by someone else. Review the current values and retry.","code":"CONFLICT"}
```

Root cause: `saveWorkSetup` (`src/lib/operations/work-setup-write.ts`) never
returned the new `revision`, so the editor's `expectedRevision` stayed stale and
**every second save on a channel failed**. The user had to reload and redo. The
editor also saved on every blur/change (seats, each lane target, each added
activity, every schedule keystroke) — up to four writes for one intended change.

After: a multi-activity picker (only activities the canonical writer accepts for
that channel) stages the lanes, and **one Apply** saves seats + targets +
schedule in a single canonical request. The writer now returns the committed
revision, so a follow-up Apply compare-and-sets correctly (verified: two
consecutive Applies both return 200).

## 3. Changes (by priority)

| Priority | File | Change |
|---|---|---|
| 1 + 4 | `src/components/team/channel-target-editor.tsx` | Multi-activity checkbox picker (filtered to the channel's enabled catalog activities) stages lanes; one **Apply** commits seats + targets + schedule; removed per-control blur/change writes; clamp-on-apply. |
| 1 | `src/lib/operations/work-setup-write.ts` | **Shared-code fix:** return the committed `revision` from `saveWorkSetup` so the next save compare-and-sets (the result type already declared `revision?`). |
| 2 | `src/components/team/team-command-center.tsx`, `src/lib/team/load-command-center.ts`, `src/app/(app)/team/page.tsx` | Profile card **Templates** action opens a drawer of active org templates and copies the shape to that profile through the canonical `POST /api/tasks/templates/[id]/copy`. The loader exposes `templates`; no second writer. |
| 3 | `src/components/team/team-command-center.tsx` | Work quick-create keeps the last profile / channel / assignees after a save, so a second task in the same context is title + Assign. |
| 5 | `src/components/team/team-command-center.tsx` | Transfer panel previews as soon as a target is chosen (request-sequence guarded); the separate **Preview** button is gone — select + Transfer. |
| 6 | `src/components/team/team-command-center.tsx` | Work tab **Filter by person** — review one rep's incomplete work without the rep-360 round-trip. |
| 7 | `src/components/team/team-command-center.tsx`, `src/lib/team/load-command-center.ts`, `src/app/(app)/team/page.tsx` | Roster **Leave / Back** one-click availability action on the canonical `/api/team/availability`; `currentRepId` is passed so the self row is skipped (the API rejects self-service there). |
| 8 | `src/components/team/team-command-center.tsx` | Roster **Follow-up** opens the shared `AssignTaskDialog` with `Follow up: <rep>` pre-filled via `defaultTitle`. |

Role gates are unchanged: every action still checks the same
`canPerformTeamAction` authorities, the leave button honours
`canManagePeople || canManageTasks`, and the target editor still hides itself
from viewers without `target.edit`. All writes remain on the canonical
endpoints; no second store or writer was added.

## 4. Tests / verification (rebased)

```
pnpm exec vitest run tests/v17-friction.test.ts tests/v15-channel-target-editor-dom.test.ts \
  tests/v16-team-inline-management.test.ts tests/team-workspace.test.ts \
  tests/team-operating-contracts.test.ts tests/qa-command-centre.test.ts \
  tests/admin-team-command.test.ts tests/team-command-center.test.ts
→ Test Files 8 passed (8) · Tests 113 passed (113)

pnpm exec vitest run tests/work-setup-hardening.test.ts tests/work-setup-accounting-rules.test.ts \
  tests/work-setup-transaction.test.ts tests/v16-schedule-overrides.test.ts \
  tests/relay-staging-defects.test.ts tests/targets-missing-add.test.ts tests/relay-p2-closure.test.ts
→ Test Files 7 passed (7) · Tests 60 passed (60)

pnpm exec tsc --noEmit        → clean
pnpm lint (changed files)     → 0 errors
pnpm build                    → ✓ Compiled successfully
```

`tests/v17-friction.test.ts` (new) pins the multi-activity picker + one Apply,
the channel-filtered addable list, and the roster Leave / profile Templates
controls. `tests/v16-team-inline-management.test.ts` was updated for the removed
Preview step (the confirm is now disabled until a target is chosen, and the
preview is automatic).

## 5. Blockers / integration notes

1. **Rebase.** Merged `origin/main` `1094e59c` cleanly; no conflicts. The
   owner's consolidation is preserved in full. The inline `TaskComposer` is
   gone; the follow-up prefill now uses the shared `AssignTaskDialog`
   (`defaultTitle`). No friction reduction was dropped as already-solved.
2. **`scripts/qa/**` is WS1-owned.** This harness lives at
   `scripts/qa/v17-friction.mjs` as instructed; if WS1 adds a conflicting file,
   the orchestrator should reconcile. The fixture is
   `scripts/qa/v17-friction-fixtures.sql`.
3. **Shared-code fix outside the ownership matrix.**
   `src/lib/operations/work-setup-write.ts` is not listed in the matrix. The
   one-line root-cause fix (return `revision`) is required for the editor's
   compare-and-set to work at all; without it the after-surface still 409s on a
   second save. Flagged for the orchestrator; no other agent needs to change
   anything (the field was already on `WorkSetupSaveResult`).
4. **Staging schema gap.** The shared clone did not have
   `supabase/migrations/20261225000000_v16_schedule_overrides.sql` applied, so
   `GET /api/admin/work-setup` returned 500 (`relation "schedule_overrides"
   does not exist`). I applied that migration to my disposable clone. The
   orchestrator should ensure the staging clone is migrated before integration.
5. **Shared staging DB is unstable.** `relay_v15_design` is written to by other
   agents during a run (lane/assignment rows changed between runs). The fixture
   makes the measured channel deterministic; restore the clone from a known
   dump before a canonical re-measurement.
6. **Turbopack `next dev` fails in this worktree.** `next dev` (Turbopack)
   returns `InvariantError: Expected workUnitAsyncStorage to have a store` on
   `/login`; `next dev --webpack` and `next build` + `next start` work. I
   measured against a production build. `node_modules` is a real hard-linked
   copy; use `corepack pnpm` (Node 24) — the default `pnpm` on PATH is Node 16.
7. **Port collisions.** Other sessions had servers on 3200/3201/3217. I used
   3399 and verified the listener's `cwd` is this worktree.
