# Relay Workforce OS — implementation checkpoint (2026-12-17)

Scope: Team Command Center execution truth, one universal assignment drawer,
profile/channel responsibility actions, owner→rep synchronization, and the
metric-reconciliation acceptance journey. This checkpoint records only what was
implemented and browser-verified locally; production deployment is blocked on
owner permissions.

## 1. Integrated baseline

| Item | Value |
|---|---|
| Starting `main` | `06009872` |
| Integrated branch | `stab/integrated-release` → `bb21768b`, fast-forwarded into `main` |
| Integrated work | Upwork→canonical contract attribution (`bd8bd18b`), CI/release-gate restore (`cfa33728`), migration-contract rename (`1131e3c6`), isolated assignment acceptance record (`bb21768b`) |
| This increment | Team Command Center drill-down, quick-assign drawer, profile transfer, sync fixes (see §3) |

`main` remains the canonical release authority. No work is left stranded on the
side branch.

## 2. Metric reconciliation — verified numbers (local DB, real writers)

Owner assigns **Hassan** a recurring requirement on *V7 Seed Profile → LinkedIn*:
`Connections × 20/day`. Hassan then records **25** qualifying actions through
`POST /api/accountability/event` (the canonical `record_activity_event` writer;
all 25 source ids land in `daily_accountability.source_event_ids`).

| Surface | Result |
|---|---|
| Rep Dashboard `/dashboard` (Hassan) | Assigned 20 · Credited 25 · Remaining 0 · 100% |
| Team `/team` | `LinkedIn 25/20`; Completed today 37/50; segment drill-down shows lane `25/20 · done` |
| Employee 360 `/team/[repId]` | `12 / 30 today` for the existing email fixture; identities list now carries per-channel progress |
| Profile 360 `/team/profiles/<id>` | `Email 12/30` and contributor `Madiha 12` |

The pre-existing **12/30 email** fixture reconciles identically across Team,
Rep Dashboard, Employee 360 and Profile 360 (remaining 18). Over-completion
(25/20) surfaces honestly as 100% with zero remaining — no clamp, no invented
target.

Evidence: `qa-artifacts/wf-shots/` (`drawer-filled.png`, `team-segment-hassan-25.png`,
`rep-hassan-overcomplete.png`, `emp360-madiha-parity.png`, `profile360-aneeb.png`,
`team-mobile.png`, `team-dark.png`, `drawer-dark.png`). The independent isolated
journey is recorded in `docs/workforce-assignment-acceptance.md`.

## 3. Implemented in this increment

### Team Command Center (`/team`)
- **Exact underlying work on a segment click.** Each channel segment now expands
  into requirement lanes, the rep's exact ledger events (`source_event_ids`),
  and their open tasks on that identity. `CommandChannelProgress` carries
  `lanes`/`actions`/`tasks`; `attachChannelTasks()` is pure and unit-tested.
- **Expandable professional identity breakdown** on every employee card, plus a
  commercial contribution line (canonical `client_contracts` by `owner_rep_id`)
  in Workload comparison.
- **Blockers** are now a per-person count (`assigned_tasks.status = WAITING`),
  shown in the attention chips instead of only as an org aggregate.
- Presence still comes from check-in + recorded activity; nothing infers work
  from a login or an open tab.

### Universal assignment drawer
`src/components/team/quick-assign-drawer.tsx`, mounted once on `/team`:
- **Recurring requirement**: employee → professional identity → channel →
  activity → quantity → daily/one-date, with a live preview of the channel's
  current requirement and seats. Saves through `POST /api/admin/work-setup`
  (seat + lane target + allocation).
- **One-off / client task**: employee → identity → title/type/priority/due →
  `POST /api/tasks` (quantity target supported).
- A one-date requirement becomes a task rather than a fake daily lane. No second
  target or task store exists.

### Profile / channel management
- New profile-scoped transfer: `POST /api/team/profiles/[profileId]/transfer`
  with `previewProfileTransfer` / `applyProfileTransfer` in
  `src/lib/tasks/transfer.ts`, surfaced as **Transfer open work** on Profile 360
  with an exact task-level impact preview before the confirm. Historical
  attribution and `TASK_REASSIGNED` audit are preserved.

### Owner→rep synchronization fixes
- `GET /api/rep/today` and the Rep Dashboard loader
  (`getRepTodayAccountability`) now honour `targetable`, effective plan windows
  and `schedule_overrides` pauses/exceptions. Previously a paused or tracked-only
  lane counted as personal work.
- `listMyAssignedIdentities` filters role-bearing seats, so eligibility-only
  rows are no longer reported as assigned profiles.
- `loadTeamLive` no longer merges legacy `profile_coverage` seats into channels
  that already have explicit seats (explicit-precedence parity with
  `resolveIdentityChain`).
- Migration `20261235000000_seat_authority_coseat_reads.sql` lets a rep read the
  other seat rows on identities they work (`has_executing_seat`, security
  definer). Shared-lane math now counts every seat on Rep Dashboard instead of
  treating the lane as solo: Ahmad on a multi-seat V7 LinkedIn lane reads
  **assigned 0** (no allocation) rather than inheriting the whole 20 lane target.
  A self-referencing subquery was tried first and caused recursive RLS evaluation
  (dashboards 500); the shipped policy avoids it. Owner-gated production
  application.

### Revenue integrity (integrated from the parallel workstream)
`client_contracts` stays the single financial authority. Confirmed Upwork `won`
outcomes contribute through an attributable, idempotent row keyed by
`(organization_id, upwork_job_id)` (`upwork-attribution.ts`, migration
`20261234000000`). Offers/negotiations create nothing; invoiced/collected are
only raised; a dry-run reconciliation with before-images is the default and
historical writes require `--approve "I APPROVE RECONCILE"`.

## 4. Gates

- `npx tsc --noEmit` clean.
- `next build` exit 0.
- ESLint on changed paths: 0 errors.
- Targeted regressions: 19 files / 278 tests passed (team, targets, rep home,
  manager home, team live, seat authority, assignment writers, revenue
  attribution, reporting period).
- Browser: desktop 1440, mobile 390, light + dark, authenticated owner and rep.

## 5. Open items (next executable order)

1. **Employee 360 / Performance parity for eligible email lanes.** The operating
   plan renders per-channel progress, but `/performance` “Actual versus eligible”
   still lists only its fixed metric categories. Extend the performance target
   set from the canonical eligible lanes.
2. **Employee 360 / Performance parity for eligible email lanes.** `/performance`
   “Actual versus eligible” still lists only its fixed metric categories; the
   canonical eligible lanes should feed it. The operating plan and Employee 360
   identities now expose per-channel progress.
3. **Production deploy** remains blocked: `gh workflow run "Deploy Relay"` →
   `HTTP 403 Must have admin rights to Repository`. Migrations
   `20261229010000`, `20261230010000`, `20261234000000` and `20261235000000` must
   be applied by the authorized deploy before the new surfaces are relied on.
4. **Backup certification** (WAL archiving, offsite copy, restore drill) remains
   owner-authorized; no infrastructure change was made.
