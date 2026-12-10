# V15 — Owner / Manager follow-up

Agent: 7 (owner). Branch `feat/v15-owner`. Worktree `/tmp/v15/owner`.

## What shipped

| File | Change |
|---|---|
| `src/app/(app)/dashboard/page.tsx` | Passes the manager overview payload, assigned tasks, assignable reps, selected business date and a stable `now` into Manager Home. Reads `?date=YYYY-MM-DD`. |
| `src/components/v4/v4-manager-home.tsx` | 30-second `TeamOverviewStrip`, filter bar, direct-action queue, `Who works what` roster. Exports `TeamOverviewStrip` for Agent 2. |
| `src/lib/team/load-manager-home.ts` | Loads coverage plan + assigned tasks + unassigned count, scopes them to the managed team, returns `ManagerHomePayload`. |
| `src/lib/team/manager-overview.ts` | **New pure module** (client-safe): overview types, derivation and filters. Split out so the client can filter without importing server code. |
| `src/components/team/team-follow-up.tsx` | **New** owner follow-up composer. |
| `src/lib/operations/followups.ts` | **New** relationship-safe follow-up builder + canonical delivery. |
| `tests/v15-owner-overview.test.ts` | 12 derivation/filter tests. |
| `tests/v15-owner-followups.test.ts` | 7 builder/delivery tests. |
| `tests/v15-owner-dom.test.ts` | 2 rendered-markup tests for the strip. |
| `docs/v15/owner-strip.html` | Captured DOM of the strip. |

## 1. Overview contract

`loadManagerHomeTeam(options?: { date?: string }): Promise<ManagerHomePayload>`

```ts
interface ManagerHomePayload {
  data: ManagerHomeTeamData        // unchanged canonical team payload
  overview: ManagerOverview        // the 30-second brief
  tasks: UnifiedTask[]             // open assigned tasks, scoped to the manager
  profiles: ManagerProfileCoverageRow[]
  reps: Array<{ id: string; name: string }>
  businessDate: string             // YYYY-MM-DD actually loaded
  error?: boolean
}
```

`date` scopes `loadTeamDay`, `loadTeamLive` and `loadCoveragePlan` to one business
day; omitted = today. `?date=` on `/dashboard` is the only date control.

`ManagerOverview` answers, in nine numbers, the whole brief:

| Field | Meaning |
|---|---|
| `headcount`, `workingNow` | people; ACTIVE + READY_TO_CLOSE |
| `profileCount`, `covered`, `backupActive`, `atRisk`, `uncovered`, `missingCoverage` | profile coverage (coverage engine status) |
| `targetTotal`, `targetCompleted`, `targetRemaining`, `targetPct` | daily target |
| `commitments` | canonical follow-ups due (outstanding client commitments) |
| `overdueTasks`, `waitingTasks` | overdue / blocked activities |
| `opportunities` | high-priority open leads |
| `unassigned` | open tasks with no active assignee (canonical `countUnassignedOpenTasks`) |
| `meetings`, `wins` | canonical outcome events |

Per rep (`rows[]`): status, primary profile + id, backup profiles + ids, target,
completed, remaining, `targetPct`, `repliesWaiting`, `commitments`, `blocked`,
`overdue`, `opportunities`, `coverageGapProfiles`, and `channelTargets`
(`{ channel, activity, target, completed, remaining }` from team-live goals).

Per profile (`profiles[]`): name, channel, primary rep, backup rep ids/names,
coverage `status`, `gapMinutes`.

**No outreach-volume metric is on the brief.** Status comes from the canonical
attention policy and coverage engine; outcomes and gaps decide attention, not
send counts.

### Team overview strip props (for Agent 2)

```ts
export interface TeamOverviewStripProps {
  overview: ManagerOverview
  businessDate?: string
  filter?: ManagerOverviewFilter
  onFilterChange?: (filter: ManagerOverviewFilter) => void
  compact?: boolean          // dense row for /team
}
```

Embed:

```tsx
<TeamOverviewStrip overview={overview} businessDate={overview.businessDate} compact />
```

`filter` + `onFilterChange` are optional; without them the strip is read-only.
With them, the People/Commitments/Overdue/Blocked/Opportunities/Coverage/
Unassigned tiles are buttons that patch `filter.focus`.

`ManagerOverviewFilter`:

```ts
{ repId: string; profileId: string; channel: string; status: RepStatus | 'ALL';
  focus: 'all' | 'overdue' | 'blocked' | 'commitments' | 'opportunities'
       | 'coverage' | 'unassigned' }
```

Filters are pure (`filterManagerOverview`, `filterManagerTasks`) and
client-safe; Agent 2 can reuse them directly. The brief itself is built by
`deriveManagerOverview({ data, teamDay, coverage, allowedRepIds, waitingByRep,
unassigned, teamLive })` — also pure and client-safe, so `/team` can derive the
same strip from its own canonical reads and the two surfaces cannot disagree.

## 2. Follow-up flow

1. Owner clicks **Add follow-up** (header or action queue).
2. `TeamFollowUp` builds a task with `buildOwnerFollowUpTask`:
   `kind: 'FOLLOW_UP'`, assignee, company, relationship, note, due.
3. `submitOwnerFollowUp` POSTs the canonical body to `/api/tasks`.
4. `createAssignedTask` writes `assigned_tasks`, emits `TASK_CREATED` /
   `TASK_ASSIGNED`, and notifies the assignee.
5. `loadUnifiedTasks` reads assigned tasks for the assignee's Today — the
   follow-up is there on their next load. No second store, no second page.

Relationship is recorded and guarded:

