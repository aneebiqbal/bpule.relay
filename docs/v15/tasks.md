# V15 — Unified Task Assignment (Agent 5)

Owner: tasks agent. Branch `feat/v15-tasks`, worktree `/tmp/v15/tasks`.
Scope: `src/app/(app)/tasks/**`, `src/app/api/tasks/**`, `src/lib/tasks/**`,
`src/lib/daily-actions/**`, `src/components/tasks/**`.

One operational store: `assigned_tasks` + `task_events`. Today/commercial and
training work stay **derived projections** (`loadUnifiedTasks`); recurring
channel activities, templates, quantity targets and reminders are written into
the same `assigned_tasks` rows. No second task store, no competing authority.

---

## 1. Unified task contract

`UnifiedTask` (`src/lib/tasks/types.ts`) is the single shape every surface
consumes. New fields:

| Field | Meaning |
|---|---|
| `quantityTarget` / `quantityCompleted` | Optional volume goal and logged progress |
| `reminderAt` | Follow-up reminder instant (in-surface only; never an external send) |
| `recurrenceTemplateId` | Set when the row was generated from a `task_templates` row |
| `source` | `ASSIGNED` (canonical row) or `DERIVED` (queue projection) |

Derived rows remain read-only: `source === 'DERIVED'`, `status: 'OPEN'`, no
`assigned_tasks` row. Assigned rows carry the full lifecycle
(`OPEN/IN_PROGRESS/WAITING/DONE/CANCELLED`).

`loadUnifiedTasks({ auth, derivedActions, forRepId?, includeCompleted? })`
merges both and is the one loader Agent 2 (Work) and Agent 6 (Rep) should use.

---

## 2. APIs added

All routes require a signed-in user; mutations require manager/admin/owner.
Tenant isolation is pinned with `.eq('organization_id', auth.orgId)` on every
read and write.

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/tasks` | `assigneeRepId` **or** `assigneeRepIds[]`, `kind`, `title`, `description?`, `priority?`, `dueAt?`, `leadId?`, `profileId?`, `revenueIdentityId?`, `quantityTarget?`, `reminderAt?`, `recurrence?`, `saveAsTemplate?`, `templateName?` | Multi-assign creates one row per assignee. `recurrence != NONE` creates a template + materializes today. `saveAsTemplate` also stores the shape. |
| PATCH | `/api/tasks/[id]` | `action: 'edit'` + `TaskEditPatch` | Inline assignee/target/due/priority/status/reminder/title/description/progress |
| PATCH | `/api/tasks/[id]` | `action: 'duplicate'` | Fresh OPEN copy, source audited |
| POST | `/api/tasks/bulk` | `{ ids: string[], patch: TaskEditPatch }` | ≤100 ids; per-item results; one bad row never blocks the rest |
| POST | `/api/tasks/recur` | `{ businessDate? }` | Manager-only. Idempotent materialization |
| GET/POST | `/api/tasks/templates` | `TaskTemplateInput` | List / create |
| PATCH | `/api/tasks/templates/[id]` | partial `TaskTemplateInput & { active? }` | Edit shape; already-generated tasks untouched |
| POST | `/api/tasks/templates/[id]/use` | `{ assigneeRepIds?, businessDate? }` | Instantiate now |

Existing routes kept: `GET /api/tasks`, `PATCH /api/tasks/[id]` lifecycle
actions, `/api/admin/tasks/bulk-reassign` (untouched).

### Recurrence idempotency

Key: `<templateId>:<businessDate>:<repId>` (`recurrenceTaskKey`). A unique
partial index on `(organization_id, recurrence_key)` makes a duplicate insert
impossible; `materializeRecurringTasks` also pre-checks existing keys and
treats a `23505` race as a skip. `WEEKDAYS` skips Sat/Sun in the org zone.

### History-preserving target edits

`planTaskEdit` computes the update + audit events. A `quantityTarget` change
emits `TASK_TARGET_CHANGED` and **never** writes `quantity_completed` or
`completed_at`. Editing a template changes only future occurrences; rows
already generated (including completed ones) keep their target and progress.
Every edit path writes `task_events` (`TASK_EDITED`, `TASK_TARGET_CHANGED`,
`TASK_PROGRESS_CHANGED`, `TASK_REASSIGNED`, `TASK_COMPLETED`, `TASK_DUPLICATED`,
`TASK_RECURRENCE_GENERATED`).

---

## 3. Work tab contract (Agent 2)

The `/tasks` page renders `TaskWorkspaceView`. Agent 2 can embed the same
pieces inside `/team` → Work:

```tsx
// Server: load with the canonical loader (recurring rows materialize for
// managers before the read).
const tasks = await loadUnifiedTasks({ auth, derivedActions: [], includeCompleted: true })
const templates = await listTaskTemplates(client, auth)

<TaskWorkspaceView
  tasks={tasks}               // UnifiedTask[]
  canAssign={canAssign}       // manager/admin/owner
  showAssignee={canAssign}
  reps={reps}                 // { id, name }[]
  currentRepId={auth.repId}
  now={Date.now()}
  timeZone={policy.timezone}
  leads={leads}               // { id, company }[]
  profiles={profiles}         // { id, name }[]
  transferTargets={reps}
  templates={templates}       // TaskTemplateRow[]
