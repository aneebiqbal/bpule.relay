# Relay V13.1 — Production & Operational Certification

- **Date:** 2026-12-10
- **Agent:** 6 (Production & Operational Certification), worktree `v131-a6`, base `1acbb623`
- **Scope:** read-only production/git reconnaissance, a real scratch-DB migration re-verification, and
  the smallest deploy guard that stops the `0044` hand-run correction from being silently omitted.
  No merge, push, deploy, SSH, or production write was performed.
- **Production host:** `https://relay.bpulse.dev`

---

## 1. SHA truth (live, read-only)

`GET /api/version` (2026-12-10):

```json
{"sha":"80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0","shortSha":"80e874a0","ref":null,
 "deploymentId":null,"env":"production","buildTime":"2026-12-07T02:15:07.775Z","appVersion":"0.8.0",
 "scoringVersion":"relay_decision_v3.3.0","buyerIntentVersion":"buyer_intent_v5",
 "databaseProvider":"postgres","authProvider":"aiven"}
```

`GET /api/deploy-status`: `{"state":"idle","sha":null,"startedAt":null,"finishedAt":null,"error":null}`

- Production is still **V7.2** (`80e874a0`). Deploy is idle. **Merge ≠ deploy.**
- Other probes: `/login` → 200, `/api/admin/health` → 401 (no session), `/api/health` → 404 (does not exist).
- `appVersion`/`scoringVersion` equal the repo constants, so the **SHA is the only identity**.

Repo truth (`git fetch origin --prune`):

| Ref | SHA | State |
|---|---|---|
| `origin/main` | `0dd96fc2b77efe153737a5be1e220ca0293bbc55` | merge of PR #103 |
| PR #102 merge commit | `264dd9bf67312d67be59f44f84f608fc60275084` | MERGED |
| PR #103 merge commit | `0dd96fc2b77efe153737a5be1e220ca0293bbc55` | MERGED |
| PR #102 head | `27d5ab3a528513460550f12920abab9182246393` | MERGED |
| PR #103 head | `bd2bd5c52ab67d3aff07f11e723de6ee783ce736` | MERGED |
| This branch `v131-a6` | `1acbb623` | V13.1 contract commit on `bd2bd5c5` |
| Production | `80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0` | V7.2, unrelated history |

---

## 2. PR #102 / #103 reconciliation

Both PRs are now **MERGED**; the task's "OPEN" premise is stale.

