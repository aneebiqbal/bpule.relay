# Relay V13 — Release Closure

- **Date:** 2026-12-10
- **Scope:** read-only production/git reconnaissance + local migration rehearsal against an isolated
  scratch database. No merge, push, deploy, SSH, or production write was performed.
- **Release candidate:** PR #102, branch `feat/relay-v103-release-stabilization`, head
  `27d5ab3a528513460550f12920abab9182246393` (short `27d5ab3a`), base `main` = `505a0f8b`.
- **Production host:** `https://relay.bpulse.dev`
- **Worktree:** `v13-a1` at `27d5ab3a` (clean before this doc).
- **Rehearsal script:** `scripts/release/v13-rehearse.sh` (runnable, idempotent, scratch-only).

---

## 1. Production truth (live endpoints, read-only)

`GET /api/version` (2026-12-10):

```json
{"sha":"80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0","shortSha":"80e874a","ref":null,"deploymentId":null,"env":"production","buildTime":"2026-12-07T02:15:07.775Z","appVersion":"0.8.0","scoringVersion":"relay_decision_v3.3.0","buyerIntentVersion":"buyer_intent_v5","databaseProvider":"postgres","authProvider":"aiven"}
```

`GET /api/deploy-status`:

```json
{"state":"idle","sha":null,"startedAt":null,"finishedAt":null,"error":null}
```

- **`/api/health` does not exist** — HTTP 404. The authenticated health surface is
  `/api/admin/health` (401 without a session; not called).
- `/login` returns HTTP 200.
- Production is on **V7.2** (`80e874a0`), not the V13 candidate. Deploy is idle: nothing in flight,
  nothing failed. **Merge ≠ deploy:** `main` has advanced to `505a0f8b` while production still
  serves `80e874a0`.

The deployed `appVersion`/`scoringVersion` (`0.8.0` / `relay_decision_v3.3.0`) already equal the
repository constants (`src/lib/version.ts:6`, `src/lib/intelligence-v3/versions.ts:23`), so
`/api/version` version strings cannot distinguish V7.2 from V13 — the **SHA is the only identity**.

---

## 2. Git / PR #102 reconciliation

| Ref | SHA | Note |
|---|---|---|
| PR #102 head (`feat/relay-v103-release-stabilization`) | `27d5ab3a` | this worktree HEAD |
| `origin/main` (base) | `505a0f8b` | merge of PR #101 |
| merge-base(`origin/main`, HEAD) | `f230772a` | the V12.3 doc's old PR #101 head |
| production | `80e874a0` | V7.2, unrelated to the branch history |

