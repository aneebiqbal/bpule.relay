# Relay Workforce OS — final certification (2026-12-17)

Release candidate under certification: `43873aa8` (branch `wf/cert`, from
`main` `985fd862`). Production at certification time: `ed13ec25`.
Earlier candidate `69d6d984` and `bb21768b` are ancestors of `main`; production
`ed13ec25` is the deployed Workforce increment. No reported SHA was taken on
faith — each was read from `git rev-parse`, `origin/main` and
`https://relay.bpulse.dev/api/version`.

## 1. Repository and release integrity

| Item | Value | Source |
|---|---|---|
| Local `main` before | `985fd862` | `git rev-parse main` |
| Integration branch | `wf/cert` → `43873aa8` | isolated worktree `/private/tmp/wf-cert` |
| `origin/main` | `985fd862` (pushed) | `git rev-parse origin/main` |
| Production | `ed13ec25` | `/api/version`, `/api/deploy-status` (`state: live`, build `2026-12-16T22:27:44Z`) |
| Ancestry | `69d6d984`, `bb21768b`, `ed13ec25` are all ancestors of `main` | `git merge-base --is-ancestor` |

The intended release contains the Upwork Revenue OS, commercial intelligence,
coaching/onboarding, the Workforce OS, the universal assignment drawer, both
seat-authority migrations and the financial reconciliation. No work was reset or
force-pushed; the concurrent agent's worktree (`/private/tmp/wf-final`) was left
untouched.

**Migration ordering.** `20261217000000` (target reads), `20261225000000`
(schedule overrides), `20261234000000` (Upwork attribution) and
`20261235000000` (co-seat reads) apply in filename order and are additive. The
local clone `relay_wf_cert` was dumped from `relay_local_mac` with every object
and policy present; the four migrations are owner-gated in production.

## 2. Acceptance matrix

| Requirement | Status | Browser evidence | Production verification | Blocker |
|---|---|---|---|---|
| P0 Repository/release integrity | **Done** | — | Production `ed13ec25` read from `/api/version` | Deploy of `43873aa8` needs owner dispatch |
| P0 Performance eligible-lane parity | **Done** | `qa-artifacts/wf-cert-shots/*performance*`; rep Performance shows `Emails sent 12 / 30 · 18 remaining` + `Connections 0 / 4 · 4 remaining` | Pending deploy | none code-side |
| P0 Employee 360 parity | **Verified (already implemented)** | `employee-360.png`; Profiles tab `Email 12/30`, plan panel `18 remaining` | Pending deploy | none |
| P0 Universal assignment acceptance | **Verified** | `drawer.png`, `transfer.png`; recurring save 200, 12/12 events, duplicate task 409, transfer preview | Pending deploy | none |
| P0 Cross-surface reconciliation | **Done** | Team `Email 12/30` + `18 left`; Rep `12/30`+`18 remaining`; Employee 360; Profile 360; Performance | Pending deploy | none |
| P0 Seat/RLS security | **Done** | 8 live PostgreSQL RLS checks (real DB, real role) | Pending deploy of `20261235000000` | production migration owner-gated |
| P0 Release gate integrity | **Verified** | `deploy.yml` runs `release-gate-certification.mjs`; CI green on `985fd862` | Deploy runs `49920299483`, `49921261818` success | none |
| P1 Revenue authority | **Verified (integrated)** | `client_contracts` attribution migration + dry-run planner; no historical mutation | Pending deploy | production apply owner-gated |
| P1 Follow-up metric decision | **Verified** | one `getInboxCountsForRepIds` authority across Team/rep-day/Employee 360 | Pending deploy | none |
| P1 Conversation classifier | **Verified** | negative-intent matrix + question coverage 209 tests; rejection+question stays NEGATIVE | Pending deploy | none |
| P1 Hydration/timezone | **Done** | 0 hydration errors over 21 desktop/mobile light/dark shots | Pending deploy | none |
| P2 Historical remediation prep | **Prepared** | existing dry-run scripts; no production mutation | not run | owner DDL credential |
| P2 Infrastructure reliability | **Preserved** | no WAL/offsite/restore change; no Redis | not run | owner authorization |

## 3. P0 — Performance eligible-lane parity (fixed)

The old panel read five fixed `TARGET_TYPES`; `email` folded into
`MESSAGES_SENT`, so the email lane and its 12/30 were invisible. Replaced with
`EligibleLanes` + `loadRepEligibleLanes`:

