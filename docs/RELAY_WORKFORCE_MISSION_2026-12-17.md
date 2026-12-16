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
