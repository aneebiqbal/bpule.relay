# Relay V10.1 — Release Readiness

Date: 2026-12-08
Branch: `feat/relay-v101-revenue-ready` (HEAD `1205c638`, plus uncommitted V10.1 work)
Scope: release truth, migration ledger, env contract, index/perf, tenant isolation,
AI-budget recovery, deploy/rollback, blockers. No production access was used.

---

## 1. Verdict

```
V10.1 CODE:        audited locally — contracts pass, typecheck passes
RELEASE:           BLOCKED — see §8 owner actions
PRODUCTION DEPLOY: NOT PERFORMED (and must not be from this workspace)
```

The automated facts are green in this workspace (38 targeted contract tests,
`tsc --noEmit` clean). Release stays blocked on human-owned inputs: open PRs,
the production owner DDL credential + Aiven CA, a deployable preview for the
browser gate, and a staged migration rehearsal.

---

## 2. Merged-vs-open PR truth (verified with `gh`)

| PR | State | Head | Title |
|----|-------|------|-------|
| #93 | MERGED | `fb03a42320` | V7.3.1 — production closure: evidence-only sender-provenance repair |
| #94 | MERGED | `cec66dd000` | V8.0 — Autonomous Revenue OS |
| #95 | OPEN | `abd0ee6f72` | V8.1 — Eight-day BD onboarding program |
| #96 | OPEN | `40a57e49f6` | V9 — Intelligence Core & Product Integration |
| #97 | OPEN | `29495fd93c` | V10 — Autonomous Growth OS |

Branch ancestry verified locally (`git merge-base --is-ancestor`):

```
#95 abd0ee6f72 ⊂ #96 40a57e49f6 ⊂ #97 29495fd93c ⊂ feat/relay-v101-revenue-ready 1205c638
```

So the stack is real even though each PR targets `main`. Merge/squash order must
be #95 → #96 → #97 → this branch, or the diff reviewed as one ordered series.
Nothing here is merged; do not describe V10.1 as shipped.

---

## 3. Migration ledger state

Audit of `supabase/migrations/` at the time of writing:

| Fact | Value |
|------|-------|
| Numbered migrations (`/^(\d+)_.*\.sql$/`) | 247 |
| 14-digit timestamp prefixes (chronological; lexicographic = numeric) | 184 |
| Legacy short prefixes (4–5 digits) | 63 — all recorded long ago |
| Policy-skipped file | `20261110080000_responsibility_reconciliation_v49.sql` (needs `RELAY_INCLUDE_V49=1`) |
| Duplicate prefixes, non-policy files | **none** |
| Documented collision | `20261110080000` shared by the v4.9 reconciliation (skipped) and `..._upwork_lifecycle_v51.sql` |
| Non-numbered SQL, never ledger-run | `apply_observability_ddl.sql`, `helper_add_identity_assignments_updated_at.sql` |

Ordering: `scripts/apply-migrations.mjs` sorts filenames lexicographically. That is
safe for every current migration (all 14-digit prefixes sort numerically). It is
**not** numeric for the legacy 4–5-digit files: e.g. `00905_…` sorts before
`0091_…`. Those are already in the ledger, so there is no live effect — but new
migrations must keep the 14-digit prefix form.

Ledger vs filesystem on the local database (`psql -U mac -p 5433 -d relay_local_mac`):
229 recorded versions, 17 pending files, including the old seed/repair files and
the V9/V10/V10.1 additive set. Several V10.1 tables/indexes already exist locally
from out-of-band application, so **the local database is not a valid apply
rehearsal**. Use the staging clone (§9).

Manifest: `release-manifest.json` still carries the last full gate run's fields
(`generatedAt` 2026-10-28, `productionGate: BLOCKED`, `shaGate: NOT_VERIFIED`,
test counts from an older suite). Only the derived `migrationVersion` was
refreshed here to the current HEAD `20261212050000_v101_accounts.sql`. The file
is gitignored, so that refresh is a local artifact only; a full refresh requires
`pnpm qa:release && pnpm qa:manifest` — it runs the whole gate suite and was
deliberately not run in this audit.