- Reads the canonical plan (`loadDailyPlanProgress`), the canonical execution
  scope (`listExecutableIdentitiesForRep`) and the canonical seat chain.
- Applies the one personal-target rule (`lanePersonalTarget`): allocation wins;
  shared-unallocated = 0; solo = lane target.
- Groups by professional identity → channel → activity; every lane shows
  assigned, actual, remaining, over-completion, effective window, allocation
  type, record count and a drill-down.
- No hardcoded activity list: any Email/LinkedIn/Upwork/future lane appears.

Fixture (Ibtihaj, Aneeb · Email): Email **12/30, 18 remaining**; LinkedIn
**0/4, 4 remaining**; total **12/34, 22 remaining** — identical on Team, Rep
Dashboard, Employee 360, Profile 360 and Performance.

## 4. P0 — Seat and RLS security (real database)

`tests/seat-authority-live.test.ts` runs against a disposable PostgreSQL clone
as `relay_app` with `relay_service` for setup. Eight checks pass:

1. Newly assigned operator reads plan, allocation and override.
2. Rep with no seat reads nothing.
3. Backup seat reads nothing.
4. Co-seat reads expose teammate seats without recursive RLS.
5. Cross-tenant reads denied.
6. Canonical-writer removal revokes the requirement read.
7. The writer deactivates the removed operator's legacy `profile_coverage` row,
   so a stale row cannot restore access.
8. Historical `daily_accountability` contribution is unchanged by seat changes.

Defect found and fixed: `saveResponsibilityChain` deleted a stale canonical seat
but left the legacy coverage row active, and the read policies accept an active
legacy row — so a removed operator kept reading their requirement. The writer now
deactivates the removed rep's legacy row in the same transaction.

## 5. Gates

- `npx tsc --noEmit` clean.
- ESLint changed paths: 0 errors.
- `next build`: exit 0 (production build used for acceptance).
- Full `vitest run`: **612 files / 8161 tests passed**, 0 failed.
- Live RLS suite: **8/8 passed**.
- Browser journey (`scripts/qa/wf-cert-acceptance.mjs`): **PASS** — canonical
  30/12/18, five surfaces reconcile, drawer opens with employee/identity/save,
  transfer preview opens, task create 201 + duplicate 409, reload persists.
- Hydration/theme (`scripts/qa/wf-cert-theme-hydration.mjs`): 0 hydration errors,
  21 desktop/mobile light/dark screenshots in `qa-artifacts/wf-cert-shots/`.

## 6. Remaining blockers (owner-controlled)

1. **Deploy dispatch.** `gh workflow run "Deploy Relay"` returns
   `HTTP 403 Must have admin rights to Repository`. Production stays at
   `11916d43` until an owner dispatches the approved `5d3b5c66` with
   `confirm_production_release == "I APPROVE"`. The release gate then certifies
   the exact SHA.
2. **Production migrations** `20261229010000`, `20261230010000`,
   `20261234000000`, `20261235000000` apply through that deploy.
3. **Historical remediation / backup** remain owner-authorized; no production
   history was read or changed.

## 7. Production closure status (2026-12-17)

| Item | Value | Evidence |
|---|---|---|
| Production SHA | `11916d43e3e513a200ed3087892bf2714253e100` | `/api/version`, `/api/deploy-status` (`state: live`, build `2026-12-16T23:16:23Z`) |
| Approved release | `5d3b5c66f49ca92d971cd9f5222e60d2cbe0c99e` | `main` / `origin/main` |
| Deployed? | **No** — production is one release behind the approval | `/api/version` |
| Production migrations | `applied=0 skipped=279 failed=0` at the `11916d43` deploy | deploy run `49929176943` log |
| Production release gate | `release gate certified for 11916d43…: lint-typecheck-build, test, release-gate all succeeded` | deploy run `49929176943` log |
| Health | `/`, `/pricing`, `/docs` 200; `/dashboard`, `/team`, `/performance`, `/upwork`, `/reports/business` 307; `/api/upwork-os/overview` 401 | unauthenticated probes |
| Approved-release gate | `release gate certified for 5d3b5c66…: lint-typecheck-build, test, release-gate all succeeded` | `scripts/release-gate-certification.mjs` |

**Not certified in production:** the dynamic Performance lanes, the seat
revocation fix and the duplicate-task 409 are not live because `5d3b5c66` has
not been dispatched. Authenticated production surfaces could not be walked:
no owner production credentials are available in this session, so verification
is limited to unauthenticated routing plus the deploy-log migration/gate
evidence. No production data was mutated and no prospect was contacted.
