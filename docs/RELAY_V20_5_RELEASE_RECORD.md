# RELAY V20.5 — final intelligence integration

Baseline: certified V20.4 `origin/main` `8b16f8f3` (code `304d8d83`). Production at
the start of this increment: `883f497d` (unchanged; nothing from V20.4/V20.5 has
been deployed).

This record combines two parallel V20.5 efforts that were integrated into one
authority: the matching/eligibility/audit repairs and the profile-intelligence
consistency layer. Both build on the V20.4 optimization lifecycle; no second
optimization or profile-versioning system was created.

## P0 — confirmed production intelligence defects

| # | Defect | Fix |
|---|---|---|
| 1 | `ensureJobMatches` queried `db.from('profile')` (no such table) and silently returned 0, so no job match was ever computed. | reads `profiles`; the live tests assert a match is written. |
| 2 | The `/jobs` page built its profile selector from owner-only `listProfiles()`, so a manager/owner with no own profile had an empty scope. | the page now uses the actor's canonical executable scope (`analysisEligibility` + `listAnalysisEligibleProfiles`). |
| 3 | Match caches were computed only on page view and never refreshed; a new job or dossier change was invisible. | the scheduled `job-inventory` worker calls `refreshJobMatches`; `ensureJobMatches` is revision-aware; profile edits call `invalidateJobMatches`. |
| 4 | For You was coerced to Ready Today (not in `VIEWS`), and Ready Today was driven by the profile-agnostic inventory bucket. | `for-you` is a real view; both views join `job_matches` for the selected profile and order by the computed score. |
| 5 | Upwork eligibility was filtered on `profiles.platform`, which defaults to `linkedin` on import and disagrees with the executable identity. | `SenderProfile.channels` (populated from active `revenue_identities`) is the eligibility authority; `filterSendersByChannel` replaces every platform-column filter. |
| 6 | Project Catalog, Proposal Studio and the Upwork surfaces ranked/selected from different sets. | every surface uses the same active-channel sender set. |
| 7 | A single knowledgeable candidate could read as a flat 100% and auto-apply. | `matchOrgWide` caps a single-candidate comparison at 85 and downgrades `apply` to `consider`; `rankSendersForLead` separates relative `profileMatch` from absolute `suitability` and never normalises one candidate to 100%. |
| 8 | No mandatory requirement gate: a high heuristic score could promote a role with none of the required skills evidenced. | `computeJobMatch` treats an empty required-technical-skill match as a hard incompatibility and adds approved-evidence, seniority and experience gates. |
| 9 | Irrelevant engineering roles could be recommended to a growth specialist. | the hard gate marks such a role `not_eligible`; the approved-evidence gate caps partial overlap at `requires_verification`, which Ready Today excludes. |

## P1 — profile intelligence consistency

- **Revision authority** (`src/lib/profiles/revision.ts`, migration
  `20261250000000`): `profiles.revision` is bumped by the canonical writers
  (manual edit, knowledge edit, CV replacement, enrichment apply, batch import
  merge). A bump invalidates `profiles.ai_context`, writes a durable
  `activity_log` event, and `job_matches.profile_revision` forces a recompute.
- **AI-context lifecycle** (migration `20261250000000` from the mission work and
  `src/lib/profile-intelligence/ai-context.ts`):
  `profiles.ai_context_revision` / `ai_context_freshness` /
  `ai_context_updated_at` / `ai_context_source_revision`, an append-only
  `profile_ai_context_versions` table, and a deterministic builder from approved
  fields. Profile/knowledge edits mark the context stale and drop cached matches;
  `POST /api/profile-intelligence/profiles/[id]` rebuilds it.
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
- **Durable audit**: the knowledge route now writes the canonical
  `accountability_audit_log` shape (`event_type='profile_knowledge_changed'` +
  `detail`, with `rep_id`/`actor_id`) inside the same transaction as the edit;
  `activity_log` rows are written for manual edits, CV replacements, enrichment
  applies and import merges.
- **Approved context propagation**: `ai_context` capabilities/technologies/safe
  claims feed `buildCv`, the generation claim gate, `toClaimableText` and
  `formatProfileBlock`; prohibited claims are added to the claim gate's forbidden
  list.
- **Divisions**: `organization_divisions` + `reps.division_id` and the owner/manager
  admin API. Division is a classification only; it never changes access.

## P2 — usability and acceptance

Browser journeys (real UI, `scripts/qa/v20-scenario-{a..e,g}-browser.mjs` and
`v205-scenario-h-browser.mjs`):

- A–E, G: PASS.
- **H**: profile optimization assign → rep start/prepare/submit → admin approve →
  mark applied → append-only version history; Fiverr gig draft → prepared →
  review → approved → applied → buyer outcome; Contra opportunity same workflow;
  Direct Apply reply / interview / outcome records on a saved application. PASS.
