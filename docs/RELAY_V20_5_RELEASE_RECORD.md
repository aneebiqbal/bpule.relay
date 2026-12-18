# RELAY V20.5 — final intelligence integration

Baseline: certified V20.4 `origin/main` `8b16f8f3` (code `304d8d83`). Production at
the start of this increment: `883f497d` (unchanged; nothing from V20.4/V20.5 has
been deployed).

This increment fixes the confirmed production intelligence defects, completes the
profile-intelligence consistency layer on top of the V20.4 optimization
lifecycle, proves the V20.4 surfaces in a real browser, and reconciles the
production database authority.

## P0 — confirmed production intelligence defects

| # | Defect | Fix |
|---|---|---|
| 1 | `ensureJobMatches` queried `db.from('profile')` (no such table) and silently returned 0, so no job match was ever computed. | `src/lib/job-discovery/service.ts` reads `profiles`; the live test asserts a match is written. |
| 2 | The `/jobs` page built its profile selector from `listProfiles()` (`rep_id = me`). A manager/owner with no own profile had an empty scope, so For You / Ready Today had no person to recommend for. | `src/app/(app)/jobs/page.tsx` uses `listAllProfiles()` for manager/admin/owner, own profiles for a rep. |
| 3 | Match caches were computed only on page view and never refreshed; a new job or dossier change was invisible. | The scheduled `job-inventory` worker now calls `refreshJobMatches` for every organization on the same 15-minute tick. `ensureJobMatches` is revision-aware. |
| 4 | For You was coerced to Ready Today (not in `VIEWS`), and Ready Today was driven by the profile-agnostic inventory bucket. | `for-you` is a real view; both views join `job_matches` for the selected profile and order by the computed score. |
| 5 | Upwork eligibility was filtered on `profiles.platform`, which defaults to `linkedin` on import and disagrees with the executable identity. | `matchProfilesToJob` and `loadOrgUpworkSenders` use the active Upwork revenue identities; the platform column never filters. |
| 6 | Project Catalog, Proposal Studio and the Upwork surfaces ranked/selected from different sets. | Catalog/Upwork surfaces use the canonical Upwork sender set; Proposal Studio ranks exactly the selectable assigned set. |
| 7 | A single knowledgeable candidate could read as a flat 100% and auto-apply. | `matchOrgWide` caps a single-candidate comparison at 85 and downgrades `apply` to `consider`; `comparisonReady` stays false. |
| 8 | No mandatory requirement gate: a high heuristic score could promote a role with none of the required skills evidenced. | `computeJobMatch` applies required-skill, seniority and experience gates using approved evidence only (verified/strong proof + role history). |
| 9 | Irrelevant engineering roles could be recommended to a growth specialist. | The gate caps a role with no approved overlap at `requires_verification`; Ready Today excludes it. Covered by `tests/job-discovery-match.test.ts`. |

## P1 — profile intelligence consistency

Extended the V20.4 `profile_optimization_items` / `profile_optimization_versions`
lifecycle; no second optimization or profile-versioning system was created.

- **Revision authority** (`src/lib/profiles/revision.ts`, migration
  `20261250000000`): `profiles.revision` is bumped by the canonical writers
  (manual edit, knowledge edit, CV replacement, enrichment apply, batch import
  merge). A bump invalidates `profiles.ai_context`, writes a durable
  `activity_log` event, and `job_matches.profile_revision` forces a recompute.
- **Stale `ai_context` detection** (`approvedAiContext`): a context is current
  only when it is non-empty, stamped with the current revision, and generated at
  or after the last profile edit. Discovery, matching and proposals read the
  derived helper, never the raw column.
- **Version-aware cache invalidation**: `job_matches` stores
  `profile_revision` / `profile_updated_at`; `ensureJobMatches` recomputes only
  on a revision or profile-timestamp change. Proven by
  `tests/profile-revision-live.test.ts`.
- **Approved dossier precedence** (`loadSenderProfiles`): the latest approved
  `upwork_os_profile_dossiers` row supplies the sender's title/skills/positioning;
  a draft never overrides it.
- **Channel-specific positioning**: `profiles.positioning_by_channel` is exposed
  through `ProfileEvidence` alongside the profile-level `positioning`.
- **Conflicting CV detection** (`buildProposal`): a name match whose stated role
  or employer contradicts the approved dossier is surfaced as a warning before
  approval.
- **Document replacement**: a CV replacement records before/after paths, bumps the
  revision, invalidates the derived context and cached matches. The existing
  dossier approval workflow remains the approval authority.
- **Material change audit**: `activity_log` rows are written for manual edits,
  knowledge edits, CV replacements, enrichment applies and import merges.
- **Approved context propagation**: `ai_context` capabilities/technologies/safe
  claims feed `buildCv`, the generation claim gate, `toClaimableText` and
  `formatProfileBlock`; prohibited claims are added to the claim gate's forbidden
  list.

## P2 — usability and acceptance

Browser journeys (real UI, `scripts/qa/v20-scenario-{a..e,g}-browser.mjs` and
`v205-scenario-h-browser.mjs`):

- A–E, G: PASS.
- **H (new)**: profile optimization assign → rep start/prepare/submit → admin
  approve → mark applied → append-only version history; Fiverr gig draft →
  prepared → review → approved → applied → buyer outcome; Contra opportunity same
  workflow; Direct Apply reply / interview / outcome records on a saved
  application. PASS.
