# V15 — Team workspace (`/team`)

Agent 2 (Team) deliverable. Branch `feat/v15-team`.

One consolidated workspace at `/team` with an overview strip and three tabs
(People, Profiles, Work). Every figure comes from the canonical loaders
(`loadTeamCommandCenter`, `loadCanonicalProfileAssignments`,
`loadDailyPlanProgress`, `listAssignedTaskRows`, `listDossiers`); every write
goes through the canonical services. No second task or profile store.

## Files changed

| File | Change |
|---|---|
| `src/app/(app)/team/page.tsx` | Server page now loads `loadTeamWorkspace` and renders the tabbed workspace. |
| `src/components/team/team-command-center.tsx` | Rewritten as the three-tab workspace + overview strip + inline actions + side sheets. |
| `src/components/team/team-workload-table.tsx` | Optional per-person `renderActions` column (Assign / Task / Follow-up / activate). |
| `src/components/team/assignment-drawer.tsx` | `initialSeat` + `initialPrimaryByProfile`, so a single-profile sheet is applicable as-is. |
| `src/lib/team/command-center.ts` | New pure logic: `canPerformTeamAction`, `parsePersonDraft`, `parseTaskDraft`, `reduceTaskSelection`, `buildTeamOverview`. |
| `src/lib/team/load-command-center.ts` | New `loadTeamWorkspace`: command center + profile rows + task rows + overview + permissions in one request. |
| `src/app/api/team/people/route.ts` | Invite / role / activate-deactivate. |
| `src/app/api/team/profiles/route.ts` | Compact profile create (name, role, company, URL, primary, backups). |
| `src/app/api/team/profiles/[profileId]/channels/route.ts` | Add a channel identity to a profile and staff it. |
| `src/app/api/team/tasks/route.ts` | Quick create for one or many assignees; duplicate with a 5-minute duplicate guard. |
| `src/app/api/team/tasks/[id]/route.ts` | Inline edit (assignee, due, priority, status, title, description). |
| `src/app/api/team/tasks/bulk/route.ts` | Bulk edit with per-task results. |
| `src/app/api/team/tasks/patch.ts` | Shared canonical patch writer. |
| `supabase/migrations/20261222000000_v15_team_rep_active.sql` | `reps.active` roster flag (default true). |
| `tests/team-workspace.test.ts` | 19 targeted tests for the new pure logic. |
| `tests/team-operating-contracts.test.ts` | Source-contract assertions updated to the V15 tabbed workspace. |

## Tab / action inventory

### Overview strip
Profiles covered (covered+backup / total, missing), Operators, Target today
(completed/target, remaining), Unassigned profiles, Overdue tasks, Commitments
due (follow-ups + blocked), Opportunities (open dossiers), Missing coverage.

### People
Roster row per person with role, availability, profiles, today progress,
remaining, overdue, replies, follow-ups, capacity, last activity, status.
Contextual actions: **Assign** (drawer, rep preselected), **Task** (composer,
assignee preselected), **Follow-up** (composer, kind FOLLOW_UP), **Activate /
Deactivate**. Action queue, "Who works what" matrix, and today's activity are
below the roster. One click on a rep name opens `/team/[repId]`.

### Profiles
Compact row per profile: channels, coverage chip, target/completed, inline
primary-operator select, operators, backups, inline daily-target inputs, and
per-row **Backups** (drawer) and **Add channel**. **Add profile** is one compact
form (name, professional role, company, URL, primary, backups). Channel plans
panel below.

### Work
Quick create (title, type, priority, due, profile, channel, template,
multi-assignee chips), inline edit of title/assignee/due/priority/status,
Complete / Duplicate / Remind, bulk select with assignee/due/priority/status
patch, and bulk assign. Reassign and reschedule go through
`reassignAssignedTask` / `rescheduleAssignedTask`; completion/cancel/start/
waiting/resume/reopen go through the canonical lifecycle writers, so audit
events and attribution are preserved.

## Measured click counts

Measured with headless Chromium against the local disposable database
(`relay_v15_team`, admin `admin.stg@org-a.test`), counting pointer clicks to
complete each job. Typing is not a click.

| Job | Clicks | Path |
|---|---|---|
| Add employee | 2 | `Add person` → `Send invite` |
| Create profile | 3 | `Profiles` tab → `Add profile` → `Create profile` |
| Assign profile | 4 | `Assign` → profile checkbox → primary → `Apply` |
| Assign backup | 3 | `Backups` → backup checkbox → `Apply` (primary prefilled) |
| Add channel | 2 | `Add channel` → `Add channel` |
| Change daily target | 2 | focus target → commit (blur) |
| Assign task | 2 | row `Task` → `Assign` (assignee preselected) |
| Reassign task | 1 | assignee select in Work |
| Check progress | 1 | rep name → `/team/[repId]` |

