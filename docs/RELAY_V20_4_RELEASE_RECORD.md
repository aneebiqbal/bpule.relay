# RELAY V20.4 — final implementation and production readiness

Branch `release/v20-integration` · certified `origin/main` before this release
`f79eb1d5` · production at the start of this release `883f497d`.

This record covers the V20.4 increment: production-release safety (migration
rehearsal), saved work templates, universal profile optimization, the complete
Direct Apply lifecycle, practical Fiverr/Contra workflows, representative
experience finalization, and optional AI-assisted channel configuration.

## Implemented functionality

| # | Area | Commit | What |
|---|---|---|---|
| 1 | Migration safety | `20261243000000` | Reconciles `schedule_overrides.so_select` to the canonical seat policy. Two source migrations were edited after production recorded them, so the ledger would never replay the correction. |
| 2 | Saved work templates | `20261244000000`, `4f320380` | `work_templates` store + admin workspace: create, name, configure channels/activities/quantities/recurrence/evidence/review, duplicate, edit, archive, apply to many accounts with customization. Applies through the canonical `saveWorkSetup` writer. |
| 3 | Profile 360 optimization | `20261245000000`, `b5a5f9cb` | `profile_optimization_items` + append-only `profile_optimization_versions`; platform field catalogs; Assigned → In progress → Prepared → Review → Approved → Applied with requested-change rejection and revision; rep dashboard card independent of channel selection. |
| 4 | Direct Apply lifecycle | `20261246000000`, `abc1c1ea` | `job_application_records` for reply / interview / outcome, with an explicit personal-employment vs company-service distinction. Preparation never counts as submission. |
| 5 | Fiverr / Contra | `20261247000000`, `abc1c1ea` | `marketplace_preparations` with gig / opportunity field sets, portfolio evidence, prepared → review → approved → applied human approval, and recorded buyer inquiries and outcomes. No external publishing. |
| 6 | Representative experience | `e0a8a249` | `CoverageProfileResult.channelIds` so a configured channel never renders as "Other"; the duplicated per-activity breakdown moves behind progressive disclosure and links to its exact records. |
| 7 | Optional AI configuration | `aa667022` | `/api/admin/channels/ai-proposal` — the model only proposes; every proposal is validated against the closed catalog vocabulary, reviewed by an administrator, and labelled when the provider is unavailable. |
| 8 | Manager write scope | `20261248000000`, `10b973d8` | `is_org_manager_or_above()`; the new tables' write policies matched to the route capability gate. |

## Phase 1 — production release safety

- **Remote state verified**: `origin/main` `f79eb1d5`, production `/api/version`
  `883f497d` (unchanged), `/login` 200.
- **Fresh installation**: `staging-bootstrap.mjs` → 283 migrations applied,
  **0 failed** (4 historical demo seeds skipped by policy), 2 organizations /
  4 reps / 12 profiles provisioned.
- **Incremental rehearsal from the deployed baseline** (`883f497d`): a baseline
  database was built from the production commit's own migration tree; every
  pending migration then applied in ledger order — **0 failed**.
- **Rehearsal invariants** (`scripts/qa/v204-migration-rehearsal.mjs`): **6/6 PASS**
  — two custom channels coexist on one person; a duplicate active channel
  identity is rejected; a historical assignment survives channel archival;
  `EXECUTE_RECOVERY` is an allowed job kind; the app role cannot read another
  organization's identities; the ledger is populated.
- **Release-gate certification** of the exact SHA: `lint-typecheck-build`,
  `test`, `release-gate` all succeeded.
- **Defect found and fixed during rehearsal**: the `so_select` seat-authority
  correction existed only in migrations production had already recorded. The
  reconciliation migration converges the policy from the bad state and is
  idempotent (applied twice, verified).

## Confirmed defects resolved

1. Three red unit tests (fixed in `a447683f`, before this increment).
2. A configured channel rendered "Other" in the acknowledgement banner
   (`afd53999`) and in the access-confirmation dialog (`e0a8a249`).
3. `schedule_overrides` read authority could be missing on canonical seats.
4. A manager was authorized by the new routes and then blocked by RLS.

## Acceptance evidence

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| `eslint` (changed files) | 0 errors |
| `qa:contracts` | 80 pass |
| `qa:coverage` | 15 contracts, 0 failed, none skipped |
| Regression corpus + semantic buyer + message quality | 155 pass |
| Full unit suite | 8210 pass; 1 pre-existing flaky benchmark (`intelligence-v2-benchmark`, passes in isolation) |
| Live PostgreSQL suite | **243 pass, 17 skipped, 0 fail** |
| Fresh migration rehearsal | 6/6 PASS |
| Incremental migration rehearsal | 0 failed |
| `next build` | pass |
| Browser A–E | PASS |
| Browser G (templates) | PASS |

Harnesses: `scripts/qa/v20-scenario-{a,b,c,d,e,g}-{fixtures,browser}.mjs`,
`scripts/qa/v204-migration-rehearsal.mjs`. Fixtures establish users and
prerequisites only; the work under test is performed through the real UI.

## Independent verification

A separate reviewer was assigned to challenge the implementation against real
PostgreSQL roles and API requests. Its report is attached below.

## Final release SHA and owner action

Deploy remains owner-gated. `Deploy Relay` dispatch returns
`HTTP 403 Must have admin rights to Repository` for the authenticated account.

Owner action: dispatch `Deploy Relay` on `aneebiqbal/bpule.relay` with the
certified `release_sha` and `confirm_production_release = I APPROVE`.
Link: https://github.com/aneebiqbal/bpule.relay/actions/workflows/deploy.yml
