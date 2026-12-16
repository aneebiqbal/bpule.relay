# Final Workforce acceptance matrix

Release SHA (main): **`11916d43e3e513a200ed3087892bf2714253e100`** (`11916d4`).
Production SHA: **`11916d4`** — `https://relay.bpulse.dev/api/version`,
`env=production`, build `2026-12-16T23:16:23Z`.
Deploy run `49929176943` **success**; log: `release gate certified for 11916d43…:
lint-typecheck-build, test, release-gate all succeeded`; `applied=0 skipped=279 failed=0`.

Isolation: latest `main` production build, cloned local database
(`relay_wf_final`, `relay_wf_mgmt`), dev/prod servers on loopback, Playwright.
No production data, no external messages, no employee changes outside the clone.

## 1. Five-surface acceptance

Owner assigned **Ibtihaj** 30 email preparations on *Muhammad Aneeb · Email*;
Ibtihaj recorded 12 qualifying actions through `POST /api/accountability/event`.

| Workflow | Expected | Actual | Evidence | Pass |
|---|---|---|---|---|
| Team | Email 12/30, 18 remaining | `Email 12/30`, `12 done · 18 left · alloc 30` | `artifacts/workforce-final/team.txt`, `team.png` | PASS |
| Rep Dashboard | Email 12/30, 18 remaining | `12 / 30 profile progress · 12 your contribution`, `Aneeb · Email · 18 left`, `12 / 30 complete · 18 remaining` | `rep-dashboard.txt/.png` | PASS |
| Employee 360 | Email 12/30, 18 remaining | Profiles tab: `Aneeb · Email`, `Emails 12 / 30`, `Your contribution 12 · 18 remaining` | `employee-360.txt/.png`, `employee-360-overview.*` | PASS |
| Profile 360 | Email 12/30, 18 remaining | `Emails 12 / 30 … 18 left` (after the one-line fix at `11916d43`) | `profile-360.txt/.png` | PASS |
| Performance | Email 12/30, 18 remaining | `Eligible target 12 / 30`, `18 remaining against the personal allocation` | `performance.txt/.png` | PASS |
| Contributing records | 12 real events behind the number | `daily_accountability`: `target_count 30`, `completed_count 12`, 12 distinct `source_event_ids` matching what was posted | `acceptance-matrix.json.txt` | PASS |
| Canonical lane | 30 / 12 / 18 | `/api/admin/accountability`: `targetCount 30, completed 12, remaining 18`, contribution Ibtihaj 12 | `acceptance-matrix.json.txt` | PASS |
| Rep Today sync | 12/30, 18 remaining | `/api/rep/today`: `totalCompleted 12, totalTarget 30, totalRemaining 18` | `acceptance-matrix.json.txt` | PASS |
| Reload persistence | figures survive reload | owner surface reloaded, 12/30 persists | `acceptance-matrix.json.txt` | PASS |

Performance labels the canonical activity family (**Messages**) because email maps
to the `MESSAGES_SENT` target type; the figure is the email requirement's (the
sole allocated lane) and reconciles exactly with the canonical lane.

## 2. Practical owner management

| Workflow | Expected | Actual | Pass |
|---|---|---|---|
| Assign channel requirement | Aneeb · LinkedIn seated to Ibtihaj, requirement 30 | `operators [Ibtihaj]`, `requirement 30, tracked 30` | PASS |
| Change quantity | requirement updates | `requirement 40` | PASS |
| Recurring requirement | template + today's occurrence | `status 201`, template created, occurrence listed | PASS |
| One-time task | created and listed | `status 201`, listed for assignee | PASS |
| Backup operator | backup seated | `backups [{Ahmad, priority 1, source coverage}]` | PASS |
| Transfer responsibility | preview then move, history preserved | preview 2 tasks, apply `transferred: 2`, tasks visible under backup | PASS |
| Remove responsibility | operator removed | operators emptied | PASS |
| Removed operator execution | refused | `POST /api/accountability/event` → **403 “Identity not assigned to you.”** | PASS |
| Completed work inspection | canonical completed work visible | email lane `12 / 30`, `remaining 18` | PASS |
| Persistence + rep sync | survives reload, rep sees target | owner shows Ibtihaj; Rep Today `30 / 12` | PASS |

Evidence: `artifacts/workforce-final/management-matrix.txt`;
screenshots `mgmt-team`, `mgmt-employee`, `mgmt-profile`, `mgmt-performance`,
`mgmt-rep-dashboard`.

## 3. Financial integration

| Check | Expected | Actual | Pass |
|---|---|---|---|
| Confirmed Upwork outcome enters `client_contracts` | exactly one row | one attributed row, `upwork_job_id` set | PASS |
| Duplicate prevention | second attribution impossible | direct duplicate insert rejected: `cc_org_upwork_job_idx` | PASS |
| Offers create no revenue | offer-only job ignored | offer job produced no proposal/contract | PASS |
| Agreed ≠ collected | separate values | agreed 5000, invoiced 2000, collected null | PASS |
| Repeated processing | idempotent | replan `unchanged 1`; `--apply` again `0 insert, 0 update`; count stays 1 | PASS |
| Business Intelligence reflects canonical | same values | `/api/revenue`: `bySource upwork 5000/2000/0`; totals 10000/2000/2000 match canonical buckets | PASS |
| Historical reconciliation | dry run only | no production read/write; production apply remains owner-gated | PASS |

## 4. Visual acceptance

Screenshots: `artifacts/workforce-final/desktop-team.png` (with the **Assign
work** drawer open), `desktop-profile-360-transfer.png` (Transfer open work
dialog), `desktop-employee-360(-profiles)`, `desktop-performance`,
`desktop-bi`, `desktop-rep-dashboard`, plus `dark-*` and `mobile-*`.

- Desktop 1440 and mobile 390: **0 px horizontal overflow** on every surface.
- Light and dark themes render; drawer and transfer dialog are readable.
- No confirmed usability defect outstanding.

## 5. Production verification

| Item | Result |
|---|---|
| Production SHA | **verified** `11916d4`, `env=production` |
| Release gates on exact SHA | **verified** lint-typecheck-build / test / release-gate success |
| Deploy approval | run `49929176943`, `I APPROVE`, gate step logged SHA certification |
| Migrations | `applied=0 skipped=279 failed=0` |
| Authenticated production data inspection (§3 of the brief) | **BLOCKED** — no owner production credentials available in this session; only unauthenticated route/auth probes were possible |
| Historical production lifecycle dry run | **not run** — requires the production DB credential; no production mutation attempted |

## 6. Residual defects / risks (not marked passed)

1. **Transfer apply can fail non-atomically.** With two open `REVIEW` tasks for
   the same assignee/profile, `applyTransfer`/`applyProfileTransfer` updates in
   a loop; the second update hits `assigned_tasks_open_review_key` (one open
   review per assignee/profile) and the route returns 500 after the first move
   already persisted. Reproduced on the isolated build. Normal single-review
   transfers pass. Root cause is the business uniqueness rule plus a non-
   transactional loop; fixing it means skipping/report-conflicts or a stored
   procedure, which is deferred to keep this release scoped.
2. **`upwork_os_outcomes` has no unique `job_id`.** The attribution key prevents
   double company revenue, but the evidence ledger can still hold duplicates;
   deferred under the feature freeze.
3. Owner-authenticated production inspection remains the one untested path.

Feature development is frozen; no further scope added.
