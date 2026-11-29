# Studio V3 — Release Checklist and Rollback

Release candidate: branch `integration/studio-v3-research`.
Scope: async durable research worker, first-time-persona findings, image
unavailability labelling, and the manual production approval gate.

## 1. Pre-deploy checks

- [ ] `npx tsc --noEmit` clean.
- [ ] `npm run lint` — 0 errors.
- [ ] `npx vitest run` — all unit tests pass.
- [ ] `npx vitest run --config vitest.live.config.mts` — all live Postgres/RLS tests pass.
- [ ] `npm run build` — exit 0.
- [ ] Authenticated browser QA on the release SHA: J1, J2, J3, J4, J5, J6, J8, J9 pass.
  - J7 (real image generation) stays **skipped/blocked** until the image provider
    account has credits; the UI must show “temporarily unavailable”.
- [ ] Four migrations reviewed and rehearsed on a production-compatible schema.
- [ ] `RELAY_DDL_DATABASE_URL` (owner-level) is available to the deploy workflow.
- [ ] Repo admin has added required reviewers to the `Production` environment
      (the workflow’s `I APPROVE` input is the enforced floor; environment
      reviewers are the second layer).

## 2. Migrations (apply in this order)

| # | Version | File | Effect |
|---|---------|------|--------|
| 1 | `20261128060000` | `upwork_job_extracted_backfill.sql` | Backfills the `job_extracted` lane. |
| 2 | `20261128070000` | `studio_draft_revisions.sql` | `content_drafts.updated_at`/`image_url`; `content_draft_revisions`; append-only RLS/grants. |
| 3 | `20261128080000` | `content_rls_cross_org_hardening.sql` | Idempotent cross-org content RLS hardening. |
| 4 | `20261129000000` | `content_research_worker.sql` | `CONTENT_RESEARCH` job kind; `content_research_runs` table + RLS/grants. |

All four are idempotent (rehearsed twice). The deploy applies them inside one
transaction each and records the version in `supabase_migrations.schema_migrations`.

## 3. Deploy (manual, gated)

1. Push the reviewed branch and open a PR; merge only after review.
2. In GitHub Actions, run **Deploy Relay** → **Run workflow**:
   - `confirm_production_release`: `I APPROVE`
   - `release_sha`: the exact commit SHA to deploy.
3. Approve the `Production` environment review when prompted.
4. The workflow builds, packages, uploads, applies the four migrations, activates
   the release and health-checks `http://127.0.0.1:3000/login`.

There is no `on: push` trigger: a push or merge alone cannot start a deployment.

## 4. Post-deploy verification

- [ ] `select version from supabase_migrations.schema_migrations order by version desc limit 4;`
      shows the four versions.
- [ ] `content_draft_revisions` has exactly the policies
      `content_draft_revisions_select`, `content_draft_revisions_insert`,
      `content_draft_revisions_service_delete`, and app roles hold only SELECT/INSERT.
- [ ] `content_research_runs` exists; `operational_jobs_job_kind_check` includes `CONTENT_RESEARCH`.
- [ ] `GET /api/cron/operational-scheduler` with the cron secret drains a research
      job; `content_research_runs` shows `succeeded` with all six stages `done`.
- [ ] A brand-new persona’s first brief shows “Research is gathering verified
      sources … not yet research-backed”, and a “Regenerate” action appears once
      findings land.

## 5. Rollback

The application is stateless; schema changes are additive.

1. **Preferred:** re-run **Deploy Relay** with `release_sha` set to the previous
   known-good SHA and `I APPROVE`. The workflow switches the `relay-current`
   symlink and restarts pm2. The previous build ignores the new tables/columns,
   so no schema rollback is required.
2. **If the new schema must be removed** (only after confirming no data is needed):
   - `drop table if exists content_research_runs;`
   - Restore the job-kind constraint to the pre-`CONTENT_RESEARCH` list.
   - `content_draft_revisions` is append-only and unused by the old build; it can
     be left in place or dropped. `content_drafts.updated_at`/`image_url` are
     additive nullable/defaulted columns — leave them.
   - **Do not** re-apply the old revision migration that recreated the
     `content_draft_revisions_owner` / `content_draft_revisions_delete` policies;
     they would reopen delete access to revision history.
3. Verify the rolled-back build health-checks and that Studio drafts still load.

## 6. Known limits at release

- Image generation is disabled-by-credits: the route returns a clear
  “temporarily unavailable” reason and the draft is preserved. Re-enable by
  funding the provider account; no code change is required.
- A first-time persona’s very first brief is generated before its first research
  run completes; the UI labels it as not research-backed and offers regeneration.
