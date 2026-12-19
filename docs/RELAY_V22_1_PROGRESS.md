# RELAY V22.1 — Operating Experience: verified progress

**Date:** 2026-12-19
**Baseline:** `main` = production = `3ebbb15f5d6ea22822984108ef34ba905e86d420`
(reported certified `93ecafc2` is four commits behind; `/api/version.sha` confirmed `3ebbb15f`).
**Scope of this batch:** confirmed defects only. The full IA/Today/360 programme is
not complete — see §5.

## 1. Verified facts

- Production reports the same SHA as local `main`; no drift.
- The two supplied screenshots contain strings (`Search or select a profile`,
  `Sales workspace`, `Team working`, `Needs your decision`) that exist in **no
  ref** of this repository (`git log --all -S` empty, filesystem search empty).
  They are treated as target direction for §1/§2, not literal production captures.
- Local fixture database (Postgres `:5433`) and the `scripts/qa/v212-closure-journeys.mjs`
  harness pattern were used for browser evidence.

## 2. Defects fixed

| # | Defect | Root cause | Fix |
|---|---|---|---|
| 1 | Today "Yesterday"/"Today" showed today's snapshot | client sent `date=<today>` with every range change; server let an explicit date win | `resolveOwnerTodaySnapshotDate` is the one authority; range selection sends no date, calendar selection clears the range |
| 2 | Date input ceiling was UTC | `max={new Date(now).toISOString().slice(0,10)}` | org-local `max` from `Asia/Karachi` policy |
| 3 | Activity hour drill-down mixed 6 prior days into "today" | filter compared local hour only | compare the event's organisation business date |
| 4 | Leave/offline/check-out invisible on Today | availability collapsed to `AVAILABLE`/`UNAVAILABLE` | canonical state passed through; presence vocabulary distinguishes Working / Checked in / Recently active / On leave / Unavailable / Not scheduled / Checked out / No activity recorded |
| 5 | Manager Complete returned 403 | `completeAssignedTask` omitted `isManager` while the edit writer allowed it | permission parity |
| 6 | Task drawer kept stale inputs and history after save | local state initialized once; events fetched once per id | sync on `updatedAt`; refetch events on `updatedAt` |
| 7 | Team duplicate dropped job link and quantity target | quick-create copied a subset of fields | duplicate copies `lead_id`, `job_id`, `quantity_target` through the canonical writer |
| 8 | Drawer hid channel and job relations | mapper discarded `job_id` / never set `channel` | `UnifiedTask.jobId`, `channel` enriched from `revenue_identities`; drawer shows Channel + Job links |
| 9 | Drawer had no Edit action | only inline table edits existed | drawer Edit (title / what-to-do / priority) through `PATCH action:"edit"` |
| 10 | Sidebar repeated a channel once per profile and had no search | flat per-identity list | `groupWorkspaceNavItems`: one row per channel, accounts nested; searchable, capped with "Show more" |
| 11 | Coverage matrix rendered by default on Team | unconditional `<ProfileCoverageMap>` | collapsed behind an explicit toggle; "Open" renamed "Manage" |
| 12 | Competing denominators unlabelled (875 vs 885 class) | personal allocations vs lane-once org units share a strip | labels + definitions now name the population and the full-plan coverage denominator |

## 3. Evidence

- `tsc --noEmit`: clean. ESLint: 0 errors (3 pre-existing hook warnings).
- Focused unit suites: 242 tests passed across nav/team/task/clock/contract files
  (`tests/workspace-nav`, `relay-shell-nav`, `manager-home`, `manager-presence`,
  `owner-today-range`, `task-map-relations`, `task-execution-contracts`,
  `qa-org-clock*`, `team-command-center`, `admin-team-command`,
  `team-operating-contracts`, product contracts).
- Browser (`scripts/qa/v221-verify.mjs`, real build on `:3231`, fixture DB):
  - baseline business date `2026-12-19` → Period=Yesterday → `2026-12-18`,
    `range=yesterday` with **no** stale `date`;
  - Next-day returns to `2026-12-19` with an explicit date and clears the range;
  - Period=Today clears a stale explicit date;
  - sidebar groups channels (`Email`, `LinkedIn`, custom `System`) and search
    narrows the account list;
  - task drawer exposes Edit, Channel and Job; Edit opens title/description/priority;
  - `/team` renders the directory with the coverage matrix collapsed.
- Screenshots: `qa-artifacts/v221/01…07`.

## 4. Acceptance items still open

- Sales channel-level navigation (Overview / LinkedIn / Upwork / Email /
  Direct Apply / Optimization / additional enabled channels) is **not**
  implemented. Channels are grouped in the sidebar and `/admin/channels`
  configures them, but there is no Sales overview route and the migration's
  `execution_channels.template` check excludes the researched library templates,
  so "additional enabled channels" cannot be provisioned without a schema change
  plus route mapping decisions.
- Today is still the dense executive composition: redundant counters, hourly
  chart and commercial panel remain; the four-signal simplification is not done.
- Attention rows still deep-link to filtered lists, not exact records, and lack
  resolve/reschedule/reassign/cancel actions.
- Historical reads that are still now-based: inbox counts, commitments,
  unassigned tasks, assigned-task list, commercial window.
- Employee 360 keeps seven top-level tabs (messages/quality/schedule not folded
  into Overview/Work/Profiles/Performance).
- Profile "Update intelligence" is not yet on every profile view; paste support
  differs between the two enrichment UIs; apply propagation misses lead
  intelligence caches.
- Per-channel individual performance view and per-record drill-downs are weak.
- No automated test asserts the rendered sidebar grouping (component not unit
  tested); the browser journey covers it.

## 5. Release status

Code is committed locally on `main`. It is **not pushed**: pushing to `main`
triggers the automatic CI-gated production deploy, and this batch is a partial
delivery of a larger approved mission. Owner release authorization is the
blocker.

**Local release SHA:** `5ac8f975` (`fix(relay): V22.1 operating-experience correctness batch`), on `main`, one commit above `3ebbb15f`. Not pushed.
