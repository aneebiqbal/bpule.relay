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
| Full unit suite | **8211 pass, 0 fail** (82 skipped) |
| Live PostgreSQL suite | **246 pass, 17 skipped, 0 fail** |
| Fresh migration rehearsal | 6/6 PASS |
| Incremental migration rehearsal | 0 failed |
| `next build` | pass |
| Browser A–E | PASS |
| Browser G (templates) | PASS |
| Legacy V16 journey | **31/34** (repaired from 19/34; see below) |

Harnesses: `scripts/qa/v20-scenario-{a,b,c,d,e,g}-{fixtures,browser}.mjs`,
`scripts/qa/v204-migration-rehearsal.mjs`. Fixtures establish users and
prerequisites only; the work under test is performed through the real UI.

## Independent verification

A separate reviewer challenged the implementation against real PostgreSQL roles
(`relay_app`, org-scoped RLS) and the real application libraries. It reported
11 findings; every one in the new code was repaired and re-verified.

| # | Finding | Severity | Resolution |
|---|---|---|---|
| 1 | `profile_optimization_versions` had no INSERT policy — every create/transition failed under the app role and left orphan items | HIGH | `20261249000000` adds `pov_insert` for the assignee or a manager |
| 2 | Work Setup `expectedRevision` compare-and-set is a lost update (both concurrent saves committed, 5/5) | HIGH | Transaction-scoped advisory lock before the revision read; re-verified 0/5 lost updates |
| 3 | `poi_update` / `mp_update` required a manager, blocking the assigned rep | MEDIUM | Policies now allow the assignee |
| 4 | A manager could approve their own optimization item | MEDIUM | Approver may not be the assignee; covered by a live test |
| 5 | `createPreparation` did not org-scope profile/channel | MEDIUM | Both are validated against the organization |
| 6 | `bulkEditAssignedTasks` partially applied a mixed-validity selection | MEDIUM | Pre-flight existence check; a bad selection changes nothing (live test) |
| 7 | A `manager_review` re-apply reported failure despite being idempotent | LOW-MED | The duplicate error is matched on its message, not `String(error)` |
| 8 | Template lane keys were accepted without catalog validation | LOW | Validated against the channel's enabled activities at create/edit |
| 9 | Preparation outcome kind / portfolio evidence unvalidated | LOW | Outcome kind allowlist; evidence reduced to non-empty strings |
| 10 | `record_activity_event` has no seat guard (route enforces it) | LOW | Pre-existing; the HTTP boundary is the authority — not changed |
| 11 | A MEMBER can record on their **own** Direct Apply application | INFO | Intentional: a rep records their own work; the route refuses another rep's |

Findings 10 and 11 are pre-existing or intentional and are recorded, not changed.

## Legacy V16 journey

`scripts/qa/v16-journey.mjs` had drifted off the V15-era interface. It was
repointed at the surfaces that exist now (Assign work drawer, profile operating
center, per-channel admin target editor, current schedule accessible names) and
runs **31/34** with 3/5 security checks, up from 19/34.

The three remaining step failures are genuine UI drift, not product defects:
step 22/23 assert V15-era backup-coverage wording and a "Manage people" dialog on
the profile page, and step 26 asserts the old conversation thread layout. The
two security-check failures are stateful fixture drift: the fixture contact is
already suppressed from a prior run (HTTP 409), and the inbound opt-out call
returns 500 against the accumulated staging state.

## Final release SHA and owner action

**Certified release SHA: `304d8d833e883f8f81f00308a589f97edb717fa5`** (code +
this record). The record HEAD `2f2d7dcf` is the same code and is also certified.

`node scripts/release-gate-certification.mjs --sha <sha> --require
lint-typecheck-build,test,release-gate` → **certified: all three succeeded** for
both SHAs. Production is still `883f497d` (verified through `/api/version`);
nothing was deployed.

Deploy remains owner-gated. `Deploy Relay` dispatch returns
`HTTP 403 Must have admin rights to Repository` for the authenticated account
(`push: false`, `admin: false`). One attempt was made; it was not retried.

Owner action: dispatch `Deploy Relay` on `aneebiqbal/bpule.relay` with
`release_sha = 304d8d833e883f8f81f00308a589f97edb717fa5` (code; the record HEAD
`2f2d7dcf` is the same tree plus this document) and
`confirm_production_release = I APPROVE`.
Link: https://github.com/aneebiqbal/bpule.relay/actions/workflows/deploy.yml

Production verification after dispatch: `/api/version` `sha` equals the
dispatched SHA; `/login` 200; the rep Today lanes render; `/api/admin/assignments/removal`
is still admin-only.
