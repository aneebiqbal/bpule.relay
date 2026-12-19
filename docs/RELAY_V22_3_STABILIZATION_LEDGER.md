# RELAY V22.3 — Stabilization ledger

Carried forward from V21.2 closure and V22.1 delivery. None of these block the
certified, deployed V22.1 (`68640a96`); they are the known-latent list for the
next stabilization pass.

## 1. Unregistered `jsonb` columns (31)

The Postgres/Neon driver stringifies arrays/objects only for columns listed in
`JSONB_COLUMNS` (`src/lib/db/neon.ts`). A JS array bound for an unlisted `jsonb`
column is sent as a Postgres array literal and fails with
`invalid input syntax for type json`. V21.2 fixed the two competitor-research
columns (confirmed defect). These 31 remain unregistered — a latent 500 for any
future write path that binds an array/object to them:

```
communication_preferences.evidence
company_knowledge_entries.product
company_knowledge_revisions.product
decision_history.evidence
marketplace_preparations.outcome
marketplace_preparations.payload
marketplace_preparations.portfolio_evidence
opportunity_dossiers.context
opportunity_dossiers.contradictions
opportunity_dossiers.decision_makers
opportunity_dossiers.evidence
opportunity_dossiers.freshness
opportunity_dossiers.intent_reasons
opportunity_dossiers.risks
opportunity_dossiers.service_fit
opportunity_dossiers.signals
preference_updates.new_value
preference_updates.previous_value
recommendation_feedback.after
recommendation_feedback.before
relay_daily_digest.payload
relay_executive_briefs.payload
relay_ideal_customer_profiles.must_have
relay_ideal_customer_profiles.negative
relay_ideal_customer_profiles.nice_to_have
sender_confirmations.evidence
training_curriculum_days.skills
training_curriculum_exercises.expected_points
training_curriculum_exercises.rubric
upwork_applications.profile_match
work_templates.lanes
```

**V22.1 impact:** none. The V22.1 surfaces (Sales overview, Today, task delete,
Employee 360, profile-update entry points) do not write these columns; all gates
are green. **V22.3 action:** register them (or audit each write path and add a
sync test so the registry cannot drift again).

## 2. Fresh-install / migration dependencies

- `0008_phase_7_eval_fewshot_semantic.sql` and `0020_multi_tenant_foundation.sql`
  are **not defective**: both apply cleanly on an ordered fresh database
  (bootstrap → `0001…`). Earlier “failures” were a rehearsal artifact — a first
  run failed at `0001` (missing `auth` schema), leaving the ledger partial, so
  `0042`’s overload made `0008`’s no-arg call ambiguous and `0020` cascaded.
- On a genuinely empty database the chain still fails at pre-existing
  seed/bootstrap dependencies: `0044`, `0079`, `0080`,
  `20261105120000_production_read_scope` (ledger schema),
  `20261106150000_revoke_anon_default_privileges` (`auth_user_mapping`),
  `20261119150000_fix_reps_auth_fk` (`neon_auth` schema). These expect the
  Aiven bootstrap (`supabase/aiven/bootstrap.sql`) and the app schema to exist
  first; they are not V22.1 code paths.
- The apply guard refuses to migrate a database that has public tables but an
  empty ledger. That is intentional fail-closed behaviour; a fresh rehearsal
  must drop the bootstrap shim (`public.auth_user_mapping`,
  `supabase_migrations`) before applying, or seed the ledger.

**V22.3 action:** decide whether to make the seed migrations bootstrap-ordered or
document the supported fresh-install sequence; do not change production history.

## 3. Browser authentication flakiness

- Better Auth applies a default sign-in rate limit. Repeated test sign-ins from
  one host return HTTP 429, which surfaces as spurious “Rep not found” / failed
  admin-context assertions in browser journeys.
- A cross-context Playwright harness (admin context + rep page load) showed
  order-dependent admin-context resolution; the isolated probe and the canonical
  API both worked. Treat as a harness artifact, not a product defect.

**V22.3 action:** use isolated fixtures, space out sign-ins (or wait out the
window), and verify owner surfaces as the org owner account (`aneeb@scout.dev`),
which is the role that actually resolves to the simplified Today.

## 4. V22.1 remaining blockers (from the delivery record)

Carried into V22.3 unless scheduled earlier:

1. Historical scope incomplete for inbox counts, commitments, commercial window,
   unassigned/assigned-task lists.
2. Client-reply attention rows open the filtered inbox, not the exact conversation.
3. Employee 360 secondary views are links, not embedded summaries.
4. Individual performance drill-downs lack per-identity/channel record links.
5. Employment-history extraction completeness not re-audited against source.
6. Full task lifecycle browser journey (create→…→delete) not executed end to end.

## 5. V22.1 production release — 2026-12-19

Owner approved release. Pushed to `main`; CI and the authorized Deploy Relay
workflow both succeeded for the exact SHA, and production was verified against it.

| Item | Value |
|---|---|
| Release tip / production SHA | `2adffc708753c9e2929ed13010e9629d3f2164fa` (`2adffc7`) |
| Code commit | `f27557a7` — feat(relay): V22.1 admin operating experience |
| Delivery record | `68640a96` |
| CI run (push) | success for `2adffc7` |
| Deploy run | **success** — `actions/runs/50507426924` |
| Production check | `/api/version.sha` → `2adffc708753c9e2929ed13010e9629d3f2164fa`, `env=production` |
| Unit suite at release | 8,360 passed / 0 failed |
| Live PostgreSQL suite | 260 passed / 0 failed |
| Browser acceptance | `scripts/qa/v221b-verify.mjs` PASS; mobile 0px overflow |

The blockers in §4 remain open and are carried into this ledger unchanged.