- The optimization admin exposes a per-item **History** dialog.

Legacy V16 journey: **34/34 steps and 5/5 security checks PASS** on freshly
provisioned fixtures (`node scripts/qa/v15-fixtures.mjs` first). No assertion was
weakened.

Independent-audit findings not changed in V20.4, with evidence:

- **`record_activity_event` has no seat guard** — genuinely non-applicable: the
  HTTP boundary `/api/accountability/event` calls
  `isRevenueIdentityAssignedToRep` and returns 403 otherwise before invoking the
  writer; `tests/accountability-event-evidence.test.ts` and
  `tests/target-plan-contracts.test.ts` pin that boundary.
- **A MEMBER may record on their own Direct Apply application** — intentional: a
  rep records their own work. The POST path writes `rep_id = auth.repId` and the
  credit call requires the actor to hold the identity's execution seat.

## P3 — production readiness and database authority

Authorized read-only evidence (no credentials exposed, no infrastructure
changed):

| Fact | Evidence |
|---|---|
| Production release | `/api/version` `sha=883f497d…`, `/login` 200; VPS `relay-current` → `883f497d…`; pm2 `relay` online. |
| Actual database | VPS `.env.production` → `127.0.0.1:5432/relay_local`; `select version()` = **16.16**. |
| Ledger | `supabase_migrations.schema_migrations` = **278**, head `20261237000000`; V20.4 tables = **0**. |
| Live data | 8 profiles, ~17k jobs, 5 job matches (read-only counts). |
| Aiven host | `.env.local.aiven-bak` / `supabase/aiven/CUTOVER.md` name `pg-393a7079-….h.aivencloud.com:22864/relay_prod_final`; DNS returns **NXDOMAIN**. |
| Neon | Both `relay-production` projects are retired snapshots: no `job_inventory_index`, 0 jobs, no app schema. |
| Reconciliation | The actual database authority is the **VPS-local PostgreSQL 16.16 `relay_local`** — exactly the infrastructure the PITR runbook documents. The "Aiven production database" is a stale report; `authProvider=aiven` is the Better Auth provider name, not the DB host. |

Migration rehearsals:

- **Fresh install**: **294 applied, 0 failed** (4 historical demo/policy seeds
  skipped by policy).
- **Fresh schema rehearsal** (`v205-migration-rehearsal.mjs`): **20/20 PASS** —
  columns/indexes, RLS, marketplace audit FKs, AI-context version table and
  divisions, all four V20.5 migrations re-applied twice with no duplicate objects.
- **Incremental from the deployed baseline** (`v205-incremental-rehearsal.mjs`):
  baseline built at `20261237000000`, pending set applied through the canonical
  runner — **13 applied, 0 failed**.
- Defect found and fixed during acceptance: deleting a rep who had applied a
  marketplace preparation violated `mp_application_order` because the FK was
  `on delete set null`; `20261251000000` changes `applied_by`/`approved_by` to
  `on delete restrict`. The scenario-E fixture cleanup removes preparations
  before reps.

## Gates

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| eslint (changed files) | 0 errors |
| Full unit suite | **8235 pass, 0 fail** (88 skipped) |
| Live PostgreSQL suite | **256 pass, 17 skipped, 0 fail** |
| `next build` | pass |
| Browser A–E + G + H | PASS |
| Legacy V16 journey | 34/34 steps, 5/5 security |
| Fresh migration rehearsal | 20/20 PASS |
| Incremental migration rehearsal | 15 applied, 0 failed |

## Final release SHA and owner action

**Certified release SHA: `c06b1e9f1fdc1959f9da3c5902a94292b1d8cdc0`**.
`node scripts/release-gate-certification.mjs --sha c06b1e9f… --require
lint-typecheck-build,test,release-gate` → **certified: all three succeeded**.
A fresh clone of `main` at that SHA is clean and identical.

Deploy remains owner-gated. `Deploy Relay` dispatch returns
`HTTP 403 Must have admin rights to Repository` for the authenticated account
(`push: false`, `admin: false`); it is not retried.

Owner action: dispatch `Deploy Relay` on `aneebiqbal/bpule.relay` with
`release_sha = c06b1e9f1fdc1959f9da3c5902a94292b1d8cdc0` and
`confirm_production_release = I APPROVE`.
Link: https://github.com/aneebiqbal/bpule.relay/actions/workflows/deploy.yml

After dispatch, verify: `/api/version` `sha` equals the dispatched SHA; `/login`
200; the rep Today lanes render; `/api/admin/assignments/removal` is still
admin-only; For You / Ready Today show computed matches for a selected profile.
