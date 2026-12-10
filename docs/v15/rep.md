# V15 — Rep daily workspace (Agent 6)

Branch `feat/v15-rep`. Scope: `src/app/(app)/rep/**`, `src/app/(app)/performance/**`,
`src/lib/rep-day/**`, `src/lib/rep-home/**`, `src/components/v4/v4-rep-home.tsx`.

## 1. The rep surface contract

On login a rep lands on `/dashboard` and the first panel is **Today's surface —
eight things that matter**. Every element is derived from canonical data; none
is invented by the page.

| # | Element | Canonical source | Deep link |
|---|---|---|---|
| 1 | Assigned profiles | `profilesToday` (targets + `daily_accountability`) | `/team/profiles` |
| 2 | Assigned channels | `identities` (`revenue_identities` + plans) | `/workspace/<identity>` |
| 3 | Today's targets | `rep_day.commitments` / `targetSummary` | `/dashboard#targets` |
| 4 | Completed activities | `action_events` + `task_events` (`loadTimeline`); manual via `daily_accountability` | `/reports/activity` |
| 5 | Remaining work | unified tasks + `day` Inbox truth + `targetSummary` | `/tasks?view=today` |
| 6 | Important client replies | open `REPLY` unified tasks | `/chats?lead=<id>&view=waiting_me` |
| 7 | Overdue tasks | overdue unified tasks (assigned + derived) | `/tasks?view=overdue` |
| 8 | Commercial opportunities | `v9` dossiers + derived opportunity tasks | `/opportunities` / Prepare surface |

Each task row carries **one obvious next action**: `Open job`, `Reply`,
`Follow up`, `Coordinate`, `Prepare`, `Mark done`, or `Open`.

The surface is a pure projection: `deriveRepDailySurface()` in
`src/lib/rep-day/surface.ts`. No I/O, no clock, no second score.

## 2. Deep links

`repTaskDeepLink()` routes a task to its canonical surface:

| Task | Destination |
|---|---|
| Upwork | `/upwork/<job>` — the job workspace |
| LinkedIn / conversation (reply, first message, follow-up) | `/chats?lead=<leadId>&view=waiting_me` (or `view=followups`) |
| Commercial opportunity | `prepare: true` — the primary action opens the existing inline **Prepare** surface; the row links to `/opportunities/<id>` or `/leads/<id>` |
| Assigned task | `/tasks?task=assigned:<id>` |

Commercial opportunities keep the V14.2 relationship types. `relationshipForLead()`
maps the six recovered dossiers (`V142_DOSSIERS`) to **Talent relationship**,
**Partnership / referral channel**, **Channel preference** or **Potential
purchasing opportunity** — never a confirmed deal. Dossiers and derived tasks
outside the six are labelled **Unqualified**.

## 3. One contextual completion action

`src/components/rep/rep-completion-button.tsx` is the single control. It is
rendered in one place per task and routed by `repCompletionForTask()` /
`repCompletionForTarget()`:

| Work | Endpoint | Canonical write |
|---|---|---|
| Assigned task | `PATCH /api/tasks/<id>` `{action:'complete'}` | `task_events` (`TASK_COMPLETED`) |
| Target lane | `POST /api/accountability/event` `{revenueIdentityId, activityType, sourceEventId}` | `action_events` + `daily_accountability` via `record_activity_event` |

Derived work (replies, follow-ups, outreach) offers **no** manual completion —
the send itself is the system record. `sourceEventId` makes each manual credit
exactly-once; the UI supplies a fresh key per click so a rep can log several
legitimate completions.

**Manual vs system** is explicit: the Completed activities cell reads
`N manual · M system`, and `loadRepCompletedActivities()` labels `action_events`
/ `task_events` as `system` and non-system `daily_accountability` credits as
`manual`.

## 4. Files changed

- `src/lib/rep-day/surface.ts` (new) — eight-element derivation, deep links,
  completion descriptors, relationship labels.
- `src/lib/rep-day/completed-activities.ts` (new) — manual vs system loader
  (integration point for Agent 7).
- `src/lib/rep-home/rep-workspace-data.ts` — optional `completedActivities`
  field (backward compatible; the surface falls back to `activity`).
- `src/components/rep/rep-today-surface.tsx` (new) — the eight cells + replies /
  overdue / opportunities lists.
- `src/components/rep/rep-completion-button.tsx` (new) — one completion control.
- `src/components/v4/v4-rep-home.tsx` — renders the surface, deep links the
  ranked rows and task rows, adds `Mark done` and `Log a completion`, opens the
  Prepare surface in place for commercial work.
