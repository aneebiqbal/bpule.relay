# Workforce OS assignment acceptance — isolated browser evidence

Scenario: owner assigns **Ibtihaj** a recurring **30 email preparations**
requirement on *Aneeb · Email* (`revenue_identities.id
22222222-0000-4000-8000-000000002103`), Ibtihaj records **12** qualifying email
actions through the canonical writer, and the figures must reconcile across Team,
Rep Dashboard, Employee 360, Profile 360 and Performance.

Isolation: cloned local database `relay_work_accept` (copy of `relay_local_mac`),
dev server on `127.0.0.1:3211`, Playwright browser journey. No production data,
no external message, no real client contact. In the clone the seeded rep
`aaaaaaaa-…-0003` is named **Ibtihaj**; the login email is unchanged.

## Canonical result (`/api/admin/accountability`)

Email lane: `targetCount 30`, `completed 12`, `remaining 18`, allocation to
Ibtihaj `30`, contribution `12`.

Ibtihaj: `assigned 34`, `completed 12`, `remaining 22`; email lane
`personal 30 / completed 12`. Rep Today: `totalTarget 34`, `totalCompleted 12`,
`totalRemaining 22`. The **18 remaining** figure is the email requirement
(30 − 12); the extra 4 in the totals are an unrelated LinkedIn lane.

## Surface evidence

| Surface | Result | Evidence |
|---|---|---|
| Team `/team?tab=people` | PASS | `Email 12/30`, `12 done · 22 left · alloc 34`, `12 of 30 by now` |
| Rep Dashboard `/dashboard` | PASS | `12 / 34 target`, `Aneeb · Email · 18 left`, `Email 12 / 30 profile progress · 12 your contribution`, `Your target 30 · your contribution 12` |
| Profile 360 `/team/profiles/<profileId>` | PASS | `12 / 30`, `Aneeb · Email`, `Ibtihaj 12` |
| Employee 360 `/team/<repId>` | PARTIAL | aggregate `12 / 34 today`, `12 of 34 completed · 22 remaining`; identities section lists `Email` but no per-channel 12/30 figure |
| Performance `/performance` | PARTIAL | `TARGETS · Actual versus eligible` exposes Connections, Messages sent, Upwork applications, Meetings, Proposals as `No target`; the email lane and its 12/30 are not surfaced |

Screenshots and page text: `artifacts/workforce-acceptance/`
(`02-team`, `03-rep-dashboard`, `04-employee-360`, `05-profile-360`,
`06-performance`).

## Verdict

The canonical authority and three of five surfaces reconcile exactly at
**12 completed / 18 remaining**. Two surfaces do not yet expose the per-channel
email requirement:

1. **Employee 360** needs the identity → channel → task breakdown on the
   identities section (channel progress, not just the channel name).
2. **Performance** needs to include eligible email lanes in *Actual versus
   eligible* instead of only the current metric categories.

Both are Workstream C/D work and remain open. The assignment writer itself is
verified end to end: the canonical target, the twelve idempotently-recorded
events, the rep-visible requirement and the owner-visible completion agree.

Replay: `BASE=http://127.0.0.1:3211 node scripts/qa/wf-acceptance-journey.mjs`
(from the isolated worktree) and `wf-verify-surfaces.mjs` for the surface dump.
