# Relay workforce mission — checkpoint 2026-12-17

Scope: make the owner's workforce operating loop practical end to end — who is
responsible for what, what they completed, what remains, and whether an owner
assignment reaches the representative unchanged.

## 1. Verified baseline (not assumed)

| Item | Value | Source |
|---|---|---|
| Local `main` before this mission | `cd8703fab4484217fbde0b773580ba5b64a4a186` | `git rev-parse main` |
| Local `main` after this checkpoint | `7f88a3006b6470f29e004dddfbe9d0dff42f58f4` | `8426eafc` + `7f88a300` |
| Production | `7a7ce0792dfcfb3fd24816a0858e0a46314e32ab` | `https://relay.bpulse.dev/api/version`, `/api/deploy-status` (`state: live`, build `2026-12-16T19:19:18Z`) |
| Relationship | `main` is an **ancestor** of production; production is 3 commits ahead (`468dde29`, `278240b7`, merge `7a7ce079`) | `git merge-base --is-ancestor main 7a7ce079` |

**Release finding:** production contains Upwork Revenue OS commits that `main`
does not. `main` is the canonical release authority, so those commits are
stranded on `mission/upwork-revenue-os` and must be integrated before the next
release. This was **not** merged in this checkpoint because another agent was
actively editing the shared worktree (see §6).

## 2. Reality audit (authenticated browser, local dev DB)

Signed in as the seeded admin (`hassan@scout.dev`) against `next dev` on
`localhost:3000`. Captured `/team`, `/dashboard`, `/tasks`, `/reports`,
`/performance` at 1920/1440/1280/820/390. 0 horizontal overflow on every
surface. The only console error of note is a Next dev-mode `performance.measure`
probe on `/reports` (React component profiling); it does not run in a production
build.

What already works and was reused (no second system built):

- Team command center (`/team`), Employee 360 (`/team/[repId]`), Profile 360
  (`/team/profiles/[id]`), Work Setup (`/admin/targets`), assignment drawer,
  channel target editor, task composer, quality → coaching, Reports,
  Performance, Upwork Revenue OS.
- Canonical writers: `saveWorkSetup` (`/api/admin/work-setup`),
  `saveResponsibilityChain` / `configureCoverage`, `/api/team/assignments`,
  `/api/tasks`, `/api/accountability/event`.

## 3. Confirmed defects fixed (commit `8426eafc`)

### 3.1 Team employee rows had no per-channel truth

People cards showed one aggregate meter. The owner could not see "LinkedIn
20/30, Upwork 4/10, Email 18/30", and an employee with no target could not be
distinguished from 0% performance.

- `src/lib/team/command-center.ts#buildCommandChannelProgress` derives one
  segment per channel from the canonical plan progress and seats.
- Shared lane → every executor carries the lane target; allocated lane → only
  the allocation holder carries their share; backups never execute.
- `src/components/team/team-people-directory.tsx` renders a segmented bar with
  the exact denominator, a legend, check-in, and explicitly started work, and a
  drill-down that links to the profile's channel records.
- `src/lib/operations/people.ts` now feeds check-in and `IN_PROGRESS` task title
  into the directory (previously absent).

### 3.2 Root cause: a new operator could not see their own requirement

A fixture journey reproduced the owner's "disconnected" report:

1. Owner assigned Madiha a 30-email requirement on Aneeb's Email channel through
   `POST /api/admin/work-setup` (canonical writer, 200).
2. Madiha recorded 12 qualifying email actions through
   `POST /api/accountability/event` (canonical writer, 12/12).
3. Team showed Madiha `Email 12/30` and `12/34`.
4. **Rep Today showed `0/4`** — the requirement was invisible to her.

Root cause: `saveWorkSetup` seats operators in `identity_assignments`, but the
`dtp_select`, `dpa_select`, `rs_select` and `so_select` RLS policies still keyed
off the legacy `profile_coverage` table. A rep with a canonical seat and no
legacy coverage row could read the profile but not the plan, the allocation, the
schedule or its overrides.

Fix: `supabase/migrations/20261217000000_seat_authority_target_reads.sql`
accepts either seat authority. Applied to the local dev database only.
Production application is an owner-gated migration.

A second authority split remained in `GET /api/rep/today`: it counted seats from
`profile_coverage` for the shared-lane rule, so a canonical-only shared lane
with no allocation would have shown the whole lane as a personal target. It now
reads `loadIdentityChains` (`7f88a300`), the same seat authority the dashboard
uses.