The executable ledger audit is
`tests/qa-relay-release-readiness.test.ts` (fails on any non-policy duplicate
prefix and on a manifest version that does not exist on disk).

---

## 4. Environment contract

New validator: `scripts/qa/env-validation.mjs`.

```bash
node scripts/qa/env-validation.mjs --mode=local     [--env-file=.env.local]
node scripts/qa/env-validation.mjs --mode=staging   [--env-file=.env.staging]
node scripts/qa/env-validation.mjs --mode=production [--env-file=.env.production]
```

It prints `KEY present|missing|invalid` and `RESULT: PASS|FAIL`; it never reads
or prints values. Exit code is 1 when a required key is absent/invalid, 2 on a
bad mode.

| Key | local | staging | production |
|-----|:-----:|:-------:|:----------:|
| `RELAY_DB_PROVIDER` (`postgres`/`supabase`/`neon`) | required | required | required |
| `RELAY_AUTH_PROVIDER` (`aiven`/`supabase`/`neon`) | required | required | required |
| `DATABASE_URL` | required | required | required |
| `SERVICE_DATABASE_URL` | required | required | required |
| `CRON_SECRET` | required | required | required |
| `RELAY_AI_DAILY_CALLS` / `_MONTHLY_CALLS` / `_DAILY_CENTS` / `_MONTHLY_CENTS` | optional (code defaults) | required | required |
| `RELAY_DDL_DATABASE_URL` (owner role) | — | — | required |

---

## 5. Index / performance audit

Local `pg_stat_user_tables` / `pg_indexes` review of the new tables.

Added (clearly warranted, idempotent, additive):

- `supabase/migrations/20261212040000_v101_revision_org_created_idx.sql`
  — `company_knowledge_revisions (organization_id, created_at desc)`.
  `listRevisions()` filters by `organization_id` and orders by `created_at desc`,
  and the RLS select policy applies the same predicate; there was no index with
  `organization_id` leading. Measured on the local DB with 22,814 synthetic rows
  inside a rolled-back transaction:

  | Plan | Execution | Notes |
  |------|-----------|-------|
  | Seq Scan + top-N sort | 2.488 ms, 305 buffers | grows with total revisions across all orgs |
  | Index Scan | 0.324 ms, 2004 buffers | sort eliminated; ~7.7× faster, constant per org |

Reviewed and deliberately **not** added (no query filters on them today; avoid
index bloat): `converted_lead_id`, `actor_rep_id`, `owner_rep_id`, `recorded_by`,
`approved_by`/`created_by`/`changed_by`/`published_by`, `supersedes_id`.
Noted, not changed: `relay_ai_usage_org_month_idx` duplicates the
`(organization_id, usage_date)` primary-key prefix and could be dropped by a
future cleanup migration.

---

## 6. Tenant isolation and permissions

Verified locally on all 15 V10/V10.1 tables (the 14 listed in the task plus
`companies`, added concurrently by another agent):

- RLS is **enabled** on every one (`pg_class.relrowsecurity = true`).
- Every table has an org-scoped `select` policy (`organization_id = current_org_id()`
  or the `reps` subquery form).
- Every write policy carries an organization predicate.
- Canonical-record writes (contracts, company knowledge, curricula) require an
  admin/manager predicate.
- `decision_history` and `recommendation_feedback` have no update/delete policy —
  append-only by construction.
- New write routes gate on auth + role and pass `auth.orgId` into the service:
  `src/app/api/revenue/route.ts`, `src/app/api/revenue/[id]/route.ts`,
  `src/app/api/opportunities/[id]/reject/route.ts` (plus the read-only shortlist).

Grants on Aiven: `relay_app` is a member of `authenticated`, and the default ACL
for the owner roles grants `relay_app`/`relay_service` DML on newly created
tables. Explicit `grant`s in migrations are therefore not required for the app
role; `anon` holds nothing. This was verified against the local default ACL and
role membership, not production.

