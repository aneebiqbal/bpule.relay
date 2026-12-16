# Integrated stabilization & Workforce continuation — closure report

Production baseline before this work: `7a7ce079`. Production now: **`ed13ec25`
(`ed13ec2`)**, `env=production`, build `2026-12-16T22:27:44Z`.
`main` and production are in sync; `/upwork`, `/upwork/catalog` → 307,
`/api/upwork-os/overview` → 401 (deployed, auth required).

## 1. Integrated CI restored

The `test` job had 9 failures; the `release-gate` job runs the full suite and
exposed 6 more (one overlapped), for 15 distinct failing assertions. Every root
cause was fixed; no test was deleted and no assertion was weakened to pass.

| Failure | Classification | Fix |
|---|---|---|
| Rep Home waiting-on-client count | functional gap from the dashboard recomposition | restore the canonical stat + `/chats?view=waiting_them` deep link |
| Rep Home follow-ups label / Inbox deep-link form | outdated copy + JSX-form assertion | case-insensitive label; assert destination strings |
| Today caught-up empty state | stale inline copy | assert the canonical terminal state (`Nothing in this view.`) |
| Rep Home day-off honesty | stale copy | assert current `No target due today` copy; logic already withholds shortfall |
| Coaching workflow on Employee 360 | component extraction | assert `RepHeaderActions` mounts `WorkflowActions only={['coaching']}` |
| Next-action surface | removed mount | remount read-only `NextActionBanner` on the dashboard |
| Service-boundary allowlist | broken contract: `admin/system` reads fail-closed `operational_jobs` | explicit allowlist entry with justification |
| Migration ledger duplicates | concurrent-mission prefix collision | rename the two **not-yet-deployed** core migrations; deployed Upwork names unchanged |
| `/onboarding-journey` proxy coverage | missing protected prefix | add to `PROTECTED_PREFIXES` |
| Send-limits admin control | brittle source regex | assert guard-to-panel order and presence |
| Training review mapping | signature drift (`events` arg) | allow the third argument |
| Onboarding migration path | renamed file | update contract + backlog reference |

Verification: isolated worktree of the branch, `tsc` clean, `eslint` 0 errors,
**610 test files / 8151 tests passed, 0 failed**, `next build` green. On the exact
merge SHA `bb21768b`, GitHub reported `lint-typecheck-build`, `test` and
`release-gate` all **success**.

## 2. Deployment gate integrity

**Why run `49882206729` succeeded while CI was red:** `deploy.yml` had only the
manual `I APPROVE` gate. Nothing consulted check runs, so authorization silently
substituted for engineering certification.

**Fix:** `deploy.yml` now runs `scripts/release-gate-certification.mjs` after
resolving `RELEASE_SHA`. It fails unless `lint-typecheck-build`, `test` and
`release-gate` have **completed/success for the exact commit being released**,
polling up to 20 minutes. `I APPROVE` authorizes the operator; it no longer
certifies the artifact. Workflow permissions gained `checks: read`.

Evidence from the two deploys performed:

```
release gate certified for bb21768b…: lint-typecheck-build, test, release-gate all succeeded
release gate certified for ed13ec25…: lint-typecheck-build, test, release-gate all succeeded
```

No emergency bypass was added: none existed and none was explicitly authorized.

## 3. Financial authority reconciliation (Upwork ↔ client_contracts)

`client_contracts` remains canonical. Findings: Upwork outcomes were invisible to
company revenue (`revenueSummary` skipped every lead-less row), there was no key
preventing manual double entry, and `upwork_os_outcomes` has no unique `job_id`
(so re-recording duplicates evidence).

Implemented additive workflow:

- Migration `20261234000000_client_contracts_upwork_attribution.sql`: adds
  `upwork_job_id` / `upwork_outcome_id` and a **unique partial index** on
  `(organization_id, upwork_job_id)` — one confirmed job, one contract.
- `src/lib/revenue/upwork-attribution.ts`: pure planner + org-scoped writer.
  Offers/negotiations create nothing; agreed value is never treated as invoiced
  or collected; invoiced/collected only rise.
- `revenueSummary` counts lead-less rows only when they carry `upwork_job_id`;
  attributed contracts remain filterable as `sourceBucket: 'upwork'`.
- `scripts/upwork-reconcile-contracts.mjs`: tenant-scoped, dry-run by default;
  `--apply` requires `--approve "I APPROVE RECONCILE"`.

Dry-run evidence (`artifacts/upwork-revenue-os/financial-reconciliation.json`,
isolated local fixture): 1 insert, agreed 5000 / invoiced 2000 / collected 0;
after apply, replan reports **1 unchanged** (idempotent). Production apply is
owner-gated; historical production data was not read or changed.

## 4. Workforce assignment acceptance (isolated browser)

Cloned database `relay_work_accept`, dev server on `127.0.0.1:3211`, Playwright.
Owner assigned **Ibtihaj** (seeded rep `aaaaaaaa-…-0003`, renamed in the clone)
a recurring **30 email preparations** requirement on *Aneeb · Email*; Ibtihaj
recorded **12** qualifying events through the canonical writer.

Canonical `/api/admin/accountability`: email lane `target 30 / completed 12 /
remaining 18`; Ibtihaj `personal 30 / completed 12`.

Surfaces: **Team PASS** (`Email 12/30`), **Rep Dashboard PASS** (`18 left`, `12 / 30
profile progress · 12 your contribution`), **Profile 360 PASS** (`12 / 30`,
`Ibtihaj 12`). **Employee 360 PARTIAL** (aggregate 12/34, identities list the
channel but not its 12/30) and **Performance PARTIAL** at `bb21768` (metric
categories lacked the email lane). Evidence: `artifacts/workforce-acceptance/`,
`docs/workforce-assignment-acceptance.md`.

Newer Workforce commits on `main` (`2e946996`, `69d6d984`, `ed13ec25` — "workforce
execution truth, universal assignment drawer, profile transfer") add canonical
email-lane handling to Performance (`TARGET_TYPES` includes `email`) and seat
read fixes. Their gates are green; the five-surface browser check should be
repeated on `ed13ec25`/production to confirm the two partial surfaces.

## 5. Genuine remaining blockers

1. **Authenticated production certification of the Upwork surfaces** was not
   performed: no owner production credentials are available in this session.
   Unauthenticated probes only prove routing/auth (307/401). Required: an
   authorized session walkthrough of Today, extraction, matching, profiles,
   Proposal Studio/history, referral, lifecycle, replies, interview prep,
   Catalog, Connects budgets, learning, admin analytics; plus the six Upwork
   migrations and runtime compatibility.
2. **Historical lifecycle production dry run** was not run: it needs the
   production database credential (`scripts/upwork-recover-lifecycle.mjs`
   dry-run). No production mutation was attempted.
3. **Five-surface Workforce parity** on the newest commit (Employee 360,
   Performance) needs a browser re-run against `ed13ec25` or production.
4. `upwork_os_outcomes` still lacks a uniqueness rule on `job_id`; deferred under
   the feature freeze (the attribution planner collapses duplicates).

## 6. Final state

- Final release SHA: `ed13ec25379eb18cf4bda06840943a22410183aa` (`ed13ec2`).
- Deploy run `49920299483` **success**; migrations `applied=1 skipped=278 failed=0`
  (previous verified deploy `bb21768b`: `applied=4 failed=0`).
- All three required release gates green on the exact released SHA.
- No real applications, client messages, Connects purchases or production
  historical mutations were made.
