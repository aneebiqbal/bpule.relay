# RELAY V20.5 — matching, identity, context and audit repairs

Branch `mission/v205` · baseline `8b16f8f3` (V20.4 record HEAD) · production at
the start `883f497d` (unchanged — **nothing deployed**).

## Implemented fixes

| # | Area | Change |
|---|---|---|
| 1 | P0 job matching | `ensureJobMatches` queried the non-existent `profile` table, so every computation returned 0. Now reads `profiles`. The Jobs feed and `recommend` now use the actor's canonical eligible profiles (`listAnalysisEligibleProfiles`) instead of owner-only `listProfiles()`. Added `invalidateJobMatches` / `ensureJobMatchesForProfiles`. |
| 2 | Platform ≠ eligibility | Added `channels` to the sender candidate/profile contract, populated from active `revenue_identities`. Replaced every eligibility filter that keyed on `profiles.platform` (Upwork matching, org-wide Upwork senders, catalog, profile list, opportunities, routing engine, sender suggestion, scoring-v4) with `filterSendersByChannel`. `profiles.platform` is now display metadata only. |
| 3 | Project Catalog | Madiha's profile is `platform=linkedin` but has active Upwork/direct-apply identities; the catalog page filtered on platform and dropped her. It now filters on active channel identity. Her four draft catalogs are untouched. |
| 4 | Matching semantics | `rankSendersForLead` now separates relative `profileMatch`, absolute `suitability`, `eligible` and `confidence`; a mandatory-requirement mismatch caps the score and marks the sender ineligible. Non-discriminating terms (`and`, `business`, `communication`, `experience`, `team`, …) no longer produce skill/proof overlap. A single candidate is never normalised to 100%. |
| 5 | Generic matcher gate | `computeJobMatch` now treats an empty required-technical-skill match as a hard incompatibility (`not_eligible`, score ≤ 15), so generic feed vocabulary cannot rescue an unrelated role. |
| 6 | AI context lifecycle | New migration adds `profiles.ai_context_revision` / `ai_context_freshness` / `ai_context_updated_at` / `ai_context_source_revision` and an append-only `profile_ai_context_versions` table. `src/lib/profile-intelligence/ai-context.ts` deterministically assembles context from approved fields; profile/knowledge edits mark it stale and drop cached matches; `POST /api/profile-intelligence/profiles/[id]` rebuilds it. Stale context can no longer outlive the positioning it describes. |
| 7 | Durable audit | The knowledge route wrote `action`/`target_table`/`previous_value`/`new_value`, which do not exist on `accountability_audit_log`; the insert failed and the error was swallowed. It now writes the canonical `event_type='profile_knowledge_changed'` + `detail` shape with `rep_id` and `actor_id`, inside the same transaction as the edit. The history reader reads the same shape. Other writers that omitted `actor_id` (required by the `aal_insert` policy) now set it. |
| 8 | Divisions | New `organization_divisions` table + `reps.division_id`, owner/manager admin API (`GET/POST /api/admin/divisions`, `PATCH/DELETE /api/admin/divisions/[id]`, `POST /api/admin/divisions/assign`). Division is a classification only; it never changes access. |

## Before / after evidence

- **Match cache:** before, `job_matches` was empty for every profile and For You / shortlist / `recommend` returned null or nothing. After the query fix, `ensureJobMatches` persists a `score_version=3` row (live test on the disposable database).
- **Madiha vs AI Platform Engineer:** `computeJobMatch` before `possible` (matched Python); after `not_eligible` (no required technical skill), score ≤ 15.
- **Madiha vs ML Engineer / Senior Full-Stack:** `not_eligible`; vs Technical SEO, GEO/AEO, ASO, GA4/GTM, Digital Marketing, Content Strategy: `eligible` with suitability 35–70.
- **Generic words:** a profile containing only `business / communication / management / experience / team / and / the` cannot reach 100%.
- **Single candidate:** `suitability < 100` for every regression case.
- **AI context:** after a profile edit, `ai_context_freshness='stale'`; `refreshProfileAiContext` rebuilds and records version 2 (live test).
- **Audit:** `profile_knowledge_changed` rows now persist; the history route reads them.

## Validation

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| `eslint` (changed files) | 0 errors |
| Full unit suite | 8,227+ pass, 0 fail (one flaky timing test re-ran green) |
| Live PostgreSQL suite (new + profile optimization, work templates, marketplace, seat authority) | 28 pass |
| `next build` | pass |
| Migration applied to the disposable database | pass (2 migrations, 0 failed) |

## Not completed / blockers

- **Deploy is owner-gated.** No push to `main` and no production deployment were performed (mission rule: no independent main pushes). Production remains `883f497d`.
- **Divisions UI filtering** is not wired into Team yet; the data model and owner API exist.
- **Profile revision workflow / document-consistency warning** (V20.5 §11–12) and **target activity mapping** (§15) are not implemented; the canonical `profile_optimization_items` and `work_templates` from V20.4 remain the authorities.
- **`profiles.ai_context` legacy consumers**: none exist in the deployed generation path, so the stale field had no live effect; the new lifecycle prevents future drift.
- The worktree's fresh `pnpm install` needed platform native packages copied from the developer store; CI's own install is unaffected.