Known nits (reported, not changed): `relay_daily_digest` and
`relay_executive_briefs` allow any org member to update the cached payload
(org-scoped, not cross-tenant); the CI adversarial RLS job needs Supabase
secrets and so is skipped in this repo — it does not exercise Aiven anyway.

---

## 7. AI budget failure recovery

- Fail-closed: `reserveRelayAiBudget()` returns `{ok:false}` on RPC error *or*
  thrown exception; the orchestrator turns a refusal into a failed run instead of
  skipping synthesis. Covered by unit tests with fake clients.
- Atomic and reversible: `public.relay_ai_reserve` upserts the day counter,
  evaluates daily/monthly call+cost caps, and on refusal decrements
  `calls`/`cents` back in the same call. Concurrent reservations serialize on the
  `(organization_id, usage_date)` row. Contract test pins the upsert + rollback.
- Gap (owner decision, not fixed here — `src/lib/**` is owned by another agent):
  if the model call throws *after* a successful reservation, the reserved amount
  is kept. That is conservative (spend is under-counted, never over-counted), but
  repeated provider failures can exhaust the daily cap without real calls. A
  compensating decrement/release path would close it.

---

## 8. Deploy path and rollback

Deploy is manual and approval-gated (`.github/workflows/deploy.yml`): dispatch
with `confirm_production_release = "I APPROVE"` and optionally `release_sha`.
`deploy/activate.sh` then: applies migrations first (owner DDL URL; fails closed
when pending), atomically switches `relay-current`, restarts pm2, health-checks
`/login`, and rolls back to the previous release on failure. The ops tarball
ships `supabase/migrations`, `scripts/apply-migrations.mjs`, and `deploy/`.

Rollback options (unchanged): Aiven point-in-time recovery, or a new additive
reverse migration; application rollback is `relay-current` → previous release
(last releases retained). Never delete a ledger row to re-run a migration.

No workflow changes were needed; CI/deploy references checked out clean.

---

## 9. Open blockers and exact owner actions

1. **Open stack.** Review and merge/squash #95 → #96 → #97 → this branch in
   order, or record that they land as one series.
2. **Production credentials.** Provide the owner DDL DSN (`avnadmin`/`postgres`)
   as a repository secret / VPS `.env.ddl`, and place `aiven-ca.pem` at
   `/home/deploy/apps/relay/aiven-ca.pem`. Only the owner can do this; no secret
   was requested or printed by this audit.
3. **Staging migration rehearsal (owner-run):**
   ```bash
   node scripts/qa/env-validation.mjs --mode=staging --env-file=.env.staging
   RELAY_DDL_DATABASE_URL=<staging-owner-dsn> node scripts/apply-migrations.mjs
   ```
   Confirm the 17 pending files apply and re-run cleanly (idempotent resume).
4. **Release gate refresh (owner-run, full suite):**
   `pnpm qa:release && pnpm qa:manifest`, with `E2E_BASE_URL` pointed at a
   deployed preview. Vercel is reported blocked ("Account is blocked"), so
   resolve that or use the VPS staging URL; the browser/SHA gates stay NOT_RUN
   until then.
5. **Production deploy (owner-run):** dispatch `deploy.yml` with `I APPROVE`
   after 1–4 are green and a pre-deploy Aiven snapshot exists.
6. **AI-budget gap decision:** accept conservative reservation retention, or
   assign a compensating release path.

---

## 10. Verification log (this workspace)

| Check | Result |
|-------|--------|
| `npx vitest run tests/qa-relay-release-readiness.test.ts --silent` | **38 passed** |
| `npx tsc --noEmit` | exit 0 |
| `env-validation.mjs --mode=production` (empty env) | FAIL, exit 1, keys only |
| `env-validation.mjs --mode=production` (complete env) | PASS, exit 0, no values printed |
| Migration duplicate-prefix audit | 0 non-policy collisions |
| RLS / policy / route / budget contracts | all pass (38 tests) |
| Index before/after | 2.488 ms → 0.324 ms at 22.8k rows |
| Production access | none attempted |
