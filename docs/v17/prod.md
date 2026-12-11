# V17 — Production Experience & Operational Closure (WS 1: prod)

Branch `feat/v17-prod` · worktree `/tmp/v17/prod` · date 2026-12-12 (PKT).

## 1. Result

| Run | Base | SHA asserted | Passed | Gated | Failed | Skipped |
|---|---|---|---|---|---|---|
| Production | `https://relay.bpulse.dev` | `f8360b105ac8806b0bdc1e7117d9ef372c01517e` | 20 | 6 | 0 | 2 |
| Staging clone | `http://127.0.0.1:3203` | n/a (local build) | 28 | 0 | 0 | 0 |

Production script exit code 0 (no failures). Evidence:

| Artifact | Path |
|---|---|
| Production JSON | `qa-artifacts/v17/certification.json` |
| Production report | `qa-artifacts/v17/certification.md` |
| Production screenshots | `qa-artifacts/v17/{desktop,mobile}-*.png` (22) |
| Staging JSON | `qa-artifacts/v17/staging/certification.json` |
| Staging screenshots | `qa-artifacts/v17/staging/*.png` (24) |

Script: `scripts/qa/v17-production-certify.mjs` (new). Read-only: navigations and
GET APIs only; the target/schedule editors are asserted to exist and be enabled
but never saved; the follow-up composers are opened and closed; no record is
created, updated or deleted and no message is sent.

## 2. Production moved during the certification window

The contract baseline was production `f72b8ced` / `main` `04f246aa`. Production
was redeployed three times while this workstream ran:

| Time (UTC) | SHA | Note |
|---|---|---|
| 2026-12-11 15:47 | `f72b8ced` | contract baseline, live at start |
| 2026-12-11 19:32 | `2bc550bb` | "consolidate management surfaces and fix hydration dates" |
| 2026-12-11 20:17 | `0cf1d71e` | "render default target lanes for a fresh channel in the canonical editor" |
| 2026-12-11 20:26 | `f8360b10` | "one profile-create writer" — **live at certification** |

`origin/main` is `1094e59c` (a docs commit) on top of `f8360b10`, i.e.
**production is the current main app tip**; nothing is pending deploy. The
script pins `EXPECTED_SHA` (default `f8360b10`) and the run asserts both
`/api/version.sha` and `/api/deploy-status.sha` equal it with `state = live`.

The local `main` ref in this clone (`3c421108`) is a stale V15-lineage docs
commit and is **not** the release authority; `origin/main` is.

## 3. Per-surface certification (production)

| Surface | Desktop 1440 | Mobile 375 | What was verified |
|---|:--:|:--:|---|
| Team People | PASS | PASS | People/Profiles/Work tabs, roster rows, Team overview strip |
| Team Profiles | PASS | PASS | Profile directory, coverage chips, `completed / target`, channel plans |
| Team Work | PASS | PASS | Assigned-work table, quick create, 18 rows |
| Profile detail | GATED | GATED | Route resolves a real profile; 6 tabs render; read-only channel list |
| Channel management | GATED | GATED | Channels tab renders "Who operates each channel"; write controls absent |
| Target editor | PASS | PASS | 7 `Daily target for …` number inputs, enabled (not saved) |
| Schedule editor | PASS | PASS | 14 `Schedule for <date>` buttons (2 channels × 7-day strip) |
| Backup coverage | GATED | GATED | Backup info visible (`no backups`); assignment control absent |
| Rep Today | SKIP | SKIP | No rep account authorized (see §5) |
| Task progress | PASS | PASS | Team work, Active/Overdue/Completed tabs, 86 rows in All |
| Manager follow-up | PASS | PASS | People → Follow-up opens the task editor; Today → Add follow-up opens the owner composer; both closed unsent |
| Today owner brief | PASS | PASS | "Who needs attention", attention summary, Needs-action queue, Add follow-up |
| `/api/version` + `/api/deploy-status` | PASS | PASS | Both report `f8360b10…`, `state = live` |

No horizontal overflow on any surface at either viewport. No page errors or
console errors on any surface (network `401` resource messages are excluded).

### GATED — capability, not a defect

The authorized production account `hassan@scout.dev` is a **manager**
(`isManager: true, isAdmin: false`). `canPerformTeamAction` gates
`profile.channel` / `profile.assign` / `profile.create` on
owner/admin/`MANAGE_REVENUE_IDENTITIES`, which this account does not hold. The
profile-detail and channel-management surfaces therefore render **read-only**:
no "Add channel", no "Manage people", no "Backups" assignment control. The
target editor (`MANAGE_TEAM_TARGETS`) and task editor (`task.create`) are
available, which is why those surfaces PASS. The staging fixture owner holds
full capabilities and certifies the write controls (28/28 PASS).