After the fix the same journey shows Rep Today `12/34` with the email lane
`12/30`, matching Team exactly.

## 4. Verification evidence

- `npx tsc --noEmit` clean.
- `npm run build` green.
- Targeted suites: `team-command-center` (13), `team-workspace` (12),
  `v16-team-inline-management`, `manager-home`, `team-live`, `people-chain-diff`,
  `rep-home-assigned-visibility`, `profile-assignment-parity`,
  `targets-assignment`, `v15-channel-target-math`, `v15-channel-target-editor-dom`,
  `assignment-writers`, `target-plan-contracts`, `seat-authority-target-reads` —
  all pass.
- Browser journey: `artifacts/journey-2026-12-17/01…04`, checks
  `teamShowsEmailSegment`, `repSeesTarget`, `drilldown shown` all true.
- Fixture-only. No production assignment, migration or external message.

## 5. Acceptance status vs the mission

| Mission item | Status |
|---|---|
| §4 per-channel segmented employee rows | Done, browser-verified |
| §4 check-in / current work | Done (shown when recorded) |
| §5 expand work breakdown | Partial — drill-down links to Profile 360; a full in-card identity → channel → task tree is not built |
| §6 responsibility matrix | Already present (`ProfileCoverageMap`), reused |
| §7 universal assignment drawer | Partial — seat, target and task composers exist; no single quick/advanced drawer |
| §12 owner→rep synchronization | Verified end to end after the RLS fix |
| §14 explicit task state | Partial — `IN_PROGRESS` title shown; started/blocked ledger not built |
| §16/§17 metric integrity | Fixed the target-visibility split; a full cross-surface parity sweep is not done |
| §25 connected-page repair | Not attempted in this checkpoint |

## 6. Blockers / coordination risks

1. **Concurrent agent in the shared worktree.** During this session another
   agent modified `src/lib/training/**`, `src/lib/revenue/service.ts`,
   `src/app/(app)/reports/**`, `src/app/(app)/content/**`, `src/app/(app)/studio/**`,
   `src/app/(app)/settings/page.tsx`, onboarding files and added migrations
   `20261229000000`, `20261230000000`. Their work is uncommitted. Nothing of
   theirs was staged or committed here; `main` now has one clean commit
   (`8426eafc`) over `cd8703fa`. Do not `git add -A` in this worktree.
2. **Main is behind production.** `main` lacks `468dde29`/`278240b7`. Merge
   `mission/upwork-revenue-os` (or `7a7ce079`) into `main` once the tree is
   quiet, then rebuild.
3. **Migration `20261217000000` is not applied in production.** Owner-gated.
   Until it is, every newly assigned operator in production still cannot see
   their requirement.
4. **Production DB access unavailable.** All verification used the local dev
   database. Production reads (`/api/version`, `/api/deploy-status`) only.

## 7. Next executable tasks (in order)

1. Integrate `mission/upwork-revenue-os` into `main`; rebuild.
2. Apply `20261217000000` through the authorized migration workflow; verify a
   fresh operator sees their target in production.
3. Build the single quick/advanced assignment drawer on `/team` that routes to
   the existing canonical writers (one-time task vs recurring requirement).
4. Employee 360: full identity → channel → task/action breakdown with explicit
   task state.
5. Cross-surface parity sweep (Owner Dashboard, Team, Employee 360, Profile 360,
   Work Setup, Rep Dashboard, Tasks, Performance, Reports) for the same scope.

## 8. Continuation — isolated integration worktree (same day)

### 8.1 Verified repository reality at resume

| Item | Value |
|---|---|
| `origin/main` (fetched) | `06009872b6dd20da809c489b60f1fbff9d1ffaa6` |
| Shared worktree HEAD | `bd8bd18b` on `stab/integrated-release` (3 commits over `origin/main`: CI/release gates + Upwork outcome attribution) |
| Production | still `7a7ce079` — now an **ancestor** of `origin/main` (the stranded Upwork commits were integrated upstream) |
| Concurrent WIP | 22 uncommitted paths in the shared worktree, including an in-progress Quick Assign drawer, profile transfer dialog and channel drill-down |

`origin/main` had moved far past the reported checkpoint: it already contains
`7a7ce079`, the two seat-authority fixes (as `81e39e25`/`50dd6959`), and the
commercial/training/onboarding work. The reported `main` (`cd8703fa`) was stale.

