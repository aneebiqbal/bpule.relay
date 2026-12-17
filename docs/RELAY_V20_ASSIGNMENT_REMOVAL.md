# RELAY V20 — P0 safe assignment removal (Workstream C1)

Checkpoint on `release/v20-integration`. Preserves the certified V18.1/V19
baseline and the accepted P0 representative-visibility and channel-foundation
work.

## What changed

The owner can now delete or end an assignment from the **existing** universal
assignment drawer (`QuickAssignDrawer`, reached from Team → Assign work and
Profile 360 → Assign work) through a new **Manage / remove** tab. No second
assignment engine: every action reuses the canonical writers.

- `src/lib/operations/assignment-admin.ts` — the one removal authority.
  - `previewAssignmentRemoval` reads the real dependency state: the rep's seat,
    every plan lane, completed records (today and all-time), open tasks,
    conversations and commercial commitments.
  - `classifyRemoval` is pure and unit-tested:
    | State | Classification | Hard delete |
    |---|---|---|
    | no completed records, no open tasks, not PRIMARY | `unstarted` | allowed |
    | completed records exist | `history` | refused — end future work instead |
    | open tasks exist | `commitments` | refused — resolve them first |
    | rep is the PRIMARY owner | any | refused — transfer ownership first |
  - `removeAssignment` runs in ONE transaction (fails closed without one):
    1. closes every plan lane window before the selected effective date
       (`effective_until`, `active = false`) — history rows stay queryable;
    2. deactivates the rep's `daily_plan_allocations` (never deleted);
    3. cancels the rep's open `assigned_tasks` (rows kept, `task_events`
       untouched);
    4. `delete` removes the `identity_assignments` seat; `end` keeps it and
       writes a `coverage_events` audit row.
  - `daily_accountability` is **never** written or deleted, so attribution and
    completed history survive every mode.
- `src/app/api/admin/assignments/removal/route.ts` — admin-only, org-scoped
  `GET` (one preview, or every assignment for a rep) and `POST` (`end`|`delete`).
  A refused hard delete is `409`; the client shows the preview's blockers.
- `src/components/team/quick-assign-drawer.tsx` — the **Manage / remove** tab
  lists each assignment with its real state, an understandable preview and a
  confirm step. `Delete assignment` is disabled with its precondition until the
  assignment is genuinely unstarted and not the primary owner.

## Acceptance scenario C — PASS (real browser, real PostgreSQL)

Fixture `scripts/qa/v20-scenario-c-fixtures.mjs` (isolated `0c…` range): one rep
holds a LinkedIn lane with no history and an Email lane with 5 completed
records.

Harness `scripts/qa/v20-scenario-c-browser.mjs`:

```
[scenario-c] preview: PASS      (both lanes + real dependency counts)
[scenario-c] deleteGuard: PASS  (recorded assignment refuses hard delete)
[scenario-c] delete: PASS       (unstarted assignment removed; no longer listed)
[scenario-c] end: PASS          (future work ended; 5 completed preserved)
[scenario-c] repSync: PASS      (rep Today no longer shows either as a personal target)
```

Artifact: `artifacts/v20-scenario-c/admin-manage-preview.png`,
`rep-today-after-removal.png`.

## Gates

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| `eslint` (changed files) | 0 errors |
| `assignment-admin` unit test | 4 pass |
| rep-home / eligible-lanes / channel-library unit suite | 41 pass |
| `qa:contracts` | 80 pass |
| `next build` | pass |
| Browser acceptance A (regression) | PASS |
| Browser acceptance B (regression) | PASS |
| Browser acceptance C | PASS |

## Bulk administration (spec 2)

The Manage / remove tab also supports selecting several assignments. The owner
sees `N selected · M deletable` before acting, then **End selected** or
**Delete selected**. Each row goes through the same canonical removal path, so
one blocked assignment never blocks the rest; the drawer reports the explicit
partial result (`N updated · M need attention: …`). Delete-selected is disabled
until at least one selected assignment is genuinely unstarted, and it can never
select a recorded assignment.

Browser acceptance C exercises the bulk delete path.

## Not done

- Bulk requirement administration (bulk quantity / pause / transfer of lanes) —
  task bulk exists (`bulkEditAssignedTasks`); requirement bulk is not built.
- Work templates derived from the channel registry (`task_templates` covers
  one-off/recurring task shapes only).
- Direct Apply is captured in the Jobs UI but not yet credited to
  `daily_accountability`; Fiverr / Contra are configurable channels with no
  dedicated operational workflow; profile optimization work is assignable as a
  generic requirement but has no Profile 360 assignment action.
- The legacy `channel` enum is still read by secondary projections (see
  `docs/RELAY_V20_CHANNEL_FOUNDATION.md`); the new surfaces read `channel_id`.

## Reproduce

```bash
psql "$LOCAL_DB" -f supabase/migrations/20261241000000_v20_channel_library_templates.sql
node scripts/qa/v20-scenario-c-fixtures.mjs
BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-c-browser.mjs
node scripts/qa/v20-scenario-c-fixtures.mjs --clean
```