All nine journeys returned success (`drawerClosed`, `stillOpen: false`,
`applied: true`, `composed: true`, `landedOn: /team/<repId>`).

## Tests

`pnpm exec vitest run tests/team-workspace.test.ts` — 19 tests:

- `canPerformTeamAction`: admin/owner vs manager vs capability gates; only an
  owner may grant OWNER.
- `parsePersonDraft`: normalisation, email/name/role validation, active default.
- `parseTaskDraft`: multi-assignee dedupe, title/kind/priority/due validation.
- `reduceTaskSelection`: toggle/set/clear/patch, patch survives toggle, set dedupes.
- `buildTeamOverview`: coverage, targets, blocked, commitments, opportunities.

`tests/team-operating-contracts.test.ts`, `tests/team-command-center.test.ts`,
`tests/admin-team-command.test.ts`, `tests/team-profiles.test.ts`,
`tests/team-live.test.ts`, `tests/team-interventions.test.ts` — 76 passed total.
`pnpm exec tsc --noEmit` clean; eslint 0 errors on changed files.

## Browser evidence

Screenshots (DOM + pixels, headless Chromium 1440×1000):

- `docs/v15/team-people.png` — overview strip, tabs, roster with
  Assign/Task/Follow-up/Deactivate, action queue, responsibilities, activity.
- `docs/v15/team-profiles.png` — profile directory with inline primary,
  operators/backups, daily targets, coverage chips, add channel/backups,
  channel plans.
- `docs/v15/team-work.png` — quick create (multi-assignee chips, template),
  inline-editable task table, Complete/Duplicate/Remind.

DOM snapshot at capture time:

```
overview: Profiles covered 3/4 (1 missing) · Operators 3 · Target today 0/32 ·
          Unassigned profiles 1 · Overdue tasks 0 · Commitments due 3 (0 blocked) ·
          Opportunities 0 · Missing coverage 1
tabs:     People 5 · Profiles 11 · Work 2
roster:   Assign, Task, Follow-up, Deactivate on every row
work:     V15 intro task (CUSTOM, A Manager) · Evidence task (REVIEW, A Admin)
```

## Integration notes

- **Agent 1 (IA):** `/team` keeps its route; the workspace is self-contained.
  `/team?tab=profiles|work` is honoured as the initial tab. Old action hrefs
  (`/team/<repId>?tab=work`) still resolve.
- **Agent 3 (Profiles):** `/team` renders its own compact Profiles tab and owns
  `/team/profiles/**` + `team-profiles-table.tsx` / `team-profile-detail.tsx`.
  Both read the same `profiles` / `revenue_identities` / `identity_assignments`
  rows. No store is duplicated. If Agent 3 exposes a reusable profile-row
  component, the workspace can embed it later; today it is self-contained.
- **Agent 4 (Channels):** `src/lib/targets/**` and `src/lib/coverage/**` are
  consumed read-only. Channel add uses `assignPrimaryResponsibility`; target
  edits use `PATCH /api/admin/targets/[id]`. `daily_target_plans` is the single
  target authority.
- **Agent 5 (Tasks):** `src/lib/tasks/assigned-tasks.ts` is the single writer.
  New `/api/team/tasks/**` routes call it; `/api/tasks/[id]` is untouched.
  **Gap:** canonical `assigned_tasks` has no recurrence or quantity columns, so
  the Work tab does not offer recurrence / quantity target / completion
  quantity. "Prevent duplicate recurring task generation" is handled for
  duplicates (5-minute same-title/assignee/creator guard); true recurrence
  needs a schema + generator owned by Agent 5.
- **Agent 7 (Owner):** "Add follow-up" creates a canonical `FOLLOW_UP` task via
  `/api/team/tasks`; it does not use `src/lib/operations/followups.ts`. If that
  module becomes the canonical follow-up writer, the composer should call it.
- **Auth/RLS:** people writes go to `organization_roles` / `reps`, whose RLS
  admits org admins only — the same gate as `/api/admin/invitations`. The pure
  permission function mirrors that so a disabled control and a rejected request
  agree.

## Blockers / known limits

- **Recurrence and quantity targets** are not in the canonical `assigned_tasks`
  model. Not invented here (no new columns/tables); needs Agent 5.
- **`reps.active`** is a roster flag. It is honoured by `/team`; other surfaces
  (directory, team day, coverage) do not filter on it yet, so a deactivated
  person may still appear there until those loaders adopt the column.
- **Assign backup without a primary** is blocked by the canonical
  `/api/team/assignments` contract (`primaryRepId` required). The drawer prefill
  makes the common case (existing primary) 3 clicks; a profile with no primary
  must be assigned a primary first.
- **Invite ≠ add rep:** Relay is invite-only, so "add person" and "invite user"
  are the same canonical flow (pending invitation + auth account). There is no
  separate rep-only store, which avoids duplicate reps when the invite is
  accepted.