- The optimization admin now exposes a per-item **History** dialog (the V20.4
  page had no version-history UI).

Legacy V16 journey: **34/34 steps and 5/5 security checks PASS** when run against
freshly provisioned fixtures (`node scripts/qa/v15-fixtures.mjs` first). The
three previous step failures and two security failures were stateful fixture
drift (a completed coverage assignment and an opted-out lead left by an earlier
run); the journey header now states the prerequisite. No assertion was weakened.

Independent-audit findings not changed in V20.4, with evidence:

- **`record_activity_event` has no seat guard** — genuinely non-applicable: the
  HTTP boundary `/api/accountability/event` calls
  `isRevenueIdentityAssignedToRep` and returns 403 otherwise before invoking the
  writer; `tests/accountability-event-evidence.test.ts` and
  `tests/target-plan-contracts.test.ts` pin that boundary.
- **A MEMBER may record on their own Direct Apply application** — intentional: a
  rep records their own work. The POST path writes `rep_id = auth.repId` and the
  credit call requires the actor to hold the identity's execution seat
  (`isRevenueIdentityAssignedToRep`). Scenario D proves the rep's own workflow.

## P3 — production readiness and database authority

Authorized read-only evidence (no credentials exposed, no infrastructure
changed):

| Fact | Evidence |
|---|---|
| Production release | `/api/version` `sha=883f497d…`, `/login` 200; VPS `relay-current` → `883f497d…`; pm2 `relay` online. |
| Actual database | VPS `.env.production` → `127.0.0.1:5432/relay_local`; `select version()` = **16.16**. |
| Ledger | `supabase_migrations.schema_migrations` = **278**, head `20261237000000`; V20.4 tables (`work_templates`, `profile_optimization_items`, `job_application_records`, `marketplace_preparations`) = **0**. |
| Live data | 8 profiles, ~17k jobs, 5 job matches (read-only counts). |
| Aiven host | `.env.local.aiven-bak` / `supabase/aiven/CUTOVER.md` name `pg-393a7079-….h.aivencloud.com:22864/relay_prod_final`; DNS returns **NXDOMAIN** and it is unreachable from this workstation. |
| Neon | Both `relay-production` projects are retired snapshots: no `job_inventory_index`, 0 jobs, no app schema. |
| Reconciliation | The actual database authority is the **VPS-local PostgreSQL 16.16 `relay_local`** — exactly the infrastructure the PITR runbook documents (`docs/RELAY_V141_PITR_RUNBOOK.md`). The "Aiven production database" is a stale report; `authProvider=aiven` is the Better Auth provider name, not the DB host. |

Migration rehearsals:

- **Fresh install** (`relay_v205_fresh`): **292 applied, 0 failed** (4 historical
  demo/policy seeds skipped by policy).
- **Fresh schema rehearsal** (`v205-migration-rehearsal.mjs`): **14/14 PASS** —
  new columns/indexes, RLS, marketplace audit FKs, both V20.5 migrations
  re-applied twice with no duplicate objects.
- **Incremental from the deployed baseline** (`v205-incremental-rehearsal.mjs`):
  baseline built at `20261237000000`, then the pending set applied through the
  canonical runner — **13 applied, 0 failed**.
- Defect found and fixed during acceptance: deleting a rep who had applied a
  marketplace preparation violated `mp_application_order` because the FK was
  `on delete set null`; `20261251000000` changes `applied_by`/`approved_by` to
  `on delete restrict` so the audit chain survives. The scenario-E fixture cleanup
  now removes preparations before reps.

## Gates

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| eslint (changed files) | 0 errors |
| Full unit suite | **8218 pass, 0 fail** (88 skipped; one AI-provider regression test is intermittently empty and passed on the certified run) |
| Live PostgreSQL suite | **252 pass, 17 skipped, 0 fail** |
| `next build` | pass |
| Browser A–E + G | PASS |
| Browser H | PASS |
| Legacy V16 journey | 34/34 steps, 5/5 security (fresh fixtures) |
| Fresh migration rehearsal | 14/14 PASS |
| Incremental migration rehearsal | 13 applied, 0 failed |

## Final release SHA and owner action

**Certified release SHA: `b64878c8b09887c68d20d9e723b1089b7f699c31`** (V20.5
code). `node scripts/release-gate-certification.mjs --sha b64878c8… --require
lint-typecheck-build,test,release-gate` → **certified: all three succeeded**.

Deploy remains owner-gated. `Deploy Relay` dispatch returns
`HTTP 403 Must have admin rights to Repository` for the authenticated account
(`push: false`, `admin: false`); one attempt is enough and is not retried.

Owner action: dispatch `Deploy Relay` on `aneebiqbal/bpule.relay` with
`release_sha = b64878c8b09887c68d20d9e723b1089b7f699c31` and
`confirm_production_release = I APPROVE`.
Link: https://github.com/aneebiqbal/bpule.relay/actions/workflows/deploy.yml

After dispatch, verify: `/api/version` `sha` equals the dispatched SHA; `/login`
200; the rep Today lanes render; `/api/admin/assignments/removal` is still
admin-only; For You / Ready Today show computed matches for a selected profile.