- `tests/rep-day-surface.test.ts` (new, 16 tests).
- `tests/v10-execution-ui.test.ts` — primary-action assertion updated from
  `router.push(action.destination)` to `router.push(link.href)` (the deep link).

## 5. Tests

```
npx vitest run tests/rep-day-surface.test.ts      → 16 passed
npx vitest run tests/rep-home*.test.ts tests/v142-today-*.test.ts
  tests/daily-actions-contracts.test.ts
  tests/qa-rep-day-pacing.test.ts tests/qa-rep-day-state-machine.test.ts
                                                   → 129 passed
npx vitest run tests/execution-truth-parity-contracts.test.ts
  tests/qa-today-single-source.test.ts tests/relay-ux-2026-10-25.test.ts
  tests/rep-cockpit-parity.test.ts tests/v10-execution-ui.test.ts
  tests/v141-today-priority.test.ts tests/v3/preview-runtime-defects.test.ts
  tests/v9-today-queue.test.ts                     → 85 passed
```

`npx tsc --noEmit -p tsconfig.json` clean. `eslint` 0 errors on changed files
(remaining warnings are pre-existing: `now ?? Date.now()` on
`UpworkRepHomeSummary`, `teamMembers?: any[]`).

## 6. Evidence

### DOM (server render, real `V4RepHome`)

The eight cells and the scoped conversation link, from
`renderToStaticMarkup(<V4RepHome …/>)`:

```html
<section aria-label="Today's surface">
  <h2>Eight things that matter</h2>
  <a href="/team/profiles">Assigned profiles <span>0</span></a>
  <a href="/team/profiles">Assigned channels <span>1</span></a>
  <a href="/dashboard#targets">Today's targets <span>2/5</span> · 40% complete</a>
  <a href="/reports/activity">Completed activities <span>1</span> · 0 manual · 1 system</a>
  <a href="/tasks?view=today">Remaining work <span>4</span></a>
  <a href="/chats?view=waiting_me">Client replies <span>1</span> waiting on you</a>
  <a href="/tasks?view=overdue">Overdue tasks <span>0</span></a>
  <a href="/opportunities">Opportunities <span>1</span> need action</a>
  …
  <a href="/chats?lead=lead-1&view=waiting_me">Reply</a>
  <a href="/opportunities/d-1">Prepare</a>
</section>
```

The ranked row for the same reply links to
`/chats?lead=lead-1&view=waiting_me` (was `/leads/lead-1?tab=conversation`);
the assigned task row links to `/tasks?task=assigned:task-1` and carries a
single **Mark done** control.

### Measured time-to-first-action

- Eight-element derivation: **0.016 ms average** (5,000 iterations, 40 unified
  tasks, 8 channel identities, 20 timeline rows, 6 dossiers) — measured with
  `tsx` against `deriveRepDailySurface`.
- Login → first action: the surface is in the first SSR payload, so the rep
  reads all eight elements with **0 clicks** and acts with **1 click**
  (cell → canonical surface, or row → `Reply` / `Open job` / `Prepare` /
  `Mark done`).
- Completion: **1 click** from the task context; no second page.

No browser run: no login credentials and the contract forbids production writes.
DOM evidence is the server render above; the assertions that produce it are in
`tests/rep-day-surface.test.ts`.

## 7. Integration notes

1. **Agent 7 (owner) — `src/app/(app)/dashboard/page.tsx`.** Call
   `loadRepCompletedActivities(client, { orgId, repId, businessDate, start, end })`
   and set `completedActivities` on the `RepWorkspaceData` it passes to
   `V4RepHome`. Without it the surface still renders, using the canonical
   timeline labelled `system` only.
2. **Agent 5 (tasks).** The completion control depends on the existing
   `PATCH /api/tasks/[id]` `{action:'complete'}` and
   `POST /api/accountability/event`. No change requested; the surface only calls
   them. `/api/accountability/event` already requires a `sourceEventId`, which
   the surface supplies.
3. **Agent 2 (Team).** `/team/profiles` is the destination for the assigned
   profiles/channels cells. No change requested.
4. **Agent 1 (IA).** `/dashboard` stays the login default; no redirect change
   needed. `/dashboard#targets` anchors to the commitments panel.

## 8. Blockers

None. The one data gap (manual completion origin) is covered by the loader in
`src/lib/rep-day/completed-activities.ts` and degrades safely until Agent 7
wires it.