/>
```

Or embed just the table (adds `basePath` / `onOpenTask` so it can open a drawer
instead of navigating away from `/team`):

```tsx
<TaskAssignmentTable
  tasks={tasks}
  reps={reps}
  canManage={canAssign}
  currentRepId={auth.repId}
  timeZone={policy.timezone}
  basePath="/team"
  onOpenTask={(rawId) => openDrawer(rawId)}
  onChanged={refresh}
/>
```

`TaskDetailDrawer` props are unchanged: `task`, `reps`, `transferTargets?`,
`canManage`, `currentRepId`, `now`, `onChanged`.

---

## 4. Rep surface (Agent 6)

Consume `loadUnifiedTasks({ auth, derivedActions, forRepId?, includeCompleted? })`
— no new loader. Recurring rows appear automatically (generation is triggered by
manager surfaces and `POST /api/tasks/recur`; a rep read never creates work for
others). New `UnifiedTask` fields: `quantityTarget`, `quantityCompleted`,
`reminderAt`, `recurrenceTemplateId`.

---

## 5. Measured clicks + DOM evidence

Evidence: `tests/v15-task-workspace-markup.test.ts` server-renders the real
components and pins the selectors. Full rendered row markup is reproduced
below (from `renderToStaticMarkup`, no mocks beyond `next/navigation`).

**Assign task — 2 clicks** (employee preselected, type title, save):

```html
<button …>Assign task</button>          <!-- click 1: opens composer -->
<input … placeholder="What should they do?" />
<select …><!-- employee preselected from defaultAssigneeId --></select>
<button …>Assign</button>               <!-- click 2: save -->
```

Composer DOM (`AssignTaskDialog`, `multiple`): employee checkboxes,
`Quantity target`, `Follow-up reminder`, `Repeat` (`Does not repeat` / `Daily` /
`Weekdays`), `Also save as reusable template`. +1 click if changing assignee.

**Reassign — 2 clicks, inline, no drawer/navigation**:

```html
<select aria-label="Assignee for Send onboarding summary">
  <option value="rep-a" selected>Madiha</option>
  <option value="rep-b">Dawood</option>
</select>
```

Click the selector (1), choose the rep (2). `PATCH /api/tasks/[id]
{ action:'edit', assigneeRepId }` → `TASK_REASSIGNED` + notifications.

**Bulk edit — 3 clicks with select-all** (5 clicks for 3 individual rows):

```html
<input type="checkbox" aria-label="Select all assigned tasks"/>
<button …>Apply</button>
```

Select rows (1 with select-all, or N), set assignee/priority/status/due/target
(1), Apply (1). `POST /api/tasks/bulk`.

Rendered row evidence:

```html
<select aria-label="Assignee for Send onboarding summary">…</select>
<select aria-label="Priority for Send onboarding summary">…</select>
<input aria-label="Quantity target for Send onboarding summary" value="5"/>
<input aria-label="Due date for Send onboarding summary" value="2026-12-23"/>
<select aria-label="Status for Send onboarding summary">…</select>
<button>Duplicate</button>
<span…>Recurring</span>
<p…>Reminder Dec 22, 3:00 PM</p>
```

Live screenshots still need a running stack with the migration applied; the
markup above is the DOM contract.

---

## 6. Tests

`tests/v15-task-assignment.test.ts` (21 tests) — recurrence key stability,
weekend skip, unique index, materialize pre-check + race skip, target edits
preserve completed work, progress cap, bulk routing/cap, reassignment audit,
duplication audit, lifecycle edits, permissions.

`tests/v15-task-workspace-markup.test.ts` (4 tests) — rendered DOM selectors.

Existing regressions re-run: `unified-tasks`, `task-execution-contracts`,
`task-ux-contracts`, `daily-actions-contracts`, `v101-daily-ops` → 101 passed.

`pnpm exec tsc --noEmit` clean; changed files eslint 0 errors (4 pre-existing
warnings in unchanged effect patterns).

---

## 7. Migration

`supabase/migrations/20261222000000_v15_unified_task_assignment.sql` —
additive columns on `assigned_tasks`, new `task_templates` table + RLS,
unique recurrence index, reminder index, 5 new `task_events` types. Apply
before enabling; no existing row is rewritten.

## 8. Integration notes / blockers

- **Agent 2**: embed `TaskWorkspaceView` or `TaskAssignmentTable` (props above).
  `now={Date.now()}` is the existing pattern in this repo (eslint purity
  warning, not an error).
- **Agent 6**: no loader change; consume new `UnifiedTask` fields.
- **Agent 1 (IA)**: `/tasks` remains the task surface; no redirect changes
  needed. `/team/tasks` already redirects to `/tasks`.
- **Activation**: apply the migration; `assignedTasks` capability already
  covers the table.
- **Recurring generation is manager-triggered** (`/tasks` page load and
  `POST /api/tasks/recur`). A rep read never generates work for others.
- **No live browser screenshots** captured in this worktree (no running
  stack/DB); DOM markup evidence is pinned by tests. Agent 8/design can attach
  screenshots from a running environment.
- `loadUnifiedTasks` performs an idempotent write for managers only; this is
  deliberate so Today/Team/Rep share one occurrence set.
