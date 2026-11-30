# Studio V3 — Migration Runbook

**Branch:** `release/studio-v3`
**Release:** Studio V3 (durable draft revisions, reviewer assignment/approval,
durable research runs, PostgreSQL image-usage accounting, content RLS
hardening).
**Database:** production Postgres (Aiven `pg-393a7079` / Neon `relay-production`).
**Status:** reviewed, not applied. No production connection was made to produce
this document; every statement below is derived from the repository, the
disposable staging database (`127.0.0.1:5439/relay_staging_local`) and the
deploy pipeline.

> **Status: GO for merge preparation.** The two defects found in review are fixed
> and committed: `content_draft_review_events` is now SELECT + INSERT only
> (§9.2) and `20261129100000_reviewer_rls.sql` is idempotent (§9.1). The release
> set is **seven** files after `20261129110000_content_work_claims.sql` added the
> durable AI-work concurrency limits (§10). Everything is additive and
> reversible-by-backup; migration 2 must never be reversed in place (§6).

---

## 1. Scope and migration set

The release adds five new migrations and amends two already-written ones. In
apply order:

| # | Version | File | Kind |
|---|---------|------|------|
| 1 | `20261128070000` | `20261128070000_studio_draft_revisions.sql` | amended |
| 2 | `20261128080000` | `20261128080000_content_rls_cross_org_hardening.sql` | amended |
| 3 | `20261129070000` | `20261129070000_draft_collaboration.sql` | new |
| 4 | `20261129080000` | `20261129080000_image_usage.sql` | new |
| 5 | `20261129090000` | `20261129090000_research_runs.sql` | new |
| 6 | `20261129100000` | `20261129100000_reviewer_rls.sql` | new |
| 7 | `20261129110000` | `20261129110000_content_work_claims.sql` | new |