## 4. Production vs current main / staging clone

The staging clone was built from `origin/main` (`1094e59c`), whose app code is
identical to production `f8360b10` (the extra commit is docs-only), against
`relay_v17_cert` (cloned from `relay_v15_design`, migrations applied,
`v15-fixtures.mjs` seeded, `next start -H 127.0.0.1 -p 3203`).

| Surface | Production | Staging | Difference |
|---|:--:|:--:|---|
| Team People / Profiles / Work | PASS | PASS | data counts only (8 vs 3 profiles, 18 vs 1 work row) |
| Profile detail | GATED | PASS | account capability (manager vs fixture owner) |
| Channel management | GATED | PASS | account capability |
| Target editor | PASS | PASS | 7 vs 4 inputs (different channel presets) |
| Schedule editor | PASS | PASS | 14 vs 7 day buttons (2 vs 1 channel) |
| Backup coverage | GATED | PASS | account capability |
| Rep Today | SKIP | PASS | no rep account authorized for production |
| Task progress | PASS | PASS | 86 vs 1 task rows (data) |
| Manager follow-up | PASS | PASS | none |
| Today owner brief | PASS | PASS | none |
| api-identity | `f8360b10…` | `null` | local build has no `RELAY_GIT_SHA` |

**No functional difference.** Every surface that both accounts can reach behaves
identically; the only deltas are account capabilities and data volume. Production
is not behind main in any behaviour — it is main.

## 5. What could not be verified read-only

- **Rep Today on production.** The rep Today surface (`/dashboard` for a rep)
  needs a rep session; the authorized account is a manager. It is certified on
  the staging clone with `member.stg@org-a.test` (My Day, Do this next,
  Manager-assigned work, progress bar). No second production account was used.
- **Write paths anywhere.** Target/schedule saves, profile/channel/backup
  assignment, transfer, completion, invitations and applications are not
  exercised by this script. The staging clone is ready for the canonical
  write-path journey (`scripts/qa/v16-journey.mjs`).
- **Active temporary coverage ("covered by …").** Production currently has no
  active cover (every profile reads "no backups"), so the read-only coverage
  label is verified but no live covering rep is displayed.

## 6. Hydration defect found and fixed

On the contract baseline `f72b8ced`, `/dashboard` logged React error **#418**
(hydration text mismatch) for a browser in `Asia/Karachi`. Root cause:
`src/components/v4/v4-manager-home.tsx` rendered
`` `due ${new Date(task.dueAt).toLocaleDateString()}` `` — the server (UTC) and
the browser (local zone) formatted the same instant to different dates for tasks
due after 19:00 UTC. Reproduced deterministically on the staging server with
Playwright `timezoneId` `UTC` / `America/Los_Angeles` (error) vs `Asia/Karachi`
(no error). Fixed in `2bc550bb` by pinning
`toLocaleDateString('en-US', { timeZone: 'UTC' })`. The `f8360b10` production run
above logged **zero** page errors on `/dashboard`.

## 7. Blockers / owner actions

1. **Production is a moving target.** It changed three times during this window. If it
   moves again, re-run with `EXPECTED_SHA=<new sha>`; the script fails closed on
   a mismatch.
2. **Production management write controls are not reachable with the authorized
   account.** To certify "Add channel" / "Manage people" / "Backups" on
   production, authorize a read-only owner/admin account (or grant
   `MANAGE_REVENUE_IDENTITIES` to the certification account). Write-path checks
   remain on staging.
3. **Production Rep Today needs a rep account.** Authorize one read-only rep
   account, or accept the staging certification.
4. No code action: the hydration defect is already fixed in the live build.

## 8. Reproduce

```bash
# production (read-only)
node scripts/qa/v17-production-certify.mjs

# staging clone (same assertions, full-capability fixture owner + rep)
BASE_URL=http://127.0.0.1:3203 \
EMAIL=owner.stg@org-a.test PASSWORD=staging-password-1 \
REP_EMAIL=member.stg@org-a.test REP_PASSWORD=staging-password-1 \
EXPECTED_SHA= OUT=qa-artifacts/v17/staging \
  node scripts/qa/v17-production-certify.mjs
```
