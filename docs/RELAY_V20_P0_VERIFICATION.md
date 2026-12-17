# Relay V20 — P0 representative assignment visibility

Scope of this checkpoint: establish the authoritative baseline, reproduce the
primary customer-reported defect, fix the canonical rep Today composition, and
prove acceptance scenario A in a real browser against real PostgreSQL. The wider
V20 workstreams (dynamic channel library expansion, Direct Apply / Contra /
Fiverr adapters, universal record-work, safe removal, bulk administration,
profile-optimization work, AI channel generation) are **not** implemented here;
see "Remaining V20 scope".

## 0. Baseline — verified

| Fact | Value | Source |
|---|---|---|
| Checkout | `release/v18-integration` @ `d20b30edc8372092954dafa7953ea9fc11d20866` | `git rev-parse HEAD` |
| Certified `origin/main` | `6c243ef433bd17b2ab46e8c01960bffc0fd577e1` | V19 record |
| Production | `883f497d` (ancestor of certified `main`) | `/api/version`, `/api/deploy-status`; `git merge-base` |
| V19 delta vs `main` | docs + 2 QA scripts only; no application code | `git diff --stat 6c243ef4..HEAD` |

The V18.1 workforce/assignment/channel foundation is already present and was
preserved: `execution_channels` / `execution_activity_definitions` /
`execution_activity_aliases`, `/api/admin/channels`, `channels-admin.tsx`,
`listExecutableIdentitiesForRep`, `getRepTodayAccountability`,
`buildRepEligibleLanes`, `/api/rep/today`.

## 1. Root cause of the reported defect

The canonical **data** read was already correct: `/api/rep/today`,
`getRepTodayAccountability` and `listMyWorkableIdentities` return every
executable identity, and the dashboard page deliberately passes `null` to the
workspace scoping helpers (`filterLeadsByWorkspace`, `sliceTargetSummaryForWorkspace`).
The defect was in the **rep Today composition**:

- `RepProfilesToday` renders one card per **professional profile (person)** and
  one progress bar per person. A representative who operates several channels
  for one person (LinkedIn + Email) or several people saw a single aggregated
  card, so each channel's distinct requirement was not visible without opening
  the profile/workspace. The channel breakdown existed only as a secondary list
  under a person-level headline.
- The headline `Required activities` total is a heterogeneous sum of unlike
  units (connections, applications, emails), which the V20 brief explicitly
  forbids presenting as a performance measure without that label.

## 2. Implemented fix

`My assigned work` — one lane per **(channel identity, activity requirement)**,
rendered above the execution queue on `/dashboard`.

- `src/lib/rep-home/assigned-lanes.ts` — pure projection over the canonical
  `targetSummary.byIdentity`. Each lane's `assigned` is the canonical personal
  expectation (`personalTargetCount`); `completed`, `remaining` and
  `overCompleted` come from the same `daily_accountability` rows as the
  headline KPI. Nothing is recalculated, so the lane total reconciles with
  `Required activities` by construction. Shared / unallocated lanes
  (`personalTargetCount === 0`) are excluded — they are not this rep's work.
- `src/components/rep/assigned-work-lanes.tsx` — client view with optional
  **profile** and **channel** filters, a channel/profile grouping toggle, an
  expandable group per channel or person, exact `completed / assigned`
  numerators, separate over-completion (`+N over`), `Continue work`
  (`/workspace/{identityId}`) and `View records` (`/reports/activity?profile=…`)
  deep links, and a `Reset · All work` action. No profile selection is required
  to see the full population; the selected-profile cookie is ignored here.
- `src/app/(app)/dashboard/page.tsx` — attaches the canonical `personId` /
  `personName` to each identity lane (one bounded `profiles` read) and shares
  the canonical activity-key label map with the new section.
- `src/lib/rep-home/rep-workspace-data.ts` — additive optional fields only.

The existing V18.1/V19 `Today by profile` section (ownership, coverage, access
confirmation, readiness) is preserved unchanged.

## 3. Acceptance scenario A — PASS (real browser, real PostgreSQL)

Fixture: `scripts/qa/v20-scenario-a-fixtures.mjs` (isolated `0f…` id range,
idempotent, `--clean` removes only its own rows). One rep operates four
identities; canonical plans + accountability rows hold 18/30, 6/10, 12/30, 5/20.

Harness: `scripts/qa/v20-scenario-a-browser.mjs` (Playwright, real Better Auth
session). Result:

```
[scenario-a] default Today: 4 lanes visible
[scenario-a] profile filter: 2 lanes visible
[scenario-a] after reset: 4 lanes visible
[scenario-a] channel filter: 1 lanes visible
[scenario-a] after reload: 4 lanes visible
[scenario-a] mobile Today: 4 lanes visible
[scenario-a] PASS {"defaultToday":"PASS","executionAction":"/workspace/0f000000-4000-8000-0000-000000000031","profileFilter":"PASS","channelFilter":"PASS","reload":"PASS","mobile":"PASS","errors":[]}
```

Artifacts: `artifacts/v20-scenario-a/rep-today-all.png`,
`rep-today-profile-filter.png`, `rep-today-mobile.png`.

Per-lane numerators observed: LinkedIn 18/30, Upwork 6/10, Email 12/30,
Direct Apply 5/20. `Continue work` deep-links to the identity workspace; no
profile selector is visited first. Page errors: 0.

## 4. Gates

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| `eslint` (changed files) | 0 errors (25 pre-existing warnings) |
| `vitest` scenario unit test | 9 pass |
| rep-home / eligible-lanes unit suite | 81 pass |
| `qa:contracts` | 80 pass |
| `next build` | pass |
| Browser acceptance A | PASS |

## 5. Remaining V20 scope (not done)

- Workstream B: expand the channel library templates (Contra, Fiverr, Freelancer,
  PeoplePerHour, Guru, Toptal, Arc, Lemon.io, Malt, referrals, agency, inbound,
  client operations, general operations) and their capability registry.
- Workstream C: safe removal / cancellation preview, bulk administration,
  universal assignment templates, AI-assisted channel generation.
- Workstream D: Direct Apply end-to-end capture/submission-confirmation/reply
  tracking; Contra and Fiverr operational adapters.
- Workstream E: platform-specific profile optimization as assignable work;
  dynamic Team / Profile 360 / reporting for new channels.
- Workstream F: independent security review, migration compatibility, RLS
  regressions for the new configuration surfaces.

## 6. Blockers

- Production deploy remains owner-gated. `Deploy Relay` dispatch returned
  `HTTP 403 Must have admin rights to Repository` in V19; production is still
  `883f497d`. Nothing in this checkpoint was deployed.
- No production-authenticated verification was performed.

## 7. Reproduce

```bash
# disposable local PostgreSQL only
node scripts/qa/v20-scenario-a-fixtures.mjs
BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-a-browser.mjs
node scripts/qa/v20-scenario-a-fixtures.mjs --clean
```