An isolated worktree was created at `/private/tmp/wf/integration` on branch
`workforce/os-integration` from `bd8bd18b`, with a cloned database
(`relay_wf_integration` from `relay_work_accept`) and port 3002. The concurrent
WIP was copied in read-only; nothing in the shared worktree was staged, reset or
overwritten.

### 8.2 Shipped and browser-verified

1. **Performance read the wrong date authority.** `loadTargets` selected plan
   rows without `id`, so `allocationByPlan.get(row.id)` always missed and every
   allocated lane looked shared ("No target"). It also compared
   `effective_from` against `window.end.slice(0,10)` — a UTC date that is still
   yesterday for `Asia/Karachi`, dropping a plan that starts today. Fixed in
   `src/lib/operations/targets.ts` (`id`, `targetable`, effective filtering,
   explicit business date) and both call sites now pass a policy-derived window
   and business date. Rep `/performance` now shows **Messages sent · On track ·
   12 / 30**.
2. **Employee 360 had no channel truth.** New `rep-channel-tree.tsx` renders
   person → channel → exact records (requirement lanes, ledger events behind the
   rep's contribution, open tasks). Employee 360 now shows `Aneeb · Email —
   12 / 30 · 18 left`.
3. **Revoked seats could survive through stale legacy coverage.** The canonical
   writer deleted `identity_assignments` but left an active `profile_coverage`
   row, which the compatibility policy still honoured. `saveResponsibilityChain`
   now deactivates that legacy row when the removed rep holds no other canonical
   seat on the profile.
4. **Seat-authority RLS certified against real PostgreSQL**
   (`tests/seat-authority-rls-live.test.ts`, 10 cases): primary/shared/allocated
   reads, backup denied, removed-seat revocation despite active legacy coverage,
   legacy-only compatibility preserved, inactive/expired coverage denied,
   unauthorized and cross-tenant denied, all writes denied.
5. **Universal drawer verified from two surfaces.** Team and Profile 360 both
   open the same `QuickAssignDrawer`; saving twice produced one canonical email
   lane at 30 and Team stayed at `12/30`.

### 8.3 Cross-surface parity (30-email scenario, 12 recorded)

| Surface | Result |
|---|---|
| Canonical lane / Rep Today | email `30 / 12 / 18`; totals `34 / 12 / 22` |
| Team `/team?tab=people` | `Email 12/30`, Ibtihaj `12 done · 22 left · alloc 34` |
| Employee 360 | `Aneeb · Email 12 / 30 · 18 left` |
| Profile 360 | `12 / 30`, `Ibtihaj 12` |
| Rep Dashboard | `12 / 30 profile progress`, `Emails sent 12/30 · you 12` |
| Performance (rep) | `Messages sent · On track · 12 / 30` |
| Work Setup | `12/30 today · 30 allocated` |
| Owner Dashboard | per-rep `34 / 12 / 22`; team total `50 / 12 / 38` (shared LinkedIn lane counted once) |

Scope note: Performance counts executed `action_events`; the fixture therefore
mirrors the twelve actions into the action ledger
(`scripts/qa/wf-executed-events.sql`) in addition to `/api/accountability/event`,
which writes the completion ledger. Owner Dashboard aggregates the whole org, so
its denominators are larger by design.

Evidence: `artifacts/workforce-final/` (Team, Employee 360, Profile 360, Rep
Dashboard, Rep Performance, Work Setup, Owner Dashboard, `rep-today.json`,
`canonical.json`), `artifacts/workforce-acceptance-wf*/`.

### 8.4 Still open (honest status)

- Drawer is wired to Team and Profile 360 only — not yet Employee 360, Dashboard
  or Tasks.
- Advanced controls are partial: effective dates, priority, deadline and current
  workload exist; working schedules, recurrence rules and capacity estimates are
  not in the drawer.
- Channel management matrix actions (pause/remove with outstanding-work preview)
  were not exercised end to end; responsibility removal/transfer is covered at
  the RLS and coverage-engine level.
- Tasks and Reports were not swept for this scenario.
- Full suite not run; production migration and deploy remain owner-gated.

### 8.5 Integration result

`origin/main` advanced during the session to `985fd862`, which already carries an
integrated Workforce drawer/transfer implementation (`2e946996`,
`69d6d984`). This branch was rebased onto it (one conflict, in
`profile-operating-center.tsx`, resolved by keeping the drawer wiring) and
re-verified:

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run build` | green |
| Live seat-authority RLS | 10/10 pass |
| Targeted regression suites | 66 pass |
| Browser surfaces on final SHA | Team `12/30`, Employee 360 `12/30 · 18 left`, Performance `Messages sent · On track · 12 / 30` |

**Final SHA: `3041667cc1f2b175e0fdeb8b4da66772ae486bef` on
`workforce/os-integration`, rebased onto `origin/main` `985fd862`.** Not pushed:
pushing `main` and deploying are owner-gated. Exact owner action: review and push
this branch, then apply production migration `20261217000000` through the
authorized migration workflow.



## 9. Sole-orchestrator consolidation (final)

### 9.1 Verified starting reality
- `origin/main` moved twice during integration: `5d3b5c66` → `3ac9f106`. The
  final base is `3ac9f106`.
- Production was `ed13ec25`, then re-verified at `11916d43`
  (`state: live`).
- Competing revisions inspected: `0519ce0e`, `985fd862`, `9b36609b`,
  `69d6d984`, `ed13ec25`, `11916d43`, `5d3b5c66`. Main already superseded most
  of them: `caebd016` introduced the eligible-lane Performance module,
  `2e946996`/`69d6d984` the drawer + transfer, `3ac9f106` the atomic transfer +
  outcome key. Duplicated implementations were dropped in favour of main's.

### 9.2 What this branch adds on top of `3ac9f106`
1. Employee 360 identity → channel → records tree.
2. `loadTargets` allocation-id + org-timezone/effective-date correction.
3. Profile 360 wired to the same universal drawer.
4. Durable migration `20261239000000_identity_lifecycle_status.sql`
   (pause/resume previously failed at the CHECK constraint).
5. Migration prefix collision fixed (`20261235000000` was used twice).
6. Live RLS suite extended to the full mandated matrix (13 cases) and registered
   in `vitest.live.config.mts`.

### 9.3 Gates on `84b74349`
| Gate | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run lint` | 0 errors (warnings only) |
| `npm test` | 613 files, **8165 passed**, 66 skipped |
| Live PostgreSQL RLS | **13/13** |
| Transfer/outcome regression | pass |
| `npm run build` | green |
| Browser acceptance | Team `12/30`, Employee 360 `12/30 · 18 left`, Profile 360 `12/30`, Rep Dashboard `12/30`, Performance `12/30 · 18 remaining`, Work Setup `12/30 today`, canonical remaining `18`; drill-down shows the 12 ledger records |

Live-suite note: five failures remain in `studio-research-worker-live`,
`responsibility-coverage-contracts` and `v631-email-target-contracts`. They
reproduce identically on pristine `origin/main` and are unrelated to this work.

### 9.4 External blockers (genuine)
1. **No GitHub collaborator rights.** `gh pr create` returns
   `must be a collaborator (createPullRequest)`, and pushes to `main` are
   outside this account's authority. Therefore no GitHub check runs exist for
   `84b74349`, and `release-gate-certification` cannot certify it.
2. **`Deploy Relay` requires a manual dispatch with `I APPROVE`.** Only the owner
   can authorize production.

**Release branch:** `workforce/os-integration` (pushed to `origin`).
All gates in §9.3 ran on code commit `84b74349`; the only later commit on the
branch is this documentation, so the certified tree is unchanged.
**One owner action:** review and merge `workforce/os-integration` into `main`,
confirm CI is green, then dispatch `Deploy Relay` with `release_sha` set to
the branch head (`git rev-parse workforce/os-integration`) and `I APPROVE`, and apply pending
migrations `20261237000000`, `20261238000000`→(already `20261236000000`),
`20261239000000` through the authorized workflow.

### 9.5 Re-based final state
`origin/main` advanced again during certification (`3342f263`, including the
same transfer-migration prefix fix as `20261237000000` and the SQL-adapter
unwrap), and production was deployed at `883f497d`. This branch was rebased onto
`3342f263`; the delta is unchanged (Employee 360 tree, `loadTargets` correction,
Profile 360 drawer, lifecycle-status migration, extended live RLS suite).

Re-run on the rebased head: `tsc` clean, `eslint` 0 errors, full suite
**8165 passed / 66 skipped**, live PostgreSQL **seat-authority 13/13** plus
operator-visibility / work-setup / transfer / migration suites, `next build`
green, and the browser acceptance again at Team `12/30`, Employee 360
`12/30 · 18 left`, Profile 360 `12/30`, Rep Dashboard `12/30`, Performance
`12/30 · 18 remaining`, Work Setup `12/30 today`, canonical email lane
`30 / 12 / 18`, twelve linked ledger event ids, drill-down `RECORDED WORK (12)`,
mobile horizontal overflow `0`.
