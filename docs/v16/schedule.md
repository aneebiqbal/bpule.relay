# V16 — Schedule workstream evidence

Agent: 2 (schedule) · Branch `feat/v16-schedule` · Worktree `/tmp/v16/schedule`

## 1. Schema decision

**New table: `schedule_overrides`** — migration
`supabase/migrations/20261225000000_v16_schedule_overrides.sql`.

```sql
create table schedule_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  revenue_identity_id uuid not null references revenue_identities(id) on delete cascade,
  activity_type text not null,
  effective_from date not null,
  effective_until date,          -- NULL = open-ended
  target_count integer check (target_count is null or target_count > 0),
  reason text,
  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint so_window_order check (effective_until is null or effective_until >= effective_from)
);
unique (organization_id, revenue_identity_id, activity_type, effective_from);
index  (organization_id, revenue_identity_id, effective_from);
```

RLS copies `daily_target_plans`: select for admins or an active covered operator of
the lane's profile; insert/update/delete admin-only, always org-scoped.

### Why this table is necessary

* `daily_target_plans.target_count` is `not null check (target_count > 0)`, so a
  **pause** (no requirement that day) cannot be a plan row.
* A **one-day exception** cannot replace the effective plan without rewriting the
  plan's history (`daily_accountability` and completed work must never change).
* `TargetOverride` (`src/lib/targets/schedule.ts`) is therefore a *dated intent*
  layered on top of the effective plan; `resolveLaneSchedule` already implements
  precedence **override → effective plan → none**. This table is that intent,
  stored durably.
* A future-dated change needs no new plan machinery: store a row whose
  `effective_from` is the future date. Reads only apply a row inside its window,
  so earlier dates are untouched.
* **Resume dates**: a pause is a set of consecutive rows (`pauseLane()` builds
  them); the resume date is the first date with no row. Spans are also supported
  (`effective_until`), but the canonical writer stores one row per business date.

### What deliberately did NOT get a second store

* **Working-day schedules** — already durable in `organization_operating_policy`
  (`OperatingPolicy.workingDays`, `src/lib/org-clock/policy.ts`). No change.
* **Holidays** — already durable on `organizations.holidays`
  (`Array<{ date, label }>`), the org-wide non-working calendar. No change.
* **Employee leave** — already durable per-rep in `rep_availability`
  (`state ON_LEAVE / UNAVAILABLE`, with `effective_from` / `effective_until`,
  written by `setRepAvailability`). No change.
* **Future effective dates / target changes** — already representable through
  `daily_target_plans.effective_from` / `effective_until` / `active`; overrides
  cover future-dated requirement changes without touching plan history.

## 2. API contract (explicit JSON)

### `POST /api/admin/work-setup`

Request gains an optional `overrides` array. Omitted = existing overrides are
left untouched; supplied (including `[]`) = full replace for this identity.

```jsonc
{
  "identityId": "uuid",
  "primaryRepId": "uuid",
  "operators": [{ "repId": "uuid", "priority": 1 }],
  "backups": [],
  "targets": [{ "activityType": "dm", "targetCount": 30 }],
  "allocations": [{ "activityType": "dm", "repId": "uuid", "targetCount": 8 }],
  "expectedRevision": "…",
  "overrides": [
    { "activityType": "dm", "date": "2026-12-25", "targetCount": null, "reason": "holiday" },
    { "activityType": "dm", "date": "2026-12-26", "targetCount": 7, "reason": "event" }
  ]
}
```

* `targetCount: null` → **pause** (no expectation that day).
* `targetCount: <positive int>` → **one-day exception**.
* `date` must be `YYYY-MM-DD`; duplicate `(activityType, date)` is rejected.
* Validation happens before any write; a rejection rolls the whole transaction
  back (seats, targets, allocations, overrides, audit).

Response (unchanged shape plus nothing new):

```jsonc
{ "ok": true, "identityId": "…", "profileId": "…", "primaryRepId": "…",
  "operatorIds": [], "backupIds": [], "targetsWritten": 1, "allocationsWritten": 1 }
```

`409 CONFLICT` still returns `{ error, code, revision, current }`, where
`current` is the freshly loaded row and now carries `overrides`.

### `GET /api/admin/work-setup`

Each row in `payload.rows[]` gains:

```jsonc
{
  "identityId": "uuid",
  "requirement": 7,
  "lanes": [ { "activityType": "dm", "targetCount": 7, "override": { … } } ],
  "overrides": [
    { "activityType": "dm", "date": "2026-12-25", "targetCount": null, "reason": "holiday" },
    { "activityType": "dm", "date": "2026-12-26", "targetCount": 7 }
  ]
}
```