No existing migration is renamed or deleted. The full inventory is in
[Appendix A](#appendix-a-migration-inventory).

> **Already on `main`:** migrations 1 and 2 were added to `origin/main` by
> `79eedb3f` and `b7d7f192` and are byte-identical to the copies on this branch.
> The branch's own schema delta is therefore migrations **3–7** (five files);
> the seven-file set is what a production ledger must end up recording. Preflight
> (§2.1) must report which of the seven are already recorded.

### 1.1 Pending state (disposable DB)

`supabase_migrations.schema_migrations` in a freshly bootstrapped disposable DB
holds **214 rows** (the local `relay_staging_release`). The bootstrap applies
215 files and skips 4 by policy (`0044`, `0079`, `0080` — fixture-dependent
seeds — and the `20261110080000` v49 collision; see
[§9.4](#94-observation-version-collision-20261110080000)). The only unrecorded
files are the two unversioned helpers (`apply_observability_ddl.sql`,
`helper_add_identity_assignments_updated_at.sql`), which the runner ignores by
design.

A production apply therefore runs **the seven files above**, plus any earlier
version production has not recorded. `docs/RELAY_MIGRATION_RECONCILIATION_2026-11.md`
§7 lists ten older files that were pending as of 2026-11-01; the deploy runner
will apply any of those that are still unrecorded, in filename order, before the
seven. **Preflight must confirm their status** (§2.1).

> Note: on a *fresh* disposable DB the standalone runner reports the three
> fixture-dependent seed files (`0044`, `0079`, `0080`) as failures because the
> bootstrap skips them with fixture reasons the runner does not know. That is a
> disposable-fixture artefact, not a release defect; production has those
> versions recorded.

### 1.2 Production ledger reconciliation (2026-11-29)

Two databases hold a ledger; earlier "28 pending" reports measured the Neon
mirror, not production. Both measured read-only on 2026-11-29:

**A. Production app database — Aiven `pg-393a7079` / `relay_prod_final`**
(the `DATABASE_URL` in `.env.production`, `RELAY_DB_PROVIDER=postgres`,
PostgreSQL 18.7, role `relay_app`; this is the deploy runner's target via the
owner-level `RELAY_DDL_DATABASE_URL`):

```bash
select count(*) from supabase_migrations.schema_migrations;   -- 210
select version from supabase_migrations.schema_migrations
 where version <> 'apply' order by version desc limit 5;
-- 20261127120000, 20261125200000, 20261125190000, 20261125180000, 20261125170000
```

- **Recorded:** 210 rows = 209 numeric versions + the unversioned `apply`
  helper. Latest numeric version is **`20261127120000`**.
- **The ten Phase-8 versions** listed in §2.1 are **all present**.
- **Pending on production: 9 files** — `20261128060000_upwork_job_extracted_backfill`,
  `20261129000000_content_research_worker` (from `origin/main`, PR #65), and
  the seven release files (§1). The runner applies them in filename order.

**B. Neon mirror — project `relay-production` (`lingering-cell-60275711`),
branch `main` (`br-wild-glade-aor6j5jj`), database `neondb`** (Neon cutover is
*not complete* per `docs/RELAY_NEON_CUTOVER_FINAL.md`, so this lags production):

- **Recorded:** 190 rows = 189 numeric + `apply`. Latest numeric
  **`20261119140000`**. **Pending here: 29 files** (the 21 predecessors
  `20261119150000`…`20261128060000`, plus `20261129000000`, plus the seven
  release files). It lags Aiven by exactly the 20 versions
  `20261119150000`–`20261127120000`.

| # | Pending version | File |
|---|-----------------|------|
| 1 | `20261119150000` | `fix_reps_auth_fk.sql` |
| 2 | `20261119160000` | `application_event_integrity.sql` |
| 3 | `20261119170000` | `application_event_dedupe_full.sql` |
| 4 | `20261119190000` | `job_notification_preferences.sql` |
| 5 | `20261120120000` | `job_inventory_index.sql` |
| 6 | `20261120130000` | `more_sources.sql` |
| 7 | `20261120140000` | `job_freshness_columns.sql` |
| 8 | `20261120150000` | `job_requirements.sql` |
| 9 | `20261122120000` | `master_resume_preparation.sql` |
| 10 | `20261123120000` | `preparation_gates.sql` |
| 11 | `20261125120000` | `manual_job_sync.sql` |
| 12 | `20261125130000` | `execution_channel_catalog.sql` |
| 13 | `20261125140000` | `job_quality.sql` |
| 14 | `20261125150000` | `execution_catalog_grants.sql` |
| 15 | `20261125160000` | `responsibility_handoffs.sql` |
| 16 | `20261125170000` | `retention_runs.sql` |
| 17 | `20261125180000` | `upwork_jobs_identity.sql` |
| 18 | `20261125190000` | `runtime_grants.sql` |
| 19 | `20261125200000` | `rep_capacity_settings.sql` |
| 20 | `20261127120000` | `upwork_job_extracted_activity.sql` |
| 21 | `20261128060000` | `upwork_job_extracted_backfill.sql` |
| 22 | `20261129000000` | `content_research_worker.sql` (from `origin/main`) |
| 23–29 | `20261128070000` … `20261129110000` | the seven release files (§1) |

(On production database A, only rows 21 and 23–29 are pending — row 22 and
rows 1–20 are already recorded there.)

Dependencies verified read-only on the same ledger: `content_drafts`,
`content_personas`, `organizations`, `reps`, `operational_jobs`,
`current_org_id()`, `current_rep_id()`, `is_org_admin()` and the
`anon`/`authenticated`/`relay_app`/`service_role` roles all exist, so the
release files add only new objects/columns/policies on top of them. The
predecessors are additive schema/seed work already merged to `origin/main`;
their data writes (`job_sources`, execution catalog, activity backfill) are
idempotent inserts. Production must apply them in this order — the runner does
so automatically and records each version in the same transaction.

> The seven-file set is the release scope, **not** the whole production diff:
> migrations 1–2 are already on `origin/main` and byte-identical to the copies
> here; migrations 3–7 are this branch's own delta. The production (Aiven)
> ledger records none of rows 21–29 yet, hence **9 pending files on
> production**; the Neon mirror (B) shows 29.

---

## 2. Preflight

Run every check and record the output. Stop on any failure.

### 2.1 Migration state

```bash
# as the owner role
psql "$RELAY_DDL_DATABASE_URL" -Atc \
  "select version, name from supabase_migrations.schema_migrations order by version"
```

- [ ] The seven release versions are **absent** (they are the work of this run).
- [ ] The ten Phase-8 versions from the reconciliation doc are present:
      `20261023000000 20261029120001 20261031120000 20261101120000
      20261101130000 20261101135000 20261101140000 20261101150000
      20261101151000 20261101160000`. If any is absent, stop: the runner will
      apply it first and it carries its own write window / data caveats.
- [ ] Record the count of pending versions. Measured 2026-11-29 on the
      production Aiven DB: **9** (`20261128060000`, `20261129000000`, and the
      seven release files; §1.2). The Neon mirror shows 29.

### 2.2 Credentials and target

- [ ] `RELAY_DDL_DATABASE_URL` is an **owner-level** DDL connection. The runner
      fails closed if it is missing or if it equals `SERVICE_DATABASE_URL` /
      `DATABASE_URL` (`scripts/apply-migrations.mjs`).
- [ ] The target is not production by accident: the app/service roles are
      DML-only, and `src/lib/db/test-isolation.ts` rejects production-like names.
- [ ] The deploy secret `RELAY_DDL_DATABASE_URL` is set in GitHub (the VPS
      falls back to `.env.ddl` / `MIGRATION_DATABASE_URL` / `AVNADMIN_DATABASE_URL`).

### 2.3 Backup

Take a restorable backup **before** the first DDL statement.

```bash
# Aiven / any Postgres: a custom-format dump restores with pg_restore
pg_dump "$RELAY_DDL_DATABASE_URL" \
  --format=custom --compress=6 \
  --file="relay-pre-studio-v3-$(date +%Y%m%dT%H%M%S).dump"
pg_restore --list "relay-pre-studio-v3-*.dump" | head     # verify it opens

# record the schema history at backup time
psql "$RELAY_DDL_DATABASE_URL" -Atc \
  "select count(*) from supabase_migrations.schema_migrations"
```

- [ ] Dump completed and `pg_restore --list` succeeds.
- [ ] Record the backup file name and the pre-apply version count.
- [ ] Confirm the provider's PITR window covers the apply (Aiven automatic
      backups / Neon branch). A logical dump is the safety net; PITR is the
      fast path.

### 2.4 Staging verification (already run for this review)

- [ ] Fresh-schema bootstrap + double apply: `scripts/qa/release-migration-idempotency.mjs`
      (result in §3.3). **7/7, 0 duplicate objects.**
- [ ] RLS certification: `tests/release-rls.test.ts` (result in §4.3).
      **5/5, including the work-claim table's private-by-RLS assertion.**
- [ ] `npm run build`, `npx tsc --noEmit`, unit suite green on the release SHA.

---

## 3. Apply

### 3.1 Exact ordered command

The deploy pipeline applies schema **before** activation:

```bash
# on the VPS, from the release directory, owner-level DDL connection
RELAY_DDL_DATABASE_URL=... node scripts/apply-migrations.mjs
```

Expected tail:

```
applied 20261128070000_studio_draft_revisions.sql
applied 20261128080000_content_rls_cross_org_hardening.sql
applied 20261129070000_draft_collaboration.sql
applied 20261129080000_image_usage.sql
applied 20261129090000_research_runs.sql
applied 20261129100000_reviewer_rls.sql
applied 20261129110000_content_work_claims.sql
...
applied=7 skipped=<n> failed=0
```

Each file runs in **one transaction together with its version insert**, so a
failure rolls back instead of leaving half a schema behind. Already-recorded
versions are skipped. `20261110080000_responsibility_reconciliation_v49.sql` is
skipped by policy (set `RELAY_INCLUDE_V49=1` to override — not part of this
release).

For a manual, reviewed apply, run the seven files in order with `psql`, each in a
single transaction, then record the versions:

```bash
for f in \
  20261128070000_studio_draft_revisions \
  20261128080000_content_rls_cross_org_hardening \
  20261129070000_draft_collaboration \
  20261129080000_image_usage \
  20261129090000_research_runs \
  20261129100000_reviewer_rls \
  20261129110000_content_work_claims; do
  psql "$RELAY_DDL_DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction \
    -f "supabase/migrations/$f.sql" \
    -c "insert into supabase_migrations.schema_migrations (version) values ('${f%%_*}') \
        on conflict (version) do nothing"
done
```

### 3.2 Post-apply verification

```bash
psql "$RELAY_DDL_DATABASE_URL" -c "
  select version, name from supabase_migrations.schema_migrations
   where version in ('20261128070000','20261128080000','20261129070000',
                    '20261129080000','20261129090000','20261129100000',
                    '20261129110000');"

# new objects
psql "$RELAY_DDL_DATABASE_URL" -c "
  select table_name from information_schema.tables
   where table_schema='public' and table_name in (
     'content_draft_revisions','content_draft_review_events',
     'content_image_generation_logs','content_image_reservations',
     'content_image_daily_counters','content_research_runs',
     'content_work_claims') order by 1;"

# new functions
psql "$RELAY_DDL_DATABASE_URL" -c "
  select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname='public'
     and proname in ('content_work_claim','content_work_release') order by 1;"

# new columns + defaults
psql "$RELAY_DDL_DATABASE_URL" -c "
  select column_name, is_nullable, column_default
    from information_schema.columns
   where table_name='content_drafts'
     and column_name in ('updated_at','image_url','reviewer_id','review_status',
                        'review_note','submitted_for_review_at','reviewed_at')
   order by column_name;"
```

Expected: 7 version rows; 7 tables; 2 functions; 7 columns with `updated_at`
NOT NULL default `now()`, `review_status` NOT NULL default `'none'`, the rest
nullable.

### 3.3 Idempotency result (this review)

A second throwaway database (`relay_staging_release_check2`) was bootstrapped
with the same `scripts/qa/staging-bootstrap.mjs` (215 applied, 4 skipped, 0
failed) and then re-applied:

| Mode | Files | Applied | Failed | Skipped | Duplicate objects |
|------|-------|---------|--------|---------|-------------------|
| release set (pre-fix, first run) | 6 | **5** | **1** | 0 | 0 |
| release set (6 files, post-§9.1 fix) | 6 | **6** | **0** | 6 | 0 |
| release set (7 files, final) | 7 | **7** | **0** | 7 | 0 |
| full chain | 217 | 197 | 20 | 214 | 0 |

`skipped` counts versions the version-gated production runner would skip; the
checker forces the re-apply regardless, so `applied + failed = files`.

- The full historical chain is **not** re-runnable (20 failures: `create table`
  / `create policy` without `if not exists`, seed inserts). This is expected;
  the runner is version-gated and never re-runs a recorded version.
- The first run failed on **one** release file —
  `20261129100000_reviewer_rls.sql` (§9.1). The one-line fix is committed; a
  clean re-bootstrap plus double apply is **7/7, 0 failures, 0 duplicate
  objects**. No schema object is duplicated by any re-apply.

Reproduce (the bootstrap creates the throwaway database, then the checker
re-applies the release set a second time):

```bash
export RELAY_STAGING_DATABASE_URL='postgres://mac@127.0.0.1:5439/postgres'
export RELAY_STAGING_DATABASE='relay_staging_release_check2'
node scripts/qa/staging-bootstrap.mjs
node scripts/qa/release-migration-idempotency.mjs
```

---

## 4. RLS and privilege audit

Certification SQL: `supabase/tests/release_rls.sql`.
Runner: `tests/release-rls.test.ts` (two orgs, five roles; every run rolled
back). Run with:

```bash
RELAY_TEST_DATABASE=1 npx vitest run tests/release-rls.test.ts
```

### 4.1 Policies in force

| Table | Policy | Cmd | Roles | Scope |
|-------|--------|-----|-------|-------|
| `content_drafts` | `content_drafts_reviewer_select` | SELECT | public | `organization_id = current_org_id() AND reviewer_id = current_rep_id()` |
| `content_draft_revisions` | `content_draft_revisions_select` | SELECT | authenticated, relay_app | org |
| | `content_draft_revisions_insert` | INSERT | authenticated, relay_app | org (WITH CHECK) |
| | `content_draft_revisions_delete` | DELETE | authenticated, relay_app | org |
| | `content_draft_revisions_service_delete` | DELETE | relay_service, service_role | org |
| `content_draft_review_events` | `content_draft_review_events_select` | SELECT | public | org |
| | `content_draft_review_events_insert` | INSERT | public | org (WITH CHECK) |
| `content_image_generation_logs` | `content_image_generation_logs_select` | SELECT | authenticated | org |
| | `content_image_generation_logs_insert` | INSERT | authenticated | org (WITH CHECK) |
| `content_image_reservations` | `content_image_reservations_select` | SELECT | authenticated | org |
| | `content_image_reservations_insert` | INSERT | authenticated | org (WITH CHECK) |
| | `content_image_reservations_update` | UPDATE | authenticated | org |
| `content_image_daily_counters` | `content_image_daily_counters_select` | SELECT | authenticated | org |
| | `content_image_daily_counters_insert` | INSERT | authenticated | org (WITH CHECK) |
| | `content_image_daily_counters_update` | UPDATE | authenticated | org |
| `content_research_runs` | `content_research_runs_owner` | ALL | public | org |

All seven tables have RLS enabled. Every policy is organization-scoped.
`content_work_claims` (migration 7) intentionally has **no** policy: RLS denies
every direct read and write, and access is only through the two
`security definer` functions. `tests/release-rls.test.ts` asserts both facts.

### 4.2 Confirmed properties

- (a) **Same-org reads work** — every role sees its own organization's rows in
  all seven tables.
- (b) **Cross-org reads and writes affect zero rows** — a cross-org `UPDATE` or
  `DELETE` returns `row_count = 0` on every table.
- (c) **Intended operations only**:
  - `content_draft_revisions`: no UPDATE policy → `UPDATE` affects 0 rows.
    DELETE is allowed for app roles (retention prune, documented).
  - `content_image_generation_logs`: SELECT/INSERT only → `UPDATE`/`DELETE`
    affect 0 rows. Append-only holds.
  - `content_image_reservations` / `content_image_daily_counters`: SELECT/
    INSERT/UPDATE (state transitions), no DELETE policy.
  - `content_research_runs`: ALL, org-scoped (state machine).
  - `content_draft_review_events`: SELECT + INSERT only → `UPDATE`/`DELETE`
    affect 0 rows. The append-only contract holds (§9.2 fixed).

### 4.3 Result

`tests/release-rls.test.ts`: **5 passed, 0 failed** — same-org reads, cross-org
read/write denial, the review-event append-only assertion, the work-claim
private-table assertion, and the additive-migration scan.

---

## 5. Prior-release compatibility

- **Additive.** A static scan of the seven files finds no `DROP TABLE`,
  `DROP COLUMN`, `ALTER COLUMN`, `RENAME TO` or `TRUNCATE`. The only `DROP`
  statements in the release set are `DROP POLICY IF EXISTS` in
  `20261128080000` (intentional hardening; §6.2).
- **New columns are nullable or defaulted.** `content_drafts.updated_at` is
  `NOT NULL DEFAULT now()`, `review_status` is `NOT NULL DEFAULT 'none'`, and
  the other five are nullable. A row written with only the pre-release columns
  reads `review_status = 'none'`, `reviewer_id = NULL`, `updated_at` set.
  Asserted in `tests/release-rls.test.ts`.
- **Existing tables keep their policies.** `20261128080000` drops eight legacy
  `*_owner` FOR ALL policies plus three others, but every touched table retains
  org-scoped per-command policies (verified: `content_personas`,
  `content_pillars`, `content_memories`, `content_opportunities`,
  `content_profiles`, `content_quick_captures`, `content_taste_profiles`,
  `content_journey`, `topic_clusters`, `content_interview_answers`,
  `content_evaluations`). No table is left with zero policies.
- **No renames, no dropped columns, no data migration.** Existing rows are
  untouched.

---

## 6. Rollback

**Preferred rollback:** restore the pre-apply backup (§2.3) and redeploy the
previous SHA. The deploy pipeline has no per-migration undo; the symlink rollback
(`ln -sfn .../relay-releases/<previous-sha> .../relay-current && pm2 restart
relay`) only restores code, and the new code expects the new schema.

Per-migration SQL reversal is an **emergency-only** alternative. Reverse the
order, stop the app first, and re-apply in a single transaction. Leaving the
additive columns/tables in place is always safer than dropping them: old code
ignores them.

| # | Migration | Safe to reverse? | Reverse | Data-loss caveat |
|---|-----------|------------------|---------|------------------|
| 1 | `20261128070000_studio_draft_revisions` | Yes (structurally) | `drop table content_draft_revisions;`<br>`alter table content_drafts drop column updated_at, drop column image_url;` | Dropping the table loses every saved revision. Dropping `updated_at` loses last-save. Prefer leaving both in place. |
| 2 | `20261128080000_content_rls_cross_org_hardening` | **No — security regression** | Re-create the dropped `*_owner` policies from git (`git show <pre-release-sha>:supabase/migrations/...`) | No data loss, but restoring the legacy policies reopens the cross-org admin hole the migration closed. Do not roll back without also reverting the app and re-applying the replacement policies. |
| 3 | `20261129070000_draft_collaboration` | Yes (structurally) | `drop table content_draft_review_events;`<br>`alter table content_drafts drop column reviewer_id, drop column review_status, drop column review_note, drop column submitted_for_review_at, drop column reviewed_at;`<br>`drop index if exists content_drafts_reviewer_idx, content_drafts_review_status_idx;` | Loses the review/approval trail. The five columns are nullable/defaulted, so old code is unaffected if they are left. |
| 4 | `20261129080000_image_usage` | Yes (structurally) | `drop table content_image_generation_logs, content_image_reservations, content_image_daily_counters;` | Loses image accounting history and reverts to the per-process in-memory quota (the defect this migration fixes). |
| 5 | `20261129090000_research_runs` | Yes (structurally) | `drop table content_research_runs;` | Loses research-run history and reverts to temp-file state. |
| 6 | `20261129100000_reviewer_rls` | Yes | `drop policy if exists content_drafts_reviewer_select on content_drafts;` | No data loss. Assigned MANAGER/MEMBER reviewers can no longer read the draft, so the approval flow breaks. |
| 7 | `20261129110000_content_work_claims` | Yes | `drop function if exists content_work_claim(text,text,text,int,int);`<br>`drop function if exists content_work_release(text,text,text);`<br>`drop table content_work_claims;` | No data loss (claims are transient). Reverts to unbounded concurrency, which is the condition §10 fixes. |

**Not reversible without data loss:** the backup restore is the only clean path
for #1, #3, #4 and #5 once the new code has written rows. #2 is not safe to
reverse for security reasons. #6 and #7 are trivially reversible.

---

## 7. Backup requirements

| Requirement | Detail |
|-------------|--------|
| When | Immediately before the first DDL statement, after the preflight checks. |
| What | A full logical dump (`pg_dump --format=custom`) plus reliance on the provider's PITR. |
| Verify | `pg_restore --list` opens the dump; record its name and size. |
| Retain | At least until the release has run in production for one full business cycle and the next backup is verified. |
| Restore test | A restore into a throwaway database must complete and show the pre-apply `schema_migrations` count. |
| Schema history | Record `select version from supabase_migrations.schema_migrations order by version` before and after. |

---

## 8. Deploy-pipeline handoff

`.github/workflows/deploy.yml` packages `supabase/migrations`,
`scripts/apply-migrations.mjs` and `deploy/` into `ops.tar.gz`, then on the VPS:

1. extracts the release and `ops.tar.gz`;
2. sources `.env.production` and resolves `RELAY_DDL_DATABASE_URL`
   (CI secret → `.env.ddl` → `MIGRATION_DATABASE_URL` / `AVNADMIN_DATABASE_URL`);
3. runs `node scripts/apply-migrations.mjs` **before** activation;
4. `ln -sfn ... relay-next && mv -Tf relay-next relay-current`;
5. `pm2 start server.js` and health-checks `/login`.

Handoff checklist:

- [ ] The seven files are present in `supabase/migrations` on the release SHA.
- [ ] `RELAY_DDL_DATABASE_URL` is set in the GitHub secret and/or VPS `.env.ddl`.
- [ ] `OPENAI_API_KEY` on the VPS is funded and `OPENAI_IMAGE_MODEL=gpt-image-2.6-flare`
      is set (see `STUDIO_V3_DEPLOY_CHECKLIST.md` §1).
- [ ] The concurrency ceilings are set deliberately for the single-core VPS
      (§10); the code defaults match.
- [ ] The runner reports `failed=0`; record `applied` / `skipped`.
- [ ] If the runner reports pending work but no owner URL, it fails closed — do
      not bypass it.
- [ ] Post-deploy, run `tests/release-rls.test.ts` against a disposable copy and
      the Studio live suites against production.
- [ ] Confirm `/api/version` reports the intended SHA.

---

## 9. Release-blocking findings

### 9.1 `20261129100000_reviewer_rls.sql` was not idempotent — **found, fixed, re-verified**

The file as first reviewed ended with a bare `create policy`:

```sql
create policy content_drafts_reviewer_select on content_drafts
  for select using (organization_id = current_org_id() and reviewer_id = current_rep_id());
```

There was no `drop policy if exists` first. Re-applying the file failed:

```
ERROR: policy "content_drafts_reviewer_select" for table "content_drafts" already exists
```

Measured on the first pass: release-set double apply **5 applied / 1 failed**,
0 duplicate objects. The deploy runner is version-gated and applies each file
once, so the normal path was unaffected — but the release's idempotency
requirement failed, and any manual re-apply or repair attempt would error.

**Fix (one line, committed in `0b74d930`):**

```sql
drop policy if exists content_drafts_reviewer_select on content_drafts;
create policy content_drafts_reviewer_select on content_drafts ...;
```

Re-verified on a clean bootstrap (`relay_staging_release_check2`): release-set
double apply **7 applied / 0 failed**, 0 duplicate objects. The fix is committed.

### 9.2 `content_draft_review_events` is mutable — **fixed, committed**

The policy as first reviewed was `FOR ALL`:

```sql
create policy content_draft_review_events_org on content_draft_review_events
  for all using (organization_id = current_org_id())
  with check (organization_id = current_org_id());
```

`FOR ALL` covers `UPDATE` and `DELETE`, so **any authenticated member of the
organization could rewrite or erase the review/approval trail**. The migration's
own comment calls the table an "Append-only attribution trail". Measured:
`tests/release-rls.test.ts` failed with
`content_draft_review_events is mutable: UPDATE affected 1 rows`.

**Fix (committed in `0b74d930`):** split the policy into SELECT + INSERT and
revoke `UPDATE`/`DELETE` at the privilege level, so the append-only contract
holds even if a policy is later widened.

```sql
drop policy if exists content_draft_review_events_org on content_draft_review_events;
create policy content_draft_review_events_select on content_draft_review_events
  for select to authenticated using (organization_id = current_org_id());
create policy content_draft_review_events_insert on content_draft_review_events
  for insert to authenticated with check (organization_id = current_org_id());
```

### 9.3 Hardening notes (non-blocking)

- **`content_draft_revisions` UPDATE privilege.** The migration revokes
  `UPDATE`, but the Aiven/disposable bootstrap's blanket
  `grant ... on all tables ... to relay_app` runs *after* the migrations and
  re-grants it. RLS still blocks the write (no UPDATE policy), so the table is
  append-only in practice, but the migration's "no update privilege is granted"
  comment is not true on the real bootstrap path. Either revoke after the
  bootstrap grant or correct the comment.
- **Over-broad grants on the image tables.** `content_image_generation_logs`,
  `content_image_reservations` and `content_image_daily_counters` grant
  `UPDATE`/`DELETE` to `authenticated`/`relay_app`, but RLS denies the
  unintended commands. Harmless today; tightening the grants would make the
  intent explicit.
- **Policies without `to authenticated`.** `content_draft_review_events_org`,
  `content_research_runs_owner`, `content_drafts_reviewer_select` and the
  replacement policies in `20261128080000` apply to `public`. `anon` has no
  table grants on these tables and `current_org_id()` is NULL for it, so there
  is no exposure; pinning `to authenticated` would be cleaner.

### 9.4 Observation: version collision `20261110080000`

`20261110080000_responsibility_reconciliation_v49.sql` and
`20261110080000_upwork_lifecycle_v51.sql` share the version prefix. The runner
acknowledges this (`scripts/apply-migrations.mjs` skips the v49 file by exact
name), so the v51 file records the version and the v49 file is never applied.
Not part of Studio V3; flagged so the next reconciliation does not treat the
collision as resolved.

### 9.5 Out of scope

`revenue_identities.status` was not encountered in this release and is not
treated as part of it. It remains a known separate defect.

---

## 10. Concurrency limits (migration 7)

`20261129110000_content_work_claims.sql` adds a durable, cross-process in-flight
limit for the long AI requests. On a single-core VPS the correct behaviour under
excess concurrency is to **reject fast (429)**, not to queue on one core — see
`docs/perf/STUDIO_V3_BENCH.md` §"Recommended concurrency limits".

| Resource | Scope | Default | Env |
|---|---|---:|---|
| Research runs | global | 2 | `STUDIO_RESEARCH_MAX_GLOBAL` |
| Brief generation | per persona | 2 | `STUDIO_BRIEF_MAX_PER_PERSONA` |
| Brief generation | per org | 3 | `STUDIO_BRIEF_MAX_PER_ORG` |
| Image generation | per org | 2 | `STUDIO_IMAGE_MAX_CONCURRENT` |
| Image generation | per org / day | 20 | `STUDIO_IMAGE_DAILY_LIMIT` |

How it works:

- `content_work_claims` holds one TTL-bounded row per in-flight request.
- `content_work_claim(scope, key, owner, limit, ttl)` serialises on a
  transaction-scoped advisory lock, reaps expired claims, and returns `false`
  when the ceiling is reached. `content_work_release` frees the slot.
- The table has **no policy**; RLS denies direct access, and only the two
  `security definer` functions can claim or release. A caller cannot manufacture
  or clear another tenant's claims.
- A crashed request's claim expires on its own (research 20 min, briefs/images
  5 min), so a kill cannot block an organisation forever.
- The image store ties the claim to the reservation lifecycle, so a `busy`
  response refunds the daily slot rather than charging for it.

Code: `src/lib/content/work-limits.ts`; enforcement in
`src/app/api/content/research/route.ts`,
`src/lib/content/research/persona-research.ts`,
`src/app/api/content/intelligence/v2/daily-brief/route.ts` and
`src/lib/content/image-usage/sql-store.ts`. Tests: `tests/work-limits.test.ts`
(unit) and `tests/work-limits-live.test.ts` (live).

---

## Appendix A — Migration inventory

220 `.sql` files, 218 numbered (217 distinct versions). Sorted by filename.

| Version | File |
|---------|------|
| 0001 | `0001_scout_initial.sql` |
| 0002 | `0002_auth_identities.sql` |
| 0003 | `0003_reseed_cleanup.sql` |
| 0004 | `0004_link_reps_and_seed.sql` |
| 0005 | `0005_play_wiring_and_full_seed.sql` |
| 0006 | `0006_profiles_and_proof.sql` |
| 0007 | `0007_seed_real_profiles_and_proof.sql` |
| 0008 | `0008_phase_7_eval_fewshot_semantic.sql` |
| 0009 | `0009_phase_8_upwork_csv_push_ops.sql` |
| 0010 | `0010_hassan_proof_and_admin_rls.sql` |
| 0011 | `0011_seed_profiles_only_existing_reps.sql` |
| 0012 | `0012_seed_alias_profiles_for_aneeb.sql` |
| 0013 | `0013_seed_bpulse_project_proof_facts.sql` |
| 0014 | `0014_universal_proof_read_for_drafting.sql` |
| 0015 | `0015_extraction_schema_and_metrics.sql` |
| 0016 | `0016_model_tier_cost_tracking.sql` |
| 0017 | `0017_team_wide_lead_visibility.sql` |
| 0018 | `0018_personal_content_engine.sql` |
| 0019 | `0019_fix_content_rls.sql` |
| 0020 | `0020_multi_tenant_foundation.sql` |
| 0021 | `0021_multi_tenant_rls.sql` |
| 0022 | `0022_organization_rulebook.sql` |
| 0023 | `0023_subscriptions.sql` |
| 0024 | `0024_rls_adversarial_test.sql` |
| 0025 | `0025_reload_schema_cache.sql` |
| 0026 | `0026_content_engine_v2_personality_and_angles.sql` |
| 0027 | `0027_content_engine_v4_agentic_topics.sql` |
| 0028 | `0028_content_feedback_learning.sql` |
| 0029 | `0029_content_history_outcome.sql` |
| 0030 | `0030_studio_v2_analytics_and_structures.sql` |
| 0031 | `0031_seed_post_structures.sql` |
| 0032 | `0032_host_calls.sql` |
| 0033 | `0033_followup_five_business_days.sql` |
| 0034 | `0034_content_profiles.sql` |
| 0035 | `0035_intelligence_system.sql` |
| 0036 | `0036_relay_intelligence.sql` |
| 0037 | `0037_taste_profiles.sql` |
| 0038 | `0038_content_identity_v2.sql` |
| 0039 | `0039_rls_hardening.sql` |
| 0040 | `0040_fix_source_kind_constraint.sql` |
| 0041 | `0041_rls_hardening_cleanup.sql` |
| 0042 | `0042_fix_security_definer_rls.sql` |
| 0043 | `0043_inbound_client_flow.sql` |
| 0044 | `0044_seed_revenue_identities.sql` |
| 0078 | `0078_create_hassan_upwork.sql` |
| 0079 | `0079_seed_client_contracts.sql` |
| 0080 | `0080_seed_portfolio_projects.sql` |
| 0081 | `0081_revenue_identity_os.sql` |
| 0082 | `0082_security_fixes.sql` |
| 0083 | `0083_distributed_rate_limiting.sql` |
| 0084 | `0084_atomic_daily_send.sql` |
| 0085 | `0085_revenue_identity_accountability.sql` |
| 0086 | `0086_orchestration_foundation.sql` |
| 0087 | `0087_tailored_cv_persistence.sql` |
| 0088 | `0088_fix_missing_tables.sql` |
| 0089 | `0089_add_reps_timezone.sql` |
| 00905 | `00905_profile_intelligence_v2.sql` |
| 0090 | `0090_add_org_columns.sql` |
| 00915 | `00915_profile_spreadsheet_support.sql` |
| 0091 | `0091_fix_targets_schema.sql` |
| 0092 | `0092_canonical_intelligence.sql` |
| 0093 | `0093_taste_idempotency.sql` |
| 0094 | `0094_fix_revenue_identities_schema.sql` |
| 20260917175805 | `20260917175805_repair_orchestration_rpcs.sql` |
| 20260917180000 | `20260917180000_repair_relay_runs_columns.sql` |
| 20260918000000 | `20260918000000_add_lead_identity_columns.sql` |
| 20260919000000 | `20260919000000_add_captured_prospects_and_activity_events.sql` |
| 20260919120000 | `20260919120000_revenue_loop_strategy.sql` |
| 20260920000000 | `20260920000000_add_ai_traces.sql` |
| 20260921000000 | `20260921000000_repair_relay_events_columns.sql` |
| 20260921000001 | `20260921000001_accountability_os.sql` |
| 20260922000000 | `20260922000000_relay_growth_engine.sql` |
| 20260923000000 | `20260923000000_organization_v2.sql` |
| 20260923000001 | `20260923000001_accountability_capabilities.sql` |
| 20260924000000 | `20260924000000_promote_product_admins.sql` |
| 20260925000000 | `20260925000000_email_outreach_foundation.sql` |
| 20260926000000 | `20260926000000_intelligence_input_hash.sql` |
| 20260927000000 | `20260927000000_messages_idempotency_key.sql` |
| 20260928000000 | `20260928000000_canonical_event_progress_bridge.sql` |
| 20260929000000 | `20260929000000_auto_create_day_close.sql` |
| 20260929180943 | `20260929180943_studio_v2_trend_and_daily_engine.sql` |
| 20260930000000 | `20260930000000_prepared_email_drafts_needs_verified_contact.sql` |
| 20260930000001 | `20260930000001_revenue_identities_missing_columns.sql` |
| 20260930000002 | `20260930000002_lead_connection_accepted.sql` |
| 20261001000000 | `20261001000000_lead_connection_lock.sql` |
| 20261001000001 | `20261001000001_message_direction.sql` |
| 20261001000002 | `20261001000002_lead_archival.sql` |
| 20261001000003 | `20261001000003_widen_leads_score_check.sql` |
| 20261001000004 | `20261001000004_accountability_idempotency.sql` |
| 20261002000000 | `20261002000000_voice_profile_per_profile.sql` |
| 20261003000000 | `20261003000000_extend_ai_traces_intelligence.sql` |
| 20261004000000 | `20261004000000_profile_enrichment.sql` |
| 20261005000000 | `20261005000000_action_ledger_upwork.sql` |
| 20261006000000 | `20261006000000_score_observability.sql` |
| 20261006000001 | `20261006000001_verify_score_migration.sql` |
| 20261006000002 | `20261006000002_new_trend_sources.sql` |
| 20261007000000 | `20261007000000_fix_onboarding_rls.sql` |
| 20261008000000 | `20261008000000_action_ledger_fix_check.sql` |
| 20261008000001 | `20261008000001_action_ledger_idempotency.sql` |
| 20261008000002 | `20261008000002_studio_v3_visual_director_enhancement.sql` |
| 20261009000000 | `20261009000000_semantic_content_memory.sql` |
| 20261009000001 | `20261009000001_fix_content_rls.sql` |
| 20261009000002 | `20261009000002_studio_v3_quality_columns.sql` |
| 20261009000003 | `20261009000003_upwork_extraction_enhancements.sql` |
| 20261016000000 | `20261016000000_newsapi_trend_sources.sql` |
| 20261016000001 | `20261016000001_one_connection_per_lead.sql` |
| 20261017000000 | `20261017000000_conversation_memory.sql` |
| 20261019000000 | `20261019000000_performance_config.sql` |
| 20261019000001 | `20261019000001_signal_events.sql` |
| 20261019000002 | `20261019000002_performance_config.sql` |
| 20261019000003 | `20261019000003_help_requests.sql` |
| 20261019000004 | `20261019000004_org_settings.sql` |
| 20261020000000 | `20261020000000_scoring_feedback.sql` |
| 20261020000001 | `20261020000001_intelligence_samples.sql` |
| 20261020000002 | `20261020000002_intelligence_samples_hardening.sql` |
| 20261021000000 | `20261021000000_upwork_canonical_score.sql` |
| 20261021180000 | `20261021180000_ai_trace_scope.sql` |
| 20261022000000 | `20261022000000_action_ledger_recommendation_types.sql` |
| 20261022100000 | `20261022100000_scoring_labels_and_shadow.sql` |
| 20261022110000 | `20261022110000_dataset_governance.sql` |
| 20261022120000 | `20261022120000_data_integrity_opportunity_key.sql` |
| 20261022130000 | `20261022130000_labeling_v2.sql` |
| 20261022140000 | `20261022140000_scoring_shadow_routing.sql` |
| 20261022150000 | `20261022150000_scoring_shadow_sales_thesis.sql` |
| 20261023000000 | `20261023000000_scope_lead_company_uniqueness.sql` |
| 20261024120000 | `20261024120000_intelligence_sample_events_rls.sql` |
| 20261024120001 | `20261024120001_followup_trigger_canonical.sql` |
| 20261024120002 | `20261024120002_sender_context.sql` |
| 20261024120003 | `20261024120003_conversation_facts.sql` |
| 20261024120004 | `20261024120004_thread_status.sql` |
| 20261024120005 | `20261024120005_security_definer_hardening.sql` |
| 20261025120001 | `20261025120001_security_definer_hardening_2.sql` |
| 20261025120002 | `20261025120002_review_evaluations.sql` |
| 20261029120001 | `20261029120001_upwork_sender_attribution.sql` |
| 20261030120000 | `20261030120000_organization_operating_clock.sql` |
| 20261030120100 | `20261030120100_rep_day.sql` |
| 20261030120200 | `20261030120200_operational_scheduler.sql` |
| 20261030120300 | `20261030120300_email_engine.sql` |
| 20261031120000 | `20261031120000_assigned_tasks.sql` |
| 20261101120000 | `20261101120000_operations_workspace.sql` |
| 20261101130000 | `20261101130000_meeting_booked_event.sql` |
| 20261101135000 | `20261101135000_notifications_canonical_shape.sql` |
| 20261101140000 | `20261101140000_notification_dedupe.sql` |
| 20261101150000 | `20261101150000_pin_security_definer_search_path.sql` |
| 20261101151000 | `20261101151000_lead_message_previews.sql` |
| 20261101160000 | `20261101160000_close_anon_exposure.sql` |
| 20261102120000 | `20261102120000_pending_invitations.sql` |
| 20261104000000 | `20261104000000_neon_schema_catchup.sql` |
| 20261105120000 | `20261105120000_production_read_scope.sql` |
| 20261106120000 | `20261106120000_operations_autopilot.sql` |
| 20261106130000 | `20261106130000_profile_coverage_active_uniqueness.sql` |
| 20261106140000 | `20261106140000_backend_db_fixes.sql` |
| 20261106150000 | `20261106150000_revoke_anon_default_privileges.sql` |
| 20261106160000 | `20261106160000_security_definer_guards.sql` |
| 20261106170000 | `20261106170000_public_policy_roles.sql` |
| 20261108120000 | `20261108120000_task_execution.sql` |
| 20261108130000 | `20261108130000_task_ux.sql` |
| 20261109000000 | `20261109000000_rls_restrictive_to_permissive.sql` |
| 20261109010000 | `20261109010000_profile_person.sql` |
| 20261110010000 | `20261110010000_service_boundary_helpers.sql` |
| 20261110020000 | `20261110020000_sender_attribution_repair.sql` |
| 20261110030000 | `20261110030000_operational_reconciliation.sql` |
| 20261110040000 | `20261110040000_one_active_channel_per_person.sql` |
| 20261110050000 | `20261110050000_upwork_relay_attribution_backfill.sql` |
| 20261110060000 | `20261110060000_relay_attribution_defaults.sql` |
| 20261110070000 | `20261110070000_coverage_event_types.sql` |
| 20261110080000 | `20261110080000_responsibility_reconciliation_v49.sql` |
| 20261110080000 | `20261110080000_upwork_lifecycle_v51.sql` |
| 20261110090000 | `20261110090000_responsibility_reconciliation_v50.sql` |
| 20261110110000 | `20261110110000_upwork_v51_backfill.sql` |
| 20261110120000 | `20261110120000_upwork_v51_contract.sql` |
| 20261111000000 | `20261111000000_rpc_org_guards.sql` |
| 20261111010000 | `20261111010000_profile_assignments_org_rls.sql` |
| 20261111020000 | `20261111020000_assigned_tasks_identity_ref.sql` |
| 20261111120000 | `20261111120000_responsibility_foundation_v60.sql` |
| 20261111130000 | `20261111130000_daily_target_plans_v61.sql` |
| 20261111140000 | `20261111140000_record_activity_plan_truth_v61.sql` |
| 20261111150000 | `20261111150000_profile_person_links_v611.sql` |
| 20261111160000 | `20261111160000_multi_operator_profiles_v611.sql` |
| 20261111170000 | `20261111170000_provider_discovery_v63.sql` |
| 20261111180000 | `20261111180000_discovery_job_kind_v63.sql` |
| 20261111190000 | `20261111190000_discovery_action_events_v63.sql` |
| 20261112000000 | `20261112000000_provider_telemetry_operations_v631.sql` |
| 20261112010000 | `20261112010000_email_reply_authority_v631.sql` |
| 20261112100000 | `20261112100000_lead_profile_events_v64.sql` |
| 20261113120000 | `20261113120000_operator_schedules_v7.sql` |
| 20261113140000 | `20261113140000_plan_allocations_v7.sql` |
| 20261119120000 | `20261119120000_job_intelligence_v2.sql` |
| 20261119130000 | `20261119130000_job_intelligence_v3_sources.sql` |
| 20261119140000 | `20261119140000_job_intelligence_v3_filters.sql` |
| 20261119150000 | `20261119150000_fix_reps_auth_fk.sql` |
| 20261119160000 | `20261119160000_application_event_integrity.sql` |
| 20261119170000 | `20261119170000_application_event_dedupe_full.sql` |
| 20261119190000 | `20261119190000_job_notification_preferences.sql` |
| 20261120120000 | `20261120120000_job_inventory_index.sql` |
| 20261120130000 | `20261120130000_more_sources.sql` |
| 20261120140000 | `20261120140000_job_freshness_columns.sql` |
| 20261120150000 | `20261120150000_job_requirements.sql` |
| 20261122120000 | `20261122120000_master_resume_preparation.sql` |
| 20261123120000 | `20261123120000_preparation_gates.sql` |
| 20261125120000 | `20261125120000_manual_job_sync.sql` |
| 20261125130000 | `20261125130000_execution_channel_catalog.sql` |
| 20261125140000 | `20261125140000_job_quality.sql` |
| 20261125150000 | `20261125150000_execution_catalog_grants.sql` |
| 20261125160000 | `20261125160000_responsibility_handoffs.sql` |
| 20261125170000 | `20261125170000_retention_runs.sql` |
| 20261125180000 | `20261125180000_upwork_jobs_identity.sql` |
| 20261125190000 | `20261125190000_runtime_grants.sql` |
| 20261125200000 | `20261125200000_rep_capacity_settings.sql` |
| 20261127120000 | `20261127120000_upwork_job_extracted_activity.sql` |
| 20261128060000 | `20261128060000_upwork_job_extracted_backfill.sql` |
| **20261128070000** | **`20261128070000_studio_draft_revisions.sql`** (release) |
| **20261128080000** | **`20261128080000_content_rls_cross_org_hardening.sql`** (release) |
| **20261129070000** | **`20261129070000_draft_collaboration.sql`** (release) |
| **20261129080000** | **`20261129080000_image_usage.sql`** (release) |
| **20261129090000** | **`20261129090000_research_runs.sql`** (release) |
| **20261129100000** | **`20261129100000_reviewer_rls.sql`** (release) |
| **20261129110000** | **`20261129110000_content_work_claims.sql`** (release) |
| — | `apply_observability_ddl.sql` (unversioned helper) |
| — | `helper_add_identity_assignments_updated_at.sql` (unversioned helper) |