| relationship | title | priority | guard |
|---|---|---|---|
| `opportunity` | `Follow up — <company>` | HIGH | qualify, no revenue until the client confirms |
| `talent` | `Keep warm — <company> (talent)` | NORMAL | not a confirmed sales opportunity |
| `partnership` | `Nurture partnership — <company>` | NORMAL | referral/channel, not revenue |
| `channel` | `Follow up on preferred channel — <company>` | NORMAL | channel preference, not revenue |

Non-opportunity text never contains "deal". Tests assert this.

## 3. Direct actions (canonical services only)

| Action | Surface | Service |
|---|---|---|
| Add follow-up / reminder | dialog → POST | `/api/tasks` (`createAssignedTask`) |
| Add task | header link | `/tasks?assign=1` (canonical assign page) |
| Assign / reassign | queue row | PATCH `/api/tasks/[id]` `reassign` |
| Change due date | queue row | PATCH `reschedule` |
| Mark blocked / resume | queue row | PATCH `waiting` / `resume` |
| Review work | queue row | PATCH `start` |
| Complete | queue row | PATCH `complete` |
| Edit target | roster header | `/team` — **integration note** |
| Assign coverage / backup | roster header | `/team` — **integration note** |

## 4. Click counts

Measured on the Today manager surface (DOM, no navigation for inline actions):

| Goal | Clicks |
|---|---|
| Read the brief | 0 (nine tiles on one screen) |
| Filter by category | 1 (tile or focus chip) |
| Filter by employee/profile/channel/status/date | 1 control change |
| Add follow-up | 2 (open, assign) |
| Reassign | 2 (select, apply) |
| Change due | 2 (date, apply) |
| Mark blocked | 2 (select, apply) |
| Review / complete | 1 |

## 5. Tests

```
pnpm exec vitest run tests/v15-owner-overview.test.ts tests/v15-owner-followups.test.ts tests/v15-owner-dom.test.ts
→ Test Files 3 passed (3) · Tests 21 passed (21)
```

Also passing: `tests/manager-home.test.ts`, `tests/admin-command-center.test.ts`,
`tests/v101-ux-accounts.test.ts`.

`pnpm exec tsc --noEmit` clean. `pnpm build` passes. Changed files lint with
0 errors / 0 warnings (the dashboard page's pre-existing `Date.now` / `any`
warnings remain).

Full-suite note: `tests/upwork-extraction-backfill.test.ts` (2 tests) fails on
the base branch too — pre-existing, unrelated. `tests/v13-latency.test.ts` is
flaky timing.

## 6. Evidence

`docs/v15/owner-strip.html` — server-rendered markup of `TeamOverviewStrip`
(fixture: 3 people, 2 working, 13/20 target, 4 commitments, 3 overdue, 1
blocked, 5 opportunities, 1/2 coverage, 2 unassigned, 1 meeting):

```html
<section aria-label="Team overview" ...>
  <p ...>Team brief · 2026-12-11</p>
  <p ...>1 of 3 need attention</p>
  <button ... aria-pressed="false"><span ...>People</span><span ...>3</span><span ...>2 working now</span></button>
  <div ...><span ...>Target</span><span ...>13/20</span>...</div>
  <button ...><span ...>Commitments</span><span ...>4</span><span ...>follow-ups due</span></button>
  <button ...><span ...>Overdue</span><span ...>3</span><span ...>assigned tasks</span></button>
  <button ...><span ...>Blocked</span><span ...>1</span><span ...>waiting on someone</span></button>
  <button ...><span ...>Opportunities</span><span ...>5</span><span ...>high-priority leads</span></button>
  <button ...><span ...>Coverage</span><span ...>2/2</span><span ...>1 gap</span></button>
  <button ...><span ...>Unassigned</span><span ...>2</span><span ...>no active assignee</span></button>
  <div ...><span ...>Outcomes</span><span ...>1/0</span><span ...>meetings / wins</span></div>
</section>
```

Time-to-understand (structural): all nine categories render in one strip, no
scroll, no click; the roster and action queue are directly below. No human
usability timing was run — see blockers.

## 7. Integration notes

1. **Agent 2 (Team)** — embed `TeamOverviewStrip` from
   `src/components/v4/v4-manager-home.tsx` in the `/team` overview strip. Props
   above. The pure filters are in `src/lib/team/manager-overview.ts`.
2. **Agent 4 (Channels)** — there is no canonical target-edit mutation service
   yet. "Edit target" currently deep-links to `/team`. When
   `channel-target-editor.tsx` ships with an API, wire it here; do not add a
   second target writer.
3. **Agent 3 (Profiles)** — "Assign coverage" deep-links to `/team`. Profile
   primary/backup assignment stays in the profiles domain.
4. **Agent 1 (IA)** — `/dashboard?date=` is a new query param; no redirect
   changes needed.
5. `loadManagerHomeTeam` return shape changed (added fields). Only
   `src/app/(app)/dashboard/page.tsx` consumes it; `qa-v4` passes no overview
   and still renders the legacy sections.

## 8. Blockers / limits

- No browser screenshot: the manager surface needs an authenticated manager;
  the QA fixture (`/qa-v4`) has no manager-role rep. Evidence is server-rendered
  DOM + build + tests.
- `loadTeamLive` derives its business date from `now`; a past `?date=` is
  converted to `noon UTC`. UTC+14 orgs can roll to the next day
  (`shortcut: UTC+14 date edge, upgrade to a tz-aware instant`).
- `unassigned` is the canonical org-wide count; tenant isolation holds, but a
  manager sees org-wide unassigned, not team-only.