- **#102** (`27d5ab3a`) merged first: merge commit `264dd9bf`, `mergedAt 2026-12-09T22:53:17Z`.
- **#103** (`bd2bd5c5`) merged second: merge commit `0dd96fc2`, `mergedAt 2026-12-09T22:53:38Z`.
  Its parents are `264dd9bf` (which already contains #102) and `bd2bd5c5`.
- **#103 is a strict superset of #102.** `git merge-base 27d5ab3a bd2bd5c5` = `27d5ab3a`;
  `git rev-list --count 27d5ab3a ^bd2bd5c5` = **0** (no commit unique to #102);
  `git rev-list --count bd2bd5c5 ^27d5ab3a` = **21**.
- **Merge order:** #102 then #103. This is correct and equivalent to merging #103 alone.
- **Can #102 be closed?** No — it is already `MERGED`. Had it still been open, the correct action would
  have been: merge #103 only, then close #102 as superseded (its diff against `main` would be empty).
- `main` is unprotected (`gh api …/branches/main/protection` → 404), so the failing `Vercel – …`
  status contexts do not block a merge.

---

## 3. Per-migration evidence (0044 / 0079 / 0080)

Re-verified **individually** against a real scratch Postgres 18 database (`relay_v13_rehearsal`,
schema-only copy of the QA fixture `relay_local_mac` plus its ledger), each file in one
`--single-transaction -v ON_ERROR_STOP=1` run, mirroring the runner's per-file transaction.

| File | Verdict | Real result |
|---|---|---|
| `0044_seed_revenue_identities.sql` | **SKIP as-is; hand-run only after the FK fix** | FAIL — `reps_auth_user_id_fkey` |
| `0079_seed_client_contracts.sql` | **SAFE TO SKIP** | PASS with an org — 36 rows, all `profile_id` NULL |
| `0080_seed_portfolio_projects.sql` | **MUST SKIP unless the 5 fixture profiles exist** | FAIL — `portfolio_projects.profile_id` NOT NULL |

### 3.1 `0044` — FAIL as-is

```
psql:supabase/migrations/0044_seed_revenue_identities.sql:39: ERROR:  insert or update on table "reps"
violates foreign key constraint "reps_auth_user_id_fkey"
DETAIL:  Key (auth_user_id)=(aaaaaaaa-0000-0000-0000-000000000010) is not present in table "user".
```

Root cause: `0044:35-39` sources `reps.auth_user_id` from `auth.users.id`, but
`20261119150000_fix_reps_auth_fk.sql:4-6` repointed the FK to `neon_auth."user"(id)`. Scratch schema
confirms `FOREIGN KEY (auth_user_id) REFERENCES neon_auth."user"(id)`; `neon_auth."user"` count = 0.

**Correction proof (real):** after mirroring the four fixture ids into `neon_auth."user"` and ensuring
the `Aneeb` (admin) and `Hassan` reps exist, the same file applies cleanly (exit 0) and produces
`revenue_identities=5`, `identity_assignments=5`, `activity_log=5`, `auth.users=4`. The DO block also
needs the `Aneeb`/`Hassan` reps and an org — without the reps the same file fails at
`0044:91: ERROR: null value in column "rep_id" of relation "identity_assignments" violates not-null
constraint` and rolls back.

### 3.2 `0079` — SAFE TO SKIP

36 inserts; every `profile_id` is `(select p.id from profiles p where p.id = '60000000-…-10..14')`.
With one org present it applies cleanly and inserts **36 rows, all `profile_id` NULL**
(`client_contracts.profile_id_nullable=YES`). Junk demo data, never a production record. No dependency
on `0044`/`0078`.

### 3.3 `0080` — MUST SKIP unless the profiles exist

```
psql:supabase/migrations/0080_seed_portfolio_projects.sql:3: ERROR:  null value in column "profile_id"
of relation "portfolio_projects" violates not-null constraint
```

`portfolio_projects.profile_id` is NOT NULL and no later migration relaxes it. Profiles `…-10..13`
come only from `0044`; `…-14` only from `0078_create_hassan_upwork.sql`. **Dependency proof:** after
the corrected `0044` (5 profiles) and `0078`, `0080` applies cleanly (exit 0, 35 rows).

### 3.4 Release path re-proven (20 additive migrations)

The V13 closure doc's transcript (`applied=15`, ledger 230→245) is **stale**: the QA fixture now has
246 ledger rows, so `scripts/release/v13-rehearse.sh` reports `applied=0`. Re-proven from a scratch DB
with the 20 post-`20261208130000` ledger rows removed:

```
applied=20 skipped=230 failed=0
ledger 226 -> 246
```

All 20 are additive/relaxing (new tables/columns/indexes; no `drop column`/`truncate`/destructive
`delete`). `20261214000000` and `20261215000000_v13_feedback` both apply. Production's real pending set
is larger (V7.2 ledger ≈ 185–205) and remains owner-gated.

---

## 4. The `0044` guard (new)

**Problem.** `deploy/activate.sh:81-88` honors `RELAY_SKIP_MIGRATIONS` from `.env.production`. With
`0044,0079,0080` in that list, `scripts/apply-migrations.mjs:239-243` skips `0044` and the deploy
succeeds — the hand-run correction is silently omitted.

**Fix (smallest, in owned files).**

- New `scripts/release/v13-preflight-0044.mjs`. It connects read-only with
  `RELAY_DDL_DATABASE_URL` (falling back to `DATABASE_URL`/`SERVICE_DATABASE_URL`) and:
  - if `RELAY_SKIP_MIGRATIONS=1` → app-only deploy, skip the check;
  - if `0044` is **not** in the skip list → the runner fails loudly anyway, pass;
  - if `0044` is skipped → pass only when `0044` is in the ledger **or** the five fixture
    `revenue_identities` (`a1000000-…-01..05`) exist; otherwise exit 1.
- `.github/workflows/deploy.yml`: ship `scripts/release` in `relay-ops.tar.gz` (`:119-121`), and on the
  VPS load `.env.production` then run the pre-flight **before** `deploy/activate.sh` (`:145-160`).
  The dispatcher DDL URL still wins over the ambient file. A pinned rollback to a commit that predates
  the script skips it (`if [ -f … ]`), so rollbacks are not broken.
- `scripts/apply-migrations.mjs` and `deploy/activate.sh` are unchanged (read-only here). The guard
  sits at the activation boundary, which is the one place the skip list and the DDL connection are both
  known; a runner-level guard would need the same env and would also run on manual invocations.

**Evidence (real):**

```
node scripts/release/v13-preflight-0044.mjs --self-check
  self-check passed (5 cases)

# corrected scratch DB (5 seed identities present)
DATABASE_SSL=false RELAY_SKIP_MIGRATIONS=0044,0079,0080 \
  RELAY_DDL_DATABASE_URL=postgres://mac@localhost:5433/relay_v13_rehearsal \
  node scripts/release/v13-preflight-0044.mjs
  v13-preflight: OK — 0044 hand-run correction detected (fixture revenue identities present)

# fresh uncorrected scratch DB (no 0044, no seed identities)
DATABASE_SSL=false RELAY_SKIP_MIGRATIONS=0044,0079,0080 \
  RELAY_DDL_DATABASE_URL=postgres://mac@localhost:5433/relay_v13_preflight_fail \
  node scripts/release/v13-preflight-0044.mjs
  v13-preflight: FAILED — 0044 is skipped and uncorrected.   (exit 1)
```

`deploy.yml` still parses and passes the `release-gate` deploy guard (YAML load, no `vercel`,
`git rev-parse HEAD`, `env.RELEASE_SHA`, no `RELAY_GIT_SHA: ${{ github.sha }}`); the remote snippet
passes `bash -n`.

---

## 5. Deploy procedure

1. Merge V13.1 to `main`; confirm `release-gate` green.
2. Owner sets `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in `/home/deploy/apps/relay/.env.production`
   (never `=1` for a release) and applies the `0044` correction (§6).
3. Actions → "Deploy Relay" → `confirm_production_release = I APPROVE`, `release_sha` = `main` tip.
4. `deploy.yml` builds, ships ops, and on the VPS runs the pre-flight, then `deploy/activate.sh`:
   migrations (skip list honored) → atomic `relay-current` switch → pm2 restart → 30×2s `/login`
   probe → auto-rollback to the previous release on failure.
5. Verify `/api/version.sha` == deployed commit, `/api/deploy-status` = `live`, `/login` 200,
   `/api/admin/health` 200 with a session, and the five `job-*.timer` units.

Known static gaps (unchanged): `BUILD_TIME` is empty on a `workflow_dispatch`
(`deploy.yml:91` uses the push-only `github.event.head_commit.timestamp`); the health probe checks
only `/login`; Node 22 (deploy) vs Node 20 (CI release-gate).

---

## 6. Rollback procedure (app SHA vs schema)

- **Application rollback (fast, tested):** set `RELAY_SKIP_MIGRATIONS=1` in the VPS env (app-only, so
  the pre-flight and schema step are skipped) and dispatch `deploy.yml` with
  `release_sha = 80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0` + `I APPROVE`. `activate.sh:100-127`
  switches `relay-current` back and restarts pm2; the previous release is retained
  (`activate.sh:131-132`, `tests/deploy-rollback.test.ts`).
- **Redeploying an older app SHA does NOT reverse database migrations.** The schema stays forward.
  The 20 pending migrations are additive/relaxing (§3.4), so the older code can read the new schema;
  a migration that dropped/changed a column would break it — none does.
- **Schema reversal** requires either an Aiven snapshot / point-in-time restore (owner-gated, not
  verified) or a new compensating additive migration (preferred if data was written). There is no
  automatic down-migration; never delete a ledger row to "re-run" a migration
  (`docs/RELAY_MIGRATION_RUNBOOK.md`).

---

## 7. Backup readiness

- **No scheduled backup was verified.** Aiven backup/PITR is platform-managed but unverified here.
- `supabase/aiven/backup-restore-test.sh` is a certification harness (dump → restore → parity), not a
  scheduled job; it requires `AIVEN_ADMIN_URL`.
- **Owner must capture a snapshot / confirm the PITR window for the deploy time before dispatching.**

---

## 8. Release-gate, health endpoints, `RELAY_SKIP_MIGRATIONS`

- **Release-gate:** PR #103's four GitHub checks are green (`lint-typecheck-build`, `test`,
  `rls-adversarial`, `release-gate`); the two `Vercel – …` contexts fail (blocked external account).
  `main` CI at `0dd96fc2` is **green**: `release-gate`, `test`, `lint-typecheck-build` success;
  `rls-adversarial` skipped (no migration diff).
- **Health endpoints:** `/api/version` 200, `/api/deploy-status` 200 idle, `/api/admin/health` 401,
  `/api/health` 404, `/login` 200.
- **`RELAY_SKIP_MIGRATIONS=1` is never used in any env file.** It appears only as the app-only check in
  `deploy/activate.sh:81`, the rollback test `tests/deploy-rollback.test.ts:106`, and docs. The release
  path uses the comma list `0044,0079,0080`. `.env.local` contains no `RELAY_SKIP_MIGRATIONS`,
  `RELAY_DDL_DATABASE_URL`, `VPS_SSH_KEY`, or `VPS_HOST`.

---

## 9. Communication audit (blocked)

- Production is Aiven `relay_prod_final` (`authProvider: aiven`, `databaseProvider: postgres`); no
  production DB or SSH credentials are available, so **no current production data was read**.
- The Neon `relay-production` projects are **archived pre-cutover snapshots**, not current production:
  `lingering-cell-60275711` main branch is `archived` (2026-12-08) with `ledger=190`,
  `public_tables=186`, `message_feedback` absent; `shy-lake-93156992` has no migration ledger.
  `supabase/aiven/neon-source-snapshot.json` was captured 2026-11-12 (171 tables, 185 migrations) —
  before V12/V13.
- **Least-privilege read-only access that would suffice:** a dedicated Aiven role (or the existing
  `relay_service`/`relay_app` role used read-only) granted `SELECT` on `message_feedback`, `leads`,
  `drafts`, `assigned_tasks`, `action_events` and `supabase_migrations.schema_migrations`, plus the
  Aiven CA. **Do not request `avnadmin` / broad service-role credentials.** The exact query is in
  `docs/RELAY_V13_FEEDBACK.md` §4.

---

## 10. Exact owner actions (once, in order)

1. Confirm repo secrets `VPS_SSH_KEY`, `VPS_HOST`, `RELAY_DDL_DATABASE_URL`; confirm `CRON_SECRET` in the
   VPS `.env.production`.
2. Read the production pending set read-only: `node scripts/apply-migrations.mjs` with
   `SERVICE_DATABASE_URL=<prod app DSN>` and no `RELAY_DDL_DATABASE_URL`; record the list.
3. If `0044/0079/0080` are pending, set `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in
   `/home/deploy/apps/relay/.env.production` (never `=1` for a release).
4. Apply the `0044` hand-run correction: mirror the four fixture ids into `neon_auth."user"`, ensure the
   `Aneeb` and `Hassan` reps exist, apply `supabase/migrations/0044_seed_revenue_identities.sql`, and
   record version `0044` in `supabase_migrations.schema_migrations`. Then `0078` + `0080` if the
   portfolio seeds are wanted.
5. Capture an Aiven snapshot / confirm the PITR window for the deploy time.
6. Merge V13.1 to `main`; confirm `release-gate` green.
7. Regenerate artifacts: `pnpm qa:release && pnpm qa:manifest`; confirm `release-manifest.json`
   `gitSha` == the `main` tip and `migrationVersion` == the HEAD migration prefix.
8. Dispatch "Deploy Relay" with `confirm_production_release = I APPROVE` and `release_sha` = the `main`
   tip.
9. Verify `/api/version.sha`, `/api/deploy-status` = `live`, `/login` 200, `/api/admin/health` 200 with
   a session, and the five `job-*.timer` units.
10. Rollback only if needed: set `RELAY_SKIP_MIGRATIONS=1`, dispatch with
    `release_sha = 80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0`; for data, restore the snapshot.

---

## 11. Blockers

1. **Production DB/SSH access** — no `RELAY_DDL_DATABASE_URL`/`VPS_*`; the production ledger, pending
   set, `neon_auth."user"` contents, and snapshot/PITR window are unverified.
2. **Communication audit** — blocked as described in §9.
3. **Vercel GitHub App blocked** — leaves `Vercel – …` status contexts red; `main` is unprotected, so
   not a merge blocker. Owner removes/suspends the app.
4. **`BUILD_TIME` empty on dispatch**, **health probe only checks `/login`**, **scheduler coverage gap**
   (no repo-managed timers for `operational-scheduler`, `job-retention`, `archive-stale-leads`) —
   static findings, unchanged.