`overrides` is **all stored intents for the identity, including future dates**,
so the editor round-trips exactly what it saved. Today's resolved lane counts
already reflect the override (a paused lane contributes 0).

### `POST /api/tasks/templates/[id]/copy`

```jsonc
// request
{ "targetProfileId": "uuid" }

// 201 response
{ "template": { "id": "new-uuid", "profile_id": "target-uuid", "revenue_identity_id": null, … } }
```

Copies the template **shape only** (`name`, `kind`, `title`, `description`,
`priority`, `quantity_target`, `recurrence`, `assignee_rep_ids`,
`due_offset_days`). It sets `profile_id = targetProfileId`, clears
`revenue_identity_id` / `lead_id` (they belong to the source profile), and never
touches `assigned_tasks`. A fresh template id means a fresh
`<templateId>:<businessDate>:<repId>` recurrence identity, so recurring
generation stays idempotent and can never collide with the source's occurrences.

## 3. Where the resolution lives

| Surface | File | Behaviour |
|---|---|---|
| Work Setup editor | `src/app/api/admin/work-setup/route.ts` | parses/persists `overrides` |
| Canonical write | `src/lib/operations/work-setup-write.ts` | transactional replace + revision |
| Canonical read | `src/lib/operations/work-setup.ts` | returns stored overrides |
| Ledger / Team Today / Rep Today | `src/lib/execution/accountability.ts` | merges overrides into every lane |
| Plan progress | `src/lib/targets/load-plan-progress.ts`, `plan-model.ts` | same merge, exposes `lane.override` |

A paused lane contributes 0 to `tracked` / `requirement` / `assigned` and its
allocations are inert; an exception replaces only that day's count.
`daily_accountability` is never rewritten; a change affects only the dates it
names.

## 4. Tests

`tests/v16-schedule-overrides.test.ts` — 18 tests, all passing:

* resolution precedence: pause over plan, exception as that day's count;
* no leak into adjacent dates; future-dated plan change leaves earlier days alone;
* writer: per-date rows, idempotent re-save, `[]` clears, omitted untouched,
  duplicate rejected with full rollback, revision changes;
* canonical reads: pause zeroes tracked/requirement/assigned and marks
  `lane.override`; exception swaps the count; a later-dated override is ignored;
  plan-progress agrees with the ledger;
* payload round-trip; template copy shape + no task copy; recurrence key stable.

Regression set run: `work-setup-transaction`, `work-setup-accounting-rules`,
`work-setup-hardening`, `targets-missing-add`, `plan-allocations`,
`v15-channel-target-math`, `accounting-population-consistency`,
`capacity-projection`, `v15-task-assignment`, `qa-scheduler-idempotency`
→ 11 files, 112 tests passed.

Measured gates: `pnpm exec tsc --noEmit` clean · `eslint` on changed files
0 errors · `pnpm build` green (Next 16.3.4).

## 5. Integration notes for the orchestrator

1. **`src/lib/operations/work-setup.ts` is outside WS2's ownership matrix** but
   is the GET side of the route WS2 owns; it was edited additively (new
   `WorkSetupRow.overrides`, extra read, revision subquery). No behaviour removed.
2. **`tests/work-setup-transaction.test.ts`** gained one seed line
   (`schedule_overrides: []`) because the fake lazily materialises tables and the
   exact-JSON snapshot otherwise sees a new empty table. Test logic unchanged.
3. **`src/lib/tasks/assignment.ts` was not touched** (WS3-owned).
   `src/lib/tasks/template-copy.ts` is self-contained and only imports exported
   types; the manager check is duplicated in one line rather than exporting a
   private helper from WS3's file.
4. **`node_modules` is a symlink out of the worktree**, which Turbopack rejects.
   For verification it was replaced with a real copy of the main repo's
   `node_modules`; restore the symlink before finishing if desired. This is an
   environment artifact, not a code issue.
5. Pre-migration databases degrade safely: the plan/accountability readers ignore
   a missing `schedule_overrides` relation; revision SQL guards with
   `to_regclass('public.schedule_overrides')`.
6. Holidays/leave need no new table (see §1). If the acceptance map expects
   holiday *exclusion* from `isOrgWorkingDay`, that is an `org-clock` change and
   belongs to an integration note, not this workstream.

## 6. Blockers

None for this workstream. Build verification required the `node_modules` copy
described in §5.4.