- `git rev-list --left-right --count origin/main...HEAD` = **9 18**: `main` has 9 merge commits
  not in HEAD (PRs #93–#101); HEAD has 18 commits not in `main` (the V12.3 work).
- **PR #102:** `OPEN`, `mergeable: MERGEABLE`, `mergeStateStatus: UNSTABLE`, `reviewDecision: ""`,
  36 files changed, +10151 / −192. Four CI checks green: `lint-typecheck-build`, `test`,
  `rls-adversarial`, `release-gate` (run `48388973212`). Two `Vercel – …` status contexts `FAILURE`
  (blocked external account; not a merge blocker).
- **Migration delta for PR #102 = 0.** `git diff --name-only origin/main...HEAD` lists 36 files,
  none under `supabase/migrations`.
- **The V12.3 migration is already in `main`.** `20261214000000_v122_company_products.sql` was added by
  `13f2c332` ("feat(knowledge): admin-managed company products on the versioned knowledge base",
  2026-12-09T20:32:11+05:00), which is an ancestor of `origin/main` (merged through PR #101). The
  V12.3 addendum in `docs/RELAY_V12_RELEASE_CLOSURE.md` §V12.3.1 ("migration delta = 1") is **stale
  relative to current `main`** — it was true when the base was `754785b6`.
- **Consequence:** production (V7.2) still needs `20261214000000` and the other pending migrations
  applied; the release's job is to bring production from `80e874a0` up to the branch head.

---

## 3. Deploy path (verified from files)

### 3.1 `.github/workflows/deploy.yml`

`workflow_dispatch` only; `confirm_production_release == "I APPROVE"` gate (`:42-48`);
`permissions: contents: read` (`:33-34`); concurrency group `relay-production` (`:26-28`);
`timeout-minutes: 30`.

| Step | Line | Secret / env | Failure mode |
|---|---|---|---|
| Approval gate | `:42-48` | input `confirm_production_release` | fails closed unless exactly `I APPROVE` |
| Checkout | `:50-52` | `release_sha` input or `github.sha` | a bad SHA fails the checkout |
| Resolve release SHA | `:58-59` | `RELEASE_SHA=$(git rev-parse HEAD)` | — |
| Configure SSH | `:70-79` | `VPS_SSH_KEY`, `VPS_HOST` | empty key/host → write/keyscan fails, job aborts |
| Retrieve build env | `:81-86` | `VPS_HOST` | `scp … .env.production` fails if the VPS file is missing |
| Install and build | `:88-95` | `RELAY_GIT_SHA`, `BUILD_TIME` | `pnpm build` or `test -f .next/standalone/server.js` fails |
| Package application | `:97-109` | — | `find … -name '.env*' -delete` strips the copied env from the artifact |
| Package operations | `:111-117` | — | ships `supabase/migrations`, `scripts/apply-migrations.mjs`, `deploy/` |
| Upload release | `:119-130` | `VPS_HOST` | scp failure aborts |
| Activate | `:132-143` | `VPS_HOST`, `RELAY_DDL_DATABASE_URL` | `bash deploy/activate.sh "$RELEASE_SHA"` |

**Findings (static, not executed):**

1. **`BUILD_TIME` is empty on a dispatch.** `deploy.yml:91` uses
   `${{ github.event.head_commit.timestamp }}`; `head_commit` is a `push`-event field and a
   `workflow_dispatch` run has none, so `/api/version.buildTime` would render blank. The route
   (`src/app/api/version/route.ts:30`) uses `process.env.BUILD_TIME ?? BUILT_AT`, and an empty env
   value is not nullish, so the fallback does not engage.
2. **Build runs with the production env present.** `:85` copies `.env.production` into the workspace
   and `:92-95` builds with it; `:104` deletes `.env*` from the standalone output, but any env var
   referenced from client code is already inlined at build time. Confirm no client reference to a
   server-only var.
3. **Node version skew:** `deploy.yml:67` uses Node 22; `ci.yml:163` (release-gate) uses Node 20.
4. **Health check scope:** `deploy/activate.sh:110` probes only `GET /login`. It does not verify
   `/api/version`, the database, or `/api/admin/health`; a build that serves `/login` but cannot
   reach the DB would pass.

### 3.2 `deploy/activate.sh` (VPS side)

- `write_status` (`:24-29`) publishes `deploy-status.json`, which `/api/deploy-status` serves.
- Extracts both tarballs (`:39-41`); symlinks `.env.production` (`:43`).
- **DDL precedence** (`:52-69`): dispatcher secret `RELAY_DDL_DATABASE_URL` → `.env.production` →
  `.env.ddl`. `RELAY_SKIP_MIGRATIONS` is sourced from `.env.production` with `set -a` (`:53-56`), so
  it reaches the runner. **`deploy.yml` never sets it** — it must live in the VPS env.
- **CA** (`:74-80`): translates `AIVEN_CA_CERT_PATH` → `DATABASE_SSL_CA`, falls back to
  `$SRC/aiven-ca.pem`. The runner and runtime read only `DATABASE_SSL_CA`.
- **Schema step** (`:81-88`): `RELAY_SKIP_MIGRATIONS=1` skips; otherwise
  `node scripts/apply-migrations.mjs || fail "migration step failed"`.
- **Timers** (`:91-95`): `deploy/install-job-discovery.sh` runs only when `sudo -n true` succeeds;
  otherwise a warning is printed and the deploy continues (silent timer no-op).
- **Switch + health** (`:100-127`): atomic `relay-current` swap, `pm2` restart with `RELAY_GIT_SHA`,
  30×2s `/login` probe, auto-rollback to `PREVIOUS` on failure.
- **Prune** (`:131-132`): keeps the two most recent releases.

**Runner behavior that matters here** (`scripts/apply-migrations.mjs`):

- Each file runs in **its own** transaction with its ledger insert (`:249-257`); a failure rolls back
  that file, increments `failed`, and the loop **continues** (`:260-263`), exiting non-zero at the
  end (`:271`). So with no skip list, `0044` fails and rolls back, `0079`/`0080` are still attempted,
  the 15 additive migrations **commit**, and only then does `activate.sh:84` fail the deploy — a
  partial schema apply with no app switch.
- The skip list is honored in both the read-only (`:118-121`) and DDL (`:237-243`) branches.
- **Cosmetic bug:** the skip-list branch prints `"skipped by policy … set RELAY_INCLUDE_V49=1"`
  (`:239-241`) for `RELAY_SKIP_MIGRATIONS` entries too, which is misleading in deploy logs.
- Fail-closed guards: refuses a restricted app/service DSN (`:139-145`), refuses a DDL target that
  differs from `DATABASE_URL` (`:156-166`), and refuses to migrate a populated schema with an empty
  ledger (`:213-227`).

### 3.3 Owner-gated secrets

`VPS_SSH_KEY`, `VPS_HOST`, `RELAY_DDL_DATABASE_URL` are **absent** from `.env.local` (presence-only
check) and from the environment. Deploy is owner-gated; this session did not attempt it.

---

## 4. Per-migration verdicts (0044 / 0079 / 0080)

All three were applied **individually** to the isolated `relay_v13_rehearsal` database with
`psql --single-transaction -v ON_ERROR_STOP=1`, mirroring the runner's per-file transaction.
Baseline schema is a schema-only copy of `relay_local_mac` (205 public tables, 230 ledger rows).

| File | Verdict | Hard dependency | Observed result |
|---|---|---|---|
| `0044_seed_revenue_identities.sql` | **SKIP as-is; hand-run only after fixing the FK linkage** | `reps.auth_user_id` → `neon_auth."user"(id)` | FAIL — FK violation (below) |
| `0079_seed_client_contracts.sql` | **SAFE TO SKIP** (conditional apply) | ≥1 `organizations` row; `client_contracts.profile_id` nullable | PASS with an org — 36 junk rows, all `profile_id` NULL |
| `0080_seed_portfolio_projects.sql` | **MUST SKIP unless the 5 profiles exist** | `portfolio_projects.profile_id` NOT NULL + FK | FAIL — NOT NULL violation (below) |

### 4.1 `0044_seed_revenue_identities.sql` — FAIL as-is

Real error (rehearsal DB, `psql … -f supabase/migrations/0044_seed_revenue_identities.sql`):

```
psql:supabase/migrations/0044_seed_revenue_identities.sql:39: ERROR:  insert or update on table "reps" violates foreign key constraint "reps_auth_user_id_fkey"
DETAIL:  Key (auth_user_id)=(aaaaaaaa-0000-0000-0000-000000000010) is not present in table "user".
```

- Root cause: `0044:35-39` sets `reps.auth_user_id` from `auth.users.id`, but
  `20261119150000_fix_reps_auth_fk.sql:4-6` repointed the FK to `neon_auth."user"(id)`. The seed
  ids `aaaaaaaa-…-10..13` are written to `auth.users` (`0044:3-17`), never to `neon_auth."user"`.
- Rehearsal schema confirms the FK: `reps_fk=FOREIGN KEY (auth_user_id) REFERENCES neon_auth."user"(id)`;
  `neon_auth_user_count=0`.
- **Proof it is the only blocker:** after inserting the four ids into `neon_auth."user"` (and the
  dependent reps/profiles), the same file applies cleanly (exit 0; 4 `auth.users`, 4
  `auth.identities`, 5 `revenue_identities`, 5 `identity_assignments`, 5 `activity_log`). So the
  fix is to source `reps.auth_user_id` from `neon_auth."user"(id)` (or mirror the ids there first).
- Other dependencies confirmed present: `identity_assignments.rep_id` is NOT NULL
  (`0081_revenue_identity_os.sql:98`); `extensions.crypt`/`gen_salt` resolve (`pgcrypto_schema=extensions`).
- Writes platform-managed `auth.users`; `supabase/migrations/0003_reseed_cleanup.sql:1-4` documents
  that raw-SQL `auth.users` rows break hosted sign-in. **Never apply as-is via the release runner.**

### 4.2 `0079_seed_client_contracts.sql` — SAFE TO SKIP

- 36 inserts into `client_contracts`; every `profile_id` is
  `(select p.id from profiles p where p.id = '60000000-…-10..14')` (`0079:1-143`).
- `organization_id` is NOT NULL + FK (`0081:48`) and comes from `(select o.id from organizations o limit 1)`.
  On the schema-only rehearsal DB (no orgs) it fails:
  ```
  psql:…/0079_seed_client_contracts.sql:3: ERROR:  null value in column "organization_id" of relation "client_contracts" violates not-null constraint
  ```
- With one org present it **applies cleanly** (exit 0) and inserts **36 rows, all `profile_id` NULL**
  (`client_contracts.profile_id_nullable=YES`, relaxed by `20261212000000_v101_commercial_outcomes.sql:29`).
  That is junk demo data, not a production record.
- **Verdict:** safe to skip in every case. Applying is also safe but pointless (NULL-profile rows).
  No dependency on `0044`/`0078`.

### 4.3 `0080_seed_portfolio_projects.sql` — MUST SKIP unless profiles exist

Real error (rehearsal DB, org present, profiles absent):

```
psql:supabase/migrations/0080_seed_portfolio_projects.sql:3: ERROR:  null value in column "profile_id" of relation "portfolio_projects" violates not-null constraint
DETAIL:  Failing row contains (d1000000-0000-0000-0000-000000000001, 11111111-1111-1111-1111-111111111111, null, …)
```

- `portfolio_projects.profile_id` is NOT NULL + FK (`0081:76`) and **no later migration relaxes it**
  (`portfolio_projects.profile_id_nullable=NO`).
- Profiles `60000000-…-10..13` are created only by `0044:41-50`; `…-14` only by
  `0078_create_hassan_upwork.sql:2-6` (needs a `Hassan` rep). Rehearsal: `profiles_60000000_count=0`.
- **Proof of the dependency:** after inserting the five profiles (with valid `neon_auth.user` →
  `reps` → `profiles` rows), the same file applies cleanly (exit 0; 35 rows).
- **Verdict:** skip by default; hand-run only after `0044` is corrected and applied (and `0078` for
  `…-14`). Never apply blindly.

### 4.4 Default skip list

`RELAY_SKIP_MIGRATIONS=0044,0079,0080` — **not** a blanket skip: `0079` is safe to skip in every
case, `0044`/`0080` are skip-by-default and hand-run only after their checks pass, and
`20261214000000` must **never** be skipped. Do **not** set `RELAY_SKIP_MIGRATIONS=1`.

---

## 5. Rehearsal — pending migration set against a production-like schema

**Script:** `scripts/release/v13-rehearse.sh` (defaults: source `relay_local_mac`, scratch
`relay_v13_rehearsal`, skip `0044,0079,0080`). It copies the source **schema only** plus the ledger
rows, then runs the real runner in normal mode. Source data is never modified.

**Assumptions stated explicitly:**

- "Production-like" = the local QA fixture `relay_local_mac` (205 public tables, 230 ledger rows),
  the same proxy the V12 closure used. Production's real ledger/pending set is owner-gated.
- The scratch DB has **no business data** (no orgs, reps, profiles, `neon_auth."user"` rows). This
  is why the seed probes bootstrap a rehearsal org; the release-path rehearsal is unaffected.
- `pg_dump` must match the server major (the script resolves `postgresql@<major>` automatically).

**Transcript (`./scripts/release/v13-rehearse.sh --probe-seeds`):**

```
source=relay_local_mac scratch=relay_v13_rehearsal server=18 pg_dump=/opt/homebrew/opt/postgresql@18/bin/pg_dump
== release-path rehearsal (RELAY_SKIP_MIGRATIONS=0044,0079,0080) ==
migration role: mac (schema public CREATE=true)
skipped by policy 0044_seed_revenue_identities.sql …
skipped by policy 0079_seed_client_contracts.sql …
skipped by policy 0080_seed_portfolio_projects.sql …
skipped by policy 20261110080000_responsibility_reconciliation_v49.sql …
applied 20261208130000_per_channel_responsibility.sql
applied 20261208140000_provenance_repair_backup.sql
applied 20261209120000_bd_training_program.sql
applied 20261210000000_v9_company_knowledge.sql
applied 20261210010000_v9_opportunity_dossiers.sql
applied 20261210020000_v9_relay_brain.sql
applied 20261211000000_v10_training_curriculum.sql
applied 20261211010000_v10_upwork_application_unique.sql
applied 20261211030000_v10f_dossier_research.sql
applied 20261211040000_v10_discovery_sources.sql
applied 20261212000000_v101_commercial_outcomes.sql
applied 20261212010000_v101_discovery_quality.sql
applied 20261212030000_v101_outcomes_stage_taxonomy.sql
applied 20261212040000_v101_revision_org_created_idx.sql
applied 20261214000000_v122_company_products.sql

applied=15 skipped=234 failed=0
ledger rows: 245
== seed probes … ==
FAIL 0044_seed_revenue_identities.sql :: … reps_auth_user_id_fkey …
PASS 0079_seed_client_contracts.sql
FAIL 0080_seed_portfolio_projects.sql :: … portfolio_projects … profile_id … not-null constraint
```

- **15/15 non-seed pending migrations apply cleanly; 0 failures.** Ledger 230 → 245.
- 249 numbered files (`ls supabase/migrations | grep -cE '^[0-9]+_'`) − 1 policy skip = 248
  non-policy; 230 recorded + 15 applied + 3 skip-list = 248. ✓
- The 15 are additive/backward-compatible (new tables/columns/indexes; only relaxations are
  `drop not null` in `20261211030000:24` and `set default` in `20261212010000:75`). No
  `drop column` / `truncate` / destructive `delete`/`update`.
- `20261214000000` applied and the `product` jsonb column is present on both
  `company_knowledge_entries` and `company_knowledge_revisions`.
- The `"skipped by policy"` lines for `0044/0079/0080` are the runner's misleading skip-list message
  (§3.2), not a policy skip.

---

## 6. App migration expectations and operational health

- **The app has no runtime migration gate.** `src` never reads `supabase_migrations`; nothing fails
  startup on a schema mismatch. The only migration expectations are release-tooling ones:
  - `scripts/qa/release-lib.mjs:33-45` `latestMigration()` = the last `^\d{14}_` file =
    `20261214000000_v122_company_products.sql`.
  - `scripts/qa/qa-release.mjs:263` writes that as the manifest `migrationVersion`;
    `tests/qa-relay-release-readiness.test.ts:161-170` asserts it exists on disk.
  - `release-manifest.json` is gitignored (`.gitignore:70-71`) and absent; regenerate before dispatch.
- **Health endpoints (conceptual):**
  - `/api/version` → `sha` (from `RELAY_GIT_SHA`), `appVersion`, `scoringVersion`,
    `buyerIntentVersion`, `databaseProvider`, `authProvider`. Post-deploy `sha` must equal the
    deployed commit.
  - `/api/deploy-status` → `idle` before/after, `deploying` → `live` (or `failed`) during a run;
    `sha`/`startedAt`/`finishedAt`/`error` from `deploy-status.json`.
  - `/api/admin/health` → 401 without a session, 403 without `VIEW_TEAM_ANALYTICS`; the real DB-backed
    health surface. Not called here (no session).
  - `/api/health` → 404 (does not exist).
  - `/login` → 200 (the activate.sh health probe).

---

## 7. Exact owner actions (in order)

1. **Confirm repo secrets** `VPS_SSH_KEY`, `VPS_HOST`, `RELAY_DDL_DATABASE_URL` (owner-gated; all
   three absent from `.env.local`). Confirm `CRON_SECRET` in the VPS `.env.production`.
2. **Read the production pending set** read-only with the owner DSN:
   `node scripts/apply-migrations.mjs` with `SERVICE_DATABASE_URL=<prod app DSN>` and
   `RELAY_DDL_DATABASE_URL` unset. Record the pending list. **BLOCKED in this session.**
3. **If `0044/0079/0080` are pending**, set
   `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in `/home/deploy/apps/relay/.env.production`
   (`activate.sh:53-56` sources it with `set -a`). Never set `=1`; never skip `20261214000000`.
4. **Confirm the CA:** VPS uses `DATABASE_SSL_CA` or `/home/deploy/apps/relay/aiven-ca.pem` exists.
5. **Merge PR #102** (`27d5ab3a`) into `main` (`MERGEABLE`; `UNSTABLE` does not block). Confirm
   `release-gate` green on `main`.
6. **Pre-deploy backup:** take an Aiven snapshot / confirm the PITR window for the deploy time.
7. **Regenerate release artifacts:** `pnpm qa:release && pnpm qa:manifest`; confirm
   `release-manifest.json` `gitSha` == merged `main` tip and `migrationVersion` == `20261214000000`.
8. **Deploy:** Actions → "Deploy Relay" → Run workflow, `confirm_production_release = I APPROVE`,
   `release_sha` = merged `main` tip (blank = dispatch ref HEAD).
9. **Verify:** `/api/version.sha` == deployed commit; `/api/deploy-status` = `{"state":"live",…}`;
   `/login` 200; `/api/admin/health` 200 with a session; `systemctl list-timers` shows the five
   `job-*.timer` units.
10. **Rollback (if needed):** dispatch "Deploy Relay" with `release_sha` =
    `80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0` and `I APPROVE`; for data, restore the Aiven snapshot.

---

## 8. Rollback plan

- **Application rollback (fast, tested):** re-dispatch with `release_sha = 80e874a0…`. `activate.sh`
  switches `relay-current` back to the previous release and restarts pm2; `tests/deploy-rollback.test.ts`
  behaviorally covers this. The two most recent releases are retained on disk
  (`activate.sh:131-132`).
- **Schema is not reverted by an application rollback.** The pending set is additive/relaxing
  (§5), so the previous code can read the new schema. A migration that changed a column type or
  dropped a column would break the old code — none of the 15 does.
- **Data rollback:** Aiven snapshot / point-in-time recovery (platform-managed, owner-gated,
  **not verified here**). `supabase/aiven/backup-restore-test.sh` is a certification harness, not a
  scheduled backup, and requires `AIVEN_ADMIN_URL`.
- **If the deploy aborts at the migration step** (`activate.sh:84`), the app is not switched and the
  previous release stays live. Because the runner continues past a failed file, earlier additive
  migrations may already be committed (§3.2) — the skip list in §4.4 prevents that for the seeds.

---

## 9. Blocked / unverified

1. **Production ledger / pending set** — `RELAY_DDL_DATABASE_URL` absent; production DB access is
   owner-gated. The rehearsal uses `relay_local_mac` as the production-like proxy.
2. **Production `neon_auth."user"` contents** and profile `60000000-…` existence — owner-gated.
3. **Aiven snapshot / PITR window** — not verified.
4. **Vercel GitHub App blocked** — external; leaves PR #102 `UNSTABLE`. Not a merge blocker
   (`main` is unprotected). No workflow change is needed or safe; owner removes/suspends the app.
5. **Scheduler coverage gap** — `operational-scheduler`, `job-retention`, `archive-stale-leads` have
   no repo-managed timer; `deploy/install-job-discovery.sh` installs only the five `job-*` units and
   only when passwordless sudo is available.
6. **`BUILD_TIME` on dispatch** (§3.1 finding 1) — static analysis, not executed.

---

## Appendix — evidence commands

```bash
# production truth (read-only)
curl -sS https://relay.bpulse.dev/api/version
curl -sS https://relay.bpulse.dev/api/deploy-status
curl -sS -o /dev/null -w '%{http_code}\n' https://relay.bpulse.dev/api/health   # 404
curl -sS -o /dev/null -w '%{http_code}\n' https://relay.bpulse.dev/login         # 200

# git / PR
git rev-parse HEAD; git rev-parse origin/main; git merge-base origin/main HEAD
git rev-list --left-right --count origin/main...HEAD                          # 9 18
git diff --name-only origin/main...HEAD | grep -i migrations                  # empty
gh pr view 102 --json mergeable,mergeStateStatus,headRefOid,baseRefOid,statusCheckRollup

# rehearsal (scratch only; source data untouched)
./scripts/release/v13-rehearse.sh --probe-seeds

# per-migration errors (against the scratch DB)
psql -U mac -p 5433 -d relay_v13_rehearsal --single-transaction -v ON_ERROR_STOP=1 \
  -f supabase/migrations/0044_seed_revenue_identities.sql
psql -U mac -p 5433 -d relay_v13_rehearsal --single-transaction -v ON_ERROR_STOP=1 \
  -f supabase/migrations/0080_seed_portfolio_projects.sql
```

**Not done (by design):** no SSH, no production DB connection, no merge, no push, no deploy, no
production writes, no backup run, no mutation of any migration file.
